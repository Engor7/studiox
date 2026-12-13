/// Растр текста: через Canvas 2D только при смене параметров текста или корзины масштаба, трансформ — забота квада.
/// Растр на CPU: результат повторяется байт в байт, на паузе и в экспорте.
import { numberMeasure, numberText } from './textNumbers'
import { counterAt, counterNeedsRaster, type CounterState } from '../lib/counter'
import { counterLayout, rasterCounter, type CounterCell } from './counter'
import { colorAt, numAt } from '../lib/anim'
import { colorToCss } from '../lib/props'
import { pairLines } from '../lib/titlePairs'
import { fontSpec, fontState } from '../lib/text'
import type { Clip, TextClip } from '../lib/types'
import { textCurve, textCurve3 } from '../lib/textCurve'
import { strokeDash } from './shape'
import { phaseAt } from '../lib/fxClock'
import { createTextPath, textRunSpan, type TextPathSpec } from '../lib/textPath'

export interface TextParams {
  pair?: { lines: string[]; size: number; overlap: number; gap: number; color: string }
  counter?: CounterState
  path?: TextPathSpec
  px: number
  spacing: number
  strokeW: number
  lineK: number
  fill: string
  stroke: string
  coverage?: boolean
  /** Прорисовка. glyphs — у каждой буквы свой пунктир; length — один пунктир на всю строку, только для замера контура */
  dash?: { start: number; end: number; offset: number; length?: number; glyphs?: GlyphStroke[]; sequence?: boolean }
}

/** Длина самого длинного контура буквы и её вес в очереди (оценка суммы всех контуров). */
export interface GlyphStroke { length: number; weight: number }

export function textParams(l: TextClip, t: number, fps: number, clips?: Clip[], size?: { width: number; height: number }): TextParams {
  const deep = l.textPath === 'layer' ? textCurve3(l, t, fps, clips, size) : null
  const curve = deep ? null : textCurve(l, t, fps, clips, size)
  const runEnd = l.props.tpShift?.keys.length > 1 && (l.textPath === 'own' || l.textPath === 'layer') ? l.pathRunEnd ?? 'exit' : undefined
  const lines = l.accent && !l.counter && l.textPath === 'none' ? pairLines(l.text) : []
  return {
    ...(lines.length > 1 ? { pair: {
      lines, size: Math.max(0.1, numAt(l, 'accentSize', t, fps, 0.88)), overlap: numAt(l, 'accentOverlap', t, fps, 0.16),
      gap: Math.max(0, numAt(l, 'accentGap', t, fps, 0.035)), color: colorToCss(colorAt(l, 'accentColor', t, fps)),
    } } : {}),
    ...(l.counter?.enabled !== false && l.counter ? { counter: counterAt(l, t, fps)! } : {}),
    ...(l.textPath && l.textPath !== 'none' ? { path: {
      kind: l.textPath, fit: l.pathFit, inside: l.pathInside, upright: l.pathUpright, anchor: l.pathAnchor, reverse: l.pathReverse,
      origin: l.textPath === 'arc' ? baselineOrigin(l, Math.max(1, numAt(l, 'fontSize', t, fps, 220))) : 0,
      runEnd,
      ...(curve || deep ? { ...(deep ? { deep } : { curve: curve! }), align: l.align, ends: runEnd ? runEnd === 'fly' ? 'extend' : 'hide' : l.pathEnds } : {}),
      bend: numAt(l, 'tpBend', t, fps, 120), radius: numAt(l, 'tpRadius', t, fps, 180),
      start: numAt(l, 'tpStart', t, fps), height: numAt(l, 'tpHeight', t, fps, 40),
      wavelength: numAt(l, 'tpWavelength', t, fps, 400), length: numAt(l, 'tpLength', t, fps, 800),
      shift: numAt(l, 'tpShift', t, fps), offset: numAt(l, 'tpOffset', t, fps), phase: phaseAt(l, 'tpSpeed', t, fps, 0, -20, 20) % 1,
    } } : {}),
    px: Math.max(1, numAt(l, 'fontSize', t, fps, 220)),
    spacing: numAt(l, 'letterSpacing', t, fps),
    strokeW: Math.max(0, numAt(l, 'strokeWidth', t, fps)),
    lineK: numAt(l, 'lineHeight', t, fps, 0.95),
    fill: colorToCss(colorAt(l, 'textColor', t, fps)),
    stroke: colorToCss(colorAt(l, 'strokeColor', t, fps)),
  }
}

