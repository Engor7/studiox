/// Действия над свойствами и ключами: запись значений, секундомер, навигация, выделение, удаление,
/// сдвиг, копирование, показ свойств под строками таймлайна. Всё идёт через историю: ключи лежат в clips.
import { morphKeyBounds } from './morph'
import { axisPath } from './propAxes'
import { pruneBehaviorParams } from './behaviorDefs'
import { toFlat } from './bezier'
import { notify, rowOpen, useEditor, type RowView } from '../store/editor'
import { claimClipboard } from './systemClipboard'
import {
  clampToWindow,
  editFrame,
  evalProp,
  keyTime,
  keyWindow,
  lfFrame,
  newKeyId,
  putKey,
  removeKeys,
  retimeKeys,
  setPropValue,
  toggleKeyAt,
  toggleStopwatch,
  visibleKeys,
  withProp,
} from './anim'
import { applyEase, deltaOf, easeSegments, retypeKeys, type KeyType } from './curves'
import { easeBase, keyShape, sameEase, sameFinish, withEaseFinish, type KeyShape } from './ease'
import { EASE_FINISH_DEFAULTS } from './easeFinish'
import { hasSound, newId } from './project'
import { ancestors, effectiveLocked } from './tree'
import { matchingSelectedKeys } from './selection'
import { clipDefs, hotkeyPaths, linkedFxShape, propDef } from './props'
import { effectDef } from '../render/effects'
import { newVignettePath } from '../render/effects/vignette'
import { playback } from './playback'
import type { Asset, Clip, Ease, EaseFinish, Key, Value, Vec3 } from './types'

const st = () => useEditor.getState()
const fps = () => st().project.fps || 30
const NO_KEYS: ReadonlySet<string> = new Set()

function patchClip(id: string, fn: (c: Clip) => Clip) {
  useEditor.setState((s) => {
    const c = s.clips.find((x) => x.id === id)
    if (!c || effectiveLocked(s.clips, c)) return {}
    const next = fn(c)
    return { clips: s.clips.map((x) => (x === c ? next : x)) }
  })
}

// ---------------- значения ----------------

/** Значение на кадре плейхеда: анимировано — ключ, иначе просто значение. */
export function writeProp(id: string, path: string, value: Value) {
  const s = st()
  patchClip(id, (c) => {
    if (linkedFxShape(c, path)) return c
    let next = setPropValue(c, path, value, s.time, s.project.fps || 30)
    if (path.endsWith('.vShape') && value === 2) {
      const pathKey = path.replace(/\.vShape$/, '.vPath')
      const p = c.props[pathKey]
      if (!Array.isArray(p?.v) || !p.v.length) next = { ...next, props: { ...next.props, [pathKey]: { v: newVignettePath(c.props[path]?.v === 1), keys: [] } } }
    }
    return next
  })
  const d = propDef(path)
  const clip = s.clips.find((c) => c.id === id)
  if (d?.fx && clip?.effects.some(e => e.id === d.fx!.id && e.proximity)) return
  if (clip && d?.fx && path.endsWith('.vShape') && value === 2 && !linkedFxShape(clip, path) && !effectiveLocked(s.clips, clip)) useEditor.setState({ fxEdit: { clipId: id, effectId: d.fx.id }, maskSel: null })
  if (clip && d?.fx && path.endsWith('.vignette') && effectDef(d.fx.type)?.canvas?.vignette && !effectiveLocked(s.clips, clip)) {
    if (value === 1) useEditor.setState({ fxEdit: { clipId: id, effectId: d.fx.id }, maskSel: null })
    else if (value === 0 && s.fxEdit?.clipId === id && s.fxEdit.effectId === d.fx.id) useEditor.setState({ fxEdit: null })
  }
}

/** Значение на заданном кадре шкалы (линия громкости на волне). */
export function writePropAtFrame(id: string, path: string, f: number, value: Value) {
  patchClip(id, (c) => {
    const p = c.props[path]
    if (!p || linkedFxShape(c, path)) return c
    return setPropValue(c, path, value, keyTime(c, clampToWindow(c, f, fps()), fps()), fps())
  })
}

