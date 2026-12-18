/// Рендер кадра на Three.js (WebGLRenderer, WebGL2): один и тот же у превью и экспорта.
/// Оценка кадра → текстуры слоёв → сборка стопки → холст.
///
/// Соглашение об ориентации: все текстуры и цели хранятся сверху вниз, v = 0 — верх картинки. Загруженные кадры такие сами
/// (UNPACK_FLIP_Y выключен), а в цель рисуем камерой, у которой y = 0 попадает на строку 0. На холст кадр выводится одним
/// проходом с переворотом. Поэтому цепочка проходов любой длины не переворачивает картинку.
import { animAt } from '../lib/enterExit'
import { appearanceSteps } from './proximity'
import { ribbonFrame, ribbonLocal } from '../lib/carousel/ribbon'
import { lineFillPreviews } from '../lib/animationPreview'
import { textAnimationAt } from '../lib/textAnimation'
import { wordVisualAt } from '../lib/subtitleHighlight'
import { rasterAnimatedText } from './textAnimation'
import { gaussBlur } from './effects/gaussBlur'
import { jelly, jellyActive, jellyAnimValues } from './effects/jelly'
import { jellyMotion } from '../lib/jelly'
import { frameAt } from '../lib/frames'
import { hasBehaviors } from '../lib/behaviors'
import * as THREE from 'three'
import { Renderer } from '../gl/Renderer'
import { Target, createImageTexture, formats } from '../gl/core'
import { colorAt, keyTime, keyWindow, lfAt, numAt, valueAt, vecAt } from '../lib/anim'
import { phaseAt } from '../lib/fxClock'
import { dashSpans, lineDraw, lineHitPoints, lineShape, lineSpans, type LineShape } from '../lib/linePath'
import { headPreview, headWindow, placeHeads, type HeadOptions } from '../lib/lineHeads'
import { LineRaster, sized } from './line'
import { isOpaque } from '../lib/opaque'
import { adjustTrack, canAdjust } from '../lib/adjustScope'
import { maskSignature, maskSteps, type MaskStep } from '../lib/layerMasks'
import { stageScale, type LayerFrame } from '../lib/layerOverlay'
import { masks } from '../lib/masks'
import { baseSize, canCut, modelSide, srcTime, type ClipBox } from '../lib/project'
import { modelAnimations, modelCorners, modelData, modelMatrix } from '../lib/model3d'
import { modelAnimTime } from '../lib/modelShow'
import { facingMat4Of } from '../lib/line3d'
import { motionFrame, stabFit } from '../lib/stabPath'
import { effectDefs, fxPath, proximityMixPath } from '../lib/props'
import { framePose, rayAt, rayPlane, toScreen, v3, viewPose, type CamPose } from '../lib/space'
import { applyMat4, invMat4, mulMat4, parentMat4, transformAncestors, type Mat4 } from '../lib/transform'
import { BLEND_MODES, type BlendMode, type Clip, type CutClip, type LineClip, type MatteFrom, type ModelClip, type ShapeClip, type TextClip, type Value, type Vec3, type VideoClip } from '../lib/types'
import { matteState } from '../lib/matte'
import { effectDef } from './effects'
import { depthZone, zoneInactive } from './effects/depthZone'
import { depthPass, frontUse } from './effects/depthPass'
import { canRide, frontPassOf } from '../lib/depthFront'
import { revealByDepth, revealHides } from './effects/reveal'
import { depthFrameOf, depthTex } from '../lib/depthMap'
import type { EffectDef, FxAnchor, FxRegion, FxValues } from './effects/types'
import { VIGNETTE_SHAPE, vignetteSource } from './effects/vignette'
import { activeEffects, evalFrame, type FrameNode } from './frame'
import { pinnedPathAt } from '../lib/linePins'
import { facingDepth, facingMat4, hasDepth, lineDepthAt, projectLine } from '../lib/line3d'
import { FxRunner, overscanOf, type FxStep, type MaskSpace } from './FxRunner'
import { BLEND_GLSL } from './blendGlsl'
import { missingBitmap } from './missing'
import { blurPlan } from './motionBlur'
import { MorphPass } from './morph'
import { canMorph } from '../lib/morph'
import { SpaceRenderer, type FrameView, type ModelPlace, type SpaceItem } from './Space'
import { hasTextPath, rasterText, measureText, scaleBucket, textParams, textSig, glyphStrokes, nestedTextStroke } from './text'
import { rasterLineFill, rasterShape } from './shape'
import { ringPoint, ringSubject, textRing } from './textRing'
import { deepTextMesh } from './text3d'
import type { DeepCurve } from '../lib/textCurve'
import { painted, strokeTrim, trimmed } from '../lib/paint'
import { trackIndex } from '../lib/tracks'
import { layerEdgeAt } from '../lib/layout'
import { layoutEdge } from './effects/layoutEdge'
import { depthBlur, depthStepValues, type DepthStepData, type EdgeAt } from './effects/depthBlur'
import { depthAt, depthField, sigmaAtZ, type DepthField } from '../lib/depth'
import { cameraField, cameraOptics, inCameraFocus } from '../lib/cameraFocus'
import { carouselPlaces, type Places } from '../lib/carousel/place'
import { carouselDepth, edgeValues, type EdgeValues } from '../lib/carousel/depth'
import { PAINT_GLSL, paintUniforms, setPaintUniforms } from './paint'
import type { Scene, SceneVideo } from './types'

/** Что показывает холст в этом кадре: нужно попаданию, рамкам и манипулятору. */
export interface ViewInfo {
  /** Вид, из которого нарисован холст */
  pose: CamPose
  /** Камера кадра: то, что пойдёт в экспорт */
  framePose: CamPose
  /** Свободный вид, со стороны. Иначе — вид «Камера»: то же, что в экспорте */
  free: boolean
  /** Окно вывода в пикселях проекта: в свободном виде шире кадра */
  size: { width: number; height: number }
}

// Цвета — как в исходниках, без управления цветом: картинка совпадает с 2D-холстом
THREE.ColorManagement.enabled = false

/** Память GPU под готовые кадры холста (M1 Max: общая память, сотни кадров по 2–8 МБ) */
const PREVIEW_BUDGET = 3072 * 1024 ** 2
const PREVIEW_MAX = 3600

const QUAD_VS = /* glsl */ `
in vec3 position;
uniform mat4 projectionMatrix;
uniform mat3 uM;
uniform vec2 uExpand;
out vec2 vUv;
void main() {
  // Квад шире на полтора пикселя: край сглаживается покрытием в пиксельном шейдере
  vec2 uv = mix(-uExpand, vec2(1.0) + uExpand, position.xy);
  vUv = uv;
  vec3 p = uM * vec3(uv, 1.0);
  gl_Position = projectionMatrix * vec4(p.xy, 0.0, 1.0);
}`

const QUAD_FS = /* glsl */ `
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uTex;
uniform float uOpacity;
uniform bool uOpaque;
out vec4 o;
void main() {
  // Покрытие края: ровные слои совпадают попиксельно, повёрнутые становятся гладкими
  vec2 w = max(fwidth(vUv), vec2(1e-6));
  vec2 cov = clamp((0.5 - abs(vUv - 0.5)) / w + 0.5, 0.0, 1.0);
  float edge = cov.x * cov.y;
  if (edge <= 0.0) discard;
  vec4 c = texture(uTex, vUv);
  if (uOpaque) c.a = 1.0;
  o = c * uOpacity * edge;
}`

const OUTPUT_VS = /* glsl */ `
in vec3 position;
out vec2 vUv;
void main() {
  // Цели хранятся сверху вниз, а строка 0 холста — внизу
  vUv = vec2(position.x, 1.0 - position.y);
  gl_Position = vec4(position.xy * 2.0 - 1.0, 0.0, 1.0);
}`

const OUTPUT_FS = /* glsl */ `
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uTex;
out vec4 o;
void main() {
  // Кадр собран в плавающих числах. Шум меньше половины уровня: точные 8-битные цвета остаются точными, а плавные переходы не дают полос
  o = texture(uTex, vUv) + (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) * 0.998 / 255.0;
}`

/** Фигура: прямоугольник со скруглением по расстоянию до края, в своей текстуре. Единицы — пиксели текстуры. */
const SHAPE_FS = /* glsl */ `
precision highp float;
in vec2 vUv;
uniform vec2 uTexSize, uHalf;
uniform float uRadius, uStroke;
uniform vec4 uFill, uStrokeColor;
out vec4 o;
float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
void main() {
  vec2 p = (vUv - 0.5) * uTexSize;
  float d = sdRoundBox(p, uHalf, uRadius);
  float fill = clamp(0.5 - d, 0.0, 1.0);
  vec4 c = vec4(uFill.rgb * uFill.a, uFill.a) * fill;
  if (uStroke > 0.0) {
    // Обводка по центру края
    float s = clamp(0.5 - (abs(d) - uStroke * 0.5), 0.0, 1.0);
    vec4 sc = vec4(uStrokeColor.rgb * uStrokeColor.a, uStrokeColor.a) * s;
    c = sc + c * (1.0 - sc.a);
  }
  o = c;
}`

const PATH_FS = /* glsl */ `
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec4 uFill, uStrokeColor;
uniform bool uCover;
out vec4 o;
void main() {
  vec2 mask = texture(uTex, vUv).rg;
  if (uCover) { o = vec4(mask.g + mask.r * (1.0 - mask.g)); return; }
  vec4 c = vec4(uFill.rgb * uFill.a, uFill.a) * mask.r;
  vec4 s = vec4(uStrokeColor.rgb * uStrokeColor.a, uStrokeColor.a) * mask.g;
  o = s + c * (1.0 - s.a);
}`

const PAINT_FS = /* glsl */ `
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uTex;
out vec4 o;
${PAINT_GLSL}
void main() { vec4 mask = texture(uTex, vUv); o = paintCoverage(mask.rg, vUv) + counterBackdrop(mask.b); }`

const WORD_PAINT_FS = /* glsl */ `
precision highp float;
precision highp sampler2D;
in vec2 vUv;
uniform sampler2D uTex, uWordMask;
uniform vec4 uWordColor, uWordBackground;
out vec4 o;
${PAINT_GLSL}
void main() {
  vec2 mask = texture(uTex, vUv).rg, word = texture(uWordMask, vUv).rg;
  vec2 p = paintPoint(vUv);
  mask.g *= trimX(p);
  if (uCover) {
    mask *= vec2(uFOn ? 1.0 : 0.0, uSOn ? 1.0 : 0.0);
    float a = mask.r + mask.g * (1.0 - mask.r);
    o = vec4(a + word.g * (1.0 - a));
    return;
  }
  float h = min(word.r, mask.r);
  vec4 f = uFPaint(p) * max(0.0, mask.r - h) + vec4(uWordColor.rgb * uWordColor.a, uWordColor.a) * h * (uFOn ? 1.0 : 0.0);
  vec4 s = uSPaint(p) * mask.g;
  vec4 text = f + s * (1.0 - f.a);
  vec4 bg = vec4(uWordBackground.rgb * uWordBackground.a, uWordBackground.a) * word.g;
  o = text + bg * (1.0 - text.a) + counterBackdrop(texture(uTex, vUv).b);
}`

const PAINT_SHAPE_FS = SHAPE_FS.slice(0, SHAPE_FS.indexOf('void main()')) + PAINT_GLSL + /* glsl */ `
void main() {
  vec2 p = (vUv - 0.5) * uTexSize;
  float d = sdRoundBox(p, uHalf, uRadius);
  vec2 mask = vec2(clamp(0.5 - d, 0.0, 1.0), uStroke > 0.0 ? clamp(0.5 - (abs(d) - uStroke * 0.5), 0.0, 1.0) : 0.0);
  o = paintCoverage(mask, vUv);
}`

/**
 * Слой поверх кадра с доступом к фону, формула W3C: Cs' = (1−αb)·Cs + αb·B(Cb, Cs), дальше обычное «поверх».
 * Значения как в кадре, без перевода в линейное пространство: так считает Photoshop.
 * uReplace — корректирующий слой: его картинка заменяет кадр, а не ложится сверху. Альфа у неё та же, что у кадра, и «поверх» уплотнило бы полупрозрачные места.
 */
const BLEND_FS = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D uBase, uTop;
uniform int uMode;
uniform sampler2D uMask, uMatte;
uniform float uOpacity;
uniform bool uFlip, uReplace, uMasked, uMatted;
out vec4 o;
${BLEND_GLSL}
vec3 straight(vec4 c) {
  return c.a > 0.0 ? clamp(c.rgb / c.a, 0.0, 1.0) : vec3(0.0);
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 base = texelFetch(uBase, p, 0);
  // Цель сцены снизу вверх, остальные сверху вниз
  vec4 top = texelFetch(uTop, uFlip ? ivec2(p.x, textureSize(uTop, 0).y - 1 - p.y) : p, 0);
  vec3 cs = straight(top);
  vec3 mixed = (1.0 - base.a) * cs + base.a * blendMode(uMode, straight(base), cs);
  // Маска кадра сверху вниз, как цели эффектов
  float op = uMasked ? uOpacity * texelFetch(uMask, p, 0).a : uOpacity;
  // Маска по другому слою: покрытие источника, тоже сверху вниз
  if (uMatted) op *= texelFetch(uMatte, p, 0).a;
  if (uReplace) {
    o = mix(base, vec4(mixed * top.a, top.a), op);
    return;
  }
  float a = top.a * op;
  o = vec4(mixed * a + base.rgb * (1.0 - a), a + base.a * (1.0 - a));
}`

/**
 * Покрытие источника маски по слою: альфа или яркость по премультиплированным значениям (прозрачное даёт 0), инверсия.
 * Результат сверху вниз, как цели кадра; цель сцены снизу вверх — с переворотом.
 */
const MATTE_FS = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D uTex;
uniform bool uFlip, uLuma, uInvert;
uniform float uOpacity;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 c = texelFetch(uTex, uFlip ? ivec2(p.x, textureSize(uTex, 0).y - 1 - p.y) : p, 0) * uOpacity;
  float m = uLuma ? dot(c.rgb, vec3(0.299, 0.587, 0.114)) : c.a;
  o = vec4(uInvert ? 1.0 - m : m);
}`

/** Окно с запасом за кадром → окно поменьше: точная копия середины, без пересэмплирования. Цели сверху вниз */
const CROP_FS = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D uTex;
uniform vec2 uBy;
out vec4 o;
void main() { o = texelFetch(uTex, ivec2(gl_FragCoord.xy) + ivec2(uBy), 0); }`

/** Фон заменяется только в силуэте слоя. Покрытие уже содержит его непрозрачность и смаз */
const BACKDROP_FS = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D uBase, uFx, uCover, uMatte;
uniform bool uMatted;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float a = texelFetch(uCover, p, 0).a;
  if (uMatted) a *= texelFetch(uMatte, p, 0).a;
  o = mix(texelFetch(uBase, p, 0), texelFetch(uFx, p, 0), a);
}`

/** То же, но сначала на кадр ложится то, что эффект рисует за силуэтом (тень стекла). Отдельный текст: прежний шейдер остаётся до байта */
const BACKDROP_UNDER_FS = /* glsl */ `
precision highp float;
precision highp sampler2D;
uniform sampler2D uBase, uFx, uCover, uMatte, uUnder;
uniform bool uMatted;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float m = uMatted ? texelFetch(uMatte, p, 0).a : 1.0;
  vec4 under = texelFetch(uUnder, p, 0) * m;
  o = mix(under + texelFetch(uBase, p, 0) * (1.0 - under.a), texelFetch(uFx, p, 0), texelFetch(uCover, p, 0).a * m);
}`

/** Тот же цвет CSS без прозрачности. */
const opaqueCss = (css: string) => css.replace(/,[^,]*\)$/, ',1)')

function parseColor(c: string): [number, number, number, number] {
  if (c === 'transparent') return [0, 0, 0, 0]
  const n = parseInt(c.replace('#', ''), 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1]
}

/** Сырая GL-текстура с обёрткой для Three.js: при смене размера кадра объект остаётся тем же. */
interface RawTex {
  raw: WebGLTexture
  tex: THREE.ExternalTexture
  w: number
  h: number
  /** Есть мипмапы для текущего содержимого */
  mips: boolean
  /** Какой фильтр уменьшения стоит сейчас */
  minMips: boolean
}

interface VideoRes extends RawTex {
  key: string | number | undefined
}

interface ImageRes extends RawTex {
  bitmap: ImageBitmap
}

interface TextRes extends RawTex {
  box?: LayerDraw['box']
  sig: string
  halfW: number
  halfH: number
  boxW: number
  boxH: number
  /** Силуэт для эффектов на фон, когда цвет букв полупрозрачен: тот же растр с непрозрачными цветами */
  cover?: RawTex & { sig: string }
  wordMask?: RawTex
}

interface ShapeRes {
  rasterSig?: string
  rt: THREE.WebGLRenderTarget
  cover?: THREE.WebGLRenderTarget
  coverSig?: string
  sig: string
  halfW: number
  halfH: number
}

interface PathRes extends RawTex {
  sig: string
  halfW: number
  halfH: number
}

interface LineRes {
  /** Подпись геометрии: путь, толщина, волна, шаг */
  shapeSig: string
  shape: LineShape
  hit: Float32Array
  fill?: RawTex
  fillSig?: string
  /** Покрытие: верхний и нижний слой пути, их доли длины */
  coverage?: THREE.WebGLRenderTarget
  coverageSig: string
  rt?: THREE.WebGLRenderTarget
  cover?: THREE.WebGLRenderTarget
  coverSig: string
  sig: string
  /** Линия с глубиной: плоскость к камере, во сколько раз точка на доле длины дальше неё, наименьшая длина на экране на долю */
  deep?: { m4: Mat4; depth: Float32Array; band: number; table?: THREE.DataTexture; tableSig?: string }
}

interface CutoutRes {
  r: Renderer
  out: Target | null
  raw: RawTex | null
  /** Какой кадр в текстуре */
  key: string
}

/** Что рисовать для слоя: текстура и прямоугольник в координатах слоя. */
interface LayerDraw {
  /** null — рисовать нечего (нет кадра, пустой текст), но рамка есть */
  tex: THREE.Texture | null
  /** Силуэт независимо от непрозрачности заливки и обводки фигуры */
  cover?: THREE.Texture
  x0: number
  y0: number
  x1: number
  y1: number
  opaque: boolean
  /** Рамка для выделения */
  box: { x0: number; y0: number; x1: number; y1: number }
  /** Отпечаток картинки: не изменился — результат эффектов можно взять из кэша */
  key: string
  /** Линия: точки с толщиной для попадания мышью, единицы слоя */
  hit?: Float32Array
  hitFill?: boolean
  ring?: ReturnType<typeof textRing>
  /** Плоскость рисунка, если не плоскость слоя: линия с глубиной стоит лицом к камере */
  m4?: Mat4
  /** Рамка выделения в своей плоскости: у текста на 3D-линии — лицом к камере */
  boxM4?: Mat4
  /** Линия с глубиной: покрытие с долями длины и глубина по доле, прямоугольник покрытия в единицах плоскости */
  depth?: SpaceItem['depth']
  /** Буквы на 3D-линии: сетка по буквам в координатах слоя */
  curve?: SpaceItem['curve']
  /** 3D-модель: плоскости нет, рисуется копия сцены файла */
  model?: ModelPlace
  /** Видео: кадр файла, который показан (у задержанного — последний показанный). По нему берётся карта глубины */
  frame?: number
}

/** Мипмапы, если слой показан мельче этого: иначе мелкие детали рябят */
const MIP_BELOW = 0.7

const scaleBounds = new WeakMap<Clip['props'], Map<string, number>>()

