/// Команды раскладки: каждый вызов меняет документ одним шагом отмены.
import { notify, useEditor } from '../store/editor'
import { alignCandidates, alignItem, alignShift, boxBounds, parentShift, unionBounds } from './align'
import { baseAt, editFrame, numAt, vecAt } from './anim'
import { compensate } from './groups'
import { batchHistory, holdHistory } from './history'
import { writeProp } from './keys'
import { stageBoxes } from './layerOverlay'
import { EDGE_FIELDS, RIBBON, edgePose, focusDistance, layoutDefault, layoutRows, layoutValues, slotOf, slotPose } from './layout'
import { axisPath } from './propAxes'
import { invMat4, mulMat4, parentMat4 } from './transform'
import { resizeItems } from './multiResize'
import { effectiveLocked, isVisibleAt } from './tree'
import type { LayoutEdge, SelectionLayoutPatch, SelectionPose, SlotPose } from './layout'
import type { Clip, LayoutKind, Vec3 } from './types'

const st = () => useEditor.getState()
const hasPositionKeys = (c: Clip) => [c.props.position, ...[0, 1, 2].map(i => c.props[axisPath('position', i)])].some(p => p?.keys.length)
const center = (): Vec3 => [st().project.width / 2, st().project.height / 2, 0]

function writeEdge(id: string, edge?: LayoutEdge) {
  const c = st().clips.find(c => c.id === id)
  if (!c) return
  // writeProp меняет существующее свойство: у раскладки без папки служебные числа создаются при первом применении.
  if (edge) {
    const props = { ...c.props }
    for (const name of Object.values(EDGE_FIELDS)) props[`lay.${name}`] ??= { v: 0, keys: [] }
    st().updateClip(id, { props })
  }
  for (const [key, name] of Object.entries(EDGE_FIELDS)) {
    const path = `lay.${name}`, value = edge?.[key as keyof LayoutEdge] ?? 0
    if (edge || c.props[path]) writeProp(id, path, value)
  }
}

export function setLayout(groupId: string, kind: LayoutKind | null) {
  const s = st(), group = s.clips.find(c => c.id === groupId)
  if (group?.kind !== 'group' || effectiveLocked(s.clips, group)) return
  batchHistory(() => {
    const props = { ...group.props }
    if (kind) for (const [path, p] of Object.entries(layoutValues(kind, s.project))) {
      const old = props[path]
      if (!old || !old.keys.length && !old.behaviors?.length && old.v === layoutDefault(group.layout?.kind ?? null, path)) props[path] = p
    }
    else for (const path of Object.keys(props)) if (path.startsWith('lay.')) delete props[path]
    if (kind && !group.layout && !group.props['lay.cell']) {
      const bounds = stageBoxes().filter(b => s.clips.some(c => c.id === b.id && c.parent === groupId && !c.link)).map(boxBounds)
      if (bounds.length) props['lay.cell'] = { v: [Math.max(1, ...bounds.map(b => b.x1 - b.x0)), Math.max(1, ...bounds.map(b => b.y1 - b.y0)), 0], keys: [] }
    }
    s.updateClip(groupId, { layout: kind ? { kind, orient: group.layout?.orient ?? 'none', fitCell: group.layout?.fitCell ?? null,
      loop: group.layout?.loop ?? false, stepped: group.layout?.stepped ?? false, ribbon: group.layout?.ribbon ?? false } : null, props })
    if (kind === 'ring' || kind === 'helix') {
      const position = vecAt(group, 'position', s.time, s.project.fps), zPath = axisPath('position', 2)
      if (!group.props.position.keys.length && !group.props[zPath]?.keys.length && position[2] === 0) {
        const radius = numAt(st().clips.find(c => c.id === groupId)!, 'lay.radius', s.time, s.project.fps)
        if (group.props.position.split) writeProp(groupId, zPath, radius)
        else writeProp(groupId, 'position', [position[0], position[1], radius])
      }
    }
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
  if (!['row', 'column', 'grid'].includes(kind) || s.selectionLayout.ribbon && RIBBON.includes(kind) || kind === 'grid' && s.selectionLayout.chaos || Object.keys(s.selectionLayout.poses).length) return arrangeForm(kind, origin)
  return arrangeFlat(kind, origin)
}

function arrangeFlat(kind: LayoutKind, origin?: [number, number]) {
  const s = st(), selected = alignCandidates(s.clips, s.selection, s.time)
  const options = { ...s.selectionLayout, kind, ids: [...s.selection] }, boxes = stageBoxes()
  const entries = selected.flatMap(c => {
    const box = boxes.find(b => b.id === c.id), item = box && alignItem(box, boxes, s.project)
    return item ? [{ c, item, b: item.bounds }] : []
  })
  const bounds = unionBounds(entries.map(e => e.b))
  if (!bounds || entries.length < 2) return null
  const cx = origin?.[0] ?? (bounds.x0 + bounds.x1) / 2, cy = origin?.[1] ?? (bounds.y0 + bounds.y1) / 2
  const mid = (b: typeof bounds, axis: 'x' | 'y') => axis === 'x' ? (b.x0 + b.x1) / 2 : (b.y0 + b.y1) / 2
  const grid = kind === 'grid' || kind === 'screen'
  entries.sort((a, b) => grid
    ? Math.abs(mid(a.b, 'y') - mid(b.b, 'y')) > 1 ? mid(a.b, 'y') - mid(b.b, 'y') : mid(a.b, 'x') - mid(b.b, 'x')
    : Math.abs(mid(a.b, kind === 'row' ? 'x' : 'y') - mid(b.b, kind === 'row' ? 'x' : 'y')) > 1
      ? mid(a.b, kind === 'row' ? 'x' : 'y') - mid(b.b, kind === 'row' ? 'x' : 'y') : 0)
  const cols = grid ? Math.max(1, Math.min(50, entries.length, Math.round(options.cols))) : kind === 'row' ? entries.length : 1
  const rows = Math.ceil(entries.length / cols), widths = Array(cols).fill(0), heights = Array(rows).fill(0)
  for (const [i, e] of entries.entries()) {
    widths[i % cols] = Math.max(widths[i % cols], e.b.x1 - e.b.x0)
    heights[Math.floor(i / cols)] = Math.max(heights[Math.floor(i / cols)], e.b.y1 - e.b.y0)
  }
  const gapY = grid ? options.gapY : options.gap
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
      writeEdge(c.id, edgePose(options, focusDistance({ kind, loop: options.loop }, i, entries.length, options.shift), entries.length))
    }
  })
  return null
}

