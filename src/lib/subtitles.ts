/// Субтитры: документ слов у папки — источник истины, фразы-клипы строятся из него.
/// Правка фразы в окне, в инспекторе, на холсте или на таймлайне пишется обратно в документ одними правилами:
/// заменённое слово сохраняет время, новое делит время соседа, удалённое уносит своё.
import { clipEnd, clipTime, hasSource, newGroupClip, newId, newTextClip, srcTime, textName } from './project'
import { effectiveZone, isVertical, safeRects, SAFE_MARGINS } from './overlays'
import { propDef, defValue, WORD_DEFS } from './props'
import { measureText, textParams } from '../render/text'
import { normalize, siblingRows, trackIndex } from './tracks'
import { pickColor } from './objectColors'
import { HESITATIONS, HESITATIONS_EN, plainWord } from './fillers'
import { applyMat4, invMat4, worldMat4 } from './transform'
import { makeAnim } from './enterExit'
import { newKeyId } from './anim'
import { snapToFrame } from './timecode'
import { effectiveLocked } from './tree'
import type { Clip, GroupClip, Project, SourceClip, SubtitleDisplay, SubtitleDoc, SubtitleMode, SubtitleLayout, SubtitlePlacement, SubWord, TextClip, TextWord } from './types'

export const SUB_MODES: { value: SubtitleMode; label: string }[] = [
  { value: 'phrase', label: 'Фраза' }, { value: 'word', label: 'По слову' },
  { value: 'accumulate', label: 'Накопление' }, { value: 'highlight', label: 'Подсветка' },
  { value: 'both', label: 'Накопление + подсветка' },
]
export const DEFAULT_SUB_LAYOUT: SubtitleLayout = { lines: 2, chars: 32, pause: 0.6, sentences: true, commas: false, punctuation: 'keep', casing: 'keep', fillers: false }
export const layoutOf = (doc: SubtitleDoc) => ({ ...DEFAULT_SUB_LAYOUT, ...doc.display?.layout })
export const placementOf = (project: Pick<Project, 'width' | 'height'>): SubtitlePlacement => ({ edge: 'bottom', offset: 0, width: 0.88, zone: isVertical(project) ? 'reels' : 'titles' })
export const displayOf = (doc: Pick<SubtitleDoc, 'display'>): SubtitleDisplay => doc.display ?? { mode: 'phrase', maxWords: 5, props: {}, enter: null, exit: null }
export const highlighting = (mode: SubtitleMode) => mode === 'highlight' || mode === 'both'
export const accumulating = (mode: SubtitleMode) => mode === 'accumulate' || mode === 'both'

/** Меняется только настройка; личные значения фраз при перестройке остаются. */
export function withDisplay(doc: SubtitleDoc, patch: Partial<SubtitleDisplay>): SubtitleDoc {
  const display = { ...displayOf(doc), ...patch }
  return { ...doc, display, ...(patch.maxWords !== undefined || patch.layout ? { breaks: autoBreaks(doc.words, display.maxWords, display.layout) } : {}) }
}

/** Пауза, после которой фраза кончается и экран пустеет */
export const PAUSE = 0.6
export const MAX_WORDS = 5
export const LINE_CHARS = 32
/**
 * Слова ниже этой уверенности подчёркнуты в окне: их стоит проверить. Порог свой у модели, по замеру S1 на FLEURS:
 * GigaAM 0,7 — подчёркнуто 13% ошибок и 3,6% верных слов (при 0,8 — уже 9% верных, пунктир на каждом «о» и «а»);
 * Parakeet 0,9 — 29% ошибок и 2% верных.
 */
export const doubtOf = (model: string) => (model.startsWith('parakeet') ? 0.9 : 0.7)

