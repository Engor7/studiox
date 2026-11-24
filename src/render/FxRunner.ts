/// Цепочка эффектов слоя: своя цель с запасом вокруг слоя, проходы на половинных числах, результат кэшируется, пока ничего не менялось.
import * as THREE from 'three'
import { BrushMaskRaster } from './brushMask'
import { toPath2D } from '../lib/bezier'
import { makePathField, pathFieldLayout } from '../lib/pathField'
import type { PathValue } from '../lib/types'
import { maskSignature, type MaskStep } from '../lib/layerMasks'
import { MAX_AURA_STEPS } from './effects/aura'
import { revealMix, revealOn } from './effects/reveal'
import { EDGE_GLSL } from './effects/edgeGlsl'
import type { EffectDef, FxAnchor, FxContext, FxImage, FxLut, FxRegion, FxRing, FxUniform, FxValues } from './effects/types'

const VS = /* glsl */ `
in vec3 position;
out vec2 vUv;
void main() {
  vUv = position.xy;
  gl_Position = vec4(position.xy * 2.0 - 1.0, 0.0, 1.0);
}`

const PRELUDE = /* glsl */ `
precision highp float;
precision highp sampler2D;
precision highp sampler3D;
in vec2 vUv;
out vec4 o;
`

/** Картинка слоя в цель с запасом. Край сглажен покрытием, как у самих слоёв. */
const SOURCE = /* glsl */ `
uniform sampler2D uTex;
uniform vec4 uRect;
uniform bool uOpaque;
void main() {
  vec2 uv = (vUv - uRect.xy) / uRect.zw;
  vec2 w = max(fwidth(uv), vec2(1e-6));
  vec2 cov = clamp((0.5 - abs(uv - 0.5)) / w + 0.5, 0.0, 1.0);
  vec4 c = texture(uTex, uv);
  if (uOpaque) c.a = 1.0;
  o = c * cov.x * cov.y;
}`

// Та же геометрия с запасом 1,5 пикселя, что у плоскости Space: растеризация округляет её вершины до субпикселей.
const PIXEL_SOURCE_VS = /* glsl */ `
in vec3 position;
uniform vec4 uRect;
uniform vec2 uSize;
out vec2 vUv;
void main() {
  vec2 expand = 1.5 / (uSize * uRect.zw);
  vUv = mix(-expand, 1.0 + expand, position.xy);
  gl_Position = vec4((uRect.xy + vUv * uRect.zw) * 2.0 - 1.0, 0.0, 1.0);
}`
const PIXEL_SOURCE = SOURCE.replace('(vUv - uRect.xy) / uRect.zw', 'vUv')

/** Готовый кадр уже сглажен. Повторное покрытие SOURCE подъедает его край даже при нейтральном эффекте. */
const FRAME_SOURCE = /* glsl */ `
uniform sampler2D uTex;
void main() { o = texelFetch(uTex, ivec2(gl_FragCoord.xy), 0); }`

/** Обрезка слоя: первый шаг цепочки. Край сглажен покрытием, как в SOURCE. uCrop — x0, y0, x1, y1 в долях цели. */
const CROP = /* glsl */ `
uniform sampler2D uInput;
uniform vec4 uCrop;
void main() {
  vec2 s = vec2(textureSize(uInput, 0));
  vec2 lo = clamp((vUv - uCrop.xy) * s + 0.5, 0.0, 1.0);
  vec2 hi = clamp((uCrop.zw - vUv) * s + 0.5, 0.0, 1.0);
  o = texture(uInput, vUv) * lo.x * lo.y * hi.x * hi.y;
}`

/** Сдвиг на целое число пикселей между целями разного размера. За краем источника пусто. */
const SHIFT = /* glsl */ `
uniform sampler2D uInput;
uniform vec2 uBy;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) - ivec2(uBy);
  ivec2 s = textureSize(uInput, 0);
  o = p.x < 0 || p.y < 0 || p.x >= s.x || p.y >= s.y ? vec4(0.0) : texelFetch(uInput, p, 0);
}`

/** Сдвиг с продлением края: за краем источника — его крайний пиксель. */
const SHIFT_CLAMP = /* glsl */ `
uniform sampler2D uInput;
uniform vec2 uBy;
void main() { o = texelFetch(uInput, clamp(ivec2(gl_FragCoord.xy) - ivec2(uBy), ivec2(0), textureSize(uInput, 0) - 1), 0); }`

/** Картинка, достроенная за настоящей по правилу «За краем». */
const EXTEND = /* glsl */ `
${EDGE_GLSL}
uniform sampler2D uInput;
uniform vec4 uReal;
uniform int uMode;
void main() { o = edgeTexture(uInput, vUv, uReal, uMode); }`

/** 2×2 за один отсчёт: точка попадает между четырьмя текселями. */
const DOWN = /* glsl */ `
uniform sampler2D uInput;
void main() { o = texture(uInput, vUv); }`

/** Гаусс: пары соседних текселей читаются одним отсчётом. */
const GAUSS = /* glsl */ `
uniform sampler2D uInput;
uniform vec2 uStep;
uniform float uSigma;
void main() {
  float k = -0.5 / (uSigma * uSigma);
  vec4 sum = texture(uInput, vUv);
  float total = 1.0;
  // До 4σ: обрезка на 3σ занижает σ на 1,3%, и на смене уровня пирамиды это заметный скачок
  int n = int(ceil(uSigma * 4.0));
  for (int i = 1; i <= n; i += 2) {
    float a = float(i);
    float wa = exp(k * a * a);
    float wb = exp(k * (a + 1.0) * (a + 1.0));
    float w = wa + wb;
    vec2 off = uStep * (a + wb / w);
    sum += (texture(uInput, vUv + off) + texture(uInput, vUv - off)) * w;
    total += 2.0 * w;
  }
  o = sum / total;
}`

/** Плавное увеличение: кубический B-сплайн по четырём отсчётам. */
const UP = /* glsl */ `
uniform sampler2D uInput;
uniform vec2 uSize;
void main() {
  vec2 p = vUv * uSize - 0.5;
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 f2 = f * f;
  vec2 f3 = f2 * f;
  vec2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w2 = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0;
  vec2 w3 = f3 / 6.0;
  vec2 g0 = w0 + w1;
  vec2 g1 = w2 + w3;
  // Пары текселей (i−1, i) и (i+1, i+2): отсчёт между ними, центры текселей — на половинах
  vec2 h0 = (i - 0.5 + w1 / g0) / uSize;
  vec2 h1 = (i + 1.5 + w3 / g1) / uSize;
  o = g0.x * g0.y * texture(uInput, h0)
    + g1.x * g0.y * texture(uInput, vec2(h1.x, h0.y))
    + g0.x * g1.y * texture(uInput, vec2(h0.x, h1.y))
    + g1.x * g1.y * texture(uInput, h1);
}`

/** Поле расстояний: вектор до ближайшего непрозрачного пикселя. */
const SEED = /* glsl */ `
uniform sampler2D uInput;
void main() {
  float a = texture(uInput, vUv).a;
  o = a >= 0.5 ? vec4(0.0, 0.0, a, 1.0) : vec4(30000.0, 30000.0, 0.0, 0.0);
}`