export function changeSelectionLayout(patch: SelectionLayoutPatch) {
  const s = st(), same = s.selection.length === s.selectionLayout.ids.length && s.selection.every(id => s.selectionLayout.ids.includes(id))
  const next = { ...s.selectionLayout, kind: same ? s.selectionLayout.kind : null, ...patch }
  if (patch.kind && patch.kind !== s.selectionLayout.kind) for (const key of ['radius', 'depthStep'] as const) {
    if (!(key in patch) && next[key] === layoutDefault(s.selectionLayout.kind, `lay.${key}`)) next[key] = layoutDefault(patch.kind, `lay.${key}`) as number
  }
  if (!same) {
    next.poses = {}
    next.origin = null
    next.formCell = null
  }
  useEditor.setState({ selectionLayout: next })
  if (next.kind) return arrangeSelected(next.kind)
}

let pendingForm: { kind: LayoutKind; origin?: [number, number]; session: number; ids: string[] } | null = null
let forming: Promise<void> | null = null

function arrangeForm(kind: LayoutKind, origin?: [number, number]) {
  const s = st(), release = holdHistory()
  pendingForm = { kind, origin, session: s.session, ids: [...s.selection] }
  forming ??= arrangePendingForms().finally(() => { forming = null })
  return forming.finally(release)
}

