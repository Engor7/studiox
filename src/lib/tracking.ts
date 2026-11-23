/// Трекинг точки (T1): у видео — Null «Трек», привязанный к нему. Рамки ставятся на кадре, проходы «Вперёд», «Назад»,
/// «Весь слой» считает воркер, каждый кадр сразу ложится в трек, а плейхед едет за расчётом. «Стоп» гасит воркер —
/// посчитанное остаётся. Весь проход — один шаг отмены. Рамку можно поправить на любом кадре и считать дальше от неё.
import { create } from 'zustand'
import { useEditor } from '../store/editor'
import { checkpoint, holdHistory, batchHistory } from './history'
import { newNullClip } from './project'
import { setLink } from './groups'
import { canLink } from './transform'
import { renderTime } from './timecode'
import { fileFrame, sampleAt, withTrackKeys } from './trackKeys'
import { retimeCameras } from './cameraKeys'
import { playback } from './playback'
import type { Clip, NullClip, NullTrack, TrackSample, VideoAsset, VideoClip } from './types'
import type { TrackRequest, TrackResponse } from '../workers/track.worker'

const st = () => useEditor.getState()
const fps = () => st().project.fps || 30

export type TrackDir = 'fwd' | 'back' | 'all'

/** Идущий расчёт: какой трек, сколько кадров слоя пройдено. pick — трек ждёт пипетку «Прикрепить слой». */
export const useTracking = create<{ run: { nullId: string; frame: number; total: number } | null; pick: string | null; active: Record<string, string> }>(() => ({ run: null, pick: null, active: {} }))

export const isTrack = (c: Clip | undefined): c is NullClip & { tracker: NullTrack } => !!c && c.kind === 'null' && !!c.tracker

export function tracksOf(clips: Clip[], videoId: string) {
  return clips.filter((c): c is NullClip & { tracker: NullTrack } => isTrack(c) && c.tracker.clipId === videoId)
}

/** Трек выделенного: сам Null «Трек» или выбранный трек выделенного видео. */
export function activeTrack(clips: Clip[], selection: string[], active: Record<string, string>) {
  const sel = clips.find((c) => c.id === selection[selection.length - 1])
  if (isTrack(sel)) return sel
  if (sel?.kind !== 'video') return undefined
  const list = tracksOf(clips, sel.id)
  return list.find((c) => c.id === active[sel.id]) ?? list[list.length - 1]
}

const videoOf = (track: NullTrack) => st().clips.find((c): c is VideoClip => c.id === track.clipId && c.kind === 'video')
const assetOf = (v: VideoClip | undefined) => {
  const a = v && st().assets[v.assetId]
  return a && a.kind === 'video' ? a : undefined
}

/** Кадр файла под плейхедом: номер и время. null — видео нет под плейхедом. */
export function currentFrame(v: VideoClip, asset: VideoAsset, time = st().time) {
  const t = renderTime(time, fps())
  if (t < v.start || t >= v.start + v.duration) return null
  const i = fileFrame(asset.frameTimes, v.srcIn + (t - v.start))
  return i < 0 ? null : { i, t: asset.frameTimes[i] }
}

/** Кадры файла, которые видны в слое: [первый, последний]. */
export function layerFrames(v: VideoClip, asset: VideoAsset): [number, number] {
  const times = asset.frameTimes
  const a = fileFrame(times, v.srcIn)
  let b = fileFrame(times, v.srcIn + v.duration - 0.5 / fps())
  if (b < a) b = a
  return [Math.max(0, a), b]
}

/**
 * Где рамки на кадре файла t: свой отсчёт или, если кадр не посчитан, ближайший хороший раньше (Null держит его место),
 * иначе позже. hold — место взято с другого кадра.
 */
export function boxesAt(track: NullTrack, t: number): { p: [number, number][]; q: number; hold: boolean } | null {
  const own = sampleAt(track, t)
  if (own && own.q > 0) return { p: own.p, q: own.q, hold: false }
  const s = track.samples
  let before: TrackSample | null = null, after: TrackSample | null = null
  for (const x of s) {
    if (x.q <= 0) continue
    if (x.t < t) before = x
    else if (!after) after = x
  }
  const near = before ?? after
  return near ? { p: near.p, q: near.q, hold: true } : null
}

const unique = (clips: Clip[]) => {
  let n = 1
  while (clips.some((c) => c.name === (n === 1 ? 'Трек' : `Трек ${n}`))) n++
  return n === 1 ? 'Трек' : `Трек ${n}`
}

/** Записать трек в Null и пересобрать его ключи, а с ними — камеры, которые идут за этим треком. */
function putTrack(id: string, track: NullTrack) {
  const s = st()
  const nul = s.clips.find((c): c is NullClip => c.id === id && c.kind === 'null')
  if (!nul) return
  const next = withTrackKeys({ ...nul, tracker: track }, s.clips, s.project, s.assets)
  useEditor.setState({ clips: retimeCameras(s.clips.map((c) => c.id === id ? next : c), s.project, s.assets, new Set([id])) })
}

