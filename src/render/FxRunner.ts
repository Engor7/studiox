/// Цепочка эффектов слоя: своя цель с запасом вокруг слоя, проходы на половинных числах, результат кэшируется, пока ничего не менялось.
import * as THREE from 'three'
import type { EffectDef, FxContext, FxImage, FxLut, FxUniform, FxValues } from './effects/types'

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
uniform float uBy;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) - ivec2(uBy);
  ivec2 s = textureSize(uInput, 0);
  o = p.x < 0 || p.y < 0 || p.x >= s.x || p.y >= s.y ? vec4(0.0) : texelFetch(uInput, p, 0);
}`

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

class Img implements FxImage {
  frame = 0
  constructor(
    readonly rt: THREE.WebGLRenderTarget,
    readonly width: number,
    readonly height: number,
  ) {}
}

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
}

export interface FxSource {
  tex: THREE.Texture
  x0: number
  y0: number
  x1: number
  y1: number
  opaque: boolean
  /** Рамка самого слоя, если она не совпадает с картинкой: у текста и фигуры картинка шире на обводку */
  box?: { x0: number; y0: number; x1: number; y1: number }
  /** Обрезка: что оставить, в единицах слоя */
  crop?: [number, number, number, number]
}

export interface FxResult {
  tex: THREE.Texture
  x0: number
  y0: number
  x1: number
  y1: number
}

interface Cached extends FxResult {
  sig: string
  img: Img
}

/** Размер цели кратен этому: при анимации запаса цели не пересоздаются на каждом кадре. */
const SIZE_STEP = 64
/** Цель, не нужная столько кадров, освобождается */
const IDLE_FRAMES = 240

export class FxRunner {
  private scene = new THREE.Scene()
  private cam = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1)
  private mesh: THREE.Mesh
  private mats = new Map<string, THREE.RawShaderMaterial>()
  private pool = new Map<string, Img[]>()
  private cache = new Map<string, Cached>()
  private live: Img[] = []
  private luts = new Map<string, Lut>()
  private frame = 0

  constructor(private three: THREE.WebGLRenderer) {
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

  private material(fragment: string, uniforms: Record<string, FxUniform>) {
    let m = this.mats.get(fragment)
    if (!m) {
      const u: Record<string, THREE.IUniform> = {}
      for (const k in uniforms) u[k] = { value: null }
      m = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: PRELUDE + fragment, uniforms: u, depthTest: false, depthWrite: false, side: THREE.DoubleSide, blending: THREE.NoBlending })
      this.mats.set(fragment, m)
    }
    return m
  }

  private draw(fragment: string, uniforms: Record<string, FxUniform | THREE.Texture>, out: Img) {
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

  /** Таблица по ключу содержимого: создаётся один раз, освобождается, когда давно не нужна. */
  private lut(key: string, size: number, make: () => THREE.Texture) {
    let l = this.luts.get(key)
    if (!l) {
      const tex = make()
      tex.format = THREE.RGBAFormat
      tex.type = THREE.HalfFloatType
      tex.colorSpace = THREE.NoColorSpace
      tex.minFilter = THREE.LinearFilter
      tex.magFilter = THREE.LinearFilter
      tex.needsUpdate = true
      l = new Lut(tex, size)
      this.luts.set(key, l)
    }
    l.frame = this.frame
    return l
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
    this.draw(SHIFT, { uInput: input, uBy: margin }, wide)
    const blurred = this.blur(wide, sigma)
    this.release(wide)
    const out = this.acquire(input.width, input.height)
    this.draw(SHIFT, { uInput: blurred, uBy: -margin }, out)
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

  /**
   * Прогнать слой через эффекты. rect — куда лечь в единицах слоя: не задан — вокруг слоя с запасом.
   * b — пикселей цели на единицу слоя, pxPerUnit — то же для параметров: у группы-картинки они разные.
   */
  run(id: string, sig: string, steps: FxStep[], src: FxSource, b: number, pxPerUnit: number, rotation: number, frame?: { width: number; height: number }): FxResult {
    const hit = this.cache.get(id)
    if (hit && hit.sig === sig) {
      hit.img.frame = this.frame
      return hit
    }
    let x0: number
    let y0: number
    let x1: number
    let y1: number
    let w: number
    let h: number
    let scale = b
    if (frame) {
      ;[x0, y0, x1, y1] = [src.x0, src.y0, src.x1, src.y1]
      w = frame.width
      h = frame.height
    } else {
      const pad = steps.reduce((sum, s) => sum + (s.def.pad?.(s.values) ?? 0), 0)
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
      x0 = -hw / scale
      y0 = -hh / scale
      x1 = hw / scale
      y1 = hh / scale
      w = hw * 2
      h = hh * 2
    }
    const fx = (v: number) => (v - x0) / (x1 - x0)
    const fy = (v: number) => (v - y0) / (y1 - y0)
    let first = this.acquire(w, h)
    this.draw(SOURCE, { uTex: src.tex, uRect: [fx(src.x0), fy(src.y0), (src.x1 - src.x0) / (x1 - x0), (src.y1 - src.y0) / (y1 - y0)], uOpaque: src.opaque }, first)
    if (src.crop) {
      const cropped = this.acquire(w, h)
      this.draw(CROP, { uInput: first, uCrop: [fx(src.crop[0]), fy(src.crop[1]), fx(src.crop[2]), fy(src.crop[3])] }, cropped)
      first = cropped
    }

    const box = src.box ?? src
    const px = pxPerUnit * (scale / b)
    const ctx: FxContext = {
      pxPerUnit: px,
      rotation,
      rect: [fx(box.x0), fy(box.y0), (box.x1 - box.x0) / (x1 - x0), (box.y1 - box.y0) / (y1 - y0)],
      pass: (fragment, uniforms) => {
        const base = Object.values(uniforms).find((v): v is Img => v instanceof Img) ?? first
        const out = this.acquire(base.width, base.height)
        this.draw(fragment, uniforms, out)
        return out
      },
      blur: (input, sigma, fade) => this.blur(input as Img, sigma, fade),
      grow: (input, radius) => this.grow(input as Img, radius),
      lut3d: (key, size, make) => this.lut(key, size, () => new THREE.Data3DTexture(halves(make()), size, size, size)),
      lut1d: (key, make) =>
        this.lut(key, 256, () => {
          const data = make()
          return new THREE.DataTexture(halves(data), data.length / 4, 1)
        }),
    }
    let img: FxImage = first
    for (const s of steps) img = s.def.render(ctx, img, s.values, s.data)
    const result = img as Img
    // Всё, что появилось в этом запуске, кроме результата, — обратно в запас
    for (const m of [...this.live]) if (m !== result) this.release(m)
    this.live.length = 0
    if (hit) this.release(hit.img)
    const out: Cached = { sig, img: result, tex: result.rt.texture, x0, y0, x1, y1 }
    this.cache.set(id, out)
    return out
  }

  /** Конец кадра: снять кэш удалённых слоёв и освободить то, чем давно не пользовались. */
  endFrame(alive: (id: string) => boolean) {
    this.frame++
    for (const [id, c] of this.cache) {
      if (alive(id) && this.frame - c.img.frame < IDLE_FRAMES) continue
      this.release(c.img)
      this.cache.delete(id)
    }
    for (const [key, l] of this.luts) {
      if (this.frame - l.frame < IDLE_FRAMES) continue
      l.tex.dispose()
      this.luts.delete(key)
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
    for (const c of this.cache.values()) c.img.rt.dispose()
    for (const list of this.pool.values()) for (const m of list) m.rt.dispose()
    for (const m of this.mats.values()) m.dispose()
    for (const l of this.luts.values()) l.tex.dispose()
    this.mesh.geometry.dispose()
  }
}
