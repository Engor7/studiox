/// «Следовать за точкой» и «Держать в кадре» (T1/T2, переделка 2026-11-23) — поправки в цепочке трансформа, без слоёв
/// и ключей. Точка слежения живёт в видео (`VideoClip.tracks`), её место в момент t — `trackAt`.
///
/// Следовать: мир слоя = F(t)·(его родители)·(он сам), F(t) = T(P(t))·M·T(−P(at)): P — точка в мире, M — её масштаб
/// и поворот от момента привязки (L(t)·L(at)⁻¹), из них берётся то, что слой повторяет. В момент привязки F = 1.
/// «Отлёт от точки» d < 1: слой растёт вокруг своей опорной точки A, а его отступ от точки — лишь в k^d раз:
/// F = T(P(t) + R·k^d·(A − P(at)))·(k·R)·T(−A). При d = 1 это та же F.
/// Держать в кадре: мир видео = (родители)·R(t)·(видео), R(t) = сдвиг c(t) и увеличение z(t) — путь камеры T2
/// (`cameraPath`): точка стоит в «Где держать», плавно, без запаздывания, кадр не выезжает за край видео.
import { cameraPath } from './cameraPath'
import { clipTime, srcEnd, srcTime } from './project'
import { partAt, partOfSrc, trackParts } from './sameFile'
import { trackAt, trackLocal } from './trackData'
import { evalTransform, invMat4, mulMat4, parentMat4, worldMat4, type Mat4 } from './transform'
import type { Clip, Follow, Reframe, VideoClip, VideoTrack } from './types'

type Size = { width: number; height: number }

/**
 * Точка слежения: видео и трек. videoId — видео или составной клип (точка общая у его частей одного файла);
 * parts — части по времени, video — первая.
 */
export function followTarget(clips: Clip[], f: Pick<Follow, 'videoId' | 'trackId'>) {
  const parts = trackParts(clips, f.videoId, f.trackId)
  const track = parts[0]?.tracks.find((t) => t.id === f.trackId)
  return track ? { video: parts[0], parts, track } : null
}

/** Слой не может следовать за видео, которое само (через цепочку) едет за ним. */
let depth = 0

/**
 * Точка в мире в момент t: место и линейная часть (столбцами a, b, c, d). Видео — часть, что в кадре в момент t;
 * src — момент файла (по умолчанию тот, что эта часть показывает в t).
 */
function trackWorld(clips: Clip[], parts: VideoClip[], track: VideoTrack, t: number, fps: number, size: Size, src?: number) {
  const video = partAt(parts, t)
  const s = trackAt(track, src ?? srcTime(video, t))
  if (!s) return null
  const m = worldMat4(clips, video, t, fps, size)
  const [lx, ly] = trackLocal(track, s.x, s.y, size)
  // Масштаб и поворот точки (a, b) в осях кадра файла → в мир через линейную часть матрицы видео
  return {
    x: m[0] * lx + m[4] * ly + m[12], y: m[1] * lx + m[5] * ly + m[13],
    L: [m[0] * s.a + m[4] * s.b, m[1] * s.a + m[5] * s.b, -m[0] * s.b + m[4] * s.a, -m[1] * s.b + m[5] * s.a],
  }
}

/** Сдвиг точки в мире от момента `at` (секунды файла) до t; null — точки нет. Точки линии едут на него (`linePins`). */
export function trackShift(clips: Clip[], f: Pick<Follow, 'videoId' | 'trackId' | 'at'>, t: number, fps: number, size: Size): [number, number] | null {
  const target = followTarget(clips, f)
  if (!target || depth > 4) return null
  depth++
  try {
    const { parts, track } = target
    const now = trackWorld(clips, parts, track, t, fps, size)
    const ref = refWorld(clips, parts, track, f.at, fps, size)
    return now && ref ? [now.x - ref.x, now.y - ref.y] : null
  } finally {
    depth--
  }
}

