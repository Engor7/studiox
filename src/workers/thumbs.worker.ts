/// Кэш кадров для быстрой перемотки: видео один раз раскладывается на маленькие JPEG-кадры.
/// Пока пользователь тянет плейхед, превью берёт кадр отсюда мгновенно (без поиска опорного кадра).
import { ALL_FORMATS, BlobSource, Input, VideoSampleSink } from 'mediabunny'

export type ThumbsRequest =
  | { type: 'build'; assetId: string; file: File; frameTimes: Float64Array; width: number; height: number; maxSide: number }
  | { type: 'cancel'; assetId: string }

export type ThumbsResponse =
  | { type: 'frames'; assetId: string; frames: { index: number; blob: Blob }[] }
  | { type: 'done'; assetId: string; count: number; ms: number }
  | { type: 'error'; assetId: string; message: string }

const scope = self as unknown as {
  postMessage(msg: ThumbsResponse): void
  onmessage: ((e: MessageEvent<ThumbsRequest>) => void) | null
}

const cancelled = new Set<string>()

function frameAt(times: Float64Array, t: number) {
  let lo = 0
  let hi = times.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (times[mid] <= t + 0.002) lo = mid
    else hi = mid - 1
  }
  return lo
}

async function build(req: Extract<ThumbsRequest, { type: 'build' }>) {
  const t0 = performance.now()
  const k = Math.min(1, req.maxSide / Math.max(req.width, req.height))
  const w = Math.max(2, Math.round(req.width * k))
  const h = Math.max(2, Math.round(req.height * k))
  const input = new Input({ source: new BlobSource(req.file), formats: ALL_FORMATS })
  let count = 0
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track) return
    // Несколько холстов по кругу: JPEG-кодирование асинхронное, пусть идёт параллельно с декодом
    const POOL = 4
    const canvases = Array.from({ length: POOL }, () => new OffscreenCanvas(w, h))
    const ctxs = canvases.map((c) => {
      const ctx = c.getContext('2d', { alpha: false })!
      ctx.imageSmoothingQuality = 'high'
      return ctx
    })
    const inflight: (Promise<void> | undefined)[] = []
    let batch: { index: number; blob: Blob }[] = []
    let lastPost = performance.now()
    let slot = 0
    for await (const sample of new VideoSampleSink(track).samples()) {
      if (cancelled.has(req.assetId)) {
        sample.close()
        break
      }
      const i = slot++ % POOL
      if (inflight[i]) await inflight[i]
      const index = frameAt(req.frameTimes, sample.timestamp)
      sample.drawWithFit(ctxs[i], { fit: 'fill' })
      sample.close()
      inflight[i] = canvases[i].convertToBlob({ type: 'image/jpeg', quality: 0.8 }).then((blob) => {
        batch.push({ index, blob })
        count++
      })
      if (performance.now() - lastPost > 150 && batch.length) {
        scope.postMessage({ type: 'frames', assetId: req.assetId, frames: batch })
        batch = []
        lastPost = performance.now()
      }
    }
    await Promise.all(inflight)
    if (batch.length) scope.postMessage({ type: 'frames', assetId: req.assetId, frames: batch })
    scope.postMessage({ type: 'done', assetId: req.assetId, count, ms: performance.now() - t0 })
  } finally {
    input.dispose()
    cancelled.delete(req.assetId)
  }
}

scope.onmessage = (e) => {
  const msg = e.data
  if (msg.type === 'cancel') cancelled.add(msg.assetId)
  else
    build(msg).catch((err: unknown) =>
      scope.postMessage({ type: 'error', assetId: msg.assetId, message: err instanceof Error ? err.message : String(err) }),
    )
}
