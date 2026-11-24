/// Счётчик без памяти между кадрами: формат, разряды одометра и события потока на общей шкале ключей.
import { colorAt, lfAt, numAt } from './anim'
import { colorToCss } from './props'
import { hasBehaviors } from './behaviors'
import { evalEase } from './ease'
import type { CounterSettings, Ease, Key, TextClip } from './types'

export const COUNTER_DEFAULTS: CounterSettings = { mode: 'plain', format: 'number', hours: false, tenths: false, compactLocale: 'ru', wheelAll: false, wheelStagger: true, cubeFace: true, decimals: 0, separator: 'space', prefix: '', suffix: '', minDigits: 1, direction: 'auto', counting: false, enabled: true }
export const COUNTER_EASE: Ease = { kind: 'fn', fn: 'outCubic' }
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v))
const mod = (v: number, n: number) => ((v % n) + n) % n
const finite = (v: number) => Number.isFinite(v) ? clamp(v, -1e14, 1e14) : 0

const MODES: CounterSettings['mode'][] = ['plain', 'drum', 'wheel', 'flow', 'slide', 'cube', 'flip', 'blur', 'pop', 'scramble']

export function reviveCounter(raw: unknown): CounterSettings | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const integer = (v: unknown, fallback: number, max: number) => typeof v === 'number' && Number.isFinite(v) ? Math.round(clamp(v, 0, max)) : fallback
  return {
    ...(typeof r.seed === 'number' && Number.isFinite(r.seed) ? { seed: r.seed >>> 0 } : {}),
    mode: typeof r.mode === 'string' && (MODES as string[]).includes(r.mode) ? r.mode as CounterSettings['mode'] : 'plain',
    format: r.format === 'time' || r.format === 'compact' ? r.format : 'number', hours: r.hours === true, tenths: r.tenths === true,
    compactLocale: r.compactLocale === 'en' ? 'en' : 'ru', wheelAll: r.wheelAll === true, wheelStagger: r.wheelStagger !== false, cubeFace: r.cubeFace !== false,
    decimals: integer(r.decimals, 0, 6), minDigits: Math.max(1, integer(r.minDigits, 1, 15)),
    separator: r.separator === 'comma' || r.separator === 'dot' || r.separator === 'none' ? r.separator : 'space',
    prefix: typeof r.prefix === 'string' ? r.prefix.slice(0, 500) : '', suffix: typeof r.suffix === 'string' ? r.suffix.slice(0, 500) : '',
    direction: r.direction === 'up' || r.direction === 'down' ? r.direction : 'auto', counting: r.counting === true, enabled: r.enabled !== false,
  }
}

export interface CounterToken { id: string; text: string; place?: number; divisor?: number; radix?: number }

/** Переходы ведут число из «От» в «До» за отрезок между ключами; остальные виды пробегают все значения. */
export const TRANSITION_MODES: CounterSettings['mode'][] = ['flow', 'slide', 'cube', 'flip', 'blur', 'pop', 'scramble']
export const isTransitionCounter = (s: CounterSettings) => !s.counting && TRANSITION_MODES.includes(s.mode)
/** Отсчёт с анимацией смены: число бежит по ключам, каждая смена цифры перетекает за «Время смены». */
export const COUNTING_STYLES: CounterSettings['mode'][] = ['flow', 'cube', 'flip', 'blur', 'pop', 'scramble']
export const isTickCounter = (s: CounterSettings) => s.counting && COUNTING_STYLES.includes(s.mode)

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
  const s = c.counter?.enabled === false ? null : c.counter
  // Барабан и колесо держат все разряды с начала: цифры не выскакивают на переносе, ширина не скачет.
  if (!s || s.format !== 'number' || s.mode !== 'drum' && s.mode !== 'wheel') return s
  const values = [c.props.count?.v ?? 0, ...(c.props.count?.keys ?? []).map(k => k.v)]
  return { ...s, minDigits: Math.max(s.minDigits, ...values.map(v => Math.abs(finite(v as number)).toFixed(s.decimals).split('.')[0].length)) }
}

function eventIndex(keys: Key[], f: number) {
  let i = keys.length - 1
  while (i > 0 && keys[i].f > f) i--
  return i
}

