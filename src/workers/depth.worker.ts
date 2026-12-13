/// Глубина видео и фото в воркере: Depth Anything V2 Small на WebGPU, кадры файла декодирует mediabunny.
/// Сеть даёт обратную глубину (ближе — больше) с произвольным масштабом у каждого кадра. Чтобы видео не мерцало, кадр
/// приводится к прошлому по медиане и размаху, а спокойные места (где почти совпали) смешиваются с прошлым кадром.
/// Карта уменьшается до DEPTH_LONG по длинной стороне и уходит в основной поток сжатой, с квантилями кадра.
import * as ort from 'onnxruntime-web/webgpu'
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import ortMjsUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'
import { ALL_FORMATS, BlobSource, Input, VideoSampleSink } from 'mediabunny'
import { modelFile } from '../lib/modelFiles'
import { DEPTH_LONG, encodeDepth, quantiles, shrink } from '../lib/depthCodec'
import { loadModelFile, ModelFileError } from './fetchModel'

ort.env.wasm.wasmPaths = {
  wasm: new URL(ortWasmUrl, self.location.href).href,
  mjs: new URL(ortMjsUrl, self.location.href).href,
}
ort.env.logLevel = 'error'

export type DepthRequest =
  /** Кадры frames файла: у видео — их времена times, у фото — один кадр 0 из bitmap */
  | { type: 'run'; id: number; file?: File; bitmap?: ImageBitmap; times: number[]; frames: number[]; width: number; height: number }

export type DepthResponse =
  | { type: 'model'; id: number; loaded: number; total: number }
  /** data — карта encodeDepth размера w×h, значения — доли между min и max; q — квантили кадра */
  | { type: 'frame'; id: number; frame: number; w: number; h: number; data: ArrayBuffer; min: number; max: number; q: number[] }
  | { type: 'done'; id: number; ms: number }
  | { type: 'error'; id: number; message: string; model?: 'missing' | 'corrupt' }

const scope = self as unknown as { postMessage(msg: DepthResponse, transfer?: Transferable[]): void; onmessage: ((e: MessageEvent<DepthRequest>) => void) | null }

const SHORT = 518
const LONG = 1036
const MEAN = [0.485, 0.456, 0.406]
const STD = [0.229, 0.224, 0.225]
/** Сколько спокойного прошлого остаётся в кадре и что считать спокойным: доля размаха кадра */
const KEEP = 0.5
const CALM = 0.03

let session: ort.InferenceSession | null = null

async function model(id: number) {
  if (session) return session
  const raw = await loadModelFile(modelFile('depth', 'model_fp16.onnx'), (loaded, total) => scope.postMessage({ type: 'model', id, loaded, total }))
  session = await ort.InferenceSession.create(raw, { executionProviders: [{ name: 'webgpu', preferredLayout: 'NHWC' }], graphOptimizationLevel: 'all', logSeverityLevel: 3 })
  return session
}

/** Вход сети: короткая сторона 518, кратно 14, длинная не больше 1036. */
function inputSize(w: number, h: number) {
  let k = SHORT / Math.min(w, h)
  if (Math.max(w, h) * k > LONG) k = LONG / Math.max(w, h)
  const r = (v: number) => Math.max(14, Math.round((v * k) / 14) * 14)
  return { W: r(w), H: r(h) }
}

const median = (a: number[]) => a[a.length >> 1]

async function run(req: DepthRequest) {
  const t0 = performance.now()
  const s = await model(req.id)
  const { W, H } = inputSize(req.width, req.height)
  const k = Math.min(1, DEPTH_LONG / Math.max(W, H))
  const ow = Math.max(8, Math.round(W * k)), oh = Math.max(8, Math.round(H * k))
  const cv = new OffscreenCanvas(W, H)
  const ctx = cv.getContext('2d', { willReadFrequently: true, alpha: false })!
  ctx.imageSmoothingQuality = 'high'
  const n = W * H
  const buf = new Float32Array(3 * n)
  let prev: Float32Array | null = null
  let prevQ: number[] | null = null

  const frame = async (index: number) => {
    const px = ctx.getImageData(0, 0, W, H).data
    for (let c = 0; c < 3; c++) {
      const a = 1 / (255 * STD[c]), b = -MEAN[c] / STD[c]
      for (let i = 0, j = c; i < n; i++, j += 4) buf[c * n + i] = px[j] * a + b
    }
    const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', buf, [1, 3, H, W]) })
    const t = out[s.outputNames[0]]
    const raw = Float32Array.from(t.data as Float32Array)
    for (const x of Object.values(out)) x.dispose()
    const cur = shrink(raw, W, H, ow, oh)
    let q = quantiles(cur)
    if (prev && prevQ) {
      // Масштаб кадра — к прошлому: медиана и размах между 10% и 90%
      const span = (a: number[]) => a[58] - a[6]
      const sc = span(q) > 1e-6 ? span(prevQ) / span(q) : 1
      const sh = median(prevQ) - median(q) * sc
      const tau = Math.max(1e-6, CALM * (q[63] - q[1]) * sc)
      for (let i = 0; i < cur.length; i++) {
        const v = cur[i] * sc + sh, d = (prev[i] - v) / tau
        cur[i] = v + KEEP * Math.exp(-d * d) * (prev[i] - v)
      }
      q = quantiles(cur)
    }
    let min = Infinity, max = -Infinity
    for (const v of cur) { if (v < min) min = v; if (v > max) max = v }
    const range = max - min || 1
    const u = new Uint16Array(cur.length)
    for (let i = 0; i < cur.length; i++) u[i] = Math.round(((cur[i] - min) / range) * 65535)
    const data = encodeDepth(u, ow, oh)
    const ab = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
    scope.postMessage({ type: 'frame', id: req.id, frame: index, w: ow, h: oh, data: ab, min, max, q }, [ab])
    prev = cur
    prevQ = q
  }

  if (req.bitmap) {
    ctx.drawImage(req.bitmap, 0, 0, W, H)
    req.bitmap.close()
    await frame(0)
  } else if (req.file) {
    const input = new Input({ source: new BlobSource(req.file), formats: ALL_FORMATS })
    try {
      const track = await input.getPrimaryVideoTrack()
      if (!track) throw new Error('В файле нет видео')
      const sink = new VideoSampleSink(track)
      const times = req.times
      let i = 0
      for await (const sample of sink.samples(times[0], times[times.length - 1] + 0.01)) {
        if (i >= times.length) { sample.close(); break }
        if (Math.abs(sample.timestamp - times[i]) >= 0.004 && sample.timestamp < times[i]) { sample.close(); continue }
        sample.drawWithFit(ctx, { fit: 'fill' })
        sample.close()
        await frame(req.frames[i])
        i++
      }
    } finally {
      input.dispose()
    }
  }
  scope.postMessage({ type: 'done', id: req.id, ms: performance.now() - t0 })
}

scope.onmessage = (e) => {
  const req = e.data
  run(req).catch((err: unknown) => {
    const m = err instanceof ModelFileError ? err.state : undefined
    scope.postMessage({ type: 'error', id: req.id, message: err instanceof Error ? err.message : String(err), model: m })
  })
}
