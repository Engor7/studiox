/// Движок вырезания на главном потоке: объекты внутри видео и фото, подсказки, очередь расчётов в воркере.
/// Принцип — считать только то, что нужно: объект живёт на отрезке своего слоя, а после правки
/// пересчитывается только часть от изменённого кадра в сторону от опорного.
import { useEditor, IDLE_RUNTIME } from '../store/editor'
import { masks, type Packed } from './masks'
import { canCut, clipFrameRange } from './project'
import { maskGrid } from './media'
import { markModel } from './modelStore'
import { packedCutResult } from './cutEdits'
import type { Keyframe, PromptBox, PromptPoint, Subject, SubjectRuntime, ImageAsset, VideoAsset, CutClip, CutResult, CutEdit, MaskPixels } from './types'
import type { SubjectSpec, WorkerRequest, WorkerResponse } from '../workers/protocol'
import type { CutRegion } from './cutRegion'

type Selected = Extract<WorkerResponse, { type: 'selected' }>
const selectionRequests = new Map<number, { resolve: (value: Selected) => void; reject: (error: Error) => void }>()

export function selectRegion(assetId: string, frame: number, region: CutRegion) {
  const asset = st().assets[assetId]
  if (!asset || (asset.kind !== 'video' && asset.kind !== 'image')) return Promise.reject(new Error('Нет исходника'))
  const reqId = ++reqSeq
  return new Promise<Selected>((resolve, reject) => {
    selectionRequests.set(reqId, { resolve, reject })
    send({ type: 'open', video: videoSpec(asset) })
    send({ type: 'region', reqId, assetId, frame, region })
  })
}

export function selectAt(assetId: string, frame: number, point: PromptPoint | null, prior: Float32Array | null = null, context: PromptPoint[] = [], box?: PromptBox) {
  const asset = st().assets[assetId]
  if (!asset || (asset.kind !== 'video' && asset.kind !== 'image')) return Promise.reject(new Error('Нет исходника'))
  const reqId = ++reqSeq
  return new Promise<Selected>((resolve, reject) => {
    selectionRequests.set(reqId, { resolve, reject })
    send({ type: 'open', video: videoSpec(asset) })
    send({ type: 'select', reqId, assetId, frame, point, prior, context, box })
  })
}

export function correctAt(assetId: string, frame: number, previous: MaskPixels, points: PromptPoint[]) {
  const asset = st().assets[assetId]
  if (!asset || (asset.kind !== 'video' && asset.kind !== 'image')) return Promise.reject(new Error('Нет исходника'))
  const reqId = ++reqSeq
  return new Promise<Selected>((resolve, reject) => {
    selectionRequests.set(reqId, { resolve, reject })
    send({ type: 'open', video: videoSpec(asset) })
    send({ type: 'correct', reqId, assetId, frame, previous, points })
  })
}

let worker: Worker | null = null
let reqSeq = 0
let jobSeq = 0

interface JobInfo {
  id: number
  subjectId: string
  kind: 'track' | 'refine' | 'auto'
  fwdFrom: number | null
  bwdFrom: number | null
  anchor: number
  lastFwd: number | null
  lastBwd: number | null
  started: number
}
const jobs = new Map<number, JobInfo>()
/** Текущая задача объекта (одна на объект) */
const current = new Map<string, number>()
/** Последний запрос предпросмотра по объекту — устаревшие ответы игнорируются */
const latestPredict = new Map<string, number>()

const st = () => useEditor.getState()
const subjectById = (id: string) => st().subjects.find((s) => s.id === id)
const runtimeOf = (id: string) => st().runtime[id] ?? IDLE_RUNTIME

function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('../workers/ml.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => onMessage(e.data)
    worker.onerror = (e) => {
      for (const request of selectionRequests.values()) request.reject(new Error(e.message || 'Воркер упал'))
      selectionRequests.clear()
      console.error('ML worker crashed', e)
      for (const id of current.keys()) patchRuntime(id, { phase: 'error', error: e.message || 'Воркер упал' })
      current.clear()
      jobs.clear()
      worker?.terminate()
      worker = null
      // Воркер нужен дальше: новый откроет все видео сам
      getWorker()
    }
    // Воркер с нейросетями создаётся только когда нужен, поэтому всё, что он должен знать о проекте, получает здесь
    for (const a of Object.values(st().assets)) if (a.kind === 'video' || (a.kind === 'image' && st().subjects.some((s) => s.assetId === a.id))) worker.postMessage({ type: 'open', video: videoSpec(a) } satisfies WorkerRequest)
    for (const s of st().subjects) seedWorker(s.id)
  }
  return worker
}

const send = (msg: WorkerRequest) => getWorker().postMessage(msg)

const videoSpec = (v: VideoAsset | ImageAsset) => ({
  kind: v.kind,
  assetId: v.id,
  file: v.file,
  frameTimes: v.kind === 'video' ? v.frameTimes : new Float64Array([0]),
  width: v.width,
  height: v.height,
  ...(v.kind === 'video' ? { maskW: v.maskW, maskH: v.maskH } : maskGrid(v.width, v.height)),
})

