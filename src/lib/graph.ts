/// Редактор кривых, модель без React: какие свойства и кривые показаны, шкалы значений, точки ключей и ручек.
/// Графики значения и скорости строятся по тем же ключам, правка идёт через lib/curves.ts.
import { clipFrames, evalProp, isCurved, keyTime, keysMix, keyWindow, valueAt } from './anim'
import { hasBehaviors } from './behaviors'
import { deltaOf, dimsOf, type HandleSide } from './curves'
import { asHandles, easeSlope, evalEase, keyShape, type KeyShape } from './ease'
import { animatedPaths, graphFocusOf } from './keys'
import { displayOf, formatNumber, propDef, propTitle, speedUnit, type PropDef, vecAxes } from './props'
import { effectiveHidden, effectiveLocked, withDescendants } from './tree'
import type { GraphMode } from '../store/editor'
import type { Asset, Clip, Key, Value } from './types'

export type { GraphMode }

export interface GraphProp {
  /** `clipId:path` */
  id: string
  clip: Clip
  path: string
  def: PropDef
  /** Подпись свойства; у нескольких объектов — с именем объекта */
  label: string
}

export interface GraphCurve {
  id: string
  prop: GraphProp
  /** Координаты значения: у числа пусто, у связанного масштаба сразу несколько */
  comps: number[]
  /** Буква координаты в легенде */
  axis: string
  color: string
}

export interface GraphData {
  /** Все анимированные свойства выделенных объектов: легенда */
  props: GraphProp[]
  /** Кривые показанных свойств */
  curves: GraphCurve[]
  /** Что показано: id свойств */
  shown: ReadonlySet<string>
}

/** Цвета координат X Y Z, R G B: как оси в пространстве */
const AXIS = ['#ff6b6b', '#5fd97a', '#5aa2ff', '#c9c9d6']
const PALETTE = ['#ffb454', '#4fd6e6', '#e58bff', '#f4e05c', '#ff8ac4', '#7ee8c7', '#a5a8ff', '#ffa07a', '#b7e05c', '#7cc4ff']

interface GraphInput {
  clips: Clip[]
  assets: Record<string, Asset>
  selection: string[]
  graphFocus: { selection: string[]; items: string[] } | null
  graphMode: GraphMode
  project: { fps: number }
}

const compOf = (v: Value, comps: number[]) => (typeof v === 'number' ? v : v[comps[0]])

/** Значение координаты кривой. */
export const curveValue = compOf

function curvesOfProp(prop: GraphProp, mode: GraphMode, next: () => string, axisFree: { on: boolean }): GraphCurve[] {
  const { clip, path, def } = prop
  const p = clip.props[path]
  const mk = (comps: number[], axis: string, color: string): GraphCurve => ({ id: `${prop.id}:${comps.join('')}`, prop, comps, axis, color })
  if (typeof p.v === 'number') return [mk([], '', next())]
  const dims = dimsOf(clip, path)
  const letters = def.type === 'color' ? 'RGBA' : (def.letters ?? 'XYZ')
  let comps = def.type === 'vec3' ? vecAxes(def) : Array.from({ length: dims }, (_, i) => i)
  // Числа, которые не меняются, график только загромождают: у позиции это обычно глубина, у поворота — оси X и Y
  if (def.type === 'vec3' && path !== 'scale' && !hasBehaviors(p)) {
    const moving = comps.filter((i) => p.keys.some((k) => (k.v as number[])[i] !== (p.keys[0].v as number[])[i]))
    if (moving.length) comps = moving
  }
  // Прозрачность цвета — только если меняется
  if (def.type === 'color' && p.keys.every((k) => (k.v as number[])[3] === (p.keys[0].v as number[])[3])) comps = comps.slice(0, 3)
  const merged = path === 'scale' && !hasBehaviors(p) && p.keys.every((k) => comps.every((i) => (k.v as number[])[i] === (k.v as number[])[0]))
  if (mode === 'speed' || merged) {
    const useAxis = axisFree.on && !merged
    if (useAxis) axisFree.on = false
    return [mk(merged ? comps : [0], '', useAxis ? AXIS[0] : next())]
  }
  const useAxis = def.type === 'color' || axisFree.on
  if (useAxis && def.type !== 'color') axisFree.on = false
  return comps.map((i) => mk([i], letters[i], useAxis ? AXIS[i] : next()))
}

