/// Трекинг точки (T1, переделка 2026-11-23): точки слежения — данные видео (`VideoClip.tracks`), не слои. Рамка ставится
/// на кадре, «Вперёд», «Назад», «Весь слой» считает воркер; каждый кадр сразу ложится в точку, плейхед едет за расчётом,
/// «Стоп» гасит воркер — посчитанное остаётся. Весь проход — один шаг отмены. Рамку можно поправить на любом кадре.
/// Слои едут за точкой через `follow` (`follow.ts`); привязать, отвязать, включить масштаб — без прыжка слоя.
import { create } from 'zustand'
import { useEditor } from '../store/editor'
import { batchHistory, checkpoint, holdHistory } from './history'
import { compensate } from './groups'
import { setLinePin } from './lineDraw'
import { newId } from './project'
import { canTransform, invMat4, mulMat4, parentMat4, transformAncestors } from './transform'
import { frameStart, renderTime } from './timecode'
import { fileFrame, searchOf, sampleAt, TRACK_R, trackAt } from './trackData'
import { playback } from './playback'
import { partAt, sameFileParts, trackOwner, videoPartAt } from './sameFile'
import type { Clip, Follow, Reframe, TrackSample, VideoAsset, VideoClip, VideoTrack } from './types'
import type { TrackRequest, TrackResponse } from '../workers/track.worker'

const st = () => useEditor.getState()
const fps = () => st().project.fps || 30

export type TrackDir = 'fwd' | 'back' | 'all'

/**
 * Идущий расчёт: какая точка, сколько кадров слоя пройдено. pick — точка ждёт пипетку «Привязать слой».
 * active — выбранная точка у каждого видео (её рамка на холсте).
 */
export const useTracking = create<{
  run: { videoId: string; trackId: string; frame: number; total: number } | null
  pick: { videoId: string; trackId: string } | null
  active: Record<string, string>
}>(() => ({ run: null, pick: null, active: {} }))

const videoOf = (id: string) => st().clips.find((c): c is VideoClip => c.id === id && c.kind === 'video')
const assetOf = (v: VideoClip | undefined) => {
  const a = v && st().assets[v.assetId]
  return a && a.kind === 'video' ? a as VideoAsset : undefined
}

/** Ключ выбранной точки: у частей составного клипа одного файла он общий — точки у них общие. */
const activeKey = (v: VideoClip) => sameFileParts(st().clips, v)[0]?.id ?? v.id

/** Выбранная точка видео: из `active`, иначе последняя. */
export const activeTrackOf = (v: VideoClip, active: Record<string, string>) =>
  v.tracks.find((t) => t.id === active[activeKey(v)]) ?? v.tracks[v.tracks.length - 1]

/** Выбрать точку видео (рамка на холсте, раздел панели). */
export const setActiveTrack = (v: VideoClip, trackId: string) => useTracking.setState((s) => ({ active: { ...s.active, [activeKey(v)]: trackId } }))

/**
 * Кадр файла под плейхедом: номер и время. null — видео нет под плейхедом. Часть составного клипа: кадр той части
 * того же файла, что под плейхедом.
 */
export function currentFrame(v: VideoClip, asset: VideoAsset, time = st().time) {
  const t = renderTime(time, fps())
  const p = sameFileParts(st().clips, v).find((x) => t >= x.start && t < x.start + x.duration)
  if (!p) return null
  const i = fileFrame(asset.frameTimes, p.srcIn + (t - p.start))
  return i < 0 ? null : { i, t: asset.frameTimes[i] }
}

/** Кадры файла, по которым считается точка: слой, а у части составного клипа — от первой его части файла до последней. */
function trackFrames(v: VideoClip, asset: VideoAsset): [number, number] {
  const ranges = sameFileParts(st().clips, v).map((p) => layerFrames(p, asset))
  return [Math.min(...ranges.map((r) => r[0])), Math.max(...ranges.map((r) => r[1]))]
}

/** Момент таймлайна, где показан момент файла s; null — он вырезан (пауза составного клипа). */
function timeOfSrc(v: VideoClip, s: number): number | null {
  const parts = sameFileParts(st().clips, v)
  const p = parts.find((x) => s >= x.srcIn - 1e-6 && s < x.srcIn + x.duration)
  if (p) return p.start + (s - p.srcIn) + 1e-6
  return parts.length > 1 ? null : v.start + (s - v.srcIn) + 1e-6
}

