/// Отдельное покрытие подложек лежит под всеми буквами, включая обводки соседей.
import type { WordVisual } from '../lib/subtitleHighlight'
import type { TextParams, TextUnit } from './text'

interface Matrix { ma: number; mb: number; mc: number; md: number; dx: number; dy: number }
export function drawWordBackgrounds(ctx: OffscreenCanvasRenderingContext2D, words: WordVisual, p: TextParams, b: number, halfW: number, halfH: number, units: TextUnit[], drawn: TextUnit[], matrices: Matrix[], poses: { opacity: number; blur: number }[]) {
  if (!words.background || words.active < 0) return
  const rect = (i: number) => {
    const u = units[i], at = drawn.findIndex(x => x.wordIndex === i)
    if (!u || at < 0) return null
    const m = matrices[at], v = poses[at], src = drawn[at]
    const x = u.x + u.width / 2 - (src.x + src.width / 2), y = u.y - src.y
    return { ...m, dx: m.dx + m.ma * x + m.mc * y, dy: m.dy + m.mb * x + m.md * y,
      w: u.width + 2 * words.padX * p.px * b, h: (p.lineK + 2 * words.padY) * p.px * b, opacity: v.opacity, blur: v.blur }
  }
  const current = rect(words.active)
  if (!current) return
  const prev = words.active > 0 ? rect(words.active - 1) : null
  const paint = (r: NonNullable<typeof current>, alpha: number) => {
    if (alpha <= 0) return
    ctx.save()
    ctx.setTransform(r.ma, r.mb, r.mc, r.md, halfW + r.dx, halfH + r.dy)
    ctx.globalAlpha = alpha
    ctx.filter = r.blur > 0 ? `blur(${r.blur * b}px)` : 'none'
    ctx.fillStyle = '#0f0'
    ctx.beginPath()
    ctx.roundRect(-r.w / 2, -r.h / 2, r.w, r.h, Math.min(r.w / 2, r.h / 2, words.radius * p.px * b))
    ctx.fill()
    ctx.restore()
  }
  if (words.transition === 2 && prev && words.mix < 1) {
    const r = { ...current }
    for (const key of Object.keys(r) as (keyof typeof r)[]) r[key] = prev[key] + (current[key] - prev[key]) * words.mix
    paint(r, r.opacity)
  } else {
    if (prev && words.mix < 1) paint(prev, prev.opacity * (1 - words.mix))
    paint(current, current.opacity * words.mix)
  }
}
