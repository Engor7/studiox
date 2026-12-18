/// Поверх холста: в свободном виде — рамка кадра, камера и значок осей, они статичны; значки света тянутся мышью.
import { useRef, type PointerEvent as RPointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { vecAt } from '../../lib/anim'
import { rayAt, rayPlane, toScreen, v3, type CamPose } from '../../lib/space'
import { writeProp } from '../../lib/keys'
import { isActive } from '../../lib/project'
import { effectiveLocked, isVisibleAt } from '../../lib/tree'
import { revealClip } from '../../lib/timelineView'
import { renderTime } from '../../lib/timecode'
import { applyMat4, invMat4, parentMat4 } from '../../lib/transform'
import type { StagePass } from './MotionOverlay'
import type { Clip, LightClip, Vec3 } from '../../lib/types'
import type { ViewInfo } from '../../render/FrameRenderer'

const AXIS = [
  { key: 'x', dir: [1, 0, 0] as Vec3, color: '#ff5f5f' },
  { key: 'y', dir: [0, 1, 0] as Vec3, color: '#52d66e' },
  { key: 'z', dir: [0, 0, 1] as Vec3, color: '#4f9bff' },
] as const
/** Фон значка осей с сеткой под ним: к нему приглушаются дальние оси. */
const AXIS_BG = '#141419'

/** Цвет «#rrggbb», сдвинутый к другому на долю k. */
function mixHex(a: string, b: string, k: number) {
  const ch = (s: string, i: number) => parseInt(s.slice(1 + i * 2, 3 + i * 2), 16)
  return `rgb(${[0, 1, 2].map((i) => Math.round(ch(a, i) + (ch(b, i) - ch(a, i)) * k)).join(',')})`
}

interface Drag {
  id: string
  path: 'position' | 'target'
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

export function SceneOverlay({ view, k, width, height, toProject, pass }: { view: ViewInfo; k: number; width: number; height: number; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }; pass: StagePass }) {
  const clips = useEditor((s) => s.clips)
  const selection = useEditor((s) => s.selection)
  const time = useEditor((s) => s.time)
  const project = useEditor((s) => s.project)
  const guides = useEditor((s) => s.showGuides)
  const fps = project.fps || 30
  const t = renderTime(time, fps)
  const drag = useRef<Drag | null>(null)
  const { pose, size } = view
  const { free } = view
  const P = (w: Vec3) => {
    const q = toScreen(pose, w, size)
    return { x: q.x * k, y: q.y * k, behind: q.depth <= 1 }
  }

  const worldOf = (c: Clip, path: 'position' | 'target'): Vec3 => {
    const v = vecAt(c, path, t, fps)
    return applyMat4(parentMat4(clips, c, t, fps, project), v[0], v[1], v[2])
  }

  const grab = (e: RPointerEvent<SVGElement>, c: Clip, path: 'position' | 'target') => {
    if (e.button !== 0) return
    e.stopPropagation()
    if (!useEditor.getState().selection.includes(c.id)) useEditor.getState().select(c.id)
    const inv = invMat4(parentMat4(clips, c, t, fps, project))
    if (!inv) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const q = toProject(e)
    drag.current = { id: c.id, path, w0: worldOf(c, path), sx: q.x, sy: q.y, pinv: inv }
  }

  const move = (e: RPointerEvent<SVGSVGElement>) => {
    const d = drag.current
    if (!d) return
    const q = toProject(e)
    const a = rayPlane(rayAt(pose, d.sx, d.sy, size), d.w0, pose.forward)
    const b = rayPlane(rayAt(pose, q.x, q.y, size), d.w0, pose.forward)
    if (!a || !b) return
    const w = v3.add(d.w0, v3.sub(b, a))
    writeProp(d.id, d.path, applyMat4(d.pinv, w[0], w[1], w[2]))
  }

  const up = () => (drag.current = null)

  const lights = clips.filter((c): c is LightClip => c.kind === 'light' && c.lightType !== 'ambient' && isActive(c, t) && (free || selection.includes(c.id)))

  const parts: React.ReactNode[] = []
  for (const c of clips) {
    if (!c.link || !isVisibleAt(clips, c, t) || !c.props.position || (!selection.includes(c.id) && !selection.includes(c.link))) continue
    const p = clips.find((x) => x.id === c.link)
    if (!p?.props.position) continue
    const a = P(worldOf(p, 'position')), b = P(worldOf(c, 'position'))
    if (!a.behind && !b.behind) parts.push(<line key={`${c.id}:link`} data-parent-line={c.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={p.color} strokeWidth={1} strokeDasharray="3 4" strokeOpacity={0.65} />)
  }
  for (const c of clips) {
    if (c.kind !== 'null' || !isVisibleAt(clips, c, t)) continue
    const sel = selection.includes(c.id)
    if (c.iconWhenSelected && !sel) continue
    const p = P(worldOf(c, 'position'))
    if (p.behind) continue
    parts.push(<g key={c.id} data-null={c.id} transform={`translate(${p.x} ${p.y})`} pointerEvents="all" style={{ cursor: effectiveLocked(clips, c) ? 'default' : 'grab' }}
      onPointerDown={(e) => {
        e.stopPropagation()
        if (e.button !== 0 || effectiveLocked(clips, c)) return
        const s = useEditor.getState()
        if (e.shiftKey) s.toggleSelect(c.id)
        else if (!s.selection.includes(c.id)) s.select(c.id)
        if (!e.shiftKey) pass.down(e)
      }} onPointerMove={pass.move} onPointerUp={pass.up} onPointerCancel={pass.up} onDoubleClick={() => revealClip(c)}>
      <title>{`${c.name}: тяни — позиция`}</title>
      <rect x={-11} y={-11} width={22} height={22} fill="#17171d" fillOpacity={0.75} stroke="#09090d" strokeWidth={4} />
      <rect x={-11} y={-11} width={22} height={22} fill="none" stroke={c.color} strokeWidth={sel ? 2 : 1.5} />
      <path d="M-5 0H5M0-5V5" stroke={c.color} strokeWidth={1.5} />
    </g>)
  }
  if (free) {
    // Рамка кадра и камера, из которой он снят: только показать, за них не тянут
    const fr = frameCorners(view.framePose, project).map(P)
    const eye = P(view.framePose.eye)
    const color = '#e8e8f0'
    if (!fr.some((q) => q.behind)) {
      parts.push(<polygon key="frame" data-frame-rect="" points={fr.map((q) => `${q.x},${q.y}`).join(' ')} fill="rgba(255,255,255,0.03)" stroke={color} strokeWidth={1.25} />)
      if (!eye.behind) for (let i = 0; i < 4; i++) parts.push(<line key={`f${i}`} x1={eye.x} y1={eye.y} x2={fr[i].x} y2={fr[i].y} stroke={color} strokeOpacity={0.35} strokeWidth={1} />)
    }
    if (!eye.behind) {
      parts.push(
        <g key="cam:eye" data-camera-eye="">
          <rect x={eye.x - 10} y={eye.y - 7} width={15} height={14} rx={2.5} fill="#17171d" stroke={color} strokeWidth={1.5} />
          <path d={`M${eye.x + 5} ${eye.y - 3}l6 -3v12l-6 -3Z`} fill="#17171d" stroke={color} strokeWidth={1.5} strokeLinejoin="round" />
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
          <circle key={`${c.id}:target`} data-light-target={c.id} cx={tg.x} cy={tg.y} r={5} fill="#17171d" stroke={c.color} strokeWidth={1.5} pointerEvents="all" style={{ cursor: 'grab' }} onPointerDown={(ev) => grab(ev, c, 'target')} onDoubleClick={() => revealClip(c)}>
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
      <g key={`${c.id}:eye`} data-light={c.id} pointerEvents="all" style={{ cursor: 'grab' }} onPointerDown={(ev) => grab(ev, c, 'position')} onDoubleClick={() => revealClip(c)}>
        <title>{`${c.name}: тяни — позиция`}</title>
        <circle cx={e.x} cy={e.y} r={14} fill="transparent" />
        <circle cx={e.x} cy={e.y} r={6} fill="#fde047" stroke={sel ? '#fff' : 'rgba(0,0,0,0.7)'} strokeWidth={1.5} />
        <path d={rays.join('')} stroke="#fde047" strokeWidth={1.5} strokeLinecap="round" />
      </g>,
    )
  }
  // Значок осей: где что в пространстве. Плюс — шарик с буквой на тонкой линии, минус — бледный кружок без линии,
  // так значок уравновешен в своём круге при любом повороте. Дальнее рисуется раньше и чуть приглушено.
  if (free && guides) {
    const cx = 44
    const cy = height - 48
    const L = 23
    const items = AXIS.flatMap((a) =>
      [1, -1].map((s) => ({ ...a, s, sx: s * v3.dot(a.dir, pose.right), sy: s * v3.dot(a.dir, pose.down), depth: s * v3.dot(a.dir, pose.forward) })),
    ).sort((p, q) => p.s - q.s || q.depth - p.depth)
    // Линии под всеми шариками и сходятся под нейтральной точкой: срезы трёх цветов в центре дают зубчатый угол.
    // Шарик оси, смотрящей на нас или от нас, ложится поверх точки.
    // Минусы под плюсами: ось вдоль взгляда показывает свою букву, а не пустой кружок.
    // Приглушение — непрозрачным смешением с фоном, чтобы линии не просвечивали сквозь шарик.
    const fade = (a: (typeof items)[number]) => 0.3 * Math.max(0, a.depth)
    parts.push(
      <g key="axes" data-axes="" pointerEvents="none" style={{ userSelect: 'none' }}>
        <circle cx={cx} cy={cy} r={35} fill="rgba(14,14,19,0.6)" stroke="rgba(255,255,255,0.06)" />
        {items.map((a) => a.s > 0 && <line key={`l${a.key}`} x1={cx} y1={cy} x2={cx + a.sx * L} y2={cy + a.sy * L} stroke={mixHex(a.color, AXIS_BG, fade(a))} strokeWidth={1.5} strokeLinecap="round" />)}
        <circle cx={cx} cy={cy} r={2.5} fill="#d4d4d8" />
        {items.map((a) => {
          const x = cx + a.sx * L
          const y = cy + a.sy * L
          if (a.s < 0) return <circle key={`-${a.key}`} cx={x} cy={y} r={5} fill={mixHex(a.color, AXIS_BG, 0.75 + fade(a) / 2)} stroke={mixHex(a.color, AXIS_BG, 0.35 + fade(a))} strokeWidth={1} />
          return (
            <g key={a.key}>
              <circle cx={x} cy={y} r={7.5} fill={mixHex(a.color, AXIS_BG, fade(a))} />
              <text x={x} y={y} textAnchor="middle" dominantBaseline="central" fontSize={9} fontWeight={600} fill="#101015">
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
