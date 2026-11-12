/// Числа звука с ключами: одно и то же расписание для воспроизведения (AudioStream) и экспорта (mixAudio).
/// Громкость, панорама и параметры звуковых эффектов идут через одни функции.
import { hasBehaviors } from './behaviors'
import { keyTime, numAt } from './anim'
import { evalEase } from './ease'
import { clipEnd } from './project'
import type { Clip, Prop } from './types'

/** Точка расписания: время таймлайна и значение. jump — скачком (ключ удержания), иначе линейно от прошлой точки. */
export interface VolumePoint {
  t: number
  v: number
  jump?: boolean
}

/** Шаг выборки на кривых easing, с: чаще слух не различит */
const STEP = 1 / 120

/** Громкость клипа в момент t. */
export function volumeNow(c: Clip, t: number, fps: number) {
  return Math.max(0, numAt(c, 'volume', t, fps, 1))
}

export interface PointsOptions {
  min?: number
  max?: number
  /** Значение без свойства */
  def?: number
  /** Выборкой и линейные отрезки: значение потом идёт через нелинейную функцию (панорама, смесь), прямая перестаёт быть прямой */
  sample?: boolean
}

/** Расписание свойства на весь клип. Без ключей и поведений — пусто. */
export function propPoints(c: Clip, path: string, fps: number, o: PointsOptions = {}): VolumePoint[] {
  const p = c.props[path] as Prop<number> | undefined
  const clamp = (v: number) => Math.min(o.max ?? Infinity, Math.max(o.min ?? -Infinity, v))
  const out: VolumePoint[] = []
  if (!p) return out
  if (hasBehaviors(p)) {
    const n = Math.ceil(c.duration / STEP)
    for (let i = 0; i <= n; i++) {
      const t = c.start + c.duration * i / n
      out.push({ t, v: clamp(numAt(c, path, t, fps, o.def)) })
    }
    return out
  }
  const keys = p.keys
  if (!keys.length) return out
  const end = clipEnd(c)
  for (let i = 0; i < keys.length; i++) {
    const a = keys[i]
    const ta = keyTime(c, a.f, fps)
    const b = keys[i + 1]
    if (!b) {
      out.push({ t: ta, v: clamp(a.v) })
      break
    }
    const tb = keyTime(c, b.f, fps)
    // Отрезки целиком вне клипа не нужны
    if (tb < c.start || ta > end) continue
    out.push({ t: ta, v: clamp(a.v) })
    if (a.ease.kind === 'hold') {
      out.push({ t: tb, v: clamp(b.v), jump: true })
      continue
    }
    if (a.ease.kind === 'linear' && !o.sample) continue
    // Кривая easing — выборкой; линейные отрезки между точками
    const n = Math.max(1, Math.ceil((tb - ta) / STEP))
    for (let j = 1; j < n; j++) {
      const q = j / n
      out.push({ t: ta + (tb - ta) * q, v: clamp(a.v + (b.v - a.v) * evalEase(a.ease, q)) })
    }
  }
  return out
}

/** Расписание громкости на весь клип. Без ключей — пусто. */
export const volumePoints = (c: Clip, fps: number) => propPoints(c, 'volume', fps, { min: 0 })

/**
 * Поставить значения в расписание параметра. at переводит время таймлайна в время контекста,
 * now — текущее время контекста, current — значение на этот момент.
 */
export function scheduleParam(param: AudioParam, points: VolumePoint[], at: (T: number) => number, now: number, current: number) {
  param.cancelScheduledValues(now)
  param.setValueAtTime(current, now)
  for (const p of points) {
    const when = at(p.t)
    if (when <= now) continue
    if (p.jump) param.setValueAtTime(p.v, when)
    else param.linearRampToValueAtTime(p.v, when)
  }
}
