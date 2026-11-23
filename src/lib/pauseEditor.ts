/// Окно «Черновой монтаж»: анализ звука слоя, разметка пауз на его волне, текст речи с вычёркиванием,
/// «Прослушать» и «Применить». Разметка — состояние окна, не проекта: в историю не идёт и снимается при закрытии.
import { create } from 'zustand'
import { notify, useEditor } from '../store/editor'
import { analyzeClip, applyEditPlan, JOIN_FADE, mergeCuts, PAUSE_DEFAULTS, pauseCuts, pauseSource, planTotal, planTracks, type EditCut, type PauseOptions } from './autoEdit'
import { playback } from './playback'
import { clipEnd } from './project'
import { clipWords, knownWords, textCuts, type TextMarks } from './roughCut'
import { findFillers, findRetakes, withSounds, type RoughWord } from './roughText'
import { cancelRecognition, type SoundLevels, type SpeechLang, type SpeechProgress } from './speech'
import type { ModelPack } from './modelFiles'

export type RoughTab = 'text' | 'pauses'
export type TextCut = EditCut & { w0: number; w1: number }

export interface PauseEditor {
  clipId: string | null
  /** stopped — анализ прервали «Стоп» */
  phase: 'idle' | 'running' | 'error' | 'stopped'
  progress: SpeechProgress | null
  error: string | null
  /** Нет файлов детектора речи */
  missing: ModelPack | null
  opts: PauseOptions
  allTracks: boolean
  /** Вырезы на таймлайне; снятые — on: false */
  cuts: EditCut[]
  /** Начало слоя, для которого посчитаны вырезы: слой сдвинули — разметка едет с ним */
  at: number
  tab: RoughTab
  /** Текст речи: слова и звуки раздумья, с от начала слоя; null — ещё нет */
  words: RoughWord[] | null
  /** Слова взяты из папки субтитров — без распознавания */
  wordsFrom: 'subtitles' | 'speech' | null
  lang: SpeechLang
  textPhase: 'idle' | 'running' | 'error' | 'stopped'
  textProgress: SpeechProgress | null
  textError: string | null
  textMissing: ModelPack | null
  marks: TextMarks
  /** Вырезы вычеркнутого на таймлайне (во времени at) */
  textCuts: TextCut[]
  /** Края вырезов слов, сдвинутые на волне: по первому и последнему слову «w0-w1» */
  textEdges: Record<string, { a?: number; b?: number }>
}

const NO_MARKS: TextMarks = { manual: [], fillers: [], retakes: [] }
const NO_TEXT: Pick<PauseEditor, 'words' | 'wordsFrom' | 'textPhase' | 'textProgress' | 'textError' | 'textMissing' | 'marks' | 'textCuts' | 'textEdges'> = { words: null, wordsFrom: null, textPhase: 'idle', textProgress: null, textError: null, textMissing: null, marks: NO_MARKS, textCuts: [], textEdges: {} }

const CLOSED: PauseEditor = { clipId: null, phase: 'idle', progress: null, error: null, missing: null, opts: PAUSE_DEFAULTS, allTracks: true, cuts: [], at: 0, tab: 'pauses', lang: 'auto', ...NO_TEXT }

export const usePauseEditor = create<PauseEditor>(() => CLOSED)

const pe = () => usePauseEditor.getState()
const ed = () => useEditor.getState()
const fps = () => ed().project.fps || 30

/** Посчитанное для открытого слоя: громкость и речь его обрезки */
let levels: { key: string; lv: SoundLevels } | null = null
/** Снятые паузы: при новой разметке остаются снятыми те, что легли на то же место */
let off: { a: number; b: number }[] = []

const rangeKey = (id: string) => {
  const c = pauseSource(id)
  return c ? `${c.assetId}|${c.srcIn}|${c.duration}` : ''
}

/** Настройки окна переживают закрытие */
const kept = () => ({ opts: pe().opts, allTracks: pe().allTracks, lang: pe().lang })

/** Открыть окно на слое: «Паузы» или «Текст». Анализ звука — сразу, текст — когда открыта его вкладка. */
export function openPauses(clipId: string, tab: RoughTab = 'pauses') {
  const c = pauseSource(clipId)
  if (!c) return notify('В этом слое нет звука — паузам неоткуда взяться')
  playback.pause()
  off = []
  levels = null
  resetUndo()
  usePauseEditor.setState({ ...CLOSED, ...kept(), clipId, at: c.start, tab })
  void analyze()
}

