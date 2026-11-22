/// «Где держать» камеры за объектом на холсте: кольцо с прицелом в точке кадра, куда камера ставит трек. Тянешь —
/// точка переезжает, камера пересчитывается сразу; весь жест — один шаг отмены. Рядом точкой — где трек сейчас.
import { useEffect, useRef, type PointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { activeCamera, setCameraOptions } from '../../lib/followCamera'
import { holdHistory } from '../../lib/history'
import { renderTime } from '../../lib/timecode'
import { applyMat4, worldMat4 } from '../../lib/transform'

const COLOR = '#ffd24a'
const SHADOW = { filter: 'drop-shadow(0 0 1.5px rgba(0, 0, 0, 0.9))' }

export function CameraHoldOverlay({ k, toProject, hidden }: { k: number; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }; hidden: boolean }) {
  const clips = useEditor((s) => s.clips)
  const selection = useEditor((s) => s.selection)
  const project = useEditor((s) => s.project)
  const time = useEditor((s) => s.time)
  const release = useRef<(() => void) | null>(null)
  const cam = activeCamera(clips, selection)
  useEffect(() => () => { release.current?.(); release.current = null }, [cam?.id])
  if (hidden || !cam) return null
  const W = project.width, H = project.height
  const [hx, hy] = [cam.camera.hold[0] * W * k, cam.camera.hold[1] * H * k]
  const track = cam.camera.trackId ? clips.find((c) => c.id === cam.camera.trackId) : undefined
  const fps = project.fps || 30
  const now = track ? applyMat4(worldMat4(clips, track, renderTime(time, fps) + 1e-6, fps, project), 0, 0, 0) : null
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
  const move = (e: PointerEvent<SVGElement>) => { if (release.current) setCameraOptions(cam.id, { hold: at(e) }) }
  const end = () => { release.current?.(); release.current = null }
  return <svg data-camera-hold-overlay={cam.id} className="pointer-events-none absolute inset-0 touch-none overflow-visible" width="100%" height="100%">
    {now && <circle data-camera-now="" cx={now[0] * k} cy={now[1] * k} r={2.5} fill={COLOR} opacity={0.85} style={SHADOW} />}
    <g style={SHADOW}>
      <circle cx={hx} cy={hy} r={16} fill="none" stroke={COLOR} strokeWidth={1.5} strokeDasharray="4 3" />
      <path d={`M${hx - 22} ${hy}H${hx - 9}M${hx + 9} ${hy}H${hx + 22}M${hx} ${hy - 22}V${hy - 9}M${hx} ${hy + 9}V${hy + 22}`} stroke={COLOR} strokeWidth={1.5} />
      <text x={hx + 20} y={hy - 18} fill={COLOR} fontSize={10.5} fontWeight={600}>Где держать</text>
      <circle data-camera-hold-handle="" cx={hx} cy={hy} r={16} fill="rgba(0,0,0,0.001)" pointerEvents="all" style={{ cursor: 'move' }}
        onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}>
        <title>Тяни: в эту точку кадра камера ставит трек</title>
      </circle>
    </g>
  </svg>
}
