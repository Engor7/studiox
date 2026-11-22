/// Переводы фокуса камеры — отметки на линейке: точка — начало, полоска — «Переход». Тянуть — сдвинуть (один шаг отмены),
/// клик — перейти к переводу, правый клик — убрать.
import { useRef, type PointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { patchPull, removePull } from '../../lib/cameraFocus'
import { holdHistory } from '../../lib/history'
import { playback } from '../../lib/playback'
import { snapToFrame } from '../../lib/timecode'
import type { MenuItem } from './menus'

export function FocusPulls({ xOf, pps, timeAt, onMenu }: { xOf: (t: number) => number; pps: number; timeAt: (clientX: number) => number; onMenu: (m: { x: number; y: number; items: MenuItem[] }) => void }) {
  const focus = useEditor(s => s.project.focus), fps = useEditor(s => s.project.fps) || 30
  const drag = useRef<{ id: string; dt: number; moved: boolean; release: (() => void) | null; x: number } | null>(null)
  if (!focus.on || !focus.pulls.length) return null
  const down = (e: PointerEvent<HTMLDivElement>, id: string, t: number) => {
    if (e.button !== 0) return
    e.preventDefault(); e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id, dt: timeAt(e.clientX) - t, moved: false, release: null, x: e.clientX }
  }
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || !d.moved && Math.abs(e.clientX - d.x) < 3) return
    d.moved = true
    d.release ??= holdHistory()
    patchPull(d.id, { t: Math.max(0, snapToFrame(timeAt(e.clientX) - d.dt, fps)) })
  }
  const up = (t: number) => {
    const d = drag.current
    drag.current = null
    if (!d) return
    d.release?.()
    if (!d.moved) playback.seek(t)
  }
  return <>
    {focus.pulls.map(p => <div key={p.id} data-focus-mark={p.id} className="absolute bottom-0 z-10 h-[9px] cursor-ew-resize" style={{ left: xOf(p.t) - 4, width: Math.max(8, p.dur * pps + 4) }}
      title={`Перевод фокуса · ${p.dur.toFixed(2)} с · тяни — сдвинуть, правый клик — убрать`}
      onPointerDown={e => down(e, p.id, p.t)} onPointerMove={move} onPointerUp={() => up(p.t)} onPointerCancel={() => up(p.t)}
      onContextMenu={e => { e.preventDefault(); e.stopPropagation(); onMenu({ x: e.clientX, y: e.clientY, items: [{ label: 'Убрать перевод фокуса', onClick: () => removePull(p.id) }] }) }}>
      <span className="absolute top-[4px] left-[4px] h-px bg-[#7cf2a0]/80" style={{ width: Math.max(0, p.dur * pps) }} />
      <span className="absolute top-0 left-0 h-[9px] w-[9px] rounded-full border border-[#7cf2a0] bg-panel" />
    </div>)}
  </>
}