export const openTextEdit = (clipId: string) => openPauses(clipId, 'text')

export function closePauses() {
  if (pe().phase === 'running' || pe().textPhase === 'running') cancelRecognition()
  if (playback.auditioning) playback.pause()
  levels = null
  off = []
  resetUndo()
  usePauseEditor.setState({ ...CLOSED, ...kept() })
}

export function setRoughTab(tab: RoughTab) {
  usePauseEditor.setState({ tab })
  if (tab === 'text' && !pe().words && pe().textPhase === 'idle') void loadWords()
}

async function analyze() {
  const id = pe().clipId
  const c = id && pauseSource(id)
  if (!c) return closePauses()
  const vad = pe().opts.mode === 'speech'
  usePauseEditor.setState({ phase: 'running', progress: null, error: null, missing: null })
  try {
    const lv = await analyzeClip(c, vad, (p) => usePauseEditor.setState({ progress: p }))
    if (pe().clipId !== id) return
    if (!lv) return usePauseEditor.setState({ phase: 'stopped', progress: null })
    levels = { key: rangeKey(id), lv }
    usePauseEditor.setState({ phase: 'idle', progress: null, at: c.start })
    replan()
    if (pe().words) rebuildWords()
    else if (pe().tab === 'text') void loadWords()
  } catch (e) {
    if (pe().clipId !== id) return
    const pack = (e as { pack?: ModelPack }).pack
    usePauseEditor.setState({ phase: pack ? 'idle' : 'error', progress: null, missing: pack ?? null, error: pack ? null : e instanceof Error ? e.message : String(e) })
  }
}

/** «Стоп»: анализ прерван, окно остаётся — можно сменить настройки и начать снова. */
export function stopPauses() {
  cancelRecognition()
  usePauseEditor.setState({ phase: 'stopped', progress: null })
}

/** Ещё раз с теми же настройками (после «Стоп» или ошибки). */
export const restartPauses = () => void analyze()

const overlaps = (k: { a: number; b: number }, x: { a: number; b: number }) => Math.min(k.b, x.b) - Math.max(k.a, x.a) > 0

// ---------------- текст ----------------

/** Слова слоя без звуков раздумья: при новом анализе звука звуки ищутся заново */
let spoken: RoughWord[] | null = null

/** Текст речи: из папки субтитров или из памяти — сразу, иначе распознавание. Звуки раздумья — по громкости. */
async function loadWords(fresh = false) {
  const id = pe().clipId
  const c = id && pauseSource(id)
  if (!c) return
  // Звукам раздумья нужен детектор речи: после «По громкости» он досчитается
  if (!levels?.lv.probs) {
    if (pe().phase === 'running') return
    usePauseEditor.setState({ textPhase: 'running', textProgress: null, textError: null, textMissing: null })
    const lv = await analyzeClip(c, true).catch(() => null)
    if (pe().clipId !== id) return
    if (!lv) return usePauseEditor.setState({ textPhase: 'stopped', textProgress: null })
    levels = { key: rangeKey(id), lv }
  }
  const known = fresh ? null : knownWords(c)
  if (known) {
    spoken = known.words
    usePauseEditor.setState({ wordsFrom: known.from, textPhase: 'idle', lang: pe().lang === 'auto' ? 'auto' : known.lang })
    return rebuildWords()
  }
  usePauseEditor.setState({ textPhase: 'running', textProgress: null, textError: null, textMissing: null })
  try {
    const r = await clipWords(c, pe().lang, (p) => usePauseEditor.setState({ textProgress: p }), fresh)
    if (pe().clipId !== id) return
    if (!r) return usePauseEditor.setState({ textPhase: 'stopped', textProgress: null })
    if (!r.words.length) return usePauseEditor.setState({ textPhase: 'error', textProgress: null, textError: 'Речи не нашлось: в звуке слоя только тишина или музыка. Если речь есть — выбери язык вручную.' })
    spoken = r.words
    usePauseEditor.setState({ wordsFrom: r.from, textPhase: 'idle', textProgress: null })
    rebuildWords()
  } catch (e) {
    if (pe().clipId !== id) return
    const pack = (e as { pack?: ModelPack }).pack
    usePauseEditor.setState({ textPhase: pack ? 'idle' : 'error', textProgress: null, textMissing: pack ?? null, textError: pack ? null : e instanceof Error ? e.message : String(e) })
  }
}

