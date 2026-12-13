/// У обводки цель — строка таймлайна. Разрезы верхнего или нижнего клипа не разрывают связь.
import { siblingRows } from './tracks'
import type { Clip } from './types'

export const canOutline = (c: Clip) => ['text', 'shape', 'line', 'image', 'video', 'group', 'model'].includes(c.kind)

export function outlineTargets(clips: Clip[], source: Clip) {
  const rows = siblingRows(clips, source.track)
  return rows.slice(0, rows.findIndex(r => r.id === source.track)).reverse().filter(r => r.clips.some(canOutline))
}

export function remapOutlines(c: Clip, tracks: Map<string, string>): Clip {
  if (!c.effects.some(e => e.type === 'knockout' && typeof e.data === 'string' && tracks.has(e.data))) return c
  return { ...c, effects: c.effects.map(e => e.type === 'knockout' && typeof e.data === 'string' ? { ...e, data: tracks.get(e.data) ?? e.data } : e) }
}