/** Отпечаток растра: совпал — перерисовывать незачем. */
export const textSig = (l: TextClip, p: TextParams, bucket: number) =>
  `${p.counter?.text ?? l.text}|${l.uppercase}|${l.align}|${fontSpec(l, 1)}|${p.px}|${p.spacing}|${p.strokeW}|${p.lineK}|${p.fill}|${p.stroke}|${bucket}${p.pair ? JSON.stringify([l.accent, p.pair, document.fonts.check(fontSpec(l.accent!, 48), l.text)]) : ''}${p.path ? `|path|${JSON.stringify(p.path)}` : ''}${p.coverage ? `|coverage|${JSON.stringify(p.dash)}` : ''}${counterNeedsRaster(p.counter) ? `|counter|${JSON.stringify(p.counter)}` : ''}`

export interface TextRaster {
  box?: { x0: number; y0: number; x1: number; y1: number }
  canvas: OffscreenCanvas
  /** R — заливка текущего слова, G — подложка; отдельно от обычного покрытия текста. */
  wordMask?: OffscreenCanvas
  /** Половина размера растра в пикселях проекта при масштабе 100%: квад идёт от −half до +half вокруг центра слоя */
  halfW: number
  halfH: number
  /** Рамка текста для выделения, пиксели проекта при масштабе 100% */
  boxW: number
  boxH: number
}

const MAX_SIDE = 8192

let shared: OffscreenCanvas | null = null
let sharedCtx: OffscreenCanvasRenderingContext2D | null = null

