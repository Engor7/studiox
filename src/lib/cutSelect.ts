/// Выбор и точная кисть в окне выреза. Наведение не меняет проект; история хранит готовые маски.
import { paintCutBrush } from './cutBrush'
import { cutPlayer } from './cutPlayer'
import { cleanCutLogits } from './cutTopology'
import { cutAlpha, correctedCutAlpha } from './cutAlpha'
import { create } from 'zustand'
import { useEditor } from '../store/editor'
import { commitSelection, selectAt, selectRegion, correctAt, syncSelection, createSubject, removeSubject, restoreSubjects } from './engine'
import type { CutRegion } from './cutRegion'
import { masks, type Packed } from './masks'
import { objectVariant, refineCutMask, selectionPrior } from './cutRefine'
import { readCutResult, saveCutResult } from './cutEdits'
import type { CutEdit, Keyframe, PromptPoint, Subject } from './types'
import type { SelectionMask } from '../workers/protocol'

type Mode = 'replace' | 'add' | 'remove'
type Preview = { id: string; frame: number; point: PromptPoint; mode: Mode; variants: SelectionMask[]; index: number; width: number; height: number }
interface State {
  preview: Preview | null
  busy: boolean
  error: string | null
  brushSize: number
  softness: number
  marks: string | null
  painted: number
  brushMode: 'object' | 'exact'
  pendingRegion: CutRegion | null
}
export const useCutSelect = create<State>(() => ({ preview: null, busy: false, error: null, brushSize: 40, softness: 0, marks: null, painted: 0, brushMode: 'object', pendingRegion: null }))
const st = () => useEditor.getState()
let serial = 0, running = false, raf = 0, lastStart = -Infinity
let operation = 0
let wanted: { id: string; frame: number; point: PromptPoint; mode: Mode; token: number } | null = null
let warmTimer: ReturnType<typeof setTimeout> | null = null
let inFlight: { id: string; frame: number; point: PromptPoint; mode: Mode; promise: Promise<Preview | null> } | null = null
let choice: Preview | null = null
const subject = (id: string) => st().subjects.find(s => s.id === id)

export function warmCutFrame(assetId: string, frame: number) {
  if (warmTimer) clearTimeout(warmTimer)
  const session = st().session
  warmTimer = setTimeout(() => {
    warmTimer = null
    void selectAt(assetId, frame, null).catch(error => {
      if (session === st().session && st().cut.clipId) useCutSelect.setState({ error: error instanceof Error ? error.message : String(error) })
    })
  }, 150)
}

async function infer(id: string, frame: number, point: PromptPoint, mode: Mode, previous?: { pixels: Uint8Array; logits: Float32Array; confidence?: Uint8Array; edits: CutEdit[] } | null): Promise<Preview | null> {
  const s = subject(id)
  if (!s || s.kind !== 'tracked') return null
  const k = s.keyframes.find(k => k.frame === frame), old = previous === undefined ? masks.subjectMask({ ...s, detail: false }, frame) : previous?.pixels
  const dims = masks.dims(id)
  const clicks = (previous === undefined ? k?.edits : previous?.edits)?.filter(e => e.kind === 'click') ?? []
  const start = clicks.findLastIndex(e => e.mode === 'replace')
  const correcting = mode !== 'replace' && !!old && !!dims
  const stored = previous === undefined ? k?.result ? readCutResult(k.result) : null : previous
  const confidence = stored?.confidence ?? old
  const out = correcting
    ? await correctAt(s.assetId, frame, { data: confidence!, width: dims.w, height: dims.h }, [...clicks.slice(Math.max(0, start)).map(e => e.point), point])
    : await selectAt(s.assetId, frame, point)
  const variants = out.masks.map(m => {
    if (!correcting) return m
    const accepted = refineCutMask(confidence!, m.pixels, out.width, out.height, point, 0, Infinity)
    const pixels = correctedCutAlpha(old, confidence!, accepted, out.width, out.height, point.label === 1)
    return { ...m, pixels, confidence: accepted, logits: selectionPrior(accepted, out.width, out.height) }
  })
  const index = objectVariant(variants)
  return chooseVariant({ id, frame, point, mode, variants, index, width: out.width, height: out.height }, index)
}

function chooseVariant(p: Preview, index: number) {
  const mask = p.variants[index]
  if (!mask) return p
  const variants = mask.pixels.length ? p.variants : p.variants.map((m, i) => {
    if (i !== index) return m
    const logits = cleanCutLogits(m.logits, 256, [p.point])
    return { ...m, logits, pixels: cutAlpha(logits, 256, p.width, p.height) }
  })
  return { ...p, variants, index }
}

