/// Масштаб таймлайна: сколько пикселей в секунде. null в сторе — «весь ролик в окне».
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

/** Крупно — чтобы были видны отдельные кадры. */
export function zoomFrames() {
  const fps = useEditor.getState().project.fps || 30
  zoomTo(fps * 28)
}