/** Рисует текст в общий холст. bucket — пикселей растра на пиксель проекта. Пустой текст — null. */
export function rasterText(l: TextClip, p: TextParams, bucket: number): TextRaster | null {
  if (counterNeedsRaster(p.counter)) return rasterCounter(l, p, bucket)
  if (p.counter) l = { ...l, text: p.counter.text }
  if (!l.text.trim()) return null
  shared ??= new OffscreenCanvas(2, 2)
  sharedCtx ??= shared.getContext('2d', { willReadFrequently: true })!
  const ctx = sharedCtx
  const lines = (l.uppercase ? l.text.toUpperCase() : l.text).split('\n')
  let b = bucket
  for (let attempt = 0; attempt < 8; attempt++) {
    const px = p.px * b
    const spacing = p.spacing * b
    const strokeW = p.strokeW * b
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.font = fontSpec(l, px)
    ctx.letterSpacing = `${spacing}px`
    ctx.textBaseline = 'middle'
    ctx.textAlign = l.align
    const metrics = lines.map((s) => numberMeasure(ctx, s))
    const bw = Math.max(1, ...metrics.map((m) => m.width))
    const lineH = px * p.lineK
    const bh = lineH * lines.length
    const ax = l.align === 'left' ? -bw / 2 : l.align === 'right' ? bw / 2 : 0
    // Компенсируем хвостовой letter-spacing у центрированного текста
    const spacingFix = l.align === 'center' ? spacing / 2 : l.align === 'right' ? spacing : 0
    const x = ax + spacingFix
    // Края растра: сами глифы (они бывают шире строки) и обводка
    let ex = bw / 2
    let ey = bh / 2
    metrics.forEach((m, i) => {
      const y = -bh / 2 + lineH * (i + 0.5)
      ex = Math.max(ex, Math.abs(x - m.actualBoundingBoxLeft), Math.abs(x + m.actualBoundingBoxRight))
      ey = Math.max(ey, Math.abs(y - m.actualBoundingBoxAscent), Math.abs(y + m.actualBoundingBoxDescent))
    })
    // Запас: обводка плюс пиксель на сглаживание
    const pad = strokeW + 2
    // Половины — целые: центр слоя попадает на границу текселя, при масштабе 1:1 растр ложится пиксель в пиксель
    const halfW = Math.ceil(ex + pad)
    const halfH = Math.ceil(ey + pad)
    if ((halfW * 2 > MAX_SIDE || halfH * 2 > MAX_SIDE) && attempt < 7) {
      b /= Math.SQRT2
      continue
    }
    shared.width = halfW * 2
    shared.height = halfH * 2
    // Смена размера сбрасывает состояние холста
    ctx.setTransform(1, 0, 0, 1, halfW, halfH)
    ctx.font = fontSpec(l, px)
    ctx.letterSpacing = `${spacing}px`
    ctx.textBaseline = 'middle'
    ctx.textAlign = l.align
    if (p.coverage) ctx.globalCompositeOperation = 'lighter'
    if (p.dash?.length) strokeDash(ctx, p.dash.length * b, p.dash)
    let index = 0
    lines.forEach((s, i) => {
      const y = -bh / 2 + lineH * (i + 0.5)
      if (strokeW > 0 && (!p.dash || p.dash.end > p.dash.start)) {
        ctx.lineJoin = 'round'
        // Круглый конец пера вместе с круглым стыком: законченный под пунктиром контур совпадает с цельным, ступеньки в его начале нет.
        // Замер длины идёт с торцом: круглый конец закрыл бы последние доли пикселя разрыва раньше времени
        ctx.lineCap = p.dash?.glyphs ? 'round' : 'butt'
        ctx.miterLimit = 2
        ctx.lineWidth = strokeW * 2
        ctx.strokeStyle = p.stroke
        if (p.dash?.glyphs) {
          const left = x - (l.align === 'center' ? numberMeasure(ctx, s).width / 2 : l.align === 'right' ? numberMeasure(ctx, s).width : 0)
          ctx.textAlign = 'left'
          strokeTextGlyphs(ctx, s, left, y, p, b, index)
          ctx.textAlign = l.align
        } else numberText(ctx, s, x, y, true)
      }
      ctx.fillStyle = p.fill
      numberText(ctx, s, x, y)
      index += [...graphemes.segment(s)].filter(v => v.segment.trim()).length
    })
    return { canvas: shared, halfW: halfW / b, halfH: halfH / b, boxW: (bw + strokeW * 2) / b, boxH: (bh + strokeW * 2) / b }
  }
  return null
}

/** Частичный штрих не может выходить за цельный: Canvas по-разному сглаживает торец и замкнутый стык. */
export function nestedTextStroke(draw: (p: TextParams) => TextRaster | null, p: TextParams) {
  const part = draw(p)
  if (!part || !p.dash) return part
  const w = part.canvas.width, h = part.canvas.height
  const data = part.canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h)
  const full = draw({ ...p, dash: undefined })!
  const base = full.canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, w, h).data
  for (let i = 0; i < data.data.length; i += 4) {
    const alpha = data.data[i + 3] / 255
    data.data[i] = Math.round(data.data[i] * alpha)
    data.data[i + 1] = Math.min(Math.round(data.data[i + 1] * alpha), Math.round(base[i + 1] * base[i + 3] / 255))
    data.data[i + 2] = Math.round(data.data[i + 2] * alpha)
    data.data[i + 3] = 255
  }
  full.canvas.getContext('2d')!.putImageData(data, 0, 0)
  return { ...part, canvas: full.canvas }
}

