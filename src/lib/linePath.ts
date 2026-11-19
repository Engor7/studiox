/// Геометрия линии: путь Безье → точки равномерно по длине, волна по нормали, сужение, обрезка по доле длины.
/// Чистые функции: их считают рендер, рамка и попадание. Доля длины u — по исходному пути, без волны:
/// прорисовка и градиент не дрожат, когда волна бежит.
import { cubicAt, segmentCount, type BezierPath, type P2 } from './bezier'

/** Значения линии в момент кадра. phase — сколько волн уже пробежало (накопленная скорость). */
export interface LineParams {
  width: number
  widthStart: number
  widthEnd: number
  /** Сужение к обоим концам открытой линии: 0 — нет, 1 — от середины */
  taper?: number
  amp: number
  waveLength: number
  phase: number
  ease: number
}

export interface LineShape {
  /** По точкам: x, y, полутолщина, доля длины */
  pts: Float32Array
  n: number
  /** Длина исходного пути, единицы слоя */
  length: number
  closed: boolean
  maxR: number
  /** Края точек с толщиной: x0, y0, x1, y1 */
  bbox: [number, number, number, number]
}

/** Отрезки к рисованию: x0, y0, r0, u0, x1, y1, r1, u1 */
export interface LineDraw {
  segs: Float32Array
  count: number
  /** Плоские концы: точка, направление наружу, доля длины */
  caps: { x: number; y: number; dx: number; dy: number; u: number }[]
}

/** Больше точек не бывает: длинная линия на крупном масштабе берёт шаг крупнее */
const MAX_POINTS = 120000

type Cubic = [P2, P2, P2, P2]

function cubicsOf(path: BezierPath): Cubic[] {
  const pts = path.points, n = pts.length, out: Cubic[] = []
  for (let s = 0; s < segmentCount(n, path.closed); s++) {
    const a = pts[s], b = pts[(s + 1) % n]
    out.push([a.p, [a.p[0] + a.o[0], a.p[1] + a.o[1]], [b.p[0] + b.i[0], b.p[1] + b.i[1]], b.p])
  }
  return out
}

function derivative(c: Cubic, t: number): P2 {
  const w = 1 - t, a = 3 * w * w, b = 6 * w * t, d = 3 * t * t
  return [a * (c[1][0] - c[0][0]) + b * (c[2][0] - c[1][0]) + d * (c[3][0] - c[2][0]), a * (c[1][1] - c[0][1]) + b * (c[2][1] - c[1][1]) + d * (c[3][1] - c[2][1])]
}

/** Таблица «длина → параметр» с шагом мельче нужного: по ней точка находится по длине пути. */
function arcTable(cubics: Cubic[], step: number) {
  const ts: number[] = [0], ss: number[] = [0]
  let total = 0
  cubics.forEach((c, k) => {
    const hull = Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]) + Math.hypot(c[2][0] - c[1][0], c[2][1] - c[1][1]) + Math.hypot(c[3][0] - c[2][0], c[3][1] - c[2][1])
    const K = Math.min(4096, Math.max(8, Math.ceil(hull / Math.max(1e-6, step * 0.25))))
    let prev = c[0]
    for (let j = 1; j <= K; j++) {
      const q = cubicAt(c, j / K)
      total += Math.hypot(q[0] - prev[0], q[1] - prev[1])
      prev = q
      ts.push(k + j / K)
      ss.push(total)
    }
  })
  return { ts: Float64Array.from(ts), ss: Float64Array.from(ss), total }
}

/** Наибольший индекс i, у которого a[i] ≤ v. */
function floorIndex(a: ArrayLike<number>, v: number, n = a.length) {
  let lo = 0, hi = n - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (a[mid] <= v) lo = mid
    else hi = mid - 1
  }
  return lo
}

const smooth = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t) }

/**
 * Точки линии. step — наибольшее расстояние между соседними точками уже с волной, единицы слоя.
 * Волна у концов открытого пути сходит в ноль за долю «плавности»; у замкнутого длина волны подгоняется, чтобы шов не был виден.
 */
