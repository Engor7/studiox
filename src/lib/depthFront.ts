/// Постоянная зона (depthZone) использует те же связи с when = always.
/// Эффекты перехода: к «Переходу по глубине» прикрепляется эффект слоя, меняющий вид картинки (пиксели, глитч, ASCII, размытие,
/// свет, цвет…), — из него и сделан вид перехода (`Effect.front`). При появлении и исчезновении эффект идёт по краю перехода:
/// сильнее всего там, где точка только проступает (или уходит), и сходит, когда она на месте. «Проходит» — слой не меняется,
/// эффект идёт волной, держится до волны или остаётся после неё. У каждого — своя зона глубины «от — до» с мягким краем.
/// Связь — внутри слоя по id эффекта: копия слоя и разрез её сохраняют. Без перехода или при выключенном эффект действует как обычно.
import { isAudioFx } from './audioFx'
import { effectDef } from '../render/effects'
import type { Clip, DepthFront, Effect, FrontWhen } from './types'

export const FRONT_PASS = 'depthPass'
export const isFrontHost = (type: string) => type === FRONT_PASS || type === 'depthZone'
export const FRONT_WHEN: FrontWhen[] = ['edge', 'before', 'after', 'always']

/**
 * «Как» у эффекта перехода — по тому, что делает переход. У появления и исчезновения выбора нет: эффект и есть вид перехода, идёт по
 * его краю. У «Проходит» — волной, до волны, после неё или всегда (просто на своей глубине)
 */
export function whenOptions(dir: number): { value: FrontWhen; label: string }[] {
  if (dir === 2) return [{ value: 'edge', label: 'Волной' }, { value: 'before', label: 'До волны' }, { value: 'after', label: 'После волны' }, { value: 'always', label: 'Всегда' }]
  return [{ value: 'edge', label: dir === 1 ? 'При исчезновении' : 'При появлении' }]
}
export const whenName = (dir: number, when: FrontWhen) => (whenOptions(dir).find((o) => o.value === when) ?? whenOptions(2).find((o) => o.value === when))!.label

/** Готовые зоны: планы кадра. Карта у каждого кадра своя (0 — ближнее, 1 — даль и небо), границы — середины типичной сцены */
export const FRONT_ZONES = [
  { id: 'all', label: 'Вся', near: 0, far: 1 },
  { id: 'near', label: 'Ближний', near: 0, far: 0.3 },
  { id: 'mid', label: 'Средний', near: 0.3, far: 0.65 },
  { id: 'far', label: 'Дальний', near: 0.65, far: 1 },
] as const

export const NEW_FRONT = { when: 'edge', near: 0, far: 1, soft: 0.08 } as const

/** Переход, за которым идёт эффект: «Переход по глубине» того же слоя, если он ещё есть */
export const frontPassOf = (c: Clip, e: Effect) => (e.front ? c.effects.find((x) => x.id === e.front!.pass && isFrontHost(x.type)) : undefined)

/** Эффекты, которые идут за переходом passId, в порядке стека */
export const frontRiders = (c: Clip, passId: string) => c.effects.filter((e) => e.front?.pass === passId && canRide(e.type))

/** Разделы, чьи эффекты сами по глубине, сами переходы или не картинка слоя */
const OFF_CATEGORIES = ['Карта глубины', 'Фон', 'Переход', 'Частицы', 'Видео']
/**
 * Эффекты формы и места слоя, а не вида картинки: тени, обводки и кромка — вокруг силуэта, плашка — под текстом, стекло и линза —
 * свои фигуры, тряска и желе двигают весь слой, «Глубина» размытия — по положению слоя в 3D, генерация и Shockwave — свои переходы
 */
const OFF_TYPES = ['knockout', 'outline', 'dropShadow', 'innerShadow', 'rim', 'subtitlePlate', 'glass', 'lens', 'shake', 'jelly', 'depthBlur', 'generation', 'colorWave']

/** Эффект может стать видом перехода по глубине: меняет вид картинки, сам не по глубине и не переход */
export function canRide(type: string) {
  const d = effectDef(type)
  return !!d && !isAudioFx(type) && !d.depthMap && !OFF_CATEGORIES.includes(d.category) && !OFF_TYPES.includes(type)
}

/** «Как» эффекта: прежнее «во время прохода» — край перехода */
export const frontWhen = (f: Pick<DepthFront, 'when'>): FrontWhen => ((f.when as string) === 'during' ? 'edge' : FRONT_WHEN.includes(f.when) ? f.when : 'edge')

/** Зона из чисел: границы в 0…1, ближний край не дальше дальнего, мягкость 0…0,5 */
export function cleanFront(f: DepthFront): DepthFront {
  const c = (v: number, hi = 1) => Math.min(hi, Math.max(0, Number.isFinite(v) ? v : 0))
  const near = c(f.near), far = Math.max(near, c(f.far))
  return { pass: f.pass, when: frontWhen(f), near, far, soft: c(f.soft, 0.5) }
}

/** Зона на глубине d (пипетка): середина в d, ширина прежняя; у зоны во всю сцену — 0,2. У края карты зона упирается в него */
export function pickedZone(f: DepthFront, d: number): Pick<DepthFront, 'near' | 'far'> {
  const width = f.far - f.near >= 0.999 ? 0.2 : f.far - f.near
  const near = Math.min(Math.max(0, d - width / 2), 1 - width)
  const round = (v: number) => Math.round(v * 1000) / 1000
  return { near: round(Math.max(0, near)), far: round(Math.min(1, Math.max(0, near) + width)) }
}
