/// Линза на холсте («Lens»): тот же контур, что в шейдере, в плоскости слоя. Внутри — сдвинуть, клик мимо — центр сюда,
/// контур — размер целиком, ручки на сторонах — ширина и высота (⇧ — вместе), ручка на ножке — поворот (⇧ — по 15°).
/// У формы «По форме слоя» контур — сам слой, на холсте только центр, от которого идут лучи.
import { useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { valueAt } from '../../lib/anim'
import { writeProp } from '../../lib/keys'
import { fromStage, toStage, type LayerFrame, type OverlayView } from '../../lib/layerOverlay'
import { fxPath } from '../../lib/props'
import { renderTime } from '../../lib/timecode'
import type { Clip, Effect } from '../../lib/types'
import { effectDef } from '../../render/effects'
import { LENS_LAYER, lensNorm, lensPoint } from '../../render/effects/lens'

type P2 = [number, number]
type Kind = 'move' | 'size' | 'width' | 'height' | 'rotate'
interface Drag { kind: Kind; p0: P2; c: P2; size: number; width: number; height: number; rotation: number }

const HALO = '#111'
/** Ножка ручки поворота над верхней стороной, точки экрана */
const STALK = 26
const CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize']

/** Угол по часовой от «вверх» в плоскости слоя (Y вниз) */
const bearing = (c: P2, p: P2) => Math.atan2(p[0] - c[0], c[1] - p[1]) * 180 / Math.PI
const wrap = (deg: number) => ((deg % 360) + 540) % 360 - 180

export function LensFxOverlay({ clip, effect, frame, view, k, toProject, time, fps }: { clip: Clip; effect: Effect; frame: LayerFrame; view: OverlayView; k: number; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }; time: number; fps: number }) {
  const drag = useRef<Drag | null>(null)
  const [dragging, setDragging] = useState<Kind | null>(null)
  const def = effectDef(effect.type)!
  const t = renderTime(time, fps)
  const param = (key: string) => def.params.find((p) => p.key === key)!
  const clamp = (key: string, v: number) => {
    const p = param(key)
    return Math.min(p.max ?? Infinity, Math.max(p.min ?? -Infinity, v))
  }
  const val = (key: string) => clamp(key, valueAt<number>(clip, fxPath(effect.type, effect.id, key), t, fps, param(key).def as number))
  const set = (key: string, v: number) => writeProp(clip.id, fxPath(effect.type, effect.id, key), clamp(key, v))
  const w = frame.x1 - frame.x0, h = frame.y1 - frame.y0
  if (w <= 0 || h <= 0) return null
  const form = Math.round(val('form')), layer = form === LENS_LAYER
  const size = val('size'), width = val('width'), height = val('height'), rotation = val('rotation'), round = val('round')
  // Размер — доля половины диагонали слоя, как в шейдере
  const R = size * Math.hypot(w, h) / 2, a = R * width, b = R * height
  const c: P2 = [frame.x0 + w * val('cx'), frame.y0 + h * val('cy')]
  const cs = Math.cos(rotation * Math.PI / 180), sn = Math.sin(rotation * Math.PI / 180)
  const world = (x: number, y: number): P2 => [c[0] + cs * x - sn * y, c[1] + sn * x + cs * y]
  const S = (p: P2): P2 | null => {
    const q = toStage(frame, view, p[0], p[1])
    return q ? [q[0] * k, q[1] * k] : null
  }
  const local = (e: { clientX: number; clientY: number }) => {
    const p = toProject(e)
    return fromStage(frame, view, p.x, p.y)
  }
  /** Точка в осях линзы, центр в начале */
  const axes = (p: P2, d: Drag): P2 => {
    const r = d.rotation * Math.PI / 180, x = p[0] - d.c[0], y = p[1] - d.c[1]
    return [Math.cos(r) * x + Math.sin(r) * y, -Math.sin(r) * x + Math.cos(r) * y]
  }
  const start = (e: RPointerEvent<SVGElement>, kind: Kind, p: P2, from: P2) => {
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { kind, p0: p, c: from, size, width, height, rotation }
    setDragging(kind)
  }
  const begin = (e: RPointerEvent<SVGElement>, kind: Kind) => {
    const p = e.button === 0 && local(e)
    if (p) start(e, kind, p, c)
  }
  const setCenter = (p: P2) => {
    set('cx', (p[0] - frame.x0) / w)
    set('cy', (p[1] - frame.y0) / h)
  }
  const move = (e: RPointerEvent<SVGElement>) => {
    const d = drag.current, p = d && local(e)
    if (!d || !p) return
    if (d.kind === 'move') {
      const n: P2 = [d.c[0] + p[0] - d.p0[0], d.c[1] + p[1] - d.p0[1]]
      if (e.shiftKey) {
        const at = S(n), mx = S([frame.x0 + w / 2, n[1]]), my = S([n[0], frame.y0 + h / 2])
        if (at && mx && Math.hypot(at[0] - mx[0], at[1] - mx[1]) <= 8) n[0] = frame.x0 + w / 2
        if (at && my && Math.hypot(at[0] - my[0], at[1] - my[1]) <= 8) n[1] = frame.y0 + h / 2
      }
      setCenter(n)
      return
    }
    if (d.kind === 'rotate') {
      let deg = d.rotation + wrap(bearing(d.c, p) - bearing(d.c, d.p0))
      if (e.shiftKey) deg = Math.round(deg / 15) * 15
      set('rotation', wrap(deg))
      return
    }
    // Размер и стороны — от точки захвата, без скачка: доля того, насколько дальше от центра ушла мышь
    const q0 = axes(d.p0, d), q = axes(p, d)
    if (d.kind === 'size') {
      const n0 = lensNorm(form, q0[0] / d.width, q0[1] / d.height, round), n = lensNorm(form, q[0] / d.width, q[1] / d.height, round)
      if (n0 > 1e-6) set('size', d.size * n / n0)
      return
    }
    const axis = d.kind === 'width' ? 0 : 1, from = Math.abs(q0[axis])
    if (from < 1e-6) return
    const ratio = Math.max(0, q[axis] * Math.sign(q0[axis])) / from
    if (e.shiftKey) {
      set('size', d.size * ratio)
      set('width', d.width)
      set('height', d.height)
    } else set(d.kind, (d.kind === 'width' ? d.width : d.height) * ratio)
  }
  const place = (e: RPointerEvent<SVGElement>) => {
    const p = e.button === 0 && local(e)
    if (!p) return
    setCenter(p)
    start(e, 'move', p, p)
  }
  const end = () => { drag.current = null; setDragging(null) }
  const handlers = { onPointerMove: move, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end }

  const sc = S(c)
  if (!sc) return null
  const center = <g data-fx-handle="center" transform={`translate(${sc[0]} ${sc[1]})`} pointerEvents="all" style={{ cursor: dragging === 'move' ? 'grabbing' : 'move' }} onPointerDown={(e) => begin(e, 'move')} {...handlers}>
    <circle r={16} fill="transparent" />
    <circle r={13} fill="none" stroke={HALO} strokeOpacity={0.35} strokeWidth={4} />
    <circle r={13} fill="#fff" fillOpacity={0.12} stroke="#fff" strokeWidth={1.75} />
    <circle r={3.5} fill="#fff" stroke={HALO} strokeOpacity={0.35} strokeWidth={1} />
    <title>{layer ? 'Центр линзы: отсюда идут лучи до края слоя · ⇧ — прилипание к 50%' : 'Центр линзы · ⇧ — прилипание к 50%'}</title>
  </g>
  const catcher = <rect data-fx-place="" x="-100%" y="-100%" width="300%" height="300%" fill="transparent" pointerEvents="all" style={{ cursor: 'crosshair' }} onPointerDown={place} {...handlers}><title>Клик — центр линзы сюда</title></rect>
  if (layer) return <svg data-fx-overlay={effect.id} className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">{catcher}{center}</svg>

  const outline = Array.from({ length: 160 }, (_, i) => S(world(...lensPoint(form, a, b, round, i * Math.PI / 80))))
  if (outline.some((p) => !p)) return null
  const points = (outline as P2[]).map((p) => p.join(',')).join(' ')
  // Точки контура ровным шагом около 7 точек экрана, как у круга света
  const perimeter = (outline as P2[]).reduce((sum, p, i, all) => sum + Math.hypot(p[0] - all[(i + 1) % all.length][0], p[1] - all[(i + 1) % all.length][1]), 0)
  const dots = dragging && dragging !== 'move' ? undefined : `0.01 ${perimeter / Math.max(12, Math.round(perimeter / 7)) - 0.01}`
  const sides: { kind: Kind; at: P2 | null; key: string }[] = [
    { kind: 'width', at: S(world(a, 0)), key: 'r' }, { kind: 'width', at: S(world(-a, 0)), key: 'l' },
    { kind: 'height', at: S(world(0, b)), key: 'b' }, { kind: 'height', at: S(world(0, -b)), key: 't' },
  ]
  // Ножка поворота — от верхней стороны дальше от центра, в точках экрана: на любом масштабе одной длины
  const top = S(world(0, -b))
  const up = top && Math.hypot(top[0] - sc[0], top[1] - sc[1]) > 1e-6 ? [(top[0] - sc[0]) / Math.hypot(top[0] - sc[0], top[1] - sc[1]), (top[1] - sc[1]) / Math.hypot(top[0] - sc[0], top[1] - sc[1])] : [0, -1]
  const knob: P2 | null = top && [top[0] + up[0] * STALK, top[1] + up[1] * STALK]
  const screenAngle = Math.atan2(up[1], up[0]) * 180 / Math.PI + 90
  const cursorOf = (p: P2 | null) => {
    if (!p) return CURSORS[0]
    const deg = ((Math.atan2(p[1] - sc[1], p[0] - sc[0]) * 180 / Math.PI) % 180 + 180) % 180
    return CURSORS[Math.round(deg / 45) % 4]
  }
  const label = dragging === 'size' ? `Размер ${Math.round(size * 1000) / 10}%`
    : dragging === 'width' ? `Ширина ${Math.round(width * 100)}%`
    : dragging === 'height' ? `Высота ${Math.round(height * 100)}%`
    : dragging === 'rotate' ? `${Math.round(rotation * 10) / 10}°` : ''
  const pin = dragging === 'rotate' ? knob : dragging === 'width' ? sides[0].at : dragging === 'height' ? sides[2].at : dragging === 'size' ? S(world(...lensPoint(form, a, b, round, -Math.PI / 4))) : null
  const tag = label && pin && { x: pin[0] + 14, y: pin[1] - 30, w: label.length * 6.4 + 14 }

  return <svg data-fx-overlay={effect.id} className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">
    {catcher}
    <polygon data-fx-handle="body" points={points} fill="transparent" pointerEvents="fill" style={{ cursor: dragging === 'move' ? 'grabbing' : 'move' }} onPointerDown={(e) => begin(e, 'move')} {...handlers}><title>Тяни — сдвинуть линзу</title></polygon>
    <polygon points={points} fill="none" stroke={HALO} strokeOpacity={0.35} strokeWidth={3.5} strokeLinecap="round" strokeDasharray={dots} pointerEvents="none" />
    <polygon data-fx-ring="" points={points} fill="none" stroke="#fff" strokeWidth={dragging && dragging !== 'move' ? 1.5 : 2} strokeLinecap="round" strokeDasharray={dots} pointerEvents="none" />
    <polygon data-fx-handle="size" points={points} fill="none" stroke="transparent" strokeWidth={14} pointerEvents="stroke" style={{ cursor: dragging === 'size' ? 'grabbing' : 'grab' }} onPointerDown={(e) => begin(e, 'size')} {...handlers}><title>Тяни контур — размер</title></polygon>
    {top && knob && <g pointerEvents="none">
      <line x1={top[0]} y1={top[1]} x2={knob[0]} y2={knob[1]} stroke={HALO} strokeOpacity={0.35} strokeWidth={3} strokeLinecap="round" />
      <line x1={top[0]} y1={top[1]} x2={knob[0]} y2={knob[1]} stroke="#fff" strokeOpacity={0.85} strokeWidth={1.25} strokeLinecap="round" />
    </g>}
    {sides.map((s) => s.at && <g key={s.key} data-fx-handle={s.kind} data-fx-side={s.key} transform={`translate(${s.at[0]} ${s.at[1]}) rotate(${screenAngle})`} pointerEvents="all" style={{ cursor: cursorOf(s.at) }} onPointerDown={(e) => begin(e, s.kind)} {...handlers}>
      <circle r={10} fill="transparent" />
      <rect x={-4.5} y={-4.5} width={9} height={9} rx={2} fill="#fff" stroke={HALO} strokeOpacity={0.45} strokeWidth={1.25} />
      <title>{s.kind === 'width' ? 'Тяни — ширина' : 'Тяни — высота'} · ⇧ — размер целиком</title>
    </g>)}
    {knob && <g data-fx-handle="rotate" transform={`translate(${knob[0]} ${knob[1]})`} pointerEvents="all" style={{ cursor: dragging === 'rotate' ? 'grabbing' : 'grab' }} onPointerDown={(e) => begin(e, 'rotate')} {...handlers}>
      <circle r={11} fill="transparent" />
      <circle r={5.5} fill="#fff" stroke={HALO} strokeOpacity={0.45} strokeWidth={1.25} />
      <title>Тяни — поворот · ⇧ — по 15°</title>
    </g>}
    {center}
    {tag && <g data-fx-readout="" transform={`translate(${tag.x} ${tag.y})`} pointerEvents="none">
      <rect width={tag.w} height={20} rx={10} fill="#111" fillOpacity={0.78} />
      <text x={tag.w / 2} y={14} textAnchor="middle" fill="#fff" fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }}>{label}</text>
    </g>}
  </svg>
}
