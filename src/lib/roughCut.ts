/// Черновой монтаж по тексту: слова слоя и план вырезов (паузы, паразиты, дубли) без окна — для окна и команд MCP.
/// Слова берутся из папки субтитров по тому же звуку, иначе распознаются; на время сессии — в памяти по файлу и обрезке.
import { useEditor } from '../store/editor'
import { analyzeClip, PAUSE_DEFAULTS, pauseCuts, pauseSource, type EditCut, type EditPlan, type PauseOptions } from './autoEdit'
import { clipEnd } from './project'
import { findFillers, findRetakes, withSounds, wordCut, type RoughWord } from './roughText'
import { recognize, type SoundLevels, type SpeechLang, type SpeechProgress } from './speech'
import { isSubtitleFolder } from './subtitles'
import type { SourceClip } from './types'

const st = () => useEditor.getState()

export interface ClipWords {
  /** Слова от начала слоя, с (звуки раздумья ещё не добавлены) */
  words: RoughWord[]
  lang: 'ru' | 'en'
  /** Откуда: папка субтитров (без распознавания) или распознавание */
  from: 'subtitles' | 'speech'
}

const cache = new Map<string, ClipWords>()
export const clearWordCache = () => cache.clear()
const keyOf = (c: SourceClip) => `${c.assetId}|${c.srcIn}|${c.duration}`

/**
 * Слова из готовой папки субтитров, если она по звуку этого слоя: слой среди её источников или на её строке
 * и во времени папки. Импорт SRT не годится — время слов там поделено по длине, а не распознано.
 */
export function subtitleWords(c: SourceClip): ClipWords | null {
  const { clips } = st()
  const end = clipEnd(c)
  for (const g of clips) {
    if (!isSubtitleFolder(g) || g.subtitles.approximate) continue
    const src = g.subtitles.source
    if (!src.clipIds.includes(c.id) && !src.tracks.includes(c.track)) continue
    if (g.start >= end || g.start + g.duration <= c.start) continue
    const words = g.subtitles.words.flatMap((w): RoughWord[] => {
      const t0 = g.start + w.t0 - c.start
      const t1 = g.start + w.t1 - c.start
      const mid = (t0 + t1) / 2
      return mid > 0 && mid < c.duration ? [{ text: w.text, t0: Math.max(0, t0), t1: Math.min(c.duration, t1) }] : []
    })
    if (words.length) return { words, lang: g.subtitles.lang, from: 'subtitles' }
  }
  return null
}

/** Слова, уже известные без распознавания: из папки субтитров или из памяти сессии. */
export const knownWords = (c: SourceClip): ClipWords | null => subtitleWords(c) ?? cache.get(keyOf(c)) ?? null

/** Слова слоя: известные или распознанные (lang — язык распознавания). null — отменено. */
export async function clipWords(c: SourceClip, lang: SpeechLang, progress: (p: SpeechProgress) => void = () => {}, fresh = false): Promise<ClipWords | null> {
  const known = fresh ? null : knownWords(c)
  if (known) return known
  const a = st().assets[c.assetId]
  if (!a || (a.kind !== 'video' && a.kind !== 'audio')) throw new Error('Файл звука не найден')
  const r = await recognize([{ file: a.file, from: c.srcIn, to: c.srcIn + c.duration, offset: 0 }], lang, progress)
  if (!r) return null
  const out: ClipWords = { words: r.words.map((w) => ({ text: w.text, t0: w.t0, t1: w.t1 })), lang: r.lang, from: 'speech' }
  cache.set(keyOf(c), out)
  return out
}

export interface TextMarks {
  /** Вычеркнуты руками: номера слов */
  manual: number[]
  fillers: (ReturnType<typeof findFillers>[number] & { on: boolean })[]
  retakes: (ReturnType<typeof findRetakes>[number] & { on: boolean })[]
}