const EPS = 1e-6
const sentenceEnd = (w: string) => /[.!?…]["»”')\]]*$/.test(w)
export const tokens = (text: string) => text.split(/\s+/).filter(Boolean)

/** Строки фразы: одна, если влезает; иначе две с разрывом там, где длинная из них короче всего. */
export function lineSplit(texts: string[], layout?: SubtitleLayout): string[] {
  if (layout) return balancedLines(texts, layout)
  const one = texts.join(' ')
  if (one.length <= LINE_CHARS || texts.length < 2) return [one]
  let best = 1
  let bestLen = Infinity
  for (let k = 1; k < texts.length; k++) {
    const len = Math.max(texts.slice(0, k).join(' ').length, texts.slice(k).join(' ').length)
    if (len < bestLen) [best, bestLen] = [k, len]
  }
  return [texts.slice(0, best).join(' '), texts.slice(best).join(' ')]
}

const fits = (texts: string[]) => texts.length === 1 || lineSplit(texts).every((l) => l.length <= LINE_CHARS)

/** Служебные слова, которые читаются со следующим: фраза ими не кончается */
const CLINGY = new Set(['а', 'и', 'но', 'да', 'или', 'в', 'во', 'на', 'к', 'ко', 'с', 'со', 'о', 'об', 'у', 'за', 'по', 'из', 'от', 'до', 'не', 'ни', 'что', 'чтобы', 'как', 'the', 'a', 'an', 'to', 'of', 'in', 'on', 'at', 'and', 'or', 'but', 'for', 'with', 'from', 'by'])
const clingy = (w: string) => !/[.,!?;:…—–]$/.test(w) && CLINGY.has(w.toLowerCase().replace(/[^\p{L}]/gu, ''))
const softEnd = (w: string) => /[,;:—–]["»”')\]]*$/.test(w)

/**
 * Деление на фразы по умолчанию: до 5 слов и двух строк по 32 знака, разрыв на паузе и на конце предложения.
 * Когда фраза упёрлась в предел, разрыв переносится назад на запятую, а служебное слово уходит в следующую фразу.
 */
export function autoBreaks(words: SubWord[], maxWords = MAX_WORDS, layout?: SubtitleLayout): number[] {
  if (layout) return configuredBreaks(words, maxWords, layout)
  const out = words.length ? [0] : []
  let i = 1
  while (i < words.length) {
    const from = out[out.length - 1]
    const prev = words[i - 1]
    if (words[i].t0 - prev.t1 > PAUSE || sentenceEnd(prev.text)) {
      out.push(i++)
      continue
    }
    if (i - from < maxWords && fits(words.slice(from, i + 1).map((w) => w.text))) {
      i++
      continue
    }
    let k = i
    for (let j = i; j >= from + 2; j--) if (softEnd(words[j - 1].text)) { k = j; break }
    while (k - 1 > from && clingy(words[k - 1].text)) k--
    out.push(k)
    i = k + 1
  }
  return out
}

/** Фразы документа: [первое слово, после последнего). */
export function ranges(doc: Pick<SubtitleDoc, 'words' | 'breaks'>): [number, number][] {
  return doc.breaks.map((b, i) => [b, doc.breaks[i + 1] ?? doc.words.length])
}

export interface PhraseSlot {
  from: number
  to: number
  /** Границы клипа на таймлайне, с, на сетке кадров */
  start: number
  end: number
}

/** Разбивка показа не меняет ручные границы документа и не выглядит для обратной записи как разрез клипа. */
export function displayRanges(doc: SubtitleDoc): [number, number][] {
  const d = displayOf(doc)
  const source: [number, number][] = d.mode === 'word' && doc.words.length ? [[0, doc.words.length]] : ranges(doc)
  return source.flatMap(([from, to]): [number, number][] => {
    if (d.mode !== 'word') {
      const n = highlighting(d.mode) ? d.maxWords : Infinity
      const out: [number, number][] = []
      for (let a = from; a < to; a += n) out.push([a, Math.min(to, a + n)])
      return out
    }
    const out: [number, number][] = []
    for (let a = from; a < to;) {
      let b = a + 1
      while (b < to && doc.words[b].t0 - doc.words[a].t0 < 0.18 - EPS) b++
      out.push([a, b])
      a = b
    }
    return out
  })
}

/**
 * Где стоят фразы на таймлайне. Начало — кадр, в котором звучит первое слово: фраза не опаздывает.
 * Пауза до следующей короче PAUSE — фраза держится до неё (экран не мигает), иначе уходит с последним словом.
 */
export function slots(doc: SubtitleDoc, origin: number, fps: number): PhraseSlot[] {
  let r = displayRanges(doc)
  const word = displayOf(doc).mode === 'word'
  const frameOf = (i: number) => Math.floor((origin + doc.words[i].t0) * fps + 1e-3)
  if (word) {
    const joined: [number, number][] = []
    for (const range of r) {
      const last = joined.at(-1)
      if (last && frameOf(range[0]) - frameOf(last[0]) < Math.ceil(0.18 * fps - EPS)) last[1] = range[1]
      else joined.push([...range])
    }
    r = joined
  }
  const a: number[] = []
  for (const [from] of r) a.push(Math.max(frameOf(from), (a[a.length - 1] ?? -Infinity) + 1))
  return r.map(([from, to], i) => {
    const last = Math.max(doc.words[to - 1].t1, word ? doc.words[from].t0 + 0.18 : -Infinity)
    const next = r[i + 1] ? doc.words[r[i + 1][0]].t0 : Infinity
    const held = !doc.approximate && next - last <= layoutOf(doc).pause
    const end = (word ? Math.ceil : Math.round)((origin + last) * fps - (word ? EPS : 0))
    const b = held ? a[i + 1] : Math.min(a[i + 1] ?? Infinity, Math.max(a[i] + 1, end))
    return { from, to, start: a[i] / fps, end: b / fps }
  })
}

// ---------------- правка слов ----------------

let wordCounter = 0
export const newWordId = () => `w${Date.now().toString(36)}${(++wordCounter).toString(36)}`

const weight = (w: string) => Math.max(1, w.replace(/[^\p{L}\p{N}]/gu, '').length)

/** Делит отрезок между словами по их длине: длинное слово звучит дольше. */
function share(t0: number, t1: number, texts: string[]): [number, number][] {
  const total = texts.reduce((a, w) => a + weight(w), 0)
  let acc = 0
  return texts.map((w) => {
    const a = t0 + ((t1 - t0) * acc) / total
    acc += weight(w)
    return [a, t0 + ((t1 - t0) * acc) / total]
  })
}

/** Общие слова по порядку (LCS по точному тексту): пары [старое, новое]. */
function common(a: string[], b: string[]): [number, number][] {
  const n = a.length
  const m = b.length
  const d: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) d[i][j] = a[i] === b[j] ? d[i + 1][j + 1] + 1 : Math.max(d[i + 1][j], d[i][j + 1])
  const out: [number, number][] = []
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (a[i] === b[j]) out.push([i++, j++])
    else if (d[i + 1][j] >= d[i][j + 1]) i++
    else j++
  }
  return out
}

/**
 * Новый текст на месте старых слов. Совпавшие слова остаются собой. Между совпадениями:
 * слов столько же — заменены по порядку и сохраняют время; меньше — лишние старые удалены с их временем;
 * больше — последнее старое делит своё время с добавленными, а вставка без старых делит время соседа.
 */