/** Точка в момент привязки at (секунды файла): в той части, что показывает этот момент. */
function refWorld(clips: Clip[], parts: VideoClip[], track: VideoTrack, at: number, fps: number, size: Size) {
  const p = partOfSrc(parts, at)
  return trackWorld(clips, [p], track, clipTime(p, at) + 1e-6, fps, size, at)
}

const affine = (a: number, b: number, c: number, d: number, e: number, f: number): Mat4 => [a, b, 0, 0, c, d, 0, 0, 0, 0, 1, 0, e, f, 0, 1]

/** Поправка «Следовать за точкой» в момент t (мировая, слева от родителей слоя). null — не следует или точки нет. */
export function followMat4(clips: Clip[], c: Clip, t: number, fps: number, size: Size, parent?: Mat4): Mat4 | null {
  const f = c.follow
  if (!f || depth > 4) return null
  const target = followTarget(clips, f)
  if (!target || c.id === f.videoId || target.parts.some((p) => p.id === c.id)) return null
  depth++
  try {
    const { parts, track } = target
    const now = trackWorld(clips, parts, track, t, fps, size)
    const ref = refWorld(clips, parts, track, f.at, fps, size)
    if (!now || !ref) return null
    let [a, b, cc, d] = [1, 0, 0, 1]
    if (f.scale || f.rotate) {
      // L(t)·L(at)⁻¹ — подобие: масштаб k и поворот θ; берём только то, что слой повторяет
      const [p, q, r, s] = ref.L, det = p * s - q * r || 1e-12
      const ip = s / det, iq = -q / det, ir = -r / det, is = p / det
      const [A, B, C, D] = now.L
      const m0 = A * ip + C * iq, m1 = B * ip + D * iq, m2 = A * ir + C * is, m3 = B * ir + D * is
      // Сила: масштаб — степень (во сколько раз изменился, столько раз в степени силы), поворот — множитель угла
      const k = f.scale ? Math.max(1e-12, Math.abs(m0 * m3 - m1 * m2)) ** (0.5 * f.scaleAmt) : 1
      const th = f.rotate ? Math.atan2(m1 - m2, m0 + m3) * f.rotateAmt : 0
      a = k * Math.cos(th); b = k * Math.sin(th); cc = -b; d = a
      if (f.scale && f.distAmt < 1 && parent && k !== 1) {
        // Опорная точка слоя в мире до поправки: её отступ от точки растёт слабее, сам слой — в полную силу
        const p = evalTransform(c, t, fps, size, parent, clips).position
        const ax = parent[0] * p[0] + parent[4] * p[1] + parent[8] * p[2] + parent[12], ay = parent[1] * p[0] + parent[5] * p[1] + parent[9] * p[2] + parent[13]
        const ko = k ** f.distAmt / k
        const ox = (a * (ax - ref.x) + cc * (ay - ref.y)) * ko, oy = (b * (ax - ref.x) + d * (ay - ref.y)) * ko
        const nx = now.x + ox, ny = now.y + oy
        return affine(a, b, cc, d, nx - (a * ax + cc * ay), ny - (b * ax + d * ay))
      }
    }
    return affine(a, b, cc, d, now.x - (a * ref.x + cc * ref.y), now.y - (b * ref.x + d * ref.y))
  } finally {
    depth--
  }
}

// ---------------- «Держать в кадре» ----------------

/** Время реакции в кадрах при плавности s: 100% — около 0,4 с. */
export const reactionFrames = (smooth: number, fps: number) => smooth * 12 * fps / 30

/** Зона вокруг «Где держать», за которую точка не уходит при плавной камере: доля ширины и высоты кадра. */
const ZONE = 0.1

