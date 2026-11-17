/// Команды раскладки: каждый вызов меняет документ одним шагом отмены.
import { notify, useEditor } from '../store/editor'
import { alignCandidates, alignItem, alignShift, boxBounds, parentShift, unionBounds } from './align'
import { baseAt, editFrame, vecAt } from './anim'
import { compensate } from './groups'
import { batchHistory, holdHistory } from './history'
import { writeProp } from './keys'
import { stageBoxes } from './layerOverlay'
import { layoutRows, layoutValues, slotOf } from './layout'
import { axisPath } from './propAxes'
import { invMat4, mulMat4, parentMat4 } from './transform'
import { resizeItems } from './multiResize'
import { effectiveLocked, isVisibleAt } from './tree'
import type { SelectionLayout } from './layout'
import type { Clip, LayoutKind, Vec3 } from './types'

const st = () => useEditor.getState()
const hasPositionKeys = (c: Clip) => [c.props.position, ...[0, 1, 2].map(i => c.props[axisPath('position', i)])].some(p => p?.keys.length)
const center = (): Vec3 => [st().project.width / 2, st().project.height / 2, 0]

export function setLayout(groupId: string, kind: LayoutKind | null) {
  const s = st(), group = s.clips.find(c => c.id === groupId)
  if (group?.kind !== 'group' || effectiveLocked(s.clips, group)) return
  batchHistory(() => {
    const props = { ...group.props }
    if (kind) for (const [path, p] of Object.entries(layoutValues(kind, s.project))) props[path] ??= p
    else for (const path of Object.keys(props)) if (path.startsWith('lay.')) delete props[path]
    if (kind && !group.layout && !group.props['lay.cell']) {
      const bounds = stageBoxes().filter(b => s.clips.some(c => c.id === b.id && c.parent === groupId && !c.link)).map(boxBounds)
      if (bounds.length) props['lay.cell'] = { v: [Math.max(1, ...bounds.map(b => b.x1 - b.x0)), Math.max(1, ...bounds.map(b => b.y1 - b.y0)), 0], keys: [] }
    }
    s.updateClip(groupId, { layout: kind ? { kind, fitCell: group.layout?.fitCell ?? null } : null, props })
    if (kind && !group.layout) for (const c of s.clips) {
      if (slotOf(st().clips, c, s.time, s.project.fps) && c.parent === groupId && !hasPositionKeys(c)) writeProp(c.id, 'position', center())
    }
  })
}

export function arrangeSelected(kind: LayoutKind, origin?: [number, number]) {
  const s = st(), selected = alignCandidates(s.clips, s.selection, s.time)
  const only = s.selection.length === 1 ? s.clips.find(c => c.id === s.selection[0]) : null
  if (only?.kind === 'group') {
    setLayout(only.id, kind)
    return only.id
  }
  if (selected.length < 2 || s.space.mode !== 'frame') return null
  const options = { ...s.selectionLayout, kind, ids: [...s.selection] }, boxes = stageBoxes()
  const entries = selected.flatMap(c => {
    const box = boxes.find(b => b.id === c.id), item = box && alignItem(box, boxes, s.project)
    return item ? [{ c, item, b: item.bounds }] : []
  })
  const bounds = unionBounds(entries.map(e => e.b))
  if (!bounds || entries.length < 2) return null
  const cx = origin?.[0] ?? (bounds.x0 + bounds.x1) / 2, cy = origin?.[1] ?? (bounds.y0 + bounds.y1) / 2
  const mid = (b: typeof bounds, axis: 'x' | 'y') => axis === 'x' ? (b.x0 + b.x1) / 2 : (b.y0 + b.y1) / 2
  entries.sort((a, b) => kind === 'grid'
    ? Math.abs(mid(a.b, 'y') - mid(b.b, 'y')) > 1 ? mid(a.b, 'y') - mid(b.b, 'y') : mid(a.b, 'x') - mid(b.b, 'x')
    : Math.abs(mid(a.b, kind === 'row' ? 'x' : 'y') - mid(b.b, kind === 'row' ? 'x' : 'y')) > 1
      ? mid(a.b, kind === 'row' ? 'x' : 'y') - mid(b.b, kind === 'row' ? 'x' : 'y') : 0)
  const cols = kind === 'grid' ? Math.max(1, Math.min(50, entries.length, Math.round(options.cols))) : kind === 'row' ? entries.length : 1
  const rows = Math.ceil(entries.length / cols), widths = Array(cols).fill(0), heights = Array(rows).fill(0)
  for (const [i, e] of entries.entries()) {
    widths[i % cols] = Math.max(widths[i % cols], e.b.x1 - e.b.x0)
    heights[Math.floor(i / cols)] = Math.max(heights[Math.floor(i / cols)], e.b.y1 - e.b.y0)
  }
  const gapY = kind === 'grid' ? options.gapY : options.gap
  const w = widths.reduce((a, b) => a + b, 0) + options.gap * (cols - 1)
  const h = heights.reduce((a, b) => a + b, 0) + gapY * (rows - 1)
  batchHistory(() => {
    useEditor.setState({ selectionLayout: options })
    for (const [i, { c, item }] of entries.entries()) {
      const col = i % cols, row = Math.floor(i / cols)
      const x = cx - w / 2 + widths.slice(0, col).reduce((a, b) => a + b, 0) + options.gap * col + widths[col] / 2
      const y = cy - h / 2 + heights.slice(0, row).reduce((a, b) => a + b, 0) + gapY * row + heights[row] / 2
      const delta = parentShift(s.clips, c, s.time, s.project.fps, s.project, [alignShift(item, 'x', 0.5, x), alignShift(item, 'y', 0.5, y), 0])
      if (!delta) continue
      const base = baseAt(c, 'position', editFrame(c, s.time, s.project.fps)) as Vec3
      writeProp(c.id, 'position', base.map((v, j) => v + delta[j]) as Vec3)
    }
  })
  return null
}