export function editWords(old: SubWord[], texts: string[]): SubWord[] {
  const pairs = [...common(old.map((w) => w.text), texts), [old.length, texts.length] as [number, number]]
  const out: SubWord[] = []
  /** номер в out слова, чьё время делит вставка без старых: [номер, вставка перед ним] */
  const pending: { at: number; words: string[]; before: boolean }[] = []
  let i = 0
  let j = 0
  for (const [pi, pj] of pairs) {
    const o = old.slice(i, pi)
    const nw = texts.slice(j, pj)
    if (o.length && nw.length) {
      const keep = nw.length > o.length ? o.length - 1 : nw.length
      for (let k = 0; k < keep; k++) out.push({ ...o[k], text: nw[k], conf: nw[k] === o[k].text ? o[k].conf : 1 })
      if (nw.length > o.length) {
        const last = o[o.length - 1]
        const rest = nw.slice(keep)
        share(last.t0, last.t1, rest).forEach(([a, b], k) => out.push({ id: k ? newWordId() : last.id, text: rest[k], t0: a, t1: b, conf: 1 }))
      }
    } else if (nw.length) {
      // Вставка без старых слов: делит время соседа — прошлого слова, а в самом начале — следующего
      pending.push({ at: out.length, words: nw, before: out.length === 0 })
      out.push(...nw.map((text) => ({ id: newWordId(), text, t0: 0, t1: 0, conf: 1 })))
    }
    if (pi < old.length) out.push({ ...old[pi], text: texts[pj] })
    i = pi + 1
    j = pj + 1
  }
  for (const p of pending) {
    const n = p.words.length
    const host = p.before ? p.at + n : p.at - 1
    const h = out[host]
    if (!h) {
      // Фраза была пустой: времени взять неоткуда, слова встают в точку
      continue
    }
    const parts = share(h.t0, h.t1, p.before ? [...p.words, h.text] : [h.text, ...p.words])
    const own = p.before ? parts[n] : parts[0]
    out[host] = { ...h, t0: own[0], t1: own[1] }
    p.words.forEach((_, k) => {
      const [a, b] = parts[p.before ? k : k + 1]
      out[p.at + k] = { ...out[p.at + k], t0: a, t1: b }
    })
  }
  return out
}

/** Текст фразы заменён: слова по правилам, деление остальных фраз сохраняется. Пустая фраза пропадает. */
export function setPhraseText(doc: SubtitleDoc, index: number, text: string): SubtitleDoc {
  const r = ranges(doc)[index]
  if (!r) return doc
  return setRangeText(doc, r[0], r[1], text)
}

function setRangeText(doc: SubtitleDoc, from: number, to: number, text: string): SubtitleDoc {
  const next = editWords(doc.words.slice(from, to), tokens(text))
  const d = next.length - (to - from)
  const words = [...doc.words.slice(0, from), ...next, ...doc.words.slice(to)]
  const breaks = doc.breaks.flatMap(b => b <= from ? [b] : b >= to ? [b + d] : [])
  return { ...doc, words, breaks: dedupe(breaks, words.length) }
}

/** Правка показанного текста сохраняет скрытые знаки и междометия у нетронутых слов. */
function setShownRangeText(doc: SubtitleDoc, from: number, to: number, text: string): SubtitleDoc {
  if (!doc.display?.layout) return setRangeText(doc, from, to, text)
  const shown = shownWords(doc, from, to), byId = new Map(shown.map(w => [w.id, w]))
  const raw = new Map(doc.words.slice(from, to).map(w => [w.id, w]))
  const next = editWords(shown, tokens(text)).map(w => w.text === byId.get(w.id)?.text ? { ...w, text: raw.get(w.id)!.text } : w)
  const hidden = doc.words.slice(from, to).filter(w => !byId.has(w.id))
  for (const w of hidden) {
    const index = doc.words.findIndex(x => x.id === w.id)
    const after = doc.words.slice(index + 1, to).find(x => next.some(n => n.id === x.id))
    const at = after ? next.findIndex(n => n.id === after.id) : next.length
    next.splice(at, 0, w)
  }
  const n = next.length - (to - from)
  return { ...doc, words: [...doc.words.slice(0, from), ...next, ...doc.words.slice(to)], breaks: dedupe(doc.breaks.map(b => b >= to ? b + n : b), doc.words.length + n) }
}

/** Начала фраз без повторов и пустых фраз, первая с 0. */
function dedupe(breaks: number[], n: number): number[] {
  const out: number[] = []
  for (const b of breaks) if (b < n && b !== out[out.length - 1]) out.push(b)
  if (out.length && out[0] !== 0) out[0] = 0
  return n ? out : []
}

/** Enter в середине фразы: новая фраза с k-го слова. */
export function splitPhrase(doc: SubtitleDoc, index: number, k: number): SubtitleDoc {
  const r = ranges(doc)[index]
  if (!r || k <= 0 || r[0] + k >= r[1]) return doc
  return { ...doc, breaks: [...doc.breaks.slice(0, index + 1), r[0] + k, ...doc.breaks.slice(index + 1)] }
}

