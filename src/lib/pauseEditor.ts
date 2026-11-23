/// Окно «Черновой монтаж»: анализ звука слоя, разметка пауз на его волне, «Прослушать» и «Применить».
/// Разметка — состояние окна, не проекта: в историю не идёт и снимается при закрытии.
import { create } from 'zustand'
import { notify, useEditor } from '../store/editor'
import { analyzeClip, applyEditPlan, JOIN_FADE, PAUSE_DEFAULTS, pauseCuts, pauseSource, planTotal, planTracks, type EditCut, type PauseOptions } from './autoEdit'
import { playback } from './playback'
import { clipEnd } from './project'
import { cancelRecognition, type SoundLevels, type SpeechProgress } from './speech'
import type { ModelPack } from './modelFiles'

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
}

const CLOSED: PauseEditor = { clipId: null, phase: 'idle', progress: null, error: null, missing: null, opts: PAUSE_DEFAULTS, allTracks: true, cuts: [], at: 0 }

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

export function openPauses(clipId: string) {
  const c = pauseSource(clipId)
  if (!c) return notify('В этом слое нет звука — паузам неоткуда взяться')
  playback.pause()
  off = []
  levels = null
  usePauseEditor.setState({ ...CLOSED, opts: pe().opts, allTracks: pe().allTracks, clipId, at: c.start })
  void analyze()
}

export function closePauses() {
  if (pe().phase === 'running') cancelRecognition()
  if (playback.auditioning) playback.pause()
  levels = null
  off = []
  usePauseEditor.setState({ ...CLOSED, opts: pe().opts, allTracks: pe().allTracks })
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

/** Вырезы на месте слоя сейчас: слой сдвинули — разметка с ним. */
export function liveCuts(s: PauseEditor = pe()): EditCut[] {
  const c = s.clipId ? ed().clips.find((x) => x.id === s.clipId) : null
  const d = c ? c.start - s.at : 0
  return d ? s.cuts.map((k) => ({ ...k, a: k.a + d, b: k.b + d })) : s.cuts
}

/** Клик по полосе: снять паузу или вернуть. */
export function toggleCut(i: number) {
  const k = pe().cuts[i]
  if (!k) return
  if (playback.auditioning) playback.pause()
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

/** Итог разметки */
export const pauseTotal = (s: PauseEditor) => planTotal(s.cuts)

/** «Прослушать»: с плейхеда, если он на слое, иначе с начала слоя; повторное нажатие — стоп. */
export function listenPauses() {
  if (playback.auditioning) return playback.pause()
  const s = pe()
  const c = s.clipId ? ed().clips.find((x) => x.id === s.clipId) : null
  if (!c) return
  const cuts = liveCuts(s).filter((k) => k.on)
  const t = ed().time
  const from = t >= c.start && t < clipEnd(c) - 0.1 ? t : c.start
  playback.audition({ cuts, tracks: planTracks({ clipId: c.id, cuts }, s.allTracks), join: JOIN_FADE }, from)
}

export function applyPauses() {
  const s = pe()
  if (!s.clipId) return
  if (playback.auditioning) playback.pause()
  const r = applyEditPlan({ clipId: s.clipId, cuts: liveCuts(s) }, { allTracks: s.allTracks })
  closePauses()
  if (r.count) notify(`Убрано пауз: ${r.count} · ролик короче на ${seconds(r.seconds)}`)
}

/** 23,4 с */
export const seconds = (v: number) => `${v.toFixed(1).replace('.', ',')} с`

/** Слой обрезали или удалили, пока окно открыто: разметка посчитана для другого куска звука */
export function initPauseSync() {
  return useEditor.subscribe((s, prev) => {
    const id = pe().clipId
    if (!id || s.clips === prev.clips) return
    if (!s.clips.some((c) => c.id === id)) return closePauses()
    if (levels && pe().phase === 'idle' && rangeKey(id) !== levels.key) void analyze()
  })
}
