/// Кадрирование поверх кадра, отдельно от WebGL. Экранные единицы сохраняют тонкие линии при любом увеличении.
import { memo, useEffect, useId, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { batchHistory, holdHistory } from '../../lib/history'
import { boxQuad } from '../../lib/project'
import { stageBoxes } from '../../lib/layerOverlay'
import { effectiveZone, gridGeometry, nearestSnap, rulerStep, safeRects, type Line, type Rect } from '../../lib/overlays'
import type { Color } from '../../lib/types'

export const GUIDE_RULER = 18
export const OVERLAY_SNAP_SCREEN = 8
const rgb = (c: Color) => `rgb(${c.slice(0, 3).map(n => Math.round(n * 255)).join(',')})`
type Axis = 'x' | 'y'
interface Props { width: number; height: number; left: number; top: number; w: number; h: number; flash: { x?: number; y?: number } | null }
interface Gesture { axis: Axis; index: number; before: { x: number[]; y: number[] }; end: () => void; value: number; x: number; y: number; remove: boolean }

function Strokes({ lines, color, width, name, opacity = 1 }: { lines: Line[]; color: Color; width: number; name: string; opacity?: number }) {
  return <g fill="none" strokeLinecap="butt">
    <g stroke="#000" strokeOpacity={color[3] * opacity / 3} strokeWidth={width + 1} data-overlay-halo={name}>{lines.map((l, i) => <line key={i} x1={l[0]} y1={l[1]} x2={l[2]} y2={l[3]} />)}</g>
    <g stroke={rgb(color)} strokeOpacity={color[3] * opacity} strokeWidth={width} data-overlay-lines={name}>{lines.map((l, i) => <line key={i} x1={l[0]} y1={l[1]} x2={l[2]} y2={l[3]} />)}</g>
  </g>
}

function Corners({ r }: { r: Rect }) {
  const s = 14, { x, y, w, h } = r
  return <path d={`M${x} ${y + s}v${-s}h${s} M${x + w - s} ${y}h${s}v${s} M${x + w} ${y + h - s}v${s}h${-s} M${x + s} ${y + h}h${-s}v${-s}`} fill="none" stroke="white" strokeOpacity=".85" strokeWidth="1" />
}

/** Нейтральные силуэты объясняют закрытые области, без копирования интерфейса платформы. */
function Ghost({ w, h, variant }: { w: number; h: number; variant: number }) {
  const r = Math.min(10, w * 0.035), right = w * (0.94 - variant * 0.012), bottom = h * (0.86 - variant * 0.012)
  return <g fill="white">
    {[0, 1, 2, 3].map(i => <circle key={i} cx={right} cy={bottom - i * (r * 3 + 4)} r={r} />)}
    <circle cx={w * 0.07} cy={bottom} r={r * 1.15} />
    <rect x={w * 0.13} y={bottom - 6} width={w * 0.29} height="3" rx="1.5" />
    <rect x={w * 0.13} y={bottom + 3} width={w * 0.44} height="3" rx="1.5" />
    {[0.25, 0.45, 0.65].map(x => <rect key={x} x={w * x} y={h * (0.04 + variant * 0.008)} width={w * 0.12} height="3" rx="1.5" />)}
  </g>
}

export const FrameOverlay = memo(function FrameOverlay({ width, height, left, top, w, h, flash }: Props) {
  const o = useEditor(s => s.overlay)
  const pw = useEditor(s => s.project.width), ph = useEditor(s => s.project.height)
  const guides = useEditor(s => s.project.guides)
  const hidden = useEditor(s => s.space.mode !== 'frame' || !!s.animPreview)
  const blocked = useEditor(s => {
    const id = s.selection[s.selection.length - 1]
    return s.stageHand || !!s.lineTool || !!s.motionPathTool || !!s.lineEdit && s.lineEdit === id || !!s.maskSel && s.maskSel.clipId === id || !!s.fxEdit && s.fxEdit.clipId === id
  })
  const svg = useRef<SVGSVGElement>(null), gesture = useRef<Gesture | null>(null)
  const [drag, setDrag] = useState<Gesture | null>(null)
  const [edit, setEdit] = useState<{ axis: Axis; index: number; value: string; x: number; y: number } | null>(null)
  const clip = useId(), hatch = useId(), unsafe = useId()
  const geo = useMemo(() => gridGeometry(w, h, o), [w, h, o])
  const zone = effectiveZone({ width: pw, height: ph }, o.zone)
  const rects = useMemo(() => safeRects(w, h, zone), [w, h, zone])
  const unitRects = useMemo(() => safeRects(pw, ph, zone), [pw, ph, zone])
  useEffect(() => () => { gesture.current?.end(); gesture.current = null }, [])

  const pos = (e: { clientX: number; clientY: number }) => {
    const r = svg.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const write = (axis: Axis, index: number, value: number) => {
    const s = useEditor.getState(), g = s.project.guides
    const list = [...g[axis]]
    list[index] = value
    s.setProject({ guides: { ...g, [axis]: list } })
  }
  const finish = (cancel: boolean) => {
    const d = gesture.current
    if (!d) return
    if (cancel) useEditor.getState().setProject({ guides: d.before })
    else if (d.remove) {
      const s = useEditor.getState(), g = s.project.guides
      s.setProject({ guides: { ...g, [d.axis]: g[d.axis].filter((_, i) => i !== d.index) } })
    }
    gesture.current = null
    setDrag(null)
    d.end()
  }
  const move = (e: RPointerEvent<SVGSVGElement>) => {
    const d = gesture.current
    if (!d) return
    const p = pos(e), axis = d.axis
    let value = axis === 'x' ? (p.x - left) * pw / w : (p.y - top) * ph / h
    const s = useEditor.getState(), dim = axis === 'x' ? pw : ph, scale = axis === 'x' ? w / pw : h / ph
    if (!e.metaKey && !e.ctrlKey && s.snapping) {
      const candidates = [0, dim / 3, dim / 2, dim * 2 / 3, dim]
      for (const b of stageBoxes()) if (s.selection.includes(b.id)) {
        const q = boxQuad(b), i = axis === 'x' ? 0 : 1
        candidates.push(b.pivot[i], Math.min(...q.map(p => p[i])), Math.max(...q.map(p => p[i])))
      }
      const snap = nearestSnap([value], candidates, OVERLAY_SNAP_SCREEN / scale)
      if (snap) value = snap.target
    }
    const next = { ...d, ...p, value, remove: p.x <= GUIDE_RULER || p.y <= GUIDE_RULER || p.x >= width || p.y >= height }
    gesture.current = next
    setDrag(next)
    write(axis, d.index, value)
  }
  const down = (e: RPointerEvent<SVGElement>, axis: Axis, index?: number) => {
    if (blocked || e.button !== 0) return
    e.stopPropagation(); e.preventDefault()
    setEdit(null)
    const s = useEditor.getState(), before = s.project.guides, p = pos(e)
    const end = holdHistory(), value = axis === 'x' ? (p.x - left) * pw / w : (p.y - top) * ph / h
    const at = index ?? before[axis].length
    if (index === undefined) write(axis, at, value)
    const d = { axis, index: at, before, end, value, ...p, remove: index === undefined }
    gesture.current = d
    setDrag(d)
    // Захват остаётся у линии: перенос на корневой SVG съедал её dblclick после pointerup.
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const exact = (e: React.MouseEvent<SVGElement>, axis: Axis, index: number) => {
    e.stopPropagation()
    const p = pos(e)
    setEdit({ axis, index, value: String(useEditor.getState().project.guides[axis][index]), ...p })
  }
  const commit = () => {
    if (!edit) return
    const n = Number(edit.value.replace(',', '.'))
    if (edit.value.trim() && Number.isFinite(n)) batchHistory(() => write(edit.axis, edit.index, n))
    setEdit(null)
  }
  if (hidden || !o.enabled || !w || !h) return null

  const ruler = (axis: Axis) => {
    const horizontal = axis === 'x', start = horizontal ? left : top, length = horizontal ? width : height
    const dim = horizontal ? pw : ph, scale = (horizontal ? w : h) / dim, step = rulerStep(scale)
    const ticks = []
    for (let n = Math.max(0, Math.ceil((GUIDE_RULER - start) / scale / (step / 5))); n * step / 5 <= dim; n++) {
      const value = n * step / 5, at = start + value * scale
      if (at > length) break
      const major = n % 5 === 0
      ticks.push(<g key={n}>{horizontal ? <><path d={`M${at} 18v${major ? -6 : -3}`} /><text stroke="none" x={at + 3} y="9">{major ? Math.round(value * 100) / 100 : ''}</text></> : <><path d={`M18 ${at}h${major ? -6 : -3}`} /><text stroke="none" transform={`translate(9 ${at + 3}) rotate(90)`}>{major ? Math.round(value * 100) / 100 : ''}</text></>}</g>)
    }
    return <g data-frame-ruler={horizontal ? 'top' : 'left'} style={{ pointerEvents: blocked ? 'none' : 'all', cursor: horizontal ? 'row-resize' : 'col-resize' }} onPointerDown={e => down(e, horizontal ? 'y' : 'x')}>
      <title>Тяни — направляющая</title>
      {/* Цвета — классами темы. Фон линейки — цветом панели, а не области холста: у края холста она сливалась со щелью между
          блоками и выглядела ошибкой (просьба 2026-12-09); от холста её отделяет линия line-strong, отрезок напротив кадра — чуть темнее, нейтрально: голубой тон акцента пользователь отверг (2026-12-09) */}
      <rect width={horizontal ? width : 18} height={horizontal ? 18 : height} className="fill-panel" />
      <rect x={horizontal ? left : 0} y={horizontal ? 0 : top} width={horizontal ? w : 18} height={horizontal ? 18 : h} className="fill-fg" fillOpacity=".045" />
      <g className="fill-[#91919d] stroke-[#71717c] light:fill-[#7c7c89] light:stroke-[#a9a9b5]" strokeWidth=".5" fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace" fontSize="9">{ticks}</g>
      <path d={horizontal ? `M0 17.5H${width}` : `M17.5 0V${height}`} className="stroke-line-strong" />
    </g>
  }
  const guideLines: Line[] = [...guides.x.map(x => [x * w / pw, 0, x * w / pw, h] as Line), ...guides.y.map(y => [0, y * h / ph, w, y * h / ph] as Line)]
  const outer = `M0 0H${w}V${h}H0Z`, r = rects[0]
  const cutout = `${outer} M${r.x} ${r.y}v${r.h}h${r.w}v${-r.h}Z`
  const labelStyle = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 9, letterSpacing: '1.1px' }
  return <>
    <svg ref={svg} data-frame-overlay="" width={width} height={height} className="pointer-events-none absolute touch-none select-none" style={{ left: -left, top: -top }} onPointerMove={move} onPointerUp={() => finish(false)} onPointerCancel={() => finish(true)} onLostPointerCapture={() => finish(false)}>
      <defs>
        <clipPath id={clip}><rect width={w} height={h} /></clipPath>
        <pattern id={hatch} width="8" height="8" patternUnits="userSpaceOnUse"><path d="M-2 2L2 -2M0 8L8 0M6 10L10 6" stroke="white" strokeOpacity=".06" strokeWidth="1" /></pattern>
        <clipPath id={unsafe}><path d={cutout} clipRule="evenodd" /></clipPath>
      </defs>
      <g transform={`translate(${left} ${top})`} clipPath={`url(#${clip})`}>
        {o.safeOn && <g data-safe-zone={zone}>
          {zone !== 'titles' && <>
            <path d={cutout} fillRule="evenodd" fill="black" fillOpacity=".35" />
            <path d={cutout} fillRule="evenodd" fill={`url(#${hatch})`} />
            <g clipPath={`url(#${unsafe})`} opacity={zone === 'all' ? 0.07 : 0.14}>{(zone === 'all' ? [0, 1, 2] : [0]).map(i => <Ghost key={i} w={w} h={h} variant={i} />)}</g>
          </>}
          {rects.map((r, i) => <g key={i}>
            <rect data-safe-rect={i} x={r.x} y={r.y} width={r.w} height={r.h} fill="none" stroke="white" strokeOpacity=".3" strokeWidth="1" />
            {zone !== 'titles' && <Corners r={r} />}
            <text x={r.x + 7} y={r.y + (zone === 'titles' && !i ? -5 : 14)} fill="white" fillOpacity=".7" style={labelStyle}>{zone === 'titles' ? (i ? 'ТИТРЫ · 90%' : 'ДЕЙСТВИЕ · 93%') : `${zone === 'all' ? 'ВСЕ СОЦСЕТИ' : zone.toUpperCase()} · ${Math.round(unitRects[i].w)} × ${Math.round(unitRects[i].h)}`}</text>
          </g>)}
        </g>}
        {o.gridOn && <g data-frame-grid={o.kind}>
          <Strokes lines={geo.squares} color={o.gridColor} width={o.gridWidth} name="squares" opacity={0.35} />
          <Strokes lines={geo.lines} color={o.gridColor} width={o.gridWidth} name="grid" />
          {geo.spiral && <g fill="none"><path d={geo.spiral} stroke="black" strokeWidth={o.gridWidth + 1} strokeOpacity={o.gridColor[3] / 3} /><path data-grid-spiral="" d={geo.spiral} stroke={rgb(o.gridColor)} strokeWidth={o.gridWidth} strokeOpacity={o.gridColor[3]} /></g>}
          {o.kind === 'center' && <><circle cx={w / 2} cy={h / 2} r="3" fill="none" stroke="black" strokeWidth={o.gridWidth + 1} strokeOpacity={o.gridColor[3] / 3} /><circle cx={w / 2} cy={h / 2} r="3" fill="none" stroke={rgb(o.gridColor)} strokeWidth={o.gridWidth} strokeOpacity={o.gridColor[3]} /></>}
        </g>}
        {o.guidesOn && <g data-frame-guides="">
          <Strokes lines={guideLines} color={o.guideColor} width={o.guideWidth} name="guides" />
          {(['x', 'y'] as const).flatMap(axis => guides[axis].map((v, i) => <line key={`${axis}${i}`} data-frame-guide={`${axis}:${i}`} x1={axis === 'x' ? v * w / pw : 0} y1={axis === 'y' ? v * h / ph : 0} x2={axis === 'x' ? v * w / pw : w} y2={axis === 'y' ? v * h / ph : h} stroke="transparent" strokeWidth="8" style={{ pointerEvents: blocked ? 'none' : 'stroke', cursor: axis === 'x' ? 'col-resize' : 'row-resize' }} onPointerDown={e => down(e, axis, i)} onDoubleClick={e => exact(e, axis, i)}><title>Тяни — сдвинуть · двойной клик — точное число · на линейку — убрать · ⌘ — без прилипания</title></line>)) }
        </g>}
        {flash && <g data-overlay-snap="" stroke="#4cc9f0" strokeWidth="1.5">{flash.x !== undefined && <line x1={flash.x * w / pw} x2={flash.x * w / pw} y1="0" y2={h} />}{flash.y !== undefined && <line x1="0" x2={w} y1={flash.y * h / ph} y2={flash.y * h / ph} />}</g>}
      </g>
      {o.guidesOn && <>{ruler('x')}{ruler('y')}<rect width="18" height="18" className="fill-panel" /><path d="M17.5 0V18M0 17.5H18" className="stroke-line-strong" /></>}
      {drag && <g transform={`translate(${Math.min(width - 115, Math.max(20, drag.x + 12))} ${Math.min(height - 25, Math.max(20, drag.y + 14))})`} data-guide-readout=""><rect width="105" height="22" rx="4" className="fill-stage stroke-white/[0.12] light:fill-panel light:stroke-black/15" /><text x="8" y="14" className={drag.remove ? 'fill-[#ff8494] light:fill-accent' : 'fill-[#b6eafa] light:fill-[#0b7fa6]'} fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace" fontSize="10">{drag.remove ? 'Убрать' : `${Math.round(drag.value * 10) / 10} px`}</text></g>}
    </svg>
    {edit && <input autoFocus data-guide-exact="" aria-label="Положение направляющей в пикселях" className="absolute z-10 w-24 border border-line-strong bg-panel px-2 py-1 font-mono text-[12px] text-fg outline-none focus:border-accent" style={{ left: Math.min(width - 105, Math.max(20, edit.x)) - left, top: Math.min(height - 30, Math.max(20, edit.y)) - top }} value={edit.value} onFocus={e => e.currentTarget.select()} onChange={e => setEdit({ ...edit, value: e.target.value })} onBlur={commit} onKeyDown={e => { if (e.code === 'Enter' || e.code === 'Escape') { e.stopPropagation(); e.preventDefault(); if (e.code === 'Enter') commit(); else setEdit(null) } }} />}
  </>
})
