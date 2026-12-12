/// Пути карусели в её единицах: точка по длине пути s и рамка карточки в ней.
/// T — вдоль пути (ширина карточки), B — поперёк, «вниз» карточки, N = T×B — от зрителя у неповёрнутой.
/// Главное место — s = 0: середина у незамкнутых путей, ближняя к зрителю точка у кольца.
import type { CarouselForm, Vec3 } from '../types'

export interface PathPoint { p: Vec3; T: Vec3; B: Vec3; N: Vec3 }
export interface CarPath {
  /** Относительная высота ленты в точке пути. */
  heightAt?: (s: number) => number
  /** Длина замкнутого пути; у незамкнутых — Infinity */
  length: number
  closed: boolean
  at(s: number): PathPoint
  /** Половина длины по пути, которую занимает жёсткая карточка ширины w, посаженная по касательной */
  half(w: number): number
}

export interface PathParams { dir: number; radius: number; rise: number; amp: number; waveLen: number; twists?: number; span?: number; coverage?: number; taper?: number }

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const point = (p: Vec3, T: Vec3, B: Vec3): PathPoint => ({ p, T, B, N: cross(T, B) })

function line(dir: number): CarPath {
  const a = dir * Math.PI / 180, T: Vec3 = [Math.cos(a), Math.sin(a), 0], B: Vec3 = [-T[1], T[0], 0]
  return { length: Infinity, closed: false, at: s => point([T[0] * s, T[1] * s, 0], T, B), half: w => w / 2 }
}

/** Плоская окружность в кадре. Дуга висит под главной точкой (∩), круг — вокруг центра карусели. */
function round(R: number, closed: boolean): CarPath {
  const oy = closed ? -R : 0
  return {
    length: closed ? 2 * Math.PI * R : Infinity, closed,
    at: s => {
      const a = s / R, c = Math.cos(a), n = Math.sin(a)
      return point([R * n, oy + R - R * c, 0], [c, n, 0], [-n, c, 0])
    },
    // Край жёсткой карточки по касательной проецируется на окружность под углом atan(w/2R)
    half: w => R * Math.atan(w / (2 * R)),
  }
}

/** Кольцо 3D: горизонтальная окружность, s = 0 — ближе всего к зрителю. */
function ring(R: number): CarPath {
  return {
    length: 2 * Math.PI * R, closed: true,
    at: s => {
      const a = s / R, c = Math.cos(a), n = Math.sin(a)
      return point([R * n, 0, -R * c], [c, 0, n], [0, 1, 0])
    },
    half: w => R * Math.atan(w / (2 * R)),
  }
}

/** Спираль 3D вокруг вертикали: по длине пути поднимается на rise за виток.
 * Карточки на спирали стоят прямо, как на цилиндре: T — горизонтальная касательная, B — вертикаль. */
function helix(R: number, rise: number): CarPath {
  const turn = 2 * Math.PI * R, len = Math.hypot(turn, rise), ca = turn / len, sa = rise / len
  return {
    length: Infinity, closed: false,
    at: s => {
      const a = s * ca / R, c = Math.cos(a), n = Math.sin(a)
      return point([R * n, -s * sa, -R * c], [c, 0, n], [0, 1, 0])
    },
    // Край прямой карточки виден под углом atan(w/2R) от её центра, а длина пути на угол — R/ca
    half: w => R * Math.atan(w / (2 * R)) / ca,
  }
}

/** Волна вдоль направления: длина пути по таблице длины дуги одного периода. */
function wave(dir: number, amp: number, waveLen: number): CarPath {
  const a = dir * Math.PI / 180, D: Vec3 = [Math.cos(a), Math.sin(a), 0], M: Vec3 = [-D[1], D[0], 0]
  const lam = Math.max(1, waveLen), k = 2 * Math.PI / lam, n = 256
  const acc = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) {
    // Симпсон на отрезке: точность далеко за полпикселя
    const f = (x: number) => Math.hypot(1, amp * k * Math.cos(k * x))
    const x0 = lam * i / n, x1 = lam * (i + 1) / n
    acc[i + 1] = acc[i] + (x1 - x0) / 6 * (f(x0) + 4 * f((x0 + x1) / 2) + f(x1))
  }
  const per = acc[n]
  const xOf = (s: number) => {
    const q = Math.floor(s / per), r = s - q * per
    let lo = 0, hi = n
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (acc[m] <= r) lo = m; else hi = m }
    // Внутри отрезка — по местной скорости: ошибка второго порядка малости
    let x = lam * lo / n + (r - acc[lo]) / Math.hypot(1, amp * k * Math.cos(k * lam * lo / n))
    for (let i = 0; i < 2; i++) {
      const sx = acc[lo] + segLen(lam * lo / n, x)
      x -= (sx - r) / Math.hypot(1, amp * k * Math.cos(k * x))
    }
    return q * lam + x
  }
  const segLen = (x0: number, x1: number) => (x1 - x0) / 6 * (Math.hypot(1, amp * k * Math.cos(k * x0)) + 4 * Math.hypot(1, amp * k * Math.cos(k * (x0 + x1) / 2)) + Math.hypot(1, amp * k * Math.cos(k * x1)))
  return {
    length: Infinity, closed: false,
    at: s => {
      const x = xOf(s), y = amp * Math.sin(k * x), dy = amp * k * Math.cos(k * x), l = Math.hypot(1, dy)
      const T: Vec3 = [(D[0] + M[0] * dy) / l, (D[1] + M[1] * dy) / l, 0]
      return point([D[0] * x + M[0] * y, D[1] * x + M[1] * y, 0], T, [-T[1], T[0], 0])
    },
    half: w => w / 2,
  }
}