/** Backspace в начале фразы: склеить с прошлой. */
export function mergePhrase(doc: SubtitleDoc, index: number): SubtitleDoc {
  if (index <= 0 || index >= doc.breaks.length) return doc
  return { ...doc, breaks: doc.breaks.filter((_, i) => i !== index) }
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export const findRegex = (find: string) => new RegExp(escape(find), 'giu')

/** Сколько раз встречается и где: номера фраз. */
export function findAll(doc: SubtitleDoc, find: string): { count: number; phrases: number[] } {
  if (!find) return { count: 0, phrases: [] }
  let count = 0
  const phrases: number[] = []
  ranges(doc).forEach(([a, b], i) => {
    const n = doc.words.slice(a, b).map((w) => w.text).join(' ').match(findRegex(find))?.length ?? 0
    if (n) phrases.push(i)
    count += n
  })
  return { count, phrases }
}

/** Найти и заменить по всему тексту; время слов — по правилам правки. */
export function replaceAll(doc: SubtitleDoc, find: string, repl: string): SubtitleDoc {
  if (!find) return doc
  let out = doc
  const r = ranges(doc)
  for (let i = r.length - 1; i >= 0; i--) {
    const text = doc.words.slice(r[i][0], r[i][1]).map((w) => w.text).join(' ')
    const next = text.replace(findRegex(find), repl)
    if (next !== text) out = setPhraseText(out, i, next)
  }
  return out
}

/** Время слов фразы из отрезка [a, b] в [a2, b2]: сдвиг или растяжение фразы на таймлайне. */
function retimePhrase(doc: SubtitleDoc, from: number, to: number, a: number, b: number, a2: number, b2: number): SubtitleDoc {
  const k = b - a > EPS ? (b2 - a2) / (b - a) : 1
  const map = (t: number) => a2 + (t - a) * k
  return { ...doc, words: doc.words.map((w, i) => (i >= from && i < to ? { ...w, t0: map(w.t0), t1: map(w.t1) } : w)) }
}

// ---------------- фразы на таймлайне ----------------

export const isPhrase = (c: Clip): c is TextClip => c.kind === 'text' && !!c.words && c.wordIndex >= 0
export const isSubtitleFolder = (c: Clip | undefined): c is GroupClip & { subtitles: SubtitleDoc } => c?.kind === 'group' && !!c.subtitles

const phraseKids = (clips: Clip[], folder: string) => (trackIndex(clips).kids.get(folder) ?? []).filter(isPhrase)

/** Вид фразы по умолчанию: Montserrat 800, белый с чёрной обводкой, по центру над нижней безопасной зоной. */
export function phraseStyle(project: Pick<Project, 'width' | 'height'>) {
  // Строка в LINE_CHARS знаков Montserrat 800 (около 0,62 em на знак) влезает в безопасную ширину кадра
  const vertical = isVertical(project)
  const safe = vertical ? project.width * (1 - SAFE_MARGINS.reels[0] - SAFE_MARGINS.reels[2]) : project.width * 0.8
  const size = Math.round(Math.min(safe / (LINE_CHARS * 0.62), project.height * 0.075))
  const bottom = vertical ? project.height * (1 - SAFE_MARGINS.reels[3]) : project.height * 0.92
  return {
    fields: { fontFamily: 'Montserrat', fontWeight: 800, uppercase: false, align: 'center' as const },
    values: { fontSize: size, strokeWidth: Math.max(1, Math.round(size * 0.09)), textColor: [1, 1, 1, 1], strokeColor: [0, 0, 0, 1], lineHeight: 1.1, position: [project.width / 2, bottom, 0] },
  }
}

/** Опорная точка внизу текста: фраза в две строки растёт вверх, а не за безопасную зону. */
function bottomAnchor(c: TextClip, lines: number): [number, number, number] {
  const px = Number(c.props.fontSize?.v ?? 220)
  const k = Number(c.props.lineHeight?.v ?? 0.95)
  const sw = Number(c.props.strokeWidth?.v ?? 0)
  return [0, (px * k * lines) / 2 + sw, 0]
}

/**
 * Фразы папки из её документа. Фраза узнаётся по первому слову: у неё остаются id, вид и ручной сдвиг.
 * firstIds — первое слово каждой прежней фразы, если документ папки уже заменён (разрез папки).
 */
export function layoutFolder(clips: Clip[], folderId: string, doc: SubtitleDoc, project: Project, firstIds?: Map<string, string>): Clip[] {
  const fps = project.fps || 30
  const g = clips.find((c): c is GroupClip => c.id === folderId && c.kind === 'group')
  if (!g) return clips
  const kids = phraseKids(clips, folderId)
  const old = g.subtitles
  const first = firstIds ?? new Map(kids.flatMap((k) => (old?.words[k.wordIndex] ? [[k.id, old.words[k.wordIndex].id]] : [])))
  const byFirst = new Map<string, TextClip>()
  for (const k of [...kids].sort((a, b) => a.start - b.start)) {
    const id = first.get(k.id)
    if (id && !byFirst.has(id)) byFirst.set(id, k)
  }
  const track = kids[0]?.track ?? newId('k')
  const template = kids[0]
  const style = phraseStyle(project)
  const display = displayOf(doc), oldDisplay = old ? displayOf(old) : null
  const commonPaths = [...new Set([...WORD_DEFS.map(d => d.path), ...Object.keys(display.props), ...Object.keys(oldDisplay?.props ?? {})])]
  const samePair = !!display.appearance?.accent && JSON.stringify(display) === JSON.stringify(oldDisplay)
  const changed = commonPaths.filter(path => JSON.stringify(oldDisplay?.props[path]) !== JSON.stringify(display.props[path]))
  const commonProps = Object.fromEntries(commonPaths.map(path => [path, display.props[path] ?? { v: propDef(path) ? defValue(propDef(path)!, project) : 0, keys: [] }])) as TextClip['props']
  // Положение слоя в папке — в её координатах: место в кадре переводится обратной матрицей папки
  const inv = invMat4(worldMat4(clips, g, g.start + 1e-6, fps, project))
  const [px, py] = style.values.position as number[]
  const local = inv ? applyMat4(inv, px, py, 0) : [px, py, 0]
  const values = { ...style.values, position: local }
  const used = new Set<string>()
  const made: TextClip[] = []
  for (const s of slots(doc, g.start, fps)) {
    const words = doc.words.slice(s.from, s.to)
    const prev = byFirst.get(words[0].id)
    const shown = shownWords(doc, s.from, s.to)
    const texts = shown.map(w => w.text)
    const lines = display.appearance?.accent && display.layout ? balancedLines(texts, display.layout, true) : lineSplit(texts, display.layout)
    const rel: TextWord[] = shown.map((w) => ({ text: w.text, t0: g.start + w.t0 - s.start, t1: g.start + w.t1 - s.start }))
    const same = prev && !!oldDisplay?.appearance?.accent === !!display.appearance?.accent && JSON.stringify(oldDisplay?.layout) === JSON.stringify(display.layout) && tokens(prev.text).join(' ') === shown.map(w => w.text).join(' ')
    const text = same ? prev.text : lines.join('\n')
    const base = prev ?? (template
      ? { ...template, id: newId('t'), color: template.color, props: Object.fromEntries(Object.entries(template.props).map(([p, v]) => [p, { ...v, keys: [] }])), enter: null, exit: null }
      : newTextClip(project, s.start, { ...style.fields, parent: folderId, track, color: pickColor(clips, clips.filter((c) => c.parent === folderId)) }, values))
    if (prev) used.add(prev.id)
    const c: TextClip = { ...base, kind: 'text', parent: folderId, track, start: s.start, duration: s.end - s.start, animIn: prev ? prev.animIn + Math.round((s.start - prev.start) * fps) : 0, text, name: textName(text.replace(/\n/g, ' ')), words: rel, wordIndex: s.from }
    c.subtitleMode = prev && oldDisplay?.mode === display.mode ? prev.subtitleMode : display.mode
    c.props = { ...c.props }
    for (const path of prev ? changed : commonPaths) {
      const p = structuredClone(commonProps[path])
      c.props[path] = { ...p, keys: p.keys.map(k => ({ ...k, id: newKeyId(), f: k.f + c.animIn })) }
    }
    // У новых смен крупный шрифт; переключение режима сохраняет личный размер, отличный от прежнего автоматического.
    const wasSize = style.values.fontSize * (oldDisplay?.mode === 'word' ? 1.6 : 1)
    if (!display.props.fontSize && (!prev && !template || !c.props.fontSize.keys.length && Math.abs(Number(c.props.fontSize.v) - wasSize) < 0.01)) c.props.fontSize = { ...c.props.fontSize, v: style.values.fontSize * (display.mode === 'word' ? 1.6 : 1) }
    for (const edge of ['enter', 'exit'] as const) {
      if (prev && JSON.stringify(oldDisplay?.[edge]) === JSON.stringify(display[edge])) continue
      const a = display[edge]
      c[edge] = a ? { ...structuredClone(a), frames: Math.min(a.frames, Math.max(1, Math.floor(c.duration * fps / 3))) } : null
    }
    applyAppearance(c, display, oldDisplay, !!prev)
    // Открытие неизменённого документа не должно повторно ужимать пару или сдвигать
    // её по новым метрикам после загрузки рукописного шрифта.
    const keepPair = samePair && same
    if (!keepPair && display.placement) placePhrase(c, display.placement, project, inv, !prev || JSON.stringify(oldDisplay?.placement) !== JSON.stringify(display.placement))
    const anchor = c.props.anchor
    if (!keepPair && !anchor?.keys.length) c.props = { ...c.props, anchor: { ...(anchor ?? { keys: [] }), v: display.placement ? phraseAnchor(c, display.placement.edge) : bottomAnchor(c, text.split('\n').length), keys: [] } }
    made.push(c)
  }
  const drop = new Set(kids.filter((k) => !used.has(k.id)).map((k) => k.id))
  const byId = new Map(made.map((c) => [c.id, c]))
  const out = clips.flatMap((c): Clip[] => (drop.has(c.id) ? [] : c.id === folderId ? [{ ...g, subtitles: doc, props: { ...g.props, ...Object.fromEntries(WORD_DEFS.map(d => [d.path, commonProps[d.path]])) } }] : byId.has(c.id) ? [byId.get(c.id)!] : [c]))
  for (const c of made) if (!clips.some((x) => x.id === c.id)) out.push(c)
  return normalize(out)
}

/** Новая папка субтитров над верхним из исходных клипов, во всю их длину. */
export function addSubtitleFolder(clips: Clip[], doc: SubtitleDoc, sources: Clip[], project: Project): { clips: Clip[]; id: string } {
  // Части составного клипа: папка встаёт над самим клипом, а не внутрь него
  sources = [...new Set(sources.map((c) => {
    const p = clips.find((x) => x.id === c.parent)
    return p?.kind === 'group' && p.compound ? p : c
  }))]
  const order = new Map(clips.map((c, i) => [c.id, i]))
  const top = [...sources].sort((a, b) => order.get(a.id)! - order.get(b.id)!).at(-1)!
  const start = Math.min(...sources.map((c) => c.start))
  const end = Math.max(...sources.map(clipEnd))
  const track = newId('k')
  const g = newGroupClip(project, start, { name: `Субтитры · ${top.name}`, duration: end - start, track, parent: top.parent, color: pickColor(clips, clips.filter((c) => c.track === top.track)), subtitles: null })
  const rank = siblingRows(clips, top.track).flatMap((r) => (r.id === top.track ? [r.id, track] : [r.id]))
  const placed = normalize([...clips, g], rank)
  return { clips: layoutFolder(placed, g.id, doc, project), id: g.id }
}

/**
 * Обратная запись: фразы-клипы, которые правили мимо документа (текст в инспекторе или на холсте, сдвиг или растяжение
 * на таймлайне, удаление, разрез), меняют слова документа. Затем фразы строятся заново. null — менять нечего.
 */
export function syncSubtitles(prev: Clip[], next: Clip[], project: Project): Clip[] | null {
  const fps = project.fps || 30
  const half = 0.5 / fps
  let out: Clip[] | null = null
  const before = trackIndex(prev)
  const after = trackIndex(next)
  for (const g of next) {
    if (!isSubtitleFolder(g)) continue
    const kids = phraseKids(next, g.id)
    const wasKids = phraseKids(prev, g.id)
    if (before.byId.get(g.id) === g && wasKids.length === kids.length && wasKids.every((k, i) => k === kids[i])) continue
    let doc = g.subtitles
    const was = before.byId.get(g.id)
    const common = was?.kind === 'group' && was.subtitles === g.subtitles ? WORD_DEFS.filter(d => was.props[d.path] !== g.props[d.path]) : []
    if (common.length) doc = withDisplay(doc, { props: { ...displayOf(doc).props, ...Object.fromEntries(common.map(d => [d.path, g.props[d.path]])) } })
    const s = slots(doc, g.start, fps)
    // Удалённые фразы уносят свои слова; часть разреза фразы — новая фраза со своего слова
    const gone = wasKids.filter((k) => !after.byId.has(k.id)).map((k) => k.wordIndex)
    const seen = new Map<number, TextClip[]>()
    for (const k of kids) seen.set(k.wordIndex, [...(seen.get(k.wordIndex) ?? []), k])
    const edits: { index: number; apply: (d: SubtitleDoc) => SubtitleDoc }[] = []
    s.forEach((slot) => {
      const own = (seen.get(slot.from) ?? []).sort((a, b) => a.start - b.start)
      if (!own.length) {
        if (gone.includes(slot.from)) edits.push({ index: slot.from, apply: (d) => setRangeText(d, slot.from, slot.to, '') })
        return
      }
      const k = own[0]
      const words = shownWords(doc, slot.from, slot.to)
      if (own.length > 1) {
        // Разрез фразы: правая часть начинается с первого слова, которое звучит после разреза
        const cut = own[1].start - g.start
        const at = words.findIndex((w) => w.t0 >= cut - EPS)
        if (at > 0) edits.push({ index: slot.from, apply: (d) => ({ ...d, breaks: [...new Set([...d.breaks, doc.words.findIndex(w => w.id === words[at].id)])].sort((a, b) => a - b) }) })
        return
      }
      const end = clipEnd(k)
      if (Math.abs(k.start - slot.start) > half || Math.abs(end - slot.end) > half) {
        edits.push({ index: slot.from, apply: (d) => retimePhrase(d, slot.from, slot.to, slot.start - g.start, slot.end - g.start, k.start - g.start, end - g.start) })
      }
      const texts = tokens(k.text)
      if (texts.length !== words.length || texts.some((t, i) => t !== words[i].text)) edits.push({ index: slot.from, apply: (d) => setShownRangeText(d, slot.from, slot.to, k.text) })
    })
    if (!common.length && !edits.length && kids.every((k) => slotFits(k, s, doc))) continue
    // С конца: правка фразы меняет номера слов только после неё
    for (const e of edits.sort((a, b) => b.index - a.index)) doc = e.apply(doc)
    out = layoutFolder(out ?? next, g.id, doc, project, firstWordIds(next, g))
  }
  return out
}

/** Клип стоит на своём месте и с теми же словами — перестраивать незачем. */
function slotFits(k: TextClip, s: PhraseSlot[], doc: SubtitleDoc) {
  const slot = s.find((x) => x.from === k.wordIndex)
  return !!slot && k.words!.length === shownWords(doc, slot.from, slot.to).length
}

function firstWordIds(clips: Clip[], g: GroupClip & { subtitles: SubtitleDoc }) {
  return new Map(phraseKids(clips, g.id).flatMap((k) => (g.subtitles.words[k.wordIndex] ? [[k.id, g.subtitles.words[k.wordIndex].id]] : [])))
}

/** После смены частоты: начало папки встало на новую сетку, время слов в секундах ролика то же. */
export function retimeSubtitles(before: Clip[], after: Clip[], project: Project, fromFps = project.fps): Clip[] {
  let out = after
  for (const g of after) {
    if (!isSubtitleFolder(g)) continue
    const was = before.find((c) => c.id === g.id)
    const d = was ? was.start - g.start : 0
    const doc = { ...g.subtitles, words: g.subtitles.words.map((w) => ({ ...w, t0: w.t0 + d, t1: w.t1 + d })) }
    if (doc.display) {
      const scale = project.fps / fromFps
      const display = doc.display
      const animation = (a: SubtitleDisplay['enter']) => a ? { ...a, frames: Math.max(1, Math.round(a.frames * scale)) } : null
      doc.display = { ...display, props: Object.fromEntries(Object.entries(display.props).map(([path, p]) => [path, { ...p, keys: p.keys.map(k => ({ ...k, f: Math.round(k.f * scale) })).filter((k, i, a) => i === a.length - 1 || k.f !== a[i + 1].f) }])), enter: animation(display.enter), exit: animation(display.exit) }
    }
    out = layoutFolder(out.map(c => c.id === g.id ? { ...g, subtitles: doc } : c), g.id, doc, project, firstWordIds(out, g))
  }
  return out
}

/**
 * Речь стала быстрее, медленнее или подвинулась (смена скорости): слова едут за своей секундой файла, папка — за ними.
 * Источник слова — слой из `source`, который звучал в этот момент.
 */
export function followSpeech(before: Clip[], after: Clip[], project: Project): Clip[] {
  const fps = project.fps || 30
  const now = new Map(after.map((c) => [c.id, c]))
  let out = after
  for (const g of after) {
    const was = before.find((c) => c.id === g.id)
    if (!isSubtitleFolder(g) || !was || effectiveLocked(after, g)) continue
    const { clipIds, tracks } = g.subtitles.source
    const speech = before.filter((c): c is SourceClip => hasSource(c) && (clipIds.includes(c.id) || tracks.includes(c.track)) && c.start < clipEnd(was) - EPS && clipEnd(c) > was.start + EPS)
      .sort((a, b) => a.start - b.start)
    const same = (c: SourceClip) => {
      const x = now.get(c.id)
      return !!x && hasSource(x) && x.start === c.start && x.duration === c.duration && x.speed === c.speed
    }
    if (!speech.length || speech.every(same)) continue
    const owner = (t: number) => speech.find((c) => t >= c.start - EPS && t < clipEnd(c) - EPS)
    const to = (t: number, c = owner(t)) => {
      const x = c && now.get(c.id)
      if (c && x && hasSource(x)) return Math.min(clipEnd(x), Math.max(x.start, clipTime(x, srcTime(c, t))))
      // Между кусками речи: на столько же, на сколько сдвинулся конец прошлого куска
      const prev = speech.findLast((p) => clipEnd(p) <= t + EPS), y = prev && now.get(prev.id)
      return prev && y ? t + clipEnd(y) - clipEnd(prev) : t
    }
    const start = snapToFrame(to(was.start), fps), end = snapToFrame(to(clipEnd(was), owner(clipEnd(was) - 2 * EPS)), fps)
    const words = g.subtitles.words.map((w) => {
      const c = owner(was.start + w.t0)
      return { ...w, t0: to(was.start + w.t0, c) - start, t1: to(was.start + w.t1, c) - start }
    })
    const doc = { ...g.subtitles, words }
    out = layoutFolder(out.map((c) => (c.id === g.id ? { ...g, start, duration: Math.max(1 / fps, end - start), subtitles: doc } : c)), g.id, doc, project, firstWordIds(out, g))
  }
  return out
}

/** Разрез папки субтитров: слова до момента t — левой части, остальные — правой; фраза на стыке делится по слову. */
/** left и right — части папки, как их режет splitClip (свои ключи, края анимации); документ им даётся здесь. */
export function splitFolder(clips: Clip[], g: GroupClip & { subtitles: SubtitleDoc }, t: number, left: GroupClip, right: GroupClip, project: Project): Clip[] {
  const doc = g.subtitles
  const rel = t - g.start
  const found = doc.words.findIndex((w) => w.t0 >= rel - EPS)
  const cut = found < 0 ? doc.words.length : found
  const first = firstWordIds(clips, g)
  const leftDoc: SubtitleDoc = { ...doc, words: doc.words.slice(0, cut), breaks: dedupe(doc.breaks.filter((b) => b < cut), cut) }
  const rightWords = doc.words.slice(cut).map((w) => ({ ...w, t0: w.t0 - rel, t1: w.t1 - rel }))
  const rightDoc: SubtitleDoc = { ...doc, words: rightWords, breaks: dedupe([0, ...doc.breaks.filter((b) => b > cut).map((b) => b - cut)], rightWords.length) }
  const rightId = right.id
  const moved = new Set(phraseKids(clips, g.id).filter((c) => c.wordIndex >= cut).map((c) => c.id))
  let out = clips.flatMap((c): Clip[] => (c.id === g.id ? [left, { ...right, subtitles: null }] : moved.has(c.id) ? [{ ...c, parent: rightId }] : [c]))
  out = layoutFolder(out, g.id, leftDoc, project, first)
  return layoutFolder(out, rightId, rightDoc, project, first)
}

// ---------------- старый проект ----------------

const finite = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d)

