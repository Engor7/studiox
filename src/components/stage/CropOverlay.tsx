/// Рамку тянем в плоскости слоя. Картинка под ней неподвижна, включая поворот и трансформ папки.
import { useRef, type PointerEvent } from 'react'
import { TbCrop } from '../ui/icons'
import { RotateCcw, X } from 'lucide-react'
import { endCrop, resizeCrop, useLayerCrop, type Crop } from '../../lib/layerCrop'
import { fromStage, toStage, type LayerFrame, type OverlayView } from '../../lib/layerOverlay'
import { cornerCursor, FRAME_STYLE, SquareHandle } from './SquareHandle'

type Point = [number, number]
type Drag = { start: Point; before: Crop; sx: number; sy: number; draw: boolean }
const clamp = (x: number, min = 0, max = 1) => Math.max(min, Math.min(max, x))
const handles = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]]

export function CropOverlay({ frame, view, k, left, top, toProject }: {
  frame: LayerFrame | null
  view: OverlayView
  k: number
  left: number
  top: number
  toProject: (e: PointerEvent) => { x: number; y: number }
}) {
  const { session, draft } = useLayerCrop()
  const drag = useRef<Drag | null>(null)
  if (!session) return null
  const { w, h } = session
  const [t, r, b, l] = draft
  const full = !draft.some(Boolean)
  const point = (e: PointerEvent): Point | null => {
    const q = toProject(e)
    const p = frame && fromStage(frame, view, q.x, q.y)
    return p && [p[0] / w + 0.5, p[1] / h + 0.5]
  }
  const down = (e: PointerEvent<SVGElement>, sx = 0, sy = 0, draw = false) => {
    if (e.button !== 0) return
    const start = point(e)
    if (!start) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { start: draw ? [clamp(start[0]), clamp(start[1])] : start, before: draft, sx, sy, draw }
  }
  const move = (e: PointerEvent) => {
    const d = drag.current
    if (!d) return
    const p = point(e)
    if (!p) return
    const [x, y] = d.start
    const dx = p[0] - x, dy = p[1] - y
    const [t, r, b, l] = d.before
    let crop: Crop
    if (d.draw) {
      const u = clamp(p[0]), v = clamp(p[1])
      if (Math.abs(u - x) < 0.01 || Math.abs(v - y) < 0.01) return
      crop = [Math.min(y, v), 1 - Math.max(x, u), 1 - Math.max(y, v), Math.min(x, u)]
    } else if (d.sx || d.sy) {
      crop = resizeCrop(d.before, d.sx, d.sy, dx, dy)
    } else {
      const mx = clamp(dx, -l, r), my = clamp(dy, -t, b)
      crop = [t + my, r - mx, b - my, l + mx]
    }
    useLayerCrop.setState({ draft: crop })
  }
  const project = (x: number, y: number): Point | null => {
    const p = frame && toStage(frame, view, (x - 0.5) * w, (y - 0.5) * h)
    return p && [left + p[0] * k, top + p[1] * k]
  }
  const rect = (x0: number, y0: number, x1: number, y1: number) => {
    const pts = [project(x0, y0), project(x1, y0), project(x1, y1), project(x0, y1)]
    return pts.every(Boolean) ? 'M' + pts.join('L') + 'Z' : ''
  }
  const outer = rect(0, 0, 1, 1)
  const inner = rect(l, t, 1 - r, 1 - b)
  const at = (u: number, v: number) => project(l + u * (1 - l - r), t + v * (1 - t - b))
  const center = at(0.5, 0.5)
  const grips = handles.map(([sx, sy]) => ({ sx, sy, p: at((sx + 1) / 2, (sy + 1) / 2) }))
  // Не перекрываем ручку панелью, когда верх рамки опускается под неё.
  const toolbarBelow = grips.some(({ p }) => p && p[1] > 18 && p[1] < 74)
  return <div data-layer-crop="" className="absolute inset-0 z-10 touch-none select-none">
    <svg className="absolute inset-0 h-full w-full" onPointerMove={move}
      onLostPointerCapture={() => { drag.current = null }}
      onPointerDown={e => { if (e.target === e.currentTarget && e.button === 0) endCrop(true) }}>
      {outer && inner && center && <>
        <path d={outer + inner} fillRule="evenodd" fill="black" fillOpacity={0.58} className="cursor-crosshair" onPointerDown={e => down(e, 0, 0, true)} />
        <path data-crop-frame="" d={inner} fill="transparent" {...FRAME_STYLE} className={full ? 'cursor-crosshair' : 'cursor-move'}
          onPointerDown={e => down(e, 0, 0, full)}>
          <title>{full ? 'Обведи объект или потяни за край' : 'Тяни рамку или измени её размер за край'}</title>
        </path>
        {[1 / 3, 2 / 3].map(f => <path key={f} d={`M${at(f, 0)}L${at(f, 1)}M${at(0, f)}L${at(1, f)}`} fill="none" stroke="white" strokeOpacity={0.45} pointerEvents="none" />)}
        {grips.map(({ sx, sy, p }) => p && <SquareHandle key={`${sx},${sy}`} data-crop-handle={`${sx},${sy}`} x={p[0]} y={p[1]} size={9}
            style={{ cursor: cornerCursor(...center, ...p) }} onPointerDown={e => down(e, sx, sy)} />)}
      </>}
    </svg>
    <div style={{ [toolbarBelow ? 'bottom' : 'top']: 28 }} className="absolute left-1/2 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-lg bg-panel p-1 text-[12px] text-fg ring-1 ring-line-strong">
      <TbCrop size={18} className="ml-2 text-muted" />
      <span className="px-1">{full ? 'Обведи объект' : 'Кадрирование'}</span>
      <button data-crop-reset="" title="Вернуть всю область слоя" className="rounded p-1.5 hover:bg-hover disabled:opacity-40" disabled={full}
        onClick={() => useLayerCrop.setState({ draft: [0, 0, 0, 0] })}><RotateCcw size={14} /></button>
      <button data-crop-cancel="" title="Отменить (Esc)" className="rounded p-1.5 hover:bg-hover" onClick={() => endCrop(false)}><X size={15} /></button>
      <button data-crop-apply="" title="Применить (Enter)" className="rounded bg-accent px-3 py-1 text-white hover:brightness-110" onClick={() => endCrop(true)}>Готово</button>
    </div>
  </div>
}
