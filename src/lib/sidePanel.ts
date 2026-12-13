/// Левая панель: вкладки «Эффекты» (применённые к слою и список, откуда их добавляют), «Анимации» (появление и исчезновение слоя)
/// и «Чат» (терминал агентов), её ширина;
/// раскрыт ли в ней список всех эффектов; ширина правой панели (слой или холст); раскладка окна, ширина холста и доля панелей
/// в ней; где инструменты — в шапке или колонкой справа от панели слоя. Всё это запоминается.
import { create } from 'zustand'

export type LeftTab = 'effects' | 'anim' | 'chat'
/** normal — холст между панелями, таймлайн на всю ширину; tall — холст справа от шапки до низа окна, панели и таймлайн слева
 *  (просьба 2026-12-07: для рилсов и предпросмотров) */
export type Layout = 'normal' | 'tall'
/** header — инструменты в шапке; rail — вертикальной колонкой справа от панели слоя (просьба 2026-12-07) */
export type ToolsPlace = 'header' | 'rail'

const TAB_KEY = 'studiox.leftTab'
const WIDTH_KEY = 'studiox.sideWidth'
const LEFT_KEY = 'studiox.fxWidth'
const LIST_KEY = 'studiox.fxListOpen'
const GROUPS_KEY = 'studiox.fxClosedGroups'
const LAYOUT_KEY = 'studiox.layout'
const STAGE_KEY = 'studiox.stageWidth'
const SPLIT_KEY = 'studiox.tallSplit'
const TOOLS_KEY = 'studiox.tools'
export const SIDE_WIDTH = { min: 300, max: 900, def: 360 }
export const LEFT_WIDTH = { min: 260, max: 640, def: 320 }
/** Холст в раскладке tall; без своей ширины — по формату кадра на всю высоту */
export const STAGE_WIDTH = { min: 240, max: 3000 }
/** Доля левой панели в месте обеих панелей при «Холст справа»; по умолчанию поровну */
export const SPLIT = { min: 0.15, max: 0.85, def: 0.5 }
/** Ширина колонки инструментов: кнопки 32 px, между ними 4 px, поля по 6 px */
export const railWidth = (cols: number) => cols * 32 + (cols - 1) * 4 + 12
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

const storedSplit = Number(read(SPLIT_KEY))

export const useSidePanel = create<{
  tab: LeftTab
  width: number
  leftWidth: number
  listOpen: boolean
  closedFxGroups: Set<string>
  layout: Layout
  stageWidth: number | null
  split: number
  tools: ToolsPlace
  /** Колонка инструментов в один или два ряда — сколько поместилось по высоте; не запоминается */
  railCols: 1 | 2
}>(() => ({
  tab: storedTab && TABS.includes(storedTab) ? storedTab : 'effects',
  width: clampTo(SIDE_WIDTH, Number(read(WIDTH_KEY)) || SIDE_WIDTH.def),
  leftWidth: clampTo(LEFT_WIDTH, Number(read(LEFT_KEY)) || LEFT_WIDTH.def),
  listOpen: read(LIST_KEY) === '1',
  closedFxGroups: new Set(read(GROUPS_KEY)?.split('\n').filter(Boolean)),
  layout: read(LAYOUT_KEY) === 'tall' ? 'tall' : 'normal',
  stageWidth: Number(read(STAGE_KEY)) ? clampTo(STAGE_WIDTH, Number(read(STAGE_KEY))) : null,
  split: storedSplit ? clampSplit(storedSplit) : SPLIT.def,
  tools: read(TOOLS_KEY) === 'rail' ? 'rail' : 'header',
  railCols: 1,
}))

function clampSplit(v: number) {
  return Math.max(SPLIT.min, Math.min(SPLIT.max, v))
}

export function setSplit(v: number) {
  const split = clampSplit(v)
  write(SPLIT_KEY, String(split))
  useSidePanel.setState({ split })
}

export function setToolsPlace(tools: ToolsPlace) {
  write(TOOLS_KEY, tools)
  useSidePanel.setState({ tools })
}

export function setLayout(layout: Layout) {
  write(LAYOUT_KEY, layout)
  useSidePanel.setState({ layout })
}

/** null — снова по формату кадра */
export function setStageWidth(w: number | null) {
  const stageWidth = w === null ? null : clampTo(STAGE_WIDTH, w)
  write(STAGE_KEY, stageWidth === null ? '' : String(stageWidth))
  useSidePanel.setState({ stageWidth })
}

export function setLeftTab(tab: LeftTab) {
  write(TAB_KEY, tab)
  useSidePanel.setState({ tab })
}

/** Раздел «Все эффекты» в левой панели: раскрыт ли */
export function setFxListOpen(listOpen: boolean) {
  write(LIST_KEY, listOpen ? '1' : '0')
  useSidePanel.setState({ listOpen })
}

export function setFxGroupsOpen(titles: string[], open: boolean) {
  const closedFxGroups = new Set(useSidePanel.getState().closedFxGroups)
  for (const title of titles) {
    if (open) closedFxGroups.delete(title)
    else closedFxGroups.add(title)
  }
  write(GROUPS_KEY, [...closedFxGroups].join('\n'))
  useSidePanel.setState({ closedFxGroups })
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