/** Язык распознавания: другой — распознать заново. */
export function setRoughLang(lang: SpeechLang) {
  if (lang === pe().lang) return
  usePauseEditor.setState({ lang })
  if (pe().tab === 'text' && pe().wordsFrom !== 'subtitles' && pe().textPhase !== 'running') void recognizeAgain()
}

/** «Распознать заново»: прежние вычёркивания снимаются — слова другие. */
export function recognizeAgain() {
  if (playback.auditioning) playback.pause()
  resetUndo()
  usePauseEditor.setState({ ...NO_TEXT })
  spoken = null
  void loadWords(true)
}

export const stopText = () => {
  cancelRecognition()
  usePauseEditor.setState({ textPhase: 'stopped', textProgress: null })
}

/** Слова со звуками раздумья и находки: паразиты и дубли найдены, но не вычеркнуты — решает монтажёр. */
function rebuildWords() {
  const c = pe().clipId ? pauseSource(pe().clipId!) : null
  if (!c || !spoken || !levels) return
  const words = withSounds(spoken, levels.lv, c.duration)
  const old = pe().marks
  const was = pe().words
  const same = was && was.length === words.length && was.every((w, i) => w.text === words[i].text)
  const marks: TextMarks = same ? old : {
    manual: [],
    fillers: findFillers(words, true).map((f) => ({ ...f, on: false })),
    retakes: findRetakes(words).map((r) => ({ ...r, on: false })),
  }
  usePauseEditor.setState({ words, marks, ...(same ? {} : { textEdges: {} }) })
  retext()
}

/** Вырезы вычеркнутого заново: по словам, отметкам и сдвинутым краям */
function retext() {
  const s = pe()
  const c = s.clipId ? pauseSource(s.clipId) : null
  if (!c || !s.words || !levels) return usePauseEditor.setState({ textCuts: [] })
  const cuts = textCuts(s.words, s.marks, levels.lv, c, c.start, fps()).map((k) => {
    const e = s.textEdges[`${k.w0}-${k.w1}`]
    return e ? { ...k, a: e.a ?? k.a, b: e.b ?? k.b } : k
  })
  usePauseEditor.setState({ textCuts: cuts, at: c.start })
}

// Своя отмена окна: вычёркивания и снятые паузы. ⌘Z в тексте отменяет их, а не правки проекта
interface Snap { marks: TextMarks; edges: PauseEditor['textEdges']; off: { a: number; b: number }[]; on: boolean[] }
let undoStack: Snap[] = []
let redoStack: Snap[] = []
function resetUndo() {
  undoStack = []
  redoStack = []
}
const snap = (): Snap => ({ marks: pe().marks, edges: pe().textEdges, off: [...off], on: pe().cuts.map((k) => k.on) })
function remember() {
  undoStack.push(snap())
  if (undoStack.length > 200) undoStack.shift()
  redoStack = []
}
function restore(x: Snap) {
  off = x.off
  const cuts = pe().cuts
  usePauseEditor.setState({ marks: x.marks, textEdges: x.edges, cuts: x.on.length === cuts.length ? cuts.map((k, i) => ({ ...k, on: x.on[i] })) : cuts })
  retext()
}
/** ⌘Z в тексте. false — отменять нечего, ⌘Z — проекту. */
export function undoText(redo = false): boolean {
  const from = redo ? redoStack : undoStack
  const x = from.pop()
  if (!x) return false
  ;(redo ? undoStack : redoStack).push(snap())
  restore(x)
  return true
}

const setMarks = (marks: TextMarks) => {
  if (playback.auditioning) playback.pause()
  remember()
  usePauseEditor.setState({ marks })
  retext()
}

/** Вычеркнутые слова сейчас */
export function struckSet(s: PauseEditor = pe()): Set<number> {
  const out = new Set(s.marks.manual)
  for (const f of s.marks.fillers) if (f.on) f.w.forEach((i) => out.add(i))
  for (const r of s.marks.retakes) if (r.on) for (let i = r.w0; i < r.w1; i++) out.add(i)
  return out
}

/**
 * Delete или «Вырезать» по выделенным словам [from, to]: всё вычеркнуто — вернуть, иначе — вычеркнуть.
 * Возврат снимает и паразита или дубль, задевший выделение.
 */
