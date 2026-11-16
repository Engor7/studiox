/// ML-воркер: держит видео (WebCodecs через mediabunny), трекер SAM 2.1 и сеть матирования.
/// Считает маски только для тех объектов и отрезков, которые попросили.
import * as ort from 'onnxruntime-web/webgpu'
import { ALL_FORMATS, BlobSource, Input, VideoSampleSink, type VideoSample } from 'mediabunny'
import { inflateSync } from 'fflate'
// Нативный WebGPU-EP onnxruntime (C++/Dawn, сборка asyncify). WASM-файлы отдельными ассетами, а не
// встроенными в бандл, — чтобы многопоточный WASM не запускал весь наш воркер как pthread.
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import ortMjsUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'
import { MODELS, type ModelId } from '../lib/models'
import { TRACKERS, type TrackerId } from '../lib/trackers'
import { Matting, type Draw } from './matting'
import { ModelFileError } from './fetchModel'
import { SamTracker, type Bank, type FrameMemory, type Encoded } from './sam'
import { SelectModel } from './select'
import { decodeRegion } from './region'
import { readCutResult } from '../lib/cutEdits'
import { objectVariant } from '../lib/cutRefine'
import { alphaToGrid, bbox, expandRect, fuseWithMatting, logitsToGrid, pack, sampleAlpha } from './compose'
import { cleanCutLogits } from '../lib/cutTopology'
import { cutAlpha } from '../lib/cutAlpha'
import type { SubjectSpec, VideoSpec, WorkerRequest, WorkerResponse } from './protocol'

ort.env.wasm.wasmPaths = {
  wasm: new URL(ortWasmUrl, self.location.href).href,
  mjs: new URL(ortMjsUrl, self.location.href).href,
}
ort.env.logLevel = 'error'

const scope = self as unknown as {
  postMessage(msg: WorkerResponse, transfer?: Transferable[]): void
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null
}
const post = (msg: WorkerResponse, transfer?: Transferable[]) => scope.postMessage(msg, transfer)

const MAX_RECENT = 15

// ---------------- видео ----------------

type Sample = Pick<VideoSample, 'drawWithFit' | 'close'>
interface SampleSource {
  getSample(t: number): Promise<Sample | null>
  samplesAtTimestamps(ts: number[]): AsyncIterable<Sample | null>
}
interface OpenVideo {
  spec: VideoSpec
  dispose(): void
  sink: SampleSource
  /** Отдельный декодер для произвольного доступа (клики по кадру), чтобы не мешать трекингу */
  randomSink: SampleSource
}
const videos = new Map<string, Promise<OpenVideo>>()

function openVideo(spec: VideoSpec) {
  if (videos.has(spec.assetId)) return videos.get(spec.assetId)!
  const p = (async () => {
    if (spec.kind === 'image') {
      const bitmap = await createImageBitmap(spec.file)
      const sample: Sample = {
        drawWithFit: (ctx, { crop }) => {
          const { left = 0, top = 0, width = bitmap.width, height = bitmap.height } = crop ?? {}
          ctx.drawImage(bitmap, left, top, width, height, 0, 0, ctx.canvas.width, ctx.canvas.height)
        },
        close() {},
      }
      const sink: SampleSource = {
        getSample: async () => sample,
        async *samplesAtTimestamps(ts) { for (const _t of ts) yield sample },
      }
      return { spec, dispose: () => bitmap.close(), sink, randomSink: sink }
    }
    const input = new Input({ source: new BlobSource(spec.file), formats: ALL_FORMATS })
    const track = await input.getPrimaryVideoTrack()
    if (!track) throw new Error('В файле нет видеодорожки')
    return { spec, dispose: () => input.dispose(), sink: new VideoSampleSink(track), randomSink: new VideoSampleSink(track) }
  })()
  videos.set(spec.assetId, p)
  return p
}

function closeVideo(assetId: string) {
  const p = videos.get(assetId)
  videos.delete(assetId)
  void p?.then((v) => v.dispose()).catch(() => {})
  if (held?.assetId === assetId) held = null
  void selection?.then(model => gpu(async () => model.clear())).catch(() => {})
}