const contourLengths = new Map<string, number>()
/** Canvas не отдаёт контуры шрифта. Префикс пунктира измеряет самый длинный контур без разбора файла шрифта. */
export function textContourLength(l: TextClip, p: TextParams) {
  if (p.counter) { l = { ...l, text: p.counter.text }; p = { ...p, counter: undefined } }
  const key = `${textSig(l, { ...p, fill: '', stroke: '', coverage: false, dash: undefined, strokeW: 0 }, 1)}|${fontState(l, p.px)}`
  const hit = contourLengths.get(key)
  if (hit !== undefined) return hit
  const k = Math.min(1, 128 / p.px)
  const probe: TextParams = { ...p, px: p.px * k, spacing: p.spacing * k, strokeW: 0.5, fill: 'transparent', stroke: '#fff', coverage: false, dash: undefined }
  const full = rasterText(l, probe, 1)
  if (!full) return 1
  let lo = 0, hi = (full.boxW + probe.px * 2) * 4
  // Даже длинный dash иначе сглаживает шов замкнутой буквы. Сравниваем два dash, а не dash с цельным контуром.
  const reference = rasterText(l, { ...probe, dash: { length: 1e7, start: 0, end: hi / 1e7, offset: 0 } }, 1)!
  const data = reference.canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, reference.canvas.width, reference.canvas.height).data
  // 18 делений дают точность лучше 0,1 единицы даже у очень длинной строки.
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2
    const r = rasterText(l, { ...probe, dash: { length: 1e7, start: 0, end: mid / 1e7, offset: 0 } }, 1)!
    const test = r.canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, r.canvas.width, r.canvas.height).data
    let equal = true
    for (let j = 3; j < data.length; j += 4) if (data[j] !== test[j]) { equal = false; break }
    if (equal) hi = mid
    else lo = mid
  }
  if (contourLengths.size >= 32) contourLengths.delete(contourLengths.keys().next().value!)
  contourLengths.set(key, hi / k)
  return hi / k
}

let measureCtx: OffscreenCanvasRenderingContext2D | null = null

/** Нулевой изгиб начинается с прежнего места строки; контур при этом проходит под основанием букв. */
function baselineOrigin(l: TextClip, px: number) {
  measureCtx ??= new OffscreenCanvas(2, 2).getContext('2d', { willReadFrequently: true })!
  measureCtx.font = fontSpec(l, px)
  measureCtx.textBaseline = 'middle'
  return -measureCtx.measureText('Hg').alphabeticBaseline
}

/** Рамка текста без растра (для пустых кадров и групп), пиксели проекта. */
export function measureText(l: TextClip, p: TextParams) {
  if (p.counter) l = { ...l, text: p.counter.text }
  measureCtx ??= new OffscreenCanvas(2, 2).getContext('2d', { willReadFrequently: true })!
  const ctx = measureCtx
  if (p.pair) {
    const { boxW, boxH } = layoutText(ctx, l, p, 1, 'line')
    return { w: boxW, h: boxH }
  }
  ctx.font = fontSpec(l, p.px)
  ctx.letterSpacing = `${p.spacing}px`
  const lines = (l.uppercase ? l.text.toUpperCase() : l.text).split('\n')
  const bw = Math.max(1, ...lines.map((s) => numberMeasure(ctx, s).width))
  return { w: bw + p.strokeW * 2, h: p.px * p.lineK * lines.length + p.strokeW * 2 }
}

/** Корзина масштаба: следующая степень √2 от экранного масштаба. Результат не зависит от того, как к масштабу пришли. */
export function scaleBucket(s: number) {
  const v = Math.max(1e-3, s)
  return Math.SQRT2 ** Math.ceil(Math.log(v) / Math.log(Math.SQRT2) - 1e-6)
}

export interface TextUnit {
  counter?: CounterCell
  ink?: [number, number][]
  text: string
  x: number
  y: number
  width: number
  left: number
  right: number
  top: number
  bottom: number
  lineTop: number
  lineBottom: number
  wordIndex: number
  lineIndex: number
}

const graphemes = new Intl.Segmenter('ru', { granularity: 'grapheme' })