let memoIn: unknown[] = []
let memoOut: GraphData | null = null

export function graphData(s: GraphInput): GraphData {
  const input = [s.clips, s.assets, s.selection, s.graphFocus, s.graphMode, s.project.fps]
  if (memoOut && input.every((x, i) => x === memoIn[i])) return memoOut
  const fps = s.project.fps || 30
  const selected = s.selection.map((id) => s.clips.find((c) => c.id === id)).filter((c): c is Clip => !!c)
  const list = [...new Set(selected.flatMap((c) => withDescendants(s.clips, c)))]
  const many = list.length > 1
  const props: GraphProp[] = []
  for (const c of list) {
    for (const path of animatedPaths(c, s.assets, fps)) {
      const def = propDef(path, c.kind)
      // Контур маски — не число: кривой у него нет
      if (!def || def.type === 'path') continue
      props.push({ id: `${c.id}:${path}`, clip: c, path, def, label: many ? `${c.name} · ${propTitle(def)}` : propTitle(def) })
    }
  }
  const focus = graphFocusOf(s)
  const focused = focus ? props.filter((p) => focus.includes(p.id)) : []
  const list2 = focused.length ? focused : props
  const shown = new Set(list2.map((p) => p.id))
  let n = 0
  const next = () => PALETTE[n++ % PALETTE.length]
  const axisFree = { on: true }
  const curves = list2.flatMap((p) => curvesOfProp(p, s.graphMode, next, axisFree))
  memoIn = input
  memoOut = { props, curves, shown }
  return memoOut
}

/** Цвет свойства в графике: метка на строке свойства. Не показано — null. */
export function graphPropColor(d: GraphData, clipId: string, path: string) {
  return d.curves.find((c) => c.prop.clip.id === clipId && c.prop.path === path)?.color ?? null
}

// ---------------- шкалы ----------------

export interface GraphScale {
  lo: number
  hi: number
  mul: number
  unit: string
  digits: number
}

export interface GraphScales {
  byProp: Map<string, GraphScale>
  /** Единицы у всех одинаковые: шкала общая, с подписями */
  shared: GraphScale | null
}

/** Разумный предел наклона при расчёте шкалы: ручка с почти нулевым влиянием не сжимает весь график. */
const SLOPE_FIT = 30

