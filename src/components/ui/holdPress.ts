/// Одна кнопка — два действия, как группы инструментов в Photoshop: короткое нажатие — действие, зажатие мышью
/// (или правый клик) — окно с вариантами. Инструменты шапки «Фигура» и «Линия» (2026-12-05).
import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react'

export const HOLD_MS = 350

/** Левый край окна под кнопкой: от левого края кнопки, а у кнопок справа, где окно не помещается, — по её правому краю. */
export function underButton(r: DOMRect, width: number): number {
  if (r.left + width <= window.innerWidth - 8) return r.left
  return Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8))
}

/** Где открыть окно инструмента высотой до maxH. В шапке — под кнопкой (clearHeader — ниже границы шапки), а если внизу мало места — над ней.
 *  В колонке инструментов (`data-tool-rail`) — сбоку от кнопки на её высоте: справа, а не помещается — слева, к холсту или
 *  от края окна. */
export function toolPopup(el: HTMLElement, width: number, maxH: number, clearHeader = false): { left: number; top: number; height: number; side: 'below' | 'above' | 'beside' } {
  const r = el.getBoundingClientRect()
  if (el.closest('[data-tool-rail]')) {
    const height = Math.min(maxH, window.innerHeight - 16)
    const left = r.right + 6 + width <= window.innerWidth - 8 ? r.right + 6 : Math.max(8, r.left - 6 - width)
    return { left, top: Math.max(8, Math.min(r.top, window.innerHeight - 8 - height)), height, side: 'beside' }
  }
  const bottom = clearHeader ? Math.max(r.bottom, el.closest('header')?.getBoundingClientRect().bottom ?? 0) : r.bottom
  const above = Math.max(0, r.top - 14), below = Math.max(0, window.innerHeight - bottom - 14)
  const down = below >= maxH || below >= above
  const height = Math.min(maxH, down ? below : above)
  return { left: underButton(r, width), top: down ? bottom + 6 : r.top - 6 - height, height, side: down ? 'below' : 'above' }
}

/** Точка открытия меню у кнопки инструмента (для ContextMenu: x, y и правый край на случай, если справа не помещается) */
export function toolMenuAt(el: HTMLElement): { x: number; y: number; right: number } {
  const r = el.getBoundingClientRect()
  return el.closest('[data-tool-rail]') ? { x: r.right + 6, y: r.top, right: r.left - 6 } : { x: r.left, y: r.bottom + 4, right: r.right }
}

export function useHoldPress(press: () => void, hold: () => void) {
  // Окно уже открылось зажатием: отпускание кнопки не должно ещё и выполнить действие
  const st = useRef({ timer: 0, fired: false })
  const stop = () => window.clearTimeout(st.current.timer)
  useEffect(() => stop, [])
  return {
    onPointerDown: (e: PointerEvent) => {
      if (e.button !== 0) return
      st.current.fired = false
      stop()
      st.current.timer = window.setTimeout(() => { st.current.fired = true; hold() }, HOLD_MS)
    },
    onPointerUp: stop,
    onPointerLeave: stop,
    onPointerCancel: stop,
    onClick: () => {
      if (st.current.fired) { st.current.fired = false; return }
      press()
    },
    onContextMenu: (e: MouseEvent) => { e.preventDefault(); hold() },
  }
}
