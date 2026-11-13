/// SAM 2.1 для видео: кодировщик кадра, декодер масок по подсказкам, банк памяти и указатели объекта.
/// Цикл трекинга — как в оригинальном SAM 2 (`propagate_in_video`): опорный кадр + 6 последних кадров
/// в памяти + 16 указателей объекта с временным кодированием.
import * as ort from 'onnxruntime-web/webgpu'
import { modelFile, packBytes } from '../lib/modelFiles'
import { TRACKER_FILES, type TrackerDef } from '../lib/trackers'
import type { PromptBox, PromptPoint } from '../lib/types'
import { loadModelFile } from './fetchModel'
import type { Draw } from './matting'

const HIDDEN = 256
const MEM_DIM = 64
const MEMORY_FRAMES = 7
const MAX_POINTERS = 16
const POINTER_TOKENS = HIDDEN / MEM_DIM

/** Кадр запоминается, только если сеть уверена: иначе ошибка закрепится и поползёт дальше (как в SAMURAI). */
const RELIABLE_IOU = 0.25
/** Ниже этого предсказанного IoU маска считается неправдоподобной (обычно — чужой объект после склейки). */
const PLAUSIBLE_IOU = 0.15

interface Constants {
  image_size: number
  memory_frames: number
  image_mean: [number, number, number]
  image_std: [number, number, number]
  memory_temporal_positional_encoding: number[][]
}

/** Float16Array (если есть) прикидывается Float32Array: set() сам конвертирует значения. */
type Half = Float32Array
const F16 = (globalThis as unknown as { Float16Array?: new (n: number) => Float32Array }).Float16Array

export interface Prompt {
  points: PromptPoint[]
  box: PromptBox | null
}

export interface FrameMemory {
  frame: number
  /** memory_tokens [N, 64] — в Float16Array, если браузер умеет, чтобы память занимала вдвое меньше */
  tokens: Half
  /** object_pointer [256] */
  ptr: Float32Array
  cond: boolean
}

export interface Bank {
  cond: FrameMemory
  /** Последние надёжные кадры после опорного, от старых к новым */
  recent: FrameMemory[]
}

export interface Encoded {
  out: Record<string, ort.Tensor>
  tokens: Float32Array | null
}

export interface Decoded {
  /** Логиты маски [S×S] на квадратном входе сети */
  logits: Float32Array
  highRes: ort.Tensor
  score: number
  iou: number
  ptr: Float32Array
  /** Можно ли показывать маску (объект на месте и маска правдоподобна) */
  visible: boolean
  /** Можно ли класть кадр в память */
  reliable: boolean
}

function transpose(src: ArrayLike<number>, C: number, N: number) {
  const out = new Float32Array(C * N)
  for (let c = 0; c < C; c++) {
    const off = c * N
    for (let n = 0; n < N; n++) out[n * C + c] = src[off + n]
  }
  return out
}

export class SamTracker {
  readonly S: number
  readonly F: number
  readonly N: number
  private canvas: OffscreenCanvas
  private ctx: OffscreenCanvasRenderingContext2D
  private pixels: Float32Array
  private posTokens: Float32Array | null = null
  /** memory_pos + строка временного кодирования, для каждого из 7 слотов */
  private slotPos: Float32Array[] | null = null
  private memory: Float32Array
  private memoryPos: Float32Array

