/// Стрелки и кольца 3D: в свободном виде настоящая проекция, в «Камере» косая проекция с ровными осями X/Y.
/// Размеры в экранных пикселях; правка через writeProp сохраняет ключи и один шаг отмены на весь жест.
import { useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { vecAt } from '../../lib/anim'
import { writeProp } from '../../lib/keys'
import { formatNumber } from '../../lib/props'
import { rayAt, rayLine, rayPlane, toScreen, v3, worldPerPixel, type CamPose } from '../../lib/space'
import type { StagePass } from './MotionOverlay'
import { renderTime } from '../../lib/timecode'
import { transformAnimation, applyDir, applyMat4, eulerOf, evalTransform, invMat4, parentMat4, rotation3, type Mat4 } from '../../lib/transform'
import { effectiveLocked } from '../../lib/tree'
import type { Clip, Vec3 } from '../../lib/types'

const AXIS_COLOR = ['#ff5f5f', '#52d66e', '#4f9bff']
const AXIS_HOT = ['#ff9b9b', '#94eca6', '#9cc7ff']
const LABEL = ['X', 'Y', 'Z']
// Косая проекция сохраняет X/Y ровными и круг Z круглым; глубина уходит влево вверх.
// Честная ортогональная проекция пробовалась 2026-11-16 и отвергнута пользователем: косая понятнее.
const TILT = { right: [1, 0, -0.4] as Vec3, down: [0, 1, -0.35] as Vec3, forward: v3.norm([0.4, 0.35, 1]) }
const ARM_FROM = 14
/** Ось со стороны короче 20 px смотрит на зрителя: вместо неё круглая ручка глубины. */
const AXIS_MIN = 20
const RING_EDGE = 0.17
/** Центр оставляем опорной точке. */
const CENTER_GAP = 13
const DOLLY_R = 8

type Point = [number, number]
type Handle = { kind: 'move' | 'rotate' | 'dolly'; axis: number }
type Ellipse = { U: Point; V: Point; det: number }

interface Drag {
  h: Handle
  w0: Vec3
  axes: Vec3[]
  rings: Vec3[]
  pinv: Mat4
  rot: Vec3
  offset: Vec3
  turn: Vec3
  radius: number
  t0: number
  last?: Vec3
  theta?: number
  ellipse?: Ellipse
  origin: Point
  direction?: Point
  angle: number
  edge?: Point
  wpp: number
  away: number
  sx: number
  sy: number
}

const ringBasis = (axis: Vec3) => {
  const u = v3.norm(v3.cross(axis, Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]))
  return { u, v: v3.cross(axis, u) }
}

const ellipseAngle = ({ U, V, det }: Ellipse, x: number, y: number) => Math.atan2((-U[1] * x + U[0] * y) / det, (V[1] * x - V[0] * y) / det)

/** Поворот вокруг единичной оси, матрица 3×3 по столбцам. */
function axisAngle(a: Vec3, deg: number): number[] {
  const r = deg * Math.PI / 180
  const c = Math.cos(r)
  const s = Math.sin(r)
  const t = 1 - c
  const [x, y, z] = a
  return [t * x * x + c, t * x * y + s * z, t * x * z - s * y, t * x * y - s * z, t * y * y + c, t * y * z + s * x, t * x * z + s * y, t * y * z - s * x, t * z * z + c]
}

function mul3(a: number[], b: number[]): number[] {
  const o = new Array(9)
  for (let col = 0; col < 3; col++) for (let row = 0; row < 3; row++) o[col * 3 + row] = a[row] * b[col * 3] + a[row + 3] * b[col * 3 + 1] + a[row + 6] * b[col * 3 + 2]
  return o
}

const nearAngle = (v: number, ref: number) => v + 360 * Math.round((ref - v) / 360)

