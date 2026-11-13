/// Детерминированные поведения поверх базы ключей. Время — шкала слоя: обрезка и разрез не меняют рисунок.
import { parentPath } from './propAxes'
import { evalProp } from './anim'
import { BEHAVIORS, bhPath } from './behaviorDefs'
import { propDef } from './props'
import type { Behavior, Clip, Prop, Value } from './types'

export const hasBehaviors = (p: Prop | undefined) => !!p?.behaviors?.some((b) => b.enabled)
export const isDynamic = (p: Prop | undefined) => !!p && (!!p.split || !!p.keys.length || hasBehaviors(p))
const fract = (x: number) => x - Math.floor(x)
export function behaviorSeed(id: string) {
  let seed = 2166136261
  for (let i = 0; i < id.length; i++) seed = Math.imul(seed ^ id.charCodeAt(i), 16777619)
  return seed >>> 0
}
export function behaviorHash(n: number, seed: number) {
  let x = Math.imul(n ^ seed, 0x45d9f3b)
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b)
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296
}
const smooth = (x: number) => x * x * x * (x * (x * 6 - 15) + 10)
const noise = (x: number, seed: number) => {
  const i = Math.floor(x), a = behaviorHash(i, seed), b = behaviorHash(i + 1, seed)
  return (a + (b - a) * smooth(fract(x))) * 2 - 1
}
const map = (v: Value, fn: (n: number, axis: number) => number): Value => typeof v === 'number' ? fn(v, 0) : v.map(fn) as Value
const at = (c: Clip, b: Behavior, key: string, f: number) => {
  const p = c.props[bhPath(b, key)]
  const d = BEHAVIORS[b.type].params.find((p) => p.key === key)!
  const v = p ? evalProp(p, f) as number : d.def
  return Math.min(d.max ?? Infinity, Math.max(d.min ?? -Infinity, v))
}

// Интеграл частоты: ключ скорости не переносит фазу скачком. Кэш слабый, только от неизменяемого свойства.
const integrals = new WeakMap<Prop, Map<string, { from: number; sums: number[] }>>()
function phase(c: Clip, b: Behavior, key: string, f: number, fps: number, inverse = false) {
  const p = c.props[bhPath(b, key)]
  const speed = (x: number) => inverse ? 1 / Math.max(0.02, at(c, b, key, x)) : at(c, b, key, x)
  if (!p?.keys.length) return speed(0) * f / fps
  let cache = integrals.get(p)
  if (!cache) integrals.set(p, cache = new Map())
  const id = `${fps}|${inverse}`
  let t = cache.get(id)
  if (!t) { t = { from: Math.min(0, Math.floor(f)), sums: [0] }; cache.set(id, t) }
  while (t.from > Math.min(0, Math.floor(f))) {
    t.sums.unshift(t.sums[0] - (speed(t.from) + speed(t.from - 1)) / (2 * fps))
    t.from--
  }
  const to = Math.max(0, Math.floor(f) + 1)
  while (t.from + t.sums.length - 1 < to) {
    const n = t.from + t.sums.length - 1
    t.sums.push(t.sums[t.sums.length - 1] + (speed(n) + speed(n + 1)) / (2 * fps))
  }
  const n = Math.floor(f), q = f - n
  return t.sums[n - t.from] - t.sums[-t.from] + (q * (2 * speed(n) + q * (speed(n + 1) - speed(n)))) / (2 * fps)
}

export function loopFrame(c: Clip, path: string, b: Behavior, f: number, fps: number) {
  const keys = c.props[path].keys
  if (keys.length < 2) return { f, cycle: 0 }
  const a = keys[0].f, end = keys[keys.length - 1].f, span = end - a
  if (f < end || span <= 0) return { f, cycle: 0 }
  if (!c.props[bhPath(b, 'pause')]?.keys.length && at(c, b, 'pause', 0) === 0) {
    const cycle = Math.floor((f - a) / span), progress = (f - a) - cycle * span
    return { f: b.mode === 'pingpong' && cycle % 2 ? end - progress : a + progress, cycle }
  }
  let start = a, cycle = 0
  // Пауза оценивается на начале каждого повтора: её ключи не двигают уже прошедшие срабатывания.
  while (true) {
    const pause = Math.max(0, at(c, b, 'pause', start)) * fps
    const random = Math.min(1, Math.max(0, at(c, b, 'random', start)))
    const length = span + pause * (1 + random * (behaviorHash(cycle, b.seed) * 2 - 1))
    if (f < start + length) break
    start += length
    cycle++
  }
  const progress = Math.min(span, f - start)
  return { f: b.mode === 'pingpong' && cycle % 2 ? end - progress : a + progress, cycle }
}