function spec(s: Subject): SubjectSpec {
  return { id: s.id, assetId: s.assetId, kind: s.kind, start: s.start, end: s.end, anchor: s.anchor, keyframes: s.keyframes, edge: s.edge }
}

// ---------------- пакетные обновления UI ----------------

let flushScheduled = false
const runtimePatches = new Map<string, Partial<SubjectRuntime>>()

function scheduleFlush() {
  if (flushScheduled) return
  flushScheduled = true
  requestAnimationFrame(flush)
}

function flush() {
  flushScheduled = false
  masks.touch()
  const patches = new Map(runtimePatches)
  runtimePatches.clear()
  useEditor.setState((s) => {
    const runtime = { ...s.runtime }
    for (const [id, p] of patches) if (runtime[id] || s.subjects.some((x) => x.id === id)) runtime[id] = { ...(runtime[id] ?? IDLE_RUNTIME), ...p }
    return { maskVersion: s.maskVersion + 1, runtime }
  })
}

/** Обновление состояния объекта: сразу (для логики) и в UI (пачкой). */
function patchRuntime(id: string, p: Partial<SubjectRuntime>, immediate = true) {
  if (immediate) {
    // Отложенный прогресс применяем раньше, чтобы он не затёр это состояние
    const pending = runtimePatches.get(id)
    runtimePatches.delete(id)
    useEditor.setState((s) => ({ runtime: { ...s.runtime, [id]: { ...(s.runtime[id] ?? IDLE_RUNTIME), ...pending, ...p } } }))
  } else {
    runtimePatches.set(id, { ...runtimePatches.get(id), ...p })
    scheduleFlush()
  }
}

// ---------------- сообщения воркера ----------------

function onMessage(msg: WorkerResponse) {
  if (msg.type === 'selected') {
    selectionRequests.get(msg.reqId)?.resolve(msg)
    selectionRequests.delete(msg.reqId)
    return
  }
  if (msg.type === 'error' && msg.reqId !== undefined && selectionRequests.has(msg.reqId)) {
    selectionRequests.get(msg.reqId)!.reject(new Error(msg.message))
    selectionRequests.delete(msg.reqId)
    if (msg.model) markModel(msg.model.pack, msg.model.state)
    return
  }
  switch (msg.type) {
    case 'model-progress':
      useEditor.setState((s) => ({
        modelLoad: { ...s.modelLoad, [msg.kind]: { name: msg.name, loaded: msg.loaded, total: msg.total, ready: false, device: null } },
      }))
      break
    case 'model-ready':
      useEditor.setState((s) => ({
        modelLoad: { ...s.modelLoad, [msg.kind]: { name: msg.name, loaded: 1, total: 1, ready: true, device: msg.device } },
      }))
      break
    case 'predicted': {
      if (latestPredict.get(msg.subjectId) !== msg.reqId) return
      if (!subjectById(msg.subjectId)) return
      masks.set(msg.subjectId, msg.frame, 'coarse', msg.data)
      if (runtimeOf(msg.subjectId).phase === 'error') patchRuntime(msg.subjectId, { phase: 'idle', error: null })
      useEditor.setState({ lastPredict: { subjectId: msg.subjectId, frame: msg.frame, iou: msg.iou, score: msg.score, ms: msg.ms } })
      scheduleFlush()
      break
    }
    case 'job-start': {
      const job = jobs.get(msg.jobId)
      if (!job || current.get(job.subjectId) !== job.id) return
      patchRuntime(job.subjectId, { phase: job.kind === 'refine' ? 'refining' : 'tracking', done: 0, total: msg.total, error: null })
      break
    }
    case 'mask': {
      const job = jobs.get(msg.jobId)
      if (!job || current.get(job.subjectId) !== job.id) return
      const subj = subjectById(job.subjectId)
      if (!subj || msg.frame < subj.start || msg.frame > subj.end) return
      // При досчёте трекер восстанавливает память от опорного. Готовые кадры не заменяем.
      if (job.kind === 'track' && (msg.frame >= job.anchor
        ? job.fwdFrom === null || msg.frame < job.fwdFrom
        : job.bwdFrom === null || msg.frame > job.bwdFrom)) return
      masks.set(msg.subjectId, msg.frame, msg.layer, msg.data as Packed)
      if (job.kind === 'track') {
        if (job.fwdFrom !== null && msg.frame >= job.anchor) job.lastFwd = msg.frame
        else job.lastBwd = msg.frame
      }
      scheduleFlush()
      break
    }
    case 'progress': {
      const job = jobs.get(msg.jobId)
      if (!job || current.get(job.subjectId) !== job.id) return
      patchRuntime(job.subjectId, { done: msg.done, total: msg.total }, false)
      break
    }
    case 'job-done': {
      const job = jobs.get(msg.jobId)
      jobs.delete(msg.jobId)
      if (!job || current.get(job.subjectId) !== job.id) return
      current.delete(job.subjectId)
      const s = subjectById(job.subjectId)
      if (!s) return
      if (msg.cancelled) {
        if (job.kind === 'track') restoreDirty(job)
        if (runtimeOf(s.id).phase !== 'error') patchRuntime(s.id, { phase: 'idle' })
        return
      }
      patchRuntime(s.id, { phase: 'idle' })
      if (job.kind === 'track' && s.detail && st().cut.clipId === s.clipId) refineSubject(s.id)
      break
    }
    case 'error': {
      // Модели нет на диске: окно выреза показывает установку, объект просто ждёт
      if (msg.model) {
        markModel(msg.model.pack, msg.model.state)
        break
      }
      if (msg.jobId !== undefined) {
        const job = jobs.get(msg.jobId)
        if (job) patchRuntime(job.subjectId, { phase: 'error', error: msg.message })
      } else if (msg.reqId !== undefined) {
        for (const [sid, rid] of latestPredict) if (rid === msg.reqId) patchRuntime(sid, { phase: 'error', error: msg.message })
      } else {
        console.error(msg.message)
        useEditor.setState({ importError: msg.message })
      }
      break
    }
  }
}