async function pump() {
  raf = 0
  if (running || !wanted) return
  running = true
  useCutSelect.setState({ error: null })
  const delayed = setTimeout(() => useCutSelect.setState({ busy: true }), 120)
  try {
    while (wanted) {
      if (performance.now() - lastStart < 1000 / 60) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      lastStart = performance.now()
      const request = wanted
      if (!request) break
      wanted = null
      const promise = infer(request.id, request.frame, request.point, request.mode)
      inFlight = { ...request, promise }
      const preview = await promise
      if (inFlight?.promise === promise) inFlight = null
      if (request.token === serial && preview && st().cut.clipId && st().cut.subjectId === request.id) {
        useCutSelect.setState({ preview, painted: performance.now() })
      }
    }
  } catch (error) {
    useCutSelect.setState({ error: error instanceof Error ? error.message : String(error) })
  } finally {
    clearTimeout(delayed)
    running = false
    useCutSelect.setState({ busy: false })
    if (wanted && !raf) raf = requestAnimationFrame(() => void pump())
  }
}

export function hoverCut(id: string, frame: number, x: number, y: number, mode: Mode) {
  if (useCutSelect.getState().pendingRegion) return
  const sub = subject(id)
  const selected = sub && masks.subjectMask(sub, frame)
  // Подтверждённый выбор остаётся на месте по дороге к панели. Поправки требуют ⇧/⌥.
  if (mode === 'replace' && selected || mode === 'remove' && !selected) { clearCutHover(); return }
  wanted = { id, frame, point: { x, y, label: mode === 'remove' ? 0 : 1 }, mode, token: ++serial }
  if (!raf && !running) void pump()
}

export function clearCutHover() {
  ++serial
  wanted = null
  useCutSelect.setState({ preview: null })
}

export function cycleCutVariant(direction: number) {
  const preview = useCutSelect.getState().preview
  const p = preview ?? (choice?.id === st().cut.subjectId && choice.frame === cutPlayer.frame() ? choice : null)
  if (!p || p.variants.length < 2) return
  const index = Math.max(0, Math.min(p.variants.length - 1, p.index + Math.sign(direction)))
  if (index !== p.index) {
    ++serial
    wanted = null
    const after = chooseVariant(p, index)
    if (!preview) { commit(after, { kind: 'variant', index }); return }
    undo.push({ kind: 'preview', before: p, after })
    redo.length = 0
    useCutSelect.setState({ preview: after })
  }
}

interface Snap { id: string; frame: number; k: Keyframe | undefined; anchor: number; coarse: Packed | undefined; fine: Packed | undefined; choice: Preview | null }
type Step = { kind: 'mask'; before: Snap; after: Snap } | { kind: 'preview'; before: Preview; after: Preview } | { kind: 'objects'; before: Subject[]; after: Subject[]; activeBefore: string | null; activeAfter: string | null }
const undo: Step[] = [], redo: Step[] = []
const snap = (id: string, frame: number): Snap => ({ id, frame, k: subject(id)?.keyframes.find(k => k.frame === frame), anchor: subject(id)?.anchor ?? -1, coarse: masks.packed(id, frame, 'coarse'), fine: masks.packed(id, frame, 'fine'), choice })

function commit(p: Preview, edit: CutEdit, edits?: CutEdit[]) {
  const m = p.variants[p.index]
  if (!m || !subject(p.id)) return
  ++operation
  const before = snap(p.id, p.frame)
  choice = edit.kind === 'click' || edit.kind === 'variant' || edit.kind === 'region' ? p : null
  commitSelection(p.id, p.frame, saveCutResult(m.pixels, m.logits, p.width, p.height, m.confidence), edit)
  if (edits) {
    const clicks = edits.filter(e => e.kind === 'click')
    const point = clicks.findLast(e => e.mode === 'replace')?.point ?? clicks.find(e => e.point.label === 1)?.point
    const box = edits.findLast(e => e.kind === 'box')?.box ?? null
    useEditor.setState(x => ({ subjects: x.subjects.map(s => s.id === p.id ? { ...s, keyframes: s.keyframes.map(k => k.frame === p.frame ? { ...k, edits, points: point ? [point] : [], box } : k) } : s) }))
  }
  undo.push({ kind: 'mask', before, after: snap(p.id, p.frame) })
  if (undo.length > 200) undo.shift()
  redo.length = 0
  clearCutHover()
}

export async function clickCut(id: string, frame: number, x: number, y: number, mode: Mode) {
  const sub = subject(id)
  if (mode === 'remove' && (!sub || !masks.subjectMask(sub, frame))) return
  const p = useCutSelect.getState().preview
  const pending = inFlight
  const session = st().session, token = ++operation
  ++serial
  wanted = null
  try {
    const result = p && p.id === id && p.frame === frame && p.mode === mode && Math.hypot(p.point.x - x, p.point.y - y) < .002
      ? p : pending && pending.id === id && pending.frame === frame && pending.mode === mode && Math.hypot(pending.point.x - x, pending.point.y - y) < .000001
        ? await pending.promise : await infer(id, frame, { x, y, label: mode === 'remove' ? 0 : 1 }, mode)
    if (result && token === operation && session === st().session && st().cut.subjectId === id) commit(result, { kind: 'click', point: result.point, mode, variant: result.index })
  } catch (error) { useCutSelect.setState({ error: error instanceof Error ? error.message : String(error) }) }
}

