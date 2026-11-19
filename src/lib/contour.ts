/// Контуры с ключами: изменение числа точек одинаково во всех ключах, правка формы — в текущем кадре.
import { valueAt } from './anim'
import { fromFlat, toFlat } from './bezier'
import type { Clip, LineClip, PathValue } from './types'

export function linePathAt(c: LineClip, t: number, fps: number) {
  const v = valueAt<PathValue>(c, 'linePath', t, fps, [])
  return v.length ? fromFlat(v, c.path.closed) : c.path
}

export function mapContour(c: Clip, path: string, fn: (v: PathValue) => PathValue): Clip {
  const p = c.props[path] ?? { v: [], keys: [] }
  const fallback = c.kind === 'line' ? toFlat(c.path) : []
  const v = fn((p.v as PathValue).length ? p.v as PathValue : fallback)
  return { ...c, props: { ...c.props, [path]: { ...p, v, keys: p.keys.map(k => ({ ...k, v: fn(k.v as PathValue) })) } },
    ...(c.kind === 'line' ? { path: fromFlat(v, c.path.closed), stroke: null } : {}) } as Clip
}