function curveExtent(curve: GraphCurve, mode: GraphMode, fps: number): [number, number] {
  const { clip, path } = curve.prop
  const p = clip.props[path]
  const keys = p.keys
  const [wa, wb] = keyWindow(clip, fps)
  let lo = Infinity
  let hi = -Infinity
  const add = (v: number) => {
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  if (mode === 'value') {
    add(compOf(evalProp(p, wa), curve.comps))
    add(compOf(evalProp(p, wb), curve.comps))
    for (let i = 0; i + 1 < keys.length; i++) {
      const a = keys[i]
      const b = keys[i + 1]
      if (b.f < wa || a.f > wb) continue
      const va = compOf(a.v, curve.comps)
      const vb = compOf(b.v, curve.comps)
      const d = vb - va
      if (a.f >= wa) add(va)
      if (b.f <= wb) add(vb)
      const e = a.ease
      const curved = isCurved(a, b)
      if (e.kind === 'hold' || (e.kind === 'linear' && !curved)) continue
      const n = e.kind === 'finish' ? 240 : e.kind === 'fn' ? 64 : 24
      for (let j = 1; j < n; j++) {
        const q = j / n
        const f = a.f + q * (b.f - a.f)
        if (f >= wa && f <= wb) add(compOf(keysMix(a, b, evalEase(e, q)), curve.comps))
      }
      if (e.kind === 'bezier') {
        if (a.f >= wa) add(va + d * e.y1)
        if (b.f <= wb) add(va + d * e.y2)
      }
    }
  } else {
    add(0)
    const delta = deltaOf(clip, path)
    for (let i = 0; i + 1 < keys.length; i++) {
      const a = keys[i]
      const b = keys[i + 1]
      if (b.f < wa || a.f > wb || a.ease.kind === 'hold') continue
      const avg = delta(a, b) / ((b.f - a.f) / fps)
      const n = a.ease.kind === 'linear' ? 1 : a.ease.kind === 'finish' ? 240 : a.ease.kind === 'fn' ? 96 : 24
      for (let j = 0; j <= n; j++) {
        const q = j / n
        add(avg * Math.max(-SLOPE_FIT, Math.min(SLOPE_FIT, easeSlope(a.ease, q))))
      }
    }
  }
  if (hasBehaviors(p)) {
    const n = Math.min(1200, Math.max(1, (wb - wa) * 2))
    for (let i = 0; i <= n; i++) add(curveAt(curve, wa + (wb - wa) * i / n, mode, fps))
  }
  return [lo, hi]
}

const signature = (d: PropDef, mode: GraphMode) => {
  const o = displayOf(d)
  return `${o.mul}|${mode === 'speed' ? speedUnit(d) : o.unit}`
}

/** Шкала с полями. Постоянная кривая получает поле от своего значения. */
function makeScale(lo: number, hi: number, d: PropDef, mode: GraphMode): GraphScale {
  const o = displayOf(d)
  const span = hi - lo
  const pad = span > 1e-9 ? span * 0.1 : Math.abs(lo) > 1e-6 ? Math.abs(lo) * 0.25 : 1
  return { lo: lo - pad, hi: hi + pad, mul: o.mul, unit: mode === 'speed' ? speedUnit(d) : o.unit, digits: o.digits }
}

export function buildScales(curves: GraphCurve[], mode: GraphMode, fps: number): GraphScales {
  const byProp = new Map<string, GraphScale>()
  if (!curves.length) return { byProp, shared: null }
  const ext = curves.map((c) => ({ c, e: curveExtent(c, mode, fps) }))
  const moving = (e: [number, number]) => e[1] - e[0] > 1e-9
  // Постоянная координата не сжимает шкалу остальных: например, позиция Y, когда меняется только X
  const fit = (items: typeof ext) => {
    const useful = items.some((x) => moving(x.e)) ? items.filter((x) => moving(x.e)) : items
    return [Math.min(...useful.map((x) => x.e[0])), Math.max(...useful.map((x) => x.e[1]))] as [number, number]
  }
  const sameUnits = new Set(curves.map((c) => signature(c.prop.def, mode))).size === 1
  if (sameUnits) {
    const [lo, hi] = fit(ext)
    const shared = makeScale(lo, hi, curves[0].prop.def, mode)
    for (const c of curves) byProp.set(c.prop.id, shared)
    return { byProp, shared }
  }
  for (const c of curves) {
    if (byProp.has(c.prop.id)) continue
    const [lo, hi] = fit(ext.filter((x) => x.c.prop.id === c.prop.id))
    byProp.set(c.prop.id, makeScale(lo, hi, c.prop.def, mode))
  }
  return { byProp, shared: null }
}

// ---------------- экран ----------------

export interface GraphView {
  /** x времени 0 */
  x0: number
  pps: number
  W: number
  H: number
  /** Поля по вертикали: сверху легенда */
  top: number
  bottom: number
  /** Ручной масштаб и сдвиг поверх шкалы */
  zoom: number
  pan: number
}

export function yOf(sc: GraphScale, v: number, view: GraphView) {
  const n = (v - sc.lo) / (sc.hi - sc.lo)
  const m = (n - 0.5 - view.pan) * view.zoom + 0.5
  return view.top + (1 - m) * (view.H - view.top - view.bottom)
}

export function valueOfY(sc: GraphScale, y: number, view: GraphView) {
  const m = 1 - (y - view.top) / (view.H - view.top - view.bottom)
  const n = (m - 0.5) / view.zoom + 0.5 + view.pan
  return sc.lo + n * (sc.hi - sc.lo)
}

export const xOfFrame = (c: Clip, f: number, fps: number, view: GraphView) => view.x0 + keyTime(c, f, fps) * view.pps

/** Кадр шкалы слоя под точкой x (дробный). */
export const frameOfX = (c: Clip, x: number, fps: number, view: GraphView) => ((x - view.x0) / view.pps - c.start) * fps + c.animIn

/** Окно клипа на экране. */
export function windowX(c: Clip, fps: number, view: GraphView): [number, number] {
  return [view.x0 + c.start * view.pps, view.x0 + (c.start + clipFrames(c, fps) / fps) * view.pps]
}

/** Скорости на сторонах ключа, в единицах в секунду. */
export function keySpeeds(c: Clip, path: string, keys: Key[], i: number, fps: number) {
  const delta = deltaOf(c, path)
  const k = keys[i]
  const prev = keys[i - 1]
  const next = keys[i + 1]
  return {
    in: prev && prev.ease.kind !== 'hold' ? (delta(prev, k) / ((k.f - prev.f) / fps)) * easeSlope(prev.ease, 1) : 0,
    out: next && k.ease.kind !== 'hold' ? (delta(k, next) / ((next.f - k.f) / fps)) * easeSlope(k.ease, 0) : 0,
  }
}

/** Значение графика в кадре f шкалы слоя: значение или скорость. */
export function curveAt(curve: GraphCurve, f: number, mode: GraphMode, fps: number) {
  const { clip, path } = curve.prop
  const p = clip.props[path]
  if (hasBehaviors(p)) {
    const val = (g: number) => valueAt(clip, path, keyTime(clip, g, fps), fps)
    if (mode === 'value') return compOf(val(f), curve.comps)
    const a = val(f - 0.001), b = val(f + 0.001)
    if (typeof a === 'number') return ((b as number) - a) * fps / 0.002
    return Math.hypot(...a.map((n, i) => ((b as number[])[i] - n) * fps / 0.002))
  }
  if (mode === 'value') return compOf(evalProp(p, f), curve.comps)
  const keys = p.keys
  for (let i = 0; i + 1 < keys.length; i++) {
    const a = keys[i]
    const b = keys[i + 1]
    if (f < a.f || f >= b.f) continue
    if (a.ease.kind === 'hold') return 0
    const delta = deltaOf(clip, path)
    return (delta(a, b) / ((b.f - a.f) / fps)) * easeSlope(a.ease, (f - a.f) / (b.f - a.f))
  }
  return 0
}

export interface KeyPoint {
  curve: GraphCurve
  i: number
  key: Key
  x: number
  y: number
  shape: KeyShape
  selected: boolean
  locked: boolean
  dim: boolean
}

export interface HandlePoint {
  curve: GraphCurve
  i: number
  side: HandleSide
  x: number
  y: number
  /** Начало линии ручки: сам ключ */
  ox: number
  oy: number
}

export interface GraphScene {
  keys: KeyPoint[]
  handles: HandlePoint[]
}

export function buildScene(curves: GraphCurve[], scales: GraphScales, view: GraphView, mode: GraphMode, fps: number, sel: ReadonlySet<string>, clips: Clip[]): GraphScene {
  const keys: KeyPoint[] = []
  const handles: HandlePoint[] = []
  const M = 24
  for (const curve of curves) {
    const { clip, path, id } = curve.prop
    const sc = scales.byProp.get(id)
    if (!sc) continue
    const list = clip.props[path].keys
    const [wa, wb] = keyWindow(clip, fps)
    const locked = effectiveLocked(clips, clip)
    const dim = locked || effectiveHidden(clips, clip)
    const delta = deltaOf(clip, path)
    for (let i = 0; i < list.length; i++) {
      const k = list[i]
      if (k.f < wa || k.f > wb) continue
      const x = xOfFrame(clip, k.f, fps, view)
      const prev = list[i - 1]
      const next = list[i + 1]
      const speeds = mode === 'speed' ? keySpeeds(clip, path, list, i, fps) : null
      const yKey = speeds ? yOf(sc, next ? speeds.out : speeds.in, view) : yOf(sc, compOf(k.v, curve.comps), view)
      const selected = sel.has(k.id)
      if (x > -M && x < view.W + M) keys.push({ curve, i, key: k, x, y: yKey, shape: keyShape(k.ease, prev?.ease, !!next), selected, locked, dim })
      if (!selected || locked) continue
      if (next && k.ease.kind !== 'hold') {
        const h = asHandles(k.ease)
        const T = next.f - k.f
        if (speeds) {
          if (delta(k, next)) {
            const y = yOf(sc, speeds.out, view)
            handles.push({ curve, i, side: 'out', x: xOfFrame(clip, k.f + h.x1 * T, fps, view), y, ox: x, oy: y })
          }
        } else {
          const va = compOf(k.v, curve.comps)
          const d = compOf(next.v, curve.comps) - va
          if (d) handles.push({ curve, i, side: 'out', x: xOfFrame(clip, k.f + h.x1 * T, fps, view), y: yOf(sc, va + h.y1 * d, view), ox: x, oy: yKey })
        }
      }
      if (prev && prev.ease.kind !== 'hold') {
        const h = asHandles(prev.ease)
        const T = k.f - prev.f
        if (speeds) {
          if (delta(prev, k)) {
            const y = yOf(sc, speeds.in, view)
            handles.push({ curve, i, side: 'in', x: xOfFrame(clip, prev.f + h.x2 * T, fps, view), y, ox: x, oy: y })
          }
        } else {
          const va = compOf(prev.v, curve.comps)
          const d = compOf(k.v, curve.comps) - va
          if (d) handles.push({ curve, i, side: 'in', x: xOfFrame(clip, prev.f + h.x2 * T, fps, view), y: yOf(sc, va + h.y2 * d, view), ox: x, oy: yKey })
        }
      }
    }
  }
  return { keys, handles }
}

/** Что под точкой: ручка, затем ключ; среди близких — ближайшее. */
export function hitScene(scene: GraphScene, x: number, y: number, r = 7): { handle?: HandlePoint; key?: KeyPoint } | null {
  let best = r * r + 1e-6
  let handle: HandlePoint | undefined
  for (const h of scene.handles) {
    const d = (h.x - x) ** 2 + (h.y - y) ** 2
    if (d < best) {
      best = d
      handle = h
    }
  }
  if (handle) return { handle }
  best = r * r + 1e-6
  let key: KeyPoint | undefined
  for (const k of scene.keys) {
    if (k.locked) continue
    const d = (k.x - x) ** 2 + (k.y - y) ** 2
    if (d <= best) {
      best = d
      key = k
    }
  }
  return key ? { key } : null
}

/** Ближайшая кривая под точкой, в пределах window её клипа. */
export function hitCurve(curves: GraphCurve[], scales: GraphScales, view: GraphView, mode: GraphMode, fps: number, x: number, y: number, r = 6) {
  let best: { curve: GraphCurve; f: number; d: number } | null = null
  for (const curve of curves) {
    const c = curve.prop.clip
    const sc = scales.byProp.get(curve.prop.id)
    if (!sc) continue
    const [xa, xb] = windowX(c, fps, view)
    if (x < xa || x > xb) continue
    const f = Math.round(frameOfX(c, x, fps, view))
    const d = Math.abs(yOf(sc, curveAt(curve, frameOfX(c, x, fps, view), mode, fps), view) - y)
    if (d <= r && (!best || d < best.d)) best = { curve, f, d }
  }
  return best
}

/** Деления шкалы с подписями: шаг 1, 2, 5 × 10ⁿ в единицах показа, не чаще раза в minPx. */
export function yTicks(sc: GraphScale, view: GraphView, minPx = 40) {
  const h = view.H - view.top - view.bottom
  const lo = valueOfY(sc, view.top + h, view) * sc.mul
  const hi = valueOfY(sc, view.top, view) * sc.mul
  const raw = ((hi - lo) / Math.max(1, h)) * minPx
  const pow = 10 ** Math.floor(Math.log10(Math.max(raw, 1e-9)))
  const step = [1, 2, 5, 10].find((m) => m * pow >= raw)! * pow
  const digits = Math.max(0, -Math.floor(Math.log10(step)))
  const out: { v: number; label: string }[] = []
  for (let n = Math.ceil(lo / step); n * step <= hi + 1e-9 && out.length < 64; n++) {
    const v = n * step
    out.push({ v: v / sc.mul, label: `${formatNumber(v, digits)}${sc.unit}` })
  }
  return out
}
