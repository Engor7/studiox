/// Стабилизация (T3): «Стабилизировать» у видео — анализ движения в воркере с ходом и «Стоп», затем Null
/// «Стабилизация», к которому видео привязано без компенсации (как «Камера» T2): свои ключи видео не трогаются,
/// удалил Null — кадр как был. Анализ хранится у видео (`motion`), ключи Null — производное (`stabKeys.ts`):
/// смена режима и плавности не требует нового анализа. Ключи пересобираются сами, когда меняется видео
/// (его двигают, масштабируют, режут), настройки, частота или размер кадра.
import { create } from 'zustand'
import { useEditor } from '../store/editor'
import { batchHistory, checkpoint } from './history'
import { newNullClip } from './project'
import { removeClip } from './edit'
import { retimeCameras } from './cameraKeys'
import { currentFrame, layerFrames } from './tracking'
import { DEFAULT_STAB, stabSolve, withStabKeys } from './stabKeys'
import type { Clip, NullClip, NullStab, VideoAsset, VideoClip, VideoMotion } from './types'
import type { StabRequest, StabResponse } from '../workers/stab.worker'

const st = () => useEditor.getState()

/** Идущий анализ; runs — сколько раз запускался воркер (проверка: смена настроек анализа не зовёт). */
export const useStab = create<{ run: { videoId: string; frame: number; total: number } | null; runs: number }>(() => ({ run: null, runs: 0 }))

export const isStab = (c: Clip | undefined): c is NullClip & { stab: NullStab } => !!c && c.kind === 'null' && !!c.stab

/** Стабилизация видео: Null в цепочке привязок видео (над ней может стоять «Камера»). */
export function stabOf(clips: Clip[], videoId: string) {
  let c = clips.find((x) => x.id === videoId)
  for (let i = 0; i < 4 && c?.link; i++) {
    c = clips.find((x) => x.id === c!.link)
    if (isStab(c) && c.stab.videoId === videoId) return c
  }
  return undefined
}

/** Стабилизация выделенного: сам Null или стабилизация выделенного видео. */
export function activeStab(clips: Clip[], selection: string[]) {
  const sel = clips.find((c) => c.id === selection[selection.length - 1])
  if (isStab(sel)) return sel
  return sel?.kind === 'video' ? stabOf(clips, sel.id) : undefined
}

const videoAsset = (v: VideoClip | undefined) => {
  const a = v && st().assets[v.assetId]
  return a && a.kind === 'video' ? a as VideoAsset : undefined
}

/** Анализ покрывает все кадры, которые видны в слое. */
function covers(m: VideoMotion | null, times: number[]) {
  return !!m && m.t[0] <= times[0] + 1e-3 && m.t[m.t.length - 1] >= times[times.length - 1] - 1e-3
}

const unique = (base: string) => {
  const clips = st().clips
  let n = 1
  while (clips.some((c) => c.name === (n === 1 ? base : `${base} ${n}`))) n++
  return n === 1 ? base : `${base} ${n}`
}

/** Null «Стабилизация» между видео и тем, за кем видео ехало (папка, «Камера»): видео привязано к нему без компенсации. */
function createStab(videoId: string, motion: VideoMotion | null) {
  let id: string | null = null
  batchHistory(() => {
    const s = st()
    const v = s.clips.find((c): c is VideoClip => c.id === videoId && c.kind === 'video')
    const asset = videoAsset(v)
    if (!v || !asset) return
    if (motion) s.updateClip(v.id, { motion })
    const m = motion ?? v.motion!
    const ref = currentFrame(v, asset)?.t ?? m.t[0]
    const stab: NullStab = { ...DEFAULT_STAB, videoId, ref }
    const nul = newNullClip(s.project, v.start, { name: unique('Стабилизация'), duration: v.duration, animIn: 0, parent: v.parent, link: v.link, stab })
    st().addClip(nul)
    useEditor.setState((x) => ({ clips: x.clips.map((c) => c.id === v.id ? { ...c, link: nul.id } : c), selection: [v.id] }))
    id = nul.id
  })
  return id
}

let worker: Worker | null = null
let runId = 0

/**
 * «Стабилизировать»: анализ видимых кадров слоя (если у видео его ещё нет), затем Null «Стабилизация» с настройками
 * по умолчанию. Весь результат — один шаг отмены.
 */
