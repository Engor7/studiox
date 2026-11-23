/// Трекинг в воркере: кадры файла декодируются mediabunny, уменьшаются до ~960 пикселей по длинной стороне и идут
/// в trackCore. Каждый посчитанный кадр сразу уходит в основной поток: «Стоп» (terminate) оставляет всё посчитанное.
/// Назад файл не декодируется: берутся куски по 2 с вперёд и считаются с конца.
import { ALL_FORMATS, BlobSource, Input, VideoSampleSink, type VideoSample } from 'mediabunny'
import { grayOf, makeTemplate, pyramid, stepPoint, type Gray, type PointState, type Pyramid } from '../lib/trackCore'

export interface TrackPointIn {
  /** Центр в долях кадра файла (непрерывно: центр пикселя i — (i + 0,5) / ширина) */
  x: number
  y: number
  /** Полуразмер образца и области поиска в долях меньшей стороны файла */
  r: number
  R: number
}

export type TrackRequest = {
  type: 'run'
  id: number
  file: File
  width: number
  height: number
  /** Время кадров файла по порядку прохода; первый — опорный, на нём стоят рамки */
  times: number[]
  points: TrackPointIn[]
}

export type TrackResponse =
  /** a, b — масштаб и поворот рамки от опорного кадра: s·(cos, sin) */
  | { type: 'frame'; id: number; t: number; pts: { x: number; y: number; a: number; b: number }[]; q: number }
  | { type: 'done'; id: number; lost: number | null; ms: number }
  | { type: 'error'; id: number; message: string }

const scope = self as unknown as { postMessage(msg: TrackResponse): void; onmessage: ((e: MessageEvent<TrackRequest>) => void) | null }

const LONG = 960
const LEVELS = 4
const CHUNK = 2

async function run(req: TrackRequest) {
  const t0 = performance.now()
  const k = Math.min(1, LONG / Math.max(req.width, req.height))
  const w = Math.max(16, Math.round(req.width * k)), h = Math.max(16, Math.round(req.height * k))
  const cv = new OffscreenCanvas(w, h)
  const ctx = cv.getContext('2d', { willReadFrequently: true, alpha: false })!
  ctx.imageSmoothingQuality = 'high'
  const short = Math.min(w, h)
  const input = new Input({ source: new BlobSource(req.file), formats: ALL_FORMATS })
  const gray = (s: VideoSample): Gray => {
    s.drawWithFit(ctx, { fit: 'fill' })
    s.close()
    return grayOf(ctx.getImageData(0, 0, w, h).data, w, h)
  }
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track) throw new Error('В файле нет видео')
    const sink = new VideoSampleSink(track)
    const times = req.times
    const forward = times.length < 2 || times[1] > times[0]
    const near = (a: number, b: number) => Math.abs(a - b) < 0.004
    let states: PointState[] | null = null
    let prev: Pyramid | null = null
    let i = 0
    let lost: number | null = null
    const take = (g: Gray): boolean => {
      const pyr = pyramid(g, LEVELS)
      if (!states) {
        states = []
        for (const p of req.points) {
          const x = p.x * w - 0.5, y = p.y * h - 0.5, r = Math.max(4, p.r * short), R = Math.max(r + 4, p.R * short)
          const tpl = makeTemplate(g, x, y, r)
          if (!tpl) { lost = times[0]; return false }
          states.push({ tpl, warp: { x, y, a: 1, b: 0 }, vx: 0, vy: 0, r, R })
        }
        prev = pyr
        i++
        return true
      }
      const res = states.map((s) => stepPoint(prev!, pyr, s))
      const q = Math.min(...res.map((r) => r.q))
      if (q <= 0) { lost = times[i]; return false }
      scope.postMessage({ type: 'frame', id: req.id, t: times[i], pts: res.map((r, j) => ({ x: (r.x + 0.5) / w, y: (r.y + 0.5) / h, a: states![j].warp.a, b: states![j].warp.b })), q })
      prev = pyr
      i++
      return true
    }
    if (forward) {
      for await (const s of sink.samples(times[0], times[times.length - 1] + 0.01)) {
        if (i >= times.length) { s.close(); break }
        // Кадр не из списка (перед первым) пропускается
        if (!near(s.timestamp, times[i]) && s.timestamp < times[i]) { s.close(); continue }
        if (!take(gray(s))) break
      }
    } else {
      // Куски по CHUNK секунд от опорного кадра к началу: каждый декодируется вперёд и считается с конца
      let hi = times[0]
      while (i < times.length && lost === null) {
        const lo = Math.max(times[times.length - 1], hi - CHUNK)
        const got = new Map<number, Gray>()
        for await (const s of sink.samples(lo, hi + 0.01)) {
          const j = times.findIndex((t) => near(t, s.timestamp))
          if (j >= i) got.set(j, gray(s))
          else s.close()
        }
        const before = i
        while (i < times.length && got.has(i)) if (!take(got.get(i)!)) break
        if (i === before) throw new Error('Кадр файла не найден')
        if (i < times.length) hi = times[i]
      }
    }
    scope.postMessage({ type: 'done', id: req.id, lost, ms: performance.now() - t0 })
  } finally {
    input.dispose()
  }
}

scope.onmessage = (e) => {
  const msg = e.data
  run(msg).catch((err: unknown) => scope.postMessage({ type: 'error', id: msg.id, message: err instanceof Error ? err.message : String(err) }))
}
