/// Эффекты и поведения выделенных слоёв: собственные id, замки и одна отмена.
import { rememberEffect, useEditor } from '../store/editor'
import { addBehavior, changeBehavior, removeBehavior, reseedBehavior } from './behaviorActions'
import { applyAsciiPreset } from './asciiPresets'
import { addEffect, addFrontEffect, addVoiceChain, applyFxPreset, applySoundLook, makeBackdrop, moveEffect, removeEffect, resetEffect, setEffectData, setEffectEnabled, setEffectFront, setFxTarget } from './effects'
import { NEW_FRONT } from './depthFront'
import { isAudioFx } from './audioFx/types'
import { hasSound } from './project'
import { batchHistory } from './history'
import { hasImage, isObject } from './props'
import { matchingEffect, matchingPropPath, selectedClips } from './selection'
import type { Behavior, BehaviorType, Clip, DepthFront, Effect } from './types'

function editEffects(id: string, effectId: string, action: (clip: Clip, effect: Effect) => void) {
  const source = useEditor.getState().clips.find(c => c.id === id)
  if (!source) return
  const targets = selectedClips(id).flatMap(clip => {
    const effect = matchingEffect(source, clip, effectId)
    return effect ? [{ clip, effect }] : []
  })
  batchHistory(() => { for (const t of targets) action(t.clip, t.effect) })
}

/** Звуковой эффект — только слоям со звуком, визуальный — слоям с картинкой. */
// Стабилизация — только у видео: ей нужен анализ движения файла
const fits = (c: Clip, type: string) => (isAudioFx(type) ? hasSound(c, useEditor.getState().assets) : type === 'stabilize' ? c.kind === 'video' : hasImage(c))

export function addSelectedEffect(id: string, type: string) {
  let added = false
  batchHistory(() => {
    for (const c of selectedClips(id)) if (fits(c, type) && addEffect(c.id, type)) added = true
  })
  if (added) rememberEffect(type)
}
/** Новый эффект по глубине у всех выделенных: у каждого — к его «Переходу по глубине» того же номера. Вернёт id у слоя id */
export function addSelectedFrontEffect(id: string, passId: string, type: string) {
  const source = useEditor.getState().clips.find((c) => c.id === id)
  if (!source) return null
  let own: string | null = null
  batchHistory(() => {
    for (const c of selectedClips(id)) {
      const pass = matchingEffect(source, c, passId)
      const added = pass && fits(c, type) ? addFrontEffect(c.id, pass.id, type) : null
      if (c.id === id) own = added
    }
  })
  if (own) rememberEffect(type)
  return own
}

/**
 * Эффект по глубине у всех выделенных: часть зоны и хода, другой переход (pass — id у слоя id) или null — открепить.
 * У остальных слоёв — их эффект и переход того же номера
 */
export function patchSelectedFront(id: string, effectId: string, patch: Partial<DepthFront> | null) {
  const source = useEditor.getState().clips.find((c) => c.id === id)
  const passId = patch?.pass ?? source?.effects.find((e) => e.id === effectId)?.front?.pass
  editEffects(id, effectId, (c, e) => {
    if (!patch) return void setEffectFront(c.id, e.id, null)
    const pass = source && passId ? matchingEffect(source, c, passId) : undefined
    if (pass) setEffectFront(c.id, e.id, { ...NEW_FRONT, ...e.front, ...patch, pass: pass.id })
  })
}

