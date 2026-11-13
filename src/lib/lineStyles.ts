/// Стили линии — быстрые кнопки, которые ставят значения свойств; отдельных режимов нет.
/// Обычная, Волнистая, Сужение, Расширение, Каллиграфия задают толщину по длине и волну, Градиент — цвет вдоль линии.
/// Стиль подсвечен, когда значения в текущем кадре совпадают с его значениями.
import { useEditor, type FxPreview } from '../store/editor'
import { valueAt } from './anim'
import { hslToRgb, rgbToHsl } from './color'
import { batchHistory } from './history'
import { paintAt, paintPath } from './paint'
import { newId } from './project'
import { patchSelectedClips, writeSelectedProp } from './selectionActions'
import type { Color, LineClip, Project } from './types'

export type LineStyleId = 'plain' | 'wavy' | 'taper' | 'widen' | 'calligraphy' | 'gradient'

export const LINE_STYLES: { id: LineStyleId; name: string; title: string }[] = [
  { id: 'plain', name: 'Обычная', title: 'Ровная толщина, без волны, один цвет' },
  { id: 'wavy', name: 'Волнистая', title: 'Волна вдоль линии: размах и длина — в «Волне»' },
  { id: 'taper', name: 'Сужение', title: 'Сходит в точку к концу' },
  { id: 'widen', name: 'Расширение', title: 'Начинается точкой и расширяется к концу' },
  { id: 'calligraphy', name: 'Каллиграфия', title: 'Сужается к обоим концам, как мазок кистью' },
  { id: 'gradient', name: 'Градиент', title: 'Цвет меняется вдоль линии: точки — в строке «Цвет»' },
]

const FLAT = { widthStart: 1, widthEnd: 1, widthTaper: 0, waveAmp: 0 }

/** Градиент для белой, серой и чёрной линии: свой цвет взять неоткуда */
const PAIR: [Color, Color] = [[0.3, 0.55, 1, 1], [1, 0.31, 0.62, 1]]

/** Значения свойств стиля. Размах и длина волны — от размера кадра, как и у новой линии. */
export function styleValues(id: LineStyleId, project: Pick<Project, 'width' | 'height'>): Record<string, number> {
  const m = Math.min(project.width, project.height)
  switch (id) {
    case 'plain': return FLAT
    case 'wavy': return { ...FLAT, waveAmp: Math.round(m * 0.02), waveLength: Math.round(m * 0.1), waveEase: 0.25 }
    case 'taper': return { ...FLAT, widthEnd: 0 }
    case 'widen': return { ...FLAT, widthStart: 0 }
    case 'calligraphy': return { ...FLAT, widthTaper: 1 }
    case 'gradient': return {}
  }
}

/** Окраска стиля: «Обычная» — один цвет, «Градиент» — вдоль линии. Уже такая — null. */
function paintPatch(c: LineClip, id: LineStyleId, time: number, fps: number): Partial<LineClip> | null {
  const p = c.strokePaint
  if (id === 'plain') return p.mode === 'solid' ? null : { strokePaint: { ...p, mode: 'solid' } }
  if (id !== 'gradient' || p.mode === 'along') return null
  if (p.stops.length >= 2) return { strokePaint: { ...p, mode: 'along' } }
  // Цветная линия — от своего цвета к соседнему по кругу оттенков, у бесцветной — своя пара
  const color = paintAt(c, 'stroke', time, fps).color, [h, s, l] = rgbToHsl(color)
  const pair: Color[] = s < 0.08 ? PAIR.map((q) => [q[0], q[1], q[2], color[3]] as Color) : [[...color] as Color, hslToRgb([h + 60, s, l], color[3])]
  const props = { ...c.props }
  const stops = pair.map((v, i) => {
    const id = newId('p')
    props[paintPath('stroke', 'color', id)] = { v, keys: [] }
    props[paintPath('stroke', 'pos', id)] = { v: i, keys: [] }
    return { id }
  })
  return { strokePaint: { ...p, mode: 'along', stops }, props }
}

/** Стиль у всех выделенных линий, одним шагом отмены. Свойства с ключами получают ключ в текущем кадре. */
export function applyLineStyle(clipId: string, id: LineStyleId) {
  const s = useEditor.getState(), fps = s.project.fps || 30
  batchHistory(() => {
    for (const [path, v] of Object.entries(styleValues(id, s.project))) writeSelectedProp(clipId, path, v)
    patchSelectedClips(clipId, (c) => (c.kind === 'line' ? paintPatch(c, id, s.time, fps) : null))
  })
}

export function lineStyleActive(c: LineClip, id: LineStyleId, time: number, fps: number, project: Pick<Project, 'width' | 'height'>) {
  const same = (values: Record<string, number>) => Object.entries(values).every(([path, v]) => Math.abs(valueAt<number>(c, path, time, fps) - v) < 1e-6)
  if (id === 'gradient') return c.strokePaint.mode === 'along'
  if (id === 'plain') return same(FLAT) && c.strokePaint.mode === 'solid'
  if (id === 'wavy') return same({ widthStart: 1, widthEnd: 1, widthTaper: 0 }) && valueAt<number>(c, 'waveAmp', time, fps) > 0
  return same(styleValues(id, project))
}

/** Просмотр стиля на холсте: значения и окраска поверх слоя, в проект и отмену не попадает. */
export function lineStylePreview(c: LineClip, id: LineStyleId, time: number, fps: number, project: Pick<Project, 'width' | 'height'>): FxPreview {
  return { clipId: c.id, values: styleValues(id, project), patch: paintPatch(c, id, time, fps) ?? undefined }
}
