/// Ключевые кадры: чистые функции над клипом и его свойствами, без стора и рендера.
/// Шкала слоя — целые кадры: lf(t) = (t − start)·fps + animIn. Двигаешь клип — ключи едут с ним;
/// обрезка и разрезание только сдвигают окно видимых ключей, остальные лежат в запасе и участвуют в интерполяции.
import { applyBehaviors, behaviorSeed, hasBehaviors } from './behaviors'
import { LINEAR, evalEase, joinEase, splitEase } from './ease'
import { axisPath } from './propAxes'
import type { Clip, Color, Key, Prop, Value, Vec3 } from './types'

let keyCounter = 0
export const newKeyId = () => `q${Date.now().toString(36)}${(++keyCounter).toString(36)}`

/** Длина клипа в кадрах. */
export const clipFrames = (c: Clip, fps: number) => Math.max(1, Math.round(c.duration * fps))

/** Дробный кадр шкалы слоя в момент t. Время рендера чуть позже начала кадра: на самом кадре значение точное, а не «почти». */
export const lfAt = (c: Clip, t: number, fps: number) => {
  const x = (t - c.start) * fps + c.animIn
  const r = Math.round(x)
  return Math.abs(x - r) < 1e-3 ? r : x
}

/** Целый кадр шкалы слоя под плейхедом (кадр, который показывается в момент t). */
export const lfFrame = (c: Clip, t: number, fps: number) => Math.floor((t - c.start) * fps + 1e-3) + c.animIn

/** Окно видимых ключей: первый и последний кадры шкалы, которые показывает клип. */
export const keyWindow = (c: Clip, fps: number): [number, number] => [c.animIn, c.animIn + clipFrames(c, fps) - 1]

export const clampToWindow = (c: Clip, f: number, fps: number) => {
  const [a, b] = keyWindow(c, fps)
  return Math.min(b, Math.max(a, f))
}

/** Кадр шкалы под плейхедом, но не за пределами клипа: туда, где ключ был бы не виден, запись не идёт. */
export const editFrame = (c: Clip, t: number, fps: number) => clampToWindow(c, lfFrame(c, t, fps), fps)

/** Момент таймлайна, в который показывается кадр шкалы f. */
export const keyTime = (c: Clip, f: number, fps: number) => c.start + (f - c.animIn) / fps

/** Ключи свойства, которые видны в окне клипа. */
export function visibleKeys<V extends Value>(p: Prop<V>, c: Clip, fps: number): Key<V>[] {
  const [a, b] = keyWindow(c, fps)
  return p.keys.filter((k) => k.f >= a && k.f <= b)
}

function mix<V extends Value>(a: V, b: V, e: number): V {
  if (typeof a === 'number') return (a + ((b as number) - a) * e) as V
  const x = a as number[]
  const y = b as number[]
  return x.map((v, i) => v + (y[i] - v) * e) as V
}

// ---------------- траектория: пространственная интерполяция отдельно от временной ----------------

const nonZero = (v: Vec3 | undefined) => !!v && (v[0] !== 0 || v[1] !== 0 || v[2] !== 0)

/** Отрезок между ключами изогнут: нулевые ручки дают прямую. */
export const isCurved = (a: Key, b: Key) => nonZero(a.path?.out) || nonZero(b.path?.in)

/** Контрольные точки кривой отрезка. */
function pathPoints(a: Key, b: Key): [Vec3, Vec3, Vec3, Vec3] {
  const p0 = a.v as Vec3
  const p3 = b.v as Vec3
  const o = a.path?.out ?? [0, 0, 0]
  const i = b.path?.in ?? [0, 0, 0]
  return [p0, [p0[0] + o[0], p0[1] + o[1], p0[2] + o[2]], [p3[0] + i[0], p3[1] + i[1], p3[2] + i[2]], p3]
}

function bezierPoint(p: [Vec3, Vec3, Vec3, Vec3], u: number): Vec3 {
  const m = 1 - u
  const a = m * m * m
  const b = 3 * m * m * u
  const c = 3 * m * u * u
  const d = u * u * u
  return [a * p[0][0] + b * p[1][0] + c * p[2][0] + d * p[3][0], a * p[0][1] + b * p[1][1] + c * p[2][1] + d * p[3][1], a * p[0][2] + b * p[1][2] + c * p[2][2] + d * p[3][2]]
}

