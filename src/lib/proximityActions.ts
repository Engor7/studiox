/// Одна настройка на папке. Ход волны — обычные ключи, поэтому её можно растянуть, развернуть или повторить.
import { useEditor } from '../store/editor'
import { removeEffect } from './effects'
import { bhPath } from './behaviorDefs'
import { editFrame, keyWindow, newKeyId } from './anim'
import { batchHistory } from './history'
import { groupSelection } from './groups'
import { makeProps } from './props'
import { effectiveLocked } from './tree'
import { canDrive, type Proximity } from './proximity'
import type { Clip, GroupClip } from './types'

export function sources(clips: Clip[], group: GroupClip) {
  const seen = new Set([group.track])
  return clips.filter(c => {
    if (!canDrive(c) || seen.has(c.track) || c.start >= group.start + group.duration || c.start + c.duration <= group.start) return false
    seen.add(c.track)
    return true
  })
}

export function setProximity(g: GroupClip, options: Partial<Proximity> | null, start?: number, duration?: number) {
  const s = useEditor.getState()
  if (effectiveLocked(s.clips, g)) return
  const props = { ...g.props }
  if (!options) {
    const defaults = makeProps('group', s.project)
    const prefixes = Object.entries(props).flatMap(([key, p]) => key.startsWith('prox.') ? (p.behaviors ?? []).map(b => bhPath(b, '')) : [])
    for (const key of Object.keys(props)) {
      if (key.startsWith('prox.') || prefixes.some(prefix => key.startsWith(prefix))) delete props[key]
    }
    for (const key of Object.keys(defaults)) if (key.startsWith('prox.')) props[key] = defaults[key]
    batchHistory(() => {
      s.updateClip(g.id, { proximity: null, props })
      for (const e of g.effects) if (e.proximity) removeEffect(g.id, e.id)
    })
    return
  }
  const proximity: Proximity = { enabled: true, mode: 'wave', track: null, keep: false, changes: ['scale'], ...g.proximity, ...options }
  const fps = s.project.fps || 30
  const path = 'prox.progress', keys = props[path].keys
  if (proximity.mode !== 'layer' && ((!keys.length && (!g.proximity || g.proximity.mode === 'layer')) || start !== undefined || duration !== undefined)) {
    const [lo, hi] = keyWindow(g, fps)
    const length = Math.min(hi - lo, Math.max(1, duration !== undefined ? Math.round(duration * fps)
      : keys.length >= 2 ? keys.at(-1)!.f - keys[0].f : Math.round(1.6 * fps)))
    const at = start === undefined && keys.length ? keys[0].f : editFrame(g, start ?? s.time, fps)
    const first = Math.max(lo, Math.min(hi - length, at))
    if (length > 0) {
      const next = keys.length >= 2 ? keys.map(k => ({ ...k, f: first + Math.round(length * (k.f - keys[0].f) / (keys.at(-1)!.f - keys[0].f)) }))
        : [0, 1].map(v => ({ id: newKeyId(), f: first + length * v, v, ease: { kind: 'linear' as const } }))
      if (next.some((k, i) => i && k.f <= next[i - 1].f)) return
      props[path] = { ...props[path], keys: next }
    } else props[path] = { v: .5, keys: [] }
  }
  s.updateClip(g.id, { proximity, props })
}

export function createProximity(mode: Proximity['mode'], group?: GroupClip) {
  batchHistory(() => {
    const id = group?.id ?? groupSelection()
    const c = useEditor.getState().clips.find(c => c.id === id)
    if (c?.kind === 'group') setProximity(c, { mode })
  })
}
