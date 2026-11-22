/// Ромбы отступа между соседями разложенного выделения, как в Figma: тянешь любой — меняются все отступы по этой оси.
/// При наведении промежуток подсвечивается, во время тяги рядом число. Один жест — один шаг отмены.
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { boxBounds } from '../../lib/align'
import { gapFromDrag, gapHandles, type GapHandle } from '../../lib/arrange'
import { holdHistory } from '../../lib/history'
import { activeLayout, arrangeSnapshot, placeSnapshot, type ArrangeSnapshot } from '../../lib/layoutActions'
import type { ClipBox } from '../../lib/project'
import { HandleLabel } from './SquareHandle'

const PINK = '#f24e9b'
interface Drag { h: GapHandle; start: number; at: number; snap: ArrangeSnapshot; release: () => void }

export function ArrangeOverlay({ boxes, k, toProject }: { boxes: ClipBox[]; k: number; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number } }) {
  const selection = useEditor(s => s.selection), layout = useEditor(s => s.selectionLayout)
  const drag = useRef<Drag | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [held, setHeld] = useState<string | null>(null)
  useEffect(() => () => { drag.current?.release(); drag.current = null }, [])
  const active = activeLayout({ selection, selectionLayout: layout })
  if (!active) return null
  const bounds = active.ids.map(id => boxes.find(b => b.id === id))
  if (bounds.some(b => !b)) return null
  const handles = gapHandles(bounds.map(b => boxBounds(b!)), active)
  const pathOf = (h: GapHandle) => h.axis === 'y' && active.kind === 'grid' ? 'gapY' : 'gap'

  const end = () => {
    drag.current?.release()
    drag.current = null
    setHeld(null)
  }
  const down = (e: PointerEvent<SVGGElement>, h: GapHandle) => {
    if (e.button !== 0) return
    e.preventDefault(); e.stopPropagation()
    const snap = arrangeSnapshot(active.ids, active.kind, active.cols)
    if (!snap) return
    const q = toProject(e)
    drag.current = { h, start: active[pathOf(h)], at: h.axis === 'x' ? q.x : q.y, snap, release: holdHistory() }
    e.currentTarget.setPointerCapture(e.pointerId)
    setHeld(h.key)
  }
  const move = (e: PointerEvent<SVGGElement>) => {
    const d = drag.current
    if (!d) return
    const q = toProject(e), L = useEditor.getState().selectionLayout
    const value = Math.max(-2000, Math.min(4000, gapFromDrag(d.start, (d.h.axis === 'x' ? q.x : q.y) - d.at, d.h.m)))
    if (value === L[pathOf(d.h)]) return
    placeSnapshot(d.snap, { kind: active.kind, gap: L.gap, gapY: L.gapY, cols: L.cols, align: L.align, [pathOf(d.h)]: value })
  }

  return <svg data-arrange-overlay={active.kind} className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">
    {handles.map(h => {
      const lit = held ? held === h.key || held[0] === h.key[0] : hover === h.key
      const g = h.gap, x0 = Math.min(g.x0, g.x1) * k, y0 = Math.min(g.y0, g.y1) * k
      return lit && <rect key={`gap-${h.key}`} x={x0} y={y0} width={Math.abs(g.x1 - g.x0) * k} height={Math.abs(g.y1 - g.y0) * k}
        fill={PINK} fillOpacity={0.16} stroke={PINK} strokeOpacity={0.6} strokeWidth={1} />
    })}
    {handles.map(h => {
      const r = 4.5, show = held ? held === h.key : hover === h.key
      return <g key={h.key} data-arrange-gap={h.key} transform={`translate(${h.x * k} ${h.y * k})`} pointerEvents="all"
        style={{ cursor: h.axis === 'x' ? 'ew-resize' : 'ns-resize' }}
        onPointerDown={e => down(e, h)} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
        onPointerEnter={() => setHover(h.key)} onPointerLeave={() => setHover(null)}>
        <title>Тяни — отступ {h.axis === 'x' ? 'по горизонтали' : 'по вертикали'} у всех</title>
        <circle r={9} fill="transparent" />
        <path d={`M0 ${-r}L${r} 0L0 ${r}L${-r} 0Z`} fill={PINK} stroke="white" strokeWidth={1} style={{ filter: 'drop-shadow(0 0 1px rgba(0, 0, 0, 0.35))' }} />
        {show && <HandleLabel text={`Отступ · ${Math.round(active[pathOf(h)])} px`} />}
      </g>
    })}
  </svg>
}
