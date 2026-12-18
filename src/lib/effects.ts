/// Стек эффектов слоя: добавить, убрать, переставить, выключить, сбросить. Всё — обычные правки клипа: история работает сама.
import { setLeftTab } from './sidePanel'
import { setSectionOpen } from './sectionsOpen'
import { canOutline } from './knockout'
import { pruneBehaviorParams } from './behaviorDefs'
import { hasBehaviors } from './behaviors'
import { ensureAsciiFont } from '../render/effects/ascii/atlas'
import { useEditor } from '../store/editor'
import { colorAt, numAt, setPropValue, withFreshKeys } from './anim'
import { isOpaque } from './opaque'
import { effectDef } from '../render/effects'
import { audioFxDef, fxInfo, isAudioFx, VOICE_CHAIN } from './audioFx'
import { soundLook } from './audioFx/looks'
import type { FxTarget } from '../render/effects/types'
import { VIGNETTE_SHAPE } from '../render/effects/vignette'
import { defValue, fxPath, proximityMixPath, type PropDef } from './props'
import { hasSource, newId } from './project'
import { effectiveLocked } from './tree'
import type { FxPreview } from '../store/editor'
import type { Clip, DepthFront, Effect, Prop, Value } from './types'
import { canRide, cleanFront, isFrontHost, NEW_FRONT } from './depthFront'
import { paintPath } from './paint'

const patch = (id: string, fn: (c: Clip) => Clip) => useEditor.setState((s) => ({ clips: s.clips.map((c) => {
  if (c.id !== id) return c
  const next = fn(c)
  return { ...next, props: pruneBehaviorParams(next.props) }
}) }))

function targetOf(c: Clip): FxTarget {
  if (c.fxTarget === 'back') return { solid: true }
  if (c.kind === 'adjust') return { solid: true }
  if (c.kind === 'video') return { solid: !c.cutout?.applied }
  if (c.kind === 'image') {
    const a = useEditor.getState().assets[c.assetId]
    return { solid: !c.cutout?.applied && a?.kind === 'image' && isOpaque(a.bitmap) }
  }
  return { solid: false }
}

export const canBackdrop = (c: Clip) => c.kind === 'shape' || c.kind === 'text' || c.kind === 'line' || c.kind === 'image' || c.kind === 'video'

function backdropFill(c: Clip, time: number, fps: number, force: boolean, alpha = 0.15): Clip {
  if (c.kind !== 'shape' && !(c.kind === 'line' && c.fillOn) && !(c.kind === 'text' && alpha === 0)) return c
  const own = c.kind === 'text' ? 'textColor' : 'fill'
  const paths = [own, ...(c.fillPaint?.mode !== 'solid' ? c.fillPaint.stops.map(s => paintPath('fill', 'color', s.id)) : [])]
  let next: Clip = c
  for (const path of paths) {
    const color = colorAt(c, path, time, fps)
    if (force || color[3] >= 1) next = setPropValue(next, path, [color[0], color[1], color[2], alpha], time, fps)
  }
  return next
}

/**
 * Стекло на фигуре или тексте — сразу настоящее: гнёт то, что под слоем, а своя заливка становится прозрачной, цвет стеклу даёт оттенок эффекта.
 * Только когда других эффектов у слоя ещё нет: иначе они тоже ушли бы на фон.
 */
function glassTarget(c: Clip, time: number, fps: number): Clip {
  if ((c.kind !== 'shape' && c.kind !== 'text') || c.fxTarget === 'back' || c.effects.some((e) => !isAudioFx(e.type))) return c
  return backdropFill({ ...c, fxTarget: 'back' } as Clip, time, fps, true, 0)
}

/** Непрозрачная заливка спрятала бы результат фона. Запись вместе с переключателем — одна отмена */
export function setFxTarget(id: string, target: Clip['fxTarget']) {
  const s = useEditor.getState()
  patch(id, (c) => {
    if (!canBackdrop(c) || c.fxTarget === target || effectiveLocked(s.clips, c)) return c
    let next = { ...c, fxTarget: target } as Clip
    if (target === 'back') next = backdropFill(next, s.time, s.project.fps, false)
    return next
  })
}

