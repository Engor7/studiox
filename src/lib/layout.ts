/// Места слоёв в раскладке папки. Расчёт не зависит от рендера и матриц трансформа.
import { numAt, vecAt } from './anim'
import { phaseAt } from './fxClock'
import { trackIndex } from './tracks'
import { hash01, pcg } from '../render/effects/noiseGlsl'
import type { PropDef } from './props'
import type { Clip, GroupClip, GroupLayout, LayoutKind, Project, Prop, Vec3 } from './types'

const ROUND: LayoutKind[] = ['circle', 'arc', 'spiral']
const CHAOS: LayoutKind[] = ['stack', 'circle', 'grid']
const FOCUS: LayoutKind[] = ['row', 'column', 'arc', 'circle', 'ring', 'helix', 'spiral', 'stack']
export const LAYOUT_3D: LayoutKind[] = ['ring', 'helix', 'sphere', 'screen', 'tunnel']
export const RIBBON: LayoutKind[] = ['row', 'column', 'ring', 'helix', 'sphere', 'screen']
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
  { path: 'lay.speed', label: 'Автопрокрутка', section: 'Раскладка', type: 'number', min: -20, max: 20, step: 0.01, digits: 2, unit: '/с', def: 0, rate: true, group: 'Движение', closed: true },
  { path: 'lay.hold', label: 'Пауза в шаге', section: 'Раскладка', type: 'percent', min: 0, max: 0.95, step: 0.005, digits: 1, def: 0.6, group: 'Движение', closed: true },
  { path: 'lay.bounce', label: 'Перелёт', section: 'Раскладка', type: 'percent', min: 0, max: 1, step: 0.005, digits: 1, def: 0.3, group: 'Движение', closed: true },
  { path: 'lay.throw', label: 'Вылет карты', section: 'Раскладка', type: 'number', min: 0, max: 4000, step: 1, digits: 1, def: 360, group: 'Движение', closed: true, kinds: ['stack'] },
  { path: 'lay.focusScale', label: 'Центральный крупнее', section: 'Раскладка', type: 'percent', min: 0.2, max: 4, step: 0.005, digits: 1, def: 1, group: 'Фокус', closed: true, kinds: FOCUS },
  { path: 'lay.focusWidth', label: 'Ширина фокуса', section: 'Раскладка', type: 'number', min: 0.3, max: 10, step: 0.05, digits: 2, def: 1.2, group: 'Фокус', closed: true, kinds: FOCUS },
  { path: 'lay.focusLift', label: 'Выдвинуть центральный', section: 'Раскладка', type: 'number', min: -2000, max: 2000, step: 1, digits: 1, def: 0, group: 'Фокус', closed: true, kinds: FOCUS },
  { path: 'lay.tilt', label: 'Наклон соседей', section: 'Раскладка', type: 'angle', min: -89, max: 89, step: 0.5, digits: 1, def: 0, group: 'Фокус', closed: true, kinds: ['row', 'arc', 'stack'] },
  { path: 'lay.edgeScale', label: 'Мельче к краям', section: 'Раскладка', type: 'percent', min: 0, max: 1, step: 0.005, digits: 1, def: 0, group: 'Фокус', closed: true, kinds: FOCUS },
  { path: 'lay.edgeFade', label: 'Прозрачнее к краям', section: 'Раскладка', type: 'percent', min: 0, max: 1, step: 0.005, digits: 1, def: 0, group: 'Фокус', closed: true, kinds: FOCUS },
  { path: 'lay.visible', label: 'Видно штук', section: 'Раскладка', type: 'number', min: 0, max: 100, step: 0.5, digits: 1, def: 0, group: 'Фокус', closed: true, kinds: FOCUS },
  { path: 'lay.build', label: 'Сборка', section: 'Раскладка', type: 'percent', min: 0, max: 1, step: 0.005, digits: 1, def: 1, group: 'Сборка', closed: true },
  { path: 'lay.scatter', label: 'Разлёт', section: 'Раскладка', type: 'number', min: 0, max: 8000, step: 1, digits: 1, def: 1500, group: 'Сборка', closed: true },
  { path: 'lay.stagger', label: 'По очереди', section: 'Раскладка', type: 'percent', min: 0, max: 1, step: 0.005, digits: 1, def: 0.5, group: 'Сборка', closed: true },
  { path: 'lay.wave', label: 'Волна', section: 'Раскладка', type: 'number', min: 0, max: 2000, step: 1, digits: 1, def: 0, group: 'Лента', closed: true, kinds: ['row', 'column'] },
  { path: 'lay.waveLen', label: 'Длина волны', section: 'Раскладка', type: 'number', min: 50, max: 20000, step: 1, digits: 1, def: 1400, group: 'Лента', closed: true, kinds: ['row', 'column'] },
  { path: 'lay.waveSpeed', label: 'Скорость волны', section: 'Раскладка', type: 'number', min: -5, max: 5, step: 0.01, digits: 2, def: 0.3, rate: true, group: 'Лента', closed: true, kinds: ['row', 'column'] },
  { path: 'lay.waveBySpeed', label: 'Сильнее на ходу', section: 'Раскладка', type: 'percent', min: 0, max: 4, step: 0.005, digits: 1, def: 0, group: 'Лента', closed: true, kinds: ['row', 'column'] },
  { path: 'lay.ribbonTwist', label: 'Скручивание', section: 'Раскладка', type: 'angle', min: -90, max: 90, step: 0.5, digits: 1, def: 0, group: 'Лента', closed: true, kinds: ['row', 'column', 'helix'] },
  { path: 'lay.edgeZone', label: 'Откуда начинается край', section: 'Раскладка', type: 'percent', min: 0, max: 0.95, step: 0.005, digits: 1, def: 0.5, group: 'К краям', closed: true },
  { path: 'lay.edgeBlur', label: 'Размытие', section: 'Раскладка', type: 'number', min: 0, max: 200, step: 0.25, digits: 1, def: 0, group: 'К краям', closed: true },
  { path: 'lay.edgeSmear', label: 'Смаз', section: 'Раскладка', type: 'number', min: 0, max: 1500, step: 1, digits: 1, def: 0, group: 'К краям', closed: true },
  { path: 'lay.edgeFringe', label: 'Цветная кайма', section: 'Раскладка', type: 'percent', min: 0, max: 1, step: 0.005, digits: 1, def: 0, group: 'К краям', closed: true },
  { path: 'lay.edgeFlare', label: 'Вспышка', section: 'Раскладка', type: 'percent', min: 0, max: 2, step: 0.005, digits: 1, def: 0, group: 'К краям', closed: true },
  { path: 'lay.edgeAngle', label: 'Направление смаза', section: 'Раскладка', type: 'angle', step: 0.5, digits: 1, def: 0, group: 'К краям', closed: true },
]

