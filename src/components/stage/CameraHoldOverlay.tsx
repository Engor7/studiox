/// «Где держать» у «Держать в кадре» на холсте: кольцо с прицелом в точке кадра, куда видео ставит точку слежения.
/// Тянешь — место переезжает, видео пересчитывается сразу; весь жест — один шаг отмены. Видно, пока открыт раздел
/// «Трекинг» видео (видео выделено) — кольцо не мешает в остальное время.
import { useEffect, useRef, type PointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { setReframe } from '../../lib/tracking'
import { holdHistory } from '../../lib/history'

const COLOR = '#ffd24a'
const SHADOW = { filter: 'drop-shadow(0 0 1.5px rgba(0, 0, 0, 0.9))' }

export function CameraHoldOverlay({ k, toProject, hidden }: { k: number; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }; hidden: boolean }) {
  const clips = useEditor((s) => s.clips)
  const selection = useEditor((s) => s.selection)
  const project = useEditor((s) => s.project)
  const release = useRef<(() => void) | null>(null)
  const sel = clips.find((c) => c.id === selection[selection.length - 1])
  const video = sel?.kind === 'video' && sel.reframe ? sel : undefined
  useEffect(() => () => { release.current?.(); release.current = null }, [video?.id])
  if (hidden || !video?.reframe) return null
  const W = project.width, H = project.height
  const [hx, hy] = [video.reframe.hold[0] * W * k, video.reframe.hold[1] * H * k]
  const at = (e: PointerEvent): [number, number] => {
    const p = toProject(e)
    return [Math.min(1, Math.max(0, p.x / W)), Math.min(1, Math.max(0, p.y / H))]
  }
  const down = (e: PointerEvent<SVGElement>) => {
    if (e.button !== 0) return
    e.preventDefault(); e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    release.current?.()
    release.current = holdHistory()
  }
  const move = (e: PointerEvent<SVGElement>) => { if (release.current) setReframe(video.id, { hold: at(e) }) }
  const end = () => { release.current?.(); release.current = null }
  return <svg data-camera-hold-overlay={video.id} className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">
    <g style={SHADOW}>
      <circle cx={hx} cy={hy} r={16} fill="none" stroke={COLOR} strokeWidth={1.25} strokeDasharray="4 3" />
      <path d={`M${hx - 22} ${hy}H${hx - 10}M${hx + 10} ${hy}H${hx + 22}M${hx} ${hy - 22}V${hy - 10}M${hx} ${hy + 10}V${hy + 22}`} stroke={COLOR} strokeWidth={1.25} />
      <circle data-camera-hold-handle="" cx={hx} cy={hy} r={16} fill="rgba(0,0,0,0.001)" pointerEvents="all" style={{ cursor: 'move' }}
        onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}>
        <title>Где держать: тяни — сюда в кадре встанет точка</title>
      </circle>
    </g>
  </svg>
}