interface Arc {
  b: Key
  pts: [Vec3, Vec3, Vec3, Vec3]
  /** Накопленная длина кривой на равных шагах параметра */
  len: Float64Array
  total: number
}

const ARC_STEPS = 96
const arcs = new WeakMap<Key, Arc>()

/** Таблица длин отрезка. Ключи неизменяемы, поэтому запись живёт, пока жив сам ключ. */
function arcOf(a: Key, b: Key): Arc {
  const known = arcs.get(a)
  if (known?.b === b) return known
  const pts = pathPoints(a, b)
  const len = new Float64Array(ARC_STEPS + 1)
  let prev = pts[0]
  for (let i = 1; i <= ARC_STEPS; i++) {
    const q = bezierPoint(pts, i / ARC_STEPS)
    len[i] = len[i - 1] + Math.hypot(q[0] - prev[0], q[1] - prev[1], q[2] - prev[2])
    prev = q
  }
  const arc = { b, pts, len, total: len[ARC_STEPS] }
  arcs.set(a, arc)
  return arc
}

/** Параметр кривой, на котором пройдена доля пути e (0..1). */
function arcParam(arc: Arc, e: number) {
  const s = e * arc.total
  let lo = 0
  let hi = ARC_STEPS
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1
    if (arc.len[m] <= s) lo = m
    else hi = m
  }
  const d = arc.len[hi] - arc.len[lo]
  return (lo + (d > 0 ? (s - arc.len[lo]) / d : 0)) / ARC_STEPS
}

/** Единичное направление кривой на конце: туда идёт заход за край (Back, Elastic). */
function endDir(pts: [Vec3, Vec3, Vec3, Vec3], end: boolean): Vec3 {
  const order = end ? [[3, 2], [3, 1], [3, 0]] : [[1, 0], [2, 0], [3, 0]]
  for (const [x, y] of order) {
    const d: Vec3 = [pts[x][0] - pts[y][0], pts[x][1] - pts[y][1], pts[x][2] - pts[y][2]]
    const n = Math.hypot(d[0], d[1], d[2])
    if (n > 1e-9) return [d[0] / n, d[1] / n, d[2] / n]
  }
  return [0, 0, 0]
}

/** Точка на изогнутом отрезке: доля easing идёт по длине пути, поэтому скорость не зависит от формы ручек. */
function curvedAt(a: Key, b: Key, e: number): Vec3 {
  const arc = arcOf(a, b)
  if (e <= 0 || e >= 1) {
    const end = e >= 1
    const base = end ? arc.pts[3] : arc.pts[0]
    const d = endDir(arc.pts, end)
    const over = (end ? e - 1 : e) * arc.total
    return [base[0] + d[0] * over, base[1] + d[1] * over, base[2] + d[2] * over]
  }
  return bezierPoint(arc.pts, arcParam(arc, e))
}

/** Значение между двумя ключами при доле e: по прямой или по кривой траектории. */
export function keysMix<V extends Value>(a: Key<V>, b: Key<V>, e: number): V {
  if ((a.path || b.path) && isCurved(a as Key, b as Key)) return curvedAt(a as Key, b as Key, e) as V
  return mix(a.v, b.v, e)
}

/** Длина пути по отрезку; 0 — ключи совпали. */
export function segmentLength(a: Key, b: Key, dims: number) {
  if ((a.path || b.path) && isCurved(a, b)) return arcOf(a, b).total
  let s = 0
  for (let i = 0; i < dims; i++) s += ((b.v as number[])[i] - (a.v as number[])[i]) ** 2
  return Math.sqrt(s)
}

/**
 * Новый ключ на изогнутом отрезке: кривая делится в той же точке, форма пути не меняется.
 * Возвращает ручки левого ключа, нового и правого.
 */
