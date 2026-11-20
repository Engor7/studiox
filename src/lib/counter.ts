/// Счётчик без памяти между кадрами: формат, разряды одометра и события потока на общей шкале ключей.
import { baseAt, colorAt, keyTime, lfAt, numAt } from './anim'
import { colorToCss } from './props'
import { hasBehaviors } from './behaviors'
import { evalEase } from './ease'
import type { CounterSettings, Ease, Key, TextClip } from './types'

export const COUNTER_DEFAULTS: CounterSettings = { mode: 'plain', format: 'number', hours: false, tenths: false, compactLocale: 'ru', wheelAll: false, wheelStagger: true, cubeFace: true, decimals: 0, separator: 'space', prefix: '', suffix: '', minDigits: 1, direction: 'auto' }
export const COUNTER_EASE: Ease = { kind: 'fn', fn: 'outCubic' }
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v))
const mod = (v: number, n: number) => ((v % n) + n) % n
const finite = (v: number) => Number.isFinite(v) ? clamp(v, -1e14, 1e14) : 0

export function reviveCounter(raw: unknown): CounterSettings | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const integer = (v: unknown, fallback: number, max: number) => typeof v === 'number' && Number.isFinite(v) ? Math.round(clamp(v, 0, max)) : fallback
  return {
    mode: r.mode === 'drum' || r.mode === 'flow' || r.mode === 'wheel' || r.mode === 'cube' ? r.mode : 'plain',
    format: r.format === 'time' || r.format === 'compact' ? r.format : 'number', hours: r.hours === true, tenths: r.tenths === true,
    compactLocale: r.compactLocale === 'en' ? 'en' : 'ru', wheelAll: r.wheelAll === true, wheelStagger: r.wheelStagger !== false, cubeFace: r.cubeFace !== false,
    decimals: integer(r.decimals, 0, 6), minDigits: Math.max(1, integer(r.minDigits, 1, 15)),
    separator: r.separator === 'comma' || r.separator === 'dot' || r.separator === 'none' ? r.separator : 'space',
    prefix: typeof r.prefix === 'string' ? r.prefix.slice(0, 500) : '', suffix: typeof r.suffix === 'string' ? r.suffix.slice(0, 500) : '',
    direction: r.direction === 'up' || r.direction === 'down' ? r.direction : 'auto',
  }
}

export interface CounterToken { id: string; text: string; place?: number; divisor?: number; radix?: number }

export const isEventCounter = (s: CounterSettings) => s.mode === 'flow' || s.mode === 'cube'

function compactValue(value: number, s: CounterSettings) {
  const powers = [1e9, 1e6, 1e3], i = powers.findIndex(n => Math.abs(value) >= n)
  if (i < 0) return { value, suffix: '', decimals: 0 }
  let at = i, v = value / powers[at]
  if (Math.abs(Number(v.toFixed(1))) >= 1000 && at > 0) v = value / powers[--at]
  return { value: v, suffix: (s.compactLocale === 'en' ? ['B', 'M', 'K'] : ['Млрд', 'М', 'К'])[at], decimals: Number.isInteger(Number(v.toFixed(1))) ? 0 : 1 }
}

function timeTokens(value: number, s: CounterSettings): CounterToken[] {
  const units = Math.floor(Math.abs(value) * (s.tenths ? 10 : 1) + 1e-7), seconds = s.tenths ? Math.floor(units / 10) : units
  const hours = s.hours || seconds >= 3600, out: CounterToken[] = []
  const push = (text: string, id: string, divisor?: number, radix?: number) => out.push({ text, id, ...(divisor === undefined ? {} : { divisor, radix: radix ?? 10, place: Math.log10(divisor) }) })
  const field = (n: number, id: string, divisor: number, padded: boolean, tensRadix = 10) => {
    const text = String(n).padStart(padded ? 2 : 1, '0')
    ;[...text].forEach((d, i) => push(d, `${id}${text.length - i - 1}`, divisor * 10 ** (text.length - i - 1), text.length - i === 2 ? tensRadix : 10))
  }
  ;[...s.prefix].forEach((d, i) => push(d, `p${i}`))
  if (value < 0 && units) push('−', 'sign')
  if (hours) { field(Math.floor(seconds / 3600), 'h', 3600, false); push(':', 'hm') }
  field(hours ? Math.floor(seconds / 60) % 60 : Math.floor(seconds / 60), 'm', 60, hours, hours ? 6 : 10)
  push(':', 'ms'); field(seconds % 60, 's', 1, true, 6)
  if (s.tenths) { push(',', 'decimal'); push(String(units % 10), 'tenth', 0.1) }
  ;[...s.suffix].forEach((d, i) => push(d, `sfx${i}`))
  return out
}

