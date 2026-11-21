/// Фокус блока «Глубина» на холсте. Шкала справа от содержимого: снизу «близко», сверху «далеко», бегунок — фокус,
/// полоса — зона резкости; шкала есть всегда, пока включено размытие. «Навести» — клик по точке содержимого ставит фокус
/// на её глубину. Пунктир — где плоскость фокуса режет слой или путь карусели, его тоже можно тянуть по содержимому.
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { beginFocusDrag, focusBounds, focusLines, focusOwner } from '../../lib/depthFocus'
import { toScreen } from '../../lib/space'
import { effectiveLocked, isVisibleAt } from '../../lib/tree'
import { renderTime } from '../../lib/timecode'
import type { OverlayView } from '../../lib/layerOverlay'
import type { ClipBox } from '../../lib/project'
import type { Vec3 } from '../../lib/types'

const GOLD = '#ffd166'
const Pill = ({ x, y, text, anchor = 'start' }: { x: number; y: number; text: string; anchor?: 'start' | 'end' | 'middle' }) => {
  const w = text.length * 6.2 + 14, left = anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2
  return <g pointerEvents="none">
    <rect x={left} y={y - 10} width={w} height={20} rx={6} fill="#14161e" fillOpacity={0.92} />
    <text x={left + 7} y={y + 4} fill="white" fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }}>{text}</text>
  </g>
}

