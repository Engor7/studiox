/// Поверх холста: в свободном виде — рамка кадра, камера и значок осей; значки света. Всё тянется мышью.
import { useRef, type PointerEvent as RPointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { vecAt } from '../../lib/anim'
import { addCamera } from '../../lib/nav'
import { rayAt, rayPlane, toScreen, v3, type CamPose } from '../../lib/space'
import { writeProp } from '../../lib/keys'
import { isActive } from '../../lib/project'
import { renderTime } from '../../lib/timecode'
import { applyMat4, invMat4, parentMat4 } from '../../lib/transform'
import type { CameraClip, Clip, LightClip, Vec3 } from '../../lib/types'
import type { ViewInfo } from '../../render/FrameRenderer'

const AXIS = [
  { key: 'x', dir: [1, 0, 0] as Vec3, color: '#ff5f5f' },
  { key: 'y', dir: [0, 1, 0] as Vec3, color: '#52d66e' },
  { key: 'z', dir: [0, 0, 1] as Vec3, color: '#4f9bff' },
] as const

interface Drag {
  id: string
  /** Рамка кадра тянет камеру вместе с целью */
  paths: { path: 'position' | 'target'; w0: Vec3 }[]
  w0: Vec3
  sx: number
  sy: number
  pinv: number[]
}

/** Рамка кадра в мире: на расстоянии zoom от глаза. */
function frameCorners(p: CamPose, size: { width: number; height: number }): Vec3[] {
  const c = v3.add(p.eye, p.forward, p.zoom)
  const w = size.width / 2
  const h = size.height / 2
  const at = (x: number, y: number) => v3.add(v3.add(c, p.right, x), p.down, y)
  return [at(-w, -h), at(w, -h), at(w, h), at(-w, h)]
}

export function SceneOverlay({ view, k, width, height, toProject }: { view: ViewInfo; k: number; width: number; height: number; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number } }) {
  const clips = useEditor((s) => s.clips)
  const selection = useEditor((s) => s.selection)
  const time = useEditor((s) => s.time)
  const project = useEditor((s) => s.project)
  const guides = useEditor((s) => s.showGuides)
  const fps = project.fps || 30
  const t = renderTime(time, fps)
  const drag = useRef<Drag | null>(null)
  const { pose, size } = view
  const free = !view.flat
  const P = (w: Vec3) => {
    const q = toScreen(pose, w, size)
    return { x: q.x * k, y: q.y * k, behind: q.depth <= 1 }
  }

  const worldOf = (c: Clip, path: 'position' | 'target'): Vec3 => {
    const v = vecAt(c, path, t, fps)
    return applyMat4(parentMat4(clips, c, t, fps), v[0], v[1], v[2])
  }

  const grab = (e: RPointerEvent<SVGElement>, c: Clip, ...paths: ('position' | 'target')[]) => {
    if (e.button !== 0) return
    e.stopPropagation()
    if (!useEditor.getState().selection.includes(c.id)) useEditor.getState().select(c.id)
    const inv = invMat4(parentMat4(clips, c, t, fps))
    if (!inv) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const q = toProject(e)
    drag.current = { id: c.id, paths: paths.map((path) => ({ path, w0: worldOf(c, path) })), w0: worldOf(c, paths[0]), sx: q.x, sy: q.y, pinv: inv }
  }

  /** Камеры как слоя может ещё не быть: взяли значок — она появилась с теми же параметрами. */
  const camera = () => {
    if (view.camera) return view.camera
    const id = addCamera()
    return useEditor.getState().clips.find((c) => c.id === id) as CameraClip
  }

  const move = (e: RPointerEvent<SVGSVGElement>) => {
    const d = drag.current
    if (!d) return
    const q = toProject(e)
    const a = rayPlane(rayAt(pose, d.sx, d.sy, size), d.w0, pose.forward)
    const b = rayPlane(rayAt(pose, q.x, q.y, size), d.w0, pose.forward)
    if (!a || !b) return
    const delta = v3.sub(b, a)
    for (const p of d.paths) {
      const w = v3.add(p.w0, delta)
      writeProp(d.id, p.path, applyMat4(d.pinv, w[0], w[1], w[2]))
    }
  }

  const up = () => (drag.current = null)

  const lights = clips.filter((c): c is LightClip => c.kind === 'light' && c.lightType !== 'ambient' && isActive(c, t) && (free || selection.includes(c.id)))

  const parts: React.ReactNode[] = []
  if (free) {
    // Рамка кадра и камера, из которой он снят
    const cam = view.camera
    const fr = frameCorners(view.framePose, project).map(P)
    const eye = P(view.framePose.eye)
    const color = cam?.color ?? '#e8e8f0'
    if (!fr.some((q) => q.behind)) {
      parts.push(
        <polygon
          key="frame"
          data-frame-rect=""
          points={fr.map((q) => `${q.x},${q.y}`).join(' ')}
          fill="rgba(255,255,255,0.03)"
          stroke="#e8e8f0"
          strokeWidth={1.25}
          pointerEvents="stroke"
          style={{ cursor: 'grab' }}
          onPointerDown={(ev) => {
            const c = camera()
            if (c.useTarget) grab(ev, c, 'position', 'target')
            else grab(ev, c, 'position')
          }}
        >
          <title>Рамка кадра: тяни — камера едет вместе с целью</title>
        </polygon>,
      )
      if (!eye.behind) for (let i = 0; i < 4; i++) parts.push(<line key={`f${i}`} x1={eye.x} y1={eye.y} x2={fr[i].x} y2={fr[i].y} stroke="#e8e8f0" strokeOpacity={0.35} strokeWidth={1} />)
    }
    if (!eye.behind) {
      if (!cam || cam.useTarget) {
        const tg = P(cam ? worldOf(cam, 'target') : v3.add(view.framePose.eye, view.framePose.forward, view.framePose.zoom))
        if (!tg.behind) {
          parts.push(<line key="cam:line" x1={eye.x} y1={eye.y} x2={tg.x} y2={tg.y} stroke={color} strokeOpacity={0.8} strokeWidth={1} strokeDasharray="4 3" />)
          parts.push(
            <circle key="cam:target" data-camera-target={cam?.id ?? ''} cx={tg.x} cy={tg.y} r={5} fill="#17171d" stroke={color} strokeWidth={1.5} pointerEvents="all" style={{ cursor: 'grab' }} onPointerDown={(ev) => grab(ev, camera(), 'target')}>
              <title>Точка цели камеры: тяни</title>
            </circle>,
          )
        }
      }
      const sel = !!cam && selection.includes(cam.id)
      parts.push(
        <g key="cam:eye" data-camera-eye={cam?.id ?? ''} pointerEvents="all" style={{ cursor: 'grab' }} onPointerDown={(ev) => grab(ev, camera(), 'position')}>
          <title>Камера: тяни — позиция</title>
          <rect x={eye.x - 10} y={eye.y - 7} width={15} height={14} rx={2.5} fill="#17171d" stroke={sel ? '#fff' : color} strokeWidth={1.5} />
          <path d={`M${eye.x + 5} ${eye.y - 3}l6 -3v12l-6 -3Z`} fill="#17171d" stroke={sel ? '#fff' : color} strokeWidth={1.5} strokeLinejoin="round" />
        </g>,
      )
    }
  }
  for (const c of lights) {
    const sel = selection.includes(c.id)
    const e = P(worldOf(c, 'position'))
    if (e.behind) continue
    if (c.lightType !== 'point') {
      const tg = P(worldOf(c, 'target'))
      if (!tg.behind) {
        parts.push(<line key={`${c.id}:line`} x1={e.x} y1={e.y} x2={tg.x} y2={tg.y} stroke={c.color} strokeOpacity={0.8} strokeWidth={1} strokeDasharray="4 3" />)
        parts.push(
          <circle key={`${c.id}:target`} data-light-target={c.id} cx={tg.x} cy={tg.y} r={5} fill="#17171d" stroke={c.color} strokeWidth={1.5} pointerEvents="all" style={{ cursor: 'grab' }} onPointerDown={(ev) => grab(ev, c, 'target')}>
            <title>Куда светит: тяни</title>
          </circle>,
        )
      }
    }
    const rays = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
      const a = (i * Math.PI) / 4
      return `M${e.x + Math.cos(a) * 9} ${e.y + Math.sin(a) * 9}L${e.x + Math.cos(a) * 13} ${e.y + Math.sin(a) * 13}`
    })
    parts.push(
      <g key={`${c.id}:eye`} data-light={c.id} pointerEvents="all" style={{ cursor: 'grab' }} onPointerDown={(ev) => grab(ev, c, 'position')}>
        <title>{`${c.name}: тяни — позиция`}</title>
        <circle cx={e.x} cy={e.y} r={14} fill="transparent" />
        <circle cx={e.x} cy={e.y} r={6} fill="#fde047" stroke={sel ? '#fff' : 'rgba(0,0,0,0.7)'} strokeWidth={1.5} />
        <path d={rays.join('')} stroke="#fde047" strokeWidth={1.5} strokeLinecap="round" />
      </g>,
    )
  }
  // Значок осей: где что в пространстве
  if (free && guides) {
    const cx = 40
    const cy = height - 40
    const items = AXIS.map((a) => ({ ...a, sx: v3.dot(a.dir, pose.right), sy: v3.dot(a.dir, pose.down), depth: v3.dot(a.dir, pose.forward) })).sort((p, q) => q.depth - p.depth)
    parts.push(
      <g key="axes" data-axes="" pointerEvents="none">
        <circle cx={cx} cy={cy} r={32} fill="rgba(10,10,14,0.55)" />
        {items.map((a) => {
          const x = cx + a.sx * 22
          const y = cy + a.sy * 22
          return (
            <g key={a.key}>
              <line x1={cx} y1={cy} x2={x} y2={y} stroke={a.color} strokeWidth={2} strokeLinecap="round" />
              <circle cx={x} cy={y} r={8} fill={a.color} />
              <text x={x} y={y + 3} textAnchor="middle" fontSize={9} fontWeight={700} fill="#0b0b10" style={{ userSelect: 'none' }}>
                {a.key.toUpperCase()}
              </text>
            </g>
          )
        })}
      </g>,
    )
  }
  if (!parts.length) return null
  return (
    <svg data-scene-overlay="" className="pointer-events-none absolute inset-0 touch-none overflow-visible" width={width} height={height} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {parts}
    </svg>
  )
}
