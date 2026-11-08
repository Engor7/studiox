/// Easing: доля времени отрезка между ключами → доля значения. Все функции точные, без аппроксимации.
/// Форма значка ключа показывает тип его сторон, поэтому считается здесь же.
import type { Ease, EaseFn } from './types'

export const LINEAR: Ease = { kind: 'linear' }
export const HOLD: Ease = { kind: 'hold' }

export type BezierEase = Extract<Ease, { kind: 'bezier' }>
export type FnEase = Extract<Ease, { kind: 'fn' }>
export interface Handles {
  x1: number
  y1: number
  x2: number
  y2: number
}

/** Прямая как кривая Безье: такие ручки не меняют линейную анимацию. */
export const STRAIGHT: Handles = { x1: 1 / 3, y1: 1 / 3, x2: 2 / 3, y2: 2 / 3 }
/** Easy Ease: скорость на ключах 0, влияние 33,33% (F9 в AE). */
export const EASY_EASE: BezierEase = { kind: 'bezier', x1: 1 / 3, y1: 0, x2: 2 / 3, y2: 1, smooth: true }

const PI = Math.PI
const BACK = 1.70158
const BACK_IO = BACK * 1.525
const EL = (2 * PI) / 3
const EL_IO = (2 * PI) / 4.5

function outBounce(x: number) {
  const n = 7.5625
  const d = 2.75
  if (x < 1 / d) return n * x * x
  if (x < 2 / d) return n * (x -= 1.5 / d) * x + 0.75
  if (x < 2.5 / d) return n * (x -= 2.25 / d) * x + 0.9375
  return n * (x -= 2.625 / d) * x + 0.984375
}

export const EASE_FNS: Record<EaseFn, (p: number) => number> = {
  inSine: (x) => 1 - Math.cos((x * PI) / 2),
  outSine: (x) => Math.sin((x * PI) / 2),
  inOutSine: (x) => -(Math.cos(PI * x) - 1) / 2,
  inQuad: (x) => x * x,
  outQuad: (x) => 1 - (1 - x) * (1 - x),
  inOutQuad: (x) => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2),
  inCubic: (x) => x * x * x,
  outCubic: (x) => 1 - (1 - x) ** 3,
  inOutCubic: (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2),
  inQuart: (x) => x ** 4,
  outQuart: (x) => 1 - (1 - x) ** 4,
  inOutQuart: (x) => (x < 0.5 ? 8 * x ** 4 : 1 - (-2 * x + 2) ** 4 / 2),
  inExpo: (x) => (x <= 0 ? 0 : 2 ** (10 * x - 10)),
  outExpo: (x) => (x >= 1 ? 1 : 1 - 2 ** (-10 * x)),
  inOutExpo: (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x < 0.5 ? 2 ** (20 * x - 10) / 2 : (2 - 2 ** (-20 * x + 10)) / 2),
  inCirc: (x) => 1 - Math.sqrt(1 - x * x),
  outCirc: (x) => Math.sqrt(1 - (x - 1) ** 2),
  inOutCirc: (x) => (x < 0.5 ? (1 - Math.sqrt(1 - (2 * x) ** 2)) / 2 : (Math.sqrt(1 - (-2 * x + 2) ** 2) + 1) / 2),
  inBack: (x) => (BACK + 1) * x ** 3 - BACK * x * x,
  outBack: (x) => 1 + (BACK + 1) * (x - 1) ** 3 + BACK * (x - 1) ** 2,
  inOutBack: (x) =>
    x < 0.5
      ? ((2 * x) ** 2 * ((BACK_IO + 1) * 2 * x - BACK_IO)) / 2
      : ((2 * x - 2) ** 2 * ((BACK_IO + 1) * (x * 2 - 2) + BACK_IO) + 2) / 2,
  inElastic: (x) => (x <= 0 ? 0 : x >= 1 ? 1 : -(2 ** (10 * x - 10)) * Math.sin((x * 10 - 10.75) * EL)),
  outElastic: (x) => (x <= 0 ? 0 : x >= 1 ? 1 : 2 ** (-10 * x) * Math.sin((x * 10 - 0.75) * EL) + 1),
  inOutElastic: (x) =>
    x <= 0
      ? 0
      : x >= 1
        ? 1
        : x < 0.5
          ? -(2 ** (20 * x - 10) * Math.sin((20 * x - 11.125) * EL_IO)) / 2
          : (2 ** (-20 * x + 10) * Math.sin((20 * x - 11.125) * EL_IO)) / 2 + 1,
  inBounce: (x) => 1 - outBounce(1 - x),
  outBounce,
  inOutBounce: (x) => (x < 0.5 ? (1 - outBounce(1 - 2 * x)) / 2 : (1 + outBounce(2 * x - 1)) / 2),
}

