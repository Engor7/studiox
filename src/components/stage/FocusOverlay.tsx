/// Ручка фокуса блока «Глубина»: линия, где плоскость фокуса режет слой или путь карусели. Тянуть — фокус встаёт на глубину под курсором.
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { beginFocusDrag, focusLines, focusOwner } from '../../lib/depthFocus'
import { toScreen } from '../../lib/space'
import { effectiveLocked, isVisibleAt } from '../../lib/tree'
import { renderTime } from '../../lib/timecode'
import type { OverlayView } from '../../lib/layerOverlay'
import type { ClipBox } from '../../lib/project'
import type { Vec3 } from '../../lib/types'

export function FocusOverlay({ view, k, toProject, boxes, hidden }: { view: OverlayView; k: number; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }; boxes: ClipBox[]; hidden: boolean }) {
  const clips = useEditor(s => s.clips), selection = useEditor(s => s.selection), time = useEditor(s => s.time), fps = useEditor(s => s.project.fps)
  const drag = useRef<ReturnType<typeof beginFocusDrag>>(null)
  const [active, setActive] = useState(false)
  const [hover, setHover] = useState(false)
  const clip = selection.length === 1 ? clips.find(c => c.id === selection[0]) : null
  const end = () => { drag.current?.end(); drag.current = null; setActive(false) }
  useEffect(() => () => { drag.current?.end(); drag.current = null }, [clip?.id, hidden])
  if (hidden || !clip || effectiveLocked(clips, clip) || !isVisibleAt(clips, clip, time)) return null
  const t = renderTime(time, fps), owner = focusOwner(clips, clip, t, fps, view.project, boxes)
  if (!owner) return null
  const lines = focusLines(owner)
  if (!lines.length) return null
  const screen = (p: Vec3) => { const q = toScreen(view.pose, p, view.project); return { x: q.x * k, y: q.y * k, depth: q.depth } }
  const shown = lines.map(([a, b]) => [screen(a), screen(b)]).filter(([a, b]) => a.depth > 1 && b.depth > 1)
  if (!shown.length) return null
  // Ручка — на самой длинной линии, на трети от левого конца: середину занимают ручка рамки и стрелки 3D
  const [p0, p1] = shown.reduce((m, l) => Math.hypot(l[1].x - l[0].x, l[1].y - l[0].y) > Math.hypot(m[1].x - m[0].x, m[1].y - m[0].y) ? l : m)
  const [a, b] = p0.x <= p1.x ? [p0, p1] : [p1, p0]
  const mid = { x: a.x + (b.x - a.x) * 0.3, y: a.y + (b.y - a.y) * 0.3 }
  const value = Math.round((owner.focus - owner.near) / (owner.far - owner.near) * 100)
  const label = `Фокус · ${value}%`
  const down = (e: PointerEvent<SVGElement>) => {
    if (e.button !== 0) return
    e.preventDefault(); e.stopPropagation()
    drag.current = beginFocusDrag(clip.id, boxes, view.pose, view.project)
    if (drag.current) { e.currentTarget.setPointerCapture(e.pointerId); setActive(true) }
  }
  const handlers = { onPointerDown: down, onPointerMove: (e: PointerEvent<SVGElement>) => drag.current?.move(toProject(e)), onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end, onPointerEnter: () => setHover(true), onPointerLeave: () => setHover(false) }
  return <svg data-focus-overlay={clip.id} className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">
    {shown.map(([p, q], i) => <g key={i}>
      <line x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke="#ffd166" strokeWidth={1.5} strokeOpacity={0.9} strokeDasharray="6 4" />
      <line data-focus-line="" x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke="transparent" strokeWidth={9} pointerEvents="stroke" style={{ cursor: 'ns-resize' }} {...handlers} />
    </g>)}
    <g data-focus-handle="" transform={`translate(${mid.x} ${mid.y})`} pointerEvents="all" style={{ cursor: 'ns-resize' }} {...handlers}>
      <circle r={11} fill="transparent" />
      <circle r={5} fill="#ffd166" stroke="#272936" strokeWidth={1.5} />
      <title>Фокус: тяни по слою — резкость встанет на эту глубину</title>
      {(active || hover) && <g transform="translate(13 -26)" pointerEvents="none">
        <rect width={label.length * 6.4 + 16} height={22} rx={6} fill="#14161e" fillOpacity={0.95} />
        <text x={8} y={15} fill="white" fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }}>{label}</text>
      </g>}
    </g>
  </svg>
}
