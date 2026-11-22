/// Колонки счётчика: общая раскладка для обычного растра, появления текста и текста по линии.
import { cellProgress, flowPosition, hasCounterFace, isTransitionCounter, scrambleDigit, spinningPosition, tokenPosition, type CounterState, type CounterToken } from '../lib/counter'
import { evalEase } from '../lib/ease'
import { cubeSurface, flapSurface, projectSurface, scratch, wheelSurface } from './counterSurface'
import { fontSpec } from '../lib/text'
import type { TextClip } from '../lib/types'
import type { TextParams, TextRaster, TextUnit } from './text'
import { numberMeasure } from './textNumbers'
import { hasTextPath, layoutText, strokeTextGlyphs } from './text'

/** from/to — цифра до и после перехода (нет — знак появляется или уходит); p — доля перехода этой цифры по кривой, lu — та же доля по времени. */
export interface CounterCell { id: string; place?: number; radix?: number; index: number; position: number; velocity: number; opacity: number; digit: boolean; state: CounterState; from?: string; to?: string; p: number; lu: number }
type Ctx = OffscreenCanvasRenderingContext2D
type Paint = (ctx: Ctx, text: string, x: number, y: number) => void
const mix = (a: number, b: number, p: number) => a + (b - a) * p
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v))
const smooth = (v: number) => { const x = clamp(v); return x * x * (3 - 2 * x) }
const ROLLING = new Set(['flow'])

function positions(ctx: Ctx, tokens: CounterToken[]) {
  const digitWidth = Math.max(...[...'0123456789'].map(d => ctx.measureText(d).width))
  const text = tokens.map(t => t.text).join('')
  let end = 0
  const items = tokens.map(t => {
    end += t.text.length
    const width = t.place === undefined ? numberMeasure(ctx, t.text).width : digitWidth
    return { ...t, x: numberMeasure(ctx, text.slice(0, end)).width - width, width }
  })
  return { items, width: numberMeasure(ctx, text).width, digitWidth }
}

