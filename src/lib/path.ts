/// Опорная точка и траектория на холсте: чистые функции. Всё считается в мировых координатах на своём времени,
/// правка переводится в координаты родителя на времени ключа: внутри группы точки там, где объект виден.
import { evalProp, keyTime, keyWindow, setPropValue, vecAt, withProp } from './anim'
import { keyShape, type KeyShape } from './ease'
import { toScreen, type CamPose } from './space'
import { IDENT4, applyDir, applyMat4, evalTransform, invMat4, localMat4, parentMat4, type Mat4 } from './transform'
import { effectiveWindow, isSpatial } from './tree'
import type { Clip, Key, Prop, Vec3 } from './types'

export type PathSide = 'in' | 'out'

export interface PathKeyPoint {
  clipId: string
  key: Key
  i: number
  x: number
  y: number
  shape: KeyShape
  selected: boolean
}

export interface PathHandle {
  clipId: string
  i: number
  side: PathSide
  x: number
  y: number
  /** Сам ключ: начало линии ручки */
  ox: number
  oy: number
  /** Ручки ещё нет: она показана там, где не меняет прямую. Потянули — появилась */
  ghost: boolean
}

export interface PathGeometry {
  clip: Clip
  /** Линия пути; разрывы — на ключах удержания */
  line: [number, number][][]
  /** Точка на каждом кадре: по их плотности видна скорость */
  dots: { f: number; x: number; y: number }[]
  keys: PathKeyPoint[]
  handles: PathHandle[]
}

/** Больше точек ни к чему: они сливаются, а строка пути растёт */
const MAX_DOTS = 4000
/** Шаг линии между кадрами, пиксели проекта, и наибольшее дробление кадра */
const LINE_STEP = 16
const LINE_SUB = 8

const isZero = (v: Vec3 | undefined) => !v || (v[0] === 0 && v[1] === 0 && v[2] === 0)
/** Анимирована ли позиция настолько, чтобы был путь. */
export const hasPath = (c: Clip) => (c.props.position?.keys.length ?? 0) >= 2

/** Показать ли ручки этой стороны: отрезок с удержанием пути не имеет. */
function sideOpen(keys: Key[], i: number, side: PathSide) {
  if (side === 'out') return i + 1 < keys.length && keys[i].ease.kind !== 'hold'
  return i > 0 && keys[i - 1].ease.kind !== 'hold'
}

/** Ручка, которая не меняет прямую: на треть пути до соседа. */
function ghostOf(keys: Key[], i: number, side: PathSide): Vec3 {
  const k = keys[i].v as Vec3
  const n = keys[side === 'out' ? i + 1 : i - 1].v as Vec3
  return [(n[0] - k[0]) / 3, (n[1] - k[1]) / 3, (n[2] - k[2]) / 3]
}

/** Как показывать точки на холсте. Плоский слой — прямо в пикселях проекта, слой в пространстве — через вид. */
export interface PathView {
  pose: CamPose
  project: { width: number; height: number }
  /** Показаны плоские слои: вид «Кадр» */
  flat: boolean
  /** Камера, через которую смотрим: её путь из неё самой не виден */
  through?: string
}