export function counterTokens(value: number, s: CounterSettings): CounterToken[] {
  if (s.format === 'time') return timeTokens(finite(value), s)
  if (s.format === 'compact') {
    const v = compactValue(finite(value), s)
    return counterTokens(v.value, { ...s, format: 'number', decimals: v.decimals, minDigits: 1, separator: 'none', suffix: v.suffix + s.suffix })
  }
  const v = finite(value), parts = Math.abs(v).toFixed(s.decimals).split('.')
  const integer = parts[0].padStart(s.minDigits, '0'), tokens: CounterToken[] = []
  const chars = (text: string, prefix: string) => [...text].forEach((c, i) => tokens.push({ id: `${prefix}${i}`, text: c }))
  chars(s.prefix, 'p')
  if (v < 0 && Number(Math.abs(v).toFixed(s.decimals)) !== 0) tokens.push({ id: 'sign', text: '−' })
  const separator = { space: ' ', comma: ',', dot: '.', none: '' }[s.separator]
  for (let i = 0; i < integer.length; i++) {
    const place = integer.length - i - 1
    tokens.push({ id: `d${place}`, text: integer[i], place })
    if (separator && place > 0 && place % 3 === 0 && (s.mode === 'drum' || place < parts[0].length)) tokens.push({ id: `g${place}`, text: separator })
  }
  if (s.decimals) {
    tokens.push({ id: 'decimal', text: s.separator === 'comma' ? '.' : ',' })
    for (let i = 0; i < s.decimals; i++) tokens.push({ id: `d${-i - 1}`, text: parts[1][i], place: -i - 1 })
  }
  chars(s.suffix, 's')
  return tokens
}

export const formatCounter = (value: number, s: CounterSettings = COUNTER_DEFAULTS) => counterTokens(value, s).map(t => t.text).join('')

export function counterSettings(c: TextClip): CounterSettings | null {
  const s = c.counter
  if (!s || s.format !== 'number' || s.mode !== 'drum' && !(s.mode === 'wheel' && s.wheelAll)) return s
  const values = [c.props.count?.v ?? 0, ...(c.props.count?.keys ?? []).map(k => k.v)]
  return { ...s, minDigits: Math.max(s.minDigits, ...values.map(v => Math.abs(finite(v as number)).toFixed(s.decimals).split('.')[0].length)) }
}

function eventIndex(keys: Key[], f: number, through = Infinity) {
  let i = Math.min(keys.length - 1, through)
  while (i > 0 && keys[i].f > f) i--
  return i
}

/** В потоке ключ — событие: поле показывает его цель, а не интерполированное число между событиями. */
export function counterValueAtFrame(c: TextClip, f: number): number {
  const keys = c.props.count?.keys ?? []
  return c.counter && isEventCounter(c.counter) && keys.length ? keys[eventIndex(keys, f)].v as number : baseAt(c, 'count', f) as number
}

/** Разряд щёлкает в момент переноса, а не ползёт всю сотню/тысячу. Позиция не свёрнута: скорость видна и после многих оборотов. */
export function drumPosition(value: number, place: number, decimals: number) {
  const scaled = Math.abs(value) * 10 ** decimals, factor = 10 ** (place + decimals)
  const whole = Math.floor(scaled / factor), carry = Math.max(0, mod(scaled, factor) - factor + 1)
  return whole + carry
}

export interface CounterState {
  previous?: CounterState
  mode: CounterSettings['mode']
  settings: CounterSettings
  text: string
  from: CounterToken[]
  to: CounterToken[]
  timeProgress: number
  progress: number
  progressBefore: number
  progressAfter: number
  opacity: number
  direction: number
  value: number
  before: number
  after: number
  blur: number
  fade: number
  moving: boolean
  neighbors: number
  depth: number
  perspective: number
  faceColor: string
  faceRadius: number
  spin?: { from: number; to: number; elapsed: number; duration: number; ease: Ease; halfFrame: number }
}

export const counterNeedsRaster = (s?: CounterState) => !!s && (s.moving || s.mode === 'wheel' && s.neighbors > 0 || s.mode === 'cube' && s.settings.cubeFace)

