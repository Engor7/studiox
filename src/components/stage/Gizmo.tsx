/// Манипулятор в свободном виде: стрелки двигают, кольца вращают — один инструмент, без режимов. Масштаб — в панели справа и на строке свойства.
/// SVG из проекций, поверх холста; правка — обычное изменение значения: ключи, история, инспектор и таймлайн синхронно.
import { useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { vecAt } from '../../lib/anim'
import { writeProp } from '../../lib/keys'
import { cameraBase, rayAt, rayLine, rayPlane, toScreen, v3, worldPerPixel, type CamPose } from '../../lib/space'
import type { StagePass } from './MotionOverlay'
import { renderTime } from '../../lib/timecode'
import { applyDir, applyMat4, eulerOf, invMat4, parentMat4, rotation3, type Mat4 } from '../../lib/transform'
import type { Clip, Vec3 } from '../../lib/types'

const AXIS_COLOR = ['#ff5f5f', '#52d66e', '#4f9bff']
const AXIS_HOT = ['#ff9b9b', '#94ecA6', '#9cc7ff']
/** Размеры на экране, пиксели холста. Кольца — снаружи стрелок: так их легче взять */
const ARM_FROM = 14
const ARM = 64
const HEAD = 13
const RING = 88
/** Ось короче этого на экране — смотрит на зрителя: прямая выродилась, и брать за неё нечего */
const AXIS_MIN = 20
/** Кольцо ребром к зрителю: синус угла между его плоскостью и взглядом */
const RING_EDGE = 0.17
/** Вокруг центра кольца не отвечают: там опорная точка */
const CENTER_GAP = 13
const DOLLY_AT = 40
const DOLLY_R = 8

type Handle = { kind: 'move' | 'rotate' | 'dolly'; axis: number }

interface Drag {
  h: Handle
  w0: Vec3
  axes: Vec3[]
  rings: Vec3[]
  pinv: Mat4
  /** Значения на начало */
  rot: Vec3
  t0: number
  /** Вектор на кольце в прошлый раз и накопленный угол */
  last?: Vec3
  angle: number
  /** Кольцо ребром: угол считается по сдвигу вдоль его линии на экране — плоскость кольца почти совпадает с лучом */
  edge?: [number, number]
  /** Единиц мира на экранный пиксель на глубине объекта в начале */
  wpp: number
  /** Ось, смотрящая от зрителя: плюс или минус вдоль неё — «дальше» */
  away: number
  sx: number
  sy: number
}

/** Поворот на угол вокруг единичной оси, матрица 3×3 по столбцам. */
function axisAngle(a: Vec3, deg: number): number[] {
  const r = (deg * Math.PI) / 180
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

/** Ближайшее значение угла к прошлому: кольцо не прыгает через 360°. */
const nearAngle = (v: number, ref: number) => v + 360 * Math.round((ref - v) / 360)

export function Gizmo({ pose, k, unit, size, toProject, pass }: { pose: CamPose; k: number; unit: number; size: { width: number; height: number }; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }; pass: StagePass }) {
  const clips = useEditor((s) => s.clips)
  const selection = useEditor((s) => s.selection)
  const time = useEditor((s) => s.time)
  const fps = useEditor((s) => s.project.fps) || 30
  const space = useEditor((s) => s.gizmoSpace)
  const drag = useRef<Drag | null>(null)
  const [hot, setHot] = useState<string | null>(null)
  const c: Clip | undefined = selection.length === 1 ? clips.find((x) => x.id === selection[0]) : undefined
  if (!c?.is3D || !c.props.position) return null
  if (c.kind === 'light' && c.lightType === 'ambient') return null
  const t = renderTime(time, fps)
  const pm = parentMat4(clips, c, t, fps)
  const pos = vecAt(c, 'position', t, fps)
  const w0 = applyMat4(pm, pos[0], pos[1], pos[2])
  // Свет вращать незачем: куда он светит, задаёт точка цели
  const hasRot = c.kind !== 'light'
  const rot = vecAt(c, 'rotation', t, fps)
  // Поворот камеры идёт поверх взгляда на цель: её оси считаются от него, а не от группы
  const base = c.kind === 'camera' ? cameraBase(clips, c, t, fps) : null
  const dirOf = (v: Vec3 | number[]): Vec3 => (base ? v3.norm(v3.add(v3.add([base.right[0] * v[0], base.right[1] * v[0], base.right[2] * v[0]], base.down, v[1]), base.forward, v[2])) : v3.norm(applyDir(pm, v[0], v[1], v[2])))
  const r = rotation3(rot[0], rot[1], rot[2])
  const local = space === 'local' && hasRot
  const WORLD: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
  const axes: Vec3[] = local ? [dirOf([r[0], r[1], r[2]]), dirOf([r[3], r[4], r[5]]), dirOf([r[6], r[7], r[8]])] : WORLD
  // Кольца в осях слоя совпадают с числами поворота: Z — ось родителя, Y — после Z, X — после Y и Z
  const rz = rotation3(0, 0, rot[2])
  const rings: Vec3[] = local ? [axes[0], dirOf([rz[3], rz[4], rz[5]]), dirOf([0, 0, 1])] : WORLD
  const s0 = toScreen(pose, w0, size)
  if (s0.depth <= 1) return null
  const wpp = worldPerPixel(pose, s0.depth) * unit
  const P = (w: Vec3) => {
    const q = toScreen(pose, w, size)
    return [q.x * k, q.y * k] as [number, number]
  }
  const along = (i: number, px: number) => v3.add(w0, axes[i], px * wpp)
  const o = P(w0)
  const viewDir = v3.norm(v3.sub(w0, pose.eye))

  const start = (e: RPointerEvent<SVGElement>, h: Handle) => {
    if (e.button !== 0) return
    // ⌘ — как на рамке слоя: перебор объектов под курсором
    if (e.metaKey || e.ctrlKey) return pass.down(e)
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    const q = toProject(e)
    const ray = rayAt(pose, q.x, q.y, size)
    const pinv = invMat4(pm)
    if (!pinv) return
    const d: Drag = { h, w0, axes, rings, pinv, rot, t0: 0, angle: 0, wpp, away: 1, sx: q.x, sy: q.y }
    if (h.kind === 'move') d.t0 = rayLine(ray, w0, axes[h.axis])
    if (h.kind === 'dolly') d.away = v3.dot(axes[h.axis], viewDir) >= 0 ? 1 : -1
    if (h.kind === 'rotate') {
      const axis = rings[h.axis]
      const hit = Math.abs(v3.dot(axis, viewDir)) < RING_EDGE ? null : rayPlane(ray, w0, axis)
      if (hit) d.last = v3.norm(v3.sub(hit, w0))
      else {
        // Ближняя к зрителю часть кольца едет за мышью
        const near = v3.cross(axis, [-viewDir[0], -viewDir[1], -viewDir[2]])
        const sx = v3.dot(near, pose.right)
        const sy = v3.dot(near, pose.down)
        const n = Math.hypot(sx, sy) || 1
        d.edge = [sx / n, sy / n]
      }
    }
    drag.current = d
  }

  const move = (e: RPointerEvent<SVGSVGElement>) => {
    const d = drag.current
    if (!d) return pass.move(e)
    const q = toProject(e)
    const ray = rayAt(pose, q.x, q.y, size)
    const writePos = (w: Vec3) => {
      // За спину камеры и за горизонт объект не улетает: луч почти вдоль оси даёт огромные значения
      const s = toScreen(pose, w, size)
      if (s.depth < pose.zoom * 0.02 || s.depth > pose.zoom * 200) return
      writeProp(c.id, 'position', applyMat4(d.pinv, w[0], w[1], w[2]))
    }
    if (d.h.kind === 'move') {
      let dist = rayLine(ray, d.w0, d.axes[d.h.axis]) - d.t0
      if (e.shiftKey) dist = Math.round(dist / 10) * 10
      writePos(v3.add(d.w0, d.axes[d.h.axis], dist))
    } else if (d.h.kind === 'dolly') {
      // Вправо и вверх — дальше от зрителя, влево и вниз — ближе
      let dist = (((q.x - d.sx - (q.y - d.sy)) / unit) * d.wpp) * d.away
      if (e.shiftKey) dist = Math.round(dist / 10) * 10
      writePos(v3.add(d.w0, d.axes[d.h.axis], dist))
    } else {
      const axis = d.rings[d.h.axis]
      if (d.edge) {
        // Длина кольца на экране: четверть оборота — радиус, поэтому радианы = сдвиг / радиус
        d.angle = (((q.x - d.sx) * d.edge[0] + (q.y - d.sy) * d.edge[1]) / unit / RING) * (180 / Math.PI)
      } else {
        const hit = rayPlane(ray, d.w0, axis)
        if (!hit || !d.last) return
        const v = v3.norm(v3.sub(hit, d.w0))
        // Накапливаем: можно сделать больше оборота
        d.angle += (Math.atan2(v3.dot(axis, v3.cross(d.last, v)), v3.dot(d.last, v)) * 180) / Math.PI
        d.last = v
      }
      const angle = e.shiftKey ? Math.round(d.angle / 15) * 15 : d.angle
      if (useEditor.getState().gizmoSpace === 'local' && hasRot) {
        const next: Vec3 = [...d.rot]
        next[d.h.axis] = d.rot[d.h.axis] + angle
        writeProp(c.id, 'rotation', next)
      } else {
        // Ось мира: новый поворот раскладывается на углы, ближайшие к прошлым
        const parentAxis = base ? ([v3.dot(axis, base.right), v3.dot(axis, base.down), v3.dot(axis, base.forward)] as Vec3) : v3.norm(applyDir(d.pinv, axis[0], axis[1], axis[2]))
        const e3 = eulerOf(mul3(axisAngle(parentAxis, angle), rotation3(d.rot[0], d.rot[1], d.rot[2])))
        writeProp(c.id, 'rotation', [nearAngle(e3[0], d.rot[0]), nearAngle(e3[1], d.rot[1]), nearAngle(e3[2], d.rot[2])])
      }
    }
  }

  const up = (e: RPointerEvent<SVGSVGElement>) => {
    if (!drag.current) return pass.up(e)
    drag.current = null
  }

  const hover = (id: string) => ({ onPointerEnter: () => setHot(id), onPointerLeave: () => setHot(null) })
  const label = ['X', 'Y', 'Z']
  /** Ось на экране: на зрителя смотрит короткая. */
  const axisLen = (i: number) => {
    const a = P(along(i, ARM_FROM))
    const b = P(along(i, ARM))
    return Math.hypot(b[0] - a[0], b[1] - a[1])
  }

  const parts: React.ReactNode[] = []
  if (hasRot) {
    for (let i = 0; i < 3; i++) {
      const axis = rings[i]
      const u = v3.norm(v3.cross(axis, Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]))
      const v = v3.cross(axis, u)
      let d = ''
      let hit = ''
      let gap = true
      for (let a = 0; a <= 72; a++) {
        const th = (a / 72) * Math.PI * 2
        const [x, y] = P(v3.add(v3.add(w0, u, Math.cos(th) * RING * wpp), v, Math.sin(th) * RING * wpp))
        d += `${a ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`
        // Кольцо ребром — линия через центр: там остаётся опорная точка
        if (Math.hypot(x - o[0], y - o[1]) < CENTER_GAP) gap = true
        else {
          hit += `${gap ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`
          gap = false
        }
      }
      const id = `rotate:${i}`
      const color = hot === id ? AXIS_HOT[i] : AXIS_COLOR[i]
      parts.push(
        <g key={id} data-gizmo={id} style={{ cursor: 'grab' }} onPointerDown={(e) => start(e, { kind: 'rotate', axis: i })} {...hover(id)}>
          <title>{`Поворот вокруг ${label[i]}: тяни, Shift — шагами по 15°`}</title>
          <path d={hit} stroke="transparent" strokeWidth={13} fill="none" pointerEvents="stroke" />
          <path d={d} stroke="rgba(0,0,0,0.45)" strokeWidth={3.5} fill="none" pointerEvents="none" />
          <path data-ring="" d={d} stroke={color} strokeWidth={1.75} fill="none" pointerEvents="none" />
        </g>,
      )
    }
  }
  // Короткая стрелка поверх длинной, иначе её не взять
  for (const i of [0, 1, 2].sort((p, q) => axisLen(q) - axisLen(p))) {
    const id = `move:${i}`
    const color = hot === id ? AXIS_HOT[i] : AXIS_COLOR[i]
    if (axisLen(i) < AXIS_MIN) {
      // Ось смотрит на зрителя: своя ручка в свободном от других осей углу
      const A = P(along((i + 1) % 3, ARM))
      const B = P(along((i + 2) % 3, ARM))
      const dx = o[0] - A[0] + (o[0] - B[0])
      const dy = o[1] - A[1] + (o[1] - B[1])
      const n = Math.hypot(dx, dy) || 1
      const cx = o[0] + (dx / n) * DOLLY_AT
      const cy = o[1] + (dy / n) * DOLLY_AT
      parts.push(
        <g key={id} data-gizmo={id} data-dolly="" pointerEvents="all" style={{ cursor: 'ns-resize' }} onPointerDown={(e) => start(e, { kind: 'dolly', axis: i })} {...hover(id)}>
          <title>{`Перемещение по ${label[i]}: ось смотрит на тебя. Тяни вверх или вправо — дальше, вниз или влево — ближе, Shift — шагами`}</title>
          <circle cx={cx} cy={cy} r={DOLLY_R + 3} fill="transparent" />
          <circle cx={cx} cy={cy} r={DOLLY_R} fill="rgba(0,0,0,0.45)" stroke={color} strokeWidth={2} />
          <circle cx={cx} cy={cy} r={2.5} fill={color} />
        </g>,
      )
      continue
    }
    const a = P(along(i, ARM_FROM))
    const b = P(along(i, ARM))
    const tip = P(along(i, ARM + HEAD))
    const nx = -(tip[1] - b[1])
    const ny = tip[0] - b[0]
    const n = Math.hypot(nx, ny) || 1
    const w = Math.min(5, n * 0.4)
    const head = `M${b[0] + (nx / n) * w} ${b[1] + (ny / n) * w}L${tip[0]} ${tip[1]}L${b[0] - (nx / n) * w} ${b[1] - (ny / n) * w}Z`
    const d = `M${a[0]} ${a[1]}L${b[0]} ${b[1]}${head}`
    parts.push(
      <g key={id} data-gizmo={id} style={{ cursor: 'grab' }} onPointerDown={(e) => start(e, { kind: 'move', axis: i })} {...hover(id)}>
        <title>{`Перемещение по ${label[i]}: тяни, Shift — шагами`}</title>
        <path d={d} stroke="transparent" strokeWidth={13} fill="none" pointerEvents="stroke" />
        <path d={d} stroke="rgba(0,0,0,0.5)" strokeWidth={4.25} fill="none" strokeLinecap="round" pointerEvents="none" />
        <path d={d} stroke={color} strokeWidth={2.25} fill="none" strokeLinecap="round" pointerEvents="none" />
      </g>,
    )
  }
  return (
    <svg data-gizmo-root="" className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%" onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {parts}
    </svg>
  )
}
