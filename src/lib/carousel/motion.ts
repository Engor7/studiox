/// Единые часы карусели: карточки в секунду, шаг с паузой и исходная шкала после разреза.
import { lfAt, numAt } from '../anim'
import { EASY_EASE, evalEase } from '../ease'
import { phaseAt } from '../fxClock'
import type { Ease, GroupClip } from '../types'

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v))
const smooth = (v: number) => { const q = clamp(v); return q * q * (3 - 2 * q) }
const spanOf = (g: GroupClip, fps: number) => Math.max(0, (g.carousel?.motionSpan ?? g.duration + g.animIn / fps) - 1 / fps)

export function stepCurve(g: GroupClip, t: number, fps: number): Ease {
  const base = g.carousel?.stepEase ?? EASY_EASE, amount = clamp(numAt(g, 'car.bounce', t, fps))
  return amount ? { kind: 'finish', base, finish: { kind: 'overshoot', amount, count: 1, span: 0.3, damping: 0.5 } } : base
}

interface Drive { v: number[]; sums: number[]; end: number; dt: number; gain: number }
interface Step { start: number; hold: number; travel: number; from: number; amount: number; ease: Ease }
const drives = new WeakMap<GroupClip['props'], Map<string, Drive>>()
const steps = new WeakMap<GroupClip['props'], Map<string, Step[]>>()
const clockKey = (g: GroupClip, fps: number) => `${g.start}|${g.animIn}|${spanOf(g, fps)}|${fps}`

function drive(g: GroupClip, fps: number): Drive {
  const key = clockKey(g, fps), hit = drives.get(g.props)?.get(key)
  if (hit) return hit
  const origin = g.start - g.animIn / fps, end = spanOf(g, fps), n = Math.max(1, Math.ceil(end * fps)), dt = end / n
  const v: number[] = [], sums = [0]
  for (let i = 0; i <= n; i++) {
    const x = i * dt, t = origin + x
    let a = Math.max(0, numAt(g, 'car.accel', t, fps)), b = Math.max(0, numAt(g, 'car.brake', t, fps))
    if (a + b > end) { const k = end / (a + b); a *= k; b *= k }
    const envelope = (a ? smooth(x / a) : 1) * (b ? smooth((end - x) / b) : 1)
    v.push(clamp(numAt(g, 'car.speed', t, fps, 0.5), -20, 20) * envelope)
    if (i) sums.push(sums[i - 1] + (v[i - 1] + v[i]) * dt / 2)
  }
  const total = sums[n], base = numAt(g, 'car.pos', origin + end, fps)
  // Нормируем весь интеграл, а не добавляем рывок в последнем кадре торможения.
  const target = total > 0 ? Math.max(Math.ceil(base), Math.round(base + total)) : Math.min(Math.floor(base), Math.round(base + total))
  const gain = numAt(g, 'car.brake', origin + end, fps) > 0 && Math.abs(total) > 1e-9 ? (target - base) / total : 1
  const out = { v, sums, end, dt, gain }
  let map = drives.get(g.props)
  if (!map) drives.set(g.props, map = new Map())
  map.set(key, out)
  return out
}

function driveAt(g: GroupClip, t: number, fps: number) {
  const origin = g.start - g.animIn / fps, x = Math.max(0, lfAt(g, t, fps) / fps)
  if (!numAt(g, 'car.accel', t, fps) && !numAt(g, 'car.brake', t, fps) && !g.props['car.accel']?.keys.length && !g.props['car.brake']?.keys.length) {
    return phaseAt(g, 'car.speed', origin + x, fps, 0.5, -20, 20) - phaseAt(g, 'car.speed', origin, fps, 0.5, -20, 20)
  }
  const d = drive(g, fps)
  if (!d.dt) return 0
  const u = clamp(x, 0, d.end) / d.dt, i = Math.min(d.v.length - 2, Math.floor(u)), f = u - i
  return (d.sums[i] + d.dt * (d.v[i] * f + (d.v[i + 1] - d.v[i]) * f * f / 2)) * d.gain
}