export const EDGE_FIELDS = { blur: 'edgeBlur', smear: 'edgeSmear', fringe: 'edgeFringe', flare: 'edgeFlare', angle: 'edgeAngle' } as const
export type LayoutEdge = Record<keyof typeof EDGE_FIELDS, number>
export const layoutDef = (path: string) => DEFS.find(d => d.path === path)
export const layoutDefault = (kind: LayoutKind | null, path: string) =>
  path === 'lay.radius' && kind && LAYOUT_3D.includes(kind) ? 700 : path === 'lay.depthStep' && kind === 'tunnel' ? 400 : layoutDef(path)?.def
export const layoutKindDefs = (kind: LayoutKind) => DEFS.filter(d => !d.kinds || d.kinds.includes(kind)).map(d => ({ ...d, def: layoutDefault(kind, d.path)! }))
export const layoutDefs = (c: Clip) => c.kind === 'group' && c.layout ? layoutKindDefs(c.layout.kind)
  : DEFS.filter(d => Object.values(EDGE_FIELDS).some(key => d.path === `lay.${key}`) && c.props?.[d.path]).map(d => ({ ...d, rare: true }))

export function layerEdgeAt(c: Clip, t: number, fps: number): LayoutEdge | undefined {
  const edge = Object.fromEntries(Object.entries(EDGE_FIELDS).map(([key, name]) => [key, numAt(c, `lay.${name}`, t, fps, 0)])) as LayoutEdge
  return edge.blur > 0 || edge.smear > 0 || edge.fringe > 0 || edge.flare > 0 ? edge : undefined
}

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

