/// Единые часы карусели: карточки в секунду, шаг с паузой и исходная шкала после разреза.
import { lfAt, numAt } from '../anim'
import { animFrames } from '../enterExit'
import { isDynamic } from '../behaviors'
import { EASY_EASE, evalEase } from '../ease'
import { phaseAt } from '../fxClock'
import { edgeOrder } from './defs'
import type { Ease, GroupClip } from '../types'

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v))
const smooth = (v: number) => { const q = clamp(v); return q * q * (3 - 2 * q) }
const originOf = (g: GroupClip, fps: number) => g.start - g.animIn / fps
export interface CarouselTiming {
  origin: number
  end: number
  enter: number
  show: number
  exit: number
  cardIn: number
  cardOut: number
}
const timings = new WeakMap<GroupClip, Map<number, CarouselTiming>>()

/** Время исходной папки, даже у разрезанной. Анимированная длительность задаёт темп
 * (доля за секунду = 1 / длительность), поэтому смена ключа не сдвигает уже начавшийся показ. */
export function carouselTiming(g: GroupClip, fps: number): CarouselTiming {
  const hit = timings.get(g)?.get(fps)
  if (hit) return hit
  const origin = originOf(g, fps), frames = Math.max(0, Math.round((g.carousel?.motionSpan ?? g.duration + g.animIn / fps) * fps) - 1)
  const end = frames / fps
  const length = (edge: 'enter' | 'exit') => {
    if (!g.carousel?.[edge] || g.carousel[edge] === 'none') return 0
    const path = edge === 'enter' ? 'car.inDur' : 'car.outDur'
    const at = (i: number) => Math.max(1, fps * numAt(g, path, origin + (edge === 'enter' ? i : frames - i) / fps, fps, 0.8))
    if (!isDynamic(g.props[path])) return at(0)
    let remaining = 1
    for (let i = 0; i < frames; i++) {
      const duration = at(i)
      if (remaining * duration <= 1) return i + remaining * duration
      remaining -= 1 / duration
    }
    return frames + remaining * at(frames)
  }
  let a = length('enter'), b = length('exit')
  if (Math.ceil(a - 1e-9) + Math.ceil(b - 1e-9) > frames) {
    // Хоть один полноценный кадр между двумя анимациями, даже если длина папки меньше их суммы.
    a = clamp(Math.round(frames * a / (a + b)), a && frames >= 2 ? 1 : 0, frames - (b && frames >= 2 ? 1 : 0))
    b = frames - a
  }
  // Общая анимация папки во вкладке «Анимации» тоже занимает время.
  // Её край идёт параллельно карточкам, показ ждёт более длинного из двух.
  const [layerIn, layerOut] = animFrames(g, fps)
  const head = clamp(g.enter ? g.animIn + layerIn : Math.round((g.carousel?.cutEnter ?? 0) * fps), 0, frames)
  const tail = clamp(g.exit ? frames - g.animIn - Math.round(g.duration * fps) + 1 + layerOut : Math.round((g.carousel?.cutExit ?? 0) * fps), 0, frames - head)
  a = Math.min(a, frames - tail)
  b = Math.min(b, frames - head)
  const enter = Math.max(a, head), exit = Math.max(b, tail)
  const clock = { origin, end, enter: enter / fps, show: Math.max(0, frames - enter - exit) / fps, exit: exit / fps,
    cardIn: a / fps, cardOut: b / fps }
  let map = timings.get(g)
  if (!map) timings.set(g, map = new Map())
  map.set(fps, clock)
  return clock
}

export function stepCurve(g: GroupClip, t: number, fps: number): Ease {
  const base = g.carousel?.stepEase ?? EASY_EASE, amount = clamp(numAt(g, 'car.bounce', t, fps))
  return amount ? { kind: 'finish', base, finish: { kind: 'overshoot', amount, count: 1, span: 0.3, damping: 0.5 } } : base
}

interface Drive { v: number[]; sums: number[]; end: number; dt: number; gain: number }
interface Step { start: number; hold: number; travel: number; from: number; amount: number; ease: Ease }
const drives = new WeakMap<GroupClip['props'], Map<string, Drive>>()
const steps = new WeakMap<GroupClip['props'], Map<string, Step[]>>()
const clockKey = (g: GroupClip, fps: number) => {
  const c = carouselTiming(g, fps)
  return `${c.origin}|${c.enter}|${c.show}|${fps}`
}