function needVideo(assetId: string) {
  const v = videos.get(assetId)
  if (!v) throw new Error('Источник не открыт')
  return v
}

const ts = (v: OpenVideo, f: number) => v.spec.frameTimes[f] + 1e-4
const fullFrame = (s: Sample): Draw => (ctx) => s.drawWithFit(ctx, { fit: 'fill' })

/** Кадры по возрастанию — одним проходом декодера. */
async function* forwardSamples(v: OpenVideo, frames: number[]): AsyncGenerator<[number, Sample | null]> {
  let i = 0
  for await (const s of v.sink.samplesAtTimestamps(frames.map((f) => ts(v, f)))) yield [frames[i++], s]
}

/** Кадры по убыванию: читаем пачками в прямом порядке и отдаём задом наперёд. */
async function* backwardSamples(v: OpenVideo, frames: number[]): AsyncGenerator<[number, Sample | null]> {
  const BATCH = 12
  for (let i = 0; i < frames.length; i += BATCH) {
    const asc = frames.slice(i, i + BATCH).reverse()
    const got: (Sample | null)[] = []
    for await (const s of v.sink.samplesAtTimestamps(asc.map((f) => ts(v, f)))) got.push(s)
    try {
      for (let k = got.length - 1; k >= 0; k--) {
        const s = got[k]
        got[k] = null
        yield [asc[k], s]
      }
    } finally {
      for (const s of got) s?.close()
    }
  }
}

// ---------------- модели ----------------

let tracker: { id: TrackerId; promise: Promise<SamTracker> } | null = null
let matting: { id: ModelId; promise: Promise<Matting> } | null = null

function getTracker(id: TrackerId) {
  if (tracker?.id === id) return tracker.promise
  const prev = tracker
  const def = TRACKERS[id]
  const promise = (async () => {
    if (prev) await prev.promise.then((t) => gpu(() => t.release())).catch(() => {})
    // Память привязана к модели, а загруженные с диска маски нужны матированию уже сейчас.
    for (const m of mems.values()) {
      m.frames.clear()
      m.version++
    }
    held = null
    const t = await gpu(() => SamTracker.load(def, (loaded, total) =>
      post({ type: 'model-progress', kind: 'tracker', name: def.model, loaded, total }),
    ))
    post({ type: 'model-ready', kind: 'tracker', name: def.model, device: 'webgpu' })
    return t
  })()
  const entry = { id, promise }
  tracker = entry
  promise.catch(() => {
    if (tracker === entry) tracker = null
  })
  return promise
}

function getMatting(id: ModelId) {
  if (matting?.id === id) return matting.promise
  const prev = matting
  const def = MODELS[id]
  const promise = (async () => {
    if (prev) await prev.promise.then((m) => gpu(() => m.release())).catch(() => {})
    const m = await gpu(() => Matting.load(id, (loaded, total) =>
      post({ type: 'model-progress', kind: 'matting', name: def.name, loaded, total }),
    ))
    post({ type: 'model-ready', kind: 'matting', name: def.name, device: m.device })
    return m
  })()
  const entry = { id, promise }
  matting = entry
  promise.catch(() => {
    if (matting === entry) matting = null
  })
  return promise
}

/** Вся работа с GPU — строго по очереди (сессии ORT нельзя запускать параллельно). */
let chain: Promise<unknown> = Promise.resolve()
function gpu<T>(fn: () => Promise<T>): Promise<T> {
  const p = chain.then(fn)
  chain = p.catch(() => {})
  return p
}

// ---------------- память объектов ----------------

interface SubjectMem {
  anchor: number
  trackerId: TrackerId
  /** Память трекера по кадрам; null — кадр посчитан, но в память не попал (сеть не уверена) */
  frames: Map<number, FrameMemory | null>
  /** Сжатые маски трекера — основа для уточнения краёв */
  coarse: Map<number, ArrayBuffer | null>
  version: number
}
const mems = new Map<string, SubjectMem>()