export interface SlotPose { pos: Vec3; rot: Vec3; scale: number; opacity: number; bend: [number, number]; stretch?: [number, number]; edge?: LayoutEdge }
export interface SelectionPose extends SlotPose { baseRotation: Vec3; baseScale: Vec3; baseBend: Vec3; baseSize: [number, number]; baseStretch?: Vec3 }
export interface SelectionLayout extends Omit<LayoutParams, 'cell' | 'fitCell'> {
  kind: LayoutKind | null
  ids: string[]
  poses: Record<string, SelectionPose>
  origin: [number, number] | null
  formCell: Vec3 | null
}
interface LayoutMotion {
  loop: boolean
  stepped: boolean
  speed: number
  hold: number
  bounce: number
  throw: number
  focusScale: number
  focusWidth: number
  focusLift: number
  tilt: number
  edgeScale: number
  edgeFade: number
  visible: number
  build: number
  scatter: number
  stagger: number
  edgeZone: number
  edgeBlur: number
  edgeSmear: number
  edgeFringe: number
  edgeFlare: number
  edgeAngle: number
}
interface LayoutParams extends LayoutMotion {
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
  ribbon: boolean
  wave: number
  waveLen: number
  waveSpeed: number
  waveBySpeed: number
  ribbonTwist: number
  wavePhase?: number
  scrollSpeed?: number
  ribbonAt?: number
}

export const selectionLayoutDefaults = (): SelectionLayout => ({
  kind: null, gap: 40, gapY: 40, cols: 3, shift: 0, orient: 'none', radius: 420, start: -90,
  arc: 120, turns: 2, inner: 0.15, shrink: 0.5, offset: [14, -14, 0], fan: 0, chaos: 0, depthStep: 1, seed: 1,
  step: 40, pitch: 60, curve: 0.5, perRing: 6, twist: 15,
  loop: false, stepped: false, speed: 0, hold: 0.6, bounce: 0.3, throw: 360,
  focusScale: 1, focusWidth: 1.2, focusLift: 0, tilt: 0, edgeScale: 0, edgeFade: 0, visible: 0,
  build: 1, scatter: 1500, stagger: 0.5,
  ribbon: false, wave: 0, waveLen: 1400, waveSpeed: 0.3, waveBySpeed: 0, ribbonTwist: 0,
  edgeZone: 0.5, edgeBlur: 0, edgeSmear: 0, edgeFringe: 0, edgeFlare: 0, edgeAngle: 0,
  ids: [], poses: {}, origin: null, formCell: null,
})

const clamp = (x: number) => Math.max(0, Math.min(1, x))
const smooth = (x: number) => { const q = clamp(x); return q * q * (3 - 2 * q) }

export function edgePose(P: Pick<LayoutParams, 'edgeZone' | 'edgeBlur' | 'edgeSmear' | 'edgeFringe' | 'edgeFlare' | 'edgeAngle' | 'visible'>, d: number, count: number): LayoutEdge | undefined {
  if (!(P.edgeBlur > 0 || P.edgeSmear > 0 || P.edgeFringe > 0 || P.edgeFlare > 0)) return undefined
  const far = clamp(Math.abs(d) / Math.max((P.visible > 0 ? P.visible : count) / 2, 1))
  const e = smooth((far - P.edgeZone) / Math.max(0.05, 1 - P.edgeZone))
  return e > 0 ? { blur: P.edgeBlur * e, smear: P.edgeSmear * e, fringe: P.edgeFringe * e, flare: P.edgeFlare * e, angle: P.edgeAngle } : undefined
}

function steppedShift(s: number, P: Pick<LayoutParams, 'stepped' | 'hold' | 'bounce'>) {
  if (!P.stepped) return s
  const k = Math.floor(s), f = s - k, hold = Math.max(0, Math.min(0.95, P.hold))
  if (f <= hold) return k
  const x = (f - hold) / (1 - hold), c = 1.70158 * P.bounce * 2
  return k + 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2
}

export function focusDistance(layout: Pick<GroupLayout, 'kind' | 'loop'>, index: number, n: number, s: number) {
  const c0 = !layout.loop && ['row', 'column', 'arc'].includes(layout.kind) ? (n - 1) / 2 : 0
  let d = index - s - c0
  if ((layout.loop || ['circle', 'ring', 'stack'].includes(layout.kind)) && n > 0) d -= n * Math.round(d / n)
  return d
}

function focusPose(pose: SlotPose, kind: LayoutKind, d: number, far: number, P: LayoutParams) {
  if (!FOCUS.includes(kind)) return
  const w = 1 - smooth(Math.abs(d) / Math.max(0.3, P.focusWidth))
  pose.scale *= (1 + (P.focusScale - 1) * w) * (1 - P.edgeScale * far)
  pose.pos[2] -= P.focusLift * w
  if (['row', 'arc', 'stack'].includes(kind)) pose.rot[1] -= Math.sign(d) * P.tilt * Math.min(Math.abs(d), 1)
  pose.opacity *= 1 - P.edgeFade * far
  if (P.visible > 0) pose.opacity *= 1 - smooth(Math.abs(d) - (P.visible / 2 - 0.5))
}

