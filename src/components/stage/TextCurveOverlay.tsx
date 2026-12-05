/// Текст правится тем же пером, что линия и маска. Пипетка сохраняет выделение текста.
import { useEffect } from 'react'
import { useEditor } from '../../store/editor'
import { valueAt } from '../../lib/anim'
import { polyline, toFlat, type P2 } from '../../lib/bezier'
import { pinnedPathAt } from '../../lib/linePins'
import { frameOf, fromStage, toStage, type LayerFrame, type OverlayView } from '../../lib/layerOverlay'
import { writeProp } from '../../lib/keys'
import { appendTextPoint, bindTextLine, finishTextPath, insertTextPoint, removeTextPoints } from '../../lib/textPathActions'
import type { ClipBox } from '../../lib/project'
import type { PathValue } from '../../lib/types'
import { effectiveLocked } from '../../lib/tree'
import { PathOverlay } from './PathOverlay'

export function TextCurveOverlay({ boxes, k, view, toProject, hidden }: { boxes: ClipBox[]; k: number; view: OverlayView | null; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }; hidden: boolean }) {
  const tool = useEditor(s => s.textCurveTool)
  const clips = useEditor(s => s.clips), time = useEditor(s => s.time), project = useEditor(s => s.project)
  const clip = clips.find(c => c.id === tool?.clipId)
  useEffect(() => {
    if (!tool) return
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea, select')) return
      if (e.code === 'Escape' && tool.mode === 'pick') { e.preventDefault(); e.stopImmediatePropagation(); useEditor.setState({ textCurveTool: null }) }
      if (tool.mode === 'pen' && e.code === 'KeyZ' && (e.metaKey || e.ctrlKey) && !e.shiftKey) {
        e.preventDefault(); e.stopImmediatePropagation()
        const c = useEditor.getState().clips.find(c => c.id === tool.clipId)
        const v = c && valueAt<PathValue>(c, 'tpPath', time, project.fps, [])
        if (v?.length) removeTextPoints(tool.clipId, [v.length / 6 - 1])
      }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [tool, time, project.fps])
  if (hidden || !tool || !view || clip?.kind !== 'text' || effectiveLocked(clips, clip)) return null
  const screen = (f: LayerFrame) => (x: number, y: number): P2 | null => { const q = toStage(f, view, x, y); return q ? [q[0] * k, q[1] * k] : null }
  if (tool.mode === 'pick') return <svg data-text-curve-overlay="pick" className="pointer-events-none absolute inset-0 overflow-visible" width="100%" height="100%">
    <rect width="100%" height="100%" fill="transparent" pointerEvents="all" style={{ cursor: 'crosshair' }} onPointerDown={e => { e.stopPropagation(); useEditor.setState({ textCurveTool: null }) }} />
    {clips.filter(c => c.kind === 'line').map(c => {
      if (c.kind !== 'line') return null
      const f = frameOf(c, boxes, project)
      if (!f) return null
      const path = pinnedPathAt(clips, c, time, project.fps, project)
      const pts = polyline(toFlat(path), path.closed, 64).map(p => screen(f)(...p)).filter((p): p is P2 => !!p)
      const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p.join(' ')}`).join(' ')
      return <g key={c.id}><path d={d} fill="none" stroke="var(--color-accent)" strokeWidth={1} strokeDasharray="4 4" /><path data-text-line-target={c.id} d={d} fill="none" stroke="transparent" strokeWidth={18} pointerEvents="stroke" style={{ cursor: 'crosshair' }} onPointerDown={e => { e.preventDefault(); e.stopPropagation(); bindTextLine(clip.id, c.id) }} /></g>
    })}
  </svg>
  if (clip.textPath !== 'own') return null
  const f = frameOf(clip, boxes, project)
  if (!f) return null
  const v = valueAt<PathValue>(clip, 'tpPath', time, project.fps, [])
  return <svg data-text-curve-overlay={tool.mode} className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">
    <PathOverlay key={clip.id} value={v} closed={clip.pathClosed} drawing={tool.mode === 'pen'} color="var(--color-accent)"
      toScreen={screen(f)} fromPointer={e => { const q = toProject(e); return fromStage(f, view, q.x, q.y) }}
      onChange={v => writeProp(clip.id, 'tpPath', v)} onAppend={(x, y) => appendTextPoint(clip.id, x, y)}
      onInsert={(s, u) => insertTextPoint(clip.id, s, u)} onRemove={indices => removeTextPoints(clip.id, indices)}
      onClose={() => { useEditor.getState().updateClip(clip.id, { pathClosed: true }); finishTextPath() }} onFinish={finishTextPath}
      onExit={() => useEditor.setState({ textCurveTool: null })}
      onDelete={() => { removeTextPoints(clip.id, Array.from({ length: v.length / 6 }, (_, i) => i)); useEditor.setState({ textCurveTool: null }) }} />
  </svg>
}