/** Что останется пересчитать, если задача трекинга оборвётся сейчас. */
function dirtyAfter(job: JobInfo, s: Subject) {
  let { dirtyFwd, dirtyBwd } = runtimeOf(s.id)
  if (job.fwdFrom !== null) {
    const resume = job.lastFwd === null ? job.fwdFrom : job.lastFwd + 1
    if (resume <= s.end) dirtyFwd = Math.min(dirtyFwd ?? Infinity, resume)
  }
  if (job.bwdFrom !== null) {
    const resume = job.lastBwd === null ? job.bwdFrom : job.lastBwd - 1
    if (resume >= s.start) dirtyBwd = Math.max(dirtyBwd ?? -Infinity, resume)
  }
  return { dirtyFwd, dirtyBwd }
}

/** Задача трекинга прервана — помечаем к пересчёту то, что она не успела. */
function restoreDirty(job: JobInfo) {
  const s = subjectById(job.subjectId)
  if (s) patchRuntime(s.id, dirtyAfter(job, s))
}

function cancelJob(subjectId: string) {
  const id = current.get(subjectId)
  if (id === undefined) return
  const job = jobs.get(id)
  current.delete(subjectId)
  send({ type: 'cancel', jobId: id })
  if (job?.kind === 'track') restoreDirty(job)
  patchRuntime(subjectId, { phase: 'idle' })
}

function startJob(job: Omit<JobInfo, 'id' | 'lastFwd' | 'lastBwd' | 'started'>, req: (id: number) => WorkerRequest) {
  if (st().cut.clipId !== subjectById(job.subjectId)?.clipId) return
  cancelJob(job.subjectId)
  const id = ++jobSeq
  jobs.set(id, { ...job, id, lastFwd: null, lastBwd: null, started: performance.now() })
  current.set(job.subjectId, id)
  patchRuntime(job.subjectId, { phase: 'queued', done: 0, total: 0, error: null })
  send(req(id))
}

// ---------------- публичный API ----------------

/** Другой проект: воркер со всеми видео и памятью трекера не нужен, новый создастся, когда понадобится. */
export function resetEngine() {
  for (const request of selectionRequests.values()) request.reject(new Error('Проект закрыт'))
  selectionRequests.clear()
  worker?.terminate()
  worker = null
  jobs.clear()
  current.clear()
  latestPredict.clear()
  runtimePatches.clear()
  clipboardMasks.clear()
}

/** Новое видео в проекте — воркер открывает его у себя. */
export function registerAsset(asset: VideoAsset) {
  send({ type: 'open', video: videoSpec(asset) })
  warmTracker()
}

/** Трекер грузим заранее: к первому клику он уже будет готов. */
export function warmTracker() {
  send({ type: 'warmup', tracker: st().tracker })
}

/** Файл привязан заново: уже запущенному воркеру надо его открыть. Незапущенный откроет сам при создании. */
export function reopenAsset(asset: VideoAsset | ImageAsset) {
  if (asset.kind === 'image' && !st().subjects.some((s) => s.assetId === asset.id)) return
  worker?.postMessage({ type: 'open', video: videoSpec(asset) } satisfies WorkerRequest)
}

export function unregisterAsset(assetId: string) {
  send({ type: 'close', assetId })
}

const COLORS = ['#ff4d6d', '#4cc9f0', '#ffd60a', '#3ddc97', '#c77dff', '#f77f00']

const clipOf = (id: string) => st().clips.find((c): c is CutClip => c.id === id && canCut(c))
const assetOf = (id: string) => {
  const a = st().assets[id]
  return a?.kind === 'video' || a?.kind === 'image' ? a : undefined
}

