/// Завершение любой кривой: исходный подход, согласованный по скорости стык и затухающий хвост.
import type { EaseFinish } from './types'

export const EASE_FINISH_DEFAULTS: Record<EaseFinish['kind'], EaseFinish> = {
  none: { kind: 'none', amount: 0, count: 2, span: 0.35, damping: 0.5 },
  overshoot: { kind: 'overshoot', amount: 0.12, count: 1, span: 0.35, damping: 0.5 },
  spring: { kind: 'spring', amount: 0.15, count: 2, span: 0.45, damping: 0.5 },
  bounce: { kind: 'bounce', amount: 0.18, count: 3, span: 0.45, damping: 0.5 },
}
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))
const smooth = (x: number) => x * x * (3 - 2 * x)

export function makeFinish(base: (p: number) => number, f: EaseFinish, derivative: (p: number) => number) {
  if (f.kind === 'none' || f.amount <= 0) return base
  const amount = clamp(f.amount, 0, 1)
  // Микроскопическое завершение занимает меньше времени: при amount→0 весь результат стремится к базе.
  const span = clamp(f.span, 0.05, 0.8) * Math.min(1, amount / 0.02)
  const start = 1 - span, peak = start + span * 0.4
  const value = base(start), slope = derivative(start)
  const target = f.kind === 'bounce' ? 1 : 1 + amount
  const count = clamp(f.count, 1, f.kind === 'bounce' ? 8 : 10), damping = clamp(f.damping, 0, 1)
  const ratio = 0.8 - damping * 0.5
  const arcs = Array.from({ length: Math.round(count) }, (_, i) => ratio ** i)
  const total = arcs.reduce((a, b) => a + b, 0)
  return (p: number) => {
    if (p <= start) return base(p)
    if (p >= 1) return 1
    if (p < peak) {
      const u = (p - start) / (peak - start)
      return (2 * u ** 3 - 3 * u * u + 1) * value + (u ** 3 - 2 * u * u + u) * (peak - start) * slope + (-2 * u ** 3 + 3 * u * u) * target
    }
    const t = (p - peak) / (1 - peak)
    if (f.kind === 'overshoot') return 1 + amount * (1 - smooth(t))
    if (f.kind === 'spring') return 1 + amount * Math.exp(-(1 + 7 * damping) * t * t) * (1 - smooth(t)) * Math.cos(2 * Math.PI * count * t)
    let at = 0
    for (const [i, arc] of arcs.entries()) {
      const width = arc / total
      if (t < at + width) {
        const u = (t - at) / width
        return 1 - amount * ratio ** (2 * i) * Math.sin(Math.PI * u) ** 2
      }
      at += width
    }
    return 1
  }
}
