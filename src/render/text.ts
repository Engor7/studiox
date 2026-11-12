/// Растр текста: через Canvas 2D только при смене параметров текста или корзины масштаба, трансформ — забота квада.
/// Растр на CPU: результат повторяется байт в байт, на паузе и в экспорте.
import { colorAt, numAt } from '../lib/anim'
import { colorToCss } from '../lib/props'
import { fontSpec } from '../lib/text'
import type { TextClip } from '../lib/types'
import { strokeDash } from './shape'

export interface TextParams {
  px: number
  spacing: number
  strokeW: number
  lineK: number
  fill: string
  stroke: string
  coverage?: boolean
  dash?: { length: number; start: number; end: number; offset: number }
}

export function textParams(l: TextClip, t: number, fps: number): TextParams {
  return {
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
  `${l.text}|${l.uppercase}|${l.align}|${fontSpec(l, 1)}|${p.px}|${p.spacing}|${p.strokeW}|${p.lineK}|${p.fill}|${p.stroke}|${bucket}${p.coverage ? `|coverage|${JSON.stringify(p.dash)}` : ''}`

export interface TextRaster {
  canvas: OffscreenCanvas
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
    const metrics = lines.map((s) => ctx.measureText(s))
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
    if (p.dash) strokeDash(ctx, p.dash.length * b, p.dash)
    lines.forEach((s, i) => {
      const y = -bh / 2 + lineH * (i + 0.5)
      if (strokeW > 0 && (!p.dash || p.dash.end > p.dash.start)) {
        ctx.lineJoin = 'round'
        ctx.miterLimit = 2
        ctx.lineWidth = strokeW * 2
        ctx.strokeStyle = p.stroke
        ctx.strokeText(s, x, y)
      }
      ctx.fillStyle = p.fill
      ctx.fillText(s, x, y)
    })
    return { canvas: shared, halfW: halfW / b, halfH: halfH / b, boxW: (bw + strokeW * 2) / b, boxH: (bh + strokeW * 2) / b }
  }
  return null
}

const contourLengths = new Map<string, number>()
/** Canvas не отдаёт контуры шрифта. Префикс пунктира измеряет самый длинный контур без разбора файла шрифта. */
export function textContourLength(l: TextClip, p: TextParams) {
  const key = `${textSig(l, { ...p, fill: '', stroke: '', coverage: false, dash: undefined, strokeW: 0 }, 1)}|${document.fonts.check(fontSpec(l, p.px), l.text)}`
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

/** Рамка текста без растра (для пустых кадров и групп), пиксели проекта. */
export function measureText(l: TextClip, p: TextParams) {
  measureCtx ??= new OffscreenCanvas(2, 2).getContext('2d', { willReadFrequently: true })!
  const ctx = measureCtx
  ctx.font = fontSpec(l, p.px)
  ctx.letterSpacing = `${p.spacing}px`
  const lines = (l.uppercase ? l.text.toUpperCase() : l.text).split('\n')
  const bw = Math.max(1, ...lines.map((s) => ctx.measureText(s).width))
  return { w: bw + p.strokeW * 2, h: p.px * p.lineK * lines.length + p.strokeW * 2 }
}

/** Корзина масштаба: следующая степень √2 от экранного масштаба. Результат не зависит от того, как к масштабу пришли. */
export function scaleBucket(s: number) {
  const v = Math.max(1e-3, s)
  return Math.SQRT2 ** Math.ceil(Math.log(v) / Math.log(Math.SQRT2) - 1e-6)
}

export interface TextUnit {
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
}

const graphemes = new Intl.Segmenter('ru', { granularity: 'grapheme' })

/** Единицы в пикселях растра; префикс учитывает кернинг у границы соседних букв. */
export function layoutText(ctx: OffscreenCanvasRenderingContext2D, l: TextClip, p: TextParams, b: number, unit: 'char' | 'word' | 'line') {
  const px = p.px * b, spacing = p.spacing * b, stroke = p.strokeW * b
  ctx.font = fontSpec(l, px)
  ctx.letterSpacing = `${spacing}px`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  const lines = (l.uppercase ? l.text.toUpperCase() : l.text).split('\n')
  const metrics = lines.map(s => ctx.measureText(s)), bw = Math.max(1, ...metrics.map(m => m.width))
  const lineH = px * p.lineK, bh = lineH * lines.length
  const units: TextUnit[] = []
  let ex = bw / 2, ey = bh / 2
  lines.forEach((s, i) => {
    const m = metrics[i], y = -bh / 2 + lineH * (i + 0.5)
    const x = (l.align === 'left' ? -bw / 2 : l.align === 'right' ? bw / 2 - m.width : -m.width / 2)
      + (l.align === 'center' ? spacing / 2 : l.align === 'right' ? spacing : 0)
    ex = Math.max(ex, Math.abs(x - m.actualBoundingBoxLeft), Math.abs(x + m.actualBoundingBoxRight))
    ey = Math.max(ey, Math.abs(y - m.actualBoundingBoxAscent), Math.abs(y + m.actualBoundingBoxDescent))
    const lineTop = Math.min(y - lineH / 2, y - m.actualBoundingBoxAscent) - stroke - 2
    const lineBottom = Math.max(y + lineH / 2, y + m.actualBoundingBoxDescent) + stroke + 2
    const parts = unit === 'line' ? [{ text: s, end: s.length }]
      : unit === 'word' ? [...s.matchAll(/\S+/gu)].map(m => ({ text: m[0], end: m.index + m[0].length }))
      : [...graphemes.segment(s)].filter(v => v.segment.trim()).map(v => ({ text: v.segment, end: v.index + v.segment.length }))
    for (const part of parts) {
      if (!part.text.trim()) continue
      const m = ctx.measureText(part.text)
      const ux = x + ctx.measureText(s.slice(0, part.end)).width - m.width
      units.push({ text: part.text, x: ux, y, width: m.width,
        left: ux - m.actualBoundingBoxLeft - stroke - 2, right: ux + m.actualBoundingBoxRight + stroke + 2,
        top: y - m.actualBoundingBoxAscent - stroke - 2, bottom: y + m.actualBoundingBoxDescent + stroke + 2,
        lineTop, lineBottom })
    }
  })
  return { units, ex, ey, boxW: (bw + stroke * 2) / b, boxH: (bh + stroke * 2) / b }
}
