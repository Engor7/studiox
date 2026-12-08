/// Миниатюры кадров внутри клипов на таймлайне. Берутся из кадров перемотки (lib/thumbs.ts) —
/// видео второй раз не декодируется: JPEG ужимается до высоты полоски и держится в небольшом кэше.
import { create } from 'zustand'
import { thumbs } from './thumbs'
import type { ImageAsset } from './types'

const ON_KEY = 'studiox.filmstrip'

/** Сколько миниатюр держать (≈ 15–40 КБ каждая) */
const CAPACITY = 900
/** Сколько распаковывать одновременно */
const PARALLEL = 4
/** Очередь — только последние запросы (что видно сейчас) */
const QUEUE_MAX = 240
/** Насколько далёкий кадр (в кадрах) показать, пока точный ещё раскладывается: опорные кадры редки */
const NEAR_LOADING = 600

interface Job {
  key: string
  make: () => Promise<ImageBitmap>
}

class Filmstrip {
  private cache = new Map<string, ImageBitmap>()
  private inflight = new Set<string>()
  private queue: Job[] = []
  private listeners = new Set<() => void>()
  private version = 0
  private raf = 0
  /** Растёт при сбросе: миниатюра, начатая раньше, в кэш не попадает */
  private gen = 0
  /** Кадры на клипах выключены кнопкой у таймлайна: ничего не распаковывается и не держится в памяти */
  private off = (() => {
    try {
      return localStorage.getItem(ON_KEY) === '0'
    } catch {
      return false
    }
  })()

  /** Включить или выключить миниатюры. Выключение сразу отдаёт память кэша. */
  setEnabled(on: boolean) {
    if (on === !this.off) return
    this.off = !on
    if (!on) this.reset()
    else this.bump()
  }

  /** Другой проект: те же id могут значить другие файлы. Подписки остаются. */
  reset() {
    this.gen++
    this.queue = []
    this.inflight.clear()
    for (const b of this.cache.values()) b.close()
    this.cache.clear()
    this.bump()
  }

  /** Файла больше нет в проекте. */
  drop(assetId: string) {
    for (const [key, bmp] of this.cache) {
      if (!key.startsWith(`${assetId}:`)) continue
      bmp.close()
      this.cache.delete(key)
    }
  }

  constructor() {
    // Разложились новые кадры видео — можно дорисовать пустые миниатюры
    thumbs.onArrived(() => this.bump())
  }

  private bump() {
    if (this.raf || this.off) return
    this.raf = requestAnimationFrame(() => {
      this.raf = 0
      this.version++
      for (const fn of this.listeners) fn()
    })
  }

  private take(key: string) {
    const hit = this.cache.get(key)
    if (!hit) return null
    // LRU: свежие — в конец
    this.cache.delete(key)
    this.cache.set(key, hit)
    return hit
  }

  private want(key: string, make: () => Promise<ImageBitmap>) {
    if (this.inflight.has(key)) return
    this.queue.push({ key, make })
    if (this.queue.length > QUEUE_MAX) this.queue.splice(0, this.queue.length - QUEUE_MAX)
    this.pump()
  }

  private pump() {
    while (this.inflight.size < PARALLEL && this.queue.length) {
      // Сначала — самые свежие запросы
      const job = this.queue.pop()!
      if (this.cache.has(job.key) || this.inflight.has(job.key)) continue
      this.inflight.add(job.key)
      const gen = this.gen
      job
        .make()
        .then((bmp) => {
          if (gen !== this.gen) return bmp.close()
          this.cache.set(job.key, bmp)
          while (this.cache.size > CAPACITY) {
            const [k, old] = this.cache.entries().next().value!
            old.close()
            this.cache.delete(k)
          }
          this.bump()
        })
        .catch(() => {})
        .finally(() => {
          if (gen === this.gen) this.inflight.delete(job.key)
          this.pump()
        })
    }
  }

  /**
   * Кадр видео высотой h px. Если точного ещё нет — запрашивается, а пока отдаётся ближайший готовый
   * (не дальше maxDist кадров, а пока видео раскладывается — до NEAR_LOADING) или null.
   */
  frame(assetId: string, frame: number, h: number, maxDist = 0): ImageBitmap | null {
    if (this.off) return null
    const key = `${assetId}:${frame}:${h}`
    const hit = this.take(key)
    if (hit) return hit
    let blob = thumbs.blob(assetId, frame)
    const loading = !blob
    if (blob) this.want(key, () => createImageBitmap(blob!, { resizeHeight: h, resizeQuality: 'medium' }))
    // Опорные кадры раскладываются первыми и редко: соседняя плитка покажет ближайший из них
    const far = loading ? Math.max(maxDist, NEAR_LOADING) : maxDist
    for (let d = 1; d <= far; d++) {
      for (let f = frame - d; f <= frame + d; f += 2 * d) {
        const b = thumbs.blob(assetId, f)
        if (!b) continue
        const near = this.cache.get(`${assetId}:${f}:${h}`)
        if (near) return near
        if (blob) continue
        blob = b
        this.want(`${assetId}:${f}:${h}`, () => createImageBitmap(b, { resizeHeight: h, resizeQuality: 'medium' }))
      }
    }
    return null
  }

  /** Картинка высотой h px (для клипов-картинок). */
  image(asset: ImageAsset, h: number): ImageBitmap | null {
    if (this.off) return null
    const key = `${asset.id}:img:${h}`
    const hit = this.take(key)
    if (hit) return hit
    this.want(key, () => createImageBitmap(asset.bitmap, { resizeHeight: h, resizeQuality: 'medium' }))
    return null
  }

  /** Для useSyncExternalStore: появились новые миниатюры — перерисовать. */
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }

  getVersion = () => this.version
}

export const filmstrip = new Filmstrip()

/** Кадры на клипах видео и картинок (кнопка у таймлайна рядом с прилипанием): включены ли, запоминается между запусками */
export const useFilmstripOn = create<{ on: boolean }>(() => {
  try {
    return { on: localStorage.getItem(ON_KEY) !== '0' }
  } catch {
    return { on: true }
  }
})

export function toggleFilmstrip() {
  const on = !useFilmstripOn.getState().on
  try {
    localStorage.setItem(ON_KEY, on ? '1' : '0')
  } catch {}
  filmstrip.setEnabled(on)
  useFilmstripOn.setState({ on })
}