function drive(g: GroupClip, fps: number): Drive {
  const key = clockKey(g, fps), hit = drives.get(g.props)?.get(key)
  if (hit) return hit
  const clock = carouselTiming(g, fps)
  const origin = clock.origin + clock.enter, end = clock.show, n = Math.max(1, Math.ceil(end * fps)), dt = end / n
  const v: number[] = [], sums = [0]
  for (let i = 0; i <= n; i++) {
    const x = i * dt, t = origin + x
    let a = Math.max(0, numAt(g, 'car.accel', t, fps)), b = Math.max(0, numAt(g, 'car.brake', t, fps))
    if (a + b > end) { const k = end / (a + b); a *= k; b *= k }
    const envelope = (a ? smooth(x / a) : 1) * (b ? smooth((end - x) / b) : 1)
    v.push(clamp(numAt(g, 'car.speed', t, fps, 0.5), -20, 20) * envelope)
    if (i) sums.push(sums[i - 1] + (v[i - 1] + v[i]) * dt / 2)
  }
  const total = sums[n], base = numAt(g, 'car.pos', origin + end, fps)
  // Нормируем весь интеграл, а не добавляем рывок в последнем кадре торможения.
  const target = total > 0 ? Math.max(Math.ceil(base), Math.round(base + total)) : Math.min(Math.floor(base), Math.round(base + total))
  const gain = numAt(g, 'car.brake', origin + end, fps) > 0 && Math.abs(total) > 1e-9 ? (target - base) / total : 1
  const out = { v, sums, end, dt, gain }
  let map = drives.get(g.props)
  if (!map) drives.set(g.props, map = new Map())
  map.set(key, out)
  return out
}

function driveAt(g: GroupClip, x: number, fps: number, origin: number) {
  if (!g.props['car.accel']?.v && !g.props['car.brake']?.v && !isDynamic(g.props['car.accel']) && !isDynamic(g.props['car.brake'])) {
    return phaseAt(g, 'car.speed', origin + x, fps, 0.5, -20, 20) - phaseAt(g, 'car.speed', origin, fps, 0.5, -20, 20)
  }
  const d = drive(g, fps)
  if (!d.dt) return 0
  const u = clamp(x, 0, d.end) / d.dt, i = Math.min(d.v.length - 2, Math.floor(u)), f = u - i
  return (d.sums[i] + d.dt * (d.v[i] * f + (d.v[i + 1] - d.v[i]) * f * f / 2)) * d.gain
}

/** Ровно по одной остановке на карточку, включая первую и последнюю. */
export function fittedSteps(g: GroupClip, fps: number, count: number) {
  const { origin, enter, show } = carouselTiming(g, fps)
  const n = Math.max(1, count), at = origin + enter
  const travel = Math.min(Math.max(1 / fps, numAt(g, 'car.travel', at, fps, 0.4)), show / (2 * n - 1))
  const hold = (show - (n - 1) * travel) / n
  return { travel, hold, direction: numAt(g, 'car.direction', at, fps, 1) < 0 ? -1 : 1 }
}

function stepAt(g: GroupClip, x: number, fps: number, count: number) {
  const clock = carouselTiming(g, fps), origin = clock.origin + clock.enter
  if (g.carousel?.fitSteps && g.carousel.form !== 'sphere') {
    const { travel, hold, direction } = fittedSteps(g, fps, count)
    if (!travel || count < 2) return 0
    // Если на плавную смену уже нет кадров, отдаём целые кадры самим карточкам.
    if (hold * fps < 1) return Math.round(x / clock.show * (count - 1)) * direction
    const start = Math.floor(x / (hold + travel))
    if (start >= count - 1) return (count - 1) * direction
    const q = clamp((x - start * (hold + travel) - hold) / travel)
    const f = q <= 0 ? 0 : q >= 1 ? 1 : evalEase(stepCurve(g, origin + start * (hold + travel), fps), q)
    return (start + f) * direction
  }
  const key = `${clockKey(g, fps)}|${JSON.stringify(g.carousel?.stepEase)}`
  let map = steps.get(g.props)
  if (!map) steps.set(g.props, map = new Map())
  let list = map.get(key)
  if (!list) map.set(key, list = [])
  let prev = list.at(-1)
  while (!prev || prev.start + prev.hold + prev.travel <= x + 1e-9) {
    const start = prev ? prev.start + prev.hold + prev.travel : 0, at = origin + start
    const next: Step = { start, hold: Math.max(0, numAt(g, 'car.stand', at, fps, 0.8)), travel: Math.max(1 / fps, numAt(g, 'car.travel', at, fps, 0.4)),
      from: prev ? prev.from + prev.amount : 0, amount: Math.max(1, Math.round(numAt(g, 'car.step', at, fps, 1))) * (numAt(g, 'car.direction', at, fps, 1) < 0 ? -1 : 1), ease: stepCurve(g, at, fps) }
    list.push(next)
    prev = next
  }
  let lo = 0, hi = list.length - 1
  while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (list[mid].start <= x + 1e-9) lo = mid; else hi = mid - 1 }
  const s = list[lo], q = clamp((x - s.start - s.hold) / s.travel)
  // Не начинать переезд, если к уходу он оборвётся между двумя карточками.
  if (clock.exit && s.start + s.hold + s.travel > clock.show + 1e-9) return s.from
  return s.from + s.amount * (q <= 0 ? 0 : q >= 1 ? 1 : evalEase(s.ease, q))
}

