/// Стек эффектов слоя: добавить, убрать, переставить, выключить, сбросить. Всё — обычные правки клипа: история работает сама.
import { useEditor } from '../store/editor'
import { effectDef } from '../render/effects'
import { fxPath } from './props'
import { newId } from './project'
import type { Clip, Color, Prop } from './types'

const patch = (id: string, fn: (c: Clip) => Clip) => useEditor.setState((s) => ({ clips: s.clips.map((c) => (c.id === id ? fn(c) : c)) }))

const defaults = (type: string, id: string): Record<string, Prop> => {
  const out: Record<string, Prop> = {}
  for (const p of effectDef(type)?.params ?? []) out[fxPath(type, id, p.key)] = { v: Array.isArray(p.def) ? ([...p.def] as Color) : p.def, keys: [] }
  return out
}

/** Новый эффект — наверх стека. Возвращает его id. */
export function addEffect(clipId: string, type: string) {
  if (!effectDef(type)) return null
  const id = newId('x')
  patch(clipId, (c) => ({ ...c, fxOn: true, effects: [...c.effects, { id, type, enabled: true }], props: { ...c.props, ...defaults(type, id) } }) as Clip)
  return id
}

export function removeEffect(clipId: string, id: string) {
  const s = useEditor.getState()
  const c = s.clips.find((x) => x.id === clipId)
  const e = c?.effects.find((x) => x.id === id)
  if (!c || !e) return
  const prefix = fxPath(e.type, id, '')
  const props = Object.fromEntries(Object.entries(c.props).filter(([path]) => !path.startsWith(prefix)))
  // Выделенные ключи удалённого эффекта больше не выделены
  const gone = new Set(Object.entries(c.props).flatMap(([path, p]) => (path.startsWith(prefix) ? p.keys.map((k) => k.id) : [])))
  useEditor.setState({ keySelection: new Set([...s.keySelection].filter((k) => !gone.has(k))) })
  patch(clipId, (x) => ({ ...x, effects: x.effects.filter((f) => f.id !== id), props }) as Clip)
}

/** Переставить в стеке: индекс снизу вверх, как обрабатываются. */
export function moveEffect(clipId: string, id: string, index: number) {
  patch(clipId, (c) => {
    const from = c.effects.findIndex((e) => e.id === id)
    if (from < 0 || from === index) return c
    const list = [...c.effects]
    const [e] = list.splice(from, 1)
    list.splice(Math.max(0, Math.min(list.length, index)), 0, e)
    return { ...c, effects: list } as Clip
  })
}

export function setEffectEnabled(clipId: string, id: string, enabled: boolean) {
  patch(clipId, (c) => ({ ...c, effects: c.effects.map((e) => (e.id === id ? { ...e, enabled } : e)) }) as Clip)
}

/** Сбросить параметры к значениям по умолчанию, ключи тоже. */
export function resetEffect(clipId: string, id: string) {
  patch(clipId, (c) => {
    const e = c.effects.find((x) => x.id === id)
    return e ? ({ ...c, props: { ...c.props, ...defaults(e.type, id) } } as Clip) : c
  })
}