function memFor(spec: SubjectSpec, trackerId: TrackerId) {
  let m = mems.get(spec.id)
  if (!m || m.anchor !== spec.anchor || m.trackerId !== trackerId) {
    // Память трекера привязана к опорному кадру, а готовые маски — нет: они нужны для уточнения краёв
    m = { anchor: spec.anchor, trackerId, frames: new Map(), coarse: m?.coarse ?? new Map(), version: 0 }
    mems.set(spec.id, m)
  }
  return m
}

/** Ближайший ключевой кадр «позади» кадра f по направлению трекинга (опорный кадр есть всегда). */
function condBefore(spec: SubjectSpec, f: number, dir: 1 | -1) {
  const A = spec.anchor
  let best = A
  for (const k of spec.keyframes) {
    if (dir > 0 ? k.frame >= A && k.frame < f && k.frame > best : k.frame <= A && k.frame > f && k.frame < best) best = k.frame
  }
  return best
}

/** Восстанавливает банк памяти, каким он был бы перед кадром f. null — не хватает памяти. */
function bankAt(mem: SubjectMem, spec: SubjectSpec, f: number): Bank | null {
  if (f === spec.anchor) return null
  const dir = f > spec.anchor ? 1 : -1
  const c = condBefore(spec, f, dir)
  const cm = mem.frames.get(c)
  if (!cm || !cm.cond) return null
  const recent: FrameMemory[] = []
  for (let k = f - dir; dir > 0 ? k > c : k < c; k -= dir) {
    const m = mem.frames.get(k)
    if (m && !m.cond) recent.push(m)
    if (recent.length >= MAX_RECENT) break
  }
  recent.reverse()
  return { cond: cm, recent }
}

/** Откуда реально начинать проход, чтобы память была непрерывной. */
function fixStart(mem: SubjectMem, spec: SubjectSpec, from: number, dir: 1 | -1): number {
  const A = spec.anchor
  if (from === A) return A
  const c = condBefore(spec, from, dir)
  if (!mem.frames.get(c)?.cond) return c === A ? A : fixStart(mem, spec, c, dir)
  for (let k = c + dir; k !== from; k += dir) if (!mem.frames.has(k)) return k
  return from
}

const spanOf = (spec: SubjectSpec) => spec.end - spec.start + 1

// ---------------- интерактивный предпросмотр ----------------

let held: { assetId: string; frame: number; trackerId: TrackerId; enc: Encoded; cond: { key: string; feats: ort.Tensor } | null } | null = null

let selection: Promise<SelectModel> | null = null
async function selectionModel() {
  selection ??= gpu(() => SelectModel.load((loaded, total) => post({ type: 'model-progress', kind: 'tracker', name: 'Выбор объекта', loaded, total }))).then(model => {
    post({ type: 'model-ready', kind: 'tracker', name: 'Выбор объекта', device: 'webgpu' })
    return model
  }).catch(error => { selection = null; throw error })
  return selection
}

async function selectFrame(req: Extract<WorkerRequest, { type: 'select' }>) {
  const start = performance.now(), v = await needVideo(req.assetId), model = await selectionModel()
  const variants = await gpu(async () => {
    const sample = await v.randomSink.getSample(ts(v, req.frame))
    if (!sample) throw new Error('Не удалось прочитать кадр')
    try {
      await model.encode(`${req.assetId}:${req.frame}`, fullFrame(sample), v.spec.width, v.spec.height)
      return req.point || req.box ? await model.decode(req.point, req.prior, req.context, req.box) : []
    } finally { sample.close() }
  })
  const { maskW: width, maskH: height } = v.spec
  let masks = variants.map(({ logits, score }) => {
    let area = 0
    for (const value of logits) if (value > 0) area++
    return { pixels: new Uint8Array(0) as Uint8Array, logits, score, area }
  }).sort((a, b) => a.area - b.area)
  if (masks.length > 3) {
    const primary = masks[objectVariant(masks)]
    const kept = [...new Set([masks[0], primary, masks[masks.length - 1]])]
    for (const m of [...masks].sort((a, b) => b.score - a.score)) if (kept.length < 3 && !kept.includes(m)) kept.push(m)
    masks = kept.sort((a, b) => a.area - b.area).map(m => ({ ...m, primary: m === primary }))
  }
  const shown = masks[objectVariant(masks)]
  if (shown) {
    shown.logits = cleanCutLogits(shown.logits, 256, req.point ? [req.point] : [])
    shown.pixels = cutAlpha(shown.logits, 256, width, height)
  }
  post({ type: 'selected', reqId: req.reqId, masks, width, height, ms: performance.now() - start }, masks.flatMap(m => [m.pixels.buffer, m.logits.buffer] as ArrayBuffer[]))
}

