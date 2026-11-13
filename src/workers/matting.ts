/// Сеть матирования (BEN2 / BiRefNet / MODNet): даёт мягкую альфу с волосами и мелкими деталями.
import * as ort from 'onnxruntime-web/webgpu'
import { MODELS, modelInputSize, type ModelDef, type ModelId } from '../lib/models'
import { patchOnnx, type OnnxInfo } from '../lib/onnxPatch'
import { modelFile } from '../lib/modelFiles'
import { hasWebGPU, loadModelFile } from './fetchModel'

const ELEM_FLOAT16 = 10

function halfToFloat(h: number) {
  const s = h & 0x8000 ? -1 : 1
  const e = (h & 0x7c00) >> 10
  const f = h & 0x03ff
  if (e === 0) return s * 2 ** -14 * (f / 1024)
  if (e === 0x1f) return f ? NaN : s * Infinity
  return s * 2 ** (e - 15) * (1 + f / 1024)
}

export function toFloat32(t: ort.Tensor): ArrayLike<number> {
  const data = t.data as ArrayLike<number>
  if (t.type !== 'float16') return data
  // Нативный Float16Array читается как числа; Uint16Array — сырые half-биты
  if (data instanceof Uint16Array) {
    const out = new Float32Array(data.length)
    for (let i = 0; i < data.length; i++) out[i] = halfToFloat(data[i])
    return out
  }
  return data
}

function toChw(rgba: Uint8ClampedArray, out: Float32Array, n: number, def: ModelDef) {
  const [m0, m1, m2] = def.mean
  const [s0, s1, s2] = def.std
  const a0 = 1 / (255 * s0), a1 = 1 / (255 * s1), a2 = 1 / (255 * s2)
  const b0 = -m0 / s0, b1 = -m1 / s1, b2 = -m2 / s2
  const n2 = n * 2
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    out[i] = rgba[j] * a0 + b0
    out[i + n] = rgba[j + 1] * a1 + b1
    out[i + n2] = rgba[j + 2] * a2 + b2
  }
}

function toMask(values: ArrayLike<number>, n: number): Uint8Array {
  // Одни модели отдают логиты, другие — уже вероятности. Проверяем диапазон.
  const eps = 1e-4
  let needsSigmoid = false
  for (let i = 0; i < n; i += 61) {
    const v = values[i]
    if (v < -eps || v > 1 + eps) {
      needsSigmoid = true
      break
    }
  }
  const mask = new Uint8Array(n)
  if (needsSigmoid) {
    for (let i = 0; i < n; i++) mask[i] = Math.round(255 / (1 + Math.exp(-values[i])))
  } else {
    for (let i = 0; i < n; i++) {
      const v = values[i]
      mask[i] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255)
    }
  }
  return mask
}

export type Draw = (ctx: OffscreenCanvasRenderingContext2D, w: number, h: number) => void

export class Matting {
  private canvas = new OffscreenCanvas(1, 1)
  private ctx = this.canvas.getContext('2d', { willReadFrequently: true, alpha: false })!
  private buf = new Float32Array(0)

  private constructor(
    readonly def: ModelDef,
    private session: ort.InferenceSession,
    private info: OnnxInfo,
    readonly device: 'webgpu' | 'wasm',
  ) {
    this.ctx.imageSmoothingEnabled = true
    this.ctx.imageSmoothingQuality = 'high'
  }

  static async load(id: ModelId, onProgress: (loaded: number, total: number) => void) {
    const def = MODELS[id]
    const device = (await hasWebGPU()) ? 'webgpu' : 'wasm'
    const raw = await loadModelFile(modelFile(def.pack, def.file), onProgress)
    const { bytes, info } = patchOnnx(raw)
    const session = await ort.InferenceSession.create(bytes, {
      executionProviders: device === 'webgpu' ? [{ name: 'webgpu', preferredLayout: def.layout }] : ['wasm'],
      graphOptimizationLevel: 'all',
      logSeverityLevel: 3,
    })
    return new Matting(def, session, info, device)
  }

  /** Прогоняет изображение (рисуется колбэком `draw` растянутым на вход сети) и возвращает альфу. */
  async run(draw: Draw, srcW: number, srcH: number): Promise<{ alpha: Uint8Array; w: number; h: number }> {
    const { width: inW, height: inH } = modelInputSize(this.def, srcW, srcH)
    if (this.canvas.width !== inW || this.canvas.height !== inH) {
      this.canvas.width = inW
      this.canvas.height = inH
      this.ctx.imageSmoothingEnabled = true
      this.ctx.imageSmoothingQuality = 'high'
    }
    draw(this.ctx, inW, inH)
    const n = inW * inH
    if (this.buf.length !== 3 * n) this.buf = new Float32Array(3 * n)
    toChw(this.ctx.getImageData(0, 0, inW, inH).data, this.buf, n, this.def)
    const dims = [1, 3, inH, inW]
    let input: ort.Tensor
    if (this.info.inputType === ELEM_FLOAT16) {
      const F16 = (globalThis as unknown as { Float16Array?: { from(a: ArrayLike<number>): unknown } }).Float16Array
      if (!F16) throw new Error('Браузер не поддерживает Float16Array — нужна модель fp32')
      input = new ort.Tensor('float16', F16.from(this.buf) as Uint16Array, dims)
    } else {
      input = new ort.Tensor('float32', this.buf, dims)
    }
    const results = await this.session.run({ [this.session.inputNames[0]]: input })
    const out = results[this.session.outputNames[0]]
    const mh = out.dims[out.dims.length - 2]
    const mw = out.dims[out.dims.length - 1]
    const alpha = toMask(toFloat32(out), mw * mh)
    for (const t of Object.values(results)) t.dispose()
    return { alpha, w: mw, h: mh }
  }

  release() {
    return this.session.release()
  }
}
