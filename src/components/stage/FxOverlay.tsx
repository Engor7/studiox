/// Форма виньетки на плоскости слоя: та же степенная норма, что в шейдере. Связанный эффект правит источник.
import { useEffect, useId, useRef, type PointerEvent as RPointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { valueAt } from '../../lib/anim'
import { pointCount, polyline } from '../../lib/bezier'
import { insertFxPoint, mapFxPath, removeFxPoints } from '../../lib/fxPathEdit'
import { pathBounds } from '../../lib/pathField'
import { setFxEdit } from '../../lib/effects'
import { writeProp } from '../../lib/keys'
import { frameOf, fromStage, toStage, type OverlayView } from '../../lib/layerOverlay'
import type { ClipBox } from '../../lib/project'
import { fxPath } from '../../lib/props'
import { renderTime } from '../../lib/timecode'
import { effectiveLocked, effectiveWindow } from '../../lib/tree'
import { effectDef } from '../../render/effects'
import { newVignettePath, vignetteNorm, vignettePoint, vignetteSource } from '../../render/effects/vignette'
import type { PathValue } from '../../lib/types'
import { PathOverlay } from './PathOverlay'
import { DialFxOverlay } from './DialFxOverlay'
import { CenterFxOverlay } from './CenterFxOverlay'
import { DepthPickOverlay, DepthZonePickOverlay } from './DepthPickOverlay'
import { LensFxOverlay } from './LensFxOverlay'
import { ZonesFxOverlay } from './ZonesFxOverlay'

type P2 = [number, number]
type Handle = 'center' | 'size' | 'soft' | 'round' | 'width' | 'height' | 'rotate' | 'free'
interface Drag { kind: Handle; p0: P2; center: P2; size: number; round: number; width: number; height: number; rotation: number; rect: boolean; angle0: number; resize?: { sx: number; sy: number; bounds: readonly number[] } }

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
  const effect = clip?.effects.find((e) => e.id === edit?.effectId)
  const candidate = clip && effect && vignetteSource(clip, effect)
  const source = candidate && effectDef(candidate.type)?.canvas?.vignette ? candidate : effect
  const custom = !!clip && !!source && valueAt<number>(clip, fxPath(source.type, source.id, 'vShape'), renderTime(time, project.fps || 30), project.fps || 30, 0) >= 1.5

  useEffect(() => {
    if (!active || custom) return
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || (e.target as HTMLElement | null)?.closest('input, textarea, select') || e.code !== 'Escape') return
      setFxEdit('', null)
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [active, custom])
  useEffect(() => { drag.current = null }, [edit, active, playing, free, locked])

  const frame = clip && frameOf(clip, boxes, project, true)
  const [start, end] = windowOf.split(':').map(Number)
  if (!active || !clip || !effect || !source || !frame || !view || free || playing || locked || time < start || time >= end) return null
  if (edit.zone) return effect.front ? <DepthZonePickOverlay key={`zone:${effect.id}`} clip={clip} effect={effect} frame={frame} view={view} toProject={toProject} time={time} fps={project.fps || 30} /> : null
  const zones = effectDef(effect.type)?.canvas?.zones
  const zonesOff = zones?.unless && Math.round(valueAt<number>(clip, fxPath(effect.type, effect.id, zones.unless[0]), renderTime(time, project.fps || 30), project.fps || 30, 0)) === zones.unless[1]
  if (zones && !zonesOff) return <ZonesFxOverlay key={effect.id} clip={clip} effect={effect} frame={frame} view={view} k={k} toProject={toProject} time={time} fps={project.fps || 30} />
  // Линза на фоне привязана к рамке своего слоя, как стекло (ctx.anchor): едет вместе с фигурой, поэтому и ручки — в её плоскости, а не в кадре
  if (effectDef(effect.type)?.canvas?.lens) return <LensFxOverlay key={effect.id} clip={clip} effect={effect} frame={(clip.fxTarget === 'back' && frameOf(clip, boxes, project)) || frame} view={view} k={k} toProject={toProject} time={time} fps={project.fps || 30} />
  if (effectDef(effect.type)?.canvas?.dial) return <DialFxOverlay key={effect.id} clip={clip} effect={effect} frame={frame} view={view} k={k} toProject={toProject} time={time} fps={project.fps || 30} />
  if (effectDef(effect.type)?.canvas?.pick) return <DepthPickOverlay key={effect.id} clip={clip} effect={effect} frame={frame} view={view} k={k} toProject={toProject} time={time} fps={project.fps || 30} />
  const pivot = effectDef(effect.type)?.canvas?.center
  if (pivot?.unless && Math.round(valueAt<number>(clip, fxPath(effect.type, effect.id, pivot.unless[0]), renderTime(time, project.fps || 30), project.fps || 30, 0)) === pivot.unless[1]) return null
  if (pivot) return <CenterFxOverlay key={effect.id} clip={clip} effect={effect} frame={frame} view={view} k={k} toProject={toProject} time={time} fps={project.fps || 30} />
  if (!effectDef(effect.type)?.canvas?.vignette) return null
  const fps = project.fps || 30
  const t = renderTime(time, fps)
  if (valueAt<number>(clip, fxPath(effect.type, effect.id, 'vignette'), t, fps, 0) < 0.5) return null
  const val = (key: string) => {
    const p = effectDef(source.type)!.params.find((d) => d.key === key)!
    return Math.min(p.max ?? Infinity, Math.max(p.min ?? -Infinity, valueAt<number>(clip, fxPath(source.type, source.id, key), t, fps, p.def as number)))
  }
  const set = (key: string, v: number) => writeProp(clip.id, fxPath(source.type, source.id, key), v)
  const center: P2 = [val('vX'), val('vY')]
  const size = val('vSize'), soft = val('vSoft'), round = val('vRound')
  const width = val('vWidth'), height = val('vHeight'), rotation = val('vRotation'), rect = val('vShape') >= 0.5
  const angle = (rotation % 360) * Math.PI / 180, cs = Math.cos(angle), sn = Math.sin(angle)
  const pathValue = valueAt<PathValue>(clip, fxPath(source.type, source.id, 'vPath'), t, fps, [])
  const path = pointCount(pathValue) >= 3 ? pathValue : newVignettePath(true)
  const bounds = custom ? pathBounds(path) : [-1, -1, 1, 1]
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
  const outer = custom ? polyline(path, true, 32).map(([x, y]) => at(x * size, y * size)).filter((p): p is P2 => !!p) : contour(size)
  const inner = contour(size * (1 - soft))
  const corners = [[frame.x0, frame.y0], [frame.x1, frame.y0], [frame.x1, frame.y1], [frame.x0, frame.y1]].map(([x, y]) => S(x, y)).filter((p): p is P2 => !!p)
  const points = (a: P2[]) => a.map((p) => p.join(',')).join(' ')

  const down = (e: RPointerEvent<SVGElement>, kind: Handle, resize?: Drag['resize']) => {
    if (e.button !== 0) return
    const p = local(e)
    if (!p) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { kind, p0: p, center, size, round, width, height, rotation, rect, angle0: Math.atan2((p[1] - center[1]) * h, (p[0] - center[0]) * w), resize }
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
    if (d.kind === 'free' && d.resize) {
      const { sx, sy, bounds: b } = d.resize
      const gx = (sx ? b[sx > 0 ? 2 : 0] : (b[0] + b[2]) / 2) * w * d.size * d.width / 2
      const gy = (sy ? b[sy > 0 ? 3 : 1] : (b[1] + b[3]) / 2) * h * d.size * d.height / 2
      const fx = e.altKey ? 0 : (sx ? b[sx > 0 ? 0 : 2] : (b[0] + b[2]) / 2) * w * d.size * d.width / 2
      const fy = e.altKey ? 0 : (sy ? b[sy > 0 ? 1 : 3] : (b[1] + b[3]) / 2) * h * d.size * d.height / 2
      const dx0 = (d.p0[0] - d.center[0]) * w, dy0 = (d.p0[1] - d.center[1]) * h
      const nx = gx + (sx ? x - (dx0 * cs + dy0 * sn) : 0)
      const ny = gy + (sy ? y - (-dx0 * sn + dy0 * cs) : 0)
      let kx = sx && Math.abs(gx - fx) > 1e-9 ? (nx - fx) / (gx - fx) : 1
      let ky = sy && Math.abs(gy - fy) > 1e-9 ? (ny - fy) / (gy - fy) : 1
      if (e.shiftKey) {
        const ax = sx ? gx - fx : 0, ay = sy ? gy - fy : 0
        kx = ky = ((nx - fx) * ax + (ny - fy) * ay) / Math.max(1e-9, ax * ax + ay * ay)
      }
      const nw = Math.min(4, Math.max(0.01, d.width * kx)), nh = Math.min(4, Math.max(0.01, d.height * ky))
      const mx = fx * (1 - nw / d.width), my = fy * (1 - nh / d.height)
      set('vWidth', nw)
      set('vHeight', nh)
      set('vX', Math.min(2, Math.max(-1, d.center[0] + (mx * cs - my * sn) / w)))
      set('vY', Math.min(2, Math.max(-1, d.center[1] + (mx * sn + my * cs) / h)))
      return
    }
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
    return <g key={`${kind}${i}`} data-fx-handle={`${kind}:${i}`} transform={`translate(${p[0]} ${p[1]})`} pointerEvents="all" style={{ cursor: 'crosshair' }} onPointerDown={(e) => down(e, kind === 'size' && !e.shiftKey ? (x ? 'width' : 'height') : kind)} {...handlers}>
      <circle r={9} fill="transparent" />
      {kind === 'size' ? <circle r={4} fill="#fff" stroke="#111" strokeWidth={1.5} /> : <rect x={-3.5} y={-3.5} width={7} height={7} fill="#111" stroke="#fff" strokeWidth={1.5} />}
      <title>{kind === 'size' ? `${x ? 'Ширина' : 'Высота'} виньетки · ⇧ — общий размер` : 'Мягкость: от этой линии эффект начинается'}</title>
    </g>
  })
  const c = at(0, 0)
  const diagonal = size * 2 ** (-1 / (12 - 10 * round))
  const rh = rect ? null : at(diagonal, diagonal)
  const top = custom ? at((bounds[0] + bounds[2]) * size / 2, bounds[1] * size) : at(0, -size)
  const knob = c && top ? (() => {
    const dx = top[0] - c[0], dy = top[1] - c[1], len = Math.hypot(dx, dy)
    return len > 1e-6 ? [top[0] + dx * 26 / len, top[1] + dy * 26 / len] as P2 : null
  })() : null
  const axisX = at(size, 0), axisY = at(0, size)
  const padX = c && axisX ? 12 / Math.max(1, Math.hypot(axisX[0] - c[0], axisX[1] - c[1])) : 0
  const padY = c && axisY ? 12 / Math.max(1, Math.hypot(axisY[0] - c[0], axisY[1] - c[1])) : 0
  const resizePoints = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]].map(([sx, sy]) => ({ sx, sy, p: at((sx ? bounds[sx > 0 ? 2 : 0] + sx * padX : (bounds[0] + bounds[2]) / 2) * size, (sy ? bounds[sy > 0 ? 3 : 1] + sy * padY : (bounds[1] + bounds[3]) / 2) * size) }))
  return (
    <svg data-fx-overlay={effect.id} className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">
      <defs><clipPath id={uid}><polygon points={points(corners)} /></clipPath></defs>
      {!custom && ([['outer', outer, 'size'], ['inner', inner, 'soft']] as const).map(([name, line, kind]) => <g key={name}>
        <polygon points={points(line)} stroke="#111" strokeWidth={3} strokeOpacity={0.55} fill="none" strokeDasharray={name === 'inner' ? '5 4' : undefined} />
        <polygon data-vignette-contour={name} points={points(line)} stroke="#fff" strokeWidth={1} strokeOpacity={0.3} fill="none" strokeDasharray={name === 'inner' ? '5 4' : undefined} />
        <polygon points={points(line)} clipPath={`url(#${uid})`} stroke="#fff" strokeWidth={1} fill="none" strokeDasharray={name === 'inner' ? '5 4' : undefined} />
        <polygon data-fx-line={name} points={points(line)} stroke="transparent" strokeWidth={10} fill="none" pointerEvents="stroke" style={{ cursor: 'crosshair' }} onPointerDown={(e) => down(e, kind)} {...handlers}><title>{name === 'outer' ? 'Полная сила эффекта · тяни — размер виньетки' : 'Начало эффекта · тяни — мягкость виньетки'}</title></polygon>
      </g>)}
      {!custom && handles('size', size)}
      {!custom && handles('soft', size * (1 - soft))}
      {custom && <g data-fx-path="">
        <polygon data-vignette-contour="outer" points={points(outer)} fill="none" stroke="none" />
        <polygon points={points(resizePoints.filter((_, i) => i % 2 === 0).map((q) => q.p).filter((p): p is P2 => !!p))} fill="none" stroke="#fff" strokeOpacity={0.45} strokeWidth={1} strokeDasharray="3 4" />
        {resizePoints.map(({ sx, sy, p }) => p && <rect key={`${sx}${sy}`} data-fx-resize={`${sx},${sy}`} x={p[0] - 4} y={p[1] - 4} width={8} height={8} fill="#fff" stroke="#111" pointerEvents="all" style={{ cursor: 'crosshair' }} onPointerDown={(e) => down(e, 'free', { sx, sy, bounds })} {...handlers}><title>Размер контура · ⇧ — пропорции · ⌥ — от центра</title></rect>)}
        <PathOverlay key={source.id} value={path} closed color="#fff"
          toScreen={(x, y) => at(x * size, y * size)}
          fromPointer={(e) => {
            const p = local(e)
            if (!p) return null
            const dx = (p[0] - center[0]) * w, dy = (p[1] - center[1]) * h
            return [(dx * cs + dy * sn) * 2 / Math.max(1e-6, w * size * width), (-dx * sn + dy * cs) * 2 / Math.max(1e-6, h * size * height)]
          }}
          onChange={(v) => writeProp(clip.id, fxPath(source.type, source.id, 'vPath'), v)}
          onAppend={(x, y) => mapFxPath(clip.id, source.id, (v) => [...v, x, y, 0, 0, 0, 0])}
          onInsert={(s, u) => insertFxPoint(clip.id, source.id, s, u)}
          onRemove={(indices) => removeFxPoints(clip.id, source.id, indices)}
          onClose={() => setFxEdit(clip.id, effect.id)}
          onFinish={() => setFxEdit('', null)}
          onExit={() => setFxEdit('', null)}
          onDelete={() => set('vShape', 0)}
        />
      </g>}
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