const inkHulls = new Map<string, [number, number][]>()
/** Пустые углы прямоугольника буквы при наклоне давали до 16 px лишней рамки. */
function glyphInk(ctx: OffscreenCanvasRenderingContext2D, text: string, stroke: number) {
  const key = `${ctx.font}|${ctx.letterSpacing}|${ctx.textBaseline}|${stroke}|${text}`
  const hit = inkHulls.get(key)
  if (hit) return hit
  const m = numberMeasure(ctx, text), ox = Math.ceil(m.actualBoundingBoxLeft + stroke + 2), oy = Math.ceil(m.actualBoundingBoxAscent + stroke + 2)
  const cv = new OffscreenCanvas(Math.max(1, Math.ceil(ox + m.actualBoundingBoxRight + stroke + 2)), Math.max(1, Math.ceil(oy + m.actualBoundingBoxDescent + stroke + 2)))
  const c = cv.getContext('2d', { willReadFrequently: true })!
  c.font = ctx.font; c.letterSpacing = ctx.letterSpacing; c.textBaseline = ctx.textBaseline; c.textAlign = 'left'
  c.fillStyle = '#fff'; c.strokeStyle = '#fff'; c.lineWidth = stroke * 2; c.lineJoin = 'round'
  if (stroke > 0) c.strokeText(text, ox, oy)
  c.fillText(text, ox, oy)
  const data = c.getImageData(0, 0, cv.width, cv.height).data, points: [number, number][] = []
  for (let y = 0; y < cv.height; y++) {
    let first = -1, last = -1
    for (let x = 0; x < cv.width; x++) if (data[(y * cv.width + x) * 4 + 3]) { if (first < 0) first = x; last = x }
    if (first >= 0) for (const x of [first, last + 1]) for (const py of [y, y + 1]) points.push([x - ox, py - oy])
  }
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const cross = (a: number[], b: number[], c: number[]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
  const side = (pts: [number, number][]) => {
    const out: [number, number][] = []
    for (const p of pts) { while (out.length > 1 && cross(out.at(-2)!, out.at(-1)!, p) <= 0) out.pop(); out.push(p) }
    return out.slice(0, -1)
  }
  const hull = [...side(points), ...side([...points].reverse())]
  if (inkHulls.size >= 256) inkHulls.delete(inkHulls.keys().next().value!)
  inkHulls.set(key, hull)
  return hull
}

const glyphMetrics = new Map<string, GlyphStroke[]>()
export function glyphStrokes(l: TextClip, p: TextParams) {
  if (p.counter) { l = { ...l, text: p.counter.text }; p = { ...p, counter: undefined } }
  const key = textSig(l, { ...p, coverage: false, fill: '', stroke: '', dash: undefined, strokeW: 0 }, 1)
  const cached = glyphMetrics.get(key)
  if (cached) return cached
  const k = Math.min(1, 128 / p.px), unique = new Map<string, GlyphStroke>()
  const result = [...graphemes.segment((l.uppercase ? l.text.toUpperCase() : l.text).replaceAll('\n', ''))].filter(v => v.segment.trim()).map(v => {
    let metric = unique.get(v.segment)
    if (!metric) {
      const glyph = { ...l, text: v.segment }
      const length = textContourLength(glyph, p)
      const r = rasterText(glyph, { ...p, px: p.px * k, spacing: 0, strokeW: 0.5, coverage: false, fill: 'transparent', stroke: '#fff', dash: undefined }, 1)!
      const a = r.canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, r.canvas.width, r.canvas.height).data
      let sum = 0
      for (let i = 3; i < a.length; i += 4) sum += a[i] / 255
      metric = { length, weight: sum / k }
      unique.set(v.segment, metric)
    }
    return metric
  })
  if (glyphMetrics.size >= 32) glyphMetrics.delete(glyphMetrics.keys().next().value!)
  glyphMetrics.set(key, result)
  return result
}

/** Canvas начинает пунктир заново на каждом контуре: с общей длиной строки короткие буквы заканчивались раньше длинных.
 *  Поэтому у каждой буквы своя длина. «По очереди» делит общий ход по весам букв; пробелы не задерживают перо. */
