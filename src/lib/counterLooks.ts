/// Анимации счётчика: вид и его настройки движения. Текст, формат, шрифт и цвет остаются пользовательскими.
import { COUNTER_EASE } from './counter'
import type { Clip, CounterSettings, Ease, Project, TextClip } from './types'

export type CounterLookId = 'tick' | 'spring' | 'fall' | 'count-cube' | 'count-flip' | 'count-blur' | 'count-pop' | 'count-scramble' | 'drum' | 'wheel' | 'slot' | 'plain'
  | 'flow' | 'slide' | 'wave' | 'cube' | 'flip' | 'blur' | 'pop' | 'scramble'
export interface CounterLook { id: CounterLookId; name: string; group: 'count' | 'change'; settings: Partial<CounterSettings>; values: Record<string, number> }

export const COUNTER_LOOK_GROUPS = [
  { id: 'count', name: 'Все числа', hint: 'число бежит от «От» до «До», каждая смена цифры анимирована' },
  { id: 'change', name: 'Сразу к цели', hint: 'число одним переходом перетекает из «От» в «До»' },
] as const

const count = (mode: CounterSettings['mode'], extra: Partial<CounterSettings> = {}): Partial<CounterSettings> => ({ mode, counting: true, direction: 'auto', ...extra })
const change = (mode: CounterSettings['mode'], extra: Partial<CounterSettings> = {}): Partial<CounterSettings> => ({ mode, counting: false, direction: 'auto', ...extra })

export const COUNTER_LOOKS: CounterLook[] = [
  { id: 'tick', name: 'Поток', group: 'count', settings: count('flow'), values: { countTick: 0.45, countBounce: 0, countBlur: 0.45, countFade: 0.2 } },
  { id: 'spring', name: 'Пружина', group: 'count', settings: count('flow'), values: { countTick: 0.6, countBounce: 0.6, countBlur: 0.35, countFade: 0.24 } },
  { id: 'fall', name: 'Падение', group: 'count', settings: count('flow', { direction: 'down' }), values: { countTick: 0.5, countBounce: 0.3, countBlur: 0.4, countFade: 0.2 } },
  { id: 'count-cube', name: 'Куб', group: 'count', settings: count('cube', { cubeFace: true }), values: { countTick: 0.5, countBounce: 0.2, countPerspective: 0.65, countBlur: 0.15 } },
  { id: 'count-flip', name: 'Табло', group: 'count', settings: count('flip', { cubeFace: true }), values: { countTick: 0.4, countPerspective: 0.5 } },
  { id: 'count-blur', name: 'Проявление', group: 'count', settings: count('blur'), values: { countTick: 0.4, countBlur: 0.7 } },
  { id: 'count-pop', name: 'Выскок', group: 'count', settings: count('pop'), values: { countTick: 0.4 } },
  { id: 'count-scramble', name: 'Перебор', group: 'count', settings: count('scramble'), values: { countTick: 0.35 } },
  { id: 'drum', name: 'Барабан', group: 'count', settings: { mode: 'drum', counting: false }, values: { countBlur: 0.5, countFade: 0.18 } },
  { id: 'wheel', name: 'Колесо', group: 'count', settings: { mode: 'wheel', wheelAll: false, counting: false }, values: { countNeighbors: 1, countDepth: 0.7, countBlur: 0.4 } },
  { id: 'slot', name: 'Слот', group: 'count', settings: { mode: 'wheel', wheelAll: true, wheelStagger: true, counting: false }, values: { countNeighbors: 1, countDepth: 0.85, countBlur: 0.5 } },
  { id: 'plain', name: 'Просто', group: 'count', settings: { mode: 'plain', counting: false }, values: {} },
  { id: 'flow', name: 'Поток', group: 'change', settings: change('flow'), values: { countBlur: 0.5, countFade: 0.18, countStagger: 0 } },
  { id: 'slide', name: 'Сдвиг', group: 'change', settings: change('slide'), values: { countBlur: 0.35, countFade: 0.2, countStagger: 0 } },
  { id: 'wave', name: 'Волна', group: 'change', settings: change('slide'), values: { countBlur: 0.35, countFade: 0.2, countStagger: 0.6 } },
  { id: 'cube', name: 'Куб', group: 'change', settings: change('cube', { cubeFace: true }), values: { countPerspective: 0.65, countBlur: 0.15, countStagger: 0.15 } },
  { id: 'flip', name: 'Табло', group: 'change', settings: change('flip', { cubeFace: true }), values: { countPerspective: 0.5, countStagger: 0.2 } },
  { id: 'blur', name: 'Проявление', group: 'change', settings: change('blur'), values: { countBlur: 0.7, countStagger: 0.15 } },
  { id: 'pop', name: 'Выскок', group: 'change', settings: change('pop'), values: { countStagger: 0.35 } },
  { id: 'scramble', name: 'Перебор', group: 'change', settings: change('scramble'), values: { countStagger: 0.6 } },
]

