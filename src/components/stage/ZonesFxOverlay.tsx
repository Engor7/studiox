/// Начала зон эффекта («Изгиб») в плоскости цели: две пунктирные линии поперёк оси. Тянешь любую — ширина зоны меняется у обоих краёв сразу.
import { useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { valueAt } from '../../lib/anim'
import { writeProp } from '../../lib/keys'
import { fromStage, toStage, type LayerFrame, type OverlayView } from '../../lib/layerOverlay'
import { fxPath } from '../../lib/props'
import { renderTime } from '../../lib/timecode'
import type { Clip, Effect } from '../../lib/types'
import { effectDef } from '../../render/effects'

type P2 = [number, number]

export function ZonesFxOverlay({ clip, effect, frame, view, k, toProject, time, fps }: { clip: Clip; effect: Effect; frame: LayerFrame; view: OverlayView; k: number; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }; time: number; fps: number }) {
  const drag = useRef<{ side: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  const def = effectDef(effect.type)!
  const keys = def.canvas!.zones!
  const t = renderTime(time, fps)
  const param = (key: string) => def.params.find((p) => p.key === key)!
  const val = (key: string) => {
    const p = param(key)
    return Math.min(p.max ?? Infinity, Math.max(p.min ?? -Infinity, valueAt<number>(clip, fxPath(effect.type, effect.id, key), t, fps, p.def as number)))
  }
  const w = frame.x1 - frame.x0, h = frame.y1 - frame.y0
  if (w <= 0 || h <= 0) return null
  const vertical = val(keys.axis) >= 0.5
  const zone = val(keys.width)
  const sides = Math.round(val(keys.sides))
  const len = vertical ? h : w
  // Линия начала зоны: у начала оси (−1) и у конца (+1), в единицах плоскости
  const line = (side: number): [P2, P2] => {
    const at = side < 0 ? zone * len : len - zone * len
    return vertical ? [[frame.x0, frame.y0 + at], [frame.x1, frame.y0 + at]] : [[frame.x0 + at, frame.y0], [frame.x0 + at, frame.y1]]
  }
  const S = (p: P2): P2 | null => {
    const q = toStage(frame, view, p[0], p[1])
    return q ? [q[0] * k, q[1] * k] : null
  }
  const down = (e: RPointerEvent<SVGElement>, side: number) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { side }
    setDragging(true)
  }
  const move = (e: RPointerEvent<SVGElement>) => {
    const d = drag.current
    const p = d && toProject(e)
    const l = p && fromStage(frame, view, p.x, p.y)
    if (!d || !l) return
    const pos = vertical ? l[1] - frame.y0 : l[0] - frame.x0
    const p0 = param(keys.width)
    // Ширина — от того края, чья линия в руке; у обоих краёв одна и та же
    const z = d.side < 0 ? pos / len : (len - pos) / len
    writeProp(clip.id, fxPath(effect.type, effect.id, keys.width), Math.min(p0.max ?? 0.5, Math.max(p0.min ?? 0, Math.round(z * 1000) / 1000)))
  }
  const end = () => { drag.current = null; setDragging(false) }
  const handlers = { onPointerMove: move, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end }
  const shown = [-1, 1].filter((s) => sides === 0 || (s < 0 ? sides === 1 : sides === 2))
  return <svg data-fx-overlay={effect.id} className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">
    {shown.map((side) => {
      const [a, b] = line(side).map(S)
      if (!a || !b) return null
      const pts = `${a.join(',')} ${b.join(',')}`
      return <g key={side} data-fx-zone={side < 0 ? 'start' : 'end'} pointerEvents="all" style={{ cursor: vertical ? 'ns-resize' : 'ew-resize' }} onPointerDown={(e) => down(e, side)} {...handlers}>
        <polyline points={pts} fill="none" stroke="transparent" strokeWidth={12} />
        <polyline points={pts} fill="none" stroke="#111" strokeWidth={3} strokeOpacity={0.55} />
        <polyline points={pts} fill="none" stroke="#fff" strokeWidth={dragging ? 1.5 : 1} strokeDasharray="5 4" />
        <title>Начало зоны изгиба · тяни — ширина у обоих краёв</title>
      </g>
    })}
  </svg>
}
