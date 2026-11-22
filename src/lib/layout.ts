/// Раскладка выделения без папки: «В ряд», «В колонку», «Сеткой». Объёмные формы, ленты и движение — у карусели (K7).
import { numAt } from './anim'
import type { PropDef } from './props'
import type { Clip } from './types'

export type ArrangeKind = 'row' | 'column' | 'grid'
/** Выравнивание в строке: у ряда и сетки по верху, центру, низу; у колонки по левому краю, центру, правому */
export type ArrangeAlign = 'start' | 'center' | 'end'
export interface SelectionLayout {
  kind: ArrangeKind | null
  /** Порядок слоёв в раскладке: задаётся по холсту при нажатии кнопки и дальше не меняется */
  ids: string[]
  /** Отступ между настоящими краями соседей, пиксели кадра; у сетки — между столбцами */
  gap: number
  gapY: number
  cols: number
  align: ArrangeAlign
}
export type SelectionLayoutPatch = Partial<Omit<SelectionLayout, 'ids'>>

export const selectionLayoutDefaults = (): SelectionLayout => ({ kind: null, ids: [], gap: 40, gapY: 40, cols: 3, align: 'center' })

// Края старых раскладок выделения (до K7) записаны слоям свойствами: проекты открываются с тем же видом
const DEFS: PropDef[] = [
  { path: 'lay.edgeBlur', label: 'Размытие', section: 'Раскладка', type: 'number', min: 0, max: 200, step: 0.25, digits: 1, def: 0, group: 'К краям', closed: true },
  { path: 'lay.edgeSmear', label: 'Смаз', section: 'Раскладка', type: 'number', min: 0, max: 1500, step: 1, digits: 1, def: 0, group: 'К краям', closed: true },
  { path: 'lay.edgeFringe', label: 'Цветная кайма', section: 'Раскладка', type: 'percent', min: 0, max: 1, step: 0.005, digits: 1, def: 0, group: 'К краям', closed: true },
  { path: 'lay.edgeFlare', label: 'Вспышка', section: 'Раскладка', type: 'percent', min: 0, max: 2, step: 0.005, digits: 1, def: 0, group: 'К краям', closed: true },
  { path: 'lay.edgeAngle', label: 'Направление смаза', section: 'Раскладка', type: 'angle', step: 0.5, digits: 1, def: 0, group: 'К краям', closed: true },
]

const EDGE_FIELDS = { blur: 'edgeBlur', smear: 'edgeSmear', fringe: 'edgeFringe', flare: 'edgeFlare', angle: 'edgeAngle' } as const
export type LayoutEdge = Record<keyof typeof EDGE_FIELDS, number>
export const layoutDef = (path: string) => DEFS.find(d => d.path === path)
/** Строки краёв только у слоёв, где они остались от старой раскладки */
export const layoutDefs = (c: Clip) => DEFS.filter(d => c.props?.[d.path]).map(d => ({ ...d, rare: true }))

export function layerEdgeAt(c: Clip, t: number, fps: number): LayoutEdge | undefined {
  const edge = Object.fromEntries(Object.entries(EDGE_FIELDS).map(([key, name]) => [key, numAt(c, `lay.${name}`, t, fps, 0)])) as LayoutEdge
  return edge.blur > 0 || edge.smear > 0 || edge.fringe > 0 || edge.flare > 0 ? edge : undefined
}