/** Готовая подложка одной правкой клипа, в том числе при анимированных свойствах */
export function makeBackdrop(id: string) {
  const s = useEditor.getState(), fps = s.project.fps
  patch(id, (c) => {
    if (c.kind !== 'shape' || effectiveLocked(s.clips, c)) return c
    let next: Clip = { ...c, fxTarget: 'back', fxOn: true }
    next = backdropFill(next, s.time, fps, true)
    if (numAt(c, 'radius', s.time, fps) === 0) next = setPropValue(next, 'radius', 32, s.time, fps)
    const existing = c.effects.find((e) => e.type === 'gaussBlur')
    const blur = existing ?? { id: newId('x'), type: 'gaussBlur', enabled: true }
    next = {
      ...next,
      effects: existing ? c.effects.map((e) => e.id === blur.id ? { ...e, enabled: true } : e) : [...c.effects, blur],
      props: existing ? next.props : { ...next.props, ...defaults('gaussBlur', blur.id, next) },
    }
    return setPropValue(next, fxPath('gaussBlur', blur.id, 'amount'), 24, s.time, fps)
  })
}

const defaults = (type: string, id: string, c: Clip): Record<string, Prop> => {
  const own = effectDef(type)?.defaults?.(targetOf(c))
  const out: Record<string, Prop> = {}
  for (const p of fxInfo(type)?.params ?? []) out[fxPath(type, id, p.key)] = { v: own?.[p.key] ?? (Array.isArray(p.def) ? ([...p.def] as Value) : p.def), keys: [] }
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

// Фильтры картинки и стили силуэта можно смешать с исходным видом каждого объекта отдельно.
export const canInfluence = (type: string) => canRide(type) || ['outline', 'dropShadow', 'innerShadow', 'rim'].includes(type)

/**
 * Новый эффект — наверх стека (звуковой — в конец своей цепочки). Возвращает его id. values — свои начальные значения,
 * look — набор «Готовых звуков», из которого он пришёл.
 */
export function addEffect(clipId: string, type: string, values: Record<string, Value> = {}, { look, proximityMix }: { look?: string; proximityMix?: number } = {}) {
  if (!fxInfo(type)) return null
  const clip = useEditor.getState().clips.find(c => c.id === clipId)
  if (proximityMix !== undefined && (clip?.kind !== 'group' || !clip.proximity || !canInfluence(type) || effectiveLocked(useEditor.getState().clips, clip))) return null
  if (isAudioFx(type)) {
    if (!clip || !hasSource(clip)) return null
    const id = newId('x')
    patch(clipId, (c) => {
      const props = { ...c.props, ...defaults(type, id, c) }
      for (const [key, v] of Object.entries(values)) if (props[fxPath(type, id, key)]) props[fxPath(type, id, key)] = { v, keys: [] }
      const effect: Effect = look ? { id, type, enabled: true, look } : { id, type, enabled: true }
      return { ...c, fxOn: true, effects: [...c.effects, effect], props } as Clip
    })
    return id
  }
  if (type === 'knockout' && (!clip || !canOutline(clip))) return null
  if (type === 'outline' && (!clip || clip.kind === 'shape' || clip.kind === 'text' || clip.kind === 'line')) return null
  if (type === 'stabilize' && (clip?.kind !== 'video' || clip.effects.some((e) => e.type === 'stabilize'))) return null
  if (effectDef(type)?.depthMap && clip?.kind !== 'video' && clip?.kind !== 'image') return null
  if (type === 'ascii') void ensureAsciiFont()
  const id = newId('x')
  const data = effectDef(type)?.data?.init()
  const effect: Effect = data === undefined ? { id, type, enabled: true } : { id, type, enabled: true, data }
  if (proximityMix !== undefined) effect.proximity = true
  const { time, project } = useEditor.getState()
  patch(clipId, (c) => {
    const base = type === 'glass' ? glassTarget(c, time, project.fps) : c
    const props = { ...base.props, ...defaults(type, id, base) }
    for (const [key, v] of Object.entries(values)) {
      const path = fxPath(type, id, key)
      if (props[path]) props[path] = { v, keys: [] }
    }
    if (proximityMix !== undefined) props[proximityMixPath(effect)] = { v: proximityMix, keys: [] }
    // Хромакей — первым: остальные эффекты обрабатывают уже вырезанный объект, пипетка берёт исходный кадр
    const effects = effectDef(type)?.cutout ? [effect, ...base.effects] : [...base.effects, effect]
    return { ...base, fxOn: true, effects, props } as Clip
  })
  // Круг света и линзу сразу видно на холсте: место, размер и поворот правятся рукой
  if (!effect.proximity && (effectDef(type)?.canvas?.dial || effectDef(type)?.canvas?.lens)) useEditor.setState({ fxEdit: { clipId, effectId: id }, maskSel: null })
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
  // Источник исчезает: его форма и анимация остаются у каждого зависимого, с собственными id ключей
  const effects = c.effects.filter((f) => f.id !== id).map((f) => {
    // Эффекты по глубине без своего перехода действуют как обычные
    if (f.front?.pass === id) {
      const { front: _front, ...own } = f
      f = own
    }
    if (f.vignetteFrom !== id) return f
    for (const key of VIGNETTE_SHAPE) {
      const def = effectDef(e.type)?.params.find((p) => p.key === key)
      const p = c.props[fxPath(e.type, e.id, key)] ?? (def ? { v: def.def, keys: [] } : undefined)
      if (p) {
        const prefixes = (p.behaviors ?? []).map((b) => `bh:${b.type}:${b.id}.`)
        const params = Object.fromEntries(Object.entries(c.props).filter(([path]) => prefixes.some((prefix) => path.startsWith(prefix))))
        Object.assign(props, withFreshKeys({ ...c, props: { ...params, [fxPath(f.type, f.id, key)]: p } }).props)
      }
    }
    const { vignetteFrom: _from, ...own } = f
    return own
  })
  // Выделенные ключи удалённого эффекта больше не выделены
  const gone = new Set(Object.entries(c.props).flatMap(([path, p]) => (mine(path) ? p.keys.map((k) => k.id) : [])))
  const sel = s.maskSel && e.masks?.some((m) => m.id === s.maskSel!.maskId) ? null : s.maskSel
  useEditor.setState({ keySelection: new Set([...s.keySelection].filter((k) => !gone.has(k))), maskSel: sel, fxEdit: s.fxEdit?.clipId === clipId && s.fxEdit.effectId === id ? null : s.fxEdit })
  patch(clipId, (x) => ({ ...x, effects, props }) as Clip)
}

/**
 * Переставить в стеке: индекс по порядку обработки среди эффектов того же рода. Визуальные и звуковые лежат в одном
 * списке, но у каждых свой порядок: перестановка одних не трогает места других.
 */
export function moveEffect(clipId: string, id: string, index: number) {
  patch(clipId, (c) => {
    const e = c.effects.find((x) => x.id === id)
    if (!e) return c
    const same = (x: Effect) => x.proximity === e.proximity && isAudioFx(x.type) === isAudioFx(e.type)
    const list = c.effects.filter(same)
    const from = list.indexOf(e)
    if (from === index) return c
    list.splice(from, 1)
    list.splice(Math.max(0, Math.min(list.length, index)), 0, e)
    let i = 0
    return { ...c, effects: c.effects.map((x) => (same(x) ? list[i++] : x)) } as Clip
  })
}

/** «Улучшить голос»: готовая цепочка в конец звуковых эффектов, одним шагом истории снаружи. */
export function addVoiceChain(clipId: string) {
  for (const step of VOICE_CHAIN) if (audioFxDef(step.type)) addEffect(clipId, step.type, step.values)
}

/** Переход (концовка, вступление) стоит последним: он ведёт весь звук слоя, вместе с реверберацией и прочим. */
const isTransition = (e: Effect) => audioFxDef(e.type)?.category === 'Переходы'

/**
 * Готовый звук: в его разделе один выбор — прежний набор раздела снимается, повторный клик по тому же снимает его.
 * Переходы добавляются в конец, остальные наборы — перед переходами. Одним шагом истории снаружи.
 */
export function applySoundLook(clipId: string, lookId: string) {
  const look = soundLook(lookId)
  const clip = useEditor.getState().clips.find((c) => c.id === clipId)
  if (!look || !clip || !hasSource(clip)) return
  const same = clip.effects.filter((e) => e.look && soundLook(e.look)?.group === look.group)
  for (const e of same) removeEffect(clipId, e.id)
  if (same.some((e) => e.look === lookId)) return
  for (const step of look.chain) {
    const id = addEffect(clipId, step.type, step.values, { look: lookId })
    if (!id || isTransition({ id, type: step.type, enabled: true })) continue
    const audio = useEditor.getState().clips.find((c) => c.id === clipId)!.effects.filter((e) => isAudioFx(e.type))
    const first = audio.findIndex(isTransition)
    if (first >= 0) moveEffect(clipId, id, first)
  }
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
    const effects = c.effects.map((x) => {
      if (x.id !== id) return x
      const { vignetteFrom: _from, ...own } = x
      return init ? { ...own, data: init() } : own
    })
    const props = { ...c.props, ...defaults(e.type, id, c) }
    if (e.proximity) props[proximityMixPath(e)] = { v: 1, keys: [] }
    return { ...c, effects, props } as Clip
  })
  const edit = useEditor.getState().fxEdit
  if (edit?.clipId === clipId && edit.effectId === id) useEditor.setState({ fxEdit: null })
}

