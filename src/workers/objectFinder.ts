/// Рамки целых предметов готовятся один раз на кадр; SAM остаётся единственным автором маски.
import * as ort from 'onnxruntime-web/webgpu'
import type { PromptBox, PromptPoint } from '../lib/types'
import { samPixels } from './resize'

export class ObjectFinder {
  private canvas = new OffscreenCanvas(640, 640)
  private ctx = this.canvas.getContext('2d', { willReadFrequently: true })!
  private boxes: (PromptBox & { score: number })[] = []
  private labels = new Uint8Array(0)
  private width = 0
  private height = 0

  constructor(private detector: ort.InferenceSession, private scene: ort.InferenceSession) {}

  clear() { this.boxes = []; this.labels = new Uint8Array(0) }

  async prepare(source: OffscreenCanvas, width: number, height: number) {
    this.clear()
    const scale = 640 / Math.max(width, height), W = width * scale, H = height * scale
    this.ctx.fillStyle = '#727272'
    this.ctx.fillRect(0, 0, 640, 640)
    this.ctx.drawImage(source, 0, 0, W, H)
    let rgba = this.ctx.getImageData(0, 0, 640, 640).data
    let n = 640 * 640, pixels = new Float32Array(3 * n)
    for (let c = 0; c < 3; c++) for (let i = 0; i < n; i++) pixels[c * n + i] = rgba[i * 4 + c] / 255
    const input = new ort.Tensor('float32', pixels, [1, 3, 640, 640])
    try {
      const out = await this.detector.run({ images: input })
      try {
        const data = out.output0.data as Float32Array
        for (let i = 0; i < data.length; i += 6) if (data[i + 4] >= .4) {
          this.boxes.push({ x0: Math.max(0, data[i] / W), y0: Math.max(0, data[i + 1] / H), x1: Math.min(1, data[i + 2] / W), y1: Math.min(1, data[i + 3] / H), score: data[i + 4] })
        }
      } finally { for (const t of Object.values(out)) t.dispose() }
    } finally { input.dispose() }
    const sourcePixels = source.getContext('2d')!.getImageData(0, 0, width, height).data
    pixels = samPixels(sourcePixels, width, height, 512)
    const sceneInput = new ort.Tensor('float32', pixels, [1, 3, 512, 512])
    try {
      const out = await this.scene.run({ pixel_values: sceneInput })
      try {
        const tensor = out.logits, data = tensor.data as Float32Array
        this.width = Number(tensor.dims[3]); this.height = Number(tensor.dims[2])
        const size = this.width * this.height
        this.labels = new Uint8Array(size)
        for (let i = 0; i < size; i++) {
          let best = 0
          for (let c = 1; c < 150; c++) if (data[c * size + i] > data[best * size + i]) best = c
          this.labels[i] = best
        }

      } finally { for (const t of Object.values(out)) t.dispose() }
    } finally { sceneInput.dispose() }
  }

  boxAt(point: PromptPoint): PromptBox | undefined {
    // Вложенная вещь (бутылка в руке) должна выбираться отдельно от человека.
    const box = this.boxes.filter(b => point.x >= b.x0 && point.x <= b.x1 && point.y >= b.y0 && point.y <= b.y1)
      .sort((a, b) => (a.x1 - a.x0) * (a.y1 - a.y0) - (b.x1 - b.x0) * (b.y1 - b.y0))[0]
    if (box) return box
    const w = this.width, h = this.height
    if (!this.labels.length) return
    const px = Math.min(w - 1, Math.floor(point.x * w)), py = Math.min(h - 1, Math.floor(point.y * h)), label = this.labels[py * w + px]
    // Семантическая карта нужна только для зданий и деревьев; людей разделяет instance-детектор.
    if (![1, 4, 25].includes(label)) return
    const seen = new Uint8Array(w * h), queue = new Int32Array(w * h)
    let head = 0, tail = 1, x0 = px, x1 = px, y0 = py, y1 = py
    queue[0] = py * w + px; seen[queue[0]] = 1
    while (head < tail) {
      const i = queue[head++], x = i % w, y = Math.floor(i / w)
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy, j = ny * w + nx
        if (nx >= 0 && nx < w && ny >= 0 && ny < h && !seen[j] && this.labels[j] === label) { seen[j] = 1; queue[tail++] = j }
      }
    }
    if (tail < 16) return
    return { x0: Math.max(0, (x0 - 1) / w), x1: Math.min(1, (x1 + 2) / w), y0: Math.max(0, (y0 - 1) / h), y1: Math.min(1, (y1 + 2) / h) }
  }

}
