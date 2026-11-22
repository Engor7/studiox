/// Команды раскладки выделения: каждый вызов — один шаг отмены. Позиция пишется как baseAt + сдвиг, как у выравнивания.
import { useEditor } from '../store/editor'
import { alignCandidates, alignItem, boxBounds, parentShift, unionBounds, type AlignItem } from './align'
import { baseAt, editFrame } from './anim'
import { arrangeShifts, canvasOrder, type ArrangeParams } from './arrange'
import { batchHistory, holdHistory } from './history'
import { writeProp } from './keys'
import { stageBoxes } from './layerOverlay'
import { resizedValues, resizeItems } from './multiResize'
import type { ArrangeKind, SelectionLayout, SelectionLayoutPatch } from './layout'
import type { Clip, Vec3 } from './types'

const st = () => useEditor.getState()
const nextBoxes = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))

/** Раскладка действует, пока выделены ровно её слои */
export function activeLayout(s: { selection: string[]; selectionLayout: SelectionLayout }): (SelectionLayout & { kind: ArrangeKind }) | null {
  const L = s.selectionLayout
  return L.kind && s.selection.length === L.ids.length && s.selection.every(id => L.ids.includes(id)) ? L as SelectionLayout & { kind: ArrangeKind } : null
}

/** Снимок раскладки: рамки и позиции в начале жеста, чтобы тяга считалась от него, а не от рамок прошлого кадра. */
export interface ArrangeSnapshot { entries: { c: Clip; item: AlignItem; position: Vec3 }[]; origin: [number, number] }

export function arrangeSnapshot(order: string[] | null, kind: ArrangeKind, cols: number, origin?: [number, number]): ArrangeSnapshot | null {
  const s = st(), boxes = stageBoxes(), fps = s.project.fps
  const entries = alignCandidates(s.clips, s.selection, s.time).flatMap(c => {
    const box = boxes.find(b => b.id === c.id), item = box && alignItem(box, boxes, s.project)
    return item ? [{ c, item, position: baseAt(c, 'position', editFrame(c, s.time, fps)) as Vec3 }] : []
  })
  const bounds = unionBounds(entries.map(e => e.item.bounds))
  if (!bounds || entries.length < 2) return null
  const known = order && entries.every(e => order.includes(e.c.id))
  return {
    entries: known ? entries.sort((a, b) => order.indexOf(a.c.id) - order.indexOf(b.c.id)) : canvasOrder(entries, e => e.item.bounds, kind, cols),
    origin: origin ?? [(bounds.x0 + bounds.x1) / 2, (bounds.y0 + bounds.y1) / 2],
  }
}

export function placeSnapshot(snap: ArrangeSnapshot, P: ArrangeParams) {
  const s = st(), shifts = arrangeShifts(snap.entries.map(e => e.item), P, snap.origin)
  batchHistory(() => {
    useEditor.setState({ selectionLayout: { kind: P.kind, gap: P.gap, gapY: P.gapY, cols: P.cols, align: P.align, ids: snap.entries.map(e => e.c.id) } })
    for (const [i, { c, position }] of snap.entries.entries()) {
      const delta = parentShift(s.clips, c, s.time, s.project.fps, s.project, [...shifts[i], 0])
      if (!delta) continue
      const next = position.map((v, j) => v + delta[j]) as Vec3
      const now = baseAt(s.clips.find(x => x.id === c.id) ?? c, 'position', editFrame(c, s.time, s.project.fps)) as Vec3
      if (next.some((v, j) => Math.abs(v - now[j]) > 1e-9)) writeProp(c.id, 'position', next)
    }
  })
}

const paramsOf = (L: SelectionLayout, kind: ArrangeKind): ArrangeParams => ({ kind, gap: L.gap, gapY: L.gapY, cols: L.cols, align: L.align })

/** Кнопки «В ряд», «В колонку», «Сеткой»: порядок берётся с холста. У карусели ряд и колонка — её форма. */
export function arrangeSelected(kind: ArrangeKind) {
  const s = st()
  const only = s.selection.length === 1 ? s.clips.find(c => c.id === s.selection[0]) : null
  if (only?.kind === 'group') {
    // «Стена» убрана (пользователь, 2026-11-21): сеткой карусель не раскладывается
    if (!only.carousel || kind === 'grid') return
    void import('./carousel/actions').then(m => m.setCarouselForm(only.id, 'line', { 'car.dir': kind === 'column' ? 90 : 0 }))
    return
  }
  if (s.space.mode !== 'frame') return
  const snap = arrangeSnapshot(null, kind, s.selectionLayout.cols)
  if (snap) placeSnapshot(snap, paramsOf(s.selectionLayout, kind))
}

