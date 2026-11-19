/// Выбор формы строки: сразу пригодные размеры, через обычные свойства и историю.
import { useEditor } from '../store/editor'
import { measureText, textParams, textPathGeometry } from '../render/text'
import { batchHistory, holdHistory } from './history'
import { writeProp } from './keys'
import { selectedClips } from './selection'
import { createTextPath, type TextPathKind } from './textPath'
import { insertPoint, removePoint, toFlat, type P2 } from './bezier'
import { fitStroke } from './lineShapes'
import { mapContour } from './contour'
import { newKeyId } from './anim'
import type { PathValue } from './types'
import { effectiveLocked } from './tree'
import { canCut } from './project'
import type { Clip, TextClip } from './types'

export function ringSubject(clip: TextClip, clips: Clip[]) {
  return clips.slice(0, clips.findIndex(c => c.id === clip.id)).reverse().find(c => canCut(c) && c.cutout?.applied && c.start < clip.start + clip.duration && c.start + c.duration > clip.start) ?? null
}

export function setRingBehind(id: string, enabled: boolean) {
  const s = useEditor.getState()
  batchHistory(() => {
    for (const c of selectedClips(id)) if (c.kind === 'text') s.updateClip(c.id, { ringBehind: enabled ? ringSubject(c, s.clips)?.id ?? null : null })
  })
}

export function setTextPath(id: string, kind: TextPathKind) {
  batchHistory(() => {
    const s = useEditor.getState(), fps = s.project.fps || 30
    for (const c of selectedClips(id)) {
      if (c.kind !== 'text' || c.textPath === kind) continue
      if (kind === 'own') {
        const g = textPathGeometry(c, s.time, fps, s.clips, s.project)
        const map = createTextPath({ ...g.params.path!, kind: c.textPath, shift: 0 }, g.width)
        const samples: P2[] = Array.from({ length: 401 }, (_, i) => { const q = map.point((i / 400 - 0.5) * g.width); return [q.x, q.y] })
        const path = fitStroke(samples, 0.04)
        const closed = c.textPath === 'circle'
        if (closed && path.points.length > 2) {
          const last = path.points.pop()!
          path.points[0].i = last.i
        }
        s.updateClip(c.id, { textPath: kind, pathClosed: closed, pathFit: c.pathFit, pathEnds: 'extend', pathUpright: c.textPath === 'wave' && c.pathUpright })
        writeProp(c.id, 'tpPath', toFlat(path))
        continue
      }
      const p = textParams(c, s.time, fps), width = measureText(c, p).w - p.strokeW * 2
      s.updateClip(c.id, { textPath: kind, pathFit: kind === 'circle' || kind === 'ring', ...(kind === 'layer' ? { pathUpright: false } : {}) })
      const rows = c.text.split('\n').length
      const radius = Math.min(s.project.width * 0.30, Math.max(p.px * 2, width / (Math.PI * 2)))
      const defaults = kind === 'ring' ? { tpRadius: radius, tpTilt: 20, tpSpin: 30, tpRotation: 0, ...(width > radius * Math.PI * 2 ? { fontSize: p.px * radius * Math.PI * 2 / width } : {}) }
        : kind === 'circle' ? { tpRadius: Math.max(p.px * 2, width / (Math.PI * 2)) + (rows - 1) * p.px * p.lineK / 2 }
        : kind === 'wave' ? { tpHeight: p.px * 0.35, tpWavelength: Math.max(p.px, width / 2) }
        : kind === 'arc' ? { tpLength: width } : {}
      for (const [path, value] of Object.entries(defaults)) {
        if (!c.props[path]?.keys.length) writeProp(c.id, path, value)
      }
    }
  })
  if (kind === 'own') useEditor.setState({ textCurveTool: { clipId: id, mode: 'edit' }, lineEdit: null })
  else useEditor.setState({ textCurveTool: null })
}

export function bindTextLine(id: string, pathLine: string | null) {
  const s = useEditor.getState()
  if (pathLine && !s.clips.some(c => c.id === pathLine && c.kind === 'line')) return
  batchHistory(() => {
    for (const c of selectedClips(id)) if (c.kind === 'text') s.updateClip(c.id, { textPath: 'layer', pathLine, pathFit: false, pathEnds: 'hide', pathUpright: false })
  })
  useEditor.setState({ textCurveTool: null })
}

export function editTextContour(id: string, fn: (v: PathValue) => PathValue) {
  const s = useEditor.getState(), c = s.clips.find(c => c.id === id)
  if (c?.kind !== 'text' || effectiveLocked(s.clips, c)) return
  const next = mapContour(c, 'tpPath', fn)
  s.updateClip(id, { props: next.props })
}

export const insertTextPoint = (id: string, s: number, u: number) => editTextContour(id, v => insertPoint(v, s, u))
export const removeTextPoints = (id: string, indices: number[]) => editTextContour(id, v => [...indices].sort((a, b) => b - a).reduce((p, i) => removePoint(p, i), v))
export const appendTextPoint = (id: string, x: number, y: number) => editTextContour(id, v => [...v, x, y, 0, 0, 0, 0])

let releasePen: (() => void) | null = null
export function drawTextPath(id: string) {
  finishTextPath()
  const s = useEditor.getState(), c = s.clips.find(c => c.id === id)
  if (c?.kind !== 'text' || effectiveLocked(s.clips, c)) return
  releasePen = holdHistory()
  s.updateClip(id, { textPath: 'own', pathClosed: false, pathFit: false, pathEnds: 'hide', pathUpright: false, props: { ...c.props, tpPath: { v: [], keys: [] } } })
  writeProp(id, 'tpShift', 0)
  useEditor.setState({ textCurveTool: { clipId: id, mode: 'pen' }, lineEdit: null })
}

export function finishTextPath() {
  const tool = useEditor.getState().textCurveTool
  if (tool?.mode === 'pen') useEditor.setState({ textCurveTool: { ...tool, mode: 'edit' } })
  releasePen?.()
  releasePen = null
}

useEditor.subscribe((s, prev) => {
  if (s.textCurveTool && (!s.selection.includes(s.textCurveTool.clipId) || !s.clips.some(c => c.id === s.textCurveTool!.clipId))) useEditor.setState({ textCurveTool: null })
  if (prev.textCurveTool?.mode === 'pen' && s.textCurveTool?.mode !== 'pen') { releasePen?.(); releasePen = null }
})

/** Проезд целой фразы: крайний глиф в первом и последнем кадре уже за концом пути. */
export function runTextPath(id: string) {
  batchHistory(() => {
    const s = useEditor.getState(), fps = s.project.fps || 30
    for (const c of selectedClips(id)) {
      if (c.kind !== 'text') continue
      const g = textPathGeometry(c, s.time, fps, s.clips, s.project)
      if (!g.params.path) continue
      const map = createTextPath({ ...g.params.path, shift: 0 }, g.width)
      const positions = g.points.map(p => p.s * map.factor)
      const start = map.point(0), anchor = 'distance' in start ? start.distance as number : map.span / 2
      const pad = g.params.px
      const a = -anchor - Math.max(...positions) - pad, b = map.span - anchor - Math.min(...positions) + pad
      const keys = [a, b].map((v, i) => ({ id: newKeyId(), f: c.animIn + (i ? Math.max(1, Math.round(c.duration * fps) - 1) : 0), v, ease: { kind: 'linear' as const } }))
      s.updateClip(c.id, { props: { ...c.props, tpShift: { v: a, keys } } })
    }
  })
}
