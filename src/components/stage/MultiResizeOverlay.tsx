import { FRAME_STYLE, SquareHandle } from './SquareHandle'
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { holdHistory } from '../../lib/history'
import { scaleLayoutGaps } from '../../lib/layoutActions'
import { writeProp } from '../../lib/keys'
import { nearestSnap, overlayCandidates } from '../../lib/overlays'
import { resizeBounds, resizeCandidates, resizedBounds, resizedValues, resizeItems, resizeTransform, type ResizeItem } from '../../lib/multiResize'
import type { Bounds } from '../../lib/align'
import type { ClipBox } from '../../lib/project'
import { OVERLAY_SNAP_SCREEN } from './FrameOverlay'

const HANDLES = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]]
type Point = { x: number; y: number }
interface Gesture { bounds: Bounds; items: ResizeItem[]; start: Point; sx: number; sy: number; release: () => void; f?: { x: number; y: number } }

export function MultiResizeOverlay({ boxes, k, toProject, pass, flash }: {
  boxes: ClipBox[]; k: number
  toProject: (e: { clientX: number; clientY: number }) => Point
  pass: { down: (e: RPointerEvent<SVGElement>) => void; move: (e: RPointerEvent<Element>) => void; up: (e: RPointerEvent<Element>) => void }
  flash: (p: { x?: number; y?: number } | null) => void
}) {
  const clips = useEditor(s => s.clips), selection = useEditor(s => s.selection), time = useEditor(s => s.time)
  const candidates = resizeCandidates(clips, selection, boxes, time)
  const bounds = resizeBounds(candidates, boxes)
  const gesture = useRef<Gesture | null>(null)
  const readout = useRef<HTMLDivElement>(null)
  const [cursor, setCursor] = useState<Point | null>(null)
  useEffect(() => () => { gesture.current?.release() }, [])
  useLayoutEffect(() => {
    const el = readout.current
    if (!el || !cursor) return
    const origin = el.parentElement!.getBoundingClientRect()
    const win = el.closest('[data-stage-window]')!.getBoundingClientRect()
    // Захваченный указатель может уйти под панели, увеличенный холст — за края окна.
    el.style.left = `${Math.max(win.left - origin.left + 8, Math.min(win.right - origin.left - el.offsetWidth - 8, cursor.x * k + 16))}px`
    el.style.top = `${Math.max(win.top - origin.top + 8, Math.min(win.bottom - origin.top - el.offsetHeight - 8, cursor.y * k + 18))}px`
  }, [cursor, k, bounds])

  const finish = () => {
    const d = gesture.current
    gesture.current = null
    // Отступы раскладки растут вместе с рамкой — в том же шаге отмены
    if (d?.f) scaleLayoutGaps(d.f.x, d.f.y)
    d?.release()
    setCursor(null)
    flash(null)
  }
  const down = (e: RPointerEvent<SVGElement>, sx: number, sy: number) => {
    if (e.button !== 0 || !bounds) return
    e.stopPropagation()
    const s = useEditor.getState()
    const items = resizeItems(s.clips, candidates, boxes, s.time, s.project)
    if (items.length < 2) return
    gesture.current = { bounds, items, start: toProject(e), sx, sy, release: holdHistory() }
    setCursor(toProject(e))
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const move = (e: RPointerEvent<SVGElement>) => {
    const d = gesture.current
    if (!d) return
    const q = toProject(e), s = useEditor.getState()
    const f = resizeTransform(d.bounds, d.sx, d.sy, q.x - d.start.x, q.y - d.start.y, e.shiftKey, e.altKey)
    let snap: { x?: number; y?: number } | null = null
    if (s.snapping && !e.metaKey && !e.ctrlKey && !s.animPreview) {
      const targets = overlayCandidates(s.project, s.overlay)
      targets.x.push(0, s.project.width / 2, s.project.width)
      targets.y.push(0, s.project.height / 2, s.project.height)
      const b = resizedBounds(d.bounds, f), threshold = OVERLAY_SNAP_SCREEN / k
      const xs = d.sx ? e.altKey ? [b.x0, b.x1] : [d.sx > 0 ? b.x1 : b.x0] : []
      const ys = d.sy ? e.altKey ? [b.y0, b.y1] : [d.sy > 0 ? b.y1 : b.y0] : []
      const x = nearestSnap(xs, targets.x, threshold), y = nearestSnap(ys, targets.y, threshold)
      const factor = (axis: 'x' | 'y', target: number, delta: number) => {
        const edge = target - delta, pivot = axis === 'x' ? f.px : f.py
        return f[axis] * (target - pivot) / (edge - pivot || 1e-9)
      }
      if (d.sx && d.sy && !e.shiftKey) {
        const hit = x && (!y || Math.abs(x.delta) <= Math.abs(y.delta)) ? { axis: 'x' as const, ...x } : y && { axis: 'y' as const, ...y }
        if (hit) f.x = f.y = Math.max(1 / Math.max(1, Math.min(d.bounds.x1 - d.bounds.x0, d.bounds.y1 - d.bounds.y0)), factor(hit.axis, hit.target, hit.delta))
      } else {
        if (x) f.x = Math.max(1 / Math.max(1, d.bounds.x1 - d.bounds.x0), factor('x', x.target, x.delta))
        if (y) f.y = Math.max(1 / Math.max(1, d.bounds.y1 - d.bounds.y0), factor('y', y.target, y.delta))
      }
      const after = resizedBounds(d.bounds, f)
      const hitX = x && [after.x0, after.x1].some(v => Math.abs(v - x.target) < 1e-6)
      const hitY = y && [after.y0, after.y1].some(v => Math.abs(v - y.target) < 1e-6)
      if (hitX || hitY) snap = { x: hitX ? x.target : undefined, y: hitY ? y.target : undefined }
    }
    for (const item of d.items) {
      const next = resizedValues(item, f)
      writeProp(item.id, item.path, next.value)
      writeProp(item.id, 'position', next.position)
    }
    d.f = f
    setCursor(q)
    flash(snap)
  }

  if (candidates.length < 2 || !bounds) return null
  const x0 = bounds.x0 * k, y0 = bounds.y0 * k, w = (bounds.x1 - bounds.x0) * k, h = (bounds.y1 - bounds.y0) * k
  return <>
    <svg className="pointer-events-none absolute inset-0 touch-none overflow-visible h-full w-full">
      <rect data-multi-resize-frame x={x0} y={y0} width={w} height={h} fill="transparent" {...FRAME_STYLE}
        pointerEvents="all" className="cursor-move" onPointerDown={pass.down} onPointerMove={pass.move} onPointerUp={pass.up} onPointerCancel={pass.up}>
        <title>Тяни внутри — двигать выделенное · уголки — общий размер · стороны — растянуть</title>
      </rect>
      {HANDLES.map(([sx, sy]) => {
        return <SquareHandle key={`${sx},${sy}`} data-multi-resize-handle={`${sx},${sy}`}
          x={x0 + (sx + 1) * w / 2} y={y0 + (sy + 1) * h / 2} size={sx && sy ? 8 : 7}
          style={{ cursor: !sx ? 'ns-resize' : !sy ? 'ew-resize' : sx === sy ? 'nwse-resize' : 'nesw-resize' }}
          onPointerDown={e => down(e, sx, sy)} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish} onContextMenu={e => e.preventDefault()}>
          <title>{sx && sy ? 'Тяни — размер выделенного · ⇧ — без пропорций · ⌥ — от центра · ⌘ — без прилипания' : 'Тяни — растянуть выделенное · ⌥ — от центра · ⌘ — без прилипания'}</title>
        </SquareHandle>
      })}
    </svg>
    {cursor && <div ref={readout} data-multi-resize-size className="pointer-events-none absolute whitespace-nowrap rounded border border-white/10 bg-panel/95 px-2 py-1 font-mono text-[11px] tabular-nums text-white shadow-lg"
      style={{ left: cursor.x * k + 16, top: cursor.y * k + 18 }}>{Math.round(w / k)} × {Math.round(h / k)} px</div>}
  </>
}
