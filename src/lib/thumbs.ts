/// Кадры для быстрой перемотки (см. workers/thumbs.worker.ts): хранятся сжатыми (JPEG),
/// распаковываются заранее — по направлению и скорости движения плейхеда, чтобы к его приходу
/// кадр уже был готов. Распакованные держатся в LRU-кэше с бюджетом по памяти.
import type { VideoAsset } from './types'
import type { ThumbsRequest, ThumbsResponse } from '../workers/thumbs.worker'

/** Длинная сторона кадра для перемотки. Хватает для превью, а сжатым — ~30–40 КБ на кадр. */
const MAX_SIDE = 720
/** Сколько памяти можно держать под распакованные кадры */
const DECODED_BUDGET = 160e6
/** Сколько кадров распаковывать одновременно */
const PARALLEL = 6

interface AssetThumbs {
  blobs: (Blob | undefined)[]
  /** Сколько байт занимает один распакованный кадр */
  bytes: number
  /** Куда смотрели в прошлый раз и с какой скоростью двигались (кадров за обращение) */
  last: number
  velocity: number
}

class Thumbs {
  private worker: Worker | null = null
  private assets = new Map<string, AssetThumbs>()
  private bitmaps = new Map<string, ImageBitmap>()
  private inflight = new Set<string>()
  private queue: { assetId: string; frame: number }[] = []
  private listeners = new Set<() => void>()
  private arrived = new Set<(assetId: string) => void>()
  private capacity = 120
  /** Растёт при сбросе: распаковка, начатая раньше, результат не отдаёт */
  private gen = 0

  /** Другой проект: те же id могут значить другие файлы. Подписки остаются. */
  reset() {
    this.gen++
    this.worker?.terminate()
    this.worker = null
    this.assets.clear()
    this.queue = []
    this.inflight.clear()
    for (const b of this.bitmaps.values()) b.close()
    this.bitmaps.clear()
  }

  private getWorker() {
    if (!this.worker) {
      this.worker = new Worker(new URL('../workers/thumbs.worker.ts', import.meta.url), { type: 'module' })
      this.worker.onmessage = (e: MessageEvent<ThumbsResponse>) => {
        const msg = e.data
        if (msg.type === 'frames') {
          const a = this.assets.get(msg.assetId)
          if (!a) return
          for (const f of msg.frames) a.blobs[f.index] = f.blob
          for (const fn of this.arrived) fn(msg.assetId)
        } else if (msg.type === 'error') console.warn('Кадры для перемотки:', msg.message)
      }
    }
    return this.worker
  }

  /** Разложить видео на кадры для перемотки (в фоне). */
  build(a: VideoAsset) {
    if (this.assets.has(a.id)) return
    const k = Math.min(1, MAX_SIDE / Math.max(a.width, a.height))
    const bytes = Math.round(a.width * k) * Math.round(a.height * k) * 4
    this.assets.set(a.id, { blobs: new Array(a.frameCount), bytes, last: 0, velocity: 0 })
    this.capacity = Math.max(48, Math.floor(DECODED_BUDGET / bytes))
    const req: ThumbsRequest = { type: 'build', assetId: a.id, file: a.file, frameTimes: a.frameTimes, width: a.width, height: a.height, maxSide: MAX_SIDE }
    this.getWorker().postMessage(req)
  }

  /** Файла больше нет в проекте: его кадры не нужны. */
  drop(assetId: string) {
    if (!this.assets.delete(assetId)) return
    this.worker?.postMessage({ type: 'cancel', assetId } satisfies ThumbsRequest)
    for (const [key, bmp] of this.bitmaps) {
      if (!key.startsWith(`${assetId}:`)) continue
      bmp.close()
      this.bitmaps.delete(key)
    }
  }

  /** Сколько памяти занято: сжатые кадры и распакованные. */
  bytes() {
    let n = 0
    for (const a of this.assets.values()) for (const b of a.blobs) n += b?.size ?? 0
    for (const key of this.bitmaps.keys()) n += this.assets.get(key.slice(0, key.lastIndexOf(':')))?.bytes ?? 0
    return n
  }

  /** Сколько кадров уже разложено. */
  ready(assetId: string) {
    let n = 0
    for (const b of this.assets.get(assetId)?.blobs ?? []) if (b) n++
    return n
  }

  /** Сжатый кадр (JPEG) или undefined — ещё не разложен. */
  blob(assetId: string, frame: number): Blob | undefined {
    return this.assets.get(assetId)?.blobs[frame]
  }

  /** Подписка: из видео разложились новые кадры. */
  onArrived(fn: (assetId: string) => void) {
    this.arrived.add(fn)
    return () => this.arrived.delete(fn)
  }

  /** Подписка: распаковался кадр — можно перерисовать. */
  onDecoded(fn: () => void) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /** Распакованный кадр или null (точного кадра ещё нет). */
  get(assetId: string, frame: number): ImageBitmap | null {
    const key = `${assetId}:${frame}`
    const hit = this.bitmaps.get(key)
    if (!hit) return null
    this.bitmaps.delete(key)
    this.bitmaps.set(key, hit)
    return hit
  }

  /** Ближайший к frame уже распакованный кадр (не дальше maxDist). */
  nearest(assetId: string, frame: number, maxDist: number): { frame: number; bmp: ImageBitmap } | null {
    for (let d = 1; d <= maxDist; d++) {
      for (const f of [frame - d, frame + d]) {
        const bmp = this.bitmaps.get(`${assetId}:${f}`)
        if (bmp) return { frame: f, bmp }
      }
    }
    return null
  }

  /**
   * Плейхед сейчас на кадре frame: распаковать его и кадры по ходу движения.
   * Чем быстрее движение, тем дальше и реже (с шагом) распаковываем вперёд.
   */
  focus(assetId: string, frame: number) {
    const a = this.assets.get(assetId)
    if (!a) return
    const step = frame - a.last
    if (step !== 0) a.velocity = a.velocity * 0.4 + step * 0.6
    a.last = frame
    const n = a.blobs.length
    const want: number[] = [frame]
    const v = a.velocity
    const dir = v >= 0 ? 1 : -1
    const stride = Math.max(1, Math.round(Math.abs(v) * 0.5))
    // Соседи — на случай остановки, затем — вперёд по ходу движения
    for (let d = 1; d <= 3; d++) want.push(frame + d * dir, frame - d * dir)
    for (let k = 1; k <= 16; k++) want.push(frame + dir * (3 + k * stride))
    this.queue = want.filter((f) => f >= 0 && f < n && a.blobs[f]).map((f) => ({ assetId, frame: f }))
    this.pump()
  }

  private pump() {
    while (this.inflight.size < PARALLEL && this.queue.length) {
      const { assetId, frame } = this.queue.shift()!
      const key = `${assetId}:${frame}`
      if (this.bitmaps.has(key) || this.inflight.has(key)) continue
      const blob = this.assets.get(assetId)?.blobs[frame]
      if (!blob) continue
      this.inflight.add(key)
      const gen = this.gen
      void createImageBitmap(blob)
        .then((bmp) => {
          if (gen !== this.gen) return bmp.close()
          this.bitmaps.set(key, bmp)
          while (this.bitmaps.size > this.capacity) {
            const [k, old] = this.bitmaps.entries().next().value!
            old.close()
            this.bitmaps.delete(k)
          }
          for (const fn of this.listeners) fn()
        })
        .catch(() => {})
        .finally(() => {
          if (gen === this.gen) this.inflight.delete(key)
          this.pump()
        })
    }
  }
}

export const thumbs = new Thumbs()
