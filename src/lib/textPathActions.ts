/// Выбор формы строки: сразу пригодные размеры, через обычные свойства и историю.
import { useEditor } from '../store/editor'
import { measureText, textParams } from '../render/text'
import { batchHistory } from './history'
import { writeProp } from './keys'
import { selectedClips } from './selection'
import type { TextPathKind } from './textPath'

export function setTextPath(id: string, kind: TextPathKind) {
  batchHistory(() => {
    const s = useEditor.getState(), fps = s.project.fps || 30
    for (const c of selectedClips(id)) {
      if (c.kind !== 'text' || c.textPath === kind) continue
      const p = textParams(c, s.time, fps), width = measureText(c, p).w - p.strokeW * 2
      s.updateClip(c.id, { textPath: kind, pathFit: kind === 'circle' })
      const rows = c.text.split('\n').length
      const defaults = kind === 'circle' ? { tpRadius: Math.max(p.px * 2, width / (Math.PI * 2)) + (rows - 1) * p.px * p.lineK / 2 }
        : kind === 'wave' ? { tpHeight: p.px * 0.35, tpWavelength: Math.max(p.px, width / 2) }
        : kind === 'arc' ? { tpLength: width } : {}
      for (const [path, value] of Object.entries(defaults)) {
        if (!c.props[path]?.keys.length) writeProp(c.id, path, value)
      }
    }
  })
}
