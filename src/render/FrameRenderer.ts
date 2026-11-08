/// Рендер кадра на Three.js (WebGLRenderer, WebGL2): один и тот же у превью и экспорта.
/// Оценка кадра → текстуры слоёв → сборка стопки → холст.
///
/// Соглашение об ориентации: все текстуры и цели хранятся сверху вниз, v = 0 — верх картинки. Загруженные кадры такие сами
/// (UNPACK_FLIP_Y выключен), а в цель рисуем камерой, у которой y = 0 попадает на строку 0. На холст кадр выводится одним
/// проходом с переворотом. Поэтому цепочка проходов любой длины не переворачивает картинку.
import * as THREE from 'three'
import { Renderer } from '../gl/Renderer'
import { Target, createImageTexture, formats } from '../gl/core'
import { colorAt, numAt, valueAt, vecAt } from '../lib/anim'
import { masks } from '../lib/masks'
import { baseSize, type ClipBox } from '../lib/project'
import { effectDefs } from '../lib/props'
import { poseOfCamera, toScreen, viewPose, type CamPose } from '../lib/space'
import { applyAffine, applyMat4, invMat4, invertPoint, type Affine } from '../lib/transform'
import type { CameraClip, ImageAsset, ShapeClip, TextClip, Value, Vec3, VideoAsset, VideoClip } from '../lib/types'
import { effectDef } from './effects'
import type { FxValues } from './effects/types'
import { activeEffects, evalFrame, type FrameNode } from './frame'
import { FxRunner, type FxStep } from './FxRunner'
import { BLUR_FS, BLUR_VS, MAX_KEYS, MAX_SAMPLES, blurPlan, type BlurPlan } from './motionBlur'
import { SpaceRenderer, type SpaceItem } from './Space'
import { rasterText, measureText, scaleBucket, textParams, textSig } from './text'
import type { Scene, SceneVideo } from './types'

/** Что показывает холст в этом кадре: нужно попаданию, рамкам и манипулятору. */
export interface ViewInfo {
  /** Вид, из которого нарисован холст */
  pose: CamPose
  /** Камера кадра: то, что пойдёт в экспорт */
  framePose: CamPose
  camera: CameraClip | null
  /** Вид «Камера»: то же, что в экспорте. Иначе — свободный, со стороны */
  flat: boolean
  /** Окно вывода в пикселях проекта: в свободном виде шире кадра */
  size: { width: number; height: number }
}

// Цвета — как в исходниках, без управления цветом: картинка совпадает с 2D-холстом
THREE.ColorManagement.enabled = false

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
  sig: string
  halfW: number
  halfH: number
  boxW: number
  boxH: number
}

interface ShapeRes {
  rt: THREE.WebGLRenderTarget
  sig: string
  halfW: number
  halfH: number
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
  x0: number
  y0: number
  x1: number
  y1: number
  opaque: boolean
  /** Рамка для выделения */
  box: { x0: number; y0: number; x1: number; y1: number }
  /** Отпечаток картинки: не изменился — результат эффектов можно взять из кэша */
  key: string
}

/** Мипмапы, если слой показан мельче этого: иначе мелкие детали рябят */
const MIP_BELOW = 0.7

