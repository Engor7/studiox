/// Письмо от руки: время пера по буквам и маска написанной части слова.
/// Слово рисуется целиком своим шрифтом, маска лишь открывает его вдоль росчерков, поэтому связки и варианты букв остаются на месте,
/// а дописанное слово совпадает с обычным. Разбор идёт в постоянном размере EM: превью, 4K и экспорт пишут одинаково.
import { penLetter, type PenLetter } from '../lib/penStrokes'
import { approachEase, type ClipAnim } from '../lib/enterExit'
import { evalEase } from '../lib/ease'
import { textRanks } from '../lib/textAnimation'
import { numberMeasure, numberText } from './textNumbers'

export const EM = 256
/** Ширина мягкого края у кончика пера, пиксели разбора. */
const SOFT = 2

type Ctx = OffscreenCanvasRenderingContext2D
/** Что нужно для времени: хранится долго и весит мало. Точки — от начала строки слова. */
interface Timing { length: number; path: PenLetter['path']; start: [number, number]; end: [number, number]; clock?: { rhythm: number; s: Float32Array; t: Float32Array } }
/** Буква с полем: x, y — угол вырезки от своего начала. index — с какой графемы слова начинается (лигатура — одна буква). */
interface Glyph { x: number; y: number; w: number; h: number; index: number; ink: Uint8Array; at: Float32Array; touches: Float32Array; timing: Timing }
interface Layer { letter: Uint16Array; at: Float32Array }
/** ink — буквы с узким полем под сглаживание, line — они же с обводкой: след того же пера, но шире на её толщину. */
interface Field { x: number; y: number; w: number; h: number; ink: Layer; line: Layer | null }

const graphemes = new Intl.Segmenter('ru', { granularity: 'grapheme' })
let canvas: OffscreenCanvas | null = null

/** Свойства шрифта слова: spec и spacing — для размера EM. */
export interface PenFont { spec: string; spacing: number; baseline: CanvasTextBaseline; state: string }

function setFont(c: Ctx, f: PenFont, spacing: number) {
  c.font = f.spec
  c.letterSpacing = `${spacing}px`
  c.textBaseline = f.baseline
  c.textAlign = 'left'
}

/**
 * Силуэт каждой буквы в составе слова: что добавил очередной знак к уже написанному началу слова.
 * Без интервала буквы стыкуются и сливаются как в строке; с любым интервалом лигатуры выключены, и буквы разбираются порознь.
 */
function readGlyphs(text: string, font: PenFont): Glyph[] {
  const apart = font.spacing !== 0, gap = apart ? 2 * EM : 0
  const ends = [...graphemes.segment(text)].map(v => v.index + v.segment.length)
  canvas ??= new OffscreenCanvas(2, 2)
  const c = canvas.getContext('2d', { willReadFrequently: true })!
  setFont(c, font, gap)
  const total = numberMeasure(c, text), side = Math.ceil(EM * 1.2)
  const up = Math.ceil(total.actualBoundingBoxAscent) + 6, H = up + Math.ceil(total.actualBoundingBoxDescent) + 6
  const W = Math.ceil(total.width) + side * 2
  const owner = apart ? null : new Uint16Array(W * H)
  const out: Glyph[] = [], boxes: { x0: number; x1: number; origin: number; index: number }[] = []
  let before = 0
  ends.forEach((end, i) => {
    setFont(c, font, gap)
    const width = numberMeasure(c, text.slice(0, end)).width, from = Math.floor(before), to = Math.ceil(width) - gap
    const x0 = Math.max(-side, from - side), x1 = Math.min(W - side, to + side), w = x1 - x0
    if (canvas!.width !== w || canvas!.height !== H) { canvas!.width = w; canvas!.height = H } else c.clearRect(0, 0, w, H)
    setFont(c, font, gap)
    c.fillStyle = '#000'
    numberText(c, text.slice(0, end), -x0, up)
    const data = c.getImageData(0, 0, w, H).data
    let box = { x0, x1, origin: before, index: i }
    before = width
    if (owner) {
      // Знак изменил предыдущую букву (лигатура, связка): пишем их одним движением
      const last = boxes.length
      if (last) {
        let had = 0, lost = 0
        for (let y = 0; y < H; y++) for (let x = 0; x < w; x++) if (owner[y * W + x + x0 + side] === last) { had++; if (data[(y * w + x) * 4 + 3] < 128) lost++ }
        if (lost > had * 0.06 + 12) {
          const old = boxes.pop()!
          for (let k = 0; k < owner.length; k++) if (owner[k] === last) owner[k] = 0
          box = { ...box, x0: Math.min(old.x0, x0), origin: old.origin, index: old.index }
        }
      }
      const id = boxes.length + 1
      let count = 0
      for (let y = 0; y < H; y++) for (let x = 0; x < w; x++) {
        const k = y * W + x + x0 + side
        if (!owner[k] && data[(y * w + x) * 4 + 3] > 127) { owner[k] = id; count++ }
      }
      if (count) boxes.push(box)
      return
    }
    const glyph = crop((x, y) => data[(y * w + x) * 4 + 3] > 127, w, H, x0 - box.origin, -up, i, box.origin)
    if (glyph) out.push(glyph)
  })
  if (owner) boxes.forEach((b, i) => {
    const glyph = crop((x, y) => owner[y * W + x + b.x0 + side] === i + 1, b.x1 - b.x0, H, b.x0 - b.origin, -up, b.index, b.origin)
    if (glyph) out.push(glyph)
  })
  return out
}

