/// Трек → ключи Null (чистые функции, без стора). Null привязан к видео, поэтому положение — в единицах видеослоя от его
/// центра: видео потом двигают, уменьшают, поворачивают — Null остаётся на детали. Ключ на каждом кадре проекта берёт
/// кадр файла, который в этот момент показывает видео. Где деталь потеряна, ключей нет: Null держит последнее место.
import { newKeyId } from './anim'
import { LINEAR } from './ease'
import { baseSize } from './project'
import type { Asset, Clip, Key, NullClip, NullTrack, Project, TrackSample, Vec3, VideoClip } from './types'

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Проверка трека при открытии проекта: битое — без трека. */
export function reviveTrack(raw: unknown): NullTrack | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.clipId !== 'string' || !Array.isArray(r.boxes) || !Array.isArray(r.samples)) return null
  const boxes = r.boxes.filter((b): b is { r: number; R: number } => !!b && fin(b.r) && fin(b.R) && b.r > 0 && b.R >= b.r).slice(0, 2)
  if (!boxes.length) return null
  const samples = r.samples.filter((s): s is TrackSample => !!s && fin(s.t) && fin(s.q) && Array.isArray(s.p) && s.p.length === boxes.length
    && s.p.every((p: unknown) => Array.isArray(p) && p.length === 2 && fin(p[0]) && fin(p[1]))).sort((a, b) => a.t - b.t)
  return { clipId: r.clipId, boxes, samples, pivot: r.pivot === 'first' ? 'first' : 'mid', smooth: fin(r.smooth) ? Math.min(1, Math.max(0, r.smooth)) : 0 }
}

/** Номер кадра файла, который показан в момент файла src (как у плеера: последний кадр не позже src). */
export function fileFrame(times: ArrayLike<number>, src: number) {
  let lo = 0, hi = times.length - 1
  if (hi < 0) return -1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (times[mid] <= src + 0.002) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** Отсчёт трека на кадре файла с временем t. */
export const sampleAt = (track: NullTrack, t: number) => {
  let lo = 0, hi = track.samples.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1, d = track.samples[mid].t - t
    if (Math.abs(d) < 1e-3) return track.samples[mid]
    if (d < 0) lo = mid + 1
    else hi = mid - 1
  }
  return null
}

export type FrameStatus = 'good' | 'lost' | 'none'

/**
 * Состояние каждого кадра файла: посчитан, потерян или не считался. Потерян — кадр между первым и последним отсчётом,
 * где хорошего места нет (проход остановился, а дальше трек продолжили от исправленного кадра), или где деталь потеряна.
 */
export function trackStatus(track: NullTrack, times: ArrayLike<number>): FrameStatus[] {
  const out: FrameStatus[] = Array.from({ length: times.length }, () => 'none')
  const s = track.samples
  if (!s.length) return out
  const first = fileFrame(times, s[0].t), last = fileFrame(times, s[s.length - 1].t)
  for (let i = Math.max(0, first); i <= last; i++) out[i] = 'lost'
  for (const x of s) {
    const i = fileFrame(times, x.t)
    if (i >= 0 && Math.abs(times[i] - x.t) < 1e-3) out[i] = x.q > 0 ? 'good' : 'lost'
  }
  return out
}

/**
 * Сглаживание отрезков подряд идущих хороших кадров: локальная парабола с весами Гаусса, симметрично —
 * дрожь уходит, а разгон и торможение остаются, и нет отставания (нет фильтра «из прошлого»).
 */
function smoothRun(v: number[], sigma: number): number[] {
  if (sigma < 0.05 || v.length < 3) return v
  const R = Math.ceil(sigma * 3)
  return v.map((_, i) => {
    // Σ w·x^k (k = 0..4) и Σ w·x^k·v (k = 0..2); значение параболы в x = 0
    const m = [0, 0, 0, 0, 0], b = [0, 0, 0]
    for (let j = Math.max(0, i - R); j <= Math.min(v.length - 1, i + R); j++) {
      const x = j - i, w = Math.exp(-(x * x) / (2 * sigma * sigma))
      let p = w
      for (let k = 0; k < 5; k++) { m[k] += p; if (k < 3) b[k] += p * v[j]; p *= x }
    }
    const det3 = (a: number[]) => a[0] * (a[4] * a[8] - a[5] * a[7]) - a[1] * (a[3] * a[8] - a[5] * a[6]) + a[2] * (a[3] * a[7] - a[4] * a[6])
    const M = [m[0], m[1], m[2], m[1], m[2], m[3], m[2], m[3], m[4]]
    const d = det3(M)
    if (Math.abs(d) < 1e-9) return v[i]
    return det3([b[0], m[1], m[2], b[1], m[2], m[3], b[2], m[3], m[4]]) / d
  })
}

