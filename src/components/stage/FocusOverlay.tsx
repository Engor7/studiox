/// Фокус блока «Глубина» на холсте. Справа от кадра (места нет — у его правого края), без подложки: тонкая шкала глубины,
/// точка — фокус, светлый отрезок — зона резкости, число и «Навести» (клик по точке слоя ставит фокус на её глубину).
/// Пунктир — где плоскость фокуса режет слой или путь карусели, его тоже можно тянуть. Панель не ложится на содержимое.
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Crosshair } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { beginFocusDrag, focusBounds, focusLines, focusOwner } from '../../lib/depthFocus'
import { toScreen } from '../../lib/space'
import { handlesOf } from '../../lib/carousel/handles'
import { effectiveLocked, isVisibleAt } from '../../lib/tree'
import { renderTime } from '../../lib/timecode'
import type { OverlayView } from '../../lib/layerOverlay'
import type { ClipBox } from '../../lib/project'
import type { Vec3 } from '../../lib/types'
import { cx } from '../ui/controls'

const SCALE = 176
const PANEL = 40
/** Отступ от нарисованного; вертикальная шкала с числом — ширина и высота, горизонтальная — ширина и высота */
const GAP = 28
const REACH = 76
const V_H = SCALE + 96
const H_W = SCALE + 170
const H_H = 30
const LINE = { stroke: 'rgba(255, 255, 255, 0.9)', style: { filter: 'drop-shadow(0 0 1px rgba(0, 0, 0, 0.6))' } }

/** Кадр на экране (w, h) и свободное место в окне холста справа и слева от него. */
export interface FocusDock { w: number; h: number; room: number; roomLeft: number; roomTop: number; roomBottom: number }