/** Новый объект в слое. У фото один кадр, у видео — весь отрезок. */
export function createSubject(clipId: string, kind: Subject['kind']): Subject | null {
  const clip = clipOf(clipId)
  const asset = clip && assetOf(clip.assetId)
  if (!clip || !asset) return null
  const [start, end] = clip.kind === 'video' && asset.kind === 'video' ? clipFrameRange(clip, asset) : [0, 0]
  if (asset.kind === 'image') send({ type: 'open', video: videoSpec(asset) })
  const siblings = st().subjects.filter((x) => x.clipId === clipId)
  const subject: Subject = {
    id: `s${Date.now().toString(36)}${siblings.length}`,
    clipId,
    assetId: asset.id,
    name: kind === 'auto' ? 'Главный объект' : `Объект ${siblings.filter((x) => x.kind === 'tracked').length + 1}`,
    color: COLORS[siblings.length % COLORS.length],
    kind,
    start,
    end,
    keyframes: [],
    anchor: -1,
    detail: true,
    edge: 0.5,
    enabled: true,
  }
  const grid = videoSpec(asset)
  masks.register(subject.id, grid.maskW, grid.maskH)
  useEditor.setState((x) => ({
    subjects: [...x.subjects, subject],
    runtime: { ...x.runtime, [subject.id]: IDLE_RUNTIME },
    cut: { ...x.cut, subjectId: subject.id, editing: kind === 'tracked', tool: 'add' },
  }))
  masks.touch()
  if (kind === 'auto') runAuto(subject.id)
  return subject
}

const newSubjectId = () => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

/**
 * Отдать воркеру готовые маски трекера там, где края ещё не уточнены, — чтобы копия объекта
 * (или вернувшийся по отмене) могла досчитать уточнение без повторного трекинга.
 */
function seedWorker(id: string) {
  const s = subjectById(id)
  if (!s || s.kind !== 'tracked') return
  const frames: number[] = []
  const data: (ArrayBuffer | null)[] = []
  for (let f = s.start; f <= s.end; f++) {
    if (masks.has(id, f, 'fine')) continue
    const p = masks.packed(id, f, 'coarse')
    if (p === undefined) continue
    frames.push(f)
    data.push(p)
  }
  if (frames.length) send({ type: 'seed', subjectId: id, tracker: st().tracker, anchor: s.anchor, frames, data })
}

/** Копирует объекты слоя (с готовыми масками) в другой слой — для дубля и разрезания. */
export function copySubjects(fromClip: string, toClip: string) {
  const added: Subject[] = []
  const runtime: Record<string, SubjectRuntime> = {}
  for (const x of st().subjects) {
    if (x.clipId !== fromClip) continue
    const id = newSubjectId()
    masks.copy(x.id, id)
    added.push({ ...x, id, clipId: toClip, origin: x.origin ?? x.id })
    // Память трекера у копии своя (пустая) — при правке пересчитается от опорного кадра
    runtime[id] = { ...runtimeOf(x.id), phase: 'idle', done: 0, total: 0, error: null }
  }
  if (!added.length) return
  useEditor.setState((x) => ({ subjects: [...x.subjects, ...added], runtime: { ...x.runtime, ...runtime } }))
  for (const a of added) seedWorker(a.id)
  scheduleFlush()
}

/**
 * Слой разрезан: правая часть toClip получает копии объектов (с масками), обе части подгоняют
 * отрезки объектов под себя. Маски по кадрам исходника те же — ничего не пересчитывается.
 */
export function forkSubjects(fromClip: string, toClip: string) {
  for (const s of st().subjects) if (s.clipId === fromClip) cancelJob(s.id)
  copySubjects(fromClip, toClip)
  syncClipSubjects(fromClip)
  syncClipSubjects(toClip)
}

/**
 * Части слоя склеиваются: объекты правой части, отрезанные от того же исходного объекта,
 * отдают свои маски и подсказки левой; остальные просто переходят в левый слой.
 * Вызывать до того, как левый слой растянут, а правый удалён.
 */
export function joinSubjects(leftClip: string, rightClip: string) {
  const lineage = (s: Subject) => s.origin ?? s.id
  const left = st().subjects.filter((s) => s.clipId === leftClip)
  for (const r of st().subjects.filter((s) => s.clipId === rightClip)) {
    const l = left.find((x) => lineage(x) === lineage(r) && x.kind === r.kind)
    if (!l) {
      setSubject(r.id, { clipId: leftClip })
      continue
    }
    cancelJob(l.id)
    cancelJob(r.id)
    masks.absorb(l.id, r.id, r.start, r.end)
    const own = new Set(r.keyframes.map((k) => k.frame))
    const keyframes = [...l.keyframes.filter((k) => !own.has(k.frame)), ...r.keyframes].sort((a, b) => a.frame - b.frame)
    // Отрезок левой части растянет syncClipSubjects: подсказки правой части в него попадут,
    // а кадры, для которых маски уже есть, пересчитываться не будут
    setSubject(l.id, { keyframes, anchor: l.anchor >= 0 ? l.anchor : r.anchor })
    removeSubject(r.id)
    seedWorker(l.id)
  }
  scheduleFlush()
}

/** Переносит объекты на другой слой (вырез на новый слой). */
export function moveSubjects(fromClip: string, toClip: string) {
  useEditor.setState((x) => ({ subjects: x.subjects.map((s) => (s.clipId === fromClip ? { ...s, clipId: toClip } : s)) }))
}

/** Удалить все объекты слоя (слой удалён). */
export function removeClipSubjects(clipId: string) {
  for (const s of st().subjects.filter((x) => x.clipId === clipId)) removeSubject(s.id)
}

export function removeSubject(id: string) {
  cancelJob(id)
  latestPredict.delete(id)
  masks.remove(id)
  send({ type: 'forget', subjectId: id })
  useEditor.setState((s) => {
    const runtime = { ...s.runtime }
    delete runtime[id]
    return {
      subjects: s.subjects.filter((x) => x.id !== id),
      runtime,
      cut: s.cut.subjectId === id ? { ...s.cut, subjectId: null, editing: false } : s.cut,
    }
  })
  scheduleFlush()
}

