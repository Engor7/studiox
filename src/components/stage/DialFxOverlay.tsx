/// Круг света на холсте («Свет из окна»): точка в центре двигает свет, круг — его размер и поворот одним движением.
/// Тянешь ручку-солнце или сам круг: расстояние до центра — размер, угол — поворот (⇧ — по 15°). Внутри — сдвинуть, клик мимо — центр сюда.
import { useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { valueAt } from '../../lib/anim'
import { writeProp } from '../../lib/keys'
import { fromStage, toStage, type LayerFrame, type OverlayView } from '../../lib/layerOverlay'
import { fxPath } from '../../lib/props'
import { renderTime } from '../../lib/timecode'
import type { Clip, Effect } from '../../lib/types'
import { effectDef } from '../../render/effects'

type P2 = [number, number]
interface Drag { kind: 'move' | 'dial'; p0: P2; c: P2; size: number; angle: number }

const HALO = '#111'
const SUN_RAYS = Array.from({ length: 8 }, (_, i) => i * Math.PI / 4)

/** Угол по часовой от «вверх» в плоскости слоя (Y вниз), как поворот окна в шейдере. */
const bearing = (c: P2, p: P2) => Math.atan2(p[0] - c[0], c[1] - p[1]) * 180 / Math.PI
const wrap = (deg: number) => ((deg % 360) + 540) % 360 - 180

export function DialFxOverlay({ clip, effect, frame, view, k, toProject, time, fps }: { clip: Clip; effect: Effect; frame: LayerFrame; view: OverlayView; k: number; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }; time: number; fps: number }) {
  const drag = useRef<Drag | null>(null)
  const [dragging, setDragging] = useState<Drag['kind'] | null>(null)
  const def = effectDef(effect.type)!
  const keys = def.canvas!.dial!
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
  // Радиус круга — размер окна в шейдере: доля половины диагонали слоя
  const unit = Math.hypot(w, h) / 2
  const size = val(keys.size), angle = val(keys.angle)
  const c: P2 = [frame.x0 + w * val(keys.x), frame.y0 + h * val(keys.y)]
  const R = size * unit, a = angle * Math.PI / 180
  const S = (p: P2): P2 | null => {
    const q = toStage(frame, view, p[0], p[1])
    return q ? [q[0] * k, q[1] * k] : null
  }
  const local = (e: { clientX: number; clientY: number }) => {
    const p = toProject(e)
    return fromStage(frame, view, p.x, p.y)
  }
  const start = (e: RPointerEvent<SVGElement>, kind: Drag['kind'], p: P2, from: P2) => {
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { kind, p0: p, c: from, size, angle }
    setDragging(kind)
  }
  const begin = (e: RPointerEvent<SVGElement>, kind: Drag['kind']) => {
    const p = e.button === 0 && local(e)
    if (p) start(e, kind, p, c)
  }
  const setCenter = (p: P2) => {
    set(keys.x, (p[0] - frame.x0) / w)
    set(keys.y, (p[1] - frame.y0) / h)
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
    // Взял круг в любом месте: размер и поворот считаются от точки захвата, без скачка
    const from = Math.hypot(d.p0[0] - d.c[0], d.p0[1] - d.c[1])
    if (from > 1e-6) set(keys.size, d.size * Math.hypot(p[0] - d.c[0], p[1] - d.c[1]) / from)
    let deg = d.angle + wrap(bearing(d.c, p) - bearing(d.c, d.p0))
    if (e.shiftKey) deg = Math.round(deg / 15) * 15
    set(keys.angle, wrap(deg))
  }
  const place = (e: RPointerEvent<SVGElement>) => {
    const p = e.button === 0 && local(e)
    if (!p) return
    setCenter(p)
    start(e, 'move', p, p)
  }
  const end = () => { drag.current = null; setDragging(null) }
  const handlers = { onPointerMove: move, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end }

  const ring = Array.from({ length: 120 }, (_, i) => S([c[0] + Math.cos(i * Math.PI / 60) * R, c[1] + Math.sin(i * Math.PI / 60) * R]))
  const cs = S(c)
  if (!cs || ring.some((p) => !p)) return null
  const points = (ring as P2[]).map((p) => p.join(',')).join(' ')
  // Точки круга ровным шагом около 7 точек экрана: на стыке без двойной точки и без дыры
  const perimeter = (ring as P2[]).reduce((sum, p, i, all) => sum + Math.hypot(p[0] - all[(i + 1) % all.length][0], p[1] - all[(i + 1) % all.length][1]), 0)
  const dots = dragging === 'dial' ? undefined : `0.01 ${perimeter / Math.max(12, Math.round(perimeter / 7)) - 0.01}`
  const knob = S([c[0] + Math.sin(a) * R, c[1] - Math.cos(a) * R])
  // Стрелка от точки центра к солнцу: видно, куда повёрнут свет
  const hand = knob && (() => {
    const v = [knob[0] - cs[0], knob[1] - cs[1]], len = Math.hypot(v[0], v[1])
    return len > 34 ? [cs[0] + v[0] / len * 16, cs[1] + v[1] / len * 16, knob[0] - v[0] / len * 12, knob[1] - v[1] / len * 12] : null
  })()
  const label = `${Math.round(size * 100)}% · ${Math.round(angle)}°`
  const tag = knob && dragging === 'dial' && { x: knob[0] + 16, y: knob[1] - 26, w: label.length * 6.4 + 14 }

  return <svg data-fx-overlay={effect.id} className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">
    <rect data-fx-place="" x="-100%" y="-100%" width="300%" height="300%" fill="transparent" pointerEvents="all" style={{ cursor: 'crosshair' }} onPointerDown={place} {...handlers}><title>Клик — поставить свет сюда</title></rect>
    <polygon data-fx-handle="body" points={points} fill="transparent" pointerEvents="fill" style={{ cursor: 'move' }} onPointerDown={(e) => begin(e, 'move')} {...handlers}><title>Тяни — переместить свет</title></polygon>
    <polygon points={points} fill="none" stroke={HALO} strokeOpacity={0.35} strokeWidth={3.5} strokeLinecap="round" strokeDasharray={dots} pointerEvents="none" />
    <polygon data-fx-ring="" points={points} fill="none" stroke="#fff" strokeWidth={dragging === 'dial' ? 1.5 : 2} strokeLinecap="round" strokeDasharray={dots} pointerEvents="none" />
    <polygon data-fx-handle="ring" points={points} fill="none" stroke="transparent" strokeWidth={16} pointerEvents="stroke" style={{ cursor: dragging === 'dial' ? 'grabbing' : 'grab' }} onPointerDown={(e) => begin(e, 'dial')} {...handlers}><title>Тяни круг — размер и поворот · ⇧ — по 15°</title></polygon>
    {hand && <g pointerEvents="none">
      <line x1={hand[0]} y1={hand[1]} x2={hand[2]} y2={hand[3]} stroke={HALO} strokeOpacity={0.3} strokeWidth={3} strokeLinecap="round" />
      <line x1={hand[0]} y1={hand[1]} x2={hand[2]} y2={hand[3]} stroke="#fff" strokeOpacity={dragging === 'dial' ? 0.9 : 0.55} strokeWidth={1.25} strokeLinecap="round" />
    </g>}
    <g data-fx-handle="center" transform={`translate(${cs[0]} ${cs[1]})`} pointerEvents="all" style={{ cursor: dragging === 'move' ? 'grabbing' : 'move' }} onPointerDown={(e) => begin(e, 'move')} {...handlers}>
      <circle r={16} fill="transparent" />
      <circle r={13} fill="none" stroke={HALO} strokeOpacity={0.35} strokeWidth={4} />
      <circle r={13} fill="#fff" fillOpacity={0.12} stroke="#fff" strokeWidth={1.75} />
      <circle r={3.5} fill="#fff" stroke={HALO} strokeOpacity={0.35} strokeWidth={1} />
      <title>Центр света · ⇧ — прилипание к 50%</title>
    </g>
    {knob && <g data-fx-handle="dial" transform={`translate(${knob[0]} ${knob[1]}) rotate(${angle})`} pointerEvents="all" style={{ cursor: dragging === 'dial' ? 'grabbing' : 'grab' }} onPointerDown={(e) => begin(e, 'dial')} {...handlers}>
      <circle r={15} fill="transparent" />
      {SUN_RAYS.map((r) => <line key={r} x1={Math.sin(r) * 9.5} y1={-Math.cos(r) * 9.5} x2={Math.sin(r) * 12.5} y2={-Math.cos(r) * 12.5} stroke={HALO} strokeOpacity={0.35} strokeWidth={3.5} strokeLinecap="round" />)}
      {SUN_RAYS.map((r) => <line key={r} x1={Math.sin(r) * 9.5} y1={-Math.cos(r) * 9.5} x2={Math.sin(r) * 12.5} y2={-Math.cos(r) * 12.5} stroke="#fff" strokeWidth={1.75} strokeLinecap="round" />)}
      <circle r={6.5} fill="#fff" stroke={HALO} strokeOpacity={0.35} strokeWidth={1} />
      <title>Тяни — размер и поворот · ⇧ — по 15°</title>
    </g>}
    {tag && <g data-fx-readout="" transform={`translate(${tag.x} ${tag.y})`} pointerEvents="none">
      <rect width={tag.w} height={20} rx={10} fill="#111" fillOpacity={0.78} />
      <text x={tag.w / 2} y={14} textAnchor="middle" fill="#fff" fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }}>{label}</text>
    </g>}
  </svg>
}
