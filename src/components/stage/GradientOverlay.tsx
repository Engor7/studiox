/// Ручки окраски в координатах рамки слоя; экранная перспектива та же, что у изображения.
import { useEditor } from '../../store/editor'
import { frameOf, fromStage, toStage, type OverlayView } from '../../lib/layerOverlay'
import { isPainted, paintAt, paintOf, paintPath, type PaintClip, type PaintSide } from '../../lib/paint'
import { writeSelectedProp } from '../../lib/selectionActions'
import { colorToCss } from '../../lib/props'
import type { ClipBox } from '../../lib/project'
import { effectiveLocked, effectiveWindow } from '../../lib/tree'
import { usePointerDrag } from '../ui/usePointerDrag'

type Point = [number, number]
type Pointer = { clientX: number; clientY: number }

export function GradientOverlay({ boxes, k, toProject, view }: { boxes: ClipBox[]; k: number; toProject: (e: Pointer) => { x: number; y: number }; view: OverlayView | null }) {
  const edit = useEditor(s => s.paintEdit), main = useEditor(s => s.selection.at(-1))
  const clip = useEditor(s => s.clips.find(c => c.id === s.paintEdit?.clipId))
  const project = useEditor(s => s.project), time = useEditor(s => s.time), playing = useEditor(s => s.playing)
  const locked = useEditor(s => !!clip && effectiveLocked(s.clips, clip))
  const window = useEditor(s => clip ? effectiveWindow(s.clips, clip).join(':') : '')
  const frame = clip && frameOf(clip, boxes, project)
  const [start, end] = window.split(':').map(Number)
  // «Вдоль линии» идёт по самой линии: ручек на холсте у него нет
  if (!edit || !clip || !isPainted(clip) || paintOf(clip, edit.side).mode === 'along' || main !== clip.id || !frame || !view || playing || locked || time < start || time >= end) return null
  return <GradientHandles clip={clip} side={edit.side} frame={frame} view={view} k={k} toProject={toProject} time={time} fps={project.fps} />
}

function GradientHandles({ clip, side, frame, view, k, toProject, time, fps }: { clip: PaintClip; side: PaintSide; frame: NonNullable<ReturnType<typeof frameOf>>; view: OverlayView; k: number; toProject: (e: Pointer) => { x: number; y: number }; time: number; fps: number }) {
  const at = paintAt(clip, side, time, fps), w = frame.x1 - frame.x0, h = frame.y1 - frame.y0
  const center: Point = [at.center[0], at.center[1]], angle = at.angle * Math.PI / 180
  const d: Point = [Math.cos(angle), Math.sin(angle)]
  const radius = (Math.abs(d[0]) + Math.abs(d[1])) * at.scale / 2
  const first: Point = at.mode === 'linear' ? [center[0] - d[0] * radius, center[1] - d[1] * radius] : center
  const last: Point = at.mode === 'linear' ? [center[0] + d[0] * radius, center[1] + d[1] * radius]
    : at.mode === 'radial' ? [center[0] + at.scale / 2, center[1]] : [center[0] + d[0] * 0.35, center[1] + d[1] * 0.35]
  const screen = (p: Point) => {
    const q = toStage(frame, view, frame.x0 + p[0] * w, frame.y0 + p[1] * h)
    return q && [q[0] * k, q[1] * k] as Point
  }
  const local = (p: Pointer): Point | null => {
    const q = toProject(p), r = fromStage(frame, view, q.x, q.y)
    return r && [(r[0] - frame.x0) / w, (r[1] - frame.y0) / h]
  }
  const write = (key: string, value: number | [number, number, number]) => writeSelectedProp(clip.id, paintPath(side, key), value, key === 'center' ? [0, 1] : undefined)
  const handle = (kind: 'first' | 'last') => ({
    start: (p: Pointer) => { const q = local(p); return q ? { q, first, last, center } : null },
    move: (p: Pointer & { shiftKey: boolean }, base: { q: Point; first: Point; last: Point; center: Point }) => {
      const q = local(p)
      if (!q) return
      const origin = kind === 'first' ? base.first : base.last
      const next: Point = [origin[0] + q[0] - base.q[0], origin[1] + q[1] - base.q[1]]
      if (at.mode === 'linear') {
        const fixed = kind === 'first' ? base.last : base.first
        let dx = (kind === 'first' ? fixed[0] - next[0] : next[0] - fixed[0]), dy = (kind === 'first' ? fixed[1] - next[1] : next[1] - fixed[1])
        const length = Math.hypot(dx, dy)
        let deg = Math.atan2(dy, dx) * 180 / Math.PI
        if (p.shiftKey) { deg = Math.round(deg / 15) * 15; dx = Math.cos(deg * Math.PI / 180) * length; dy = Math.sin(deg * Math.PI / 180) * length }
        const sign = kind === 'first' ? -1 : 1
        write('angle', deg)
        write('scale', Math.max(0.001, length / Math.max(1e-6, (Math.abs(dx) + Math.abs(dy)) / Math.max(length, 1e-6))))
        write('center', [fixed[0] + sign * dx / 2, fixed[1] + sign * dy / 2, 0])
      } else if (kind === 'first') write('center', [next[0], next[1], 0])
      else if (at.mode === 'radial') write('scale', Math.max(0.001, 2 * Math.hypot(next[0] - base.center[0], next[1] - base.center[1])))
      else {
        let deg = Math.atan2(next[1] - base.center[1], next[0] - base.center[0]) * 180 / Math.PI
        if (p.shiftKey) deg = Math.round(deg / 15) * 15
        write('angle', deg)
      }
    },
  })
  const firstDrag = usePointerDrag(handle('first')), lastDrag = usePointerDrag(handle('last'))
  if (at.mode === 'solid' || w <= 0 || h <= 0) return null
  const a = screen(first), b = screen(last)
  if (!a || !b) return null
  const points = `${a.join(',')} ${b.join(',')}`
  return <svg data-gradient-overlay={side} className="pointer-events-none absolute inset-0 overflow-visible touch-none" width="100%" height="100%">
    <polyline points={points} fill="none" stroke="#111" strokeWidth={3} /><polyline points={points} fill="none" stroke="#fff" strokeWidth={1} />
    {at.mode === 'radial' && <polygon data-gradient-radius="" points={Array.from({ length: 96 }, (_, i) => screen([center[0] + Math.cos(i * Math.PI / 48) * at.scale / 2, center[1] + Math.sin(i * Math.PI / 48) * at.scale / 2])).filter(Boolean).map(p => p!.join(',')).join(' ')} fill="none" stroke="#fff" strokeWidth={1} strokeDasharray="4 4" />}
    {([['first', a, at.stops[0]?.color, firstDrag], ['last', b, at.stops.at(-1)?.color, lastDrag]] as const).map(([kind, p, color, drag]) => <g key={kind} data-gradient-handle={kind} transform={`translate(${p[0]} ${p[1]})`} pointerEvents="all" style={{ cursor: 'crosshair' }} {...drag}>
      <circle r={12} fill="transparent" /><circle r={6} fill={color ? colorToCss(color) : '#fff'} stroke="#111" strokeWidth={3} /><circle r={7} fill="none" stroke="#fff" strokeWidth={1} />
      <title>{at.mode === 'linear' ? `${kind === 'first' ? 'Начало' : 'Конец'} градиента · ⇧ — шаг угла 15°` : kind === 'first' ? 'Центр градиента' : at.mode === 'radial' ? 'Радиус градиента' : 'Угол градиента · ⇧ — шаг 15°'}</title>
    </g>)}
  </svg>
}
