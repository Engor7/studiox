/// Точки появления/исчезновения — только инструменты страницы, вне рендера кадра.
import { useMemo, useRef } from 'react'
import { useEditor } from '../../store/editor'
import { animationPathGeometry, type AnimPathGeometry } from '../../lib/animationPath'
import { setAnimation } from '../../lib/animationActions'
import { batchHistory } from '../../lib/history'
import { nearestSnap, overlayCandidates } from '../../lib/overlays'
import { effectiveLocked, isVisibleAt } from '../../lib/tree'
import { usePointerDrag } from '../ui/usePointerDrag'
import { OVERLAY_SNAP_SCREEN } from './FrameOverlay'
import { TRAIL_COLOR } from './technicalMarks'
import type { AnimEdge, ClipAnim } from '../../lib/enterExit'

type Point = { x: number; y: number }
interface Gesture { kind: 'origin' | 'bend'; path: AnimPathGeometry; start: Point; targets: { id: string; animation: ClipAnim }[] }
const color = (edge: AnimEdge) => edge === 'enter' ? '#67c59a' : '#ef8787'

export function AnimationPathOverlay({ k, toProject, hidden }: { k: number; toProject: (p: { clientX: number; clientY: number }) => Point; hidden: boolean }) {
  const clips = useEditor(s => s.clips), selection = useEditor(s => s.selection), project = useEditor(s => s.project), time = useEditor(s => s.time)
  const paths = useMemo(() => hidden ? [] : clips.filter(c => selection.includes(c.id) && isVisibleAt(clips, c, time)).flatMap(c =>
    (['enter', 'exit'] as const).flatMap(edge => { const path = animationPathGeometry(clips, c, edge, project); return path ? [path] : [] })), [clips, selection, project, time, hidden])
  // Исчезновение инструмента размонтирует владельца жеста: usePointerDrag закрывает holdHistory,
  // даже если удалённая SVG-цель больше не получает pointerup/lostpointercapture.
  return paths.length ? <AnimationPathHandles paths={paths} k={k} toProject={toProject} /> : null
}

function AnimationPathHandles({ paths, k, toProject }: { paths: AnimPathGeometry[]; k: number; toProject: (p: { clientX: number; clientY: number }) => Point }) {
  const clips = useEditor(s => s.clips), selection = useEditor(s => s.selection)
  const technical = useEditor(s => s.technicalView)
  const pending = useRef<{ kind: Gesture['kind']; path: AnimPathGeometry } | null>(null)
  const targets = (path: AnimPathGeometry) => clips.filter(c => selection.includes(c.id) && c[path.edge]?.origin && !effectiveLocked(clips, c)).map(c => ({ id: c.id, animation: c[path.edge]! }))
  const gesture = usePointerDrag<Gesture>({
    start: p => { const next = pending.current; pending.current = null; return next && targets(next.path).length ? { ...next, start: toProject(p), targets: targets(next.path) } : null },
    move: (p, d) => {
      const q = toProject(p), s = useEditor.getState(), edge = d.path.edge
      if (d.kind === 'origin') {
        let x = d.path.animation.origin!.x + q.x - d.start.x, y = d.path.animation.origin!.y + q.y - d.start.y
        if (s.snapping && !p.metaKey && !p.ctrlKey) {
          const candidates = overlayCandidates(s.project, s.overlay), threshold = OVERLAY_SNAP_SCREEN / k
          candidates.x.push(0, s.project.width / 2, s.project.width); candidates.y.push(0, s.project.height / 2, s.project.height)
          x += nearestSnap([x], candidates.x, threshold)?.delta ?? 0
          y += nearestSnap([y], candidates.y, threshold)?.delta ?? 0
        }
        for (const c of d.targets) setAnimation(c.id, edge, { ...c.animation, origin: { x, y } })
      } else {
        const { normal, animation } = d.path, length2 = normal.x ** 2 + normal.y ** 2
        if (length2 < 1e-12) return
        const bend = Math.max(-1, Math.min(1, (animation.bend ?? 0) + ((q.x - d.start.x) * normal.x + (q.y - d.start.y) * normal.y) / length2))
        for (const c of d.targets) setAnimation(c.id, edge, { ...c.animation, bend })
      }
    },
  })
  const origins = paths.filter((p, i) => paths.findIndex(v => v.edge === p.edge && v.animation.origin!.x === p.animation.origin!.x && v.animation.origin!.y === p.animation.origin!.y) === i)
  const down = (kind: Gesture['kind'], path: AnimPathGeometry) => (e: React.PointerEvent<SVGElement>) => { pending.current = { kind, path }; gesture.onPointerDown(e) }
  return <svg data-animation-paths className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">
    {paths.map(p => <g key={`${p.id}:${p.edge}`} data-animation-path={`${p.id}:${p.edge}`} fill="none" strokeLinecap="round" strokeLinejoin="round">
      <g opacity={technical ? 0.28 : 1}>
        <path d={p.points.map((v,i)=>`${i?'L':'M'}${v.x*k} ${v.y*k}`).join(' ')} stroke="#000" strokeOpacity={0.65} strokeWidth={3} />
        <path d={p.points.map((v,i)=>`${i?'L':'M'}${v.x*k} ${v.y*k}`).join(' ')} stroke={technical ? TRAIL_COLOR : color(p.edge)} strokeWidth={1.2} strokeDasharray={technical ? undefined : '4 5'} />
        {!technical && <path d={p.dots.map(v=>`M${v.x*k} ${v.y*k}h0`).join(' ')} stroke={color(p.edge)} strokeWidth={2.5} />}
      </g>
      <line x1={p.straight.x*k} y1={p.straight.y*k} x2={p.middle.x*k} y2={p.middle.y*k} stroke={color(p.edge)} strokeOpacity={0.45} strokeDasharray="2 3" />
      <circle data-animation-bend={`${p.id}:${p.edge}`} cx={p.middle.x*k} cy={p.middle.y*k} r={4.5} stroke={color(p.edge)} strokeWidth={1.5} fill="#19191d" pointerEvents="all" style={{cursor:'grab'}} {...gesture} onPointerDown={down('bend',p)} onDoubleClick={e=>{e.stopPropagation();batchHistory(()=>{for(const c of targets(p))setAnimation(c.id,p.edge,{...c.animation,bend:0})})}}><title>Изгиб: тяни · двойной клик — выпрямить</title></circle>
    </g>)}
    {origins.map(p => {const x=p.animation.origin!.x*k,y=p.animation.origin!.y*k;return <g key={`${p.id}:${p.edge}`} data-animation-origin={p.edge} pointerEvents="all" style={{cursor:'move'}} {...gesture} onPointerDown={down('origin',p)}>
      <title>{p.edge==='enter'?'Откуда':'Куда'}: тяни точку · ⌘ — без прилипания</title>
      <circle cx={x} cy={y} r={11} fill="transparent" />
      <path d={`M${x-9} ${y}h18M${x} ${y-9}v18`} stroke="#111116" strokeWidth={3.5} />
      <circle cx={x} cy={y} r={6.5} fill="#19191d" stroke="#111116" strokeWidth={4} />
      <path d={`M${x-9} ${y}h18M${x} ${y-9}v18`} stroke={color(p.edge)} strokeWidth={1.3} />
      <circle cx={x} cy={y} r={6.5} fill="none" stroke={color(p.edge)} strokeWidth={1.5} />
    </g>})}
  </svg>
}