function setSubject(id: string, p: Partial<Subject>) {
  useEditor.setState((s) => ({ subjects: s.subjects.map((x) => (x.id === id ? { ...x, ...p } : x)) }))
}

/** Свойства, не требующие пересчёта трекера. */
export function updateSubject(id: string, p: Partial<Pick<Subject, 'name' | 'color' | 'enabled' | 'detail' | 'edge'>>) {
  const s = subjectById(id)
  if (!s) return
  setSubject(id, p)
  scheduleFlush()
  if (s.kind !== 'tracked') return
  if (p.edge !== undefined && p.edge !== s.edge) {
    cancelJob(id)
    masks.clearLayer(id, 'fine')
  }
  if (p.detail === false && runtimeOf(id).phase === 'refining') cancelJob(id)
}

/** Пометить, что после правки кадра `frame` нужно пересчитать трекинг. */
function markDirty(s: Subject, frame: number) {
  const rt = runtimeOf(s.id)
  if (frame === s.anchor) patchRuntime(s.id, { dirtyFwd: s.anchor, dirtyBwd: s.anchor })
  else if (frame > s.anchor) patchRuntime(s.id, { dirtyFwd: Math.min(rt.dirtyFwd ?? Infinity, frame) })
  else patchRuntime(s.id, { dirtyBwd: Math.max(rt.dirtyBwd ?? -Infinity, frame) })
}

function predict(s: Subject, frame: number) {
  const reqId = ++reqSeq
  latestPredict.set(s.id, reqId)
  send({ type: 'predict', reqId, tracker: st().tracker, subject: spec(s), frame })
}

/** Готовая правка не возвращается в старый декодер с накопленными точками. */
export function commitSelection(id: string, frame: number, result: CutResult, edit: CutEdit) {
  const s = subjectById(id)
  if (!s || s.kind !== 'tracked' || frame < s.start || frame > s.end) return
  if (current.has(id)) cancelJob(id)
  latestPredict.delete(id)
  const old = s.keyframes.find(k => k.frame === frame)
  const point = edit.kind === 'click' && edit.mode === 'replace' ? edit.point : old?.points[0]
  const next: Keyframe = { frame, points: point ? [point] : [], box: null, edits: [...(old?.edits ?? []), edit], result }
  const keyframes = [...s.keyframes.filter(k => k.frame !== frame), next].sort((a, b) => a.frame - b.frame)
  const anchor = s.anchor < 0 ? frame : s.anchor
  setSubject(id, { keyframes, anchor })
  masks.set(id, frame, 'coarse', packedCutResult(result))
  markDirty({ ...s, anchor, keyframes }, frame)
  if (st().assets[s.assetId]?.kind === 'image') patchRuntime(id, { dirtyFwd: null, dirtyBwd: null })
  send({ type: 'forget', subjectId: id })
  seedWorker(id)
  scheduleFlush()
}

export function syncSelection(id: string, frame: number) {
  cancelJob(id)
  latestPredict.delete(id)
  const s = subjectById(id)
  if (s) {
    markDirty(s, frame)
    if (st().assets[s.assetId]?.kind === 'image') patchRuntime(id, { dirtyFwd: null, dirtyBwd: null })
  }
  send({ type: 'forget', subjectId: id })
  seedWorker(id)
  scheduleFlush()
}

/** Меняет подсказки на кадре и сразу показывает результат. */
function editKeyframe(id: string, frame: number, edit: (k: Keyframe) => Keyframe) {
  const s = subjectById(id)
  if (!s || s.kind !== 'tracked') return
  // Правка во время расчёта этого объекта делает его результат неактуальным
  if (current.get(id) !== undefined) cancelJob(id)
  const old = s.keyframes.find((k) => k.frame === frame) ?? { frame, points: [], box: null }
  const next = { ...edit(old), result: undefined, edits: undefined }
  const empty = next.points.length === 0 && !next.box
  let keyframes = s.keyframes.filter((k) => k.frame !== frame)
  if (!empty) keyframes = [...keyframes, next].sort((a, b) => a.frame - b.frame)
  let anchor = s.anchor
  if (anchor < 0 && !empty) anchor = frame
  if (anchor === frame && empty) {
    // Опорный кадр опустел — опорным становится ближайший оставшийся ключевой кадр
    anchor = keyframes.length ? keyframes.reduce((a, k) => (Math.abs(k.frame - frame) < Math.abs(a - frame) ? k.frame : a), keyframes[0].frame) : -1
  }
  if (frame < s.start || frame > s.end) return
  const updated: Subject = { ...s, keyframes, anchor }
  setSubject(id, { keyframes, anchor })
  if (anchor !== s.anchor) {
    // Новый опорный кадр — вся память трекера заново
    patchRuntime(id, { dirtyFwd: anchor >= 0 ? anchor : null, dirtyBwd: anchor >= 0 ? anchor : null })
    if (anchor < 0) {
      masks.clearLayer(id, 'coarse')
      masks.clearLayer(id, 'fine')
      scheduleFlush()
      return
    }
  } else markDirty(updated, frame)
  if (empty) {
    // Подсказок на кадре не осталось — показываем то, что даст трекер после пересчёта
    if (anchor >= 0 && anchor !== frame) predict(updated, frame)
    return
  }
  predict(updated, frame)
}

