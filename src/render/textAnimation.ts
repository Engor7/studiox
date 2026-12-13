/// Анимированный растр: та же раскладка и рамка, отдельная матрица и шторка у каждой единицы.
import { counterNeedsRaster } from '../lib/counter'
import { numberText } from './textNumbers'
import { drawCounterUnit } from './counter'
import { fontSpec, fontState } from '../lib/text'
import { SPLIT_COLORS, hexRgb, jitterAt, mixRgb, randomStep, scrambleText, textPaletteAt, textRanks, textUnitPose, textUnitProgress, type Rgb, type TextAnimationState } from '../lib/textAnimation'
import { ANIM_NEUTRAL } from '../lib/enterExit'
import type { TextClip } from '../lib/types'
import type { WordVisual } from '../lib/subtitleHighlight'
import { hasTextPath, layoutText, rasterText, strokeTextGlyphs, textCharCount, textPathLayout, textSig, type TextParams, type TextRaster } from './text'
import { drawWordBackgrounds } from './wordHighlight'

let canvas: OffscreenCanvas | null = null
let ctx: OffscreenCanvasRenderingContext2D | null = null
let mask: OffscreenCanvas | null = null
let flipCanvas: OffscreenCanvas | null = null
let projCanvas: OffscreenCanvas | null = null
// Кэш привязан к самим объектам слоёв, старый проект не удерживается после смены документа.
const layouts = new WeakMap<TextClip, { sig: string; layout: ReturnType<typeof layoutText> }>()
// Каналы только текстовых единиц: с ними даже без сдвигов строка рисуется по буквам.
const UNIT_ONLY = ['tint', 'glow', 'split', 'scramble', 'jitter', 'skew', 'rotateX', 'rotateY'] as const
const css = (c: Rgb, a: number) => `rgba(${c.map(Math.round).join(',')},${a})`
/** Перспектива переворота: along(a) — где окажется точка оси переворота (y у rotateX, x у rotateY), across — масштаб поперёк.
 * Расстояние до глаза — не меньше 2,5 размера шрифта и с запасом больше единицы: длинное слово не выворачивается. */
function perspective(v: { rotateX: number; rotateY: number }, x0: number, x1: number, y0: number, y1: number, em: number) {
  const rows = Math.abs(v.rotateX) >= Math.abs(v.rotateY), deg = rows ? v.rotateX : v.rotateY, other = Math.cos((rows ? v.rotateY : v.rotateX) * Math.PI / 180)
  const s = Math.sin(deg * Math.PI / 180), co = Math.cos(deg * Math.PI / 180), reach = rows ? Math.max(-y0, y1) : Math.max(-x0, x1)
  const d = Math.max(2.5 * em, 2.2 * reach)
  // К зрителю идёт низ при rotateX > 0 и левый край при rotateY > 0, как в CSS.
  const sign = rows ? 1 : -1
  const at = (a: number) => { const k = d / (d - sign * a * s); return { along: a * co * k, across: other * k } }
  // Обратная проекция: какая точка буквы попала в положение along.
  const back = (along: number) => along * d / (co * d + sign * along * s)
  return { at, back, grow: d / (d - reach * Math.abs(s)) }
}
/** rgba(…) из colorToCss или #rrggbb: цвет и прозрачность заливки. */
function parseCss(s: string): [Rgb, number] {
  if (s.startsWith('#')) return [hexRgb(s), 1]
  const v = s.match(/[\d.]+/g)?.map(Number) ?? [255, 255, 255, 1]
  return [[v[0], v[1], v[2]], v[3] ?? 1]
}

