/// Таймлайн: колонка названий и свойств слева, линейка и дорожки справа. Отображаемые строки — плоский список
/// (layout.ts): строка объекта, раздел, свойство. Ключи рисуются на canvas (KeyLayer.tsx), попадание считается здесь.
import { GradePanel } from '../props/GradePanel'
import { BehaviorStrip } from '../props/BehaviorButton'
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent as RDragEvent, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { LinkIcon } from '../ui/LayerIcons'
import { IDLE_RUNTIME, LABEL_W_MAX, LABEL_W_MIN, useEditor } from '../../store/editor'
import { playback } from '../../lib/playback'
import { addLibrarySound, SOUND_DRAG, soundDrag } from '../../lib/soundLibrary'
import { formatTime } from '../../lib/media'
import { masks } from '../../lib/masks'
import { clipEnd, hasSound, hasSource, projectDuration, sourceDuration } from '../../lib/project'
import { isPhrase, isSubtitleFolder } from '../../lib/subtitles'
import { openFolder } from '../../lib/subtitleEditor'
import { commitClip, syncClipSubjects } from '../../lib/engine'
import { EPS, fits, moveTracks, neighbors, siblingRows, toNewTrack, trackIndex, tracksOf } from '../../lib/tracks'
import { ancestors, childLimits, effectiveHidden, effectiveLocked, effectiveWindow, growParents, withDescendants } from '../../lib/tree'
import { fixColors, linkTargets, moveIntoGroup, reparentClips, setLink, shiftTrees } from '../../lib/groups'
import { canHaveMatte, canMatte } from '../../lib/matte'
import { setMatte } from '../../lib/maskEdit'
import { canTransform } from '../../lib/transform'
import { formatSpan, formatTC, frameStart, snapToFrame, toFrames } from '../../lib/timecode'
import * as cuts from '../../lib/cuts'
import { useRowHover, view, zoomTo } from '../../lib/timelineView'
import { clearKeySelection, clipPaths, globalFrame, moveKeys, stretchKeys, toggleExpanded } from '../../lib/keys'
import { matchingSelectedKeys } from '../../lib/selection'
import { commitSpeed, edgeFrames, hasSpeed, speedLabel, speedPart, stretchEdge } from '../../lib/speed'
import { applyLadder, ladderHint, ladderLimits, ladderSteps, regularStep, settleLadder, type LadderEdge } from '../../lib/ladder'
import type { Asset, Clip, Subject, SubjectRuntime } from '../../lib/types'
import { cx } from '../ui/controls'
import { ClipBlock, type ClipViz } from './ClipBlock'
import { KeyCanvas, KEY_HIT_PX, clipBands, hitMark, rowCurves, rowMarks, type KeyMark, type KeyPart } from './KeyLayer'
import { PreviewCacheStrip } from './PreviewCacheStrip'
import { GraphEditor } from './GraphEditor'
import { KeyPopover } from './KeyPopover'
import { TimePopover } from './TimePopover'
import { AppliedLabel, PropLabel, SectionLabel, TrackLabel } from './LabelRow'
import { CLIP_PAD, DEPTH_STEP, HBAR_H, ROW_H, RULER_H, T_PAD, activeClip, activeKeyOf, displayRowAt, layoutOf, layoutRows, parseActiveKey, shownClips, type DisplayRow, type RowsLayout } from './layout'
import { ContextMenu, clipMenu, keyMenu, parentMenu, rulerMenu, trackMenu, type MenuItem } from './menus'
import { HScrollbar, PlayheadHead, PlayheadLine } from './parts'
import { RangeBar, Toolbar } from './Toolbar'
import { AudioMeters } from './AudioMeters'
import { useMeters } from '../../lib/meters'
import { useFilmstripOn } from '../../lib/filmstrip'
import { rowOpen } from '../../store/editor'
import { KIND_COLOR } from './kindColors'

/** Курсор-ножницы для лезвия (белые с тёмной обводкой — видны на любом фоне) */
const BLADE_CURSOR = (() => {
  const paths = "<circle cx='6' cy='6' r='3'/><path d='M8.12 8.12 12 12'/><path d='M20 4 8.12 15.88'/><circle cx='6' cy='18' r='3'/><path d='M14.8 14.8 20 20'/>"
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none' stroke-linecap='round' stroke-linejoin='round'><g stroke='black' stroke-width='4'>${paths}</g><g stroke='white' stroke-width='2'>${paths}</g></svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 12 12, crosshair`
})()

type Drag =
  | { kind: 'seek' }
  | { kind: 'range'; anchor: number }
  | { kind: 'mark'; edge: 'a' | 'b' }
  | {
      kind: 'move'
      id: string
      x0: number
      y0: number
      orig: Clip
      moved: boolean
      copyOf?: Clip
      /** Снимок клипов: каждый шаг считается от него */
      base: Clip[]
      /** Что едет: клип или всё выделенное, без содержимого выделенных групп */
      tops: string[]
      /** Клик без движения по одному из выделенных: оставить только его */
      reduce: boolean
    }
  | {
      kind: 'trim'
      edge: 'start' | 'end'
      x0: number
      orig: Clip
      base: Clip[]
      targets: ReadonlySet<string>
      ignore: ReadonlySet<string>
      /** Общий сдвиг края в секундах, в пределах каждого выбранного клипа */
      min: number
      max: number
    }
  /** Край с ⌥ меняет скорость: клип занимает от lo до hi кадров, файл играет тот же кусок */
  | { kind: 'stretch'; edge: 'start' | 'end'; x0: number; orig: Clip; base: Clip[]; ignore: ReadonlySet<string>; lo: number; hi: number }
  /** Лесенка: номер ступени у каждого едущего, шаг в кадрах от снимка base в пределах lo..hi */
  | {
      kind: 'ladder'
      edge: LadderEdge
      x0: number
      base: Clip[]
      index: Map<string, number>
      grab: number
      lo: number
      hi: number
      /** Шаг, если клипы уже стояли ровной лесенкой: подсказка покажет итоговый */
      regular: number | null
      moved: boolean
    }
  /** Рамка по ключам; без движения — обычный клик по пустому месту */
  | { kind: 'band'; cx0: number; cy0: number; x0: number; y0: number; base: ReadonlySet<string>; baseObjects: string[]; startSelection: string[]; moved: boolean }
  /** Перетаскивание выделенных ключей. stretch — с ⌥ за крайний ключ: растягивание относительно другого края */
  | {
      kind: 'keys'
      x0: number
      /** Снимок клипов: каждый шаг считается от него, наезд на чужой ключ окончателен только при отпускании */
      base: Clip[]
      ids: ReadonlySet<string>
      /** Кадр таймлайна и время ключа, за который взялись */
      grabF: number
      grabT: number
      moved: boolean
      stretch: { pivot: number } | null
      /** Клик без движения: сузить выделение до этого ключа или перейти к следующему объекту в той же точке */
      onClick: (() => void) | null
    }

/**
 * Куда ляжет перетаскиваемый клип по вертикали: на дорожку; на новую дорожку над above (null — в самый низ уровня,
 * level — дорожка этого уровня); внутрь группы.
 */
type DropTarget =
  | { kind: 'row'; track: string }
  | { kind: 'new'; above: string | null; level: string | null; line: number }
  | { kind: 'into'; group: string }

/** Перетаскивание строки за название: смена порядка соседних дорожек или в группу. */
interface RowDrag {
  id: string
  ids: string[]
  clipId: string
  reduce: boolean
  base: Clip[]
  target: DropTarget | null
  startY: number
  grab: number
  active: boolean
  pointer: number
  el: HTMLElement
}

const EASE = 'transform 200ms cubic-bezier(0.2, 0.8, 0.2, 1)'

/** Высота панели таймлайна: тянется за верхний край, запоминается между запусками. */
const H_KEY = 'studiox-timeline-h'
const H_DEFAULT = 300
const H_MIN = 140
const STAGE_MIN = 160

function loadHeight() {
  try {
    const v = Number(localStorage.getItem(H_KEY))
    return v >= H_MIN ? v : H_DEFAULT
  } catch {
    return H_DEFAULT
  }
}

function saveHeight(h: number) {
  try {
    localStorage.setItem(H_KEY, String(h))
  } catch {}
}

function useResizableHeight() {
  const [height, setHeight] = useState(loadHeight)
  const boxRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ y0: number; h0: number; max: number; h: number } | null>(null)

  const end = () => {
    const d = drag.current
    if (!d) return
    drag.current = null
    document.body.style.cursor = ''
    saveHeight(d.h)
  }

  const handlers = {
    onPointerDown: (e: RPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return
      e.preventDefault()
      const box = boxRef.current!
      const h0 = box.offsetHeight
      const stageH = (box.previousElementSibling as HTMLElement | null)?.offsetHeight ?? 0
      drag.current = { y0: e.clientY, h0, max: Math.max(H_MIN, h0 + stageH - STAGE_MIN), h: h0 }
      e.currentTarget.setPointerCapture(e.pointerId)
      document.body.style.cursor = 'row-resize'
    },
    onPointerMove: (e: RPointerEvent<HTMLDivElement>) => {
      const d = drag.current
      if (!d) return
      d.h = Math.round(Math.max(H_MIN, Math.min(d.max, d.h0 + d.y0 - e.clientY)))
      setHeight(d.h)
    },
    onPointerUp: end,
    onPointerCancel: end,
    onDoubleClick: () => {
      setHeight(H_DEFAULT)
      saveHeight(H_DEFAULT)
    },
  }
  return { height, boxRef, handlers }
}

/** Состояние выреза слоя: считается ли что-то, всё ли досчитано. */
function cutStatus(subjects: Subject[], runtime: Record<string, SubjectRuntime>) {
  let busy = false
  let pending = false
  for (const s of subjects) {
    const rt = runtime[s.id] ?? IDLE_RUNTIME
    if (rt.phase === 'tracking' || rt.phase === 'refining' || rt.phase === 'queued') busy = true
    if (rt.dirtyFwd !== null || rt.dirtyBwd !== null) pending = true
    const layer = s.kind === 'auto' || s.detail ? 'fine' : 'coarse'
    if (masks.count(s.id, layer) < s.end - s.start + 1) pending = true
  }
  return { busy, pending }
}

/** Вырез у видеослоя: статус для полоски клипа (без новых массивов в селекторах). */
function subjectsStatus(all: Subject[], runtime: Record<string, SubjectRuntime>, clipId: string) {
  const subs = all.filter((s) => s.clipId === clipId)
  return subs.length ? cutStatus(subs, runtime) : null
}

/** Ближайший к want сдвиг клипов tops, при котором ни один не заходит на чужой клип своей строки, в пределах [lo, hi].
 *  Варианты — встать вплотную к краю задетого клипа. На своей строке исходное место (0) свободно всегда; на чужой
 *  (tops с подменённой строкой) свободного места может не быть — тогда null. */
function freeDelta(base: Clip[], tops: Clip[], moved: Set<string>, want: number, lo: number, hi: number): number | null {
  const others = base.filter((x) => !moved.has(x.id) && tops.some((c) => c.track === x.track))
  const hits = (dl: number) => tops.flatMap((c) => others.filter((x) => x.track === c.track && x.start < clipEnd(c) + dl - EPS && clipEnd(x) > c.start + dl + EPS).map((x) => [c, x] as const))
  const hit = hits(want)
  if (!hit.length) return want
  const cands = hit.flatMap(([c, x]) => [x.start - clipEnd(c), clipEnd(x) - c.start, ...others.filter((y) => y.track === c.track).flatMap((y) => [y.start - clipEnd(c), clipEnd(y) - c.start])])
    .filter((v) => v >= lo - EPS && v <= hi + EPS && !hits(v).length)
  if (!hits(0).length) cands.push(0)
  return cands.length ? cands.reduce((best, v) => (Math.abs(v - want) < Math.abs(best - want) ? v : best)) : null
}

/** Ширина кадра на линейке, px, с которой между секундами подписываются номера кадров */
const FRAME_LABEL_PX = 12

/** Шаг подписей и мелких делений линейки. На крупном масштабе — до отдельных кадров. */
function rulerSteps(pps: number, fps: number) {
  const f = 1 / fps
  const whole = (m: number) => Math.abs(m * fps - Math.round(m * fps)) < 1e-6
  const cands = [f, 2 * f, 5 * f, 10 * f, ...(fps % 2 === 0 ? [0.5] : []), 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200]
  const major = cands.find((s) => s * pps >= 72) ?? 1200
  const minor = [f, major / 5, major / 2].find((m) => m >= f - 1e-9 && whole(m) && m * pps >= 7) ?? major
  return { major, minor }
}