export function reviveSubtitles(raw: unknown): SubtitleDoc | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Partial<SubtitleDoc>
  const words: SubWord[] = Array.isArray(r.words)
    ? r.words.flatMap((w) => (w && typeof w.text === 'string' && w.text ? [{ id: typeof w.id === 'string' ? w.id : newWordId(), text: w.text, t0: finite(w.t0), t1: Math.max(finite(w.t0), finite(w.t1)), conf: Math.min(1, Math.max(0, finite(w.conf, 1))) }] : []))
    : []
  const breaks = Array.isArray(r.breaks) ? r.breaks.filter((b): b is number => Number.isInteger(b) && b >= 0).sort((a, b) => a - b) : []
  const src = r.source && typeof r.source === 'object' ? r.source : { clipIds: [], tracks: [] }
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  return {
    lang: r.lang === 'en' ? 'en' : 'ru',
    model: typeof r.model === 'string' ? r.model : '',
    words,
    breaks: dedupe(breaks.length ? breaks : autoBreaks(words), words.length),
    source: { clipIds: strings(src.clipIds), tracks: strings(src.tracks) },
    ...(r.display ? { display: reviveDisplay(r.display) } : {}),
    ...(r.approximate === true ? { approximate: true } : {}),
  }
}

function reviveDisplay(raw: SubtitleDisplay): SubtitleDisplay {
  const mode = SUB_MODES.find(m => m.value === raw.mode)?.value ?? 'phrase'
  const props = Object.fromEntries(Object.entries(raw.props ?? {}).flatMap(([path, p]) => propDef(path) && p && typeof p === 'object' && Array.isArray(p.keys) ? [[path, p]] : []))
  const animation = (a: SubtitleDisplay['enter']) => a && typeof a.preset === 'string' ? { ...makeAnim(a.preset), ...a } : null
  return { mode, maxWords: Math.min(10, Math.max(1, Math.round(finite(raw.maxWords, 5)))), props, enter: animation(raw.enter), exit: animation(raw.exit), ...reviveSubtitleOptions(raw) }
}

