/// Своя кривая и линия-источник в координатах текста; никаких зависимостей от интерфейса и кэшей по id.
import { valueAt } from './anim'
import { fromFlat } from './bezier'
import { linePathAt } from './contour'
import { applyDir, applyMat4, invMat4, mulMat4, worldMat4 } from './transform'
import type { Clip, PathValue, TextClip } from './types'

export function textCurve(c: TextClip, t: number, fps: number, clips: Clip[] = [], size = { width: 1920, height: 1080 }) {
  if (c.textPath === 'own') return fromFlat(valueAt<PathValue>(c, 'tpPath', t, fps, []), c.pathClosed)
  const line = c.textPath === 'layer' && clips.find(x => x.id === c.pathLine)
  if (!line || line.kind !== 'line') return null
  const inv = invMat4(worldMat4(clips, c, t, fps, size))
  if (!inv) return null
  const m = mulMat4(inv, worldMat4(clips, line, t, fps, size))
  const path = linePathAt(line, t, fps)
  return { ...path, points: path.points.map(q => ({ p: applyMat4(m, ...q.p, 0).slice(0, 2) as [number, number],
    i: applyDir(m, ...q.i, 0).slice(0, 2) as [number, number], o: applyDir(m, ...q.o, 0).slice(0, 2) as [number, number] })) }
}
