/// Готовые формы линии и штрих от руки → кривые Безье. Координаты слоя: центр рамки формы — (0, 0).
/// Формы строятся от размера кадра и вписаны в него в любом формате. Штрих переводится в кривые методом Шнайдера:
/// наименьшие квадраты с заданными касательными, уточнение параметров Ньютоном, деление в точке наибольшего отклонения.
import type { BezierPath, BezierPoint, P2 } from './bezier'
import { pathBounds } from './linePath'

export type LineFormId = 'straight' | 'arc' | 'wave' | 's' | 'loop' | 'spiral' | 'curl'

export const LINE_FORMS: { id: LineFormId; name: string }[] = [
  { id: 'straight', name: 'Прямая' },
  { id: 'arc', name: 'Дуга' },
  { id: 'wave', name: 'Волна' },
  { id: 's', name: 'S-кривая' },
  { id: 'loop', name: 'Петля' },
  { id: 'spiral', name: 'Спираль' },
  { id: 'curl', name: 'Завиток' },
]

/** Доля кадра, в которую вписывается форма: по ширине и по высоте. */
const FIT_W = 0.72
const FIT_H = 0.6

const pt = (p: P2, i: P2 = [0, 0], o: P2 = [0, 0]): BezierPoint => ({ p, i, o })

/** Гладкая кривая по формуле: точки в параметрах ts, ручки — производная на треть соседнего шага (Эрмит → Безье). */
function sampled(ts: number[], f: (t: number) => P2, d: (t: number) => P2): BezierPath {
  const n = ts.length - 1
  return {
    points: ts.map((t, k) => {
      const v = d(t), a = k ? (t - ts[k - 1]) / 3 : 0, b = k < n ? (ts[k + 1] - t) / 3 : 0
      return pt(f(t), [-v[0] * a, -v[1] * a], [v[0] * b, v[1] * b])
    }),
    closed: false,
  }
}

const even = (n: number) => Array.from({ length: n + 1 }, (_, k) => k / n)

/** Равномерный масштаб и сдвиг: рамка пути — в середине кадра, не больше FIT_W × FIT_H. */
function fitted(path: BezierPath, w: number, h: number): BezierPath {
  const [x0, y0, x1, y1] = pathBounds(path)
  const s = Math.min(x1 - x0 > 1e-9 ? (w * FIT_W) / (x1 - x0) : Infinity, y1 - y0 > 1e-9 ? (h * FIT_H) / (y1 - y0) : Infinity)
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2
  const m = (q: P2): P2 => [q[0] * s, q[1] * s]
  return { points: path.points.map((q) => pt([(q.p[0] - cx) * s, (q.p[1] - cy) * s], m(q.i), m(q.o))), closed: path.closed }
}

/** S-кривая — та же, что у кнопки «Линия»: через кадр, концы с горизонтальным сдвигом от размера кадра. */
export function sCurve(w: number, h: number): BezierPath {
  const m = Math.min(w, h), x = w * 0.36, y = m * 0.1, hx = w * 0.3, hy = m * 0.32
  return { points: [pt([-x, y], [0, 0], [hx, -hy]), pt([x, -y], [-hx, hy])], closed: false }
}

/** Завиток — спираль Эйлера: кривизна растёт с длиной, линия начинается прямой и закручивается к точке.
 *  Точки — через равный поворот касательной, поэтому к концу чаще. */
function curl(): BezierPath {
  const turns = 1.7, a = turns * 2 * Math.PI, n = 14, N = 20000
  const xy: P2[] = [[0, 0]]
  let x = 0, y = 0
  for (let j = 1; j <= N; j++) {
    const s = (j - 0.5) / N, th = a * s * s
    x += Math.cos(th) / N
    y -= Math.sin(th) / N
    xy.push([x, y])
  }
  const ts = even(n).map((k) => Math.round(Math.sqrt(k) * N) / N)
  return sampled(ts, (t) => xy[Math.round(t * N)], (t) => [Math.cos(a * t * t), -Math.sin(a * t * t)])
}