  private constructor(
    readonly def: TrackerDef,
    private s: Record<'enc' | 'dec' | 'menc' | 'matt' | 'ptp', ort.InferenceSession>,
    private c: Constants,
  ) {
    this.S = c.image_size
    this.F = this.S / 16
    this.N = this.F * this.F
    this.canvas = new OffscreenCanvas(this.S, this.S)
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true, alpha: false })!
    this.ctx.imageSmoothingEnabled = true
    this.ctx.imageSmoothingQuality = 'high'
    this.pixels = new Float32Array(3 * this.S * this.S)
    const rows = MEMORY_FRAMES * this.N + MAX_POINTERS * POINTER_TOKENS
    this.memory = new Float32Array(rows * MEM_DIM)
    this.memoryPos = new Float32Array(rows * MEM_DIM)
  }

  static async load(def: TrackerDef, onProgress: (loaded: number, total: number) => void) {
    const total = packBytes(def.pack)
    const loaded = new Map<string, number>()
    const report = () => onProgress([...loaded.values()].reduce((a, b) => a + b, 0), total)
    const files = await Promise.all(
      TRACKER_FILES.map((f) =>
        loadModelFile(modelFile(def.pack, f), (l) => {
          loaded.set(f, l)
          report()
        }),
      ),
    )
    const constants = JSON.parse(new TextDecoder().decode(files[0])) as Constants
    if (constants.image_size !== def.imageSize || constants.memory_frames !== MEMORY_FRAMES) {
      throw new Error('Неожиданная конфигурация модели трекинга')
    }
    const opts: ort.InferenceSession.SessionOptions = {
      executionProviders: ['webgpu'],
      graphOptimizationLevel: 'all',
      logSeverityLevel: 3,
    }
    const created: ort.InferenceSession[] = []
    try {
      for (const bytes of files.slice(1)) created.push(await ort.InferenceSession.create(bytes, opts))
    } catch (e) {
      for (const s of created) void s.release()
      throw e
    }
    const [enc, dec, menc, matt, ptp] = created
    return new SamTracker(def, { enc, dec, menc, matt, ptp }, constants)
  }

  /** Кодирует кадр (draw рисует его растянутым на квадрат S×S). */
  async encode(draw: Draw): Promise<Encoded> {
    const { S, ctx } = this
    draw(ctx, S, S)
    const d = ctx.getImageData(0, 0, S, S).data
    const n = S * S
    const [m0, m1, m2] = this.c.image_mean
    const [s0, s1, s2] = this.c.image_std
    const px = this.pixels
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      px[i] = (d[j] / 255 - m0) / s0
      px[i + n] = (d[j + 1] / 255 - m1) / s1
      px[i + 2 * n] = (d[j + 2] / 255 - m2) / s2
    }
    const out = await this.s.enc.run({ pixel_values: new ort.Tensor('float32', px, [1, 3, S, S]) })
    if (!this.posTokens) this.posTokens = transpose(out.vision_pos_embed.data as Float32Array, HIDDEN, this.N)
    return { out, tokens: null }
  }

  private featureTokens(enc: Encoded) {
    enc.tokens ??= transpose(enc.out.feats2.data as Float32Array, HIDDEN, this.N)
    return enc.tokens
  }

  /** Признаки кадра, обусловленные памятью: так сеть «помнит», какой объект ведёт. */
  async attend(enc: Encoded, bank: Bank, frame: number, spanFrames: number): Promise<ort.Tensor> {
    const { N, memory, memoryPos } = this
    const slotPos = this.slotPos
    if (!slotPos) throw new Error('Память трекера не инициализирована')
    const block = N * MEM_DIM
    const newest = [...bank.recent].reverse()
    // Слот 0 — опорный кадр (последняя строка временной таблицы), дальше — самые свежие кадры.
    const blocks: { tokens: Half; pos: Float32Array }[] = [{ tokens: bank.cond.tokens, pos: slotPos[MEMORY_FRAMES - 1] }]
    for (let slot = 1; slot < MEMORY_FRAMES; slot++) {
      const e = newest[slot - 1]
      blocks.push(e ? { tokens: e.tokens, pos: slotPos[slot - 1] } : (blocks[1] ?? blocks[0]))
    }
    blocks.forEach((b, slot) => {
      memory.set(b.tokens, slot * block)
      memoryPos.set(b.pos, slot * block)
    })
    const ptrs = [bank.cond, ...newest].slice(0, MAX_POINTERS)
    while (ptrs.length < MAX_POINTERS) ptrs.push(ptrs[ptrs.length - 1])
    const ptrOff = MEMORY_FRAMES * block
    ptrs.forEach((p, i) => memory.set(p.ptr, ptrOff + i * HIDDEN))
    const span = Math.max(1, Math.min(spanFrames, MAX_POINTERS) - 1)
    const diffs = Float32Array.from(ptrs, (p) => Math.abs(frame - p.frame) / span)
    const tp = await this.s.ptp.run({ normalized_diffs: new ort.Tensor('float32', diffs, [MAX_POINTERS]) })
    const pp = tp.pointer_pos.data as Float32Array
    for (let i = 0; i < MAX_POINTERS; i++) {
      const row = pp.subarray(i * MEM_DIM, (i + 1) * MEM_DIM)
      for (let t = 0; t < POINTER_TOKENS; t++) memoryPos.set(row, ptrOff + (i * POINTER_TOKENS + t) * MEM_DIM)
    }
    const rows = memory.length / MEM_DIM
    const res = await this.s.matt.run({
      current_vision_features: new ort.Tensor('float32', this.featureTokens(enc), [N, 1, HIDDEN]),
      current_vision_position_embeddings: new ort.Tensor('float32', this.posTokens!, [N, 1, HIDDEN]),
      memory: new ort.Tensor('float32', memory, [rows, 1, MEM_DIM]),
      memory_pos: new ort.Tensor('float32', memoryPos, [rows, 1, MEM_DIM]),
    })
    return res.conditioned_feats
  }

  /** Признаки кадра без памяти — для самого первого (опорного) кадра. */
  noMemory(enc: Encoded) {
    return enc.out.feats2_no_mem
  }

  /** Маска по подсказкам (или без них — тогда сеть просто ведёт объект из памяти). */
  async decode(enc: Encoded, feats: ort.Tensor, prompt: Prompt | null): Promise<Decoded> {
    const { S } = this
    const coords: number[] = []
    const labels: number[] = []
    if (prompt?.box) {
      const b = prompt.box
      coords.push(Math.min(b.x0, b.x1) * S, Math.min(b.y0, b.y1) * S, Math.max(b.x0, b.x1) * S, Math.max(b.y0, b.y1) * S)
      labels.push(2, 3)
    }
    for (const p of prompt?.points ?? []) {
      coords.push(p.x * S, p.y * S)
      labels.push(p.label)
    }
    if (labels.length === 0) {
      coords.push(0, 0)
      labels.push(-1)
    }
    const r = await this.s.dec.run({
      feats0: enc.out.feats0,
      feats1: enc.out.feats1,
      feats2_cond: feats,
      input_points: new ort.Tensor('float32', Float32Array.from(coords), [1, 1, labels.length, 2]),
      input_labels: new ort.Tensor('int32', Int32Array.from(labels), [1, 1, labels.length]),
    })
    const score = (r.object_score_logits.data as Float32Array)[0]
    const iou = (r.iou.data as Float32Array)[0]
    const prompted = !!prompt && (prompt.points.length > 0 || !!prompt.box)
    return {
      logits: r.high_res_mask.data as Float32Array,
      highRes: r.high_res_mask,
      score,
      iou,
      ptr: (r.object_pointer.data as Float32Array).slice(),
      visible: score > 0 && (prompted || iou >= PLAUSIBLE_IOU),
      reliable: score > 0 && (prompted || iou >= RELIABLE_IOU),
    }
  }

  /** Кодирует кадр с маской в память трекера. */
  async remember(enc: Encoded, dec: Decoded, frame: number, cond: boolean): Promise<FrameMemory> {
    const r = await this.s.menc.run({
      feats2: enc.out.feats2,
      high_res_mask: dec.highRes,
      object_score_logits: new ort.Tensor('float32', Float32Array.from([dec.score]), [1, 1]),
      binarize: new ort.Tensor('float32', Float32Array.from([cond ? 1 : 0]), []),
    })
    if (!this.slotPos) {
      // memory_pos не зависит от кадра: раскладываем его по слотам один раз
      const spatial = r.memory_pos.data as Float32Array
      const table = this.c.memory_temporal_positional_encoding
      this.slotPos = table.map((row) => {
        const out = new Float32Array(spatial.length)
        for (let i = 0; i < out.length; i++) out[i] = spatial[i] + row[i % MEM_DIM]
        return out
      })
    }
    const src = r.memory_tokens.data as Float32Array
    let tokens: Half
    if (F16) {
      tokens = new F16(src.length)
      tokens.set(src)
    } else {
      tokens = src.slice()
    }
    return { frame, tokens, ptr: dec.ptr, cond }
  }

  async release() {
    for (const s of Object.values(this.s)) await s.release()
  }
}