export function lineShape(path: BezierPath, v: LineParams, step: number): LineShape {
  const cubics = cubicsOf(path), closed = path.closed && path.points.length > 1
  const empty: LineShape = { pts: new Float32Array(0), n: 0, length: 0, closed, maxR: 0, bbox: [0, 0, 0, 0] }
  if (!cubics.length) return empty
  const table = arcTable(cubics, step)
  const L = table.total
  if (!(L > 1e-9)) return empty
  // Шаг такой, чтобы точек хватало, но не сверх предела: волна удлиняет путь
  const amp = Math.max(0, v.amp), lambda0 = Math.max(1e-3, v.waveLength)
  const h = Math.max(step, (L * (1 + (amp * 2 * Math.PI) / lambda0)) / MAX_POINTS)
  const lambda = closed ? L / Math.max(1, Math.round(L / lambda0)) : lambda0
  const ramp = Math.max(0, v.ease) * L
  const at = (s: number) => {
    const j = Math.min(table.ss.length - 2, floorIndex(table.ss, s))
    const s0 = table.ss[j], s1 = table.ss[j + 1]
    const T = table.ts[j] + (s1 > s0 ? (s - s0) / (s1 - s0) : 0) * (table.ts[j + 1] - table.ts[j])
    const k = Math.min(cubics.length - 1, Math.floor(T)), t = Math.min(1, Math.max(0, T - k)), c = cubics[k]
    const p = cubicAt(c, t)
    let d = derivative(c, t)
    // Ручка в самой точке: производная ноль, направление берём по соседним точкам кривой
    if (Math.hypot(d[0], d[1]) < 1e-9) {
      const a = cubicAt(c, Math.max(0, t - 1e-3)), b = cubicAt(c, Math.min(1, t + 1e-3))
      d = [b[0] - a[0], b[1] - a[1]]
    }
    const dl = Math.hypot(d[0], d[1]) || 1
    const env = closed || ramp <= 0 ? 1 : smooth(s / ramp) * smooth((L - s) / ramp)
    const off = amp > 0 ? amp * env * Math.sin(2 * Math.PI * (s / lambda - v.phase)) : 0
    return [p[0] - (d[1] / dl) * off, p[1] + (d[0] / dl) * off] as P2
  }
  const width = Math.max(0, v.width) / 2
  // Сужение к концам — четверть синуса от кончика до доли taper/2 длины: острый кончик и круглое «брюшко», как у мазка кистью
  const taper = closed ? 0 : Math.min(1, Math.max(0, v.taper ?? 0))
  const tip = (u: number) => taper > 0 ? Math.sin((Math.PI / 2) * Math.min(1, Math.min(u, 1 - u) / (taper / 2))) : 1
  const radius = (u: number) => width * Math.max(0, v.widthStart + (v.widthEnd - v.widthStart) * u) * tip(u)
  // Сначала равномерно по исходной длине, потом там, где волна растянула участок, точки чаще
  const n0 = Math.max(2, Math.ceil(L / h) + 1)
  const ss: number[] = []
  let prevS = 0, prevP = at(0)
  ss.push(0)
  const xy: number[] = [prevP[0], prevP[1]]
  for (let i = 1; i < n0; i++) {
    const s = (L * i) / (n0 - 1), p = at(s)
    // Допуск: длина по таблице и по точкам расходится в последних знаках, без него прямая делилась бы надвое
    const k = ss.length > MAX_POINTS * 2 ? 1 : Math.min(64, Math.ceil(Math.hypot(p[0] - prevP[0], p[1] - prevP[1]) / (h * 1.05)))
    for (let j = 1; j < k; j++) {
      const sj = prevS + ((s - prevS) * j) / k, q = at(sj)
      ss.push(sj)
      xy.push(q[0], q[1])
    }
    ss.push(s)
    xy.push(p[0], p[1])
    prevS = s
    prevP = p
  }
  const n = ss.length, pts = new Float32Array(n * 4)
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, maxR = 0
  for (let i = 0; i < n; i++) {
    const u = ss[i] / L, r = radius(u), x = xy[i * 2], y = xy[i * 2 + 1]
    pts.set([x, y, r, u], i * 4)
    x0 = Math.min(x0, x - r)
    y0 = Math.min(y0, y - r)
    x1 = Math.max(x1, x + r)
    y1 = Math.max(y1, y + r)
    maxR = Math.max(maxR, r)
  }
  return { pts, n, length: L, closed, maxR, bbox: [x0, y0, x1, y1] }
}