/** Форма для кадра w × h. */
export function lineForm(id: LineFormId, w: number, h: number): BezierPath {
  const TAU = 2 * Math.PI
  switch (id) {
    case 'straight':
      return fitted({ points: [pt([-0.5, 0], [0, 0], [1 / 3, 0]), pt([0.5, 0], [-1 / 3, 0])], closed: false }, w, h)
    case 'arc': {
      // Дуга окружности в 140°, выпуклостью вверх
      const a0 = (-160 * Math.PI) / 180, da = (140 * Math.PI) / 180
      return fitted(sampled(even(2), (t) => [Math.cos(a0 + da * t), Math.sin(a0 + da * t)], (t) => [-Math.sin(a0 + da * t) * da, Math.cos(a0 + da * t) * da]), w, h)
    }
    case 'wave': {
      // Две волны синусоиды, точки через четверть волны
      const A = 0.11
      return fitted(sampled(even(8), (t) => [t - 0.5, -A * Math.sin(2 * TAU * t)], (t) => [1, -A * 2 * TAU * Math.cos(2 * TAU * t)]), w, h)
    }
    case 's':
      return sCurve(w, h)
    case 'loop': {
      // Удлинённая циклоида: горизонтальный вход, петля вверху, горизонтальный выход
      const k = 2.2
      return fitted(sampled(even(12), (t) => { const q = Math.PI * (2 * t - 1); return [q - k * Math.sin(q), -k * Math.cos(q)] },
        (t) => { const q = Math.PI * (2 * t - 1); return [(1 - k * Math.cos(q)) * TAU, k * Math.sin(q) * TAU] }), w, h)
    }
    case 'spiral': {
      // Архимедова спираль в три оборота, от центра наружу
      const turns = 3, r0 = 0.06
      const r = (t: number) => r0 + (1 - r0) * t, th = (t: number) => turns * TAU * t
      return fitted(sampled(even(turns * 4), (t) => [r(t) * Math.cos(th(t)), r(t) * Math.sin(th(t))],
        (t) => [(1 - r0) * Math.cos(th(t)) - r(t) * turns * TAU * Math.sin(th(t)), (1 - r0) * Math.sin(th(t)) + r(t) * turns * TAU * Math.cos(th(t))]), w, h)
    }
    case 'curl':
      return fitted(curl(), w, h)
  }
}

/** Путь для SVG: кубические кривые как есть. */
export function pathD(path: BezierPath, map: (q: P2) => P2 = (q) => q): string {
  const pts = path.points, n = pts.length
  if (!n) return ''
  const f = (q: P2) => { const [x, y] = map(q); return `${x.toFixed(2)} ${y.toFixed(2)}` }
  let d = `M${f(pts[0].p)}`
  const segs = path.closed && n > 1 ? n : n - 1
  for (let s = 0; s < segs; s++) {
    const a = pts[s], b = pts[(s + 1) % n]
    d += `C${f([a.p[0] + a.o[0], a.p[1] + a.o[1]])} ${f([b.p[0] + b.i[0], b.p[1] + b.i[1]])} ${f(b.p)}`
  }
  return path.closed ? `${d}Z` : d
}

/** Сдвинуть путь так, чтобы середина его рамки была в (0, 0). Возвращает и сдвиг: на него переезжает позиция слоя. */
export function centered(path: BezierPath): { path: BezierPath; center: P2 } {
  const [x0, y0, x1, y1] = pathBounds(path)
  const c: P2 = [(x0 + x1) / 2, (y0 + y1) / 2]
  return { center: c, path: { points: path.points.map((q) => ({ ...q, p: [q.p[0] - c[0], q.p[1] - c[1]] })), closed: path.closed } }
}

// ---------- Штрих от руки ----------

type Cubic = [P2, P2, P2, P2]

const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]]
const add = (a: P2, b: P2): P2 => [a[0] + b[0], a[1] + b[1]]
const mul = (a: P2, k: number): P2 => [a[0] * k, a[1] * k]
const dot = (a: P2, b: P2) => a[0] * b[0] + a[1] * b[1]
const len = (a: P2) => Math.hypot(a[0], a[1])
const unit = (a: P2): P2 => { const l = len(a); return l > 1e-12 ? [a[0] / l, a[1] / l] : [1, 0] }

function bez(c: Cubic, u: number): P2 {
  const w = 1 - u, a = w * w * w, b = 3 * w * w * u, d = 3 * w * u * u, e = u * u * u
  return [a * c[0][0] + b * c[1][0] + d * c[2][0] + e * c[3][0], a * c[0][1] + b * c[1][1] + d * c[2][1] + e * c[3][1]]
}

/** Касательная у конца штриха: по первой точке дальше 2·tol, иначе дрожь руки задаёт направление. */
function endTangent(p: P2[], first: number, last: number, step: 1 | -1, tol: number): P2 {
  const from = step > 0 ? first : last, to = step > 0 ? last : first
  for (let i = from + step; i !== to + step; i += step) if (len(sub(p[i], p[from])) > tol * 2) return unit(sub(p[i], p[from]))
  return unit(sub(p[to], p[from]))
}

