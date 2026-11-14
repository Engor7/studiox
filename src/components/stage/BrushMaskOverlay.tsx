/// Кисть рисует в плоскости слоя. Сэмплы руки собираются все, публикация сглаженного мазка — раз за кадр.
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { brushStroke } from '../../lib/brushStroke'
import type { P2 } from '../../lib/bezier'
import { fromStage, stageScale, toStage, type LayerFrame, type OverlayView } from '../../lib/layerOverlay'
import { selectMask, updateMask } from '../../lib/maskEdit'
import type { BrushStroke, Clip, LayerMask } from '../../lib/types'
import { usePointerDrag } from '../ui/usePointerDrag'

const COLOR = '#ffd23f'
export function BrushMaskOverlay({ clip, mask, frame, view, k, feather, toProject }: {
  clip: Clip; mask: LayerMask; frame: LayerFrame; view: OverlayView; k: number; feather: number
  toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }
}) {
  const size = useEditor(s => s.brushSize)
  const smooth = useEditor(s => s.brushSmooth)
  const [cursor, setCursor] = useState<P2 | null>(null)
  const [erase, setErase] = useState(false)
  const [hint, setHint] = useState(false)
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const alt = useRef(false)
  const active = useRef<{ raw: P2[]; base: BrushStroke[]; size: number; smooth: number; erase: boolean; unit: number; local: (e: { clientX: number; clientY: number }) => P2 | null } | null>(null)
  const local = (e: { clientX: number; clientY: number }) => { const p = toProject(e); return fromStage(frame, view, p.x, p.y) }
  const inside = (p: P2) => p[0] >= frame.x0 && p[0] <= frame.x1 && p[1] >= frame.y0 && p[1] <= frame.y1
  const append = (e: { clientX: number; clientY: number }) => {
    const d = active.current, p = d?.local(e)
    if (!d || !p) return
    const last = d.raw[d.raw.length - 1]
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= 0.5 * d.unit) d.raw.push(p)
  }
  const publish = () => {
    const d = active.current
    if (!d) return
    const stroke: BrushStroke = { pts: brushStroke(d.raw, d.size, d.smooth, d.unit), size: d.size, ...(d.erase ? { erase: true } : {}) }
    updateMask(clip.id, mask.id, { strokes: [...d.base, stroke] })
  }
  const drag = usePointerDrag({
    immediate: true,
    start: e => {
      const p = local(e)
      if (!p || !inside(p)) { selectMask(clip.id, null); return null }
      const base = mask.strokes ?? [], prev = base[base.length - 1]?.pts
      const raw: P2[] = e.shiftKey && prev?.length ? [[prev[prev.length - 2], prev[prev.length - 1]], p] : [p]
      active.current = { raw, base, size, smooth, erase: alt.current, unit: 1 / (stageScale(frame, view, p[0], p[1]) * k), local }
      return true
    },
    move: e => { append(e); publish() },
    end: e => { append(e); publish(); active.current = null },
  })
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      setErase(e.altKey)
      if (e.type !== 'keydown' || e.defaultPrevented || (e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable]') || e.metaKey || e.ctrlKey) return
      if (e.code !== 'BracketLeft' && e.code !== 'BracketRight') return
      e.preventDefault(); e.stopImmediatePropagation()
      const s = useEditor.getState()
      useEditor.setState({ brushSize: Math.min(2000, Math.max(1, Math.round(s.brushSize * (e.code === 'BracketRight' ? 1.2 : 1 / 1.2)))) })
      setHint(true)
      if (hintTimer.current) clearTimeout(hintTimer.current)
      hintTimer.current = setTimeout(() => setHint(false), 900)
    }
    const blur = () => { setErase(false); setCursor(null) }
    window.addEventListener('keydown', keys, true); window.addEventListener('keyup', keys, true); window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', keys, true); window.removeEventListener('keyup', keys, true); window.removeEventListener('blur', blur)
      if (hintTimer.current) clearTimeout(hintTimer.current)
    }
  }, [])
  const screen = (p: P2) => { const q = toStage(frame, view, ...p); return q ? [q[0] * k, q[1] * k] : null }
  const ring = (radius: number) => cursor ? Array.from({ length: 65 }, (_, i) => {
    const a = i * Math.PI / 32, q = screen([cursor[0] + radius * Math.cos(a), cursor[1] + radius * Math.sin(a)])
    return q ? `${i ? 'L' : 'M'}${q[0]} ${q[1]}` : ''
  }).join('') : ''
  const center = cursor && screen(cursor)
  const move = (e: RPointerEvent<SVGRectElement>) => {
    const p = local(e)
    setCursor(p && (active.current || inside(p)) ? p : null); setErase(e.altKey)
    if (active.current) for (const q of e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent]) append(q)
    drag.onPointerMove(e)
  }
  return <svg data-mask-overlay="brush" className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">
    <rect data-brush-surface="" width="100%" height="100%" fill="transparent" pointerEvents="all" style={{ cursor: cursor ? 'none' : 'default' }}
      {...drag} onPointerDown={e => { alt.current = e.altKey; drag.onPointerDown(e) }} onPointerMove={move}
      onPointerLeave={() => { if (!active.current) setCursor(null) }} />
    {center && <g data-brush-cursor="" pointerEvents="none" fill="none">
      <path d={ring(size / 2)} stroke="#000" strokeWidth={3} strokeOpacity={0.65} />
      <path data-brush-ring="" d={ring(size / 2)} stroke={COLOR} strokeWidth={1} />
      {feather > 0 && <path data-brush-feather="" d={ring(size / 2 + feather / 2)} stroke={COLOR} strokeWidth={1} strokeDasharray="4 3" />}
      {erase && <path data-brush-erase="" d={`M${center[0] - 4} ${center[1]}h8`} stroke={COLOR} strokeWidth={1.5} />}
      {hint && <text data-brush-size-hint="" x={center[0] + 12} y={center[1] - 12} fill={COLOR} stroke="#111" strokeWidth={3} paintOrder="stroke" fontSize={11}>{size} пкс</text>}
    </g>}
  </svg>
}
