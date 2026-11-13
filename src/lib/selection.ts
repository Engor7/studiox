/// Цели общей правки: только выделенные, с учётом замка и собственных id эффектов и масок.
import { useEditor } from '../store/editor'
import { visibleKeys } from './anim'
import { axisOf, axisPath } from './propAxes'
import { linkedFxShape, propDef } from './props'
import { effectiveLocked } from './tree'
import { isPainted, paintOf, paintPath, solidPath } from './paint'
import type { Clip, Effect, LayerMask } from './types'

export function selectedClips(id: string): Clip[] {
  const s = useEditor.getState()
  const ids = new Set(s.selection.includes(id) ? s.selection : [id])
  return s.clips.filter(c => ids.has(c.id) && !effectiveLocked(s.clips, c))
}

/** Эффекты одного типа сопоставляются по порядку внутри типа, а не по чужому id. */
export function matchingEffect(source: Clip, target: Clip, id: string): Effect | undefined {
  const e = source.effects.find(e => e.id === id)
  if (!e) return
  const i = source.effects.filter(x => x.type === e.type).findIndex(x => x.id === id)
  return target.effects.filter(x => x.type === e.type)[i]
}

function matchingMask(source: Clip, target: Clip, id: string): LayerMask | undefined {
  const owner = source.effects.find(e => e.masks?.some(m => m.id === id))
  const from = owner ? owner.masks! : source.masks
  const to = owner ? matchingEffect(source, target, owner.id)?.masks ?? [] : target.masks
  const mask = from.find(m => m.id === id)
  if (!mask) return
  return to.filter(m => m.kind === mask.kind)[from.filter(m => m.kind === mask.kind).findIndex(m => m.id === id)]
}

export function matchingPropPath(source: Clip, target: Clip, path: string): string | undefined {
  const axis = axisOf(path)
  if (axis) {
    const parent = matchingPropPath(source, target, axis.path)
    const next = parent && axisPath(parent, axis.axis)
    return next && target.props[parent!]?.split && target.props[next] ? next : undefined
  }
  const d = propDef(path, source.kind)
  if (!d) return
  let next = path
  if (isPainted(source) && isPainted(target) && ['fill', 'stroke', 'textColor', 'strokeColor'].includes(path)) {
    const side = path === 'fill' || path === 'textColor' ? 'fill' : 'stroke'
    // У линии заливки нет
    if (side === 'fill' && target.kind === 'line') return
    next = solidPath(target, side)
  } else if (path.startsWith('paint:')) {
    if (!isPainted(source) || !isPainted(target) || path.startsWith('paint:fill') && target.kind === 'line') return
    const m = /^paint:(fill|stroke)(?::([^:.]+))?\.(.+)$/.exec(path)
    if (!m) return
    if (m[2]) {
      const side = m[1] as 'fill' | 'stroke', i = paintOf(source, side).stops.findIndex(s => s.id === m[2])
      const stop = paintOf(target, side).stops[i]
      if (!stop) return
      next = paintPath(side, m[3], stop.id)
    }
  } else if (d?.fx) {
    const e = matchingEffect(source, target, d.fx.id)
    if (!e) return
    next = `fx:${e.type}:${e.id}.${path.slice(path.indexOf('.') + 1)}`
  } else if (d?.mask) {
    const m = matchingMask(source, target, d.mask)
    if (!m) return
    next = `mask:${m.id}.${path.slice(path.indexOf('.') + 1)}`
  } else if (path.startsWith('bh:')) {
    const prefix = path.slice(0, path.indexOf('.') + 1)
    const owner = Object.entries(source.props).find(([, p]) => p.behaviors?.some(b => prefix === `bh:${b.type}:${b.id}.`))
    if (!owner) return
    const b = owner[1].behaviors!.find(b => prefix === `bh:${b.type}:${b.id}.`)!
    const targetPath = matchingPropPath(source, target, owner[0])
    if (!targetPath) return
    const i = owner[1].behaviors!.filter(x => x.type === b.type).findIndex(x => x.id === b.id)
    const other = target.props[targetPath].behaviors?.filter(x => x.type === b.type)[i]
    if (!other) return
    next = `bh:${other.type}:${other.id}.${path.slice(path.indexOf('.') + 1)}`
  }
  if (target.props[next] && propDef(next, target.kind)?.type === d?.type && !linkedFxShape(target, next)) return next
}

/** Номер видимого ключа внутри свойства связывает анимации с разным началом и своей длиной. */
export function matchingSelectedKeys(clips: Clip[], ids: ReadonlySet<string>, selection: readonly string[], fps: number): ReadonlySet<string> {
  const editable = clips.filter(c => !effectiveLocked(clips, c)), selected = new Set(selection)
  const out = new Set<string>()
  for (const source of editable) for (const path in source.props) {
    const keys = visibleKeys(source.props[path], source, fps)
    for (const [i, key] of keys.entries()) {
      if (!ids.has(key.id) || !matchingPropPath(source, source, path)) continue
      out.add(key.id)
      if (!selected.has(source.id)) continue
      for (const target of editable) {
        if (target === source || !selected.has(target.id)) continue
        const other = matchingPropPath(source, target, path)
        const k = other && visibleKeys(target.props[other], target, fps)[i]
        if (k) out.add(k.id)
      }
    }
  }
  return out
}