/** Кадры файла, которые видны в слое: [первый, последний]. */
export function layerFrames(v: VideoClip, asset: VideoAsset): [number, number] {
  const times = asset.frameTimes
  const a = fileFrame(times, v.srcIn)
  let b = fileFrame(times, v.srcIn + v.duration - 0.5 / fps())
  if (b < a) b = a
  return [Math.max(0, a), b]
}

/** Где рамка на кадре файла t: свой отсчёт или держит ближайший посчитанный. hold — место взято с другого кадра. */
export function boxAt(track: VideoTrack, t: number): (TrackSample & { hold: boolean }) | null {
  const own = sampleAt(track, t)
  if (own && own.q > 0) return { ...own, hold: false }
  const p = trackAt(track, t)
  return p ? { t, ...p, q: 1, hold: true } : null
}

/** Записать точки видео — и всем частям составного клипа того же файла: точки у них общие. */
function putTracks(videoId: string, tracks: VideoTrack[]) {
  const v = videoOf(videoId)
  const ids = new Set(v ? sameFileParts(st().clips, v).map((p) => p.id) : [videoId])
  useEditor.setState((s) => ({ clips: s.clips.map((c) => ids.has(c.id) && c.kind === 'video' ? { ...c, tracks } : c) }))
}

function putTrack(videoId: string, track: VideoTrack) {
  const v = videoOf(videoId)
  if (v) putTracks(videoId, v.tracks.map((t) => t.id === track.id ? track : t))
}

const trackOf = (videoId: string, trackId: string) => videoOf(videoId)?.tracks.find((t) => t.id === trackId)

/** «Отследить точку»: рамка посередине кадра (или рядом с прошлой точкой), сразу выбрана. Один шаг отмены. */
export function addTrack(videoId: string): string | null {
  const v = videoOf(videoId)
  const asset = assetOf(v)
  if (!v || !asset) return null
  const cur = currentFrame(v, asset) ?? { i: 0, t: asset.frameTimes[layerFrames(v, asset)[0]] ?? 0 }
  let n = 1
  while (v.tracks.some((t) => t.name === `Точка ${n}`)) n++
  // Новая точка не ложится на прошлую: чуть правее и ниже
  const x = 0.5 + 0.08 * (v.tracks.length % 4), y = 0.5 + 0.06 * (v.tracks.length % 3)
  const track: VideoTrack = { id: newId('k'), name: `Точка ${n}`, r: TRACK_R, w: asset.width, h: asset.height, samples: [{ t: cur.t, x, y, a: 1, b: 0, q: 2 }], smooth: 0 }
  batchHistory(() => putTracks(videoId, [...v.tracks, track]))
  setActiveTrack(v, track.id)
  return track.id
}

/** Убрать точку: слои и точки линий, что ехали за ней, остаются там, где сейчас; «Держать в кадре» с ней — на середину видео. */
export function removeTrack(videoId: string, trackId: string) {
  batchHistory(() => {
    const own = ownerIds(videoId)
    const ids = st().clips.filter((c) => c.follow && own.has(c.follow.videoId) && c.follow.trackId === trackId).map((c) => c.id)
    if (ids.length) setFollow(ids, null)
    for (const c of st().clips) {
      const points = c.kind === 'line' ? c.pins.filter((p) => own.has(p.videoId) && p.trackId === trackId).map((p) => p.point) : []
      if (points.length) setLinePin(c.id, points, null)
    }
    const v = videoOf(videoId)
    if (!v) return
    useEditor.setState((s) => ({ clips: s.clips.map((c) => c.id === videoId && c.kind === 'video'
      ? { ...c, tracks: c.tracks.filter((t) => t.id !== trackId), reframe: c.reframe?.trackId === trackId ? { ...c.reframe, trackId: null } : c.reframe } : c) }))
  })
}

// ---------------- расчёт ----------------

let worker: Worker | null = null
let runId = 0
let stopRun: (() => void) | null = null

