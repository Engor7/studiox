/// Коррекция небольшой маски: RGB, прошлый результат и две карты подтверждённых областей.
import * as ort from 'onnxruntime-web/webgpu'
import type { MaskPixels, PromptPoint } from '../lib/types'
import { loadModelFile } from './fetchModel'
import { modelFile } from '../lib/modelFiles'
import { ritmWeights } from './ritmWeights'
import type { Draw } from './matting'

function axis(from: number, to: number) {
  return Array.from({ length: to }, (_, i) => {
    const u = to > 1 ? i / (to - 1) * (from - 1) : 0, a = Math.floor(u)
    return { a, b: Math.min(from - 1, a + 1), f: u - a }
  })
}

export class RitModel {
  private image: ort.Tensor | null = null
  private contentW = 0
  private contentH = 0
  private width = 0
  private height = 0

  constructor(private session: ort.InferenceSession) {}

  static async load(progress: (loaded: number, total: number) => void) {
    const file = modelFile('cut-refine', 'checkpoint.pth')
    const bytes = await loadModelFile(file, loaded => progress(loaded, file.size))
    const { graph, externalData } = ritmWeights(bytes)
    const session = await ort.InferenceSession.create(graph, { externalData, executionProviders: [{ name: 'webgpu', preferredLayout: 'NCHW' }], graphOptimizationLevel: 'all', logSeverityLevel: 3 })
    return new RitModel(session)
  }

  clear() { this.image?.dispose(); this.image = null }

  prepare(draw: Draw, width: number, height: number) {
    this.clear()
    const scale = 512 / Math.max(width, height)
    this.contentW = Math.max(2, Math.round(width * scale))
    this.contentH = Math.max(2, Math.round(height * scale))
    this.width = Math.ceil(this.contentW / 32) * 32
    this.height = Math.ceil(this.contentH / 32) * 32
    const canvas = new OffscreenCanvas(this.contentW, this.contentH), ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false })!
    ctx.imageSmoothingQuality = 'high'
    draw(ctx, this.contentW, this.contentH)
    const rgba = ctx.getImageData(0, 0, this.contentW, this.contentH).data, n = this.width * this.height, pixels = new Float32Array(3 * n)
    const mean = [.485, .456, .406], std = [.229, .224, .225]
    for (let c = 0; c < 3; c++) for (let y = 0; y < this.contentH; y++) for (let x = 0; x < this.contentW; x++) {
      pixels[c * n + y * this.width + x] = (rgba[(y * this.contentW + x) * 4 + c] / 255 - mean[c]) / std[c]
    }
    this.image = new ort.Tensor('float32', pixels, [1, 3, this.height, this.width])
  }

  async run(previous: MaskPixels, points: PromptPoint[]) {
    if (!this.image) throw new Error('Кадр корректора не подготовлен')
    const W = this.width, H = this.height, n = W * H, guidance = new Float32Array(3 * n)
    const ax = axis(previous.width, this.contentW), ay = axis(previous.height, this.contentH)
    for (let y = 0; y < this.contentH; y++) for (let x = 0; x < this.contentW; x++) {
      const xx = ax[x], yy = ay[y], top = previous.data[yy.a * previous.width + xx.a] * (1 - xx.f) + previous.data[yy.a * previous.width + xx.b] * xx.f
      const bottom = previous.data[yy.b * previous.width + xx.a] * (1 - xx.f) + previous.data[yy.b * previous.width + xx.b] * xx.f
      guidance[y * W + x] = (top * (1 - yy.f) + bottom * yy.f) / 255
    }
    // Радиус 5 — параметр опубликованного checkpoint. Размер входа не растёт с числом кликов.
    for (const p of points) {
      const px = p.x * this.contentW, py = p.y * this.contentH, offset = p.label ? n : n * 2
      for (let y = Math.max(0, Math.floor(py - 5)); y <= Math.min(H - 1, Math.ceil(py + 5)); y++) for (let x = Math.max(0, Math.floor(px - 5)); x <= Math.min(W - 1, Math.ceil(px + 5)); x++) {
        if ((x - px) ** 2 + (y - py) ** 2 <= 25) guidance[offset + y * W + x] = 1
      }
    }
    const input = new ort.Tensor('float32', guidance, [1, 3, H, W])
    let out: Record<string, ort.Tensor> | null = null
    try {
      out = await this.session.run({ image: this.image, guidance: input })
      const probabilities = Float32Array.from(out.logits.data as Float32Array, x => 1 / (1 + Math.exp(-x)))
      const rx = axis(this.contentW, previous.width), ry = axis(this.contentH, previous.height), pixels = new Uint8Array(previous.width * previous.height)
      for (let y = 0; y < previous.height; y++) for (let x = 0; x < previous.width; x++) {
        const xx = rx[x], yy = ry[y], top = probabilities[yy.a * W + xx.a] * (1 - xx.f) + probabilities[yy.a * W + xx.b] * xx.f
        const bottom = probabilities[yy.b * W + xx.a] * (1 - xx.f) + probabilities[yy.b * W + xx.b] * xx.f
        pixels[y * previous.width + x] = Math.round((top * (1 - yy.f) + bottom * yy.f) * 255)
      }
      return pixels
    } finally {
      input.dispose()
      for (const t of Object.values(out ?? {})) t.dispose()
    }
  }
}
