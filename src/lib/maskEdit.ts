/// Действия над масками слоя и эффекта. Всё — обычные правки клипа: отмена и перезагрузка работают сами.
import { newKeyId, keyWindow, clampToWindow } from './anim'
import { batchHistory } from './history'
import { selectedClips } from './selection'
import { hasImage, maskPath } from './props'
import { rememberEffect, useEditor } from '../store/editor'
import { insertPoint, removePoint } from './bezier'
import { maskOwner, maskProps, mapPath, newMaskValues, withMasks, dropMaskProps } from './layerMasks'
import { newId, newMaskLayerClip, projectDuration } from './project'
import { canMatte } from './matte'
import { effectiveLocked } from './tree'
import type { Clip, LayerMask, MaskKind, MatteFrom, PathValue } from './types'
import { depthSplitAt } from './depthMap'
import { renderTime } from './timecode'

const patch = (id: string, fn: (c: Clip) => Clip) =>
  useEditor.setState((s) => ({ clips: s.clips.map((c) => (c.id === id && !effectiveLocked(s.clips, c) ? fn(c) : c)) }))

/** Выключенная область хранит свои числа и ключи, повторное включение возвращает их. */
export function setAdjustArea(clipId: string, enabled: boolean) {
  const { project } = useEditor.getState()
  patch(clipId, (c) => {
    if (c.kind !== 'adjust') return c
    const area = c.masks.find((m) => m.area)
    if (area) return { ...c, area: enabled, masks: c.masks.map((m) => m.area ? { ...m, enabled } : m) }
    if (!enabled) return c
    const mask: LayerMask = { id: newId('m'), kind: 'rect', mode: 'intersect', invert: false, enabled: true, area: true }
    return { ...c, area: true, masks: [...c.masks, mask], props: { ...c.props, ...maskProps(mask, { ...newMaskValues('rect', project.width, project.height), size: [project.width * 0.6, project.height * 0.6, 0] }) } }
  })
}

/** Новая маска — в конец списка слоя или эффекта, сразу выбрана. Контур начинается пустым и открытым: точки ставит перо. */
export function addMask(clipId: string, kind: MaskKind, size: { w: number; h: number }, effectId: string | null = null,
  draw?: { path: PathValue; width: number; pen: LayerMask['pen'] }) {
  const id = newId('m')
  // Глубина есть только у видео и фото
  const owner = useEditor.getState().clips.find((c) => c.id === clipId)
  if (kind === 'depth' && owner?.kind !== 'video' && owner?.kind !== 'image') return ''
  const mask: LayerMask = kind === 'path' ? { id, kind, mode: 'add', invert: false, enabled: true, closed: false } : { id, kind, mode: 'add', invert: false, enabled: true }
  if (kind === 'brush') mask.strokes = []
  patch(clipId, (c) => {
    const list = effectId ? (c.effects.find((e) => e.id === effectId)?.masks ?? []) : c.masks
    const values = newMaskValues(kind, size.w, size.h)
    // Граница сразу между предметом и фоном текущего кадра, если его карта уже есть
    if (kind === 'depth') {
      const { time, project } = useEditor.getState()
      values.split = depthSplitAt(c, renderTime(time, project.fps || 30)) ?? values.split
    }
    const props = maskProps(mask, values)
    if (kind === 'draw') {
      const fps = useEditor.getState().project.fps || 30
      const [first, last] = keyWindow(c, fps)
      const prev = list.filter(m => m.kind === 'draw' && m.enabled).at(-1)
      const lastKey = prev && c.props[maskPath(prev.id, 'progress')]?.keys.at(-1)
      const duration = Math.max(1, Math.round(fps * 0.8))
      const start = Math.max(first, Math.min(lastKey?.f ?? first, last - duration))
      const end = Math.min(last, start + duration)
      mask.pen = draw?.pen ?? prev?.pen ?? { nib: 'round', gesture: 'even', reverse: false }
      props[maskPath(id, 'path')].v = draw?.path ?? []
      props[maskPath(id, 'width')].v = draw?.width ?? (prev && c.props[maskPath(prev.id, 'width')]?.v) ?? Math.max(8, Math.round(Math.min(size.w, size.h) / 4))
      if (end > start) props[maskPath(id, 'progress')].keys = [start, end].map((f, v) => ({ id: newKeyId(), f, v, ease: { kind: 'linear' } }))
    }
    return { ...withMasks(c, effectId, [...list, mask]), props: { ...c.props, ...props } } as Clip
  })
  if (!draw && kind === 'draw') rememberEffect('mask:draw')
  if (!draw) useEditor.setState({ maskSel: { clipId, maskId: id, tool: kind === 'draw' ? 'hand' : undefined }, fxEdit: null })
  return id
}

