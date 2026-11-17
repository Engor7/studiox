/// Места слоёв в раскладке папки. Расчёт не зависит от рендера и матриц трансформа.
import { numAt, vecAt } from './anim'
import { trackIndex } from './tracks'
import { hash01, pcg } from '../render/effects/noiseGlsl'
import type { PropDef } from './props'
import type { Clip, GroupClip, GroupLayout, LayoutKind, Project, Prop, Vec3 } from './types'

const ROUND: LayoutKind[] = ['circle', 'arc', 'spiral']
const CHAOS: LayoutKind[] = ['stack', 'circle', 'grid']
export const LAYOUT_3D: LayoutKind[] = ['ring', 'helix', 'sphere', 'screen', 'tunnel']
const DEFS: (PropDef & { kinds?: LayoutKind[] })[] = [
  { path: 'lay.cell', label: 'Размер ячейки', section: 'Раскладка', type: 'vec3', dims: 2, letters: 'ШВ', min: 1, step: 1, digits: 1, def: [300, 300, 0] },
  { path: 'lay.gap', label: 'Отступ', section: 'Раскладка', type: 'number', min: -2000, max: 4000, step: 1, digits: 1, def: 40, kinds: ['row', 'column', 'grid', 'screen'] },
  { path: 'lay.gapY', label: 'Отступ между рядами', section: 'Раскладка', type: 'number', min: -2000, max: 4000, step: 1, digits: 1, def: 40, kinds: ['grid', 'screen'] },
  { path: 'lay.cols', label: 'Столбцов', section: 'Раскладка', type: 'number', min: 1, max: 50, step: 1, digits: 0, def: 3, kinds: ['grid', 'screen'] },
  { path: 'lay.shift', label: 'Прокрутка', section: 'Раскладка', type: 'number', step: 0.01, digits: 2, def: 0, kinds: ['row', 'column', ...ROUND, 'stack', ...LAYOUT_3D] },
  { path: 'lay.radius', label: 'Радиус', section: 'Раскладка', type: 'number', min: 0, max: 8000, step: 1, digits: 1, def: 420, kinds: [...ROUND, ...LAYOUT_3D] },
  { path: 'lay.start', label: 'Начало', section: 'Раскладка', type: 'angle', step: 0.5, digits: 1, def: -90, kinds: [...ROUND, 'ring', 'tunnel'] },
  { path: 'lay.arc', label: 'Угол дуги', section: 'Раскладка', type: 'angle', min: 1, max: 360, step: 0.5, digits: 1, def: 120, kinds: ['arc'] },
  { path: 'lay.turns', label: 'Витков', section: 'Раскладка', type: 'number', min: 0.25, max: 10, step: 0.05, digits: 2, def: 2, kinds: ['spiral'] },
  { path: 'lay.inner', label: 'Радиус в конце', section: 'Раскладка', type: 'percent', min: 0, max: 1, step: 0.005, digits: 1, def: 0.15, kinds: ['spiral'] },
  { path: 'lay.shrink', label: 'Уменьшение к концу', section: 'Раскладка', type: 'percent', min: 0, max: 0.95, step: 0.005, digits: 1, def: 0.5, kinds: ['spiral', 'stack'] },
  { path: 'lay.offset', label: 'Сдвиг в стопке', section: 'Раскладка', type: 'vec3', dims: 2, step: 1, digits: 1, def: [14, -14, 0], kinds: ['stack'] },
  { path: 'lay.fan', label: 'Веер', section: 'Раскладка', type: 'angle', min: -45, max: 45, step: 0.5, digits: 1, def: 0, kinds: ['stack'] },
  { path: 'lay.chaos', label: 'Хаос', section: 'Раскладка', type: 'percent', min: 0, max: 1, step: 0.005, digits: 1, def: 0, kinds: CHAOS },
  { path: 'lay.depthStep', label: 'Шаг вглубь', section: 'Раскладка', type: 'number', min: -2000, max: 2000, step: 1, digits: 1, def: 1, kinds: ['stack', 'spiral', 'tunnel'] },
  { path: 'lay.seed', label: 'Зерно', section: 'Раскладка', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, kinds: CHAOS },
  { path: 'lay.step', label: 'Угол между соседями', section: 'Раскладка', type: 'angle', min: 1, max: 180, step: 0.5, digits: 1, def: 40, kinds: ['helix'] },
  { path: 'lay.pitch', label: 'Подъём на элемент', section: 'Раскладка', type: 'number', min: -1000, max: 1000, step: 1, digits: 1, def: 60, kinds: ['helix'] },
  { path: 'lay.curve', label: 'Изгиб экрана', section: 'Раскладка', type: 'percent', min: -1, max: 1, step: 0.005, digits: 1, def: 0.5, kinds: ['screen'] },
  { path: 'lay.perRing', label: 'В одном кольце', section: 'Раскладка', type: 'number', min: 2, max: 24, step: 1, digits: 0, def: 6, kinds: ['tunnel'] },
  { path: 'lay.twist', label: 'Поворот колец', section: 'Раскладка', type: 'angle', step: 0.5, digits: 1, def: 15, kinds: ['tunnel'] },
]

