/// Окно «Субтитры»: черновик документа, распознавание и «Готово». До «Готово» проект не меняется:
/// вся работа в окне — один шаг отмены.
import { create } from 'zustand'
import { compoundParts, isCompound } from './compound'
import { notify, useEditor } from '../store/editor'
import { playback } from './playback'
import { hasSound, srcEnd } from './project'
import { recognize, cancelRecognition, type SpeechLang, type SpeechPart, type SpeechProgress } from './speech'
import { addSubtitleFolder, autoBreaks, DEFAULT_SUB_LAYOUT, displayOf, placementOf, isSubtitleFolder, layoutFolder, newWordId, syncSubtitles, withDisplay } from './subtitles'
import { batchHistory } from './history'
import { effectiveLocked } from './tree'
import type { ModelPack } from './modelFiles'
import type { Clip, SourceClip, SubtitleDisplay, SubtitleDoc } from './types'

export interface SubEditor {
  open: boolean
  /** Правим существующую папку; null — новая */
  folderId: string | null
  /** Клипы-источники речи, по времени */
  sources: string[]
  /** Начало папки на таймлайне, с: от него считаются слова */
  origin: number
  lang: SpeechLang
  preview: { doc: SubtitleDoc; time: number } | null
  doc: SubtitleDoc | null
  /** Текст правили после распознавания */
  edited: boolean
  phase: 'idle' | 'running' | 'error'
  progress: SpeechProgress | null
  /** Когда началась текущая стадия: для оставшегося времени */
  stageAt: number
  error: string | null
  /** Время превью во времени папки, с */
  time: number
  playing: boolean
  /** Остановить проигрывание здесь (конец фразы при клике по слову) */
  stopAt: number | null
  /** Растёт при каждом переходе: превью ставит звук на time */
  seek: number
  /** Длина окна времени, с */
  span: number
  findOpen: boolean
  find: string
  replace: string
}

const CLOSED: SubEditor = { open: false, folderId: null, sources: [], origin: 0, lang: 'auto', preview: null, doc: null, edited: false, phase: 'idle', progress: null, stageAt: 0, error: null, time: 0, playing: false, stopAt: null, seek: 0, span: 0, findOpen: false, find: '', replace: '' }

export const useSubEditor = create<SubEditor>(() => CLOSED)

const ed = () => useEditor.getState()
const se = () => useSubEditor.getState()

export const packsFor = (lang: SpeechLang): ModelPack[] => (lang === 'ru' ? ['speech-vad', 'speech-ru'] : lang === 'en' ? ['speech-vad', 'speech-en', 'speech-align'] : ['speech-vad', 'speech-ru'])

/** Клипы со звуком, из которых можно сделать субтитры. Составной клип — это его части. */
export function speechSources(ids: string[]): SourceClip[] {
  const { clips, assets } = ed()
  const parts = new Set(ids.flatMap((id) => {
    const c = clips.find((x) => x.id === id)
    return isCompound(c) ? compoundParts(clips, c).map((p) => p.id) : [id]
  }))
  return clips.filter((c): c is SourceClip => parts.has(c.id) && (c.kind === 'video' || c.kind === 'audio') && hasSound(c, assets)).sort((a, b) => a.start - b.start)
}

export function openSubtitles(ids: string[]) {
  const src = speechSources(ids)
  if (!src.length) return notify('В выбранном нет звука — субтитрам не из чего взяться')
  playback.pause()
  const origin = Math.min(...src.map((c) => c.start))
  const span = Math.max(...src.map((c) => c.start + c.duration)) - origin
  useSubEditor.setState({ ...CLOSED, open: true, sources: src.map((c) => c.id), origin, span, time: 0 })
}

/** Правка готовой папки: черновик — копия её документа. */
export function openFolder(id: string) {
  const g = ed().clips.find((c) => c.id === id)
  if (!isSubtitleFolder(g)) return
  playback.pause()
  const { clips } = ed()
  const alive = g.subtitles.source.clipIds.filter((cid) => clips.some((c) => c.id === cid))
  const onRows = clips.filter((c) => g.subtitles.source.tracks.includes(c.track) && c.start < g.start + g.duration && c.start + c.duration > g.start).map((c) => c.id)
  const sources = speechSources(alive.length ? alive : onRows).map((c) => c.id)
  useSubEditor.setState({ ...CLOSED, open: true, folderId: id, sources, origin: g.start, span: g.duration, doc: structuredClone(g.subtitles), lang: g.subtitles.lang })
}

export function closeSubtitles() {
  cancelRecognition()
  useSubEditor.setState(CLOSED)
  playback.preview(ed().time)
}

/** Куски файлов под распознавание: каждый клип с его обрезкой и местом во времени папки. */
export function subtitleParts(sources: Clip[], origin: number): SpeechPart[] {
  const { assets } = ed()
  return sources.flatMap((c): SpeechPart[] => {
    if (c.kind !== 'video' && c.kind !== 'audio') return []
    const a = assets[c.assetId]
    if (!a || (a.kind !== 'video' && a.kind !== 'audio')) return []
    return [{ file: a.file, from: c.srcIn, to: srcEnd(c), offset: c.start - origin, speed: c.speed }]
  })
}