function applySelectionPose(c: Clip, pose: SlotPose, baseSize: [number, number], old?: SelectionPose): SelectionPose {
  const s = st(), frame = editFrame(c, s.time, s.project.fps)
  const rotation = baseAt(c, 'rotation', frame) as Vec3
  const path = c.kind === 'shape' ? 'size' : 'scale', scale = baseAt(c, path, frame) as Vec3
  // Пересчёт от исходного значения сохраняет точный размер при возврате из спирали и стопки.
  const baseRotation = rotation.map((v, i) => old && v === old.baseRotation[i] + old.rot[i] ? old.baseRotation[i] : v - (old?.rot[i] ?? 0)) as Vec3
  const baseScale = scale.map((v, i) => {
    const factor = (old?.scale ?? 1) * (c.kind === 'shape' ? 1 : old?.stretch?.[i] ?? 1)
    return i === 2 ? v : old && v === old.baseScale[i] * factor ? old.baseScale[i] : v / factor
  }) as Vec3
  const nextRotation = baseRotation.map((v, i) => v + pose.rot[i]) as Vec3
  const nextScale = baseScale.map((v, i) => i < 2 ? v * pose.scale * (c.kind === 'shape' ? 1 : pose.stretch?.[i] ?? 1) : v) as Vec3
  let baseStretch: Vec3 | undefined
  if (c.kind === 'shape') {
    const transformScale = baseAt(c, 'scale', frame) as Vec3
    baseStretch = transformScale.map((v, i) => old?.baseStretch && v === old.baseStretch[i] * (old.stretch?.[i] ?? 1)
      ? old.baseStretch[i] : v / (old?.stretch?.[i] ?? 1)) as Vec3
    const stretched = baseStretch.map((v, i) => v * (pose.stretch?.[i] ?? 1)) as Vec3
    if (stretched.some((v, i) => v !== transformScale[i])) writeProp(c.id, 'scale', stretched)
  }
  const bend = c.props.bend ? baseAt(c, 'bend', frame) as Vec3 : [0, 0, 0] as Vec3
  const baseBend = bend.map((v, i) => old?.baseBend && v === old.baseBend[i] + (old.bend[i] ?? 0) * 180 / Math.PI ? old.baseBend[i] : v - (old?.bend[i] ?? 0) * 180 / Math.PI) as Vec3
  const nextBend = baseBend.map((v, i) => v + (pose.bend[i] ?? 0) * 180 / Math.PI) as Vec3
  if (nextRotation.some((v, i) => v !== rotation[i])) writeProp(c.id, 'rotation', nextRotation)
  if (nextScale.some((v, i) => v !== scale[i])) writeProp(c.id, path, nextScale)
  if (c.props.bend && nextBend.some((v, i) => v !== bend[i])) writeProp(c.id, 'bend', nextBend)
  writeEdge(c.id, pose.edge)
  return { ...pose, baseRotation, baseScale, baseBend, baseSize, baseStretch }
}

function offsetSelectionPose(id: string, delta: Vec3) {
  const s = st(), c = s.clips.find(c => c.id === id)
  if (!c) return
  const shift = parentShift(s.clips, c, s.time, s.project.fps, s.project, delta)
  if (!shift) return
  const position = baseAt(c, 'position', editFrame(c, s.time, s.project.fps)) as Vec3
  writeProp(c.id, 'position', position.map((v, i) => v + shift[i]) as Vec3)
}

