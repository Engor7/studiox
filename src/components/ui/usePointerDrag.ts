/// Один жест: последнее движение за кадр, окончательное значение до закрытия истории, никаких записей после конца.
import { useEffect, useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { holdHistory } from '../../lib/history'

export type DragPoint = Pick<PointerEvent, 'clientX' | 'clientY' | 'shiftKey' | 'metaKey' | 'ctrlKey'>

export function usePointerDrag<T>(options: {
  start: (point: DragPoint) => T | null
  move: (point: DragPoint, initial: T) => void
  end?: (point: DragPoint, initial: T, moved: boolean, cancelled: boolean) => void
  threshold?: number
  /** Палитра ставит значение уже при нажатии, в том же шаге, что дальнейшее движение. */
  immediate?: boolean
}) {
  const latest = useRef(options)
  useLayoutEffect(() => { latest.current = options })
  const active = useRef<{ id: number; element: HTMLElement; initial: T; origin: DragPoint; point: DragPoint; moved: boolean; pending: boolean; closeHistory: () => void } | null>(null)
  const raf = useRef(0)
  const clear = () => { cancelAnimationFrame(raf.current); raf.current = 0 }
  const flush = () => {
    clear()
    const d = active.current
    if (d?.moved && d.pending) {
      d.pending = false
      latest.current.move(d.point, d.initial)
    }
  }
  const update = (point: DragPoint) => {
    const d = active.current
    if (!d) return
    d.pending ||= Object.keys(point).some(key => point[key as keyof DragPoint] !== d.point[key as keyof DragPoint])
    d.point = point
    d.moved ||= Math.max(Math.abs(point.clientX - d.origin.clientX), Math.abs(point.clientY - d.origin.clientY)) >= (latest.current.threshold ?? 2)
  }
  const finish = (cancelled: boolean, point?: DragPoint) => {
    const d = active.current
    if (!d) return
    if (point) update(point)
    flush()
    active.current = null
    if (d.element.hasPointerCapture(d.id)) d.element.releasePointerCapture(d.id)
    try { latest.current.end?.(d.point, d.initial, d.moved, cancelled) } finally { d.closeHistory() }
  }
  useEffect(() => {
    const blur = () => finish(true)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('blur', blur)
      clear()
      const d = active.current
      active.current = null
      d?.closeHistory()
    }
  }, [])
  return {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0 || active.current) return
      const point = pointOf(e), initial = latest.current.start(point)
      if (initial === null) return
      e.preventDefault()
      e.stopPropagation()
      active.current = { id: e.pointerId, element: e.currentTarget, initial, origin: point, point, moved: false, pending: false, closeHistory: holdHistory() }
      e.currentTarget.setPointerCapture(e.pointerId)
      if (latest.current.immediate) {
        active.current.moved = true
        active.current.pending = true
        flush()
      }
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      if (active.current?.id !== e.pointerId) return
      if (e.buttons === 0) { finish(true); return }
      update(pointOf(e))
      if (!raf.current) raf.current = requestAnimationFrame(flush)
    },
    onPointerUp: (e: ReactPointerEvent<HTMLElement>) => {
      if (active.current?.id === e.pointerId) finish(false, pointOf(e))
    },
    onPointerCancel: (e: ReactPointerEvent<HTMLElement>) => { if (active.current?.id === e.pointerId) finish(true) },
    onLostPointerCapture: (e: ReactPointerEvent<HTMLElement>) => { if (active.current?.id === e.pointerId) finish(true) },
  }
}

const pointOf = (e: DragPoint): DragPoint => ({ clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey })
