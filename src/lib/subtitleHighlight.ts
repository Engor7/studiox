/// Вид слов — только от времени кадра и свойств. Пауза держит последнее слово до следующего начала.
import { colorAt, numAt } from './anim'
import { accumulating, highlighting } from './subtitles'
import type { TextClip } from './types'

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v))
export function wordVisualAt(c: TextClip, time: number, fps: number) {
  if (!c.words?.length) return null
  const high = highlighting(c.subtitleMode) && numAt(c, 'wordHighlight', time, fps, 1) >= 0.5
  const accumulate = accumulating(c.subtitleMode)
  if (!high && !accumulate) return null
  const local = time - c.start
  let active = -1
  c.words.forEach((w, i) => { if (w.t0 <= local + 1e-6) active = i })
  const transition = Math.round(numAt(c, 'wordTransition', time, fps))
  const progress = active > 0 && transition ? clamp((local - c.words[active].t0) / (transition === 2 ? 0.1 : 0.08)) : 1
  const mix = progress * progress * (3 - 2 * progress)
  const weights = c.words.map((_, i) => !high ? 0 : i === active ? mix : i === active - 1 && active > 0 ? 1 - mix : 0)
  const past = high ? clamp(numAt(c, 'wordPast', time, fps, 1)) : 1
  const future = high ? clamp(numAt(c, 'wordFuture', time, fps, 1)) : 1
  const scale = high ? clamp(numAt(c, 'wordScale', time, fps, 1), 1, 1.4) : 1
  return {
    active, transition, mix, weights,
    opacity: c.words.map((_, i) => accumulate && i > active ? 0 : i === active ? 1 : i < active ? past : future),
    scale: weights.map(w => 1 + (scale - 1) * w),
    colorOn: high && numAt(c, 'wordColorOn', time, fps) >= 0.5,
    color: colorAt(c, 'wordColor', time, fps),
    background: high && numAt(c, 'wordBackground', time, fps, 1) >= 0.5,
    backgroundColor: colorAt(c, 'wordBackgroundColor', time, fps),
    radius: clamp(numAt(c, 'wordRadius', time, fps, 0.16), 0, 1),
    padX: clamp(numAt(c, 'wordPadX', time, fps, 0.12), 0, 1),
    padY: clamp(numAt(c, 'wordPadY', time, fps, 0.08), 0, 1),
  }
}
export type WordVisual = NonNullable<ReturnType<typeof wordVisualAt>>
