/// Стек эффектов слоя: добавить, убрать, переставить, выключить, сбросить. Всё — обычные правки клипа: история работает сама.
import { useEditor } from '../store/editor'
import { effectDef } from '../render/effects'
import type { FxTarget } from '../render/effects/types'
import { defValue, fxPath, type PropDef } from './props'
import { newId } from './project'
import type { FxPreview } from '../store/editor'
import type { Clip, Color, Effect, Prop, Value } from './types'

const patch = (id: string, fn: (c: Clip) => Clip) => useEditor.setState((s) => ({ clips: s.clips.map((c) => (c.id === id ? fn(c) : c)) }))

const opaqueImages = new WeakMap<ImageBitmap, boolean>()

/** Картинка без прозрачности: смотрим на уменьшенную копию. */
function isOpaque(bitmap: ImageBitmap) {
  let res = opaqueImages.get(bitmap)
  if (res === undefined) {
    const ctx = new OffscreenCanvas(32, 32).getContext('2d', { willReadFrequently: true })!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, 32, 32)
    const { data } = ctx.getImageData(0, 0, 32, 32)
    res = true
    for (let i = 3; i < data.length && res; i += 4) res = data[i] === 255
    opaqueImages.set(bitmap, res)
  }
  return res
}

function targetOf(c: Clip): FxTarget {
  if (c.kind === 'adjust') return { solid: true }
  if (c.kind === 'video') return { solid: !c.cutout?.applied }
  if (c.kind === 'image') {
    const a = useEditor.getState().assets[c.assetId]
    return { solid: !c.cutout?.applied && a?.kind === 'image' && isOpaque(a.bitmap) }
  }
  return { solid: false }
}

const defaults = (type: string, id: string, c: Clip): Record<string, Prop> => {
  const def = effectDef(type)
  const own = def?.defaults?.(targetOf(c))
  const out: Record<string, Prop> = {}
  for (const p of def?.params ?? []) out[fxPath(type, id, p.key)] = { v: own?.[p.key] ?? (Array.isArray(p.def) ? ([...p.def] as Color) : p.def), keys: [] }
  return out
}

/** Значение для сброса свойства: у параметра эффекта оно может зависеть от слоя. */
export function resetValue(c: Clip, d: PropDef): Value {
  if (d.fx) {
    const v = defaults(d.fx.type, d.fx.id, c)[d.path]?.v
    if (v !== undefined) return v
  }
  return defValue(d, useEditor.getState().project)
}

/** Новый эффект — наверх стека. Возвращает его id. */
export function addEffect(clipId: string, type: string) {
  if (!effectDef(type)) return null
  const id = newId('x')
  const data = effectDef(type)?.data?.init()
  const effect: Effect = data === undefined ? { id, type, enabled: true } : { id, type, enabled: true, data }
  patch(clipId, (c) => ({ ...c, fxOn: true, effects: [...c.effects, effect], props: { ...c.props, ...defaults(type, id, c) } }) as Clip)
  return id
}

export function removeEffect(clipId: string, id: string) {
  const s = useEditor.getState()
  const c = s.clips.find((x) => x.id === clipId)
  const e = c?.effects.find((x) => x.id === id)
  if (!c || !e) return
  const prefix = fxPath(e.type, id, '')
  // Маски эффекта уходят вместе с ним
  const masks = (e.masks ?? []).map((m) => `mask:${m.id}.`)
  const mine = (path: string) => path.startsWith(prefix) || masks.some((m) => path.startsWith(m))
  const props = Object.fromEntries(Object.entries(c.props).filter(([path]) => !mine(path)))
  // Выделенные ключи удалённого эффекта больше не выделены
  const gone = new Set(Object.entries(c.props).flatMap(([path, p]) => (mine(path) ? p.keys.map((k) => k.id) : [])))
  const sel = s.maskSel && e.masks?.some((m) => m.id === s.maskSel!.maskId) ? null : s.maskSel
  useEditor.setState({ keySelection: new Set([...s.keySelection].filter((k) => !gone.has(k))), maskSel: sel })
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
    if (!e) return c
    const init = effectDef(e.type)?.data?.init
    const effects = init ? c.effects.map((x) => (x.id === id ? { ...x, data: init() } : x)) : c.effects
    return { ...c, effects, props: { ...c.props, ...defaults(e.type, id, c) } } as Clip
  })
}

/** Настройки эффекта, которые не числа. */
export function setEffectData(clipId: string, id: string, data: unknown) {
  patch(clipId, (c) => ({ ...c, effects: c.effects.map((e) => (e.id === id ? { ...e, data } : e)) }) as Clip)
}

/** Значение свойства на время просмотра: на холсте видно, в проект и отмену не попадает. */
export function setFxPreview(p: FxPreview | null) {
  const cur = useEditor.getState().fxPreview
  if (cur === p || (cur && p && cur.clipId === p.clipId && cur.path === p.path && cur.value === p.value)) return
  useEditor.setState({ fxPreview: p })
}

/** Слои с подставленным просматриваемым значением. Только для холста: экспорт и отладочный рендер смотрят на проект как есть. */
export function previewClips(clips: Clip[], p: FxPreview | null): Clip[] {
  if (!p) return clips
  return clips.map((c) => (c.id === p.clipId && c.props[p.path] ? ({ ...c, props: { ...c.props, [p.path]: { v: p.value, keys: [] } } } as Clip) : c))
}