function buildPose(pose: SlotPose, index: number, count: number, P: LayoutParams) {
  if (P.build >= 1) return
  const q = smooth(P.build * (1 + P.stagger) - P.stagger * index / Math.max(count - 1, 1))
  const [h1, h2, h3] = pcg(index, Math.round(P.seed), 7).map(hash01)
  const z = h1 * 2 - 1, r = Math.sqrt(Math.max(0, 1 - z * z)), a = h2 * Math.PI * 2
  const dir = [r * Math.cos(a), r * Math.sin(a), z]
  pose.pos = pose.pos.map((v, i) => v + dir[i] * P.scatter * (1 - q)) as Vec3
  pose.rot[2] += (h3 - 0.5) * 180 * (1 - q)
  pose.opacity *= q
}

function ribbonPose(pose: SlotPose, kind: LayoutKind, d: number, P: LayoutParams) {
  if (!P.ribbon || !RIBBON.includes(kind)) return
  const [w, h] = P.cell, r = Math.max(0.001, P.radius)
  if (kind === 'ring' || kind === 'helix') pose.bend[0] = w * pose.scale / r
  else if (kind === 'screen' && Math.abs(P.curve) >= 0.01) pose.bend[0] = P.curve * w / r
  else if (kind === 'sphere') pose.bend = [w / r, h / r]
  else if (kind === 'row' || kind === 'column') {
    const column = kind === 'column', k = Math.PI * 2 / Math.max(50, P.waveLen)
    const a = k * pose.pos[column ? 1 : 0] + Math.PI * 2 * ((P.wavePhase ?? 0) % 1)
    const A = P.wave * (1 + P.waveBySpeed * Math.abs(P.scrollSpeed ?? P.speed))
    const slope = A * k * Math.cos(a), second = -A * k * k * Math.sin(a)
    if (A) {
      const width = (column ? h : w) * pose.scale
      const bend = Math.max(-Math.PI, Math.min(Math.PI, second * width / (1 + slope * slope) ** 1.5))
      const left = A * Math.sin(a - k * width / 2), right = A * Math.sin(a + k * width / 2)
      const tilt = Math.atan2(right - left, width), half = bend / 2
      // Концы дуги лежат на общей волне: без этой компенсации наклон и изгиб оставляют щели
      const sinc = Math.abs(half) > 1e-5 ? Math.sin(half) / half : 1
      const sag = Math.abs(bend) > 1e-5 ? width / bend * (1 - Math.cos(half)) : 0
      pose.stretch = column ? [1, Math.hypot(width, right - left) / (width * sinc)] : [Math.hypot(width, right - left) / (width * sinc), 1]
      pose.pos[column ? 1 : 0] += Math.sin(tilt) * sag
      pose.pos[2] += (left + right) / 2 - Math.cos(tilt) * sag
      pose.rot[column ? 0 : 1] += (column ? 1 : -1) * tilt * 180 / Math.PI
      pose.bend[column ? 1 : 0] = bend
    }
  }
  if (['row', 'column', 'helix'].includes(kind)) pose.rot[kind === 'row' ? 0 : kind === 'column' ? 1 : 2] += P.ribbonTwist * d
}

