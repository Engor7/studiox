/// Ручки влияния видны только во время настройки папки. В кадр и в экспорт не попадают.
import { selectedClip, useEditor } from '../../store/editor'
import { numAt, vecAt } from '../../lib/anim'
import { writeProp } from '../../lib/keys'
import { sourcePoint } from '../../lib/proximity'
import { useSectionsOpen } from '../../lib/sectionsOpen'
import { useSidePanel } from '../../lib/sidePanel'
import type { GroupClip } from '../../lib/types'
import { renderTime } from '../../lib/timecode'
import { effectiveLocked, isVisibleAt } from '../../lib/tree'
import { usePointerDrag } from '../ui/usePointerDrag'

export function ProximityOverlay({ k }: { k: number }) {
  const g = useEditor(selectedClip)
  const open = useSectionsOpen(s => s.open['Влияние'] !== false)
  const anim = useSidePanel(s => s.tab === 'anim')
  const single = useEditor(s => s.selection.length === 1)
  if (!anim || !open || !single || g?.kind !== 'group' || !g.proximity?.enabled || g.proximity.mode === 'wave') return null
  return <Handles key={g.id} g={g} k={k} />
}

function Handles({ g, k }: { g: GroupClip; k: number }) {
  const clips = useEditor(s => s.clips), project = useEditor(s => s.project)
  const fps = project.fps || 30, t = useEditor(s => renderTime(s.time, fps))
  const id = g.id
  const [x, y] = vecAt(g, 'prox.center', t, fps)
  const r = Math.max(1, numAt(g, 'prox.radius', t, fps))
  const p = g.proximity
  const origin = p && p.mode === 'circle' ? { x, y, depth: 1 } : p && p.track && sourcePoint(clips, p.track, project, t, fps)
  const move = usePointerDrag({
    start: e => ({ x: e.clientX, y: e.clientY, cx: x, cy: y }),
    move: (e, d) => writeProp(id, 'prox.center', [d.cx + (e.clientX - d.x)/k, d.cy + (e.clientY - d.y)/k, 0]),
  })
  const side = origin && origin.x > project.width / 2 ? -1 : 1
  const resize = usePointerDrag({
    start: e => ({ x: e.clientX, r, side }),
    move: (e, d) => writeProp(id, 'prox.radius', Math.max(1, Math.min(20000, d.r + d.side*(e.clientX - d.x)/k))),
  })
  if (!p || !origin || origin.depth <= 0 || !isVisibleAt(clips, g, t) || effectiveLocked(clips, g)) return null
  const cx = origin.x*k, cy = origin.y*k
  return <svg data-prox-overlay className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">
    {p.mode === 'layer' ? <>
      <circle cx={cx} cy={cy} r={r*k} stroke="var(--color-accent)" fill="none" strokeDasharray="5 4" />
      <circle data-prox-radius cx={cx+side*r*k} cy={cy} r={5} stroke="var(--color-accent)" strokeWidth={1.5} fill="white"
        pointerEvents="all" className="cursor-ew-resize" {...resize}><title>Радиус влияния</title></circle>
    </> : <g data-prox-center pointerEvents="all" className="cursor-move" {...move}>
      <title>Тяни центр волны</title>
      <circle cx={cx} cy={cy} r={11} fill="transparent" />
      <circle cx={cx} cy={cy} r={7} stroke="var(--color-accent)" strokeWidth={2} fill="white" />
      <circle cx={cx} cy={cy} r={3} fill="var(--color-accent)" />
    </g>}
  </svg>
}
