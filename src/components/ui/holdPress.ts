/// Одна кнопка — два действия, как группы инструментов в Photoshop: короткое нажатие — действие, зажатие мышью
/// (или правый клик) — окно с вариантами. Инструменты шапки «Фигура» и «Линия» (2026-12-05).
import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react'

export const HOLD_MS = 350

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
