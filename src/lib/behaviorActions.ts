/// Правки поведения — одна запись клипа, параметры используют обычные ключи и историю.
import { parentPath } from './propAxes'
import { checkpoint } from './history'
import { useEditor } from '../store/editor'
import { BEHAVIORS, bhPath } from './behaviorDefs'
import { behaviorSeed } from './behaviors'
import { newId } from './project'
import { propDef } from './props'
import { effectiveLocked } from './tree'
import type { Behavior, BehaviorType, Clip } from './types'

function patch(id: string, fn: (c: Clip) => Clip) {
  checkpoint()
  useEditor.setState((s) => ({ clips: s.clips.map((c) => c.id === id && !effectiveLocked(s.clips, c) ? fn(c) : c) }))
  checkpoint()
}
export function addBehavior(id: string, path: string, type: BehaviorType, random = false) {
  const bid = newId('b')
  const b: Behavior = { id: bid, type, enabled: true, seed: behaviorSeed(bid), mode: BEHAVIORS[type].modes?.[0][0] }
  patch(id, (c) => {
    const p = c.props[path], d = propDef(path, c.kind)
    if (!p || p.split || !d || path.startsWith('bh:') || ['select', 'toggle', 'path', 'color'].includes(d.type)) return c
    if (type === 'spin' && d.type === 'vec3' && parentPath(path) !== 'rotation') b.mode = 'x'
    const props = { ...c.props, [path]: { ...p, behaviors: [...p.behaviors ?? [], b] } }
    for (const param of BEHAVIORS[type].params) {
      let v = param.def
      if (param.key === 'amount') v = d.type === 'percent' || parentPath(path) === 'scale' ? 0.15 : d.type === 'angle' || parentPath(path) === 'rotation' ? 15 : parentPath(path) === 'position' ? 30 : Math.max(d.step ?? 1, Math.abs(typeof p.v === 'number' ? p.v : p.v[0]) * 0.15)
      if (random && param.key === 'pause') v = 0.5
      if (random && param.key === 'random') v = 1
      if (type === 'spin' && param.key === 'speed' && parentPath(path) !== 'rotation' && d.type !== 'angle') v = 1
      props[bhPath(b, param.key)] = { v, keys: [] }
    }
    return { ...c, props }
  })
  return b.id
}
export function changeBehavior(id: string, path: string, bid: string, changes: Partial<Behavior>) {
  patch(id, (c) => ({ ...c, props: { ...c.props, [path]: { ...c.props[path], behaviors: c.props[path].behaviors?.map((b) => b.id === bid ? { ...b, ...changes } : b) } } }))
}
export function reseedBehavior(id: string, path: string, bid: string) {
  changeBehavior(id, path, bid, { seed: behaviorSeed(newId('b')) })
}
export function removeBehavior(id: string, path: string, bid: string) {
  patch(id, (c) => {
    const b = c.props[path].behaviors?.find((b) => b.id === bid)
    if (!b) return c
    const prefix = bhPath(b, '')
    const props = Object.fromEntries(Object.entries(c.props).filter(([key]) => !key.startsWith(prefix)))
    props[path] = { ...props[path], behaviors: props[path].behaviors?.filter((b) => b.id !== bid) }
    return { ...c, props }
  })
}
