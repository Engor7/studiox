/// Счётчик без памяти между кадрами: формат, разряды одометра и события потока на общей шкале ключей.
import { baseAt, keyTime, lfAt, numAt } from './anim'
import { hasBehaviors } from './behaviors'
import { evalEase } from './ease'
import type { CounterSettings, Ease, Key, TextClip } from './types'

export const COUNTER_DEFAULTS: CounterSettings = { mode: 'plain', decimals: 0, separator: 'space', prefix: '', suffix: '', minDigits: 1, direction: 'auto' }
export const COUNTER_EASE: Ease = { kind: 'fn', fn: 'outCubic' }
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v))
const mod = (v: number, n: number) => ((v % n) + n) % n
const finite = (v: number) => Number.isFinite(v) ? clamp(v, -1e14, 1e14) : 0

export function reviveCounter(raw: unknown): CounterSettings | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const integer = (v: unknown, fallback: number, max: number) => typeof v === 'number' && Number.isFinite(v) ? Math.round(clamp(v, 0, max)) : fallback
  return {
    mode: r.mode === 'drum' || r.mode === 'flow' ? r.mode : 'plain',
    decimals: integer(r.decimals, 0, 6), minDigits: Math.max(1, integer(r.minDigits, 1, 15)),
    separator: r.separator === 'comma' || r.separator === 'dot' || r.separator === 'none' ? r.separator : 'space',
    prefix: typeof r.prefix === 'string' ? r.prefix.slice(0, 500) : '', suffix: typeof r.suffix === 'string' ? r.suffix.slice(0, 500) : '',
    direction: r.direction === 'up' || r.direction === 'down' ? r.direction : 'auto',
  }
}

export interface CounterToken { id: string; text: string; place?: number }

export function counterTokens(value: number, s: CounterSettings): CounterToken[] {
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
  if (!s || s.mode !== 'drum') return s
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
  return c.counter?.mode === 'flow' && keys.length ? keys[eventIndex(keys, f)].v as number : baseAt(c, 'count', f) as number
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
}

export function counterAt(c: TextClip, t: number, fps: number, through = Infinity): CounterState | null {
  const s = counterSettings(c)
  if (!s) return null
  const keys = c.props.count?.keys ?? [], f = lfAt(c, t, fps)
  const value = finite(numAt(c, 'count', t, fps)), before = finite(numAt(c, 'count', t - 0.5 / fps, fps)), after = finite(numAt(c, 'count', t + 0.5 / fps, fps))
  let from = value, to = value, timeProgress = 1, progress = 1, progressBefore = 1, progressAfter = 1, opacity = 1, direction = Math.sign(after - before)
  let previous: CounterState | undefined
  if (s.mode === 'flow' && keys.length) {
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
  const moving = s.mode === 'flow' ? timeProgress < 1 && (from !== to || !!previous) : s.mode === 'drum' && value !== after && (inKeys || hasBehaviors(c.props.count))
  return { ...(previous ? { previous } : {}), mode: s.mode, settings: s, text: b.map(t => t.text).join(''), from: a, to: b, timeProgress, progress, progressBefore, progressAfter, opacity, direction, value, before, after,
    blur: clamp(numAt(c, 'countBlur', t, fps, 0.65)), fade: clamp(numAt(c, 'countFade', t, fps, 0.18), 0, 0.5), moving }
}

export function flowPosition(from: number, to: number, direction: number, progress: number) {
  const distance = direction < 0 ? -mod(from - to, 10) : mod(to - from, 10)
  return from + distance * progress
}

export const counterRange = (c: TextClip, fps: number) => {
  const keys = c.props.count?.keys ?? [], a = keys[0], b = keys.at(-1)
  return { from: (a?.v ?? c.props.count?.v ?? 0) as number, to: (b?.v ?? c.props.count?.v ?? 1000) as number, duration: a && b ? (b.f - a.f) / fps : 2, ease: a?.ease ?? COUNTER_EASE }
}