export function strikeWords(from: number, to: number) {
  const s = pe()
  if (!s.words) return
  const ids = Array.from({ length: to - from + 1 }, (_, k) => from + k).filter((i) => i >= 0 && i < s.words!.length)
  if (!ids.length) return
  const struck = struckSet(s)
  const m = s.marks
  if (ids.every((i) => struck.has(i))) {
    const hit = (w: number[]) => w.some((i) => ids.includes(i))
    setMarks({
      manual: m.manual.filter((i) => !ids.includes(i)),
      fillers: m.fillers.map((f) => (f.on && hit(f.w) ? { ...f, on: false } : f)),
      retakes: m.retakes.map((r) => (r.on && hit(Array.from({ length: r.w1 - r.w0 }, (_, k) => r.w0 + k)) ? { ...r, on: false } : r)),
    })
  } else {
    setMarks({ ...m, manual: [...new Set([...m.manual, ...ids])].sort((a, b) => a - b) })
  }
}

/** «Убрать все» паразиты вида kinds (или вернуть, если все уже убраны) */
export function toggleFillers(kinds: ('sound' | 'word' | 'link')[]) {
  const m = pe().marks
  const list = m.fillers.filter((f) => kinds.includes(f.kind))
  if (!list.length) return
  const on = !list.every((f) => f.on)
  setMarks({ ...m, fillers: m.fillers.map((f) => (kinds.includes(f.kind) ? { ...f, on } : f)) })
}

/** «Убрать дубли» (или вернуть все) */
export function toggleRetakes() {
  const m = pe().marks
  if (!m.retakes.length) return
  const on = !m.retakes.every((r) => r.on)
  setMarks({ ...m, retakes: m.retakes.map((r) => ({ ...r, on })) })
}

/** Один дубль: клик по его метке */
export function toggleRetake(i: number) {
  const m = pe().marks
  if (!m.retakes[i]) return
  setMarks({ ...m, retakes: m.retakes.map((r, j) => (j === i ? { ...r, on: !r.on } : r)) })
}

/** Клик по красной разметке слов на волне: вернуть эти слова */
export function restoreTextCut(i: number) {
  const k = pe().textCuts[i]
  if (k) strikeWords(k.w0, k.w1)
}

/** Край выреза слов на волне: по кадрам, не дальше соседних слов, не короче кадра. */
export function setTextCutEdge(i: number, edge: 'a' | 'b', t: number) {
  const s = pe()
  const c = s.clipId ? ed().clips.find((x) => x.id === s.clipId) : null
  const k = s.textCuts[i]
  if (!c || !k || !s.words) return
  const d = c.start - s.at
  const f = 1 / fps()
  const v = Math.round((t - d) * fps()) / fps()
  const prev = s.words[k.w0 - 1]
  const next = s.words[k.w1 + 1]
  const lo = edge === 'a' ? Math.max(c.start - d, prev ? s.at + prev.t1 : -Infinity) : k.a + f
  const hi = edge === 'a' ? k.b - f : Math.min(clipEnd(c) - d, next ? s.at + next.t0 : Infinity)
  const x = Math.max(lo, Math.min(hi, v))
  if (Math.abs(x - k[edge]) < 1e-9) return
  const key = `${k.w0}-${k.w1}`
  usePauseEditor.setState({ textEdges: { ...s.textEdges, [key]: { ...s.textEdges[key], [edge]: x } }, textCuts: s.textCuts.map((y, j) => (j === i ? { ...y, [edge]: x } : y)) })
}

/** Начать сдвиг края: шаг отмены текста */
export const beginTextEdge = () => remember()

/** Клик по слову: плейхед на его начало */
export function seekWord(i: number) {
  const s = pe()
  const c = s.clipId ? ed().clips.find((x) => x.id === s.clipId) : null
  const w = s.words?.[i]
  if (!c || !w) return
  playback.seek(c.start + w.t0 + 1e-4)
}

function replan() {
  const id = pe().clipId
  const c = id && pauseSource(id)
  if (!c || !levels) return
  const cuts = pauseCuts(c, levels.lv, pe().opts, fps()).map((k) => ({ ...k, on: !off.some((x) => overlaps(k, x)) }))
  usePauseEditor.setState({ cuts, at: c.start })
}

/** Настройки меняют разметку сразу; «Речь» после «По громкости» — нужен детектор речи, он досчитается. */
export function setPauseOptions(patch: Partial<PauseOptions>) {
  usePauseEditor.setState((s) => ({ opts: { ...s.opts, ...patch } }))
  if (playback.auditioning) playback.pause()
  if (pe().opts.mode === 'speech' && levels && !levels.lv.probs) void analyze()
  else replan()
}

export const setAllTracks = (allTracks: boolean) => {
  if (playback.auditioning) playback.pause()
  usePauseEditor.setState({ allTracks })
}