export function addPoint(id: string, frame: number, p: PromptPoint) {
  editKeyframe(id, frame, (k) => ({ ...k, points: [...k.points, p] }))
}

export function addPoints(id: string, frame: number, ps: PromptPoint[]) {
  if (ps.length) editKeyframe(id, frame, (k) => ({ ...k, points: [...k.points, ...ps] }))
}

export function removePoint(id: string, frame: number, index: number) {
  editKeyframe(id, frame, (k) => ({ ...k, points: k.points.filter((_, i) => i !== index) }))
}

export function setBox(id: string, frame: number, box: PromptBox | null) {
  editKeyframe(id, frame, (k) => ({ ...k, box }))
}

export function clearKeyframe(id: string, frame: number) {
  editKeyframe(id, frame, (k) => ({ ...k, points: [], box: null }))
}

export function undoPrompt(id: string, frame: number) {
  const k = subjectById(id)?.keyframes.find((x) => x.frame === frame)
  if (!k) return
  if (k.points.length) editKeyframe(id, frame, (x) => ({ ...x, points: x.points.slice(0, -1) }))
  else if (k.box) editKeyframe(id, frame, (x) => ({ ...x, box: null }))
}

/** Показать маску трекера на кадре без подсказок (например, перед правкой). */
export function previewFrame(id: string, frame: number) {
  const s = subjectById(id)
  if (!s || s.kind !== 'tracked' || s.anchor < 0) return
  predict(s, frame)
}

/** Первый (или последний, если back) кадр без маски трекера в [a, b]. */
function firstMissing(id: string, a: number, b: number, back = false) {
  if (back) {
    for (let f = b; f >= a; f--) if (!masks.has(id, f, 'coarse')) return f
  } else for (let f = a; f <= b; f++) if (!masks.has(id, f, 'coarse')) return f
  return null
}

/**
 * Отрезок объекта = отрезок слоя. Слой подрезали или растянули — подгоняем объекты:
 * подсказки вне отрезка убираются, маски вне отрезка откладываются в запас (вернутся при расширении),
 * к досчёту помечаются только кадры, для которых масок действительно нет.
 */
function setSubjectRange(id: string, a: number, b: number) {
  const s = subjectById(id)
  if (!s || (a === s.start && b === s.end)) return
  const keyframes = s.keyframes.filter((k) => k.frame >= a && k.frame <= b)
  let anchor = s.anchor
  if (anchor >= 0 && (anchor < a || anchor > b)) {
    anchor = keyframes.length ? keyframes.reduce((m, k) => (Math.abs(k.frame - s.anchor) < Math.abs(m - s.anchor) ? k.frame : m), keyframes[0].frame) : -1
  }
  if ((a > s.start || b < s.end) && current.has(id)) cancelJob(id)
  masks.fitRange(id, a, b)
  const rt = runtimeOf(id)
  if (anchor !== s.anchor) {
    // Опорный кадр выпал. Готовые маски остаются верными; память трекера от нового опорного кадра
    // соберётся при следующей правке. Если что-то ждало пересчёта — пересчитываем от него.
    const pending = rt.dirtyFwd !== null || rt.dirtyBwd !== null
    patchRuntime(id, { dirtyFwd: pending && anchor >= 0 ? anchor : null, dirtyBwd: pending && anchor >= 0 ? anchor : null })
  } else if (s.kind === 'tracked' && anchor >= 0) {
    if (b > s.end) {
      const m = firstMissing(id, s.end + 1, b)
      if (m !== null) patchRuntime(id, { dirtyFwd: Math.min(rt.dirtyFwd ?? Infinity, m) })
    }
    if (a < s.start) {
      const m = firstMissing(id, a, s.start - 1, true)
      if (m !== null) patchRuntime(id, { dirtyBwd: Math.max(runtimeOf(id).dirtyBwd ?? -Infinity, m) })
    }
  }
  setSubject(id, { start: a, end: b, keyframes, anchor })
  if (b > s.end || a < s.start) seedWorker(id)
  scheduleFlush()
}

/** Слой видео подрезан / сдвинут по исходнику — объекты следуют за ним. */
export function syncClipSubjects(clipId: string) {
  const clip = clipOf(clipId)
  const asset = clip && assetOf(clip.assetId)
  if (!clip || !asset) return
  const [a, b] = clip.kind === 'video' && asset.kind === 'video' ? clipFrameRange(clip, asset) : [0, 0]
  for (const s of st().subjects) if (s.clipId === clipId) setSubjectRange(s.id, a, b)
}

/** После правки слоя обновляем только границы. Расчёт запускает кнопка окна. */
export function commitClip(clipId: string) {
  stopClip(clipId)
  syncClipSubjects(clipId)
}

function missing(id: string, from: number, to: number, layer: 'coarse' | 'fine') {
  const out: number[] = []
  for (let f = from; f <= to; f++) if (!masks.has(id, f, layer)) out.push(f)
  return out
}

