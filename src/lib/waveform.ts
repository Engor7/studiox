/// Волна звука файлов для таймлайна. Считается в фоне один раз на файл (workers/waveform.worker.ts)
/// и заполняется постепенно, пока идёт декод.
import type { SoundAsset } from './types'
import type { WaveRequest, WaveResponse } from '../workers/waveform.worker'

/** Пиков в секунду: на самом крупном масштабе таймлайна — пик на 3–4 px. ≈ 1,6 КБ на секунду звука */
export const WAVE_RATE = 400

export interface Wave {
  /** Максимум по модулю на каждые 1/WAVE_RATE с, от начала файла */
  peaks: Float32Array
  /** Самый громкий пик файла — по нему волна нормируется */
  max: number
  done: boolean
}

class Waveforms {
  private worker: Worker | null = null
  private waves = new Map<string, Wave>()
  private listeners = new Set<() => void>()
  private version = 0

  /** Другой проект: те же id могут значить другие файлы. Подписки остаются. */
  reset() {
    this.worker?.terminate()
    this.worker = null
    this.waves.clear()
    this.version++
    for (const fn of this.listeners) fn()
  }

  private getWorker() {
    if (!this.worker) {
      this.worker = new Worker(new URL('../workers/waveform.worker.ts', import.meta.url), { type: 'module' })
      this.worker.onmessage = (e: MessageEvent<WaveResponse>) => {
        const msg = e.data
        if (msg.type === 'error') {
          console.warn('Волна звука:', msg.message)
          const w = this.waves.get(msg.assetId)
          if (w) w.done = true
          return
        }
        // Файл убрали из проекта, пока волна считалась
        if (!this.waves.has(msg.assetId)) return
        let max = 0
        for (const v of msg.peaks) if (v > max) max = v
        this.waves.set(msg.assetId, { peaks: msg.peaks, max, done: msg.done })
        this.version++
        for (const fn of this.listeners) fn()
      }
    }
    return this.worker
  }

  /** Посчитать волну звука видео (в фоне). */
  build(a: SoundAsset) {
    if (!a.hasAudio || this.waves.has(a.id)) return
    this.waves.set(a.id, { peaks: new Float32Array(0), max: 0, done: false })
    const req: WaveRequest = { type: 'build', assetId: a.id, file: a.file, rate: WAVE_RATE }
    this.getWorker().postMessage(req)
  }

  get(assetId: string): Wave | null {
    return this.waves.get(assetId) ?? null
  }

  /** Файла больше нет в проекте. Досчитывающаяся волна отбрасывается по приходу. */
  drop(assetId: string) {
    this.waves.delete(assetId)
  }

  /** Для useSyncExternalStore: волна дополнилась — перерисовать. */
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }

  getVersion = () => this.version
}

export const waveforms = new Waveforms()

/**
 * Высота волны 0..1 на отрезке [a, b) секунд исходника: самый громкий пик отрезка относительно
 * самого громкого места файла, с мягким сжатием — тихая речь тоже видна.
 */
export function waveLevel(w: Wave, a: number, b: number) {
  const p = w.peaks
  if (!p.length || w.max <= 0) return 0
  let i = Math.max(0, Math.floor(a * WAVE_RATE))
  const j = Math.min(p.length, Math.max(i + 1, Math.ceil(b * WAVE_RATE)))
  let m = 0
  for (; i < j; i++) if (p[i] > m) m = p[i]
  return Math.sqrt(Math.min(1, m / w.max))
}