export function counterLayout(ctx: Ctx, l: TextClip, p: TextParams, b: number) {
  const state = p.counter!, px = p.px * b, stroke = p.strokeW * b
  ctx.font = fontSpec(l, px)
  ctx.letterSpacing = `${p.spacing * b}px`
  ctx.textBaseline = hasTextPath(p) ? 'alphabetic' : 'middle'
  ctx.textAlign = 'left'
  const old = positions(ctx, state.from), next = positions(ctx, state.to)
  const oldMap = new Map(old.items.map(t => [t.id, t])), newMap = new Map(next.items.map(t => [t.id, t]))
  const transition = isTransitionCounter(state.settings), mode = state.mode
  const tick = !!state.ticks, progress = transition || tick ? state.progress : 1
  const width = mix(old.width, next.width, progress)
  const face = hasCounterFace(state.settings)
  const metric = ctx.measureText('0123456789')
  const extra = mode === 'wheel' ? px * (state.neighbors ? 1.6 + state.neighbors * 0.4 : 0.12) : mode === 'cube' || mode === 'flip' ? px * 0.4 : mode === 'blur' ? px * (0.45 + state.blur * 0.35) : mode === 'pop' ? px * 0.3 : px * state.fade
  const top = -metric.actualBoundingBoxAscent - stroke - extra - 2, bottom = metric.actualBoundingBoxDescent + stroke + extra + 2
  // Рамка слоя не дышит во время перехода: запас под размытие и выскок только в растре.
  const boxPad = face || mode === 'cube' ? px * 0.28 : mode === 'wheel' ? px * 0.1 : 0
  const pad = Math.max(boxPad, mode === 'blur' ? px * (0.2 + state.blur * 0.3) : mode === 'pop' || mode === 'flip' ? px * 0.3 : 0)
  const tokens = [...next.items, ...old.items.filter(t => !newMap.has(t.id))]
  // Появляющийся или уходящий знак едет жёстко вместе с ближайшим общим соседом (сначала справа: разряды выровнены по единицам),
  // поэтому новые цифры не вылетают из одной точки и не наслаиваются друг на друга.
  const moved = (id: string) => { const a = oldMap.get(id)!, z = newMap.get(id)!; return mix(a.x, z.x, progress) }
  const follow = (id: string, own: typeof old, self: number) => {
    const at = own.items.findIndex(t => t.id === id)
    const order = [...own.items.slice(at + 1), ...own.items.slice(0, at).reverse()]
    const n = order.find(t => oldMap.has(t.id) && newMap.has(t.id))
    if (n) return self + moved(n.id) - n.x
    return self
  }
  const wordParts = [...state.text.matchAll(/\S+/gu)]
  const shift = l.align === 'center' ? p.spacing * b / 2 : l.align === 'right' ? p.spacing * b : 0
  const placed = tokens.filter(t => t.text.trim()).map(token => {
    const a = oldMap.get(token.id), z = newMap.get(token.id)
    return { token, a, z, x: (a && z ? moved(token.id) : z ? follow(token.id, next, z.x) : follow(token.id, old, a!.x)) - width / 2 + shift }
  })
  // «Волна» идёт слева направо по месту на экране, а не по порядку в списке знаков.
  const order = placed.map((_, i) => i).sort((i, j) => placed[i].x - placed[j].x), rank = new Map(order.map((i, r) => [i, r]))
  const ease = (u: number) => u >= 1 ? 1 : evalEase(state.ease, u)
  const units: TextUnit[] = placed.map(({ token, a, z, x }, index) => {
    const digit = token.place !== undefined
    let position = Number(token.text), velocity = 0, opacity = 1, lu = 1, pr = 1
    if (tick) {
      // Цифра проявляется по своему положению: уже набранные разряды видны, даже если старший ещё выезжает.
      const at = digit ? state.ticks![token.id] : undefined
      opacity = a && z ? 1 : at ? smooth(Math.max(0, Math.min(1, at.pos))) : !a ? smooth(progress) : smooth(1 - progress)
      if (at) { position = at.pos; velocity = at.vel }
    } else if (transition) {
      const r = rank.get(index)!, n = placed.length, at = (u: number) => ease(cellProgress(u, r, n, state.stagger))
      lu = state.moving ? cellProgress(state.timeProgress, r, n, state.stagger) : 1
      pr = state.moving ? ease(lu) : 1
      const appear = smooth(clamp((lu - 0.1) / 0.55))
      opacity = !a ? appear : !z ? 1 - appear : 1
      if (digit) {
        const before = state.moving ? at(state.timeProgress - state.half) : 1, after = state.moving ? at(state.timeProgress + state.half) : 1
        if (ROLLING.has(mode)) {
          const from = a ? Number(a.text) : 0, to = z ? Number(z.text) : 0
          position = flowPosition(from, to, state.direction, pr, token.radix)
          // У неизменившегося разряда нулевая скорость, независимо от движения соседей.
          velocity = flowPosition(from, to, state.direction, after, token.radix) - flowPosition(from, to, state.direction, before, token.radix)
        } else { position = pr; velocity = a?.text === z?.text ? 0 : after - before }
      }
    } else if (digit && (mode === 'drum' || mode === 'wheel')) {
      position = tokenPosition(state.value, token, state.settings)
      velocity = tokenPosition(state.after, token, state.settings) - tokenPosition(state.before, token, state.settings)
      if (state.spin) {
        const digits = tokens.filter(t => t.place !== undefined), rank = digits.findIndex(t => t.id === token.id)
        position = spinningPosition(state, token, rank, digits.length)
        velocity = spinningPosition(state, token, rank, digits.length, state.spin.halfFrame) - spinningPosition(state, token, rank, digits.length, -state.spin.halfFrame)
        if (!state.moving) velocity = 0
      }
    }
    return { text: token.text, x, y: 0, width: token.width, left: x - stroke - 2, right: x + token.width + stroke + 2,
      top, bottom, lineTop: top, lineBottom: bottom, lineIndex: 0, wordIndex: Math.max(0, wordParts.findIndex(w => token.x <= ctx.measureText(state.text.slice(0, w.index + w[0].length)).width)),
      counter: { id: token.id, place: token.place, radix: token.radix, index, position, velocity, opacity, digit, state, from: a?.text, to: z?.text, p: pr, lu } }
  })
  // Появляющиеся знаки стоят на своих будущих местах и могут выходить за среднюю ширину.
  const reach = Math.max(width / 2, ...units.map(u => Math.max(-u.x, u.x + u.width)))
  return { units, ex: reach + stroke + 2 + pad, ey: Math.max(Math.abs(top), Math.abs(bottom)), anchors: [0], boxW: (width + boxPad * 2) / b + p.strokeW * 2, boxH: boxPad ? (bottom - top) / b : p.px * p.lineK + p.strokeW * 2, width: width / b, lineWidths: [width / b] }
}