export function strokeTextGlyphs(ctx: OffscreenCanvasRenderingContext2D, text: string, x: number, y: number, p: TextParams, b: number, index: number) {
  const dash = p.dash!, metrics = dash.glyphs!
  const total = metrics.reduce((sum, m) => sum + m.weight, 0)
  let before = metrics.slice(0, index).reduce((sum, m) => sum + m.weight, 0)
  const span = Math.max(0, dash.end - dash.start)
  const start = ((dash.start + dash.offset) % 1 + 1) % 1
  const intervals = [[start, Math.min(1, start + span)], [0, Math.max(0, start + span - 1)]]
  for (const v of graphemes.segment(text)) {
    if (!v.segment.trim()) continue
    const m = metrics[index++]
    if (!m) continue
    const gx = x + numberMeasure(ctx, text.slice(0, v.index + v.segment.length)).width - numberMeasure(ctx, v.segment).width
    for (const [lo, hi] of intervals) {
      const a = dash.sequence ? Math.max(0, (lo * total - before) / m.weight) : lo
      const z = dash.sequence ? Math.min(1, (hi * total - before) / m.weight) : hi
      if (z <= a) continue
      strokeDash(ctx, m.length * b, { start: a, end: z, offset: 0 })
      ctx.strokeText(v.segment, gx, y)
    }
    before += m.weight
  }
}

export const textCharCount = (s: string) => [...graphemes.segment(s)].filter(v => v.segment.trim()).length