/** Значение ключа по его id (ввод точного значения). */
export function setKeyValue(clipId: string, path: string, keyId: string, value: Value) {
  patchClip(clipId, (c) => {
    const p = c.props[path]
    // У контура число точек одно у всех ключей: чужой массив его сломал бы
    if (!p || linkedFxShape(c, path) || propDef(path, c.kind)?.type === 'path') return c
    return withProp(c, path, { ...p, keys: p.keys.map((k) => (k.id === keyId ? { ...k, v: value } : k)) })
  })
}

/** Масштаб с замком пропорций: изменилась одна координата — остальные в том же отношении. */
export function linkScale(cur: Vec3, axis: number, next: number): Vec3 {
  const out: Vec3 = [...cur]
  const old = cur[axis]
  const k = Math.abs(old) > 1e-9 ? next / old : null
  for (let i = 0; i < 3; i++) out[i] = i === axis ? next : k === null ? next : cur[i] * k
  return out
}

export function toggleAnim(id: string, path: string) {
  const s = st()
  patchClip(id, (c) => {
    if (linkedFxShape(c, path)) return c
    c = filledContour(c, path)
    return toggleStopwatch(c, path, s.time, s.project.fps || 30)
  })
}

export function toggleKey(id: string, path: string) {
  const s = st()
  patchClip(id, (c) => {
    if (linkedFxShape(c, path)) return c
    c = filledContour(c, path)
    return toggleKeyAt(c, path, s.time, s.project.fps || 30)
  })
}

/** Пустой контур и пустая глубина линии означают «как у пути» и «всё в нуле»: первому ключу нужны настоящие числа. */
function filledContour(c: Clip, path: string): Clip {
  if (c.kind !== 'line' || (c.props[path]?.v as number[])?.length) return c
  if (path === 'linePath') return { ...c, props: { ...c.props, [path]: { v: toFlat(c.path), keys: [] } } }
  if (path === 'lineDepth') return { ...c, props: { ...c.props, [path]: { ...(c.props[path] ?? { keys: [] }), v: c.path.points.map(() => 0) } } }
  return c
}

/** ◀ ▶: к предыдущему или следующему видимому ключу свойства. */
export function gotoKey(id: string, path: string, dir: 1 | -1) {
  const s = st()
  const c = s.clips.find((x) => x.id === id)
  const p = c?.props[path]
  if (!c || !p) return
  const f = lfFrame(c, s.time, fps())
  const keys = visibleKeys(p, c, fps())
  const k = dir > 0 ? keys.find((x) => x.f > f) : keys.findLast((x) => x.f < f)
  if (!k) return
  playback.pause()
  playback.seek(keyTime(c, k.f, fps()) + 1e-4)
}

/** Сброс к значению по умолчанию: анимация свойства выключается. */
export function resetProp(id: string, path: string, value: Value) {
  patchClip(id, (c) => {
    if (!c.props[path] || linkedFxShape(c, path)) return c
    const props = { ...c.props, [path]: { v: value, keys: [] } }
    if (c.props[path].split) for (let i = 0; i < 3; i++) delete props[axisPath(path, i)]
    return { ...c, props: pruneBehaviorParams(props) }
  })
}

// ---------------- выделение ключей ----------------

export const clearKeySelection = () => {
  if (st().keySelection.size) useEditor.setState({ keySelection: NO_KEYS })
}

/**
 * Свойства, выбранные для редактора кривых. Выбор относится к текущему выделению объектов:
 * выделили другое — снова показаны все анимированные свойства.
 */
export function graphFocusOf(s: { graphFocus: { selection: string[]; items: string[] } | null; selection: string[] }) {
  return s.graphFocus && s.graphFocus.selection === s.selection ? s.graphFocus.items : null
}

export const setGraphFocus = (items: string[] | null) => {
  const s = st()
  useEditor.setState({ graphFocus: items?.length ? { selection: s.selection, items } : null })
}

