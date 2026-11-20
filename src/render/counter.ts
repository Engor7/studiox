/// Колонки счётчика: общая раскладка для обычного растра, появления текста и текста по линии.
import { drumPosition, flowPosition, type CounterState, type CounterToken } from '../lib/counter'
import { fontSpec } from '../lib/text'
import type { TextClip } from '../lib/types'
import type { TextParams, TextRaster, TextUnit } from './text'
import { numberMeasure } from './textNumbers'
import { hasTextPath, layoutText, strokeTextGlyphs } from './text'

export interface CounterCell { id: string; place?: number; index: number; position: number; velocity: number; opacity: number; digit: boolean; state: CounterState }
const mix = (a: number, b: number, p: number) => a + (b - a) * p
const mod = (n: number) => ((n % 10) + 10) % 10

function positions(ctx: OffscreenCanvasRenderingContext2D, tokens: CounterToken[]) {
  const digitWidth = Math.max(...[...'0123456789'].map(d => ctx.measureText(d).width))
  const text = tokens.map(t => t.text).join('')
  let end = 0
  const items = tokens.map(t => {
    end += t.text.length
    const width = t.place === undefined ? numberMeasure(ctx, t.text).width : digitWidth
    return { ...t, x: numberMeasure(ctx, text.slice(0, end)).width - width, width, position: Number(t.text), opacity: 1 }
  })
  return { items, width: numberMeasure(ctx, text).width, digitWidth }
}

export function counterLayout(ctx: OffscreenCanvasRenderingContext2D, l: TextClip, p: TextParams, b: number) {
  const state = p.counter!, px = p.px * b, stroke = p.strokeW * b
  ctx.font = fontSpec(l, px)
  ctx.letterSpacing = `${p.spacing * b}px`
  ctx.textBaseline = hasTextPath(p) ? 'alphabetic' : 'middle'
  ctx.textAlign = 'left'
  let old = positions(ctx, state.from)
  if (state.previous) {
    const prior = counterLayout(ctx, l, { ...p, counter: state.previous }, b)
    old = { ...old, width: prior.width * b, items: prior.units.filter(u => u.counter!.opacity > 0).map(u => ({ id: u.counter!.id, text: u.text, place: u.counter!.place, x: u.x + prior.width * b / 2 - (l.align === 'center' ? p.spacing * b / 2 : l.align === 'right' ? p.spacing * b : 0), width: u.width, position: u.counter!.position, opacity: u.counter!.opacity })) }
  }
  const next = positions(ctx, state.to)
  const oldMap = new Map(old.items.map(t => [t.id, t])), newMap = new Map(next.items.map(t => [t.id, t]))
  const progress = state.mode === 'flow' ? state.progress : 1
  const width = mix(old.width, next.width, progress)
  const metric = ctx.measureText('0123456789'), top = -metric.actualBoundingBoxAscent - stroke - px * state.fade - 2, bottom = metric.actualBoundingBoxDescent + stroke + px * state.fade + 2
  const tokens = [...next.items, ...old.items.filter(t => !newMap.has(t.id))]
  const anchor = (id: string, source: typeof old, target: typeof old) => {
    const at = source.items.findIndex(t => t.id === id)
    for (let i = at + 1; i < source.items.length; i++) {
      const hit = target.items.find(t => t.id === source.items[i].id)
      if (hit) return hit.x
    }
    return target.width
  }
  const wordParts = [...state.text.matchAll(/\S+/gu)]
  const units: TextUnit[] = tokens.filter(t => t.text.trim()).map((token, index) => {
    const a = oldMap.get(token.id), z = newMap.get(token.id), digit = token.place !== undefined
    const x = mix(a?.x ?? anchor(token.id, next, old), z?.x ?? anchor(token.id, old, next), progress) - width / 2 + (l.align === 'center' ? p.spacing * b / 2 : l.align === 'right' ? p.spacing * b : 0)
    let position = Number(token.text), velocity = 0
    const opacity = state.mode !== 'flow' ? 1 : !a ? state.opacity : !z ? a.opacity * (1 - state.opacity) : mix(a.opacity, 1, state.opacity)
    if (digit && state.mode === 'drum') {
      position = drumPosition(state.value, token.place!, state.settings.decimals)
      velocity = drumPosition(state.after, token.place!, state.settings.decimals) - drumPosition(state.before, token.place!, state.settings.decimals)
    } else if (digit) {
      position = flowPosition(a?.position ?? 0, Number(z?.text ?? '0'), state.direction, progress)
      // У неизменившегося разряда нулевая скорость, независимо от движения соседей.
      velocity = flowPosition(a?.position ?? 0, Number(z?.text ?? '0'), state.direction, state.progressAfter) - flowPosition(a?.position ?? 0, Number(z?.text ?? '0'), state.direction, state.progressBefore)
    }
    return { text: token.text, x, y: 0, width: token.width, left: x - stroke - 2, right: x + token.width + stroke + 2,
      top, bottom, lineTop: top, lineBottom: bottom, lineIndex: 0, wordIndex: Math.max(0, wordParts.findIndex(w => token.x <= ctx.measureText(state.text.slice(0, w.index + w[0].length)).width)),
      counter: { id: token.id, place: token.place, index, position, velocity, opacity, digit, state } }
  })
  return { units, ex: width / 2 + stroke + 2, ey: Math.max(Math.abs(top), Math.abs(bottom)), anchors: [0], boxW: width / b + p.strokeW * 2, boxH: p.px * p.lineK + p.strokeW * 2, width: width / b, lineWidths: [width / b] }
}