export class FrameRenderer {
  readonly three: THREE.WebGLRenderer
  readonly gl: WebGL2RenderingContext
  private fmt: ReturnType<typeof formats>
  private cam = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1)
  private scene = new THREE.Scene()
  private mesh: THREE.Mesh
  private quadMat: THREE.RawShaderMaterial
  private maskPreviewMat: THREE.RawShaderMaterial | null = null
  private outMat: THREE.RawShaderMaterial
  private shapeMat: THREE.RawShaderMaterial
  private pathMat: THREE.RawShaderMaterial
  private paintMat: THREE.RawShaderMaterial
  private wordPaintMat: THREE.RawShaderMaterial
  private paintShapeMat: THREE.RawShaderMaterial
  private blendMat: THREE.RawShaderMaterial
  private matteMat: THREE.RawShaderMaterial
  private cropMat: THREE.RawShaderMaterial
  private backdropMat: THREE.RawShaderMaterial
  private backdropUnderMat: THREE.RawShaderMaterial
  /** Картинка слоя «Маска»: белый пиксель, растянутый на кадр */
  private white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
  private camFull = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1)
  /** Свободные цели этого кадра */
  private freeTargets: THREE.WebGLRenderTarget[] = []
  private sizesUsed = new Set<string>()
  /** Камера прохода для цели не размером с кадр: окно с запасом */
  private viewCam = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1)
  private videos = new Map<string, VideoRes>()
  private images = new Map<string, ImageRes>()
  private texts = new Map<string, TextRes>()
  private shapes = new Map<string, ShapeRes>()
  private paths = new Map<string, PathRes>()
  private cutouts = new Map<string, CutoutRes>()
  /** Кадр файла, который видео показало последним */
  private shownFrame = new Map<string, number>()
  /** Карта глубины слоя для эффектов: RG8 16 бит и шкала кадра */
  private depthTexs = new Map<string, { tex: THREE.DataTexture; lut: THREE.DataTexture; w: number; h: number; key: string }>()
  private lines = new Map<string, LineRes>()
  private lineRaster: LineRaster
  private W = 0
  private H = 0
  private projectSize = { width: 1, height: 1 }
  private morph = new MorphPass()
  private space: SpaceRenderer
  private fx: FxRunner
  /** Что показывает холст */
  view: ViewInfo | null = null
  /** Для отладки: сколько раз видеослой не удалось показать (нет ни нового, ни прошлого кадра). */
  private previewFrames = new Map<number, { target: THREE.WebGLRenderTarget; boxes: ClipBox[]; view: ViewInfo; videos: VideoClip[] }>()
  private previewVideos: VideoClip[] | null = null
  private previewMat: THREE.RawShaderMaterial | null = null
  readonly stats = { cacheHits: 0, frames: 0, missing: 0, held: 0, uploads: 0, textRasters: 0, shapeRasters: 0, lineRasters: 0, lineShapes: 0, cutoutRasters: 0, fxRuns: 0, brushStrokes: 0, views: [] as string[] }

  constructor(
    readonly canvas: HTMLCanvasElement | OffscreenCanvas,
    opts: { alpha?: boolean } = {},
  ) {
    this.three = new THREE.WebGLRenderer({
      canvas,
      alpha: opts.alpha ?? true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    })
    const r = this.three
    // Контекст холста мог остаться от прошлого рендера
    r.resetState()
    r.outputColorSpace = THREE.LinearSRGBColorSpace
    r.toneMapping = THREE.NoToneMapping
    r.autoClear = false
    r.sortObjects = false
    r.setPixelRatio(1)
    this.gl = r.getContext() as WebGL2RenderingContext
    // Нужен пайплайну выреза, он работает в этом же контексте
    if (!this.gl.getExtension('EXT_color_buffer_float')) throw new Error('GPU не поддерживает float render targets (EXT_color_buffer_float)')
    this.fmt = formats(this.gl, !!this.gl.getExtension('OES_texture_float_linear'))

    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), 3))
    geo.setIndex([0, 1, 2, 2, 1, 3])
    const premultiplied = {
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    } as const
    this.quadMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: QUAD_VS,
      fragmentShader: QUAD_FS,
      uniforms: {
        uM: { value: new THREE.Matrix3() },
        uExpand: { value: new THREE.Vector2() },
        uTex: { value: null },
        uOpacity: { value: 1 },
        uOpaque: { value: false },
      },
      ...premultiplied,
    })
    this.outMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: OUTPUT_VS,
      fragmentShader: OUTPUT_FS,
      uniforms: { uTex: { value: null } },
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NoBlending,
    })
    this.shapeMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      // Проход на всю цель; v = 0 — верх, как у всех целей
      vertexShader: /* glsl */ `
        in vec3 position;
        out vec2 vUv;
        void main() {
          vUv = position.xy;
          gl_Position = vec4(position.xy * 2.0 - 1.0, 0.0, 1.0);
        }`,
      fragmentShader: SHAPE_FS,
      uniforms: {
        uTexSize: { value: new THREE.Vector2() },
        uHalf: { value: new THREE.Vector2() },
        uRadius: { value: 0 },
        uStroke: { value: 0 },
        uFill: { value: new THREE.Vector4() },
        uStrokeColor: { value: new THREE.Vector4() },
      },
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NoBlending,
    })
    this.pathMat = this.shapeMat.clone()
    this.pathMat.fragmentShader = PATH_FS
    this.pathMat.uniforms = { uTex: { value: null }, uFill: { value: new THREE.Vector4() }, uStrokeColor: { value: new THREE.Vector4() }, uCover: { value: false } }
    this.paintMat = this.shapeMat.clone()
    this.paintMat.fragmentShader = PAINT_FS
    this.paintMat.uniforms = { ...paintUniforms(), uTex: { value: null } }
    this.wordPaintMat = this.paintMat.clone()
    this.wordPaintMat.fragmentShader = WORD_PAINT_FS
    this.wordPaintMat.uniforms = { ...paintUniforms(), uTex: { value: null }, uWordMask: { value: null }, uWordColor: { value: new THREE.Vector4() }, uWordBackground: { value: new THREE.Vector4() } }
    this.paintShapeMat = this.shapeMat.clone()
    this.paintShapeMat.fragmentShader = PAINT_SHAPE_FS
    Object.assign(this.paintShapeMat.uniforms, paintUniforms())
    this.blendMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: /* glsl */ `
        in vec3 position;
        void main() {
          gl_Position = vec4(position.xy * 2.0 - 1.0, 0.0, 1.0);
        }`,
      fragmentShader: BLEND_FS,
      uniforms: {
        uBase: { value: null },
        uTop: { value: null },
        uMode: { value: 0 },
        uOpacity: { value: 1 },
        uFlip: { value: false },
        uReplace: { value: false },
        uMask: { value: null },
        uMasked: { value: false },
        uMatte: { value: null },
        uMatted: { value: false },
      },
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NoBlending,
    })
    this.matteMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: /* glsl */ `
        in vec3 position;
        void main() {
          gl_Position = vec4(position.xy * 2.0 - 1.0, 0.0, 1.0);
        }`,
      fragmentShader: MATTE_FS,
      uniforms: { uTex: { value: null }, uFlip: { value: false }, uLuma: { value: false }, uInvert: { value: false }, uOpacity: { value: 1 } },
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NoBlending,
    })
    this.white.needsUpdate = true
    this.cropMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: this.blendMat.vertexShader,
      fragmentShader: CROP_FS,
      uniforms: { uTex: { value: null }, uBy: { value: new THREE.Vector2() } },
      depthTest: false, depthWrite: false, side: THREE.DoubleSide, blending: THREE.NoBlending,
    })
    this.backdropMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: this.blendMat.vertexShader,
      fragmentShader: BACKDROP_FS,
      uniforms: { uBase: { value: null }, uFx: { value: null }, uCover: { value: null }, uMatte: { value: null }, uMatted: { value: false } },
      depthTest: false, depthWrite: false, side: THREE.DoubleSide, blending: THREE.NoBlending,
    })
    this.backdropUnderMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: this.blendMat.vertexShader,
      fragmentShader: BACKDROP_UNDER_FS,
      uniforms: { uBase: { value: null }, uFx: { value: null }, uCover: { value: null }, uMatte: { value: null }, uMatted: { value: false }, uUnder: { value: null } },
      depthTest: false, depthWrite: false, side: THREE.DoubleSide, blending: THREE.NoBlending,
    })
    this.mesh = new THREE.Mesh(geo, this.quadMat)
    this.mesh.frustumCulled = false
    this.mesh.matrixAutoUpdate = false
    this.scene.add(this.mesh)
    this.camFull.updateProjectionMatrix()
    r.setClearColor(0x000000, 0)
    this.space = new SpaceRenderer(r)
    this.fx = new FxRunner(r)
    this.lineRaster = new LineRaster(r)
  }

  // ---------------- проходы ----------------

  /** Один проход: материал рисуется в цель (null — холст). */
  private pass(mat: THREE.RawShaderMaterial, target: THREE.WebGLRenderTarget | null, cam: THREE.Camera = this.cam) {
    this.mesh.material = mat
    mat.uniformsNeedUpdate = true
    this.three.setRenderTarget(target)
    this.three.render(this.scene, cam)
  }

  /** Цель размером с кадр или, для окна с запасом за кадром, больше. Свободные цели других размеров, не нужные кадр, освобождаются в trimTargets */
  private acquire(w = this.W, h = this.H): THREE.WebGLRenderTarget {
    this.sizesUsed.add(`${w}x${h}`)
    const i = this.freeTargets.findIndex((t) => t.width === w && t.height === h)
    const rt =
      (i >= 0 ? this.freeTargets.splice(i, 1)[0] : undefined) ??
      new THREE.WebGLRenderTarget(w, h, {
        format: THREE.RGBAFormat,
        // Кадр собирается в плавающих числах: 8 бит только на выходе, с дизерингом
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        generateMipmaps: false,
        depthBuffer: false,
        stencilBuffer: false,
        colorSpace: THREE.NoColorSpace,
      })
    return rt
  }

  private clear(target: THREE.WebGLRenderTarget, r = 0, g = 0, b = 0, a = 0) {
    this.three.setRenderTarget(target)
    // Three.js сам домножает цвет очистки на альфу: всё в кадре премультиплировано
    this.three.setClearColor(new THREE.Color(r, g, b), a)
    this.three.clear(true, false, false)
  }

  /** Картинка на цель: прямоугольник в пикселях цели. Из-за y0 > y1 картинка переворачивается. */
  private drawQuad(target: THREE.WebGLRenderTarget, d: { tex: THREE.Texture; x0: number; y0: number; x1: number; y1: number }, opacity: number) {
    const sx = d.x1 - d.x0
    const sy = d.y1 - d.y0
    const u = this.quadMat.uniforms
    ;(u.uM.value as THREE.Matrix3).set(sx, 0, d.x0, 0, sy, d.y0, 0, 0, 1)
    ;(u.uExpand.value as THREE.Vector2).set(1.5 / Math.max(1e-3, Math.abs(sx)), 1.5 / Math.max(1e-3, Math.abs(sy)))
    u.uTex.value = d.tex
    u.uOpacity.value = opacity
    u.uOpaque.value = false
    this.pass(this.quadMat, target, this.camOf(target))
  }

  /** Проход в пикселях цели: у цели размером с кадр — прежняя камера, матрица та же до бита. */
  private camOf(target: THREE.WebGLRenderTarget) {
    if (target.width === this.W && target.height === this.H) return this.cam
    const c = this.viewCam
    if (c.right !== target.width || c.top !== target.height) {
      c.right = target.width
      c.top = target.height
      c.updateProjectionMatrix()
    }
    return c
  }

  /** Конец кадра: свободные цели размеров, которые в этом кадре не понадобились, кроме размера кадра. */
  private trimTargets() {
    this.freeTargets = this.freeTargets.filter((t) => {
      const keep = (t.width === this.W && t.height === this.H) || this.sizesUsed.has(`${t.width}x${t.height}`)
      if (!keep) t.dispose()
      return keep
    })
    this.sizesUsed.clear()
    this.space.trim()
  }

  /** Картинка на кадр с режимом наложения. Кадр при этом читается, поэтому результат идёт в новую цель, а старая освобождается. */
  private blendOnto(target: THREE.WebGLRenderTarget, top: THREE.Texture, mode: BlendMode, opacity: number, opts: { flip?: boolean; replace?: boolean; mask?: THREE.Texture | null; matte?: THREE.Texture | null } = {}) {
    const out = this.acquire(target.width, target.height)
    const u = this.blendMat.uniforms
    u.uBase.value = target.texture
    u.uTop.value = top
    u.uMode.value = BLEND_MODES.findIndex((m) => m.id === mode)
    u.uOpacity.value = opacity
    u.uFlip.value = !!opts.flip
    u.uReplace.value = !!opts.replace
    // Маска корректирующего и группы: где её нет, кадр остаётся до байта
    u.uMasked.value = !!opts.mask
    u.uMask.value = opts.mask ?? target.texture
    u.uMatted.value = !!opts.matte
    u.uMatte.value = opts.matte ?? target.texture
    this.pass(this.blendMat, out, this.camFull)
    this.freeTargets.push(target)
    return out
  }

  private mixOnto(target: THREE.WebGLRenderTarget, tex: THREE.Texture, cover: THREE.Texture, matte?: THREE.Texture, under?: THREE.Texture) {
    const mat = under ? this.backdropUnderMat : this.backdropMat
    const out = this.acquire(target.width, target.height), u = mat.uniforms
    u.uBase.value = target.texture
    u.uFx.value = tex
    u.uCover.value = cover
    u.uMatte.value = matte ?? cover
    u.uMatted.value = !!matte
    if (under) u.uUnder.value = under
    this.pass(mat, out, this.camFull)
    this.freeTargets.push(target)
    return out
  }

  // ---------------- текстуры слоёв ----------------

  private newRaw(): RawTex {
    const raw = createImageTexture(this.gl)
    const tex = new THREE.ExternalTexture(raw)
    return { raw, tex, w: 0, h: 0, mips: false, minMips: false }
  }

  private upload(t: RawTex, image: TexImageSource, w: number, h: number, premultiply: boolean) {
    const gl = this.gl
    gl.bindTexture(gl.TEXTURE_2D, t.raw)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiply)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    t.w = w
    t.h = h
    t.mips = false
  }

  /** Фильтр уменьшения: мипмапы, если слой показан заметно мельче текстуры. */
  private applyMips(t: RawTex, wantMips: boolean) {
    const gl = this.gl
    if (wantMips && !t.mips) {
      gl.bindTexture(gl.TEXTURE_2D, t.raw)
      gl.generateMipmap(gl.TEXTURE_2D)
      t.mips = true
    }
    if (wantMips !== t.minMips) {
      gl.bindTexture(gl.TEXTURE_2D, t.raw)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, wantMips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
      t.minMips = wantMips
    }
  }

  /** Где слой в кадре: центр и размер его рамки в пикселях цели, поворот оси X. Рисунок эффекта на фоне держится за слой, а не за кадр. */
  private anchorOf(n: FrameNode, box: LayerDraw['box'], kx: number, ky: number): FxAnchor {
    const { pose } = this.view!
    const size = this.projectSize
    const at = (x: number, y: number) => {
      const q = toScreen(pose, applyMat4(n.m4, x, y, 0), size)
      return [q.x * kx, q.y * ky]
    }
    const [sx, sy] = this.axisScale(n, kx, ky)
    const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2
    const o = at(cx, cy), along = at(cx + 32, cy)
    return { x: o[0], y: o[1], width: (box.x1 - box.x0) * sx, height: (box.y1 - box.y0) * sy, rotation: (Math.atan2(along[1] - o[1], along[0] - o[0]) * 180) / Math.PI }
  }

  /** Масштаб слоя на экране по его осям: пикселей вывода на единицу слоя. */
  private axisScale(n: FrameNode, kx: number, ky: number): [number, number] {
    const { pose } = this.view!
    const size = this.projectSize
    const at = (x: number, y: number) => {
      const q = toScreen(pose, applyMat4(n.m4, x, y, 0), size)
      return [q.x * kx, q.y * ky]
    }
    // Единица слоя мала для проекции: берём отрезок длиннее и делим
    const L = 32
    const o = at(0, 0)
    const a = at(L, 0)
    const b = at(0, L)
    return [Math.hypot(a[0] - o[0], a[1] - o[1]) / L, Math.hypot(b[0] - o[0], b[1] - o[1]) / L]
  }

  /** Экранный масштаб текстуры: сколько пикселей вывода приходится на тексель. */
  private screenScale(n: FrameNode, kx: number, ky: number, localW: number, localH: number, texW: number, texH: number) {
    const [ax, ay] = this.axisScale(n, kx, ky)
    return Math.max((ax * localW) / Math.max(1, texW), (ay * localH) / Math.max(1, texH))
  }

  private prepareVideo(n: FrameNode, c: VideoClip, sc: Scene, kx: number, ky: number): LayerDraw | null {
    const asset = sc.assets[c.assetId]
    if (asset?.kind === 'missing') return this.prepareImage(n, c.assetId, sc, kx, ky)
    if (asset?.kind !== 'video') return null
    const base = baseSize(asset, sc.project)
    const box = { x0: -base.w / 2, y0: -base.h / 2, x1: base.w / 2, y1: base.h / 2 }
    // Кадра может временно не быть (видео ищет кадр при перемотке или раскачивается при старте).
    // Тогда показываем последний готовый кадр слоя — без этого слой на миг пропадает и мигает.
    const v = sc.video(c)
    if (this.previewVideos) {
      const fullSize = v && !(typeof v.key === 'string' && v.key.startsWith('t'))
      if (fullSize && v.frame === frameAt(asset.frameTimes, srcTime(c, sc.time))) this.previewVideos.push(c)
      else this.previewVideos = null
    }
    if (!v) this.stats.held++
    if (v) this.shownFrame.set(c.id, v.frame)
    const frame = this.shownFrame.get(c.id)
    if (c.cutout?.applied) {
      const raw = v ? this.renderCutout(c, v, sc, base.w * this.maxScale(c, sc) * kx) : (this.cutouts.get(c.id)?.raw ?? null)
      if (!raw) {
        this.stats.missing++
        return { tex: null, ...box, opaque: false, box, key: '' }
      }
      return { tex: raw.tex, ...box, opaque: false, box, key: this.cutouts.get(c.id)?.key ?? '', frame }
    }
    let vt = this.videos.get(c.id)
    if (v) {
      if (!vt) {
        vt = { ...this.newRaw(), key: undefined }
        this.videos.set(c.id, vt)
      }
      const key = typeof v.key === 'number' && sc.preview ? `${asset.id}:frame:${v.frame}` : v.key
      if (vt.key !== key) {
        this.upload(vt, v.image, v.width, v.height, false)
        vt.key = key
        this.stats.uploads++
      }
    }
    if (!vt || vt.key === undefined) {
      this.stats.missing++
      return { tex: null, ...box, opaque: true, box, key: '' }
    }
    const vs = this.screenScale(n, kx, ky, base.w, base.h, vt.w, vt.h)
    this.applyMips(vt, vs < MIP_BELOW)
    return { tex: vt.tex, ...box, opaque: true, box, key: `v${vt.key}`, frame }
  }

  /** Модель: квадрат рамки со стороной меньшей стороны кадра при 100%, сама модель вписана в него наибольшим размером. */
  private prepareModel(n: FrameNode, c: ModelClip, sc: Scene, kx: number, ky: number): LayerDraw | null {
    const asset = sc.assets[c.assetId]
    if (asset?.kind === 'missing') return this.prepareImage(n, c.assetId, sc, kx, ky)
    if (asset?.kind !== 'model' || !modelData(asset.id)) {
      // Модель ещё грузится: такой кадр не годится в кэш
      this.previewVideos = null
      return null
    }
    const h = modelSide(sc.project) / 2
    const box = { x0: -h, y0: -h, x1: h, y1: h }
    return { tex: this.white, ...box, opaque: true, box, key: `o${asset.id}`, model: modelPlace(c, asset.id, modelMatrix(n.m4, h * 2), sc.time, sc.project.fps || 30) }
  }

  private prepareImage(n: FrameNode, assetId: string, sc: Scene, kx: number, ky: number): LayerDraw | null {
    const asset = sc.assets[assetId]
    if (asset?.kind !== 'image' && asset?.kind !== 'missing') return null
    const base = baseSize(asset, sc.project)
    const box = { x0: -base.w / 2, y0: -base.h / 2, x1: base.w / 2, y1: base.h / 2 }
    if (asset.kind === 'image' && canCut(n.clip) && n.clip.cutout?.applied) {
      const c = n.clip
      const raw = this.renderCutout(c, { image: asset.bitmap, key: asset.id, frame: 0, width: asset.width, height: asset.height }, sc, base.w * this.maxScale(c, sc) * kx)
      return { tex: raw.tex, ...box, opaque: false, box, key: this.cutouts.get(c.id)!.key }
    }
    // Вместо потерянного файла — заглушка: слой виден на холсте и в экспорте, его можно выделить и двигать
    const bitmap = asset.kind === 'image' ? asset.bitmap : missingBitmap(asset)
    let it = this.images.get(asset.id)
    if (!it || it.bitmap !== bitmap) {
      it ??= { ...this.newRaw(), bitmap }
      it.bitmap = bitmap
      this.upload(it, bitmap, bitmap.width, bitmap.height, true)
      this.images.set(asset.id, it)
    }
    const is = this.screenScale(n, kx, ky, base.w, base.h, it.w, it.h)
    this.applyMips(it, is < MIP_BELOW)
    // Ключ у заглушки свой: файл вернулся с тем же id, а результат эффектов считан по заглушке
    return { tex: it.tex, ...box, opaque: false, box, key: `${asset.kind === 'missing' ? 'm' : 'i'}${asset.id}` }
  }

  private prepareText(n: FrameNode, c: TextClip, sc: Scene, kx: number, ky: number): LayerDraw | null {
    const fps = sc.project.fps || 30
    const p = textParams(c, sc.time, fps, sc.clips, sc.project)
    // Линия в пространстве: растр — ровная строка без сдвига и затухания у концов, на кривую буквы ставит сетка
    const deep = p.path?.deep
    if (deep) p.path = { ...p.path!, deep: undefined, shift: 0, runEnd: undefined, ends: 'extend', reverse: false }
    const words = wordVisualAt(c, sc.time, fps)
    const trim = strokeTrim(c, sc.time, fps)
    if (words || painted(c) || trimmed(trim)) {
      p.coverage = true
      p.fill = '#ff0000'
      p.stroke = '#00ff00'
      if (c.strokeDir !== 'x' && trimmed(trim)) p.dash = { ...trim, glyphs: glyphStrokes(c, p), sequence: c.strokeDir === 'sequence' }
    }
    const scr = Math.max(...this.axisScale(n, kx, ky))
    const bucket = scaleBucket(scr * (c.textPath === 'ring' || deep ? 2 : 1))
    const animation = textAnimationAt(c, sc.time, fps)
    const originOf = (point?: { x: number; y: number }) => {
      const inverse = point ? invMat4(n.m4) : null
      const hit = point && inverse ? rayPlane(rayAt(framePose(sc.project), point.x, point.y, sc.project), applyMat4(n.m4, 0, 0, 0), v3.cross([n.m4[0], n.m4[1], n.m4[2]], [n.m4[4], n.m4[5], n.m4[6]])) : null
      const local = hit && inverse ? applyMat4(inverse, ...hit) : null
      return local ? { x: local[0], y: local[1] } : undefined
    }
    const origin = originOf(animation?.animation.origin), tailOrigin = originOf(animation?.tail?.animation.origin)
    const moving = (animation ? `|${JSON.stringify(animation)}|${sc.project.width}|${sc.project.height}${origin ? `|${origin.x}|${origin.y}` : ''}${tailOrigin ? `|tail|${tailOrigin.x}|${tailOrigin.y}` : ''}` : '') + (words ? `|words|${JSON.stringify(words)}` : '')
    const sig = textSig(c, p, bucket) + moving
    let t = this.texts.get(c.id)
    if (!t || t.sig !== sig) {
      const res = nestedTextStroke(params => params.pair || animation || words || hasTextPath(params) ? rasterAnimatedText(c, params, bucket, animation, sc.project.width, sc.project.height, origin, words, tailOrigin) : rasterText(c, params, bucket), p)
      if (!res) {
        const m = measureText(c, p)
        const box = { x0: -m.w / 2, y0: -m.h / 2, x1: m.w / 2, y1: m.h / 2 }
        // Пустой текст: рамка есть, рисовать нечего
        return { tex: null, ...box, opaque: false, box, key: '' }
      }
      t ??= { ...this.newRaw(), sig, halfW: 0, halfH: 0, boxW: 0, boxH: 0 }
      this.upload(t, res.canvas, res.canvas.width, res.canvas.height, true)
      if (res.wordMask) {
        t.wordMask ??= this.newRaw()
        this.upload(t.wordMask, res.wordMask, res.wordMask.width, res.wordMask.height, true)
      } else if (t.wordMask) {
        this.gl.deleteTexture(t.wordMask.raw)
        t.wordMask.tex.dispose()
        t.wordMask = undefined
      }
      t.sig = sig
      t.halfW = res.halfW
      t.halfH = res.halfH
      t.boxW = res.boxW
      t.boxH = res.boxH
      t.box = res.box
      this.texts.set(c.id, t)
      this.stats.textRasters++
    }
    // Силуэт не зависит от прозрачности цвета, как у фигуры: буквы с цветом 0% остаются областью эффекта.
    // При непрозрачных цветах силуэт — сама картинка, как раньше
    const solid = !p.coverage && c.fxTarget === 'back' ? { ...p, fill: opaqueCss(p.fill), stroke: opaqueCss(p.stroke) } : p
    if (solid !== p && (solid.fill !== p.fill || solid.stroke !== p.stroke)) {
      const coverSig = textSig(c, solid, bucket) + moving
      if (t.cover?.sig !== coverSig) {
        const res = nestedTextStroke(params => params.pair || animation || hasTextPath(params) ? rasterAnimatedText(c, params, bucket, animation, sc.project.width, sc.project.height, origin, undefined, tailOrigin) : rasterText(c, params, bucket), solid)
        if (res) {
          t.cover ??= { ...this.newRaw(), sig: '' }
          this.upload(t.cover, res.canvas, res.canvas.width, res.canvas.height, true)
          t.cover.sig = coverSig
          this.stats.textRasters++
        }
      }
    } else if (t.cover) {
      this.gl.deleteTexture(t.cover.raw)
      t.cover = undefined
    }
    return {
      tex: t.tex,
      cover: t.cover?.tex,
      x0: -t.halfW,
      y0: -t.halfH,
      x1: t.halfW,
      y1: t.halfH,
      opaque: false,
      box: t.box ?? { x0: -t.boxW / 2, y0: -t.boxH / 2, x1: t.boxW / 2, y1: t.boxH / 2 },
      key: t.sig,
      ...(c.textPath === 'ring' ? { ring: textRing(c, sc.time, fps) } : {}),
      ...(deep ? this.deepText(n, c, sc, deep, { x0: -t.halfW, y0: -t.halfH, x1: t.halfW, y1: t.halfH }, t.box ?? { x0: -t.boxW / 2, y0: -t.boxH / 2, x1: t.boxW / 2, y1: t.boxH / 2 }) : {}),
    }
  }

  /** Буквы на 3D-линии: сетка по буквам и рамка выделения лицом к камере вокруг них. */
  private deepText(n: FrameNode, c: TextClip, sc: Scene, deep: DeepCurve, quad: LayerDraw['box'], ink: LayerDraw['box']): Partial<LayerDraw> {
    const { curve, ink: pts } = deepTextMesh(c, sc.time, sc.project.fps || 30, sc.clips, sc.project, deep, quad, ink)
    const pose = this.view!.pose, D = facingDepth(pose, n.m4)
    const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
    for (const q of pts) {
      const rel = v3.sub(applyMat4(n.m4, ...q), pose.eye), k = D / Math.max(D * 0.02, v3.dot(rel, pose.forward))
      const x = v3.dot(rel, pose.right) * k, y = v3.dot(rel, pose.down) * k
      box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x); box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y)
    }
    if (!pts.length) Object.assign(box, { x0: -1, y0: -1, x1: 1, y1: 1 })
    return { curve, box, boxM4: facingMat4(pose, D) }
  }

  /** Самый большой масштаб слоя за весь клип (по ключам): вырез не пересоздаёт текстуры каждый кадр. */
  private maxScale(c: CutClip, sc: Scene) {
    const p = c.props.scale
    const of = (v: unknown) => Math.max(Math.abs((v as number[])[0]), Math.abs((v as number[])[1]))
    let own = p.keys.length ? Math.max(...p.keys.map((k) => of(k.v))) : of(p.v)
    if (p.split || hasBehaviors(p)) {
      const fps = sc.project.fps || 30, key = `${fps}|${c.animIn}|${c.duration}`
      let byKey = scaleBounds.get(c.props)
      const hit = byKey?.get(key)
      if (hit !== undefined) own = hit
      else {
        const [a, b] = keyWindow(c, fps)
        for (let f = a; f <= b; f++) own = Math.max(own, of(valueAt(c, 'scale', keyTime(c, f, fps), fps)))
        if (!byKey) scaleBounds.set(c.props, byKey = new Map())
        byKey.set(key, own)
      }
    }
    if (![c, ...transformAncestors(sc.clips, c)].some((x) => x.link)) return own
    const m = parentMat4(sc.clips, c, sc.time, sc.project.fps || 30, sc.project)
    return own * Math.max(Math.hypot(m[0], m[1], m[2]), Math.hypot(m[4], m[5], m[6]), Math.hypot(m[8], m[9], m[10]))
  }

  /** Вырез: пайплайн маски в текстуру размера, близкого к размеру на холсте. */
  private renderCutout(c: CutClip, v: SceneVideo, sc: Scene, shownW: number): RawTex {
    const subjects = sc.subjects.filter((s) => s.clipId === c.id)
    const getMask = (i: number) => masks.union(subjects, i)
    const k = Math.min(1, Math.max(0.05, shownW / v.width))
    const lw = Math.max(2, Math.round(v.width * k))
    const lh = Math.max(2, Math.round(v.height * k))
    let m = this.cutouts.get(c.id)
    if (!m) {
      m = { r: new Renderer(this.canvas, { gl: this.gl }), out: null, raw: null, key: '' }
      this.cutouts.set(c.id, m)
    }
    const key = `c${v.key}|${masks.generation}|${JSON.stringify(c.cutout!.matte)}|${lw}`
    if (c.kind === 'image' && m.key === key && m.raw) return m.raw
    if (!m.out || m.out.w !== lw || m.out.h !== lh) {
      m.out?.dispose()
      m.out = new Target(this.gl, lw, lh, [this.fmt.rgba8])
      // Своя текстура выреза идёт в Three.js без копии
      m.raw = { raw: m.out.t, tex: new THREE.ExternalTexture(m.out.t), w: lw, h: lh, mips: false, minMips: false }
    }
    this.stats.cutoutRasters++
    m.r.render(
      {
        source: v.image,
        sourceKey: `${c.id}:${v.key}`,
        sourceWidth: v.width,
        sourceHeight: v.height,
        maskIndex: getMask(v.frame) ? v.frame : -1,
        maskGeneration: masks.generation,
        getMask,
        matte: c.cutout!.matte,
        view: 'cutout',
        checker: false,
        width: lw,
        height: lh,
      },
      m.out,
    )
    m.key = key
    return m.raw!
  }

  /** Только сырой GL: следующий блок Three.js начинает с resetState. */
  private preparePath(n: FrameNode, c: ShapeClip, sc: Scene, kx: number, ky: number) {
    const fps = sc.project.fps || 30
    const trim = strokeTrim(c, sc.time, fps)
    const dash = c.strokeDir !== 'x' && trimmed(trim)
    if ((!c.geom || c.geom.kind === 'rect') && !dash) return
    const [sw, sh] = vecAt(c, 'size', sc.time, fps) as Vec3
    const w = Math.max(0, sw), h = Math.max(0, sh)
    const stroke = Math.max(0, numAt(c, 'strokeWidth', sc.time, fps))
    const b = Math.min(scaleBucket(Math.max(...this.axisScale(n, kx, ky))), 16380 / Math.max(1, w + stroke * 10, h + stroke * 10))
    const radius = c.geom.kind === 'rect' ? Math.max(0, Math.min(numAt(c, 'radius', sc.time, fps), w / 2, h / 2)) : 0
    const sig = `${JSON.stringify(c.geom)}|${w}|${h}|${stroke}|${b}${dash ? `|${radius}|${JSON.stringify(trim)}|${c.strokeDir}` : ''}`
    let r = this.paths.get(c.id)
    if (!r || r.sig !== sig) {
      const res = rasterShape(c.geom, w, h, stroke, b, radius, dash ? trim : undefined, c.strokeDir === 'sequence')
      r ??= { ...this.newRaw(), sig: '', halfW: 0, halfH: 0 }
      const gl = this.gl
      gl.bindTexture(gl.TEXTURE_2D, r.raw)
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, res.width, res.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, res.data)
      Object.assign(r, { sig, w: res.width, h: res.height, halfW: res.halfW, halfH: res.halfH })
      this.paths.set(c.id, r)
      this.stats.shapeRasters++
    }
  }

  private shadePath(c: ShapeClip, sc: Scene): LayerDraw {
    const r = this.paths.get(c.id)!
    const fps = sc.project.fps || 30
    const [w, h] = vecAt(c, 'size', sc.time, fps) as Vec3
    if (painted(c) || trimmed(strokeTrim(c, sc.time, fps))) {
      return this.shadePaint(c, sc, r, [w, h])
    }
    const fill = colorAt(c, 'fill', sc.time, fps), stroke = colorAt(c, 'stroke', sc.time, fps)
    const back = c.fxTarget === 'back'
    const sig = `${r.sig}|${fill}|${stroke}|${back}`
    let s = this.shapes.get(c.id)
    if (!s || s.sig !== sig) {
      if (s && s.rt.texture.type !== THREE.UnsignedByteType) { s.rt.dispose(); s.cover?.dispose(); s = undefined }
      const rt = s?.rt ?? new THREE.WebGLRenderTarget(r.w, r.h, { type: THREE.UnsignedByteType, depthBuffer: false, stencilBuffer: false, generateMipmaps: false, colorSpace: THREE.NoColorSpace })
      if (rt.width !== r.w || rt.height !== r.h) rt.setSize(r.w, r.h)
      const u = this.pathMat.uniforms
      u.uTex.value = r.tex
      ;(u.uFill.value as THREE.Vector4).fromArray(fill)
      ;(u.uStrokeColor.value as THREE.Vector4).fromArray(stroke)
      u.uCover.value = false
      this.pass(this.pathMat, rt, this.camFull)
      let cover = s?.cover
      if (back && s?.coverSig !== r.sig) {
        cover ??= rt.clone()
        if (cover.width !== r.w || cover.height !== r.h) cover.setSize(r.w, r.h)
        u.uCover.value = true
        this.pass(this.pathMat, cover, this.camFull)
      } else if (!back) { cover?.dispose(); cover = undefined }
      s = { rt, cover, coverSig: back ? r.sig : undefined, sig, halfW: r.halfW, halfH: r.halfH }
      this.shapes.set(c.id, s)
    }
    return { tex: s.rt.texture, cover: s.cover?.texture, x0: -r.halfW, y0: -r.halfH, x1: r.halfW, y1: r.halfH, opaque: false,
      box: { x0: -Math.max(0, w) / 2, y0: -Math.max(0, h) / 2, x1: Math.max(0, w) / 2, y1: Math.max(0, h) / 2 }, key: sig }
  }

  private shadePaint(c: ShapeClip | TextClip, sc: Scene, r: TextRes | PathRes, box: number[]): LayerDraw {
    const mask = 'wordMask' in r ? r.wordMask : undefined
    const mat = mask ? this.wordPaintMat : this.paintMat
    const u = mat.uniforms
    u.uTex.value = r.tex
    if (mask && c.kind === 'text') {
      u.uWordMask.value = mask.tex
      const words = wordVisualAt(c, sc.time, sc.project.fps || 30)!
      u.uWordColor.value.fromArray(words.color)
      u.uWordBackground.value.fromArray(words.backgroundColor)
    }
    const state = setPaintUniforms(u, c, sc.time, sc.project.fps || 30, [r.halfW * 2, r.halfH * 2], box)
    const back = c.fxTarget === 'back', sig = `${r.sig}|paint|${state}|${back}`
    let s = this.shapes.get(c.id)
    if (!s || s.sig !== sig) {
      if (s && s.rt.texture.type !== THREE.HalfFloatType) { s.rt.dispose(); s.cover?.dispose(); s = undefined }
      const rt = s?.rt ?? new THREE.WebGLRenderTarget(r.w, r.h, { type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false, generateMipmaps: false, colorSpace: THREE.NoColorSpace })
      if (rt.width !== r.w || rt.height !== r.h) rt.setSize(r.w, r.h)
      this.pass(mat, rt, this.camFull)
      let cover = s?.cover
      const coverSig = `${r.sig}|${c.fillPaint.on}|${c.strokePaint.on}|${c.strokeDir}|${JSON.stringify(strokeTrim(c, sc.time, sc.project.fps || 30))}`
      if (back && (!s?.cover || s.coverSig !== coverSig)) {
        cover ??= rt.clone()
        if (cover.width !== r.w || cover.height !== r.h) cover.setSize(r.w, r.h)
        u.uCover.value = true
        this.pass(mat, cover, this.camFull)
      } else if (!back) { cover?.dispose(); cover = undefined }
      s = { rt, cover, coverSig, sig, halfW: r.halfW, halfH: r.halfH }
      this.shapes.set(c.id, s)
    }
    return { tex: s.rt.texture, cover: s.cover?.texture, x0: -r.halfW, y0: -r.halfH, x1: r.halfW, y1: r.halfH, opaque: false,
      box: 'box' in r && r.box ? r.box : { x0: -box[0] / 2, y0: -box[1] / 2, x1: box[0] / 2, y1: box[1] / 2 }, key: sig }
  }

  /** Прежний SDF прямоугольника сохранён без изменения. */
  private prepareShape(n: FrameNode, c: ShapeClip, sc: Scene, kx: number, ky: number): LayerDraw {
    const fps = sc.project.fps || 30
    const trim = strokeTrim(c, sc.time, fps)
    if (c.geom && c.geom.kind !== 'rect' || c.strokeDir !== 'x' && trimmed(trim)) return this.shadePath(c, sc)
    const size = vecAt(c, 'size', sc.time, fps) as Vec3
    const w = Math.max(0, size[0])
    const h = Math.max(0, size[1])
    const box = { x0: -w / 2, y0: -h / 2, x1: w / 2, y1: h / 2 }
    const scr = Math.max(...this.axisScale(n, kx, ky))
    const b = Math.min(scaleBucket(scr), 16384 / Math.max(1, w, h))
    const radius = Math.max(0, Math.min(numAt(c, 'radius', sc.time, fps), Math.min(w, h) / 2))
    const stroke = Math.max(0, numAt(c, 'strokeWidth', sc.time, fps))
    const fill = colorAt(c, 'fill', sc.time, fps)
    const sColor = colorAt(c, 'stroke', sc.time, fps)
    const back = c.fxTarget === 'back'
    const paint = painted(c) || trimmed(trim)
    const mat = paint ? this.paintShapeMat : this.shapeMat
    const state = paint ? setPaintUniforms(mat.uniforms, c, sc.time, fps, [1, 1], [w, h]) : ''
    const coverSig = `${w}|${h}|${radius}|${stroke}|${b}`
    const sig = `${coverSig}|${fill}|${sColor}|${back}${paint ? `|paint|${state}` : ''}`
    let s = this.shapes.get(c.id)
    if (!s || s.sig !== sig) {
      // Половины — целые: центр слоя попадает на границу текселя
      const halfW = Math.ceil((w / 2 + stroke / 2) * b) + 2
      const halfH = Math.ceil((h / 2 + stroke / 2) * b) + 2
      const type = paint ? THREE.HalfFloatType : THREE.UnsignedByteType
      if (s && s.rt.texture.type !== type) { s.rt.dispose(); s.cover?.dispose(); s = undefined }
      const rt = s?.rt ?? new THREE.WebGLRenderTarget(halfW * 2, halfH * 2, { format: THREE.RGBAFormat, type, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: false, stencilBuffer: false, colorSpace: THREE.NoColorSpace })
      if (rt.width !== halfW * 2 || rt.height !== halfH * 2) rt.setSize(halfW * 2, halfH * 2)
      const u = mat.uniforms
      if (paint) u.uPaintExtent.value.set(halfW * 2 / b, halfH * 2 / b)
      ;(u.uTexSize.value as THREE.Vector2).set(halfW * 2, halfH * 2)
      ;(u.uHalf.value as THREE.Vector2).set((w / 2) * b, (h / 2) * b)
      u.uRadius.value = radius * b
      u.uStroke.value = stroke * b
      ;(u.uFill.value as THREE.Vector4).set(fill[0], fill[1], fill[2], fill[3])
      ;(u.uStrokeColor.value as THREE.Vector4).set(sColor[0], sColor[1], sColor[2], sColor[3])
      this.pass(mat, rt, this.camFull)
      let cover = s?.cover
      const silhouette = paint ? `${coverSig}|${c.fillPaint.on}|${c.strokePaint.on}|${JSON.stringify(trim)}|${c.strokeDir}` : coverSig
      if (back && (!s?.cover || s.coverSig !== silhouette)) {
        cover ??= rt.clone()
        if (cover.width !== rt.width || cover.height !== rt.height) cover.setSize(rt.width, rt.height)
        ;(u.uFill.value as THREE.Vector4).set(1, 1, 1, 1)
        ;(u.uStrokeColor.value as THREE.Vector4).set(1, 1, 1, 1)
        if (paint) u.uCover.value = true
        this.pass(mat, cover, this.camFull)
      } else if (!back) {
        cover?.dispose()
        cover = undefined
      }
      const rastered = s?.rasterSig !== coverSig
      s = { rt, cover, coverSig: back ? silhouette : undefined, rasterSig: coverSig, sig, halfW: halfW / b, halfH: halfH / b }
      this.shapes.set(c.id, s)
      if (!paint || rastered) this.stats.shapeRasters++
    }
    return { tex: s.rt.texture, cover: s.cover?.texture, x0: -s.halfW, y0: -s.halfH, x1: s.halfW, y1: s.halfH, opaque: false, box, key: sig }
  }

  /**
   * Линия: точки по длине на текущем масштабе, покрытие двумя проходами, окраска общим шейдером.
   * Каждая ступень пересчитывается только при смене своей подписи: геометрия, видимая часть, цвета.
   */
  private lineGeometry(n: FrameNode, c: LineClip, sc: Scene, kx: number, ky: number) {
    const fps = sc.project.fps || 30, t = sc.time
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
    const params = {
      width: Math.max(0, numAt(c, 'strokeWidth', t, fps)),
      widthStart: clamp(numAt(c, 'widthStart', t, fps, 1), 0, 1),
      widthEnd: clamp(numAt(c, 'widthEnd', t, fps, 1), 0, 1),
      taper: clamp(numAt(c, 'widthTaper', t, fps, 0), 0, 1),
      amp: Math.max(0, numAt(c, 'waveAmp', t, fps)),
      waveLength: Math.max(1, numAt(c, 'waveLength', t, fps, 170)),
      phase: phaseAt(c, 'waveSpeed', t, fps, 0, -50, 50),
      ease: clamp(numAt(c, 'waveEase', t, fps, 0.25), 0, 0.5),
    }
    let r = this.lines.get(c.id)
    // Шаг — два пикселя растра; растр не больше предела эффектов
    const limit = Math.min(8192, this.three.capabilities.maxTextureSize) - 8
    const path = pinnedPathAt(sc.clips, c, t, fps, sc.project)
    const z = lineDepthAt(c, t, fps, path.points.length)
    // Точки с глубиной: линия проецируется на плоскость к камере, её единицы — мира на этой глубине
    const pose = this.view!.pose, D = hasDepth(z) ? facingDepth(pose, n.m4) : 0
    let b = scaleBucket(D ? Math.max(kx, ky) * pose.zoom / D : Math.max(...this.axisScale(n, kx, ky)))
    const shapeOf = (b: number) => {
      const sig = `${JSON.stringify(path)}|${JSON.stringify(params)}|${b}${D ? `|${z.join(',')}|${n.m4.join(',')}|${pose.eye.join(',')}|${pose.forward.join(',')}|${pose.right.join(',')}|${pose.zoom}` : ''}`
      if (r?.shapeSig === sig) return r.shape
      this.stats.lineShapes++
      const p = D ? projectLine(path, z, params, n.m4, pose, D, 2 / b) : null
      const shape = p ? p.shape : lineShape(path, params, 2 / b)
      const deep = p ? { m4: facingMat4(pose, D), depth: p.depth, band: p.band, table: r?.deep?.table } : undefined
      if (!deep) r?.deep?.table?.dispose()
      if (r) Object.assign(r, { shapeSig: sig, shape, hit: lineHitPoints(shape), deep })
      else this.lines.set(c.id, r = { shapeSig: sig, shape, hit: lineHitPoints(shape), coverageSig: '', coverSig: '', sig: '', deep })
      return shape
    }
    const heads: HeadOptions = {
      heads: c.heads, width: params.width, round: c.cap === 'round',
      sizes: [Math.max(0, numAt(c, 'headStartSize', t, fps, 1)), Math.max(0, numAt(c, 'headEndSize', t, fps, 1))],
    }
    // Рамка — путь целиком и наконечники на его концах в полный рост: не прыгает, пока наконечник едет за прорисовкой
    const frameOf = (sh: LineShape): [number, number, number, number] => {
      let [x0, y0, x1, y1] = sh.bbox
      for (const h of placeHeads(sh, heads, 0, 1, 0, false).heads) {
        x0 = Math.min(x0, h.x - h.ext); y0 = Math.min(y0, h.y - h.ext); x1 = Math.max(x1, h.x + h.ext); y1 = Math.max(y1, h.y + h.ext)
      }
      return [x0, y0, x1, y1]
    }
    let shape = shapeOf(b)
    let [bx0, by0, bx1, by1] = frameOf(shape)
    const span = Math.max(bx1 - bx0, by1 - by0) + 8 / b
    if (span * b > limit) [bx0, by0, bx1, by1] = frameOf(shape = shapeOf(b = limit / span))
    r = r!
    const box = shape.n ? { x0: bx0, y0: by0, x1: bx1, y1: by1 } : { x0: 0, y0: 0, x1: 0, y1: 0 }
    return { r, shape, b, box, heads, limit, bx0, by0, bx1, by1, wave: params.amp > 0 || !!D, path }
  }

  /** Сырой GL заливки идёт перед resetState, как у готовых фигур. */
  private prepareLineFill(n: FrameNode, c: LineClip, sc: Scene, kx: number, ky: number) {
    if (!c.fillOn || !c.path.closed) return
    const { r, shape, b, limit, bx0, by0, bx1, by1, wave, path } = this.lineGeometry(n, c, sc, kx, ky)
    if (r.fillSig === r.shapeSig || !shape.n) return
    const w = Math.min(limit + 8, Math.ceil((bx1 - bx0) * b) + 4), h = Math.min(limit + 8, Math.ceil((by1 - by0) * b) + 4)
    const x0 = (bx0 + bx1 - w / b) / 2, y0 = (by0 + by1 - h / b) / 2
    r.fill ??= this.newRaw()
    this.upload(r.fill, rasterLineFill(path, shape, wave, w, h, b, x0, y0), w, h, false)
    r.fillSig = r.shapeSig
  }

  private prepareLine(n: FrameNode, c: LineClip, sc: Scene, kx: number, ky: number): LayerDraw {
    const fps = sc.project.fps || 30, t = sc.time
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
    const { r, shape, b, box, heads, limit, bx0, by0, bx1, by1 } = this.lineGeometry(n, c, sc, kx, ky)
    // Видимая часть: «Начало» и «Конец», внутри них — прорисовка появления и исчезновения; наконечники — на её концах
    const trim = strokeTrim(c, t, fps), anim = animAt(c, t, fps)
    const from = clamp(anim.drawStart, 0, 1), to = clamp(anim.drawEnd, 0, 1)
    const reveal = c.headsReveal === 'end' ? headPreview.get(c) ?? headWindow(heads.heads, trim.start, trim.end, from, to) : undefined
    const placed = placeHeads(shape, heads,
      reveal?.start ?? trim.start + (trim.end - trim.start) * from,
      reveal?.end ?? trim.start + (trim.end - trim.start) * to,
      trim.offset, true, reveal && reveal.remaining * shape.length, reveal?.progress)
    const spans = dashSpans(lineSpans(placed.s0, placed.s1, trim.offset, shape.closed), shape.length, numAt(c, 'dashLength', t, fps), numAt(c, 'dashGap', t, fps, 12))
    if (!shape.n || (!spans.length && !placed.heads.length)) return { tex: null, x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1, opaque: false, box, key: '', hit: r.hit }
    // Растр симметричен вокруг рамки: точка градиента в долях рамки совпадает с ручками на холсте.
    // Наконечник посреди изгиба может выйти за рамку — растр тогда шире, но середина та же
    const cx = (bx0 + bx1) / 2, cy = (by0 + by1) / 2
    let hx = (bx1 - bx0) / 2, hy = (by1 - by0) / 2
    for (const h of placed.heads) { hx = Math.max(hx, Math.abs(h.x - cx) + h.ext); hy = Math.max(hy, Math.abs(h.y - cy) + h.ext) }
    const w = Math.min(limit + 8, Math.ceil(2 * hx * b) + 4), h = Math.min(limit + 8, Math.ceil(2 * hy * b) + 4)
    const x0 = cx - w / b / 2, y0 = cy - h / b / 2
    const coverageSig = `${r.shapeSig}|${JSON.stringify(spans)}|${c.cap}${placed.heads.length ? `|${JSON.stringify(placed.heads)}|${w}x${h}` : ''}`
    if (!r.coverage || r.coverageSig !== coverageSig) {
      const d = lineDraw(shape, spans, c.cap === 'flat')
      const L = Math.max(1e-6, (r.deep?.band ?? shape.length) * b)
      r.coverage = sized(r.coverage, w, h)
      this.lineRaster.cover(d, { w, h, x0, y0, scale: b, closed: shape.closed, delta: (Math.PI * shape.maxR * b + 6) / L, reach: (2 * shape.maxR * b + 6) / L, heads: placed.heads }, r.coverage)
      r.coverageSig = coverageSig
      this.stats.lineRasters++
    }
    const u = this.lineRaster.paint.uniforms
    const state = setPaintUniforms(u, c, t, fps, [w / b, h / b], [Math.max(1e-6, bx1 - bx0), Math.max(1e-6, by1 - by0)])
    if (numAt(c, 'strokeWidth', t, fps) <= 0) u.uSOn.value = false
    const progress = clamp(((lineFillPreviews.get(c) ?? Math.min(anim.drawEnd, 1 - anim.drawStart)) - 0.72) / 0.28, 0, 1)
    const fill = !!(c.fillOn && shape.closed && r.fill)
    u.uFillTex.value = r.fill?.tex ?? null
    u.uFillProgress.value = fill ? progress * progress * (3 - 2 * progress) : 0
    const back = c.fxTarget === 'back', fillSig = `${fill}|${u.uFillProgress.value}`, sig = `${coverageSig}|${state}|${back}|${fillSig}`
    if (!r.rt || r.sig !== sig) {
      r.rt = sized(r.rt, w, h)
      this.lineRaster.shade(r.coverage.texture, r.rt, false, shape.closed)
      if (back && (!r.cover || r.coverSig !== `${coverageSig}|${state}|${fillSig}`)) {
        r.cover = sized(r.cover, w, h)
        this.lineRaster.shade(r.coverage.texture, r.cover, true, shape.closed)
        r.coverSig = `${coverageSig}|${state}|${fillSig}`
      } else if (!back) { r.cover?.dispose(); r.cover = undefined; r.coverSig = '' }
      r.sig = sig
    }
    return { tex: r.rt.texture, cover: r.cover?.texture, x0, y0, x1: x0 + w / b, y1: y0 + h / b, opaque: false, box, key: sig, hit: r.hit, hitFill: fill, ...(r.deep ? { m4: r.deep.m4, depth: { cover: r.coverage.texture, table: this.depthTable(r.deep, shape.closed, r.shapeSig), x0, y0, x1: x0 + w / b, y1: y0 + h / b } } : {}) }
  }

  /** Глубина линии по доле длины — текстура для шейдера: по ней вырез закрывает дальние участки. */
  private depthTable(deep: NonNullable<LineRes['deep']>, closed: boolean, shapeSig: string) {
    if (deep.table && deep.tableSig === `${closed}|${shapeSig}`) return deep.table
    if (!deep.table || deep.table.image.width !== deep.depth.length) {
      deep.table?.dispose()
      deep.table = new THREE.DataTexture(new Uint16Array(deep.depth.length * 4), deep.depth.length, 1, THREE.RGBAFormat, THREE.HalfFloatType)
      deep.table.minFilter = deep.table.magFilter = THREE.LinearFilter
    }
    deep.table.wrapS = closed ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping
    deep.tableSig = `${closed}|${shapeSig}`
    const data = deep.table.image.data as Uint16Array
    for (let i = 0; i < deep.depth.length; i++) data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = data[i * 4 + 3] = THREE.DataUtils.toHalfFloat(deep.depth[i])
    deep.table.needsUpdate = true
    return deep.table
  }

  /** Значения параметров работающих эффектов слоя в момент кадра. */
  private fxSteps(c: FrameNode['clip'], time: number, fps: number): FxStep[] {
    const a = animAt(c, time, fps)
    // Пластичность появления — скрытый шаг «Желе» до размытия: размывается уже изогнутая форма
    const first: FxStep[] = [
      ...(jellyActive(a) ? [{ def: jelly, values: jellyAnimValues(a, time - c.start) }] : []),
      ...(a.blur > 0 ? [{ def: gaussBlur, values: { amount: a.blur, repeat: 0 } as unknown as FxValues }] : []),
    ]
    return [...first, ...activeEffects(c).flatMap((e) => this.fxStep(c, e, time, fps))]
  }

  private proximitySteps(n: FrameNode, time: number, fps: number): FxStep[] {
    const steps = n.tf.appearance ? appearanceSteps(n.tf.appearance) : []
    for (const { group, weight } of n.tf.influences ?? []) {
      for (const e of group.effects) {
        if (!e.proximity || !e.enabled) continue
        const mix = weight * Math.min(1, numAt(group, proximityMixPath(e), time, fps, 1))
        if (mix > 0) for (const step of this.fxStep(group, e, time, fps)) steps.push({ ...step, mix })
      }
    }
    return steps
  }

  private fxStep(c: Clip, e: Clip['effects'][number], time: number, fps: number): FxStep[] {
    const def = effectDef(e.type)
    if (!def) return []
    const values = this.fxValues(c, e, def, time, fps)
    // Пока слой не появился, шаг нужен и без самого эффекта: впереди фронта пусто
    if (def.neutral?.(values) && !revealHides(values)) return []
    // Эффект по глубине: вне хода фронта и с зоной во всю сцену он целиком есть или его нет — без карты
    const pass = canRide(e.type) ? frontPassOf(c, e) : undefined
    let front: FxStep['front']
    if (pass?.type === 'depthZone') {
      if (!pass.enabled) return []
      const pv = this.fxValues(c, pass, depthZone, time, fps)
      if (zoneInactive(pv)) return []
      front = { key: pass.id, values: pv, zone: e.front!, fixed: true }
    } else if (pass?.enabled) {
      const pv = this.fxValues(c, pass, depthPass, time, fps)
      const use = frontUse(pv, e.front!)
      if (use === 'skip') return []
      if (use === 'mix') front = { key: pass.id, values: pv, zone: e.front! }
    }
    const masks = maskSteps(c, e.masks, time, fps)
    return [{ def, values, data: e.data, ...(masks.length ? { masks } : {}), ...(front ? { front } : {}) }]
  }

  /** Значения параметров эффекта в момент кадра со служебными: время клипа, фазы, стабилизация. */
  private fxValues(c: Clip, e: Clip['effects'][number], def: EffectDef, time: number, fps: number): FxValues {
    const values: Record<string, unknown> = {}
    const source = vignetteSource(c, e)
    for (const d of effectDefs(e.type, e.id)) {
      const key = d.path.slice(d.path.lastIndexOf('.') + 1)
      const path = source && VIGNETTE_SHAPE.includes(key) ? fxPath(source.type, source.id, key) : d.path
      const v = valueAt<Value>(c, path, time, fps, d.def as number)
      // Кривая с заходом за край не выводит за пределы параметра
      if (typeof v === 'number') values[key] = Math.min(d.max ?? Infinity, Math.max(d.min ?? -Infinity, v))
      else values[key] = d.type === 'color' ? (v as number[]).map((x) => Math.min(1, Math.max(0, x))) : v
    }
    // Фаза скорости, которая сейчас не действует (частота дрожания без дрожания), — ноль: иначе подпись кэша менялась бы каждый кадр
    def.params.forEach((p, i) => {
      if (!p.rate) return
      const d = effectDefs(e.type, e.id)[i]
      values[`${p.key}Phase`] = p.when && !p.when(values as FxValues) ? 0 : phaseAt(c, d.path, time, fps, d.def as number, d.min, d.max)
    })
    if (def.layerTime) values.t = lfAt(c, time, fps) / fps
    if (def.stabilize) Object.assign(values, stabValues(c, values, time))
    if (def.motion && (values.inertia as number) > 0 && (values.amount as number) > 0) {
      const m = jellyMotion(c, time, fps, this.projectSize, values.freq as number, values.damp as number)
      Object.assign(values, { mx: m.x, my: m.y, ms: m.s, mr: m.r })
    }
    if (def.clipProgress || def.clipTime) {
      const n = Math.floor((time - c.start) * fps + 1e-6), frames = Math.max(1, Math.round(c.duration * fps))
      if (def.clipProgress) values.cp = frames > 1 ? Math.min(1, Math.max(0, n / (frames - 1))) : 1
      if (def.clipTime) {
        values.ct = Math.min(frames - 1, Math.max(0, n)) / fps
        values.cd = (frames - 1) / fps
      }
    }
    return values as FxValues
  }

  private fxTime(sc: Scene) {
    return { time: sc.time, frame: Math.round(sc.time * (sc.project.fps || 30)), pixelRatio: sc.W / sc.project.width }
  }

  /** Координаты масок корректирующего слоя и группы: пиксели проекта от центра кадра. В окне с запасом рамка шире кадра. */
  private frameSpace(sc: Scene, W: number, v?: FrameView): MaskSpace {
    const { width: pw, height: ph } = sc.project
    if (!v) return { box: [-pw / 2, -ph / 2, pw / 2, ph / 2], px: W / pw }
    const k = W / pw
    return { box: [-pw / 2 - v.ox / k, -ph / 2 - v.oy / k, -pw / 2 + (v.w - v.ox) / k, -ph / 2 + (v.h - v.oy) / k], px: k }
  }

  private frameMask(n: FrameNode, sc: Scene, W: number, H: number, v?: FrameView) {
    const list = maskSteps(n.clip, n.clip.masks, sc.time, sc.project.fps || 30)
    return list.length ? this.fx.frameMask(`${n.clip.id}:frame`, list, this.frameSpace(sc, W, v), v?.w ?? W, v?.h ?? H) : null
  }

  /** Своя область корректирующего (06b) в пикселях окна: эффект строит из неё форму. Нет области или она пустая — undefined */
  private regionOf(n: FrameNode, sc: Scene, W: number, v: FrameView): FxRegion | undefined {
    const area = n.clip.masks.find((m) => m.area && m.enabled)
    const m = area && maskSteps(n.clip, [area], sc.time, sc.project.fps || 30)[0]
    if (!m || m.kind !== 'rect') return undefined
    const k = W / sc.project.width
    // Расширение маски — сдвиг контура: у скруглённого прямоугольника растут и половины, и скругление
    const hw = m.half[0] + m.expand, hh = m.half[1] + m.expand
    if (hw <= 0 || hh <= 0) return undefined
    return {
      x: (m.center[0] + sc.project.width / 2) * k + v.ox,
      y: (m.center[1] + sc.project.height / 2) * k + v.oy,
      width: hw * 2 * k,
      height: hh * 2 * k,
      radius: Math.max(0, m.round + m.expand) * k,
      rotation: (m.rot * 180) / Math.PI,
      feather: m.feather * k,
    }
  }

  /** Середина окна с запасом — в новую цель окна поменьше: точная копия. */
  private cropTo(big: THREE.Texture, from: FrameView, to: FrameView) {
    const out = this.acquire(to.w, to.h)
    this.cropMat.uniforms.uTex.value = big
    ;(this.cropMat.uniforms.uBy.value as THREE.Vector2).set(from.ox - to.ox, from.oy - to.oy)
    this.pass(this.cropMat, out, this.camFull)
    return out
  }

  /**
   * Обрезка: что оставить, в единицах слоя. Рамка выделения следует за ней. Доли берутся от нарисованной картинки, а не от рамки:
   * у фигуры с обводкой и у текста картинка шире рамки, и при первом же проценте вылезающее за рамку не исчезает скачком.
   */
  private applyCrop(c: FrameNode['clip'], d: LayerDraw, t: number, fps: number): [number, number, number, number] | null {
    if (!c.props.cropTop) return null
    const at = (path: string) => Math.min(1, Math.max(0, numAt(c, path, t, fps)))
    const top = at('cropTop')
    const right = at('cropRight')
    const bottom = at('cropBottom')
    const left = at('cropLeft')
    if (top <= 0 && right <= 0 && bottom <= 0 && left <= 0) return null
    const w = d.x1 - d.x0
    const h = d.y1 - d.y0
    const crop: [number, number, number, number] = [d.x0 + left * w, d.y0 + top * h, d.x1 - right * w, d.y1 - bottom * h]
    const b = d.box
    const x0 = Math.min(b.x1, Math.max(b.x0, crop[0]))
    const y0 = Math.min(b.y1, Math.max(b.y0, crop[1]))
    d.box = { x0, y0, x1: Math.max(x0, Math.min(b.x1, crop[2])), y1: Math.max(y0, Math.min(b.y1, crop[3])) }
    return crop
  }

  private visibleBox(n: FrameNode, box: LayerDraw['box']) {
    const { pose } = this.view!, size = this.projectSize
    const at = (x: number, y: number) => toScreen(pose, applyMat4(n.m4, x, y, 0), size)
    const a = at(box.x0, box.y0), b = at(box.x1, box.y0), c = at(box.x0, box.y1), d = at(box.x1, box.y1)
    // После поворота граница кадра косая в координатах слоя; целая сетка тогда привязана к самому слою.
    if (Math.abs(b.y - a.y) + Math.abs(c.x - a.x) + Math.abs(d.x - b.x) + Math.abs(d.y - c.y) > 1e-5) return
    const sx = b.x - a.x, sy = c.y - a.y
    if (Math.abs(sx) < 1e-6 || Math.abs(sy) < 1e-6) return
    const x = [-a.x / sx, (size.width - a.x) / sx].sort((a, b) => a - b)
    const y = [-a.y / sy, (size.height - a.y) / sy].sort((a, b) => a - b)
    const clamp = (v: number) => Math.min(1, Math.max(0, v))
    const out = {
      x0: box.x0 + clamp(x[0]) * (box.x1 - box.x0), x1: box.x0 + clamp(x[1]) * (box.x1 - box.x0),
      y0: box.y0 + clamp(y[0]) * (box.y1 - box.y0), y1: box.y0 + clamp(y[1]) * (box.y1 - box.y0),
    }
    return out.x1 > out.x0 && out.y1 > out.y0 ? out : undefined
  }

  /** Блок «Глубина» и «Края» для каждого листа кадра: чей блок действует и его поле в мировых Z. */
  private depthOf = new Map<FrameNode, LeafDepth>()
  private edgeFrame: { width: number; height: number } | null = null

  /**
   * Владелец блока — сам слой или ближайшая папка/карусель с ненулевым блоком. Границы: у карусели — по её пути,
   * у папки — по всем её слоям, у слоя — по его углам; переведённый старый эффект хранит свои (`depthRange`).
   */
  private prepareDepth(tree: FrameNode[], draws: Map<FrameNode, LayerDraw | null>, sc: Scene) {
    const out = new Map<FrameNode, LeafDepth>()
    this.edgeFrame = sc.project
    const t = sc.time, fps = sc.project.fps || 30, size = sc.project
    const owners = new Map<FrameNode, Owner | null>()
    const leaves = (n: FrameNode): FrameNode[] => n.children ? n.children.flatMap(leaves) : [n]
    const zs = (n: FrameNode) => {
      const d = draws.get(n)
      if (!d?.tex || n.clip.kind === 'mask') return []
      if (d.model) return modelCorners(d.model.asset, d.model.matrix).map(p => p[2])
      const m = d.m4 ?? n.m4, b = d.box
      return [[b.x0, b.y0], [b.x1, b.y0], [b.x0, b.y1], [b.x1, b.y1]].map(([x, y]) => applyMat4(m, x, y, 0)[2])
    }
    const ownerOf = (n: FrameNode): Owner | null => {
      if (owners.has(n)) return owners.get(n)!
      const c = n.clip, v = depthAt(c, t, fps)
      const places = c.kind === 'group' && c.carousel ? carouselPlaces(sc.clips, c, t, fps, size) : null
      const edge = places ? edgeValues(places.group, t, fps) : null
      let field: DepthField | null = null, top = 0
      if (v) {
        const cd = places ? carouselDepth(places, n.m4) : null
        let near = Infinity, far = -Infinity
        if (c.depthRange) [near, far] = c.depthRange
        else if (cd) ({ near, far } = cd)
        else for (const z of leaves(n).flatMap(zs)) { near = Math.min(near, z); far = Math.max(far, z) }
        field = depthField(v, near, far, cd && c.kind === 'group' && c.carousel?.focus !== 'free' ? cd.main : undefined)
      }
      // У карусели уровни размытия общие на все карточки: стыки ленты совпадают
      if (places) top = Math.hypot(field ? Math.max(sigmaAtZ(field, field.near), sigmaAtZ(field, field.far)) : 0, edge?.blur ?? 0)
      const o = field || edge ? { field, top, places, edge } : null
      owners.set(n, o)
      return o
    }
    // Фокус камеры: размытие всего 3D. Своё размытие блока «Глубина» остаётся, только если у владельца выбран «Свой»
    const cam = cameraOptics(sc.project, sc.clips, t, !!sc.peaking)
    const camSpan = new Map<FrameNode, { near: number; far: number } | null>()
    const spanOf = (g: FrameNode) => {
      if (!camSpan.has(g)) {
        const places = g.clip.kind === 'group' && g.clip.carousel ? carouselPlaces(sc.clips, g.clip, t, fps, size) : null
        camSpan.set(g, places && carouselDepth(places, g.m4))
      }
      return camSpan.get(g)!
    }
    const walk = (list: FrameNode[], chain: FrameNode[]) => {
      for (const n of list) {
        if (n.children) { walk(n.children, [...chain, n]); continue }
        let field: Owner | null = null, holder: FrameNode | null = null
        for (const a of [n, ...chain.slice().reverse()]) {
          const o = ownerOf(a)
          if (o?.field) { field = o; holder = a; break }
        }
        const parent = chain.at(-1), card = n.slot && parent ? ownerOf(parent) : null
        const edge = card?.edge ?? undefined
        let f = field?.field ?? null, top = card?.places ? card.top : field?.places ? field.top : 0
        const d = draws.get(n), m = d?.m4 ?? n.m4
        if (cam && d?.tex && (holder?.clip ?? n.clip).depthFocus !== 'own' && inCameraFocus(n.clip, chain.map(c => c.clip), m, !!n.slot)) {
          // Карточки карусели: предел и общие уровни — по её середине и краям, иначе на стыках ленты разная смесь
          const span = n.slot && parent ? spanOf(parent) : null, b = d.box
          const zc = span ? (span.near + span.far) / 2 : applyMat4(m, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, 0)[2]
          const c = cameraField(cam, m, zc)
          f = f ? { ...f, focus: c.focus, range: c.range, amount: c.amount, nearMul: c.nearMul, farMul: c.farMul, maxBlur: c.maxBlur, chroma: 0, stretch: 0, dim: 0, bokeh: c.bokeh, peak: c.peak } : c
          top = span ? Math.hypot(Math.max(sigmaAtZ(f, span.near), sigmaAtZ(f, span.far)), card?.edge?.blur ?? 0) : 0
        }
        if (f || edge) out.set(n, { field: f, top, edge })
      }
    }
    walk(tree, [])
    return out
  }

  /** Шаг размытия глубины и краёв: после эффектов слоя. Глубина пикселей — плоскость слоя или 49 точек ленты. */
  private depthStep(n: FrameNode, d: LayerDraw): FxStep | null {
    const info = this.depthOf.get(n)
    if (!info || !(info.field?.amount || info.field?.peak || info.edge)) return null
    if (d.model) {
      const bounds = modelCorners(d.model.asset, d.model.matrix).map(p => p[2])
      const r = depthStepValues({ field: info.field, zc: d.model.matrix[14], zx: 0, zy: 0, bounds, top: 0, joined: false })
      return r ? { def: depthBlur, values: r.values, data: r.data } : null
    }
    const { x0, y0, x1, y1 } = d.box, m = d.m4 ?? n.m4
    const ribbon = n.slot?.ribbon
    let table: number[] | undefined
    if (ribbon && info.field?.amount) {
      const frame = ribbonFrame(n.tf, this.projectSize)
      table = []
      for (let j = 0; j <= 48; j++) for (const y of [y0, y1]) table.push(applyMat4(m, ...ribbonLocal(ribbon, frame, x0 + j / 48 * (x1 - x0), y))[2])
    }
    // Направление наружу в осях карточки меняется и внутри неё. Сравнение двух концов
    // разворачивало смаз всей картинки на 180° при малейшем сдвиге через центр.
    let edge: EdgeAt | undefined
    if (info.edge) {
      const P = this.edgeFrame!, pose = framePose(P), frame = ribbon ? ribbonFrame(n.tf, this.projectSize) : null, yc = (y0 + y1) / 2
      const project = (x: number, y: number) => {
        const l = ribbon ? ribbonLocal(ribbon, frame!, x, y) : [x, y, 0] as const
        return toScreen(pose, applyMat4(m, l[0], l[1], l[2]), P)
      }
      const points = Array.from({ length: 9 }, (_, j) => project(x0 + j / 8 * (x1 - x0), yc))
      const dir: number[] = []
      const r = points.map((q, j) => {
        const x = 2 * q.x / P.width - 1, y = 2 * q.y / P.height - 1
        const a = points[Math.max(0, j - 1)], b = points[Math.min(8, j + 1)]
        const bottom = project(x0 + j / 8 * (x1 - x0), y1)
        const along = (dx: number, dy: number) => (x * dx + y * dy) / Math.max(1, Math.hypot(dx, dy))
        const u = along(b.x - a.x, b.y - a.y), v = along(bottom.x - q.x, bottom.y - q.y)
        const length = Math.max(0.1, Math.hypot(u, v))
        dir.push(u / length, v / length)
        return q.depth > 0 ? Math.max(Math.abs(x), Math.abs(y)) : 2
      })
      edge = { ...info.edge, r, dir }
    }
    const r = depthStepValues({
      field: info.field, zc: m[14] + m[2] * (x0 + x1) / 2 + m[6] * (y0 + y1) / 2, zx: m[2] * (x1 - x0), zy: m[6] * (y1 - y0),
      table, top: info.top, joined: !!ribbon?.joined, edge,
    })
    return r ? { def: depthBlur, values: r.values, data: r.data } : null
  }

  /** Карта глубины кадра слоя (видео, фото) или ближайшего готового; undefined — карты ещё нет. */
  private depthMapOf(c: Clip, d: LayerDraw, sc: Scene, steps: FxStep[]) {
    if (c.kind !== 'video' && c.kind !== 'image') return undefined
    const m = depthTex(c.assetId, c.kind === 'video' ? d.frame ?? depthFrameOf(c, sc.assets, sc.time) : 0)
    if (!m) return undefined
    let e = this.depthTexs.get(c.id)
    if (!e || e.w !== m.w || e.h !== m.h) {
      e?.tex.dispose()
      e?.lut.dispose()
      const tex = new THREE.DataTexture(m.bytes, m.w, m.h, THREE.RGFormat, THREE.UnsignedByteType)
      tex.unpackAlignment = 1
      const lut = new THREE.DataTexture(m.lut, 256, 1, THREE.RGBAFormat, THREE.HalfFloatType)
      lut.minFilter = lut.magFilter = THREE.LinearFilter
      e = { tex, lut, w: m.w, h: m.h, key: '' }
      this.depthTexs.set(c.id, e)
    }
    if (e.key !== m.key) {
      e.tex.image.data = m.bytes
      e.lut.image.data = m.lut
      e.tex.needsUpdate = e.lut.needsUpdate = true
      e.key = m.key
    }
    // Стабилизация двигает кадр внутри слоя: карта идёт тем же путём
    const stab = steps.find((s) => s.def.stabilize && s.values.ready)?.values
    return { tex: e.tex, lut: e.lut, w: e.w, h: e.h, stab, key: stab ? `${m.key}|${[0, 1, 2, 3, 4, 5].map((i) => stab[`a${i}`]).join(',')}` : m.key }
  }

  /** Обрезка и эффекты слоя: в его пространстве, до трансформа. Дальше слой — обычный квад с другой текстурой и прямоугольником. */
  private applyEffects(n: FrameNode, d: LayerDraw, sc: Scene, kx: number, ky: number) {
    const fps = sc.project.fps || 30
    const crop = this.applyCrop(n.clip, d, sc.time, fps)
    if (crop && (crop[2] <= crop[0] || crop[3] <= crop[1])) d.tex = null
    if (!d.tex) return
    const back = n.clip.fxTarget === 'back'
    let steps = back ? this.fxSteps({ ...n.clip, effects: [] }, sc.time, fps) : this.fxSteps(n.clip, sc.time, fps)
    if (n.tf.appearance || n.tf.influences) steps.push(...this.proximitySteps(n, sc.time, fps))
    const edge = n.slot ? undefined : layerEdgeAt(n.clip, sc.time, fps)
    if (edge) steps.push({ def: layoutEdge, values: edge as unknown as FxValues })
    const idx = trackIndex(sc.clips)
    for (const id of n.path) {
      const c = idx.byId.get(id)
      if (c?.kind !== 'group' || !c.fxOn) continue
      for (const e of c.effects) if (e.enabled && !e.proximity && effectDef(e.type)?.inherit) steps.push(...this.fxStep(c, e, sc.time, fps))
    }
    const { x0, y0, x1, y1 } = d.box, m = n.m4
    for (const s of steps) if (s.def.depth) Object.assign(s.values, {
      zc: m[14] + m[2] * (x0 + x1) / 2 + m[6] * (y0 + y1) / 2,
      zx: m[2] * (x1 - x0), zy: m[6] * (y1 - y0),
    })
    const deep = this.depthStep(n, d)
    if (deep) steps.push(deep)
    // Нейтральность по глубине известна только после матрицы: резкому слою не нужна пересэмплировка цели.
    steps = steps.filter(s => !s.def.depth || !s.def.neutral?.(s.values) || revealHides(s.values))
    if (back) d.cover ??= d.tex
    const masks = maskSteps(n.clip, n.clip.masks, sc.time, fps)
    if (!steps.length && !crop && !masks.length) return
    // С маской фильтрация входа снаружи должна остаться прежней. Выше родной плотности лишняя пересэмплировка тоже размывает вход.
    const sampleWidth = steps.some(s => s.masks?.length) ? 0 : Math.max(0, ...steps.map(s => s.def.sampleWidth?.(s.values) ?? 0))
    const axes = this.axisScale(n, kx, ky)
    const visibleBox = steps.some(s => s.def.frameBounds) ? this.visibleBox(n, d.box) : undefined
    const exact = visibleBox && sampleWidth === 0 && Math.abs(axes[0] - axes[1]) < 1e-6 && steps.some(s => s.def.pixelGrid?.(s.values))
    const b = exact ? axes[0] : scaleBucket(Math.max(...axes, Math.min(1, sampleWidth / Math.max(1, d.box.x1 - d.box.x0))))
    let pixelOffset: [number, number] | undefined
    let pixelPlane: [number, number, number, number] | undefined
    if (exact) {
      const at = (x: number, y: number) => toScreen(this.view!.pose, applyMat4(n.m4, x, y, 0), this.projectSize)
      const o = at(0, 0), x = at(32, 0), y = at(0, 32)
      const fract = (v: number) => v - Math.floor(v)
      pixelOffset = [Math.sign(x.x - o.x) * fract(o.x * kx), Math.sign(y.y - o.y) * fract(o.y * ky)]
      pixelPlane = [o.x * kx, o.y * ky, Math.sign(x.x - o.x), Math.sign(y.y - o.y)]
    }
    // Поворот в кадре — по оси X слоя в мире: одинаковый в любом виде редактора
    const rotation = (Math.atan2(n.m4[1], n.m4[0]) * 180) / Math.PI
    const at = this.fxTime(sc)
    const byDepth = steps.some((s) => s.def.depthMap || s.front || revealByDepth(s.values) || s.masks?.some((m) => m.kind === 'depth')) || masks.some((m) => m.kind === 'depth')
    const depth = byDepth ? this.depthMapOf(n.clip, d, sc, steps) : undefined
    // Эффект, который меняется сам, не должен замереть на неподвижной картинке
    const moving = steps.some((s) => s.def.animated?.(s.values)) ? at.frame : ''
    const sig = `${moving}|${depth?.key ?? ''}|${d.key}|${d.x0}|${d.y0}|${d.x1}|${d.y1}|${b}|${rotation.toFixed(3)}|${crop}|${d.box.x0}|${d.box.y0}|${d.box.x1}|${d.box.y1}|${JSON.stringify(steps.map((s) => [s.def.type, s.values, s.data, maskSignature(s.masks), s.front, s.mix]))}|${maskSignature(masks)}` + (visibleBox ? `|${JSON.stringify(visibleBox)}` : '') + (pixelPlane ? `|${pixelPlane}` : '')
    const c = n.clip
    const asset = c.kind === 'image' ? sc.assets[c.assetId] : undefined
    const solid = (d.opaque && !(c.kind === 'video' && c.cutout?.applied)) || (asset?.kind === 'image' && !(c.kind === 'image' && c.cutout?.applied) && isOpaque(asset.bitmap))
    const src = { tex: d.tex, x0: d.x0, y0: d.y0, x1: d.x1, y1: d.y1, opaque: d.opaque, solid, box: d.box, visibleBox, pixelOffset, pixelPlane, crop: crop ?? undefined, masks: masks.length ? masks : undefined, depthMap: depth }
    const r = this.fx.run(n.clip.id, sig, steps, src, b, b, rotation, at)
    if (back && d.cover) d.cover = this.fx.run(`${n.clip.id}:cover`, sig, [], { ...src, tex: d.cover, opaque: false }, b, b, rotation, at).tex
    d.tex = r.tex
    d.x0 = r.x0
    d.y0 = r.y0
    d.x1 = r.x1
    d.y1 = r.y1
    d.opaque = false
  }

  // ---------------- кадр ----------------

  get cachedFrames() { return this.previewFrames.keys() }

  clearPreviewFrames(affected: (frame: number) => boolean = () => true) {
    for (const [frame, entry] of this.previewFrames) {
      if (!affected(frame)) continue
      entry.target.dispose()
      this.previewFrames.delete(frame)
    }
  }

  /** Сколько кадров холста помещается в бюджет кэша */
  get previewCapacity() {
    return Math.max(1, Math.min(PREVIEW_MAX, Math.floor(PREVIEW_BUDGET / (this.canvas.width * this.canvas.height * 4))))
  }

  /** Окно памяти вокруг плейхеда: вперёд втрое больше, чем назад. Кадры вне окна уступают место первыми */
  previewWindow(focus: number, total: number) {
    const cap = this.previewCapacity
    let back = Math.min(focus, Math.floor(cap / 4))
    const ahead = Math.min(total - focus, cap - back)
    back = Math.min(focus, cap - ahead)
    return { from: focus - back, to: focus + ahead }
  }

  hasPreview(frame: number) { return this.previewFrames.has(frame) }

  private evictPreview(focus: number) {
    const cost = (f: number) => (f >= focus ? f - focus : (focus - f) * 3)
    while (this.previewFrames.size > this.previewCapacity) {
      let worst = focus
      for (const f of this.previewFrames.keys()) if (cost(f) > cost(worst)) worst = f
      this.clearPreviewFrames((f) => f === worst)
    }
  }

  private showPreview(target: THREE.WebGLRenderTarget) {
    this.previewMat ??= new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: OUTPUT_VS.replace('vec2(position.x, 1.0 - position.y)', 'position.xy'),
      fragmentShader: 'precision highp float; in vec2 vUv; uniform sampler2D uTex; out vec4 o; void main() { o = texture(uTex, vUv); }',
      uniforms: { uTex: { value: null } }, depthTest: false, depthWrite: false,
    })
    this.previewMat.uniforms.uTex.value = target.texture
    this.pass(this.previewMat, null, this.camFull)
  }

  private showFrame(target: THREE.WebGLRenderTarget) {
    this.outMat.uniforms.uTex.value = target.texture
    this.pass(this.outMat, null, this.camFull)
  }

  /** Рисует сцену. Возвращает рамки видимых слоёв снизу вверх (для выделения мышью). */
  render(sc: Scene): ClipBox[] {
    const gl = this.gl
    if (gl.isContextLost()) return []
    const outputW = sc.W, outputH = sc.H
    if (sc.supersample) sc = { ...sc, W: outputW * 2, H: outputH * 2 }
    const { W, H, project: p } = sc
    if (W !== this.W || H !== this.H || this.canvas.width !== outputW || this.canvas.height !== outputH) this.resize(W, H, outputW, outputH)
    const frameNumber = Math.round(sc.time * (p.fps || 30))
    if (sc.cachePreview) {
      const cached = this.previewFrames.get(frameNumber)
      if (cached && !gl.isContextLost()) {
        this.stats.cacheHits++
        // Декодер должен идти за плейхедом и при показе готовых кадров, иначе на выходе из кэша поток отстанет.
        if (sc.playing) for (const c of cached.videos) sc.video(c)
        this.view = cached.view
        if (!sc.background) this.showPreview(cached.target)
        return cached.boxes
      }
    }
    this.previewVideos = sc.cachePreview && sc.cacheKeep !== false ? [] : null
    this.stats.frames++
    // Окна с запасом за кадром этого кадра: w×h+ox+oy
    this.stats.views = []
    const editing = !!sc.view && sc.view.mode !== 'frame'
    const size = editing ? (sc.viewSize ?? p) : p
    const kx = W / size.width
    const ky = H / size.height
    const ev = evalFrame(sc.clips, p, sc.time)
    const tree = ev.tree
    const fps = p.fps || 30
    const shot = framePose(p)
    const pose = sc.view ? viewPose(sc.view, shot) : shot
    this.projectSize = size
    this.view = { pose, framePose: shot, free: editing, size }

    // Текстуры слоёв: сырой GL (кадры, текст, вырез) — отдельным блоком, потом Three.js забывает своё состояние
    const draws = new Map<FrameNode, LayerDraw | null>()
    const walkRaw = (nodes: FrameNode[]) => {
      for (const n of nodes) {
        if (n.children) walkRaw(n.children)
        else if (n.clip.kind === 'video') draws.set(n, this.prepareVideo(n, n.clip, sc, kx, ky))
        else if (n.clip.kind === 'image') draws.set(n, this.prepareImage(n, n.clip.assetId, sc, kx, ky))
        else if (n.clip.kind === 'text') draws.set(n, this.prepareText(n, n.clip, sc, kx, ky))
        else if (n.clip.kind === 'model') draws.set(n, this.prepareModel(n, n.clip, sc, kx, ky))
        else if (n.clip.kind === 'shape') this.preparePath(n, n.clip, sc, kx, ky)
        else if (n.clip.kind === 'line') this.prepareLineFill(n, n.clip, sc, kx, ky)
      }
    }
    walkRaw(tree)
    this.three.resetState()
    const walkShapes = (nodes: FrameNode[]) => {
      for (const n of nodes) {
        if (n.children) walkShapes(n.children)
        else if (n.clip.kind === 'shape') draws.set(n, this.prepareShape(n, n.clip, sc, kx, ky))
        else if (n.clip.kind === 'line') draws.set(n, this.prepareLine(n, n.clip, sc, kx, ky))
        else if (n.clip.kind === 'text' && draws.get(n)?.tex && (this.texts.get(n.clip.id)?.wordMask || painted(n.clip) || trimmed(strokeTrim(n.clip, sc.time, fps)))) {
          const t = this.texts.get(n.clip.id)!
          const painted = this.shadePaint(n.clip, sc, t, [t.boxW, t.boxH, t.box ? (t.box.x0 + t.box.x1) / 2 : 0, t.box ? (t.box.y0 + t.box.y1) / 2 : 0])
          if (n.clip.textPath === 'ring') painted.ring = textRing(n.clip, sc.time, fps)
          draws.set(n, painted)
        }
        else if (n.clip.kind === 'mask') {
          // Слой «Маска» — белый прямоугольник размером с кадр, его ограничивают маски: как solid с маской в AE
          const w = sc.project.width / 2
          const h = sc.project.height / 2
          draws.set(n, { tex: this.white, x0: -w, y0: -h, x1: w, y1: h, opaque: true, box: { x0: -w, y0: -h, x1: w, y1: h }, key: 'mask' })
        }
      }
    }
    walkShapes(tree)
    const walkFx = (nodes: FrameNode[]) => {
      for (const n of nodes) {
        if (n.children) walkFx(n.children)
        else {
          const d = draws.get(n)
          // Эффекты модели — к её картинке в кадре, своим проходом при сборке стопки
          if (d && !d.model) this.applyEffects(n, d, sc, kx, ky)
        }
      }
    }
    this.depthOf = this.prepareDepth(tree, draws, sc)
    walkFx(tree)

    // Сборка стопки
    let frame = this.acquire()
    const [r, g, b, a] = editing ? parseColor('#0c0c0c') : parseColor(p.background)
    this.clear(frame, r, g, b, a)
    const batches = new Map<FrameNode, number>()
    let batchId = 0
    // Окно вывода: кадр. Папка, которой эффекты просят запас за кадром, рисует содержимое в окно шире, кадр в нём прежний
    const top: FrameView = { w: W, h: H, ox: 0, oy: 0 }
    // Со стороны смотрят, как всё устроено: смаз только в камере и экспорте
    const blurOn = !editing && p.motionBlur && (p.shutterAngle > 0 || (p.trailFrames > 0 && p.trailGain > 0))
    const plans = new Map<FrameNode, ReturnType<typeof blurPlan>>()
    const bendOf = (n: FrameNode): SpaceItem['bend'] => {
      const b = n.clip.props.bend ? vecAt(n.clip, 'bend', sc.time, fps) : [0, 0, 0]
      const x = b[0] * Math.PI / 180 + (n.slot?.bend[0] ?? 0), y = b[1] * Math.PI / 180 + (n.slot?.bend[1] ?? 0)
      return x || y ? [x, y] : undefined
    }
    const planOf = (n: FrameNode, d: LayerDraw) => {
      if (!(blurOn && n.blur && d.tex) || d.model || n.slot?.ribbon || bendOf(n) || d.ring || d.m4 || d.curve) return null
      if (!plans.has(n)) plans.set(n, blurPlan({ clips: sc.clips, clip: n.clip, project: p, W, H, t: sc.time, rect: d }))
      return plans.get(n)!
    }
    const spaceCtx = (grid: boolean, v: FrameView) => ({ pose, project: p, size, W, H, clips: sc.clips, time: sc.time, active: ev.lights, grid, blurMax: sc.blurMax, view: v === top ? undefined : v })
    const allNodes = new Map<string, FrameNode>()
    const indexNodes = (list: FrameNode[]) => { for (const n of list) { allNodes.set(n.clip.id, n); if (n.children) indexNodes(n.children) } }
    indexNodes(tree)
    /** Объект внутри кольца, 3D-линии или текста на ней в этом кадре: виден и уже вырезан */
    const ringSubjects = new Map<FrameNode, FrameNode | null>()
    const subjectOf = (n: FrameNode) => {
      const d = draws.get(n)
      if (!d?.ring && !d?.depth && !d?.curve) return null
      if (!ringSubjects.has(n)) {
        const c = ringSubject(n.clip, sc.clips, c => allNodes.has(c.id) && !!this.cutouts.get(c.id)?.raw)
        ringSubjects.set(n, c ? allNodes.get(c.id)! : null)
      }
      return ringSubjects.get(n)!
    }
    const subjectItem = (n: FrameNode): SpaceItem['subject'] => {
      const source = subjectOf(n)
      const asset = source && canCut(source.clip) ? sc.assets[source.clip.assetId] : null
      const base = asset && 'width' in asset ? baseSize(asset, sc.project) : null
      if (!source || !base) return undefined
      return { tex: this.cutouts.get(source.clip.id)!.raw!.tex, opacity: source.tf.opacity, m4: source.m4, x0: -base.w / 2, y0: -base.h / 2, x1: base.w / 2, y1: base.h / 2 }
    }
    const itemOf = (n: FrameNode, d: LayerDraw): SpaceItem => ({ model: d.model, clip: n.clip, tex: d.tex!, x0: d.x0, y0: d.y0, x1: d.x1, y1: d.y1, m4: d.m4 ?? n.m4, opacity: n.tf.opacity, opaque: d.opaque, blur: planOf(n, d), bend: bendOf(n), ribbon: n.slot?.ribbon ? { data: n.slot.ribbon, frame: ribbonFrame(n.tf, p), ink: [d.box.x0, d.box.x1] } : undefined, ring: d.ring, subject: subjectItem(n), depth: d.depth, curve: d.curve, shade: this.depthOf.get(n)?.field, dim: n.slot?.dim })
    /** Где в кадре то, что нарисуют слои, в пикселях кадра, со смазом. За камерой — без границ */
    const extentOf = (nodes: FrameNode[]) => {
      const e = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
      const put = (x: number, y: number) => {
        e.x0 = Math.min(e.x0, x)
        e.y0 = Math.min(e.y0, y)
        e.x1 = Math.max(e.x1, x)
        e.y1 = Math.max(e.y1, y)
      }
      const add = (n: FrameNode) => {
        if (n.children) return n.children.forEach(add)
        const d = draws.get(n)
        if (!d?.tex || n.clip.kind === 'mask') return
        const border = n.slot?.ribbon ? Array.from({ length: 49 }, (_, j) => [d.y0, d.y1].map(y => ribbonLocal(n.slot!.ribbon!, ribbonFrame(n.tf, p), d.x0 + j / 48 * (d.x1 - d.x0), y))).flat() : [[d.x0, d.y0, 0], [d.x1, d.y0, 0], [d.x1, d.y1, 0], [d.x0, d.y1, 0]]
        for (const [x, y, z] of border) {
          const q = toScreen(pose, applyMat4(n.m4, x, y, z), size)
          if (q.depth <= 0) {
            put(-Infinity, -Infinity)
            put(Infinity, Infinity)
            return
          }
          put(q.x * kx, q.y * ky)
        }
        const plan = planOf(n, d)
        if (!plan) return
        put(plan.box[0], plan.box[1])
        put(plan.box[2], plan.box[3])
      }
      nodes.forEach(add)
      return e
    }
    const MAX_SIDE = Math.min(8192, this.three.capabilities.maxTextureSize)
    /**
     * Окно шире v на запас need пикселей за каждым краем, но не дальше содержимого (рамка e в пикселях кадра) и не больше половины кадра.
     * Содержимому у самого края — пара пикселей за ним: эффекту виден край формы. Запас кратен 32: цели не пересоздаются на каждом кадре, отступы чётные.
     */
    const overView = (v: FrameView, need: number, e: { x0: number; y0: number; x1: number; y1: number }): FrameView => {
      need = Math.min(need, W / 2)
      if (need <= 0 || e.x0 > e.x1) return v
      const side = (beyond: number) => (beyond > -1 ? Math.ceil(Math.min(need, Math.max(0, beyond) + 2) / 32) * 32 : 0)
      const fit = (a: number, b: number, room: number) => (a + b <= room ? [a, b] : [Math.floor((a * room) / (a + b) / 32) * 32, Math.floor((b * room) / (a + b) / 32) * 32])
      const [l, r] = fit(side(-(e.x0 + v.ox)), side(e.x1 + v.ox - v.w), MAX_SIDE - v.w)
      const [t, bt] = fit(side(-(e.y0 + v.oy)), side(e.y1 + v.oy - v.h), MAX_SIDE - v.h)
      if (!l && !t && !r && !bt) return v
      const out = { w: v.w + l + r, h: v.h + t + bt, ox: v.ox + l, oy: v.oy + t }
      this.stats.views.push(`${out.w}x${out.h}+${out.ox}+${out.oy}`)
      return out
    }
    // Окно кадра — прежние координаты масок до бита
    const fsp = (v: FrameView) => this.frameSpace(sc, W, v === top ? undefined : v)
    const fmask = (n: FrameNode, v: FrameView) => this.frameMask(n, sc, W, H, v === top ? undefined : v)
    /** Кадр внутри окна: рамка «самого слоя» для эффектов папки и корректирующего */
    const boxIn = (v: FrameView) => ({ x0: v.ox, y0: v.oy, x1: v.ox + W, y1: v.oy + H })
    const areaBox = (g: FxRegion) => {
      const c = Math.abs(Math.cos((g.rotation * Math.PI) / 180)), s = Math.abs(Math.sin((g.rotation * Math.PI) / 180))
      const hx = (g.width * c + g.height * s) / 2 + g.feather, hy = (g.width * s + g.height * c) / 2 + g.feather
      return { x0: g.x - hx, y0: g.y - hy, x1: g.x + hx, y1: g.y + hy }
    }
    /** Запас для формы, которой нет в картинке (силуэт фона, своя область): окно p внутри v → отступы для FxRunner */
    const padsOf = (v: FrameView, p: FrameView): [number, number, number, number] => [p.ox - v.ox, p.oy - v.oy, p.w - p.ox - (v.w - v.ox), p.h - p.oy - (v.h - v.oy)]
    // Маска по другому слою — только в кадре камеры и экспорте. Источники ищутся, только если такие маски есть: обычный путь не меняется
    const matteUse = !editing && sc.clips.some((c) => c.matteFrom) ? matteSources(tree, sc.clips) : null
    /** Покрытие источника — одно на кадр и окно, сколько бы слоёв его ни брали */
    const covers = new Map<string, THREE.WebGLRenderTarget | null>()
    /** Покрытие для слоя: undefined — маска не действует, null — слоя не видно (источника в кадре нет). */
    const matteOf = (n: FrameNode, v: FrameView): THREE.Texture | null | undefined => {
      const m = n.clip.matteFrom
      if (!matteUse || !m) return undefined
      const state = matteState(sc.clips, m, sc.time)
      if (state === 'off') return undefined
      const src = state === 'on' ? matteUse.nodes.get(m.track) : undefined
      const key = `${m.track}|${m.mode}|${m.invert}|${v.w}x${v.h}+${v.ox}+${v.oy}`
      if (src && !covers.has(key)) covers.set(key, coverOf(src, m, v))
      const rt = src ? covers.get(key) : null
      // Нет маски — нет слоя, как в AE; с инверсией виден весь
      return rt ? rt.texture : m.invert ? undefined : null
    }
    /** Источник один в чистую цель, из него — покрытие. Папка-источник собирается целиком, её непрозрачность — к покрытию. */
    const coverOf = (src: FrameNode, m: MatteFrom, v: FrameView): THREE.WebGLRenderTarget | null => {
      let tex: THREE.Texture
      let flip = false
      let release: () => void
      if (src.children) {
        const blank = this.acquire(v.w, v.h)
        this.clear(blank)
        const rt = drawNodes(src.children, blank, false, v)
        tex = rt.texture
        release = () => this.freeTargets.push(rt)
      } else {
        const d = draws.get(src)
        if (!d?.tex) return null
        const rt = this.space.render([itemOf(src, d)], spaceCtx(false, v))
        tex = rt.texture
        flip = true
        release = () => this.space.release(rt)
      }
      const out = this.acquire(v.w, v.h)
      const u = this.matteMat.uniforms
      u.uTex.value = tex
      u.uFlip.value = flip
      u.uLuma.value = m.mode === 'luma'
      u.uInvert.value = m.invert
      u.uOpacity.value = src.children ? src.tf.opacity : 1
      this.pass(this.matteMat, out, this.camFull)
      release()
      return out
    }
    /** Возвращает цель с результатом: режим наложения её подменяет. v — окно цели. */
    const morphBoxes = new Map<FrameNode, ReturnType<MorphPass['render']> | null>()
    const compositeTargets: THREE.WebGLRenderTarget[] = []
    const drawNodes = (nodes: FrameNode[], target: THREE.WebGLRenderTarget, root = true, v: FrameView = top, solo?: FrameNode): THREE.WebGLRenderTarget => {
      // Подряд идущие слои, сквозь неизолированные группы, — одна сцена; группа-картинка разделяет её
      let batch: SpaceItem[] = []
      let grid = root && !!sc.grid && editing
      // Силуэты нарисованных слоёв снизу вверх: корректирующему со светом нужны объекты над фоном
      const seen: SpaceItem[] = []
      // Порядок рисования листьев и кольца, ждущие своего объекта выше по стопке
      const order = new Map<FrameNode, number>()
      const number = (list: FrameNode[]) => { for (const n of list) { order.set(n, order.size); if (n.children) number(n.children) } }
      number(nodes)
      const waiting: [FrameNode, FrameNode][] = []
      let settled = false
      const contains = (n: FrameNode, s: FrameNode): boolean => n === s || !!n.children?.some(c => contains(c, s))
      const flush = () => {
        if (!batch.length && !grid) return
        const rt = this.space.render(batch, spaceCtx(grid, v))
        grid = false
        batch = []
        batchId++
        // Цель сцены — снизу вверх, как у GL: выводится с переворотом
        this.drawQuad(target, { tex: rt.texture, x0: 0, y0: v.h, x1: v.w, y1: 0 }, 1)
        this.space.release(rt)
      }
      const walk = (list: FrameNode[]) => {
        const scoped = new Map<FrameNode, FrameNode[]>()
        if (!editing) for (const a of list) {
          if (a.clip.kind !== 'adjust' || a.clip.scope === 'all' || a.tf.opacity <= 0.001) continue
          if (!this.fxSteps(a.clip, sc.time, fps).length && a.clip.blend === 'normal') continue
          const track = adjustTrack(sc.clips, a.clip)
          const node = list.find((n) => n.clip.track === track && canAdjust(n.clip))
          if (node) scoped.set(node, [...(scoped.get(node) ?? []), a])
        }
        /** Окно для слоя или папки с корректирующими на него: запас, который просят их эффекты, в пределах содержимого и своих областей */
        const viewFor = (n: FrameNode, own: FxStep[], px: number) => {
          let need = overscanOf(own, px, { width: v.w, height: v.h })
          const e = extentOf([n])
          for (const a of scoped.get(n) ?? []) {
            const more = overscanOf(this.fxSteps(a.clip, sc.time, fps), kx, { width: v.w, height: v.h })
            const area = more > 0 ? this.regionOf(a, sc, W, top) : undefined
            if (area) {
              const q = areaBox(area)
              e.x0 = Math.min(e.x0, q.x0); e.y0 = Math.min(e.y0, q.y0); e.x1 = Math.max(e.x1, q.x1); e.y1 = Math.max(e.y1, q.y1)
            }
            need = Math.max(need, more)
          }
          return overView(v, need, e)
        }
        const applyScoped = (n: FrameNode, input: THREE.WebGLRenderTarget, nv: FrameView) => {
          let up = input
          for (const a of scoped.get(n) ?? []) {
            const matte = matteOf(a, nv)
            if (matte === null) continue
            const steps = this.fxSteps(a.clip, sc.time, fps)
            const tex = steps.length ? this.fx.run(a.clip.id, `${this.stats.frames}:${batchId}`, steps, { tex: up.texture, x0: 0, y0: 0, x1: nv.w, y1: nv.h, box: boxIn(nv), opaque: false, frameSource: true, beneath: true, region: this.regionOf(a, sc, W, nv), space: fsp(nv) }, 1, kx, 0, this.fxTime(sc), { width: nv.w, height: nv.h, real: true }).tex : up.texture
            up = this.blendOnto(up, tex, a.clip.blend, a.tf.opacity, { replace: true, mask: fmask(a, nv), matte })
          }
          return up
        }
        const hidden = new Set<FrameNode>()
        const pairs = new Map<FrameNode, SpaceItem>()
        const links = new Map<FrameNode, FrameNode>()
        const incoming = new Set<FrameNode>()
        for (const n of list) {
          const c = n.clip
          if (!c.morph || !canMorph(c) || matteUse?.sources.has(c.track)) continue
          const dest = list.find(x => x.clip.track === c.morph!.track)
          if (!dest || dest === n || incoming.has(dest) || !canMorph(dest.clip) || matteUse?.sources.has(dest.clip.track)) continue
          if (!draws.get(n)?.tex || !draws.get(dest)?.tex) continue
          links.set(n, dest)
          incoming.add(dest)
        }
        // Идём от начала цепочки независимо от порядка дорожек. Пока идёт
        // одно превращение, все последующие слои остаются скрытыми.
        for (const rootNode of links.keys()) {
          if (incoming.has(rootNode)) continue
          let n = rootNode
          while (links.has(n) && numAt(n.clip, 'morphProgress', sc.time, fps) >= 1) {
            hidden.add(n)
            n = links.get(n)!
          }
          const dest = links.get(n)
          if (!dest) continue
          for (let tail: FrameNode | undefined = dest; tail; tail = links.get(tail)) hidden.add(tail)
          const a = draws.get(n)!, b = draws.get(dest)!
          const progress = numAt(n.clip, 'morphProgress', sc.time, fps)
          // На концах оригиналы проходят обычный путь без пересэмплирования.
          if (progress <= 0) continue
          const result = this.morph.render(itemOf(n, a), itemOf(dest, b), sc.time, fps, progress, kx, ky, p.width, p.height, (mat, w, h) => {
            const rt = this.acquire(w, h)
            this.pass(mat, rt, this.camFull)
            compositeTargets.push(rt)
            return rt.texture
          })
          pairs.set(n, result)
          morphBoxes.set(n, result)
        }
        // Контур берём с проекции уже оформленного слоя. В отдельном проходе сам
        // источник не вырезает фон повторно, а его содержимое и маски остаются.
        type Cut = { source: FrameNode; step: FxStep; id: string }
        const cuts = new Map<FrameNode, Cut[]>()
        const below = new Map<FrameNode, Cut[]>()
        if (!editing) for (const [i, source] of list.entries()) {
          const c = source.clip
          if (!c.fxOn || source === solo || source.tf.opacity <= 0.001 || hidden.has(source) || matteUse?.sources.has(c.track)) continue
          for (const e of c.effects) {
            if (e.type !== 'knockout' || !e.enabled) continue
            const [step] = this.fxStep(c, e, sc.time, fps)
            if (!step) continue
            const to = e.data ? list.find((n, j) => j < i && n.clip.track === e.data) : source
            if (!to) continue
            const map = e.data ? cuts : below
            map.set(to, [...(map.get(to) ?? []), { source, step, id: e.id }])
          }
        }
        const keepMask = ({ source, step, id }: Cut, view: FrameView) => {
          const blank = this.acquire(view.w, view.h)
          this.clear(blank)
          const silhouette = drawNodes([source], blank, false, view, source)
          const key = `${source.clip.id}:knockout:${id}:${view.w}x${view.h}+${view.ox}+${view.oy}`
          const values = { ...step.values, sourceOpacity: source.tf.opacity } as unknown as FxValues
          const mask = this.fx.run(key, String(this.stats.frames), [{ def: step.def, values }],
            { tex: silhouette.texture, x0: 0, y0: 0, x1: view.w, y1: view.h, opaque: false, frameSource: true },
            1, kx, 0, this.fxTime(sc), { width: view.w, height: view.h, real: true })
          this.freeTargets.push(silhouette)
          return mask.tex
        }
        const layerMatte = (n: FrameNode, view: FrameView) => {
          let matte = matteOf(n, view)
          const list = cuts.get(n)
          if (!list || matte === null) return matte
          for (const cut of list) {
            const keep = keepMask(cut, view)
            if (!matte) { matte = keep; continue }
            const blank = this.acquire(view.w, view.h)
            this.clear(blank)
            const combined = this.blendOnto(blank, keep, 'normal', 1, { matte })
            compositeTargets.push(combined)
            matte = combined.texture
          }
          return matte
        }
        const drawOne = (n: FrameNode) => {
          if (hidden.has(n)) { morphBoxes.set(n, null); return }
          // Слой «Маска» в кадре не виден никогда, источник маски по слою — пока маска действует. Рамка и попадание остаются
          if (n.clip.kind === 'mask' || matteUse?.sources.has(n.clip.track)) {
            if (!n.children) batches.set(n, batchId)
            return
          }
          const all = below.get(n)
          if (all) for (const cut of all) {
            flush()
            const keep = keepMask(cut, v)
            const blank = this.acquire(v.w, v.h)
            if (root) this.clear(blank, r, g, b, a)
            else this.clear(blank)
            const previous = target
            target = this.blendOnto(blank, previous.texture, 'normal', 1, { matte: keep })
            this.freeTargets.push(previous)
          }
          if (n.children) {
            if (!n.isolate && !scoped.has(n) && !cuts.has(n)) {
              walk(n.children)
              return
            }
            if (n.tf.opacity <= 0.001) return
            const groupMatte = layerMatte(n, v)
            if (groupMatte === null) return
            flush()
            // Эффекты группы — к собранной картинке, в экранных координатах
            // Маски группы — в координатах кадра: со стороны кадра нет, как и для корректирующего
            const steps = this.fxSteps(n.clip, sc.time, fps).map((s) => (editing && s.masks ? { ...s, masks: undefined } : s))
            const px = Math.max(...this.axisScale(n, kx, ky))
            // Эффектам нужно то, что за кадром: содержимое рисуется в окно шире, кадр в нём прежний
            const nv = viewFor(n, steps, px)
            // Группа-картинка: содержимое в свою цель, в тех же экранных координатах, потом непрозрачность к картинке целиком
            const blank = this.acquire(nv.w, nv.h)
            this.clear(blank)
            const rt = drawNodes(n.children, blank, false, nv)
            // Содержимое рисовалось только что: кэш здесь ни к чему
            const tex = steps.length ? this.fx.run(`${n.clip.id}:group`, `${this.stats.frames}:${batchId}`, steps, { tex: rt.texture, x0: 0, y0: 0, x1: nv.w, y1: nv.h, box: boxIn(nv), opaque: false, space: fsp(nv) }, 1, px, 0, this.fxTime(sc), { width: nv.w, height: nv.h, real: true }).tex : rt.texture
            if (scoped.has(n)) {
              // Собственные эффекты, маски и непрозрачность папки входят во вход коррекции
              const up = this.acquire(nv.w, nv.h)
              this.clear(up)
              const mask = fmask(n, nv)
              const masked = this.blendOnto(up, tex, 'normal', n.tf.opacity, { mask, matte: nv === v ? groupMatte : layerMatte(n, nv) })
              const out = applyScoped(n, masked, nv)
              const shown = nv === v ? out : this.cropTo(out.texture, nv, v)
              target = this.blendOnto(target, shown.texture, n.clip.blend, 1)
              this.freeTargets.push(rt, out)
              if (shown !== out) this.freeTargets.push(shown)
              return
            }
            let shown = tex
            if (nv !== v) {
              // Эффекты отработали, запас больше не нужен: в окно — середина
              const cropped = this.cropTo(tex, nv, v)
              this.freeTargets.push(cropped)
              shown = cropped.texture
            }
            const mask = editing ? null : fmask(n, v)
            if (n.clip.blend === 'normal' && !mask && !groupMatte) this.drawQuad(target, { tex: shown, x0: 0, y0: 0, x1: v.w, y1: v.h }, n.tf.opacity)
            else target = this.blendOnto(target, shown, n.clip.blend, n.tf.opacity, { mask, matte: groupMatte })
            this.freeTargets.push(rt)
            return
          }
          if (n.clip.kind === 'adjust') {
            // В свободном виде кадра нет: действовать не на что
            if (editing || n.tf.opacity <= 0.001 || n.clip.scope !== 'all') return
            const steps = this.fxSteps(n.clip, sc.time, fps)
            // Без эффектов режим наложения работает с самим кадром: «Экран» осветляет, «Умножение» затемняет
            if (!steps.length && n.clip.blend === 'normal') return
            const adjustMatte = layerMatte(n, v)
            if (adjustMatte === null) return
            flush()
            // Под «Всё ниже» картинки за кадром нет: запас — только форме своей области, за краем кадра — правило «За краем»
            const region = this.regionOf(n, sc, W, v)
            const need = region ? overscanOf(steps, kx, { width: v.w, height: v.h }) : 0
            const rv = region && need > 0 ? overView(v, need, areaBox(region)) : v
            // Объекты — всё нарисованное ниже, кроме самого нижнего слоя-фона; силуэт без освещения, в окне с запасом
            let objects: THREE.WebGLRenderTarget | undefined
            if (seen.length > 1 && steps.some((s) => s.def.objects?.(s.values))) {
              const rt = this.space.render(seen.slice(1), spaceCtx(false, rv))
              objects = this.acquire(rv.w, rv.h)
              this.clear(objects)
              this.drawQuad(objects, { tex: rt.texture, x0: 0, y0: rv.h, x1: rv.w, y1: 0 }, 1)
              this.space.release(rt)
            }
            const tex = steps.length ? this.fx.run(n.clip.id, `${this.stats.frames}:${batchId}`, steps, { tex: target.texture, x0: 0, y0: 0, x1: v.w, y1: v.h, box: boxIn(v), opaque: false, beneath: true, region, space: fsp(rv), objects: objects?.texture }, 1, kx, 0, this.fxTime(sc), { width: v.w, height: v.h, pad: rv === v ? undefined : padsOf(v, rv) }).tex : target.texture
            if (objects) this.freeTargets.push(objects)
            target = this.blendOnto(target, tex, n.clip.blend, n.tf.opacity, { replace: true, mask: fmask(n, v), matte: adjustMatte })
            return
          }
          const d = draws.get(n)
          if (!d) return
          const plan = planOf(n, d)
          const pair = pairs.get(n)
          const visible = d.tex && (pair || n.tf.opacity > 0.001 || plan)
          const matte = visible ? layerMatte(n, v) : undefined
          // Режиму и маске по слою нужен готовый фон: слой выходит из общей сцены и рисуется один
          const blended = visible && matte !== null && (n.clip.blend !== 'normal' || !!matte || scoped.has(n) || !!d.ring || !!d.m4 || !!d.curve)
          if (blended) flush()
          batches.set(n, batchId)
          if (!visible || matte === null) return
          const item = pair ?? itemOf(n, d)
          seen.push({ ...item, tex: pair?.tex ?? d.cover ?? d.tex!, opaque: false, clip: { ...item.clip, material: { receivesLight: false, castsShadow: false, receivesShadow: false } } })
          // Модель с эффектами или масками — своим проходом той же камерой, эффекты к её картинке в кадре. Глубины с соседями здесь нет
          const modelDeep = d.model ? this.depthStep(n, d) : null
          const modelSteps = d.model ? [...this.fxSteps(n.clip, sc.time, fps), ...this.proximitySteps(n, sc.time, fps), ...(modelDeep ? [modelDeep] : [])] : []
          if (d.model && (modelSteps.length || (!editing && n.clip.masks.length))) {
            flush()
            batches.set(n, batchId)
            const px = Math.max(...this.axisScale(n, kx, ky))
            const nv = viewFor(n, modelSteps, px)
            const rt = this.space.render([item], spaceCtx(false, nv))
            const blank = this.acquire(nv.w, nv.h)
            this.clear(blank)
            const flat = this.blendOnto(blank, rt.texture, 'normal', 1, { flip: true })
            this.space.release(rt)
            if (modelDeep) (modelDeep.data as DepthStepData).world = this.space.modelDepth(n.clip.id, nv.w, nv.h)
            const tex = modelSteps.length ? this.fx.run(`${n.clip.id}:model`, `${this.stats.frames}:${batchId}`, modelSteps, { tex: flat.texture, x0: 0, y0: 0, x1: nv.w, y1: nv.h, box: boxIn(nv), opaque: false, space: fsp(nv) }, 1, px, 0, this.fxTime(sc), { width: nv.w, height: nv.h, real: true }).tex : flat.texture
            let shown = tex
            if (nv !== v) {
              const cropped = this.cropTo(tex, nv, v)
              this.freeTargets.push(cropped)
              shown = cropped.texture
            }
            target = this.blendOnto(target, shown, n.clip.blend, 1, { mask: editing ? null : fmask(n, v), matte: matte ?? undefined })
            this.freeTargets.push(flat)
            batchId++
            return
          }
          const backSteps = !editing && n.clip.fxTarget === 'back' ? this.fxSteps({ ...n.clip, enter: null, exit: null }, sc.time, fps) : []
          if (backSteps.length) {
            flush()
            batches.set(n, batchId)
            // Силуэт в кадре: та же проекция, обрезка, маски и смаз, но без освещения. Эффектам нужна вся форма — в окне с запасом
            const sv = overView(v, overscanOf(backSteps, kx, { width: v.w, height: v.h }), extentOf([n]))
            const coverItem = { ...item, tex: d.cover ?? d.tex!, opaque: false, clip: { ...item.clip, material: { receivesLight: false, castsShadow: false, receivesShadow: false } } }
            const rt = this.space.render([coverItem], spaceCtx(false, sv))
            let cover = this.acquire(sv.w, sv.h)
            this.clear(cover)
            this.drawQuad(cover, { tex: rt.texture, x0: 0, y0: sv.h, x1: sv.w, y1: 0 }, 1)
            this.space.release(rt)
            const at = this.anchorOf(n, d.box, kx, ky)
            const back = this.fx.run(`${n.clip.id}:back`, `${this.stats.frames}:${batchId}`, backSteps, { tex: target.texture, x0: 0, y0: 0, x1: v.w, y1: v.h, box: boxIn(v), opaque: false, solid: true, frameSource: true, beneath: true, space: fsp(sv), cover: cover.texture, anchor: { ...at, x: at.x + v.ox, y: at.y + v.oy } }, 1, kx, 0, this.fxTime(sc), { width: v.w, height: v.h, pad: sv === v ? undefined : padsOf(v, sv) })
            if (sv !== v) {
              this.freeTargets.push(cover)
              cover = this.cropTo(cover.texture, sv, v)
            }
            target = this.mixOnto(target, back.tex, cover.texture, matte ?? undefined, back.under)
            this.freeTargets.push(cover)
          }
          if (!blended) {
            batch.push(item)
            return
          }
          // Корректирующим на этот слой может понадобиться запас за кадром
          const nv = scoped.has(n) ? viewFor(n, [], kx) : v
          const rt = this.space.render([item], spaceCtx(false, nv))
          if (scoped.has(n)) {
            const blank = this.acquire(nv.w, nv.h)
            this.clear(blank)
            // texelFetch переворачивает без лишнего пересэмплирования сглаженного края
            const up = this.blendOnto(blank, rt.texture, 'normal', 1, { flip: true })
            this.space.release(rt)
            let masked = up
            const nm = nv === v ? matte : layerMatte(n, nv)
            if (nm) {
              const blank = this.acquire(nv.w, nv.h)
              this.clear(blank)
              masked = this.blendOnto(blank, up.texture, 'normal', 1, { matte: nm })
              this.freeTargets.push(up)
            }
            let out = applyScoped(n, masked, nv)
            if (nv !== v) {
              this.freeTargets.push(out)
              out = this.cropTo(out.texture, nv, v)
            }
            if (n.clip.blend === 'normal') {
              const blank = this.acquire(v.w, v.h)
              this.clear(blank)
              const flipped = this.blendOnto(blank, out.texture, 'normal', 1, { flip: true })
              // Та же геометрия вывода, что у обычной сцены: направление прямоугольника меняет округление покрытия края
              this.drawQuad(target, { tex: flipped.texture, x0: 0, y0: v.h, x1: v.w, y1: 0 }, 1)
              this.freeTargets.push(flipped)
            } else target = this.blendOnto(target, out.texture, n.clip.blend, 1)
            this.freeTargets.push(out)
            batchId++
            return
          }
          // Цель сцены — снизу вверх. Непрозрачность уже в картинке: смаз считает её сам
          target = this.blendOnto(target, rt.texture, n.clip.blend, 1, { flip: true, matte })
          this.space.release(rt)
          batchId++
        }
        for (const n of list) {
          const s = subjectOf(n)
          // Кольцо ложится над своим объектом, где бы тот ни был в стопке: что впереди, решает глубина в шейдере
          if (s && !settled && (order.get(s) ?? -1) > order.get(n)!) {
            waiting.push([n, s])
            continue
          }
          drawOne(n)
          for (const w of waiting.filter(([, s]) => contains(n, s))) {
            waiting.splice(waiting.indexOf(w), 1)
            drawOne(w[0])
          }
        }
      }
      walk(nodes)
      // Объект так и не встретился: кольцо остаётся наверху своей сцены
      settled = true
      walk(waiting.splice(0).map(([n]) => n))
      flush()
      return target
    }
    frame = drawNodes(tree, frame)
    this.freeTargets.push(...compositeTargets)
    for (const rt of covers.values()) if (rt) this.freeTargets.push(rt)

    for (const [node, item] of morphBoxes) {
      if (!item) draws.delete(node)
      else {
        const d = draws.get(node)!
        draws.set(node, { ...d, boxM4: item.m4, box: item.box })
      }
    }
    const boxes = collectBoxes(tree, draws, pose, size, batches)
    const show = !sc.background
    // В кэш — только точный кадр: видео своим кадром
    if (this.previewVideos) {
      const target = new THREE.WebGLRenderTarget(outputW, outputH, {
        type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: false, stencilBuffer: false,
        minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, colorSpace: THREE.NoColorSpace,
      })
      this.outMat.uniforms.uTex.value = frame.texture
      this.pass(this.outMat, target, this.camFull)
      this.previewFrames.get(frameNumber)?.target.dispose()
      this.previewFrames.set(frameNumber, { target, boxes, view: this.view, videos: this.previewVideos })
      if (show) this.showPreview(target)
      // Память полна: место освобождают кадры дальше всего от плейхеда (позади — в первую очередь)
      this.evictPreview(sc.cacheFocus ?? frameNumber)
    } else if (show) {
      this.showFrame(frame)
    }
    this.freeTargets.push(frame)

    this.cleanup(sc)
    this.trimTargets()
    this.stats.fxRuns = this.fx.runs
    this.stats.brushStrokes = this.fx.brushStrokesRendered
    this.fx.endFrame((id) => sc.clips.some((c) => id === c.id || id === `${c.id}:group`))
    return boxes
  }

  selectMaskPreview(id: string | null) { this.fx.selectMaskPreview(id) }

  /** Только значок холста: та же GPU-текстура покрытия, поверх готового кадра, без чтения пикселей. */
  drawMaskPreview(frame: LayerFrame, mask?: MaskStep) {
    if (mask && this.view) {
      const width = frame.x1 - frame.x0, height = frame.y1 - frame.y0
      if (width <= 0 || height <= 0) return false
      const scale = Math.min(Math.max(.01, stageScale(frame, { pose: this.view.pose, project: this.view.size }, (frame.x0 + frame.x1) / 2, (frame.y0 + frame.y1) / 2) * this.W / this.view.size.width), 4096 / Math.max(width, height))
      this.fx.ensureMaskPreview(mask, { box: [frame.x0, frame.y0, frame.x1, frame.y1], px: scale }, Math.max(1, Math.ceil(width * scale)), Math.max(1, Math.ceil(height * scale)))
    }
    const preview = this.fx.maskPreview
    if (!preview || !this.view) return false
    const mat = this.maskPreviewMat ??= new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: `precision highp float;
        in vec3 position; uniform mat4 uWorld; uniform vec4 uBox;
        uniform vec3 uEye,uRight,uDown,uForward; uniform vec2 uSize; uniform float uZoom;
        out vec2 vUv,vLocal;
        void main(){vUv=position.xy;vLocal=mix(uBox.xy,uBox.zw,vUv);vec3 p=(uWorld*vec4(vLocal,0.,1.)).xyz-uEye;
          float depth=dot(p,uForward);gl_Position=vec4(2.*dot(p,uRight)*uZoom/uSize.x,-2.*dot(p,uDown)*uZoom/uSize.y,0.,depth);}`,
      fragmentShader: `precision highp float; in vec2 vUv,vLocal; uniform sampler2D uMask;uniform vec4 uClip;out vec4 o;
        void main(){if(any(lessThan(vLocal,uClip.xy))||any(greaterThan(vLocal,uClip.zw)))discard;
          float a=texture(uMask,vUv).a*.32;o=vec4(vec3(1.,210./255.,63./255.)*a,a);}`,
      uniforms: Object.fromEntries(['uWorld','uBox','uEye','uRight','uDown','uForward','uSize','uZoom','uMask','uClip'].map(k=>[k,{value:null}])),
      depthTest: false, depthWrite: false, side: THREE.DoubleSide, transparent: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    })
    const u=mat.uniforms,p=this.view.pose
    u.uWorld.value=new THREE.Matrix4().fromArray(frame.m4);u.uBox.value=preview.box
    u.uEye.value=p.eye;u.uRight.value=p.right;u.uDown.value=p.down;u.uForward.value=p.forward
    u.uSize.value=[this.view.size.width,this.view.size.height];u.uZoom.value=p.zoom;u.uMask.value=preview.texture
    u.uClip.value=[frame.x0,frame.y0,frame.x1,frame.y1]
    this.three.resetState()
    this.pass(mat,null,this.camFull)
    return true
  }

  private resize(W: number, H: number, outputW: number, outputH: number) {
    this.clearPreviewFrames()
    this.W = W
    this.H = H
    this.three.setSize(outputW, outputH, false)
    this.cam.left = 0
    this.cam.right = W
    // y = 0 попадает на строку 0 цели: цели хранятся сверху вниз
    this.cam.top = H
    this.cam.bottom = 0
    this.cam.updateProjectionMatrix()
    for (const rt of this.freeTargets) rt.dispose()
    this.freeTargets = []
  }

  /** Ресурсы удалённых слоёв. */
  private cleanup(sc: Scene) {
    const gl = this.gl
    const ids = new Set(sc.clips.map((c) => c.id))
    for (const [id, v] of this.videos) {
      if (!ids.has(id)) {
        gl.deleteTexture(v.raw)
        this.videos.delete(id)
      }
    }
    for (const [id, t] of this.texts) {
      if (!ids.has(id)) {
        gl.deleteTexture(t.raw)
        if (t.cover) gl.deleteTexture(t.cover.raw)
        if (t.wordMask) { gl.deleteTexture(t.wordMask.raw); t.wordMask.tex.dispose() }
        this.texts.delete(id)
      }
    }
    for (const [id, s] of this.shapes) {
      if (!ids.has(id)) {
        s.rt.dispose()
        s.cover?.dispose()
        this.shapes.delete(id)
      }
    }
    for (const [id, r] of this.paths) {
      const c = sc.clips.find((c) => c.id === id)
      if (!c || c.kind !== 'shape' || (!c.geom || c.geom.kind === 'rect') && !(c.strokeDir !== 'x' && trimmed(strokeTrim(c, sc.time, sc.project.fps || 30)))) {
        gl.deleteTexture(r.raw)
        this.paths.delete(id)
      }
    }
    for (const [id, l] of this.lines) {
      if (sc.clips.some((c) => c.id === id && c.kind === 'line')) continue
      l.coverage?.dispose()
      l.rt?.dispose()
      l.cover?.dispose()
      l.deep?.table?.dispose()
      if (l.fill) gl.deleteTexture(l.fill.raw)
      this.lines.delete(id)
    }
    this.lineRaster.sweep()
    for (const [id, e] of this.depthTexs) {
      if (sc.clips.some((c) => c.id === id && (c.kind === 'video' || c.kind === 'image'))) continue
      e.tex.dispose()
      e.lut.dispose()
      this.depthTexs.delete(id)
      this.shownFrame.delete(id)
    }
    for (const [id, m] of this.cutouts) {
      const c = sc.clips.find((x) => x.id === id)
      if (!c || !canCut(c) || !c.cutout?.applied) {
        m.r.dispose()
        m.out?.dispose()
        this.cutouts.delete(id)
      }
    }
    for (const [id, im] of this.images) {
      // Потерянное видео рисовалось заглушкой-картинкой: файл вернулся, текстура больше не нужна
      const kind = sc.assets[id]?.kind
      if (kind !== 'image' && kind !== 'missing') {
        gl.deleteTexture(im.raw)
        this.images.delete(id)
      }
    }
    this.three.resetState()
  }

  /** Сбросить растры текста (например, догрузился шрифт). */
  invalidate() {
    this.clearPreviewFrames()
    for (const t of this.texts.values()) {
      t.sig = ''
      if (t.cover) t.cover.sig = ''
    }
  }

  dispose() {
    this.clearPreviewFrames()
    for (const e of this.depthTexs.values()) { e.tex.dispose(); e.lut.dispose() }
    const gl = this.gl
    for (const v of this.videos.values()) gl.deleteTexture(v.raw)
    for (const t of this.texts.values()) {
      gl.deleteTexture(t.raw)
      if (t.cover) gl.deleteTexture(t.cover.raw)
      if (t.wordMask) { gl.deleteTexture(t.wordMask.raw); t.wordMask.tex.dispose() }
    }
    for (const im of this.images.values()) gl.deleteTexture(im.raw)
    for (const r of this.paths.values()) gl.deleteTexture(r.raw)
    for (const s of this.shapes.values()) {
      s.rt.dispose()
      s.cover?.dispose()
    }
    for (const m of this.cutouts.values()) {
      m.r.dispose()
      m.out?.dispose()
    }
    for (const l of this.lines.values()) {
      l.coverage?.dispose()
      l.rt?.dispose()
      l.cover?.dispose()
      l.deep?.table?.dispose()
      if (l.fill) this.gl.deleteTexture(l.fill.raw)
    }
    this.lineRaster.dispose()
    for (const rt of this.freeTargets) rt.dispose()
    this.space.dispose()
    this.fx.dispose()
    this.quadMat.dispose()
    this.outMat.dispose()
    this.previewMat?.dispose()
    this.maskPreviewMat?.dispose()
    this.shapeMat.dispose()
    this.pathMat.dispose()
    this.paintMat.dispose()
    this.wordPaintMat.dispose()
    this.paintShapeMat.dispose()
    this.blendMat.dispose()
    this.morph.dispose()
    this.matteMat.dispose()
    this.backdropMat.dispose()
    this.backdropUnderMat.dispose()
    this.mesh.geometry.dispose()
    this.three.dispose()
    // Контекст своего холста освобождаем сразу: браузер держит их ограниченное число.
    // Холст на странице остаётся: на нём ещё может быть создан новый рендер, с тем же контекстом
    if (typeof OffscreenCanvas !== 'undefined' && this.canvas instanceof OffscreenCanvas) this.three.forceContextLoss()
  }
}

