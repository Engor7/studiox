/// Точки произвольной виньетки: топология меняется во всех ключах, положение — только на текущем кадре.
import { useEditor } from '../store/editor'
import { insertPoint, pointCount, removePoint } from './bezier'
import { fxPath } from './props'
import { effectiveLocked } from './tree'
import { newVignettePath, vignetteSource } from '../render/effects/vignette'
import type { PathValue, Prop } from './types'

export function mapFxPath(clipId: string, effectId: string, fn: (path: PathValue) => PathValue) {
  useEditor.setState((s) => ({ clips: s.clips.map((c) => {
    if (c.id !== clipId || effectiveLocked(s.clips, c)) return c
    const e = c.effects.find((e) => e.id === effectId)
    if (!e) return c
    const source = vignetteSource(c, e) ?? e
    const path = fxPath(source.type, source.id, 'vPath')
    const prop = c.props[path] as Prop<PathValue> | undefined
    const p = prop && pointCount(prop.v) >= 3 ? prop : { v: newVignettePath(true), keys: [] }
    return { ...c, props: { ...c.props, [path]: { v: fn(p.v), keys: p.keys.map((k) => ({ ...k, v: fn(k.v) })) } } }
  }) }))
}

export const insertFxPoint = (clipId: string, effectId: string, s: number, u: number) => mapFxPath(clipId, effectId, (v) => insertPoint(v, s, u))
export function removeFxPoints(clipId: string, effectId: string, indices: number[]) {
  const order = [...new Set(indices)].sort((a, b) => b - a)
  mapFxPath(clipId, effectId, (v) => pointCount(v) - order.length < 3 ? v : order.reduce((p, i) => removePoint(p, i), v))
}