/** Вырезы на месте слоя сейчас: паузы и вычеркнутое; слой сдвинули — разметка с ним. */
export function liveCuts(s: PauseEditor = pe()): EditCut[] {
  const c = s.clipId ? ed().clips.find((x) => x.id === s.clipId) : null
  const d = c ? c.start - s.at : 0
  const all: EditCut[] = [...s.cuts, ...s.textCuts.map(({ w0: _a, w1: _b, ...k }) => k)]
  return d ? all.map((k) => ({ ...k, a: k.a + d, b: k.b + d })) : all
}

/** Клик по полосе: снять паузу или вернуть. */
export function toggleCut(i: number) {
  const k = pe().cuts[i]
  if (!k) return
  if (playback.auditioning) playback.pause()
  remember()
  if (k.on) off.push({ a: k.a, b: k.b })
  else off = off.filter((x) => !overlaps(k, x))
  usePauseEditor.setState((s) => ({ cuts: s.cuts.map((x, j) => (j === i ? { ...x, on: !x.on } : x)) }))
}

/** Край полосы: t — время таймлайна; по кадрам, не дальше соседних полос и краёв слоя, не короче кадра. */
export function setCutEdge(i: number, edge: 'a' | 'b', t: number) {
  const s = pe()
  const c = s.clipId ? ed().clips.find((x) => x.id === s.clipId) : null
  const k = s.cuts[i]
  if (!c || !k) return
  const d = c.start - s.at
  const f = 1 / fps()
  const v = Math.round((t - d) * fps()) / fps()
  const lo = edge === 'a' ? Math.max(c.start - d, s.cuts[i - 1]?.b ?? -Infinity) : k.a + f
  const hi = edge === 'a' ? k.b - f : Math.min(clipEnd(c) - d, s.cuts[i + 1]?.a ?? Infinity)
  const x = Math.max(lo, Math.min(hi, v))
  if (Math.abs(x - k[edge]) < 1e-9) return
  usePauseEditor.setState({ cuts: s.cuts.map((y, j) => (j === i ? { ...y, [edge]: x } : y)) })
}

/** Итог разметки: пауз, вычеркнутых слов и насколько короче */
export const pauseTotal = (s: PauseEditor) => {
  const struck = struckSet(s).size
  return { count: s.cuts.filter((k) => k.on).length, words: struck, seconds: planTotal([...s.cuts, ...s.textCuts]).seconds }
}

/** «Прослушать»: с плейхеда, если он на слое, иначе с начала слоя; повторное нажатие — стоп. */
export function listenPauses() {
  if (playback.auditioning) return playback.pause()
  const s = pe()
  const c = s.clipId ? ed().clips.find((x) => x.id === s.clipId) : null
  if (!c) return
  const cuts = mergeCuts(liveCuts(s).filter((k) => k.on), fps())
  const t = ed().time
  const from = t >= c.start && t < clipEnd(c) - 0.1 ? t : c.start
  playback.audition({ cuts, tracks: planTracks({ clipId: c.id, cuts: [] }, s.allTracks), join: JOIN_FADE }, from)
}

export function applyPauses() {
  const s = pe()
  if (!s.clipId) return
  if (playback.auditioning) playback.pause()
  const total = pauseTotal(s)
  const r = applyEditPlan({ clipId: s.clipId, cuts: liveCuts(s) }, { allTracks: s.allTracks })
  closePauses()
  const what = [total.count ? `пауз: ${total.count}` : '', total.words ? `слов: ${total.words}` : ''].filter(Boolean).join(', ')
  if (r.count) notify(`Убрано ${what} · ролик короче на ${seconds(r.seconds)}`)
}

/** 23,4 с */
export const seconds = (v: number) => `${v.toFixed(1).replace('.', ',')} с`

/** Слой обрезали или удалили, пока окно открыто: разметка посчитана для другого куска звука */
export function initPauseSync() {
  return useEditor.subscribe((s, prev) => {
    const id = pe().clipId
    if (!id || s.clips === prev.clips) return
    if (!s.clips.some((c) => c.id === id)) return closePauses()
    if (levels && pe().phase === 'idle' && rangeKey(id) !== levels.key) {
      // Другой кусок звука — другие слова: текст распознаётся заново (или берётся из субтитров)
      spoken = null
      resetUndo()
      usePauseEditor.setState({ ...NO_TEXT })
      void analyze()
    }
  })
}
