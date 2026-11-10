/// Контур из кривых Безье: точки с ручками, перевод в плоский массив свойства и обратно, деление отрезка, ближайшая точка.
/// Общий для маски-пера и линии. Ручки хранятся относительно своей точки: при перетекании между ключами форма сохраняет пропорции.
import type { PathValue } from './types'

export type P2 = [number, number]

export interface BezierPoint {
  p: P2
  /** Ручка входа и выхода, относительно p */
  i: P2
  o: P2
}

export interface BezierPath {
  points: BezierPoint[]
  closed: boolean
}

/** Чисел на точку в плоском массиве. */
export const STRIDE = 6

export const pointCount = (v: PathValue) => Math.floor(v.length / STRIDE)

export function fromFlat(v: PathValue, closed: boolean): BezierPath {
  const points: BezierPoint[] = []
  for (let k = 0; k + STRIDE <= v.length; k += STRIDE) points.push({ p: [v[k], v[k + 1]], i: [v[k + 2], v[k + 3]], o: [v[k + 4], v[k + 5]] })
  return { points, closed }
}

export const toFlat = (path: BezierPath): PathValue => path.points.flatMap((q) => [q.p[0], q.p[1], q.i[0], q.i[1], q.o[0], q.o[1]])

/** Число отрезков: у замкнутого есть ещё отрезок от последней точки к первой. */
export const segmentCount = (n: number, closed: boolean) => (n < 2 ? 0 : closed ? n : n - 1)

/** Отрезок s как четыре точки кубической кривой. */
export function segment(v: PathValue, s: number): [P2, P2, P2, P2] {
  const n = pointCount(v)
  const a = (s % n) * STRIDE
  const b = ((s + 1) % n) * STRIDE
  return [
    [v[a], v[a + 1]],
    [v[a] + v[a + 4], v[a + 1] + v[a + 5]],
    [v[b] + v[b + 2], v[b + 1] + v[b + 3]],
    [v[b], v[b + 1]],
  ]
}

const lerp = (a: P2, b: P2, u: number): P2 => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]

export function cubicAt(c: [P2, P2, P2, P2], u: number): P2 {
  const w = 1 - u
  const a = w * w * w
  const b = 3 * w * w * u
  const d = 3 * w * u * u
  const e = u * u * u
  return [a * c[0][0] + b * c[1][0] + d * c[2][0] + e * c[3][0], a * c[0][1] + b * c[1][1] + d * c[2][1] + e * c[3][1]]
}

/**
 * Новая точка на отрезке s в доле u: деление кривой по де Кастельжо, форма контура не меняется.
 * Одни и те же s и u применяются ко всем ключам, поэтому число точек у ключей остаётся одним.
 */
export function insertPoint(v: PathValue, s: number, u: number): PathValue {
  const n = pointCount(v)
  const [p0, p1, p2, p3] = segment(v, s)
  const q0 = lerp(p0, p1, u)
  const q1 = lerp(p1, p2, u)
  const q2 = lerp(p2, p3, u)
  const r0 = lerp(q0, q1, u)
  const r1 = lerp(q1, q2, u)
  const m = lerp(r0, r1, u)
  const out = [...v]
  const a = (s % n) * STRIDE
  const b = ((s + 1) % n) * STRIDE
  out[a + 4] = q0[0] - p0[0]
  out[a + 5] = q0[1] - p0[1]
  out[b + 2] = q2[0] - p3[0]
  out[b + 3] = q2[1] - p3[1]
  const mid = [m[0], m[1], r0[0] - m[0], r0[1] - m[1], r1[0] - m[0], r1[1] - m[1]]
  // Отрезок от последней точки к первой: новая точка — в конец
  out.splice((s + 1) * STRIDE, 0, ...mid)
  return out
}

export function removePoint(v: PathValue, index: number): PathValue {
  const out = [...v]
  out.splice(index * STRIDE, STRIDE)
  return out
}

/** Ближайшая к (x, y) точка контура: отрезок, доля и расстояние. Перебор с уточнением, точности хватает для мыши. */
export function nearest(v: PathValue, closed: boolean, x: number, y: number): { s: number; u: number; d: number } | null {
  const segs = segmentCount(pointCount(v), closed)
  let best: { s: number; u: number; d: number } | null = null
  const dist = (c: [P2, P2, P2, P2], u: number) => {
    const q = cubicAt(c, u)
    return Math.hypot(q[0] - x, q[1] - y)
  }
  for (let s = 0; s < segs; s++) {
    const c = segment(v, s)
    const N = 48
    let bu = 0
    let bd = Infinity
    for (let k = 0; k <= N; k++) {
      const d = dist(c, k / N)
      if (d < bd) [bd, bu] = [d, k / N]
    }
    let step = 1 / N
    for (let it = 0; it < 20; it++) {
      step /= 2
      for (const u of [bu - step, bu + step]) {
        if (u < 0 || u > 1) continue
        const d = dist(c, u)
        if (d < bd) [bd, bu] = [d, u]
      }
    }
    if (!best || bd < best.d) best = { s, u: bu, d: bd }
  }
  return best
}

/** Контур для Canvas: map переводит точку контура в пиксели холста. */
export function toPath2D(v: PathValue, closed: boolean, map: (x: number, y: number) => P2): Path2D {
  const path = new Path2D()
  const n = pointCount(v)
  if (!n) return path
  const at = (k: number) => map(v[k * STRIDE], v[k * STRIDE + 1])
  const start = at(0)
  path.moveTo(start[0], start[1])
  for (let s = 0; s < segmentCount(n, closed); s++) {
    const c = segment(v, s).map((q) => map(q[0], q[1]))
    path.bezierCurveTo(c[1][0], c[1][1], c[2][0], c[2][1], c[3][0], c[3][1])
  }
  if (closed) path.closePath()
  return path
}

/** Ломаная по контуру для SVG и рамки: steps отсчётов на отрезок. */
export function polyline(v: PathValue, closed: boolean, steps = 24): P2[] {
  const n = pointCount(v)
  const out: P2[] = []
  if (!n) return out
  out.push([v[0], v[1]])
  for (let s = 0; s < segmentCount(n, closed); s++) {
    const c = segment(v, s)
    for (let k = 1; k <= steps; k++) out.push(cubicAt(c, k / steps))
  }
  return out
}

/** Контур битый: длина не кратна точке или есть не числа. */
export const isPathValue = (v: unknown): v is PathValue => Array.isArray(v) && v.length % STRIDE === 0 && v.every((x) => typeof x === 'number' && Number.isFinite(x))
