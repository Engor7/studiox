/// Движение по общей геометрии линии, без волны: доля пути означает длину дуги.
/// Кэш привязан к неизменяемым данным, поэтому не переживает проект и не требует сброса по id.
import { numAt, valueAt } from './anim'
import { fromFlat } from './bezier'
import { animAt } from './enterExit'
import { lineShape, type LineShape } from './linePath'
import { strokeTrim } from './paint'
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

export function followProgress(c: Clip, line: LineClip, t: number, fps: number) {
  const f = c.followPath!, order = f.order
  const at = t - (f.spacing === 'seconds' ? order * numAt(c, 'followDelay', t, fps, 0.3) : 0)
  const trim = strokeTrim(line, at, fps), anim = animAt(line, at, fps)
  let u = f.end ? trim.start + (trim.end - trim.start) * Math.max(0, Math.min(1, anim.drawEnd)) + trim.offset : numAt(c, 'pathProgress', at, fps, 0)
  if (f.spacing === 'path') u -= order * numAt(c, 'followGap', t, fps, 0.15)
  // Округление убирает разницу последних битов между 125% и 25%.
  return line.path.closed ? Math.round(((u % 1 + 1) % 1) * 1e12) / 1e12 : Math.max(0, Math.min(1, u))
}