export function changeSelectionLayout(patch: Partial<Pick<SelectionLayout, 'kind' | 'gap' | 'gapY' | 'cols'>>) {
  const s = st(), same = s.selection.length === s.selectionLayout.ids.length && s.selection.every(id => s.selectionLayout.ids.includes(id))
  const next = { ...s.selectionLayout, kind: same ? s.selectionLayout.kind : null, ...patch }
  useEditor.setState({ selectionLayout: next })
  if (next.kind) arrangeSelected(next.kind)
}

let pendingSize: { axis: 'width' | 'height'; value?: number; session: number; ids: string[] } | null = null
let sizing: Promise<void> | null = null

const nextBoxes = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))

export function resizeSelected(axis: 'width' | 'height', value?: number) {
  const s = st(), release = holdHistory()
  pendingSize = { axis, value, session: s.session, ids: [...s.selection] }
  sizing ??= resizePending().finally(() => { sizing = null })
  return sizing.finally(release)
}

async function resizePending() {
  // При быстром перетаскивании нужна последняя величина: следующая правка ждёт настоящих рамок предыдущей.
  while (pendingSize) {
    const request = pendingSize
    pendingSize = null
    const s = st()
    if (request.session !== s.session || s.selection.length !== request.ids.length || !request.ids.every(id => s.selection.includes(id))) continue
    await resizeSelection(request.axis, request.value)
    if (pendingSize) await nextBoxes()
  }
}

async function resizeSelection(axis: 'width' | 'height', value?: number) {
  const s = st(), boxes = stageBoxes(), candidates = alignCandidates(s.clips, s.selection, s.time)
  const items = resizeItems(s.clips, candidates.filter(c => boxes.some(b => b.id === c.id)), boxes, s.time, s.project)
  const dimension = (id: string) => {
    const b = boxBounds(boxes.find(b => b.id === id)!)
    return axis === 'width' ? b.x1 - b.x0 : b.y1 - b.y0
  }
  const target = Math.max(1, value ?? Math.max(1, ...items.map(item => dimension(item.id))))
  const bounds = unionBounds(boxes.filter(b => candidates.some(c => c.id === b.id)).map(boxBounds))
  for (const item of items) {
    const k = target / Math.max(1e-9, dimension(item.id))
    writeProp(item.id, item.path, [item.value[0] * k, item.value[1] * k, item.value[2]])
  }
  // Холст обновляет настоящие рамки после размеров: раскладка использует их, включая текст, группы и 3D.
  await nextBoxes()
  const now = st(), options = now.selectionLayout
  if (now.session !== s.session || now.clips === s.clips || now.selection.length !== s.selection.length || !s.selection.every(id => now.selection.includes(id))) return
  if (options.kind && bounds && options.ids.length === now.selection.length && now.selection.every(id => options.ids.includes(id))) {
    arrangeSelected(options.kind, [(bounds.x0 + bounds.x1) / 2, (bounds.y0 + bounds.y1) / 2])
  }
}

export function fitToCell(groupId: string) {
  const s = st(), group = s.clips.find(c => c.id === groupId), fps = s.project.fps || 30
  if (group?.kind !== 'group' || !group.layout || effectiveLocked(s.clips, group)) return
  const cell = vecAt(group, 'lay.cell', s.time, fps), boxes = stageBoxes()
  const rows = new Set(layoutRows(s.clips, group).map(r => r.id))
  batchHistory(() => {
    for (const c of s.clips) {
      if (c.parent !== groupId || c.link || !rows.has(c.track) || !isVisibleAt(s.clips, c, s.time)) continue
      const slot = slotOf(s.clips, c, s.time, fps), box = boxes.find(b => b.id === c.id)
      if (!slot || !box) continue
      const b = boxBounds(box), w = b.x1 - b.x0, h = b.y1 - b.y0
      if (w <= 0 || h <= 0) continue
      const k = Math.min(cell[0] / w, cell[1] / h) * slot.pose.scale
      const path = c.kind === 'shape' ? 'size' : 'scale', v = baseAt(c, path, editFrame(c, s.time, fps)) as Vec3
      writeProp(c.id, path, [v[0] * k, v[1] * k, v[2]])
    }
    st().updateClip(groupId, { layout: { ...group.layout!, fitCell: [cell[0], cell[1]] } })
  })
}

export function bakeLayout(groupId: string) {
  const s = st(), group = s.clips.find(c => c.id === groupId), fps = s.project.fps || 30
  if (group?.kind !== 'group' || !group.layout || effectiveLocked(s.clips, group)) return
  const without = s.clips.map(c => c.id === groupId ? { ...group, layout: null } : c)
  const clips = s.clips.map(c => {
    if (c.parent !== groupId || !slotOf(s.clips, c, s.time, fps)) return c
    const inv = invMat4(parentMat4(without, c, s.time, fps, s.project))
    return inv ? compensate(c, mulMat4(inv, parentMat4(s.clips, c, s.time, fps, s.project)), s.time) : c
  })
  batchHistory(() => {
    useEditor.setState({ clips })
    setLayout(groupId, null)
  })
  if (Object.entries(group.props).some(([path, p]) => path.startsWith('lay.') && p.keys.length)) notify('Раскладка анимирована: запечён текущий кадр')
}