/** Параметры точек по длине ломаной. */
function chordParams(p: P2[], first: number, last: number): number[] {
  const u = [0]
  for (let i = first + 1; i <= last; i++) u.push(u[u.length - 1] + len(sub(p[i], p[i - 1])))
  const total = u[u.length - 1] || 1
  return u.map((v) => v / total)
}

/** Кривая с заданными направлениями ручек, длины ручек — наименьшими квадратами. */
function leastSquares(p: P2[], first: number, last: number, u: number[], t1: P2, t2: P2): Cubic {
  const p0 = p[first], p3 = p[last]
  let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0
  for (let i = 0; i < u.length; i++) {
    const w = 1 - u[i], b0 = w * w * w, b1 = 3 * w * w * u[i], b2 = 3 * w * u[i] * u[i], b3 = u[i] * u[i] * u[i]
    const a1 = mul(t1, b1), a2 = mul(t2, b2)
    c00 += dot(a1, a1)
    c01 += dot(a1, a2)
    c11 += dot(a2, a2)
    const r = sub(p[first + i], add(mul(p0, b0 + b1), mul(p3, b2 + b3)))
    x0 += dot(a1, r)
    x1 += dot(a2, r)
  }
  const det = c00 * c11 - c01 * c01
  const seg = len(sub(p3, p0)), eps = 1e-6 * seg
  let al = det !== 0 ? (x0 * c11 - x1 * c01) / det : 0
  let ar = det !== 0 ? (c00 * x1 - c01 * x0) / det : 0
  // Вырожденный случай: ручки на треть хорды, как у Шнайдера
  if (!(Math.abs(det) > 1e-12) || al < eps || ar < eps) al = ar = seg / 3
  return [p0, add(p0, mul(t1, al)), add(p3, mul(t2, ar)), p3]
}

/** Наибольшее отклонение точек от кривой в их параметрах и где оно. */
function maxError(p: P2[], first: number, last: number, c: Cubic, u: number[]) {
  let max = 0, at = Math.floor((first + last) / 2)
  for (let i = first + 1; i < last; i++) {
    const d = len(sub(bez(c, u[i - first]), p[i]))
    if (d >= max) { max = d; at = i }
  }
  return { max, at }
}

/** Параметр точки ближе к её проекции на кривую: шаг Ньютона. */
function newton(c: Cubic, q: P2, u: number) {
  const d1: Cubic = [mul(sub(c[1], c[0]), 3), mul(sub(c[2], c[1]), 3), mul(sub(c[3], c[2]), 3), [0, 0]]
  const w = 1 - u
  const q1: P2 = add(add(mul(d1[0], w * w), mul(d1[1], 2 * w * u)), mul(d1[2], u * u))
  const q2: P2 = add(mul(sub(d1[1], d1[0]), 2 * w), mul(sub(d1[2], d1[1]), 2 * u))
  const r = sub(bez(c, u), q)
  const den = dot(q1, q1) + dot(r, q2)
  return Math.abs(den) < 1e-12 ? u : Math.min(1, Math.max(0, u - dot(r, q1) / den))
}

function fitCubic(p: P2[], first: number, last: number, t1: P2, t2: P2, tol: number, out: Cubic[], depth = 0) {
  if (last - first === 1) {
    const d = len(sub(p[last], p[first])) / 3
    out.push([p[first], add(p[first], mul(t1, d)), add(p[last], mul(t2, d)), p[last]])
    return
  }
  let u = chordParams(p, first, last)
  let c = leastSquares(p, first, last, u, t1, t2)
  let e = maxError(p, first, last, c, u)
  if (e.max <= tol) return void out.push(c)
  // Недалеко от допуска: сначала уточнить параметры
  if (e.max <= tol * 4) {
    for (let k = 0; k < 6; k++) {
      u = u.map((v, i) => newton(c, p[first + i], v))
      c = leastSquares(p, first, last, u, t1, t2)
      e = maxError(p, first, last, c, u)
      if (e.max <= tol) return void out.push(c)
    }
  }
  if (depth > 40) return void out.push(c)
  // Делим в точке наибольшего отклонения, касательная там общая — стык гладкий
  const s = Math.min(last - 1, Math.max(first + 1, e.at))
  const mid = unit(sub(p[s - 1], p[s + 1]))
  fitCubic(p, first, s, t1, mid, tol, out, depth + 1)
  fitCubic(p, s, last, mul(mid, -1), t2, tol, out, depth + 1)
}

