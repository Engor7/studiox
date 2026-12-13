/// Маски слоя и эффекта: чистые функции без стора. Значения на кадр для рендера, значения новой маски, правка контура во всех ключах сразу.
import { pruneBehaviorParams } from './behaviorDefs'
import { valueAt } from './anim'
import { pointCount } from './bezier'
import { effectDef } from '../render/effects'
import { MASK_KEYS, maskPath, propDef } from './props'
import type { BrushStroke, Clip, LayerMask, MaskKind, MaskMode, PathValue, Prop, Value, Vec3 } from './types'

// Мазки в сторе неизменяемые. Их версия заменяет повторный обход всей истории кисти при каждом движении руки.
const strokeIds = new WeakMap<BrushStroke[], number>()
let strokeSerial = 0
export const maskSignature = (value: unknown) => JSON.stringify(value, (key, v) => {
  if (key !== 'strokes' || !Array.isArray(v)) return v
  let id = strokeIds.get(v)
  if (id === undefined) { id = ++strokeSerial; strokeIds.set(v, id) }
  return id
})

/** Маска в момент кадра: всё, что нужно шейдеру. Углы в радианах, размеры — половины. */
export interface MaskStep {
  id: string
  kind: MaskKind
  mode: MaskMode
  invert: boolean
  center: [number, number]
  half: [number, number]
  round: number
  rot: number
  feather: number
  expand: number
  opacity: number
  /** Только у контура, точки в координатах маски */
  path?: PathValue
  strokes?: BrushStroke[]
  pen?: import('./writeOn').WriteOn
  fusion?: number
  /** Только у маски по глубине: граница и ширина перехода по шкале глубины 0…1 */
  split?: number
  soft?: number
}

/** Запас границы маски «Глубина» за выбранной точкой: предмет неровный, его ближние и дальние места — внутри */
export const DEPTH_MASK_MARGIN = 0.02

export const MASK_NAMES: Record<MaskKind, string> = { rect: 'Прямоугольник', ellipse: 'Эллипс', linear: 'Линейная', path: 'Контур', brush: 'Кисть', draw: 'Прорисовка', depth: 'Глубина' }
export const MODE_NAMES: Record<MaskMode, string> = { add: 'Сложить', subtract: 'Вычесть', intersect: 'Пересечь' }

/** Имя маски для списков: вид и номер, если таких несколько; у маски эффекта — с его названием. */
export function maskName(c: Clip, m: LayerMask, withEffect = false) {
  const own = maskOwner(c, m.id)
  const list = own?.list ?? [m]
  const same = list.filter((x) => x.kind === m.kind)
  const name = same.length > 1 ? `${MASK_NAMES[m.kind]} ${same.indexOf(m) + 1}` : MASK_NAMES[m.kind]
  const fx = withEffect && own?.effectId ? c.effects.find((e) => e.id === own.effectId) : null
  return fx ? `${effectDef(fx.type)?.name ?? fx.type} · ${name}` : name
}

/** Контур действует, когда замкнут: открытый, как в AE, слой не ограничивает. */
export const pathReady = (m: LayerMask, v: PathValue) => !!m.closed && pointCount(v) >= 2

/** Маски, которые действуют в момент t, со значениями. Пустой список — слой как без масок. */
export function maskSteps(c: Clip, list: LayerMask[] | undefined, t: number, fps: number): MaskStep[] {
  if (!list?.length) return []
  const out: MaskStep[] = []
  // Своя область ограничивает итог всех обычных масок, в том числе добавленных позже неё
  for (const m of [...list.filter((m) => !m.area), ...list.filter((m) => m.area)]) {
    if (!m.enabled) continue
    const at = <V extends Value>(key: string) => valueAt<V>(c, maskPath(m.id, key), t, fps, maskDefault(key) as V)
    const path = m.kind === 'path' || m.kind === 'draw' ? at<PathValue>('path') : undefined
    if (path && (m.kind === 'draw' ? pointCount(path) < 2 : !pathReady(m, path))) continue
    const pen = m.kind === 'draw' ? {
      nib: m.pen?.nib ?? 'round', gesture: m.pen?.gesture ?? 'even', reverse: !!m.pen?.reverse,
      width: Math.max(0, at<number>('width')), progress: Math.max(0, Math.min(1, at<number>('progress'))),
      amount: Math.max(0, Math.min(1, at<number>('amount'))),
    } : undefined
    const flat = m.kind === 'path' || m.kind === 'brush' || m.kind === 'depth'
    const center = flat ? [0, 0, 0] : at<Vec3>('center')
    const size = m.kind === 'rect' || m.kind === 'ellipse' ? at<Vec3>('size') : [0, 0, 0]
    const half: [number, number] = [Math.max(0, size[0]) / 2, Math.max(0, size[1]) / 2]
    out.push({
      id: m.id,
      kind: m.kind,
      mode: m.area ? 'intersect' : m.mode,
      invert: m.invert,
      center: [center[0], center[1]],
      half,
      round: m.kind === 'rect' ? Math.min(Math.max(0, at<number>('roundness')), half[0], half[1]) : 0,
      rot: flat ? 0 : (at<number>('rotation') * Math.PI) / 180,
      feather: Math.max(0, at<number>('feather')),
      expand: at<number>('expand'),
      opacity: Math.min(1, Math.max(0, at<number>('opacity'))),
      path, pen,
      ...(m.kind === 'brush' ? { strokes: m.strokes ?? [], fusion: Math.min(200, Math.max(0, at<number>('fusion'))) } : {}),
      ...(m.kind === 'depth' ? { split: Math.min(1, Math.max(0, at<number>('split'))), soft: Math.min(1, Math.max(0, at<number>('soft'))) } : {}),
    })
  }
  return out
}