export function FocusOverlay({ view, k, toProject, boxes, hidden, dock }: { view: OverlayView; k: number; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }; boxes: ClipBox[]; hidden: boolean; dock: FocusDock }) {
  const clips = useEditor(s => s.clips), selection = useEditor(s => s.selection), time = useEditor(s => s.time), fps = useEditor(s => s.project.fps)
  const drag = useRef<ReturnType<typeof beginFocusDrag>>(null)
  const scale = useRef<HTMLDivElement>(null)
  const pointerY = useRef(0)
  const pointerX = useRef(0)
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
  // Свободное место вокруг всего нарисованного: кадра (в виде «Камера»), рамки слоя, контура и ручек карусели, пунктира.
  // Справа или слева — вертикальная шкала, снизу или сверху — горизонтальная в полосе под кадром. Поверх — только если места нет
  const pts: [number, number][] = [[bounds.x0 * k, bounds.y0 * k], [bounds.x1 * k, bounds.y1 * k]], box = boxes.find(b => b.id === clip.id)
  if (dock.room || dock.roomLeft || dock.roomTop || dock.roomBottom) pts.push([0, 0], [dock.w, dock.h])
  if (box) for (const [x, y] of box.outline ?? box.quad) pts.push([x * k, y * k])
  if (clip.kind === 'group' && clip.carousel) {
    const g = handlesOf(clips, clip, t, fps, view.project, view.pose)
    for (const p of [...g.outline, ...g.handles.map(h => h.world), ...g.path.map(p => p.world)]) { const q = screen(p); if (q.depth > 1) pts.push([q.x, q.y]) }
  }
  for (const [a, b] of lines) pts.push([a.x, a.y], [b.x, b.y])
  const X0 = Math.min(...pts.map(p => p[0])), X1 = Math.max(...pts.map(p => p[0])), Y0 = Math.min(...pts.map(p => p[1])), Y1 = Math.max(...pts.map(p => p[1]))
  const win = { x0: -dock.roomLeft, x1: dock.w + dock.room, y0: -dock.roomTop, y1: dock.h + dock.roomBottom }
  const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
  const vy = clamp((Y0 + Y1) / 2 - V_H / 2, win.y0 + 8, win.y1 - V_H - 8), hx = clamp((X0 + X1) / 2 - H_W / 2, win.x0 + 8, win.x1 - H_W - 8)
  const place = X1 + GAP + REACH <= win.x1 ? { vertical: true, left: X1 + GAP, top: vy }
    : X0 - GAP - REACH >= win.x0 ? { vertical: true, left: X0 - GAP - REACH, top: vy }
      : Y1 + 10 + H_H <= win.y1 ? { vertical: false, left: hx, top: Y1 + 10 }
        : Y0 - 10 - H_H >= win.y0 ? { vertical: false, left: hx, top: Y0 - 10 - H_H }
          : { vertical: false, left: hx, top: win.y1 - H_H - 6 }
  const vertical = place.vertical
  // Вертикальная шкала повёрнута по содержимому: бегунок идёт туда же, куда пунктир на слое. Горизонтальная: слева близко
  const flip = vertical && bounds.nearTop, f = (owner.focus - owner.near) / (owner.far - owner.near)
  const at = (v: number) => { const c = Math.min(1, Math.max(0, v)); return (!vertical || flip ? c : 1 - c) * SCALE }
  const zone = [at(f + owner.zone / 2), at(f - owner.zone / 2)].sort((a, b) => a - b)
  const fromY = () => {
    const r = scale.current!.getBoundingClientRect()
    if (!vertical) return (pointerX.current - r.left) / r.width
    const u = (pointerY.current - r.top) / r.height
    return flip ? u : 1 - u
  }
  const startScale = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault(); e.stopPropagation()
    pointerY.current = e.clientY; pointerX.current = e.clientX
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
  const follow = { onPointerMove: (e: PointerEvent<Element>) => { pointerY.current = e.clientY; pointerX.current = e.clientX; drag.current?.move(toProject(e)) }, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end }
  const pick = (e: PointerEvent<SVGElement>) => {
    if (e.button !== 0) return
    e.preventDefault(); e.stopPropagation()
    const d = beginFocusDrag(clip.id, boxes, view.pose, view.project, { content: true })
    d?.move(toProject(e)); d?.end()
    setPicking(false)
  }
  const value = owner.main ? 'главная' : `${Math.round(f * 100)}%`
  const label = (text: string) => <span className="text-[10px] text-white/45">{text}</span>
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
    <div data-focus-hud="" data-focus-orient={vertical ? 'v' : 'h'} className={cx('pointer-events-auto absolute flex select-none items-center', vertical ? 'flex-col gap-2' : 'flex-row gap-3')}
      style={{ left: place.left, top: place.top, width: vertical ? PANEL : undefined, height: vertical ? undefined : H_H }} onPointerDown={e => e.stopPropagation()}>
      {label(flip ? 'близко' : vertical ? 'далеко' : 'близко')}
      <div ref={scale} data-focus-ruler="" className={cx('relative touch-none', vertical ? 'w-full cursor-ns-resize' : 'h-full cursor-ew-resize')} style={vertical ? { height: SCALE } : { width: SCALE }}
        title="Фокус: тяни шарик или кликни по линейке · светлые деления — зона резкости" onPointerDown={startScale} {...follow}>
        <span className={cx('absolute bg-white/30', vertical ? 'left-1/2 top-0 h-full w-px -translate-x-1/2' : 'left-0 top-1/2 h-px w-full -translate-y-1/2')} />
        {/* Деления линейки через 5%, длинные — 0, 50 и 100%. Деления внутри зоны резкости светлые: отдельной полосы нет */}
        {Array.from({ length: 21 }, (_, i) => {
          const p = i / 20 * SCALE, major = i % 10 === 0, mid = i % 2 === 0, inZone = p >= zone[0] - 0.5 && p <= zone[1] + 0.5
          const len = major ? 9 : mid ? 6 : 4
          return <span key={i} data-focus-tick={inZone ? 'zone' : ''} className={cx('absolute', inZone ? 'bg-white/90' : major ? 'bg-white/45' : 'bg-white/25')}
            style={vertical ? { top: p, right: '50%', width: len, height: 1, marginRight: 3 } : { left: p, top: '50%', width: 1, height: len, marginTop: 3 }} />
        })}
        <span data-focus-knob="" className={cx('absolute h-[9px] w-[9px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white', vertical ? 'left-1/2' : 'top-1/2', owner.main ? 'bg-transparent' : 'bg-white', active && 'scale-125')}
          style={vertical ? { top: at(f) } : { left: at(f) }} />
        <span data-focus-value="" className={cx('pointer-events-none absolute font-mono text-[10px] tabular-nums text-white/80', vertical ? 'left-[calc(50%+10px)] -translate-y-1/2' : 'bottom-[calc(50%+7px)] -translate-x-1/2')}
          style={vertical ? { top: at(f) } : { left: at(f) }}
          title={owner.main ? 'Фокус на главной карточке — тронь шкалу, чтобы задать свой' : 'Доля глубины: 0 — ближняя точка, 100% — дальняя'}>{value}</span>
      </div>
      {label(flip ? 'далеко' : vertical ? 'близко' : 'далеко')}
      <button type="button" data-focus-pick="" aria-pressed={picking} title="Навести: кликни по точке слоя (Esc — отмена)"
        onClick={() => setPicking(v => !v)}
        className={cx('grid h-6 w-6 shrink-0 place-items-center rounded transition-colors', picking ? 'bg-white text-black' : 'text-white/60 hover:text-white')}>
        <Crosshair size={14} strokeWidth={1.5} />
      </button>
    </div>
  </>
}
