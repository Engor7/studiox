/// Эффекты по глубине: любой эффект картинки слоя прикрепляется к его «Переходу по глубине» (`Effect.front`) и действует только
/// в своей зоне глубины «от — до» с мягким краем. «Всегда» — просто стоит там; «До прохода», «Во время прохода», «После прохода» —
/// идёт с фронтом перехода по этой зоне: держится, пока фронт не дошёл, полосой на фронте или остаётся за ним.
/// Связь — внутри слоя по id эффекта: копия слоя и разрез её сохраняют. Без перехода или при выключенном эффект действует как обычно.
import { isAudioFx } from './audioFx'
import type { Clip, DepthFront, Effect, FrontWhen } from './types'

export const FRONT_PASS = 'depthPass'
export const FRONT_WHEN: FrontWhen[] = ['always', 'before', 'during', 'after']
export const FRONT_WHEN_NAMES: Record<FrontWhen, string> = { always: 'Всегда', before: 'До прохода', during: 'Во время прохода', after: 'После прохода' }

/** Готовые зоны: планы кадра. Карта у каждого кадра своя (0 — ближнее, 1 — даль и небо), границы — середины типичной сцены */
export const FRONT_ZONES = [
  { id: 'all', label: 'Вся', near: 0, far: 1 },
  { id: 'near', label: 'Ближний', near: 0, far: 0.3 },
  { id: 'mid', label: 'Средний', near: 0.3, far: 0.65 },
  { id: 'far', label: 'Дальний', near: 0.65, far: 1 },
] as const

export const NEW_FRONT = { when: 'always', near: 0, far: 1, soft: 0.08 } as const

/** Переход, за которым идёт эффект: «Переход по глубине» того же слоя, если он ещё есть */
export const frontPassOf = (c: Clip, e: Effect) => (e.front ? c.effects.find((x) => x.id === e.front!.pass && x.type === FRONT_PASS) : undefined)

/** Эффекты, которые идут за переходом passId, в порядке стека */
export const frontRiders = (c: Clip, passId: string) => c.effects.filter((e) => e.front?.pass === passId && e.type !== FRONT_PASS)

/** За фронтом может идти любой эффект картинки, кроме самого перехода и тех, что меняют не вид слоя */
export const canRide = (type: string) => type !== FRONT_PASS && type !== 'knockout' && type !== 'stabilize' && !isAudioFx(type)

/** Зона из чисел: границы в 0…1, ближний край не дальше дальнего, мягкость 0…0,5 */
export function cleanFront(f: DepthFront): DepthFront {
  const c = (v: number, hi = 1) => Math.min(hi, Math.max(0, Number.isFinite(v) ? v : 0))
  const near = c(f.near), far = Math.max(near, c(f.far))
  return { pass: f.pass, when: FRONT_WHEN.includes(f.when) ? f.when : 'always', near, far, soft: c(f.soft, 0.5) }
}

/** Зона на глубине d (пипетка): середина в d, ширина прежняя; у зоны во всю сцену — 0,2. У края карты зона упирается в него */
export function pickedZone(f: DepthFront, d: number): Pick<DepthFront, 'near' | 'far'> {
  const width = f.far - f.near >= 0.999 ? 0.2 : f.far - f.near
  const near = Math.min(Math.max(0, d - width / 2), 1 - width)
  const round = (v: number) => Math.round(v * 1000) / 1000
  return { near: round(Math.max(0, near)), far: round(Math.min(1, Math.max(0, near) + width)) }
}