export function Gizmo({ camera, quad, pose, k, unit, size, toProject, pass }: { camera: boolean; quad?: Point[]; pose: CamPose; k: number; unit: number; size: { width: number; height: number }; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }; pass: StagePass }) {
  const clips = useEditor((s) => s.clips)
  const selection = useEditor((s) => s.selection)
  const time = useEditor((s) => s.time)
  const project = useEditor((s) => s.project)
  const fps = project.fps || 30
  const space = useEditor((s) => s.gizmoSpace)
  const drag = useRef<Drag | null>(null)
  const [hot, setHot] = useState<string | null>(null)
  const [readout, setReadout] = useState<{ x: number; y: number; width: number; text: string } | null>(null)
  const c: Clip | undefined = selection.length === 1 ? clips.find((x) => x.id === selection[0]) : undefined
  if (!c?.props.position || effectiveLocked(clips, c)) return null
  if (c.kind === 'light' && (camera || c.lightType === 'ambient')) return null
  const t = renderTime(time, fps)
  const pm = parentMat4(clips, c, t, fps, project)
  const appearance = transformAnimation(c, t, fps, project, pm)
  const evaluated = c.kind === 'light' ? null : evalTransform(c, t, fps, project, pm, clips)
  const pos = evaluated?.position ?? vecAt(c, 'position', t, fps)
  const w0 = applyMat4(pm, pos[0], pos[1], pos[2])
  const hasRot = c.kind !== 'light'
  const rot: Vec3 = evaluated ? [evaluated.rotX, evaluated.rotY, evaluated.rotZ] : vecAt(c, 'rotation', t, fps)
  const dirOf = (v: Vec3 | number[]): Vec3 => v3.norm(applyDir(pm, v[0], v[1], v[2]))
  const r = rotation3(rot[0], rot[1], rot[2])
  const local = space === 'local' && hasRot
  const WORLD: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
  const axes: Vec3[] = local ? [dirOf([r[0], r[1], r[2]]), dirOf([r[3], r[4], r[5]]), dirOf([r[6], r[7], r[8]])] : WORLD
  // Кольца осей слоя совпадают с числами Эйлера: Z родителя, Y после Z, X после Y и Z.
  const rz = rotation3(0, 0, rot[2])
  const rings: Vec3[] = local ? [axes[0], dirOf([rz[3], rz[4], rz[5]]), dirOf([0, 0, 1])] : WORLD
  const s0 = toScreen(pose, w0, size)
  if (s0.depth <= 1) return null
  const wpp = worldPerPixel(pose, s0.depth) * unit
  const P = (w: Vec3): Point => {
    const q = toScreen(pose, w, size)
    return [q.x * k, q.y * k]
  }
  const o = P(w0)
  const eye = v3.norm(v3.sub(w0, pose.eye))
  const viewDir = camera ? TILT.forward : eye
  const screenDir = (v: Vec3): Point => [v3.dot(v, TILT.right), v3.dot(v, TILT.down)]
  // v измеряется в экранных пикселях, но направлен по мировым осям.
  const S = (v: Vec3): Point => camera ? [o[0] + v3.dot(v, TILT.right), o[1] + v3.dot(v, TILT.down)] : P(v3.add(w0, v, wpp))
  const radius = drag.current?.radius ?? (quad ? Math.min(150, Math.max(60, 0.35 * Math.max(...quad.map((p, i) => Math.hypot(p[0] - quad[(i + 1) % quad.length][0], p[1] - quad[(i + 1) % quad.length][1]))))) : 88)
  const arm = 0.72 * radius
  const headSize = Math.min(18, Math.max(12, 0.18 * radius))
  const along = (i: number, px: number) => S(v3.add([0, 0, 0], axes[i], px))

  const feedback = (e: RPointerEvent<SVGElement>, h: Handle, value: number) => {
    const svg = e.currentTarget instanceof SVGSVGElement ? e.currentTarget : e.currentTarget.ownerSVGElement!
    const b = svg.getBoundingClientRect()
    const win = svg.closest('[data-stage-window]')!.getBoundingClientRect()
    const text = `${LABEL[h.axis]} ${formatNumber(value, 1)}${h.kind === 'rotate' ? '°' : ''}`
    const width = text.length * 7 + 16
    setReadout({ text, width, x: Math.max(Math.max(0, win.left - b.left) + 4, Math.min(Math.min(b.width, win.right - b.left) - width - 4, e.clientX - b.left + 16)), y: Math.max(Math.max(0, win.top - b.top) + 4, Math.min(Math.min(b.height, win.bottom - b.top) - 30, e.clientY - b.top + 18)) })
  }

  const start = (e: RPointerEvent<SVGElement>, h: Handle) => {
    if (e.button !== 0) return
    if (e.metaKey || e.ctrlKey) return pass.down(e)
    const pinv = invMat4(pm)
    if (!pinv) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    const q = toProject(e)
    const ray = rayAt(pose, q.x, q.y, size)
    const d: Drag = { h, w0, axes, rings, pinv, rot, offset: [appearance.x * project.width, appearance.y * project.height, appearance.z * project.height], turn: [appearance.rotateX, appearance.rotateY, appearance.rotate], radius, origin: o, t0: 0, angle: 0, wpp, away: 1, sx: q.x, sy: q.y }
    if (h.kind === 'move') {
      if (camera) {
        const a = screenDir(axes[h.axis])
        const n = Math.hypot(...a) || 1
        d.direction = [a[0] / n, a[1] / n]
      } else d.t0 = rayLine(ray, w0, axes[h.axis])
    }
    if (h.kind === 'dolly') d.away = v3.dot(axes[h.axis], viewDir) >= 0 ? 1 : -1
    if (h.kind === 'rotate') {
      const axis = rings[h.axis]
      const { u, v } = ringBasis(axis)
      const U = screenDir(u), V = screenDir(v)
      const det = U[0] * V[1] - U[1] * V[0]
      const hit = camera || Math.abs(v3.dot(axis, viewDir)) < RING_EDGE ? null : rayPlane(ray, w0, axis)
      if (camera && Math.abs(det) >= 0.1) {
        d.ellipse = { U, V, det }
        d.theta = ellipseAngle(d.ellipse, q.x / unit - o[0], q.y / unit - o[1])
      } else if (hit) d.last = v3.norm(v3.sub(hit, w0))
      else {
        const near = v3.cross(axis, v3.add([0, 0, 0], viewDir, -1))
        const sx = v3.dot(near, camera ? TILT.right : pose.right)
        const sy = v3.dot(near, camera ? TILT.down : pose.down)
        const n = Math.hypot(sx, sy) || 1
        d.edge = [sx / n, sy / n]
      }
    }
    drag.current = d
    feedback(e, h, h.kind === 'rotate' ? rot[h.axis] - d.turn[h.axis] : pos[h.axis] - d.offset[h.axis])
  }

  const move = (e: RPointerEvent<SVGSVGElement>) => {
    const d = drag.current
    if (!d) return pass.move(e)
    const q = toProject(e)
    const ray = rayAt(pose, q.x, q.y, size)
    const writePos = (w: Vec3) => {
      const s = toScreen(pose, w, size)
      if (s.depth < pose.zoom * 0.02 || s.depth > pose.zoom * 200) return
      const next = v3.sub(applyMat4(d.pinv, w[0], w[1], w[2]), d.offset)
      writeProp(c.id, 'position', next)
      feedback(e, d.h, next[d.h.axis])
    }
    if (d.h.kind === 'move') {
      let dist = d.direction ? ((q.x - d.sx) * d.direction[0] + (q.y - d.sy) * d.direction[1]) / unit * d.wpp : rayLine(ray, d.w0, d.axes[d.h.axis]) - d.t0
      if (e.shiftKey) dist = Math.round(dist / 10) * 10
      writePos(v3.add(d.w0, d.axes[d.h.axis], dist))
    } else if (d.h.kind === 'dolly') {
      let dist = (q.x - d.sx - (q.y - d.sy)) / unit * d.wpp * d.away
      if (e.shiftKey) dist = Math.round(dist / 10) * 10
      writePos(v3.add(d.w0, d.axes[d.h.axis], dist))
    } else {
      const axis = d.rings[d.h.axis]
      if (d.edge) d.angle = ((q.x - d.sx) * d.edge[0] + (q.y - d.sy) * d.edge[1]) / unit / d.radius * 180 / Math.PI
      else if (d.ellipse) {
        const theta = ellipseAngle(d.ellipse, q.x / unit - d.origin[0], q.y / unit - d.origin[1])
        d.angle += Math.atan2(Math.sin(theta - d.theta!), Math.cos(theta - d.theta!)) * 180 / Math.PI
        d.theta = theta
      } else {
        const hit = rayPlane(ray, d.w0, axis)
        if (!hit || !d.last) return
        const v = v3.norm(v3.sub(hit, d.w0))
        d.angle += Math.atan2(v3.dot(axis, v3.cross(d.last, v)), v3.dot(d.last, v)) * 180 / Math.PI
        d.last = v
      }
      const angle = e.shiftKey ? Math.round(d.angle / 15) * 15 : d.angle
      let next: Vec3
      if (space === 'local' && hasRot) {
        next = [...d.rot]
        next[d.h.axis] += angle
      } else {
        const a = v3.norm(applyDir(d.pinv, axis[0], axis[1], axis[2]))
        const e3 = eulerOf(mul3(axisAngle(a, angle), rotation3(...d.rot)))
        next = [nearAngle(e3[0], d.rot[0]), nearAngle(e3[1], d.rot[1]), nearAngle(e3[2], d.rot[2])]
      }
      next = v3.sub(next, d.turn)
      writeProp(c.id, 'rotation', next)
      feedback(e, d.h, next[d.h.axis])
    }
  }

  const up = (e: RPointerEvent<SVGSVGElement>) => {
    if (!drag.current) return pass.up(e)
    drag.current = null
    setReadout(null)
  }

  const active = drag.current ? `${drag.current.h.kind === 'dolly' ? 'move' : drag.current.h.kind}:${drag.current.h.axis}` : null
  const hover = (id: string) => ({ onPointerEnter: () => setHot(id), onPointerLeave: () => setHot(null) })
  const opacity = (id: string) => active && active !== id ? 0.25 : 1
  const color = (id: string, i: number) => hot === id || active === id ? AXIS_HOT[i] : AXIS_COLOR[i]
  const axisLen = (i: number) => {
    const a = along(i, ARM_FROM), b = along(i, arm)
    return Math.hypot(b[0] - a[0], b[1] - a[1])
  }
  const parts: React.ReactNode[] = []
  if (hasRot) for (let i = 0; i < 3; i++) {
    const axis = rings[i]
    const { u, v } = ringBasis(axis)
    const point = (th: number) => S(v3.add(v3.add([0, 0, 0], u, Math.cos(th) * radius), v, Math.sin(th) * radius))
    const path = (from: number, span: number, steps: number) => Array.from({ length: steps + 1 }, (_, n) => {
      const [x, y] = point(from + span * n / steps)
      return `${n ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`
    }).join('')
    let hit = '', gap = true
    for (let a = 0; a <= 180; a++) {
      const [x, y] = point(a / 180 * Math.PI * 2)
      if (Math.hypot(x - o[0], y - o[1]) < CENTER_GAP) gap = true
      else {
        hit += `${gap ? 'M' : 'L'}${x.toFixed(2)} ${y.toFixed(2)}`
        gap = false
      }
    }
    // Обе половины делят одни и те же точные концы: при любом ракурсе стык без разрыва. Концы плоские: круглые заходили тенью на соседнюю половину засечкой
    const seam = Math.atan2(-v3.dot(u, viewDir), v3.dot(v, viewDir))
    const firstBack = v3.dot(v3.add(v3.add([0, 0, 0], u, Math.cos(seam + Math.PI / 2)), v, Math.sin(seam + Math.PI / 2)), viewDir) > 0
    // 90 точек на половину: на узких концах эллипса по 36 были видны изломы
    const back = path(seam + (firstBack ? 0 : Math.PI), Math.PI, 90)
    const front = path(seam + (firstBack ? Math.PI : 0), Math.PI, 90)
    const id = `rotate:${i}`
    const width = 2.5 + (hot === id || active === id ? 1 : 0)
    const facing = Math.abs(v3.dot(axis, viewDir)) > 0.95
    parts.push(
      <g key={id} data-gizmo={id} opacity={opacity(id)} style={{ cursor: active === id ? 'grabbing' : 'grab' }} onPointerDown={(e) => start(e, { kind: 'rotate', axis: i })} {...hover(id)}>
        <title>{`Поворот вокруг ${LABEL[i]}: тяни, Shift — шагами по 15°`}</title>
        <path data-ring="" d={path(0, Math.PI * 2, 72)} stroke="none" fill="none" pointerEvents="none" />
        <path data-gizmo-hit="" d={hit} stroke="transparent" strokeWidth={12} fill="none" pointerEvents="stroke" />
        {/* Задняя половина тусклее, той же толщины: разная толщина на стыке выглядела изломом. Кольцо лицом к зрителю — целиком в силу */}
        <g data-ring-half="back" opacity={facing ? 1 : 0.4} pointerEvents="none">
          <path d={back} stroke="rgba(8,8,12,0.45)" strokeWidth={width + 2} fill="none" strokeLinecap="butt" />
          <path d={back} stroke={color(id, i)} strokeWidth={width} fill="none" strokeLinecap="butt" />
        </g>
        <g data-ring-half="front" pointerEvents="none">
          <path d={front} stroke="rgba(8,8,12,0.45)" strokeWidth={width + 2} fill="none" strokeLinecap="butt" />
          <path d={front} stroke={color(id, i)} strokeWidth={width} fill="none" strokeLinecap="butt" />
        </g>
      </g>,
    )
  }
  for (const i of [0, 1, 2].sort((p, q) => axisLen(q) - axisLen(p))) {
    const id = `move:${i}`
    const width = 3 + (hot === id || active === id ? 1 : 0)
    // В «Камере» даже короткая наклонённая Z остаётся стрелкой; ручка нужна лишь при настоящем вырождении.
    const dolly = camera ? Math.hypot(...screenDir(axes[i])) < 0.1 : axisLen(i) < AXIS_MIN
    if (dolly) {
      const A = along((i + 1) % 3, arm), B = along((i + 2) % 3, arm)
      const dx = 2 * o[0] - A[0] - B[0], dy = 2 * o[1] - A[1] - B[1]
      const n = Math.hypot(dx, dy) || 1
      const cx = o[0] + dx / n * 0.45 * radius, cy = o[1] + dy / n * 0.45 * radius
      parts.push(
        <g key={id} data-gizmo={id} data-dolly="" opacity={opacity(id)} pointerEvents="all" style={{ cursor: 'ns-resize' }} onPointerDown={(e) => start(e, { kind: 'dolly', axis: i })} {...hover(id)}>
          <title>{`Перемещение по ${LABEL[i]}: ось смотрит на тебя. Тяни вверх или вправо — дальше, вниз или влево — ближе, Shift — шагами`}</title>
          <circle cx={cx} cy={cy} r={DOLLY_R + 3} fill="transparent" />
          <circle cx={cx} cy={cy} r={DOLLY_R} fill="rgba(8,8,12,0.55)" stroke={color(id, i)} strokeWidth={width * 0.8} />
          <circle cx={cx} cy={cy} r={2.5} fill={color(id, i)} />
          <text x={cx + 14} y={cy + 4} fontSize={11} fontWeight={600} fill={color(id, i)} stroke="rgba(12,12,16,0.85)" strokeWidth={3.5} strokeLinejoin="round" paintOrder="stroke" pointerEvents="none">{LABEL[i]}</text>
        </g>,
      )
      continue
    }
    const a = along(i, ARM_FROM), b = along(i, arm), tip = along(i, arm + headSize)
    const nx = -(tip[1] - b[1]), ny = tip[0] - b[0]
    const n = Math.hypot(nx, ny) || 1
    // Наконечник — сплошной треугольник шириной в 0,9 своей длины; у короткой наклонённой оси сужается вместе с ней
    const w = Math.min(headSize * 0.45, n * 0.45)
    const head = `M${b[0] + nx / n * w} ${b[1] + ny / n * w}L${tip[0]} ${tip[1]}L${b[0] - nx / n * w} ${b[1] - ny / n * w}Z`
    // Древко кончается под основанием наконечника: круглый конец линии не торчит из-за его краёв
    const shaftEnd = along(i, arm + 1)
    const d = `M${a[0]} ${a[1]}L${shaftEnd[0]} ${shaftEnd[1]}`
    const len = Math.hypot(tip[0] - o[0], tip[1] - o[1]) || 1
    parts.push(
      <g key={id} data-gizmo={id} opacity={opacity(id)} style={{ cursor: active === id ? 'grabbing' : 'grab' }} onPointerDown={(e) => start(e, { kind: 'move', axis: i })} {...hover(id)}>
        <title>{`Перемещение по ${LABEL[i]}: тяни, Shift — шагами`}</title>
        <path data-gizmo-hit="" d={`${d}${head}`} stroke="transparent" strokeWidth={13} fill="none" pointerEvents="stroke" />
        <path d={d} stroke="rgba(8,8,12,0.45)" strokeWidth={width + 2} fill="none" strokeLinecap="round" pointerEvents="none" />
        <path d={head} fill="rgba(8,8,12,0.45)" stroke="rgba(8,8,12,0.45)" strokeWidth={2} strokeLinejoin="round" pointerEvents="none" />
        <path data-axis-shaft="" d={d} stroke={color(id, i)} strokeWidth={width} fill="none" strokeLinecap="round" pointerEvents="none" />
        <path data-axis-head="" d={head} fill={color(id, i)} stroke={color(id, i)} strokeWidth={1} strokeLinejoin="round" pointerEvents="none" />
        <text x={tip[0] + (tip[0] - o[0]) / len * 12} y={tip[1] + (tip[1] - o[1]) / len * 12 + 4} textAnchor="middle" fontSize={11} fontWeight={600} fill={color(id, i)} stroke="rgba(12,12,16,0.85)" strokeWidth={3.5} strokeLinejoin="round" paintOrder="stroke" pointerEvents="none">{LABEL[i]}</text>
      </g>,
    )
  }
  return (
    <svg data-gizmo-root="" data-gizmo-radius={radius} className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%" onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {parts}
      {readout && <g data-gizmo-value="" transform={`translate(${readout.x} ${readout.y})`} pointerEvents="none">
        <rect width={readout.width} height={25} rx={5} fill="#191921" stroke="#4c4c5e" />
        <text x={8} y={16.5} fill="#f4f4f7" fontSize={12} fontFamily="monospace">{readout.text}</text>
      </g>}
    </svg>
  )
}
