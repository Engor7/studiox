/// Анализ движения для стабилизации (T3) в воркере: кадры файла декодируются mediabunny, уменьшаются до 640 пикселей
/// по длинной стороне, на каждом — движение от прошлого кадра (`stabCore`). Кадры уходят в основной поток пачками;
/// «Стоп» — terminate.
import { ALL_FORMATS, BlobSource, Input, VideoSampleSink } from 'mediabunny'
import { grayOf, pyramid, type Pyramid } from '../lib/trackCore'
import { corners, frameMotion, toUnits } from '../lib/stabCore'

export type StabRequest = { type: 'run'; id: number; file: File; width: number; height: number; times: number[] }

export type StabResponse =
  /** m — движение от прошлого кадра списка: [dx, dy, dθ, ds] на кадр, плоско; первый кадр — нули */
  | { type: 'frames'; id: number; from: number; m: number[] }
  | { type: 'done'; id: number; ms: number }
  | { type: 'error'; id: number; message: string }

const scope = self as unknown as { postMessage(msg: StabResponse): void; onmessage: ((e: MessageEvent<StabRequest>) => void) | null }

const LONG = 640
const LEVELS = 4

async function run(req: StabRequest) {
  const t0 = performance.now()
  const k = Math.min(1, LONG / Math.max(req.width, req.height))
  const w = Math.max(16, Math.round(req.width * k)), h = Math.max(16, Math.round(req.height * k))
  const cv = new OffscreenCanvas(w, h)
  const ctx = cv.getContext('2d', { willReadFrequently: true, alpha: false })!
  ctx.imageSmoothingQuality = 'high'
  const input = new Input({ source: new BlobSource(req.file), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track) throw new Error('В файле нет видео')
    const sink = new VideoSampleSink(track)
    const times = req.times
    let prev: Pyramid | null = null
    let pts: number[] = []
    let i = 0, sent = 0, last = 0
    let batch: number[] = []
    const flush = () => {
      if (!batch.length) return
      scope.postMessage({ type: 'frames', id: req.id, from: sent, m: batch })
      sent += batch.length / 4
      batch = []
      last = performance.now()
    }
    for await (const s of sink.samples(times[0], times[times.length - 1] + 0.01)) {
      if (i >= times.length) { s.close(); break }
      if (Math.abs(s.timestamp - times[i]) >= 0.004 && s.timestamp < times[i]) { s.close(); continue }
      s.drawWithFit(ctx, { fit: 'fill' })
      s.close()
      const g = grayOf(ctx.getImageData(0, 0, w, h).data, w, h)
      const pyr = pyramid(g, LEVELS)
      if (!prev) batch.push(0, 0, 0, 0)
      else {
        const res = frameMotion(prev, pyr, pts, i)
        // Кадр без опор (темнота, склейка) — без движения: путь просто продолжается
        batch.push(...(res ? toUnits(res.m, w, h) : [0, 0, 0, 0]))
      }
      prev = pyr
      pts = corners(g)
      i++
      if (performance.now() - last > 60) flush()
    }
    flush()
    scope.postMessage({ type: 'done', id: req.id, ms: performance.now() - t0 })
  } finally {
    input.dispose()
  }
}

scope.onmessage = (e) => {
  const msg = e.data
  run(msg).catch((err: unknown) => scope.postMessage({ type: 'error', id: msg.id, message: err instanceof Error ? err.message : String(err) }))
}
