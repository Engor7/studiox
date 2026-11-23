/// Стабилизация видео (T3) — поправка внутри слоя, без ключей. Путь камеры P_j (мир → кадр j) накапливается из
/// движения кадров анализа. «Плавно» — путь сглажен `cameraPath` (симметрично, без запаздывания, медленное движение
/// остаётся), «Штатив» — путь стоит на опорном кадре. Поправка S_j = Q_j·P_j⁻¹, затем увеличение Z — одно на слой,
/// наименьшее, при котором край кадра файла не заходит внутрь прямоугольника слоя. В трансформ слоя Z·S_j входит
/// последней матрицей (`evalTransform`), поэтому свои позиция, масштаб и поворот видео остаются как есть, а экспорт,
/// смаз, привязанные треки и «Камера за объектом» видят уже ровный кадр.
import { cameraPath } from './cameraPath'
import type { VideoClip, VideoMotion, VideoStab } from './types'

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export const DEFAULT_STAB: Omit<VideoStab, 'ref'> = { mode: 'smooth', smooth: 0.5, rotate: true, edges: false }

/** Тряска «сильная», если для кадра без краёв нужно больше этого увеличения. */
export const STRONG_ZOOM = 1.25
/** Увеличение не больше: дальше видео превращается в кашу, лучше края. */
const MAX_ZOOM = 3

export function reviveStab(raw: unknown): VideoStab | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  return {
    mode: r.mode === 'tripod' ? 'tripod' : 'smooth',
    smooth: fin(r.smooth) ? Math.min(1, Math.max(0, r.smooth)) : DEFAULT_STAB.smooth,
    rotate: r.rotate !== false,
    edges: r.edges === true,
    ref: fin(r.ref) ? r.ref : 0,
  }
}

export function reviveMotion(raw: unknown): VideoMotion | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (!fin(r.w) || !fin(r.h) || r.w <= 0 || r.h <= 0) return null
  if (!Array.isArray(r.t) || !Array.isArray(r.m) || !r.t.length || r.m.length !== r.t.length * 4) return null
  if (!r.t.every(fin) || !r.m.every(fin)) return null
  for (let i = 1; i < r.t.length; i++) if (r.t[i] <= r.t[i - 1]) return null
  return { w: r.w, h: r.h, t: r.t, m: r.m }
}

/** Плавность → время реакции пути в кадрах файла: 50% — около 7 кадров при 30 к/с, 100% — 20 (2/3 с). */
export const stabFrames = (smooth: number, fps: number) => 20 * smooth ** 1.5 * fps / 30

/** Номер кадра анализа, показанного в момент файла src (последний не позже src). */
export function motionFrame(t: ArrayLike<number>, src: number) {
  let lo = 0, hi = t.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (t[mid] <= src + 0.002) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** Аффинное 2D: x' = a·x + c·y + e, y' = b·x + d·y + f. */
type Aff = [number, number, number, number, number, number]
const mul = (A: Aff, B: Aff): Aff => [
  A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1],
  A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3],
  A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5],
]
const inv = (A: Aff): Aff => {
  const det = A[0] * A[3] - A[1] * A[2] || 1e-12
  const a = A[3] / det, b = -A[1] / det, c = -A[2] / det, d = A[0] / det
  return [a, b, c, d, -(a * A[4] + c * A[5]), -(b * A[4] + d * A[5])]
}
const apply = (A: Aff, x: number, y: number): [number, number] => [A[0] * x + A[2] * y + A[4], A[1] * x + A[3] * y + A[5]]
const sim = (th: number, ls: number, tx: number, ty: number): Aff => {
  const s = Math.exp(ls), c = Math.cos(th) * s, n = Math.sin(th) * s
  return [c, n, -n, c, tx, ty]
}

/** Путь камеры по кадрам анализа: P_j — подобие «мир (кадр 0) → кадр j» параметрами (поворот, лог. масштаб, сдвиг). */
export function cameraTrail(motion: VideoMotion) {
  const n = motion.t.length
  const th = new Float64Array(n), ls = new Float64Array(n), tx = new Float64Array(n), ty = new Float64Array(n)
  for (let j = 1; j < n; j++) {
    const [dx, dy, dt, ds] = motion.m.slice(4 * j, 4 * j + 4)
    const s = Math.exp(ds), c = Math.cos(dt) * s, sn = Math.sin(dt) * s
    // P_j = H_j·P_{j−1}: поворот и масштаб складываются, сдвиг — через H_j
    th[j] = th[j - 1] + dt
    ls[j] = ls[j - 1] + ds
    tx[j] = c * tx[j - 1] - sn * ty[j - 1] + dx
    ty[j] = sn * tx[j - 1] + c * ty[j - 1] + dy
  }
  return { th, ls, tx, ty }
}

