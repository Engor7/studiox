/// Одна команда выравнивания — один шаг отмены, запись позиции общим путём ключей и разделённых осей.
import { useEditor } from '../store/editor'
import { alignCandidates, alignFolder, alignItem, alignmentShifts, boxBounds, parentShift, unionBounds, type AlignCommand, type AlignReference } from './align'
import { baseAt, editFrame } from './anim'
import { checkpoint } from './history'
import { writeProp } from './keys'
import { stageBoxes } from './layerOverlay'
import type { Vec3 } from './types'

export function alignSelected(command: AlignCommand, reference: AlignReference) {
  const s = useEditor.getState()
  if (s.space.mode !== 'frame') return
  const boxes = stageBoxes()
  const candidates = alignCandidates(s.clips, s.selection, s.time)
  const items = candidates.flatMap(c => {
    const box = boxes.find(b => b.id === c.id)
    const item = box && alignItem(box, boxes, s.project)
    return item ? [item] : []
  })
  if (!items.length || ((command === 'distributeX' || command === 'distributeY') && items.length < 3)) return
  const folder = alignFolder(s.clips, s.selection)
  const folderBox = folder && boxes.find(b => b.id === folder.id)
  const target = reference === 'frame' ? { x0: 0, y0: 0, x1: s.project.width, y1: s.project.height }
    : reference === 'folder' ? folderBox && boxBounds(folderBox) : s.selection.length >= 2 && unionBounds(items.map(i => i.bounds))
  if (!target) return
  const shifts = alignmentShifts(items, command, target)
  checkpoint()
  for (const c of candidates) {
    const shift = shifts.get(c.id)
    if (!shift || Math.hypot(...shift) < 1e-8) continue
    const delta = parentShift(s.clips, c, s.time, s.project.fps, s.project, shift)
    if (!delta) continue
    const base = baseAt(c, 'position', editFrame(c, s.time, s.project.fps)) as Vec3
    writeProp(c.id, 'position', base.map((v, i) => v + delta[i]) as Vec3)
  }
  checkpoint()
}
