/// Правка кривых: чистые функции над ключами одного свойства. Тип ключа меняет его ручки (стороны слева и справа),
/// пресет кривой — целые отрезки. Ручка входа ключа лежит в кривой прошлого отрезка, ручка выхода — в его собственной.
import { segmentLength } from './anim'
import { EASY_EASE, HOLD, LINEAR, STRAIGHT, asHandles, easeBase, replaceEaseBase, isStraightIn, isStraightOut, type BezierEase, type Handles } from './ease'
import { propDef, vecAxes } from './props'
import type { Clip, Ease, Key } from './types'

export type KeyType = 'linear' | 'smooth' | 'hold' | 'easy' | 'easyIn' | 'easyOut'
export type HandleSide = 'in' | 'out'

/** Наименьшее влияние ручки: при нуле скорость на ключе не определена. */
export const MIN_INFLUENCE = 1e-3

/** Изменение значения на отрезке: у числа со знаком, у вектора и цвета — длина пути. Вдоль неё идёт общая кривая. */
export type Delta = (a: Key, b: Key) => number

/** Сколько координат значения видно у этого слоя. */
export function dimsOf(c: Clip, path: string) {
  const d = propDef(path, c.kind)
  if (d?.type === 'color') return 4
  if (d?.type === 'vec3') return Math.max(...vecAxes(d)) + 1
  return 1
}

export function deltaOf(c: Clip, path: string): Delta {
  const n = dimsOf(c, path)
  return (a, b) => (typeof a.v === 'number' ? (b.v as number) - a.v : segmentLength(a, b, n))
}

const bezier = (h: Handles, smooth?: boolean): BezierEase => ({ kind: 'bezier', x1: h.x1, y1: h.y1, x2: h.x2, y2: h.y2, smooth })
const smoothFlag = (e: Ease): boolean | undefined => e.kind === 'finish' ? smoothFlag(e.base) : e.kind === 'bezier' ? e.smooth : undefined

/** Обе стороны отрезка прямые — это обычная линейная. */
const simplify = (e: BezierEase): Ease => (!e.smooth && isStraightOut(e) && isStraightIn(e) ? LINEAR : e)

/** Правая часть кривой отрезка: ручка входа следующего ключа. Отрезок с удержанием её не имеет. */
function withIn(e: Ease, x2: number, y2: number): Ease {
  if (e.kind === 'hold') return e
  const h = e.kind === 'bezier' ? e : STRAIGHT
  return simplify(bezier({ x1: h.x1, y1: h.y1, x2, y2 }, smoothFlag(e)))
}

/** Левая часть кривой отрезка: ручка выхода этого ключа. Ручка входа следующего остаётся, если она есть. */
function withOut(e: Ease, y1: number, smooth?: boolean): Ease {
  const h = e.kind === 'bezier' ? e : STRAIGHT
  return bezier({ x1: 1 / 3, y1, x2: h.x2, y2: h.y2 }, smooth)
}

/**
 * Скорость, с которой значение проходит ключ плавно: наклон между соседями. На экстремуме и развороте — ноль,
 * ограничена наклонами соседних отрезков, поэтому значение не заходит за соседние ключи.
 */
function autoSpeed(keys: Key[], i: number, delta: Delta) {
  const a = keys[i - 1]
  const k = keys[i]
  const b = keys[i + 1]
  if (!a || !b) return 0
  const ti = k.f - a.f
  const to = b.f - k.f
  const di = delta(a, k)
  const dOut = delta(k, b)
  const si = di / ti
  const so = dOut / to
  if (typeof k.v === 'number') {
    if (si * so <= 0) return 0
  } else {
    // Вектор: на развороте ноль, на повороте медленнее
    let dot = 0
    const av = a.v as number[]
    const kv = k.v as number[]
    const bv = b.v as number[]
    for (let n = 0; n < kv.length; n++) dot += (kv[n] - av[n]) * (bv[n] - kv[n])
    const cos = di && dOut ? dot / (di * dOut) : 0
    if (cos <= 0) return 0
    return Math.min(((di + dOut) / (ti + to)) * cos, 3 * Math.abs(si), 3 * Math.abs(so))
  }
  const w = (di + dOut) / (ti + to)
  return Math.sign(w) * Math.min(Math.abs(w), 3 * Math.abs(si), 3 * Math.abs(so))
}