export function applyBehaviors(c: Clip, path: string, f: number, fps: number, base: Value, limit = c.props[path].behaviors?.length ?? 0): Value {
  const p = c.props[path], d = propDef(path, c.kind)
  const percent = d?.type === 'percent' || parentPath(path) === 'scale'
  let v = base
  for (let index = 0; index < limit; index++) {
    const b = p.behaviors![index]
    if (!b.enabled) continue
    if (b.type === 'loop') {
      const loop = loopFrame(c, path, b, f, fps)
      const repeated = index ? applyBehaviors(c, path, loop.f, fps, evalProp(p, loop.f), index) : evalProp(p, loop.f)
      const first = evalProp(p, p.keys[0]?.f ?? 0), last = evalProp(p, p.keys.at(-1)?.f ?? 0)
      v = map(repeated, (n, i) => n + (b.mode === 'offset' ? loop.cycle * ((typeof last === 'number' ? last : last[i]) - (typeof first === 'number' ? first : first[i])) : 0))
    } else if (b.type === 'spin') {
      const delta = phase(c, b, 'speed', f, fps) * (parentPath(path) === 'rotation' || d?.type === 'angle' ? 360 : 1)
      const axis = b.mode === 'x' ? 0 : b.mode === 'y' ? 1 : 2
      v = map(v, (n, i) => typeof v === 'number' || i === axis ? percent ? n * (1 + delta) : n + delta : n)
    } else if (b.type === 'pulse') {
      const x = fract(phase(c, b, 'period', f, fps, true) + at(c, b, 'phase', f) / 360)
      const wave = b.mode === 'square' ? (x < 0.5 ? 1 : -1) : b.mode === 'triangle' ? 1 - 4 * Math.abs(x - 0.5) : Math.sin(x * Math.PI * 2)
      const amount = at(c, b, 'amount', f) * wave
      v = map(v, (n) => percent ? n * (1 + amount) : n + amount)
    } else if (b.type === 'flicker') {
      const x = phase(c, b, 'frequency', f, fps)
      const edge = Math.max(0.001, 1 - at(c, b, 'sharpness', f))
      const q = Math.min(1, fract(x) / edge)
      const a = behaviorHash(Math.floor(x) - 1, b.seed), z = behaviorHash(Math.floor(x), b.seed)
      const signal = a + (z - a) * smooth(q)
      const depth = at(c, b, 'depth', f)
      v = map(v, (n) => percent ? n * (1 + depth * (signal * 1.25 - 1)) : n + depth * (signal * 2 - 1))
    } else {
      const x = phase(c, b, 'speed', f, fps), amount = at(c, b, 'amount', f)
      const complexity = Math.max(1, Math.min(6, at(c, b, 'complexity', f)))
      v = map(v, (n, axis) => {
        let sum = 0, weights = 0
        for (let i = 0; i < Math.ceil(complexity); i++) {
          const w = Math.min(1, complexity - i) / 2 ** i
          sum += noise(x * 2 ** i, b.seed + axis * 1013 + i * 7919) * w
          weights += w
        }
        const delta = amount * sum / weights
        return percent ? n * (1 + delta) : n + delta
      })
    }
  }
  return map(v, (n) => Math.min(d?.max ?? Infinity, Math.max(d?.min ?? (parentPath(path) === 'scale' ? 0 : -Infinity), n)))
}

/** Разрывы внутри выдержки: повтор не размазывает скачок с конца к началу, меандр — смену уровня. */
export function behaviorBreaks(c: Clip, path: string, from: number, to: number, fps: number): number[] {
  const p = c.props[path], out: number[] = []
  const push = (f: number) => { if (f > from && f < to) out.push(f) }
  const loop = p.behaviors?.find((b) => b.enabled && b.type === 'loop')
  const keys = p.keys
  if (loop && keys.length >= 2) {
    const a = keys[0].f, span = keys.at(-1)!.f - a
    let start = a, cycle = 0
    if (span > 0) while (start <= to) {
      const reverse = loop.mode === 'pingpong' && cycle % 2 === 1
      for (let i = 0; i + 1 < keys.length; i++) if (keys[i].ease.kind === 'hold') push(start + (reverse ? keys.at(-1)!.f - keys[i + 1].f : keys[i + 1].f - a))
      const pause = Math.max(0, at(c, loop, 'pause', start)) * fps
      const random = Math.min(1, Math.max(0, at(c, loop, 'random', start)))
      start += span + pause * (1 + random * (behaviorHash(cycle, loop.seed) * 2 - 1))
      cycle++
      if (loop.mode !== 'pingpong' && loop.mode !== 'offset') push(start)
    }
  } else for (let i = 0; i + 1 < keys.length; i++) if (keys[i].ease.kind === 'hold') push(keys[i + 1].f)
  for (const b of p.behaviors ?? []) if (b.enabled && b.type === 'pulse' && b.mode === 'square') {
    const ph = (f: number) => (phase(c, b, 'period', f, fps, true) + at(c, b, 'phase', f) / 360) * 2
    for (let j = 0; j < 16; j++) {
      const a = from + (to - from) * j / 16, z = from + (to - from) * (j + 1) / 16
      const va = ph(a), vz = ph(z)
      for (let k = Math.ceil(Math.min(va, vz)); k <= Math.floor(Math.max(va, vz)); k++) {
        let lo = a, hi = z
        for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if ((ph(m) < k) === (va < vz)) lo = m; else hi = m }
        push((lo + hi) / 2)
      }
    }
  }
  return out
}
