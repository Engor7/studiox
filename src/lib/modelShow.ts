/// 3D-модель для показа: время анимации файла, «Вращать» и готовые подачи «Витрина», «Герой», «Парение».
/// Подача — обычные поля, поведения и ключи слоя: после неё всё видно на таймлайне и правится как своё.
import { clipFrames, evalProp, lfAt, numAt, putKey } from './anim'
import { BEHAVIORS, bhPath } from './behaviorDefs'
import { behaviorSeed } from './behaviors'
import { EASY_EASE } from './ease'
import { phaseAt } from './fxClock'
import { batchHistory } from './history'
import { newId } from './project'
import { axisPath } from './propAxes'
import { patchSelectedClips } from './selectionActions'
import type { Behavior, BehaviorType, Clip, ModelClip, ModelEnv, ModelLoop, Prop, Vec3 } from './types'

export const MODEL_ENVS: { id: ModelEnv; name: string; title: string }[] = [
  { id: 'studio', name: 'Студия', title: 'Ровный светлый свет со всех сторон, как в фотостудии' },
  { id: 'soft', name: 'Мягкое', title: 'Светлое небо сверху, тёмный пол: мягкий свет без резких бликов' },
  { id: 'contrast', name: 'Контраст', title: 'Тёмная комната и два ярких софтбокса сбоку: сильные блики и глубокие тени' },
  { id: 'dark', name: 'Тёмное', title: 'Почти темно: тонкие полосы света обрисовывают край' },
  { id: 'none', name: 'Нет', title: 'Только свет проекта' },
]

export const MODEL_LOOPS: { id: ModelLoop; name: string }[] = [
  { id: 'repeat', name: 'По кругу' },
  { id: 'once', name: 'Один раз' },
  { id: 'pingpong', name: 'Туда-обратно' },
]

/** «Вращать» и «Витрина»: градусов в секунду */
export const SPIN_SPEED = 20

/**
 * Секунда анимации файла в момент t. Ход — накопленная фаза «Скорости анимации» от первого кадра шкалы слоя,
 * без состояния между кадрами: прыжок равен проигрыванию подряд, а разрез клипа анимацию не сдвигает (шкала слоя непрерывна).
 */
export function modelAnimTime(c: ModelClip, t: number, fps: number, duration: number): number {
  const origin = c.start - c.animIn / fps, x = Math.max(0, lfAt(c, t, fps) / fps)
  const run = phaseAt(c, 'animSpeed', origin + x, fps, 1, 0, 10) - phaseAt(c, 'animSpeed', origin, fps, 1, 0, 10)
  const at = Math.max(0, numAt(c, 'animStart', t, fps, 0)) + run
  if (!(duration > 0)) return 0
  if (c.animLoop === 'once') return Math.min(at, duration)
  const cycle = Math.floor(at / duration), inside = at - cycle * duration
  return c.animLoop === 'pingpong' && cycle % 2 ? duration - inside : inside
}

// ---------------- поведения ----------------

type Props = Clip['props']

/** Убрать с свойства все поведения нужного типа вместе с их параметрами. */
function dropBehaviors(props: Props, path: string, types: BehaviorType[]): Props {
  const p = props[path]
  if (!p?.behaviors?.length) return props
  const gone = p.behaviors.filter((b) => types.includes(b.type))
  if (!gone.length) return props
  const prefixes = gone.map((b) => bhPath(b, ''))
  const out = Object.fromEntries(Object.entries(props).filter(([key]) => !prefixes.some((x) => key.startsWith(x))))
  out[path] = { ...p, behaviors: p.behaviors.filter((b) => !types.includes(b.type)) }
  return out
}

function addBehavior(props: Props, path: string, type: BehaviorType, values: Record<string, number>, mode?: string): Props {
  const id = newId('b')
  const b: Behavior = { id, type, enabled: true, seed: behaviorSeed(id), mode: mode ?? BEHAVIORS[type].modes?.[0][0] }
  const out: Props = { ...props, [path]: { ...props[path], behaviors: [...props[path].behaviors ?? [], b] } }
  for (const param of BEHAVIORS[type].params) out[bhPath(b, param.key)] = { v: values[param.key] ?? param.def, keys: [] }
  return out
}