const trackClip = (id: string) => st().clips.find((c): c is NullClip & { tracker: NullTrack } => c.id === id && isTrack(c))

/** «Отследить точку»: Null «Трек» над видео, привязан к нему, рамка посередине кадра. Выделение остаётся на видео. */
export function addTrack(videoId: string): string | null {
  const s = st()
  const v = s.clips.find((c): c is VideoClip => c.id === videoId && c.kind === 'video')
  const asset = assetOf(v)
  if (!v || !asset) return null
  const cur = currentFrame(v, asset) ?? { i: 0, t: asset.frameTimes[layerFrames(v, asset)[0]] ?? 0 }
  const track: NullTrack = { clipId: v.id, boxes: [{ r: 0.04, R: 0.12 }], samples: [{ t: cur.t, p: [[0.5, 0.5]], q: 2 }], pivot: 'mid', smooth: 0 }
  const nul = newNullClip(s.project, v.start, { name: unique(s.clips), duration: v.duration, animIn: 0, link: v.id, tracker: track })
  batchHistory(() => {
    s.addClip(nul)
    putTrack(nul.id, track)
    useEditor.setState({ selection: [v.id] })
  })
  useTracking.setState((x) => ({ active: { ...x.active, [v.id]: nul.id } }))
  return nul.id
}

// ---------------- расчёт ----------------

let worker: Worker | null = null
let runId = 0
let stopRun: (() => void) | null = null

