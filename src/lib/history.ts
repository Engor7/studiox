/// Отмена и повтор (⌘Z / ⇧⌘Z) для всего монтажа: слои, их время и свойства, объекты выреза.
/// Шаги записываются сами: после любого изменения слоёв, когда отпущена мышь и прошла короткая пауза
/// (перетаскивание или движение ползунка — один шаг). Пока открыто окно выреза, шаг не закрывается:
/// вся работа в нём — тоже один шаг.
import { useEditor } from '../store/editor'
import { restoreSubjects } from './engine'
import { aliveKeys, retimeRange } from './retime'
import { snapToFrame } from './timecode'
import type { Clip, Project, Subject } from './types'
import type { SelectionLayout } from './layout'

interface Snap {
  clips: Clip[]
  subjects: Subject[]
  project: Project
  // Применённые повороты и масштаб раскладки должны откатываться вместе со свойствами слоёв.
  selectionLayout: SelectionLayout
  key?: string
}

const LIMIT = 200
const SETTLE_MS = 280

const st = () => useEditor.getState()
let undoStack: Snap[] = []
let redoStack: Snap[] = []
let base: Snap = { clips: [], subjects: [], project: st().project, selectionLayout: st().selectionLayout }
let timer: ReturnType<typeof setTimeout> | null = null
let restoring = false
let pointerDown = false
let started = false
let batching = false
let gestures = 0

const now = (): Snap => ({ clips: st().clips, subjects: st().subjects, project: st().project, selectionLayout: st().selectionLayout })
const keyOf = (x: Snap) => (x.key ??= JSON.stringify([x.clips, x.subjects, x.project]))

function publish() {
  const canUndo = undoStack.length > 0 || isDirty()
  const canRedo = redoStack.length > 0
  if (st().canUndo !== canUndo || st().canRedo !== canRedo) useEditor.setState({ canUndo, canRedo })
}

const isDirty = () => st().clips !== base.clips || st().subjects !== base.subjects || st().project !== base.project

/** Закрыть текущий шаг: если с прошлого шага что-то изменилось — запомнить, как было. */
export function checkpoint() {
  if (batching || gestures) return
  if (timer) clearTimeout(timer)
  timer = null
  const cur = now()
  if (cur.clips === base.clips && cur.subjects === base.subjects && cur.project === base.project) return
  if (keyOf(cur) !== keyOf(base)) {
    undoStack.push(base)
    if (undoStack.length > LIMIT) undoStack.shift()
    redoStack = []
  }
  base = cur
  publish()
}

/** Захват указателя может закончиться без pointerup. Вложенные действия остаются в том же шаге. */
export function holdHistory() {
  checkpoint()
  gestures++
  let held = true
  return () => {
    if (!held) return
    held = false
    gestures--
    checkpoint()
  }
}

/** Синхронная правка нескольких слоёв, даже если внутренние действия сами закрывают шаг. */
export function batchHistory(fn: () => void) {
  if (batching) return fn()
  // Перетаскивание закрывает обычный обработчик истории после отпускания мыши.
  if (!pointerDown) checkpoint()
  batching = true
  try { fn() } finally { batching = false; if (!pointerDown) checkpoint() }
}

function schedule() {
  if (restoring) return
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    // Ждём конца жеста и закрытия окна выреза
    if (pointerDown || st().cut.clipId) schedule()
    else checkpoint()
  }, SETTLE_MS)
  publish()
}

function apply(x: Snap) {
  restoring = true
  try {
    restoreSubjects(x.subjects)
    useEditor.setState((s) => {
      // Тот же массив, если никто не пропал: от него зависит выбор свойств в редакторе кривых
      const selection = s.selection.every((id) => x.clips.some((c) => c.id === id)) ? s.selection : s.selection.filter((id) => x.clips.some((c) => c.id === id))
      // Плейхед и отрезок не в истории: вернулась другая частота — они идут на её сетку
      const grid = x.project.fps === s.project.fps ? null : { time: snapToFrame(s.time, x.project.fps), range: retimeRange(s.range, x.project.fps) }
      return { clips: x.clips, project: x.project, selectionLayout: x.selectionLayout, selection, keySelection: aliveKeys(x.clips, s.keySelection), ...grid }
    })
  } finally {
    restoring = false
  }
  base = { ...now(), key: x.key }
  publish()
}

/**
 * Кэш, а не правка (анализ движения видео): вписать во все шаги истории без нового шага — отмена не стирает
 * посчитанное. fn возвращает тот же массив, если менять нечего.
 */
export function patchHistory(fn: (clips: Clip[]) => Clip[]) {
  const fix = (x: Snap): Snap => {
    const clips = fn(x.clips)
    return clips === x.clips ? x : { ...x, clips, key: undefined }
  }
  undoStack = undoStack.map(fix)
  redoStack = redoStack.map(fix)
  const clean = st().clips === base.clips
  base = fix(base)
  const next = fn(st().clips)
  if (next !== st().clips) useEditor.setState({ clips: next })
  if (clean) base = { ...base, clips: st().clips, key: undefined }
}

export function undo() {
  if (st().cut.clipId) return
  checkpoint()
  const prev = undoStack.pop()
  if (!prev) return
  redoStack.push(base)
  apply(prev)
}

export function redo() {
  if (st().cut.clipId) return
  checkpoint()
  const next = redoStack.pop()
  if (!next) return
  undoStack.push(base)
  apply(next)
}

/** Всё, что может вернуть отмена или повтор: файлы и маски отсюда ещё понадобятся. */
export const historySnaps = (): { clips: Clip[]; subjects: Subject[] }[] => [...undoStack, ...redoStack, base]

/** Другой проект: прошлого нет, шаг идёт от того, что открыто сейчас. */
export function resetHistory() {
  if (timer) clearTimeout(timer)
  timer = null
  undoStack = []
  redoStack = []
  base = now()
  publish()
}

export function initHistory() {
  if (started) return
  started = true
  base = now()
  useEditor.subscribe((s, p) => {
    if (s.clips !== p.clips || s.subjects !== p.subjects || s.project !== p.project) schedule()
    else if (p.cut.clipId && !s.cut.clipId) schedule()
  })
  const down = () => (pointerDown = true)
  const up = () => (pointerDown = false)
  window.addEventListener('pointerdown', down, true)
  window.addEventListener('pointerup', up, true)
  window.addEventListener('pointercancel', up, true)
  window.addEventListener('blur', up)
}
