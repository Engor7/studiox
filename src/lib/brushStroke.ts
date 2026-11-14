/// Сглаживание руки тем же фильтром, что у линии, затем прореживание без срезания заметных изгибов.
import type { P2 } from './bezier'
import { freehandParams, smoothStroke } from './lineShapes'

export function brushStroke(raw: P2[], size: number, amount: number, unit: number): number[] {
  const f = freehandParams(amount)
  const points = smoothStroke(raw, f.sigma * unit, f.step * unit)
  if (points.length < 3) return points.flat()
  const keep = new Set([0, points.length - 1])
  const tol = Math.min(size / 100, 0.25 * unit)
  const simplify = (a: number, b: number) => {
    const [x, y] = points[a], dx = points[b][0] - x, dy = points[b][1] - y, l2 = dx * dx + dy * dy
    let worst = tol * tol, at = -1
    for (let i = a + 1; i < b; i++) {
      const q = points[i], u = l2 ? Math.min(1, Math.max(0, ((q[0] - x) * dx + (q[1] - y) * dy) / l2)) : 0
      const d = (q[0] - x - u * dx) ** 2 + (q[1] - y - u * dy) ** 2
      if (d > worst) { worst = d; at = i }
    }
    if (at >= 0) { keep.add(at); simplify(a, at); simplify(at, b) }
  }
  simplify(0, points.length - 1)
  const out: number[] = [], indices = [...keep].sort((a, b) => a - b)
  for (let i = 0; i < indices.length - 1; i++) {
    const a = points[indices[i]], b = points[indices[i + 1]]
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / Math.max(size / 4, 0.25 * unit)))
    for (let j = 0; j < n; j++) out.push(a[0] + (b[0] - a[0]) * j / n, a[1] + (b[1] - a[1]) * j / n)
  }
  out.push(...points[points.length - 1])
  return out.map(v => Math.round(v * 1000) / 1000)
}
