/// Фокус камеры на холсте — только у выделенного слоя «Фокус камеры», как ручки у любого слоя: зелёный прицел на объекте фокуса.
/// Тянешь на другой объект — фокус там (с секундомером — ключ; весь жест — один шаг отмены), с ⌥ — перевод фокуса с этого кадра.
/// Пипетка из панели: клик по объекту. Пока тянут — резкое подсвечено на холсте.
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { aimUnder, depthUnderPoint, focusAt, pullFocus, setFocusTarget } from '../../lib/cameraFocus'
import { holdHistory } from '../../lib/history'
import { numAt } from '../../lib/anim'
import { renderTime } from '../../lib/timecode'
import { isVisibleAt } from '../../lib/tree'
import type { OverlayView } from '../../lib/layerOverlay'
import type { ClipBox } from '../../lib/project'
import type { FocusClip } from '../../lib/types'

const R = 11
const GREEN = '#7cf2a0'
const LINE = { stroke: GREEN, style: { filter: 'drop-shadow(0 0 1.5px rgba(0, 0, 0, 0.85))' } }
const setUi = (patch: Partial<{ pick: boolean; peak: boolean }>) => useEditor.setState(s => ({ focusUi: { ...s.focusUi, ...patch } }))

type Aim = { target: string | null; distance?: number; spot?: [number, number] }

export function CameraFocusOverlay({ view, k, toProject, boxes, hidden }: { view: OverlayView; k: number; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }; boxes: ClipBox[]; hidden: boolean }) {
  const project = useEditor(s => s.project), clips = useEditor(s => s.clips), time = useEditor(s => s.time), selection = useEditor(s => s.selection)
  const pick = useEditor(s => s.focusUi.pick)
  const [drag, setDrag] = useState<{ x: number; y: number; alt: boolean; id: string | null } | null>(null)
  const [hover, setHover] = useState<string | null>(null)
  const release = useRef<(() => void) | null>(null)
  const fps = project.fps || 30, t = renderTime(time, fps)
  const layer = selection.length === 1 ? clips.find((c): c is FocusClip => c.id === selection[0] && c.kind === 'focus') : undefined
  useEffect(() => {
    if (!pick) return
    const key = (e: KeyboardEvent) => { if (e.code === 'Escape') { e.stopImmediatePropagation(); setUi({ pick: false }) } }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [pick])
  useEffect(() => () => { release.current?.(); release.current = null }, [layer?.id])
  useEffect(() => { if (!layer && pick) setUi({ pick: false }) }, [layer, pick])
  if (hidden || !layer || !isVisibleAt(clips, layer, t)) return null
  const now = focusAt(project, clips, layer, t, view.pose), onObject = Math.round(numAt(layer, 'focus.target', t, fps)) > 0
  /** Что встанет в фокус в этой точке: объект под ней; мимо объектов — глубина под ней (или кадр). */
  const aimAt = (p: { x: number; y: number }): Aim | null => {
    const id = aimUnder(boxes, clips, view.pose, view.project, p.x, p.y)
    if (id) return { target: id }
    if (onObject) return null
    const z = depthUnderPoint(boxes, view.pose, view.project, p.x, p.y)
    return z === null ? null : { target: null, distance: z, spot: [p.x / project.width, p.y / project.height] }
  }
  const outline = (id: string | null) => id ? boxes.filter(b => !b.group && (b.id === id || b.path.includes(id))).map(b => (b.outline ?? b.quad).map(([x, y]) => `${x * k},${y * k}`).join(' ')) : []

  if (pick) {
    const pickAt = (e: PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return
      e.preventDefault(); e.stopPropagation()
      const a = aimAt(toProject(e))
      if (a) setFocusTarget(layer.id, a.target, a.distance, a.spot)
      setUi({ pick: false })
    }
    return <div data-camera-sight="" data-focus-picker="" className="pointer-events-auto absolute inset-0 z-30" style={{ cursor: 'crosshair' }}
      onPointerDown={pickAt} onPointerMove={e => { const p = toProject(e); setHover(aimUnder(boxes, clips, view.pose, view.project, p.x, p.y)) }} onPointerLeave={() => setHover(null)}>
      <svg className="pointer-events-none absolute inset-0 overflow-visible" width="100%" height="100%">
        {outline(hover).map((pts, i) => <polygon key={i} points={pts} fill="none" stroke={GREEN} strokeWidth={1.5} />)}
      </svg>
    </div>
  }

  const at = drag ? { x: drag.x, y: drag.y } : now.sight
  const start = (e: PointerEvent<SVGGElement>) => {
    if (e.button !== 0) return
    e.preventDefault(); e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    setDrag({ ...toProject(e), alt: e.altKey, id: now.target })
    setUi({ peak: true })
  }
  const move = (e: PointerEvent<SVGGElement>) => {
    if (!drag) return
    const p = toProject(e), a = aimAt(p), alt = drag.alt || e.altKey
    setDrag({ ...p, alt, id: a ? a.target : drag.id })
    if (alt || !a) return
    // Без ⌥ фокус идёт за прицелом сразу: подсветка показывает, что станет резким. Весь жест — один шаг
    release.current ??= holdHistory()
    setFocusTarget(layer.id, a.target, a.distance, a.spot)
  }
  const end = (e: PointerEvent<SVGGElement>) => {
    if (!drag) return
    const a = aimAt(toProject(e))
    if ((drag.alt || e.altKey) && a) pullFocus(layer.id, a.target, t, undefined, undefined, a.distance)
    release.current?.(); release.current = null
    setDrag(null)
    setUi({ peak: false })
  }
  return <svg data-camera-sight="" className="pointer-events-none absolute inset-0 overflow-visible" width="100%" height="100%">
    {drag && outline(drag.id).map((pts, i) => <polygon key={i} points={pts} fill="none" stroke={GREEN} strokeWidth={1.25} />)}
    <g data-focus-sight="" transform={`translate(${at.x * k} ${at.y * k})`} pointerEvents="all" style={{ cursor: drag ? 'grabbing' : 'grab' }}
      onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
      <title>Фокус камеры: тяни на другой объект · с ⌥ — перевод фокуса с этого кадра</title>
      <circle r={R + 6} fill="transparent" />
      <circle r={R} fill="none" {...LINE} strokeWidth={1.25} />
      {[[0, -1], [1, 0], [0, 1], [-1, 0]].map(([dx, dy], i) => <line key={i} x1={dx * (R - 4)} y1={dy * (R - 4)} x2={dx * (R + 4)} y2={dy * (R + 4)} {...LINE} strokeWidth={1.25} />)}
      <circle r={1.5} fill={GREEN} />
      {drag?.alt && <text y={R + 16} textAnchor="middle" fill={GREEN} className="text-[10px]" style={LINE.style}>перевод сюда</text>}
    </g>
  </svg>
}