/// При разном числе прежних масок порядковые номера не совпадают. Сопоставляем только добавленные за один раз.
export function addSelectedStroke(clipId: string, size: { w: number; h: number }) {
  const targets = selectedClips(clipId).filter(hasImage)
  if (!targets.some(c => c.id === clipId)) return
  batchHistory(() => {
    const id = addMask(clipId, 'draw', size)
    if (targets.length < 2) return
    const s = useEditor.getState(), fps = s.project.fps || 30
    const source = s.clips.find(c => c.id === clipId)!
    const mask = source.masks.find(m => m.id === id)!
    const keys = source.props[maskPath(id, 'progress')].keys
    const ids = new Set(targets.map(c => c.id))
    useEditor.setState({ clips: s.clips.map(c => {
      if (!ids.has(c.id)) return c
      if (c === source) return { ...c, masks: c.masks.map(m => m === mask ? { ...m, drawGroup: id } : m) }
      const copy = { ...mask, id: newId('m'), drawGroup: id }
      const props = maskProps(copy, { width: source.props[maskPath(id, 'width')].v })
      const shifted = keys.map(k => ({ ...k, id: newKeyId(), f: clampToWindow(c, k.f - source.animIn + c.animIn, fps) }))
      if (shifted.length === 2 && shifted[0].f < shifted[1].f) props[maskPath(copy.id, 'progress')].keys = shifted
      return { ...c, masks: [...c.masks, copy], props: { ...c.props, ...props } }
    }) })
  })
}

export function editStroke(clipId: string, maskId: string, action: (clip: Clip, mask: LayerMask) => void) {
  const source = useEditor.getState().clips.find(c => c.id === clipId)
  const mask = source && maskOwner(source, maskId)?.mask
  if (!source || !mask) return
  if (!mask.drawGroup) return action(source, mask)
  for (const clip of selectedClips(clipId)) {
    const other = clip.masks.find(m => m.drawGroup === mask.drawGroup)
    if (other) action(clip, other)
  }
}

export function timeStroke(clipId: string, id: string, start: number, end: number) {
  const { clips, project } = useEditor.getState()
  const origin = clips.find(c => c.id === clipId)?.animIn ?? 0
  editStroke(clipId, id, (target, mask) => patch(target.id, c => {
    const path = maskPath(mask.id, 'progress'), prop = c.props[path]
    if (prop?.keys.length !== 2 || start >= end) return c
    const keys = prop.keys.map((key, i) => ({ ...key, f: clampToWindow(c, (i ? end : start) - origin + c.animIn, project.fps || 30) }))
    if (keys[0].f >= keys[1].f) return c
    return { ...c, props: { ...c.props, [path]: { ...prop, keys } } }
  }))
}

export function removeMask(clipId: string, maskId: string) {
  const s = useEditor.getState()
  const c = s.clips.find((x) => x.id === clipId)
  const own = c && maskOwner(c, maskId)
  if (!c || !own) return
  if (own.mask.area) { setAdjustArea(clipId, false); return }
  const prefix = `mask:${maskId}.`
  const gone = new Set(Object.entries(c.props).flatMap(([path, p]) => (path.startsWith(prefix) ? p.keys.map((k) => k.id) : [])))
  useEditor.setState({ keySelection: new Set([...s.keySelection].filter((k) => !gone.has(k))), maskSel: s.maskSel?.maskId === maskId ? null : s.maskSel })
  patch(clipId, (x) => ({ ...withMasks(x, own.effectId, own.list.filter((m) => m.id !== maskId)), props: dropMaskProps(x.props, [maskId]) }) as Clip)
}

export function updateMask(clipId: string, maskId: string, p: Partial<Omit<LayerMask, 'id' | 'kind'>>) {
  patch(clipId, (c) => {
    const own = maskOwner(c, maskId)
    return own ? withMasks(c, own.effectId, own.list.map((m) => (m.id === maskId ? { ...m, ...p } : m))) : c
  })
}

