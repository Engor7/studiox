/// Выравнивание по видимым рамкам. Сдвиг в плоскости кадра сохраняет мировую глубину;
/// у наклонённого слоя каждый угол имеет свой масштаб перспективы.
import type { ClipBox } from './project'
import { framePose, toScreen } from './space'
import { applyDir, applyMat4, invMat4, parentMat4, transformAncestors } from './transform'
import { descendants, effectiveLocked, isVisibleAt } from './tree'
import type { Clip, Vec3 } from './types'

export type AlignReference = 'frame' | 'selection' | 'folder'
export type AlignCommand = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom' | 'distributeX' | 'distributeY'
export interface Bounds { x0: number; y0: number; x1: number; y1: number }
interface Corner { x: number; y: number; k: number }
export interface AlignItem { id: string; bounds: Bounds; corners: Corner[] }

export function unionBounds(bounds: Bounds[]): Bounds | null {
  if (!bounds.length) return null
  return {
    x0: Math.min(...bounds.map(b => b.x0)), y0: Math.min(...bounds.map(b => b.y0)),
    x1: Math.max(...bounds.map(b => b.x1)), y1: Math.max(...bounds.map(b => b.y1)),
  }
}

export const boxBounds = (b: ClipBox): Bounds => ({
  x0: Math.min(...b.quad.map(p => p[0])), y0: Math.min(...b.quad.map(p => p[1])),
  x1: Math.max(...b.quad.map(p => p[0])), y1: Math.max(...b.quad.map(p => p[1])),
})

function hasFrame(clips: Clip[], c: Clip, time: number): boolean {
  if (!isVisibleAt(clips, c, time)) return false
  if (c.kind === 'group') return descendants(clips, c.id).some(x => x.kind !== 'group' && hasFrame(clips, x, time))
  return ['image', 'video', 'shape', 'text', 'line'].includes(c.kind)
}

export function alignCandidates(clips: Clip[], selection: string[], time: number): Clip[] {
  const ids = new Set(selection)
  return clips.filter(c => ids.has(c.id) && hasFrame(clips, c, time) && !effectiveLocked(clips, c)
    && !transformAncestors(clips, c).some(p => ids.has(p.id)))
}

export function alignFolder(clips: Clip[], selection: string[]): Clip | undefined {
  const selected = clips.filter(c => selection.includes(c.id))
  const parent = selected[0]?.parent
  return parent && selected.every(c => c.parent === parent) ? clips.find(c => c.id === parent && c.kind === 'group') : undefined
}

/** У папки collectBoxes строит рамку на средней локальной глубине её содержимого. */
export function alignItem(box: ClipBox, boxes: ClipBox[], project: { width: number; height: number }): AlignItem | null {
  let z = 0
  if (box.group) {
    const inv = invMat4(box.m4)
    const inner = boxes.filter(b => !b.group && b.path.includes(box.id))
    if (!inv || !inner.length) return null
    const zs = inner.flatMap(b => [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]].map(([x, y]) => {
      const w = applyMat4(b.m4, x, y, 0)
      return applyMat4(inv, ...w)[2]
    }))
    z = zs.reduce((a, b) => a + b, 0) / zs.length
  }
  const pose = framePose(project)
  const corners = [[box.x0, box.y0], [box.x1, box.y0], [box.x1, box.y1], [box.x0, box.y1]].map(([x, y]) => {
    const q = toScreen(pose, applyMat4(box.m4, x, y, z), project)
    return { x: q.x, y: q.y, k: pose.zoom / q.depth }
  })
  return corners.every(p => Number.isFinite(p.k) && p.k > 0) ? { id: box.id, bounds: boxBounds(box), corners } : null
}

const axisBounds = (item: AlignItem, axis: 'x' | 'y', shift = 0) => {
  const points = item.corners.map(p => p[axis] + p.k * shift)
  return [Math.min(...points), Math.max(...points)]
}

/** Все углы смещаются монотонно: край решается точно, центр — бисекцией на известном интервале. */
export function alignShift(item: AlignItem, axis: 'x' | 'y', edge: 0 | 0.5 | 1, target: number): number {
  const shifts = item.corners.map(p => (target - p[axis]) / p.k)
  if (edge === 0) return Math.max(...shifts)
  if (edge === 1) return Math.min(...shifts)
  let lo = Math.min(...shifts), hi = Math.max(...shifts)
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2, [a, b] = axisBounds(item, axis, mid)
    if ((a + b) / 2 < target) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

/** Промежутки между рамками, крайние стоят. У 3D-наклона ширина зависит от сдвига. */
export function distributeShifts(items: AlignItem[], axis: 'x' | 'y'): Map<string, number> {
  if (items.length < 3) return new Map()
  const sorted = [...items].sort((a, b) => axisBounds(a, axis)[0] - axisBounds(b, axis)[0])
  const first = axisBounds(sorted[0], axis)[1], last = axisBounds(sorted[sorted.length - 1], axis)[0]
  const inner = sorted.slice(1, -1)
  const place = (gap: number) => {
    let end = first
    const shifts = new Map<string, number>()
    for (const item of inner) {
      const shift = alignShift(item, axis, 0, end + gap)
      shifts.set(item.id, shift)
      end = axisBounds(item, axis, shift)[1]
    }
    return { shifts, end: end + gap }
  }
  let lo = -Math.max(1, Math.abs(last - first)), hi = -lo
  while (place(lo).end > last) lo *= 2
  while (place(hi).end < last) hi *= 2
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2
    if (place(mid).end < last) lo = mid
    else hi = mid
  }
  return place((lo + hi) / 2).shifts
}

export function alignmentShifts(items: AlignItem[], command: AlignCommand, target: Bounds): Map<string, Vec3> {
  const axis = ['left', 'centerX', 'right', 'distributeX'].includes(command) ? 'x' : 'y'
  const distributed = command === 'distributeX' || command === 'distributeY'
  const edge = command === 'left' || command === 'top' ? 0 : command === 'right' || command === 'bottom' ? 1 : 0.5
  const value = axis === 'x' ? target.x0 + (target.x1 - target.x0) * edge : target.y0 + (target.y1 - target.y0) * edge
  const shifts = distributed ? distributeShifts(items, axis) : new Map(items.map(item => [item.id, alignShift(item, axis, edge, value)]))
  return new Map([...shifts].map(([id, shift]) => [id, axis === 'x' ? [shift, 0, 0] : [0, shift, 0]]))
}

/** Сдвиг мира → сдвиг свойства position, с поворотом, масштабом и привязками родителей. */
export function parentShift(clips: Clip[], clip: Clip, time: number, fps: number, project: { width: number; height: number }, shift: Vec3): Vec3 | null {
  const inv = invMat4(parentMat4(clips, clip, time, fps, project))
  return inv ? applyDir(inv, ...shift) : null
}
