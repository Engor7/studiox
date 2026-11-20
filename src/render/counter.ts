/// Колонки счётчика: общая раскладка для обычного растра, появления текста и текста по линии.
import { isEventCounter, spinningPosition, tokenPosition, flowPosition, type CounterState, type CounterToken } from '../lib/counter'
import { cubeSurface, projectSurface, wheelSurface } from './counterSurface'
import { fontSpec } from '../lib/text'
import type { TextClip } from '../lib/types'
import type { TextParams, TextRaster, TextUnit } from './text'
import { numberMeasure } from './textNumbers'
import { hasTextPath, layoutText, strokeTextGlyphs } from './text'

export interface CounterCell { id: string; place?: number; radix?: number; index: number; position: number; velocity: number; opacity: number; digit: boolean; state: CounterState }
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
  const progress = isEventCounter(state.settings) ? state.progress : 1
  const width = mix(old.width, next.width, progress)
  const metric = ctx.measureText('0123456789'), extra = state.mode === 'wheel' ? px * (state.neighbors ? 1.6 + state.neighbors * 0.4 : 0.12) : state.mode === 'cube' ? px * 0.4 : px * state.fade
  const top = -metric.actualBoundingBoxAscent - stroke - extra - 2, bottom = metric.actualBoundingBoxDescent + stroke + extra + 2
  const tokens = [...next.items, ...old.items.filter(t => !newMap.has(t.id))], pad = state.mode === 'cube' ? px * 0.28 : state.mode === 'wheel' ? px * 0.1 : 0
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
    const opacity = !isEventCounter(state.settings) ? 1 : !a ? state.opacity : !z ? a.opacity * (1 - state.opacity) : mix(a.opacity, 1, state.opacity)
    if (digit && (state.mode === 'drum' || state.mode === 'wheel')) {
      position = tokenPosition(state.value, token, state.settings)
      velocity = tokenPosition(state.after, token, state.settings) - tokenPosition(state.before, token, state.settings)
      if (state.spin) {
        const digits = tokens.filter(t => t.place !== undefined), rank = digits.findIndex(t => t.id === token.id)
        position = spinningPosition(state, token, rank, digits.length)
        velocity = spinningPosition(state, token, rank, digits.length, state.spin.halfFrame) - spinningPosition(state, token, rank, digits.length, -state.spin.halfFrame)
        if (!state.moving) velocity = 0
      }
    } else if (digit) {
      position = flowPosition(a?.position ?? 0, Number(z?.text ?? '0'), state.direction, progress, token.radix)
      // У неизменившегося разряда нулевая скорость, независимо от движения соседей.
      velocity = flowPosition(a?.position ?? 0, Number(z?.text ?? '0'), state.direction, state.progressAfter, token.radix) - flowPosition(a?.position ?? 0, Number(z?.text ?? '0'), state.direction, state.progressBefore, token.radix)
    }
    return { text: token.text, x, y: 0, width: token.width, left: x - stroke - 2, right: x + token.width + stroke + 2,
      top, bottom, lineTop: top, lineBottom: bottom, lineIndex: 0, wordIndex: Math.max(0, wordParts.findIndex(w => token.x <= ctx.measureText(state.text.slice(0, w.index + w[0].length)).width)),
      counter: { id: token.id, place: token.place, radix: token.radix, index, position, velocity, opacity, digit, state } }
  })
  return { units, ex: width / 2 + stroke + 2 + pad, ey: Math.max(Math.abs(top), Math.abs(bottom)), anchors: [0], boxW: (width + pad * 2) / b + p.strokeW * 2, boxH: pad ? (bottom - top) / b : p.px * p.lineK + p.strokeW * 2, width: width / b, lineWidths: [width / b] }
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
  const decorated = cell.state.mode === 'wheel' && (cell.state.neighbors > 0 || Math.abs(cell.velocity) > 1e-8 || Math.abs(cell.position - Math.round(cell.position)) > 1e-8) || cell.state.mode === 'cube' && (cell.state.moving || cell.state.settings.cubeFace)
  if (!cell.digit || !decorated && Math.abs(cell.velocity) < 1e-8 && Math.abs(cell.position - Math.round(cell.position)) < 1e-8) {
    c.save(); c.globalAlpha = alpha
    paint(c, cell.digit ? String(((Math.round(cell.position) % (cell.radix ?? 10)) + (cell.radix ?? 10)) % (cell.radix ?? 10)) : u.text, -u.width / 2, 0)
    c.restore()
    return
  }
  if (cell.state.mode === 'wheel' || cell.state.mode === 'cube') {
    drawSurfaceUnit(c, u, p, b, paint, alpha)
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

let faceCanvas: OffscreenCanvas | null = null
function drawSurfaceUnit(c: OffscreenCanvasRenderingContext2D, u: TextUnit, p: TextParams, b: number, paint: (c: OffscreenCanvasRenderingContext2D, s: string, x: number, y: number) => void, alpha: number) {
  const cell = u.counter!, state = cell.state, px = p.px * b, cube = state.mode === 'cube'
  const row = Math.ceil(px * 1.16 + p.strokeW * b * 2), w = Math.ceil(u.width + px * 0.16 + p.strokeW * b * 2)
  const faceW = Math.max(1, u.width - px * 0.035)
  faceCanvas ??= new OffscreenCanvas(2, 2)
  faceCanvas.width = w; faceCanvas.height = row
  const fc = faceCanvas.getContext('2d')!
  const face = (k: number) => {
    fc.setTransform(1, 0, 0, 1, 0, 0); fc.clearRect(0, 0, w, row)
    fc.font = c.font; fc.letterSpacing = c.letterSpacing; fc.textBaseline = c.textBaseline; fc.textAlign = 'left'
    fc.fillStyle = c.fillStyle; fc.strokeStyle = c.strokeStyle; fc.lineWidth = c.lineWidth; fc.lineJoin = c.lineJoin; fc.lineCap = c.lineCap
    fc.save(); fc.translate(w / 2, row / 2)
    if (cube && state.settings.cubeFace) {
      fc.fillStyle = p.coverage ? '#0000ff' : state.faceColor; fc.beginPath(); fc.roundRect(-faceW / 2, -row / 2, faceW, row, Math.min(faceW, row) * state.faceRadius); fc.fill(); fc.fillStyle = c.fillStyle
    }
    paint(fc, String(((k % (cell.radix ?? 10)) + (cell.radix ?? 10)) % (cell.radix ?? 10)), -u.width / 2, 0)
    fc.restore()
  }
  const stationary = Math.abs(cell.velocity) < 1e-8 && Math.abs(cell.position - Math.round(cell.position)) < 1e-8
  if (cube && stationary) {
    c.save(); c.globalAlpha = alpha
    // Красное и зелёное покрытия складываются, а подложка должна оставаться только вне глифа.
    if (p.coverage && state.settings.cubeFace) {
      face(Math.round(cell.position)); c.drawImage(faceCanvas, -w / 2, -row / 2); c.restore(); return
    }
    const fill = c.fillStyle
    if (state.settings.cubeFace) {
      c.fillStyle = p.coverage ? '#0000ff' : state.faceColor; c.beginPath(); c.roundRect(-faceW / 2, -row / 2, faceW, row, Math.min(faceW, row) * state.faceRadius); c.fill()
    }
    c.fillStyle = fill
    paint(c, String(((Math.round(cell.position) % (cell.radix ?? 10)) + (cell.radix ?? 10)) % (cell.radix ?? 10)), -u.width / 2, 0)
    c.restore(); return
  }
  const smear = Math.min(1.2, Math.abs(cell.velocity) * state.blur), samples = smear > 0.02 ? 5 : 1
  c.save(); c.globalAlpha = alpha
  if (cube) c.globalCompositeOperation = 'lighter'
  for (let sample = 0; sample < samples; sample++) {
    const pos = cell.position + (samples > 1 ? sample / (samples - 1) - 0.5 : 0) * smear
    const neighbors = cube ? 0 : state.neighbors
    for (let k = Math.floor(pos) - neighbors; k <= Math.ceil(pos) + neighbors; k++) {
      const offset = k - pos, angle = offset * Math.PI / 2
      if (cube && Math.abs(angle) >= Math.PI / 2 - 1e-5) continue
      face(k)
      const surface = cube ? (y: number) => cubeSurface(y, row, angle, state.perspective) : (y: number) => wheelSurface(y, row, offset, state.depth, state.neighbors)
      projectSurface(c, faceCanvas, surface, 1 / samples)
    }
  }
  c.restore()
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