async function correctFrame(req: Extract<WorkerRequest, { type: 'correct' }>) {
  const start = performance.now(), v = await needVideo(req.assetId), model = await selectionModel()
  const pixels = await gpu(async () => {
    const sample = await v.randomSink.getSample(ts(v, req.frame))
    if (!sample) throw new Error('Не удалось прочитать кадр')
    try {
      await model.encode(`${req.assetId}:${req.frame}`, fullFrame(sample), v.spec.width, v.spec.height)
      return model.refine(req.previous, req.points)
    } finally { sample.close() }
  })
  const logits = new Float32Array(0)
  post({ type: 'selected', reqId: req.reqId, masks: [{ pixels, logits, score: 0, area: 0 }], width: req.previous.width, height: req.previous.height, ms: performance.now() - start }, [pixels.buffer])
}

async function regionFrame(req: Extract<WorkerRequest, { type: 'region' }>) {
  const start = performance.now(), v = await needVideo(req.assetId), model = await selectionModel()
  const variants = await gpu(async () => {
    const sample = await v.randomSink.getSample(ts(v, req.frame))
    if (!sample) throw new Error('Не удалось прочитать кадр')
    try {
      await model.encode(`${req.assetId}:${req.frame}`, fullFrame(sample), v.spec.width, v.spec.height)
      return decodeRegion(model, req.region, v.spec.width, v.spec.height)
    } finally { sample.close() }
  })
  const { maskW: width, maskH: height } = v.spec
  const masks = variants.map(mask => {
    const logits = cleanCutLogits(mask.logits, 256, [])
    return { ...mask, logits, pixels: cutAlpha(logits, 256, width, height) }
  })
  post({ type: 'selected', reqId: req.reqId, masks, width, height, ms: performance.now() - start }, masks.flatMap(m => [m.pixels.buffer, m.logits.buffer] as ArrayBuffer[]))
}

async function predict(req: Extract<WorkerRequest, { type: 'predict' }>) {
  const t0 = performance.now()
  const { subject: spec, frame } = req
  const v = await needVideo(spec.assetId)
  const sam = await getTracker(req.tracker)
  const res = await gpu(async () => {
    const mem = memFor(spec, req.tracker)
    if (!held || held.assetId !== spec.assetId || held.frame !== frame || held.trackerId !== req.tracker) {
      const sample = await v.randomSink.getSample(ts(v, frame))
      if (!sample) throw new Error('Не удалось декодировать кадр')
      try {
        held = { assetId: spec.assetId, frame, trackerId: req.tracker, enc: await sam.encode(fullFrame(sample)), cond: null }
      } finally {
        sample.close()
      }
    }
    const h = held
    let feats = sam.noMemory(h.enc)
    if (frame !== spec.anchor) {
      const bank = bankAt(mem, spec, frame)
      if (bank) {
        const key = `${spec.id}:${mem.version}:${bank.cond.frame}:${bank.recent.length}`
        if (h.cond?.key !== key) h.cond = { key, feats: await sam.attend(h.enc, bank, frame, spanOf(spec)) }
        feats = h.cond.feats
      }
    }
    const kf = spec.keyframes.find((k) => k.frame === frame)
    if (kf?.result) return { grid: readCutResult(kf.result).pixels, score: 10, iou: 1 }
    const prompt = kf && (kf.points.length > 0 || kf.box) ? { points: kf.points, box: kf.box } : null
    const dec = await sam.decode(h.enc, feats, prompt)
    const grid = dec.visible ? logitsToGrid(dec.logits, sam.S, v.spec.maskW, v.spec.maskH) : null
    return { grid, score: dec.score, iou: dec.iou }
  })
  const data = res.grid ? pack(res.grid) : null
  post(
    {
      type: 'predicted',
      reqId: req.reqId,
      subjectId: spec.id,
      frame,
      data,
      score: res.score,
      iou: res.iou,
      ms: performance.now() - t0,
    },
    data ? [data] : [],
  )
}

