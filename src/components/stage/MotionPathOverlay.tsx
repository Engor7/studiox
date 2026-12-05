/// Перо и штрих используют инструменты линии; готовый путь правится обычными ручками ключей позиции.
import { useEffect } from 'react'
import { useEditor } from '../../store/editor'
import { numAt, vecAt } from '../../lib/anim'
import { fromFlat, insertPoint, removePoint, polyline, toFlat, type P2 } from '../../lib/bezier'
import { pinnedPathAt } from '../../lib/linePins'
import { frameOf, fromStage, toStage, type LayerFrame, type OverlayView } from '../../lib/layerOverlay'
import { drawFrame } from '../../lib/lineDraw'
import { fitStroke } from '../../lib/lineShapes'
import { appendMotionPoint, bindMotionLine, finishMotionPath, motionTargets, setMotionDraft } from '../../lib/motionPathActions'
import type { ClipBox } from '../../lib/project'
import { effectiveLocked } from '../../lib/tree'
import { FreeStroke } from './LineOverlay'
import { PathOverlay } from './PathOverlay'

export function MotionPathOverlay({ boxes, k, view, toProject, hidden }: { boxes: ClipBox[]; k: number; view: OverlayView | null; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }; hidden: boolean }) {
  const tool = useEditor(s => s.motionPathTool), clips = useEditor(s => s.clips), selection = useEditor(s => s.selection)
  const time = useEditor(s => s.time), project = useEditor(s => s.project)
  const clip = clips.find(c => c.id === (tool?.clipId ?? selection.at(-1)))
  useEffect(() => {
    if (!tool) return
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea, select')) return
      if (e.code === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); useEditor.setState({ motionPathTool: null }) }
      if (tool.mode === 'pen' && e.code === 'KeyZ' && (e.metaKey || e.ctrlKey) && !e.shiftKey) {
        e.preventDefault(); e.stopImmediatePropagation()
        setMotionDraft(toFlat(tool.path).slice(0, -6))
      }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [tool])
  if (hidden || !view || !clip || effectiveLocked(clips, clip)) return null
  const screen = (f: LayerFrame) => (x: number, y: number): P2 | null => { const p = toStage(f, view, x, y); return p ? [p[0] * k, p[1] * k] : null }
  if (!tool) {
    if (!clip.followPath?.orient) return null
    const f = frameOf(clip, boxes, project)
    if (!f) return null
    const a = vecAt(clip, 'anchor', time, project.fps), nose = -numAt(clip, 'followNose', time, project.fps, 0) * Math.PI / 180
    const p = screen(f)(a[0], a[1]), q = screen(f)(a[0] + Math.cos(nose), a[1] + Math.sin(nose))
    if (!p || !q) return null
    const angle = Math.atan2(q[1] - p[1], q[0] - p[0]) * 180 / Math.PI
    return <svg data-motion-nose={clip.id} className="pointer-events-none absolute inset-0 overflow-visible" width="100%" height="100%"><g transform={`translate(${p[0]} ${p[1]}) rotate(${angle})`}><path d="M18 0h19m-5-4 5 4-5 4" fill="none" stroke="#15171d" strokeWidth={4} /><path d="M18 0h19m-5-4 5 4-5 4" fill="none" stroke="var(--color-accent)" strokeWidth={1.5} /></g></svg>
  }
  const svg = (children: React.ReactNode) => <svg data-motion-path-overlay={tool.mode} className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">{children}</svg>
  if (tool.mode === 'pick') return svg(<>
    <rect width="100%" height="100%" fill="transparent" pointerEvents="all" style={{ cursor: 'crosshair' }} onPointerDown={e => { e.stopPropagation(); useEditor.setState({ motionPathTool: null }) }} />
    {motionTargets(clips, selection).map(c => {
      if (c.kind !== 'line') return null
      const f = frameOf(c, boxes, project)
      if (!f) return null
      const path = pinnedPathAt(clips, c, time, project.fps, project), pts = polyline(toFlat(path), path.closed, 96).map(p => screen(f)(...p)).filter((p): p is P2 => !!p)
      const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p.join(' ')}`).join(' ')
      return <g key={c.id}><path d={d} fill="none" stroke="var(--color-accent)" strokeWidth={1} strokeDasharray="4 4" /><path data-motion-line-target={c.id} d={d} fill="none" stroke="transparent" strokeWidth={18} pointerEvents="stroke" style={{ cursor: 'crosshair' }} onPointerDown={e => { e.preventDefault(); e.stopPropagation(); bindMotionLine(clip.id, c.id) }} /></g>
    })}
  </>)
  const frame = drawFrame(project), local = (e: { clientX: number; clientY: number }) => { const p = toProject(e); return fromStage(frame, view, p.x, p.y) }
  if (tool.mode === 'free') return svg(<FreeStroke frame={frame} view={view} k={k} toScreen={screen(frame)} fromPointer={local} exact onStroke={(pts, unit) => finishMotionPath(fitStroke(pts, Math.min(1, unit)))} />)
  const flat = toFlat(tool.path)
  return svg(<PathOverlay value={flat} closed={tool.path.closed} drawing color="var(--color-accent)" toScreen={screen(frame)} fromPointer={local}
    onChange={v => setMotionDraft(v)} onAppend={appendMotionPoint}
    onInsert={(s, u) => setMotionDraft(insertPoint(flat, s, u))}
    onRemove={ids => setMotionDraft([...ids].sort((a, b) => b - a).reduce((v, i) => removePoint(v, i), flat))}
    onClose={() => finishMotionPath(fromFlat(flat, true))} onFinish={() => finishMotionPath()}
    onExit={() => useEditor.setState({ motionPathTool: null })} onDelete={() => useEditor.setState({ motionPathTool: null })} />)
}