/** Выделить все видимые ключи свойства (клик по его названию). С Shift — добавить к выделенному или убрать. */
export function selectPropKeys(clipId: string, path: string, add = false) {
  const s = st()
  const c = s.clips.find((x) => x.id === clipId)
  const p = c?.props[path]
  if (!c || !p || effectiveLocked(s.clips, c)) return
  const ids = visibleKeys(p, c, fps()).map((k) => k.id)
  const item = `${clipId}:${path}`
  if (!add) {
    const selection = s.selection.length === 1 && s.selection[0] === clipId ? s.selection : [clipId]
    useEditor.setState({ selection, keySelection: new Set(ids), graphFocus: { selection, items: [item] } })
    return
  }
  const selection = s.selection.includes(clipId) ? s.selection : [...s.selection, clipId]
  const on = ids.length > 0 && ids.every((id) => s.keySelection.has(id))
  const keySelection = new Set(s.keySelection)
  for (const id of ids) {
    if (on) keySelection.delete(id)
    else keySelection.add(id)
  }
  const focus = graphFocusOf(s) ?? []
  const items = focus.includes(item) ? focus.filter((x) => x !== item) : [...focus, item]
  useEditor.setState({ selection, keySelection, graphFocus: items.length ? { selection, items } : null })
}

/** Ключи ids с их клипом и свойством. */
export function findKeys(ids: ReadonlySet<string>, clips = st().clips) {
  const out: { clip: Clip; path: string; key: Key }[] = []
  for (const clip of clips) {
    for (const path in clip.props) {
      for (const key of clip.props[path].keys) if (ids.has(key.id)) out.push({ clip, path, key })
    }
  }
  return out
}

/** Из выделенных — только видимые: ключ мог уйти в запас после обрезки, случайно его не трогаем. */
export function visibleSelection(clips: Clip[], ids: ReadonlySet<string>, f = fps()) {
  const out = new Set<string>()
  for (const c of clips) {
    const [a, b] = keyWindow(c, f)
    for (const path in c.props) for (const k of c.props[path].keys) if (ids.has(k.id) && k.f >= a && k.f <= b) out.add(k.id)
  }
  return out
}

/** Удалить выделенные ключи. true — было что удалять. */
export function deleteSelectedKeys() {
  const s = st()
  const ids = visibleSelection(s.clips, s.keySelection)
  if (!s.keySelection.size) return false
  useEditor.setState({
    clips: s.clips.map((c) => (effectiveLocked(s.clips, c) ? c : removeKeys(c, ids, s.time, s.project.fps || 30))),
    keySelection: NO_KEYS,
  })
  return true
}

// ---------------- кривые ----------------

/** Переписать ключи свойств, в которых есть выделенные. false — выделенных нет. */
function editCurves(fn: (keys: Key[], ids: ReadonlySet<string>, c: Clip, path: string) => Key[]) {
  const s = st()
  const ids = visibleSelection(s.clips, s.keySelection)
  if (!ids.size) return false
  useEditor.setState({
    clips: s.clips.map((c) => {
      if (effectiveLocked(s.clips, c)) return c
      let props: Clip['props'] | null = null
      for (const path in c.props) {
        const p = c.props[path]
        if (!p.keys.some((k) => ids.has(k.id))) continue
        props ??= { ...c.props }
        props[path] = { ...p, keys: fn(p.keys, ids, c, path) }
      }
      return props ? { ...c, props } : c
    }),
  })
  return true
}

/** Тип выделенных ключей: линейная, плавная, удержание, Easy Ease. Меняются ручки самих ключей. */
export const setKeyType = (type: KeyType) => editCurves((keys, ids, c, path) => retypeKeys(keys, ids, type, deltaOf(c, path)))

/** Кривая из библиотеки: на отрезки между выделенными ключами. */
export const applyEaseToKeys = (ease: Ease) => editCurves((keys, ids) => applyEase(keys, ids, ease))

/** Настройки точных функций: собственные стороны и подотрезки каждого ключа сохраняются. */
export const patchEaseParams = (patch: { amount?: number; count?: number }) => editCurves((keys, ids) => {
  const segs = new Set(easeSegments(keys, ids))
  return keys.map((k, i) => {
    const base = easeBase(k.ease)
    if (!segs.has(i) || base.kind !== 'fn' || !/Back|Elastic|Bounce/.test(base.fn)) return k
    const changed = { ...base, ...patch }
    return { ...k, ease: k.ease.kind === 'finish' ? { ...k.ease, base: changed } : changed }
  })
})

