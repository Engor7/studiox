/// Общие свойства из интерфейса: свои оси, пропорции, кадры ключей и ограничения каждого слоя.
import { axisOf } from './propAxes'
import { useEditor } from '../store/editor'
import { baseAt, editFrame } from './anim'
import { resetValue } from './effects'
import { checkpoint } from './history'
import { linkScale, resetProp, toggleAnim, toggleKey, writeProp } from './keys'
import { propDef } from './props'
import { matchingPropPath, selectedClips } from './selection'
import type { Clip, Value, Vec3 } from './types'

function propTargets(id: string, path: string) {
  const source = useEditor.getState().clips.find(c => c.id === id)
  if (!source) return []
  return selectedClips(id).flatMap(clip => {
    const other = matchingPropPath(source, clip, path)
    return other ? [{ clip, path: other }] : []
  })
}

export function writeSelectedProp(id: string, path: string, value: Value, components?: number[]) {
  const s = useEditor.getState(), fps = s.project.fps || 30
  const targets = propTargets(id, path)
  // Редактор формы на холсте должен остаться у того слоя, чьё поле сейчас правят.
  for (const target of [...targets.filter(t => t.clip.id !== id), ...targets.filter(t => t.clip.id === id)]) {
    const d = propDef(target.path, target.clip.kind)!
    let next = value
    if (components && Array.isArray(value)) {
      const own = baseAt(target.clip, target.path, editFrame(target.clip, s.time, fps)) as number[]
      next = path === 'scale' && target.clip.scaleLock && components.length === 1
        ? linkScale(own as Vec3, components[0], value[components[0]] as number)
        : own.map((v, i) => components.includes(i) ? value[i] : v) as Value
    }
    const clamp = (v: number) => Math.min(d.max ?? Infinity, Math.max(d.min ?? -Infinity, v))
    if (typeof next === 'number') next = clamp(next)
    else if (d.type === 'vec3') next = (next as Vec3).map(clamp) as Vec3
    const axis = axisOf(target.path)
    if (axis?.path === 'scale' && target.clip.scaleLock) {
      const own = baseAt(target.clip, 'scale', editFrame(target.clip, s.time, fps)) as Vec3
      writeProp(target.clip.id, 'scale', linkScale(own, axis.axis, next as number))
    } else writeProp(target.clip.id, target.path, next)
  }
}

export function toggleSelectedAnim(id: string, path: string) {
  const source = useEditor.getState().clips.find(c => c.id === id)
  const on = !source?.props[path]?.keys.length
  checkpoint()
  for (const target of propTargets(id, path)) if (!!target.clip.props[target.path].keys.length !== on) toggleAnim(target.clip.id, target.path)
  checkpoint()
}

export function toggleSelectedKey(id: string, path: string) {
  const s = useEditor.getState(), source = s.clips.find(c => c.id === id), fps = s.project.fps || 30
  if (!source?.props[path]) return
  const on = !source.props[path].keys.some(k => k.f === editFrame(source, s.time, fps))
  checkpoint()
  for (const target of propTargets(id, path)) {
    const has = target.clip.props[target.path].keys.some(k => k.f === editFrame(target.clip, s.time, fps))
    if (has !== on) toggleKey(target.clip.id, target.path)
  }
  checkpoint()
}

export function resetSelectedProp(id: string, path: string) {
  checkpoint()
  for (const target of propTargets(id, path)) resetProp(target.clip.id, target.path, resetValue(target.clip, propDef(target.path, target.clip.kind)!))
  checkpoint()
}

export function patchSelectedClips(id: string, patch: (clip: Clip) => Partial<Clip> | null) {
  const ids = new Set(selectedClips(id).map(c => c.id))
  useEditor.setState(s => ({ clips: s.clips.map(c => {
    const p = ids.has(c.id) ? patch(c) : null
    return p ? { ...c, ...p } as Clip : c
  }) }))
}
