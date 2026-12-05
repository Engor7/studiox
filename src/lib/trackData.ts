/// Точки слежения видео (T1, переделка 2026-11-23): данные внутри видео, без слоёв и ключей. Здесь — чистые функции:
/// проверка при чтении, состояние кадров, сглаживание и место точки в любой момент файла. Слой с `follow` и
/// «Держать в кадре» спрашивают место точки у `trackAt` прямо при расчёте кадра.
import type { Follow, LinePin, Reframe, TrackSample, VideoTrack } from './types'

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Полуразмер рамки по умолчанию, доли меньшей стороны файла. */
export const TRACK_R = 0.05
/** Где искать — во столько раз шире рамки (и не меньше 0,12 меньшей стороны): тряска и быстрый ход остаются внутри. */
export const searchOf = (r: number) => Math.min(0.5, Math.max(r * 3, 0.12))

const reviveSample = (s: unknown): TrackSample | null =>
  obj(s) && fin(s.t) && fin(s.x) && fin(s.y) && fin(s.q) ? { t: s.t, x: s.x, y: s.y, a: fin(s.a) ? s.a : 1, b: fin(s.b) ? s.b : 0, q: s.q } : null

export function reviveTracks(raw: unknown): VideoTrack[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((t): VideoTrack[] => {
    if (!obj(t) || typeof t.id !== 'string' || !Array.isArray(t.samples)) return []
    const samples = t.samples.flatMap((s) => reviveSample(s) ?? []).sort((a, b) => a.t - b.t)
    if (!fin(t.w) || !fin(t.h) || t.w <= 0 || t.h <= 0) return []
    return [{ id: t.id, name: typeof t.name === 'string' ? t.name : 'Точка', r: fin(t.r) ? Math.min(0.25, Math.max(0.006, t.r)) : TRACK_R, w: t.w, h: t.h, samples, smooth: fin(t.smooth) ? Math.min(1, Math.max(0, t.smooth)) : 0 }]
  })
}

export const DEFAULT_REFRAME: Omit<Reframe, 'trackId'> = { hold: [0.5, 0.5], smooth: 0.5, zoom: 1, cover: true, horizontal: false }

export function reviveReframe(raw: unknown): Reframe | null {
  if (!obj(raw)) return null
  const hold = Array.isArray(raw.hold) && raw.hold.length === 2 && fin(raw.hold[0]) && fin(raw.hold[1]) ? [raw.hold[0], raw.hold[1]] as [number, number] : DEFAULT_REFRAME.hold
  return {
    trackId: typeof raw.trackId === 'string' ? raw.trackId : null,
    ...(Array.isArray(raw.sourceRange) && raw.sourceRange.length === 2 && raw.sourceRange.every(fin) && raw.sourceRange[0] >= 0 && raw.sourceRange[1] > raw.sourceRange[0]
      ? { sourceRange: [raw.sourceRange[0], raw.sourceRange[1]] as [number, number] } : {}),
    hold,
    smooth: fin(raw.smooth) ? Math.min(1, Math.max(0, raw.smooth)) : DEFAULT_REFRAME.smooth,
    zoom: fin(raw.zoom) ? Math.min(8, Math.max(0.1, raw.zoom)) : 1,
    cover: raw.cover !== false,
    horizontal: raw.horizontal === true,
  }
}

export function reviveFollow(raw: unknown): Follow | null {
  if (!obj(raw) || typeof raw.videoId !== 'string' || typeof raw.trackId !== 'string' || !fin(raw.at)) return null
  // До раздельных масштаба и поворота был один переключатель на оба
  const amt = (v: unknown) => fin(v) ? Math.min(3, Math.max(0, v)) : 1
  return { videoId: raw.videoId, trackId: raw.trackId, at: raw.at, scale: raw.scale === true, rotate: typeof raw.rotate === 'boolean' ? raw.rotate : raw.scale === true, scaleAmt: amt(raw.scaleAmt), rotateAmt: amt(raw.rotateAmt), distAmt: fin(raw.distAmt) ? Math.min(1, Math.max(0, raw.distAmt)) : 1 }
}