export function slotPose(kind: LayoutKind, index: number, count: number, P: LayoutParams): SlotPose & { d: number; far: number } {
  if (P.ribbon && RIBBON.includes(kind)) P = { ...P, orient: 'radial' }
  const [w, h] = P.cell, pitchX = w + P.gap, pitchY = h + P.gap
  const shift = steppedShift(P.shift, P), j = index - shift
  const d = focusDistance({ kind, loop: P.loop }, index, count, shift), far = clamp(Math.abs(d) / Math.max(count / 2, 1))
  const pose = {
    pos: [0, 0, 0], rot: [0, 0, 0], scale: P.fitCell ? Math.min(w / P.fitCell[0], h / P.fitCell[1]) : 1, opacity: 1, bend: [0, 0],
    d, far, edge: edgePose(P, d, count),
  } satisfies SlotPose & { d: number; far: number }
  let x = 0, y = 0
  if (kind === 'row') x = P.ribbonAt ?? d * pitchX
  else if (kind === 'column') y = P.ribbonAt ?? d * pitchY
  else if (kind === 'grid' || kind === 'screen') {
    const cols = Math.max(1, Math.min(50, Math.round(P.cols))), rows = Math.ceil(count / cols)
    x = (index % cols - (Math.min(cols, count) - 1) / 2) * pitchX
    y = (Math.floor(index / cols) - (rows - 1) / 2) * (h + P.gapY)
    if (kind === 'screen' && Math.abs(P.curve) >= 0.01) {
      const r = Math.max(0.001, P.radius) / Math.abs(P.curve), a = (x - shift * pitchX) / r
      x = r * Math.sin(a)
      pose.pos[2] = Math.sign(P.curve) * r * (1 - Math.cos(a))
      if (P.orient !== 'none') pose.rot[1] = -Math.sign(P.curve) * a * 180 / Math.PI
    }
  }
  else if (kind === 'ring' || kind === 'helix') {
    const a = kind === 'ring' ? P.start + 90 + d * 360 / Math.max(count, 1) : j * P.step
    x = P.radius * Math.sin(a * Math.PI / 180)
    y = kind === 'helix' ? (j - (count - 1) / 2) * P.pitch : 0
    pose.pos[2] = -P.radius * Math.cos(a * Math.PI / 180)
    if (P.orient !== 'none') pose.rot[1] = -a
  }
  else if (kind === 'sphere') {
    const n = Math.max(count, 1), sy = 1 - 2 * (index + 0.5) / n, r = Math.sqrt(Math.max(0, 1 - sy * sy))
    const lon = index * 137.50776 + shift * 360 / n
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
    pose.pos[2] = (ring - shift / perRing) * P.depthStep
    if (P.orient !== 'none') pose.rot = [0, 90, a]
  }
  else if (kind === 'stack') {
    const n = Math.max(count, 1), place = ((d % n) + n) % n, u = n - place
    const p = place > n - 1 ? (n - 1) * u : place
    x = P.offset[0] * p + (place > n - 1 ? Math.sin(Math.PI * u) * P.throw : 0)
    y = P.offset[1] * p
    pose.pos[2] = p * P.depthStep
    pose.rot[2] = P.fan * (p - (count - 1) / 2)
    pose.scale *= (1 - P.shrink * 0.2) ** p
  } else {
    const s = j / Math.max(count - 1, 1)
    const a = P.start + (kind === 'circle' ? d * 360 / Math.max(count, 1)
      : kind === 'arc' ? d * P.arc / Math.max(count - 1, 1) : s * P.turns * 360)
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
  focusPose(pose, kind, d, far, P)
  ribbonPose(pose, kind, d, P)
  buildPose(pose, index, count, P)
  return pose
}

export function slotOf(clips: Clip[], child: Clip, t: number, fps: number) {
  if (child.link || !child.parent || !participates(child)) return null
  const group = trackIndex(clips).byId.get(child.parent)
  if (group?.kind !== 'group' || !group.layout) return null
  const rows = layoutRows(clips, group), index = rows.findIndex(r => r.id === child.track)
  if (index < 0) return null
  const cell = vecAt(group, 'lay.cell', t, fps).map((v, i) => i < 2 ? Math.max(1, v) : v) as Vec3
  const numbers = Object.fromEntries(DEFS.filter(d => d.type !== 'vec3').map(d => [d.path.slice(4), numAt(group, d.path, t, fps, layoutDefault(group.layout!.kind, d.path) as number)])) as Omit<LayoutParams, 'cell' | 'fitCell' | 'orient' | 'offset' | 'loop' | 'stepped' | 'ribbon'>
  const shiftAt = (time: number) => numAt(group, 'lay.shift', time, fps) + phaseAt(group, 'lay.speed', time, fps, 0, -20, 20)
  const motion = { ...numbers, stepped: group.layout.stepped }
  const scrollSpeed = group.layout.ribbon && numbers.wave && numbers.waveBySpeed
    ? (steppedShift(shiftAt(t + 0.5 / fps), motion) - steppedShift(shiftAt(t - 0.5 / fps), motion)) * fps : 0
  const pose = slotPose(group.layout.kind, index, rows.length, {
    ...numbers, cell, fitCell: group.layout.fitCell, loop: group.layout.loop, stepped: group.layout.stepped,
    shift: numbers.shift + phaseAt(group, 'lay.speed', t, fps, 0, -20, 20),
    orient: group.layout.orient, offset: vecAt(group, 'lay.offset', t, fps), ribbon: group.layout.ribbon,
    wavePhase: group.layout.ribbon && numbers.wave ? phaseAt(group, 'lay.waveSpeed', t, fps, 0.3, -5, 5) % 1 : 0, scrollSpeed,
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