/** Плашка цифры (у куба и табло) и цифра на ней — один холст пула. */
function faceBox(u: TextUnit, p: TextParams, b: number) {
  const px = p.px * b
  return { row: Math.ceil(px * 1.16 + p.strokeW * b * 2), w: Math.ceil(u.width + px * 0.16 + p.strokeW * b * 2), faceW: Math.max(1, u.width - px * 0.035) }
}
function renderFace(slot: number, c: Ctx, u: TextUnit, p: TextParams, b: number, paint: Paint, text: string, card: boolean) {
  const { row, w, faceW } = faceBox(u, p, b), state = u.counter!.state, fc = scratch(slot, w, row)
  fc.font = c.font; fc.letterSpacing = c.letterSpacing; fc.textBaseline = c.textBaseline; fc.textAlign = 'left'
  fc.strokeStyle = c.strokeStyle; fc.lineWidth = c.lineWidth; fc.lineJoin = c.lineJoin; fc.lineCap = c.lineCap
  fc.translate(w / 2, row / 2)
  if (card) { fc.fillStyle = p.coverage ? '#0000ff' : state.faceColor; fc.beginPath(); fc.roundRect(-faceW / 2, -row / 2, faceW, row, Math.min(faceW, row) * state.faceRadius); fc.fill() }
  fc.fillStyle = c.fillStyle
  paint(fc, text, -u.width / 2, 0)
  return { canvas: fc.canvas, w, row }
}

/** Отдельная маска колонки не растушёвывает соседей, обводку или неподвижный знак. */
export function drawCounterUnit(c: Ctx, u: TextUnit, p: TextParams, b: number) {
  const cell = u.counter!, state = cell.state, alpha = c.globalAlpha * cell.opacity
  if (alpha <= 0) return
  const stroke = p.strokeW * b
  const paint: Paint = (ctx, text, x, y) => {
    if (stroke > 0 && (!p.dash || p.dash.end > p.dash.start)) {
      if (p.dash?.glyphs) strokeTextGlyphs(ctx, text, x, y, p, b, Math.min(cell.index, p.dash.glyphs.length - 1))
      else ctx.strokeText(text, x, y)
    }
    ctx.fillText(text, x, y)
  }
  const radix = cell.radix ?? 10, glyph = (k: number) => String(((Math.round(k) % radix) + radix) % radix)
  if (!cell.digit) { c.save(); c.globalAlpha = alpha; paint(c, u.text, -u.width / 2, 0); c.restore(); return }
  const still = Math.abs(cell.velocity) < 1e-8 && Math.abs(cell.position - Math.round(cell.position)) < 1e-8
  if (state.ticks) return drawTick(c, u, p, b, paint, alpha, glyph, still)
  if (isTransitionCounter(state.settings)) {
    const changing = state.moving && cell.lu > 0 && cell.lu < 1 && cell.from !== cell.to
    if (!changing) return drawStatic(c, u, p, b, paint, alpha, (cell.lu <= 0 ? cell.from : cell.to) ?? cell.from ?? cell.to ?? u.text)
    const dir = state.direction < 0 ? -1 : 1
    switch (state.mode) {
      case 'flow': return still ? drawStatic(c, u, p, b, paint, alpha, glyph(cell.position)) : drawColumn(c, u, p, b, paint, alpha, glyph, cell.position, cell.velocity)
      case 'slide': return drawColumn(c, u, p, b, paint, alpha, k => k === 0 ? cell.from ?? null : k === dir ? cell.to ?? null : null, dir * cell.position, dir * cell.velocity)
      case 'cube': return drawSurfaceUnit(c, u, p, b, paint, alpha, k => k === 0 ? cell.from ?? '' : k === dir ? cell.to ?? '' : null, dir * cell.position, dir * cell.velocity)
      case 'flip': return drawFlip(c, u, p, b, paint, alpha)
      case 'blur': return drawBlur(c, u, p, b, paint, alpha, dir)
      case 'pop': return drawPop(c, u, paint, alpha)
      case 'scramble': return drawStatic(c, u, p, b, paint, alpha, String(scrambleDigit(state, cell.id, radix)))
    }
  }
  if (state.mode === 'wheel') return state.neighbors > 0 || !still ? drawSurfaceUnit(c, u, p, b, paint, alpha, glyph, cell.position, cell.velocity) : drawStatic(c, u, p, b, paint, alpha, glyph(cell.position))
  if (still) return drawStatic(c, u, p, b, paint, alpha, glyph(cell.position))
  drawColumn(c, u, p, b, paint, alpha, glyph, cell.position, cell.velocity)
}