export function buildPath(clips: Clip[], c: Clip, fps: number, sel: ReadonlySet<string>, view?: PathView): PathGeometry | null {
  const p = c.props.position as Prop<Vec3> | undefined
  if (!p || p.keys.length < 2 || c.id === view?.through) return null
  const spatial = isSpatial(clips, c)
  if (!spatial && view && !view.flat) return null
  const keys = p.keys as Key<Vec3>[]
  const pw = (f: number): Mat4 => (c.parent ? parentMat4(clips, c, keyTime(c, f, fps), fps) : IDENT4)
  // У плоского слоя глубины нет: Z хранится, но не участвует
  const z = (v: Vec3) => (c.is3D ? v[2] : 0)
  const shown = (w: Vec3): [number, number] => {
    if (!spatial || !view) return [w[0], w[1]]
    const q = toScreen(view.pose, w, view.project)
    return [q.x, q.y]
  }
  const world = (f: number, v: Vec3) => shown(applyMat4(pw(f), v[0], v[1], z(v)))
  const [wa, wb] = keyWindow(c, fps)
  // Вне окон групп объект не виден
  const [ta, tb] = effectiveWindow(clips, c)
  const fa = Math.max(wa, Math.round((ta - c.start) * fps) + c.animIn)
  const fb = Math.min(wb, Math.round((tb - c.start) * fps) + c.animIn - 1)
  const breaks = new Set<number>()
  for (let i = 0; i + 1 < keys.length; i++) if (keys[i].ease.kind === 'hold') breaks.add(keys[i + 1].f)
  const stride = Math.max(1, Math.ceil((fb - fa + 1) / MAX_DOTS))
  const dots: PathGeometry['dots'] = []
  const line: PathGeometry['line'] = []
  let run: [number, number][] = []
  for (let f = fa; f <= fb; f += stride) {
    const q = world(f, evalProp(p, f))
    dots.push({ f, x: q[0], y: q[1] })
    run.push(q)
    const next = Math.min(fb, f + stride)
    if (next === f) continue
    if (breaks.has(next)) {
      line.push(run)
      run = []
      continue
    }
    const qn = world(next, evalProp(p, next))
    const n = Math.min(LINE_SUB, Math.ceil(Math.hypot(qn[0] - q[0], qn[1] - q[1]) / LINE_STEP))
    for (let j = 1; j < n; j++) {
      const g = f + ((next - f) * j) / n
      run.push(world(g, evalProp(p, g)))
    }
  }
  if (run.length) line.push(run)
  const points: PathKeyPoint[] = []
  const handles: PathHandle[] = []
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i]
    if (k.f < fa || k.f > fb) continue
    const m = pw(k.f)
    const [ox, oy] = shown(applyMat4(m, k.v[0], k.v[1], z(k.v)))
    const selected = sel.has(k.id)
    points.push({ clipId: c.id, key: k, i, x: ox, y: oy, shape: keyShape(k.ease, keys[i - 1]?.ease, i + 1 < keys.length), selected })
    for (const side of ['in', 'out'] as const) {
      if (!sideOpen(keys, i, side)) continue
      const real = k.path?.[side]
      const ghost = isZero(real)
      // Ручек ещё нет — видны только у выделенного ключа, чтобы не загромождать путь
      if (ghost && !selected) continue
      const rel = ghost ? ghostOf(keys, i, side) : real!
      const [x, y] = shown(applyMat4(m, k.v[0] + rel[0], k.v[1] + rel[1], z(k.v) + (c.is3D ? rel[2] : 0)))
      handles.push({ clipId: c.id, i, side, x, y, ox, oy, ghost })
    }
  }
  return { clip: c, line, dots, keys: points, handles }
}

/** Кадр траектории рядом с точкой: для ⌘ + клик по пути. */
export function nearestPathFrame(paths: PathGeometry[], x: number, y: number, radius: number) {
  let best: { clipId: string; f: number } | null = null
  let bd = radius * radius
  for (const g of paths) {
    for (const d of g.dots) {
      const dist = (d.x - x) ** 2 + (d.y - y) ** 2
      if (dist < bd) {
        bd = dist
        best = { clipId: g.clip.id, f: d.f }
      }
    }
  }
  return best
}

// ---------------- правка ----------------

/**
 * Сдвинуть выделенные ключи пути: move даёт новое мировое положение точки, каждый ключ пересчитывается
 * в координаты родителя на своём времени.
 */
export function shiftPathKeys(base: Clip[], ids: ReadonlySet<string>, move: (w: Vec3) => Vec3, fps: number): Clip[] {
  return base.map((c) => {
    const p = c.props.position as Prop<Vec3> | undefined
    if (!p || !p.keys.some((k) => ids.has(k.id))) return c
    const keys = (p.keys as Key<Vec3>[]).map((k) => {
      if (!ids.has(k.id)) return k
      const m = parentMat4(base, c, keyTime(c, k.f, fps), fps)
      const inv = invMat4(m)
      if (!inv) return k
      const w = move(applyMat4(m, k.v[0], k.v[1], c.is3D ? k.v[2] : 0))
      const l = applyMat4(inv, w[0], w[1], w[2])
      return { ...k, v: [l[0], l[1], c.is3D ? l[2] : k.v[2]] as Vec3 }
    })
    return withProp(c, 'position', { ...p, keys })
  })
}

