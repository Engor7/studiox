/// Фон — фигура во весь кадр с эффектом из раздела «Фон», в самом низу стопки.
import { EFFECTS } from '../render/effects'
import { useEditor } from '../store/editor'
import { addEffect } from './effects'
import { batchHistory } from './history'
import { newShapeClip, projectDuration } from './project'
import type { Value } from './types'

export const backgroundTypes = () => EFFECTS.filter((d) => d.category === 'Фон')

export function addBackground(type: string, values: Record<string, Value> = {}): string | null {
  if (!backgroundTypes().some((d) => d.type === type)) return null
  const s = useEditor.getState()
  const c = newShapeClip(s.project, 0, { name: 'Фон', duration: Math.max(5, projectDuration(s.clips)) }, {
    // Эти фоны сами задают прозрачность. Цвет фигуры не должен заполнять просветы.
    size: [s.project.width, s.project.height, 0], radius: 0, fill: [0.05, 0.06, 0.09, ['bgSunburst', 'bgGrainGradient', 'bgNeuroNoise'].includes(type) ? 0 : 1], strokeWidth: 0,
  })
  batchHistory(() => {
    // Фон относится ко всему кадру, даже когда выбран слой внутри папки.
    s.setSelection([])
    s.addClip(c)
    s.moveClipTo(c.id, 0)
    addEffect(c.id, type, values)
  })
  return c.id
}