/** Значение числа маски по умолчанию: у масок оно не зависит ни от слоя, ни от проекта. */
const maskDefault = (key: string) => propDef(maskPath('_', key))!.def as Value

/** Значения новой маски: размер — половина слоя, линейная — мягкий переход поперёк слоя. w, h — размер слоя. */
export function newMaskValues(kind: MaskKind, w: number, h: number): Record<string, Value> {
  const base: Record<string, Value> = { center: [0, 0, 0], feather: 0, expand: 0, opacity: 1 }
  if (kind === 'rect') return { ...base, size: [Math.round(w / 2), Math.round(h / 2), 0], roundness: 0, rotation: 0 }
  if (kind === 'ellipse') return { ...base, size: [Math.round(w / 2), Math.round(h / 2), 0], rotation: 0 }
  // Видно снизу, сверху уходит в прозрачность: самый частый градиент
  if (kind === 'linear') return { ...base, rotation: 90, feather: Math.round(h / 3) }
  if (kind === 'depth') return { split: 0.4, soft: 0.06, feather: 0, expand: 0, opacity: 1 }
  return { path: [], feather: 0, expand: 0, opacity: 1 }
}

export function maskProps(m: LayerMask, values: Record<string, Value>): Record<string, Prop> {
  const out: Record<string, Prop> = {}
  for (const key of MASK_KEYS[m.kind]) {
    const v = values[key] ?? maskDefault(key)
    out[maskPath(m.id, key)] = { v: Array.isArray(v) ? ([...v] as Value) : v, keys: [] }
  }
  return out
}

/** Где лежит маска: в списке слоя или эффекта. */
export function maskOwner(c: Clip, maskId: string): { effectId: string | null; list: LayerMask[]; mask: LayerMask } | null {
  const own = c.masks.find((m) => m.id === maskId)
  if (own) return { effectId: null, list: c.masks, mask: own }
  for (const e of c.effects) {
    const m = e.masks?.find((x) => x.id === maskId)
    if (m) return { effectId: e.id, list: e.masks!, mask: m }
  }
  return null
}

/** Слой с новым списком масок слоя или эффекта. */
export function withMasks<C extends Clip>(c: C, effectId: string | null, list: LayerMask[]): C {
  if (!effectId) return { ...c, masks: list }
  return { ...c, effects: c.effects.map((e) => (e.id === effectId ? { ...e, masks: list } : e)) }
}

/** Убрать числа масок из свойств слоя. */
export function dropMaskProps(props: Clip['props'], ids: string[]): Clip['props'] {
  if (!ids.length) return props
  const prefixes = ids.map((id) => `mask:${id}.`)
  return pruneBehaviorParams(Object.fromEntries(Object.entries(props).filter(([path]) => !prefixes.some((p) => path.startsWith(p)))))
}

/** Одна и та же правка контура — значению и всем ключам: так число точек у ключей остаётся одним. */
export function mapPath<C extends Clip>(c: C, maskId: string, fn: (v: PathValue) => PathValue): C {
  const path = maskPath(maskId, 'path')
  const p = c.props[path] as Prop<PathValue> | undefined
  if (!p) return c
  return { ...c, props: { ...c.props, [path]: { v: fn(p.v), keys: p.keys.map((k) => ({ ...k, v: fn(k.v) })) } } }
}