/** Рамки: у слоёв — свои, у группы — объединение рамок содержимого в её осях. */
/** Узлы кадра по строкам и строки-источники масок по слою. */
function matteSources(tree: FrameNode[], clips: Clip[]) {
  const nodes = new Map<string, FrameNode>()
  const walk = (list: FrameNode[]) => {
    for (const n of list) {
      nodes.set(n.clip.track, n)
      if (n.children) walk(n.children)
    }
  }
  walk(tree)
  return { nodes, sources: new Set(clips.flatMap((c) => (c.matteFrom ? [c.matteFrom.track] : []))) }
}

function collectBoxes(tree: FrameNode[], draws: Map<FrameNode, LayerDraw | null>, pose: CamPose, p: { width: number; height: number }, batches: Map<FrameNode, number>): ClipBox[] {
  const out: ClipBox[] = []
  /** Точка слоя на экране. */
  const at = (n: FrameNode, x: number, y: number, z = 0): [number, number] => {
    const q = toScreen(pose, applyMat4(n.m4, x, y, z), p)
    return [q.x, q.y]
  }
  const pivotOf = (n: FrameNode) => ({ pivot: at(n, n.tf.anchor[0], n.tf.anchor[1], n.tf.anchor[2]), anchor: [n.tf.anchor[0], n.tf.anchor[1]] as [number, number] })
  /** Возвращает углы содержимого в мире. */
  const walk = (nodes: FrameNode[]) => {
    const world: Vec3[] = []
    for (const n of nodes) {
      if (n.children) {
        const inner = walk(n.children)
        const inv = inner.length ? invMat4(n.m4) : null
        if (inv) {
          let x0 = Infinity
          let y0 = Infinity
          let x1 = -Infinity
          let y1 = -Infinity
          let zs = 0
          for (const w of inner) {
            const l = applyMat4(inv, w[0], w[1], w[2])
            x0 = Math.min(x0, l[0])
            y0 = Math.min(y0, l[1])
            x1 = Math.max(x1, l[0])
            y1 = Math.max(y1, l[1])
            zs += l[2]
          }
          const z = zs / inner.length
          const quad = [at(n, x0, y0, z), at(n, x1, y0, z), at(n, x1, y1, z), at(n, x0, y1, z)]
          out.push({ id: n.clip.id, x0, y0, x1, y1, path: n.path, group: true, ...pivotOf(n), quad, m4: n.m4, batch: -1 })
        }
        world.push(...inner)
        continue
      }
      const d = draws.get(n)
      if (!d) continue
      if (d.model) {
        const cs = modelCorners(d.model.asset, d.model.matrix)
        if (cs.length) {
          // Рамка — вокруг объёма на экране, на плоскости к камере через центр модели: уголки и рамка совпадают с тем, что нарисовано
          const fm = facingMat4Of(pose, applyMat4(d.model.matrix, 0, 0, 0))
          const D = v3.dot(v3.sub([fm[12], fm[13], fm[14]], pose.eye), pose.forward)
          const loc = cs.map((w) => {
            const r = v3.sub(w, pose.eye), k = D / Math.max(1e-6, v3.dot(r, pose.forward))
            return [v3.dot(r, pose.right) * k - v3.dot(v3.sub([fm[12], fm[13], fm[14]], pose.eye), pose.right), v3.dot(r, pose.down) * k - v3.dot(v3.sub([fm[12], fm[13], fm[14]], pose.eye), pose.down)]
          })
          const b = { x0: Math.min(...loc.map((q) => q[0])), y0: Math.min(...loc.map((q) => q[1])), x1: Math.max(...loc.map((q) => q[0])), y1: Math.max(...loc.map((q) => q[1])) }
          const quad = [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]].map(([x, y]): [number, number] => { const q = toScreen(pose, applyMat4(fm, x, y, 0), p); return [q.x, q.y] })
          out.push({ id: n.clip.id, ...b, path: n.path, group: false, ...pivotOf(n), quad, m4: fm, layer: n.m4, batch: batches.get(n) ?? -1, mesh: d.model })
          world.push(...cs)
          continue
        }
      }
      let b = d.box
      if (d.ring) {
        const points = Array.from({ length: 129 }, (_, j) => [d.box.y0, d.box.y1].map(y => ringPoint(d.ring!, j / 128 * Math.PI * 2 * d.ring!.radius, y))).flat()
        b = { x0: Math.min(...points.map(q => q[0])), x1: Math.max(...points.map(q => q[0])), y0: Math.min(...points.map(q => q[1])), y1: Math.max(...points.map(q => q[1])) }
      }
      // Линия с глубиной и текст на ней: рамка на плоскости к камере, точки правятся в плоскости самого слоя
      const m4 = d.boxM4 ?? d.m4 ?? n.m4
      const r = n.slot?.ribbon, rf = r ? ribbonFrame(n.tf, p) : null
      const corner = (x: number, y: number) => applyMat4(m4, ...(r && rf ? ribbonLocal(r, rf, x, y) : [x, y, 0] as Vec3))
      const rim = r ? [...Array.from({ length: 49 }, (_, j) => corner(b.x0 + j / 48 * (b.x1 - b.x0), b.y0)), ...Array.from({ length: 49 }, (_, j) => corner(b.x1 - j / 48 * (b.x1 - b.x0), b.y1))] : undefined
      const outline = rim?.map(w => { const q = toScreen(pose, w, p); return [q.x, q.y] as [number, number] })
      const quad = [corner(b.x0, b.y0), corner(b.x1, b.y0), corner(b.x1, b.y1), corner(b.x0, b.y1)].map((w): [number, number] => { const q = toScreen(pose, w, p); return [q.x, q.y] })
      out.push({ id: n.clip.id, x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, path: n.path, group: false, ...pivotOf(n), quad, outline, m4, batch: batches.get(n) ?? -1, ...(d.hit ? { line: d.hit, lineFill: d.hitFill } : {}), ...(m4 !== n.m4 ? { layer: n.m4 } : {}) })
      if (rim) world.push(...rim)
      world.push(corner(b.x0, b.y0), corner(b.x1, b.y0), corner(b.x1, b.y1), corner(b.x0, b.y1))
    }
    return world
  }
  walk(tree)
  return out
}