/** Вычеркнуто ли слово: руками, паразитом или дублем */
export function struckWords(n: number, m: TextMarks): boolean[] {
  const out = new Array<boolean>(n).fill(false)
  for (const i of m.manual) if (i < n) out[i] = true
  for (const f of m.fillers) if (f.on) for (const i of f.w) out[i] = true
  for (const r of m.retakes) if (r.on) for (let i = r.w0; i < r.w1; i++) out[i] = true
  return out
}

/** Подряд вычеркнутые слова — один вырез: [первое, последнее] */
export function struckRuns(struck: boolean[]): [number, number][] {
  const out: [number, number][] = []
  for (let i = 0; i < struck.length; i++) {
    if (!struck[i]) continue
    let j = i
    while (j + 1 < struck.length && struck[j + 1]) j++
    out.push([i, j])
    i = j
  }
  return out
}

/** Вырезы вычеркнутого, на таймлайне (слой начинается в start). Вид выреза — по тому, что вычеркнуло. */
export function textCuts(words: RoughWord[], m: TextMarks, lv: SoundLevels, c: Pick<SourceClip, 'duration'>, start: number, fps: number): (EditCut & { w0: number; w1: number })[] {
  const struck = struckWords(words.length, m)
  const manual = new Set(m.manual)
  return struckRuns(struck).map(([i, j]) => {
    const { a, b } = wordCut(words, i, j, lv, c.duration, start, fps)
    const ids = Array.from({ length: j - i + 1 }, (_, k) => i + k)
    const kind = ids.some((k) => manual.has(k)) ? 'manual' : m.retakes.some((r) => r.on && r.w0 <= i && r.w1 > i) ? 'retake' : 'filler'
    return { a: start + a, b: start + b, kind, on: true, text: ids.map((k) => words[k].text).join(' '), w0: i, w1: j }
  })
}

export interface RoughOptions {
  /** Паузы: настройки M1, false — не искать */
  pauses: Partial<PauseOptions> | false
  /** Звуки раздумья («э», «эм», «мм») */
  fillers: boolean
  /** Связки «ну», «короче», «типа», «как бы» — только с паузой рядом */
  links: boolean
  /** Дубли: фраза сказана два раза подряд — первый раз вырезается */
  retakes: boolean
  lang: SpeechLang
}

export const ROUGH_DEFAULTS: RoughOptions = { pauses: {}, fillers: true, links: false, retakes: true, lang: 'auto' }

/**
 * План чернового монтажа слоя для команд: паузы, паразиты, дубли — включённые куски таймлайна с видом и текстом.
 * Без окна. null — слой без звука или отменено.
 */
export async function planRoughCut(clipId: string, options: Partial<RoughOptions> = {}): Promise<(EditPlan & { words: RoughWord[] }) | null> {
  const o = { ...ROUGH_DEFAULTS, ...options }
  const c = pauseSource(clipId)
  if (!c) return null
  const lv = await analyzeClip(c, true)
  if (!lv) return null
  const fps = st().project.fps || 30
  const cuts: EditCut[] = o.pauses ? pauseCuts(c, lv, { ...PAUSE_DEFAULTS, ...o.pauses }, fps) : []
  let words: RoughWord[] = []
  if (o.fillers || o.links || o.retakes) {
    const cw = await clipWords(c, o.lang)
    if (!cw) return null
    words = withSounds(cw.words, lv, c.duration)
    const marks: TextMarks = {
      manual: [],
      fillers: findFillers(words, o.links).filter((f) => (f.kind === 'link' ? o.links : o.fillers)).map((f) => ({ ...f, on: true })),
      retakes: o.retakes ? findRetakes(words).map((r) => ({ ...r, on: true })) : [],
    }
    cuts.push(...textCuts(words, marks, lv, c, c.start, fps).map(({ w0: _a, w1: _b, ...k }) => k))
  }
  return { clipId, cuts: cuts.sort((x, y) => x.a - y.a), words: words.map((w) => ({ ...w, t0: w.t0 + c.start, t1: w.t1 + c.start })) }
}