/** Переставить маску в её списке: от порядка зависит вычитание и пересечение. */
export function moveMask(clipId: string, maskId: string, index: number) {
  patch(clipId, (c) => {
    const own = maskOwner(c, maskId)
    if (!own) return c
    const from = own.list.findIndex((m) => m.id === maskId)
    if (from === index) return c
    const list = [...own.list]
    const [m] = list.splice(from, 1)
    list.splice(Math.max(0, Math.min(list.length, index)), 0, m)
    return withMasks(c, own.effectId, list)
  })
}

export const selectMask = (clipId: string, maskId: string | null) => useEditor.setState({ maskSel: maskId ? { clipId, maskId } : null, ...(maskId ? { fxEdit: null } : {}) })

/** Выбранная маска, если её слой — главный в выделении. */
export function selectedMask(s: { maskSel: { clipId: string; maskId: string } | null; selection: string[]; clips: Clip[] }) {
  const sel = s.maskSel
  if (!sel || s.selection[s.selection.length - 1] !== sel.clipId) return null
  const clip = s.clips.find((c) => c.id === sel.clipId)
  const own = clip && maskOwner(clip, sel.maskId)
  return clip && own ? { clip, ...own } : null
}

// ---------------- точки контура: во всех ключах сразу ----------------

/** Новая точка на отрезке s в доле u: у всех ключей одна и та же, форма на них не меняется. */
export const insertPathPoint = (clipId: string, maskId: string, s: number, u: number) => patch(clipId, (c) => mapPath(c, maskId, (v) => insertPoint(v, s, u)))

/** Убрать точки контура из всех ключей. Меньше двух — контур не действует, но остаётся. */
export function removePathPoints(clipId: string, maskId: string, indices: number[]) {
  const order = [...new Set(indices)].sort((a, b) => b - a)
  patch(clipId, (c) => mapPath(c, maskId, (v) => order.reduce((acc, i) => removePoint(acc, i), v)))
}

/** Точка в конец открытого контура, пока рисует перо. У анимированного — во все ключи на том же месте. */
export function appendPathPoint(clipId: string, maskId: string, x: number, y: number) {
  patch(clipId, (c) => mapPath(c, maskId, (v: PathValue) => [...v, x, y, 0, 0, 0, 0]))
}

// ---------------- маска по другому слою ----------------

/** Маска по слою выбранным слоям. track = null — снять. Нарушающие правила пропускаются. Возвращает, сколько слоёв изменилось. */
export function setMatte(ids: string[], track: string | null, p: Partial<Omit<MatteFrom, 'track'>> = {}) {
  const s = useEditor.getState()
  let n = 0
  const clips = s.clips.map((c) => {
    if (!ids.includes(c.id) || effectiveLocked(s.clips, c)) return c
    if (track === null) {
      if (!c.matteFrom) return c
      n++
      return { ...c, matteFrom: null }
    }
    // Проверка — без своей прежней маски: перепривязка к другому источнику разрешена
    const base = s.clips.map((x) => (x.id === c.id ? { ...x, matteFrom: null } : x))
    if (!canMatte(base, { ...c, matteFrom: null }, track)) return c
    n++
    return { ...c, matteFrom: { track, mode: p.mode ?? c.matteFrom?.mode ?? 'alpha', invert: p.invert ?? c.matteFrom?.invert ?? false } }
  })
  if (n) useEditor.setState({ clips })
  return n
}

/** Режим и инверсия у уже выбранного источника. */
export function patchMatte(id: string, p: Partial<Omit<MatteFrom, 'track'>>) {
  useEditor.setState((s) => ({ clips: s.clips.map((c) => (c.id === id && c.matteFrom && !effectiveLocked(s.clips, c) ? { ...c, matteFrom: { ...c.matteFrom, ...p } } : c)) }))
}

/** Новый слой «Маска» поверх всех, с эллипсом по центру кадра: сразу видно, где окно. Его привязывают к слоям палочкой. */
export function addMaskLayer() {
  const s = useEditor.getState()
  let n = 1
  while (s.clips.some((c) => c.name === `Маска ${n}`)) n++
  const fps = s.project.fps || 30
  const c = newMaskLayerClip(s.project, 0, { name: `Маска ${n}`, duration: Math.max(1 / fps, projectDuration(s.clips) || 5) })
  s.addClip(c)
  s.setSelection([c.id])
  addMask(c.id, 'ellipse', { w: s.project.width, h: s.project.height })
  return c.id
}
