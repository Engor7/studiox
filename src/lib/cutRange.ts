/// Вырез у составного клипа (2026-12-08): части одного файла внутри составного клипа вырезаются вместе. Окно выреза
/// открывается на одной части, но её объект на время окна тянется на все кадры файла от первой части до последней —
/// трекер проходит весь клип за раз. После окна объекты копируются в остальные части (маски общие, ничего не
/// пересчитывается), а каждая часть снова видит только свой отрезок (остальное — в запасе масок).
import { useEditor } from '../store/editor'
import { clipFrameRange } from './project'
import { sameFileParts } from './sameFile'
import type { VideoAsset, VideoClip } from './types'

const st = () => useEditor.getState()

/** Части того же файла в том же составном клипе, по времени (с самим слоем). Не в составном — только он. */
export const cutSiblings = sameFileParts

/** Кадры файла, которые считает вырез слоя: отрезок слоя, а в окне выреза у части составного клипа — всех его частей файла. */
export function cutFrameRange(c: VideoClip, a: VideoAsset): [number, number] {
  const s = st()
  if (s.cut.clipId !== c.id) return clipFrameRange(c, a)
  const parts = cutSiblings(s.clips, c)
  const ranges = parts.map((p) => clipFrameRange(p, a))
  return [Math.min(...ranges.map((r) => r[0])), Math.max(...ranges.map((r) => r[1]))]
}

/** Кадры файла внутри cutFrameRange, которых нет в ролике (вырезанные паузы): [a, b] включительно. */
export function cutGaps(c: VideoClip, a: VideoAsset): [number, number][] {
  const parts = cutSiblings(st().clips, c)
  if (parts.length < 2 || st().cut.clipId !== c.id) return []
  const ranges = parts.map((p) => clipFrameRange(p, a)).sort((x, y) => x[0] - y[0])
  const out: [number, number][] = []
  for (let i = 1; i < ranges.length; i++) if (ranges[i][0] > ranges[i - 1][1] + 1) out.push([ranges[i - 1][1] + 1, ranges[i][0] - 1])
  return out
}