/** Внутренняя стенка вытянутого цилиндра: центр далеко, края приближаются к зрителю.
 * Таблица длины сохраняет масштаб картинки даже на глубокой эллиптической дуге. */
function inside(span: number, coverage: number): CarPath {
  const angle = Math.max(0.05, coverage * Math.PI / 360), n = 1024, aspect = 4
  const acc = new Float64Array(n + 1), speed = (a: number) => Math.hypot(Math.cos(a), aspect * Math.sin(a))
  for (let i = 0; i < n; i++) {
    const a = angle * i / n, b = angle * (i + 1) / n
    acc[i + 1] = acc[i] + (b - a) / 6 * (speed(a) + 4 * speed((a + b) / 2) + speed(b))
  }
  const radius = span / Math.max(1e-6, 2 * acc[n])
  return { length: Infinity, closed: false, half: w => w / 2, at: s => {
    const d = Math.min(acc[n], Math.abs(s) / radius)
    let lo = 0, hi = n
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (acc[m] < d) lo = m; else hi = m }
    const a = Math.sign(s) * angle / n * (lo + (d - acc[lo]) / Math.max(1e-12, acc[hi] - acc[lo]))
    const v = speed(a), T: Vec3 = [Math.cos(a) / v, 0, -aspect * Math.sin(a) / v], extra = s - Math.sign(s) * d * radius
    return point([radius * Math.sin(a) + T[0] * extra, 0, radius * aspect * (Math.cos(a) - 1) + T[2] * extra], T, [0, 1, 0])
  } }
}

/** Выпуклая лента. Участок задан длиной дуги: производная (1,u)/hypot(1,u)
 * единичная. Зеркальная половина возвращает края к плоской ленте без излома. */
function lens(R: number, taper: number): CarPath {
  const half = 1.5, width = 2 * R * Math.asinh(half), depth = 2 * R * (Math.hypot(1, half) - 1)
  const heightAt = (s: number) => 1 - taper * (1 - 1 / (1 + (s / R) ** 2))
  return { length: Infinity, closed: false, half: w => w / 2, heightAt, at: s => {
    const v = Math.abs(s) / R, u = Math.max(0, half - Math.abs(v - half))
    const k = Math.hypot(1, u), x = R * Math.asinh(u), z = R * (k - 1), sign = Math.sign(s)
    const p: Vec3 = v <= half ? [sign * x, 0, z] : [sign * (width - x + R * Math.max(0, v - 2 * half)), 0, depth - z]
    return point(p, [1 / k, 0, sign * u / k], [0, 1, 0])
  } }
}

export function makePath(form: CarouselForm, P: PathParams): CarPath | null {
  const R = Math.max(1, P.radius)
  switch (form) {
    case 'line': return line(P.dir)
    case 'arc': return round(R, false)
    case 'circle': return round(R, true)
    case 'ring': return ring(R)
    case 'helix': return helix(R, P.rise)
    case 'inside': return inside(P.span ?? 4000, P.coverage ?? 140)
    case 'lens': return lens(R, Math.max(0, Math.min(0.9, P.taper ?? 0.45)))
    case 'sCurve': return wave(P.dir, P.amp, P.waveLen)
    case 'twist': {
      // Угол от главного места (s = 0) в обе стороны: спереди карточки стоят прямо, стык полуоборота (B и −B) — сзади.
      // s не сворачивается: карточка, лежащая на стыке, остаётся целой
      const l = ring(R), span = 2 * Math.PI * R
      return { ...l, at: s => {
        const p = l.at(s), a = s / span * 2 * Math.PI * (P.twists ?? 0.5)
        return point(p.p, p.T, p.B.map((v, k) => v * Math.cos(a) + p.N[k] * Math.sin(a)) as Vec3)
      } }
    }
    case 'wave': return wave(P.dir, P.amp, P.waveLen)
    default: return null
  }
}

/** Радиус окружности, которую ровно замыкают жёсткие карточки ширины ws с отступом gap: Σ 2·atan(w/2R) + n·gap/R = 2π. */
export function closingRadius(ws: number[], gap: number, rigid = true) {
  const total = ws.reduce((a, w) => a + w, 0) + gap * ws.length
  if (!ws.length || total <= 0) return 1
  if (!rigid) return total / (2 * Math.PI)
  const angle = (R: number) => ws.reduce((a, w) => a + 2 * Math.atan(w / (2 * R)), 0) + ws.length * gap / R
  // Угол убывает с ростом радиуса: делим отрезок пополам
  let lo = 1e-3, hi = Math.max(1, total)
  while (angle(hi) > 2 * Math.PI) hi *= 2
  for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (angle(m) > 2 * Math.PI) lo = m; else hi = m }
  return (lo + hi) / 2
}