function crop(on: (x: number, y: number) => boolean, w: number, h: number, left: number, top: number, index: number, origin: number): Glyph | null {
  let x0 = w, x1 = -1, y0 = h, y1 = -1
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (on(x, y)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
  if (x1 < 0) return null
  const pad = 4, cw = x1 - x0 + 1 + pad * 2, ch = y1 - y0 + 1 + pad * 2, ink = new Uint8Array(cw * ch)
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (on(x, y)) ink[(y - y0 + pad) * cw + x - x0 + pad] = 1
  const pen = penLetter(ink, cw, ch, EM)
  if (!pen) return null
  const x = left + x0 - pad, y = top + y0 - pad, place = (p: [number, number]): [number, number] => [p[0] + x + origin, p[1] + y]
  return { x, y, w: cw, h: ch, index, ink, at: pen.at, touches: pen.touches, timing: { length: pen.length, path: pen.path, start: place(pen.start), end: place(pen.end) } }
}

/** Недавние — в конце; старые уходят, когда сумма размеров больше предела. */
class Recent<T> {
  private map = new Map<string, { value: T; size: number }>()
  private total = 0
  constructor(private limit: number) {}
  get(key: string, make: () => T, size: (v: T) => number): T {
    const hit = this.map.get(key)
    if (hit) { this.map.delete(key); this.map.set(key, hit); return hit.value }
    const value = make(), n = size(value)
    this.map.set(key, { value, size: n })
    this.total += n
    for (const [k, v] of this.map) { if (this.total <= this.limit || k === key) break; this.map.delete(k); this.total -= v.size }
    return value
  }
}
const glyphs = new Recent<Glyph[]>(12e6), fields = new Recent<Field>(12e6), timings = new Recent<Timing[]>(4000)
const glyphKey = (text: string, f: PenFont) => `${f.spec}|${f.state}|${f.baseline}|${f.spacing !== 0}|${text}`
const glyphsOf = (text: string, f: PenFont) => glyphs.get(glyphKey(text, f), () => readGlyphs(text, f), v => v.reduce((s, g) => s + g.w * g.h, 1))
const timingsOf = (text: string, f: PenFont) => timings.get(glyphKey(text, f), () => glyphsOf(text, f).map(g => g.timing), v => v.length + 1)

/** Поле целого слова. На стыке пиксель принадлежит более ранней букве. edge — поле под сглаженный край, outline — толщина обводки. */
function fieldOf(text: string, f: PenFont, edge: number, outline: number): Field {
  return fields.get(`${glyphKey(text, f)}|${f.spacing}|${edge}|${outline}`, () => {
    const list = glyphsOf(text, f), c = canvas!.getContext('2d', { willReadFrequently: true })!
    const starts = [0, ...[...graphemes.segment(text)].map(v => v.index + v.segment.length)], margin = edge + outline
    setFont(c, f, f.spacing)
    const xs = list.map(g => Math.round((g.index ? numberMeasure(c, text.slice(0, starts[g.index])).width : 0) + g.x))
    const x = Math.min(0, ...xs) - margin, y = Math.min(0, ...list.map(g => g.y)) - margin
    const w = Math.max(1, ...list.map((g, i) => xs[i] + g.w)) + margin - x, h = Math.max(1, ...list.map(g => g.y + g.h)) + margin - y
    const layer = (): Layer => ({ letter: new Uint16Array(w * h), at: new Float32Array(w * h) })
    const ink = layer(), line = outline ? layer() : null
    list.forEach((g, n) => {
      for (let j = 0; j < g.h; j++) for (let i = 0; i < g.w; i++) if (g.ink[j * g.w + i]) {
        const k = (j + g.y - y) * w + i + xs[n] - x
        if (!ink.letter[k]) { ink.letter[k] = n + 1; ink.at[k] = g.at[j * g.w + i] }
      }
      if (line) for (let t = 0; t < g.touches.length; t += 4) {
        const px = g.touches[t] + xs[n] - x, py = g.touches[t + 1] + g.y - y, r = g.touches[t + 2] + outline, s = g.touches[t + 3]
        for (let j = Math.max(0, Math.ceil(py - r - 0.5)); j <= Math.min(h - 1, Math.floor(py + r - 0.5)); j++) {
          const hw = Math.sqrt(Math.max(0, r * r - (j + 0.5 - py) ** 2))
          for (let k = j * w + Math.max(0, Math.ceil(px - hw - 0.5)); k <= j * w + Math.min(w - 1, Math.floor(px + hw - 0.5)); k++) if (!line.letter[k]) { line.letter[k] = n + 1; line.at[k] = s }
        }
      }
    })
    spread(ink, w, edge)
    // Острые углы обводки выступают за круг пера
    if (line) spread(line, w, edge + Math.ceil(outline))
    return { x, y, w, h, ink, line }
  }, v => v.w * v.h * (v.line ? 2 : 1))
}

/** Расширить слой на steps пикселей наружу: сосед берёт значение ближайшего. Через раз по диагонали — волна близка к кругу. */
function spread({ letter, at }: Layer, w: number, steps: number) {
  const sides = [1, -1, w, -w], around = [...sides, w + 1, w - 1, -w + 1, -w - 1]
  let ring: number[] = []
  for (let k = 0; k < letter.length; k++) if (letter[k] && sides.some(s => letter[k + s] === 0)) ring.push(k)
  for (let step = 0; step < steps; step++) {
    const next: number[] = []
    for (const k of ring) for (const s of step % 2 ? around : sides) {
      const q = k + s
      if (q < 0 || q >= letter.length || letter[q] || Math.abs(q % w - k % w) > 1) continue
      letter[q] = letter[k]
      at[q] = at[k]
      next.push(q)
    }
    ring = next
  }
}

/** Время от длины пути, в «размерах шрифта» пути. Живость 0 — ровный ход; дальше рука тормозит на изгибах и делает паузы на отрывах. */
function clockOf(l: Timing, rhythm: number) {
  if (l.clock?.rhythm === rhythm) return l.clock
  const s = [0], t = [0]
  let now = 0
  l.path.forEach((p, i) => {
    if (p.lift > 0.05 * EM) { now += rhythm * (0.12 + 0.6 * p.lift / EM); s.push(p.s); t.push(now) }
    const next = l.path[i + 1]?.s ?? l.length
    now += (next - p.s) / EM * (1 + p.bend * EM / 6) ** (0.6 * rhythm)
    s.push(next); t.push(now)
  })
  return l.clock = { rhythm, s: Float32Array.from(s), t: Float32Array.from(t) }
}
const durationOf = (l: Timing, rhythm: number) => clockOf(l, rhythm).t.at(-1)!
function lengthAt(l: Timing, rhythm: number, time: number) {
  const { s, t } = clockOf(l, rhythm)
  let lo = 0, hi = t.length - 1
  while (lo < hi - 1) { const mid = (lo + hi) >> 1; if (t[mid] <= time) lo = mid; else hi = mid }
  const span = t[hi] - t[lo]
  return span > 0 ? s[lo] + (s[hi] - s[lo]) * Math.min(1, (time - t[lo]) / span) : s[hi]
}

export interface PenUnit { text: string; font: PenFont; wordIndex: number; lineIndex: number }
/** Состояние одной буквы: сколько пути написано (Infinity — вся) и время пера на ней. */
export interface PenLetterState { length: number; time: number; duration: number; whole: number }
export interface PenRun {
  /** По единице раскладки: доля её очереди 0…1, буквы и что видно: 0 — ничего, 1 — часть, 2 — всё без свежих чернил. */
  units: { progress: number; letters: PenLetterState[]; seen: 0 | 1 | 2 }[]
  wipe: boolean
  trail: number
}

/** Вся очередь пера: буквы внутри буквы, слова или строки идут подряд, сами они — по порядку и с нахлёстом. Время — в длине пути. */
export function penRun(units: PenUnit[], a: ClipAnim, progress: number, id: string, wordProgress?: number[]): PenRun {
  const tx = a.text!, pen = tx.write!, rhythm = Math.min(1, Math.max(0, pen.rhythm))
  const trail = (a.from.tint ?? 0) > 0 && tx.colors?.length || (a.from.glow ?? 0) > 0 ? Math.max(0.1, pen.trail ?? 3) : 0
  type Item = { duration: number; letters: { unit: number; timing: Timing; offset: number; duration: number }[]; word: number }
  const items: Item[] = [], byId = new Map<string, Item>()
  let last: { unit: number; timing: Timing } | null = null, count = 0
  units.forEach((u, unit) => {
    for (const timing of timingsOf(u.text, u.font)) {
      const key = tx.unit === 'char' ? `${count}` : tx.unit === 'word' ? `${u.wordIndex}` : `${u.lineIndex}`
      let item = byId.get(key)
      if (!item) { byId.set(key, item = { duration: 0, letters: [], word: u.wordIndex }); items.push(item) }
      // Связанные буквы пишутся не отрываясь, между словами рука переносится дольше
      const jump = !last ? 0 : last.unit === unit ? Math.hypot(timing.start[0] - last.timing.end[0], timing.start[1] - last.timing.end[1]) / EM : units[last.unit].lineIndex === u.lineIndex ? 0.8 : 1.6
      const pause = jump > 0.12 ? rhythm * (0.06 + 0.45 * jump) : 0, duration = durationOf(timing, rhythm)
      item.letters.push({ unit, timing, offset: item.duration + pause, duration })
      item.duration += pause + duration
      last = { unit, timing }
      count++
    }
  })
  const ranks = textRanks(items.length, tx.order, id), queue: Item[] = []
  items.forEach((v, i) => { queue[ranks[i]] = v })
  const starts = new Map<Item, number>(), step = 1 - Math.min(1, Math.max(0, tx.overlap))
  let at = 0, total = 0
  for (const v of queue) { starts.set(v, at); total = Math.max(total, at + v.duration + trail); at += v.duration * step }
  const wipe = !!pen.wipe, p = wipe ? 1 - progress : progress, ease = approachEase(a)
  const out: PenRun = { wipe, trail, units: units.map(() => ({ progress: 0, letters: [], seen: 0 })) }
  for (const v of items) {
    const span = v.duration + trail, own = wordProgress?.[v.word]
    const q = Math.min(1, Math.max(0, own !== undefined ? own : (p * total - starts.get(v)!) / span))
    // Стирание начинается с цвета: след идёт впереди пера
    const now = Math.min(1, Math.max(0, evalEase(ease, q))) * span - (wipe ? trail : 0)
    for (const l of v.letters) {
      const time = now - l.offset
      out.units[l.unit].progress = wipe ? 1 - q : q
      out.units[l.unit].letters.push({ time, duration: l.duration, whole: l.timing.length, length: time >= l.duration ? Infinity : time <= 0 ? -1 : lengthAt(l.timing, rhythm, time) })
    }
  }
  for (const u of out.units) {
    const none = u.letters.every(l => l.length < 0), all = u.letters.every(l => l.length === Infinity)
    const dry = !trail || u.letters.every(l => wipe ? l.time <= -trail : l.time >= l.duration + trail)
    u.seen = wipe ? all && u.letters.length ? 0 : none && dry ? 2 : 1 : none && u.letters.length ? 0 : all && dry ? 2 : 1
  }
  return out
}

/** Видимость и свежесть чернил слова. Холст — в пикселях разбора, x и y — его угол от начала строки слова. */
export interface PenMask { canvas: OffscreenCanvas; x: number; y: number; w: number; h: number }
const surfaces: { canvas: OffscreenCanvas; image: ImageData }[] = []
function surface(n: number, w: number, h: number) {
  const s = surfaces[n]
  if (s && s.canvas.width === w && s.canvas.height === h) return s
  const canvas = new OffscreenCanvas(w, h)
  return surfaces[n] = { canvas, image: new ImageData(w, h) }
}

const put = (canvas: OffscreenCanvas, image: ImageData) => canvas.getContext('2d', { willReadFrequently: true })!.putImageData(image, 0, 0)

/** Написанная часть: произведение очередей появления и ухода. outline — маска вместе с обводкой этой толщины. */
export function penMask(u: PenUnit, runs: { run: PenRun; unit: number }[], edge: number, outline = 0): PenMask {
  const f = fieldOf(u.text, u.font, edge, outline), { letter, at } = f.line ?? f.ink, { canvas, image } = surface(0, f.w, f.h), px = new Uint32Array(image.data.buffer)
  const limits = runs.map(({ run, unit }) => ({ wipe: run.wipe, letters: run.units[unit].letters }))
  for (let i = 0; i < px.length; i++) {
    const n = letter[i]
    let a = n ? 1 : 0
    if (n) for (const { wipe, letters } of limits) {
      const v = Math.min(1, Math.max(0, ((letters[n - 1]?.length ?? Infinity) - at[i]) / SOFT))
      a *= wipe ? 1 - v : v
    }
    px[i] = Math.round(a * 255) << 24
  }
  put(canvas, image)
  return { canvas, x: f.x, y: f.y, w: f.w, h: f.h }
}

/** Свежие чернила: цвет у кончика пера, который сохнет за длину следа. color — цвет столбца слова 0…1 и буквы. */
export function penWet(u: PenUnit, { run, unit }: { run: PenRun; unit: number }, edge: number, outline: number, strength: number, color: (letter: number, x: number) => [number, number, number]): PenMask {
  const f = fieldOf(u.text, u.font, edge, outline), { letter, at } = f.line ?? f.ink, { canvas, image } = surface(1, f.w, f.h), px = new Uint32Array(image.data.buffer)
  const letters = run.units[unit].letters, columns = 64
  const palette = letters.map((_, n) => Array.from({ length: columns }, (_, i) => { const [r, g, b] = color(n, (i + 0.5) / columns).map(Math.round); return (b << 16) | (g << 8) | r }))
  for (let i = 0; i < px.length; i++) {
    const n = letter[i], l = letters[n - 1]
    if (!l) { px[i] = 0; continue }
    const written = l.duration * Math.min(1, at[i] / l.whole), age = (run.wipe ? written - l.time : l.time - written) / run.trail
    const k = Math.min(1, Math.max(0, 1 - age)), seen = Math.min(1, Math.max(0, (l.length - at[i]) / SOFT))
    const a = strength * k * k * (3 - 2 * k) * (run.wipe ? 1 - seen : seen)
    px[i] = a > 0 ? (Math.round(a * 255) << 24) | palette[n - 1][Math.min(columns - 1, Math.floor((i % f.w) / f.w * columns))] : 0
  }
  put(canvas, image)
  return { canvas, x: f.x, y: f.y, w: f.w, h: f.h }
}