/** Сглаженный ряд (Гаусс σ кадров) по известным значениям: опора зоны, чтобы пределы не повторяли дрожь трека. */
function soften(v: Float64Array, known: Uint8Array, sigma: number) {
  const n = v.length, out = new Float64Array(v), R = Math.ceil(sigma * 3)
  for (let i = 0; i < n; i++) {
    if (!known[i]) continue
    let s = 0, ws = 0
    for (let j = Math.max(0, i - R); j <= Math.min(n - 1, i + R); j++) {
      if (!known[j]) continue
      const w = Math.exp(-((j - i) ** 2) / (2 * sigma * sigma))
      s += w * v[j]; ws += w
    }
    out[i] = s / ws
  }
  return out
}

/** Что «Держать в кадре» знает о каждом кадре слоя: точка и рамка видео без поправки (пиксели проекта). */
export interface ReframeFrames {
  qx: Float64Array; qy: Float64Array; known: Uint8Array
  L: Float64Array; R: Float64Array; T: Float64Array; B: Float64Array
}

export function reframeFrames(video: VideoClip, rf: Reframe, clips: Clip[], fps: number, size: Size): ReframeFrames {
  const n = Math.max(1, Math.round(video.duration * fps))
  const track = rf.trackId ? video.tracks.find((t) => t.id === rf.trackId) : undefined
  const out: ReframeFrames = { qx: new Float64Array(n), qy: new Float64Array(n), known: new Uint8Array(n), L: new Float64Array(n), R: new Float64Array(n), T: new Float64Array(n), B: new Float64Array(n) }
  const good = track ? track.samples.filter((s) => s.q > 0) : []
  // Шаг кадра файла — самый частый промежуток между отсчётами
  const gaps = good.slice(1).map((s, i) => s.t - good[i].t).sort((a, b) => a - b)
  const step = gaps.length ? gaps[gaps.length >> 2] : 1 / fps
  // Размер кадра файла знает любая точка видео; без точек — кадр проекта (вписанное видео не больше него)
  const dims = track ?? video.tracks[0]
  const bare = { ...video, reframe: null }
  const k0 = dims ? Math.min(size.width / dims.w, size.height / dims.h) : 1
  const [w2, h2] = dims ? [dims.w * k0 / 2, dims.h * k0 / 2] : [size.width / 2, size.height / 2]
  for (let k = 0; k < n; k++) {
    const t = video.start + k / fps + 1e-6
    const m = worldMat4(clips, bare, t, fps, size)
    const xs: number[] = [], ys: number[] = []
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { xs.push(m[0] * sx * w2 + m[4] * sy * h2 + m[12]); ys.push(m[1] * sx * w2 + m[5] * sy * h2 + m[13]) }
    out.L[k] = Math.min(...xs); out.R[k] = Math.max(...xs); out.T[k] = Math.min(...ys); out.B[k] = Math.max(...ys)
    let lx = 0, ly = 0
    if (track) {
      const src = srcTime(video, t)
      // Точка «известна», если посчитан кадр файла, который сейчас показан: последний хороший отсчёт не дальше шага
      // кадра файла (через потерю старое место не держим)
      const near = good.some((s) => s.t <= src + 0.002 && src - s.t < step - 0.002)
      const p = near ? trackAt(track, src) : null
      if (p) { [lx, ly] = trackLocal(track, p.x, p.y, size); out.known[k] = 1 }
    } else out.known[k] = 1
    out.qx[k] = m[0] * lx + m[4] * ly + m[12]
    out.qy[k] = m[1] * lx + m[5] * ly + m[13]
  }
  return out
}

/** Увеличение на кадре: «Приблизить», а с «Без пустых краёв» — от масштаба, при котором видео заполняет кадр. */
const zoomAt = (rf: Reframe, d: ReframeFrames, k: number, W: number, H: number) =>
  rf.zoom * (rf.cover ? Math.max(1, W / Math.max(1e-6, d.R[k] - d.L[k]), H / Math.max(1e-6, d.B[k] - d.T[k])) : 1)