/** Завершение независимо от плавности: у каждого выделенного отрезка своя исходная кривая. */
export const patchEaseFinish = (patch: Partial<EaseFinish>) => editCurves((keys, ids) => {
  const segs = new Set(easeSegments(keys, ids))
  return keys.map((k, i) => {
    if (!segs.has(i)) return k
    const old = k.ease.kind === 'finish' ? k.ease.finish : null
    const defaults = EASE_FINISH_DEFAULTS[patch.kind ?? old?.kind ?? 'none']
    const f = { ...defaults, ...(old?.kind !== 'none' ? old : null), ...patch }
    return { ...k, ease: withEaseFinish(k.ease, f) }
  })
})

export function selectedEaseFinish(clips: Clip[], ids: ReadonlySet<string>): EaseFinish | null {
  let found: EaseFinish | null = null
  for (const c of clips) {
    if (effectiveLocked(clips, c)) continue
    for (const p of Object.values(c.props)) for (const i of easeSegments(p.keys, ids)) {
      const e = p.keys[i].ease, f = e.kind === 'finish' ? e.finish : EASE_FINISH_DEFAULTS.none
      if (found && !sameFinish(found, f)) return null
      found = f
    }
  }
  return found
}

/** Общая кривая отрезков, к которым относится выделение; разные или отрезков нет — null. */
export function selectedEase(clips: Clip[], ids: ReadonlySet<string>): Ease | null {
  if (!ids.size) return null
  let out: Ease | null = null
  for (const c of clips) {
    for (const path in c.props) {
      const keys = c.props[path].keys
      if (!keys.some((k) => ids.has(k.id))) continue
      for (const i of easeSegments(keys, ids)) {
        if (out && !sameEase(out, keys[i].ease)) return null
        out ??= keys[i].ease
      }
    }
  }
  return out
}

/** Форма значка, общая для выделенных ключей; разные — null. */
export function selectedShape(clips: Clip[], ids: ReadonlySet<string>): KeyShape | null {
  let out: KeyShape | null = null
  for (const c of clips) {
    for (const path in c.props) {
      const keys = c.props[path].keys
      for (let i = 0; i < keys.length; i++) {
        if (!ids.has(keys[i].id)) continue
        const shape = keyShape(keys[i].ease, keys[i - 1]?.ease, i + 1 < keys.length)
        if (out && out !== shape) return null
        out = shape
      }
    }
  }
  return out
}

/** Прямая траектория: убрать ручки пути у выделенных ключей. */
export const straightenPaths = () =>
  editCurves((keys, ids) =>
    keys.map((k) => {
      if (!ids.has(k.id) || !k.path) return k
      const { path: _, ...rest } = k
      return rest
    }),
  )

/** Сохранить кривую как свой пресет. */
export function saveEasePreset(name: string, ease: Ease) {
  // Связь ручек — про ключ, а не про форму кривой
  const clean: Ease = ease.kind === 'bezier' ? { kind: 'bezier', x1: ease.x1, y1: ease.y1, x2: ease.x2, y2: ease.y2 } : ease
  useEditor.setState((s) => ({ easePresets: [...s.easePresets, { id: newId('e'), name, ease: clean }] }))
}

export function deleteEasePreset(id: string) {
  useEditor.setState((s) => ({ easePresets: s.easePresets.filter((p) => p.id !== id) }))
}

/** ⌘ + клик по кривой: ключ на кривой, анимация не меняется. Возвращает id ключа. */
export function insertKeyOnCurve(clipId: string, path: string, f: number) {
  const s = st()
  const c = s.clips.find((x) => x.id === clipId)
  const p = c?.props[path]
  if (!c || !p || effectiveLocked(s.clips, c)) return null
  const at = clampToWindow(c, f, fps())
  const next = putKey(p, at, evalProp(p, at))
  useEditor.setState({ clips: s.clips.map((x) => (x === c ? withProp(c, path, next) : x)) })
  return next.keys.find((k) => k.f === at)?.id ?? null
}