/** Запустить отслеживание (только то, что устарело или ещё не посчитано). */
export function trackSubject(id: string) {
  const s = subjectById(id)
  if (!s) return
  if (s.kind === 'auto') return runAuto(id)
  if (s.anchor < 0) {
    patchRuntime(id, { phase: 'error', error: 'Сначала укажи объект кликом на кадре' })
    return
  }
  // Сначала останавливаем текущий расчёт: он вернёт в «грязные» то, что не успел
  cancelJob(id)
  const rt = runtimeOf(id)
  let fwd = rt.dirtyFwd
  let bwd = rt.dirtyBwd
  // Дыры в покрытии (например, после смены модели или сбоя) — тоже досчитать
  if (fwd === null) {
    const m = missing(id, s.anchor, s.end, 'coarse')
    if (m.length) fwd = m[0]
  }
  if (bwd === null) {
    const m = missing(id, s.start, s.anchor, 'coarse')
    if (m.length) bwd = m[m.length - 1]
  }
  // Опорный кадр уже выбран; назад нужны кадры перед ним. Иначе после Стоп
  // готовый опорный кадр ошибочно выглядит как новая правка вместо досчёта.
  if (bwd === s.anchor) bwd--
  if (bwd !== null && bwd < s.start) bwd = null
  if (fwd === null && bwd === null) {
    if (s.detail) refineSubject(id)
    return
  }
  patchRuntime(id, { dirtyFwd: null, dirtyBwd: null })
  const tracker = st().tracker
  startJob({ subjectId: id, kind: 'track', fwdFrom: fwd, bwdFrom: bwd, anchor: s.anchor }, (jobId) => ({
    type: 'track',
    jobId,
    tracker,
    subject: spec(s),
    fwdFrom: fwd,
    bwdFrom: bwd,
  }))
}

/** Уточнить края: кадры, где есть маска трекера, но нет уточнённой. */
export function refineSubject(id: string, all = false) {
  const s = subjectById(id)
  if (!s || s.kind !== 'tracked') return
  if (all) masks.clearLayer(id, 'fine')
  const frames: number[] = []
  for (let f = s.start; f <= s.end; f++) if (masks.has(id, f, 'coarse') && !masks.has(id, f, 'fine')) frames.push(f)
  if (frames.length === 0) return
  const matting = st().matting
  startJob({ subjectId: id, kind: 'refine', fwdFrom: null, bwdFrom: null, anchor: s.anchor }, (jobId) => ({
    type: 'refine',
    jobId,
    matting,
    subject: spec(s),
    frames,
  }))
}

function runAuto(id: string, all = false) {
  const s = subjectById(id)
  if (!s) return
  if (all) masks.clearLayer(id, 'fine')
  const frames = missing(id, s.start, s.end, 'fine')
  if (frames.length === 0) return
  const matting = st().matting
  startJob({ subjectId: id, kind: 'auto', fwdFrom: null, bwdFrom: null, anchor: -1 }, (jobId) => ({
    type: 'auto',
    jobId,
    matting,
    subject: spec(s),
    frames,
  }))
}

/** Пересчитать объект полностью (с нуля). */
export function recomputeSubject(id: string) {
  const s = subjectById(id)
  if (!s) return
  if (s.kind === 'auto') return runAuto(id, true)
  if (s.anchor < 0) return
  send({ type: 'forget', subjectId: id })
  patchRuntime(id, { dirtyFwd: s.anchor, dirtyBwd: s.anchor })
  masks.clearLayer(id, 'fine')
  trackSubject(id)
}

export function stopSubject(id: string) {
  cancelJob(id)
  latestPredict.delete(id)
}

/** Остановить все объекты слоя, в том числе ожидающие в очереди воркера. */
export function stopClip(clipId: string) {
  for (const s of st().subjects) if (s.clipId === clipId) stopSubject(s.id)
}

export function trackClip(clipId: string) {
  for (const s of st().subjects) if (s.clipId === clipId && s.enabled && (s.kind === 'auto' || s.anchor >= 0)) trackSubject(s.id)
}

export function remainingSeconds(id: string) {
  const jobId = current.get(id), job = jobId === undefined ? undefined : jobs.get(jobId)
  const rt = runtimeOf(id)
  return job && rt.done > 0 ? Math.ceil((performance.now() - job.started) / 1000 / rt.done * Math.max(0, rt.total - rt.done)) : null
}

export function isBusy(id: string) {
  return current.has(id)
}

/** Смена трекера: память старой модели не годится — всё отслеживаемое к пересчёту. */
export function setTracker(t: import('./trackers').TrackerId) {
  if (st().tracker === t) return
  for (const s of st().subjects) {
    if (s.kind !== 'tracked') continue
    cancelJob(s.id)
    if (s.anchor >= 0) patchRuntime(s.id, { dirtyFwd: s.anchor, dirtyBwd: s.anchor })
  }
  useEditor.setState({ tracker: t })
  if (Object.keys(st().assets).length) send({ type: 'warmup', tracker: t })
}

export function setMatting(m: import('./models').ModelId) {
  useEditor.setState({ matting: m })
}