/** Ручки ключа связаны: лежат на одной прямой в разные стороны или одной из них ещё нет. */
export function handlesLinked(keys: Key[], i: number) {
  if (!sideOpen(keys, i, 'in') || !sideOpen(keys, i, 'out')) return false
  const a = keys[i].path?.in
  const b = keys[i].path?.out
  if (isZero(a) || isZero(b)) return true
  const cx = a![1] * b![2] - a![2] * b![1]
  const cy = a![2] * b![0] - a![0] * b![2]
  const cz = a![0] * b![1] - a![1] * b![0]
  const dot = a![0] * b![0] + a![1] * b![1] + a![2] * b![2]
  return dot < 0 && Math.hypot(cx, cy, cz) <= 1e-3 * Math.abs(dot)
}

/** Мировое положение ручки: от него начинается перетаскивание. */
export function handleWorld(clips: Clip[], c: Clip, i: number, side: PathSide, fps: number): Vec3 {
  const p = c.props.position as Prop<Vec3>
  const k = p.keys[i] as Key<Vec3>
  const real = k.path?.[side]
  const rel = isZero(real) ? ghostOf(p.keys, i, side) : real!
  const m = parentMat4(clips, c, keyTime(c, k.f, fps), fps)
  return applyMat4(m, k.v[0] + rel[0], k.v[1] + rel[1], (c.is3D ? k.v[2] + rel[2] : 0))
}

/** Новое мировое положение ручки. linked — вторая ручка становится напротив, её длина не меняется. */
export function movePathHandle(base: Clip[], clipId: string, i: number, side: PathSide, w: Vec3, linked: boolean, fps: number): Clip[] {
  return base.map((c) => {
    if (c.id !== clipId) return c
    const p = c.props.position as Prop<Vec3>
    const k = p.keys[i] as Key<Vec3>
    const inv = invMat4(parentMat4(base, c, keyTime(c, k.f, fps), fps))
    if (!inv) return c
    const l = applyMat4(inv, w[0], w[1], w[2])
    const cur = k.path ?? { in: [0, 0, 0] as Vec3, out: [0, 0, 0] as Vec3 }
    const rel: Vec3 = [l[0] - k.v[0], l[1] - k.v[1], c.is3D ? l[2] - k.v[2] : cur[side][2]]
    const next = { ...cur, [side]: rel }
    if (linked) {
      const other: PathSide = side === 'in' ? 'out' : 'in'
      const was = isZero(cur[other]) ? ghostOf(p.keys, i, other) : cur[other]
      const dims = c.is3D ? 3 : 2
      const len = Math.hypot(was[0], was[1], dims === 3 ? was[2] : 0)
      const n = Math.hypot(rel[0], rel[1], dims === 3 ? rel[2] : 0)
      if (n > 1e-6) next[other] = [(-rel[0] / n) * len, (-rel[1] / n) * len, dims === 3 ? (-rel[2] / n) * len : cur[other][2]]
    }
    const keys = [...p.keys]
    keys[i] = { ...k, path: next }
    return withProp(c, 'position', { ...p, keys })
  })
}

/**
 * Опорная точка на новом месте (координаты слоя, от центра). С компенсацией слой остаётся на месте: M = T(p)·R·S·T(−a).
 * Без ключей у опорной точки сдвиг одинаков на всё время: позиция едет вся, вместе с ключами, и вся анимация пути сохраняется.
 * С ключами у опорной точки меняется только этот кадр: опорная точка и позиция пишутся как обычные значения.
 */
export function moveAnchor<C extends Clip>(base: C, ax: number, ay: number, t: number, fps: number, compensate: boolean): C {
  const a0 = vecAt(base, 'anchor', t, fps)
  let out = setPropValue(base, 'anchor', [ax, ay, a0[2]], t, fps)
  if (!compensate) return out
  const d = applyDir(localMat4(base.is3D, evalTransform(base, t, fps)), ax - a0[0], ay - a0[1], 0)
  const pos = base.props.position as Prop<Vec3>
  if (base.props.anchor.keys.length) {
    const p0 = vecAt(base, 'position', t, fps)
    return setPropValue(out, 'position', [p0[0] + d[0], p0[1] + d[1], p0[2] + d[2]], t, fps)
  }
  const shift = (v: Vec3): Vec3 => [v[0] + d[0], v[1] + d[1], v[2] + d[2]]
  out = withProp(out, 'position', { v: shift(pos.v), keys: (pos.keys as Key<Vec3>[]).map((k) => ({ ...k, v: shift(k.v) })) })
  return out
}