function splitPath(a: Key, b: Key, e: number): { aOut: Vec3; mid: { in: Vec3; out: Vec3 }; bIn: Vec3 } {
  const arc = arcOf(a, b)
  const u = arcParam(arc, Math.min(1, Math.max(0, e)))
  const lerp = (x: Vec3, y: Vec3): Vec3 => [x[0] + (y[0] - x[0]) * u, x[1] + (y[1] - x[1]) * u, x[2] + (y[2] - x[2]) * u]
  const sub = (x: Vec3, y: Vec3): Vec3 => [x[0] - y[0], x[1] - y[1], x[2] - y[2]]
  const [p0, p1, p2, p3] = arc.pts
  const q0 = lerp(p0, p1)
  const q1 = lerp(p1, p2)
  const q2 = lerp(p2, p3)
  const r0 = lerp(q0, q1)
  const r1 = lerp(q1, q2)
  const m = lerp(r0, r1)
  return { aOut: sub(q0, p0), mid: { in: sub(r0, m), out: sub(r1, m) }, bIn: sub(q2, p3) }
}

/** Значение на дробном кадре шкалы. */
export function evalProp<V extends Value>(p: Prop<V>, lf: number): V {
  const k = p.keys
  const n = k.length
  if (!n) return p.v
  if (lf <= k[0].f) return k[0].v
  if (lf >= k[n - 1].f) return k[n - 1].v
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1
    if (k[m].f <= lf) lo = m
    else hi = m
  }
  const a = k[lo]
  const b = k[hi]
  if (a.ease.kind === 'hold') return a.v
  return keysMix(a, b, evalEase(a.ease, (lf - a.f) / (b.f - a.f)))
}

/** Значение свойства клипа в момент t. Свойства нет — значение по умолчанию fallback. */
export function valueAt<V extends Value>(c: Clip, path: string, t: number, fps: number, fallback?: V): V {
  const p = c.props[path] as Prop<V> | undefined
  if (!p) return fallback as V
  if (p.split && Array.isArray(p.v)) return p.v.map((v, i) => valueAt(c, axisPath(path, i), t, fps, v)) as V
  if (!p.keys.length && !hasBehaviors(p)) return p.v
  const f = lfAt(c, t, fps)
  const base = evalProp(p, f)
  return (hasBehaviors(p) ? applyBehaviors(c, path, f, fps, base) : base) as V
}

export const numAt = (c: Clip, path: string, t: number, fps: number, fallback = 0) => valueAt<number>(c, path, t, fps, fallback)
export const vecAt = (c: Clip, path: string, t: number, fps: number) => valueAt<Vec3>(c, path, t, fps, [0, 0, 0])
/** Цвет в момент t. Кривая с заходом за край (Back, Elastic) не выводит его за пределы 0..1. */
export const colorAt = (c: Clip, path: string, t: number, fps: number) => valueAt<Color>(c, path, t, fps, [0, 0, 0, 1]).map((v) => Math.min(1, Math.max(0, v))) as Color

// ---------------- запись ----------------

export const withProp = <C extends Clip>(c: C, path: string, p: Prop): C => ({ ...c, props: { ...c.props, [path]: p } })

/** База для записи и полей ввода, без наложенных поведений. */
export function baseAt(c: Clip, path: string, f: number): Value {
  const p = c.props[path]
  return p.split && Array.isArray(p.v)
    ? p.v.map((v, i) => c.props[axisPath(path, i)] ? baseAt(c, axisPath(path, i), f) : v) as Value
    : evalProp(p, f)
}

/**
 * Поставить ключ на кадр или заменить значение существующего (интерполяция и ручки остаются).
 * Новый ключ на кривой делит её: с тем же значением анимация не меняется.
 */
export function putKey(p: Prop, f: number, v: Value): Prop {
  const i = p.keys.findIndex((k) => k.f === f)
  const keys = [...p.keys]
  if (i >= 0) {
    keys[i] = { ...keys[i], v }
    return { ...p, keys }
  }
  const after = keys.findIndex((k) => k.f > f)
  if (after > 0) {
    const a = keys[after - 1]
    const b = keys[after]
    const q = (f - a.f) / (b.f - a.f)
    const { left, right } = splitEase(a.ease, q)
    const key: Key = { id: newKeyId(), f, v, ease: right }
    if (a.ease.kind !== 'hold' && isCurved(a, b)) {
      const s = splitPath(a, b, evalEase(a.ease, q))
      keys[after - 1] = { ...a, ease: left, path: { in: a.path?.in ?? [0, 0, 0], out: s.aOut } }
      keys[after] = { ...b, path: { in: s.bIn, out: b.path?.out ?? [0, 0, 0] } }
      key.path = s.mid
    } else keys[after - 1] = { ...a, ease: left }
    keys.splice(after, 0, key)
  } else if (after === 0) keys.unshift({ id: newKeyId(), f, v, ease: LINEAR })
  else keys.push({ id: newKeyId(), f, v, ease: LINEAR })
  return { ...p, keys }
}

