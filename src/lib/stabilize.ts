/// Стабилизация (T3): «Стабилизировать» у видео — анализ движения в воркере с ходом и «Стоп», затем у видео
/// появляется `stab`: поправка внутри слоя (`stabPath.ts`), без отдельного слоя и ключей. Анализ хранится у видео
/// (`motion`): режим и плавность меняются мгновенно, без нового анализа. «Убрать» — видео снова как снято.
import { create } from 'zustand'
import { useEditor } from '../store/editor'
import { batchHistory, checkpoint } from './history'
import { currentFrame, layerFrames } from './tracking'
import { DEFAULT_STAB, stabFit } from './stabPath'
import type { VideoAsset, VideoClip, VideoMotion, VideoStab } from './types'
import type { StabRequest, StabResponse } from '../workers/stab.worker'

const st = () => useEditor.getState()

/** Идущий анализ; runs — сколько раз запускался воркер (проверка: смена настроек анализа не зовёт). */
export const useStab = create<{ run: { videoId: string; frame: number; total: number } | null; runs: number }>(() => ({ run: null, runs: 0 }))

const videoOf = (id: string) => st().clips.find((c): c is VideoClip => c.id === id && c.kind === 'video')
const assetOf = (v: VideoClip | undefined) => {
  const a = v && st().assets[v.assetId]
  return a && a.kind === 'video' ? a as VideoAsset : undefined
}

/** Анализ покрывает все кадры, которые видны в слое. */
const covers = (m: VideoMotion | null, times: number[]) =>
  !!m && m.t[0] <= times[0] + 1e-3 && m.t[m.t.length - 1] >= times[times.length - 1] - 1e-3

/** Включить стабилизацию по готовому анализу: «Плавно», опорный кадр «Штатива» — под плейхедом. Один шаг отмены. */
function enable(videoId: string, motion: VideoMotion | null) {
  batchHistory(() => {
    const v = videoOf(videoId)
    const asset = assetOf(v)
    const m = motion ?? v?.motion
    if (!v || !asset || !m) return
    const stab: VideoStab = { ...DEFAULT_STAB, ref: currentFrame(v, asset)?.t ?? m.t[0] }
    st().updateClip(v.id, motion ? { motion, stab } : { stab })
  })
}

let worker: Worker | null = null
let runId = 0

/** «Стабилизировать»: анализ видимых кадров слоя, если у видео его ещё нет, затем стабилизация с настройками по умолчанию. */
export function stabilize(videoId: string): boolean {
  const v = videoOf(videoId)
  const asset = assetOf(v)
  if (!v || !asset || v.stab || useStab.getState().run) return false
  const [a, b] = layerFrames(v, asset)
  const times = Array.from(asset.frameTimes.slice(a, b + 1))
  if (covers(v.motion, times)) {
    enable(videoId, null)
    return true
  }
  if (!asset.file || times.length < 2) return false
  const id = ++runId
  const m: number[] = []
  worker?.terminate()
  worker = new Worker(new URL('../workers/stab.worker.ts', import.meta.url), { type: 'module' })
  useStab.setState((x) => ({ run: { videoId, frame: 0, total: times.length }, runs: x.runs + 1 }))
  worker.onmessage = (e: MessageEvent<StabResponse>) => {
    const r = e.data
    if (r.id !== id) return
    if (r.type === 'frames') {
      m.push(...r.m.map((x) => Math.round(x * 1e7) / 1e7))
      useStab.setState({ run: { videoId, frame: m.length / 4, total: times.length } })
      return
    }
    useStab.setState({ run: null })
    if (r.type === 'error') console.warn('Стабилизация:', r.message)
    else if (m.length === times.length * 4) enable(videoId, { w: asset.width, h: asset.height, t: times, m })
  }
  const req: StabRequest = { type: 'run', id, file: asset.file, width: asset.width, height: asset.height, times }
  worker.postMessage(req)
  return true
}

/** «Стоп»: анализ прерывается сразу, ничего не меняется. */
export function stopStab() {
  if (!useStab.getState().run) return
  worker?.terminate()
  worker = null
  runId++
  useStab.setState({ run: null })
}

/** Настройки из панели: ползунок пишет без шага (шаг закроет история по отпусканию), переключатели — шагом. */
export function setStabOptions(videoId: string, patch: Partial<VideoStab>) {
  const v = videoOf(videoId)
  if (v?.stab) st().updateClip(videoId, { stab: { ...v.stab, ...patch } })
}

/** «Штатив» от кадра под плейхедом. */
export function stabTripodHere(videoId: string) {
  const v = videoOf(videoId)
  const asset = assetOf(v)
  const cur = v && asset && currentFrame(v, asset)
  if (v?.stab) setStabOptions(videoId, { mode: 'tripod', ref: cur ? cur.t : v.stab.ref })
}

/** «Убрать»: видео снова как снято. Анализ остаётся — повторное «Стабилизировать» мгновенно. Один шаг отмены. */
export function removeStab(videoId: string) {
  checkpoint()
  st().updateClip(videoId, { stab: null })
  checkpoint()
}

/** Увеличение стабилизации: применённое и нужное без краёв. */
export function stabInfo(v: VideoClip) {
  return v.motion && v.stab ? stabFit(v.motion, v.stab) : null
}
