/// Центр и чистая зона эффекта в плоскости слоя; ручки проходят ту же перспективу, что и изображение.
import { useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { valueAt } from '../../lib/anim'
import { depthAt } from '../../lib/depthMap'
import { writeProp } from '../../lib/keys'
import { fromStage, stageScale, toStage, type LayerFrame, type OverlayView } from '../../lib/layerOverlay'
import { fxPath } from '../../lib/props'
import { renderTime } from '../../lib/timecode'
import type { Clip, Effect } from '../../lib/types'
import { effectDef } from '../../render/effects'

type P2 = [number, number]
interface Drag { kind: 'center' | 'radius'; p0: P2; center: P2; radius: number; distance: number }

export function CenterFxOverlay({ clip, effect, frame, view, k, toProject, time, fps }: { clip: Clip; effect: Effect; frame: LayerFrame; view: OverlayView; k: number; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }; time: number; fps: number }) {
  const drag = useRef<Drag | null>(null)
  const [dragging, setDragging] = useState(false)
  const def = effectDef(effect.type)!
  const keys = def.canvas!.center!
  const t = renderTime(time, fps)
  const val = (key: string) => {
    const p = def.params.find((p) => p.key === key)!
    return Math.min(p.max ?? Infinity, Math.max(p.min ?? -Infinity, valueAt<number>(clip, fxPath(effect.type, effect.id, key), t, fps, p.def as number)))
  }
  const set = (key: string, v: number) => writeProp(clip.id, fxPath(effect.type, effect.id, key), v)
  const w = frame.x1 - frame.x0, h = frame.y1 - frame.y0, half = Math.hypot(w, h) / 2
  if (w <= 0 || h <= 0) return null
  const center: P2 = [frame.x0 + w * val(keys.x), frame.y0 + h * val(keys.y)]
  const radius = keys.r ? val(keys.r) : 0
  // Радиус в долях: у радиального размытия и круглого рыбьего глаза — от половины диагонали, у рыбьего глаза «По рамке» — эллипс через углы рамки
  const oval = effect.type === 'warp' && val('aspect') >= 0.5
  const [rx, ry] = oval ? [w / Math.SQRT2, h / Math.SQRT2] : [half, half]
  const S = (x: number, y: number): P2 | null => {
    const p = toStage(frame, view, x, y)
    return p ? [p[0] * k, p[1] * k] : null
  }
  const at = (angle: number, r: number) => S(center[0] + Math.cos(angle) * r, center[1] + Math.sin(angle) * r)
  const local = (e: { clientX: number; clientY: number }) => {
    const p = toProject(e)
    return fromStage(frame, view, p.x, p.y)
  }
  const down = (e: RPointerEvent<SVGElement>, kind: Drag['kind']) => {
    if (e.button !== 0) return
    const p = local(e)
    if (!p) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { kind, p0: p, center, radius, distance: Math.hypot(p[0] - center[0], p[1] - center[1]) }
    setDragging(true)
  }
  const move = (e: RPointerEvent<SVGElement>) => {
    const d = drag.current, p = d && local(e)
    if (!d || !p) return
    if (d.kind === 'radius') {
      if (keys.r) set(keys.r, Math.min(1, Math.max(0, d.radius + (Math.hypot(p[0] - d.center[0], p[1] - d.center[1]) - d.distance) / rx)))
      return
    }
    const c: P2 = [d.center[0] + p[0] - d.p0[0], d.center[1] + p[1] - d.p0[1]]
    if (e.shiftKey) {
      const current = S(...c), mx = S(frame.x0 + w / 2, c[1]), my = S(c[0], frame.y0 + h / 2)
      if (current && mx && Math.hypot(current[0] - mx[0], current[1] - mx[1]) <= 8) c[0] = frame.x0 + w / 2
      if (current && my && Math.hypot(current[0] - my[0], current[1] - my[1]) <= 8) c[1] = frame.y0 + h / 2
    }
    set(keys.x, Math.min(2, Math.max(-1, (c[0] - frame.x0) / w)))
    set(keys.y, Math.min(2, Math.max(-1, (c[1] - frame.y0) / h)))
  }
  // Клик мимо ручки ставит центр в эту точку и сразу тянет его дальше
  const place = (e: RPointerEvent<SVGElement>) => {
    if (e.button !== 0) return
    const p = local(e)
    if (!p) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    set(keys.x, Math.min(2, Math.max(-1, (p[0] - frame.x0) / w)))
    set(keys.y, Math.min(2, Math.max(-1, (p[1] - frame.y0) / h)))
    pickDepth(p)
    drag.current = { kind: 'center', p0: p, center: p, radius, distance: 0 }
    setDragging(true)
  }
  // Точка со своей глубиной (свет «Своя»): клик ставит её чуть перед предметом под курсором
  const pickDepth = (p: P2) => {
    const param = keys.depth && def.params.find((d) => d.key === keys.depth)
    if (!param || (param.when && !param.when(Object.fromEntries(def.params.map((d) => [d.key, valueAt(clip, fxPath(effect.type, effect.id, d.key), t, fps, d.def)])) as never))) return
    const d = depthAt(clip, t, (p[0] - frame.x0) / w, (p[1] - frame.y0) / h)
    if (d !== null) set(keys.depth!, Math.max(0, d - 0.04))
  }
  const end = () => { drag.current = null; setDragging(false) }
  const handlers = { onPointerMove: move, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end }
  const points = (a: (P2 | null)[]) => a.filter((p): p is P2 => !!p).map((p) => p.join(',')).join(' ')
  const c = S(...center)
  const handle = at(0, Math.max(radius * rx, 24 / (k * stageScale(frame, view, ...center))))
  const ring = Array.from({ length: 96 }, (_, i) => S(center[0] + Math.cos(i * Math.PI / 48) * radius * rx, center[1] + Math.sin(i * Math.PI / 48) * radius * ry))
  const zoom = effect.type === 'radialBlur' ? val('zoom') : 0
  const spin = effect.type === 'radialBlur' ? val('spin') * Math.PI / 180 : 0
  const hintRadius = Math.min(w, h) * 0.16
  return <svg data-fx-overlay={effect.id} className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">
    {keys.place && <rect data-fx-place="" x="-100%" y="-100%" width="300%" height="300%" fill="transparent" pointerEvents="all" style={{ cursor: 'crosshair' }} onPointerDown={place} {...handlers}><title>Клик — поставить точку здесь</title></rect>}
    {keys.r && radius > 0 && <g>
      <polygon points={points(ring)} fill="none" stroke="#111" strokeWidth={3} strokeOpacity={0.55} />
      <polygon data-fx-clear="" points={points(ring)} fill="none" stroke="#fff" strokeWidth={1} strokeDasharray="5 4" />
    </g>}
    {dragging && Array.from({ length: 8 }, (_, i) => {
      const line = points(Array.from({ length: 9 }, (_, j) => {
        const t = (j / 8 - 0.5) * 0.24, angle = i * Math.PI / 4 + spin * t
        return at(angle, hintRadius * (1 + zoom * t))
      }))
      return <g key={i}>
        <polyline points={line} fill="none" stroke="#111" strokeWidth={3.5} strokeOpacity={0.55} />
        <polyline data-fx-direction="" points={line} fill="none" stroke="#fff" strokeWidth={1.5} strokeOpacity={0.9} />
      </g>
    })}
    {keys.r && handle && <g data-fx-handle="radius" transform={`translate(${handle[0]} ${handle[1]})`} pointerEvents="all" style={{ cursor: 'ew-resize' }} onPointerDown={(e) => down(e, 'radius')} {...handlers}>
      <circle r={10} fill="transparent" /><circle r={4} fill="#fff" stroke="#111" strokeWidth={1.5} /><title>{effect.type === 'radialBlur' ? 'Чистый центр · тяни — радиус' : 'Радиус · тяни'}</title>
    </g>}
    {c && <g data-fx-handle="center" transform={`translate(${c[0]} ${c[1]})`} pointerEvents="all" style={{ cursor: 'move' }} onPointerDown={(e) => down(e, 'center')} {...handlers}>
      <circle r={12} fill="transparent" />{keys.place && <><circle r={14} fill="none" stroke="#111" strokeWidth={3} strokeOpacity={0.55} /><circle r={14} fill="none" stroke="#fff" strokeWidth={1.25} /></>}<path d="M-8 0H8M0 -8V8" stroke="#111" strokeWidth={3.5} /><path d="M-8 0H8M0 -8V8" stroke="#fff" strokeWidth={1.5} /><title>Центр эффекта · ⇧ — прилипание к 50%</title>
    </g>}
  </svg>
}