/** Привязки точек линии: по одной на точку, только существующие точки. */
export function reviveLinePins(raw: unknown, n: number): LinePin[] {
  if (!Array.isArray(raw)) return []
  const out: LinePin[] = []
  for (const p of raw) {
    if (!obj(p) || !Number.isInteger(p.point) || (p.point as number) < 0 || (p.point as number) >= n || typeof p.videoId !== 'string' || typeof p.trackId !== 'string' || !fin(p.at)) continue
    if (!out.some((q) => q.point === p.point)) out.push({ point: p.point as number, videoId: p.videoId, trackId: p.trackId, at: p.at })
  }
  return out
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
export function sampleAt(track: VideoTrack, t: number) {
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
 * где хорошего места нет (проход остановился, а дальше трек продолжили от исправленного кадра), или где точка потеряна.
 */
export function trackStatus(track: VideoTrack, times: ArrayLike<number>): FrameStatus[] {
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

/**
 * Место точки по хорошим отсчётам, сглаженное по отрезкам без пропусков. Кадры — сами отсчёты (у каждого время кадра
 * файла), поэтому файл здесь не нужен. Кэш — по объекту трека.
 */
const cache = new WeakMap<VideoTrack, { t: number[]; v: [number, number, number, number][] }>()
function smoothed(track: VideoTrack) {
  const hit = cache.get(track)
  if (hit) return hit
  const good = track.samples.filter((s) => s.q > 0)
  // Шаг кадра — самый частый промежуток; дальше полутора шагов — разрыв (точка потеряна, кадры не считались)
  const gaps = good.slice(1).map((s, i) => s.t - good[i].t).sort((a, b) => a - b)
  const dt = gaps.length ? gaps[gaps.length >> 2] : 1
  const out = { t: good.map((s) => s.t), v: [] as [number, number, number, number][] }
  const sigma = track.smooth * 4
  for (let a = 0; a < good.length;) {
    let b = a + 1
    while (b < good.length && good[b].t - good[b - 1].t < dt * 1.5) b++
    const run = good.slice(a, b)
    const col = (f: (s: TrackSample) => number) => smoothRun(run.map(f), sigma)
    const xs = col((s) => s.x), ys = col((s) => s.y), as = col((s) => s.a), bs = col((s) => s.b)
    run.forEach((_, k) => out.v.push([xs[k], ys[k], as[k], bs[k]]))
    a = b
  }
  cache.set(track, out)
  return out
}

/** Где точка в момент файла src: место (доли кадра файла), масштаб и поворот. Где не посчитано — держит ближайшее посчитанное. */
export function trackAt(track: VideoTrack, src: number): { x: number; y: number; a: number; b: number } | null {
  const sm = smoothed(track)
  if (!sm.t.length) {
    const s = track.samples[0]
    return s ? { x: s.x, y: s.y, a: s.a, b: s.b } : null
  }
  // Последний посчитанный кадр не позже src (как у плеера), до первого — первый
  let lo = 0, hi = sm.t.length - 1, k = 0
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (sm.t[mid] <= src + 0.002) { k = mid; lo = mid + 1 } else hi = mid - 1
  }
  const v = sm.v[k]
  return { x: v[0], y: v[1], a: v[2], b: v[3] }
}

/** Путь точки для холста: сглаженные места по времени; null — разрыв (точка потеряна). */
export function trackPath(track: VideoTrack): ({ t: number; x: number; y: number } | null)[] {
  const sm = smoothed(track), out: ({ t: number; x: number; y: number } | null)[] = []
  const gaps = sm.t.slice(1).map((t, i) => t - sm.t[i]).sort((a, b) => a - b)
  const dt = gaps.length ? gaps[gaps.length >> 2] : 1
  for (let k = 0; k < sm.t.length; k++) {
    if (k && sm.t[k] - sm.t[k - 1] >= dt * 1.5) out.push(null)
    out.push({ t: sm.t[k], x: sm.v[k][0], y: sm.v[k][1] })
  }
  return out
}

/** Место точки в единицах слоя видео (от середины) при кадре проекта size: видео вписано, как `baseSize`. */
export function trackLocal(track: VideoTrack, x: number, y: number, size: { width: number; height: number }): [number, number] {
  const k = Math.min(size.width / track.w, size.height / track.h)
  return [(x - 0.5) * track.w * k, (y - 0.5) * track.h * k]
}