/** Редактор кривых: кнопка и ⇧F3. Рамка по ключам объекты не выделяет, а редактор показывает свойства выделенных. */
export function toggleGraph() {
  const s = st()
  if (s.graphOpen) {
    useEditor.setState({ graphOpen: false })
    return
  }
  const owners = [...new Set(findKeys(s.keySelection).map((x) => x.clip.id))].filter((id) => !s.selection.includes(id))
  useEditor.setState({ graphOpen: true, selection: owners.length ? [...s.selection, ...owners] : s.selection })
}

// ---------------- время ключей ----------------

/** Сдвинуть ключи ids на delta кадров, но не за края их клипов. Считается от снимка base (перетаскивание). */
export function moveKeys(base: Clip[], ids: ReadonlySet<string>, delta: number, f = fps()) {
  const visible = visibleSelection(base, ids, f)
  let d = delta
  for (const c of base) {
    const [a, b] = keyWindow(c, f)
    for (const path in c.props) {
      const bounds = path === 'morphProgress' && c.morph ? morphKeyBounds(base, c, visible, f) : null
      const min = bounds ? Math.max(a, bounds.min) : a
      const max = bounds ? Math.min(b, bounds.max) : b
      for (const k of c.props[path].keys) {
        if (visible.has(k.id)) d = Math.max(min - k.f, Math.min(max - k.f, d))
      }
    }
  }
  return { clips: base.map((c) => retimeKeys(c, visible, (x) => x + d)), delta: d }
}

/** Кадр таймлайна для кадра шкалы f клипа. */
export const globalFrame = (c: Clip, f: number, fp = fps()) => Math.round(c.start * fp) + f - c.animIn

/** Растянуть ключи ids относительно кадра pivot: ключ на кадре grab встаёт на кадр to. Кадры — таймлайна. */
export function stretchKeys(base: Clip[], selected: ReadonlySet<string>, pivot: number, grab: number, to: number, f = fps()) {
  const ids = visibleSelection(base, selected, f)
  const span = grab - pivot
  // Ключ не перескакивает через опорный: минимум один кадр от него
  const dist = Math.max(1, (to - pivot) * Math.sign(span))
  const ratio = (dist * Math.sign(span)) / span
  return base.map((c) => {
    const off = globalFrame(c, 0, f)
    return retimeKeys(c, ids, (x) => clampToWindow(c, Math.round(pivot + (x + off - pivot) * ratio) - off, f))
  })
}

/** ⌥←/→: сдвинуть выделенные ключи на кадр. */
export function nudgeSelectedKeys(frames: number) {
  const s = st()
  if (!s.keySelection.size) return false
  const ids = matchingSelectedKeys(s.clips, s.keySelection, s.selection, fps())
  useEditor.setState({ clips: moveKeys(s.clips, ids, frames).clips, keySelection: ids })
  return true
}

// ---------------- копирование ----------------

interface CopiedKey {
  path: string
  /** Кадров от самого раннего скопированного ключа */
  rel: number
  v: Value
  ease: Ease
  handles?: Key['path']
}

let keyClipboard: CopiedKey[] | null = null
/** Частота, на которой скопировали: rel в её кадрах */
let keyClipboardFps = 30

export const hasKeyClipboard = () => !!keyClipboard
export const clearKeyClipboard = () => {
  keyClipboard = null
}

export function copySelectedKeys() {
  const found = findKeys(st().keySelection).filter((x) => {
    const [a, b] = keyWindow(x.clip, fps())
    return x.key.f >= a && x.key.f <= b
  })
  if (!found.length) return false
  const frames = found.map((x) => globalFrame(x.clip, x.key.f))
  const first = Math.min(...frames)
  keyClipboard = found.map((x, i) => ({ path: x.path, rel: frames[i] - first, v: x.key.v, ease: x.key.ease, handles: x.key.path }))
  keyClipboardFps = fps()
  claimClipboard('Ключи')
  return true
}

const sameShape = (a: Value, b: Value) => (typeof a === 'number' ? typeof b === 'number' : Array.isArray(b) && a.length === b.length)