// ---------------- задачи ----------------

type Job = Extract<WorkerRequest, { type: 'track' | 'refine' | 'auto' }>
const queue: Job[] = []
let running: Job | null = null
const cancelled = new Set<number>()
const isCancelled = (job: Job) => cancelled.has(job.jobId)

function sendMask(job: Job, subjectId: string, frame: number, layer: 'coarse' | 'fine', data: ArrayBuffer | null) {
  if (isCancelled(job)) return
  post({ type: 'mask', jobId: job.jobId, subjectId, frame, layer, data }, data ? [data] : [])
}

async function trackJob(job: Extract<Job, { type: 'track' }>) {
  const { subject: spec } = job
  const v = await needVideo(spec.assetId)
  const sam = await getTracker(job.tracker)
  if (isCancelled(job)) return
  const mem = memFor(spec, job.tracker)
  const A = spec.anchor
  if (A < spec.start || A > spec.end) throw new Error('Опорный кадр вне отрезка объекта')
  for (const f of [...mem.frames.keys()]) if (f < spec.start || f > spec.end) mem.frames.delete(f)
  for (const f of [...mem.coarse.keys()]) if (f < spec.start || f > spec.end) mem.coarse.delete(f)

  let fwd = job.fwdFrom === null ? null : Math.max(A, job.fwdFrom)
  let bwd = job.bwdFrom === null ? null : Math.min(A, job.bwdFrom)
  if (fwd !== null) fwd = fixStart(mem, spec, fwd, 1)
  if (bwd !== null) bwd = fixStart(mem, spec, bwd, -1)
  // Опорный кадр считается один раз — в проходе вперёд, если он есть
  if (bwd === A && fwd === A) bwd = A - 1
  if (fwd !== null && fwd > spec.end) fwd = null
  if (bwd !== null && bwd < spec.start) bwd = null
  const fwdFrames = fwd === null ? [] : range(fwd, spec.end)
  const bwdFrames = bwd === null ? [] : range(spec.start, bwd).reverse()
  const total = fwdFrames.length + bwdFrames.length
  post({ type: 'job-start', jobId: job.jobId, total })
  let done = 0
  const kfs = new Map(spec.keyframes.map((k) => [k.frame, k]))
  const S = sam.S
  const { maskW, maskH } = v.spec

  const pass = async (frames: number[], dir: 1 | -1) => {
    if (frames.length === 0) return
    let bank: Bank | null = frames[0] === A ? null : bankAt(mem, spec, frames[0])
    if (frames[0] !== A && !bank) throw new Error('Память трекера потеряна — пересчитай объект целиком')
    const iter = dir > 0 ? forwardSamples(v, frames) : backwardSamples(v, frames)
    for await (const [f, sample] of iter) {
      if (isCancelled(job)) {
        sample?.close()
        break
      }
      if (!sample) {
        done++
        continue
      }
      const out = await gpu(async () => {
        try {
          const enc = await sam.encode(fullFrame(sample))
          const kf = kfs.get(f)
          const prompt = kf && (kf.points.length > 0 || kf.box) ? { points: kf.points, box: kf.box } : null
          const feats = f === A || !bank ? sam.noMemory(enc) : await sam.attend(enc, bank, f, spanOf(spec))
          const dec = await sam.decode(enc, feats, prompt)
          const edited = kf?.result ? readCutResult(kf.result).pixels : null
          if (edited) {
            const field = new Float32Array(S * S)
            for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
              const a = edited[Math.min(maskH - 1, Math.floor((y + .5) / S * maskH)) * maskW + Math.min(maskW - 1, Math.floor((x + .5) / S * maskW))] / 255
              field[y * S + x] = Math.log(Math.max(.0001, a) / Math.max(.0001, 1 - a))
            }
            dec.highRes.dispose()
            dec.highRes = new ort.Tensor('float32', field, [1, 1, S, S])
            dec.logits = field
            dec.score = 10
            dec.visible = dec.reliable = true
          }
          const isCond = f === A || !!prompt || !!edited
          let entry: FrameMemory | null = null
          if (isCond) {
            entry = await sam.remember(enc, dec, f, true)
            bank = { cond: entry, recent: [] }
          } else if (dec.reliable && bank) {
            entry = await sam.remember(enc, dec, f, false)
            bank.recent.push(entry)
            if (bank.recent.length > MAX_RECENT) bank.recent.shift()
          }
          mem.frames.set(f, entry)
          mem.version++
          return edited ?? (dec.visible ? logitsToGrid(dec.logits, S, maskW, maskH) : null)
        } finally {
          sample.close()
        }
      })
      const packed = out ? pack(out) : null
      mem.coarse.set(f, packed ? packed.slice(0) : null)
      sendMask(job, spec.id, f, 'coarse', packed)
      done++
      post({ type: 'progress', jobId: job.jobId, done, total })
    }
  }

  await pass(fwdFrames, 1)
  if (!isCancelled(job)) await pass(bwdFrames, -1)
}

