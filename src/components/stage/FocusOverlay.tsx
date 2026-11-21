/// Фокус блока «Глубина» на холсте. Панель справа от кадра (места нет — у его правого края): шкала глубины с делениями,
/// риска — фокус, светлая полоса — зона резкости, число и «Навести» (клик по точке слоя ставит фокус на её глубину).
/// Пунктир — где плоскость фокуса режет слой или путь карусели, его тоже можно тянуть. Панель не ложится на содержимое.
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Crosshair } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { beginFocusDrag, focusBounds, focusLines, focusOwner } from '../../lib/depthFocus'
import { toScreen } from '../../lib/space'
import { effectiveLocked, isVisibleAt } from '../../lib/tree'
import { renderTime } from '../../lib/timecode'
import type { OverlayView } from '../../lib/layerOverlay'
import type { ClipBox } from '../../lib/project'
import type { Vec3 } from '../../lib/types'
import { cx } from '../ui/controls'

const SCALE = 176
const PANEL = 46
const LINE = { stroke: 'rgba(255, 255, 255, 0.9)', style: { filter: 'drop-shadow(0 0 1px rgba(0, 0, 0, 0.6))' } }

/** Где стоит панель: w, h — кадр на экране, room — свободное место справа от него в окне холста. */
export interface FocusDock { w: number; h: number; room: number }