/**
 * ⌘V с ключами в буфере: на выделенный объект, от плейхеда. Свойства совпадают по пути;
 * если скопировано одно свойство, а на строке цели показано одно другое совместимое — в него.
 */
export function pasteKeys() {
  const s = st()
  const items = keyClipboard
  if (!items) return false
  const targets = s.selection.map((id) => s.clips.find((c) => c.id === id)).filter((c): c is Clip => !!c && !effectiveLocked(s.clips, c))
  if (!targets.length) {
    notify('Выдели объект, в который вставить ключи')
    return true
  }
  const f = fps()
  const paths = new Set(items.map((x) => x.path))
  const added = new Set<string>()
  const changed = new Map<string, Clip>()
  for (const target of targets) {
    const at = editFrame(target, s.time, f)
    let remap: string | null = null
    if (paths.size === 1) {
      const [from] = paths
      const view = s.rowView[target.track]
      const shown = view?.mode === 'list' && view.paths.length === 1 ? view.paths[0] : null
      const cand = shown && target.props[shown] && shown !== from ? target.props[shown] : null
      if (cand && sameShape(cand.v, items[0].v)) remap = shown
    }
    let clip = target
    for (const it of items) {
      const path = remap ?? it.path
      const p = clip.props[path]
      if (!p || !sameShape(p.v, it.v)) continue
      const key: Key = { id: newKeyId(), f: at + Math.round((it.rel * f) / keyClipboardFps), v: it.v, ease: it.ease, path: it.handles }
      const keys = [...p.keys.filter((k) => k.f !== key.f), key].sort((a, b) => a.f - b.f)
      clip = withProp(clip, path, { ...p, keys })
      added.add(key.id)
    }
    changed.set(clip.id, clip)
  }
  if (!added.size) {
    notify('У этого объекта нет таких свойств')
    return true
  }
  useEditor.setState((x) => ({ clips: x.clips.map((c) => changed.get(c.id) ?? c), keySelection: added }))
  return true
}

// ---------------- показ свойств под строкой ----------------

/** Свойства, которые есть у слоя и видны: громкость — только если есть звук. */
export function clipPaths(c: Clip, assets: Record<string, Asset>): string[] {
  return clipDefs(c)
    .filter((d) => d.section !== 'Звук' || hasSound(c, assets))
    .map((d) => d.path)
}

/** Анимированные свойства слоя: хотя бы один ключ в окне клипа. */
export function animatedPaths(c: Clip, assets: Record<string, Asset>, f = fps()) {
  return clipPaths(c, assets).filter((path) => visibleKeys(c.props[path], c, f).length > 0 || !!c.props[path]?.behaviors?.length)
}

export function toggleExpanded(track: string) {
  useEditor.setState((s) => {
    const rowView = { ...s.rowView }
    if (rowView[track]) delete rowView[track]
    else rowView[track] = { mode: 'all' }
    return { rowView }
  })
}

export function toggleSection(track: string, section: string, open: boolean) {
  useEditor.setState((s) => ({ sectionOpen: { ...s.sectionOpen, [`${track}:${section}`]: !open } }))
}

/** Цели горячих клавиш свойств: выделенный объект, а если ничего не выделено — все строки (активный объект каждой). */
function revealTargets() {
  const s = st()
  const sel = s.selection.map((id) => s.clips.find((c) => c.id === id)).filter((c): c is Clip => !!c)
  if (sel.length) return sel
  const seen = new Set<string>()
  return s.clips.filter((c) => {
    if (seen.has(c.track)) return false
    seen.add(c.track)
    return true
  })
}

/** Строка объекта спрятана: какая-то папка над ним свёрнута, а свёрнутая папка прячет и свойства содержимого. */
function inClosedFolder(rowView: Record<string, RowView>, clips: Clip[], c: Clip) {
  return ancestors(clips, c).some((g) => !rowOpen(rowView[g.track]))
}

/** Открыть папки над объектом, чтобы его строка со свойствами стала видна. Показ свойств самой папки не меняется. */
function openFolders(rowView: Record<string, RowView>, clips: Clip[], c: Clip) {
  for (const g of ancestors(clips, c)) {
    const v = rowView[g.track]
    if (!rowOpen(v)) rowView[g.track] = v && v.mode !== 'all' ? { ...v, open: true } : { mode: 'all' }
  }
}