/**
 * Единственная точка записи значения: свойство анимировано — ставит или заменяет ключ на кадре, иначе меняет v.
 */
export function setPropValue<C extends Clip>(c: C, path: string, value: Value, t: number, fps: number): C {
  const p = c.props[path]
  if (!p) return c
  if (p.split && Array.isArray(value)) {
    const own = baseAt(c, path, editFrame(c, t, fps)) as number[]
    return value.reduce((out, v, i) => v === own[i] ? out : setPropValue(out, axisPath(path, i), v, t, fps), c)
  }
  if (!p.keys.length) return withProp(c, path, { ...p, v: value })
  return withProp(c, path, putKey(p, editFrame(c, t, fps), value))
}

/** Секундомер: включить — ключ на кадре плейхеда; выключить — ключи удаляются, остаётся текущее значение. */
export function toggleStopwatch<C extends Clip>(c: C, path: string, t: number, fps: number): C {
  const p = c.props[path]
  if (!p || p.split) return c
  const f = editFrame(c, t, fps)
  const v = evalProp(p, f)
  if (p.keys.length) return withProp(c, path, { ...p, v, keys: [] })
  return withProp(c, path, { ...p, v, keys: [{ id: newKeyId(), f, v, ease: LINEAR }] })
}

/** Убрать ключи. Отрезок вокруг убранного срастается: ручка входа следующего ключа остаётся его ручкой. */
export function dropKeys(keys: Key[], gone: (k: Key) => boolean): Key[] {
  const out: Key[] = []
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]
    if (!gone(k)) {
      out.push(k)
      continue
    }
    const last = out[out.length - 1]
    if (last && i + 1 < keys.length) out[out.length - 1] = { ...last, ease: joinEase(last.ease, k.ease) }
  }
  return out
}

/** ◆: поставить ключ на кадре плейхеда или убрать его. Последний убранный ключ выключает анимацию. */
export function toggleKeyAt<C extends Clip>(c: C, path: string, t: number, fps: number): C {
  const p = c.props[path]
  if (!p || p.split) return c
  const f = editFrame(c, t, fps)
  const v = evalProp(p, f)
  const has = p.keys.some((k) => k.f === f)
  if (!has) return withProp(c, path, putKey(p, f, v))
  const keys = dropKeys(p.keys, (k) => k.f === f)
  return withProp(c, path, { ...p, v: keys.length ? p.v : v, keys })
}

/** Сдвинуть шкалу свойства на delta кадров (новые значения времени, значения те же). */
export const shiftProp = (p: Prop, delta: number): Prop => (delta ? { ...p, keys: p.keys.map((k) => ({ ...k, f: k.f + delta })) } : p)

/** Новые id у всех ключей: копия и правая часть разреза выделяются отдельно от оригинала. */
export function withFreshKeys<C extends Clip>(c: C, freshBehaviorSeeds = false): C {
  const remap = new Map<string, string>()
  for (const p of Object.values(c.props)) for (const b of p.behaviors ?? []) remap.set(b.id, newKeyId())
  const props: Clip['props'] = {}
  for (const [path, p] of Object.entries(c.props)) {
    const renamed = path.replace(/^(bh:[^:]+:)([^.]+)(\.)/, (_, prefix, id, dot) => prefix + (remap.get(id) ?? id) + dot)
    props[renamed] = { ...p, keys: p.keys.map((k) => ({ ...k, id: newKeyId() })),
      ...(p.behaviors ? { behaviors: p.behaviors.map((b) => ({ ...b, id: remap.get(b.id)!, seed: freshBehaviorSeeds ? behaviorSeed(remap.get(b.id)!) : b.seed })) } : {}) }
  }
  return { ...c, props }
}

