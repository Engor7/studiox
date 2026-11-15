/// Интерактивный SAM 2.1: один закодированный кадр, три варианта и уточнение с прошлой маской.
import * as ort from 'onnxruntime-web/webgpu'
import { modelFile, packBytes } from '../lib/modelFiles'
import type { MaskPixels, PromptPoint, PromptBox } from '../lib/types'
import { loadModelFile } from './fetchModel'
import type { Draw } from './matting'
import { samPixels } from './resize'
import { RitModel } from './ritm'
import { ObjectFinder } from './objectFinder'

export class SelectModel {
  private canvas = new OffscreenCanvas(1024, 1024)
  private ctx = this.canvas.getContext('2d', { willReadFrequently: true, alpha: false })!
  private encoded: Record<string, ort.Tensor> | null = null
  private key = ''

  private constructor(private encoder: ort.InferenceSession, private decoder: ort.InferenceSession, private finder: ObjectFinder, private refiner: RitModel) {

  }

  static async load(progress: (loaded: number, total: number) => void) {
    const total = packBytes('sam2.1-select') + packBytes('cut-objects') + packBytes('cut-refine')
    let offset = 0
    const sessions: ort.InferenceSession[] = []
    try {
      const files = [modelFile('sam2.1-select', 'vision_encoder_fp16.onnx'), modelFile('sam2.1-select', 'prompt_encoder_mask_decoder_fp16.onnx'), modelFile('cut-objects', 'detector_fp16.onnx'), modelFile('cut-objects', 'scene_fp16.onnx')]
      for (const file of files) {
        const bytes = await loadModelFile(file, n => progress(offset + n, total))
        offset += bytes.length
        sessions.push(await ort.InferenceSession.create(bytes, { executionProviders: ['webgpu'], graphOptimizationLevel: 'all', logSeverityLevel: 3 }))
      }
      const refiner = await RitModel.load(loaded => progress(offset + loaded, total))
      return new SelectModel(sessions[0], sessions[1], new ObjectFinder(sessions[2], sessions[3]), refiner)
    } catch (error) {
      for (const s of sessions) await s.release()
      throw error
    }
  }

  clear() {
    for (const t of Object.values(this.encoded ?? {})) t.dispose()
    this.encoded = null
    this.key = ''
    this.finder.clear()
    this.refiner.clear()
  }

  async encode(key: string, draw: Draw, width: number, height: number) {
    if (key === this.key && this.encoded) return
    this.clear()
    this.canvas.width = width
    this.canvas.height = height
    draw(this.ctx, width, height)
    const rgba = this.ctx.getImageData(0, 0, width, height).data
    const pixels = samPixels(rgba, width, height, 1024)
    const tensor = new ort.Tensor('float32', pixels, [1, 3, 1024, 1024])
    try {
      this.encoded = await this.encoder.run({ pixel_values: tensor })
      await this.finder.prepare(this.canvas, width, height)
      this.refiner.prepare(draw, width, height)
      this.key = key
    } finally { tensor.dispose() }
  }

  refine(previous: MaskPixels, points: PromptPoint[]) { return this.refiner.run(previous, points) }

  objectBox(point: PromptPoint) { return this.finder.boxAt(point) }

  async decode(point: PromptPoint | null, prior: Float32Array | null, context: PromptPoint[] = [], box?: PromptBox) {
    if (!this.encoded) throw new Error('Кадр ещё не закодирован')
    if (!box && !prior && point) box = this.finder.boxAt(point)
    const corners = box ? [{ x: Math.min(box.x0, box.x1), y: Math.min(box.y0, box.y1), label: 2 }, { x: Math.max(box.x0, box.x1), y: Math.max(box.y0, box.y1), label: 3 }] : []
    const points = [...corners, ...context.slice(0, 3), ...(point ? [point] : [])]
    return this.decodePrompts(points, prior, !!box)
  }

  /** Несколько пространственных подсказок области; старый путь клика сохраняет свой контекст. */
  async decodePrompts(points: { x: number; y: number; label: number }[], prior: Float32Array | null = null, box = false) {
    if (!this.encoded) throw new Error('Кадр ещё не закодирован')
    const inputs = {
      input_points: new ort.Tensor('float32', Float32Array.from(points.flatMap(p => [p.x * 1024, p.y * 1024])), [1, 1, points.length, 2]),
      input_labels: new ort.Tensor('int64', BigInt64Array.from(points, p => BigInt(p.label)), [1, 1, points.length]),
      input_masks: new ort.Tensor('float32', prior ?? new Float32Array(256 * 256), [1, 1, 256, 256]),
      has_mask_input: new ort.Tensor('float32', Float32Array.of(prior ? 1 : 0), [1]),
    }
    const out = await this.decoder.run({ ...this.encoded, ...inputs })
    try {
      const logits = out.pred_masks.data as Float32Array, scores = out.iou_scores.data as Float32Array
      const indexes = prior ? [0] : box ? [0, 1, 2, 3] : [1, 2, 3]
      return indexes.map(i => ({ logits: logits.slice(i * 65536, (i + 1) * 65536), score: scores[i] }))
    } finally {
      for (const t of Object.values(inputs)) t.dispose()
      for (const t of Object.values(out)) t.dispose()
    }
  }
}