async function arrangePendingForms() {
  while (pendingForm) {
    const request = pendingForm
    pendingForm = null
    const s = st(), { kind } = request
    const stillSelected = () => st().session === request.session && st().selection.length === request.ids.length && request.ids.every(id => st().selection.includes(id))
    if (!stillSelected()) continue
    const boxes = stageBoxes(), candidates = alignCandidates(s.clips, s.selection, s.time)
    const entries = candidates.flatMap(c => {
      const box = boxes.find(b => b.id === c.id)
      return box ? [{ c, b: boxBounds(box) }] : []
    })
    const bounds = unionBounds(entries.map(e => e.b))
    if (!bounds || entries.length < 2) continue
    const active = s.selection.length === s.selectionLayout.ids.length && s.selection.every(id => s.selectionLayout.ids.includes(id))
    const prev = active ? s.selectionLayout.poses : {}
    const origin = request.origin ?? (active ? s.selectionLayout.origin : null) ?? [(bounds.x0 + bounds.x1) / 2, (bounds.y0 + bounds.y1) / 2]
    const cell: Vec3 = active && s.selectionLayout.formCell ? s.selectionLayout.formCell
      : [Math.max(...entries.map(e => e.b.x1 - e.b.x0)), Math.max(...entries.map(e => e.b.y1 - e.b.y0)), 0]
    entries.sort((a, b) => active && Object.keys(prev).length
      ? s.selectionLayout.ids.indexOf(a.c.id) - s.selectionLayout.ids.indexOf(b.c.id)
      : kind === 'stack' ? boxes.findIndex(box => box.id === b.c.id) - boxes.findIndex(box => box.id === a.c.id)
        : a.b.x0 - b.b.x0 || a.b.y0 - b.b.y0)
    const flat = ['row', 'column', 'grid'].includes(kind) && !(s.selectionLayout.ribbon && RIBBON.includes(kind)) || kind === 'screen' && Math.abs(s.selectionLayout.curve) < 0.01
    const jitter = kind === 'grid' && s.selectionLayout.chaos > 0
    const sizes = entries.map(({ c, b }) => prev[c.id]?.baseSize ?? [b.x1 - b.x0, b.y1 - b.y0] as [number, number])
    const lineRibbon = s.selectionLayout.ribbon && (kind === 'row' || kind === 'column'), axis = kind === 'column' ? 1 : 0
    const span = sizes.reduce((sum, size) => sum + size[axis], 0) + s.selectionLayout.gap * (entries.length - 1)
    let cursor = -span / 2 - s.selectionLayout.shift * (span + s.selectionLayout.gap) / entries.length
    const poses: Record<string, SelectionPose> = {}
    for (const [i, { c }] of entries.entries()) {
      const pose = flat && !jitter ? { pos: [0, 0, 0] as Vec3, rot: [0, 0, 0] as Vec3, scale: 1, opacity: 1, bend: [0, 0] as [number, number],
        edge: edgePose(s.selectionLayout, focusDistance({ kind, loop: s.selectionLayout.loop }, i, entries.length, s.selectionLayout.shift), entries.length) }
        : slotPose(kind, i, entries.length, { ...s.selectionLayout, cell: lineRibbon ? [...sizes[i], 0] : cell, fitCell: null,
          ribbonAt: lineRibbon ? cursor + sizes[i][axis] / 2 : undefined })
      cursor += sizes[i][axis] + s.selectionLayout.gap
      if (jitter) {
        const regular = slotPose(kind, i, entries.length, { ...s.selectionLayout, cell, fitCell: null, chaos: 0 })
        pose.pos = pose.pos.map((v, axis) => v - regular.pos[axis]) as Vec3
      }
      poses[c.id] = applySelectionPose(c, pose, sizes[i], prev[c.id])
    }
    // Рамки после поворота и уменьшения нужны для точного переноса центра, в том числе у смещённой опоры.
    await nextBoxes()
    if (!stillSelected()) continue
    const now = st(), next = stageBoxes()
    if (!flat) for (const { c } of entries) {
      const clip = now.clips.find(clip => clip.id === c.id), box = next.find(b => b.id === c.id), item = box && alignItem(box, next, now.project)
      if (!clip || !item) continue
      const pose = poses[c.id]
      offsetSelectionPose(c.id, [alignShift(item, 'x', 0.5, origin[0] + pose.pos[0]), alignShift(item, 'y', 0.5, origin[1] + pose.pos[1]), pose.pos[2] - (prev[c.id]?.pos[2] ?? 0)])
    }
    else {
      for (const { c } of entries) if (prev[c.id]?.pos[2]) offsetSelectionPose(c.id, [0, 0, -prev[c.id].pos[2]])
      arrangeFlat(kind, origin)
      if (jitter) for (const { c } of entries) offsetSelectionPose(c.id, poses[c.id].pos)
    }
    useEditor.setState({ selectionLayout: { ...st().selectionLayout, kind, ids: entries.map(e => e.c.id), poses: flat && !jitter ? {} : poses, origin: flat && !jitter ? null : origin, formCell: flat && !jitter ? null : cell } })
    if (pendingForm) await nextBoxes()
  }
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
    await arrangeSelected(options.kind, options.origin ?? [(bounds.x0 + bounds.x1) / 2, (bounds.y0 + bounds.y1) / 2])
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
    for (const c of s.clips) {
      if (c.parent !== groupId) continue
      const pose = slotOf(s.clips, c, s.time, fps)?.pose
      if (!pose) continue
      writeEdge(c.id, pose.edge)
      const bend = pose.bend
      if (!c.props.bend) continue
      if (!bend?.some(v => v)) continue
      const base = baseAt(c, 'bend', editFrame(c, s.time, fps)) as Vec3
      writeProp(c.id, 'bend', base.map((v, i) => v + (bend[i] ?? 0) * 180 / Math.PI) as Vec3)
    }
    setLayout(groupId, null)
  })
  if (Object.entries(group.props).some(([path, p]) => path.startsWith('lay.') && p.keys.length)) notify('Раскладка анимирована: запечён текущий кадр')
}