/** Разряд щёлкает в момент переноса, а не ползёт всю сотню/тысячу. Позиция не свёрнута: скорость видна и после многих оборотов. */
export function drumPosition(value: number, place: number, decimals: number) {
  const scaled = Math.abs(value) * 10 ** decimals, factor = 10 ** (place + decimals)
  const whole = Math.floor(scaled / factor), carry = Math.max(0, mod(scaled, factor) - factor + 1)
  return whole + carry
}

export interface CounterState {
  mode: CounterSettings['mode']
  settings: CounterSettings
  text: string
  from: CounterToken[]
  to: CounterToken[]
  /** Доля отрезка между ключами (переходы) и её значение по кривой — для ширины числа */
  timeProgress: number
  progress: number
  ease: Ease
  /** Полкадра в долях отрезка: скорость цифры для смаза */
  half: number
  stagger: number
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
  /** Целый кадр слоя и зерно: перебор цифр детерминирован */
  frame: number
  seed: number
  spin?: { from: number; to: number; elapsed: number; duration: number; ease: Ease; halfFrame: number }
  /** Отсчёт со сменами: положение цифры (целое — стоит) и скорость в цифрах за кадр */
  ticks?: Record<string, { pos: number; vel: number }>
}

export const hasCounterFace = (s: CounterSettings) => (s.mode === 'cube' || s.mode === 'flip') && s.cubeFace
export const counterNeedsRaster = (s?: CounterState) => !!s && (s.moving || s.mode === 'wheel' && s.neighbors > 0 || hasCounterFace(s.settings))

const hash = (text: string) => { let h = 2166136261; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619); return h >>> 0 }

/** Сколько раз разряд сменился с нуля: остаток по основанию — цифра на экране. Округление то же, что в строке. */
export function digitWhole(value: number, token: CounterToken, s: CounterSettings) {
  if (s.format === 'time') return Math.floor((Math.abs(value) + 1e-7) / (token.divisor ?? 1))
  const v = s.format === 'compact' ? compactValue(value, s) : { value, decimals: s.decimals }
  return Math.floor(Math.round(Math.abs(v.value) * 10 ** v.decimals) / 10 ** (token.place! + v.decimals))
}

/** Кривая смены цифры: мягкий подход, с «Отскоком» — перелёт и возврат. */
const tickEase = (u: number, k: number) => u <= 0 ? 0 : u >= 1 ? 1 : 1 + (k + 1) * (u - 1) ** 3 + k * (u - 1) ** 2
const tickSlope = (u: number, k: number) => u <= 0 || u >= 1 ? 0 : 3 * (k + 1) * (u - 1) ** 2 + 2 * k * (u - 1)

/** Без памяти между кадрами: каждая смена разряда за последние T секунд добавляет свой плавный шаг.
 *  Редкие смены — отдельные перетекания, частые складываются в ровное вращение без рывков назад. */
function tickPositions(c: TextClip, s: CounterSettings, tokens: CounterToken[], t: number, fps: number, T: number, bounce: number) {
  const N = 24, times = Array.from({ length: N + 1 }, (_, j) => t - T * (1 - j / N)), values = times.map(x => finite(numAt(c, 'count', x, fps)))
  const out: Record<string, { pos: number; vel: number }> = {}
  for (const token of tokens) {
    if (token.place === undefined || out[token.id]) continue
    const whole = (v: number) => digitWhole(v, token, s), ws = values.map(whole)
    let pos = ws[N], vel = 0
    for (let j = 0; j < N; j++) {
      const d = ws[j + 1] - ws[j]
      if (!d) continue
      let at = (times[j] + times[j + 1]) / 2
      if (Math.abs(d) === 1) {
        let lo = times[j], hi = times[j + 1]
        for (let k = 0; k < 11; k++) { const m = (lo + hi) / 2; if (whole(finite(numAt(c, 'count', m, fps))) === ws[j]) lo = m; else hi = m }
        at = hi
      }
      const u = (t - at) / T
      pos -= d * (1 - tickEase(u, bounce)); vel += d * tickSlope(u, bounce) / T / fps
    }
    out[token.id] = { pos, vel }
  }
  return out
}