export function addSelectedVoiceChain(id: string) {
  batchHistory(() => { for (const c of selectedClips(id)) if (hasSound(c, useEditor.getState().assets)) addVoiceChain(c.id) })
}
/** Готовый звук всем выделенным со звуком: у каждого свой выбор в разделе, по выбору на том, где нажали. */
export function applySelectedSoundLook(id: string, look: string) {
  const source = useEditor.getState().clips.find((c) => c.id === id)
  const on = !!source?.effects.some((e) => e.look === look)
  batchHistory(() => {
    for (const c of selectedClips(id)) {
      if (!hasSound(c, useEditor.getState().assets) || c.effects.some((e) => e.look === look) !== on) continue
      applySoundLook(c.id, look)
    }
  })
}
export const removeSelectedEffect = (id: string, eid: string) => editEffects(id, eid, (c, e) => removeEffect(c.id, e.id))
export const resetSelectedEffect = (id: string, eid: string) => editEffects(id, eid, (c, e) => resetEffect(c.id, e.id))
export const setSelectedEffectEnabled = (id: string, eid: string, enabled: boolean) => editEffects(id, eid, (c, e) => setEffectEnabled(c.id, e.id, enabled))
export const moveSelectedEffect = (id: string, eid: string, index: number) => editEffects(id, eid, (c, e) => moveEffect(c.id, e.id, index))
export const applySelectedFxPreset = (id: string, eid: string, index: number) => editEffects(id, eid, (c, e) => applyFxPreset(c.id, e.id, index))
export const applySelectedAsciiPreset = (id: string, eid: string, index: number) => editEffects(id, eid, (c, e) => applyAsciiPreset(c.id, e.id, index))
export const patchSelectedEffectData = (id: string, eid: string, data: Record<string, unknown>) => editEffects(id, eid, (c, e) => setEffectData(c.id, e.id, { ...e.data as object, ...structuredClone(data) }))

export function setSelectedFxTarget(id: string, target: Clip['fxTarget']) {
  batchHistory(() => { for (const c of selectedClips(id)) setFxTarget(c.id, target) })
}
export function makeSelectedBackdrop(id: string) {
  batchHistory(() => { for (const c of selectedClips(id)) if (c.kind === 'shape') makeBackdrop(c.id) })
}
export function setSelectedMotionBlur(id: string, motionBlur: boolean) {
  const ids = new Set(selectedClips(id).filter(c => isObject(c) && c.kind !== 'null').map(c => c.id))
  batchHistory(() => useEditor.setState(s => ({ clips: s.clips.map(c => ids.has(c.id) ? { ...c, motionBlur } : c) })))
}
export function setSelectedFxOn(id: string, fxOn: boolean) {
  // Выключатель эффектов слоя выключает и звуковые: у звукового слоя он тоже работает
  const ids = new Set(selectedClips(id).filter(c => hasImage(c) || c.effects.length > 0).map(c => c.id))
  batchHistory(() => useEditor.setState(s => ({ clips: s.clips.map(c => ids.has(c.id) ? { ...c, fxOn } : c) })))
}

export function addSelectedBehavior(id: string, path: string, type: BehaviorType, random = false) {
  const source = useEditor.getState().clips.find(c => c.id === id)
  if (!source) return
  batchHistory(() => {
    for (const c of selectedClips(id)) {
      const other = matchingPropPath(source, c, path)
      if (other && (type !== 'loop' || c.props[other].keys.length >= 2)) addBehavior(c.id, other, type, random)
    }
  })
}

function editBehaviors(id: string, path: string, bid: string, action: (id: string, path: string, b: Behavior) => void) {
  const source = useEditor.getState().clips.find(c => c.id === id), list = source?.props[path]?.behaviors
  const b = list?.find(b => b.id === bid)
  if (!source || !b) return
  const i = list!.filter(x => x.type === b.type).findIndex(x => x.id === bid)
  batchHistory(() => {
    for (const c of selectedClips(id)) {
      const other = matchingPropPath(source, c, path)
      const target = other && c.props[other].behaviors?.filter(x => x.type === b.type)[i]
      if (other && target) action(c.id, other, target)
    }
  })
}
export const changeSelectedBehavior = (id: string, path: string, bid: string, changes: Partial<Behavior>) => editBehaviors(id, path, bid, (id, path, b) => changeBehavior(id, path, b.id, changes))
export const reseedSelectedBehavior = (id: string, path: string, bid: string) => editBehaviors(id, path, bid, (id, path, b) => reseedBehavior(id, path, b.id))
export const removeSelectedBehavior = (id: string, path: string, bid: string) => editBehaviors(id, path, bid, (id, path, b) => removeBehavior(id, path, b.id))