/** Чей блок «Глубина» действует на слой и края его карусели. */
interface Owner { field: DepthField | null; top: number; places: Places | null; edge: EdgeValues | null }
interface LeafDepth { field: DepthField | null; top: number; edge?: EdgeValues }

/** Поворот на месте — внутри рамки слоя; горизонтальный пол и подъём над ним не наследуют вращение слоя и его родителей. */
function modelPlace(c: ModelClip, asset: string, base: Mat4, t: number, fps: number): ModelPlace {
  const turn = (numAt(c, 'turn', t, fps) * Math.PI) / 180, lift = Math.max(0, numAt(c, 'floorLift', t, fps))
  const co = Math.cos(turn), si = Math.sin(turn)
  const matrix = mulMat4(base, [co, 0, -si, 0, 0, 1, 0, 0, si, 0, co, 0, 0, lift, 0, 1])
  let floorBase = base
  if (c.floorSpace === 'world') {
    const sx = Math.hypot(base[0], base[1], base[2]), sy = Math.hypot(base[4], base[5], base[6]), sz = Math.hypot(base[8], base[9], base[10])
    // У glTF Y вверх, Z к зрителю; масштаб и место сохраняются, поворот пола — по осям кадра.
    floorBase = [sx, 0, 0, 0, 0, -sy, 0, 0, 0, 0, -sz, 0, base[12], base[13], base[14], 1]
    matrix[12] = base[12]
    matrix[13] = base[13] - sy * lift
    matrix[14] = base[14]
  }
  const clip = c.anim ? modelAnimations(asset).find((a) => a.name === c.anim) : undefined
  return {
    asset, matrix, base: floorBase,
    env: { kind: c.modelEnv, amount: numAt(c, 'envLight', t, fps, 1), turn: numAt(c, 'envTurn', t, fps) },
    anim: clip ? { name: clip.name, time: modelAnimTime(c, t, fps, clip.duration) } : null,
    floor: c.floor ? { density: numAt(c, 'floorDensity', t, fps, 0.75), soft: numAt(c, 'floorSoft', t, fps, 0.4), lift } : null,
  }
}

/** Поправка стабилизации кадра видео, который показан в момент time: Z·S из анализа движения и значений эффекта. */
function stabValues(c: Clip, v: Record<string, unknown>, time: number): Record<string, number> {
  const m = c.kind === 'video' ? c.motion : null
  if (!m || c.kind !== 'video') return { ready: 0 }
  const fit = stabFit(m, { mode: Number(v.mode) >= 0.5 ? 'tripod' : 'smooth', smooth: Number(v.smooth), rotate: Number(v.rotate) >= 0.5, edges: Number(v.edges) >= 0.5 })
  const A = fit.A[motionFrame(m.t, srcTime(c, time))]
  return { ready: 1, a0: A[0], a1: A[1], a2: A[2], a3: A[3], a4: A[4], a5: A[5] }
}