/** Шаг заливки скачками: смотрим на соседей через step пикселей. */
const FLOOD = /* glsl */ `
uniform sampler2D uInput;
uniform float uJump;
void main() {
  ivec2 size = textureSize(uInput, 0);
  ivec2 here = ivec2(gl_FragCoord.xy);
  int s = int(uJump);
  vec4 best = texelFetch(uInput, here, 0);
  float bd = dot(best.xy, best.xy);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      if (x == 0 && y == 0) continue;
      ivec2 d = ivec2(x, y) * s;
      ivec2 p = here + d;
      if (p.x < 0 || p.y < 0 || p.x >= size.x || p.y >= size.y) continue;
      vec4 c = texelFetch(uInput, p, 0);
      if (c.a < 0.5) continue;
      vec2 v = c.xy + vec2(d);
      float dd = dot(v, v);
      if (dd < bd) {
        bd = dd;
        best = vec4(v, c.b, 1.0);
      }
    }
  }
  o = best;
}`

const GROWN = /* glsl */ `
uniform sampler2D uInput, uField;
uniform float uRadius;
void main() {
  float a = texture(uInput, vUv).a;
  vec4 f = texelFetch(uField, ivec2(gl_FragCoord.xy), 0);
  // Край сглажен по альфе ближайшего пикселя: контур не ступенчатый
  float d = length(f.xy) - (f.b - 0.5);
  o = vec4(0.0, 0.0, 0.0, f.a < 0.5 ? a : max(a, clamp(uRadius - d + 0.5, 0.0, 1.0)));
}`

/** Зёрна снаружи силуэта: заливка скачками даёт каждому пикселю внутри вектор до ближайшего пикселя за краем. */
const SEED_OUT = /* glsl */ `
uniform sampler2D uInput;
void main() {
  float a = texture(uInput, vUv).a;
  o = a < 0.5 ? vec4(0.0, 0.0, 1.0 - a, 1.0) : vec4(30000.0, 30000.0, 0.0, 0.0);
}`

/** Расстояние до края изнутри. Край сглажен по альфе ближайшего внешнего пикселя; куда заливка не дошла, там предел. */
const DEPTH = /* glsl */ `
uniform sampler2D uField;
uniform float uRadius;
void main() {
  vec4 f = texelFetch(uField, ivec2(gl_FragCoord.xy), 0);
  o = vec4(f.a < 0.5 ? uRadius : clamp(length(f.xy) - (f.b - 0.5), 0.0, uRadius), 0.0, 0.0, 1.0);
}`

/** Вторая картинка под слоем ложится поверх первой. */
const UNDER_OVER = /* glsl */ `
uniform sampler2D uTop, uBottom;
void main() {
  vec4 top = texture(uTop, vUv);
  o = top + texture(uBottom, vUv) * (1.0 - top.a);
}`

/**
 * Одна маска поверх суммы предыдущих. Покрытие хранится в альфе. d — расстояние до края со знаком, внутри меньше нуля,
 * переход шириной в растушёвку по центру края; без растушёвки — в пиксель, поэтому край сглажен и деления на ноль нет.
 * Сумма: сложить — объединение a + m − a·m, вычесть — a·(1 − m), пересечь — a·m: на резком крае это ровно AE, на мягком без изломов.
 */
const MASK = /* glsl */ `
uniform sampler2D uAcc, uShape;
uniform int uKind, uMode;
uniform bool uFirst, uInvert;
uniform float uStart;
uniform vec4 uBox;
uniform vec2 uCenter, uHalf;
uniform float uCos, uSin, uRound, uFeather, uExpand, uOpacity, uPx;
float rectD(vec2 q) {
  vec2 e = abs(q) - uHalf + uRound;
  return length(max(e, 0.0)) + min(max(e.x, e.y), 0.0) - uRound;
}
// Расстояние до эллипса первого порядка: точное у окружности и у самого края, в центре — меньшая полуось
float ellipseD(vec2 q) {
  vec2 r = max(uHalf, vec2(1e-3));
  float k0 = length(q / r);
  float k1 = length(q / (r * r));
  return k1 < 1e-9 ? -min(r.x, r.y) : k0 * (k0 - 1.0) / k1;
}
void main() {
  vec2 p = mix(uBox.xy, uBox.zw, vUv) - uCenter;
  vec2 q = vec2(uCos * p.x + uSin * p.y, -uSin * p.x + uCos * p.y);
  float m;
  if (uKind >= 3) m = texture(uShape, vUv).a;
  else {
    float d = uKind == 0 ? rectD(q) : uKind == 1 ? ellipseD(q) : -q.x;
    float t = clamp(-(d - uExpand) / max(uFeather, uPx) + 0.5, 0.0, 1.0);
    m = t * t * (3.0 - 2.0 * t);
  }
  if (uInvert) m = 1.0 - m;
  m *= uOpacity;
  float a = uFirst ? uStart : texture(uAcc, vUv).a;
  o = vec4(uMode == 0 ? a + m - a * m : uMode == 1 ? a * (1.0 - m) : a * m);
}`

/** Растр контура из Canvas: покрытие — в альфу. */
const COVERAGE = /* glsl */ `
uniform sampler2D uTex;
void main() { o = vec4(texture(uTex, vUv).a); }`

const INVERT = /* glsl */ `
uniform sampler2D uInput;
void main() { o = vec4(1.0 - texture(uInput, vUv).a); }`

/** Маска слоя: премультиплированный цвет умножается на покрытие. */
/** Половина: каждый тексел — среднее четырёх, за краем — пусто. Нечётная сторона: последний тексел наполовину из пустоты. */
const HALVE = /* glsl */ `
uniform sampler2D uInput;
vec4 at(ivec2 p, ivec2 n) {
  return p.x < n.x && p.y < n.y ? texelFetch(uInput, p, 0) : vec4(0.0);
}
void main() {
  ivec2 n = textureSize(uInput, 0);
  ivec2 p = ivec2(gl_FragCoord.xy) * 2;
  o = (at(p, n) + at(p + ivec2(1, 0), n) + at(p + ivec2(0, 1), n) + at(p + ivec2(1, 1), n)) * 0.25;
}`

const MASK_APPLY = /* glsl */ `
uniform sampler2D uInput, uMask;
void main() { o = texture(uInput, vUv) * texture(uMask, vUv).a; }`

/** Смесь с маской: внутри — результат, снаружи — то, что было до шага. Общий шаг для маски эффекта и корректирующего. */
const MASK_MIX = /* glsl */ `
uniform sampler2D uFrom, uTo, uMask;
void main() { o = mix(texture(uFrom, vUv), texture(uTo, vUv), texture(uMask, vUv).a); }`

const BRUSH = /* glsl */ `
uniform sampler2D uField;
uniform float uWidth, uExpand;
void main() {
  float d = -texture(uField, vUv).r + uExpand;
  float a = smoothstep(-uWidth * 0.5, uWidth * 0.5, d);
  o = vec4(0.0, 0.0, 0.0, a);
}`

const MASK_KINDS = ['rect', 'ellipse', 'linear', 'path', 'brush']
const MASK_MODES = ['add', 'subtract', 'intersect']

/** Где лежит маска относительно цели: координаты маски у краёв цели и пикселей цели на единицу маски. */
export interface MaskSpace {
  box: [number, number, number, number]
  px: number
}

class Img implements FxImage {
  frame = 0
  constructor(
    readonly rt: THREE.WebGLRenderTarget,
    readonly width: number,
    readonly height: number,
  ) {}
}

