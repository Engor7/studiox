/// Своя линия в осях карусели: длина измеряется после трансформа линии, скрытый слой остаётся источником геометрии.
import { valueAt, vecAt } from '../anim'
import { fromFlat } from '../bezier'
import { cubics3, curveAtFraction, lineDepthAt, sampleCurve3 } from '../line3d'
import { invMat4, mulMat4, worldMat4 } from '../transform'
import type { Clip, GroupClip, PathValue, Vec3 } from '../types'
import type { CarPath } from './path'

export function customPath(clips: Clip[], group: GroupClip, t: number, fps: number, size: { width: number; height: number }): CarPath | null {
  const line = clips.find(c => c.id === group.carousel?.lineId)
  if (line?.kind !== 'line') return null
  // Источник не может зависеть от своей карусели (в том числе через другую привязку).
  const seen = new Set<string>(), depends = (c: Clip): boolean => {
    if (c.id === group.id) return true
    if (seen.has(c.id)) return false
    seen.add(c.id)
    return [c.parent, c.link].some(id => { const p = clips.find(v => v.id === id); return p ? depends(p) : false })
  }
  if (depends(line)) return null
  const inv = invMat4(worldMat4(clips, group, t, fps, size))
  if (!inv) return null
  const m = mulMat4(inv, worldMat4(clips, line, t, fps, size)), anchor = vecAt(group, 'anchor', t, fps)
  const flat = valueAt<PathValue>(line, 'linePath', t, fps, [])
  const path = flat.length ? fromFlat(flat, line.path.closed) : line.path
  const curve = sampleCurve3(cubics3(path, lineDepthAt(line, t, fps, path.points.length)), path.closed, 0.025, m)
  const length = curve.length
  if (length < 1e-6) return null
  const at = (s: number) => {
    const u = path.closed ? ((s / length + 0.5) % 1 + 1) % 1 : Math.max(0, Math.min(1, s / length + 0.5))
    const q = curveAtFraction(curve, u), before = curveAtFraction(curve, Math.max(0, u - 0.0001)), after = curveAtFraction(curve, Math.min(1, u + 0.0001))
    const diff = after.map((x, k) => x - before[k]), len = Math.hypot(...diff) || 1
    const T = diff.map(x => x / len) as Vec3
    // Проекция вертикали на нормальную плоскость не закручивает плоскую S-линию.
    const xy = Math.hypot(T[0], T[1]), B: Vec3 = xy > 1e-6 ? [-T[1] / xy, T[0] / xy, 0] : [0, 1, 0]
    const N: Vec3 = [T[1] * B[2] - T[2] * B[1], T[2] * B[0] - T[0] * B[2], T[0] * B[1] - T[1] * B[0]]
    const extra = path.closed ? 0 : s + length / 2 - u * length
    return { p: q.map((x, k) => x - anchor[k] + T[k] * extra) as Vec3, T, B, N }
  }
  return { closed: path.closed, length: path.closed ? length : Infinity, at, half: w => w / 2 }
}