/**
 * Видимые участки, как Trim Paths: начало и конец сдвигаются на «Сдвиг» по кругу. Начало не меньше конца — пусто.
 * Участок может выйти за 1: у замкнутого пути он идёт через шов, у открытого режется на два.
 */
export function lineSpans(start: number, end: number, offset: number, closed: boolean): [number, number][] {
  const a0 = Math.min(1, Math.max(0, start)), b0 = Math.min(1, Math.max(0, end))
  if (b0 <= a0) return []
  if (b0 - a0 >= 1) return [[0, 1]]
  const k = Math.floor(a0 + offset)
  const a = a0 + offset - k, b = b0 + offset - k
  if (b <= 1) return [[a, b]]
  return closed ? [[a, b]] : [[a, 1], [0, b - 1]]
}

/** Точка линии на доле длины u: между соседними точками — по прямой. */
function pointAt(sh: LineShape, u: number, out: number[]) {
  const n = sh.n, p = sh.pts
  let lo = 0, hi = n - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (p[mid * 4 + 3] <= u) lo = mid
    else hi = mid - 1
  }
  const i = Math.min(n - 2, lo), ua = p[i * 4 + 3], ub = p[i * 4 + 7], f = ub > ua ? Math.min(1, Math.max(0, (u - ua) / (ub - ua))) : 0
  for (let c = 0; c < 4; c++) out[c] = p[i * 4 + c] + (p[i * 4 + 4 + c] - p[i * 4 + c]) * f
  out[3] = u
  return i
}

/** Точка линии на доле длины u: x, y и полутолщина там. */
export function linePoint(sh: LineShape, u: number): [number, number, number] {
  const q = [0, 0, 0, 0]
  pointAt(sh, u, q)
  return [q[0], q[1], q[2]]
}

/** Пунктир в единицах слоя: интервалы привязаны к началу полного пути, прорисовка их только обрезает. */
export function dashSpans(spans: [number, number][], length: number, dash: number, gap: number): [number, number][] {
  if (!(dash > 0 && gap > 0 && length > 0)) return spans
  const period = Math.max(dash + gap, length / 10000), width = dash / (dash + gap) * period
  const out: [number, number][] = []
  for (const [a, b] of spans) for (let s = Math.floor(a * length / period) * period; s < b * length; s += period) {
    const lo = Math.max(a, s / length), hi = Math.min(b, (s + width) / length)
    if (hi > lo) out.push([lo, hi])
  }
  return out
}