export const layoutDef = (path: string) => DEFS.find(d => d.path === path)
export const layoutDefault = (kind: LayoutKind | null, path: string) =>
  path === 'lay.radius' && kind && LAYOUT_3D.includes(kind) ? 700 : path === 'lay.depthStep' && kind === 'tunnel' ? 400 : layoutDef(path)?.def
export const layoutKindDefs = (kind: LayoutKind) => DEFS.filter(d => !d.kinds || d.kinds.includes(kind)).map(d => ({ ...d, def: layoutDefault(kind, d.path)! }))
export const layoutDefs = (c: Clip) => c.kind === 'group' && c.layout ? layoutKindDefs(c.layout.kind) : []

export function layoutValues(kind: LayoutKind, project: Project): Record<string, Prop> {
  return Object.fromEntries(layoutKindDefs(kind).map(d => {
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
export interface SelectionPose extends SlotPose { baseRotation: Vec3; baseScale: Vec3 }
export interface SelectionLayout extends Omit<LayoutParams, 'cell' | 'fitCell'> {
  kind: LayoutKind | null
  ids: string[]
  poses: Record<string, SelectionPose>
  origin: [number, number] | null
  formCell: Vec3 | null
}
interface LayoutParams {
  cell: Vec3
  gap: number
  gapY: number
  cols: number
  shift: number
  fitCell: [number, number] | null
  orient: GroupLayout['orient']
  radius: number
  start: number
  arc: number
  turns: number
  inner: number
  shrink: number
  offset: Vec3
  fan: number
  chaos: number
  depthStep: number
  seed: number
  step: number
  pitch: number
  curve: number
  perRing: number
  twist: number
}

export const selectionLayoutDefaults = (): SelectionLayout => ({
  kind: null, gap: 40, gapY: 40, cols: 3, shift: 0, orient: 'none', radius: 420, start: -90,
  arc: 120, turns: 2, inner: 0.15, shrink: 0.5, offset: [14, -14, 0], fan: 0, chaos: 0, depthStep: 1, seed: 1,
  step: 40, pitch: 60, curve: 0.5, perRing: 6, twist: 15,
  ids: [], poses: {}, origin: null, formCell: null,
})

export function slotPose(kind: LayoutKind, index: number, count: number, P: LayoutParams): SlotPose {
  const [w, h] = P.cell, pitchX = w + P.gap, pitchY = h + P.gap
  const j = index - P.shift, pose: SlotPose = {
    pos: [0, 0, 0], rot: [0, 0, 0], scale: P.fitCell ? Math.min(w / P.fitCell[0], h / P.fitCell[1]) : 1, opacity: 1,
  }
  let x = 0, y = 0
  if (kind === 'row') x = (index - (count - 1) / 2 - P.shift) * pitchX
  else if (kind === 'column') y = (index - (count - 1) / 2 - P.shift) * pitchY
  else if (kind === 'grid' || kind === 'screen') {
    const cols = Math.max(1, Math.min(50, Math.round(P.cols))), rows = Math.ceil(count / cols)
    x = (index % cols - (Math.min(cols, count) - 1) / 2) * pitchX
    y = (Math.floor(index / cols) - (rows - 1) / 2) * (h + P.gapY)
    if (kind === 'screen' && Math.abs(P.curve) >= 0.01) {
      const r = Math.max(0.001, P.radius) / Math.abs(P.curve), a = (x - P.shift * pitchX) / r
      x = r * Math.sin(a)
      pose.pos[2] = Math.sign(P.curve) * r * (1 - Math.cos(a))
      if (P.orient !== 'none') pose.rot[1] = -Math.sign(P.curve) * a * 180 / Math.PI
    }
  }
  else if (kind === 'ring' || kind === 'helix') {
    const a = kind === 'ring' ? P.start + 90 + j * 360 / Math.max(count, 1) : j * P.step
    x = P.radius * Math.sin(a * Math.PI / 180)
    y = kind === 'helix' ? (j - (count - 1) / 2) * P.pitch : 0
    pose.pos[2] = -P.radius * Math.cos(a * Math.PI / 180)
    if (P.orient !== 'none') pose.rot[1] = -a
  }
  else if (kind === 'sphere') {
    const n = Math.max(count, 1), sy = 1 - 2 * (index + 0.5) / n, r = Math.sqrt(Math.max(0, 1 - sy * sy))
    const lon = index * 137.50776 + P.shift * 360 / n
    x = P.radius * r * Math.sin(lon * Math.PI / 180)
    y = P.radius * sy
    pose.pos[2] = -P.radius * r * Math.cos(lon * Math.PI / 180)
    if (P.orient !== 'none') pose.rot = [Math.asin(sy) * 180 / Math.PI, -lon, 0]
  }
  else if (kind === 'tunnel') {
    const perRing = Math.max(2, Math.min(24, Math.round(P.perRing))), ring = Math.floor(index / perRing)
    const a = P.start + index % perRing * 360 / perRing + ring * P.twist
    x = P.radius * Math.cos(a * Math.PI / 180)
    y = P.radius * Math.sin(a * Math.PI / 180)
    pose.pos[2] = (ring - P.shift / perRing) * P.depthStep
    if (P.orient !== 'none') pose.rot = [0, 90, a]
  }
  else if (kind === 'stack') {
    x = P.offset[0] * j
    y = P.offset[1] * j
    pose.pos[2] = j * P.depthStep
    pose.rot[2] = P.fan * (j - (count - 1) / 2)
    pose.scale *= (1 - P.shrink * 0.2) ** Math.max(j, 0)
  } else {
    const s = j / Math.max(count - 1, 1)
    const a = P.start + (kind === 'circle' ? j * 360 / Math.max(count, 1)
      : kind === 'arc' ? (j - (count - 1) / 2) * P.arc / Math.max(count - 1, 1) : s * P.turns * 360)
    const r = kind === 'spiral' ? Math.max(0, P.radius * (1 - s * (1 - P.inner))) : P.radius
    x = r * Math.cos(a * Math.PI / 180)
    y = r * Math.sin(a * Math.PI / 180)
    pose.rot[2] = P.orient === 'tangent' ? a + 90 : P.orient === 'radial' ? a : 0
    if (kind === 'spiral') {
      pose.pos[2] = j * P.depthStep
      pose.scale *= 1 - P.shrink * Math.max(0, Math.min(1, s))
    }
  }
  if (CHAOS.includes(kind) && P.chaos) {
    const [h1, h2, h3] = pcg(index, Math.round(P.seed), 17).map(hash01)
    pose.rot[2] += (h1 - 0.5) * 30 * P.chaos
    x += (h2 - 0.5) * w * 0.3 * P.chaos
    y += (h3 - 0.5) * h * 0.3 * P.chaos
  }
  pose.pos[0] = x
  pose.pos[1] = y
  return pose
}

export function slotOf(clips: Clip[], child: Clip, t: number, fps: number) {
  if (child.link || !child.parent || !participates(child)) return null
  const group = trackIndex(clips).byId.get(child.parent)
  if (group?.kind !== 'group' || !group.layout) return null
  const rows = layoutRows(clips, group), index = rows.findIndex(r => r.id === child.track)
  if (index < 0) return null
  const cell = vecAt(group, 'lay.cell', t, fps).map((v, i) => i < 2 ? Math.max(1, v) : v) as Vec3
  const numbers = Object.fromEntries(DEFS.filter(d => d.type !== 'vec3').map(d => [d.path.slice(4), numAt(group, d.path, t, fps, layoutDefault(group.layout!.kind, d.path) as number)])) as Omit<LayoutParams, 'cell' | 'fitCell' | 'orient' | 'offset'>
  const pose = slotPose(group.layout.kind, index, rows.length, {
    ...numbers, cell, fitCell: group.layout.fitCell,
    orient: group.layout.orient, offset: vecAt(group, 'lay.offset', t, fps),
  })
  return { group, index, count: rows.length, pose }
}

// Действия загружаются отдельно, чтобы общий путь матриц не импортировал сам себя через стор и группы.
export const setLayout = async (groupId: string, kind: LayoutKind | null) => (await import('./layoutActions')).setLayout(groupId, kind)
export const arrangeSelected = async (kind: LayoutKind) => (await import('./layoutActions')).arrangeSelected(kind)
export type SelectionLayoutPatch = Partial<Omit<SelectionLayout, 'ids' | 'poses' | 'origin' | 'formCell'>>
export const changeSelectionLayout = async (patch: SelectionLayoutPatch) => (await import('./layoutActions')).changeSelectionLayout(patch)
export const resizeSelected = async (axis: 'width' | 'height', value?: number) => (await import('./layoutActions')).resizeSelected(axis, value)
export const fitToCell = async (groupId: string) => (await import('./layoutActions')).fitToCell(groupId)
export const bakeLayout = async (groupId: string) => (await import('./layoutActions')).bakeLayout(groupId)