/** Сменить тип выделенных ключей: меняются их ручки с обеих сторон (Hold — только выход, как в AE). */
export function retypeKeys(keys: Key[], sel: ReadonlySet<string>, type: KeyType, delta: Delta): Key[] {
  const out = keys.map((k) => ({ ...k, ease: easeBase(k.ease) }))
  for (let i = 0; i < keys.length; i++) {
    if (!sel.has(keys[i].id)) continue
    const k = out[i]
    const prev = out[i - 1] as Key | undefined
    switch (type) {
      case 'hold':
        k.ease = HOLD
        break
      case 'linear':
        k.ease = LINEAR
        if (prev && prev.ease.kind !== 'hold') prev.ease = prev.ease.kind === 'fn' ? LINEAR : withIn(prev.ease, 2 / 3, 2 / 3)
        break
      case 'easy':
      case 'easyIn':
      case 'easyOut': {
        if (type !== 'easyIn') k.ease = withOut(k.ease, 0, true)
        if (type !== 'easyOut' && prev) prev.ease = withIn(prev.ease, EASY_EASE.x2, EASY_EASE.y2)
        break
      }
      case 'smooth': {
        const w = autoSpeed(keys, i, delta)
        const next = keys[i + 1]
        const dOut = next ? delta(k, next) : 0
        k.ease = withOut(k.ease, next && dOut ? (w * (next.f - k.f)) / (3 * dOut) : 0, true)
        if (prev) {
          const di = delta(prev, k)
          prev.ease = withIn(prev.ease, 2 / 3, 1 - (di ? (w * (k.f - prev.f)) / (3 * di) : 0))
        }
        break
      }
    }
  }
  return out.map((k, i) => ({ ...k, ease: k.ease === easeBase(keys[i].ease) ? keys[i].ease : replaceEaseBase(keys[i].ease, k.ease) }))
}

/**
 * Отрезки, к которым применяется кривая (индексы ключей-начал). Между выделенными соседями — отрезок между ними,
 * одиночный ключ — отрезок после него, последний ключ свойства — отрезок перед ним.
 */
export function easeSegments(keys: Key[], sel: ReadonlySet<string>): number[] {
  const out: number[] = []
  for (let i = 0; i < keys.length; i++) {
    if (!sel.has(keys[i].id)) continue
    const nextOn = i + 1 < keys.length && sel.has(keys[i + 1].id)
    if (nextOn) out.push(i)
    else if (i > 0 && sel.has(keys[i - 1].id)) continue
    else if (i + 1 < keys.length) out.push(i)
    else if (i > 0) out.push(i - 1)
  }
  return out
}

export function applyEase(keys: Key[], sel: ReadonlySet<string>, ease: Ease): Key[] {
  const segs = new Set(easeSegments(keys, sel))
  return segs.size ? keys.map((k, i) => (segs.has(i) ? { ...k, ease: replaceEaseBase(k.ease, ease) } : k)) : keys
}

/** Ручки ключа связаны: правка одной меняет другую через скорость. */
export const isSmooth = (k: Key): boolean => smoothFlag(k.ease) === true

/** Скорость на другой стороне ключа i делается равной скорости на стороне side. */
function linkOther(keys: Key[], i: number, side: HandleSide, delta: Delta) {
  const k = keys[i]
  const a = keys[i - 1]
  const b = keys[i + 1]
  const outEase = easeBase(k.ease), inEase = a && easeBase(a.ease)
  if (!a || !b || outEase.kind !== 'bezier' || inEase?.kind === 'hold' || inEase?.kind === 'fn') return
  const di = delta(a, k)
  const dOut = delta(k, b)
  if (!di || !dOut) return
  const ti = k.f - a.f
  const to = b.f - k.f
  const hi = asHandles(a.ease)
  const ho = outEase
  if (side === 'out') {
    const w = (ho.y1 / ho.x1) * (dOut / to)
    keys[i - 1] = { ...a, ease: replaceEaseBase(a.ease, bezier({ ...hi, y2: 1 - (w * (1 - hi.x2) * ti) / di }, smoothFlag(a.ease))) }
  } else {
    const w = ((1 - hi.y2) / (1 - hi.x2)) * (di / ti)
    keys[i] = { ...k, ease: replaceEaseBase(k.ease, { ...ho, y1: (w * ho.x1 * to) / dOut }) }
  }
}

/** Новое положение ручки в долях отрезка. Правка ручки на точной функции превращает кривую в Безье. */
export function moveHandle(keys: Key[], i: number, side: HandleSide, x: number, y: number, delta: Delta): Key[] {
  const out = [...keys]
  const at = side === 'out' ? i : i - 1
  const seg = keys[at]
  const h = asHandles(seg.ease)
  const next: Handles =
    side === 'out'
      ? { ...h, x1: Math.min(1, Math.max(MIN_INFLUENCE, x)), y1: y }
      : { ...h, x2: Math.min(1 - MIN_INFLUENCE, Math.max(0, x)), y2: y }
  out[at] = { ...seg, ease: replaceEaseBase(seg.ease, bezier(next, smoothFlag(seg.ease))) }
  if (isSmooth(out[i])) linkOther(out, i, side, delta)
  return out
}

/** ⌥ на ручке: связать ручки ключа через скорость или разорвать связь. */
export function toggleSmooth(keys: Key[], i: number, side: HandleSide, delta: Delta): Key[] {
  const out = [...keys]
  const k = keys[i]
  const on = isSmooth(k)
  out[i] = { ...k, ease: replaceEaseBase(k.ease, bezier(asHandles(k.ease), !on)) }
  if (!on) linkOther(out, i, side, delta)
  return out
}