async function refineJob(job: Extract<Job, { type: 'refine' }>) {
  const { subject: spec } = job
  const v = await needVideo(spec.assetId)
  const mat = await getMatting(job.matting)
  if (isCancelled(job)) return
  const mem = mems.get(spec.id)
  const frames = [...job.frames].sort((a, b) => a - b).filter((f) => mem?.coarse.has(f))
  post({ type: 'job-start', jobId: job.jobId, total: frames.length })
  const { maskW: gw, maskH: gh, width: W, height: H } = v.spec
  const sx = W / gw
  const sy = H / gh
  let done = 0
  for await (const [f, sample] of forwardSamples(v, frames)) {
    if (isCancelled(job)) {
      sample?.close()
      break
    }
    try {
      const packed = mem?.coarse.get(f)
      if (!sample || packed === undefined) continue
      if (packed === null) {
        sendMask(job, spec.id, f, 'fine', null)
        continue
      }
      const coarse = inflateSync(new Uint8Array(packed), { out: new Uint8Array(gw * gh) })
      const bb = bbox(coarse, gw, gh)
      if (!bb) {
        sendMask(job, spec.id, f, 'fine', null)
        continue
      }
      const size = Math.max(bb.w, bb.h)
      const band = Math.max(2, (0.012 + 0.06 * spec.edge) * size)
      const rect = expandRect(bb, Math.max(band * 1.5, size * 0.08) + 4, gw, gh)
      // mediabunny принимает только целые пиксели кадра
      const left = Math.max(0, Math.floor(rect.x * sx))
      const top = Math.max(0, Math.floor(rect.y * sy))
      const crop = {
        left,
        top,
        width: Math.max(1, Math.min(W - left, Math.ceil((rect.x + rect.w) * sx) - left)),
        height: Math.max(1, Math.min(H - top, Math.ceil((rect.y + rect.h) * sy) - top)),
      }
      const { alpha, w, h } = await gpu(() =>
        mat.run((ctx) => sample.drawWithFit(ctx, { fit: 'fill', crop }), crop.width, crop.height),
      )
      const matte = new Uint8Array(gw * gh)
      sampleAlpha(alpha, w, h, rect, gw, matte)
      sendMask(job, spec.id, f, 'fine', pack(fuseWithMatting(coarse, matte, gw, rect, band)))
    } finally {
      sample?.close()
      done++
      post({ type: 'progress', jobId: job.jobId, done, total: frames.length })
    }
  }
}