/**
 * Значки ключей отображаемой строки. Правило показа: выделенные объекты строки, а если их нет — все.
 * Строка папки показывает только её собственные ключи. У заголовков разделов («Трансформ», «Текст») ключей нет: один ключ
 * не должен быть виден трижды — на строке слоя, разделе и свойстве (просьба 2026-12-09)
 */
function marksOfRow(r: DisplayRow, all: Clip[], selection: string[], keySelection: ReadonlySet<string>, assets: Record<string, Asset>, fps: number, pps: number, filter = true): KeyMark[] {
  if (r.kind === 'section') return []
  const clips = r.kind === 'track' ? r.row.clips : r.clips
  const list = filter ? shownClips(clips, selection) : clips
  const paths = (c: Clip) => (r.kind === 'track' ? clipPaths(c, assets) : r.kind === 'prop' ? [r.path] : r.paths)
  return rowMarks(list, paths, keySelection, fps, pps, (c) => effectiveLocked(all, c), (c) => effectiveHidden(all, c))
}

/**
 * Ширина клипа на строке. Короткий звук не уже 64 px, чтобы читалось имя, но не дальше начала следующего клипа строки:
 * звуки встык при малом масштабе иначе рисовались внахлёст, хотя по времени не пересекаются (жалоба 2026-12-09).
 */
const clipWidth = (c: Clip, next: Clip | undefined, pps: number) => {
  const w = c.duration * pps
  if (c.kind !== 'audio') return Math.max(4, w)
  return Math.max(4, Math.min(Math.max(64, w), next ? (next.start - c.start) * pps : Infinity))
}

/** Центр значков сводки: на нижнем краю клипа, чтобы не закрывать его подпись (как в CapCut и Resolve). */
const trackKeyY = (r: Extract<DisplayRow, { kind: 'track' }>) => r.height - CLIP_PAD - 1

/** Подсвечивает строку `key` в обеих колонках таймлайна (атрибут `data-hover`, вид — в index.css); null — снять подсветку. */
function hoverRow(root: HTMLElement, key: string | null) {
  const prev = root.querySelector('[data-tl-row][data-hover]')?.getAttribute('data-tl-row') ?? null
  if (prev === key) return
  root.querySelectorAll('[data-tl-row][data-hover]').forEach((el) => el.removeAttribute('data-hover'))
  if (key) root.querySelectorAll(`[data-tl-row="${CSS.escape(key)}"]`).forEach((el) => el.setAttribute('data-hover', ''))
}