export function stabilize(videoId: string): boolean {
  const s = st()
  const v = s.clips.find((c): c is VideoClip => c.id === videoId && c.kind === 'video')
  const asset = videoAsset(v)
  if (!v || !asset || useStab.getState().run || stabOf(s.clips, videoId)) return false
  const [a, b] = layerFrames(v, asset)
  const times = Array.from(asset.frameTimes.slice(a, b + 1))
  if (covers(v.motion, times)) return !!createStab(videoId, null)
  if (!asset.file || times.length < 2) return false
  const id = ++runId
  const m: number[] = []
  worker?.terminate()
  worker = new Worker(new URL('../workers/stab.worker.ts', import.meta.url), { type: 'module' })
  const w = worker
  useStab.setState((x) => ({ run: { videoId, frame: 0, total: times.length }, runs: x.runs + 1 }))
  w.onmessage = (e: MessageEvent<StabResponse>) => {
    const r = e.data
    if (r.id !== id) return
    if (r.type === 'frames') {
      m.push(...r.m.map((x) => Math.round(x * 1e7) / 1e7))
      useStab.setState({ run: { videoId, frame: m.length / 4, total: times.length } })
      return
    }
    useStab.setState({ run: null })
    if (r.type === 'error') console.warn('Стабилизация:', r.message)
    else if (m.length === times.length * 4) createStab(videoId, { t: times, m })
  }
  const req: StabRequest = { type: 'run', id, file: asset.file, width: asset.width, height: asset.height, times }
  w.postMessage(req)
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

export function setStabOptions(id: string, patch: Partial<NullStab>) {
  const nul = st().clips.find((c) => c.id === id)
  if (isStab(nul)) st().updateClip(id, { stab: { ...nul.stab, ...patch } })
}

/** «Штатив» от кадра под плейхедом. */
export function stabRefHere(id: string) {
  const s = st()
  const nul = s.clips.find((c) => c.id === id)
  if (!isStab(nul)) return
  const v = s.clips.find((c): c is VideoClip => c.id === nul.stab.videoId && c.kind === 'video')
  const asset = videoAsset(v)
  const cur = v && asset && currentFrame(v, asset)
  if (cur) setStabOptions(id, { mode: 'tripod', ref: cur.t })
}

/** «Убрать»: Null удаляется, видео возвращается на прежнее место. Анализ остаётся у видео. Один шаг отмены. */
export function removeStab(id: string) {
  checkpoint()
  removeClip(id)
  checkpoint()
}

/** Увеличение стабилизации: применённое и нужное без краёв. */
const infoCache = new WeakMap<NullClip, { zoom: number; need: number }>()
export function stabInfo(nul: NullClip) {
  let info = infoCache.get(nul)
  if (!info) {
    const s = st()
    const r = nul.stab && stabSolve(nul, nul.stab, s.clips, s.project, s.assets)
    info = r ? { zoom: r.zoom, need: r.need } : { zoom: 1, need: 1 }
    infoCache.set(nul, info)
  }
  return info
}

// Ключи — производное: пересобрать, когда изменилось то, от чего они зависят. Подпись — ссылки на входные данные;
// итог с теми же числами оставляет прежний объект (номера ключей постоянны), так отмена не порождает новых шагов.
const sigs = new Map<string, unknown[]>()
useEditor.subscribe((s, p) => {
  if (s.clips === p.clips && s.project === p.project && s.assets === p.assets) return
  let clips = s.clips
  const videos = new Set<string>()
  // Стабилизацию убрали: камеру над видео пересобрать без неё
  for (const [id, sig] of sigs) {
    if (s.clips.some((c) => c.id === id && isStab(c))) continue
    sigs.delete(id)
    videos.add((sig[0] as NullStab).videoId)
  }
  for (const c of s.clips) {
    if (!isStab(c)) continue
    const video = clips.find((x) => x.id === c.stab.videoId)
    const sig = [c.stab, c.start, c.duration, c.animIn, video, s.project, video?.kind === 'video' ? s.assets[video.assetId] : undefined]
    const old = sigs.get(c.id)
    if (old && old.every((v, i) => v === sig[i])) continue
    sigs.set(c.id, sig)
    const next = withStabKeys(c, clips, s.project, s.assets)
    if (next === c || JSON.stringify(next.props) === JSON.stringify(c.props)) continue
    clips = clips.map((x) => x.id === c.id ? next : x)
    videos.add(c.stab.videoId)
  }
  if (!videos.size) return
  const next = retimeCameras(clips, s.project, s.assets, videos)
  // Камера с теми же числами — прежний объект не заменяется (новые номера ключей дали бы лишний шаг отмены)
  const same = next.map((c, i) => c !== clips[i] && JSON.stringify(c.props) === JSON.stringify(clips[i].props) ? clips[i] : c)
  if (same.some((c, i) => c !== s.clips[i])) useEditor.setState({ clips: same })
})