/** Единицы в пикселях растра; префикс учитывает кернинг у границы соседних букв. */
export function layoutText(ctx: OffscreenCanvasRenderingContext2D, l: TextClip, p: TextParams, b: number, unit: 'char' | 'word' | 'line') {
  if (counterNeedsRaster(p.counter)) {
    const layout = counterLayout(ctx, l, p, b)
    if (unit === 'char') return layout
    const ids = [...new Set(layout.units.map(u => unit === 'word' ? u.wordIndex : u.lineIndex))]
    const units = ids.map(id => {
      const parts = layout.units.filter(u => (unit === 'word' ? u.wordIndex : u.lineIndex) === id)
      const x = Math.min(...parts.map(u => u.x)), right = Math.max(...parts.map(u => u.x + u.width))
      return { ...parts[0], counter: undefined, text: parts.map(u => u.text).join(''), x, width: right - x, left: Math.min(...parts.map(u => u.left)), right: Math.max(...parts.map(u => u.right)) }
    })
    return { ...layout, units }
  }
  if (p.counter) l = { ...l, text: p.counter.text }
  const px = p.px * b, spacing = p.spacing * b, stroke = p.strokeW * b
  ctx.font = fontSpec(l, px)
  ctx.letterSpacing = `${spacing}px`
  ctx.textAlign = 'left'
  ctx.textBaseline = hasTextPath(p) ? 'alphabetic' : 'middle'
  const lines = p.pair ? p.pair.lines.map((s, i, all) => l.uppercase && i < all.length - 1 ? s.toUpperCase() : s)
    : (l.uppercase ? l.text.toUpperCase() : l.text).split('\n')
  const last = lines.length - 1
  const setFont = (i: number) => {
    if (!p.pair) return
    ctx.font = i === last ? fontSpec(l.accent!, px * p.pair.size) : fontSpec(l, px)
    ctx.letterSpacing = i === last ? '0px' : `${spacing}px`
  }
  const metrics = lines.map((s, i) => { setFont(i); return numberMeasure(ctx, s) })
  const bw = Math.max(1, ...metrics.map(m => m.width))
  const lineH = px * p.lineK
  // Сводим именно видимые края букв, включая выносные элементы рукописных шрифтов.
  const ys = lines.map((_, i) => lineH * i)
  let bh = lineH * lines.length, center = bh / 2 - lineH / 2
  if (p.pair) {
    ys[last] = ys[last - 1] + metrics[last - 1].actualBoundingBoxDescent + metrics[last].actualBoundingBoxAscent - px * p.pair.overlap
    const top = Math.min(...metrics.map((m, i) => ys[i] - m.actualBoundingBoxAscent))
    const bottom = Math.max(...metrics.map((m, i) => ys[i] + m.actualBoundingBoxDescent))
    bh = bottom - top
    center = (top + bottom) / 2
  }
  const units: TextUnit[] = []
  let ex = bw / 2, ey = bh / 2
  let wordIndex = 0
  lines.forEach((s, i) => {
    setFont(i)
    const m = metrics[i], y = p.pair ? ys[i] - center : -bh / 2 + lineH * (i + 0.5)
    const x = (l.align === 'left' ? -bw / 2 : l.align === 'right' ? bw / 2 - m.width : -m.width / 2)
      + (p.pair && i === last ? 0 : l.align === 'center' ? spacing / 2 : l.align === 'right' ? spacing : 0)
    ex = Math.max(ex, Math.abs(x - m.actualBoundingBoxLeft), Math.abs(x + m.actualBoundingBoxRight))
    ey = Math.max(ey, Math.abs(y - m.actualBoundingBoxAscent), Math.abs(y + m.actualBoundingBoxDescent))
    const lineTop = Math.min(y - lineH / 2, y - m.actualBoundingBoxAscent) - stroke - 2
    const lineBottom = Math.max(y + lineH / 2, y + m.actualBoundingBoxDescent) + stroke + 2
    const parts = unit === 'line' ? [{ text: s, end: s.length }]
      : unit === 'word' ? [...s.matchAll(/\S+/gu)].map(m => ({ text: m[0], end: m.index + m[0].length }))
      : [...graphemes.segment(s)].filter(v => v.segment.trim()).map(v => ({ text: v.segment, end: v.index + v.segment.length }))
    const wordParts = [...s.matchAll(/\S+/gu)]
    for (const part of parts) {
      if (!part.text.trim()) continue
      const m = numberMeasure(ctx, part.text)
      const ux = x + numberMeasure(ctx, s.slice(0, part.end)).width - m.width
      units.push({ text: part.text, x: ux, y, width: m.width,
        ...(p.path && unit === 'char' ? { ink: glyphInk(ctx, part.text, stroke) } : {}),
        left: ux - m.actualBoundingBoxLeft - stroke - 2, right: ux + m.actualBoundingBoxRight + stroke + 2,
        top: y - m.actualBoundingBoxAscent - stroke - 2, bottom: y + m.actualBoundingBoxDescent + stroke + 2,
        lineTop, lineBottom, wordIndex: wordIndex + Math.max(0, wordParts.findIndex(w => part.end <= w.index + w[0].length)), lineIndex: i })
    }
    wordIndex += wordParts.length
  })
  const anchors = metrics.map(m => p.path?.anchor === 'center' ? (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / (2 * b)
    : p.path?.anchor === 'top' ? m.actualBoundingBoxAscent / b : p.path?.anchor === 'bottom' ? -m.actualBoundingBoxDescent / b : 0)
  return { units, ex, ey, anchors, boxW: ((p.pair ? ex * 2 : bw) + stroke * 2) / b, boxH: (bh + stroke * 2) / b, width: bw / b, lineWidths: metrics.map(m => m.width / b) }
}

export const hasTextPath = (p: TextParams) => !!p.path && !(p.path.kind === 'arc' && p.path.bend === 0 && p.path.shift === 0 && !p.path.offset && !p.path.fit && !p.path.reverse && (!p.path.anchor || p.path.anchor === 'baseline'))

/** Положения полных букв не зависят от появления: выделение не прыгает во время печати. */
export function textPathLayout(layout: ReturnType<typeof layoutText>, p: TextParams, b: number) {
  let spec = p.path!
  let flyOpacity = 1
  if (spec.runEnd && (spec.curve || spec.deep) && layout.units.length) {
    const map = createTextPath({ ...spec, shift: 0 }, layout.width), start = map.point(0)
    const anchor = 'distance' in start && typeof start.distance === 'number' ? start.distance : map.span / 2
    const span = textRunSpan(map.span, anchor, map.factor, p.px, layout.units.map(u => ({ s: (u.x + u.width / 2) / b, advance: u.width / b,
      margin: Math.max(u.x + u.width / 2 - u.left, u.right - u.x - u.width / 2) / b })))
    if (spec.runEnd === 'stop') spec = { ...spec, shift: Math.min(spec.shift, span.stop) }
    if (spec.runEnd === 'fly') {
      const f = Math.max(0, Math.min(1, (spec.shift - span.flyStart) / span.flyLength))
      flyOpacity = 1 - f * f * (3 - 2 * f)
    }
  }
  const maps = layout.lineWidths.map(w => createTextPath(spec, spec.kind === 'circle' || spec.kind === 'ring' ? w : layout.width))
  const points = layout.units.map(u => {
    const s = (u.x + u.width / 2) / b, n = u.y / b - (p.path?.offset ?? 0)
    const q = maps[u.lineIndex].point(s, n)
    const pathX = q.x, pathY = q.y
    q.angle = (p.path?.upright ? 0 : q.angle) + (p.path?.reverse ? Math.PI : 0)
    const anchor = layout.anchors[u.lineIndex]
    q.x -= Math.sin(q.angle) * anchor
    q.y += Math.cos(q.angle) * anchor
    const distance = 'distance' in q ? q.distance as number : 0
    const fade = Math.max(1, u.width / b)
    const margin = Math.max(u.x + u.width / 2 - u.left, u.right - u.x - u.width / 2) / b
    const line = p.path!.curve ?? p.path!.deep?.curve
    const open = !!line && (!line.closed || !!p.path!.runEnd)
    const edge = open ? Math.max(0, Math.min(1, (distance - margin) / fade, p.path!.ends === 'extend' || p.path!.runEnd === 'stop' ? 1 : (maps[u.lineIndex].span - distance - margin) / fade)) : 1
    const opacity = !p.path!.runEnd && p.path!.ends === 'extend' ? 1 : edge * edge * (3 - 2 * edge)
    return { ...q, pathX, pathY, margin, advance: u.width / b, opacity: opacity * flyOpacity, s, n, distance, text: u.text, lineIndex: u.lineIndex }
  })
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  layout.units.forEach((u, i) => {
    const q = points[i], co = Math.cos(q.angle), si = Math.sin(q.angle)
    if (q.opacity <= 0) return
    const ink = u.ink?.length ? u.ink : [[u.left - u.x, u.top - u.y], [u.right - u.x, u.top - u.y], [u.left - u.x, u.bottom - u.y], [u.right - u.x, u.bottom - u.y]]
    for (const [x, y] of ink) {
      const dx = (x - u.width / 2) / b, dy = y / b
      const px = q.x + co * dx - si * dy, py = q.y + si * dx + co * dy
      box.x0 = Math.min(box.x0, px - 1 / b); box.x1 = Math.max(box.x1, px + 1 / b)
      box.y0 = Math.min(box.y0, py - 1 / b); box.y1 = Math.max(box.y1, py + 1 / b)
    }
  })
  if (!Number.isFinite(box.x0)) Object.assign(box, { x0: -1, y0: -1, x1: 1, y1: 1 })
  return { points, box }
}

export function textPathGeometry(l: TextClip, t: number, fps: number, clips?: Clip[], size?: { width: number; height: number }) {
  const p = textParams(l, t, fps, clips, size)
  const c = new OffscreenCanvas(2, 2).getContext('2d')!
  const layout = layoutText(c, l, p, 1, 'char')
  return { ...textPathLayout(layout, { ...p, path: p.path ?? { kind: 'none', bend: 0, radius: 180, start: 0, height: 0, wavelength: 400, phase: 0, shift: 0, length: layout.width, fit: false, inside: false, upright: false } }, 1), width: layout.width, lineWidths: layout.lineWidths, params: p }
}
