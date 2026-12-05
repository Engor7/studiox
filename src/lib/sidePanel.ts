/// Правая панель: вкладки «Чат» (терминал агентов), «Слой» (настройки выделенного), «Эффекты» (список, откуда их добавляют)
/// и ширина; колонка «Эффекты» слева от холста — применённые к слою, и её ширина. Вкладка и ширины запоминаются.
import { create } from 'zustand'

export type SideTab = 'chat' | 'layer' | 'effects'

const TAB_KEY = 'studiox.sideTab'
const WIDTH_KEY = 'studiox.sideWidth'
const LEFT_KEY = 'studiox.fxWidth'
export const SIDE_WIDTH = { min: 300, max: 900, def: 360 }
export const LEFT_WIDTH = { min: 260, max: 640, def: 320 }
const TABS: SideTab[] = ['chat', 'layer', 'effects']

const read = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value)
  } catch {}
}

const storedTab = read(TAB_KEY) as SideTab | null

const clampTo = (r: { min: number; max: number }, w: number) => Math.round(Math.max(r.min, Math.min(r.max, w)))

export const useSidePanel = create<{ tab: SideTab; width: number; leftWidth: number }>(() => ({
  tab: storedTab && TABS.includes(storedTab) ? storedTab : 'layer',
  width: clampTo(SIDE_WIDTH, Number(read(WIDTH_KEY)) || SIDE_WIDTH.def),
  leftWidth: clampTo(LEFT_WIDTH, Number(read(LEFT_KEY)) || LEFT_WIDTH.def),
}))

export function setSideTab(tab: SideTab) {
  write(TAB_KEY, tab)
  useSidePanel.setState({ tab })
}

export function setSideWidth(w: number) {
  const width = clampTo(SIDE_WIDTH, w)
  write(WIDTH_KEY, String(width))
  useSidePanel.setState({ width })
}

export function setLeftWidth(w: number) {
  const leftWidth = clampTo(LEFT_WIDTH, w)
  write(LEFT_KEY, String(leftWidth))
  useSidePanel.setState({ leftWidth })
}

/** Перетаскивание края панели: dir = 1 — шире вправо, −1 — шире влево */
export function dragWidth(e: { clientX: number; button: number; preventDefault: () => void }, from: number, dir: 1 | -1, set: (w: number) => void) {
  if (e.button !== 0) return
  e.preventDefault()
  const x0 = e.clientX
  const move = (m: PointerEvent) => set(from + dir * (m.clientX - x0))
  const up = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    document.body.style.cursor = ''
  }
  document.body.style.cursor = 'col-resize'
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}