/** Отсчёт со сменами: роль цифры — положение между двумя соседними; стиль смены тот же, что у перехода. Слишком частые смены — вращение колонки со смазом. */
function drawTick(c: Ctx, u: TextUnit, p: TextParams, b: number, paint: Paint, alpha: number, glyph: (k: number) => string, still: boolean) {
  const cell = u.counter!, state = cell.state, pos = cell.position, vel = cell.velocity
  if (still) return drawStatic(c, u, p, b, paint, alpha, glyph(pos))
  // «Вниз» у роста числа: новые цифры падают сверху — та же колонка, отражённая по ходу.
  const flipView = state.settings.direction === 'down' && state.direction > 0 || state.settings.direction === 'up' && state.direction < 0
  const column = () => flipView ? drawColumn(c, u, p, b, paint, alpha, k => glyph(-k), -pos, -vel) : drawColumn(c, u, p, b, paint, alpha, glyph, pos, vel)
  if (state.mode === 'flow' || Math.abs(vel) > 0.35) return column()
  if (state.mode === 'cube') return flipView ? drawSurfaceUnit(c, u, p, b, paint, alpha, k => glyph(-k), -pos, -vel) : drawSurfaceUnit(c, u, p, b, paint, alpha, glyph, pos, vel)
  const down = state.direction < 0, k = down ? Math.ceil(pos - 1e-9) : Math.floor(pos + 1e-9), t = clamp(Math.abs(pos - k))
  const step: TextUnit = { ...u, counter: { ...cell, from: glyph(k), to: glyph(down ? k - 1 : k + 1), p: t, lu: t } }
  switch (state.mode) {
    case 'flip': return drawFlip(c, step, p, b, paint, alpha)
    case 'blur': return drawBlur(c, step, p, b, paint, alpha, down ? -1 : 1)
    case 'pop': return drawPop(c, step, paint, alpha)
    default: return drawStatic(c, u, p, b, paint, alpha, t < 1e-6 ? glyph(k) : String(scrambleDigit({ ...state, frame: state.frame + k * 7 }, cell.id, cell.radix ?? 10)))
  }
}

/** Покой: обычный текст, у куба и табло — на плашке. Красное и зелёное покрытия складываются, поэтому плашка с цифрой собирается на своём холсте. */
function drawStatic(c: Ctx, u: TextUnit, p: TextParams, b: number, paint: Paint, alpha: number, text: string) {
  c.save(); c.globalAlpha = alpha
  if (hasCounterFace(u.counter!.state.settings)) {
    const f = renderFace(1, c, u, p, b, paint, text, true)
    if (p.coverage) c.drawImage(f.canvas, 0, 0, f.w, f.row, -f.w / 2, -f.row / 2, f.w, f.row)
    else {
      const { row, faceW } = faceBox(u, p, b), fill = c.fillStyle
      c.fillStyle = u.counter!.state.faceColor; c.beginPath(); c.roundRect(-faceW / 2, -row / 2, faceW, row, Math.min(faceW, row) * u.counter!.state.faceRadius); c.fill()
      c.fillStyle = fill; paint(c, text, -u.width / 2, 0)
    }
  } else paint(c, text, -u.width / 2, 0)
  c.restore()
}

