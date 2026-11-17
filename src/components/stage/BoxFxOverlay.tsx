/// Рамка света на холсте («Свет из окна»): та же геометрия, что в шейдере — центр, поворот, скос лучей, размер от половины диагонали.
/// Внутри — сдвинуть, углы — размер, стороны — пропорции, круг над рамкой — поворот (⇧ — по 15°), клик мимо — центр сюда.
import { useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { valueAt } from '../../lib/anim'
import { writeProp } from '../../lib/keys'
import { fromStage, stageScale, toStage, type LayerFrame, type OverlayView } from '../../lib/layerOverlay'
import { fxPath } from '../../lib/props'
import { renderTime } from '../../lib/timecode'
import type { Clip, Effect } from '../../lib/types'
import { effectDef } from '../../render/effects'
import type { FxValues } from '../../render/effects/types'

type P2 = [number, number]
type Kind = 'move' | 'size' | 'aspectX' | 'aspectY' | 'rotate'
interface Geo { c: P2; S: number; cs: number; sn: number; skew: number }
interface Drag { kind: Kind; p0: P2; geo: Geo; size: number; angle: number }

export function BoxFxOverlay({ clip, effect, frame, view, k, toProject, time, fps }: { clip: Clip; effect: Effect; frame: LayerFrame; view: OverlayView; k: number; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }; time: number; fps: number }) {
  const drag = useRef<Drag | null>(null)
  const [dragging, setDragging] = useState(false)
  const def = effectDef(effect.type)!
  const keys = def.canvas!.box!
  const t = renderTime(time, fps)
  const param = (key: string) => def.params.find((p) => p.key === key)!
  const val = (key: string) => {
    const p = param(key)
    return Math.min(p.max ?? Infinity, Math.max(p.min ?? -Infinity, valueAt<number>(clip, fxPath(effect.type, effect.id, key), t, fps, p.def as number)))
  }
  const set = (key: string, v: number) => {
    const p = param(key)
    writeProp(clip.id, fxPath(effect.type, effect.id, key), Math.min(p.max ?? Infinity, Math.max(p.min ?? -Infinity, v)))
  }
  const w = frame.x1 - frame.x0, h = frame.y1 - frame.y0
  if (w <= 0 || h <= 0) return null
  const values = Object.fromEntries(def.params.filter((p) => typeof p.def === 'number').map((p) => [p.key, val(p.key)])) as FxValues
  // Пропорции правятся, только когда рисунок их слушает: у листвы рамка лишь показывает масштаб
  const shaped = param(keys.aspect).when?.(values) ?? true
  const aspect = shaped ? val(keys.aspect) : 0
  const half: P2 = [keys.half * 2 ** -aspect, keys.half * 2 ** aspect]
  const a = (val(keys.angle) * Math.PI) / 180
  const geo: Geo = { c: [frame.x0 + w * val(keys.x), frame.y0 + h * val(keys.y)], S: val(keys.size) * Math.hypot(w, h) / 2, cs: Math.cos(a), sn: Math.sin(a), skew: val(keys.skew) }
  // Точка окна u (ось Y — к окну) в плоскость слоя (Y вниз) и обратно: как windowUv в шейдере
  const world = (g: Geo, u: P2): P2 => {
    const r = [g.S * (u[0] - g.skew * u[1]), g.S * u[1]]
    return [g.c[0] + r[0] * g.cs + r[1] * g.sn, g.c[1] - (-r[0] * g.sn + r[1] * g.cs)]
  }
  const toU = (g: Geo, p: P2): P2 => {
    const d = [p[0] - g.c[0], g.c[1] - p[1]]
    const r = [g.cs * d[0] - g.sn * d[1], g.sn * d[0] + g.cs * d[1]]
    return [r[0] / g.S + g.skew * r[1] / g.S, r[1] / g.S]
  }
  const S = (p: P2): P2 | null => {
    const q = toStage(frame, view, p[0], p[1])
    return q ? [q[0] * k, q[1] * k] : null
  }
  const local = (e: { clientX: number; clientY: number }) => {
    const p = toProject(e)
    return fromStage(frame, view, p.x, p.y)
  }
  const begin = (e: RPointerEvent<SVGElement>, kind: Kind) => {
    if (e.button !== 0) return
    const p = local(e)
    if (!p) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { kind, p0: p, geo, size: val(keys.size), angle: val(keys.angle) }
    setDragging(true)
  }
  const setCenter = (c: P2) => {
    set(keys.x, (c[0] - frame.x0) / w)
    set(keys.y, (c[1] - frame.y0) / h)
  }
  const move = (e: RPointerEvent<SVGElement>) => {
    const d = drag.current, p = d && local(e)
    if (!d || !p) return
    const g = d.geo
    if (d.kind === 'move') {
      const c: P2 = [g.c[0] + p[0] - d.p0[0], g.c[1] + p[1] - d.p0[1]]
      if (e.shiftKey) {
        const at = S(c), mx = S([frame.x0 + w / 2, c[1]]), my = S([c[0], frame.y0 + h / 2])
        if (at && mx && Math.hypot(at[0] - mx[0], at[1] - mx[1]) <= 8) c[0] = frame.x0 + w / 2
        if (at && my && Math.hypot(at[0] - my[0], at[1] - my[1]) <= 8) c[1] = frame.y0 + h / 2
      }
      setCenter(c)
    } else if (d.kind === 'size') {
      const from = Math.hypot(d.p0[0] - g.c[0], d.p0[1] - g.c[1])
      if (from > 1e-6) set(keys.size, d.size * Math.hypot(p[0] - g.c[0], p[1] - g.c[1]) / from)
    } else if (d.kind === 'aspectY' || d.kind === 'aspectX') {
      const u = toU(g, p)
      const along = Math.max(1e-3, Math.abs(d.kind === 'aspectY' ? u[1] : u[0]) / keys.half)
      set(keys.aspect, d.kind === 'aspectY' ? Math.log2(along) : -Math.log2(along))
    } else {
      // Угол по часовой от оси «к окну»: круг стоит над верхней стороной, со скосом она смещена на atan(−skew)
      const v = [p[0] - g.c[0], g.c[1] - p[1]]
      let deg = ((Math.atan2(v[0], v[1]) - Math.atan2(-g.skew, 1)) * 180) / Math.PI
      if (e.shiftKey) deg = Math.round(deg / 15) * 15
      deg = ((deg % 360) + 540) % 360 - 180
      set(keys.angle, deg)
    }
  }
  const place = (e: RPointerEvent<SVGElement>) => {
    if (e.button !== 0) return
    const p = local(e)
    if (!p) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    setCenter(p)
    drag.current = { kind: 'move', p0: p, geo: { ...geo, c: p }, size: val(keys.size), angle: val(keys.angle) }
    setDragging(true)
  }
  const end = () => { drag.current = null; setDragging(false) }
  const handlers = { onPointerMove: move, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end }
  const corners = ([[-1, 1], [1, 1], [1, -1], [-1, -1]] as P2[]).map(([sx, sy]) => world(geo, [sx * half[0], sy * half[1]]))
  const outline = corners.map(S)
  if (outline.some((p) => !p)) return null
  const points = (outline as P2[]).map((p) => p.join(',')).join(' ')
  const c = S(geo.c)
  // Круг поворота — за верхней стороной на 28 точек экрана
  const top = world(geo, [0, half[1]])
  const unit = 1 / (k * stageScale(frame, view, ...geo.c))
  const dir = [top[0] - geo.c[0], top[1] - geo.c[1]], len = Math.hypot(dir[0], dir[1]) || 1
  const knob = S([top[0] + dir[0] / len * 28 * unit, top[1] + dir[1] / len * 28 * unit])
  const topS = S(top)
  const sides: [Kind, P2][] = shaped ? [['aspectY', [0, half[1]]], ['aspectY', [0, -half[1]]], ['aspectX', [half[0], 0]], ['aspectX', [-half[0], 0]]] : []
  const dot = (p: P2 | null, kind: Kind, name: string, cursor: string, title: string) => p && <g key={name} data-fx-handle={name} transform={`translate(${p[0]} ${p[1]})`} pointerEvents="all" style={{ cursor }} onPointerDown={(e) => begin(e, kind)} {...handlers}>
    <circle r={10} fill="transparent" />
    {kind === 'rotate' ? <circle r={5} fill="#fff" stroke="#111" strokeWidth={1.5} /> : <rect x={-4} y={-4} width={8} height={8} rx={1.5} fill="#fff" stroke="#111" strokeWidth={1.5} />}
    <title>{title}</title>
  </g>
  return <svg data-fx-overlay={effect.id} className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">
    <rect data-fx-place="" x="-100%" y="-100%" width="300%" height="300%" fill="transparent" pointerEvents="all" style={{ cursor: 'crosshair' }} onPointerDown={place} {...handlers}><title>Клик — поставить свет сюда</title></rect>
    <polygon data-fx-handle="body" points={points} fill="transparent" pointerEvents="all" style={{ cursor: 'move' }} onPointerDown={(e) => begin(e, 'move')} {...handlers}><title>Тяни — переместить свет</title></polygon>
    <polygon points={points} fill="none" stroke="#111" strokeWidth={3} strokeOpacity={0.5} pointerEvents="none" />
    <polygon data-fx-box="" points={points} fill="none" stroke="#fff" strokeWidth={1.25} strokeDasharray={dragging ? undefined : '6 4'} pointerEvents="none" />
    {topS && knob && <line x1={topS[0]} y1={topS[1]} x2={knob[0]} y2={knob[1]} stroke="#fff" strokeWidth={1.25} pointerEvents="none" />}
    {c && <g data-fx-handle="center" transform={`translate(${c[0]} ${c[1]})`} pointerEvents="all" style={{ cursor: 'move' }} onPointerDown={(e) => begin(e, 'move')} {...handlers}>
      <circle r={12} fill="transparent" /><path d="M-8 0H8M0 -8V8" stroke="#111" strokeWidth={3.5} /><path d="M-8 0H8M0 -8V8" stroke="#fff" strokeWidth={1.5} /><title>Центр света · ⇧ — прилипание к 50%</title>
    </g>}
    {sides.map(([kind, u], i) => dot(S(world(geo, u)), kind, `side:${i}`, 'ns-resize', 'Пропорции окна · тяни'))}
    {corners.map((p, i) => dot(S(p), 'size', `size:${i}`, 'nwse-resize', 'Размер · тяни'))}
    {dot(knob, 'rotate', 'rotate', 'grab', 'Поворот · ⇧ — по 15°')}
  </svg>
}