/** Числа панели: раскладка выделенного пересобирается в прежнем порядке вокруг прежнего центра. */
export function changeSelectionLayout(patch: SelectionLayoutPatch) {
  const s = st(), active = activeLayout(s), next = { ...s.selectionLayout, ...patch }
  if (!active) {
    useEditor.setState({ selectionLayout: { ...next, kind: null, ids: [] } })
    if (patch.kind) arrangeSelected(patch.kind)
    return
  }
  const kind = patch.kind ?? active.kind
  const snap = arrangeSnapshot(patch.kind && patch.kind !== active.kind ? null : active.ids, kind, next.cols)
  if (snap) placeSnapshot(snap, paramsOf(next, kind))
}

/** Отступы после общего размера выделения: рамка растянута — промежутки тоже */
export function scaleLayoutGaps(fx: number, fy: number) {
  const s = st(), active = activeLayout(s)
  if (!active) return
  const r = (v: number) => Math.round(v * 100) / 100
  useEditor.setState({ selectionLayout: { ...active, gap: r(active.gap * (active.kind === 'column' ? fy : fx)), gapY: r(active.gapY * fy) } })
}

/** Ширина и высота всего выделения из панели: растёт от центра рамки, как при тяге уголка с ⌥. */
export function resizeSelectionBox(width: number, height: number) {
  const s = st(), boxes = stageBoxes(), candidates = alignCandidates(s.clips, s.selection, s.time).filter(c => boxes.some(b => b.id === c.id))
  const bounds = unionBounds(candidates.map(c => boxBounds(boxes.find(b => b.id === c.id)!)))
  if (!bounds || candidates.length < 2) return
  const items = resizeItems(s.clips, candidates, boxes, s.time, s.project)
  const f = { x: Math.max(1e-3, width / Math.max(1e-9, bounds.x1 - bounds.x0)), y: Math.max(1e-3, height / Math.max(1e-9, bounds.y1 - bounds.y0)),
    px: (bounds.x0 + bounds.x1) / 2, py: (bounds.y0 + bounds.y1) / 2 }
  batchHistory(() => {
    for (const item of items) {
      const next = resizedValues(item, f)
      writeProp(item.id, item.path, next.value)
      writeProp(item.id, 'position', next.position)
    }
    scaleLayoutGaps(f.x, f.y)
  })
}

export type SameSize = 'width' | 'height' | 'fit'
let sizing = false

/**
 * «Один размер»: по ширине, по высоте или вписать в ячейку — средняя ширина и средняя высота выделенного,
 * а не самый крупный: иначе раскладка разом вырастает. Пропорции каждого не меняются. Раскладка остаётся вокруг прежнего центра.
 */
export async function sameSize(mode: SameSize) {
  if (sizing) return
  const s = st(), ids = [...s.selection], release = holdHistory()
  sizing = true
  try {
    const dims = () => {
      const boxes = stageBoxes(), now = st()
      const candidates = alignCandidates(now.clips, now.selection, now.time).filter(c => boxes.some(b => b.id === c.id))
      return { boxes, candidates, sizes: new Map(candidates.map(c => { const b = boxBounds(boxes.find(x => x.id === c.id)!); return [c.id, [b.x1 - b.x0, b.y1 - b.y0]] })) }
    }
    const first = dims(), list = [...first.sizes.values()]
    if (list.length < 2) return
    const bounds = unionBounds(first.candidates.map(c => boxBounds(first.boxes.find(b => b.id === c.id)!)))!
    const mean = (i: number) => list.reduce((a, v) => a + v[i], 0) / list.length
    const cell = [mean(0), mean(1)]
    const factor = ([w, h]: number[]) => mode === 'width' ? cell[0] / w : mode === 'height' ? cell[1] / h : Math.min(cell[0] / w, cell[1] / h)
    // Рамка у 3D-наклона растёт не строго линейно: второй проход добирает остаток
    for (let pass = 0; pass < 3; pass++) {
      const { boxes, candidates, sizes } = pass ? dims() : first
      const now = st(), items = resizeItems(now.clips, candidates, boxes, now.time, now.project)
      const ks = items.map(item => factor(sizes.get(item.id)!))
      if (ks.every(k => Math.abs(k - 1) < 1e-5)) break
      batchHistory(() => {
        for (const [i, item] of items.entries()) writeProp(item.id, item.path, [item.value[0] * ks[i], item.value[1] * ks[i], item.value[2]])
      })
      await nextBoxes()
      if (st().selection.length !== ids.length || !ids.every(id => st().selection.includes(id))) return
    }
    const active = activeLayout(st())
    if (active) {
      const snap = arrangeSnapshot(active.ids, active.kind, active.cols, [(bounds.x0 + bounds.x1) / 2, (bounds.y0 + bounds.y1) / 2])
      if (snap) placeSnapshot(snap, paramsOf(active, active.kind))
    }
  } finally {
    sizing = false
    release()
  }
}