let cellCanvas: OffscreenCanvas | null = null
/** Отдельная маска колонки не растушёвывает соседей, обводку или неподвижный знак. */
export function drawCounterUnit(c: OffscreenCanvasRenderingContext2D, u: TextUnit, p: TextParams, b: number) {
  const cell = u.counter!, alpha = c.globalAlpha * cell.opacity
  if (alpha <= 0) return
  const stroke = p.strokeW * b, px = p.px * b
  const paint = (ctx: OffscreenCanvasRenderingContext2D, text: string, x: number, y: number) => {
    if (stroke > 0 && (!p.dash || p.dash.end > p.dash.start)) {
      if (p.dash?.glyphs) strokeTextGlyphs(ctx, text, x, y, p, b, Math.min(cell.index, p.dash.glyphs.length - 1))
      else ctx.strokeText(text, x, y)
    }
    ctx.fillText(text, x, y)
  }
  if (!cell.digit || Math.abs(cell.velocity) < 1e-8 && Math.abs(cell.position - Math.round(cell.position)) < 1e-8) {
    c.save(); c.globalAlpha = alpha
    paint(c, cell.digit ? String(mod(Math.round(cell.position))) : u.text, -u.width / 2, 0)
    c.restore()
    return
  }
  const metric = c.measureText('0123456789'), ascent = metric.actualBoundingBoxAscent, descent = metric.actualBoundingBoxDescent
  const fade = px * cell.state.fade, top = -ascent - stroke - fade - 2, bottom = descent + stroke + fade + 2
  const halfW = Math.ceil(u.width / 2 + stroke + 2), halfH = Math.ceil(Math.max(-top, bottom))
  cellCanvas ??= new OffscreenCanvas(2, 2)
  cellCanvas.width = halfW * 2; cellCanvas.height = halfH * 2
  const ctx = cellCanvas.getContext('2d')!
  ctx.translate(halfW, halfH)
  ctx.font = c.font; ctx.letterSpacing = c.letterSpacing; ctx.textBaseline = c.textBaseline; ctx.textAlign = 'left'
  ctx.fillStyle = c.fillStyle; ctx.strokeStyle = c.strokeStyle; ctx.lineWidth = c.lineWidth; ctx.lineJoin = c.lineJoin; ctx.lineCap = c.lineCap
  const row = Math.max(px * 0.85, ascent + descent + stroke * 2 + 2)
  const smear = Math.min(10, Math.abs(cell.velocity) * cell.state.blur)
  const samples = smear > 0.01 ? 17 : 1
  ctx.globalCompositeOperation = 'lighter'
  ctx.globalAlpha = 1 / samples
  for (let j = 0; j < samples; j++) {
    const pos = cell.position + (samples > 1 ? j / (samples - 1) - 0.5 : 0) * smear
    for (let k = Math.floor(pos); k <= Math.ceil(pos); k++) {
      ctx.globalAlpha = Math.min(1, Math.max(0, (1 - Math.abs(k - pos)) / 0.15)) / samples
      paint(ctx, String(mod(k)), -u.width / 2, (k - pos) * row)
    }
  }
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'destination-in'
  const mask = ctx.createLinearGradient(0, top, 0, bottom)
  const span = bottom - top, edge = Math.min(0.49, Math.max(0.001, fade / span))
  mask.addColorStop(0, 'transparent'); mask.addColorStop(edge, '#fff'); mask.addColorStop(1 - edge, '#fff'); mask.addColorStop(1, 'transparent')
  ctx.fillStyle = mask
  ctx.fillRect(-halfW, top, halfW * 2, span)
  // Вне колонки прозрачность должна быть нулевой, даже если там лежит соседняя цифра барабана.
  ctx.clearRect(-halfW, -halfH, halfW * 2, Math.max(0, top + halfH))
  ctx.clearRect(-halfW, bottom, halfW * 2, Math.max(0, halfH - bottom))
  c.save(); c.globalAlpha = alpha; c.drawImage(cellCanvas, -halfW, -halfH); c.restore()
}

let canvas: OffscreenCanvas | null = null
export function rasterCounter(l: TextClip, p: TextParams, bucket: number): TextRaster | null {
  canvas ??= new OffscreenCanvas(2, 2)
  let b = bucket
  for (let attempt = 0; attempt < 8; attempt++) {
    const c = canvas.getContext('2d')!, layout = layoutText(c, l, p, b, 'char')
    const halfW = Math.ceil(layout.ex), halfH = Math.ceil(layout.ey)
    if ((halfW * 2 > 8192 || halfH * 2 > 8192) && attempt < 7) { b /= Math.SQRT2; continue }
    canvas.width = halfW * 2; canvas.height = halfH * 2
    c.font = fontSpec(l, p.px * b); c.letterSpacing = `${p.spacing * b}px`; c.textBaseline = 'middle'; c.textAlign = 'left'
    c.fillStyle = p.fill; c.strokeStyle = p.stroke; c.lineWidth = p.strokeW * b * 2; c.lineJoin = 'round'; c.lineCap = 'butt'
    if (p.coverage) c.globalCompositeOperation = 'lighter'
    for (const u of layout.units) {
      c.save(); c.translate(halfW + u.x + u.width / 2, halfH + u.y); drawCounterUnit(c, u, p, b); c.restore()
    }
    return { canvas, halfW: halfW / b, halfH: halfH / b, boxW: layout.boxW, boxH: layout.boxH }
  }
  return null
}