/** Точки ломаной через равный шаг по длине, первая и последняя — на месте. */
function resample(p: P2[], step: number): P2[] {
  const out: P2[] = [p[0]]
  let carry = 0
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1], d = len(sub(p[i], a))
    let s = step - carry
    while (s <= d) {
      out.push(add(a, mul(sub(p[i], a), s / d)))
      s += step
    }
    carry = d - (s - step)
  }
  if (len(sub(p[p.length - 1], out[out.length - 1])) > step * 0.25) out.push(p[p.length - 1])
  else out[out.length - 1] = p[p.length - 1]
  return out
}

/**
 * Сглаживание штриха от руки: равномерно по длине (шаг step), затем Гаусс с σ по длине «с удвоением». За концом ломаная продолжается
 * отражением относительно конца, поэтому концы и их направление остаются на месте, а дрожь руки уходит.
 */
export function smoothStroke(raw: P2[], sigma: number, step: number): P2[] {
  const p: P2[] = []
  for (const q of raw) if (!p.length || len(sub(q, p[p.length - 1])) > 1e-9) p.push(q)
  const s = sigma / step
  // Без сглаживания — точки руки как есть: перевод в кривые держит допуск до каждой из них
  if (p.length < 3 || !(step > 0) || !(s > 0.3)) return p
  const r = resample(p, step), n = r.length
  if (n < 3) return r
  const R = Math.ceil(3 * s), w = Array.from({ length: 2 * R + 1 }, (_, k) => Math.exp(-((k - R) ** 2) / (2 * s * s)))
  const blur = (v: P2[]) => {
    const at = (j: number): P2 => {
      if (j < 0) { const q = v[Math.min(n - 1, -j)]; return [2 * v[0][0] - q[0], 2 * v[0][1] - q[1]] }
      if (j >= n) { const q = v[Math.max(0, 2 * (n - 1) - j)]; return [2 * v[n - 1][0] - q[0], 2 * v[n - 1][1] - q[1]] }
      return v[j]
    }
    return v.map((_, i) => {
      let x = 0, y = 0, sum = 0
      for (let k = -R; k <= R; k++) { const q = at(i + k), wk = w[k + R]; x += q[0] * wk; y += q[1] * wk; sum += wk }
      return [x / sum, y / sum] as P2
    })
  }
  // «Удвоение» Тьюки: 2·G − G∘G. Дрожь гасится почти как у G, а тугие изгибы и петли не сжимаются (сжатие G — σ²/2R)
  const g = blur(r), gg = blur(g)
  return g.map((q, i) => [2 * q[0] - gg[i][0], 2 * q[1] - gg[i][1]] as P2)
}

/** Плавность от руки (0…1) → σ сглаживания и допуск перевода в кривые, в экранных пикселях. */
export const freehandParams = (amount: number) => {
  const a = Math.min(1, Math.max(0, amount))
  // При 0 — как до плавности: допуск 3 px до каждой точки руки
  return { sigma: 24 * a, tol: 3 + 2 * a, step: 2 }
}

/** Штрих от руки → путь: сглаживание и перевод в кривые с плавностью amount; unit — единиц слоя на экранный пиксель. */
export function fitFreehand(raw: P2[], amount: number, unit: number): BezierPath {
  const f = freehandParams(amount)
  return fitStroke(smoothStroke(raw, f.sigma * unit, f.step * unit), f.tol * unit)
}

/**
 * Штрих → кривые Безье: каждая точка штриха не дальше tol от кривой (по своему параметру, значит и по кратчайшему).
 * tol — в тех же единицах, что и точки.
 */
export function fitStroke(raw: P2[], tol: number): BezierPath {
  const p: P2[] = []
  for (const q of raw) if (!p.length || len(sub(q, p[p.length - 1])) > 1e-9) p.push(q)
  if (p.length < 2) return { points: p.map((q) => pt(q)), closed: false }
  const out: Cubic[] = []
  fitCubic(p, 0, p.length - 1, endTangent(p, 0, p.length - 1, 1, tol), endTangent(p, 0, p.length - 1, -1, tol), tol, out)
  const points: BezierPoint[] = [pt(out[0][0], [0, 0], sub(out[0][1], out[0][0]))]
  out.forEach((c, k) => points.push(pt(c[3], sub(c[2], c[3]), k + 1 < out.length ? sub(out[k + 1][1], c[3]) : [0, 0])))
  return { points, closed: false }
}
