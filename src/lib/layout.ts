/// Места слоёв в раскладке папки. Расчёт не зависит от рендера и матриц трансформа.
import { numAt, vecAt } from './anim'
import { trackIndex } from './tracks'
import type { PropDef } from './props'
import type { Clip, GroupClip, LayoutKind, Project, Prop, Vec3 } from './types'

const DEFS: PropDef[] = [
  { path: 'lay.cell', label: 'Размер ячейки', section: 'Раскладка', type: 'vec3', dims: 2, letters: 'ШВ', min: 1, step: 1, digits: 1, def: [300, 300, 0] },
  { path: 'lay.gap', label: 'Отступ', section: 'Раскладка', type: 'number', min: -2000, max: 4000, step: 1, digits: 1, def: 40 },
  { path: 'lay.gapY', label: 'Отступ между рядами', section: 'Раскладка', type: 'number', min: -2000, max: 4000, step: 1, digits: 1, def: 40 },
  { path: 'lay.cols', label: 'Столбцов', section: 'Раскладка', type: 'number', min: 1, max: 50, step: 1, digits: 0, def: 3 },
  { path: 'lay.shift', label: 'Прокрутка', section: 'Раскладка', type: 'number', step: 0.01, digits: 2, def: 0 },
]

export const layoutDef = (path: string) => DEFS.find(d => d.path === path)
export const layoutDefs = (c: Clip) => c.kind === 'group' && c.layout
  ? DEFS.filter(d => c.layout!.kind === 'grid' ? d.path !== 'lay.shift' : !['lay.gapY', 'lay.cols'].includes(d.path)) : []

export function layoutValues(_kind: LayoutKind, project: Project): Record<string, Prop> {
  return Object.fromEntries(DEFS.map(d => {
    const v = typeof d.def === 'function' ? d.def(project) : d.def
    return [d.path, { v: Array.isArray(v) ? [...v] : v, keys: [] }]
  }))
}

const participates = (c: Clip) => ['video', 'image', 'text', 'shape', 'line', 'group'].includes(c.kind)

export function layoutRows(clips: Clip[], group: GroupClip) {
  const children = trackIndex(clips).rows.get(group.track)?.children ?? []
  return children.filter(r => r.clips.some(c => c.parent === group.id && participates(c))).reverse()
}

export interface SlotPose { pos: Vec3; rot: Vec3; scale: number; opacity: number }
export interface SelectionLayout {
  kind: LayoutKind | null
  gap: number
  gapY: number
  cols: number
  ids: string[]
}
interface LayoutParams { cell: Vec3; gap: number; gapY: number; cols: number; shift: number; fitCell: [number, number] | null }

export function slotPose(kind: LayoutKind, index: number, count: number, P: LayoutParams): SlotPose {
  const [w, h] = P.cell, pitchX = w + P.gap, pitchY = h + P.gap
  let x = 0, y = 0
  if (kind === 'row') x = (index - (count - 1) / 2 - P.shift) * pitchX
  else if (kind === 'column') y = (index - (count - 1) / 2 - P.shift) * pitchY
  else {
    const cols = Math.max(1, Math.min(50, Math.round(P.cols))), rows = Math.ceil(count / cols)
    x = (index % cols - (Math.min(cols, count) - 1) / 2) * pitchX
    y = (Math.floor(index / cols) - (rows - 1) / 2) * (h + P.gapY)
  }
  return { pos: [x, y, 0], rot: [0, 0, 0], scale: P.fitCell ? Math.min(w / P.fitCell[0], h / P.fitCell[1]) : 1, opacity: 1 }
}

export function slotOf(clips: Clip[], child: Clip, t: number, fps: number) {
  if (child.link || !child.parent || !participates(child)) return null
  const group = trackIndex(clips).byId.get(child.parent)
  if (group?.kind !== 'group' || !group.layout) return null
  const rows = layoutRows(clips, group), index = rows.findIndex(r => r.id === child.track)
  if (index < 0) return null
  const cell = vecAt(group, 'lay.cell', t, fps).map((v, i) => i < 2 ? Math.max(1, v) : v) as Vec3
  const pose = slotPose(group.layout.kind, index, rows.length, {
    cell, gap: numAt(group, 'lay.gap', t, fps, 40), gapY: numAt(group, 'lay.gapY', t, fps, 40),
    cols: numAt(group, 'lay.cols', t, fps, 3), shift: numAt(group, 'lay.shift', t, fps, 0), fitCell: group.layout.fitCell,
  })
  return { group, index, count: rows.length, pose }
}

// Действия загружаются отдельно, чтобы общий путь матриц не импортировал сам себя через стор и группы.
export const setLayout = async (groupId: string, kind: LayoutKind | null) => (await import('./layoutActions')).setLayout(groupId, kind)
export const arrangeSelected = async (kind: LayoutKind) => (await import('./layoutActions')).arrangeSelected(kind)
export const changeSelectionLayout = async (patch: Partial<Pick<SelectionLayout, 'kind' | 'gap' | 'gapY' | 'cols'>>) => (await import('./layoutActions')).changeSelectionLayout(patch)
export const resizeSelected = async (axis: 'width' | 'height', value?: number) => (await import('./layoutActions')).resizeSelected(axis, value)
export const fitToCell = async (groupId: string) => (await import('./layoutActions')).fitToCell(groupId)
export const bakeLayout = async (groupId: string) => (await import('./layoutActions')).bakeLayout(groupId)
