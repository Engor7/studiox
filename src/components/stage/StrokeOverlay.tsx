/// Черновой след рисуем поверх исходника. В историю попадает только итоговая кривая Безье.
import { useRef, useState } from 'react'
import { useEditor } from '../../store/editor'
import { toFlat, type P2 } from '../../lib/bezier'
import { fitFreehand } from '../../lib/lineShapes'
import { editStroke, selectMask } from '../../lib/maskEdit'
import { writeProp } from '../../lib/keys'
import { maskPath } from '../../lib/props'
import { usePointerDrag, type DragPoint } from '../ui/usePointerDrag'

export function StrokeOverlay({ id, maskId, local, screen, scale, width }: {
  id: string; maskId: string; local: (e: DragPoint) => P2 | null
  screen: (x: number, y: number) => P2 | null; scale: (p: P2) => number; width: number
}) {
  const smooth = useEditor(s => s.freehandSmooth)
  const raw = useRef<P2[]>([])
  const [trail, setTrail] = useState('')
  const [cursor, setCursor] = useState<P2 | null>(null)
  const append = (e: DragPoint) => {
    const p = local(e), prev = raw.current.at(-1)
    if (prev && p && Math.hypot(p[0] - prev[0], p[1] - prev[1]) * scale(p) >= 0.5) raw.current.push(p)
  }
  const drag = usePointerDrag({
    start: e => {
      const p = local(e)
      if (!p) return null
      raw.current = [p]
      return 1 / scale(p)
    },
    move: e => {
      append(e)
      setTrail(raw.current.map(p => screen(...p)?.join(',')).join(' '))
    },
    end: (e, unit, moved, cancelled) => {
      append(e)
      const points = raw.current
      raw.current = []
      setTrail('')
      if (!moved || cancelled || points.length < 2) return
      const path = toFlat(fitFreehand(points, smooth, unit))
      editStroke(id, maskId, (c, m) => writeProp(c.id, maskPath(m.id, 'path'), path))
      selectMask(id, null)
    },
  })
  const center = cursor && screen(...cursor)
  return <>
    <rect data-draw-surface="" width="100%" height="100%" fill="transparent" pointerEvents="all" style={{ cursor: 'crosshair' }}
      {...drag} onPointerLeave={() => setCursor(null)} onPointerMove={e => {
        setCursor(local(e))
        if (raw.current.length) for (const q of e.nativeEvent.getCoalescedEvents()) append(q)
        drag.onPointerMove(e)
      }} />
    {cursor && center && <g fill="none" stroke="#ffd23f" pointerEvents="none">
      <polyline points={trail} strokeWidth={width * scale(cursor)} strokeLinecap="round" strokeLinejoin="round" opacity={0.28} />
      <polyline points={trail} strokeWidth={1.5} />
      <circle cx={center[0]} cy={center[1]} r={width * scale(cursor) / 2} />
    </g>}
  </>
}