function restore(s: Snap) {
  choice = s.choice
  useEditor.setState(x => ({ subjects: x.subjects.map(sub => sub.id === s.id ? { ...sub, anchor: s.anchor, keyframes: [...sub.keyframes.filter(k => k.frame !== s.frame), ...(s.k ? [s.k] : [])].sort((a, b) => a.frame - b.frame) } : sub) }))
  masks.deleteFrame(s.id, s.frame)
  if (s.coarse !== undefined) masks.set(s.id, s.frame, 'coarse', s.coarse)
  if (s.fine !== undefined) masks.set(s.id, s.frame, 'fine', s.fine)
  masks.touch()
  useEditor.setState(x => ({ maskVersion: x.maskVersion + 1 }))
  syncSelection(s.id, s.frame)
  clearCutHover()
}

export function undoCut(forward = false) {
  ++operation
  useCutSelect.setState({ pendingRegion: null })
  const from = forward ? redo : undo, into = forward ? undo : redo, step = from.pop()
  if (step) {
    if (step.kind === 'mask') restore(forward ? step.after : step.before)
    else if (step.kind === 'preview') { ++serial; wanted = null; useCutSelect.setState({ preview: forward ? step.after : step.before }) }
    else {
      restoreSubjects(forward ? step.after : step.before)
      const id = forward ? step.activeAfter : step.activeBefore
      st().setCut({ subjectId: id, editing: subject(id ?? '')?.kind === 'tracked', tool: 'add' })
      clearCutHover()
    }
    into.push(step)
  }
}

export function resetCutSelection() {
  ++operation
  choice = null
  clearCutHover()
  if (marksTimer) clearTimeout(marksTimer)
  marksTimer = null
  if (warmTimer) clearTimeout(warmTimer)
  warmTimer = null
  inFlight = null
  undo.length = redo.length = 0
  if (raf) cancelAnimationFrame(raf)
  raf = 0
  useCutSelect.setState({ busy: false, error: null, marks: null, pendingRegion: null })
}

type RegionEdit = Extract<CutEdit, { kind: 'region' }>
async function inferRegion(id: string, frame: number, edit: RegionEdit, previous?: Uint8Array | null): Promise<Preview | null> {
  const s = subject(id)
  if (!s) return null
  const old = previous === undefined ? masks.subjectMask({ ...s, detail: false }, frame) : previous
  if (edit.mode === 'remove' && !old) return null
  const out = await selectRegion(s.assetId, frame, { points: edit.points, kind: edit.tool === 'objectBrush' ? 'stroke' : 'loop', size: edit.size })
  const index = objectVariant(out.masks)
  if (!out.masks[index]?.area) return null
  const variants = out.masks.map(mask => {
    const pixels = mask.pixels.slice()
    if (edit.mode !== 'replace' && old) for (let i = 0; i < pixels.length; i++) pixels[i] = edit.mode === 'remove' ? Math.min(old[i], 255 - pixels[i]) : Math.max(old[i], pixels[i])
    return { ...mask, pixels, logits: selectionPrior(pixels, out.width, out.height) }
  })
  return { id, frame, point: { ...edit.points[0], label: edit.mode === 'remove' ? 0 : 1 }, mode: edit.mode, variants, index, width: out.width, height: out.height }
}

/** Вся обводка — одна атомарная правка и один опорный кадр, независимо от числа подсказок сети. */
export async function regionCut(id: string, frame: number, points: RegionEdit['points'], tool: RegionEdit['tool'], mode: Mode, size = 40) {
  if (!points.length || (tool !== 'objectBrush' && points.length < 3)) return
  const session = st().session, token = ++operation
  clearCutHover()
  const pending: CutRegion = { points, kind: tool === 'objectBrush' ? 'stroke' : 'loop', size }
  useCutSelect.setState({ pendingRegion: pending, error: null })
  const edit: RegionEdit = { kind: 'region', points, tool, size, mode }
  try {
    const result = await inferRegion(id, frame, edit)
    if (result && token === operation && session === st().session && st().cut.subjectId === id && cutPlayer.frame() === frame) commit(result, edit)
  } catch (error) { if (token === operation) useCutSelect.setState({ error: error instanceof Error ? error.message : String(error) }) }
  finally { if (useCutSelect.getState().pendingRegion === pending) useCutSelect.setState({ pendingRegion: null }) }
}