export const counterLook = (id: CounterLookId) => COUNTER_LOOKS.find(l => l.id === id)!
export const lookGroup = (c: TextClip) => currentLook(c).group

/** Выбранная плитка: тот же вид и тот же счёт; среди похожих (Поток, Пружина, Падение) — ближайшая по отскоку, волне и направлению. */
export function currentLook(c: TextClip): CounterLook {
  const s = c.counter!, value = (path: string) => (c.props[path]?.v as number | undefined) ?? 0
  const fits = COUNTER_LOOKS.filter(l => l.settings.mode === s.mode && !!l.settings.counting === !!s.counting && (s.mode !== 'wheel' || l.settings.wheelAll === s.wheelAll))
  const score = (l: CounterLook) => Math.abs((l.values.countBounce ?? 0) - value('countBounce')) + Math.abs((l.values.countStagger ?? 0) - value('countStagger')) + ((l.settings.direction ?? 'auto') === s.direction ? 0 : 1)
  return fits.sort((a, b) => score(a) - score(b))[0] ?? COUNTER_LOOKS.find(l => l.settings.mode === s.mode) ?? counterLook('plain')
}

export interface CounterPreview { clipId: string; look: CounterLookId; progress: number }

/** Примерка живёт только в копии кадра, поэтому не меняет ключи, отмену и экспорт. */
export function previewCounter(clips: Clip[], preview: CounterPreview | null, time: number, project: Project): Clip[] {
  if (!preview) return clips
  const fps = project.fps || 30
  return clips.map(c => c.id !== preview.clipId || c.kind !== 'text' || !c.counter ? c : counterDemo(c, preview.look, preview.progress, fps, time))
}

const withLook = (c: TextClip, look: CounterLookId): TextClip => {
  const { settings, values } = counterLook(look), props = { ...c.props }
  for (const [path, v] of Object.entries(values)) props[path] = { v, keys: [] }
  return { ...c, counter: { ...c.counter!, ...settings }, props }
}

/** Свой слой с выбранной анимацией в момент progress его собственных ключей «Числа». */
export function counterDemo(c: TextClip, look: CounterLookId, progress: number, fps = 30, time = 0): TextClip {
  const x = withLook(c, look), keys = x.props.count.keys
  const a = keys[0]?.f ?? c.animIn, z = keys.at(-1)?.f ?? a, f = a + progress * Math.max(0, z - a)
  return { ...x, start: time - (f - c.animIn) / fps, duration: Math.max(c.duration, (z - c.animIn) / fps + 1) }
}

/** Цикл плитки: пауза, туда, пауза, обратно. Секунды при 30 к/с. Отсчёт со сменами показывает каждую смену и рост ширины через 1 000. */
export const TILE_LOOP = 4.8
export function tileClip(c: TextClip, look: CounterLookId): TextClip {
  const x = withLook(c, look), l = counterLook(look), ticking = !!l.settings.counting
  const [from, to] = l.group === 'change' ? [1287, 4950] : ticking ? [988, 1006] : [0, 2024]
  const ease: Ease = look === 'slot' ? { kind: 'fn', fn: 'inOutCubic' } : ticking ? { kind: 'linear' } : COUNTER_EASE
  const key = (id: string, f: number, v: number) => ({ id, f, v, ease })
  return {
    ...x, start: 0, duration: TILE_LOOP + 1, animIn: 0, uppercase: false, align: 'center', enter: null, exit: null, textPath: 'none',
    counter: { ...x.counter!, format: 'number', prefix: '', suffix: '', decimals: 0, minDigits: 1, separator: 'space' },
    props: { ...x.props, fontSize: { v: 40, keys: [] }, strokeWidth: { v: 0, keys: [] }, letterSpacing: { v: 0, keys: [] },
      count: { v: from, keys: [key('a', 12, from), key('b', 60, to), key('c', 84, to), key('d', 132, from)] } },
  }
}

/** Доля своего отрезка для примерки на холсте по тому же циклу, что у плитки: туда и пауза. */
export const tileProgress = (phase: number) => Math.max(0, Math.min(1, (phase - 0.4) / 1.6))