export function reviveWords(raw: unknown): TextWord[] | null {
  if (!Array.isArray(raw)) return null
  return raw.flatMap((w) => (w && typeof w.text === 'string' ? [{ text: w.text, t0: finite(w.t0), t1: Math.max(finite(w.t0), finite(w.t1)) }] : []))
}

// ---------------- настройки показа S3 ----------------

/** Фильтр не трогает документ и его времена. Даже скрытое междометие остаётся доступным в «Тексте». */
export function shownWords(doc: SubtitleDoc, from: number, to: number): SubWord[] {
  const l = layoutOf(doc)
  let leading = true
  return doc.words.slice(from, to).flatMap(w => {
    const plain = plainWord(w.text)
    const filler = l.fillers && (HESITATIONS_EN.has(plain) || leading && (HESITATIONS.has(plain) || plain === 'ну'))
    if (filler) return []
    leading = false
    let text = w.text
    if (l.punctuation === 'none') text = text.replace(/\p{P}/gu, '')
    if (l.punctuation === 'commas') text = text.replace(/[.,…—–]/gu, '')
    if (l.casing === 'upper') text = text.toLocaleUpperCase('ru')
    if (l.casing === 'lower') text = text.toLocaleLowerCase('ru')
    return text ? [{ ...w, text }] : []
  })
}