/** «Вперёд», «Назад» или «Весь слой» от кадра под плейхедом. Посчитанное дальше в эту сторону заменяется. */
export function runTrack(videoId: string, trackId: string, dir: TrackDir): boolean {
  const v = videoOf(videoId)
  const asset = assetOf(v)
  const file = asset?.file
  let track = trackOf(videoId, trackId)
  if (!v || !asset || !file || !track || useTracking.getState().run) return false
  const cur = currentFrame(v, asset)
  if (!cur) return false
  const start = boxAt(track, cur.t)
  if (!start) return false
  const [a, b] = trackFrames(v, asset)
  const times = asset.frameTimes
  const passes: (1 | -1)[] = dir === 'fwd' ? [1] : dir === 'back' ? [-1] : [1, -1]
  const release = holdHistory()
  // Опорный кадр — тот, где сейчас рамка
  const anchor: TrackSample = { t: cur.t, x: start.x, y: start.y, a: start.a, b: start.b, q: start.hold ? 2 : Math.max(start.q, 1) }
  track = { ...track, samples: merge(track.samples.filter((s) => Math.abs(s.t - cur.t) > 1e-3), [anchor]) }
  putTrack(videoId, track)
  const total = b - a + 1
  const toTime = (t: number) => timeOfSrc(v, t)
  let pending: TrackSample[] = []
  let flushTimer: ReturnType<typeof setTimeout> | null = null
  let last: TrackSample | null = null
  const flush = () => {
    flushTimer = null
    if (!pending.length) return
    const add = pending
    pending = []
    track = { ...track!, samples: merge(track!.samples, add) }
    putTrack(videoId, track)
    const end = add[add.length - 1]
    // Кадр вырезанной паузы составного клипа в ролике не показан — плейхед стоит на последнем показанном
    const at = toTime(end.t)
    if (at !== null) playback.seek(at)
    useTracking.setState({ run: { videoId, trackId, frame: fileFrame(times, end.t) - a + 1, total } })
  }
  const finish = () => {
    if (flushTimer) clearTimeout(flushTimer)
    flush()
    stopRun = null
    useTracking.setState({ run: null })
    release()
  }
  const id = ++runId
  const pass = (k: number) => {
    const d = passes[k]
    const list: number[] = []
    for (let i = cur.i; d > 0 ? i <= b : i >= a; i += d) list.push(times[i])
    // Дальше от опорного кадра в эту сторону — пересчёт заново
    track = { ...track!, samples: track!.samples.filter((s) => d > 0 ? s.t <= cur.t + 1e-3 : s.t >= cur.t - 1e-3) }
    putTrack(videoId, track)
    if (list.length < 2) return next(k)
    worker ??= new Worker(new URL('../workers/track.worker.ts', import.meta.url), { type: 'module' })
    const w = worker
    w.onmessage = (e: MessageEvent<TrackResponse>) => {
      const m = e.data
      if (m.id !== id) return
      if (m.type === 'frame') {
        const p = m.pts[0]
        // Масштаб и поворот — от опорного кадра: умножаем на опорные
        last = { t: m.t, x: p.x, y: p.y, a: anchor.a * p.a - anchor.b * p.b, b: anchor.a * p.b + anchor.b * p.a, q: m.q }
        pending.push(last)
        flushTimer ??= setTimeout(flush, 80)
      } else if (m.type === 'done') {
        // Где точка потеряна: отметка без места, слой держит последнее
        if (m.lost !== null) pending.push({ ...(last ?? anchor), t: m.lost, q: 0 })
        last = null
        next(k)
      } else {
        console.warn('Трекинг:', m.message)
        finish()
      }
    }
    const req: TrackRequest = { type: 'run', id, file, width: asset.width, height: asset.height, times: list, points: [{ x: anchor.x, y: anchor.y, r: track!.r, R: searchOf(track!.r) }] }
    w.postMessage(req)
  }
  const next = (k: number) => {
    flush()
    if (k + 1 < passes.length && stopRun) pass(k + 1)
    else finish()
  }
  stopRun = () => {
    worker?.terminate()
    worker = null
    finish()
  }
  useTracking.setState({ run: { videoId, trackId, frame: cur.i - a + 1, total } })
  pass(0)
  return true
}

/** «Стоп»: расчёт останавливается сразу, посчитанные кадры остаются. */
export function stopTrack() {
  stopRun?.()
}

