/// Фокус камеры на холсте: маленький круглый прицел на объекте фокуса. Тянешь на другой объект — фокус там (один шаг отмены),
/// с ⌥ — перевод фокуса с текущего кадра. Пипетка из панели: клик по объекту. Пока тянут — резкое подсвечено на холсте.
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { useEditor } from '../../store/editor'
import { addPull, aimAt, aimUnder, depthUnderPoint, setAim, sightAt } from '../../lib/cameraFocus'
import { holdHistory } from '../../lib/history'
import { renderTime } from '../../lib/timecode'
import type { OverlayView } from '../../lib/layerOverlay'
import type { ClipBox } from '../../lib/project'
import type { FocusAim } from '../../lib/types'

const R = 11
/** Цвет фокуса — как у подсветки резкого и отметок переводов на линейке: прицел не путается с опорной точкой слоя */
const LINE = { stroke: '#7cf2a0', style: { filter: 'drop-shadow(0 0 1.5px rgba(0, 0, 0, 0.85))' } }
const setUi = (patch: Partial<{ open: boolean; pick: boolean; peak: boolean }>) => useEditor.setState(s => ({ focusUi: { ...s.focusUi, ...patch } }))

export function CameraFocusOverlay({ view, k, toProject, boxes, hidden }: { view: OverlayView; k: number; toProject: (e: { clientX: number; clientY: number }) => { x: number; y: number }; boxes: ClipBox[]; hidden: boolean }) {
  const project = useEditor(s => s.project), clips = useEditor(s => s.clips), time = useEditor(s => s.time)
  const ui = useEditor(s => s.focusUi)
  const [drag, setDrag] = useState<{ x: number; y: number; alt: boolean; id: string | null } | null>(null)
  const release = useRef<(() => void) | null>(null)
  const [hover, setHover] = useState<{ x: number; y: number; id: string | null } | null>(null)
  const f = project.focus, fps = project.fps || 30, t = renderTime(time, fps)
  useEffect(() => {
    if (!ui.pick) return
    const key = (e: KeyboardEvent) => { if (e.code === 'Escape') { e.stopImmediatePropagation(); setUi({ pick: false }) } }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [ui.pick])
  useEffect(() => () => { release.current?.() }, [])
  if (hidden || !f.on && !ui.pick) return null
  const aim = aimAt(f, t), object = !!aim.target
  /** Что встанет в фокус в этой точке: объект или глубина под ней. */
  const aimOf = (p: { x: number; y: number }): Partial<FocusAim> | null => {
    if (object) {
      const id = aimUnder(boxes, clips, view.pose, view.project, p.x, p.y)
      return id ? { target: id } : null
    }
    const z = depthUnderPoint(boxes, view.pose, view.project, p.x, p.y)
    return z === null ? null : { distance: Math.round(z), at: [p.x / project.width, p.y / project.height] }
  }
  const outline = (id: string | null) => id ? boxes.filter(b => !b.group && (b.id === id || b.path.includes(id))).map(b => (b.outline ?? b.quad).map(([x, y]) => `${x * k},${y * k}`).join(' ')) : []

  if (ui.pick) {
    const pickAt = (e: PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return
      e.preventDefault(); e.stopPropagation()
      const a = aimOf(toProject(e))
      if (a) setAim(t, a)
      setUi({ pick: false })
    }
    return <div data-camera-sight="" data-focus-picker="" className="absolute inset-0 z-30" style={{ cursor: 'crosshair' }}
      onPointerDown={pickAt} onPointerMove={e => { const p = toProject(e); setHover({ ...p, id: object ? aimUnder(boxes, clips, view.pose, view.project, p.x, p.y) : null }) }} onPointerLeave={() => setHover(null)}>
      <svg className="pointer-events-none absolute inset-0 overflow-visible" width="100%" height="100%">
        {outline(hover?.id ?? null).map((pts, i) => <polygon key={i} points={pts} fill="none" stroke="var(--color-accent)" strokeWidth={1.5} />)}
      </svg>
    </div>
  }

  const at = drag ? { x: drag.x, y: drag.y } : sightAt(project, clips, t, view.pose)
  const x = at.x * k, y = at.y * k
  const start = (e: PointerEvent<SVGGElement>) => {
    if (e.button !== 0) return
    e.preventDefault(); e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    const p = toProject(e)
    setDrag({ ...p, alt: e.altKey, id: aim.target })
    setUi({ peak: true })
  }
  const move = (e: PointerEvent<SVGGElement>) => {
    if (!drag) return
    const p = toProject(e), a = aimOf(p), alt = drag.alt || e.altKey
    setDrag({ ...p, alt, id: a?.target ?? (object ? drag.id : null) })
    if (alt || !a) return
    // Без ⌥ фокус идёт за прицелом сразу: подсветка показывает, что станет резким. Весь жест — один шаг
    release.current ??= holdHistory()
    setAim(t, a)
  }
  const end = (e: PointerEvent<SVGGElement>) => {
    if (!drag) return
    const a = aimOf(toProject(e))
    if ((drag.alt || e.altKey) && a) addPull(t, { ...aim, ...a })
    release.current?.(); release.current = null
    setDrag(null)
    setUi({ peak: false })
  }
  const active = ui.open || !!drag
  const label = drag?.alt ? 'перевод сюда' : null
  return <svg data-camera-sight="" className="pointer-events-none absolute inset-0 overflow-visible" width="100%" height="100%">
    {drag && outline(drag.id).map((pts, i) => <polygon key={i} points={pts} fill="none" stroke="var(--color-accent)" strokeWidth={1.25} />)}
    <g data-focus-sight="" transform={`translate(${x} ${y})`} opacity={active ? 1 : 0.7} pointerEvents="all" style={{ cursor: drag ? 'grabbing' : 'grab' }}
      onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
      <title>Фокус камеры: тяни на другой объект · с ⌥ — перевод фокуса с этого кадра</title>
      <circle r={R + 6} fill="transparent" />
      <circle r={R} fill="none" {...LINE} strokeWidth={1.25} />
      {[[0, -1], [1, 0], [0, 1], [-1, 0]].map(([dx, dy], i) => <line key={i} x1={dx * (R - 4)} y1={dy * (R - 4)} x2={dx * (R + 4)} y2={dy * (R + 4)} {...LINE} strokeWidth={1.25} />)}
      <circle r={1.5} fill="#7cf2a0" />
      {label && <text y={R + 16} textAnchor="middle" className="fill-[#7cf2a0] text-[10px]" style={LINE.style}>{label}</text>}
    </g>
  </svg>
}