export function recognizedDoc(sources: Clip[], r: NonNullable<Awaited<ReturnType<typeof recognize>>>, settings?: SubtitleDisplay): SubtitleDoc {
  const words = r.words.map(w => ({ id: newWordId(), text: w.text, t0: w.t0, t1: w.t1, conf: w.conf }))
  const display = settings ?? { ...displayOf({}), layout: { ...DEFAULT_SUB_LAYOUT }, placement: { ...placementOf(ed().project), ...(ed().overlay.zone !== 'all' ? { zone: ed().overlay.zone } : {}) } }
  return { lang: r.lang, model: r.model, words, breaks: autoBreaks(words, display.maxWords, display.layout),
    source: { clipIds: sources.map(c => c.id), tracks: [...new Set(sources.map(c => c.track))] }, display }
}

export async function runRecognition(lang = se().lang) {
  const s = se()
  const sources = ed().clips.filter((c) => s.sources.includes(c.id))
  const parts = subtitleParts(sources, s.origin)
  if (!parts.length) return notify('Файл звука не найден')
  useSubEditor.setState({ lang, phase: 'running', progress: null, error: null, stageAt: performance.now() })
  try {
    const r = await recognize(parts, lang, (p) => {
      const prev = se().progress
      useSubEditor.setState({ progress: p, ...(prev?.stage !== p.stage ? { stageAt: performance.now() } : {}) })
    })
    if (!r) return
    const doc = recognizedDoc(sources, r, se().doc?.display)
    if (!doc.words.length) return useSubEditor.setState({ phase: 'error', progress: null, error: `Речи не нашлось: в звуке ${sources.length > 1 ? 'этих слоёв' : 'слоя'} только тишина или музыка. Если речь есть — проверь, тот ли слой выбран, и выбери язык вручную.` })
    useSubEditor.setState({ doc, phase: 'idle', progress: null, edited: false, lang: lang === 'auto' ? 'auto' : r.lang })
  } catch (e) {
    const pack = (e as { pack?: ModelPack }).pack
    useSubEditor.setState({ phase: pack ? 'idle' : 'error', progress: null, error: pack ? null : e instanceof Error ? e.message : String(e) })
  }
}

export function cancelRun() {
  cancelRecognition()
  useSubEditor.setState({ phase: 'idle', progress: null })
}

/** Правка черновика из окна. */
export function setDoc(doc: SubtitleDoc) {
  useSubEditor.setState({ doc, edited: true })
}

export function changeSubtitleDisplay(id: string, patch: Partial<SubtitleDisplay>) {
  const { clips, project } = ed()
  const g = clips.find(c => c.id === id)
  if (!isSubtitleFolder(g) || effectiveLocked(clips, g)) return
  batchHistory(() => useEditor.setState({ clips: layoutFolder(clips, id, withDisplay(g.subtitles, patch), project) }))
}

/** «Готово»: новая папка над исходником или новые фразы в той же папке — одним шагом отмены. */
export function applySubtitles() {
  const s = se()
  if (!s.doc || !s.doc.words.length) return closeSubtitles()
  const { clips, project } = ed()
  if (s.folderId && clips.some((c) => c.id === s.folderId)) {
    useEditor.setState({ clips: layoutFolder(clips, s.folderId, s.doc, project), selection: [s.folderId] })
  } else {
    const sources = clips.filter((c) => s.sources.includes(c.id))
    const out = addSubtitleFolder(clips, s.doc, sources, project)
    useEditor.setState({ clips: out.clips, selection: [out.id] })
  }
  closeSubtitles()
}

// ---------------- превью ----------------

export const seekSub = (t: number) => useSubEditor.setState((s) => ({ time: Math.max(0, Math.min(s.span, t)), seek: s.seek + 1, stopAt: null }))

/** Клик по слову: звук с его начала до конца фразы. */
export const playFrom = (t: number, stopAt: number | null = null) => useSubEditor.setState((s) => ({ time: Math.max(0, t), seek: s.seek + 1, playing: true, stopAt }))

export const togglePlay = () => useSubEditor.setState((s) => ({ playing: !s.playing, stopAt: null, ...(s.time >= s.span - 0.05 ? { time: 0, seek: s.seek + 1 } : {}) }))

// ---------------- обратная запись ----------------

let syncing = false
let started = false

/**
 * Любая правка слоёв мимо окна (текст фразы в инспекторе или на холсте, сдвиг, растяжение, удаление, разрез фразы)
 * сразу пишется в документ папки, и фразы строятся заново — в том же шаге отмены.
 */
export function initSubtitleSync() {
  if (started) return
  started = true
  useEditor.subscribe((s, p) => {
    if (syncing || s.clips === p.clips) return
    const out = syncSubtitles(p.clips, s.clips, s.project)
    if (!out) return
    syncing = true
    try {
      useEditor.setState({ clips: out })
    } finally {
      syncing = false
    }
  })
}