export function brushCut(id: string, frame: number, points: { x: number; y: number }[], size: number, softness: number, erase: boolean) {
  const s = subject(id), dims = masks.dims(id)
  if (!s || !dims || !points.length) return
  const asset = st().assets[s.assetId]
  if (!asset || asset.kind === 'audio' || asset.kind === 'missing') return
  const base = masks.subjectMask(s, frame) ?? new Uint8Array(dims.w * dims.h)
  const pixels = paintCutBrush(base, dims.w, dims.h, asset.width, asset.height, points, size, softness, erase)
  const m = { pixels, logits: selectionPrior(pixels, dims.w, dims.h), score: 1, area: 0 }
  commit({ id, frame, point: { ...points[0], label: erase ? 0 : 1 }, mode: 'replace', variants: [m], index: 0, width: dims.w, height: dims.h }, { kind: 'brush', points, size, softness, erase })
}

export function clearCutFrame(id: string, frame: number) {
  const before = snap(id, frame)
  restore({ ...before, k: undefined, anchor: subject(id)?.keyframes.find(k => k.frame !== frame)?.frame ?? -1, coarse: undefined, fine: undefined, choice: null })
  undo.push({ kind: 'mask', before, after: snap(id, frame) })
  redo.length = 0
}

let marksTimer: ReturnType<typeof setTimeout> | null = null
export function showCutMarks(id: string | null) {
  if (marksTimer) clearTimeout(marksTimer)
  marksTimer = null
  if (id) useCutSelect.setState({ marks: id })
  else marksTimer = setTimeout(() => useCutSelect.setState({ marks: null }), 600)
}

export async function removeCutEdit(id: string, frame: number, index: number) {
  showCutMarks(null)
  const s = subject(id), dims = masks.dims(id)
  const k = s?.keyframes.find(k => k.frame === frame), asset = s && st().assets[s.assetId]
  if (!s || !dims || !k?.edits || !asset || asset.kind === 'missing' || asset.kind === 'audio') return
  const edits = k.edits.filter((_, i) => i !== index)
  if (!edits.length) { clearCutFrame(id, frame); return }
  const token = ++operation, session = st().session
  ++serial
  wanted = null
  useCutSelect.setState({ busy: true })
  let result: Preview | null = null
  const done: CutEdit[] = []
  try {
    for (const edit of edits) {
      const old = result?.variants[result.index]
      if (edit.kind === 'click') {
        result = await infer(id, frame, edit.point, edit.mode, old ? { ...old, edits: done } : null)
        if (result) result = chooseVariant(result, Math.min(result.variants.length - 1, Math.max(0, edit.variant)))
      } else if (edit.kind === 'brush') {
        const pixels = paintCutBrush(old?.pixels ?? new Uint8Array(dims.w * dims.h), dims.w, dims.h, asset.width, asset.height, edit.points, edit.size, edit.softness, edit.erase)
        result = { id, frame, point: { x: 0, y: 0, label: 1 }, mode: 'replace', variants: [{ pixels, logits: selectionPrior(pixels, dims.w, dims.h), score: 1, area: 0 }], index: 0, width: dims.w, height: dims.h }
      } else if (edit.kind === 'box') {
        const out = await selectAt(s.assetId, frame, null, null, [], edit.box)
        result = { id, frame, point: { x: .5, y: .5, label: 1 }, mode: 'replace', variants: out.masks, index: objectVariant(out.masks), width: out.width, height: out.height }
      } else if (edit.kind === 'region') {
        result = await inferRegion(id, frame, edit, old?.pixels ?? null)
      } else if (edit.kind === 'variant' && result) result = chooseVariant(result, Math.min(result.variants.length - 1, edit.index))
      done.push(edit)
      if (token !== operation || session !== st().session || !subject(id)) return
    }
    if (result) commit(result, edits[edits.length - 1], edits)
  } catch (error) { useCutSelect.setState({ error: error instanceof Error ? error.message : String(error) }) }
  finally { useCutSelect.setState({ busy: false }) }
}

export function newCutObject(clipId: string, kind: Subject['kind'] = 'tracked') {
  const before = st().subjects, activeBefore = st().cut.subjectId
  const created = createSubject(clipId, kind)
  if (created) { undo.push({ kind: 'objects', before, after: st().subjects, activeBefore, activeAfter: created.id }); redo.length = 0 }
  return created
}

export function deleteCutObject(id: string) {
  const before = st().subjects, activeBefore = st().cut.subjectId
  removeSubject(id)
  const activeAfter = st().cut.subjectId
  undo.push({ kind: 'objects', before, after: st().subjects, activeBefore, activeAfter })
  redo.length = 0
  clearCutHover()
}