export function counterAt(c: TextClip, t: number, fps: number): CounterState | null {
  const s = counterSettings(c)
  if (!s) return null
  const keys = c.props.count?.keys ?? [], f = lfAt(c, t, fps)
  const value = finite(numAt(c, 'count', t, fps)), before = finite(numAt(c, 'count', t - 0.5 / fps, fps)), after = finite(numAt(c, 'count', t + 0.5 / fps, fps))
  let from = value, to = value, timeProgress = 1, progress = 1, half = 0, ease: Ease = COUNTER_EASE, direction = Math.sign(after - before)
  if (isTransitionCounter(s) && keys.length) {
    // Переход занимает весь отрезок между соседними ключами: «От — До — Длительность» значат одно и то же во всех видах.
    const i = eventIndex(keys, f), a = keys[i], z = keys[i + 1]
    from = to = a.v as number
    if (z && f > a.f && f < z.f) {
      to = z.v as number; timeProgress = (f - a.f) / (z.f - a.f); ease = a.ease
      progress = evalEase(ease, timeProgress); half = 0.5 / Math.max(1, z.f - a.f)
    } else if (z && f >= z.f) from = to = z.v as number
    direction = s.direction === 'up' ? 1 : s.direction === 'down' ? -1 : Math.sign(to - from)
  }
  const tokens = (n: number) => counterTokens(n, s).map(token => c.uppercase ? { ...token, text: token.text.toUpperCase() } : token)
  let ticks: CounterState['ticks']
  if (isTickCounter(s)) {
    // Смены за последнее «Время смены» ещё идут: появившийся старший разряд проявляется и раздвигает число вместе со своей сменой.
    const T = clamp(numAt(c, 'countTick', t, fps, 0.45), 0.08, 2), bounce = s.mode === 'flow' || s.mode === 'cube' ? clamp(numAt(c, 'countBounce', t, fps, 0)) * 2.6 : 0
    const prev = finite(numAt(c, 'count', t - T, fps)), now = tokens(to), old = tokens(prev)
    ticks = tickPositions(c, s, [...now, ...old], t, fps, T, bounce)
    const presence = (id: string) => clamp(ticks![id]?.pos ?? 0)
    if (s.format === 'number') {
      // Ширина растёт на один разряд за раз: «до» — то же число без проявляющегося старшего разряда (или с исчезающим).
      const n = now.filter(x => x.place !== undefined && x.place >= 0).length, sign = to < 0 ? -1 : 1
      if (n >= s.minDigits && presence(`d${n}`) > 0) { from = sign * 10 ** n; progress = 1 - presence(`d${n}`) }
      else if (n - 1 >= s.minDigits && presence(`d${n - 1}`) < 1) { from = sign * (10 ** (n - 1) - 1); progress = presence(`d${n - 1}`) }
    } else {
      const ids = new Set(now.map(x => x.id)), olds = new Set(old.map(x => x.id))
      const changed = [...now.filter(x => !olds.has(x.id)), ...old.filter(x => !ids.has(x.id))].filter(x => x.place !== undefined)
      const top = changed.sort((x, y) => (y.divisor ?? 10 ** y.place!) - (x.divisor ?? 10 ** x.place!))[0]
      if (top) { from = prev; progress = ids.has(top.id) ? presence(top.id) : 1 - presence(top.id) }
    }
    timeProgress = progress
    direction = s.direction === 'up' ? 1 : s.direction === 'down' ? -1 : Math.sign(to - prev) || 1
  }
  const a = tokens(from), b = tokens(to)
  const inKeys = keys.length > 1 && f > keys[0].f && f < keys.at(-1)!.f
  // Пружина пересекает цель до конца перехода: это ещё движение, даже если значение кривой ровно 1.
  let spin: CounterState['spin']
  if (s.mode === 'wheel' && s.wheelAll && keys.length > 1) {
    const i = Math.min(keys.length - 2, eventIndex(keys, f))
    const a = keys[i], z = keys[i + 1]
    // Пауза между одинаковыми ключами — стоящие колонки, а не лишние обороты.
    if (a.v !== z.v) spin = { from: a.v as number, to: z.v as number, elapsed: (f - a.f) / fps, duration: (z.f - a.f) / fps, ease: a.ease, halfFrame: 0.5 / fps }
  }
  const moving = ticks ? progress < 1 || Object.values(ticks).some(x => Math.abs(x.pos - Math.round(x.pos)) > 1e-7 || x.vel !== 0) : isTransitionCounter(s) ? timeProgress < 1 && from !== to : (s.mode === 'drum' || s.mode === 'wheel') && (value !== after || !!spin && spin.elapsed > 0 && spin.elapsed < spin.duration) && (inKeys || hasBehaviors(c.props.count))
  return { mode: s.mode, settings: s, text: b.map(t => t.text).join(''), from: a, to: b, timeProgress, progress, ease, half, direction, value, before, after,
    stagger: clamp(numAt(c, 'countStagger', t, fps, 0)), blur: clamp(numAt(c, 'countBlur', t, fps, 0.65)), fade: clamp(numAt(c, 'countFade', t, fps, 0.18), 0, 0.5), moving,
    neighbors: Math.round(clamp(numAt(c, 'countNeighbors', t, fps, 1), 0, 2)), depth: clamp(numAt(c, 'countDepth', t, fps, 0.7)), perspective: clamp(numAt(c, 'countPerspective', t, fps, 0.65)),
    faceColor: colorToCss(colorAt(c, 'countFaceColor', t, fps)), faceRadius: clamp(numAt(c, 'countFaceRadius', t, fps, 0.12), 0, 0.5), frame: Math.floor(f + 1e-6), seed: s.seed ?? hash(c.id), ...(spin ? { spin } : {}), ...(ticks ? { ticks } : {}) }
}