// ---------------- кубическая Безье ----------------

const bez = (a: number, b: number, s: number) => s * (3 * (1 - s) * (1 - s) * a + s * (3 * (1 - s) * b + s))
const dBez = (a: number, b: number, s: number) => 3 * (1 - s) * (1 - s) * a + 6 * (1 - s) * s * (b - a) + 3 * s * s * (1 - b)

/** Параметр кривой, на котором её время равно p. */
function solveS(x1: number, x2: number, p: number) {
  // Ньютон, а если производная мала или вышли за край — деление пополам
  let s = p
  for (let i = 0; i < 8; i++) {
    const e = bez(x1, x2, s) - p
    if (Math.abs(e) < 1e-9) return s
    const d = dBez(x1, x2, s)
    if (Math.abs(d) < 1e-7) break
    s -= e / d
    if (s < 0 || s > 1) break
  }
  let a = 0
  let b = 1
  s = p
  for (let i = 0; i < 48; i++) {
    const v = bez(x1, x2, s)
    if (Math.abs(v - p) < 1e-9) break
    if (v < p) a = s
    else b = s
    s = (a + b) / 2
  }
  return s
}

/** Кубическая Безье (0,0)–(x1,y1)–(x2,y2)–(1,1): значение при времени p. */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number, p: number) {
  return bez(y1, y2, solveS(x1, x2, p))
}

function fnAt(e: FnEase, p: number) {
  const f = EASE_FNS[e.fn]
  if (e.a === undefined && e.b === undefined) return f(p)
  const a = e.a ?? 0
  const b = e.b ?? 1
  const fa = f(a)
  const d = f(b) - fa
  return Math.abs(d) < 1e-9 ? p : (f(a + (b - a) * p) - fa) / d
}

/** Доля значения для доли времени p (0..1). */
export function evalEase(e: Ease, p: number): number {
  if (p <= 0) return 0
  if (p >= 1) return e.kind === 'hold' ? 0 : 1
  switch (e.kind) {
    case 'linear':
      return p
    case 'hold':
      return 0
    case 'bezier':
      return cubicBezier(e.x1, e.y1, e.x2, e.y2, p)
    case 'fn':
      return fnAt(e, p)
  }
}

/** Наклон кривой: производная доли значения по доле времени. Для графика скорости и ручек. */
export function easeSlope(e: Ease, p: number): number {
  switch (e.kind) {
    case 'linear':
      return 1
    case 'hold':
      return 0
    case 'bezier': {
      if (p <= 0) return e.y1 / Math.max(e.x1, 1e-3)
      if (p >= 1) return (1 - e.y2) / Math.max(1 - e.x2, 1e-3)
      const s = solveS(e.x1, e.x2, p)
      return dBez(e.y1, e.y2, s) / Math.max(dBez(e.x1, e.x2, s), 1e-4)
    }
    case 'fn': {
      const h = 1e-3
      const a = Math.max(0, p - h)
      const b = Math.min(1, p + h)
      return (fnAt(e, b) - fnAt(e, a)) / (b - a)
    }
  }
}

// ---------------- ручки ----------------

const fits = new Map<string, Handles>()

/** Ближайшая кривая Безье к точной функции. Чтобы показать на ней ручки и перейти к правке мышью. */
export function fitBezier(e: FnEase): Handles {
  const id = `${e.fn}:${e.a ?? 0}:${e.b ?? 1}`
  const known = fits.get(id)
  if (known) return known
  const N = 24
  const xs = Array.from({ length: N }, (_, i) => (i + 0.5) / N)
  const target = xs.map((p) => fnAt(e, p))
  const err = (h: number[]) => {
    let s = 0
    for (let i = 0; i < N; i++) s += (cubicBezier(h[0], h[1], h[2], h[3], xs[i]) - target[i]) ** 2
    return s
  }
  const h = [1 / 3, fnAt(e, 1 / 3), 2 / 3, fnAt(e, 2 / 3)]
  let best = err(h)
  for (const step of [0.2, 0.1, 0.05, 0.02, 0.01, 0.005]) {
    for (let round = 0, better = true; better && round < 8; round++) {
      better = false
      for (let i = 0; i < 4; i++) {
        for (const d of [step, -step]) {
          const old = h[i]
          h[i] = i % 2 ? old + d : Math.min(0.999, Math.max(0.001, old + d))
          const v = err(h)
          if (v < best - 1e-12) {
            best = v
            better = true
            break
          }
          h[i] = old
        }
      }
    }
  }
  const out = { x1: h[0], y1: h[1], x2: h[2], y2: h[3] }
  fits.set(id, out)
  return out
}

