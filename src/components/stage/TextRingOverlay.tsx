/// Эллипс кольца проецируется из 3D той же камерой, что и буквы.
import { useEffect, useRef, type PointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { holdHistory } from '../../lib/history'
import { writeProp } from '../../lib/keys'
import { fromStage, type LayerFrame, type OverlayView } from '../../lib/layerOverlay'
import { applyDir, applyMat4, invMat4, parentMat4 } from '../../lib/transform'
import { toScreen } from '../../lib/space'
import { vecAt } from '../../lib/anim'
import type { TextClip } from '../../lib/types'
import { ringPoint, textRing, type TextRing } from '../../render/textRing'

type Handle = 'radius' | 'tilt-front' | 'tilt-back' | 'center'
interface Drag { kind: Handle; ring: TextRing; frame: LayerFrame; x: number; y: number; local: [number, number]; position: [number, number, number]; release: () => void }

export function TextRingOverlay({ clip, frame, view, k, toProject }: { clip: TextClip; frame: LayerFrame; view: OverlayView; k: number; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number } }) {
  const time = useEditor(s => s.time), fps = useEditor(s => s.project.fps)
  const drag = useRef<Drag | null>(null)
  const end = () => { const d = drag.current; drag.current = null; d?.release() }
  useEffect(() => end, [clip.id])
  const ring = textRing(clip, time, fps)
  const point = (r: TextRing, angle: number) => {
    const p = ringPoint({ ...r, rotation: 0 }, angle * r.radius)
    return toScreen(view.pose, applyMat4(frame.m4, ...p), view.project)
  }
  const center = toScreen(view.pose, applyMat4(frame.m4, 0, 0, 0), view.project)
  const down = (e: PointerEvent<SVGElement>, kind: Handle) => {
    if (e.button !== 0) return
    const q = toProject(e), local = fromStage(frame, view, q.x, q.y)
    if (!local) return
    e.preventDefault(); e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { kind, ring, frame, ...q, local, position: vecAt(clip, 'position', time, fps), release: holdHistory() }
  }
  const move = (e: PointerEvent<SVGElement>) => {
    const d = drag.current
    if (!d) return
    const q = toProject(e), local = fromStage(d.frame, view, q.x, q.y)
    if (!local) return
    if (d.kind === 'radius') writeProp(clip.id, 'tpRadius', Math.max(1, d.ring.radius + local[0] - d.local[0]))
    else if (d.kind === 'center') {
      const s = useEditor.getState(), inverse = invMat4(parentMat4(s.clips, clip, time, fps, s.project))
      if (!inverse) return
      const world = applyDir(d.frame.m4, local[0] - d.local[0], local[1] - d.local[1], 0), delta = applyDir(inverse, ...world)
      writeProp(clip.id, 'position', d.position.map((v, i) => v + delta[i]))
    } else {
      const a = d.kind === 'tilt-front' ? 0 : Math.PI, start = point(d.ring, a)
      const target = { x: start.x + q.x - d.x, y: start.y + q.y - d.y }
      const error = (tilt: number) => { const p = point({ ...d.ring, tilt: tilt * Math.PI / 180 }, a); return (p.x - target.x) ** 2 + (p.y - target.y) ** 2 }
      let best = 0, min = Infinity
      for (let tilt = -85; tilt <= 85; tilt++) { const e = error(tilt); if (e < min) { min = e; best = tilt } }
      let lo = Math.max(-85, best - 1), hi = Math.min(85, best + 1)
      for (let i = 0; i < 20; i++) { const a = (lo * 2 + hi) / 3, b = (lo + hi * 2) / 3; if (error(a) < error(b)) hi = b; else lo = a }
      writeProp(clip.id, 'tpTilt', (lo + hi) / 2)
    }
  }
  const handlers = { onPointerMove: move, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end }
  const guide = Array.from({ length: 161 }, (_, i) => { const p = point(ring, i / 160 * Math.PI * 2); return p.depth > 0 ? `${p.x * k},${p.y * k}` : '' }).join(' ')
  const knob = (kind: Handle, p: { x: number; y: number }, title: string) => <g data-text-ring-handle={kind} transform={`translate(${p.x * k} ${p.y * k})`} pointerEvents="all" style={{ cursor: kind === 'center' ? 'move' : kind === 'radius' ? 'ew-resize' : 'ns-resize' }} onPointerDown={e => down(e, kind)} {...handlers}>
    <circle r={12} fill="transparent" /><path d="M0 -5 5 0 0 5 -5 0Z" fill="white" stroke="#161820" strokeWidth={1.5} /><title>{title}</title>
  </g>
  return <svg data-text-ring-overlay={clip.id} className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">
    <polyline points={guide} fill="none" stroke="#111" strokeWidth={3} strokeOpacity={0.5} />
    <polyline data-text-ring-guide="" points={guide} fill="none" stroke="white" strokeWidth={1} strokeDasharray="3 4" strokeOpacity={0.8} />
    {knob('center', center, 'Центр кольца')}
    {knob('radius', point(ring, Math.PI / 2), 'Радиус · тяни край')}
    {knob('tilt-front', point(ring, 0), 'Наклон · тяни низ')}
    {knob('tilt-back', point(ring, Math.PI), 'Наклон · тяни верх')}
  </svg>
}
