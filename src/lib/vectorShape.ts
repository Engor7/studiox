/// Замкнутый нарисованный контур — фигура; заливку можно выключить, сохранив её свойства и имя.
import type { Clip, LineClip } from './types'

export const isPathShape = (c: Clip): boolean => c.kind === 'line' && c.path.closed

export const lineName = (c: LineClip, closed = c.path.closed) =>
  c.name === 'Линия' || c.name === 'Своя фигура' ? closed ? 'Своя фигура' : 'Линия' : c.name
