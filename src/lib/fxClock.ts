/// Часы эффектов: накопленная фаза параметра-скорости (смены в секунду, единицы в секунду).
/// Положение — интеграл скорости, а не время × скорость: с ключами на скорости произведение прыгает (на 60 с рост с 10 до 11 дал бы 60 лишних смен).
/// Чистая функция кадра таймлайна: перемотка, экспорт, перезагрузка и обе части разреза дают одно и то же.
import { hasBehaviors, isDynamic } from './behaviors'
import { lfAt, valueAt } from './anim'
import type { Clip, Prop } from './types'

interface Table {
  /** Первый кадр таблицы и значения скорости на кадрах от него: до и после ключей скорость постоянна */
  from: number
  vals: Float64Array
  /** Сумма трапеций от кадра 0 до from + i */
  sums: Float64Array
}

// Свойства неизменяемы: новая правка — новый объект, таблица от старого уходит сама
const tables = new WeakMap<Clip['props'], Map<string, Table>>()

function table(c: Clip, path: string, p: Prop, fps: number, lo: number, hi: number, time: number): Table {
  // Кадр шкалы слоя на кадре таймлайна j — j + off: таблица одна для любого клипа с тем же сдвигом
  const off = lfAt(c, 0, fps)
  const key = `${path}|${fps}|${off}|${lo}|${hi}`
  let byKey = tables.get(c.props)
  const hit = byKey?.get(key)
  if (hit && (!hasBehaviors(p) || hit.from + hit.vals.length - 1 >= time * fps)) return hit
  const at = (j: number) => Math.min(hi, Math.max(lo, valueAt<number>(c, path, j / fps, fps)))
  const dynamic = hasBehaviors(p)
  const from = dynamic ? 0 : Math.max(0, Math.floor(p.keys[0].f - off))
  const to = dynamic ? Math.ceil(Math.max(c.start + c.duration, time + 1) * fps) : Math.max(from, Math.ceil(p.keys[p.keys.length - 1].f - off))
  const vals = new Float64Array(to - from + 1)
  const sums = new Float64Array(to - from + 1)
  for (let i = 0; i < vals.length; i++) vals[i] = at(from + i)
  sums[0] = from * vals[0]
  for (let i = 1; i < vals.length; i++) sums[i] = sums[i - 1] + (vals[i - 1] + vals[i]) / 2
  const t = { from, vals, sums }
  if (!byKey) tables.set(c.props, (byKey = new Map()))
  byKey.set(key, t)
  return t
}

/**
 * Фаза в момент time: сумма скорости по кадрам таймлайна от 0, между кадрами — трапеции, внутри кадра линейно (смаз берёт дробные кадры).
 * Без ключей — значение · время, кадры как до появления фазы. lo, hi — пределы параметра: кривая с заходом за край их не превышает.
 */
export function phaseAt(c: Clip, path: string, time: number, fps: number, fallback: number, lo = -Infinity, hi = Infinity): number {
  const p = c.props[path] as Prop<number> | undefined
  if (!isDynamic(p)) return Math.min(hi, Math.max(lo, p ? p.v : fallback)) * time
  const t = table(c, path, p!, fps, lo, hi, time)
  const last = t.vals.length - 1
  const x = time * fps
  const n = Math.floor(x)
  const f = x - n
  // Сумма до кадра k и скорость на нём; за краями таблицы скорость постоянна
  const sum = (k: number) => (k <= t.from ? k * t.vals[0] : k >= t.from + last ? t.sums[last] + (k - t.from - last) * t.vals[last] : t.sums[k - t.from])
  const speed = (k: number) => t.vals[Math.min(last, Math.max(0, k - t.from))]
  return (sum(n) + (f * (speed(n) + speed(n) + f * (speed(n + 1) - speed(n)))) / 2) / fps
}