async function autoJob(job: Extract<Job, { type: 'auto' }>) {
  const v = await needVideo(job.subject.assetId)
  const mat = await getMatting(job.matting)
  if (isCancelled(job)) return
  const frames = [...job.frames].sort((a, b) => a - b)
  post({ type: 'job-start', jobId: job.jobId, total: frames.length })
  const { maskW: gw, maskH: gh, width: W, height: H } = v.spec
  let done = 0
  for await (const [f, sample] of forwardSamples(v, frames)) {
    if (isCancelled(job)) {
      sample?.close()
      break
    }
    try {
      if (!sample) continue
      const { alpha, w, h } = await gpu(() => mat.run(fullFrame(sample), W, H))
      sendMask(job, job.subject.id, f, 'fine', pack(alphaToGrid(alpha, w, h, gw, gh)))
    } finally {
      sample?.close()
      done++
      post({ type: 'progress', jobId: job.jobId, done, total: frames.length })
    }
  }
}

function range(a: number, b: number) {
  const out: number[] = []
  for (let i = a; i <= b; i++) out.push(i)
  return out
}

async function pump() {
  if (running) return
  const job = queue.shift()
  if (!job) return
  running = job
  try {
    if (!isCancelled(job)) {
      if (job.type === 'track') await trackJob(job)
      else if (job.type === 'refine') await refineJob(job)
      else await autoJob(job)
    }
    post({ type: 'job-done', jobId: job.jobId, cancelled: isCancelled(job) })
  } catch (err) {
    post({ type: 'error', jobId: job.jobId, ...describe(err) })
    post({ type: 'job-done', jobId: job.jobId, cancelled: true })
  } finally {
    cancelled.delete(job.jobId)
    running = null
    void pump()
  }
}

const describe = (err: unknown) => ({
  message: err instanceof Error ? err.message : String(err),
  ...(err instanceof ModelFileError ? { model: { pack: err.pack, state: err.state } } : {}),
})

scope.onmessage = (e) => {
  const msg = e.data
  const fail = (err: unknown, ids: { jobId?: number; reqId?: number } = {}) => post({ type: 'error', ...ids, ...describe(err) })
  switch (msg.type) {
    case 'open':
      openVideo(msg.video).catch((err) => fail(err))
      break
    case 'close':
      closeVideo(msg.assetId)
      break
    case 'warmup':
      getTracker(msg.tracker).catch((err) => fail(err))
      break
    case 'predict':
      predict(msg).catch((err) => fail(err, { reqId: msg.reqId }))
      break
    case 'correct':
      correctFrame(msg).catch(err => fail(err, { reqId: msg.reqId }))
      break
    case 'select':
      selectFrame(msg).catch(err => fail(err, { reqId: msg.reqId }))
      break
    case 'region':
      regionFrame(msg).catch(err => fail(err, { reqId: msg.reqId }))
      break
    case 'track':
    case 'refine':
    case 'auto':
      queue.push(msg)
      void pump()
      break
    case 'cancel': {
      const i = queue.findIndex((j) => j.jobId === msg.jobId)
      if (i >= 0) {
        queue.splice(i, 1)
        post({ type: 'job-done', jobId: msg.jobId, cancelled: true })
      } else if (running?.jobId === msg.jobId) cancelled.add(msg.jobId)
      break
    }
    case 'seed': {
      let m = mems.get(msg.subjectId)
      if (!m) {
        m = { anchor: msg.anchor, trackerId: msg.tracker, frames: new Map(), coarse: new Map(), version: 0 }
        mems.set(msg.subjectId, m)
      }
      msg.frames.forEach((f, i) => m.coarse.set(f, msg.data[i]))
      break
    }
    case 'forget':
      mems.delete(msg.subjectId)
      if (held?.cond?.key.startsWith(`${msg.subjectId}:`)) held.cond = null
      break
  }
}