export function rasterAnimatedText(l: TextClip, p: TextParams, bucket: number, state: TextAnimationState | null, width: number, height: number, origin?: { x: number; y: number }, words?: WordVisual | null, tailOrigin?: { x: number; y: number }): TextRaster | null {
  if (p.counter) l = { ...l, text: p.counter.text }
  if (!l.text.trim()) return null
  const a = state?.animation, tx = a?.text
  const path = hasTextPath(p)
  // Нейтральная поза сохраняет цельную строку, включая лигатуры.
  if (!p.pair && !path && !words && !state?.tail && a && !a.origin && !a.via?.length && a.from.opacity === 1 && a.from.x === 0 && a.from.y === 0 && a.from.scale === 1 && (a.from.scaleX ?? 1) === 1 && (a.from.scaleY ?? 1) === 1 && a.from.rotate === 0 && a.from.blur === 0 && UNIT_ONLY.every(k => (a.from[k] ?? 0) === 0)) return rasterText(l, p, bucket)
  canvas ??= new OffscreenCanvas(2, 2)
  ctx ??= canvas.getContext('2d', { willReadFrequently: true })!
  const c = ctx
  let b = bucket
  for (let attempt = 0; attempt < 8; attempt++) {
    // Первый показ может идти запасным шрифтом: после загрузки раскладку нужно измерить заново.
    const unit = counterNeedsRaster(p.counter) || path || state?.tail?.animation.text?.unit === 'char' ? 'char' : words && tx?.unit !== 'char' ? 'word' : tx?.unit ?? (p.pair ? 'line' : 'word')
    const sig = `${textSig(l, p, b)}|${unit}|${fontState(l, p.px)}`
    let hit = layouts.get(l)
    if (hit?.sig !== sig) {
      hit = { sig, layout: layoutText(c, l, p, b, unit) }
      layouts.set(l, hit)
    }
    const layout = hit.layout
    const onPath = path ? textPathLayout(layout, p, b) : null
    const wordLayout = words || state?.tail || (path || counterNeedsRaster(p.counter)) && tx?.unit === 'word' ? layoutText(c, l, p, b, 'word') : null
    const countOf = (by: typeof unit) => by === 'line' ? Math.max(...layout.units.map(u => u.lineIndex)) + 1 : by === 'word' ? Math.max(...layout.units.map(u => u.wordIndex)) + 1 : layout.units.length
    const indexOf = (by: typeof unit, i: number) => by === 'line' ? layout.units[i].lineIndex : by === 'word' ? layout.units[i].wordIndex : i
    const pivot = (by: typeof unit, i: number) => {
      const u = layout.units[i]
      if (by === 'word' && unit !== 'word') { const w = wordLayout!.units[u.wordIndex]; return { x: w.x + w.width / 2, y: w.y } }
      if (by === 'line' && unit !== 'line') {
        const line = layout.units.filter(x => x.lineIndex === u.lineIndex)
        return { x: (Math.min(...line.map(x => x.x)) + Math.max(...line.map(x => x.x + x.width))) / 2, y: u.y }
      }
      return { x: u.x + u.width / 2, y: u.y }
    }
    const count = countOf(tx?.unit ?? unit)
    const ranks = textRanks(count, tx?.order ?? 'start', l.id)
    const poses = layout.units.map((u, i) => {
      const index = indexOf(tx?.unit ?? unit, i), center = pivot(tx?.unit ?? unit, i)
      const v = a && state ? textUnitPose(a, state.wordProgress?.[u.wordIndex] ?? textUnitProgress(state.progress, ranks[index], ranks.length, tx!.overlap), index, ranks.length, l.id, origin ? { delta: { x: origin.x - center.x / b, y: origin.y - center.y / b }, width, height } : undefined)
        : { ...ANIM_NEUTRAL }
      if (onPath) v.opacity *= onPath.points[i].opacity
      if (words) {
        v.opacity *= words.opacity[u.wordIndex] ?? 0
        if (unit === 'word') v.scale *= words.scale[u.wordIndex] ?? 1
      }
      return v
    })
    const step = state ? randomStep(state) : 0, em = p.px * b
    let ex = onPath ? Math.max(Math.abs(onPath.box.x0), Math.abs(onPath.box.x1)) * b : layout.ex + p.strokeW * b + 2
    let ey = onPath ? Math.max(Math.abs(onPath.box.y0), Math.abs(onPath.box.y1)) * b : layout.ey + p.strokeW * b + 2
    // Матрица единицы. flat — без сжатия переворотом: по ней буква кладётся полосками с перспективой.
    const place = (v: typeof poses[number], i: number, flat: boolean) => {
      const u = layout.units[i], cx = u.x + u.width / 2, cy = u.y
      const angle = v.rotate * Math.PI / 180
      const sx = v.scale * Math.max(0.001, v.scaleX) * (flat ? 1 : Math.cos(v.rotateY * Math.PI / 180)), sy = v.scale * Math.max(0.001, v.scaleY) * (flat ? 1 : Math.cos(v.rotateX * Math.PI / 180))
      let ma = Math.cos(angle) * sx, mb = Math.sin(angle) * sx, mc = -Math.sin(angle) * sy, md = Math.cos(angle) * sy
      const skew = -Math.tan(Math.max(-80, Math.min(80, v.skew)) * Math.PI / 180)
      mc += skew * ma; md += skew * mb
      const center = pivot(tx?.unit ?? unit, i)
      let dx = center.x + v.x * width * b + ma * (cx - center.x) + mc * (cy - center.y) + (v.jitter ? v.jitter * em * jitterAt(`${l.id}:${indexOf(tx?.unit ?? unit, i)}`, step) : 0)
      let dy = center.y + v.y * height * b + mb * (cx - center.x) + md * (cy - center.y)
      if (words && unit !== 'word') {
        const w = wordLayout!.units[u.wordIndex], scale = words.scale[u.wordIndex] ?? 1, x = w.x + w.width / 2
        dx = x + (dx - x) * scale; dy = w.y + (dy - w.y) * scale
        ma *= scale; mb *= scale; mc *= scale; md *= scale
      }
      if (state?.tail) {
        const tail = state.tail, by = tail.animation.text!.unit, rank = textRanks(countOf(by), tail.animation.text!.order, l.id)
        const at = indexOf(by, i), center = pivot(by, i)
        const pose = textUnitPose(tail.animation, textUnitProgress(tail.progress, rank[at], rank.length, tail.animation.text!.overlap), at, rank.length, l.id, tailOrigin ? { delta: { x: tailOrigin.x - center.x / b, y: tailOrigin.y - center.y / b }, width, height } : undefined)
        const angle = pose.rotate * Math.PI / 180, sx = pose.scale * pose.scaleX, sy = pose.scale * pose.scaleY
        const aa = Math.cos(angle) * sx, ab = Math.sin(angle) * sx, ac = -Math.sin(angle) * sy, ad = Math.cos(angle) * sy
        const x = dx - center.x, y = dy - center.y
        dx = center.x + pose.x * width * b + aa * x + ac * y; dy = center.y + pose.y * height * b + ab * x + ad * y
        const x0 = ma, y0 = mb, x1 = mc, y1 = md
        ma = aa * x0 + ac * y0; mb = ab * x0 + ad * y0; mc = aa * x1 + ac * y1; md = ab * x1 + ad * y1
        if (!flat) { v.opacity *= pose.opacity; v.blur = Math.hypot(v.blur, pose.blur) }
      }
      if (onPath) {
        const q = onPath.points[i], co = Math.cos(q.angle), si = Math.sin(q.angle)
        const x = dx - cx, y = dy - cy, a0 = ma, b0 = mb, c0 = mc, d0 = md
        dx = q.x * b + co * x - si * y; dy = q.y * b + si * x + co * y
        ma = co * a0 - si * b0; mb = si * a0 + co * b0
        mc = co * c0 - si * d0; md = si * c0 + co * d0
      }
      return { ma, mb, mc, md, dx, dy }
    }
    const matrices = poses.map((v, i) => {
      const u = layout.units[i], cx = u.x + u.width / 2, cy = u.y, m = place(v, i, false)
      const deep = v.rotateX || v.rotateY ? perspective(v, u.left - cx, u.right - cx, u.top - cy, u.bottom - cy, em) : null
      const flat = deep ? place(v, i, true) : null, box = flat ?? m, k = deep?.grow ?? 1
      if (v.opacity > 0) for (const x of [u.left, u.right]) for (const y of [u.top, u.bottom]) {
        const pad = v.blur * b * 3 + (v.glow * 1.5 + v.split) * em
        // Без переворота — прежнее выражение до бита: от него зависит размер растра.
        ex = Math.max(ex, Math.abs(deep ? box.dx + (box.ma * (x - cx) + box.mc * (y - cy)) * k : m.dx + m.ma * (x - cx) + m.mc * (y - cy)) + pad)
        ey = Math.max(ey, Math.abs(deep ? box.dy + (box.mb * (x - cx) + box.md * (y - cy)) * k : m.dy + m.mb * (x - cx) + m.md * (y - cy)) + pad)
      }
      return { ...m, flat, deep }
    })
    // Запас для подложки включён до выбора растра: даже широкие отступы и увеличенное слово не обрезаются.
    if (words?.background && wordLayout) for (const u of wordLayout.units) {
      const i = layout.units.findIndex(x => x.wordIndex === u.wordIndex), m = matrices[i], v = poses[i]
      if (!m || !v || v.opacity <= 0) continue
      const dx = u.x + u.width / 2 - (layout.units[i].x + layout.units[i].width / 2), dy = u.y - layout.units[i].y
      const hw = u.width / 2 + words.padX * p.px * b, hh = (p.lineK / 2 + words.padY) * p.px * b
      for (const x of [-hw, hw]) for (const y of [-hh, hh]) {
        ex = Math.max(ex, Math.abs(m.dx + m.ma * (dx + x) + m.mc * (dy + y)) + v.blur * b * 3 + 2)
        ey = Math.max(ey, Math.abs(m.dy + m.mb * (dx + x) + m.md * (dy + y)) + v.blur * b * 3 + 2)
      }
    }
    const halfW = Math.ceil(ex), halfH = Math.ceil(ey)
    if ((halfW * 2 > 8192 || halfH * 2 > 8192) && attempt < 7) { b /= Math.SQRT2; continue }
    canvas.width = halfW * 2
    canvas.height = halfH * 2
    const extra = words ? (mask ??= new OffscreenCanvas(2, 2)).getContext('2d')! : null
    if (extra) {
      mask!.width = canvas.width
      mask!.height = canvas.height
      extra.font = fontSpec(l, p.px * b)
      extra.letterSpacing = `${p.spacing * b}px`
      extra.textBaseline = path ? 'alphabetic' : 'middle'
      extra.textAlign = 'left'
      extra.globalCompositeOperation = 'lighter'
      drawWordBackgrounds(extra, words!, p, b, halfW, halfH, wordLayout!.units, layout.units, matrices, poses)
    }
    const setup = (g: OffscreenCanvasRenderingContext2D) => {
      g.font = fontSpec(l, p.px * b)
      g.letterSpacing = `${p.spacing * b}px`
      g.textBaseline = path ? 'alphabetic' : 'middle'
      g.textAlign = 'left'
      g.fillStyle = p.fill
      g.strokeStyle = p.stroke
      g.lineJoin = 'round'
      // Как в rasterText: круглый конец пера, иначе законченный контур со ступенькой в начале
      g.lineCap = p.dash?.glyphs ? 'round' : 'butt'
      g.miterLimit = 2
      g.lineWidth = p.strokeW * b * 2
    }
    setup(c)
    if (p.coverage) c.globalCompositeOperation = 'lighter'
    // Цвет анимации смешивается с заливкой; в режиме покрытия (краска, подсветка слов) красный и зелёный — маски, их не трогаем.
    const colored = !p.coverage && !!tx?.colors?.length, [fillRgb, fillA] = parseCss(p.fill), [strokeRgb, strokeA] = parseCss(p.stroke)
    const left = Math.min(...layout.units.map(u => u.x)), right = Math.max(...layout.units.map(u => u.x + u.width)), span = Math.max(1, right - left)
    const phase = state?.progress ?? 0, splitColors = (tx?.colors && tx.colors.length >= 2 ? tx.colors : SPLIT_COLORS).map(hexRgb)
    let index = 0
    const accentLine = p.pair ? p.pair.lines.length - 1 : -1
    // Сначала вырезаем всю подпись, затем кладём её целиком. Иначе контур следующей
    // буквы стирал бы соединение с предыдущей при побуквенной анимации.
    const draw = (u: typeof layout.units[number], i: number, erase = false) => {
      const accent = u.lineIndex === accentLine
      const first = index
      if (!erase) index += textCharCount(u.text)
      const v = poses[i]
      if (v.opacity <= 0) return
      const m = matrices[i]
      c.save()
      c.setTransform(1, 0, 0, 1, halfW, halfH)
      if (tx?.clip || state?.tail?.animation.text?.clip) {
        const q = onPath?.points[i]
        if (q) { c.translate(q.x * b, q.y * b); c.rotate(q.angle) }
        c.beginPath()
        c.rect(-halfW, u.lineTop - (q ? u.y : 0), halfW * 2, u.lineBottom - u.lineTop)
        c.clip()
        c.setTransform(1, 0, 0, 1, halfW, halfH)
      }
      if (accent) {
        c.font = fontSpec(l.accent!, em * p.pair!.size)
        c.letterSpacing = '0px'
        c.globalCompositeOperation = erase ? 'destination-out' : 'source-over'
        c.fillStyle = p.coverage ? '#0000ff' : p.pair!.color
      }
      const shade = 1 - 0.45 * Math.max(Math.abs(Math.sin(v.rotateX * Math.PI / 180)), Math.abs(Math.sin(v.rotateY * Math.PI / 180)))
      const filter = [v.blur > 0 ? `blur(${v.blur * b}px)` : '', shade < 0.9995 ? `brightness(${shade})` : ''].filter(Boolean).join(' ') || 'none'
      const sub = v.scramble > 0 && !u.counter ? scrambleText(u.text, v.scramble, `${l.id}:${first}`, step) : u.text
      const w = sub === u.text ? u.width : c.measureText(sub).width, x0 = -w / 2, fit = Math.min(1, (u.width + 0.12 * em) / Math.max(1, w))
      const glyph = (g: OffscreenCanvasRenderingContext2D) => {
        // Случайные знаки шире своего места сжимаются по ширине, чтобы не наезжать на соседей.
        if (fit < 1) { g.save(); g.scale(fit, 1) }
        if (accent) {
          g.font = c.font
          g.letterSpacing = '0px'
        }
        if (erase) {
          g.lineWidth = 2 * p.pair!.gap * em
          g.strokeStyle = '#fff'
          numberText(g, sub, x0, 0, true)
        } else if (!accent && p.strokeW > 0 && (!p.dash || p.dash.end > p.dash.start)) {
          if (p.dash?.glyphs && sub === u.text) strokeTextGlyphs(g, u.text, x0, 0, p, b, first)
          else numberText(g, sub, x0, 0, true)
        }
        if (!erase) numberText(g, sub, x0, 0)
        if (fit < 1) g.restore()
      }
      c.globalAlpha = v.opacity
      c.filter = filter
      // Расслоение: две цветные копии со сдвигом складываются светом, сама буква поверх.
      if (!accent && v.split > 0 && !p.coverage && !u.counter) {
        for (const [k, color] of splitColors.slice(0, 2).entries()) {
          c.save()
          c.setTransform(1, 0, 0, 1, halfW + (k ? 1 : -1) * v.split * em, halfH)
          c.transform(m.ma, m.mb, m.mc, m.md, m.dx, m.dy)
          c.globalCompositeOperation = 'lighter'
          c.fillStyle = c.strokeStyle = css(color, 1)
          glyph(c)
          c.restore()
        }
      }
      const cx = u.x + u.width / 2, rank = indexOf(tx?.unit ?? unit, i), frac = (cx - left) / span
      if (!accent && colored && v.tint > 0) {
        if (tx!.colorMode === 'gradient' || tx!.colorMode === 'flow') {
          // Градиент в координатах буквы: он идёт через весь текст и движется вместе с буквой.
          const g = c.createLinearGradient(left - cx, 0, right - cx, 0), h = c.createLinearGradient(left - cx, 0, right - cx, 0)
          for (let k = 0; k <= 16; k++) {
            const at = textPaletteAt(tx!, rank, k / 16, phase)
            g.addColorStop(k / 16, css(mixRgb(fillRgb, at, v.tint), fillA))
            h.addColorStop(k / 16, css(mixRgb(strokeRgb, at, v.tint), strokeA))
          }
          c.fillStyle = g; c.strokeStyle = h
        } else {
          const at = textPaletteAt(tx!, rank, frac, phase)
          c.fillStyle = css(mixRgb(fillRgb, at, v.tint), fillA)
          c.strokeStyle = css(mixRgb(strokeRgb, at, v.tint), strokeA)
        }
      }
      if (v.glow > 0 && !p.coverage) {
        c.shadowColor = css(colored ? textPaletteAt(tx!, rank, frac, phase) : fillRgb, 1)
        c.shadowBlur = v.glow * em
      }
      if (m.flat && m.deep && !u.counter) {
        // Переворот с перспективой: буква целиком (с размытием, тенью и свечением) рисуется отдельно,
        // затем кладётся полосками, каждая со своим масштабом глубины, — получается трапеция, как у 3D-поворота.
        const lx0 = u.left - cx, ly0 = u.top - u.y, pad = Math.ceil(p.strokeW * b + v.blur * b * 3 + v.glow * em * 1.5 + 2)
        const sw = Math.ceil(u.right - u.left) + pad * 2, sh = Math.ceil(u.bottom - u.top) + pad * 2
        flipCanvas ??= new OffscreenCanvas(2, 2)
        if (flipCanvas.width < sw || flipCanvas.height < sh) { flipCanvas.width = Math.max(flipCanvas.width, sw); flipCanvas.height = Math.max(flipCanvas.height, sh) }
        const f = flipCanvas.getContext('2d')!
        f.setTransform(1, 0, 0, 1, 0, 0)
        f.clearRect(0, 0, sw + 2, sh + 2)
        setup(f)
        f.fillStyle = c.fillStyle; f.strokeStyle = c.strokeStyle; f.shadowColor = c.shadowColor; f.shadowBlur = c.shadowBlur
        f.filter = filter
        f.translate(pad - lx0, pad - ly0)
        glyph(f)
        f.filter = 'none'
        c.shadowBlur = 0
        c.filter = 'none'
        c.transform(m.flat.ma, m.flat.mb, m.flat.mc, m.flat.md, m.flat.dx, m.flat.dy)
        // Проекция строится по целым строкам (столбцам у rotateY) отдельного холста: у кусков нет краёв сглаживания, швов нет.
        const rows = Math.abs(v.rotateX) >= Math.abs(v.rotateY), lo = (rows ? ly0 : lx0) - pad, hi = lo + (rows ? sh : sw)
        const ends = [m.deep.at(lo).along, m.deep.at(hi).along], from = Math.floor(Math.min(...ends)), to = Math.ceil(Math.max(...ends))
        const side = (rows ? Math.max(-lx0, u.right - cx) : Math.max(-ly0, u.bottom - u.y)) + pad, wide = Math.ceil(side * Math.max(m.deep.at(lo).across, m.deep.at(hi).across)) + 1
        const tw = rows ? wide * 2 : to - from, th = rows ? to - from : wide * 2
        if (tw > 0 && th > 0 && tw <= 16384 && th <= 16384) {
          projCanvas ??= new OffscreenCanvas(2, 2)
          if (projCanvas.width < tw || projCanvas.height < th) { projCanvas.width = Math.max(projCanvas.width, tw); projCanvas.height = Math.max(projCanvas.height, th) }
          const t = projCanvas.getContext('2d')!
          t.setTransform(1, 0, 0, 1, 0, 0)
          t.clearRect(0, 0, tw + 1, th + 1)
          for (let r = 0; r < to - from; r++) {
            const a = m.deep.back(from + r + 0.5)
            if (!(a >= lo && a <= hi)) continue
            const across = m.deep.at(a).across, src = a - lo - 0.5
            if (rows) t.drawImage(flipCanvas, 0, src, sw, 1, wide + (lx0 - pad) * across, r, sw * across, 1)
            else t.drawImage(flipCanvas, src, 0, 1, sh, r, wide + (ly0 - pad) * across, 1, sh * across)
          }
          c.drawImage(projCanvas, 0, 0, tw, th, rows ? -wide : from, rows ? from : -wide, tw, th)
        }
      } else {
        c.transform(m.ma, m.mb, m.mc, m.md, m.dx, m.dy)
        if (u.counter) drawCounterUnit(c, u, p, b)
        else glyph(c)
      }
      c.restore()
      if (!accent && extra && words!.colorOn && words!.weights[u.wordIndex] > 0) {
        extra.save()
        extra.setTransform(1, 0, 0, 1, halfW, halfH)
        if (tx?.clip || state?.tail?.animation.text?.clip) {
          extra.beginPath(); extra.rect(-halfW, u.lineTop, halfW * 2, u.lineBottom - u.lineTop); extra.clip()
        }
        extra.transform(m.ma, m.mb, m.mc, m.md, m.dx, m.dy)
        extra.globalAlpha = v.opacity * words!.weights[u.wordIndex]
        extra.filter = v.blur > 0 ? `blur(${v.blur * b}px)` : 'none'
        extra.fillStyle = '#f00'
        extra.fillText(u.text, -u.width / 2, 0)
        extra.restore()
      }
    }
    const split = p.pair && p.pair.gap > 0 ? layout.units.findIndex(u => u.lineIndex === accentLine) : -1
    layout.units.forEach((u, i) => {
      if (i === split) for (let j = split; j < layout.units.length; j++) draw(layout.units[j], j, true)
      draw(u, i)
    })
    return { canvas, ...(words ? { wordMask: mask! } : {}), ...(onPath ? { box: onPath.box } : {}), halfW: halfW / b, halfH: halfH / b, boxW: onPath ? onPath.box.x1 - onPath.box.x0 : layout.boxW, boxH: onPath ? onPath.box.y1 - onPath.box.y0 : layout.boxH }
  }
  return null
}
