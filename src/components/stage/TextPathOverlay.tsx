/// Ручки строки в плоскости слоя: перспектива и масштаб те же, что у букв.
import { useEffect, useRef, type PointerEvent as RPointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { holdHistory } from '../../lib/history'
import { writeProp } from '../../lib/keys'
import { frameOf, fromStage, toStage, type OverlayView } from '../../lib/layerOverlay'
import type { ClipBox } from '../../lib/project'
import { propDef } from '../../lib/props'
import { createTextPath, type TextPathSpec } from '../../lib/textPath'
import { renderTime } from '../../lib/timecode'
import { effectiveLocked, effectiveWindow } from '../../lib/tree'
import { textPathGeometry } from '../../render/text'
import { TextRingOverlay } from './TextRingOverlay'

type P2 = [number, number]
type Handle = 'bend' | 'radius' | 'start' | 'wave'
interface Drag { kind: Handle; p0: P2; spec: TextPathSpec; width: number; crest: number; release: () => void }
const angle = (p: P2) => Math.atan2(p[1], p[0]) * 180 / Math.PI
const wrap = (a: number) => ((a + 540) % 360) - 180

export function TextPathOverlay({ boxes, k, view, toProject, hidden }: { boxes: ClipBox[]; k: number; view: OverlayView | null; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }; hidden: boolean }) {
  const clip = useEditor(s => s.clips.find(c => c.id === s.selection.at(-1)))
  const locked = useEditor(s => !!clip && effectiveLocked(s.clips, clip))
  const time = useEditor(s => s.time), project = useEditor(s => s.project)
  const windowOf = useEditor(s => clip ? effectiveWindow(s.clips, clip).join(':') : '')
  const drag = useRef<Drag | null>(null)
  const end = () => { const d = drag.current; drag.current = null; d?.release() }
  useEffect(() => end, [clip?.id, hidden])
  const [start, finish] = windowOf.split(':').map(Number)
  if (hidden || locked || clip?.kind !== 'text' || !clip.textPath || ['none', 'own', 'layer'].includes(clip.textPath) || !view || time < start || time >= finish) return null
  const frame = frameOf(clip, boxes, project)
  if (!frame) return null
  if (clip.textPath === 'ring') return <TextRingOverlay clip={clip} frame={frame} view={view} k={k} toProject={toProject} />
  const geometry = textPathGeometry(clip, renderTime(time, project.fps), project.fps)
  const p = geometry.params.path!, width = geometry.width, map = createTextPath(p, width)
  const S = (x: number, y: number): P2 | null => { const q = toStage(frame, view, x, y); return q ? [q[0] * k, q[1] * k] : null }
  const local = (e: { clientX: number; clientY: number }) => { const q = toProject(e); return fromStage(frame, view, q.x, q.y) }
  const left = map.point(-width / 2).x
  const crest = Math.ceil((left + width / 2) / p.wavelength - p.phase - 0.25) + p.phase + 0.25
  const set = (path: string, v: number) => {
    const d = propDef(path, 'text')!
    writeProp(clip.id, path, Math.max(d.min ?? -Infinity, Math.min(d.max ?? Infinity, v)))
  }
  const down = (e: RPointerEvent<SVGElement>, kind: Handle) => {
    const q = e.button === 0 && local(e)
    if (!q) return
    e.preventDefault(); e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { kind, p0: q, spec: p, width, crest, release: holdHistory() }
  }
  const move = (e: RPointerEvent<SVGElement>) => {
    const d = drag.current, q = d && local(e)
    if (!d || !q) return
    const spec = d.spec
    if (d.kind === 'radius') set('tpRadius', spec.radius + Math.hypot(...q) - Math.hypot(...d.p0))
    if (d.kind === 'start') set('tpStart', spec.start + (spec.inside ? -1 : 1) * wrap(angle(q) - angle(d.p0)))
    if (d.kind === 'wave') {
      set('tpHeight', spec.height - (q[1] - d.p0[1]))
      set('tpWavelength', spec.wavelength + (q[0] - d.p0[0]) / Math.max(0.1, d.crest))
    }
    if (d.kind === 'bend') {
      const y = createTextPath(spec, d.width).point(0).y + q[1] - d.p0[1]
      let lo = -360, hi = 360
      for (let i = 0; i < 35; i++) {
        const mid = (lo + hi) / 2
        if (createTextPath({ ...spec, bend: mid }, d.width).point(0).y > y) lo = mid
        else hi = mid
      }
      set('tpBend', (lo + hi) / 2)
    }
  }
  const handlers = { onPointerMove: move, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end }
  const samples = Array.from({ length: 161 }, (_, i) => {
    if (p.kind === 'circle') return S(p.radius * Math.cos(i * Math.PI / 80), p.radius * Math.sin(i * Math.PI / 80))
    const q = map.point((i / 160 - 0.5) * width)
    return S(q.x, q.y)
  })
  const line = samples.filter((q): q is P2 => !!q).map(q => q.join(',')).join(' ')
  const knob = (kind: Handle, q: P2 | null, title: string) => q && <g key={kind} data-text-path-handle={kind} transform={`translate(${q[0]} ${q[1]})`} pointerEvents="all" style={{ cursor: kind === 'bend' ? 'ns-resize' : kind === 'start' ? 'grab' : 'move' }} onPointerDown={e => down(e, kind)} {...handlers}>
    <circle r={12} fill="transparent" /><path d="M0 -5 5 0 0 5 -5 0Z" fill="#fff" stroke="#161820" strokeWidth={1.5} /><title>{title}</title>
  </g>
  const mid = map.point(0), first = map.point(-width / 2)
  return <svg data-text-path-overlay={clip.id} className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">
    <polyline points={line} fill="none" stroke="#111" strokeWidth={3} strokeOpacity={0.5} />
    <polyline data-text-path-guide="" points={line} fill="none" stroke="#fff" strokeWidth={1} strokeDasharray="3 4" strokeOpacity={0.8} />
    {p.kind === 'arc' && knob('bend', S(mid.x, mid.y), 'Изгиб · тяни вверх или вниз')}
    {p.kind === 'circle' && <>
      <polyline data-text-path-handle="ring" points={line} fill="none" stroke="transparent" strokeWidth={12} pointerEvents="stroke" style={{ cursor: 'ew-resize' }} onPointerDown={e => down(e, 'radius')} {...handlers}><title>Тяни окружность — радиус</title></polyline>
      {knob('radius', S(p.radius, 0), 'Радиус · тяни окружность')}
      {knob('start', S(first.x, first.y), 'Начало · тяни по окружности')}
    </>}
    {p.kind === 'wave' && knob('wave', S(-width / 2 + crest * p.wavelength, -p.height), 'Гребень · вверх — высота, вбок — длина волны')}
  </svg>
}
