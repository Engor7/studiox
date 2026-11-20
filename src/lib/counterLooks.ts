/// Шесть законченных видов. Шрифт, краска текста и выбранный цвет грани принадлежат пользователю.
import { COUNTER_DEFAULTS, counterRange } from './counter'
import type { Clip, CounterSettings, Project, TextClip } from './types'

export type CounterLookId = 'odometer' | 'flow' | 'cash' | 'lock' | 'cubes' | 'timer'
export const COUNTER_LOOKS: { id: CounterLookId; name: string }[] = [
  { id: 'odometer', name: 'Одометр' }, { id: 'flow', name: 'Поток' }, { id: 'cash', name: 'Касса' },
  { id: 'lock', name: 'Замок' }, { id: 'cubes', name: 'Кубики' }, { id: 'timer', name: 'Таймер' },
]

export function counterLook(id: CounterLookId): { settings: CounterSettings; values: Record<string, number> } {
  const settings = { ...COUNTER_DEFAULTS }, values = { countBlur: 0.35, countFade: 0.12, countTime: 0.75, countNeighbors: 1, countDepth: 0.7, countPerspective: 0.65, countFaceRadius: 0.12 }
  switch (id) {
    case 'odometer': settings.mode = 'drum'; settings.minDigits = 4; break
    case 'flow': settings.mode = 'flow'; values.countBlur = 0.65; break
    case 'cash': settings.mode = 'drum'; settings.decimals = 2; settings.suffix = ' ₽'; values.countBlur = 0.15; break
    case 'lock': settings.mode = 'wheel'; settings.separator = 'none'; settings.minDigits = 4; settings.wheelAll = true; values.countDepth = 0.9; break
    case 'cubes': settings.mode = 'cube'; settings.separator = 'none'; values.countBlur = 0.08; break
    case 'timer': settings.format = 'time'; break
  }
  return { settings, values }
}

export interface CounterPreview { clipId: string; look: CounterLookId; progress: number }

/** Примерка живёт только в копии кадра, поэтому не меняет ключи, отмену и экспорт. */
export function previewCounter(clips: Clip[], preview: CounterPreview | null, time: number, project: Project): Clip[] {
  if (!preview) return clips
  const fps = project.fps || 30
  return clips.map(c => {
    if (c.id !== preview.clipId || c.kind !== 'text') return c
    return counterDemo(c, preview.look, preview.progress, fps, time)
  })
}

export function counterDemo(c: TextClip, look: CounterLookId, progress: number, fps = 30, time = 0): TextClip {
  const { settings, values } = counterLook(look), props = { ...c.props }, r = counterRange(c, fps)
  for (const [path, v] of Object.entries(values)) props[path] = { v, keys: [] }
  const event = settings.mode === 'flow' || settings.mode === 'cube', duration = look === 'timer' ? 10 : event ? 1.1 : 2.4
  const from = look === 'timer' ? 0 : r.from, to = look === 'timer' ? 10 : r.to
  props.count = { v: from, keys: [{ id: 'preview-from', f: 0, v: from, ease: look === 'timer' ? { kind: 'linear' } : { kind: 'fn', fn: 'outCubic' } }, { id: 'preview-to', f: event ? 1 : Math.round(duration * fps), v: to, ease: { kind: 'linear' } }] }
  return { ...c, counter: settings, start: time - progress * duration, duration: duration + 1, animIn: 0, props }
}