function merge(a: TrackSample[], add: TrackSample[]) {
  const map = new Map<number, TrackSample>()
  for (const s of a) map.set(Math.round(s.t * 1e4), s)
  for (const s of add) map.set(Math.round(s.t * 1e4), s)
  return [...map.values()].sort((x, y) => x.t - y.t)
}

// ---------------- правка ----------------

/** Рамка на кадре под плейхедом встаёт в точку p (доли кадра файла): этот кадр поставлен рукой, отсюда считают дальше. */
export function moveTrackBox(videoId: string, trackId: string, p: [number, number]) {
  const v = videoOf(videoId)
  const asset = assetOf(v)
  const track = trackOf(videoId, trackId)
  const cur = v && asset && currentFrame(v, asset)
  if (!track || !cur) return
  const shown = boxAt(track, cur.t)
  putTrack(videoId, { ...track, samples: merge(track.samples, [{ t: cur.t, x: p[0], y: p[1], a: shown?.a ?? 1, b: shown?.b ?? 0, q: 2 }]) })
}

/** Размер рамки: полуразмер в долях меньшей стороны файла. */
export function resizeTrackBox(videoId: string, trackId: string, r: number) {
  const track = trackOf(videoId, trackId)
  if (track) putTrack(videoId, { ...track, r: Math.min(0.25, Math.max(0.012, r)) })
}

/** «Сбросить»: посчитанное убирается, рамка остаётся там, где показана на кадре под плейхедом. Один шаг отмены. */
export function resetTrack(videoId: string, trackId: string) {
  const v = videoOf(videoId)
  const asset = assetOf(v)
  const track = trackOf(videoId, trackId)
  if (!v || !asset || !track || useTracking.getState().run) return
  const cur = currentFrame(v, asset) ?? { t: track.samples[0]?.t ?? 0 }
  const p = boxAt(track, cur.t) ?? { x: 0.5, y: 0.5, a: 1, b: 0 }
  batchHistory(() => putTrack(videoId, { ...track, samples: [{ t: cur.t, x: p.x, y: p.y, a: 1, b: 0, q: 2 }] }))
}

export function setTrackSmooth(videoId: string, trackId: string, smooth: number) {
  const track = trackOf(videoId, trackId)
  if (track) putTrack(videoId, { ...track, smooth })
}

// ---------------- слои за точкой ----------------

/**
 * Слои, которые могут ехать за точкой видео: не само видео и не то, за чем видео едет. У части составного клипа —
 * и не сам составной клип с его частями.
 */
export function followCandidates(clips: Clip[], videoId: string) {
  const v = clips.find((c) => c.id === videoId)
  if (!v) return []
  const above = new Set(transformAncestors(clips, v).map((c) => c.id))
  const own = v.kind === 'video' ? new Set([trackOwner(clips, v), ...sameFileParts(clips, v).map((p) => p.id)]) : new Set([videoId])
  return clips.filter((c) => !own.has(c.id) && !above.has(c.id) && canTransform(c) && c.kind !== 'light' && c.kind !== 'focus')
}

/**
 * Все точки проекта для списка «Следовать за»: id — за кем ехать (видео или составной клип: у его частей одного
 * файла точки общие, в списке они один раз), video — видео с этой точкой.
 */
export function allTracks(clips: Clip[]) {
  return clips.flatMap((v) => v.kind === 'video' && sameFileParts(clips, v)[0] === v ? v.tracks.map((t) => ({ id: trackOwner(clips, v), video: v, track: t })) : [])
}

/** id, под которыми за точку видео держатся слои: само видео, его составной клип и части того же файла. */
function ownerIds(videoId: string): Set<string> {
  const v = videoOf(videoId)
  return new Set(v ? [trackOwner(st().clips, v), ...sameFileParts(st().clips, v).map((p) => p.id)] : [videoId])
}

/**
 * Сменить «Следовать за» у слоёв без прыжка: родительская матрица на кадре под плейхедом до и после, разница — в свои
 * значения слоя. Новая привязка начинается с этого кадра (`at`). Один шаг отмены.
 */
