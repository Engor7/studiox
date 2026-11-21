/// Выравнивание главной карточки кратчайшим поворотом: без скачка углов у 180° и замка осей.
import type { Vec3 } from '../types'

export type Axes = [Vec3, Vec3, Vec3]
const IDENTITY: Axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]

export function straighten(axes: Axes, amount: number): Axes {
  if (amount <= 0) return axes
  if (amount >= 1) return IDENTITY
  const m = (r: number, c: number) => axes[c][r], trace = m(0, 0) + m(1, 1) + m(2, 2)
  let q: number[]
  if (trace > 0) {
    const s = 2 * Math.sqrt(trace + 1)
    q = [(m(2, 1) - m(1, 2)) / s, (m(0, 2) - m(2, 0)) / s, (m(1, 0) - m(0, 1)) / s, s / 4]
  } else {
    const i = m(0, 0) > m(1, 1) && m(0, 0) > m(2, 2) ? 0 : m(1, 1) > m(2, 2) ? 1 : 2
    const j = (i + 1) % 3, k = (i + 2) % 3, s = 2 * Math.sqrt(Math.max(0, 1 + m(i, i) - m(j, j) - m(k, k)))
    q = [0, 0, 0, (m(k, j) - m(j, k)) / s]
    q[i] = s / 4; q[j] = (m(i, j) + m(j, i)) / s; q[k] = (m(i, k) + m(k, i)) / s
  }
  const length = Math.hypot(...q) * (q[3] < 0 ? -1 : 1)
  q = q.map(v => v / length)
  const angle = Math.acos(Math.max(-1, Math.min(1, q[3]))), sine = Math.sin(angle)
  if (sine < 1e-8) return IDENTITY
  const scale = Math.sin(angle * (1 - amount)) / sine, [x, y, z] = q.map(v => v * scale), w = Math.cos(angle * (1 - amount))
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w)],
    [2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w)],
    [2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)],
  ]
}
