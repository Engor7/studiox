/// Пипетка глубины на холсте: наведение показывает глубину под курсором, клик ставит её в параметр эффекта
/// (фокус размытия, граница цвета, опора объёма), в границу маски «Глубина» или в зону эффекта по глубине
/// и тянется дальше — значение идёт за курсором.
import { useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { depthAt } from '../../lib/depthMap'
import { writeProp } from '../../lib/keys'
import { fromStage, type LayerFrame, type OverlayView } from '../../lib/layerOverlay'
import { fxPath } from '../../lib/props'
import { renderTime } from '../../lib/timecode'
import type { Clip, Effect, LayerMask } from '../../lib/types'
import { patchSelectedFront } from '../../lib/effectSelection'
import { pickedZone } from '../../lib/depthFront'
import { effectDef } from '../../render/effects'
import { maskPath } from '../../lib/props'
import { DEPTH_MASK_MARGIN } from '../../lib/layerMasks'

const LABEL: Record<string, string> = { focus: 'Фокус', split: 'Граница', pivot: 'Опора' }

type Props = { clip: Clip; frame: LayerFrame; view: OverlayView; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }; time: number; fps: number }

/** Параметр эффекта с пипеткой (canvas.pick): ставится сама глубина под курсором. */
export function DepthPickOverlay({ effect, ...p }: Props & { effect: Effect; k: number }) {
  const key = effectDef(effect.type)!.canvas!.pick!
  return <DepthPick {...p} path={fxPath(effect.type, effect.id, key)} label={LABEL[key] ?? 'Глубина'} data={{ 'data-fx-overlay': effect.id, 'data-depth-pick': key }} hint={`Клик по предмету — ${(LABEL[key] ?? 'глубина').toLowerCase()} на его глубине`} />
}

/** Граница маски «Глубина»: сразу за предметом под курсором, с небольшим запасом — неровный предмет внутри целиком. */
export function DepthMaskPickOverlay({ mask, ...p }: Props & { mask: LayerMask }) {
  return <DepthPick {...p} path={maskPath(mask.id, 'split')} label="Граница" to={(d) => d + DEPTH_MASK_MARGIN} data={{ 'data-mask-overlay': 'depth', 'data-depth-pick': 'split' }} hint="Клик по предмету — граница сразу за ним: он и всё ближе — внутри маски" />
}

/** Зона эффекта по глубине: встаёт на глубину предмета под курсором, ширина прежняя (у зоны во всю сцену — узкая) */
export function DepthZonePickOverlay({ effect, ...p }: Props & { effect: Effect }) {
  return <DepthPick {...p} label="Зона" data={{ 'data-fx-overlay': effect.id, 'data-depth-pick': 'zone' }}
    onPick={(d) => { if (effect.front) patchSelectedFront(p.clip.id, effect.id, pickedZone(effect.front, d)) }}
    hint="Клик по предмету — зона эффекта на его глубине, ширина прежняя" />
}

function DepthPick({ clip, frame, view, toProject, time, fps, path, label, to = (d) => d, data, hint, onPick }: Props & { path?: string; label: string; to?: (d: number) => number; data: Record<string, string>; hint: string; onPick?: (d: number) => void }) {
  const [hover, setHover] = useState<{ x: number; y: number; d: number | null } | null>(null)
  const held = useRef(false)
  const w = frame.x1 - frame.x0, h = frame.y1 - frame.y0
  if (w <= 0 || h <= 0) return null
  const read = (e: RPointerEvent<SVGElement>) => {
    const p = toProject(e), q = fromStage(frame, view, p.x, p.y)
    if (!q) return null
    const qx = (q[0] - frame.x0) / w, qy = (q[1] - frame.y0) / h
    if (qx < 0 || qx > 1 || qy < 0 || qy > 1) return null
    const box = (e.currentTarget.ownerSVGElement ?? e.currentTarget as SVGSVGElement).getBoundingClientRect()
    return { x: e.clientX - box.left, y: e.clientY - box.top, d: depthAt(clip, renderTime(time, fps), qx, qy) }
  }
  const value = (d: number) => Math.round(Math.min(1, Math.max(0, to(d))) * 500) / 500
  const apply = (d: number | null) => {
    if (d === null) return
    if (onPick) onPick(value(d))
    else if (path) writeProp(clip.id, path, value(d))
  }
  const down = (e: RPointerEvent<SVGElement>) => {
    if (e.button !== 0) return
    const r = read(e)
    if (!r) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    held.current = true
    apply(r.d)
    setHover(r)
  }
  const move = (e: RPointerEvent<SVGElement>) => {
    const r = read(e)
    setHover(r)
    if (held.current && r) apply(r.d)
  }
  const end = () => { held.current = false }
  return <svg {...data} className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">
    <rect x="-100%" y="-100%" width="300%" height="300%" fill="transparent" pointerEvents="all" style={{ cursor: 'crosshair' }}
      onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end} onPointerLeave={() => setHover(null)}>
      <title>{hint}</title>
    </rect>
    {hover && <g data-depth-readout="" transform={`translate(${hover.x} ${hover.y})`}>
      <circle r={9} fill="none" stroke="#111" strokeWidth={3} strokeOpacity={0.55} /><circle r={9} fill="none" stroke="#fff" strokeWidth={1.25} />
      <g transform="translate(14 -14)">
        <rect x={0} y={-11} width={112} height={20} rx={3} fill="rgba(17,17,17,0.82)" />
        <text x={7} y={3} fill="#fff" fontSize={11} style={{ fontVariantNumeric: 'tabular-nums' }}>{hover.d === null ? 'Глубина считается' : `${label} · ${Math.round(value(hover.d) * 100)}%`}</text>
      </g>
    </g>}
  </svg>
}
