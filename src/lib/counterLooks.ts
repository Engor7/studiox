/// Анимации счётчика: вид и его настройки движения. Текст, формат, шрифт и цвет остаются пользовательскими.
import { COUNTER_EASE } from './counter'
import type { Clip, CounterSettings, Ease, Project, TextClip } from './types'

export type CounterLookId = 'plain' | 'drum' | 'wheel' | 'slot' | 'flow' | 'slide' | 'wave' | 'cube' | 'flip' | 'blur' | 'pop' | 'scramble'
export interface CounterLook { id: CounterLookId; name: string; group: 'count' | 'change'; settings: Partial<CounterSettings>; values: Record<string, number> }

export const COUNTER_LOOK_GROUPS = [
  { id: 'count', name: 'Отсчёт', hint: 'пробегает все числа от «От» до «До»' },
  { id: 'change', name: 'Смена', hint: 'число перетекает из «От» в «До»' },
] as const

export const COUNTER_LOOKS: CounterLook[] = [
  { id: 'plain', name: 'Просто', group: 'count', settings: { mode: 'plain' }, values: {} },
  { id: 'drum', name: 'Барабан', group: 'count', settings: { mode: 'drum' }, values: { countBlur: 0.5, countFade: 0.18 } },
  { id: 'wheel', name: 'Колесо', group: 'count', settings: { mode: 'wheel', wheelAll: false }, values: { countNeighbors: 1, countDepth: 0.7, countBlur: 0.4 } },
  { id: 'slot', name: 'Слот', group: 'count', settings: { mode: 'wheel', wheelAll: true, wheelStagger: true }, values: { countNeighbors: 1, countDepth: 0.85, countBlur: 0.5 } },
  { id: 'flow', name: 'Поток', group: 'change', settings: { mode: 'flow' }, values: { countBlur: 0.5, countFade: 0.18, countStagger: 0 } },
  { id: 'slide', name: 'Сдвиг', group: 'change', settings: { mode: 'slide' }, values: { countBlur: 0.35, countFade: 0.2, countStagger: 0 } },
  { id: 'wave', name: 'Волна', group: 'change', settings: { mode: 'slide' }, values: { countBlur: 0.35, countFade: 0.2, countStagger: 0.6 } },
  { id: 'cube', name: 'Куб', group: 'change', settings: { mode: 'cube', cubeFace: true }, values: { countPerspective: 0.65, countBlur: 0.15, countStagger: 0.15 } },
  { id: 'flip', name: 'Табло', group: 'change', settings: { mode: 'flip', cubeFace: true }, values: { countPerspective: 0.5, countStagger: 0.2 } },
  { id: 'blur', name: 'Проявление', group: 'change', settings: { mode: 'blur' }, values: { countBlur: 0.7, countStagger: 0.15 } },
  { id: 'pop', name: 'Выскок', group: 'change', settings: { mode: 'pop' }, values: { countStagger: 0.35 } },
  { id: 'scramble', name: 'Перебор', group: 'change', settings: { mode: 'scramble' }, values: { countStagger: 0.6 } },
]

export const counterLook = (id: CounterLookId) => COUNTER_LOOKS.find(l => l.id === id)!

/** Какая плитка сейчас выбрана: слот — колесо, где крутятся все; волна — сдвиг с заметной задержкой. */
export function currentLook(c: TextClip): CounterLook {
  const s = c.counter!
  if (s.mode === 'wheel') return counterLook(s.wheelAll ? 'slot' : 'wheel')
  if (s.mode === 'slide') return counterLook((c.props.countStagger?.v as number ?? 0) >= 0.3 ? 'wave' : 'slide')
  return counterLook(s.mode as CounterLookId)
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

/** Цикл плитки: пауза, туда, пауза, обратно. Секунды при 30 к/с. */
export const TILE_LOOP = 4.8
export function tileClip(c: TextClip, look: CounterLookId): TextClip {
  const x = withLook(c, look), change = counterLook(look).group === 'change'
  const [from, to] = change ? [1287, 4950] : [0, 2024], ease: Ease = look === 'slot' ? { kind: 'fn', fn: 'inOutCubic' } : COUNTER_EASE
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