export function counterAt(c: TextClip, t: number, fps: number, through = Infinity): CounterState | null {
  const s = counterSettings(c)
  if (!s) return null
  const keys = c.props.count?.keys ?? [], f = lfAt(c, t, fps)
  const value = finite(numAt(c, 'count', t, fps)), before = finite(numAt(c, 'count', t - 0.5 / fps, fps)), after = finite(numAt(c, 'count', t + 0.5 / fps, fps))
  let from = value, to = value, timeProgress = 1, progress = 1, progressBefore = 1, progressAfter = 1, opacity = 1, direction = Math.sign(after - before)
  let previous: CounterState | undefined
  if (isEventCounter(s) && keys.length) {
    const i = eventIndex(keys, f, through)
    to = keys[i].v as number
    from = i > 0 ? keys[i - 1].v as number : to
    const seconds = Math.max(1 / fps, numAt(c, 'countTime', keyTime(c, keys[i].f, fps), fps, 0.75))
    const elapsed = (f - keys[i].f) / fps
    const u = i > 0 ? clamp(elapsed / seconds) : 1
    timeProgress = u
    // Первая кривая ключей управляет подходом к следующему значению, как и у обычного свойства.
    progress = u >= 1 ? 1 : evalEase(keys[Math.max(0, i - 1)].ease, u)
    const ease = keys[Math.max(0, i - 1)].ease, half = 0.5 / Math.max(1, seconds * fps)
    progressBefore = evalEase(ease, clamp(u - half)); progressAfter = evalEase(ease, clamp(u + half))
    opacity = i > 0 ? 1 - (1 - clamp(elapsed / Math.min(seconds, 0.35))) ** 3 : 1
    direction = s.direction === 'up' ? 1 : s.direction === 'down' ? -1 : Math.sign(to - from)
    // Частые события подхватывают незаконченный переход в его текущем положении.
    if (i > 1 && u < 1) {
      const prior = counterAt(c, keyTime(c, keys[i].f, fps), fps, i - 1)
      if (prior?.moving) previous = prior
    }
  }
  const tokens = (n: number) => counterTokens(n, s).map(token => c.uppercase ? { ...token, text: token.text.toUpperCase() } : token)
  const a = tokens(from), b = tokens(to)
  const inKeys = keys.length > 1 && f > keys[0].f && f < keys.at(-1)!.f
  // Пружина пересекает цель до конца перехода: это ещё движение, даже если значение кривой ровно 1.
  let spin: CounterState['spin']
  if (s.mode === 'wheel' && s.wheelAll && keys.length > 1) {
    const i = Math.min(keys.length - 2, eventIndex(keys, f))
    const a = keys[i], z = keys[i + 1]
    spin = { from: a.v as number, to: z.v as number, elapsed: (f - a.f) / fps, duration: (z.f - a.f) / fps, ease: a.ease, halfFrame: 0.5 / fps }
  }
  const moving = isEventCounter(s) ? timeProgress < 1 && (from !== to || !!previous) : (s.mode === 'drum' || s.mode === 'wheel') && (value !== after || !!spin && spin.elapsed > 0 && spin.elapsed < spin.duration) && (inKeys || hasBehaviors(c.props.count))
  return { ...(previous ? { previous } : {}), mode: s.mode, settings: s, text: b.map(t => t.text).join(''), from: a, to: b, timeProgress, progress, progressBefore, progressAfter, opacity, direction, value, before, after,
    blur: clamp(numAt(c, 'countBlur', t, fps, 0.65)), fade: clamp(numAt(c, 'countFade', t, fps, 0.18), 0, 0.5), moving,
    neighbors: Math.round(clamp(numAt(c, 'countNeighbors', t, fps, 1), 0, 2)), depth: clamp(numAt(c, 'countDepth', t, fps, 0.7)), perspective: clamp(numAt(c, 'countPerspective', t, fps, 0.65)),
    faceColor: colorToCss(colorAt(c, 'countFaceColor', t, fps)), faceRadius: clamp(numAt(c, 'countFaceRadius', t, fps, 0.12), 0, 0.5), ...(spin ? { spin } : {}) }
}

/** Для времени перенос идёт по основанию 60; сокращения вращают уже отформатированную мантиссу. */
export function tokenPosition(value: number, token: CounterToken, s: CounterSettings) {
  if (s.format === 'time') {
    const step = s.tenths ? 0.1 : 1, divisor = token.divisor ?? 1, v = Math.abs(value) + 1e-7
    const whole = Math.floor(v / divisor), carry = Math.max(0, mod(v, divisor) - divisor + step) / step
    return whole + carry
  }
  if (s.format === 'compact') {
    const v = compactValue(value, s)
    return drumPosition(v.value, token.place!, v.decimals)
  }
  return drumPosition(value, token.place!, s.decimals)
}

/** Каждая колонка делает полные обороты и мягко встаёт; задержка остановки определяется её местом слева. */
export function spinningPosition(state: CounterState, token: CounterToken, rank: number, count: number, offset = 0) {
  const s = state.spin!
  const end = s.duration * (state.settings.wheelStagger ? 0.6 + 0.4 * rank / Math.max(1, count - 1) : 1)
  const u = clamp((s.elapsed + offset) / Math.max(1e-5, end)), a = counterTokens(s.from, state.settings).find(t => t.id === token.id)
  const z = counterTokens(s.to, state.settings).find(t => t.id === token.id)
  const from = Number(a?.text ?? '0'), to = Number(z?.text ?? '0'), radix = token.radix ?? 10
  const direction = state.settings.direction === 'down' ? -1 : state.settings.direction === 'up' ? 1 : Math.sign(s.to - s.from) || 1
  const distance = direction * (radix * (2 + rank) + mod(direction * (to - from), radix))
  return from + distance * (u >= 1 ? 1 : evalEase(s.ease, u))
}

export function flowPosition(from: number, to: number, direction: number, progress: number, radix = 10) {
  const distance = direction < 0 ? -mod(from - to, radix) : mod(to - from, radix)
  return from + distance * progress
}

export const counterRange = (c: TextClip, fps: number) => {
  const keys = c.props.count?.keys ?? [], a = keys[0], b = keys.at(-1)
  return { from: (a?.v ?? c.props.count?.v ?? 0) as number, to: (b?.v ?? c.props.count?.v ?? 1000) as number, duration: a && b ? (b.f - a.f) / fps : 2, ease: a?.ease ?? COUNTER_EASE }
}