/** Хорошие отсчёты по номерам кадров файла, сглаженные по отрезкам без пропусков. */
function smoothed(track: NullTrack, times: ArrayLike<number>): Map<number, [number, number][]> {
  const good: { i: number; p: [number, number][] }[] = []
  for (const s of track.samples) {
    if (s.q <= 0) continue
    const i = fileFrame(times, s.t)
    if (i >= 0 && Math.abs(times[i] - s.t) < 1e-3) good.push({ i, p: s.p })
  }
  const out = new Map<number, [number, number][]>()
  const sigma = track.smooth * 4
  for (let a = 0; a < good.length;) {
    let b = a + 1
    while (b < good.length && good[b].i === good[b - 1].i + 1) b++
    const run = good.slice(a, b)
    const n = track.boxes.length
    const cols = Array.from({ length: n * 2 }, (_, c) => smoothRun(run.map((g) => g.p[c >> 1][c & 1]), sigma))
    run.forEach((g, k) => out.set(g.i, Array.from({ length: n }, (_, j) => [cols[2 * j][k], cols[2 * j + 1][k]] as [number, number])))
    a = b
  }
  return out
}

/** Положение (единицы видеослоя от центра), масштаб и поворот по двум рамкам относительно опорного вектора. */
export function trackValue(track: NullTrack, p: [number, number][], ref: [number, number][] | null, size: { w: number; h: number }) {
  const at = (q: [number, number]): [number, number] => [(q[0] - 0.5) * size.w, (q[1] - 0.5) * size.h]
  const a = at(p[0])
  if (p.length < 2 || !ref) return { position: [a[0], a[1], 0] as Vec3, scale: 1, angle: 0 }
  const b = at(p[1]), ra = at(ref[0]), rb = at(ref[1])
  const v = [b[0] - a[0], b[1] - a[1]], rv = [rb[0] - ra[0], rb[1] - ra[1]]
  const pos = track.pivot === 'first' ? a : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  return {
    position: [pos[0], pos[1], 0] as Vec3,
    scale: Math.hypot(v[0], v[1]) / Math.max(1e-9, Math.hypot(rv[0], rv[1])),
    angle: (Math.atan2(v[1], v[0]) - Math.atan2(rv[1], rv[0])) * 180 / Math.PI,
  }
}

/**
 * Ключи Null по треку на каждом кадре проекта, где видео показывает посчитанный кадр. Перед пропуском ключ «удержание».
 * Масштаб 100% и поворот 0° — на первом поставленном рукой кадре. Возвращает новый Null; видео нет — тот же.
 */
export function withTrackKeys(nul: NullClip, clips: Clip[], project: Project, assets: Record<string, Asset>): NullClip {
  const track = nul.tracker
  const video = track && clips.find((c): c is VideoClip => c.id === track.clipId && c.kind === 'video')
  const asset = video && assets[video.assetId]
  if (!track || !video || !asset || asset.kind !== 'video') return nul
  const fps = project.fps || 30
  const times = asset.frameTimes
  const size = baseSize(asset, project)
  const places = smoothed(track, times)
  const manual = track.samples.find((s) => s.q >= 2) ?? track.samples.find((s) => s.q > 0)
  const ref = manual && track.boxes.length > 1 ? manual.p : null
  const pos: Key<Vec3>[] = [], scale: Key<Vec3>[] = [], rot: Key<Vec3>[] = []
  const frames = Math.max(1, Math.round(nul.duration * fps))
  let angle0: number | null = null
  for (let f = nul.animIn; f < nul.animIn + frames; f++) {
    const t = nul.start + (f - nul.animIn) / fps + 1e-6
    const i = fileFrame(times, video.srcIn + (t - video.start))
    const p = i >= 0 ? places.get(i) : undefined
    if (!p) continue
    const v = trackValue(track, p, ref, size)
    // Поворот без скачка через ±180°
    let a = v.angle
    if (angle0 !== null) a += 360 * Math.round((angle0 - a) / 360)
    angle0 = a
    // Ключ перед пропуском держит значение до следующего посчитанного кадра
    const gap = pos.length && f !== pos[pos.length - 1].f + 1
    if (gap) for (const list of [pos, scale, rot]) if (list.length) list[list.length - 1] = { ...list[list.length - 1], ease: { kind: 'hold' } }
    pos.push({ id: newKeyId(), f, v: v.position, ease: LINEAR })
    if (ref) {
      scale.push({ id: newKeyId(), f, v: [v.scale, v.scale, 1], ease: LINEAR })
      rot.push({ id: newKeyId(), f, v: [0, 0, a], ease: LINEAR })
    }
  }
  const props = { ...nul.props }
  const put = (path: string, keys: Key<Vec3>[], rest: Vec3) => {
    props[path] = { ...props[path], v: keys.length ? keys[0].v : (props[path]?.v as Vec3 ?? rest), keys }
  }
  // Пока ничего не посчитано, Null стоит на рамке
  if (!pos.length && track.samples.length) put('position', [], trackValue(track, track.samples[0].p, null, size).position)
  else put('position', pos, [0, 0, 0])
  put('scale', scale, [1, 1, 1])
  put('rotation', rot, [0, 0, 0])
  return { ...nul, props }
}

/** Пересобрать ключи у всех Null с треком (после смены частоты проекта). */
export const retimeTracks = (clips: Clip[], project: Project, assets: Record<string, Asset>) =>
  clips.map((c) => c.kind === 'null' && c.tracker ? withTrackKeys(c, clips, project, assets) : c)