function balancedLines(texts: string[], l: SubtitleLayout, forceTwo = false): string[] {
  const one = texts.join(' ')
  if (l.lines === 1 || (!forceTwo && one.length <= l.chars) || texts.length < 2) return [one]
  let best = 1, score = Infinity
  for (let k = 1; k < texts.length; k++) {
    const a = texts.slice(0, k).join(' '), b = texts.slice(k).join(' ')
    const overflow = Math.max(0, a.length - l.chars) + Math.max(0, b.length - l.chars)
    const cost = overflow * 10000 + (clingy(texts[k - 1]) || texts[k - 1] === 'I' ? 1000 : 0) + (texts.length >= 4 && (k === 1 || k === texts.length - 1) ? 100 : 0) + Math.abs(k - (texts.length - k)) * 100 + Math.abs(a.length - b.length)
    if (cost < score) { best = k; score = cost }
  }
  return [texts.slice(0, best).join(' '), texts.slice(best).join(' ')]
}

function configuredBreaks(words: SubWord[], maxWords: number, l: SubtitleLayout): number[] {
  const out = words.length ? [0] : []
  const textFits = (a: number, b: number) => {
    const doc = { words, display: { layout: l } } as SubtitleDoc
    const texts = shownWords(doc, a, b).map(w => w.text)
    return texts.length <= 1 || balancedLines(texts, l).every(line => line.length <= l.chars)
  }
  let i = 1
  while (i < words.length) {
    const a = out[out.length - 1], prev = words[i - 1]
    if (words[i].t0 - prev.t1 > l.pause || l.sentences && sentenceEnd(prev.text) || l.commas && softEnd(prev.text)) { out.push(i++); continue }
    if (i - a < maxWords && textFits(a, i + 1)) { i++; continue }
    let k = i
    while (k - 1 > a && (clingy(words[k - 1].text) || words[k - 1].text === 'I')) k--
    out.push(k); i = k + 1
  }
  return out
}