/** Отрезки видимых участков и плоские концы к ним. Полный замкнутый путь концов не имеет. */
export function lineDraw(sh: LineShape, spans: [number, number][], flat: boolean): LineDraw {
  const segs: number[] = []
  const caps: LineDraw['caps'] = []
  if (sh.n < 2) return { segs: new Float32Array(0), count: 0, caps }
  const p = sh.pts
  const full = sh.closed && spans.length === 1 && spans[0][0] <= 0 && spans[0][1] >= 1
  for (const [a, b] of spans) {
    const run: number[] = []
    const add = (x: number, y: number, r: number, u: number) => run.push(x, y, r, u)
    // Участок через шов замкнутого пути: вторая половина продолжает долю за 1, чтобы u оставалось по порядку
    const parts: [number, number, number][] = b > 1 ? [[a, 1, 0], [0, b - 1, 1]] : [[a, b, 0]]
    for (const [lo, hi, shift] of parts) {
      const q: number[] = [0, 0, 0, 0]
      const i0 = pointAt(sh, lo, q)
      if (!run.length || shift === 0) add(q[0], q[1], q[2], lo + shift)
      for (let i = i0 + 1; i < sh.n; i++) {
        const u = p[i * 4 + 3]
        if (u >= hi) break
        if (u > lo) add(p[i * 4], p[i * 4 + 1], p[i * 4 + 2], u + shift)
      }
      pointAt(sh, hi, q)
      add(q[0], q[1], q[2], hi + shift)
    }
    const m = run.length / 4
    for (let i = 0; i + 1 < m; i++) segs.push(...run.slice(i * 4, i * 4 + 8))
    if (!flat || full || m < 1) continue
    // Направление конца — по последнему заметному отрезку: соседняя точка может совпасть с концом
    const dir = (from: number, to: number, stepDir: number) => {
      for (let j = to; j >= 0 && j < m; j += stepDir) {
        const dx = run[from * 4] - run[j * 4], dy = run[from * 4 + 1] - run[j * 4 + 1], l = Math.hypot(dx, dy)
        if (l > 1e-6) return [dx / l, dy / l]
      }
      return [0, 0]
    }
    const s = dir(0, 1, 1), e = dir(m - 1, m - 2, -1)
    caps.push({ x: run[0], y: run[1], dx: s[0], dy: s[1], u: run[3] })
    caps.push({ x: run[(m - 1) * 4], y: run[(m - 1) * 4 + 1], dx: e[0], dy: e[1], u: run[(m - 1) * 4 + 3] })
  }
  return { segs: Float32Array.from(segs), count: segs.length / 8, caps }
}

/** Рамка самого пути, без толщины и волны: для центра папки и подобного. */
export function pathBounds(path: BezierPath): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const c of cubicsOf(path)) for (let k = 0; k <= 24; k++) {
    const q = cubicAt(c, k / 24)
    x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1])
  }
  return x0 <= x1 ? [x0, y0, x1, y1] : [0, 0, 0, 0]
}

/** Точки для попадания мышью: не больше limit, с толщиной. */
export function lineHitPoints(sh: LineShape, limit = 1024): Float32Array {
  const k = Math.max(1, Math.ceil(sh.n / limit)), out: number[] = []
  for (let i = 0; i < sh.n; i += k) out.push(sh.pts[i * 4], sh.pts[i * 4 + 1], sh.pts[i * 4 + 2])
  if ((sh.n - 1) % k) out.push(sh.pts[(sh.n - 1) * 4], sh.pts[(sh.n - 1) * 4 + 1], sh.pts[(sh.n - 1) * 4 + 2])
  return Float32Array.from(out)
}

/** Расстояние от точки до ломаной с толщиной: отрицательное — внутри линии. */
export function lineDistance(hit: Float32Array, x: number, y: number) {
  let best = Infinity
  for (let i = 0; i + 3 < hit.length; i += 3) {
    const ax = hit[i], ay = hit[i + 1], bx = hit[i + 3], by = hit[i + 4]
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy
    const t = l2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0
    const r = hit[i + 2] + (hit[i + 5] - hit[i + 2]) * t
    best = Math.min(best, Math.hypot(x - ax - dx * t, y - ay - dy * t) - r)
  }
  if (hit.length === 3) best = Math.hypot(x - hit[0], y - hit[1]) - hit[2]
  return best
}

/** Чёт-нечёт, как у заливки: самопересечения не превращают всю рамку в область попадания. */
export function lineContains(hit: Float32Array, x: number, y: number) {
  let inside = false
  for (let i = 0, j = hit.length - 3; i < hit.length; j = i, i += 3) {
    const ax = hit[i], ay = hit[i + 1], bx = hit[j], by = hit[j + 1]
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside
  }
  return inside
}