export function FocusOverlay({ view, k, toProject, boxes, hidden }: { view: OverlayView; k: number; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }; boxes: ClipBox[]; hidden: boolean }) {
  const clips = useEditor(s => s.clips), selection = useEditor(s => s.selection), time = useEditor(s => s.time), fps = useEditor(s => s.project.fps)
  const drag = useRef<ReturnType<typeof beginFocusDrag>>(null)
  const [picking, setPicking] = useState(false)
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null)
  const clip = selection.length === 1 ? clips.find(c => c.id === selection[0]) : null
  const end = () => { drag.current?.end(); drag.current = null }
  useEffect(() => { setPicking(false); return () => { drag.current?.end(); drag.current = null } }, [clip?.id, hidden])
  useEffect(() => {
    if (!picking) return
    const key = (e: KeyboardEvent) => { if (e.code === 'Escape') { e.stopPropagation(); setPicking(false) } }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [picking])
  if (hidden || !clip || effectiveLocked(clips, clip) || !isVisibleAt(clips, clip, time)) return null
  const t = renderTime(time, fps), owner = focusOwner(clips, clip, t, fps, view.project, boxes)
  const bounds = owner && focusBounds(owner, view.pose, view.project)
  if (!owner || !bounds) return null
  const screen = (p: Vec3) => { const q = toScreen(view.pose, p, view.project); return { x: q.x * k, y: q.y * k, depth: q.depth } }
  const lines = focusLines(owner).map(([a, b]) => [screen(a), screen(b)]).filter(([a, b]) => a.depth > 1 && b.depth > 1)
  // Шкала: справа от содержимого, по его середине
  const h = Math.min(300, Math.max(220, (bounds.y1 - bounds.y0) * k * 0.8)), x = bounds.x1 * k + 34, mid = (bounds.y0 + bounds.y1) / 2 * k
  const top = mid - h / 2, bottom = mid + h / 2
  const flip = bounds.nearTop, span = owner.far - owner.near, f = (owner.focus - owner.near) / span
  const yOf = (v: number) => { const c = Math.min(1, Math.max(0, v)); return flip ? top + c * h : bottom - c * h }
  const zone = [yOf(f + owner.zone / 2), yOf(f - owner.zone / 2)].sort((a, b) => a - b)
  const ruler = (p: { x: number; y: number }) => flip ? (p.y * k - top) / h : (bottom - p.y * k) / h
  const start = (e: PointerEvent<SVGElement>, by: Parameters<typeof beginFocusDrag>[4]) => {
    if (e.button !== 0) return
    e.preventDefault(); e.stopPropagation()
    drag.current = beginFocusDrag(clip.id, boxes, view.pose, view.project, by)
    if (!drag.current) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current.move(toProject(e))
  }
  const follow = { onPointerMove: (e: PointerEvent<SVGElement>) => drag.current?.move(toProject(e)), onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end }
  const pick = (e: PointerEvent<SVGElement>) => {
    if (e.button !== 0) return
    e.preventDefault(); e.stopPropagation()
    const d = beginFocusDrag(clip.id, boxes, view.pose, view.project, { content: true })
    d?.move(toProject(e)); d?.end()
    setPicking(false)
  }
  const label = owner.main ? 'Фокус · на главной' : `Фокус · ${Math.round(f * 100)}%`
  return <svg data-focus-overlay={clip.id} className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">
    {lines.map(([p, q], i) => <g key={i}>
      <line x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke={GOLD} strokeWidth={1.5} strokeOpacity={0.9} strokeDasharray="6 4" />
      {!picking && <line data-focus-line="" x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke="transparent" strokeWidth={10} pointerEvents="stroke" style={{ cursor: 'grab' }} onPointerDown={e => start(e, { content: true })} {...follow}><title>Тяни по слою: фокус встанет на глубину под курсором</title></line>}
    </g>)}
    <g data-focus-ruler="" pointerEvents="all" style={{ cursor: 'ns-resize' }} onPointerDown={e => start(e, { ruler })} {...follow}>
      <rect x={x - 12} y={top - 6} width={24} height={h + 12} fill="transparent" />
      <rect x={x - 3} y={top} width={6} height={h} rx={3} fill="#14161e" fillOpacity={0.85} stroke="white" strokeOpacity={0.35} />
      <rect data-focus-zone="" x={x - 8} y={zone[0]} width={16} height={Math.max(4, zone[1] - zone[0])} rx={5} fill={GOLD} fillOpacity={0.35} stroke={GOLD} strokeOpacity={0.6} />
      <circle data-focus-knob="" cx={x} cy={yOf(f)} r={6} fill={owner.main ? '#14161e' : GOLD} stroke={owner.main ? GOLD : '#272936'} strokeWidth={owner.main ? 2 : 1.5} />
      <title>Фокус: тяни к «далеко» или «близко»; жёлтая полоса — зона резкости</title>
    </g>
    <Pill x={x} y={top - 22} text={flip ? 'близко' : 'далеко'} anchor="middle" />
    <Pill x={x} y={bottom + 22} text={flip ? 'далеко' : 'близко'} anchor="middle" />
    <Pill x={x + 14} y={yOf(f)} text={label} />
    <g data-focus-pick="" pointerEvents="all" style={{ cursor: 'pointer' }} transform={`translate(${x} ${bottom + 52})`}
      onPointerDown={e => { e.preventDefault(); e.stopPropagation(); setPicking(v => !v) }}>
      <rect x={-38} y={-12} width={76} height={24} rx={7} fill={picking ? GOLD : '#14161e'} fillOpacity={0.95} stroke={GOLD} strokeOpacity={0.7} />
      <circle cx={-24} cy={0} r={5} fill="none" stroke={picking ? '#14161e' : GOLD} strokeWidth={1.5} />
      <path d="M-24 -8v4M-24 4v4M-32 0h4M-20 0h4" stroke={picking ? '#14161e' : GOLD} strokeWidth={1.5} />
      <text x={-14} y={4} fill={picking ? '#14161e' : 'white'} fontSize={11}>Навести</text>
      <title>Навести фокус: кликни по точке слоя (Esc — отмена)</title>
    </g>
    {picking && <rect data-focus-catch="" x={0} y={0} width="100%" height="100%" fill="transparent" pointerEvents="all" style={{ cursor: 'crosshair' }}
      onPointerDown={pick} onPointerMove={e => { const p = toProject(e); setHover({ x: p.x * k, y: p.y * k }) }} onPointerLeave={() => setHover(null)} />}
    {picking && hover && <Pill x={hover.x + 16} y={hover.y + 18} text="Кликни — фокус сюда" />}
  </svg>
}