function axisPath(rf: Reframe, d: ReframeFrames, zoom: Float64Array, axis: 0 | 1, size: number, fps: number, follow: boolean) {
  const n = zoom.length
  const h = rf.hold[axis] * size
  const q = axis ? d.qy : d.qx, lo0 = axis ? d.T : d.L, hi0 = axis ? d.B : d.R
  const target = new Float64Array(n), weight = new Float64Array(n), lo = new Float64Array(n), hi = new Float64Array(n)
  // Без слежения по оси (только по горизонтали) середина видео — в «Где держать»
  const known = follow ? d.known : new Uint8Array(n).fill(1)
  const src = follow ? q : Float64Array.from({ length: n }, (_, k) => (lo0[k] + hi0[k]) / 2)
  const frames = follow ? reactionFrames(rf.smooth, fps) : 0
  const soft = frames > 0 ? soften(src, known, 1.5) : src
  for (let k = 0; k < n; k++) {
    const z = zoom[k]
    target[k] = h - z * src[k]
    weight[k] = known[k] ? 1 : 0
    lo[k] = -Infinity; hi[k] = Infinity
    if (frames > 0 && known[k]) {
      const c = h - z * soft[k], band = ZONE * size
      lo[k] = c - band; hi[k] = c + band
    }
    if (rf.cover) {
      // Край видео не заходит внутрь кадра: c + z·lo0 ≤ 0 и c + z·hi0 ≥ size. Край важнее зоны
      const a = size - z * hi0[k], b = -z * lo0[k]
      if (a <= b) {
        lo[k] = Math.max(lo[k], a); hi[k] = Math.min(hi[k], b)
        if (lo[k] > hi[k]) { const v = lo[k] > b ? b : a; lo[k] = v; hi[k] = v }
      } else { lo[k] = hi[k] = (a + b) / 2 }
    }
  }
  return cameraPath({ target, weight, lo, hi, frames })
}

/** Путь «Держать в кадре» на каждом кадре слоя. Кэш — по объекту видео, проекту и частоте. */
const solved = new WeakMap<VideoClip, { key: string; clips: Clip[]; sourceStart: number; x: Float64Array; y: Float64Array; zoom: Float64Array }>()
export function reframeSolve(video: VideoClip, clips: Clip[], fps: number, size: Size) {
  const rf = video.reframe
  if (!rf) return null
  const key = `${fps}|${size.width}|${size.height}`
  const hit = solved.get(video)
  if (hit?.key === key && hit.clips === clips) return hit
  const sourceStart = Math.min(video.srcIn, rf.sourceRange?.[0] ?? video.srcIn)
  const sourceEnd = Math.max(srcEnd(video), rf.sourceRange?.[1] ?? srcEnd(video))
  const offset = (video.srcIn - sourceStart) / video.speed
  const whole: VideoClip = { ...video, start: video.start - offset, srcIn: sourceStart, duration: (sourceEnd - sourceStart) / video.speed, animIn: video.animIn - Math.round(offset * fps) }
  const d = reframeFrames(whole, rf, clips, fps, size)
  const n = d.qx.length
  const zoom = Float64Array.from({ length: n }, (_, k) => zoomAt(rf, d, k, size.width, size.height))
  const out = { key, clips, sourceStart, zoom, x: axisPath(rf, d, zoom, 0, size.width, fps, true), y: axisPath(rf, d, zoom, 1, size.height, fps, !rf.horizontal) }
  solved.set(video, out)
  return out
}

/** Поправка «Держать в кадре» в момент t (между родителями видео и им самим). */
export function reframeMat4(clips: Clip[], video: VideoClip, t: number, fps: number, size: Size): Mat4 | null {
  const s = reframeSolve(video, clips, fps, size)
  if (!s) return null
  const k = Math.max(0, Math.min(s.x.length - 1, Math.floor(((video.srcIn - s.sourceStart) / video.speed + t - video.start) * fps + 1e-6)))
  const z = s.zoom[k]
  const parent = parentMat4(clips, { ...video, reframe: null }, t, fps, size)
  const inv = invMat4(parent)
  return inv ? mulMat4(inv, mulMat4(affine(z, 0, 0, z, s.x[k], s.y[k]), parent)) : null
}

