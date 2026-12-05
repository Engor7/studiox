/// Левая панель: вкладки «Эффекты» (применённые к слою и список, откуда их добавляют), «Анимации» (появление и исчезновение слоя)
/// и «Чат» (терминал агентов), её ширина;
/// раскрыт ли в ней список всех эффектов; ширина правой панели (слой или холст). Всё это запоминается.
import { create } from 'zustand'

export type LeftTab = 'effects' | 'anim' | 'chat'

const TAB_KEY = 'studiox.leftTab'
const WIDTH_KEY = 'studiox.sideWidth'
const LEFT_KEY = 'studiox.fxWidth'
const LIST_KEY = 'studiox.fxListOpen'
export const SIDE_WIDTH = { min: 300, max: 900, def: 360 }
export const LEFT_WIDTH = { min: 260, max: 640, def: 320 }
const TABS: LeftTab[] = ['effects', 'anim', 'chat']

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

const storedTab = read(TAB_KEY) as LeftTab | null

const clampTo = (r: { min: number; max: number }, w: number) => Math.round(Math.max(r.min, Math.min(r.max, w)))

export const useSidePanel = create<{ tab: LeftTab; width: number; leftWidth: number; listOpen: boolean }>(() => ({
  tab: storedTab && TABS.includes(storedTab) ? storedTab : 'effects',
  width: clampTo(SIDE_WIDTH, Number(read(WIDTH_KEY)) || SIDE_WIDTH.def),
  leftWidth: clampTo(LEFT_WIDTH, Number(read(LEFT_KEY)) || LEFT_WIDTH.def),
  listOpen: read(LIST_KEY) === '1',
}))

export function setLeftTab(tab: LeftTab) {
  write(TAB_KEY, tab)
  useSidePanel.setState({ tab })
}

/** Раздел «Все эффекты» в левой панели: раскрыт ли */
export function setFxListOpen(listOpen: boolean) {
  write(LIST_KEY, listOpen ? '1' : '0')
  useSidePanel.setState({ listOpen })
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