export function Timeline({ onPickMedia }: { onPickMedia: () => void }) {
  const rowHover = useRowHover((s) => s.on)
  const clips = useEditor((s) => s.clips)
  const assets = useEditor((s) => s.assets)
  const selection = useEditor((s) => s.selection)
  const keySelection = useEditor((s) => s.keySelection)
  const rowView = useEditor((s) => s.rowView)
  const sectionOpen = useEditor((s) => s.sectionOpen)
  const effectRowHeights = useEditor((s) => s.effectRowHeights)
  const labelW = useEditor((s) => s.labelWidth)
  const subjects = useEditor((s) => s.subjects)
  const runtime = useEditor((s) => s.runtime)
  const fps = useEditor((s) => s.project.fps) || 30
  const range = useEditor((s) => s.range)
  const tool = useEditor((s) => s.tool)
  const zoom = useEditor((s) => s.zoom)
  const graphOpen = useEditor((s) => s.graphOpen)
  const metersOpen = useMeters((s) => s.open)
  // Активные объекты раскрытых строк: от плейхеда, но перерисовка — только когда кто-то сменился
  const activeKey = useEditor(activeKeyOf)
  useEditor((s) => s.maskVersion)
  const scrollRef = useRef<HTMLDivElement>(null)
  const areaRef = useRef<HTMLDivElement>(null)
  const labelsRef = useRef<HTMLDivElement>(null)
  const tracksRef = useRef<HTMLDivElement>(null)
  const [clientW, setClientW] = useState(600 + labelW)
  const [clientH, setClientH] = useState(240)
  /** Ширина вертикальной полосы прокрутки (0 — её нет) */
  const [sbW, setSbW] = useState(0)
  const [scrollX, setScrollX] = useState(0)
  const scrollXRef = useRef(0)
  const drag = useRef<Drag | null>(null)
  const [moveViz, setMoveViz] = useState<ClipViz | null>(null)
  const [soundDrop, setSoundDrop] = useState<{ id: string; start: number; duration: number; track?: string; top: number; name: string } | null>(null)
  /** Номера ступеней на клипах — только пока тянем лесенку */
  const [ladderViz, setLadderViz] = useState<Map<string, number> | null>(null)
  const [ladderKeys, setLadderKeys] = useState(false)
  const dropRef = useRef<DropTarget | null>(null)
  const [hover, setHover] = useState<{ t: number; top: number; height: number; all: boolean } | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const [hint, setHint] = useState<{ x: number; y: number; text: string } | null>(null)
  const [band, setBand] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const [popover, setPopover] = useState<{ ids: string[]; x: number; y: number } | null>(null)
  const rowDrag = useRef<RowDrag | null>(null)
  const [floating, setFloating] = useState<{ id: string; y: number }[]>([])
  /** Группа, в которую ляжет перетаскиваемая за название строка */
  const [labelInto, setLabelInto] = useState<string | null>(null)
  const [labelLine, setLabelLine] = useState<number | null>(null)
  const linkDrag = useRef<{ ids: string[]; x0: number; y0: number; x: number; y: number; moved: boolean; target: string | null; menu: boolean } | null>(null)
  const [linkViz, setLinkViz] = useState<{ x0: number; y0: number; x: number; y: number; target: string | null } | null>(null)
  const stableRef = useRef<string[]>([])
  const panel = useResizableHeight()
  const grade = useEditor(s => s.gradeEdit)
  const target = grade ? clips.find(c => selection.includes(c.id) && c.effects.some(e => e.id === grade && e.type === 'colorCorrect')) : null
  useEffect(() => {
    if (grade && !target) useEditor.setState({ gradeEdit: null })
  }, [grade, target])
  const fr = 1 / fps

  // ---------- масштаб ----------
  const viewW = Math.max(100, clientW - labelW)
  const duration = projectDuration(clips)
  const viewDur = Math.max(5, duration * 1.12 + 0.5)
  const fitPps = (viewW - T_PAD) / viewDur
  const maxPps = fps * 48
  const pps = zoom === null ? fitPps : Math.min(maxPps, Math.max(fitPps, zoom))
  view.pps = pps
  view.fitPps = fitPps
  view.maxPps = maxPps
  view.width = viewW
  const zoomed = zoom !== null && pps > fitPps * 1.001
  const contentW = zoomed ? Math.max(viewW, T_PAD + duration * pps + viewW * 0.35) : viewW
  /** Ролик не влезает по ширине — внизу полоса прокрутки */
  const hbar = zoomed && contentW > viewW + 1
  /** Точка времени в дорожках, px */
  const xOf = (t: number) => T_PAD + t * pps
  const frameW = pps * fr
  const showFrame = pps === maxPps

  useEffect(() => {
    const el = scrollRef.current!
    const ro = new ResizeObserver(() => {
      setClientW(el.clientWidth)
      setClientH(el.clientHeight)
      setSbW(el.offsetWidth - el.clientWidth)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // ⌥⌘ над выделенным клипом — курсор лесенки. Клавиши слушаем, только пока выделено несколько
  const multiSelected = selection.length > 1
  useEffect(() => {
    if (!multiSelected) return
    const on = (e: KeyboardEvent) => setLadderKeys(e.altKey && (e.metaKey || e.ctrlKey))
    const off = () => setLadderKeys(false)
    window.addEventListener('keydown', on)
    window.addEventListener('keyup', on)
    window.addEventListener('blur', off)
    return () => {
      window.removeEventListener('keydown', on)
      window.removeEventListener('keyup', on)
      window.removeEventListener('blur', off)
      setLadderKeys(false)
    }
  }, [multiSelected])

  // После перезагрузки — на то же место. Только при появлении: дальше прокруткой управляет пользователь
  useLayoutEffect(() => {
    const sc = scrollRef.current
    const { x, y } = useEditor.getState().timelineScroll
    if (!sc || (!x && !y)) return
    sc.scrollLeft = x
    sc.scrollTop = y
    scrollXRef.current = sc.scrollLeft
    setScrollX(sc.scrollLeft)
  }, [])

  // Смена масштаба: точка под курсором (или плейхед) остаётся на месте
  const prevPps = useRef(pps)
  useLayoutEffect(() => {
    const sc = scrollRef.current
    const old = prevPps.current
    prevPps.current = pps
    if (!sc || Math.abs(old - pps) < 1e-9) return
    let a = view.anchor
    view.anchor = null
    if (!a) {
      const t = useEditor.getState().time
      const x = T_PAD + t * old - scrollXRef.current
      a = x >= 0 && x <= viewW ? { t, x } : { t: (scrollXRef.current + viewW / 2 - T_PAD) / old, x: viewW / 2 }
    }
    sc.scrollLeft = Math.max(0, T_PAD + a.t * pps - a.x)
    scrollXRef.current = sc.scrollLeft
    setScrollX(sc.scrollLeft)
  }, [pps, viewW])

  // ⌘ / Ctrl + колесо (и щипок на трекпаде) — масштаб вокруг курсора
  useEffect(() => {
    const sc = scrollRef.current!
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const area = areaRef.current!.getBoundingClientRect()
      const x = e.clientX - area.left
      const d = Math.max(-60, Math.min(60, e.deltaY))
      zoomTo(view.pps * Math.exp(-d * 0.012), { t: (x - T_PAD) / view.pps, x: x - sc.scrollLeft })
    }
    sc.addEventListener('wheel', onWheel, { passive: false })
    return () => sc.removeEventListener('wheel', onWheel)
  }, [])

  // ---------- строки ----------
  const rows = tracksOf(clips).reverse()
  const n = rows.length
  const film = useFilmstripOn((s) => s.on)
  const L: RowsLayout = layoutRows(rows, { assets, rowView, sectionOpen, effectRowHeights, selection, fps, active: parseActiveKey(activeKey), film })

  // Координаты нужны уже после раскрытия всех папок. Линейка и нижняя полоса перекрывают часть строк.
  const reveal = useEditor((s) => s.timelineReveal)
  useLayoutEffect(() => {
    if (!reveal) return
    useEditor.setState({ timelineReveal: null })
    const sc = scrollRef.current
    const c = trackIndex(clips).byId.get(reveal)
    const row = c && L.blocks.get(c.track)
    if (!sc || !c || !row) return
    const h = sc.clientHeight - RULER_H - (hbar ? HBAR_H : 0)
    const w = sc.clientWidth - labelW
    let top = sc.scrollTop, left = sc.scrollLeft
    if (row.top < top || row.top + row.main > top + h) top = row.top + (row.main - h) / 2
    const start = xOf(c.start), end = xOf(clipEnd(c))
    if (end - start > w) {
      // У длинного клипа важен кадр под плейхедом. Команда может показать и слой вне текущего кадра.
      const x = Math.max(start, Math.min(end, xOf(useEditor.getState().time)))
      if (x < left + T_PAD || x > left + w - T_PAD) left = x - w / 2
    } else if (start < left || end > left + w) {
      left = (start + end - w) / 2
    }
    sc.scrollTo({ top, left, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  }, [reveal])

  // Открытая папка: её содержимое под ней лежит на общей подложке во время папки, в колонке названий — линия дерева
  // от стрелки папки вниз (просьба 2026-12-08: видно, что папка объединяет). У строки — подложка ближайшей папки
  const folders = L.display.flatMap((r) => {
    if (r.kind !== 'track' || !r.row.children.length || !rowOpen(rowView[r.track])) return []
    const b = L.blocks.get(r.track)!
    const spans = r.row.clips.filter((c) => c.kind === 'group' && !c.compound).map((c) => [c.start, clipEnd(c)] as const)
    // С первой строки содержимого: свойства самой папки (Трансформ и др.) остаются над подложкой
    const first = L.display.find((x) => x.kind === 'track' && x.depth === r.depth + 1 && x.top >= b.top + b.main && x.top < b.top + b.height)
    return first ? [{ key: r.key, depth: r.depth, top: first.top, bottom: b.top + b.height, spans }] : []
  }).filter((f) => f.bottom > f.top)
  const folderOf = new Map<string, (typeof folders)[number]>()
  for (const f of folders) for (const r of L.display) if (r.top >= f.top && r.top < f.bottom) folderOf.set(r.key, f)
  // Порядок в DOM не меняется при перестановке строк: сдвиг идёт через transform и плавно
  {
    const keys = new Set(L.display.map((r) => r.key))
    const stable = stableRef.current.filter((k) => keys.has(k))
    for (const r of L.display) if (!stable.includes(r.key)) stable.push(r.key)
    stableRef.current = stable
  }
  const byKey = new Map(L.display.map((r) => [r.key, r]))
  const ordered = stableRef.current.map((k) => byKey.get(k)!).filter(Boolean)
  // Отрезок I/O: на дорожках выделенных слоёв или на всех
  const rangeTracks = range && selection.length ? [...new Set(selection.map((id) => clips.find((c) => c.id === id)?.track).filter((t): t is string => !!t))] : null

  const timeAt = (clientX: number) => Math.max(0, (clientX - areaRef.current!.getBoundingClientRect().left - T_PAD) / pps)
  const q = (t: number) => snapToFrame(t, fps)

  /** Прилипание к плейхеду, краям клипов, отметкам и нулю. self — что не считается: то, что сейчас едет. */
  const snapT = (t: number, self: string | ReadonlySet<string> | null, withRange = true) => {
    const s = useEditor.getState()
    if (!s.snapping) return t
    const cands = [0, frameStart(s.time, fps)]
    const skip = (id: string) => (typeof self === 'string' ? id === self : !!self?.has(id))
    for (const c of s.clips) if (!skip(c.id)) cands.push(c.start, clipEnd(c))
    if (withRange && s.range) cands.push(s.range.a, s.range.b)
    let best = t
    let bd = 8 / pps
    for (const c of cands) {
      const d = Math.abs(c - t)
      if (d < bd) {
        bd = d
        best = c
      }
    }
    return best
  }

  const capture = (e: RPointerEvent) => {
    e.stopPropagation()
    areaRef.current?.setPointerCapture(e.pointerId)
  }

  const soundTarget = (e: RDragEvent) => {
    const entry = soundDrag.entry, area = areaRef.current, tracks = tracksRef.current
    if (!entry || !area) return null
    const s = useEditor.getState(), raw = timeAt(e.clientX)
    const keys = s.clips.flatMap((c) => Object.values(c.props).flatMap((p) => p.keys.map((k) => globalFrame(c, k.f, fps) / fps)))
    const candidates = [0, frameStart(s.time, fps), ...s.clips.flatMap((c) => [c.start, clipEnd(c)]), ...keys, ...(s.range ? [s.range.a, s.range.b] : [])]
    let snapped = raw, distance = 8 / pps
    if (s.snapping) for (const key of candidates) for (const edge of [0, entry.dur]) {
      const delta = key - raw - edge
      if (Math.abs(delta) < distance) { snapped = raw + delta; distance = Math.abs(delta) }
    }
    const start = Math.max(0, q(snapped))
    const row = tracks ? displayRowAt(L, e.clientY - tracks.getBoundingClientRect().top) : null
    const preferred = row && trackIndex(s.clips).rows.get(row.track)
    const free = [...trackIndex(s.clips).roots].reverse().filter((r) => r.clips.every((c) => c.kind === 'audio' && !c.locked) && fits(s.clips, r.id, start, start + entry.dur))
    const target = free.find((r) => r.id === preferred?.id) ?? free[0]
    return { id: entry.id, start, duration: entry.dur, track: target?.id, top: target ? (L.blocks.get(target.id)?.top ?? 0) : L.total, name: entry.name }
  }
  const onSoundOver = (e: RDragEvent) => {
    if (!e.dataTransfer.types.includes(SOUND_DRAG)) return
    e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'
    setSoundDrop(soundTarget(e))
  }
  const onSoundDrop = (e: RDragEvent) => {
    if (!e.dataTransfer.types.includes(SOUND_DRAG)) return
    e.preventDefault(); e.stopPropagation()
    const target = soundTarget(e)
    setSoundDrop(null)
    if (target) void addLibrarySound(target.id, target.start, target.track)
  }
  useEffect(() => {
    const clear = () => setSoundDrop(null)
    window.addEventListener('dragend', clear)
    return () => window.removeEventListener('dragend', clear)
  }, [])

  const seekAt = (clientX: number) => playback.seek(frameStart(timeAt(clientX), fps) + 1e-4)

  const beginSeek = (e: RPointerEvent) => {
    if (e.button !== 0) return
    capture(e)
    playback.pause()
    if (e.shiftKey) {
      // Shift + протянуть по линейке — отметить отрезок
      const a = frameStart(timeAt(e.clientX), fps)
      drag.current = { kind: 'range', anchor: a }
      cuts.setRange(a, a + fr)
      return
    }
    drag.current = { kind: 'seek' }
    seekAt(e.clientX)
  }

  /** Если тянем к краю — прокручиваем. NaN — по этой оси не прокручивать. */
  const autoScroll = (clientX: number, clientY: number) => {
    const sc = scrollRef.current
    if (!sc) return
    const r = sc.getBoundingClientRect()
    if (clientY < r.top + RULER_H + 12) sc.scrollTop -= 10
    else if (clientY > r.bottom - 14) sc.scrollTop += 10
    if (clientX < r.left + labelW + 20) sc.scrollLeft -= 14
    else if (clientX > r.right - 20) sc.scrollLeft += 14
  }

  const updateLink = () => {
    const d = linkDrag.current
    if (!d?.moved) return
    const s = useEditor.getState()
    const sc = scrollRef.current!.getBoundingClientRect()
    const r = labelsRef.current!.getBoundingClientRect()
    const over = d.x >= sc.left && d.x <= sc.right && d.y >= sc.top + RULER_H && d.y <= sc.bottom
      ? displayRowAt(layoutOf(s).L, d.y - r.top) : null
    const hit = document.elementFromPoint(d.x, d.y)?.closest('[data-clip]')?.getAttribute('data-clip')
    const c = over?.kind === 'track' ? over.row.clips.find((c) => c.id === hit) ?? activeClip(over.row.clips, s.selection, s.time) : undefined
    // На слой «Маска» палочка ставит маску по слою, на остальные — родителя движения
    const ok = c && (c.kind === 'mask' ? d.ids.some((id) => { const x = s.clips.find((y) => y.id === id); return !!x && canMatte(s.clips, x, c.track) }) : linkTargets(s.clips, d.ids).some((p) => p.id === c.id))
    d.target = ok ? c.id : null
    setLinkViz({ x0: d.x0, y0: d.y0, x: d.x, y: d.y, target: d.target })
  }
  const onLinkDown = (e: RPointerEvent, c: Clip, menu = true) => {
    const s = useEditor.getState()
    if (e.button !== 0 || !(canTransform(c) || canHaveMatte(c)) || effectiveLocked(s.clips, c)) return
    e.preventDefault()
    e.stopPropagation()
    setMenu(null)
    setPopover(null)
    if (!menu) {
      if (!s.selection.includes(c.id)) s.select(c.id)
      clearKeySelection()
    }
    const ids = s.selection.includes(c.id) ? s.selection.filter((id) => s.clips.some((x) => x.id === id && (canTransform(x) || canHaveMatte(x)) && !effectiveLocked(s.clips, x))) : [c.id]
    e.currentTarget.setPointerCapture(e.pointerId)
    linkDrag.current = { ids, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, moved: false, target: null, menu }
  }
  const onLinkMove = (e: RPointerEvent) => {
    const d = linkDrag.current
    if (!d) return
    e.stopPropagation()
    d.x = e.clientX
    d.y = e.clientY
    d.moved ||= Math.hypot(d.x - d.x0, d.y - d.y0) > 3
    updateLink()
  }
  const onLinkUp = (e?: RPointerEvent) => {
    const d = linkDrag.current
    linkDrag.current = null
    setLinkViz(null)
    if (!d || e?.type === 'pointercancel') return
    if (!d.moved && d.menu) setMenu({ x: d.x, y: d.y, items: parentMenu(d.ids) })
    else if (d.target) {
      const s = useEditor.getState()
      const t = s.clips.find((c) => c.id === d.target)
      if (t?.kind === 'mask') setMatte(d.ids, t.track)
      else setLink(d.ids, d.target)
    }
  }
  useEffect(() => {
    if (!linkViz) return
    let raf = 0
    const tick = () => {
      const d = linkDrag.current, sc = scrollRef.current
      if (!d || !sc) return
      const top = sc.scrollTop
      autoScroll(NaN, d.y)
      if (sc.scrollTop !== top) updateLink()
      raf = requestAnimationFrame(tick)
    }
    const cancel = () => { linkDrag.current = null; setLinkViz(null) }
    const escape = (e: KeyboardEvent) => { if (e.code === 'Escape') { e.preventDefault(); cancel() } }
    window.addEventListener('keydown', escape)
    window.addEventListener('blur', cancel)
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('keydown', escape)
      window.removeEventListener('blur', cancel)
    }
  }, [linkViz !== null])

  // ---------- ключи: попадание, выделение, перетаскивание ----------

  /** Значок под курсором на текущей раскладке. На строке объекта — только в полосе значков. */
  const hitKey = (clientX: number, clientY: number): { row: DisplayRow; mark: KeyMark; part: KeyPart } | null => {
    const r = tracksRef.current?.getBoundingClientRect()
    if (!r) return null
    const s = useEditor.getState()
    const y = clientY - r.top
    const { L: lay } = layoutOf(s)
    const row = displayRowAt(lay, y)
    if (!row) return null
    if (row.kind === 'track' && Math.abs(y - row.top - trackKeyY(row)) > KEY_HIT_PX + 1) return null
    const marks = marksOfRow(row, s.clips, s.selection, s.keySelection, s.assets, fps, pps)
    const mark = hitMark(marks, clientX - r.left)
    if (!mark) return null
    const part = mark.parts.find((p) => !p.locked)
    return part ? { row, mark, part } : null
  }

  const onTracksDownCapture = (e: RPointerEvent) => {
    if (e.button !== 0 || tool === 'blade') return
    const hit = hitKey(e.clientX, e.clientY)
    if (!hit) return
    capture(e)
    setMenu(null)
    setPopover(null)
    const s = useEditor.getState()
    const { part, mark, row } = hit
    let ids = s.keySelection
    let onClick: (() => void) | null = null
    if (e.shiftKey) {
      // Shift — добавить к выделению или убрать из него; объект выделяется вместе с ключом
      const next = new Set(ids)
      if (part.allSelected) for (const id of part.ids) next.delete(id)
      else for (const id of part.ids) next.add(id)
      ids = next
      useEditor.setState({ keySelection: next, selection: s.selection.includes(part.clipId) ? s.selection : [...s.selection, part.clipId] })
    } else if (part.allSelected) {
      // Уже выделен: можно тащить всю группу ключей; просто клик — сузить выделение или перейти к следующему объекту в этой точке
      if (!s.selection.includes(part.clipId)) useEditor.setState({ selection: [part.clipId] })
      onClick = () => {
        const st = useEditor.getState()
        const all = marksOfRow(row, st.clips, st.selection, st.keySelection, st.assets, fps, pps, false)
        const same = hitMark(all, mark.x)
        const parts = same?.parts.filter((p) => !p.locked) ?? [part]
        const i = parts.findIndex((p) => p.clipId === part.clipId)
        const nxt = parts.length > 1 && st.keySelection.size === part.ids.length ? parts[(i + 1) % parts.length] : part
        useEditor.setState({ keySelection: new Set(nxt.ids), selection: st.selection.includes(nxt.clipId) ? st.selection : [nxt.clipId] })
      }
    } else {
      ids = new Set(part.ids)
      useEditor.setState({ keySelection: ids, selection: s.selection.includes(part.clipId) && s.selection.length > 1 ? s.selection : [part.clipId] })
    }
    if (!ids.size) return
    const base = s.clips
    ids = matchingSelectedKeys(base, ids, useEditor.getState().selection, fps)
    const grabF = Math.round(mark.t * fps)
    let stretch: { pivot: number } | null = null
    if (e.altKey) {
      // ⌥ за крайний ключ группы — растянуть её по времени
      let lo = Infinity
      let hi = -Infinity
      for (const c of base) {
        for (const path in c.props) {
          for (const k of c.props[path].keys) {
            if (!ids.has(k.id)) continue
            const g = globalFrame(c, k.f, fps)
            lo = Math.min(lo, g)
            hi = Math.max(hi, g)
          }
        }
      }
      if (hi > lo && (grabF === lo || grabF === hi)) stretch = { pivot: grabF === hi ? lo : hi }
    }
    drag.current = { kind: 'keys', x0: e.clientX, base, ids, grabF, grabT: mark.t, moved: false, stretch, onClick }
  }

  const onKeysMove = (d: Extract<Drag, { kind: 'keys' }>, e: RPointerEvent) => {
    const dx = e.clientX - d.x0
    if (!d.moved && Math.abs(dx) < 3) return
    d.moved = true
    const s = useEditor.getState()
    let t = d.grabT + dx / pps
    // Прилипание к плейхеду; к кадрам — всегда
    if (s.snapping && Math.abs(t - frameStart(s.time, fps)) * pps < 8) t = frameStart(s.time, fps)
    const target = Math.round(t * fps)
    if (d.stretch) {
      const out = stretchKeys(d.base, d.ids, d.stretch.pivot, d.grabF, target, fps)
      useEditor.setState({ clips: out, keySelection: d.ids })
      setHint({ x: e.clientX, y: e.clientY, text: `${formatTC(target / fps, fps)}   растянуть` })
    } else {
      const { clips: out, delta } = moveKeys(d.base, d.ids, target - d.grabF, fps)
      useEditor.setState({ clips: out, keySelection: d.ids })
      setHint({ x: e.clientX, y: e.clientY, text: `${formatTC((d.grabF + delta) / fps, fps)}${delta ? `   ${delta > 0 ? '+' : '−'}${Math.abs(delta)} к` : ''}` })
    }
    autoScroll(e.clientX, NaN)
  }

  /** Пустое место на дорожках: тянешь — рамка по ключам, клик — снять выделение и перейти к этому месту. */
  const onEmptyDown = (e: RPointerEvent) => {
    setMenu(null)
    if (e.button !== 0) return
    if (tool === 'blade') {
      useEditor.getState().select(null)
      beginSeek(e)
      return
    }
    capture(e)
    const r = tracksRef.current!.getBoundingClientRect()
    const s = useEditor.getState()
    drag.current = {
      kind: 'band',
      cx0: e.clientX,
      cy0: e.clientY,
      x0: e.clientX - r.left,
      y0: e.clientY - r.top,
      base: e.shiftKey ? s.keySelection : new Set(),
      baseObjects: e.shiftKey ? s.selection : [],
      startSelection: s.selection,
      moved: false,
    }
  }

  const onBandMove = (d: Extract<Drag, { kind: 'band' }>, e: RPointerEvent) => {
    if (!d.moved && Math.hypot(e.clientX - d.cx0, e.clientY - d.cy0) < 3) return
    d.moved = true
    const r = tracksRef.current!.getBoundingClientRect()
    const x1 = e.clientX - r.left
    const y1 = e.clientY - r.top
    setBand({ x0: d.x0, y0: d.y0, x1, y1 })
    const a = Math.min(d.x0, x1)
    const b = Math.max(d.x0, x1)
    const top = Math.min(d.y0, y1)
    const bottom = Math.max(d.y0, y1)
    const s = useEditor.getState()
    const { L: lay } = layoutOf(s)
    const next = new Set(d.base)
    const objects = new Set(d.baseObjects)
    let keysHit = false
    for (const row of lay.display) {
      if (row.top + row.height < top || row.top > bottom) continue
      if (row.kind === 'track') {
        // Клипы строки, задетые рамкой: выделятся, если рамка не задела ни одного ключа
        const cTop = row.top + CLIP_PAD
        const cBottom = row.top + row.height - CLIP_PAD
        if (bottom >= cTop && top <= cBottom) {
          for (const c of row.row.clips) {
            if (effectiveLocked(s.clips, c)) continue
            if (xOf(clipEnd(c)) >= a && xOf(c.start) <= b) objects.add(c.id)
          }
        }
        const y = row.top + trackKeyY(row)
        if (y < top || y > bottom) continue
      }
      for (const m of marksOfRow(row, s.clips, s.selection, s.keySelection, s.assets, fps, pps)) {
        if (m.x < a || m.x > b) continue
        // Рамка берёт все ключи в точке; выделение объектов не меняет
        for (const p of m.parts) {
          if (p.locked) continue
          keysHit = true
          for (const id of p.ids) next.add(id)
        }
      }
    }
    // Рамка по ключам выделяет ключи, рамка по клипам без ключей — сами объекты
    if (keysHit || d.base.size) useEditor.setState({ keySelection: next, selection: d.startSelection })
    else useEditor.setState({ selection: [...objects], keySelection: next })
    autoScroll(e.clientX, e.clientY)
  }

  const onTracksDoubleClick = (e: RMouseEvent) => {
    const hit = hitKey(e.clientX, e.clientY)
    if (hit) {
      e.stopPropagation()
      setPopover({ ids: hit.part.ids, x: e.clientX, y: e.clientY })
      return
    }
    // Захват при нажатии на блок направляет dblclick на дорожки, поэтому ищем папку по координатам.
    const r = tracksRef.current!.getBoundingClientRect()
    const row = displayRowAt(layoutOf(useEditor.getState()).L, e.clientY - r.top)
    const t = timeAt(e.clientX)
    // Фраза субтитров: двойной клик открывает текст всей папки
    const phrase = row?.kind === 'track' ? row.row.clips.find((c) => isPhrase(c) && t >= c.start && t < clipEnd(c)) : undefined
    if (phrase?.parent && isSubtitleFolder(useEditor.getState().clips.find((c) => c.id === phrase.parent))) return openFolder(phrase.parent)
    if (row?.kind === 'track' && row.row.clips.some((c) => c.kind === 'group' && t >= c.start && t < clipEnd(c))) toggleExpanded(row.track)
  }

  const onTracksMenuCapture = (e: RMouseEvent) => {
    if (linkDrag.current) { e.preventDefault(); e.stopPropagation(); return }
    const hit = hitKey(e.clientX, e.clientY)
    if (!hit) return
    e.preventDefault()
    e.stopPropagation()
    const s = useEditor.getState()
    if (!hit.part.selected) useEditor.setState({ keySelection: new Set(hit.part.ids), selection: [hit.part.clipId] })
    else if (!s.selection.includes(hit.part.clipId)) useEditor.setState({ selection: [hit.part.clipId] })
    setMenu({ x: e.clientX, y: e.clientY, items: keyMenu() })
  }

  // ---------- перетаскивание клипа ----------

  /** Группа на строке в момент t, в которую можно положить клип c. */
  const groupAt = (track: string, t: number, ids: string[]) => {
    const all = useEditor.getState().clips
    const list = trackIndex(all).rows.get(track)?.clips ?? []
    return list.find((g) => g.kind === 'group' && t >= g.start - EPS && t < clipEnd(g) - EPS && !effectiveLocked(all, g) && !ids.includes(g.id) && !ancestors(all, g).some((x) => ids.includes(x.id)))
  }

  /** Куда ляжет клип по вертикали (null — остаётся на своей дорожке). Фокусы камеры на своём уровне двигаются только по времени: их строка всегда сверху. */
  const dropTarget = (clientX: number, clientY: number, c: Clip, ids: string[]): DropTarget | null => {
    const t = anyDropTarget(clientX, clientY, c, ids)
    if (!t || t.kind === 'into') return t
    const all = useEditor.getState().clips, idx = trackIndex(all)
    if (!ids.every((id) => idx.byId.get(id)?.kind === 'focus')) return t
    const level = t.kind === 'row' ? t.track : t.level
    return (level ? idx.rows.get(level)?.parent ?? null : null) === (idx.rows.get(c.track)?.parent ?? null) ? null : t
  }

  const anyDropTarget = (clientX: number, clientY: number, c: Clip, ids: string[]): DropTarget | null => {
    const r = tracksRef.current!.getBoundingClientRect()
    const s = useEditor.getState()
    const { L: lay } = layoutOf(s)
    const y = clientY - r.top
    const roots = trackIndex(s.clips).roots
    if (y < 0) return { kind: 'new', above: roots[roots.length - 1]?.id ?? null, level: roots[0]?.id ?? null, line: 0 }
    if (y >= lay.total) return { kind: 'new', above: null, level: roots[0]?.id ?? null, line: lay.total }
    const dr = displayRowAt(lay, y)
    if (!dr) return null
    const below = (track: string): DropTarget => {
      const sibs = siblingRows(s.clips, track)
      const i = sibs.findIndex((x) => x.id === track)
      const b = lay.blocks.get(track)
      return { kind: 'new', above: i > 0 ? sibs[i - 1].id : null, level: track, line: b ? b.top + b.height : lay.total }
    }
    // Строки свойств считаются низом блока
    if (dr.kind !== 'track') return below(dr.track)
    if (dr.track === c.track) return null
    const frac = (y - dr.top) / dr.height
    if (frac < 0.25) return { kind: 'new', above: dr.track, level: dr.track, line: dr.top }
    if (frac > 0.75) return below(dr.track)
    const g = groupAt(dr.track, timeAt(clientX), ids)
    if (g) return { kind: 'into', group: g.id }
    return { kind: 'row', track: dr.track }
  }

  /** Группа-родитель на уровне строки level: та часть, что ближе всего к клипу по времени. null — верхний уровень. */
  const parentOfLevel = (level: string | null, c: Clip) => {
    const all = useEditor.getState().clips
    const idx = trackIndex(all)
    const up = level ? idx.rows.get(level)?.parent : null
    if (!up) return null
    const parts = idx.rows.get(up)?.clips ?? []
    let best: Clip | null = null
    let bd = Infinity
    for (const g of parts) {
      const d = Math.max(0, g.start - clipEnd(c), c.start - clipEnd(g))
      if (d < bd) {
        bd = d
        best = g
      }
    }
    return best?.id ?? null
  }

  /** Строка track примет переносимые клипы, если хватит места: фокус камеры и другие слои строку не делят. */
  const rowAccepts = (track: string, moving: Clip[], set: Set<string>) => {
    const others = trackIndex(useEditor.getState().clips).rows.get(track)?.clips.filter((c) => !set.has(c.id)) ?? []
    return moving.every((c) => !others.length || others.every((x) => x.kind === 'focus') === (c.kind === 'focus'))
  }

  /** Итог перетаскивания по вертикали: что подсветить и что сделать при отпускании. */
  const resolveDrop = (ids: string[], target: DropTarget | null) => {
    const all = useEditor.getState().clips
    const set = new Set(ids)
    const moving = all.filter((c) => set.has(c.id))
    const none = { apply: null as (() => void) | null, row: null as string | null, line: null as number | null, overlap: false, into: null as string | null }
    if (!moving.length) return none
    const overlap = moving.some((c) => !fits(all, c.track, c.start, clipEnd(c), set))
    const { L: lay } = layoutOf(useEditor.getState())
    const invalid = (parent: string | null) => {
      const p = all.find((c) => c.id === parent)
      return p && (effectiveLocked(all, p) || set.has(p.id) || ancestors(all, p).some((c) => set.has(c.id)))
    }
    const newHere = (above: string | null, level: string | null, line: number) => {
      if (moving.some((c) => invalid(parentOfLevel(level, c)))) return none
      return { ...none, apply: () => void reparentClips(ids, (c) => parentOfLevel(level, c), { above }), line, overlap }
    }
    if (!target) {
      if (!overlap) return none
      // При движении только по времени расходятся лишь строки с наездом, одним изменением.
      const apply = () => {
        let next = all
        for (const track of new Set(moving.map((c) => c.track))) {
          const own = moving.filter((c) => c.track === track)
          if (own.some((c) => !fits(all, track, c.start, clipEnd(c), set))) next = toNewTrack(next, own.map((c) => c.id)).clips
        }
        useEditor.setState({ clips: fixColors(next, ids) })
      }
      return { ...none, apply, overlap }
    }
    if (target.kind === 'into') {
      if (invalid(target.group)) return none
      return { ...none, apply: () => void moveIntoGroup(ids, target.group), into: target.group, overlap }
    }
    if (target.kind === 'row') {
      // Фокус камеры и другие слои строку не делят: такой перенос — на новую строку над целью
      const others = trackIndex(all).rows.get(target.track)?.clips.filter((c) => !set.has(c.id)) ?? []
      const sameKind = (c: Clip) => !others.length || others.every((x) => x.kind === 'focus') === (c.kind === 'focus')
      const free = moving.every((c, i) => sameKind(c) && fits(all, target.track, c.start, clipEnd(c), set) && moving.slice(0, i).every((x) => x.start >= clipEnd(c) - EPS || clipEnd(x) <= c.start + EPS))
      if (free) {
        if (moving.some((c) => invalid(parentOfLevel(target.track, c)))) return none
        return { ...none, apply: () => void reparentClips(ids, (c) => parentOfLevel(target.track, c), { track: target.track }), row: target.track, overlap }
      }
      const b = lay.blocks.get(target.track)
      return newHere(target.track, target.track, b?.top ?? 0)
    }
    const c = moving[0]
    const sibs = target.level ? siblingRows(all, target.level) : trackIndex(all).roots
    const lone = moving.length === 1 && sibs.find((r) => r.id === c.track)?.clips.length === 1
    const iOwn = sibs.findIndex((r) => r.id === c.track)
    const iAbove = target.above ? sibs.findIndex((r) => r.id === target.above) : -1
    if (lone && iOwn >= 0 && (iAbove === iOwn || iAbove === iOwn - 1)) return { ...none, overlap }
    return newHere(target.above, target.level, target.line)
  }

  /** ⌥⌘ и потянуть один из нескольких выделенных — лесенка. false — жест не тот, дальше обычное поведение. */
  const beginLadder = (e: RPointerEvent, c: Clip, edge: LadderEdge) => {
    if (!e.altKey || !(e.metaKey || e.ctrlKey)) return false
    const s = useEditor.getState()
    if (s.selection.length < 2 || !s.selection.includes(c.id)) return false
    const set = new Set(s.selection)
    // Порядок выделения и есть порядок лесенки. Замок стоит и номера не получает, содержимое выделенной папки едет с ней
    const order = s.selection.filter((id) => {
      const x = s.clips.find((k) => k.id === id)
      return x && !effectiveLocked(s.clips, x) && !ancestors(s.clips, x).some((a) => set.has(a.id))
    })
    const grabbed = order.includes(c.id) ? c.id : ancestors(s.clips, c).find((a) => order.includes(a.id))?.id
    if (!grabbed || order.length < 2) return false
    const { index, grab } = ladderSteps(order, grabbed)
    clearKeySelection()
    capture(e)
    const { lo, hi } = ladderLimits(s.clips, index, edge, s.assets, fps)
    drag.current = { kind: 'ladder', edge, x0: e.clientX, base: s.clips, index, grab, lo, hi, regular: regularStep(s.clips, index, edge, fps), moved: false }
    return true
  }

  const onClipDown = (e: RPointerEvent, c: Clip) => {
    if (e.button !== 0) return
    e.stopPropagation()
    setMenu(null)
    const s = useEditor.getState()
    if (s.tool === 'blade') {
      cuts.splitAt(bladeTime(e.clientX), c.id, e.shiftKey)
      return
    }
    // Раньше ⌥: иначе это стало бы копией
    if (beginLadder(e, c, 'body')) return
    if (!e.altKey && (e.metaKey || e.ctrlKey)) { onLinkDown(e, c, false); return }
    if (e.shiftKey && !e.altKey) {
      // Shift + клик — добавить к выделению или убрать из него
      useEditor.getState().toggleSelect(c.id)
      clearKeySelection()
      if (!useEditor.getState().selection.includes(c.id)) return
    }
    let orig: Clip = c
    let copyOf: Clip | undefined
    if (e.altKey) {
      // ⌥ + перетащить — копия
      const copy = cuts.duplicateForDrag(c.id)
      const cc = copy ? useEditor.getState().clips.find((x) => x.id === copy) : undefined
      if (cc) {
        orig = cc
        copyOf = c
      }
    }
    const was = useEditor.getState().selection
    const multi = was.includes(orig.id) && was.length > 1
    // Клик по самому клипу — работа с клипом: Del дальше удаляет его, а не ключи
    if (!multi && !e.shiftKey) useEditor.getState().select(orig.id)
    clearKeySelection()
    capture(e)
    const st = useEditor.getState()
    const sel = st.selection.includes(orig.id) ? st.selection : [orig.id]
    const set = new Set(sel)
    const tops = sel.filter((id) => {
      const x = st.clips.find((k) => k.id === id)
      return x && !effectiveLocked(st.clips, x) && !ancestors(st.clips, x).some((a) => set.has(a.id))
    })
    drag.current = { kind: 'move', id: orig.id, x0: e.clientX, y0: e.clientY, orig, moved: false, copyOf, base: st.clips, tops, reduce: multi && !e.shiftKey && !copyOf }
  }

  const onTrimDown = (e: RPointerEvent, c: Clip, edge: 'start' | 'end') => {
    if (e.button !== 0 || useEditor.getState().tool === 'blade') return
    e.stopPropagation()
    setMenu(null)
    // Раньше выделения: иначе оно схлопнется до одного клипа
    if (beginLadder(e, c, edge)) return
    const s = useEditor.getState()
    if (effectiveLocked(s.clips, c)) return
    if (!s.selection.includes(c.id)) s.select(c.id)
    clearKeySelection()
    if (e.altKey && hasSpeed(s.clips, c)) {
      const [lo, hi] = edgeFrames(s.clips, c, edge, fps)
      capture(e)
      drag.current = { kind: 'stretch', edge, x0: e.clientX, orig: c, base: s.clips, ignore: new Set(withDescendants(s.clips, c).map((x) => x.id)), lo, hi }
      return
    }
    const selection = new Set(useEditor.getState().selection)
    const targets = new Set(s.clips.filter(x => selection.has(x.id) && !effectiveLocked(s.clips, x)).map(x => x.id))
    const ignore = new Set<string>()
    let min = -Infinity
    let max = Infinity
    for (const x of s.clips) {
      if (!targets.has(x.id)) continue
      ignore.add(x.id)
      for (const p of ancestors(s.clips, x)) ignore.add(p.id)
      const { prev, next } = neighbors(s.clips, x)
      const lim = childLimits(s.clips, x, targets)
      // Один сдвиг на всех: даже соседние выделенные клипы не могут наехать друг на друга.
      if (edge === 'start') {
        min = Math.max(min, lim.min - x.start, (prev ? clipEnd(prev) : 0) - x.start)
        if (hasSource(x)) min = Math.max(min, -x.srcIn / x.speed)
        max = Math.min(max, x.duration - fr)
      } else {
        min = Math.max(min, fr - x.duration)
        max = Math.min(max, lim.max - clipEnd(x), (next ? next.start : Infinity) - clipEnd(x))
        if (hasSource(x)) {
          const d = sourceDuration(s.assets[x.assetId])
          if (d !== null) max = Math.min(max, (d - x.srcIn) / x.speed - x.duration)
        }
      }
    }
    // Граница исходника бывает между кадрами проекта: общий сдвиг остаётся в целых кадрах.
    min = Math.min(0, Math.ceil(min * fps - 1e-6) / fps)
    max = Math.max(0, Math.floor(max * fps + 1e-6) / fps)
    capture(e)
    drag.current = { kind: 'trim', edge, x0: e.clientX, orig: c, base: s.clips, targets, ignore, min, max }
  }

  const bladeTime = (clientX: number) => Math.max(0, q(snapT(timeAt(clientX), null)))

  const onMove = (e: RPointerEvent) => {
    if (linkDrag.current) { onLinkMove(e); return }
    const d = drag.current
    if (!d) {
      if (useEditor.getState().tool === 'blade' && tracksRef.current) {
        const r = tracksRef.current.getBoundingClientRect()
        const row = displayRowAt(L, e.clientY - r.top)
        setHover({ t: bladeTime(e.clientX), top: row?.top ?? 0, height: row?.kind === 'track' ? row.height : 0, all: e.shiftKey })
      } else if (tracksRef.current) {
        // Подсказка над значком — чей это ключ; у совпавших — весь список
        const hit = hitKey(e.clientX, e.clientY)
        tracksRef.current.title = hit ? `${formatTC(hit.mark.t, fps)}\n${hit.mark.parts.map((p) => p.name).join('\n')}` : ''
      }
      return
    }
    const s = useEditor.getState()
    const tip = (text: string) => setHint({ x: e.clientX, y: e.clientY, text })
    switch (d.kind) {
      case 'seek':
        seekAt(e.clientX)
        return
      case 'band':
        onBandMove(d, e)
        return
      case 'keys':
        onKeysMove(d, e)
        return
      case 'range': {
        const t = frameStart(timeAt(e.clientX), fps)
        const a = Math.min(d.anchor, t)
        const b = Math.max(d.anchor, t) + fr
        cuts.setRange(a, b)
        tip(`${formatTC(a, fps)} – ${formatTC(b - fr, fps)} · ${formatSpan(b - a, fps)}`)
        return
      }
      case 'mark': {
        const r = s.range
        if (!r) return
        const t = q(snapT(timeAt(e.clientX), null, false))
        if (d.edge === 'a') cuts.setRange(Math.min(t, r.b - fr), r.b)
        else cuts.setRange(r.a, Math.max(t, r.a + fr))
        const nr = useEditor.getState().range!
        tip(`${formatTC(nr.a, fps)} – ${formatTC(nr.b - fr, fps)} · ${formatSpan(nr.b - nr.a, fps)}`)
        return
      }
      case 'move': {
        const dx = e.clientX - d.x0
        const dy = e.clientY - d.y0
        if (!d.moved && Math.abs(dx) < 3 && Math.abs(dy) < 3) return
        d.moved = true
        const o = d.orig
        const movedSet = new Set(d.tops.flatMap((id) => {
          const c = d.base.find((x) => x.id === id)
          return c ? withDescendants(d.base, c).map((x) => x.id) : []
        }))
        let start = o.start
        if (!e.shiftKey) {
          // Shift — только по вертикали (время не меняется)
          start = Math.max(0, o.start + dx / pps)
          const a = snapT(start, movedSet)
          const b = snapT(start + o.duration, movedSet) - o.duration
          start = Math.max(0, q(Math.abs(a - start) <= Math.abs(b - start) ? a : b))
        }
        // Сдвиг общий; ни один объект не уходит за начало ролика и за предел своей группы
        let delta = start - o.start
        let lo = -Infinity, hi = Infinity
        const tops = d.tops.map((id) => d.base.find((x) => x.id === id)).filter((c): c is Clip => !!c)
        for (const c of tops) {
          const lim = childLimits(d.base, c)
          lo = Math.max(lo, lim.min - c.start, -c.start)
          hi = Math.min(hi, lim.max - clipEnd(c))
        }
        delta = Math.min(hi, Math.max(lo, delta))
        // Клипы одной строки не заходят друг на друга (просьба 2026-12-08): пока клип тянут по своей строке, он упирается
        // в соседа, а протянутый за середину соседа встаёт на свободное место за ним. Фокус камеры — и при переносе на
        // другую строку уровня: два фокуса внахлёст не бывают, работал бы только один.
        const aim = dropTarget(e.clientX, e.clientY, o, d.tops)
        delta = freeDelta(d.base, tops.filter((c) => !aim || c.kind === 'focus'), movedSet, delta, lo, hi) ?? delta
        // Над чужой строкой — так же (просьба 2026-12-09: клип ложился поверх её клипа, а после отпускания уезжал на
        // новую строку): упирается в её клипы и встаёт в ближайшее свободное место. Нет места — останется новая строка.
        if (aim?.kind === 'row' && rowAccepts(aim.track, tops, movedSet)) {
          const there = freeDelta(d.base, tops.map((c) => ({ ...c, track: aim.track }) as Clip), movedSet, delta, lo, hi)
          if (there !== null) delta = there
        }
        let next = shiftTrees(d.base, d.tops, delta)
        for (const id of d.tops) next = growParents(next, id, fps)
        useEditor.setState({ clips: next })
        const cur = next.find((c) => c.id === o.id)
        if (!cur) return
        const target = dropTarget(e.clientX, e.clientY, cur, d.tops)
        dropRef.current = target
        const res = resolveDrop(d.tops, target)
        setMoveViz({ id: o.id, ids: [...movedSet], dy: target ? dy : 0, row: res.row, line: res.line, overlap: res.overlap && !target, into: res.into })
        const df = toFrames(delta, fps)
        tip(`${formatTC(o.start + delta, fps)}${df ? `   ${df > 0 ? '+' : '−'}${Math.abs(df)} к` : ''}${res.line !== null ? '   → новая дорожка' : res.into ? '   → в папку' : ''}`)
        autoScroll(e.clientX, e.clientY)
        return
      }
      case 'ladder': {
        const dx = e.clientX - d.x0
        if (!d.moved && Math.abs(dx) < 3) return
        d.moved = true
        // Шаг в целых кадрах, прилипания нет: оно сломало бы ровность
        const want = Math.round(((dx / pps) * fps) / d.grab)
        const f = Math.min(d.hi, Math.max(d.lo, want))
        useEditor.setState({ clips: applyLadder(d.base, d.index, d.edge, f, fps) })
        if (d.edge !== 'body') for (const id of d.index.keys()) if (d.base.find((x) => x.id === id)?.kind === 'video') syncClipSubjects(id)
        setLadderViz(d.index)
        tip(ladderHint(d.regular === null ? f : d.regular + f, d.index.size, fps, f !== want))
        autoScroll(e.clientX, NaN)
        return
      }
      case 'stretch': {
        const o = d.orig, start = d.edge === 'start', at = start ? o.start : clipEnd(o)
        const to = q(snapT(at + (e.clientX - d.x0) / pps, d.ignore))
        const frames = Math.min(d.hi, Math.max(d.lo, toFrames(start ? clipEnd(o) - to : to - o.start, fps)))
        const next = stretchEdge(d.base, o.id, { side: d.edge, frames }, s.project)
        commitSpeed(s.clips, next)
        const now = next.find((c) => c.id === o.id)!
        tip(`${speedLabel(speedPart(next, now)!.speed)} · ${formatSpan(now.duration, fps)}`)
        autoScroll(e.clientX, NaN)
        return
      }
      case 'trim': {
        const o = d.orig
        const dt = (e.clientX - d.x0) / pps
        const at = d.edge === 'start' ? o.start : clipEnd(o)
        const clamp = (delta: number) => Math.min(d.max, Math.max(d.min, delta))
        const delta = clamp(q(snapT(at + clamp(dt), d.ignore) - at))
        // Каждый шаг от исходного снимка: при возврате мыши папки тоже возвращают прежние края.
        let next = delta ? d.base.map((c) => {
          if (!d.targets.has(c.id)) return c
          if (d.edge === 'end') return { ...c, duration: c.duration + delta } as Clip
          // Шкала ключей сдвигается вместе с началом: ключи остаются на тех же кадрах ролика.
          return { ...c, start: c.start + delta, duration: c.duration - delta, animIn: c.animIn + Math.round(delta * fps), ...(hasSource(c) ? { srcIn: c.srcIn + delta * c.speed } : {}) } as Clip
        }) : d.base
        for (const id of d.targets) next = growParents(next, id, fps, d.targets)
        useEditor.setState({ clips: next })
        for (const c of next) if (d.targets.has(c.id) && c.kind === 'video') syncClipSubjects(c.id)
        const start = d.edge === 'start'
        tip(`${start ? 'начало' : 'конец'} ${formatTC(at + delta - (start ? 0 : fr), fps)} · ${formatSpan(o.duration + (start ? -delta : delta), fps)}${d.targets.size > 1 ? ` · ${d.targets.size} сл.` : ''}`)
        autoScroll(e.clientX, NaN)
        return
      }
    }
  }

  const onUp = (e: RPointerEvent) => {
    if (linkDrag.current) { onLinkUp(e); return }
    const d = drag.current
    drag.current = null
    setHint(null)
    if (!d) return
    if (d.kind === 'band') {
      setBand(null)
      if (!d.moved) {
        // Просто клик по пустому месту. С Shift выделение ключей сохраняется
        if (!e.shiftKey) {
          useEditor.setState({ keySelection: new Set(), selection: [] })
          playback.pause()
          seekAt(e.clientX)
        }
      }
      return
    }
    if (d.kind === 'keys') {
      if (!d.moved) d.onClick?.()
      return
    }
    if (d.kind === 'ladder') {
      setLadderViz(null)
      if (!d.moved) return
      useEditor.setState((s) => ({ clips: settleLadder(s.clips, d.index) }))
      const all = useEditor.getState().clips
      for (const id of d.index.keys()) {
        const c = all.find((x) => x.id === id)
        if (c) for (const x of withDescendants(all, c)) if (x.kind === 'video') commitClip(x.id)
      }
      return
    }
    if (d.kind === 'move') {
      setMoveViz(null)
      if (!d.moved && d.reduce) useEditor.getState().select(d.id)
      if (d.moved) {
        resolveDrop(d.tops, dropRef.current).apply?.()
      }
      dropRef.current = null
      if (d.copyOf) cuts.settleDragCopy(d.id, d.copyOf)
      for (const id of d.tops) {
        const c = useEditor.getState().clips.find((x) => x.id === id)
        if (c) for (const x of withDescendants(useEditor.getState().clips, c)) if (x.kind === 'video') commitClip(x.id)
      }
    }
    if (d.kind === 'trim') for (const c of d.base) if (d.targets.has(c.id) && c.kind === 'video') commitClip(c.id)
    if (d.kind === 'stretch') for (const c of withDescendants(d.base, d.orig)) if (c.kind === 'video') commitClip(c.id)
  }

  // ---------- перетаскивание дорожки за название ----------
  const onLabelDown = (e: RPointerEvent<HTMLDivElement>, track: string, show: Clip) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button,input')) return
    setMenu(null)
    const s = useEditor.getState()
    if (effectiveLocked(s.clips, show)) return
    if (!e.altKey && (e.metaKey || e.ctrlKey)) { onLinkDown(e, show, false); return }
    if (e.shiftKey) {
      s.toggleSelect(show.id)
      clearKeySelection()
      return
    }
    const multi = s.selection.includes(show.id) && s.selection.length > 1
    if (!multi) s.select(show.id)
    clearKeySelection()
    useEditor.setState({ graphFocus: null })
    const now = useEditor.getState()
    const idx = trackIndex(now.clips)
    if (idx.rows.get(track)?.clips.some((c) => effectiveLocked(now.clips, c))) return
    const tracks = new Set(now.clips.filter((c) => now.selection.includes(c.id)).map((c) => c.track))
    const ids = [...tracks].filter((id) => {
      const row = idx.rows.get(id)
      if (!row || row.clips.some((c) => effectiveLocked(now.clips, c))) return false
      let up = row.parent
      while (up) {
        if (tracks.has(up)) return false
        up = idx.rows.get(up)?.parent ?? null
      }
      return true
    })
    if (!ids.length) return
    const r = labelsRef.current!.getBoundingClientRect()
    const anchor = ids.includes(track) ? track : ids[0]
    const top = L.blocks.get(anchor)?.top ?? 0
    // Захват — после начала жеста, иначе двойной клик не дойдёт до названия.
    rowDrag.current = { id: anchor, ids: [anchor, ...ids.filter((id) => id !== anchor)], clipId: show.id, reduce: multi, base: now.clips, target: null, startY: e.clientY, grab: e.clientY - r.top - top, active: false, pointer: e.pointerId, el: e.currentTarget }
  }

  const onLabelMove = (e: RPointerEvent<HTMLDivElement>) => {
    if (linkDrag.current) { onLinkMove(e); return }
    const d = rowDrag.current
    if (!d) return
    if (!d.active && Math.abs(e.clientY - d.startY) < 3) return
    if (!d.active) d.el.setPointerCapture(d.pointer)
    d.active = true
    const r = labelsRef.current!.getBoundingClientRect()
    const s = useEditor.getState()
    const { L: lay } = layoutOf(s)
    const { L: baseLay } = layoutOf({ ...s, clips: d.base })
    const idx = trackIndex(d.base)
    const moving = d.ids.flatMap((id) => idx.rows.get(id)?.clips ?? [])
    const allowed = (g: Clip) => g.kind === 'group' && !effectiveLocked(s.clips, g) && !moving.some((m) => m.id === g.id || ancestors(s.clips, g).some((a) => a.id === m.id))
    const py = e.clientY - r.top
    const over = displayRowAt(lay, py)
    const frac = over ? (py - over.top) / over.height : 0
    const g = over?.kind === 'track' && frac > 0.25 && frac < 0.75 ? over.row.clips.find(allowed) : undefined
    setLabelInto(g?.id ?? null)
    d.target = g ? { kind: 'into', group: g.id } : null
    // За название строки только переставляются и уходят в папку или на другой уровень. На чужую строку клипы
    // кладут за блок: иначе слои при перестановке проваливались бы в строки, мимо которых их несут
    if (!g && over?.kind === 'track' && !d.ids.includes(over.track) && over.row.parent !== idx.rows.get(d.id)?.parent) {
      const sibs = siblingRows(s.clips, over.track)
      const i = sibs.findIndex((r) => r.id === over.track)
      const b = lay.blocks.get(over.track)!
      const below = frac > 0.5
      const target: DropTarget = { kind: 'new', above: below ? sibs[i - 1]?.id ?? null : over.track, level: over.track, line: below ? b.top + b.height : b.top }
      if (resolveDrop(moving.map((c) => c.id), target).apply) d.target = target
    }
    const orderedIds = [...d.ids].sort((a, b) => (baseLay.blocks.get(a)?.top ?? 0) - (baseLay.blocks.get(b)?.top ?? 0))
    const height = (id: string) => baseLay.blocks.get(id)?.height ?? ROW_H
    const h = orderedIds.reduce((n, id) => n + height(id), 0)
    // Схваченная строка остаётся под мышью там, где за неё взялись; остальные выделенные собираются вокруг неё
    const above = orderedIds.slice(0, orderedIds.indexOf(d.id)).reduce((n, id) => n + height(id), 0)
    const top = Math.max(-h * 0.4, Math.min(lay.total - Math.min(h, ROW_H) * 0.6, py - d.grab - above))
    let y = g && over ? over.top + over.height + 4 : top
    setFloating(orderedIds.map((id) => {
      const out = { id, y }
      y += height(id)
      return out
    }))
    if (!d.target) {
      const sibs = [...siblingRows(d.base, d.id)].reverse()
      const same = sibs.filter((row) => d.ids.includes(row.id))
      const rest = sibs.filter((row) => !d.ids.includes(row.id))
      let k = 0
      for (const row of rest) {
        const b = baseLay.blocks.get(row.id)
        if (!b) continue
        // Строка встаёт над стопкой, когда верх стопки прошёл её середину: в начале жеста никто не прыгает
        const removed = same.reduce((n, m) => n + ((baseLay.blocks.get(m.id)?.top ?? 0) < b.top ? height(m.id) : 0), 0)
        if (b.top - removed + b.height / 2 < top) k++
      }
      // Папка, в которую можно положить, уступает место, только когда указатель прошёл её середину: иначе до неё не дотянуться
      const now = [...siblingRows(s.clips, d.id)].reverse().findIndex((row) => d.ids.includes(row.id))
      const holds = (row: (typeof rest)[number], up: boolean) => {
        const b = lay.blocks.get(row.id)
        return !!b && row.clips.some(allowed) && (up ? py > b.top + b.main * 0.25 : py < b.top + b.main * 0.75)
      }
      if (now >= 0) {
        for (let j = now - 1; j >= k; j--) {
          if (!holds(rest[j], true)) continue
          k = j + 1
          break
        }
        for (let j = now; j < k; j++) {
          if (!holds(rest[j], false)) continue
          k = j
          break
        }
      }
      useEditor.setState({ clips: moveTracks(d.base, d.ids, rest.length - k) })
    }
    setLabelLine(d.target ? resolveDrop(moving.map((c) => c.id), d.target).line : null)
    autoScroll(NaN, e.clientY)
  }

  const onLabelUp = (e?: RPointerEvent) => {
    if (linkDrag.current) { onLinkUp(e); return }
    const d = rowDrag.current
    rowDrag.current = null
    setFloating([])
    setLabelLine(null)
    if (d?.active && d.target) {
      // Перестановки во время жеста не меняют исходный порядок переносимых строк.
      useEditor.setState({ clips: d.base })
      const ids = trackIndex(d.base)
      resolveDrop(d.ids.flatMap((id) => ids.rows.get(id)?.clips.map((c) => c.id) ?? []), d.target).apply?.()
    } else if (d && !d.active && d.reduce) useEditor.getState().select(d.clipId)
    setLabelInto(null)
  }

  const floatingOf = (r: DisplayRow) => floating.find((f) => r.track === f.id || isInsideBlock(r, f.id))

  // Поднятый за блок клип въезжает в соседнюю строку: строка, из которой он едет, лежит над той, куда въезжает.
  // Одинаковый уровень у всех поднятых строк обрезал клипы следующей поднятой строкой
  const liftZ = new Map<string, number>()
  if (moveViz) {
    const rows = ordered.filter((r) => r.kind === 'track' && r.row.clips.some((c) => moveViz.ids.includes(c.id))).sort((a, b) => a.top - b.top)
    rows.forEach((r, i) => liftZ.set(r.key, 25 + (moveViz.dy > 0 ? rows.length - 1 - i : i)))
  }

  /** Плавно расходятся только оставшиеся строки; поднятая стопка следует за мышью. */
  const rowStyle = (r: DisplayRow) => {
    const lifted = floatingOf(r)
    const blockTop = lifted ? (L.blocks.get(lifted.id)?.top ?? 0) : 0
    const y = lifted ? lifted.y + r.top - blockTop : r.top
    return {
      height: r.height,
      transform: `translate3d(0, ${y}px, 0)`,
      transition: lifted || !floating.length ? 'none' : EASE,
      zIndex: lifted ? 20 : (liftZ.get(r.key) ?? 1),
    }
  }

  /** Подложка содержимого папки на строке: во время папки, с отступом сверху у первой строки и снизу у последней. */
  const folderBand = (r: DisplayRow) => {
    const f = folderOf.get(r.key)
    if (!f || floating.length) return null
    const first = r.top === f.top
    const last = r.top + r.height >= f.bottom
    return f.spans.map(([a, b]) => (
      <div
        key={a}
        data-folder-band=""
        className="pointer-events-none absolute"
        style={{ left: xOf(a), width: (b - a) * pps, top: first ? 2 : 0, bottom: last ? 2 : 0, background: `color-mix(in srgb, ${KIND_COLOR.group} 7%, transparent)` }}
      />
    ))
  }

  const isInsideBlock = (r: DisplayRow, track: string) => {
    const b = L.blocks.get(track)
    return !!b && r.top >= b.top && r.top < b.top + b.height
  }

  // ---------- колонка названий: ширина ----------
  const labelDrag = useRef<{ x0: number; w0: number } | null>(null)
  const labelHandle = {
    onPointerDown: (e: RPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return
      e.preventDefault()
      e.stopPropagation()
      labelDrag.current = { x0: e.clientX, w0: labelW }
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    onPointerMove: (e: RPointerEvent<HTMLDivElement>) => {
      const d = labelDrag.current
      if (!d) return
      useEditor.setState({ labelWidth: Math.round(Math.min(LABEL_W_MAX, Math.max(LABEL_W_MIN, d.w0 + e.clientX - d.x0))) })
    },
    onPointerUp: () => (labelDrag.current = null),
    onPointerCancel: () => (labelDrag.current = null),
  }

  // ---------- контекстные меню ----------
  const openClipMenu = (e: RMouseEvent, c: Clip) => {
    e.preventDefault()
    e.stopPropagation()
    if (linkDrag.current) return
    const s = useEditor.getState()
    if (!s.selection.includes(c.id)) s.select(c.id)
    const now = useEditor.getState()
    setMenu({ x: e.clientX, y: e.clientY, items: clipMenu(c, q(timeAt(e.clientX)), frameStart(s.time, fps), fps, s.assets, s.clips, now.selection, { x: e.clientX, y: e.clientY }) })
  }

  const openTrackMenu = (e: RMouseEvent, track: string) => {
    e.preventDefault()
    setMenu({ x: e.clientX, y: e.clientY, items: trackMenu(track, q(timeAt(e.clientX)), fps) })
  }

  const openRulerMenu = (e: RMouseEvent) => {
    e.preventDefault()
    setMenu({ x: e.clientX, y: e.clientY, items: rulerMenu(timeAt(e.clientX), !!range) })
  }

  // ---------- линейка ----------
  const { major, minor } = rulerSteps(pps, fps)
  const visA = Math.max(0, (scrollX - 80 - T_PAD) / pps)
  const visB = (scrollX + viewW + 80) / pps
  const ticks: { t: number; level: 0 | 1 | 2 }[] = []
  // Не дальше ширины дорожек — иначе деления растягивают прокрутку
  const tickEnd = Math.min(visB, (contentW - T_PAD) / pps)
  const on = (t: number, step: number) => Math.abs(t / step - Math.round(t / step)) < 1e-6
  // Середина между подписями — риска длиннее мелких, если на неё попадает деление
  const half = major / minor > 2 && on(major / 2, minor)
  // Подписи (просьба 2026-12-08, как в AE): целые секунды «0:01»; номера кадров «10к» между ними — только когда кадр шире
  // FRAME_LABEL_PX, иначе «0:00:10» читалось как минуты. Секундная риска — на первом кадре секунды, отдельно от сетки:
  // при 25 и 29,97 к/с секунды не попадают на деления. Крупная риска без подписи становится средней.
  const sub = major < 1 - 1e-9
  const frameLabels = sub && pps / fps >= FRAME_LABEL_PX
  const secAt = (n: number) => Math.ceil(n * fps - 1e-3) / fps
  const secs = sub ? Array.from({ length: Math.max(0, Math.floor(tickEnd) - Math.floor(visA) + 1) }, (_, k) => secAt(Math.floor(visA) + k)).filter((t) => t <= tickEnd) : []
  const isSec = (t: number) => secs.some((u) => Math.abs(u - t) < 1e-6)
  for (let i = Math.floor(visA / minor); i * minor <= tickEnd && ticks.length < 600; i++) {
    const t = i * minor
    if (isSec(t)) continue
    const big = on(t, major) && (!sub || frameLabels)
    ticks.push({ t, level: big ? 2 : on(t, major) || half && on(t, major / 2) ? 1 : 0 })
  }
  for (const t of secs) ticks.push({ t, level: 2 })
  ticks.sort((a, b) => a.t - b.t)
  const tickLabel = (t: number) => (!sub || isSec(t) ? formatTime(t) : `${Number(formatTC(t, fps).split(':')[2])}к`)

  /** Часть клипа за окном его групп, px от начала клипа: там он не виден */
  const hiddenSpan = (c: Clip): { left: number; right: number } | null => {
    if (!c.parent) return null
    const [a, b] = effectiveWindow(clips, c)
    const left = Math.max(0, (a - c.start) * pps)
    const right = Math.max(0, (clipEnd(c) - b) * pps)
    return left > 0.5 || right > 0.5 ? { left, right } : null
  }

  /** Видимая часть дорожек для холста ключей: с запасом, чтобы при прокрутке значки не появлялись рывком. */
  const keyLeft = Math.max(0, scrollX - 120)
  const keyWidth = Math.min(contentW - keyLeft, viewW + 240)

  return (
    // Место в сетке окна (App.tsx); высота ограничена высотой области под шапкой (контейнер запросов), а не процентом от строки сетки
    <div ref={panel.boxRef} data-timeline-panel="" className="relative shrink-0 [grid-area:tl]" style={{ height: target ? Math.max(300, panel.height) : panel.height, maxHeight: `calc(100cqh - ${STAGE_MIN}px)` }}>
      <div
        data-timeline-resize=""
        className="absolute inset-x-0 -top-2 z-30 h-3 cursor-row-resize touch-none"
        title="Потяни — изменить высоту таймлайна · двойной клик — по умолчанию"
        {...panel.handlers}
      />
      {/* Индикаторы уровня — отдельный блок справа на всю высоту таймлайна, вместе с панелью кнопок; между блоками щель (просьбы
          2026-12-07). Углы у всех блоков прямые (просьба 2026-12-08) */}
      {grade && target && <GradePanel key={grade} clip={target} id={grade} />}
      <div inert={!!target} className="flex h-full gap-1" style={{ visibility: target ? 'hidden' : undefined }}>
      <div className="tl-workspace flex min-w-0 flex-1 flex-col overflow-hidden bg-panel">
        <Toolbar onPickMedia={onPickMedia} duration={duration} zoomed={zoomed} frameW={frameW} pps={pps} fitPps={fitPps} maxPps={maxPps} />
        <RangeBar />

        <div className="flex min-h-0 flex-1">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <div
            ref={scrollRef}
            data-timeline-scroll=""
            data-row-hover={rowHover ? '' : undefined}
            // Родная горизонтальная полоса скрыта (она шла бы и под колонкой «Слои») — своя ниже, только под дорожками
            className={cx('tl-scroll relative min-h-0 flex-1 overflow-auto', hbar && 'tl-scroll-hbar')}
            // Строка под мышью слегка подсвечена целиком — и подпись, и дорожка (просьба 2026-12-07, линии между строками убраны);
            // видно, только если режим включён кнопкой у прилипания (data-row-hover).
            // Атрибутом на DOM, без состояния: движение мыши не перерисовывает таймлайн
            onPointerOver={(e) => hoverRow(e.currentTarget, (e.target as Element).closest('[data-tl-row]')?.getAttribute('data-tl-row') ?? null)}
            onPointerLeave={(e) => hoverRow(e.currentTarget, null)}
            onScroll={(e) => {
              const x = e.currentTarget.scrollLeft
              scrollXRef.current = x
              setScrollX(x)
              setMenu(null)
              useEditor.setState({ timelineScroll: { x, y: e.currentTarget.scrollTop } })
            }}
          >
            {/* Вылезающее за край дорожек (подписи делений, тени) не растягивает прокрутку */}
            <div className="relative flex min-h-full" style={{ width: labelW + contentW, overflowX: 'clip', paddingBottom: hbar ? HBAR_H : 0 }}>
              {/* Названия дорожек и свойства — прилипают слева при прокрутке */}
              <div className="sticky left-0 z-30 shrink-0 border-r border-line bg-panel" style={{ width: labelW }}>
                {/* Над колонкой пусто (просьба 2026-12-06: без заголовка «Слои»); ячейка держит высоту линейки и линию под ней */}
                <div className="sticky top-0 z-10 border-b border-line bg-panel" style={{ height: RULER_H }} />
                <div ref={labelsRef} className="relative" style={{ height: L.total }}>
                  {floating.map((f) => (
                    <div key={f.id} className="pointer-events-none absolute inset-x-1 border border-dashed border-accent/60 bg-accent-soft/40" style={{ top: (L.blocks.get(f.id)?.top ?? 0) + 3, height: (L.blocks.get(f.id)?.height ?? ROW_H) - 6 }} />
                  ))}
                  {!floating.length && folders.map((f) => (
                    <div key={`guide-${f.key}`} data-folder-guide="" className="pointer-events-none absolute z-[2] w-px bg-line-strong" style={{ left: 4 + f.depth * DEPTH_STEP + 8, top: f.top, height: f.bottom - f.top - 4 }} />
                  ))}
                  {floating.length > 1 && <div data-drag-count="" className="pointer-events-none absolute right-2 z-40 bg-accent px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white shadow-md" style={{ top: floating[0].y - 16 }}>{floating.length}</div>}
                  {ordered.map((r) => (
                    <div key={r.key} data-tl-row={r.key} className="absolute inset-x-0 top-0" style={rowStyle(r)}>
                      {r.kind === 'track' ? (
                        <TrackLabel row={r.row} depth={r.depth} lifted={floating.some((f) => f.id === r.track)} into={r.row.clips.some((c) => c.id === labelInto || c.id === moveViz?.into)} linkColor={r.row.clips.find((c) => c.id === linkViz?.target)?.color} onDown={(e, show) => onLabelDown(e, r.track, show)} onMove={onLabelMove} onUp={onLabelUp} onMenu={openClipMenu} onLinkDown={onLinkDown} onLinkMove={onLinkMove} onLinkUp={onLinkUp} />
                      ) : r.kind === 'section' ? (
                        <SectionLabel track={r.track} section={r.section} label={r.label} open={r.open} depth={r.depth} sub={r.sub} inactive={r.inactive} />
                      ) : r.kind === 'applied' ? (
                        <AppliedLabel clipId={r.clipId} entry={r.entry} label={r.label} detail={r.detail} depth={r.depth} />
                      ) : (
                        <PropLabel clipId={r.clipId} path={r.path} flat={r.flat} sub={r.sub} depth={r.depth} />
                      )}
                    </div>
                  ))}
                </div>
                {/* Ширина колонки — тянется мышью, запоминается */}
                <div className="absolute inset-y-0 -right-[3px] z-20 w-[6px] cursor-col-resize touch-none transition-colors hover:bg-accent/40 active:bg-accent/60" title="Потяни — изменить ширину колонки" {...labelHandle} />
              </div>

              {/* Дорожки */}
              <div
                ref={areaRef}
                className="relative touch-none select-none"
                style={{ width: contentW, cursor: tool === 'blade' ? BLADE_CURSOR : undefined }}
                onPointerDown={onEmptyDown}
                // Двойной клик приходит сюда: указатель захвачен этим элементом
                onDoubleClick={onTracksDoubleClick}
                onPointerMove={onMove}
                onPointerUp={onUp}
                onPointerCancel={onUp}
                onPointerLeave={() => setHover(null)}
                onDragOver={onSoundOver}
                onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSoundDrop(null) }}
                onDrop={onSoundDrop}
              >
                {/* Линейка — прилипает сверху */}
                <div
                  data-timeline-ruler={pps}
                  className="sticky top-0 z-20 cursor-pointer border-b border-line bg-panel"
                  style={{ height: RULER_H, cursor: tool === 'blade' ? BLADE_CURSOR : undefined }}
                  onPointerDown={(e) => {
                    setMenu(null)
                    beginSeek(e)
                  }}
                  onContextMenu={openRulerMenu}
                  title="Клик — перейти · Shift + протянуть — отметить отрезок · правый клик — отметки"
                >
                  {/* Риски свисают от верхнего края, подпись — справа от крупной, по центру высоты линейки */}
                  {ticks.map(({ t, level }) => (
                    <div key={t.toFixed(5)} data-ruler-tick={level} className={cx('absolute top-0 border-l', level === 2 ? 'h-2.5 border-line-strong' : level === 1 ? 'h-[7px] border-line-strong/70' : 'h-1 border-line-strong/50')} style={{ left: xOf(t) }}>
                      {level === 2 && <span className={cx('absolute top-[7px] left-[5px] font-mono text-[9.5px] leading-3 whitespace-nowrap', !sub || isSec(t) ? 'text-muted' : 'text-dim')}>{tickLabel(t)}</span>}
                    </div>
                  ))}
                  <div className="pointer-events-none absolute inset-y-0 bg-black/30 light:bg-black/[0.06]" style={{ left: xOf(duration), right: 0 }} />
                  <PreviewCacheStrip fps={fps} xOf={xOf} />
                  {range && (
                    <>
                      <div className="pointer-events-none absolute inset-y-0 bg-accent/30" style={{ left: xOf(range.a), width: Math.max(2, (range.b - range.a) * pps) }} />
                      <div
                        className="absolute inset-y-0 z-10 w-2.5 cursor-ew-resize border-y-[3px] border-l-[3px] border-accent"
                        style={{ left: xOf(range.a) - 1 }}
                        title="Начало отрезка (I) — потяни"
                        onPointerDown={(e) => {
                          if (e.button !== 0) return
                          capture(e)
                          drag.current = { kind: 'mark', edge: 'a' }
                        }}
                      />
                      <div
                        className="absolute inset-y-0 z-10 w-2.5 cursor-ew-resize border-y-[3px] border-r-[3px] border-accent"
                        style={{ left: xOf(range.b) - 9 }}
                        title="Конец отрезка (O) — потяни"
                        onPointerDown={(e) => {
                          if (e.button !== 0) return
                          capture(e)
                          drag.current = { kind: 'mark', edge: 'b' }
                        }}
                      />
                    </>
                  )}
                  <PlayheadHead pps={pps} frameW={frameW} showFrame={showFrame} />
                  {tool === 'blade' && hover && (
                    <span className="pointer-events-none absolute top-0.5 z-20 -translate-x-1/2 bg-fg px-1 font-mono text-[9.5px] font-semibold text-bg" style={{ left: xOf(hover.t) }}>
                      {formatTC(hover.t, fps)}
                    </span>
                  )}
                </div>

                {graphOpen && (
                  // Прилипает под линейкой: дорожек здесь нет, вертикальная прокрутка листает только колонку свойств
                  <div className="sticky z-[6]" style={{ left: labelW, top: RULER_H, width: viewW }}>
                    <GraphEditor
                      pps={pps}
                      scrollX={scrollX}
                      viewW={viewW}
                      height={Math.max(120, clientH - RULER_H - (hbar ? HBAR_H : 0))}
                      ticks={ticks.map((t) => ({ x: xOf(t.t), major: t.level === 2 }))}
                      duration={duration}
                      onMenu={setMenu}
                      onPopover={(ids, x, y) => setPopover({ ids, x, y })}
                      onHint={setHint}
                      onEdge={(x) => autoScroll(x, NaN)}
                    />
                  </div>
                )}
                {/* Строки со своими уровнями живут внутри: плейхед и линейка всегда над ними */}
                {!graphOpen && <div
                  ref={tracksRef}
                  className="relative isolate"
                  style={{ height: L.total }}
                  onPointerDownCapture={onTracksDownCapture}
                  onContextMenuCapture={onTracksMenuCapture}
                >
                  {ordered.map((r) => {
                    const lifted = !!floatingOf(r)
                    const marks = marksOfRow(r, clips, selection, keySelection, assets, fps, pps)
                    if (r.kind !== 'track') {
                      // Раздел — без ключей (они видны на строке слоя и у свойств); свойство — его ключи и окна клипов строки
                      const bands = r.kind === 'prop' ? clipBands(r.clips.filter((c) => c.props[r.path]), pps) : undefined
                      const curves = r.kind === 'prop' ? rowCurves(shownClips(r.clips, selection), r.path, keySelection, fps, pps, (c) => effectiveLocked(clips, c), (c) => effectiveHidden(clips, c)) : undefined
                      return (
                        <div key={r.key} data-tl-row={r.key} data-key-marks={marks.length} className={cx('absolute inset-x-0 top-0', lifted ? 'bg-raised/80' : 'bg-field/40')} style={rowStyle(r)} onContextMenu={(e) => e.preventDefault()}>
                          {folderBand(r)}
                          {r.kind === 'prop' && <BehaviorStrip clips={r.clips} path={r.path} fps={fps} pps={pps} left={keyLeft} width={keyWidth} />}
                          <KeyCanvas marks={marks} bands={bands} curves={curves} y={r.height / 2} left={keyLeft} width={keyWidth} height={r.height} />
                        </div>
                      )
                    }
                    const row = r.row
                    // Перетаскиваемый по вертикали клип несёт свои значки сам: они едут вместе с ним
                    const floatingClips = moveViz?.dy ? moveViz.ids : []
                    return (
                      <div
                        key={r.key}
                        data-tl-row={r.key}
                        className={cx('group/row absolute inset-x-0 top-0', lifted ? 'bg-raised/80 shadow-[0_10px_30px_-6px_var(--color-shade)]' : moveViz?.row === row.id ? 'bg-accent-soft' : 'bg-panel')}
                        style={rowStyle(r)}
                        onContextMenu={(e) => openTrackMenu(e, row.id)}
                      >
                        {folderBand(r)}
                        {row.clips.map((c, i) => (
                          <ClipBlock
                            key={c.id}
                            c={c}
                            asset={'assetId' in c ? assets[c.assetId] : undefined}
                            sound={hasSound(c, assets)}
                            left={xOf(c.start)}
                            width={clipWidth(c, row.clips[i + 1], pps)}
                            height={r.height - CLIP_PAD * 2}
                            viewLeft={scrollX}
                            viewW={viewW}
                            pps={pps}
                            fps={fps}
                            selected={selection.includes(c.id)}
                            ladder={ladderKeys && multiSelected && selection.includes(c.id)}
                            step={ladderViz?.get(c.id)}
                            into={c.id === labelInto || c.id === moveViz?.into}
                            linkColor={c.id === linkViz?.target ? c.color : undefined}
                            hiddenSpan={hiddenSpan(c)}
                            blade={tool === 'blade'}
                            viz={moveViz?.ids.includes(c.id) ? moveViz : null}
                            status={c.kind === 'video' ? subjectsStatus(subjects, runtime, c.id) : null}
                            onDown={(e) => onClipDown(e, c)}
                            onTrimDown={(e, edge) => onTrimDown(e, c, edge)}
                            onMenu={(e) => openClipMenu(e, c)}
                            onTip={(text, x, y) => setHint(text ? { x, y, text } : null)}
                          />
                        ))}
                        {marks.length > 0 && (
                          <KeyCanvas
                            marks={floatingClips.length ? marks.map((m) => ({ ...m, parts: m.parts.filter((p) => !floatingClips.includes(p.clipId)) })).filter((m) => m.parts.length) : marks}
                            y={trackKeyY(r)}
                            left={keyLeft}
                            width={keyWidth}
                            height={r.height}
                          />
                        )}
                        {row.clips.some((c) => floatingClips.includes(c.id)) && (
                          <div className="pointer-events-none absolute inset-0 z-30" style={{ transform: `translateY(${moveViz?.dy ?? 0}px)` }}>
                            <KeyCanvas marks={marks.map((m) => ({ ...m, parts: m.parts.filter((p) => floatingClips.includes(p.clipId)) })).filter((m) => m.parts.length)} y={trackKeyY(r)} left={keyLeft} width={keyWidth} height={r.height} />
                          </div>
                        )}
                        {/* Швы между частями одного клипа — можно склеить обратно. Кнопка-скрепка только при включённых «Кадрах
                            на клипах»: без них она торчит между ровными клипами (просьба 2026-12-08); склейка остаётся ⌘J и в меню клипа */}
                        {film && row.clips.slice(1).map((b, i) => {
                          const a = row.clips[i]
                          if (!cuts.canJoin(a, b)) return null
                          const near = selection.includes(a.id) || selection.includes(b.id)
                          return (
                            <button
                              key={`seam-${b.id}`}
                              type="button"
                              data-seam={b.id}
                              title="Склеить части обратно (⌘J)"
                              className={cx(
                                'absolute top-1/2 z-10 flex h-[18px] w-[18px] -translate-x-1/2 -translate-y-1/2 items-center justify-center bg-raised text-muted ring-1 ring-line-strong transition hover:scale-110 hover:bg-accent hover:text-white',
                                near ? 'opacity-100' : 'opacity-0 group-hover/row:opacity-100',
                                tool === 'blade' && 'hidden',
                              )}
                              style={{ left: xOf(b.start) }}
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={() => cuts.joinPair(a.id, b.id)}
                            >
                              <LinkIcon size={10} />
                            </button>
                          )
                        })}
                      </div>
                    )
                  })}

                  {/* Отрезок I/O — на дорожках выделенных слоёв или на всех */}
                  {range &&
                    (rangeTracks ?? [null]).map((tr) => (
                      <div
                        key={tr ?? 'all'}
                        className="pointer-events-none absolute z-[5] border-x border-accent/70 bg-accent/10"
                        style={{
                          left: xOf(range.a),
                          width: Math.max(2, (range.b - range.a) * pps),
                          top: tr ? (L.blocks.get(tr)?.top ?? 0) : 0,
                          height: tr ? (L.blocks.get(tr)?.main ?? ROW_H) : L.total,
                        }}
                      />
                    ))}
                  {(moveViz?.line ?? labelLine) != null && (
                    <div className="pointer-events-none absolute inset-x-0 z-30 h-0.5 bg-accent shadow-[0_0_8px_var(--color-accent)]" style={{ top: (moveViz?.line ?? labelLine)! - 1 }}>
                      <span className="absolute -top-2 left-2 bg-accent px-1 text-[9px] font-semibold text-white">новая дорожка</span>
                    </div>
                  )}
                  {tool === 'blade' && hover && (hover.all || hover.height > 0) && (
                    <div
                      className="pointer-events-none absolute z-30 w-px bg-fg shadow-[0_0_6px_var(--color-shade)]"
                      style={{ left: xOf(hover.t), top: hover.all ? 0 : hover.top, height: hover.all ? L.total : hover.height }}
                    />
                  )}
                  {band && (
                    <div
                      data-selection-band="" className="pointer-events-none absolute z-30 border border-white/70 bg-white/10 light:border-accent light:bg-accent-soft"
                      style={{ left: Math.min(band.x0, band.x1), top: Math.min(band.y0, band.y1), width: Math.abs(band.x1 - band.x0), height: Math.abs(band.y1 - band.y0) }}
                    />
                  )}
                </div>}
                {soundDrop && <div data-sound-drop="" data-sound-drop-time={soundDrop.start} data-sound-drop-track={soundDrop.track ?? ''} className="pointer-events-none absolute z-40 overflow-hidden border border-dashed border-orange-300 bg-orange-400/20 px-2 py-1 text-[10px] truncate text-orange-100" style={{ left: xOf(soundDrop.start), top: RULER_H + soundDrop.top + CLIP_PAD, width: Math.max(4, soundDrop.duration * pps), height: 30 }} title={soundDrop.name}>{soundDrop.name}</div>}
                {n === 0 && !graphOpen && <div className="flex h-[68px] items-center px-4 text-[11.5px] text-dim">Добавь видео, картинку, звук или текст — каждый станет слоем.</div>}
                <PlayheadLine pps={pps} frameW={frameW} showFrame={showFrame} scrollRef={scrollRef} viewW={viewW} />
              </div>
            </div>
          </div>
          {/* Над вертикальной полосой — продолжение линейки (фон и нижняя граница) */}
          {sbW > 0 && <div className="pointer-events-none absolute top-0 right-0 z-40 border-b border-line bg-panel" style={{ width: sbW, height: RULER_H }} />}
          {hbar && <HScrollbar scrollRef={scrollRef} scrollX={scrollX} viewW={viewW} contentW={contentW} labelW={labelW} />}
        </div>
        </div>
      </div>
      {metersOpen && <AudioMeters />}
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
      {popover && <KeyPopover ids={popover.ids} x={popover.x} y={popover.y} onClose={() => setPopover(null)} />}
      <TimePopover />
      {hint && createPortal(<div data-tl-hint className="pointer-events-none fixed z-[70] -translate-x-1/2 rounded-[3px] bg-pop px-2 py-1 font-mono text-[11px] whitespace-nowrap text-fg shadow-lg ring-1 ring-pop-line" style={{ left: hint.x, top: hint.y - 38 }}>{hint.text}</div>, document.body)}
      {linkViz && createPortal(<svg data-link-drag="" data-link-target={linkViz.target ?? ''} className="pointer-events-none fixed inset-0 z-[70] h-full w-full overflow-visible"><path d={`M${linkViz.x0} ${linkViz.y0}Q${linkViz.x0 + 50} ${linkViz.y} ${linkViz.x} ${linkViz.y}`} fill="none" stroke={clips.find((c) => c.id === linkViz.target)?.color ?? 'var(--color-accent)'} strokeWidth={1.5} /><circle cx={linkViz.x} cy={linkViz.y} r={3} fill="var(--color-accent)" /></svg>, document.body)}
    </div>
  )
}