/** Значения, которые ставит готовый вид: всё, что названо хотя бы в одном виде эффекта. */
export function presetValues(c: Clip, e: Effect, index: number): Record<string, Prop> | null {
  const presets = fxInfo(e.type)?.presets
  if (!presets?.[index]) return null
  const base = defaults(e.type, e.id, c)
  const out: Record<string, Prop> = {}
  for (const key of new Set(presets.flatMap((p) => Object.keys(p.values)))) {
    const path = fxPath(e.type, e.id, key)
    const v = presets[index].values[key]
    if (base[path]) out[path] = v === undefined ? base[path] : { v: (Array.isArray(v) ? [...v] : v) as Value, keys: [] }
  }
  return out
}

/** Какой готовый вид сейчас стоит: −1 — значения свои или с ключами. */
export function fxPresetIndex(c: Clip, e: Effect) {
  const presets = fxInfo(e.type)?.presets ?? []
  return presets.findIndex((_, i) => Object.entries(presetValues(c, e, i) ?? {}).every(([path, want]) => !c.props[path]?.keys.length && !hasBehaviors(c.props[path]) && JSON.stringify(c.props[path]?.v) === JSON.stringify(want.v)))
}

/** Поставить готовый вид одним шагом истории. Ключи на его параметрах снимаются, как при сбросе. */
export function applyFxPreset(clipId: string, id: string, index: number) {
  patch(clipId, (c) => {
    const e = c.effects.find((x) => x.id === id)
    const values = e && presetValues(c, e, index)
    return values ? ({ ...c, props: { ...c.props, ...values } } as Clip) : c
  })
}