const NONE = -2147483648

/** Кольцо прошлых кадров эффекта: атлас в 8 бит (картинки премультиплированы и мелкие), номер кадра в каждой клетке */
class Ring {
  frames: Int32Array
  /** Печать слоя, с которой записан кадр клетки: после правки слоя старые кадры служат, пока их не перепишет догон */
  stamps: string[]
  last = NONE
  used = 0
  constructor(
    readonly img: Img,
    readonly size: number,
    readonly cols: number,
    readonly rows: number,
    readonly w: number,
    readonly h: number,
    public stamp: string,
  ) {
    this.frames = new Int32Array(size).fill(NONE)
    this.stamps = new Array(size).fill('')
  }
}

const TILE_READ = /* glsl */ `
uniform sampler2D uAtlas;
uniform vec4 uTile;
void main() { o = texture(uAtlas, uTile.xy + vUv * uTile.zw); }`

const TILE_COPY = /* glsl */ `
uniform sampler2D uInput;
void main() { o = texture(uInput, vUv); }`

class Lut implements FxLut {
  frame = 0
  constructor(
    readonly tex: THREE.Texture,
    readonly size: number,
  ) {}
}

/** Половинные числа фильтруются всегда, в отличие от обычных плавающих. */
function halves(data: Float32Array) {
  const out = new Uint16Array(data.length)
  for (let i = 0; i < data.length; i++) out[i] = THREE.DataUtils.toHalfFloat(data[i])
  return out
}

export interface FxStep {
  def: EffectDef
  values: FxValues
  data?: unknown
  /** Где действует эффект */
  masks?: MaskStep[]
}

export interface FxSource {
  tex: THREE.Texture
  x0: number
  y0: number
  x1: number
  y1: number
  opaque: boolean
  /** Сплошной прямоугольник без прозрачности: видео, непрозрачная картинка. Кадр под корректирующим и папкой — всегда */
  solid?: boolean
  /** Уже собранная картинка размера frame: скопировать пиксели без нового сглаживания границы */
  frameSource?: boolean
  /** Покрытие подложки в координатах готового кадра */
  cover?: THREE.Texture
  /** Где слой подложки в кадре */
  anchor?: FxAnchor
  /** Силуэты слоёв под корректирующим, кроме нижнего (фона), в координатах готового кадра */
  objects?: THREE.Texture
  /** Эффекты действуют на то, что под слоем: корректирующий и фон */
  beneath?: boolean
  /** Своя область корректирующего в пикселях кадра (координаты выхода) */
  region?: FxRegion
  /** Рамка самого слоя, если она не совпадает с картинкой: у текста и фигуры картинка шире на обводку */
  box?: { x0: number; y0: number; x1: number; y1: number }
  /** Пересечение рамки слоя с кадром, в единицах слоя. */
  visibleBox?: { x0: number; y0: number; x1: number; y1: number }
  /** Дробная часть положения слоя в пикселях вывода: выравнивает тексели без изменения положения слоя. */
  pixelOffset?: [number, number]
  /** Проекция начала слоя и направления его осей в пикселях вывода. */
  pixelPlane?: [number, number, number, number]
  /** Обрезка: что оставить, в единицах слоя */
  crop?: [number, number, number, number]
  /** Маски слоя: после обрезки, до эффектов, как в AE */
  masks?: MaskStep[]
  /** Координаты масок, если это не единицы слоя: у корректирующего и группы — пиксели проекта от центра кадра */
  space?: MaskSpace
}

export interface FxResult {
  tex: THREE.Texture
  /** То, что эффекты просят нарисовать под слоем, за его силуэтом */
  under?: THREE.Texture
  x0: number
  y0: number
  x1: number
  y1: number
}

interface Cached extends FxResult {
  sig: string
  img: Img
  underImg?: Img
}

/**
 * Путь кадра (папка, корректирующий, фон): результат размером width×height. pad — запас за кадром слева, сверху, справа, снизу:
 * эффекты идут в цели шире на него, потом в выход попадает только середина. real — у источника есть настоящая картинка
 * в запасе (содержимое папки нарисовано в цель с запасом); иначе источник размером с выход, а запас пуст: в нём только силуэт.
 */
export interface FxFrame {
  width: number
  height: number
  pad?: [number, number, number, number]
  real?: boolean
}

/** Запас за кадром, который просит стек: наибольший по эффектам, пиксели цели. */
export const overscanOf = (steps: FxStep[], px: number, frame: { width: number; height: number }) => Math.max(0, ...steps.map((s) => s.def.overscan?.(s.values, px, frame) ?? 0))

/** Размер цели кратен этому: при анимации запаса цели не пересоздаются на каждом кадре. */
const SIZE_STEP = 64
/** Цель, не нужная столько кадров, освобождается */
const IDLE_FRAMES = 240