function applyAppearance(c: TextClip, d: SubtitleDisplay, old: SubtitleDisplay | null, existing: boolean) {
  const a = d.appearance
  if (!a) return
  for (const key of ['fontFamily', 'fontWeight', 'italic', 'fillPaint', 'strokePaint'] as const) {
    if (!existing || JSON.stringify(old?.appearance?.[key]) !== JSON.stringify(a[key])) Object.assign(c, { [key]: structuredClone(a[key]) })
  }
  if (!existing || old?.layout?.lines !== d.layout?.lines || JSON.stringify(old?.appearance?.accent) !== JSON.stringify(a.accent)) c.accent = d.layout?.lines === 1 ? null : a.accent ?? null
  c.uppercase = !!c.accent
  if (!existing || JSON.stringify(old?.appearance?.effects) !== JSON.stringify(a.effects)) {
    const shared = new Set([...(old?.appearance?.effects ?? []), ...a.effects].map(e => e.id))
    c.effects = [...structuredClone(a.effects), ...c.effects.filter(e => !shared.has(e.id))]
    c.fxOn = true
  }
}

function phraseAnchor(c: TextClip, edge: SubtitlePlacement['edge']): [number, number, number] {
  const h = measureText(c, textParams(c, c.start, 30)).h
  const plate = c.effects.find(e => e.enabled && e.type === 'subtitlePlate')
  const pad = plate ? Number(c.props[`fx:subtitlePlate:${plate.id}.padY`]?.v ?? 0) : 0
  return [0, edge === 'bottom' ? h / 2 + pad : edge === 'top' ? -h / 2 - pad : 0, 0]
}

function placePhrase(c: TextClip, p: SubtitlePlacement, project: Project, inv: number[] | null, move: boolean) {
  const r = safeRects(project.width, project.height, effectiveZone(project, p.zone)).at(-1)!
  const max = Math.min(project.width * p.width, r.w)
  const m = measureText(c, textParams(c, c.start, project.fps))
  if (m.w > max && !c.props.fontSize.keys.length) c.props.fontSize = { ...c.props.fontSize, v: Number(c.props.fontSize.v) * max / m.w }
  if (!move) return
  const x = r.x + r.w / 2, y = (p.edge === 'bottom' ? r.y + r.h : p.edge === 'top' ? r.y : r.y + r.h / 2) + p.offset * project.height
  c.props.position = { v: inv ? applyMat4(inv, x, y, 0) : [x, y, 0], keys: [] }
}

function reviveSubtitleOptions(raw: SubtitleDisplay): Partial<SubtitleDisplay> {
  const out: Partial<SubtitleDisplay> = {}
  if (raw.layout) {
    const l = raw.layout, d = DEFAULT_SUB_LAYOUT
    out.layout = { lines: l.lines === 1 ? 1 : 2, chars: Math.min(60, Math.max(12, Math.round(finite(l.chars, 32)))), pause: Math.min(2, Math.max(0.2, finite(l.pause, 0.6))), sentences: l.sentences !== false, commas: l.commas === true, punctuation: ['none', 'commas'].includes(l.punctuation) ? l.punctuation : d.punctuation, casing: ['upper', 'lower'].includes(l.casing) ? l.casing : d.casing, fillers: l.fillers === true }
  }
  if (raw.placement) {
    const p = raw.placement
    out.placement = { edge: ['top', 'center'].includes(p.edge) ? p.edge : 'bottom', offset: Math.min(1, Math.max(-1, finite(p.offset))), width: Math.min(1, Math.max(0.1, finite(p.width, 0.88))), zone: ['reels', 'tiktok', 'shorts', 'titles', 'all'].includes(p.zone) ? p.zone : 'reels' }
  }
  if (raw.appearance && typeof raw.appearance.fontFamily === 'string') out.appearance = structuredClone(raw.appearance)
  return out
}

/** Просмотр стиля меняет только временные клипы холста. Экспорт всегда получает сохранённый документ. */
export function previewSubtitles(clips: Clip[], preview: { folderId: string; doc: SubtitleDoc } | null, project: Project) {
  return preview ? layoutFolder(clips, preview.folderId, preview.doc, project) : clips
}
