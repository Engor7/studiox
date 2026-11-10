/// Форма виньетки на плоскости слоя: та же степенная норма, что в шейдере. Связанный эффект правит источник.
import { useEffect, useId, useRef, type PointerEvent as RPointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { valueAt } from '../../lib/anim'
import { setFxEdit } from '../../lib/effects'
import { writeProp } from '../../lib/keys'
import { frameOf, fromStage, toStage, type OverlayView } from '../../lib/layerOverlay'
import type { ClipBox } from '../../lib/project'
import { fxPath } from '../../lib/props'
import { renderTime } from '../../lib/timecode'
import { effectiveLocked, effectiveWindow } from '../../lib/tree'
import { effectDef } from '../../render/effects'
import { vignetteNorm, vignettePoint, vignetteSource } from '../../render/effects/vignette'

type P2 = [number, number]
type Handle = 'center' | 'size' | 'soft' | 'round' | 'width' | 'height' | 'rotate'
interface Drag { kind: Handle; p0: P2; center: P2; size: number; round: number; width: number; height: number; rotation: number; rect: boolean; angle0: number }

export function FxOverlay({ boxes, k, toProject, view, free }: { boxes: ClipBox[]; k: number; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }; view: OverlayView | null; free: boolean }) {
  const edit = useEditor((s) => s.fxEdit)
  const mainId = useEditor((s) => s.selection[s.selection.length - 1])
  const clip = useEditor((s) => s.clips.find((c) => c.id === s.fxEdit?.clipId))
  const locked = useEditor((s) => !!clip && effectiveLocked(s.clips, clip))
  const time = useEditor((s) => s.time)
  const project = useEditor((s) => s.project)
  const playing = useEditor((s) => s.playing)
  const windowOf = useEditor((s) => clip ? effectiveWindow(s.clips, clip).join(':') : '')
  const drag = useRef<Drag | null>(null)
  const uid = useId()
  const active = !!clip && mainId === clip.id && !!edit

  useEffect(() => {
    if (!active) return
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || (e.target as HTMLElement | null)?.closest('input, textarea, select') || e.code !== 'Escape') return
      setFxEdit('', null)
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [active])
  useEffect(() => { drag.current = null }, [edit, active, playing, free, locked])

  const effect = clip?.effects.find((e) => e.id === edit?.effectId)
  const frame = clip && frameOf(clip, boxes, project)
  const [start, end] = windowOf.split(':').map(Number)
  if (!active || !clip || !effect || !frame || !view || free || playing || locked || time < start || time >= end || !effectDef(effect.type)?.canvas?.vignette) return null
  const fps = project.fps || 30
  const t = renderTime(time, fps)
  if (valueAt<number>(clip, fxPath(effect.type, effect.id, 'vignette'), t, fps, 0) < 0.5) return null
  const candidate = vignetteSource(clip, effect)
  const source = candidate && effectDef(candidate.type)?.canvas?.vignette ? candidate : effect
  const val = (key: string) => {
    const p = effectDef(source.type)!.params.find((d) => d.key === key)!
    return Math.min(p.max ?? Infinity, Math.max(p.min ?? -Infinity, valueAt<number>(clip, fxPath(source.type, source.id, key), t, fps, p.def as number)))
  }
  const set = (key: string, v: number) => writeProp(clip.id, fxPath(source.type, source.id, key), v)
  const center: P2 = [val('vX'), val('vY')]
  const size = val('vSize'), soft = val('vSoft'), round = val('vRound')
  const width = val('vWidth'), height = val('vHeight'), rotation = val('vRotation'), rect = val('vShape') >= 0.5
  const angle = (rotation % 360) * Math.PI / 180, cs = Math.cos(angle), sn = Math.sin(angle)
  const w = frame.x1 - frame.x0, h = frame.y1 - frame.y0
  if (w <= 0 || h <= 0) return null
  const S = (x: number, y: number): P2 | null => {
    const p = toStage(frame, view, x, y)
    return p ? [p[0] * k, p[1] * k] : null
  }
  const at = (qx: number, qy: number) => {
    const x = w * qx * width / 2, y = h * qy * height / 2
    return S(frame.x0 + w * center[0] + x * cs - y * sn, frame.y0 + h * center[1] + x * sn + y * cs)
  }
  const local = (e: { clientX: number; clientY: number }): P2 | null => {
    const q = toProject(e)
    const p = fromStage(frame, view, q.x, q.y)
    return p ? [(p[0] - frame.x0) / w, (p[1] - frame.y0) / h] : null
  }
  const contour = (r: number) => Array.from({ length: 96 }, (_, i) => {
    return at(...vignettePoint(r, i * Math.PI / 48, round, rect))
  }).filter((p): p is P2 => !!p)
  const outer = contour(size), inner = contour(size * (1 - soft))
  const corners = [[frame.x0, frame.y0], [frame.x1, frame.y0], [frame.x1, frame.y1], [frame.x0, frame.y1]].map(([x, y]) => S(x, y)).filter((p): p is P2 => !!p)
  const points = (a: P2[]) => a.map((p) => p.join(',')).join(' ')

  const down = (e: RPointerEvent<SVGElement>, kind: Handle) => {
    if (e.button !== 0) return
    const p = local(e)
    if (!p) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { kind, p0: p, center, size, round, width, height, rotation, rect, angle0: Math.atan2((p[1] - center[1]) * h, (p[0] - center[0]) * w) }
  }
  const move = (e: RPointerEvent<SVGElement>) => {
    const d = drag.current
    const p = d && local(e)
    if (!d || !p) return
    if (d.kind === 'center') {
      const c: P2 = [d.center[0] + p[0] - d.p0[0], d.center[1] + p[1] - d.p0[1]]
      if (e.shiftKey) {
        const current = S(frame.x0 + w * c[0], frame.y0 + h * c[1])
        const midX = S(frame.x0 + w / 2, frame.y0 + h * c[1])
        const midY = S(frame.x0 + w * c[0], frame.y0 + h / 2)
        if (current && midX && Math.hypot(current[0] - midX[0], current[1] - midX[1]) <= 8) c[0] = 0.5
        if (current && midY && Math.hypot(current[0] - midY[0], current[1] - midY[1]) <= 8) c[1] = 0.5
      }
      set('vX', Math.min(2, Math.max(-1, c[0])))
      set('vY', Math.min(2, Math.max(-1, c[1])))
      return
    }
    const dx = (p[0] - d.center[0]) * w, dy = (p[1] - d.center[1]) * h
    if (d.kind === 'rotate') {
      const a = Math.atan2(dy, dx)
      let deg = d.rotation + ((a - d.angle0) * 180 / Math.PI + 540) % 360 - 180
      if (e.shiftKey) deg = Math.round(deg / 15) * 15
      set('vRotation', deg)
      return
    }
    const a = (d.rotation % 360) * Math.PI / 180, cs = Math.cos(a), sn = Math.sin(a)
    const x = dx * cs + dy * sn, y = -dx * sn + dy * cs
    if (d.kind === 'width' || d.kind === 'height') {
      const v = d.kind === 'width' ? Math.abs(x) * 2 / (w * Math.max(d.size, 1e-6)) : Math.abs(y) * 2 / (h * Math.max(d.size, 1e-6))
      set(d.kind === 'width' ? 'vWidth' : 'vHeight', Math.min(4, Math.max(0.01, v)))
      return
    }
    const qx = x * 2 / (w * d.width), qy = y * 2 / (h * d.height)
    const r = vignetteNorm(qx, qy, d.round, d.rect)
    if (d.kind === 'size') set('vSize', Math.min(2, r))
    else if (d.kind === 'soft') set('vSoft', Math.min(1, Math.max(0, 1 - r / Math.max(d.size, 1e-6))))
    else {
      // Ромб движется по диагонали; проекция на неё не меняет размер виньетки
      const a = (Math.abs(qx) + Math.abs(qy)) / 2
      const ratio = Math.min(2 ** 0.5, Math.max(2 ** (1 / 12), d.size / Math.max(a, 1e-6)))
      set('vRound', Math.min(1, Math.max(0, (12 - Math.log(2) / Math.log(ratio)) / 10)))
    }
  }
  const handlers = { onPointerMove: move, onPointerUp: () => { drag.current = null }, onPointerCancel: () => { drag.current = null }, onLostPointerCapture: () => { drag.current = null } }
  const handles = (kind: 'size' | 'soft', r: number) => [[1, 0], [0, 1], [-1, 0], [0, -1]].map(([x, y], i) => {
    const p = at(x * r, y * r)
    if (!p) return null
    return <g key={`${kind}${i}`} data-fx-handle={`${kind}:${i}`} transform={`translate(${p[0]} ${p[1]})`} pointerEvents="all" style={{ cursor: 'crosshair' }} onPointerDown={(e) => down(e, kind === 'size' && e.altKey ? (x ? 'width' : 'height') : kind)} {...handlers}>
      <circle r={9} fill="transparent" />
      {kind === 'size' ? <circle r={4} fill="#fff" stroke="#111" strokeWidth={1.5} /> : <rect x={-3.5} y={-3.5} width={7} height={7} fill="#111" stroke="#fff" strokeWidth={1.5} />}
      <title>{kind === 'size' ? `Размер виньетки · ⌥ — только ${x ? 'ширина' : 'высота'}` : 'Мягкость: от этой линии эффект начинается'}</title>
    </g>
  })
  const c = at(0, 0)
  const diagonal = size * 2 ** (-1 / (12 - 10 * round))
  const rh = rect ? null : at(diagonal, diagonal)
  const top = at(0, -size)
  const knob = c && top ? (() => {
    const dx = top[0] - c[0], dy = top[1] - c[1], len = Math.hypot(dx, dy)
    return len > 1e-6 ? [top[0] + dx * 26 / len, top[1] + dy * 26 / len] as P2 : null
  })() : null
  return (
    <svg data-fx-overlay={effect.id} className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">
      <defs><clipPath id={uid}><polygon points={points(corners)} /></clipPath></defs>
      {([['outer', outer, 'size'], ['inner', inner, 'soft']] as const).map(([name, line, kind]) => <g key={name}>
        <polygon points={points(line)} stroke="#111" strokeWidth={3} strokeOpacity={0.55} fill="none" strokeDasharray={name === 'inner' ? '5 4' : undefined} />
        <polygon data-vignette-contour={name} points={points(line)} stroke="#fff" strokeWidth={1} strokeOpacity={0.3} fill="none" strokeDasharray={name === 'inner' ? '5 4' : undefined} />
        <polygon points={points(line)} clipPath={`url(#${uid})`} stroke="#fff" strokeWidth={1} fill="none" strokeDasharray={name === 'inner' ? '5 4' : undefined} />
        <polygon data-fx-line={name} points={points(line)} stroke="transparent" strokeWidth={10} fill="none" pointerEvents="stroke" style={{ cursor: 'crosshair' }} onPointerDown={(e) => down(e, kind)} {...handlers}><title>{name === 'outer' ? 'Полная сила эффекта · тяни — размер виньетки' : 'Начало эффекта · тяни — мягкость виньетки'}</title></polygon>
      </g>)}
      {handles('size', size)}
      {handles('soft', size * (1 - soft))}
      {top && knob && <g>
        <path d={`M${top[0]} ${top[1]}L${knob[0]} ${knob[1]}`} stroke="#111" strokeWidth={3} />
        <path d={`M${top[0]} ${top[1]}L${knob[0]} ${knob[1]}`} stroke="#fff" strokeWidth={1} />
        <g data-fx-handle="rotate" transform={`translate(${knob[0]} ${knob[1]})`} pointerEvents="all" style={{ cursor: 'grab' }} onPointerDown={(e) => down(e, 'rotate')} {...handlers}>
          <circle r={10} fill="transparent" /><circle r={4.5} fill="#111" stroke="#fff" strokeWidth={1.5} /><title>Поворот виньетки · ⇧ — шагом 15°</title>
        </g>
      </g>}
      {rh && <g data-fx-handle="round" transform={`translate(${rh[0]} ${rh[1]})`} pointerEvents="all" style={{ cursor: 'nwse-resize' }} onPointerDown={(e) => down(e, 'round')} {...handlers}>
        <circle r={10} fill="transparent" /><path d="M0 -5L5 0L0 5L-5 0Z" fill="#fff" stroke="#111" strokeWidth={1.5} /><title>Округлость виньетки</title>
      </g>}
      {c && <g data-fx-handle="center" transform={`translate(${c[0]} ${c[1]})`} pointerEvents="all" style={{ cursor: 'move' }} onPointerDown={(e) => down(e, 'center')} {...handlers}>
        <circle r={12} fill="transparent" /><path d="M-8 0H8M0 -8V8" stroke="#111" strokeWidth={3.5} /><path d="M-8 0H8M0 -8V8" stroke="#fff" strokeWidth={1.5} /><title>Центр виньетки · ⇧ — прилипание к 50%</title>
      </g>}
    </svg>
  )
}
