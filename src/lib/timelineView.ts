/// Масштаб таймлайна: сколько пикселей в секунде. null в сторе — «весь ролик в окне».
import { create } from 'zustand'
import { useEditor } from '../store/editor'

/** Текущие размеры — их обновляет таймлайн при каждой отрисовке. */
export const view = {
  pps: 60,
  fitPps: 60,
  maxPps: 1440,
  /** Видимая ширина дорожек, px */
  width: 600,
  /** Какая точка времени должна остаться на месте при смене масштаба: t — секунды, x — px от левого края дорожек */
  anchor: null as { t: number; x: number } | null,
}

export function zoomTo(pps: number, anchor?: { t: number; x: number }) {
  view.anchor = anchor ?? null
  const z = Math.min(view.maxPps, pps)
  useEditor.setState({ zoom: z <= view.fitPps * 1.001 ? null : z })
}

/** Крупнее (+1) / мельче (−1) — вокруг плейхеда. */
export const zoomStep = (dir: 1 | -1) => zoomTo(view.pps * (dir > 0 ? 1.6 : 1 / 1.6))

export function zoomFit() {
  view.anchor = null
  useEditor.setState({ zoom: null })
}

const HOVER_KEY = 'studiox.rowHover'

/** Режим подсветки строки под мышью (кнопка у таймлайна рядом с прилипанием): включён ли, запоминается между запусками */
export const useRowHover = create<{ on: boolean }>(() => {
  try {
    return { on: localStorage.getItem(HOVER_KEY) === '1' }
  } catch {
    return { on: false }
  }
})

export function toggleRowHover() {
  const on = !useRowHover.getState().on
  try {
    localStorage.setItem(HOVER_KEY, on ? '1' : '0')
  } catch {}
  useRowHover.setState({ on })
}
