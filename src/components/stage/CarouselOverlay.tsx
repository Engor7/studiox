/// Пунктир пути и ручки формы. Зоны захвата маленькие, середина карточек остаётся для прокрутки и входа в папку.
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { handlesOf, type CarouselHandle, type CarouselHandleKind } from '../../lib/carousel/handles'
import { beginCarouselHandle } from '../../lib/carousel/handleDrag'
import { carouselPlaces } from '../../lib/carousel/place'
import { numAt, vecAt } from '../../lib/anim'
import { toScreen } from '../../lib/space'
import { effectiveLocked, isVisibleAt } from '../../lib/tree'
import { renderTime } from '../../lib/timecode'
import type { OverlayView } from '../../lib/layerOverlay'
import type { Vec3 } from '../../lib/types'
import { FRAME_COLOR, FRAME_STYLE, HandleLabel, HandleMark } from './SquareHandle'

const LABEL: Record<CarouselHandleKind, string> = { size: 'Размер', radius: 'Радиус', direction: 'Направление', tilt: 'Наклон', rise: 'Высота витка', wave: 'Волна', card: 'Размер карточки', gap: 'Отступ' }
const CURSOR: Record<CarouselHandleKind, string> = { size: 'nwse-resize', radius: 'ew-resize', direction: 'crosshair', tilt: 'ns-resize', rise: 'ns-resize', wave: 'move', card: 'nesw-resize', gap: 'ew-resize' }

export function CarouselOverlay({ view, k, toProject, hidden }: { view: OverlayView; k: number; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }; hidden: boolean }) {
  const clips = useEditor(s => s.clips), selection = useEditor(s => s.selection), time = useEditor(s => s.time), fps = useEditor(s => s.project.fps)
  const drag = useRef<ReturnType<typeof beginCarouselHandle>>(null)
  // Подпись — только у ручки, которую тянут: у четырёх уголков размера вид один, а подпись одна
  const [active, setActive] = useState<string | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const end = () => { drag.current?.end(); drag.current = null; setActive(null) }
  const group = selection.length === 1 ? clips.find(c => c.id === selection[0]) : null
  useEffect(() => { setActive(null); return () => { drag.current?.end(); drag.current = null } }, [group?.id, hidden])
  if (hidden || group?.kind !== 'group' || !group.carousel || effectiveLocked(clips, group) || !isVisibleAt(clips, group, time)) return null
  const t = renderTime(time, fps), geometry = handlesOf(clips, group, t, fps, view.project, view.pose)
  const screen = (p: Vec3) => { const q = toScreen(view.pose, p, view.project); return { x: q.x * k, y: q.y * k, depth: q.depth } }
  const point = (p: Vec3) => { const q = screen(p); return `${q.x},${q.y}` }
  const down = (e: PointerEvent<SVGElement>, h: CarouselHandle) => {
    if (e.button !== 0) return
    e.preventDefault(); e.stopPropagation()
    drag.current = beginCarouselHandle(group.id, h, toProject(e), view.pose)
    if (drag.current) { e.currentTarget.setPointerCapture(e.pointerId); setActive(h.id) }
  }
  const handlers = { onPointerMove: (e: PointerEvent<SVGElement>) => drag.current?.move(toProject(e), e.shiftKey), onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end }
  const readout = (kind: CarouselHandleKind) => {
    if (kind === 'size') return `${Math.round(vecAt(group, 'scale', t, fps)[0] * 100)}%`
    if (kind === 'card') return vecAt(group, 'car.cell', t, fps).slice(0, 2).map(Math.round).join(' × ')
    if (kind === 'wave') return `${Math.round(numAt(group, 'car.amp', t, fps))} × ${Math.round(numAt(group, 'car.waveLen', t, fps))}`
    if (kind === 'radius' && group.carousel?.close && group.carousel.form === 'ring') return `${Math.round((carouselPlaces(clips, group, t, fps, view.project)?.path?.length ?? 0) / (2 * Math.PI))}`
    const path = { radius: 'radius', direction: 'dir', tilt: 'tilt', rise: 'rise', gap: 'gap' }[kind]
    return `${Math.round(numAt(group, `car.${path}`, t, fps))}${kind === 'tilt' || kind === 'direction' ? '°' : ''}`
  }
  return <svg data-carousel-overlay={group.id} className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">
    <polygon data-carousel-bounds="" points={geometry.outline.map(point).join(' ')} fill="none" {...FRAME_STYLE} />
    {geometry.path.slice(1).map((p, i) => {
      const a = screen(geometry.path[i].world), b = screen(p.world)
      return a.depth > 1 && b.depth > 1 && <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={FRAME_COLOR} strokeOpacity={p.back ? 0.2 : 0.55} strokeWidth={1} strokeDasharray="3 3" />
    })}
    <polyline points={geometry.tiltArc.map(point).join(' ')} fill="none" {...FRAME_STYLE} strokeOpacity={0.7} strokeDasharray="3 3" />
    {geometry.handles.map(h => {
      const p = screen(h.world), show = active ? active === h.id : hover === h.id
      if (p.depth <= 1) return null
      const label = `${LABEL[h.kind]} · ${readout(h.kind)}`
      const cursor = h.id === 'size:1' || h.id === 'size:3' ? 'nesw-resize' : CURSOR[h.kind]
      return <g key={h.id} className="group/handle" data-carousel-handle={h.id} data-carousel-kind={h.kind} transform={`translate(${p.x} ${p.y})`} pointerEvents="all" style={{ cursor }} onPointerDown={e => down(e, h)} onPointerEnter={() => setHover(h.id)} onPointerLeave={() => setHover(null)} {...handlers}>
        <circle r={9} fill="transparent" />
        <HandleMark shape={h.kind === 'size' || h.kind === 'card' ? 'square' : h.kind === 'gap' || h.kind === 'wave' ? 'diamond' : 'circle'} size={h.kind === 'card' ? 7 : 8} />
        <title>{LABEL[h.kind]}{h.kind === 'size' ? ' · ⇧ — свободно' : h.kind === 'direction' ? ' · ⇧ — по 15°' : ''}</title>
        {show && <g data-carousel-readout=""><HandleLabel text={label} /></g>}
      </g>
    })}
  </svg>
}