/**
 * Эффект по глубине: прикрепить к «Переходу по глубине» этого слоя (front.pass) с зоной и ходом или открепить (null).
 * Сам переход, вырез и стабилизацию не прикрепить. Возвращает, получилось ли.
 */
export function setEffectFront(clipId: string, effectId: string, front: DepthFront | null) {
  const s = useEditor.getState()
  const c = s.clips.find((x) => x.id === clipId)
  const e = c?.effects.find((x) => x.id === effectId)
  if (!c || !e || effectiveLocked(s.clips, c) || e.proximity || !canRide(e.type)) return false
  const host = front && c.effects.find((x) => x.id === front.pass)
  if (front && (!host || !isFrontHost(host.type))) return false
  const zone = front && cleanFront(host?.type === 'depthZone' ? { ...front, when: 'always' } : front)
  patch(clipId, (x) => ({
    ...x,
    effects: x.effects.map((f) => {
      if (f.id !== effectId) return f
      const { front: _front, ...own } = f
      return zone ? { ...own, front: zone } : own
    }),
  }) as Clip)
  return true
}

/** Новый эффект по глубине: сразу за переходом и его эффектами — так он рядом в панели и идёт после самого перехода. Вернёт id */
export function addFrontEffect(clipId: string, passId: string, type: string, front: Partial<DepthFront> = {}, values: Record<string, Value> = {}) {
  if (!canRide(type)) return null
  const id = addEffect(clipId, type, values)
  if (!id) return null
  setEffectFront(clipId, id, { ...NEW_FRONT, ...front, pass: passId })
  const c = useEditor.getState().clips.find((x) => x.id === clipId)
  if (c) {
    const visual = c.effects.filter((x) => !x.proximity && !isAudioFx(x.type))
    const last = visual.reduce((at, x, i) => (x.id !== id && (x.id === passId || x.front?.pass === passId) ? i : at), -1)
    if (last >= 0) moveEffect(clipId, id, last + 1)
  }
  return id
}