/**
 * Склейка: ключи левой с f < кадра стыка плюс ключи правой с f ≥ кадра стыка, в шкале левой.
 * Если у одной части свойство не анимировано, её значение фиксируется ключом у стыка, чтобы кадры части не поменялись.
 */
export function joinProps(a: Clip, b: Clip, fps: number): Clip['props'] {
  const seam = a.animIn + clipFrames(a, fps)
  const delta = seam - b.animIn
  const remap = new Map<string, string>()
  for (const path in a.props) for (const [i, behavior] of (a.props[path].behaviors ?? []).entries()) {
    const right = b.props[path]?.behaviors?.[i]
    if (right?.type === behavior.type) remap.set(right.id, behavior.id)
  }
  const rightProps = Object.fromEntries(Object.entries(b.props).map(([path, p]) => [path.replace(/^(bh:[^:]+:)([^.]+)(\.)/, (_, prefix, id, dot) => prefix + (remap.get(id) ?? id) + dot), p]))
  const props: Clip['props'] = {}
  for (const path in a.props) {
    const pa = a.props[path]
    const pb = rightProps[path]
    if (!pb || (!pa.keys.length && !pb.keys.length)) {
      props[path] = pa
      continue
    }
    const left = pa.keys.filter((k) => k.f < seam)
    const right = pb.keys.map((k) => ({ ...k, f: k.f + delta })).filter((k) => k.f >= seam)
    if (!pa.keys.length) left.push({ id: newKeyId(), f: seam - 1, v: pa.v, ease: LINEAR })
    if (!pb.keys.length) right.unshift({ id: newKeyId(), f: seam, v: pb.v, ease: LINEAR })
    props[path] = { ...pa, v: pa.v, keys: [...left, ...right] }
  }
  return props
}

// ---------------- время ключей: перетаскивание, растягивание ----------------

/**
 * Ключи в k раз реже: шкала растягивается от начала клипа zero, которое становится кадром zero2. Ключи, видные в клипе,
 * не уходят за последний кадр last2. Попавшие на один кадр расступаются: ни один не пропадает.
 */
export function scaleKeys(p: Prop, k: number, zero: number, zero2: number, last = Infinity, last2 = Infinity): Prop {
  if (!p.keys.length) return p
  const f = p.keys.map((x) => zero2 + Math.round((x.f - zero) * k))
  for (let i = 1; i < f.length; i++) f[i] = Math.max(f[i], f[i - 1] + 1)
  let cap = last2
  for (let i = p.keys.findLastIndex((x) => x.f <= last); i >= 0; i--) {
    f[i] = Math.min(f[i], cap)
    cap = f[i] - 1
  }
  return { ...p, keys: p.keys.map((x, i) => ({ ...x, f: f[i] })) }
}

/** Применить новые кадры к ключам ids. Наехавшие на чужой ключ заменяют его: двигаемый побеждает. */
export function retimeKeys<C extends Clip>(c: C, ids: ReadonlySet<string>, to: (f: number) => number): C {
  let props: Clip['props'] | null = null
  for (const path in c.props) {
    const p = c.props[path]
    if (!p.keys.some((k) => ids.has(k.id))) continue
    const moved = new Map<number, Key>()
    const rest: Key[] = []
    for (const k of p.keys) {
      if (ids.has(k.id)) {
        const f = to(k.f)
        moved.set(f, { ...k, f })
      } else rest.push(k)
    }
    const keys = [...rest.filter((k) => !moved.has(k.f)), ...moved.values()]
    keys.sort((x, y) => x.f - y.f)
    props ??= { ...c.props }
    props[path] = { ...p, keys }
  }
  return props ? { ...c, props } : c
}

/** Убрать ключи ids. Если у свойства не осталось ключей, оно замирает на значении в момент t. */
export function removeKeys<C extends Clip>(c: C, ids: ReadonlySet<string>, t: number, fps: number): C {
  let props: Clip['props'] | null = null
  for (const path in c.props) {
    const p = c.props[path]
    if (!p.keys.some((k) => ids.has(k.id))) continue
    const keys = dropKeys(p.keys, (k) => ids.has(k.id))
    props ??= { ...c.props }
    props[path] = { ...p, v: keys.length ? p.v : evalProp(p, editFrame(c, t, fps)), keys }
  }
  return props ? { ...c, props } : c
}