/** Поправка S_j каждого кадра анализа в долях меньшей стороны файла от середины кадра. */
function corrections(motion: VideoMotion, stab: VideoStab): Aff[] {
  const P = cameraTrail(motion)
  const n = motion.t.length
  const fileFps = n > 1 ? (n - 1) / Math.max(1e-6, motion.t[n - 1] - motion.t[0]) : 30
  let Q: { th: ArrayLike<number>; ls: ArrayLike<number>; tx: ArrayLike<number>; ty: ArrayLike<number> }
  if (stab.mode === 'tripod') {
    const r = motionFrame(motion.t, stab.ref)
    const fill = (v: Float64Array) => new Float64Array(n).fill(v[r])
    Q = { th: fill(P.th), ls: fill(P.ls), tx: fill(P.tx), ty: fill(P.ty) }
  } else {
    const frames = stabFrames(stab.smooth, fileFps), weight = new Float64Array(n).fill(1)
    const path = (v: Float64Array) => cameraPath({ target: v, weight, frames })
    Q = { th: path(P.th), ls: path(P.ls), tx: path(P.tx), ty: path(P.ty) }
  }
  const out: Aff[] = []
  for (let j = 0; j < n; j++) {
    // Без «Поворота» путь поворачивается как снято: поворот не гасится
    const qth = stab.rotate ? Q.th[j] : P.th[j]
    out.push(mul(sim(qth, Q.ls[j], Q.tx[j], Q.ty[j]), inv(sim(P.th[j], P.ls[j], P.tx[j], P.ty[j]))))
  }
  return out
}

export interface StabFit {
  /** Z·S_j на каждом кадре анализа, в долях меньшей стороны файла */
  A: Aff[]
  /** Применённое увеличение и нужное, чтобы краёв не было */
  zoom: number
  need: number
  /** Сила поправки на каждом кадре, 0..1 от наибольшей: для полосы на таймлайне */
  power: Float32Array
}

/** Поправки и увеличение: считаются один раз на анализ и настройки. */
const cache = new WeakMap<VideoMotion, Map<string, StabFit>>()
export function stabFit(motion: VideoMotion, stab: VideoStab): StabFit {
  let byStab = cache.get(motion)
  if (!byStab) cache.set(motion, byStab = new Map())
  const key = `${stab.mode}|${stab.smooth}|${stab.rotate}|${stab.edges}|${stab.mode === 'tripod' ? stab.ref : ''}`
  const hit = byStab.get(key)
  if (hit) return hit
  const S = corrections(motion, stab)
  const short = Math.min(motion.w, motion.h)
  // Прямоугольник кадра в долях меньшей стороны, с запасом в пиксель: на краю выборка не цепляет пустоту
  const hw = motion.w / short / 2 - 1 / short, hh = motion.h / short / 2 - 1 / short
  let need = 1
  const shift = new Float64Array(S.length)
  for (let j = 0; j < S.length; j++) {
    // Точка x слоя показывает кадр файла в S⁻¹(x/z): она обязана лежать внутри кадра. Самое строгое — углы
    const Si = inv(S[j]), o = apply(Si, 0, 0)
    let u = 1
    for (const [x, y] of [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]]) {
      const B = [Si[0] * x + Si[2] * y, Si[1] * x + Si[3] * y]
      for (const [a, b, lim] of [[o[0], B[0], hw], [o[1], B[1], hh]]) {
        if (Math.abs(a) >= lim) { u = 0; continue }
        if (b > 1e-12) u = Math.min(u, (lim - a) / b)
        else if (b < -1e-12) u = Math.min(u, (-lim - a) / b)
      }
      const q = apply(S[j], x, y)
      shift[j] = Math.max(shift[j], Math.hypot(q[0] - x, q[1] - y))
    }
    need = Math.max(need, u > 1 / MAX_ZOOM ? 1 / u : MAX_ZOOM)
  }
  const zoom = stab.edges ? 1 + (need - 1) / 2 : need
  // Для полосы — огибающая (σ 4 кадра): видно, где тряска была сильной, без пилы от кадра к кадру
  const env = shift.map((_, j) => {
    let sum = 0, ws = 0
    for (let k = Math.max(0, j - 12); k <= Math.min(shift.length - 1, j + 12); k++) {
      const w = Math.exp(-((k - j) ** 2) / 32)
      sum += w * shift[k]; ws += w
    }
    return sum / ws
  })
  const top = Math.max(1e-9, ...env)
  const fit: StabFit = {
    A: S.map((s) => [s[0] * zoom, s[1] * zoom, s[2] * zoom, s[3] * zoom, s[4] * zoom, s[5] * zoom]),
    zoom, need,
    power: Float32Array.from(env, (v) => v / top),
  }
  byStab.set(key, fit)
  return fit
}

/**
 * Матрица стабилизации слоя в момент t (столбцами, 4×4) в единицах слоя: видео вписано в кадр проекта size,
 * поэтому доля меньшей стороны файла = меньшая сторона вписанного прямоугольника. null — стабилизации нет.
 */
export function stabMat4(c: VideoClip, t: number, size: { width: number; height: number }): number[] | null {
  const m = c.motion, stab = c.stab
  if (!m || !stab) return null
  const fit = stabFit(m, stab)
  const A = fit.A[motionFrame(m.t, c.srcIn + (t - c.start))]
  const L = Math.min(m.w, m.h) * Math.min(size.width / m.w, size.height / m.h)
  return [A[0], A[1], 0, 0, A[2], A[3], 0, 0, 0, 0, 1, 0, A[4] * L, A[5] * L, 0, 1]
}