/** Барабан, поток и сдвиг: цифры едут в колонке, смаз по скорости, растушёвка у краёв. glyphAt(k) — знак на месте k. */
function drawColumn(c: Ctx, u: TextUnit, p: TextParams, b: number, paint: Paint, alpha: number, glyphAt: (k: number) => string | null, position: number, velocity: number) {
  const state = u.counter!.state, stroke = p.strokeW * b, px = p.px * b
  const metric = c.measureText('0123456789'), ascent = metric.actualBoundingBoxAscent, descent = metric.actualBoundingBoxDescent
  const fade = px * state.fade, top = -ascent - stroke - fade - 2, bottom = descent + stroke + fade + 2
  const halfW = Math.ceil(u.width / 2 + stroke + 2), halfH = Math.ceil(Math.max(-top, bottom))
  const ctx = scratch(0, halfW * 2, halfH * 2)
  ctx.translate(halfW, halfH)
  ctx.font = c.font; ctx.letterSpacing = c.letterSpacing; ctx.textBaseline = c.textBaseline; ctx.textAlign = 'left'
  ctx.fillStyle = c.fillStyle; ctx.strokeStyle = c.strokeStyle; ctx.lineWidth = c.lineWidth; ctx.lineJoin = c.lineJoin; ctx.lineCap = c.lineCap
  const row = Math.max(px * 0.85, ascent + descent + stroke * 2 + 2)
  const smear = Math.min(10, Math.abs(velocity) * state.blur)
  // Отсчётов хватает, чтобы быстрый смаз был ровной полосой, а не стопкой копий.
  const samples = smear > 0.01 ? Math.min(40, 5 + Math.ceil(smear * 8)) : 1
  ctx.globalCompositeOperation = 'lighter'
  for (let j = 0; j < samples; j++) {
    const pos = position + (samples > 1 ? j / (samples - 1) - 0.5 : 0) * smear
    for (let k = Math.floor(pos); k <= Math.ceil(pos); k++) {
      const text = glyphAt(k)
      if (!text) continue
      ctx.globalAlpha = Math.min(1, Math.max(0, (1 - Math.abs(k - pos)) / 0.15)) / samples
      paint(ctx, text, -u.width / 2, (k - pos) * row)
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
  c.save(); c.globalAlpha = alpha
  // Быстрее строки за кадр цифры уже не читаются: мягкое размытие сводит повторы контуров в ровную полосу.
  if (smear > 0.4) c.filter = `blur(${(Math.min(smear, 5) - 0.4) * px * 0.014}px)`
  c.drawImage(ctx.canvas, 0, 0, halfW * 2, halfH * 2, -halfW, -halfH, halfW * 2, halfH * 2); c.restore()
}

/** Колесо и куб рисуются один раз, смаз — сдвинутыми копиями готовой картинки: ровная полоса без лесенки и без лишних проекций. */
function drawSurfaceUnit(c: Ctx, u: TextUnit, p: TextParams, b: number, paint: Paint, alpha: number, glyphAt: (k: number) => string | null, position: number, velocity: number) {
  const state = u.counter!.state, cube = state.mode === 'cube', { row, w } = faceBox(u, p, b)
  const neighbors = cube ? 0 : state.neighbors, step = (0.48 + state.depth * 0.3) / (neighbors === 2 ? 1.6 : 1)
  const wide = Math.ceil(w * 1.3) + 4, tall = Math.ceil(cube ? row * 1.7 : 2 * row / step) + 4
  const S = scratch(5, wide, tall)
  S.translate(wide / 2, tall / 2)
  for (let k = Math.floor(position) - neighbors; k <= Math.ceil(position) + neighbors; k++) {
    const offset = k - position, angle = offset * Math.PI / 2
    if (cube && Math.abs(angle) >= Math.PI / 2 - 1e-5) continue
    const text = glyphAt(k)
    if (text === null) continue
    const f = renderFace(1, c, u, p, b, paint, text, cube && state.settings.cubeFace)
    const surface = cube ? (y: number) => cubeSurface(y, row, angle, state.perspective) : (y: number) => wheelSurface(y, row, offset, state.depth, state.neighbors)
    projectSurface(S, f.canvas, f.w, f.row, surface)
  }
  const smear = Math.min(cube ? 0.5 : 1.6, Math.abs(velocity) * state.blur) * row * (cube ? 1 : step * 1.6)
  c.save(); c.globalAlpha = alpha
  if (smear < 0.75) c.drawImage(S.canvas, 0, 0, wide, tall, -wide / 2, -tall / 2, wide, tall)
  else {
    const n = Math.min(24, Math.max(4, Math.ceil(smear / 1.5))), height = Math.ceil(tall + smear), A = scratch(6, wide, height)
    A.globalCompositeOperation = 'lighter'; A.globalAlpha = 1 / n
    for (let j = 0; j < n; j++) A.drawImage(S.canvas, 0, 0, wide, tall, 0, j / (n - 1) * smear, wide, tall)
    c.drawImage(A.canvas, 0, 0, wide, height, -wide / 2, -tall / 2 - smear / 2, wide, height)
  }
  c.restore()
}

/** Табло: один переворот — верхняя створка старой цифры падает на петле, под ней уже новая; затем нижняя створка новой ложится вниз. */
function drawFlip(c: Ctx, u: TextUnit, p: TextParams, b: number, paint: Paint, alpha: number) {
  const cell = u.counter!, state = cell.state, card = state.settings.cubeFace, f = clamp(cell.p)
  const A = renderFace(1, c, u, p, b, paint, cell.from ?? '', card), B = renderFace(2, c, u, p, b, paint, cell.to ?? '', card)
  const { w, row } = A, H = Math.floor(row / 2), wide = Math.ceil(w * 1.8), tall = row + 4, cx = wide / 2, cy = tall / 2
  const s = scratch(3, wide, tall)
  s.drawImage(B.canvas, 0, 0, w, H, cx - w / 2, cy - H, w, H)
  s.drawImage(A.canvas, 0, H, w, row - H, cx - w / 2, cy, w, row - H)
  // Тень створки на открывшейся половине: густая у начала падения и у самого касания.
  s.globalCompositeOperation = 'source-atop'; s.fillStyle = '#000'
  if (f < 0.5) { s.globalAlpha = 0.45 * (1 - f * 2); s.fillRect(0, 0, wide, cy) }
  else { s.globalAlpha = 0.35 * (f - 0.5) * 2; s.fillRect(0, cy, wide, tall - cy) }
  s.globalCompositeOperation = 'source-over'; s.globalAlpha = 1
  const topFlap = f < 0.5, angle = topFlap ? f * Math.PI : (1 - f) * Math.PI, half = scratch(4, w, H)
  half.drawImage(topFlap ? A.canvas : B.canvas, 0, topFlap ? 0 : row - H, w, H, 0, 0, w, H)
  const focal = row * (4 - state.perspective * 2.6)
  s.save(); s.translate(cx, cy)
  projectSurface(s, half.canvas, w, H, y => flapSurface(y, H, angle, focal, topFlap))
  s.restore()
  // Щель петли проявляется вместе с движением, поэтому покой остаётся ровной плашкой.
  s.globalCompositeOperation = 'destination-out'; s.globalAlpha = clamp(Math.min(cell.lu, 1 - cell.lu) * 10)
  s.fillRect(0, cy - Math.max(1, row * 0.012) / 2, wide, Math.max(1, row * 0.012))
  c.save(); c.globalAlpha = alpha; c.drawImage(s.canvas, 0, 0, wide, tall, -cx, -cy, wide, tall); c.restore()
}

/** Проявление: старая цифра уплывает и тает в размытии, новая собирается из дымки. */
function drawBlur(c: Ctx, u: TextUnit, p: TextParams, b: number, paint: Paint, alpha: number, dir: number) {
  const cell = u.counter!, t = cell.p, px = p.px * b, amount = cell.state.blur, shift = px * 0.3
  const layer = (text: string | undefined, vis: number, y: number, scale: number, sigma: number) => {
    if (!text || vis <= 0.002) return
    c.save(); c.globalAlpha = alpha * vis
    if (sigma > 0.05) c.filter = `blur(${sigma}px)`
    c.translate(0, y); c.scale(scale, scale); paint(c, text, -u.width / 2, 0); c.restore()
  }
  // Окна почти не пересекаются: две цифры в одной ячейке видны вместе лишь мгновение и уже размытыми.
  const out = clamp(t / 0.55), into = clamp((t - 0.4) / 0.6)
  layer(cell.from, 1 - smooth(out), -dir * shift * out, 1 + 0.12 * out, px * 0.16 * amount * out)
  layer(cell.to, smooth(into), dir * shift * (1 - into), 0.88 + 0.12 * into, px * 0.16 * amount * (1 - into))
}

/** Выскок: старая цифра сжимается в точку, новая выпрыгивает с перелётом. */
function drawPop(c: Ctx, u: TextUnit, paint: Paint, alpha: number) {
  const cell = u.counter!, t = cell.p, m = c.measureText('0'), cy = (m.actualBoundingBoxDescent - m.actualBoundingBoxAscent) / 2
  const layer = (text: string | undefined, vis: number, scale: number) => {
    if (!text || vis <= 0.002 || scale <= 0.002) return
    c.save(); c.globalAlpha = alpha * vis; c.translate(0, cy); c.scale(scale, scale); c.translate(0, -cy); paint(c, text, -u.width / 2, 0); c.restore()
  }
  const q = clamp(t / 0.4), r = clamp((t - 0.25) / 0.75), k = 2.4
  layer(cell.from, 1 - q, 1 - smooth(q) * 0.85)
  layer(cell.to, clamp(r * 4), r >= 1 ? 1 : 1 + (k + 1) * (r - 1) ** 3 + k * (r - 1) ** 2)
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