/** Доля перехода одной цифры: «Волна» сдвигает начало слева направо, каждая цифра идёт своё окно. */
export function cellProgress(u: number, rank: number, count: number, stagger: number) {
  const spread = count > 1 ? stagger * 0.75 : 0
  return clamp((u - spread * rank / Math.max(1, count - 1)) / (1 - spread))
}

/** Цифра перебора: меняется 15 раз в секунду при 30 к/с, от кадра, места и слоя — без памяти. */
export const scrambleDigit = (state: CounterState, id: string, radix = 10) => hash(`${state.seed}|${id}|${Math.floor(state.frame / 2)}`) % radix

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

/** Текст счётчика пишется целиком: первое число в нём — «До», всё вокруг — текст перед и после. */
export function parseCounterText(text: string, s: CounterSettings): { prefix: string; suffix: string; value?: number; decimals?: number; separator?: CounterSettings['separator'] } {
  const time = s.format === 'time' && /\d+(?::\d{1,2}){1,2}(?:[.,]\d)?/.exec(text)
  if (time) {
    const [main, tenth] = time[0].split(/[.,]/), parts = main.split(':').map(Number)
    const value = parts.reduce((a, v) => a * 60 + v, 0) + (tenth ? Number(tenth) / 10 : 0)
    return { prefix: text.slice(0, time.index), suffix: text.slice(time.index + time[0].length), value }
  }
  const m = /[−-]?\d(?:[\d   ,.]*\d)?/.exec(text)
  if (!m) return { prefix: text, suffix: '' }
  let raw = m[0], sign = 1
  if (/^[−-]/.test(raw)) { sign = -1; raw = raw.slice(1) }
  const spaced = /[   ]/.test(raw), body = raw.replace(/[   ]/g, '')
  let decimal = '', thousands = ''
  const last = Math.max(body.lastIndexOf(','), body.lastIndexOf('.'))
  if (last >= 0) {
    const mark = body[last], count = body.split(mark).length - 1, other = mark === ',' ? '.' : ','
    if (body.includes(other)) { decimal = mark; thousands = other }
    else if (count > 1) thousands = mark
    else {
      const after = body.length - last - 1, beforeText = body.slice(0, last)
      if (after === 3 && beforeText.length <= 3 && beforeText !== '0') thousands = mark
      else decimal = mark
    }
  }
  const [intPart, frac = ''] = decimal ? body.split(decimal) : [body]
  const digits = intPart.replace(/[.,]/g, '')
  const value = sign * Number(`${digits}.${frac || '0'}`)
  let suffix = text.slice(m.index + m[0].length)
  let scaled = value
  if (s.format === 'compact') {
    const unit = /^(Млрд|М|К|B|M|K)/.exec(suffix)
    if (unit) { scaled = value * ({ Млрд: 1e9, B: 1e9, М: 1e6, M: 1e6, К: 1e3, K: 1e3 } as Record<string, number>)[unit[1]]; suffix = suffix.slice(unit[1].length) }
  }
  const separator = digits.length < 4 ? undefined : spaced ? 'space' : thousands === ',' ? 'comma' : thousands === '.' ? 'dot' : 'none'
  return { prefix: text.slice(0, m.index), suffix, value: scaled, ...(s.format === 'number' ? { decimals: Math.min(6, frac.length), ...(separator ? { separator } : {}) } : {}) }
}
