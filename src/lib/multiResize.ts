/// Общая рамка меняет геометрию от снимка начала жеста: ошибки не накапливаются между pointermove.
import { boxBounds, parentShift, unionBounds, type Bounds } from './align'
import { baseAt, editFrame } from './anim'
import type { ClipBox } from './project'
import { framePose, toScreen } from './space'
import { applyMat4, evalTransform, parentMat4, transformAncestors } from './transform'
import { effectiveLocked, isVisibleAt } from './tree'
import type { Clip, Project, Vec3 } from './types'

export function resizeCandidates(clips: Clip[], selection: string[], boxes: ClipBox[], time: number): Clip[] {
  const framed = clips.filter(c => selection.includes(c.id) && boxes.some(b => b.id === c.id)
    && !['null', 'light', 'adjust', 'audio'].includes(c.kind) && !effectiveLocked(clips, c) && isVisibleAt(clips, c, time))
  const ids = new Set(framed.map(c => c.id))
  return framed.filter(c => !transformAncestors(clips, c).some(p => ids.has(p.id)))
}

export interface ResizeItem {
  id: string
  path: 'size' | 'scale'
  value: Vec3
  position: Vec3
  screen: { x: number; y: number }
  /** Сдвиг на один пиксель кадра в координатах position. */
  dx: Vec3
  dy: Vec3
  /** Горизонталь кадра ближе к собственной Y, чем к X. Поворот и знак масштаба сохраняются. */
  swapped: boolean
}

export function resizeItems(clips: Clip[], candidates: Clip[], boxes: ClipBox[], time: number, project: Project): ResizeItem[] {
  const fps = project.fps || 30, pose = framePose(project)
  return candidates.flatMap(c => {
    const box = boxes.find(b => b.id === c.id)!
    const t = evalTransform(c, time, fps, project, parentMat4(clips, c, time, fps, project), clips)
    // Размер фигуры растёт от её геометрического центра. У остальных масштаб — от опорной точки.
    const w = c.kind === 'shape' ? applyMat4(box.m4, 0, 0, 0) : applyMat4(parentMat4(clips, c, time, fps, project), ...t.position)
    const screen = toScreen(pose, w, project), k = screen.depth / pose.zoom
    const dx = parentShift(clips, c, time, fps, project, [k, 0, 0])
    const dy = parentShift(clips, c, time, fps, project, [0, k, 0])
    if (!dx || !dy || screen.depth <= 1e-3) return []
    const axis = (i: number) => {
      const p = toScreen(pose, applyMat4(box.m4, i === 0 ? 1 : 0, i === 1 ? 1 : 0, 0), project)
      const o = toScreen(pose, applyMat4(box.m4, 0, 0, 0), project)
      return Math.abs(p.x - o.x) / Math.max(1e-9, Math.hypot(p.x - o.x, p.y - o.y))
    }
    const f = editFrame(c, time, fps), path = c.kind === 'shape' ? 'size' : 'scale'
    return [{ id: c.id, path, value: baseAt(c, path, f) as Vec3, position: baseAt(c, 'position', f) as Vec3,
      screen, dx, dy, swapped: axis(1) > axis(0) }]
  })
}

export interface ResizeTransform { x: number; y: number; px: number; py: number }

export function resizeTransform(b: Bounds, sx: number, sy: number, dx: number, dy: number, free: boolean, center: boolean): ResizeTransform {
  const w = b.x1 - b.x0, h = b.y1 - b.y0
  const px = center || !sx ? (b.x0 + b.x1) / 2 : sx > 0 ? b.x0 : b.x1
  const py = center || !sy ? (b.y0 + b.y1) / 2 : sy > 0 ? b.y0 : b.y1
  const ax = sx ? (sx > 0 ? b.x1 : b.x0) - px : 0
  const ay = sy ? (sy > 0 ? b.y1 : b.y0) - py : 0
  const x = sx ? Math.max(1 / Math.max(1, w), 1 + dx / (ax || 1)) : 1
  const y = sy ? Math.max(1 / Math.max(1, h), 1 + dy / (ay || 1)) : 1
  if (!sx || !sy || free) return { x, y, px, py }
  const k = Math.max(1 / Math.max(1, Math.min(w, h)), 1 + (dx * ax + dy * ay) / Math.max(1e-9, ax * ax + ay * ay))
  return { x: k, y: k, px, py }
}

export const resizedBounds = (b: Bounds, f: ResizeTransform): Bounds => ({
  x0: f.px + (b.x0 - f.px) * f.x, x1: f.px + (b.x1 - f.px) * f.x,
  y0: f.py + (b.y0 - f.py) * f.y, y1: f.py + (b.y1 - f.py) * f.y,
})

export const resizeBounds = (candidates: Clip[], boxes: ClipBox[]) => unionBounds(candidates.map(c => boxBounds(boxes.find(b => b.id === c.id)!)))

export function resizedValues(item: ResizeItem, f: ResizeTransform): { value: Vec3; position: Vec3 } {
  const x = (item.screen.x - f.px) * (f.x - 1)
  const y = (item.screen.y - f.py) * (f.y - 1)
  const kx = item.swapped ? f.y : f.x, ky = item.swapped ? f.x : f.y
  return {
    value: [item.value[0] * kx, item.value[1] * ky, item.value[2]],
    position: item.position.map((v, i) => v + item.dx[i] * x + item.dy[i] * y) as Vec3,
  }
}