/** Ручки отрезка, какого бы типа он ни был. */
export function asHandles(e: Ease): Handles {
  if (e.kind === 'bezier') return e
  if (e.kind === 'fn') return fitBezier(e)
  return STRAIGHT
}

/**
 * Разделить кривую в точке p: левая и правая части дают те же значения, что и целая.
 * Новый ключ на кривой не меняет анимацию. Часть с равными значениями на концах плоская по определению.
 */
export function splitEase(e: Ease, p: number): { left: Ease; right: Ease } {
  if (e.kind === 'linear' || e.kind === 'hold') return { left: e, right: e }
  if (e.kind === 'fn') {
    const a = e.a ?? 0
    const b = e.b ?? 1
    const m = a + (b - a) * p
    return { left: { kind: 'fn', fn: e.fn, a, b: m }, right: { kind: 'fn', fn: e.fn, a: m, b } }
  }
  const s = solveS(e.x1, e.x2, p)
  const lerp = (a: number, b: number) => a + (b - a) * s
  const [q0x, q0y] = [lerp(0, e.x1), lerp(0, e.y1)]
  const [q1x, q1y] = [lerp(e.x1, e.x2), lerp(e.y1, e.y2)]
  const [q2x, q2y] = [lerp(e.x2, 1), lerp(e.y2, 1)]
  const [r0x, r0y] = [lerp(q0x, q1x), lerp(q0y, q1y)]
  const [r1x, r1y] = [lerp(q1x, q2x), lerp(q1y, q2y)]
  const mx = lerp(r0x, r1x)
  const my = lerp(r0y, r1y)
  const flat = 1e-6
  const left: Ease = Math.abs(my) < flat || mx < flat ? LINEAR : { kind: 'bezier', x1: q0x / mx, y1: q0y / my, x2: r0x / mx, y2: r0y / my, smooth: e.smooth }
  const right: Ease =
    Math.abs(1 - my) < flat || 1 - mx < flat
      ? LINEAR
      : { kind: 'bezier', x1: (r1x - mx) / (1 - mx), y1: (r1y - my) / (1 - my), x2: (q2x - mx) / (1 - mx), y2: (q2y - my) / (1 - my), smooth: true }
  return { left, right }
}

/**
 * Ключ между двумя отрезками убран: выход левого ключа остаётся его ручкой, вход правого — его.
 * Куски одной точной функции срастаются обратно.
 */
export function joinEase(a: Ease, b: Ease): Ease {
  if (a.kind === 'hold') return a
  if (a.kind === 'fn') {
    if (b.kind !== 'fn' || b.fn !== a.fn || Math.abs((a.b ?? 1) - (b.a ?? 0)) > 1e-9) return a
    const from = a.a ?? 0
    const to = b.b ?? 1
    return from < 1e-9 && to > 1 - 1e-9 ? { kind: 'fn', fn: a.fn } : { kind: 'fn', fn: a.fn, a: from, b: to }
  }
  if (b.kind === 'hold') return a
  const left = asHandles(a)
  const right = asHandles(b)
  const smooth = a.kind === 'bezier' ? a.smooth : undefined
  const out: Ease = { kind: 'bezier', x1: left.x1, y1: left.y1, x2: right.x2, y2: right.y2, smooth }
  return !smooth && isStraightOut(out) && isStraightIn(out) ? LINEAR : out
}

const eq = (a: number | undefined, b: number | undefined) => Math.abs((a ?? 0) - (b ?? 0)) < 1e-6

/** Одна и та же кривая. Флаг связанных ручек не считается: он про ключ, а не про форму. */
export function sameEase(a: Ease, b: Ease) {
  if (a.kind !== b.kind) return false
  if (a.kind === 'bezier' && b.kind === 'bezier') return eq(a.x1, b.x1) && eq(a.y1, b.y1) && eq(a.x2, b.x2) && eq(a.y2, b.y2)
  if (a.kind === 'fn' && b.kind === 'fn') return a.fn === b.fn && eq(a.a ?? 0, b.a ?? 0) && eq(a.b ?? 1, b.b ?? 1)
  return true
}