/** Показать на строке выбранные или анимированные свойства. Открытая папка остаётся открытой: её открыли стрелкой, а не клавишей. */
function setView(rowView: Record<string, RowView>, clips: Clip[], track: string, v: { mode: 'list'; paths: string[] } | { mode: 'anim' }) {
  const folder = clips.some((c) => c.track === track && c.kind === 'group')
  rowView[track] = folder && rowOpen(rowView[track]) ? { ...v, open: true } : v
}

/** Убрать показ свойств строки. Папка, открытая до клавиши, возвращается к открытому виду. */
function clearView(rowView: Record<string, RowView>, track: string) {
  const v = rowView[track]
  if (v && v.mode !== 'all' && v.open) rowView[track] = { mode: 'all' }
  else delete rowView[track]
}

/**
 * A P S R T: показать только это свойство; Shift — добавить к показанным. Повторное нажатие убирает.
 * Выделенный объект в свёрнутой папке: папки открываются, свойство показано на его строке.
 */
export function revealProps(code: 'KeyA' | 'KeyP' | 'KeyS' | 'KeyR' | 'KeyT', add: boolean) {
  const s = st()
  const rowView: Record<string, RowView> = { ...s.rowView }
  for (const c of revealTargets()) {
    const paths = hotkeyPaths(code, c).filter((p) => c.props[p]).flatMap(p => [p, ...(c.props[p].split ? [0, 1, 2].map(i => axisPath(p, i)).filter(p => clipDefs(c).some(d => d.path === p)) : [])])
    if (!paths.length) continue
    // Спрятанная строка: нажатие только показывает, убирать невидимое нечего
    const reveal = s.selection.includes(c.id) && inClosedFolder(s.rowView, s.clips, c)
    const cur = rowView[c.track]
    if (!add) {
      const same = cur?.mode === 'list' && cur.paths.length === paths.length && paths.every((p) => cur.paths.includes(p))
      if (same && !reveal) clearView(rowView, c.track)
      else setView(rowView, s.clips, c.track, { mode: 'list', paths })
    } else if (cur?.mode !== 'all') {
      const shown = cur?.mode === 'list' ? cur.paths : cur?.mode === 'anim' ? animatedPaths(c, s.assets) : []
      const has = paths.every((p) => shown.includes(p))
      const next = has && !reveal ? shown.filter((p) => !paths.includes(p)) : [...new Set([...shown, ...paths])]
      if (next.length) setView(rowView, s.clips, c.track, { mode: 'list', paths: next })
      else clearView(rowView, c.track)
    }
    if (reveal) openFolders(rowView, s.clips, c)
  }
  useEditor.setState({ rowView })
}

/** U: только анимированные свойства; повторное U сворачивает. Объект в свёрнутой папке — как у A P S R T. */
export function revealAnimated() {
  const s = st()
  const targets = revealTargets()
  const tracks = [...new Set(targets.map((c) => c.track))]
  const rowView: Record<string, RowView> = { ...s.rowView }
  const hidden = targets.filter((c) => s.selection.includes(c.id) && inClosedFolder(s.rowView, s.clips, c))
  if (!hidden.length && tracks.some((t) => rowView[t]?.mode === 'anim')) {
    for (const t of tracks) if (rowView[t]?.mode === 'anim') clearView(rowView, t)
    useEditor.setState({ rowView })
    return
  }
  const sel = s.selection
  const shown = new Set<string>()
  for (const t of tracks) {
    const clips = s.clips.filter((c) => c.track === t && (!sel.length || sel.includes(c.id)))
    // У папки — только её собственная анимация: содержимое смотрят, открыв папку
    if (!clips.some((c) => animatedPaths(c, s.assets).length)) continue
    setView(rowView, s.clips, t, { mode: 'anim' })
    shown.add(t)
  }
  for (const c of hidden) if (shown.has(c.track)) openFolders(rowView, s.clips, c)
  if (!shown.size) notify('Анимированных свойств нет')
  useEditor.setState({ rowView })
}
