/// Анимированный растр: та же раскладка и рамка, отдельная матрица и шторка у каждой единицы.
import { counterNeedsRaster } from '../lib/counter'
import { numberText } from './textNumbers'
import { drawCounterUnit } from './counter'
import { fontSpec } from '../lib/text'
import { textRanks, textUnitPose, textUnitProgress, type TextAnimationState } from '../lib/textAnimation'
import type { TextClip } from '../lib/types'
import type { WordVisual } from '../lib/subtitleHighlight'
import { hasTextPath, layoutText, rasterText, strokeTextGlyphs, textCharCount, textPathLayout, textSig, type TextParams, type TextRaster } from './text'
import { drawWordBackgrounds } from './wordHighlight'

let canvas: OffscreenCanvas | null = null
let ctx: OffscreenCanvasRenderingContext2D | null = null
let mask: OffscreenCanvas | null = null
// Кэш привязан к самим объектам слоёв, старый проект не удерживается после смены документа.
const layouts = new WeakMap<TextClip, { sig: string; layout: ReturnType<typeof layoutText> }>()

export function rasterAnimatedText(l: TextClip, p: TextParams, bucket: number, state: TextAnimationState | null, width: number, height: number, origin?: { x: number; y: number }, words?: WordVisual | null, tailOrigin?: { x: number; y: number }): TextRaster | null {
  if (p.counter) l = { ...l, text: p.counter.text }
  if (!l.text.trim()) return null
  const a = state?.animation, tx = a?.text
  const path = hasTextPath(p)
  // Нейтральная поза сохраняет цельную строку, включая лигатуры.
  if (!path && !words && !state?.tail && a && !a.origin && !a.via?.length && a.from.opacity === 1 && a.from.x === 0 && a.from.y === 0 && a.from.scale === 1 && (a.from.scaleX ?? 1) === 1 && (a.from.scaleY ?? 1) === 1 && a.from.rotate === 0 && a.from.blur === 0) return rasterText(l, p, bucket)
  canvas ??= new OffscreenCanvas(2, 2)
  ctx ??= canvas.getContext('2d', { willReadFrequently: true })!
  const c = ctx
  let b = bucket
  for (let attempt = 0; attempt < 8; attempt++) {
    // Первый показ может идти запасным шрифтом: после загрузки раскладку нужно измерить заново.
    const unit = counterNeedsRaster(p.counter) || path || state?.tail?.animation.text?.unit === 'char' ? 'char' : words && tx?.unit !== 'char' ? 'word' : tx?.unit ?? 'word'
    const sig = `${textSig(l, p, b)}|${unit}|${document.fonts.check(fontSpec(l, p.px), l.text)}`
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
        : { opacity: 1, scale: 1, scaleX: 1, scaleY: 1, rotate: 0, x: 0, y: 0, blur: 0 }
      if (onPath) v.opacity *= onPath.points[i].opacity
      if (words) {
        v.opacity *= words.opacity[u.wordIndex] ?? 0
        if (unit === 'word') v.scale *= words.scale[u.wordIndex] ?? 1
      }
      return v
    })
    let ex = onPath ? Math.max(Math.abs(onPath.box.x0), Math.abs(onPath.box.x1)) * b : layout.ex + p.strokeW * b + 2
    let ey = onPath ? Math.max(Math.abs(onPath.box.y0), Math.abs(onPath.box.y1)) * b : layout.ey + p.strokeW * b + 2
    const matrices = poses.map((v, i) => {
      const u = layout.units[i], cx = u.x + u.width / 2, cy = u.y
      const angle = v.rotate * Math.PI / 180, sx = v.scale * Math.max(0.001, v.scaleX), sy = v.scale * Math.max(0.001, v.scaleY)
      let ma = Math.cos(angle) * sx, mb = Math.sin(angle) * sx, mc = -Math.sin(angle) * sy, md = Math.cos(angle) * sy
      const center = pivot(tx?.unit ?? unit, i)
      let dx = center.x + v.x * width * b + ma * (cx - center.x) + mc * (cy - center.y)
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
        v.opacity *= pose.opacity; v.blur = Math.hypot(v.blur, pose.blur)
      }
      if (onPath) {
        const q = onPath.points[i], co = Math.cos(q.angle), si = Math.sin(q.angle)
        const x = dx - cx, y = dy - cy, a0 = ma, b0 = mb, c0 = mc, d0 = md
        dx = q.x * b + co * x - si * y; dy = q.y * b + si * x + co * y
        ma = co * a0 - si * b0; mb = si * a0 + co * b0
        mc = co * c0 - si * d0; md = si * c0 + co * d0
      }
      if (v.opacity > 0) for (const x of [u.left, u.right]) for (const y of [u.top, u.bottom]) {
        ex = Math.max(ex, Math.abs(dx + ma * (x - cx) + mc * (y - cy)) + v.blur * b * 3)
        ey = Math.max(ey, Math.abs(dy + mb * (x - cx) + md * (y - cy)) + v.blur * b * 3)
      }
      return { ma, mb, mc, md, dx, dy }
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
    c.font = fontSpec(l, p.px * b)
    c.letterSpacing = `${p.spacing * b}px`
    c.textBaseline = path ? 'alphabetic' : 'middle'
    c.textAlign = 'left'
    c.fillStyle = p.fill
    c.strokeStyle = p.stroke
    c.lineJoin = 'round'
    // Как в rasterText: круглый конец пера, иначе законченный контур со ступенькой в начале
    c.lineCap = p.dash?.glyphs ? 'round' : 'butt'
    c.miterLimit = 2
    c.lineWidth = p.strokeW * b * 2
    if (p.coverage) c.globalCompositeOperation = 'lighter'
    let index = 0
    layout.units.forEach((u, i) => {
      const first = index
      index += textCharCount(u.text)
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
      c.transform(m.ma, m.mb, m.mc, m.md, m.dx, m.dy)
      c.globalAlpha = v.opacity
      c.filter = v.blur > 0 ? `blur(${v.blur * b}px)` : 'none'
      if (u.counter) drawCounterUnit(c, u, p, b)
      else {
        if (p.strokeW > 0 && (!p.dash || p.dash.end > p.dash.start)) {
          if (p.dash?.glyphs) strokeTextGlyphs(c, u.text, -u.width / 2, 0, p, b, first)
          else numberText(c, u.text, -u.width / 2, 0, true)
        }
        numberText(c, u.text, -u.width / 2, 0)
      }
      c.restore()
      if (extra && words!.colorOn && words!.weights[u.wordIndex] > 0) {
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
    })
    return { canvas, ...(words ? { wordMask: mask! } : {}), ...(onPath ? { box: onPath.box } : {}), halfW: halfW / b, halfH: halfH / b, boxW: onPath ? onPath.box.x1 - onPath.box.x0 : layout.boxW, boxH: onPath ? onPath.box.y1 - onPath.box.y0 : layout.boxH }
  }
  return null
}