// ---------------- форма значка ----------------

export type KeyShape = 'diamond' | 'hourglass' | 'square'

const STRAIGHT_EPS = 1e-4
/** Сторона ключа прямая: на ней нет кривой. Точная функция — всегда кривая. */
export const isStraightOut = (e: Ease) => (e.kind === 'fn' ? false : e.kind === 'bezier' ? Math.abs(e.y1 - e.x1) < STRAIGHT_EPS : true)
export const isStraightIn = (e: Ease) => (e.kind === 'fn' ? false : e.kind === 'bezier' ? Math.abs(e.y2 - e.x2) < STRAIGHT_EPS : true)

/**
 * Форма значка показывает тип интерполяции. Часы — на любой из сторон ключа есть кривая:
 * ручка входа лежит в кривой прошлого отрезка, поэтому смотрим на обоих соседей.
 */
export function keyShape(ease: Ease, prev: Ease | undefined, hasNext: boolean): KeyShape {
  if (ease.kind === 'hold') return 'square'
  // У последнего ключа своего отрезка нет: его кривая ни на что не влияет
  const out = hasNext || !prev ? isStraightOut(ease) : true
  return out && (!prev || isStraightIn(prev)) ? 'diamond' : 'hourglass'
}

// ---------------- библиотека ----------------

export const EASE_FAMILIES = ['Sine', 'Quad', 'Cubic', 'Quart', 'Expo', 'Circ', 'Back', 'Elastic', 'Bounce'] as const
export type EaseFamily = (typeof EASE_FAMILIES)[number]
export type EaseSide = 'in' | 'out' | 'inOut'
export const EASE_SIDES: { side: EaseSide; label: string; title: string }[] = [
  { side: 'in', label: 'In', title: 'разгон' },
  { side: 'out', label: 'Out', title: 'торможение' },
  { side: 'inOut', label: 'In-Out', title: 'разгон и торможение' },
]

export const FAMILY_TITLE: Record<EaseFamily, string> = {
  Sine: 'мягче всех',
  Quad: 'мягко',
  Cubic: 'заметно',
  Quart: 'сильно',
  Expo: 'очень резко',
  Circ: 'резко, по дуге',
  Back: 'заход за край',
  Elastic: 'упругие колебания',
  Bounce: 'отскоки',
}

export const familyEase = (family: EaseFamily, side: EaseSide): FnEase => ({ kind: 'fn', fn: `${side}${family}` as EaseFn })

/** Название кривой для людей. */
export function easeName(e: Ease) {
  if (e.kind === 'linear') return 'Линейная'
  if (e.kind === 'hold') return 'Удержание'
  if (e.kind === 'bezier') return sameEase(e, EASY_EASE) ? 'Easy Ease' : 'Своя кривая'
  const m = e.fn.match(/^(inOut|in|out)(\w+)$/)!
  const name = `Ease ${m[1] === 'in' ? 'In' : m[1] === 'out' ? 'Out' : 'In-Out'} ${m[2]}`
  return e.a !== undefined || e.b !== undefined ? `${name} (часть)` : name
}

/** Поле миниатюры для заходов за край: Elastic выходит на 0,37 */
export const THUMB_OVER = 0.4

/** Путь кривой для миниатюры: y идёт вверх, поля по вертикали оставлены для заходов за край. */
export function easePath(e: Ease, w: number, h: number, overshoot = THUMB_OVER) {
  const X = (p: number) => p * w
  const Y = (v: number) => h - ((v + overshoot) / (1 + 2 * overshoot)) * h
  if (e.kind === 'hold') return `M0 ${Y(0)}L${w} ${Y(0)}L${w} ${Y(1)}`
  if (e.kind === 'linear') return `M0 ${Y(0)}L${w} ${Y(1)}`
  if (e.kind === 'bezier') return `M0 ${Y(0)}C${X(e.x1)} ${Y(e.y1)} ${X(e.x2)} ${Y(e.y2)} ${w} ${Y(1)}`
  const n = Math.max(24, Math.round(w * 1.5))
  let d = `M0 ${Y(0)}`
  for (let i = 1; i <= n; i++) d += `L${X(i / n).toFixed(2)} ${Y(evalEase(e, i / n)).toFixed(2)}`
  return d
}