const setValue = (props: Props, path: string, v: number | Vec3): Props => {
  // Оси разделены: значения живут в свойствах осей
  if (Array.isArray(v) && props[path]?.split) return v.reduce<Props>((out, x, i) => setValue(out, axisPath(path, i), x), props)
  return { ...props, [path]: { ...props[path], v, keys: [] } }
}

/** Наклон к зрителю у «Витрины» и «Парения»: сверху видно пол и тень, вращение идёт вокруг вертикали модели внутри наклона */
const SHOW_TILT = 16

/** Включённое вращение на месте */
export const modelSpin = (c: ModelClip) => c.props.turn?.behaviors?.find((b) => b.type === 'spin' && b.enabled)

/** «Вращать»: равномерный поворот на месте 20°/с; второй щелчок убирает его. Одним шагом отмены для всех выделенных моделей. */
export function toggleModelSpin(id: string) {
  const on = (c: Clip) => c.kind === 'model' && !!modelSpin(c)
  batchHistory(() => patchSelectedClips(id, (c) => {
    if (c.kind !== 'model') return null
    const props = dropBehaviors(c.props, 'turn', ['spin'])
    return { props: on(c) ? props : addBehavior(props, 'turn', 'spin', { speed: SPIN_SPEED / 360 }) }
  }))
}

// ---------------- подачи ----------------

export type ModelShow = 'showcase' | 'hero' | 'float'
export const MODEL_SHOWS: { id: ModelShow; name: string; title: string }[] = [
  { id: 'showcase', name: 'Витрина', title: 'Крутится на месте 20°/с, мягкая тень на полу, студийный свет' },
  { id: 'hero', name: 'Герой', title: 'Контрастный свет и плавный наезд за длину слоя' },
  { id: 'float', name: 'Парение', title: 'Покачивается над полом и слегка поворачивается, тень дышит вместе с высотой' },
]

/** Наезд «Героя»: во сколько раз крупнее к концу слоя */
const HERO_ZOOM = 1.2

export function showPatch(c: ModelClip, show: ModelShow, fps: number): Partial<ModelClip> {
  let props = dropBehaviors(c.props, 'turn', ['spin', 'pulse', 'wiggle'])
  props = setValue(dropBehaviors(props, 'floorLift', ['pulse', 'wiggle']), 'floorLift', 0)
  if (show === 'showcase') {
    props = setValue(setValue(props, 'rotation', [SHOW_TILT, 0, 0]), 'turn', 0)
    props = addBehavior(props, 'turn', 'spin', { speed: SPIN_SPEED / 360 })
    return { floor: true, modelEnv: 'studio', props }
  }
  if (show === 'float') {
    // Три четверти: объём читается, покачивание поворота идёт вокруг этого угла
    props = setValue(setValue(props, 'rotation', [SHOW_TILT, 0, 0]), 'turn', 25)
    props = setValue(props, 'floorLift', 0.1)
    props = addBehavior(props, 'floorLift', 'pulse', { period: 3, amount: 0.06 })
    props = addBehavior(props, 'turn', 'pulse', { period: 6, amount: 12, phase: 90 })
    return { floor: true, props }
  }
  // Наезд от начала до конца видимой части слоя: повторный «Герой» берёт тот же исходный масштаб
  const p = props.scale as Prop<Vec3>
  const f0 = c.animIn, f1 = c.animIn + clipFrames(c, fps) - 1
  const s0 = evalProp(p, f0) as Vec3
  let q: Prop = putKey({ ...p, keys: [] }, f0, s0)
  if (f1 > f0) q = putKey(q, f1, s0.map((v) => v * HERO_ZOOM) as Vec3)
  q = { ...q, keys: q.keys.map((k) => ({ ...k, ease: EASY_EASE })) }
  return { floor: true, modelEnv: 'contrast', props: { ...props, scale: q } }
}

/** Подача для всех выделенных моделей одним шагом отмены. */
export function applyModelShow(id: string, show: ModelShow, fps: number) {
  batchHistory(() => patchSelectedClips(id, (c) => (c.kind === 'model' ? showPatch(c, show, fps) : null)))
}