export function FocusOverlay({ view, k, toProject, boxes, hidden, dock }: { view: OverlayView; k: number; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }; boxes: ClipBox[]; hidden: boolean; dock: FocusDock }) {
  const clips = useEditor(s => s.clips), selection = useEditor(s => s.selection), time = useEditor(s => s.time), fps = useEditor(s => s.project.fps)
  const drag = useRef<ReturnType<typeof beginFocusDrag>>(null)
  const scale = useRef<HTMLDivElement>(null)
  const pointerY = useRef(0)
  const [picking, setPicking] = useState(false)
  const [active, setActive] = useState(false)
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null)
  const clip = selection.length === 1 ? clips.find(c => c.id === selection[0]) : null
  const end = () => { drag.current?.end(); drag.current = null; setActive(false) }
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
  // Шкала повёрнута по содержимому: бегунок идёт туда же, куда пунктир на слое
  const flip = bounds.nearTop, f = (owner.focus - owner.near) / (owner.far - owner.near)
  const at = (v: number) => { const c = Math.min(1, Math.max(0, v)); return (flip ? c : 1 - c) * SCALE }
  const zone = [at(f + owner.zone / 2), at(f - owner.zone / 2)].sort((a, b) => a - b)
  const fromY = () => { const r = scale.current!.getBoundingClientRect(), u = (pointerY.current - r.top) / r.height; return flip ? u : 1 - u }
  const outside = dock.room >= PANEL + 28
  const left = outside ? dock.w + 16 : dock.w - PANEL - 12
  const top = Math.max(8, Math.min(dock.h - SCALE - 128, dock.h / 2 - (SCALE + 104) / 2))
  const startScale = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault(); e.stopPropagation()
    pointerY.current = e.clientY
    drag.current = beginFocusDrag(clip.id, boxes, view.pose, view.project, { ruler: fromY })
    if (!drag.current) return
    e.currentTarget.setPointerCapture(e.pointerId); setActive(true)
    drag.current.move(toProject(e))
  }
  const startLine = (e: PointerEvent<SVGElement>) => {
    if (e.button !== 0) return
    e.preventDefault(); e.stopPropagation()
    drag.current = beginFocusDrag(clip.id, boxes, view.pose, view.project, { content: true })
    if (drag.current) { e.currentTarget.setPointerCapture(e.pointerId); setActive(true) }
  }
  const follow = { onPointerMove: (e: PointerEvent<Element>) => { pointerY.current = e.clientY; drag.current?.move(toProject(e)) }, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end }
  const pick = (e: PointerEvent<SVGElement>) => {
    if (e.button !== 0) return
    e.preventDefault(); e.stopPropagation()
    const d = beginFocusDrag(clip.id, boxes, view.pose, view.project, { content: true })
    d?.move(toProject(e)); d?.end()
    setPicking(false)
  }
  const value = owner.main ? 'Глав.' : `${Math.round(f * 100)}%`
  const label = (text: string) => <span className="text-[8.5px] font-medium uppercase tracking-[0.08em] text-white/40">{text}</span>
  return <>
    <svg data-focus-overlay={clip.id} className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">
      {lines.map(([p, q], i) => <g key={i}>
        <line x1={p.x} y1={p.y} x2={q.x} y2={q.y} {...LINE} strokeWidth={active ? 1.5 : 1} strokeDasharray="5 4" />
        {!picking && <line data-focus-line="" x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke="transparent" strokeWidth={10} pointerEvents="stroke" style={{ cursor: 'grab' }} onPointerDown={startLine} {...follow}><title>Тяни по слою: фокус встанет на глубину под курсором</title></line>}
      </g>)}
      {picking && <rect data-focus-catch="" x={0} y={0} width="100%" height="100%" fill="transparent" pointerEvents="all" style={{ cursor: 'crosshair' }}
        onPointerDown={pick} onPointerMove={e => { const p = toProject(e); setHover({ x: p.x * k, y: p.y * k }) }} onPointerLeave={() => setHover(null)} />}
      {picking && hover && <g pointerEvents="none" transform={`translate(${hover.x + 14} ${hover.y + 14})`}>
        <rect width={132} height={22} rx={6} fill="#15161c" fillOpacity={0.92} stroke="white" strokeOpacity={0.1} />
        <text x={9} y={15} fill="white" fontSize={11}>Клик — резко здесь</text>
      </g>}
    </svg>
    <div data-focus-hud="" className="pointer-events-auto absolute flex select-none flex-col items-center gap-1.5 rounded-xl bg-[#15161c]/90 py-2.5 shadow-[0_6px_24px_rgba(0,0,0,0.45)] ring-1 ring-white/10 backdrop-blur-md"
      style={{ left, top, width: PANEL }} onPointerDown={e => e.stopPropagation()}>
      {label(flip ? 'Близко' : 'Далеко')}
      <div ref={scale} data-focus-ruler="" className="relative w-full cursor-ns-resize touch-none" style={{ height: SCALE }} title="Фокус: тяни вверх и вниз · светлая полоса — зона резкости"
        onPointerDown={startScale} {...follow}>
        {Array.from({ length: 21 }, (_, i) => <span key={i} className={cx('absolute left-[9px] h-px bg-white', i % 10 === 0 ? 'w-[9px] opacity-50' : i % 2 === 0 ? 'w-[6px] opacity-30' : 'w-[4px] opacity-15')} style={{ top: i / 20 * SCALE }} />)}
        <span className="absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-white/15" />
        <span data-focus-zone="" className="absolute left-1/2 w-[10px] -translate-x-1/2 rounded-[2px] bg-white/20 ring-1 ring-white/25" style={{ top: zone[0], height: Math.max(3, zone[1] - zone[0]) }} />
        <span data-focus-knob="" className={cx('absolute left-1/2 h-[5px] w-[22px] -translate-x-1/2 -translate-y-1/2 rounded-full shadow-[0_0_0_1px_rgba(0,0,0,0.5),0_2px_6px_rgba(0,0,0,0.5)] transition-[width] duration-100',
          owner.main ? 'border border-white bg-transparent' : 'bg-white', active && 'w-[26px]')} style={{ top: at(f) }} />
      </div>
      {label(flip ? 'Далеко' : 'Близко')}
      <span data-focus-value="" className="mt-0.5 font-mono text-[10.5px] tabular-nums text-white/90" title={owner.main ? 'Фокус на главной карточке — тронь шкалу, чтобы задать свой' : 'Доля глубины: 0 — ближняя точка, 100% — дальняя'}>{value}</span>
      <button type="button" data-focus-pick="" aria-pressed={picking} title="Навести: кликни по точке слоя (Esc — отмена)"
        onClick={() => setPicking(v => !v)}
        className={cx('grid h-7 w-7 place-items-center rounded-md transition-colors', picking ? 'bg-white text-[#15161c]' : 'text-white/70 hover:bg-white/10 hover:text-white')}>
        <Crosshair size={14} strokeWidth={1.75} />
      </button>
    </div>
  </>
}