export function setFollow(ids: string[], target: { videoId: string; trackId: string; scale?: boolean; rotate?: boolean } | null) {
  const t = frameStart(st().time, fps()) + 1e-6
  checkpoint()
  batchHistory(() => {
    for (const id of ids) {
      const s = st()
      const c = s.clips.find((x) => x.id === id)
      if (!c || !canTransform(c)) continue
      let follow: Follow | null = null
      if (target) {
        // Видео или составной клип; у составного — его часть, что сейчас в кадре
        const pick = s.clips.find((x) => x.id === target.videoId)
        const w = pick?.kind === 'video' ? pick : videoPartAt(s.clips, pick, t)
        if (!w || w.id === id) continue
        const v = partAt(sameFileParts(s.clips, w), t)
        follow = { videoId: trackOwner(s.clips, v), trackId: target.trackId, at: v.srcIn + (t - v.start), scale: target.scale ?? c.follow?.scale ?? false, rotate: target.rotate ?? c.follow?.rotate ?? false,
          scaleAmt: c.follow?.scaleAmt ?? 1, rotateAmt: c.follow?.rotateAmt ?? 1, distAmt: c.follow?.distAmt ?? 1 }
      }
      const before = parentMat4(s.clips, c, t, fps(), s.project)
      const next = { ...c, follow } as Clip
      const clips = s.clips.map((x) => x.id === id ? next : x)
      const after = parentMat4(clips, next, t, fps(), s.project)
      const inv = invMat4(after)
      const fixed = inv ? compensate(next, mulMat4(inv, before), t) : next
      useEditor.setState({ clips: s.clips.map((x) => x.id === id ? fixed : x) })
    }
  })
  checkpoint()
}

/** «Повторять масштаб» и «Повторять поворот» у слоя, что едет за точкой: по отдельности, без прыжка. */
export function setFollowRepeat(ids: string[], patch: { scale?: boolean; rotate?: boolean }) {
  for (const id of ids) {
    const f = st().clips.find((c) => c.id === id)?.follow
    if (f) setFollow([id], { videoId: f.videoId, trackId: f.trackId, scale: patch.scale ?? f.scale, rotate: patch.rotate ?? f.rotate })
  }
}

/**
 * Сила масштаба и поворота: без перепривязки — в кадре привязки слой какой был, сила меняет то, насколько он
 * меняется дальше. Ползунок пишет без шага: шаг закрывает история по отпусканию мыши.
 */
export function setFollowAmount(ids: string[], patch: { scaleAmt?: number; rotateAmt?: number; distAmt?: number }) {
  useEditor.setState((s) => ({ clips: s.clips.map((c) => ids.includes(c.id) && c.follow ? { ...c, follow: { ...c.follow, ...patch } } : c) }))
}

/** Слои, что едут за точкой. */
export const followersOf = (clips: Clip[], videoId: string, trackId: string) => {
  const own = ownerIds(videoId)
  return clips.filter((c) => c.follow && own.has(c.follow.videoId) && c.follow.trackId === trackId)
}

// ---------------- держать в кадре ----------------

/** «Держать в кадре» видео: включить с точкой, выключить (null) или поменять настройки. */
export function setReframe(videoId: string, patch: Partial<Reframe> | null) {
  const v = videoOf(videoId)
  if (!v) return
  // Части составного клипа одного файла держатся вместе: путь камеры один — по всему файлу от первой части до последней
  const parts = sameFileParts(st().clips, v)
  const range: [number, number] = [Math.min(...parts.map((p) => p.srcIn)), Math.max(...parts.map((p) => p.srcIn + p.duration))]
  const next: Reframe | null = patch === null ? null : { ...(v.reframe ?? { sourceRange: range, trackId: activeTrackOf(v, useTracking.getState().active)?.id ?? null, hold: [0.5, 0.5], smooth: 0.5, zoom: 1, cover: true, horizontal: false }), ...patch }
  batchHistory(() => { for (const p of parts) st().updateClip(p.id, { reframe: next }) })
}

/** Цвет точки по её номеру у видео: рамка, путь, полоска на таймлайне. */
const TRACK_COLORS = ['#ffd24a', '#5ee0ff', '#ff8ad8', '#8cf59a', '#ffa25e']
export const trackColor = (i: number) => TRACK_COLORS[Math.max(0, i) % TRACK_COLORS.length]
