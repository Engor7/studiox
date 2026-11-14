/// Анимированный растр: та же раскладка и рамка, отдельная матрица и шторка у каждой единицы.
import { fontSpec } from '../lib/text'
import { textRanks, textUnitPose, textUnitProgress, type TextAnimationState } from '../lib/textAnimation'
import type { TextClip } from '../lib/types'
import { layoutText, rasterText, strokeTextGlyphs, textCharCount, textSig, type TextParams, type TextRaster } from './text'

let canvas: OffscreenCanvas | null = null
let ctx: OffscreenCanvasRenderingContext2D | null = null
// Кэш привязан к самим объектам слоёв, старый проект не удерживается после смены документа.
const layouts = new WeakMap<TextClip, { sig: string; layout: ReturnType<typeof layoutText> }>()

export function rasterAnimatedText(l: TextClip, p: TextParams, bucket: number, state: TextAnimationState, width: number, height: number, origin?: { x: number; y: number }): TextRaster | null {
  if (!l.text.trim()) return null
  const a = state.animation, tx = a.text!
  // Нейтральная поза сохраняет цельную строку, включая лигатуры.
  if (!a.origin && !a.via?.length && a.from.opacity === 1 && a.from.x === 0 && a.from.y === 0 && a.from.scale === 1 && (a.from.scaleX ?? 1) === 1 && (a.from.scaleY ?? 1) === 1 && a.from.rotate === 0 && a.from.blur === 0) return rasterText(l, p, bucket)
  canvas ??= new OffscreenCanvas(2, 2)
  ctx ??= canvas.getContext('2d', { willReadFrequently: true })!
  const c = ctx
  let b = bucket
  for (let attempt = 0; attempt < 8; attempt++) {
    // Первый показ может идти запасным шрифтом: после загрузки раскладку нужно измерить заново.
    const sig = `${textSig(l, p, b)}|${tx.unit}|${document.fonts.check(fontSpec(l, p.px), l.text)}`
    let hit = layouts.get(l)
    if (hit?.sig !== sig) {
      hit = { sig, layout: layoutText(c, l, p, b, tx.unit) }
      layouts.set(l, hit)
    }
    const layout = hit.layout, ranks = textRanks(layout.units.length, tx.order, l.id)
    const poses = layout.units.map((u, i) => textUnitPose(a, textUnitProgress(state.progress, ranks[i], ranks.length, tx.overlap), i, ranks.length, l.id, origin ? { delta: { x: origin.x - (u.x + u.width / 2) / b, y: origin.y - u.y / b }, width, height } : undefined))
    let ex = layout.ex + p.strokeW * b + 2, ey = layout.ey + p.strokeW * b + 2
    const matrices = poses.map((v, i) => {
      const u = layout.units[i], cx = u.x + u.width / 2, cy = u.y
      const angle = v.rotate * Math.PI / 180, sx = v.scale * Math.max(0.001, v.scaleX), sy = v.scale * Math.max(0.001, v.scaleY)
      const ma = Math.cos(angle) * sx, mb = Math.sin(angle) * sx, mc = -Math.sin(angle) * sy, md = Math.cos(angle) * sy
      const dx = cx + v.x * width * b, dy = cy + v.y * height * b
      if (v.opacity > 0) for (const x of [u.left, u.right]) for (const y of [u.top, u.bottom]) {
        ex = Math.max(ex, Math.abs(dx + ma * (x - cx) + mc * (y - cy)) + v.blur * b * 3)
        ey = Math.max(ey, Math.abs(dy + mb * (x - cx) + md * (y - cy)) + v.blur * b * 3)
      }
      return { ma, mb, mc, md, dx, dy }
    })
    const halfW = Math.ceil(ex), halfH = Math.ceil(ey)
    if ((halfW * 2 > 8192 || halfH * 2 > 8192) && attempt < 7) { b /= Math.SQRT2; continue }
    canvas.width = halfW * 2
    canvas.height = halfH * 2
    c.font = fontSpec(l, p.px * b)
    c.letterSpacing = `${p.spacing * b}px`
    c.textBaseline = 'middle'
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
      if (tx.clip) {
        c.beginPath()
        c.rect(-halfW, u.lineTop, halfW * 2, u.lineBottom - u.lineTop)
        c.clip()
      }
      c.transform(m.ma, m.mb, m.mc, m.md, m.dx, m.dy)
      c.globalAlpha = v.opacity
      c.filter = v.blur > 0 ? `blur(${v.blur * b}px)` : 'none'
      if (p.strokeW > 0 && (!p.dash || p.dash.end > p.dash.start)) {
        if (p.dash?.glyphs) strokeTextGlyphs(c, u.text, -u.width / 2, 0, p, b, first)
        else c.strokeText(u.text, -u.width / 2, 0)
      }
      c.fillText(u.text, -u.width / 2, 0)
      c.restore()
    })
    return { canvas, halfW: halfW / b, halfH: halfH / b, boxW: layout.boxW, boxH: layout.boxH }
  }
  return null
}