/** Связь формы в пределах слоя. Зависимые нового связанного эффекта переходят прямо к его источнику. */
export function setVignetteLink(clipId: string, effectId: string, from: string | null) {
  patch(clipId, (c) => {
    const e = c.effects.find((x) => x.id === effectId)
    const source = c.effects.find((x) => x.id === from)
    if (!e || effectiveLocked(useEditor.getState().clips, c) || !effectDef(e.type)?.canvas?.vignette) return c
    if (from && (!source || source.proximity !== e.proximity || source.id === e.id || source.vignetteFrom || !effectDef(source.type)?.canvas?.vignette)) return c
    const effects = c.effects.map((x) => {
      if (x.id === effectId) {
        const { vignetteFrom: _from, ...own } = x
        return from ? { ...own, vignetteFrom: from } : own
      }
      return from && x.vignetteFrom === effectId ? { ...x, vignetteFrom: from } : x
    })
    return { ...c, effects } as Clip
  })
  // Скрытые ключи не должны остаться целью Delete и редактора кривых
  const s = useEditor.getState()
  const c = s.clips.find((x) => x.id === clipId)
  const hidden = new Set(c?.effects.flatMap((e) => e.vignetteFrom ? VIGNETTE_SHAPE.flatMap((key) => c.props[fxPath(e.type, e.id, key)]?.keys.map((k) => k.id) ?? []) : []) ?? [])
  useEditor.setState({ keySelection: new Set([...s.keySelection].filter((k) => !hidden.has(k))), graphFocus: null })
}

export function setFxEdit(clipId: string, effectId: string | null) {
  useEditor.setState({ fxEdit: effectId ? { clipId, effectId } : null, maskSel: null })
}

export function revealEffect(clipId: string, effectId: string) {
  const state = useEditor.getState()
  const clip = state.clips.find((clip) => clip.id === clipId)
  const effect = clip?.effects.find(e => e.id === effectId)
  if (!clip || !effect || effectiveLocked(state.clips, clip)) return
  state.select(clipId)
  if (effect.proximity) {
    setLeftTab('anim')
    setSectionOpen('Влияние', true)
  } else if (!isAudioFx(effect.type)) setLeftTab('effects')
  useEditor.setState({ inspectorEffect: { clipId, effectId } })
}

/** Настройки эффекта, которые не числа. */
export function setEffectData(clipId: string, id: string, data: unknown) {
  patch(clipId, (c) => ({ ...c, effects: c.effects.map((e) => (e.id === id ? { ...e, data } : e)) }) as Clip)
}

/** Значение свойства на время просмотра: на холсте видно, в проект и отмену не попадает. */
export function setFxPreview(p: FxPreview | null) {
  const cur = useEditor.getState().fxPreview
  if (cur === p || (cur && p && cur.clipId === p.clipId && cur.values === p.values && cur.data === p.data && cur.patch === p.patch)) return
  useEditor.setState({ fxPreview: p })
}

/** Слои с подставленным просматриваемым значением. Только для холста: экспорт и отладочный рендер смотрят на проект как есть. */
export function previewClips(clips: Clip[], p: FxPreview | null): Clip[] {
  if (!p) return clips
  return clips.map((c) => {
    if (c.id !== p.clipId) return c
    const props = { ...c.props, ...p.patch?.props }
    for (const [path, v] of Object.entries(p.values)) if (props[path]) props[path] = { v, keys: [] }
    const stack = p.patch?.effects ?? c.effects
    const effects = p.data ? stack.map(e => Object.hasOwn(p.data!, e.id) ? { ...e, data: p.data![e.id] } : e) : stack
    return { ...c, ...p.patch, props, effects } as Clip
  })
}