/** «Вперёд», «Назад» или «Весь слой» от кадра под плейхедом. Посчитанное дальше в эту сторону заменяется. */
export function runTrack(nullId: string, dir: TrackDir): boolean {
  const nul = trackClip(nullId)
  const v = nul && videoOf(nul.tracker)
  const asset = assetOf(v)
  const file = asset?.file
  if (!nul || !v || !asset || !file || useTracking.getState().run) return false
  const cur = currentFrame(v, asset)
  if (!cur) return false
  const start = boxesAt(nul.tracker, cur.t)
  if (!start) return false
  const [a, b] = layerFrames(v, asset)
  const times = asset.frameTimes
  const passes: (1 | -1)[] = dir === 'fwd' ? [1] : dir === 'back' ? [-1] : [1, -1]
  const release = holdHistory()
  // Опорный кадр — тот, где сейчас рамки
  let track: NullTrack = { ...nul.tracker, samples: [...nul.tracker.samples.filter((s) => Math.abs(s.t - cur.t) > 1e-3), { t: cur.t, p: start.p, q: Math.max(start.hold ? 2 : start.q, 1) }].sort((x, y) => x.t - y.t) }
  putTrack(nullId, track)
  const total = b - a + 1
  const toTime = (t: number) => v.start + (t - v.srcIn) + 1e-6
  let pending: TrackSample[] = []
  let flushTimer: ReturnType<typeof setTimeout> | null = null
  let last: TrackSample | null = null
  const flush = () => {
    flushTimer = null
    if (!pending.length) return
    const add = pending
    pending = []
    track = { ...track, samples: merge(track.samples, add) }
    putTrack(nullId, track)
    const end = add[add.length - 1]
    playback.seek(toTime(end.t))
    useTracking.setState({ run: { nullId, frame: fileFrame(times, end.t) - a + 1, total } })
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
    track = { ...track, samples: track.samples.filter((s) => d > 0 ? s.t <= cur.t + 1e-3 : s.t >= cur.t - 1e-3) }
    putTrack(nullId, track)
    if (list.length < 2) return next(k)
    worker ??= new Worker(new URL('../workers/track.worker.ts', import.meta.url), { type: 'module' })
    const w = worker
    w.onmessage = (e: MessageEvent<TrackResponse>) => {
      const m = e.data
      if (m.id !== id) return
      if (m.type === 'frame') {
        last = { t: m.t, p: m.pts.map((p) => [p.x, p.y] as [number, number]), q: m.q }
        pending.push(last)
        flushTimer ??= setTimeout(flush, 80)
      } else if (m.type === 'done') {
        if (m.lost !== null) {
          // Где деталь потеряна: отметка без места, Null держит последнее
          const hold = last?.p ?? start.p
          pending.push({ t: m.lost, p: hold, q: 0 })
        }
        last = null
        next(k)
      } else {
        console.warn('Трекинг:', m.message)
        finish()
      }
    }
    const req: TrackRequest = { type: 'run', id, file, width: asset.width, height: asset.height, times: list, points: start.p.map((p, j) => ({ x: p[0], y: p[1], r: track.boxes[j].r, R: track.boxes[j].R })) }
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
  useTracking.setState({ run: { nullId, frame: cur.i - a + 1, total } })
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

/**
 * Рамка i на кадре под плейхедом встаёт в точку p (доли кадра файла): отсчёт этого кадра становится поставленным рукой.
 * Остальные рамки — где показаны сейчас. Дальше «Вперёд» или «Назад» считают от него.
 */
export function moveTrackBox(nullId: string, i: number, p: [number, number]) {
  const nul = trackClip(nullId)
  const v = nul && videoOf(nul.tracker)
  const asset = assetOf(v)
  const cur = v && asset && currentFrame(v, asset)
  if (!nul || !cur) return
  const shown = boxesAt(nul.tracker, cur.t)
  const pts = nul.tracker.boxes.map((_, j) => j === i ? p : shown?.p[j] ?? p)
  putTrack(nullId, { ...nul.tracker, samples: merge(nul.tracker.samples, [{ t: cur.t, p: pts, q: 2 }]) })
}

/** Размер рамки: r — что отслеживать, R — где искать (доли меньшей стороны файла). */
export function resizeTrackBox(nullId: string, i: number, size: { r?: number; R?: number }) {
  const nul = trackClip(nullId)
  if (!nul) return
  const boxes = nul.tracker.boxes.map((b, j) => {
    if (j !== i) return b
    const r = Math.min(0.25, Math.max(0.006, size.r ?? b.r))
    return { r, R: Math.min(0.5, Math.max(r * 1.2, size.R ?? b.R)) }
  })
  putTrack(nullId, { ...nul.tracker, boxes })
}

/**
 * «Масштаб и поворот»: вторая рамка правее первой на кадре под плейхедом. Посчитанное с одной рамкой не годится —
 * остаётся только этот кадр. Выключение убирает вторую рамку, трек положения сохраняется.
 */
export function setTrackScaleRotate(nullId: string, on: boolean) {
  const nul = trackClip(nullId)
  const v = nul && videoOf(nul.tracker)
  const asset = assetOf(v)
  if (!nul || !v || !asset || on === nul.tracker.boxes.length > 1) return
  batchHistory(() => {
    if (!on) {
      putTrack(nullId, { ...nul.tracker, boxes: nul.tracker.boxes.slice(0, 1), samples: nul.tracker.samples.map((s) => ({ ...s, p: s.p.slice(0, 1) })) })
      return
    }
    const cur = currentFrame(v, asset) ?? { t: nul.tracker.samples[0]?.t ?? 0 }
    const shown = boxesAt(nul.tracker, cur.t)?.p[0] ?? [0.5, 0.5]
    const dx = 0.22 * Math.min(asset.width, asset.height) / asset.width
    const second: [number, number] = [shown[0] + dx <= 0.95 ? shown[0] + dx : shown[0] - dx, shown[1]]
    putTrack(nullId, { ...nul.tracker, boxes: [nul.tracker.boxes[0], { ...nul.tracker.boxes[0] }], samples: [{ t: cur.t, p: [shown, second], q: 2 }] })
  })
}

/**
 * «Сбросить»: посчитанное убирается, рамка остаётся там, где показана на кадре под плейхедом, — ставь её на другую
 * деталь и считай заново. Прикреплённые слои на этом кадре не прыгают: Null стоит в той же точке. Один шаг отмены.
 */
export function resetTrack(nullId: string) {
  const nul = trackClip(nullId)
  const v = nul && videoOf(nul.tracker)
  const asset = assetOf(v)
  if (!nul || !v || !asset || useTracking.getState().run) return
  const cur = currentFrame(v, asset) ?? { t: nul.tracker.samples[0]?.t ?? 0 }
  const p = boxesAt(nul.tracker, cur.t)?.p ?? nul.tracker.boxes.map((): [number, number] => [0.5, 0.5])
  batchHistory(() => putTrack(nullId, { ...nul.tracker, samples: [{ t: cur.t, p, q: 2 }] }))
}

export function setTrackOptions(nullId: string, patch: Partial<Pick<NullTrack, 'pivot' | 'smooth'>>) {
  const nul = trackClip(nullId)
  if (nul) putTrack(nullId, { ...nul.tracker, ...patch })
}

/** Слои, которые можно прикрепить к треку: не само видео и не то, к чему трек привязан. */
export function attachCandidates(clips: Clip[], nullId: string) {
  const nul = clips.find((c) => c.id === nullId)
  return nul ? clips.filter((c) => c.id !== nullId && c.kind !== 'null' && c.kind !== 'focus' && c.kind !== 'adjust' && c.kind !== 'light' && c.id !== (nul as NullClip).tracker?.clipId && c.link !== nullId && canLink(clips, c, nul)) : []
}

/** «Прикрепить слой»: слой привязывается к треку без прыжка и дальше едет за деталью. Один шаг отмены. */
export function attachToTrack(nullId: string, ids: string[]): boolean {
  checkpoint()
  const done = setLink(ids, nullId)
  checkpoint()
  return done
}

/** Слои, прикреплённые к треку. */
export const attachedTo = (clips: Clip[], nullId: string) => clips.filter((c) => c.link === nullId)
