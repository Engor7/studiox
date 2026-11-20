/// Движение по общей геометрии линии, без волны: доля пути означает длину дуги.
/// Кэш привязан к неизменяемым данным, поэтому не переживает проект и не требует сброса по id.
import { numAt, valueAt } from './anim'
import { fromFlat } from './bezier'
import { animAt } from './enterExit'
import { lineShape, type LineShape } from './linePath'
import { strokeTrim } from './paint'
import { cubics3, curveAtFraction, hasDepth, lineDepthAt, sampleCurve3, type Curve3 } from './line3d'
import type { Clip, LineClip, PathValue } from './types'

const shapes = new WeakMap<LineClip, { path: object; shape: LineShape }>()
export function motionShape(line: LineClip, t: number, fps: number) {
  const flat = valueAt<PathValue>(line, 'linePath', t, fps, [])
  const path = flat.length ? flat : line.path, cached = shapes.get(line)
  if (cached?.path === path) return cached.shape
  const shape = lineShape(flat.length ? fromFlat(flat, line.path.closed) : line.path,
    { width: 0, widthStart: 1, widthEnd: 1, amp: 0, waveLength: 1, phase: 0, ease: 0 }, 0.25)
  shapes.set(line, { path, shape })
  return shape
}

const curves = new WeakMap<LineClip, { key: string; curve: Curve3 }>()
/** Точка 3D-линии на доле её длины в пространстве; у плоской линии — null, движение прежнее. */
export function motionPoint3(line: LineClip, t: number, fps: number, u: number) {
  const flat = valueAt<PathValue>(line, 'linePath', t, fps, [])
  const path = flat.length ? fromFlat(flat, line.path.closed) : line.path, z = lineDepthAt(line, t, fps, path.points.length)
  if (!hasDepth(z)) return null
  const key = `${JSON.stringify(path)}|${z.join(',')}`
  let hit = curves.get(line)
  if (hit?.key !== key) curves.set(line, hit = { key, curve: sampleCurve3(cubics3(path, z), path.closed && path.points.length > 1, 0.5) })
  return curveAtFraction(hit.curve, u)
}

export function followProgress(c: Clip, line: LineClip, t: number, fps: number) {
  const f = c.followPath!, order = f.order
  const at = t - (f.spacing === 'seconds' ? order * numAt(c, 'followDelay', t, fps, 0.3) : 0)
  const trim = strokeTrim(line, at, fps), anim = animAt(line, at, fps)
  let u = f.end ? trim.start + (trim.end - trim.start) * Math.max(0, Math.min(1, anim.drawEnd)) + trim.offset : numAt(c, 'pathProgress', at, fps, 0)
  if (f.spacing === 'path') u -= order * numAt(c, 'followGap', t, fps, 0.15)
  // Округление убирает разницу последних битов между 125% и 25%.
  return line.path.closed ? Math.round(((u % 1 + 1) % 1) * 1e12) / 1e12 : Math.max(0, Math.min(1, u))
}
