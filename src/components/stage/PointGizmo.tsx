/// Стрелки X Y Z у выбранных точек линии: по осям самого слоя, как инструмент 3D у слоя — в «Камере» косая проекция,
/// в свободном виде настоящая. Тянешь стрелку — точки едут вдоль оси, Shift — шагами по 10. Весь жест — один шаг отмены.
import { useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { STRIDE, type P2 } from '../../lib/bezier'
import { formatNumber } from '../../lib/props'
import { rayAt, rayLine, toScreen, v3, worldPerPixel, type CamPose } from '../../lib/space'
import { applyDir, applyMat4, type Mat4 } from '../../lib/transform'
import type { PathValue, Vec3 } from '../../lib/types'

const COLOR = ['#ff5f5f', '#52d66e', '#4f9bff']
const HOT = ['#ff9b9b', '#94eca6', '#9cc7ff']
const LABEL = ['X', 'Y', 'Z']
// Та же косая проекция, что у инструмента 3D: X/Y ровные, глубина уходит влево вверх
const TILT = { right: [1, 0, -0.4] as Vec3, down: [0, 1, -0.35] as Vec3 }
const ARM = 58
const FROM = 9
const HEAD = 11

type Delta = { dx: number; dy: number; dz: number }
interface Drag { axis: number; w0: Vec3; dir?: P2; t0: number; sx: number; sy: number; wpp: number; scale: number; start: { v: PathValue; z: number[] }; first: number }

export function PointGizmo({ m4, value, depth, selected, camera, pose, size, k, unit, toProject, onMove }: {
  m4: Mat4; value: PathValue; depth: number[]; selected: number[]; camera: boolean; pose: CamPose; size: { width: number; height: number }; k: number; unit: number
  toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }
  onMove: (delta: Delta, start: { v: PathValue; z: number[] }) => void
}) {
  const drag = useRef<Drag | null>(null)
  const [hot, setHot] = useState<number | null>(null)
  const [readout, setReadout] = useState<{ x: number; y: number; text: string } | null>(null)
  const local = (i: number): Vec3 => [value[i * STRIDE], value[i * STRIDE + 1], depth[i] ?? 0]
  // Середина выбранных точек
  const c = selected.reduce<Vec3>((a, i) => v3.add(a, local(i), 1 / selected.length), [0, 0, 0])
  const w0 = applyMat4(m4, ...c)
  const s0 = toScreen(pose, w0, size)
  if (s0.depth <= 1) return null
  const o: P2 = [s0.x * k, s0.y * k]
  const wpp = worldPerPixel(pose, s0.depth) * unit
  const raw = [0, 1, 2].map((i) => applyDir(m4, i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0))
  const axes = raw.map((a) => v3.norm(a))
  const S = (v: Vec3): P2 => {
    if (camera) return [o[0] + v3.dot(v, TILT.right), o[1] + v3.dot(v, TILT.down)]
    const q = toScreen(pose, v3.add(w0, v, wpp), size)
    return [q.x * k, q.y * k]
  }
  const along = (i: number, px: number) => S(v3.add([0, 0, 0], axes[i], px))

  const show = (e: RPointerEvent<SVGElement>, axis: number, v: number) => {
    const b = (e.currentTarget.ownerSVGElement ?? e.currentTarget).getBoundingClientRect()
    setReadout({ x: e.clientX - b.left + 16, y: e.clientY - b.top + 18, text: `${LABEL[axis]} ${formatNumber(v, 1)}` })
  }

  const down = (e: RPointerEvent<SVGElement>, axis: number) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const q = toProject(e)
    const d: Drag = { axis, w0, t0: 0, sx: q.x, sy: q.y, wpp, scale: Math.hypot(...raw[axis]) || 1, start: { v: [...value], z: value.length / STRIDE ? Array.from({ length: value.length / STRIDE }, (_, i) => depth[i] ?? 0) : [] }, first: selected[0] }
    if (camera) {
      const a: P2 = [v3.dot(axes[axis], TILT.right), v3.dot(axes[axis], TILT.down)]
      const n = Math.hypot(...a) || 1
      d.dir = [a[0] / n, a[1] / n]
    } else d.t0 = rayLine(rayAt(pose, q.x, q.y, size), w0, axes[axis])
    drag.current = d
    show(e, axis, local(d.first)[axis])
  }

  const move = (e: RPointerEvent<SVGElement>) => {
    const d = drag.current
    if (!d) return
    const q = toProject(e)
    const world = d.dir ? ((q.x - d.sx) * d.dir[0] + (q.y - d.sy) * d.dir[1]) / unit * d.wpp : rayLine(rayAt(pose, q.x, q.y, size), d.w0, axes[d.axis]) - d.t0
    let dist = world / d.scale
    if (e.shiftKey) dist = Math.round(dist / 10) * 10
    onMove({ dx: d.axis === 0 ? dist : 0, dy: d.axis === 1 ? dist : 0, dz: d.axis === 2 ? dist : 0 }, d.start)
    const i = d.first
    show(e, d.axis, (d.axis === 2 ? d.start.z[i] : d.start.v[i * STRIDE + d.axis]) + dist)
  }

  const up = () => {
    drag.current = null
    setReadout(null)
  }

  const active = drag.current?.axis ?? null
  const len = (i: number) => { const a = along(i, FROM), b = along(i, ARM); return Math.hypot(b[0] - a[0], b[1] - a[1]) }
  const parts = [0, 1, 2].sort((p, q) => len(q) - len(p)).map((i) => {
    const a = along(i, FROM), b = along(i, ARM), tip = along(i, ARM + HEAD)
    // Ось смотрит на зрителя: в свободном виде вместо неё ничего, тянут соседние
    if (Math.hypot(tip[0] - o[0], tip[1] - o[1]) < 12) return null
    const nx = -(tip[1] - b[1]), ny = tip[0] - b[0], n = Math.hypot(nx, ny) || 1, w = Math.min(HEAD * 0.45, n * 0.45)
    const head = `M${b[0] + nx / n * w} ${b[1] + ny / n * w}L${tip[0]} ${tip[1]}L${b[0] - nx / n * w} ${b[1] - ny / n * w}Z`
    const shaft = `M${a[0]} ${a[1]}L${b[0]} ${b[1]}`
    const color = hot === i || active === i ? HOT[i] : COLOR[i]
    const width = hot === i || active === i ? 3 : 2.25
    const l = Math.hypot(tip[0] - o[0], tip[1] - o[1]) || 1
    return (
      <g key={i} data-point-gizmo={LABEL[i]} opacity={active !== null && active !== i ? 0.3 : 1} style={{ cursor: active === i ? 'grabbing' : 'grab' }}
        onPointerDown={(e) => down(e, i)} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerEnter={() => setHot(i)} onPointerLeave={() => setHot(null)}>
        <title>{`Точка по ${LABEL[i]}: тяни, Shift — шагами по 10`}</title>
        <path d={`${shaft}${head}`} stroke="transparent" strokeWidth={12} fill="none" pointerEvents="stroke" />
        <path d={shaft} stroke="rgba(8,8,12,0.45)" strokeWidth={width + 2} strokeLinecap="round" pointerEvents="none" />
        <path d={head} fill="rgba(8,8,12,0.45)" stroke="rgba(8,8,12,0.45)" strokeWidth={2} strokeLinejoin="round" pointerEvents="none" />
        <path d={shaft} stroke={color} strokeWidth={width} strokeLinecap="round" pointerEvents="none" />
        <path d={head} fill={color} stroke={color} strokeWidth={1} strokeLinejoin="round" pointerEvents="none" />
        <text x={tip[0] + (tip[0] - o[0]) / l * 10} y={tip[1] + (tip[1] - o[1]) / l * 10 + 4} textAnchor="middle" fontSize={10.5} fontWeight={600} fill={color} stroke="rgba(12,12,16,0.85)" strokeWidth={3.5} strokeLinejoin="round" paintOrder="stroke" pointerEvents="none">{LABEL[i]}</text>
      </g>
    )
  })
  return (
    <g data-point-gizmo-root="">
      {parts}
      {readout && <g data-point-gizmo-value="" transform={`translate(${readout.x} ${readout.y})`} pointerEvents="none">
        <rect width={readout.text.length * 7 + 16} height={25} rx={5} fill="#191921" stroke="#4c4c5e" />
        <text x={8} y={16.5} fill="#f4f4f7" fontSize={12} fontFamily="monospace">{readout.text}</text>
      </g>}
    </g>
  )
}
