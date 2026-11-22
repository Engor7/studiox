/// Размер карточки при масштабе 100%, единицы проекта: от него считается вписывание в «Размер карточки».
/// Размеры файлов приходят из стора через setCardAssets: модуль общего пути матриц не импортирует стор.
import { vecAt } from '../anim'
import { baseSize, modelSide } from '../project'
import { stageBoxes } from '../layerOverlay'
import { measureText, textParams } from '../../render/text'
import type { Clip } from '../types'

type Dims = { width: number; height: number } | undefined
let assetDims: (id: string) => Dims = () => undefined

export const setCardAssets = (fn: (id: string) => Dims) => { assetDims = fn }

/** Ширина и высота слоя без его собственного масштаба. Неизвестный размер — null: карточка займёт весь размер. */
export function cardSize(c: Clip, t: number, fps: number, project: { width: number; height: number }): [number, number] | null {
  if (c.kind === 'image' || c.kind === 'video') {
    const a = assetDims(c.assetId)
    if (!a || !(a.width > 0) || !(a.height > 0)) return null
    const b = baseSize(a, project as Parameters<typeof baseSize>[1])
    return [b.w, b.h]
  }
  if (c.kind === 'model') {
    const m = modelSide(project)
    return [m, m]
  }
  if (c.kind === 'shape') {
    const s = vecAt(c, 'size', t, fps)
    return s[0] > 0 && s[1] > 0 ? [s[0], s[1]] : null
  }
  if (c.kind === 'text') {
    const m = measureText(c, textParams(c, t, fps))
    return m.w > 0 && m.h > 0 ? [m.w, m.h] : null
  }
  // Линии и вложенные папки: рамка последнего кадра холста. Она не зависит от места в карусели
  const b = stageBoxes().find(x => x.id === c.id)
  return b && b.x1 > b.x0 && b.y1 > b.y0 ? [b.x1 - b.x0, b.y1 - b.y0] : null
}
