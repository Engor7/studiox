/// Стабилизация (T3) — эффект «Стабилизация» у видео (`render/effects/stabilize.ts`). Здесь — анализ движения:
/// эффект появился у видео без анализа — анализ сам идёт в воркере с ходом и «Стоп». Анализ хранится у видео
/// (`motion`) и вписывается во все шаги истории: это кэш, а не правка, отмена его не стирает. Настройки эффекта
/// меняются мгновенно, без нового анализа.
import { create } from 'zustand'
import { useEditor } from '../store/editor'
import { patchHistory } from './history'
import { numAt } from './anim'
import { fxPath } from './props'
import { srcEnd } from './project'
import { layerFrames } from './tracking'
import { stabFit, type StabSettings } from './stabPath'
import type { Clip, VideoAsset, VideoClip, VideoMotion } from './types'
import type { StabRequest, StabResponse } from '../workers/stab.worker'

const st = () => useEditor.getState()

/**
 * Идущий анализ; runs — сколько раз запускался воркер (проверка: смена настроек анализа не зовёт);
 * stopped — видео, где анализ остановили «Стопом»: сам он больше не начинается, только кнопкой.
 */
export const useStab = create<{ run: { videoId: string; frame: number; total: number } | null; runs: number; stopped: string[] }>(() => ({ run: null, runs: 0, stopped: [] }))

/** Включённый эффект «Стабилизация» видео. */
export const stabEffect = (c: Clip) => c.kind === 'video' ? c.effects.find((e) => e.type === 'stabilize' && e.enabled) : undefined

/** Настройки эффекта у видео (без ключей: берутся с начала слоя). */
export function stabSettings(c: VideoClip, fps: number): StabSettings | null {
  const e = stabEffect(c)
  if (!e) return null
  const at = (key: string, def: number) => numAt(c, fxPath('stabilize', e.id, key), c.start, fps, def)
  return { mode: at('mode', 0) >= 0.5 ? 'tripod' : 'smooth', smooth: at('smooth', 0.5), rotate: at('rotate', 1) >= 0.5, edges: at('edges', 0) >= 0.5 }
}

/** Увеличение стабилизации: применённое и нужное без краёв. null — анализа ещё нет. */
export function stabInfo(c: VideoClip, fps: number) {
  const s = stabSettings(c, fps)
  return s && c.motion ? stabFit(c.motion, s) : null
}

const assetOf = (v: VideoClip) => {
  const a = st().assets[v.assetId]
  return a && a.kind === 'video' ? a as VideoAsset : undefined
}

/** Кадры файла, которые видны в слое. */
function wanted(v: VideoClip) {
  const asset = assetOf(v)
  if (!asset) return null
  const [a, b] = layerFrames(v, asset)
  return Array.from(asset.frameTimes.slice(a, b + 1))
}

/** Анализ покрывает все кадры, которые видны в слое. */
export function analysed(v: VideoClip) {
  const m = v.motion, times = wanted(v)
  return !!m && !!times && m.t[0] <= times[0] + 1e-3 && m.t[m.t.length - 1] >= times[times.length - 1] - 1e-3
}

let worker: Worker | null = null
let runId = 0

/** Анализ движения видео. Итог ложится в `motion` этого файла у всех его слоёв и во всю историю. */
export function analyse(videoId: string): boolean {
  const v = st().clips.find((c): c is VideoClip => c.id === videoId && c.kind === 'video')
  const asset = v && assetOf(v)
  const times = v && wanted(v)
  if (!v || !asset?.file || !times || times.length < 2 || useStab.getState().run) return false
  const id = ++runId
  const m: number[] = []
  worker?.terminate()
  worker = new Worker(new URL('../workers/stab.worker.ts', import.meta.url), { type: 'module' })
  useStab.setState((x) => ({ run: { videoId, frame: 0, total: times.length }, runs: x.runs + 1, stopped: x.stopped.filter((s) => s !== videoId) }))
  worker.onmessage = (e: MessageEvent<StabResponse>) => {
    const r = e.data
    if (r.id !== id) return
    if (r.type === 'frames') {
      m.push(...r.m.map((x) => Math.round(x * 1e7) / 1e7))
      useStab.setState({ run: { videoId, frame: m.length / 4, total: times.length } })
      return
    }
    useStab.setState({ run: null })
    if (r.type === 'error') return console.warn('Стабилизация:', r.message)
    if (m.length !== times.length * 4) return
    const motion: VideoMotion = { w: asset.width, h: asset.height, t: times, m }
    // Копии и части того же отрезка файла получают тот же анализ
    const covers = (c: Clip) => c.kind === 'video' && c.assetId === v.assetId && c.srcIn >= times[0] - 1e-3 && srcEnd(c) <= times[times.length - 1] + 0.1
    patchHistory((clips) => clips.some((c) => covers(c) && (c as VideoClip).motion !== motion)
      ? clips.map((c) => covers(c) ? { ...c, motion } as Clip : c) : clips)
  }
  const req: StabRequest = { type: 'run', id, file: asset.file, width: asset.width, height: asset.height, times }
  worker.postMessage(req)
  return true
}

/** «Стоп»: анализ прерывается сразу, ничего не меняется; сам он для этого видео больше не начнётся. */
export function stopStab() {
  const run = useStab.getState().run
  if (!run) return
  worker?.terminate()
  worker = null
  runId++
  useStab.setState((x) => ({ run: null, stopped: [...x.stopped, run.videoId] }))
}

// Эффект появился у видео без анализа — анализ; эффект убрали во время анализа — стоп
useEditor.subscribe((s, p) => {
  if (s.clips === p.clips) return
  const { run, stopped } = useStab.getState()
  if (run) {
    const v = s.clips.find((c) => c.id === run.videoId)
    if (!v || !stabEffect(v)) {
      worker?.terminate()
      worker = null
      runId++
      useStab.setState({ run: null })
    }
    return
  }
  for (const c of s.clips) {
    if (c.kind !== 'video' || !stabEffect(c) || analysed(c) || stopped.includes(c.id) || !assetOf(c)?.file) continue
    // Не внутри записи истории: анализ начнётся после текущего действия
    queueMicrotask(() => analyse(c.id))
    return
  }
})