export function positionAt(g: GroupClip, t: number, fps: number, count = 0) {
  const mode = g.carousel?.motion
  if (mode !== 'drive' && mode !== 'steps') return numAt(g, 'car.pos', t, fps)
  const { origin, enter, show } = carouselTiming(g, fps)
  const x = clamp(lfAt(g, t, fps) / fps - enter, 0, show), start = origin + enter
  const base = numAt(g, 'car.pos', start + x, fps)
  return base + (mode === 'drive' ? driveAt(g, x, fps, start) : stepAt(g, x, fps, count))
}

/** Производная тех же часов, в карточках в секунду; без накопления между кадрами. */
export function velocityAt(g: GroupClip, t: number, fps: number, count = 0) {
  const h = 1 / (fps * 100)
  return (positionAt(g, t + h, fps, count) - positionAt(g, t - h, fps, count)) / (2 * h)
}

/** Отсчёт от уже разложенных мест. Ни одна анимация края не меняет номер или глубину
 * отдельной карточки. Пространственный поворот и уход в глубину общие для всей папки. */
export function edgeAt(g: GroupClip, t: number, fps: number) {
  const car = g.carousel!, clock = carouselTiming(g, fps), x = lfAt(g, t, fps) / fps
  const enter = clock.cardIn > 0 && x < clock.cardIn - 1e-9
  if (!enter && (!clock.cardOut || x <= clock.end - clock.cardOut + 1e-9)) return null
  const kind = enter ? car.enter : car.exit
  const time = clamp(enter ? x / clock.cardIn : (clock.end - x) / clock.cardOut)
  const order = edgeOrder(car, enter ? 'enter' : 'exit')
  const amount = clamp(numAt(g, enter ? 'car.inAmount' : 'car.outAmount', t, fps, 1), 0, 1.5)
  const stagger = clamp(numAt(g, enter || !g.props['car.outStagger'] ? 'car.stagger' : 'car.outStagger', t, fps, 0.5), 0, 0.95)
  // «От главной» раскрывается наружу и собирается обратно. У линейных порядков
  // первая в очереди уходит первой, хотя время ухода здесь отсчитывается с конца.
  const reverse = order === 'reverse' || order === 'end' || order === 'up' ? enter : order !== 'main' && !enter
  const start = enter ? car.enterStart : car.exitStart
  return { kind, time, order, start, stagger, amount, reverse, sign: enter ? 1 : -1 }
}

export function appearanceAt(g: GroupClip, t: number, fps: number, index: number, count: number, edge = edgeAt(g, t, fps)) {
  const out = { shift: 0, depth: 0, lift: 0, scale: 1, opacity: 1, spin: 0, turn: 0, flip: 0 }
  if (!edge) return out
  const { kind, time, stagger, sign, reverse, amount } = edge
  const rank = count > 1 ? (reverse ? count - 1 - index : index) / (count - 1) : 0
  // При отсчёте с конца разность секунд на точной границе кадра может быть +2e-16.
  const phase = (time - rank * stagger) / (1 - stagger)
  const u = phase < 1e-9 ? 0 : phase > 1 - 1e-9 ? 1 : phase
  const left = (1 - u) ** 3, together = (1 - time) ** 3
  out.opacity = smooth(u / (kind === 'fade' ? 1 : 0.62))
  switch (kind) {
    case 'fade': out.scale = 1 - 0.05 * left; break
    case 'trace': out.scale = 1 - 0.72 * left; break
    case 'rise': out.lift = 0.55 * left * sign; out.scale = 1 - 0.18 * left; break
    case 'spin': out.spin = sign * 64 * together; out.scale = 1 - 0.58 * left; break
    case 'assemble': out.lift = (index % 2 ? -1 : 1) * 0.38 * left; out.scale = 1 - 0.68 * left; break
    case 'depth': out.depth = 2.4 * together; out.scale = 1 - 0.6 * left; break
    case 'turn': out.turn = sign * 82 * (g.carousel?.form === 'stack' ? together : left); out.scale = 1 - 0.22 * left; break
    case 'pop': out.scale = 1 - left * (0.8 - 1.04 * Math.sin(u * Math.PI)); break
    case 'orbit': out.scale = 1 - 0.92 * left; out.lift = -0.32 * left; break
    case 'wave': out.lift = sign * 0.72 * (1 - u) ** 2 * Math.cos(u * Math.PI * 2); out.scale = 1 - 0.35 * left; break
    case 'shutter': out.flip = sign * 88 * (g.carousel?.form === 'stack' ? together : left); break
  }
  out.lift *= amount
  out.depth *= amount
  out.spin *= amount
  out.turn = clamp(out.turn * amount, -89, 89)
  out.flip = clamp(out.flip * amount, -89, 89)
  out.scale = Math.max(0.08, 1 + (out.scale - 1) * amount)
  return out
}