// ---------------- отмена / буфер обмена ----------------

/**
 * Вернуть объекты к снимку (⌘Z / ⇧⌘Z). Удалённые возвращаются из корзины масок,
 * у изменённых пересчитывается только то, что действительно устарело.
 */
export function restoreSubjects(snap: Subject[]) {
  const cur = new Map(st().subjects.map((s) => [s.id, s]))
  const keep = new Set(snap.map((s) => s.id))
  for (const s of cur.values()) if (!keep.has(s.id)) removeSubject(s.id)
  const touched: string[] = []
  const runtime: Record<string, SubjectRuntime> = {}
  for (const s of snap) {
    const c = cur.get(s.id)
    if (c === s) continue
    if (!c) {
      if (!masks.restore(s.id)) {
        const a = assetOf(s.assetId)
        if (a) {
          const grid = videoSpec(a)
          masks.register(s.id, grid.maskW, grid.maskH)
        }
      }
      runtime[s.id] = IDLE_RUNTIME
      touched.push(s.id)
      continue
    }
    const prompts = c.anchor !== s.anchor || JSON.stringify(c.keyframes) !== JSON.stringify(s.keyframes)
    if (prompts || c.start !== s.start || c.end !== s.end || c.edge !== s.edge || c.detail !== s.detail) {
      cancelJob(s.id)
      masks.fitRange(s.id, s.start, s.end)
      if (c.edge !== s.edge) masks.clearLayer(s.id, 'fine')
      if (prompts) runtime[s.id] = { ...runtimeOf(s.id), dirtyFwd: s.anchor >= 0 ? s.anchor : null, dirtyBwd: s.anchor >= 0 ? s.anchor : null }
      touched.push(s.id)
    }
  }
  useEditor.setState((x) => ({ subjects: snap, runtime: { ...x.runtime, ...runtime } }))
  for (const id of touched) {
    seedWorker(id)
  }
  scheduleFlush()
}

/** Что объект должен ещё посчитать: для сохранения. running — расчёт шёл в момент записи. */
export interface SubjectWork {
  fwd: number | null
  bwd: number | null
  running?: boolean
}

/** Что объектам осталось пересчитать, с учётом идущих расчётов. Пустые записи не нужны. */
export function pendingWork(): Record<string, SubjectWork> {
  const out: Record<string, SubjectWork> = {}
  for (const s of st().subjects) {
    const id = current.get(s.id)
    const job = id === undefined ? undefined : jobs.get(id)
    const { dirtyFwd: fwd, dirtyBwd: bwd } = job?.kind === 'track' ? dirtyAfter(job, s) : runtimeOf(s.id)
    if (job) out[s.id] = { fwd, bwd, running: true }
    else if (fwd !== null || bwd !== null) out[s.id] = { fwd, bwd }
  }
  return out
}

/**
 * Запуск: объекты из сохранённого проекта, их маски уже в банке. Память трекера не сохраняется, правка соберёт её от опорного кадра.
 * Прерванный расчёт ждёт явного нажатия «Досчитать» в окне.
 */
export function reviveSubjects(list: Subject[], work: Record<string, SubjectWork>) {
  const runtime: Record<string, SubjectRuntime> = {}
  for (const s of list) runtime[s.id] = { ...IDLE_RUNTIME, dirtyFwd: work[s.id]?.fwd ?? null, dirtyBwd: work[s.id]?.bwd ?? null }
  useEditor.setState({ subjects: list, runtime })
}

/** Объекты слоя для буфера обмена: метаданные + копии масок под служебными id. */
export interface SubjectsCopy {
  subjects: Subject[]
}

const clipboardMasks = new Set<string>()

export function copyForClipboard(clipId: string, tag: string): SubjectsCopy {
  const subjects: Subject[] = []
  for (const s of st().subjects) {
    if (s.clipId !== clipId) continue
    const id = `cb:${tag}:${s.id}`
    masks.copy(s.id, id)
    clipboardMasks.add(id)
    subjects.push({ ...s, id, origin: s.origin ?? s.id })
  }
  return { subjects }
}

/** Новый буфер обмена — старые служебные маски больше не нужны. */
export function clearClipboardMasks() {
  for (const id of clipboardMasks) masks.remove(id, false)
  clipboardMasks.clear()
}

/** Вставить объекты из буфера в новый слой (его отрезок уже задан) и подогнать их под него. */
export function pasteSubjects(copy: SubjectsCopy, toClip: string) {
  const added: Subject[] = []
  const runtime: Record<string, SubjectRuntime> = {}
  for (const x of copy.subjects) {
    const id = newSubjectId()
    masks.copy(x.id, id)
    added.push({ ...x, id, clipId: toClip })
    runtime[id] = IDLE_RUNTIME
  }
  if (!added.length) return
  useEditor.setState((x) => ({ subjects: [...x.subjects, ...added], runtime: { ...x.runtime, ...runtime } }))
  syncClipSubjects(toClip)
  for (const a of added) seedWorker(a.id)
  scheduleFlush()
}

/** Маска объекта на кадре для подсветки при выделении. */
export function subjectMaskAt(s: Subject, frame: number) {
  return masks.subjectMask(s, frame)
}