export class FxRunner {
  private scene = new THREE.Scene()
  private cam = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1)
  private mesh: THREE.Mesh
  private mats = new Map<string, THREE.RawShaderMaterial>()
  private pointScene = new THREE.Scene()
  private pointMesh: THREE.Points | null = null
  private pointMats = new Map<string, THREE.RawShaderMaterial>()
  private pointRange?: number[]
  private pool = new Map<string, Img[]>()
  private cache = new Map<string, Cached>()
  private live: Img[] = []
  private luts = new Map<string, Lut>()
  /** Кольца прошлых кадров эффектов со следом: `${id}:${место эффекта}` */
  private rings = new Map<string, Ring>()
  /** Кадры, которых не хватило кольцам в этом кадре: их догоняет FrameRenderer.warmUp */
  readonly wants = new Set<number>()
  /** Один растр на место эффекта: при правке точек старый сразу освобождается */
  private pathFields = new Map<string, { sig: string; image: Lut; box: [number, number, number, number] }>()
  /** Растры контуров по маске: заново, только если контур или цель изменились */
  private rasters = new Map<string, { sig: string; img: Img }>()
  /** Готовые маски кадра для корректирующего и группы */
  private frameMasks = new Map<string, { sig: string; img: Img }>()
  private previewId: string | null = null
  private preview: { image: Img; box: MaskSpace['box']; sig: string; maskSig: string; manual: boolean } | null = null
  private canvas: OffscreenCanvas | null = null
  private brushes: BrushMaskRaster
  /** Подставляется в неиспользуемый вход шейдера: цель, в которую пишем, читать нельзя */
  private blank: Img | null = null
  private frame = 0
  /** Сколько раз цепочка считалась заново, а не взята из кэша */
  runs = 0

  constructor(private three: THREE.WebGLRenderer) {
    this.brushes = new BrushMaskRaster(three)
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), 3))
    geo.setIndex([0, 1, 2, 2, 1, 3])
    this.mesh = new THREE.Mesh(geo)
    this.mesh.frustumCulled = false
    this.scene.add(this.mesh)
  }

  private acquire(w: number, h: number): Img {
    const key = `${w}x${h}`
    const list = this.pool.get(key)
    const img =
      list?.pop() ??
      new Img(
        new THREE.WebGLRenderTarget(w, h, { format: THREE.RGBAFormat, type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: false, stencilBuffer: false, colorSpace: THREE.NoColorSpace }),
        w,
        h,
      )
    img.frame = this.frame
    this.live.push(img)
    return img
  }

  private release(img: Img) {
    const i = this.live.indexOf(img)
    if (i >= 0) this.live.splice(i, 1)
    img.frame = this.frame
    const key = `${img.width}x${img.height}`
    const list = this.pool.get(key)
    if (list) list.push(img)
    else this.pool.set(key, [img])
  }

  /** Кольцо места эффекта. Другой размер — новое пустое; другая печать содержимого — все кадры забыты. */
  private ring(key: string, size: number, w: number, h: number, stamp: string, warm: boolean): FxRing {
    const cols = Math.ceil(Math.sqrt(size)), rows = Math.ceil(size / cols)
    let r = this.rings.get(key)
    if (r && (r.size !== size || r.w !== w || r.h !== h)) {
      r.img.rt.dispose()
      r = undefined
    }
    if (!r) {
      const rt = new THREE.WebGLRenderTarget(cols * w, rows * h, { format: THREE.RGBAFormat, type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: false, stencilBuffer: false, colorSpace: THREE.NoColorSpace })
      r = new Ring(new Img(rt, cols * w, rows * h), size, cols, rows, w, h, stamp)
      this.rings.set(key, r)
    }
    const ring = r
    ring.stamp = stamp
    ring.used = this.frame
    const slot = (f: number) => ((f % size) + size) % size
    const tile = (s: number) => [(s % cols) / cols, Math.floor(s / cols) / rows, 1 / cols, 1 / rows]
    return {
      atlas: ring.img, cols, rows, size, slot,
      has: (f) => {
        const s = slot(f), here = ring.frames[s] === f
        if (!(here && ring.stamps[s] === stamp) && !warm) this.wants.add(f)
        return here
      },
      write: (f, fragment, uniforms) => {
        // Воспроизведение пропускает кадры (4K, несколько аур): пропуск — копия последнего, иначе память рвётся и облако мигает
        const gap = f - ring.last
        if (!warm && ring.last !== NONE && gap > 1 && gap <= size && ring.frames[slot(ring.last)] === ring.last) {
          const copy = this.acquire(w, h)
          this.draw(TILE_READ, { uAtlas: ring.img, uTile: tile(slot(ring.last)) }, copy)
          for (let g = ring.last + 1; g < f; g++) {
            // Кадр, уже записанный раньше, верен: не затирать его копией
            if (ring.frames[slot(g)] === g && ring.stamps[slot(g)] === stamp) continue
            this.drawTile(ring, slot(g), TILE_COPY, { uInput: copy })
            ring.frames[slot(g)] = g
            ring.stamps[slot(g)] = ''
          }
          this.release(copy)
        }
        this.drawTile(ring, slot(f), fragment, uniforms)
        ring.frames[slot(f)] = f
        ring.stamps[slot(f)] = stamp
        ring.last = f
      },
    }
  }

  private drawTile(r: Ring, s: number, fragment: string, uniforms: Record<string, FxUniform>) {
    const m = this.material(fragment, uniforms)
    for (const k in uniforms) {
      const v = uniforms[k]
      m.uniforms[k].value = v instanceof Img ? v.rt.texture : v instanceof Lut ? v.tex : v
    }
    m.uniformsNeedUpdate = true
    this.mesh.material = m
    const rt = r.img.rt, x = (s % r.cols) * r.w, y = Math.floor(s / r.cols) * r.h
    rt.viewport.set(x, y, r.w, r.h)
    rt.scissor.set(x, y, r.w, r.h)
    rt.scissorTest = true
    this.three.setRenderTarget(rt)
    this.three.render(this.scene, this.cam)
    rt.viewport.set(0, 0, rt.width, rt.height)
    rt.scissor.set(0, 0, rt.width, rt.height)
    rt.scissorTest = false
    this.three.setRenderTarget(null)
  }

  private material(fragment: string, uniforms: Record<string, FxUniform>) {
    let m = this.mats.get(fragment)
    if (!m) {
      const u: Record<string, THREE.IUniform> = {}
      for (const k in uniforms) u[k] = { value: null }
      m = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: fragment === PIXEL_SOURCE ? PIXEL_SOURCE_VS : VS, fragmentShader: PRELUDE + fragment, uniforms: u, depthTest: false, depthWrite: false, side: THREE.DoubleSide, blending: THREE.NoBlending })
      this.mats.set(fragment, m)
    }
    return m
  }

  private draw(fragment: string, uniforms: Record<string, FxUniform | THREE.Texture>, out: Img, roundHalf = false) {
    // Metal пишет в RGBA16F с округлением к нулю: даже 1 − 0.00001 превращается в 0.99951.
    // Явное округление к ближайшему half сохраняет нейтральность готового кадра и не зависит от силы эффекта
    if (roundHalf) fragment = `#define main effectMain\n${fragment}\n#undef main\nvoid main() {
      effectMain();
      o = vec4(unpackHalf2x16(packHalf2x16(o.rg)), unpackHalf2x16(packHalf2x16(o.ba)));
    }`
    const m = this.material(fragment, uniforms as Record<string, FxUniform>)
    for (const k in uniforms) {
      const v = uniforms[k]
      m.uniforms[k].value = v instanceof Img ? v.rt.texture : v instanceof Lut ? v.tex : v
    }
    m.uniformsNeedUpdate = true
    this.mesh.material = m
    this.three.setRenderTarget(out.rt)
    this.three.render(this.scene, this.cam)
  }

  private points(vertex: string, fragment: string, uniforms: Record<string, FxUniform>, count: number, base: FxImage) {
    const key = vertex + fragment
    let mat = this.pointMats.get(key)
    if (!mat) {
      const precision = 'precision highp float;\nprecision highp int;\nprecision highp sampler2D;\n'
      mat = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: precision + vertex, fragmentShader: precision + fragment,
        uniforms: { ...Object.fromEntries(Object.keys(uniforms).map(k => [k, { value: null }])), uPointRange: { value: this.pointRange ??= Array.from(this.three.getContext().getParameter(this.three.getContext().ALIASED_POINT_SIZE_RANGE)) } },
        depthTest: false, depthWrite: false, transparent: true, blending: THREE.CustomBlending,
        blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor })
      this.pointMats.set(key, mat)
    }
    if (!this.pointMesh || this.pointMesh.geometry.getAttribute('position').count < count) {
      if (this.pointMesh) {
        this.pointScene.remove(this.pointMesh)
        this.pointMesh.geometry.dispose()
      }
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.BufferAttribute(new Uint8Array(count), 1))
      // Three.js считает центр для сортировки даже при frustumCulled=false. Данные атрибута — заглушка.
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1)
      this.pointMesh = new THREE.Points(geo, mat)
      this.pointMesh.frustumCulled = false
      this.pointScene.add(this.pointMesh)
    }
    this.pointMesh.geometry.setDrawRange(0, count)
    this.pointMesh.material = mat
    for (const k in uniforms) {
      const v = uniforms[k]
      mat.uniforms[k].value = v instanceof Img ? v.rt.texture : v instanceof Lut ? v.tex : v
    }
    mat.uniformsNeedUpdate = true
    const out = this.acquire(base.width, base.height)
    this.three.setRenderTarget(out.rt)
    const color = this.three.getClearColor(new THREE.Color()), alpha = this.three.getClearAlpha()
    this.three.setClearColor(0, 0)
    this.three.clear()
    this.three.render(this.pointScene, this.cam)
    this.three.setClearColor(color, alpha)
    return out
  }

  /** Таблица по ключу содержимого: создаётся один раз, освобождается, когда давно не нужна. */
  private lut(key: string, size: number, make: () => THREE.Texture, atlas = false) {
    let l = this.luts.get(key)
    if (!l) {
      const tex = make()
      tex.format = THREE.RGBAFormat
      tex.type = atlas ? THREE.UnsignedByteType : THREE.HalfFloatType
      tex.colorSpace = THREE.NoColorSpace
      tex.minFilter = atlas ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter
      tex.magFilter = THREE.LinearFilter
      if (atlas) {
        tex.flipY = false
        tex.generateMipmaps = true
      }
      tex.needsUpdate = true
      l = new Lut(tex, size)
      this.luts.set(key, l)
    }
    l.frame = this.frame
    return l
  }

  private pathField(key: string, path: PathValue, density: number, sharp: boolean) {
    const layout = pathFieldLayout(path, density, sharp ? 4096 : 2048)
    const sig = `${layout.w}x${layout.h}|${layout.box}|${path}`
    const hit = this.pathFields.get(key)
    if (hit?.sig === sig) {
      hit.image.frame = this.frame
      return hit
    }
    hit?.image.tex.dispose()
    const tex = new THREE.DataTexture(halves(makePathField(path, layout)), layout.w, layout.h)
    tex.type = THREE.HalfFloatType
    tex.colorSpace = THREE.NoColorSpace
    tex.minFilter = tex.magFilter = THREE.LinearFilter
    tex.generateMipmaps = false
    tex.needsUpdate = true
    const image = new Lut(tex, layout.w)
    image.frame = this.frame
    const out = { sig, image, box: layout.box }
    this.pathFields.set(key, out)
    return out
  }

  /** Гаусс. Больше σ = 4 — на уменьшенной копии: дисперсию вносят и уменьшение, и увеличение, поэтому σ там чуть меньше и уровни сходятся без скачка. */
  private blur(input: Img, sigma: number, fade = false): Img {
    if (sigma < 0.2) return input
    if (fade) return this.blurFading(input, sigma)
    let level = 0
    while (sigma / 2 ** level > 4 && level < 8 && Math.min(input.width, input.height) / 2 ** (level + 1) >= 8) level++
    const made: Img[] = []
    let img = input
    for (let i = 0; i < level; i++) {
      const next = this.acquire(Math.max(1, Math.ceil(img.width / 2)), Math.max(1, Math.ceil(img.height / 2)))
      this.draw(DOWN, { uInput: img }, next)
      made.push(next)
      img = next
    }
    const k = 2 ** level
    const s = level ? Math.sqrt(Math.max(0.04, (sigma * sigma) / (k * k) - 1 / 3 - (1 - 1 / (k * k)) / 12)) : sigma
    const h = this.acquire(img.width, img.height)
    this.draw(GAUSS, { uInput: img, uStep: [1 / img.width, 0], uSigma: s }, h)
    const v = this.acquire(img.width, img.height)
    this.draw(GAUSS, { uInput: h, uStep: [0, 1 / img.height], uSigma: s }, v)
    this.release(h)
    let out = v
    if (level) {
      out = this.acquire(input.width, input.height)
      this.draw(UP, { uInput: v, uSize: [v.width, v.height] }, out)
      this.release(v)
    }
    for (const m of made) this.release(m)
    return out
  }

  /**
   * Гаусс, у которого за краем картинки пусто. Считается на цели с прозрачным запасом 3σ: чтение за её краем прижато к пустоте.
   * Запас кратен шагу цели, чтобы при анимации σ цели не пересоздавались.
   */
  private blurFading(input: Img, sigma: number): Img {
    const margin = Math.ceil(Math.ceil(sigma * 3) / SIZE_STEP) * SIZE_STEP
    const wide = this.acquire(input.width + margin * 2, input.height + margin * 2)
    this.draw(SHIFT, { uInput: input, uBy: [margin, margin] }, wide)
    const blurred = this.blur(wide, sigma)
    this.release(wide)
    const out = this.acquire(input.width, input.height)
    this.draw(SHIFT, { uInput: blurred, uBy: [-margin, -margin] }, out)
    this.release(blurred)
    return out
  }

  /**
   * Гаусс, у которого за краем картинки — её крайний пиксель, как у плотной картинки. Обычный прижимает к краю грубый уровень пирамиды:
   * его крайний тексел — среднее до 2^уровень пикселей, и форма у края цели продолжается за ним, хотя крайний пиксель пуст.
   * Результат не зависит от того, где проходит край цели: стекло у края кадра то же, что в середине кадра побольше.
   */
  private blurClamped(input: Img, sigma: number): Img {
    if (sigma < 0.2) return input
    const margin = Math.ceil(Math.ceil(sigma * 3) / SIZE_STEP) * SIZE_STEP
    // Стороны кратны 2^8: каждый уровень пирамиды — ровно половина, без сдвига на долю текселя у нечётной стороны
    const side = (n: number) => Math.ceil((n + margin * 2) / 256) * 256
    const wide = this.acquire(side(input.width), side(input.height))
    this.draw(SHIFT_CLAMP, { uInput: input, uBy: [margin, margin] }, wide)
    const blurred = this.blur(wide, sigma)
    this.release(wide)
    const out = this.acquire(input.width, input.height)
    this.draw(SHIFT, { uInput: blurred, uBy: [-margin, -margin] }, out)
    this.release(blurred)
    return out
  }

  /** Расширение по альфе: заливка скачками, число проходов — от радиуса, а не от размера картинки. */
  private grow(input: Img, radius: number): Img {
    if (radius < 0.25) return input
    let field = this.acquire(input.width, input.height)
    this.draw(SEED, { uInput: input }, field)
    let jump = 2 ** Math.ceil(Math.log2(Math.max(1, Math.min(radius + 1, 512))))
    while (jump >= 1) {
      const next = this.acquire(input.width, input.height)
      this.draw(FLOOD, { uInput: field, uJump: jump }, next)
      this.release(field)
      field = next
      jump = jump === 1 ? 0 : jump / 2
    }
    const out = this.acquire(input.width, input.height)
    this.draw(GROWN, { uInput: input, uField: field, uRadius: radius }, out)
    this.release(field)
    return out
  }

  /** Глубина внутри силуэта: та же заливка скачками, что у расширения, но зёрна — пиксели за краем. */
  private depth(input: Img, radius: number): Img {
    let field = this.acquire(input.width, input.height)
    this.draw(SEED_OUT, { uInput: input }, field)
    let jump = 2 ** Math.ceil(Math.log2(Math.max(1, Math.min(radius + 1, 1024))))
    while (jump >= 1) {
      const next = this.acquire(input.width, input.height)
      this.draw(FLOOD, { uInput: field, uJump: jump }, next)
      this.release(field)
      field = next
      jump = jump === 1 ? 0 : jump / 2
    }
    const out = this.acquire(input.width, input.height)
    this.draw(DEPTH, { uField: field, uRadius: radius }, out)
    this.release(field)
    return out
  }

  /** Цель вне запаса одного запуска: живёт в кэше, пока нужна. */
  private keep(img: Img) {
    const i = this.live.indexOf(img)
    if (i >= 0) this.live.splice(i, 1)
    return img
  }

  /**
   * Контур в растр размером с цель: Path2D в Canvas, потом в цель. При растушёвке шире пары пикселей — в половинном размере:
   * размытие всё равно убирает подробности, а растр и размытие вчетверо дешевле.
   */
  private pathImg(key: string, m: MaskStep, sp: MaskSpace, w: number, h: number, half: boolean): Img {
    const k = half ? 0.5 : 1
    const rw = Math.max(1, Math.ceil(w * k))
    const rh = Math.max(1, Math.ceil(h * k))
    const [x0, y0, x1, y1] = sp.box
    const sig = `${rw}x${rh}|${sp.box}|${m.path}`
    const hit = this.rasters.get(key)
    if (hit && hit.sig === sig) {
      hit.img.frame = this.frame
      return hit.img
    }
    if (hit) this.release(hit.img)
    const canvas = (this.canvas ??= new OffscreenCanvas(rw, rh))
    if (canvas.width !== rw || canvas.height !== rh) [canvas.width, canvas.height] = [rw, rh]
    const ctx = canvas.getContext('2d')!
    ctx.clearRect(0, 0, rw, rh)
    ctx.fillStyle = '#fff'
    ctx.fill(toPath2D(m.path!, true, (x, y) => [((x - x0) / (x1 - x0)) * rw, ((y - y0) / (y1 - y0)) * rh]))
    // Свой Texture на каждый растр: у одного Texture смена размера оставила бы старый кадр
    const tex = new THREE.CanvasTexture(canvas)
    tex.flipY = false
    tex.colorSpace = THREE.NoColorSpace
    tex.generateMipmaps = false
    tex.minFilter = THREE.LinearFilter
    const img = this.keep(this.acquire(rw, rh))
    this.draw(COVERAGE, { uTex: tex }, img)
    tex.dispose()
    this.rasters.set(key, { sig, img })
    return img
  }

  /** Форма контура с расширением и растушёвкой, покрытие в альфе. Результат — временная цель запуска. */
  private pathShape(key: string, m: MaskStep, sp: MaskSpace, w: number, h: number): Img {
    // Растушёвка как у фигур: σ перехода smoothstep шириной f равна f/√20
    const sigma = (m.feather / Math.sqrt(20)) * sp.px
    const half = sigma > 2
    const k = half ? 0.5 : 1
    let img = this.pathImg(key, m, sp, w, h, half)
    const grow = m.expand * sp.px * k
    if (grow >= 0.25) img = this.grow(img, grow)
    else if (grow <= -0.25) {
      const inv = this.acquire(img.width, img.height)
      this.draw(INVERT, { uInput: img }, inv)
      const grown = this.grow(inv, -grow)
      img = this.acquire(img.width, img.height)
      this.draw(INVERT, { uInput: grown }, img)
    }
    return this.blur(img, sigma * k)
  }

  private brushShape(key: string, m: MaskStep, sp: MaskSpace, w: number, h: number): Img {
    const sig = maskSignature({ strokes: m.strokes, fusion: m.fusion, box: sp.box, w, h, feather: m.feather, expand: m.expand, px: sp.px })
    const hit = this.rasters.get(key)
    if (hit?.sig === sig) { hit.img.frame = this.frame; return hit.img }
    if (hit) this.release(hit.img)
    const tex = this.brushes.field(key, m.strokes ?? [], m.fusion ?? 0, m.feather, m.expand, sp, w, h, this.frame)
    const out = this.acquire(w, h)
    this.draw(BRUSH, { uField: tex, uWidth: Math.max(m.feather, 1 / sp.px), uExpand: m.expand }, out)
    this.keep(out)
    this.rasters.set(key, { sig, img: out })
    return out
  }

  /** Картинка-маска размером с цель, покрытие в альфе. key — чей список: растры контуров кэшируются по нему и маске. */
  private mask(key: string, list: MaskStep[], sp: MaskSpace, w: number, h: number): Img {
    // Первая маска «Вычесть» или «Пересечь» действует на целый слой, как в AE
    const start = list[0].mode === 'add' ? 0 : 1
    const blank = (this.blank ??= this.keep(this.acquire(1, 1)))
    let acc: Img | null = null
    for (const m of list) {
      const out = this.acquire(w, h)
      const shape = m.kind === 'path' ? this.pathShape(`${key}:${m.id}`, m, sp, w, h) : m.kind === 'brush' ? this.brushShape(`${key}:${m.id}`, m, sp, w, h) : null
      const uniforms = {
          uAcc: acc ?? blank,
          uShape: shape ?? blank,
          uKind: MASK_KINDS.indexOf(m.kind),
          uMode: MASK_MODES.indexOf(m.mode),
          uFirst: !acc,
          uInvert: m.invert,
          uStart: start,
          uBox: sp.box,
          uCenter: m.center,
          uHalf: m.half,
          uCos: Math.cos(m.rot),
          uSin: Math.sin(m.rot),
          uRound: m.round,
          uFeather: m.feather,
          uExpand: m.expand,
          uOpacity: m.opacity,
          uPx: 1 / sp.px,
        }
      this.draw(MASK, uniforms, out)
      if (m.id === this.previewId) {
        const sig = maskSignature([m, sp, w, h])
        if (this.preview?.sig !== sig) {
          let image = this.preview?.image
          if (!image || image.width !== w || image.height !== h) {
            if (image) this.release(image)
            image = this.keep(this.acquire(w, h))
          }
          this.draw(MASK, { ...uniforms, uAcc: blank, uFirst: true, uStart: 0, uMode: 0 }, image)
          this.preview = { image, box: sp.box, sig, maskSig: maskSignature(m), manual: false }
        }
      }
      acc = out
    }
    return acc!
  }

  get brushStrokesRendered() { return this.brushes.strokesRendered }

  /** Выбор просмотра — только у рендера холста. Экспорт этот путь не включает. */
  selectMaskPreview(id: string | null) {
    if (id === this.previewId) return
    this.previewId = id
    if (this.preview) this.release(this.preview.image)
    this.preview = null
  }

  /** Неактивный эффект и выключенная маска тоже должны оставаться видимыми при правке. */
  ensureMaskPreview(m: MaskStep, sp: MaskSpace, w: number, h: number) {
    if (this.preview?.maskSig === maskSignature(m) && (!this.preview.manual || this.preview.image.width === w && this.preview.image.height === h && this.preview.box.join() === sp.box.join())) return
    this.frameMask('preview', [m], sp, w, h)
    if (this.preview) this.preview.manual = true
  }

  get maskPreview() {
    return this.preview ? { texture: this.preview.image.rt.texture, box: this.preview.box, id: this.previewId } : null
  }

  /** Маска кадра для корректирующего слоя и группы: размером с кадр, кэш по подписи значений. */
  frameMask(id: string, list: MaskStep[], sp: MaskSpace, w: number, h: number): THREE.Texture {
    const sig = `${w}x${h}|${sp.box}|${sp.px}|${maskSignature(list)}`
    const hit = this.frameMasks.get(id)
    if (hit && hit.sig === sig && (this.preview || !list.some(m => m.id === this.previewId))) {
      hit.img.frame = this.frame
      return hit.img.rt.texture
    }
    const img = this.mask(id, list, sp, w, h)
    this.keep(img)
    for (const m of [...this.live]) this.release(m)
    this.live.length = 0
    if (hit) this.release(hit.img)
    this.frameMasks.set(id, { sig, img })
    return img.rt.texture
  }

  /**
   * Прогнать слой через эффекты. rect — куда лечь в единицах слоя: не задан — вокруг слоя с запасом.
   * b — пикселей цели на единицу слоя, pxPerUnit — то же для параметров: у группы-картинки они разные.
   * at — время кадра для эффектов, которые меняются сами.
   */
  run(id: string, sig: string, steps: FxStep[], src: FxSource, b: number, pxPerUnit: number, rotation: number, at: { time: number; frame: number; pixelRatio?: number; warm?: boolean }, frame?: FxFrame): FxResult {
    if (at.warm) sig = `warm|${sig}`
    const hit = this.cache.get(id)
    const needsPreview = !this.preview && (src.masks?.some(m => m.id === this.previewId) || steps.some(s => s.masks?.some(m => m.id === this.previewId)))
    if (hit && hit.sig === sig && !needsPreview && !steps.some(s => s.def.trail)) {
      hit.img.frame = this.frame
      return hit
    }
    this.runs++
    let x0: number
    let y0: number
    let x1: number
    let y1: number
    let w: number
    let h: number
    let scale = b
    const [pl, pt, pr, pb] = frame?.pad ?? [0, 0, 0, 0]
    const padded = pl + pt + pr + pb > 0
    if (frame) {
      ;[x0, y0, x1, y1] = [src.x0 - pl, src.y0 - pt, src.x1 + pr, src.y1 + pb]
      w = frame.width + pl + pr
      h = frame.height + pt + pb
    } else {
      const layer = src.box ?? src
      const size = { width: layer.x1 - layer.x0, height: layer.y1 - layer.y0 }
      const pad = steps.reduce((sum, s) => sum + (s.def.pad?.(s.values, size) ?? 0), 0)
      // Центр слоя — на границе текселя: половины цели целые. При масштабе 1:1 картинка ложится пиксель в пиксель
      const half = (a: number, c: number) => Math.ceil((Math.ceil((Math.max(Math.abs(a), Math.abs(c)) + pad) * scale) + 1) / (SIZE_STEP / 2)) * (SIZE_STEP / 2)
      let hw = half(src.x0, src.x1)
      let hh = half(src.y0, src.y1)
      const MAX_SIDE = Math.min(8192, this.three.capabilities.maxTextureSize)
      if (hw * 2 > MAX_SIDE || hh * 2 > MAX_SIDE) {
        scale *= Math.min(MAX_SIDE / (hw * 2), MAX_SIDE / (hh * 2))
        hw = Math.floor(MAX_SIDE / 2)
        hh = Math.floor(MAX_SIDE / 2)
        const fit = Math.min(hw / (Math.max(Math.abs(src.x0), Math.abs(src.x1)) + pad), hh / (Math.max(Math.abs(src.y0), Math.abs(src.y1)) + pad))
        scale = Math.min(scale, fit)
      }
      x0 = (-hw - (src.pixelOffset?.[0] ?? 0)) / scale
      y0 = (-hh - (src.pixelOffset?.[1] ?? 0)) / scale
      x1 = (hw - (src.pixelOffset?.[0] ?? 0)) / scale
      y1 = (hh - (src.pixelOffset?.[1] ?? 0)) / scale
      w = hw * 2
      h = hh * 2
    }
    const fx = (v: number) => (v - x0) / (x1 - x0)
    const fy = (v: number) => (v - y0) / (y1 - y0)
    let first = this.acquire(w, h)
    // Источник размером с кадр ложится в середину цели с запасом точной копией, запас пуст
    if (padded && !frame!.real) this.draw(SHIFT, { uInput: src.tex, uBy: [pl, pt] }, first)
    else if (frame && src.frameSource) this.draw(FRAME_SOURCE, { uTex: src.tex }, first)
    else {
      if (src.pixelOffset) {
        this.three.setRenderTarget(first.rt)
        this.three.setClearColor(0x000000, 0)
        this.three.clear(true, false, false)
      }
      this.draw(src.pixelOffset ? PIXEL_SOURCE : SOURCE, { uTex: src.tex, uRect: [fx(src.x0), fy(src.y0), (src.x1 - src.x0) / (x1 - x0), (src.y1 - src.y0) / (y1 - y0)], uOpaque: src.opaque, uSize: [w, h] }, first)
    }
    if (src.crop) {
      const cropped = this.acquire(w, h)
      this.draw(CROP, { uInput: first, uCrop: [fx(src.crop[0]), fy(src.crop[1]), fx(src.crop[2]), fy(src.crop[3])] }, cropped)
      first = cropped
    }
    const space: MaskSpace = src.space ?? { box: [x0, y0, x1, y1], px: scale }
    if (src.masks?.length) {
      const masked = this.acquire(w, h)
      this.draw(MASK_APPLY, { uInput: first, uMask: this.mask(id, src.masks, space, w, h) }, masked)
      first = masked
    }

    const box = src.box ?? src
    const px = pxPerUnit * (scale / b)
    // Соседние ауры в режиме следа берут историю общего входа. Распад и эффекты между ними меняют источник.
    const sharedAura = new Map<number, { first: number; size: number }>()
    let ordinary: { first: number; size: number } | undefined
    for (const [i, step] of steps.entries()) {
      if (step.def.type !== 'aura' || step.values.mode >= 0.5) {
        ordinary = undefined
        continue
      }
      const size = Math.min(MAX_AURA_STEPS, Math.ceil(Math.max(0.1, step.values.life) * (Number(step.values.fps) || 30))) + 2
      if (!ordinary) {
        ordinary = { first: i + 1, size }
        continue
      }
      ordinary.size = Math.max(ordinary.size, size)
      sharedAura.set(ordinary.first, ordinary)
      sharedAura.set(i + 1, ordinary)
    }
    let fieldIndex = 0
    const cover = src.cover ? this.acquire(w, h) : undefined
    if (cover) this.draw(FRAME_SOURCE, { uTex: src.cover! }, cover)
    const objects = src.objects ? this.acquire(w, h) : undefined
    if (objects) this.draw(FRAME_SOURCE, { uTex: src.objects! }, objects)
    let under: Img | undefined
    const real: [number, number, number, number] = padded && !frame!.real ? [pl / w, pt / h, (w - pr) / w, (h - pb) / h] : [0, 0, 1, 1]
    const shift = <T extends { x: number; y: number }>(a?: T) => a && { ...a, x: a.x + pl, y: a.y + pt }
    const ctx: FxContext = {
      pxPerUnit: px,
      pixelRatio: at.pixelRatio ?? 1,
      pixelAligned: !!frame || !!src.pixelOffset,
      pixelFrame: src.pixelPlane
        ? [src.pixelPlane[0] + x0 * scale * src.pixelPlane[2], src.pixelPlane[1] + y0 * scale * src.pixelPlane[3], src.pixelPlane[2], src.pixelPlane[3]]
        : [frame ? -fx(box.x0) * w : 0, frame ? -fy(box.y0) * h : 0, 1, 1],
      rotation,
      time: at.time,
      frame: at.frame,
      warming: !!at.warm,
      solid: !!src.solid || !!frame,
      cover,
      objects,
      anchor: shift(src.anchor),
      real,
      region: shift(src.region),
      under: cover && ((img) => {
        if (!under) under = img as Img
        else {
          const both = this.acquire(w, h)
          this.draw(UNDER_OVER, { uTop: img as Img, uBottom: under }, both)
          under = both
        }
      }),
      beneath: !!src.beneath,
      layer: !frame,
      bounded: !frame || !!frame.real,
      rect: [fx(box.x0), fy(box.y0), (box.x1 - box.x0) / (x1 - x0), (box.y1 - box.y0) / (y1 - y0)],
      visibleRect: src.visibleBox && [fx(src.visibleBox.x0), fy(src.visibleBox.y0), (src.visibleBox.x1 - src.visibleBox.x0) / (x1 - x0), (src.visibleBox.y1 - src.visibleBox.y0) / (y1 - y0)],
      pass: (fragment, uniforms) => {
        const base = Object.values(uniforms).find((v): v is Img => v instanceof Img) ?? first
        const out = this.acquire(base.width, base.height)
        this.draw(fragment, uniforms, out, !!src.frameSource)
        return out
      },
      passTo: (fragment, uniforms, width, height) => {
        const out = this.acquire(width, height)
        this.draw(fragment, uniforms, out)
        return out
      },
      points: (vertex, fragment, uniforms, count, base) => this.points(vertex, fragment, uniforms, count, base),
      boxDown: (input, width, height) => {
        let img = input as Img
        while (Math.ceil(img.width / 2) >= width && Math.ceil(img.height / 2) >= height && (img.width > 1 || img.height > 1)) {
          const out = this.acquire(Math.ceil(img.width / 2), Math.ceil(img.height / 2))
          this.draw(HALVE, { uInput: img }, out)
          img = out
        }
        return img
      },
      // В цели с запасом форма может доходить до её края: продление края по пикселю, а не по грубому уровню пирамиды
      blur: (input, sigma, fade) => (padded && !fade ? this.blurClamped(input as Img, sigma) : this.blur(input as Img, sigma, fade)),
      grow: (input, radius) => this.grow(input as Img, radius),
      depth: (input, radius) => this.depth(input as Img, radius),
      extend: (input, mode) => {
        if (real[0] === 0 && real[1] === 0 && real[2] === 1 && real[3] === 1) return input
        const out = this.acquire(input.width, input.height)
        this.draw(EXTEND, { uInput: input as Img, uReal: real, uMode: mode }, out, !!src.frameSource)
        return out
      },
      pathField: (path, density, sharp) => this.pathField(`${id}:${fieldIndex}`, path, density, sharp),
      lut3d: (key, size, make) => this.lut(key, size, () => new THREE.Data3DTexture(halves(make()), size, size, size)),
      lut1d: (key, make) =>
        this.lut(key, 256, () => {
          const data = make()
          return new THREE.DataTexture(halves(data), data.length / 4, 1)
        }),
      atlas: (key, make) => this.lut(`atlas:${key}`, 64, () => new THREE.CanvasTexture(make()), true),
      ring: (size, width, height, stamp) => {
        const shared = sharedAura.get(fieldIndex)
        if (!shared) return this.ring(`${id}:${fieldIndex}`, size, width, height, stamp, !!at.warm)
        const key = `${id}:${shared.first}`
        const capacity = Math.max(shared.size, this.rings.get(key)?.size ?? 0)
        const ring = this.ring(key, capacity, width, height, `${stamp}|shared`, !!at.warm)
        return shared.first === fieldIndex ? ring : { ...ring, write: () => {} }
      },
      release: (img) => this.release(img as Img),
    }
    let img: FxImage = first
    for (const s of steps) {
      fieldIndex++
      const drawn = s.def.render(ctx, img, s.values, s.data)
      const out = revealOn(s.values) && !s.def.ownReveal?.(s.values) ? revealMix(ctx, img, drawn, s.values) : drawn
      if (!s.masks?.length) {
        img = out
        continue
      }
      const mixed = this.acquire(w, h)
      this.draw(MASK_MIX, { uFrom: img as Img, uTo: out as Img, uMask: this.mask(id, s.masks, space, w, h) }, mixed)
      img = mixed
    }
    let result = img as Img
    // Запас за кадром своё отслужил: в выход — середина, точной копией
    const crop = (big: Img) => {
      const out = this.acquire(frame!.width, frame!.height)
      this.draw(SHIFT, { uInput: big, uBy: [-pl, -pt] }, out)
      return out
    }
    if (padded) {
      result = crop(result)
      if (under) under = crop(under)
      ;[x0, y0, x1, y1] = [src.x0, src.y0, src.x1, src.y1]
    }
    // Всё, что появилось в этом запуске, кроме результата, — обратно в запас
    for (const m of [...this.live]) if (m !== result && m !== under) this.release(m)
    this.live.length = 0
    if (hit) this.free(hit)
    const out: Cached = { sig, img: result, tex: result.rt.texture, x0, y0, x1, y1, underImg: under, under: under?.rt.texture }
    this.cache.set(id, out)
    return out
  }

  private free(c: Cached) {
    this.release(c.img)
    if (c.underImg && c.underImg !== c.img) this.release(c.underImg)
  }

  /** Конец кадра: снять кэш удалённых слоёв и освободить то, чем давно не пользовались. */
  endFrame(alive: (id: string) => boolean) {
    this.frame++
    this.brushes.sweep(this.frame)
    for (const [id, c] of this.cache) {
      if (alive(id) && this.frame - c.img.frame < IDLE_FRAMES) continue
      this.free(c)
      this.cache.delete(id)
    }
    for (const [key, r] of this.rings) {
      if (alive(key.slice(0, key.lastIndexOf(':'))) && this.frame - r.used < IDLE_FRAMES) continue
      r.img.rt.dispose()
      this.rings.delete(key)
    }
    for (const [key, l] of this.luts) {
      if (this.frame - l.frame < IDLE_FRAMES) continue
      l.tex.dispose()
      this.luts.delete(key)
    }
    for (const [key, f] of this.pathFields) {
      if (this.frame - f.image.frame < IDLE_FRAMES) continue
      f.image.tex.dispose()
      this.pathFields.delete(key)
    }
    for (const map of [this.rasters, this.frameMasks]) {
      for (const [key, r] of map) {
        if (this.frame - r.img.frame < IDLE_FRAMES) continue
        this.release(r.img)
        map.delete(key)
        if (map === this.rasters) this.brushes.drop(key)
      }
    }
    if (this.frame % 60) return
    for (const [key, list] of this.pool) {
      const keep = list.filter((m) => {
        if (this.frame - m.frame < IDLE_FRAMES) return true
        m.rt.dispose()
        return false
      })
      if (keep.length) this.pool.set(key, keep)
      else this.pool.delete(key)
    }
  }

  dispose() {
    this.brushes.dispose()
    this.preview?.image.rt.dispose()
    for (const c of this.cache.values()) {
      c.img.rt.dispose()
      c.underImg?.rt.dispose()
    }
    for (const map of [this.rasters, this.frameMasks]) for (const [key, r] of map) { r.img.rt.dispose(); if (map === this.rasters) this.brushes.drop(key) }
    this.blank?.rt.dispose()
    for (const list of this.pool.values()) for (const m of list) m.rt.dispose()
    for (const m of this.mats.values()) m.dispose()
    for (const m of this.pointMats.values()) m.dispose()
    this.pointMesh?.geometry.dispose()
    for (const l of this.luts.values()) l.tex.dispose()
    for (const r of this.rings.values()) r.img.rt.dispose()
    for (const f of this.pathFields.values()) f.image.tex.dispose()
    this.mesh.geometry.dispose()
  }
}