export class FrameRenderer {
  readonly three: THREE.WebGLRenderer
  readonly gl: WebGL2RenderingContext
  private fmt: ReturnType<typeof formats>
  private cam = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1)
  private scene = new THREE.Scene()
  private mesh: THREE.Mesh
  private quadMat: THREE.RawShaderMaterial
  private outMat: THREE.RawShaderMaterial
  private shapeMat: THREE.RawShaderMaterial
  private camFull = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1)
  /** Свободные цели этого кадра */
  private freeTargets: THREE.WebGLRenderTarget[] = []
  private videos = new Map<string, VideoRes>()
  private images = new Map<string, ImageRes>()
  private texts = new Map<string, TextRes>()
  private shapes = new Map<string, ShapeRes>()
  private cutouts = new Map<string, CutoutRes>()
  private W = 0
  private H = 0
  private projectSize = { width: 1, height: 1 }
  private space: SpaceRenderer
  private fx: FxRunner
  private blurMat: THREE.RawShaderMaterial
  /** Что показывает холст */
  view: ViewInfo | null = null
  /** Для отладки: сколько раз видеослой не удалось показать (нет ни нового, ни прошлого кадра). */
  readonly stats = { frames: 0, missing: 0, held: 0, uploads: 0, textRasters: 0, shapeRasters: 0 }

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
    this.blurMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: BLUR_VS,
      fragmentShader: BLUR_FS,
      uniforms: {
        uTex: { value: null },
        uDepthTex: { value: null },
        uInv: { value: new Float32Array(MAX_KEYS * 9) },
        uRow: { value: new Float32Array(MAX_KEYS * 3) },
        uOp: { value: new Float32Array(MAX_KEYS) },
        uK: { value: 2 },
        uMax: { value: MAX_SAMPLES },
        uPx: { value: new THREE.Vector2() },
        uDepthAB: { value: new THREE.Vector2() },
        uBias: { value: 0 },
        uH: { value: 1 },
        uOpMean: { value: 1 },
        uOpaque: { value: false },
        uUseDepth: { value: false },
        uFlip: { value: false },
        uBox: { value: new THREE.Vector4() },
      },
      ...premultiplied,
    })
    this.mesh = new THREE.Mesh(geo, this.quadMat)
    this.mesh.frustumCulled = false
    this.mesh.matrixAutoUpdate = false
    this.scene.add(this.mesh)
    this.camFull.updateProjectionMatrix()
    r.setClearColor(0x000000, 0)
    this.space = new SpaceRenderer(r)
    this.fx = new FxRunner(r)
  }

  // ---------------- проходы ----------------

  /** Один проход: материал рисуется в цель (null — холст). */
  private pass(mat: THREE.RawShaderMaterial, target: THREE.WebGLRenderTarget | null, cam: THREE.Camera = this.cam) {
    this.mesh.material = mat
    mat.uniformsNeedUpdate = true
    this.three.setRenderTarget(target)
    this.three.render(this.scene, cam)
  }

  private acquire(): THREE.WebGLRenderTarget {
    const rt =
      this.freeTargets.pop() ??
      new THREE.WebGLRenderTarget(this.W, this.H, {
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

  /** Квад слоя: прямоугольник [x0..x1]×[y0..y1] в координатах слоя, матрица world — в пиксели проекта. */
  private drawQuad(
    target: THREE.WebGLRenderTarget,
    d: { tex: THREE.Texture; x0: number; y0: number; x1: number; y1: number; opaque?: boolean },
    m: Affine,
    kx: number,
    ky: number,
    opacity: number,
  ) {
    const sx = d.x1 - d.x0
    const sy = d.y1 - d.y0
    const ax = kx * m[0] * sx
    const ay = ky * m[1] * sx
    const bx = kx * m[2] * sy
    const by = ky * m[3] * sy
    const cx = kx * (m[0] * d.x0 + m[2] * d.y0 + m[4])
    const cy = ky * (m[1] * d.x0 + m[3] * d.y0 + m[5])
    const u = this.quadMat.uniforms
    ;(u.uM.value as THREE.Matrix3).set(ax, bx, cx, ay, by, cy, 0, 0, 1)
    ;(u.uExpand.value as THREE.Vector2).set(1.5 / Math.max(1e-3, Math.hypot(ax, ay)), 1.5 / Math.max(1e-3, Math.hypot(bx, by)))
    u.uTex.value = d.tex
    u.uOpacity.value = opacity
    u.uOpaque.value = !!d.opaque
    this.pass(this.quadMat, target)
  }

  /** Закреплённый в кадре слой со смазом: тот же шейдер, что у плоскостей, без глубины. */
  private drawBlur(target: THREE.WebGLRenderTarget, tex: THREE.Texture, plan: BlurPlan, opaque: boolean, max: number) {
    const u = this.blurMat.uniforms
    u.uTex.value = tex
    u.uInv.value = plan.inv
    u.uRow.value = plan.depth
    u.uOp.value = plan.opacity
    u.uOpMean.value = plan.opMean
    u.uK.value = plan.keys
    u.uMax.value = max
    ;(u.uPx.value as THREE.Vector2).set(plan.px[0], plan.px[1])
    u.uOpaque.value = opaque
    const [x0, y0, x1, y1] = plan.box
    ;(u.uBox.value as THREE.Vector4).set((x0 / this.W) * 2 - 1, (y0 / this.H) * 2 - 1, (x1 / this.W) * 2 - 1, (y1 / this.H) * 2 - 1)
    this.pass(this.blurMat, target, this.camFull)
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

  /** Масштаб слоя на экране по его осям: пикселей вывода на единицу слоя. */
  private axisScale(n: FrameNode, kx: number, ky: number): [number, number] {
    if (!n.spatial || !this.view) return [Math.hypot(kx * n.world[0], ky * n.world[1]), Math.hypot(kx * n.world[2], ky * n.world[3])]
    const { pose } = this.view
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
    const asset = sc.assets[c.assetId] as VideoAsset | undefined
    if (!asset) return null
    const base = baseSize(asset, sc.project)
    const box = { x0: -base.w / 2, y0: -base.h / 2, x1: base.w / 2, y1: base.h / 2 }
    // Кадра может временно не быть (видео ищет кадр при перемотке или раскачивается при старте).
    // Тогда показываем последний готовый кадр слоя — без этого слой на миг пропадает и мигает.
    const v = sc.video(c)
    if (!v) this.stats.held++
    if (c.cutout?.applied) {
      const raw = v ? this.renderCutout(c, v, sc, base.w * this.maxScale(c) * kx) : (this.cutouts.get(c.id)?.raw ?? null)
      if (!raw) {
        this.stats.missing++
        return { tex: null, ...box, opaque: false, box, key: '' }
      }
      return { tex: raw.tex, ...box, opaque: false, box, key: this.cutouts.get(c.id)?.key ?? '' }
    }
    let vt = this.videos.get(c.id)
    if (v) {
      if (!vt) {
        vt = { ...this.newRaw(), key: undefined }
        this.videos.set(c.id, vt)
      }
      if (vt.key !== v.key) {
        this.upload(vt, v.image, v.width, v.height, false)
        vt.key = v.key
        this.stats.uploads++
      }
    }
    if (!vt || vt.key === undefined) {
      this.stats.missing++
      return { tex: null, ...box, opaque: true, box, key: '' }
    }
    const vs = this.screenScale(n, kx, ky, base.w, base.h, vt.w, vt.h)
    this.applyMips(vt, vs < MIP_BELOW)
    return { tex: vt.tex, ...box, opaque: true, box, key: `v${vt.key}` }
  }

  private prepareImage(n: FrameNode, assetId: string, sc: Scene, kx: number, ky: number): LayerDraw | null {
    const asset = sc.assets[assetId] as ImageAsset | undefined
    if (!asset) return null
    const base = baseSize(asset, sc.project)
    const box = { x0: -base.w / 2, y0: -base.h / 2, x1: base.w / 2, y1: base.h / 2 }
    let it = this.images.get(asset.id)
    if (!it || it.bitmap !== asset.bitmap) {
      it ??= { ...this.newRaw(), bitmap: asset.bitmap }
      it.bitmap = asset.bitmap
      this.upload(it, asset.bitmap, asset.width, asset.height, true)
      this.images.set(asset.id, it)
    }
    const is = this.screenScale(n, kx, ky, base.w, base.h, it.w, it.h)
    this.applyMips(it, is < MIP_BELOW)
    return { tex: it.tex, ...box, opaque: false, box, key: `i${asset.id}` }
  }

  private prepareText(n: FrameNode, c: TextClip, sc: Scene, kx: number, ky: number): LayerDraw | null {
    const fps = sc.project.fps || 30
    const p = textParams(c, sc.time, fps)
    const scr = Math.max(...this.axisScale(n, kx, ky))
    const bucket = scaleBucket(scr)
    const sig = textSig(c, p, bucket)
    let t = this.texts.get(c.id)
    if (!t || t.sig !== sig) {
      const res = rasterText(c, p, bucket)
      if (!res) {
        const m = measureText(c, p)
        const box = { x0: -m.w / 2, y0: -m.h / 2, x1: m.w / 2, y1: m.h / 2 }
        // Пустой текст: рамка есть, рисовать нечего
        return { tex: null, ...box, opaque: false, box, key: '' }
      }
      t ??= { ...this.newRaw(), sig, halfW: 0, halfH: 0, boxW: 0, boxH: 0 }
      this.upload(t, res.canvas, res.canvas.width, res.canvas.height, true)
      t.sig = sig
      t.halfW = res.halfW
      t.halfH = res.halfH
      t.boxW = res.boxW
      t.boxH = res.boxH
      this.texts.set(c.id, t)
      this.stats.textRasters++
    }
    return {
      tex: t.tex,
      x0: -t.halfW,
      y0: -t.halfH,
      x1: t.halfW,
      y1: t.halfH,
      opaque: false,
      box: { x0: -t.boxW / 2, y0: -t.boxH / 2, x1: t.boxW / 2, y1: t.boxH / 2 },
      key: t.sig,
    }
  }

  /** Самый большой масштаб слоя за весь клип (по ключам): вырез не пересоздаёт текстуры каждый кадр. */
  private maxScale(c: VideoClip) {
    const p = c.props.scale
    const of = (v: unknown) => Math.max(Math.abs((v as number[])[0]), Math.abs((v as number[])[1]))
    return p.keys.length ? Math.max(...p.keys.map((k) => of(k.v))) : of(p.v)
  }

  /** Вырез: пайплайн маски в текстуру размера, близкого к размеру на холсте. */
  private renderCutout(c: VideoClip, v: SceneVideo, sc: Scene, shownW: number): RawTex {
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
    if (!m.out || m.out.w !== lw || m.out.h !== lh) {
      m.out?.dispose()
      m.out = new Target(this.gl, lw, lh, [this.fmt.rgba8])
      // Своя текстура выреза идёт в Three.js без копии
      m.raw = { raw: m.out.t, tex: new THREE.ExternalTexture(m.out.t), w: lw, h: lh, mips: false, minMips: false }
    }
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
    m.key = `c${v.key}|${masks.generation}|${JSON.stringify(c.cutout!.matte)}|${lw}`
    return m.raw!
  }

  /** Фигура: текстура перерисовывается при смене размера, скругления, цветов и корзины масштаба. */
  private prepareShape(n: FrameNode, c: ShapeClip, sc: Scene, kx: number, ky: number): LayerDraw {
    const fps = sc.project.fps || 30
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
    const sig = `${w}|${h}|${radius}|${stroke}|${fill}|${sColor}|${b}`
    let s = this.shapes.get(c.id)
    if (!s || s.sig !== sig) {
      // Половины — целые: центр слоя попадает на границу текселя
      const halfW = Math.ceil((w / 2 + stroke / 2) * b) + 2
      const halfH = Math.ceil((h / 2 + stroke / 2) * b) + 2
      const rt = s?.rt ?? new THREE.WebGLRenderTarget(halfW * 2, halfH * 2, { format: THREE.RGBAFormat, type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: false, stencilBuffer: false, colorSpace: THREE.NoColorSpace })
      if (rt.width !== halfW * 2 || rt.height !== halfH * 2) rt.setSize(halfW * 2, halfH * 2)
      const u = this.shapeMat.uniforms
      ;(u.uTexSize.value as THREE.Vector2).set(halfW * 2, halfH * 2)
      ;(u.uHalf.value as THREE.Vector2).set((w / 2) * b, (h / 2) * b)
      u.uRadius.value = radius * b
      u.uStroke.value = stroke * b
      ;(u.uFill.value as THREE.Vector4).set(fill[0], fill[1], fill[2], fill[3])
      ;(u.uStrokeColor.value as THREE.Vector4).set(sColor[0], sColor[1], sColor[2], sColor[3])
      this.pass(this.shapeMat, rt, this.camFull)
      s = { rt, sig, halfW: halfW / b, halfH: halfH / b }
      this.shapes.set(c.id, s)
      this.stats.shapeRasters++
    }
    return { tex: s.rt.texture, x0: -s.halfW, y0: -s.halfH, x1: s.halfW, y1: s.halfH, opaque: false, box, key: sig }
  }

  /** Значения параметров работающих эффектов слоя в момент кадра. */
  private fxSteps(c: FrameNode['clip'], time: number, fps: number): FxStep[] {
    return activeEffects(c).flatMap((e) => {
      const def = effectDef(e.type)
      if (!def) return []
      const values: Record<string, unknown> = {}
      for (const d of effectDefs(e.type, e.id)) {
        const v = valueAt<Value>(c, d.path, time, fps, d.def as number)
        const key = d.path.slice(d.path.lastIndexOf('.') + 1)
        // Кривая с заходом за край не выводит за пределы параметра
        if (typeof v === 'number') values[key] = Math.min(d.max ?? Infinity, Math.max(d.min ?? -Infinity, v))
        else values[key] = d.type === 'color' ? (v as number[]).map((x) => Math.min(1, Math.max(0, x))) : v
      }
      return [{ def, values: values as FxValues }]
    })
  }

  /** Эффекты слоя: в его пространстве, до трансформа. Дальше слой — обычный квад с другой текстурой и прямоугольником. */
  private applyEffects(n: FrameNode, d: LayerDraw, sc: Scene, kx: number, ky: number) {
    if (!d.tex) return
    const fps = sc.project.fps || 30
    const steps = this.fxSteps(n.clip, sc.time, fps)
    if (!steps.length) return
    const b = scaleBucket(Math.max(...this.axisScale(n, kx, ky)))
    // Поворот в кадре — по оси X слоя в мире: одинаковый в любом виде редактора
    const rotation = n.spatial ? (Math.atan2(n.m4[1], n.m4[0]) * 180) / Math.PI : (Math.atan2(n.world[1], n.world[0]) * 180) / Math.PI
    const sig = `${d.key}|${d.x0}|${d.y0}|${d.x1}|${d.y1}|${b}|${rotation.toFixed(3)}|${JSON.stringify(steps.map((s) => [s.def.type, s.values]))}`
    const r = this.fx.run(n.clip.id, sig, steps, { tex: d.tex, x0: d.x0, y0: d.y0, x1: d.x1, y1: d.y1, opaque: d.opaque }, b, b, rotation)
    d.tex = r.tex
    d.x0 = r.x0
    d.y0 = r.y0
    d.x1 = r.x1
    d.y1 = r.y1
    d.opaque = false
  }

  // ---------------- кадр ----------------

  /** Рисует сцену. Возвращает рамки видимых слоёв снизу вверх (для выделения мышью). */
  render(sc: Scene): ClipBox[] {
    const gl = this.gl
    if (gl.isContextLost()) return []
    const { W, H, project: p } = sc
    if (W !== this.W || H !== this.H) this.resize(W, H)
    this.stats.frames++
    const editing = !!sc.view && sc.view.mode !== 'frame'
    const size = editing ? (sc.viewSize ?? p) : p
    const kx = W / size.width
    const ky = H / size.height
    const ev = evalFrame(sc.clips, p, sc.time)
    const tree = ev.tree
    const fps = p.fps || 30
    const framePose = poseOfCamera(sc.clips, ev.camera, sc.time, fps, p)
    const pose = sc.view ? viewPose(sc.view, framePose) : framePose
    this.projectSize = size
    this.view = { pose, framePose, camera: ev.camera, flat: !editing, size }

    // Текстуры слоёв: сырой GL (кадры, текст, вырез) — отдельным блоком, потом Three.js забывает своё состояние
    const draws = new Map<FrameNode, LayerDraw | null>()
    const walkRaw = (nodes: FrameNode[]) => {
      for (const n of nodes) {
        if (n.children) walkRaw(n.children)
        else if (n.clip.kind === 'video') draws.set(n, this.prepareVideo(n, n.clip, sc, kx, ky))
        else if (n.clip.kind === 'image') draws.set(n, this.prepareImage(n, n.clip.assetId, sc, kx, ky))
        else if (n.clip.kind === 'text') draws.set(n, this.prepareText(n, n.clip, sc, kx, ky))
      }
    }
    walkRaw(tree)
    this.three.resetState()
    const walkShapes = (nodes: FrameNode[]) => {
      for (const n of nodes) {
        if (n.children) walkShapes(n.children)
        else if (n.clip.kind === 'shape') draws.set(n, this.prepareShape(n, n.clip, sc, kx, ky))
      }
    }
    walkShapes(tree)
    const walkFx = (nodes: FrameNode[]) => {
      for (const n of nodes) {
        if (n.children) walkFx(n.children)
        else {
          const d = draws.get(n)
          if (d) this.applyEffects(n, d, sc, kx, ky)
        }
      }
    }
    walkFx(tree)

    // Сборка стопки
    const frame = this.acquire()
    const [r, g, b, a] = editing ? parseColor('#17171d') : parseColor(p.background)
    this.clear(frame, r, g, b, a)
    const batches = new Map<FrameNode, number>()
    let batchId = 0
    // Со стороны смотрят, как всё устроено: смаз только в камере и экспорте
    const blurOn = !editing && p.motionBlur && p.shutterAngle > 0
    const planOf = (n: FrameNode, d: LayerDraw) => (blurOn && n.blur && d.tex ? blurPlan({ clips: sc.clips, clip: n.clip, camera: ev.camera, project: p, size, W, H, t: sc.time, rect: d, spatial: n.spatial }) : null)
    const drawNodes = (nodes: FrameNode[], target: THREE.WebGLRenderTarget, root = true) => {
      // Подряд идущие слои, сквозь неизолированные группы, — одна сцена; закреплённый в кадре разделяет её
      let batch: SpaceItem[] = []
      let grid = root && !!sc.grid && editing
      const flush = () => {
        if (!batch.length && !grid) return
        const rt = this.space.render(batch, { pose, project: p, size, W, H, clips: sc.clips, time: sc.time, active: ev.lights, grid, blurMax: sc.blurMax })
        grid = false
        batch = []
        batchId++
        // Цель сцены — снизу вверх, как у GL: выводится с переворотом
        this.drawQuad(target, { tex: rt.texture, x0: 0, y0: H, x1: W, y1: 0 }, [1, 0, 0, 1, 0, 0], 1, 1, 1)
        this.space.release(rt)
      }
      const walk = (list: FrameNode[]) => {
        for (const n of list) {
          if (n.children) {
            if (!n.isolate) {
              walk(n.children)
              continue
            }
            if (n.tf.opacity <= 0.001) continue
            flush()
            // Группа-картинка: содержимое в свою цель размером с кадр, в тех же экранных координатах, потом непрозрачность к картинке целиком
            const rt = this.acquire()
            this.clear(rt)
            drawNodes(n.children, rt, false)
            // Эффекты группы — к собранной картинке, в экранных координатах
            const steps = this.fxSteps(n.clip, sc.time, fps)
            if (steps.length) {
              const scale = Math.max(...this.axisScale(n, kx, ky))
              // Содержимое рисовалось только что: кэш здесь ни к чему
              const r = this.fx.run(`${n.clip.id}:group`, `${this.stats.frames}:${batchId}`, steps, { tex: rt.texture, x0: 0, y0: 0, x1: W, y1: H, opaque: false }, 1, scale, 0, { width: W, height: H })
              this.drawQuad(target, { tex: r.tex, x0: 0, y0: 0, x1: W, y1: H }, [1, 0, 0, 1, 0, 0], 1, 1, n.tf.opacity)
            } else this.drawQuad(target, { tex: rt.texture, x0: 0, y0: 0, x1: W, y1: H }, [1, 0, 0, 1, 0, 0], 1, 1, n.tf.opacity)
            this.freeTargets.push(rt)
            continue
          }
          const d = draws.get(n)
          if (!d) continue
          const plan = planOf(n, d)
          if (n.spatial) {
            batches.set(n, batchId)
            if (d.tex && (n.tf.opacity > 0.001 || plan)) batch.push({ clip: n.clip, tex: d.tex, x0: d.x0, y0: d.y0, x1: d.x1, y1: d.y1, m4: n.m4, opacity: n.tf.opacity, opaque: d.opaque, blur: plan })
            continue
          }
          flush()
          // В свободном виде закреплённых слоёв нет: они привязаны к кадру, а не к пространству
          if (editing || !d.tex) continue
          if (plan) this.drawBlur(target, d.tex, plan, d.opaque, sc.blurMax ?? MAX_SAMPLES)
          else if (n.tf.opacity > 0.001) this.drawQuad(target, { ...d, tex: d.tex }, n.world, kx, ky, n.tf.opacity)
        }
      }
      walk(nodes)
      flush()
    }
    drawNodes(tree, frame)

    // На холст
    this.outMat.uniforms.uTex.value = frame.texture
    this.pass(this.outMat, null, this.camFull)
    this.freeTargets.push(frame)

    this.cleanup(sc)
    this.fx.endFrame((id) => sc.clips.some((c) => id === c.id || id === `${c.id}:group`))
    return collectBoxes(tree, draws, pose, size, batches, !editing)
  }

  private resize(W: number, H: number) {
    this.W = W
    this.H = H
    this.three.setSize(W, H, false)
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
        this.texts.delete(id)
      }
    }
    for (const [id, s] of this.shapes) {
      if (!ids.has(id)) {
        s.rt.dispose()
        this.shapes.delete(id)
      }
    }
    for (const [id, m] of this.cutouts) {
      const c = sc.clips.find((x) => x.id === id)
      if (!c || c.kind !== 'video' || !c.cutout?.applied) {
        m.r.dispose()
        m.out?.dispose()
        this.cutouts.delete(id)
      }
    }
    for (const [id, im] of this.images) {
      if (!sc.assets[id]) {
        gl.deleteTexture(im.raw)
        this.images.delete(id)
      }
    }
    this.three.resetState()
  }

  /** Сбросить растры текста (например, догрузился шрифт). */
  invalidate() {
    for (const t of this.texts.values()) t.sig = ''
  }

  dispose() {
    const gl = this.gl
    for (const v of this.videos.values()) gl.deleteTexture(v.raw)
    for (const t of this.texts.values()) gl.deleteTexture(t.raw)
    for (const im of this.images.values()) gl.deleteTexture(im.raw)
    for (const s of this.shapes.values()) s.rt.dispose()
    for (const m of this.cutouts.values()) {
      m.r.dispose()
      m.out?.dispose()
    }
    for (const rt of this.freeTargets) rt.dispose()
    this.space.dispose()
    this.fx.dispose()
    this.blurMat.dispose()
    this.quadMat.dispose()
    this.outMat.dispose()
    this.shapeMat.dispose()
    this.mesh.geometry.dispose()
    this.three.dispose()
    // Контекст своего холста освобождаем сразу: браузер держит их ограниченное число.
    // Холст на странице остаётся: на нём ещё может быть создан новый рендер, с тем же контекстом
    if (typeof OffscreenCanvas !== 'undefined' && this.canvas instanceof OffscreenCanvas) this.three.forceContextLoss()
  }
}

/** Рамки: у слоёв — свои, у группы — объединение рамок содержимого в её осях. */
function collectBoxes(tree: FrameNode[], draws: Map<FrameNode, LayerDraw | null>, pose: CamPose, p: { width: number; height: number }, batches: Map<FrameNode, number>, flatShown: boolean): ClipBox[] {
  const out: ClipBox[] = []
  const screen = (w: Vec3): [number, number] => {
    const q = toScreen(pose, w, p)
    return [q.x, q.y]
  }
  /** Точка слоя на экране: плоский — через свою матрицу, 3D — через камеру. */
  const at = (n: FrameNode, x: number, y: number, z = 0): [number, number] => (n.spatial ? screen(applyMat4(n.m4, x, y, z)) : applyAffine(n.world, x, y))
  const pivotOf = (n: FrameNode) => ({ pivot: at(n, n.tf.anchor[0], n.tf.anchor[1], n.clip.is3D ? n.tf.anchor[2] : 0), anchor: [n.tf.anchor[0], n.tf.anchor[1]] as [number, number] })
  /** Возвращает углы содержимого: на экране и в мире. */
  const walk = (nodes: FrameNode[]) => {
    const flat: [number, number][] = []
    const world: Vec3[] = []
    for (const n of nodes) {
      if (n.children) {
        const inner = walk(n.children)
        if (inner.flat.length) {
          let x0 = Infinity
          let y0 = Infinity
          let x1 = -Infinity
          let y1 = -Infinity
          let z = 0
          const add = (l: [number, number] | Vec3) => {
            x0 = Math.min(x0, l[0])
            y0 = Math.min(y0, l[1])
            x1 = Math.max(x1, l[0])
            y1 = Math.max(y1, l[1])
          }
          if (n.spatial) {
            const inv = invMat4(n.m4)
            if (inv) {
              let zs = 0
              for (const w of inner.world) {
                const l = applyMat4(inv, w[0], w[1], w[2])
                add(l)
                zs += l[2]
              }
              z = zs / Math.max(1, inner.world.length)
            }
          } else {
            for (const [x, y] of inner.flat) {
              const l = invertPoint(n.world, x, y)
              if (l) add(l)
            }
          }
          if (x1 >= x0) {
            const quad = [at(n, x0, y0, z), at(n, x1, y0, z), at(n, x1, y1, z), at(n, x0, y1, z)]
            out.push({ id: n.clip.id, x0, y0, x1, y1, m: n.world, path: n.path, group: true, ...pivotOf(n), quad, spatial: n.spatial, m4: n.m4, batch: -1 })
          }
        }
        flat.push(...inner.flat)
        world.push(...inner.world)
        continue
      }
      const d = draws.get(n)
      if (!d || (!n.spatial && !flatShown)) continue
      const b = d.box
      const quad = [at(n, b.x0, b.y0), at(n, b.x1, b.y0), at(n, b.x1, b.y1), at(n, b.x0, b.y1)]
      out.push({ id: n.clip.id, x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, m: n.world, path: n.path, group: false, ...pivotOf(n), quad, spatial: n.spatial, m4: n.m4, batch: batches.get(n) ?? -1 })
      flat.push(...quad)
      if (n.spatial) world.push(applyMat4(n.m4, b.x0, b.y0, 0), applyMat4(n.m4, b.x1, b.y0, 0), applyMat4(n.m4, b.x1, b.y1, 0), applyMat4(n.m4, b.x0, b.y1, 0))
    }
    return { flat, world }
  }
  walk(tree)
  return out
}