function stepAt(g: GroupClip, t: number, fps: number) {
  const x = Math.max(0, lfAt(g, t, fps) / fps), key = `${clockKey(g, fps)}|${JSON.stringify(g.carousel?.stepEase)}`
  let map = steps.get(g.props)
  if (!map) steps.set(g.props, map = new Map())
  let list = map.get(key)
  if (!list) map.set(key, list = [])
  let prev = list.at(-1)
  while (!prev || prev.start + prev.hold + prev.travel <= x + 1e-9) {
    const start = prev ? prev.start + prev.hold + prev.travel : 0, at = g.start + start - g.animIn / fps
    const next: Step = { start, hold: Math.max(0, numAt(g, 'car.stand', at, fps, 0.8)), travel: Math.max(1 / fps, numAt(g, 'car.travel', at, fps, 0.4)),
      from: prev ? prev.from + prev.amount : 0, amount: Math.max(1, Math.round(numAt(g, 'car.step', at, fps, 1))) * (numAt(g, 'car.direction', at, fps, 1) < 0 ? -1 : 1), ease: stepCurve(g, at, fps) }
    list.push(next)
    prev = next
  }
  let lo = 0, hi = list.length - 1
  while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (list[mid].start <= x + 1e-9) lo = mid; else hi = mid - 1 }
  const s = list[lo], q = clamp((x - s.start - s.hold) / s.travel)
  return s.from + s.amount * (q <= 0 ? 0 : q >= 1 ? 1 : evalEase(s.ease, q))
}

export function positionAt(g: GroupClip, t: number, fps: number) {
  const base = numAt(g, 'car.pos', t, fps)
  return base + (g.carousel?.motion === 'drive' ? driveAt(g, t, fps) : g.carousel?.motion === 'steps' ? stepAt(g, t, fps) : 0)
}

/** Производная тех же часов, в карточках в секунду; без накопления между кадрами. */
export function velocityAt(g: GroupClip, t: number, fps: number) {
  const h = 1 / (fps * 100)
  return (positionAt(g, t + h, fps) - positionAt(g, t - h, fps)) / (2 * h)
}

export function appearanceAt(g: GroupClip, t: number, fps: number, index: number, count: number) {
  const car = g.carousel!, x = lfAt(g, t, fps) / fps, end = spanOf(g, fps)
  const out = { shift: 0, depth: 0, lift: 0, scale: 1, opacity: 1 }
  for (const edge of ['enter', 'exit'] as const) {
    const kind = car[edge]
    if (!kind || kind === 'none') continue
    const duration = Math.min(end, Math.max(1 / fps, numAt(g, edge === 'enter' ? 'car.inDur' : 'car.outDur', t, fps, 0.8)))
    // Порядок свой у появления и ухода; старые проекты — общий «По очереди»
    const shared = numAt(g, 'car.stagger', t, fps, 0.5)
    const stagger = clamp(edge === 'enter' ? shared : g.props['car.outStagger'] ? numAt(g, 'car.outStagger', t, fps, shared) : shared, 0, 0.95)
    const rank = count > 1 ? (edge === 'enter' ? index : count - 1 - index) / (count - 1) : 0
    const progress = clamp(((edge === 'enter' ? x : end - x) / Math.max(1e-9, duration) - rank * stagger) / (1 - stagger))
    const q = kind === 'spin' ? smooth(progress) : 1 - (1 - progress) ** 3, left = 1 - q
    out.opacity *= kind === 'fade' ? smooth(progress) : smooth(clamp(progress * 4))
    if (kind === 'fade') { out.scale *= 0.94 + 0.06 * q; out.lift += left * 0.08 }
    if (kind === 'spin') out.shift += left * 2.5 * (edge === 'enter' ? 1 : -1)
    if (kind === 'assemble') { out.lift += left * (index % 2 ? -1.4 : 1.4); out.depth += left * 2 }
    if (kind === 'depth') { out.depth += left * 4; out.scale *= 0.45 + q * 0.55 }
  }
  return out
}
