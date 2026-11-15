/// Замер настоящих ONNX-графов C1. В продукт не импортируется.
import * as ort from 'onnxruntime-web/webgpu'
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import ortMjsUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'
import { SamTracker } from '../src/workers/sam'
import { objectVariant, refineCutMask, selectionPrior, selectionContext } from '../src/lib/cutRefine'
import { logitsToGrid } from '../src/workers/compose'
import { TRACKERS } from '../src/lib/trackers'

ort.env.wasm.wasmPaths = { wasm: new URL(ortWasmUrl, location.href).href, mjs: new URL(ortMjsUrl, location.href).href }
ort.env.logLevel = 'error'

type Entry = { id: string; image: string; mask: string; object: number; label: string; binary?: boolean }
type Point = { x: number; y: number; label: 0 | 1 }
const median = (a: number[]) => [...a].sort((a, b) => a - b)[Math.floor(a.length / 2)]
const image = async (path: string) => createImageBitmap(await (await fetch(`/e2e/fixtures/cut/${path}`)).blob())

function resize(src: Float32Array, side: number, w: number, h: number) {
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = Math.max(0, (x + .5) / w * side - .5), v = Math.max(0, (y + .5) / h * side - .5)
    const x0 = Math.floor(u), y0 = Math.floor(v), x1 = Math.min(side - 1, x0 + 1), y1 = Math.min(side - 1, y0 + 1)
    const dx = u - x0, dy = v - y0
    out[y * w + x] = (src[y0 * side + x0] * (1 - dx) + src[y0 * side + x1] * dx) * (1 - dy)
      + (src[y1 * side + x0] * (1 - dx) + src[y1 * side + x1] * dx) * dy > 0 ? 1 : 0
  }
  return out
}

function iou(a: Uint8Array, b: Uint8Array) {
  let intersection = 0, union = 0
  for (let i = 0; i < a.length; i++) {
    if (a[i] && b[i]) intersection++
    if (a[i] || b[i]) union++
  }
  return union ? intersection / union : 1
}

/** Точное евклидово расстояние до края, separable squared EDT. */
function deepest(region: Uint8Array, w: number, h: number) {
  const W = w + 2, H = h + 2, field = new Float64Array(W * H)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) field[(y + 1) * W + x + 1] = region[y * w + x] ? 1e12 : 0
  const transform = (offset: number, step: number, n: number) => {
    const v = new Int32Array(n), z = new Float64Array(n + 1), f = Float64Array.from({ length: n }, (_, i) => field[offset + i * step])
    let k = 0
    z[0] = -Infinity; z[1] = Infinity
    for (let q = 1; q < n; q++) {
      let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * (q - v[k]))
      while (s <= z[k]) {
        k--
        s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * (q - v[k]))
      }
      v[++k] = q; z[k] = s; z[k + 1] = Infinity
    }
    k = 0
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k++
      field[offset + q * step] = (q - v[k]) ** 2 + f[v[k]]
    }
  }
  for (let y = 0; y < H; y++) transform(y * W, 1, W)
  for (let x = 0; x < W; x++) transform(x, W, H)
  let best = -1, index = -1
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = field[(y + 1) * W + x + 1]
    if (region[y * w + x] && d > best) { best = d; index = y * w + x }
  }
  return index
}

export function nextPoint(gt: Uint8Array, pred: Uint8Array | null, w: number, h: number): Point | null {
  let region = gt
  if (pred) {
    const seen = new Uint8Array(gt.length), queue = new Int32Array(gt.length)
    let largest: number[] = []
    for (let i = 0; i < gt.length; i++) if (!seen[i] && gt[i] !== pred[i]) {
      let head = 0, tail = 1
      queue[0] = i; seen[i] = 1
      while (head < tail) {
        const p = queue[head++], x = p % w, y = Math.floor(p / w)
        for (const q of [x ? p - 1 : -1, x + 1 < w ? p + 1 : -1, y ? p - w : -1, y + 1 < h ? p + w : -1]) {
          if (q >= 0 && !seen[q] && gt[q] === gt[i] && gt[q] !== pred[q]) { seen[q] = 1; queue[tail++] = q }
        }
      }
      if (tail > largest.length) largest = [...queue.subarray(0, tail)]
    }
    if (!largest.length) return null
    region = new Uint8Array(gt.length)
    for (const p of largest) region[p] = 1
  }
  const p = deepest(region, w, h)
  if (p < 0) throw new Error('Пустая разметка объекта')
  return { x: (p % w + .5) / w, y: (Math.floor(p / w) + .5) / h, label: gt[p] ? 1 : 0 }
}

/** Проверяет основу замера независимым полным перебором расстояний. Не запускает сеть. */
export function verifyBenchmark() {
  let checks = 0
  const assert = (condition: boolean, message: string) => {
    checks++
    if (!condition) throw new Error(message)
  }
  for (let bits = 1; bits < 512; bits++) {
    const region = Uint8Array.from({ length: 9 }, (_, i) => (bits >> i) & 1)
    const distances = Array.from(region, (value, i) => {
      if (!value) return 0
      const x = i % 3, y = Math.floor(i / 3)
      let min = Infinity
      for (let qy = -1; qy <= 3; qy++) for (let qx = -1; qx <= 3; qx++) {
        if (qx < 0 || qx >= 3 || qy < 0 || qy >= 3 || !region[qy * 3 + qx]) min = Math.min(min, (x - qx) ** 2 + (y - qy) ** 2)
      }
      return min
    })
    const chosen = deepest(region, 3, 3)
    assert(region[chosen] === 1 && distances[chosen] === Math.max(...distances), `EDT: маска ${bits}`)
  }
  assert(iou(Uint8Array.of(1, 0, 1), Uint8Array.of(0, 1, 1)) === 1 / 3, 'IoU: пересечение 1, объединение 3')
  assert(iou(new Uint8Array(4), new Uint8Array(4)) === 1, 'IoU: две пустые маски')
  assert(resize(Float32Array.of(1, 1, 1, 1), 2, 7, 5).every(v => v === 1), 'Билинейное увеличение постоянной маски')
  assert(resize(Float32Array.of(-1, -1, -1, -1), 2, 7, 5).every(v => v === 0), 'Билинейное увеличение отрицательных логитов')
  assert(nextPoint(Uint8Array.of(1, 0, 0, 0), Uint8Array.of(1, 0, 0, 0), 2, 2) === null, 'Совпадение: следующего клика нет')
  const gt = Uint8Array.of(1, 1, 1, 0, 0, 0, 0, 0), pred = Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 1)
  assert(nextPoint(gt, pred, 4, 2)?.label === 1, 'Крупнейшая ошибка: добавить 3 px, а не удалить одиночный пиксель')
  return checks
}

export async function benchmark(candidate: string, entries: Entry[]) {
  verifyBenchmark()
  const current = candidate === 'current' || candidate === 'current-pad'
  const sam = current ? await SamTracker.load(TRACKERS.precise, () => {}) : null
  const maskInput = candidate.startsWith('sam2-mask')
  const objectMode = candidate.includes('-object')
  const root = `/models/_trial/${candidate.startsWith('sam3') ? 'sam3' : candidate.endsWith('-large') ? 'sam2-mask-large' : maskInput ? 'sam2-mask' : candidate}/`
  const sessions: ort.InferenceSession[] = []
  const load = async (name: string) => {
    const data = maskInput ? null : new Uint8Array(await (await fetch(root + name + '.onnx_data')).arrayBuffer())
    const s = await ort.InferenceSession.create(root + name + '.onnx', {
      executionProviders: ['webgpu'], graphOptimizationLevel: 'all', logSeverityLevel: 3,
      ...(data ? { externalData: [{ path: name + '.onnx_data', data }] } : {}),
    })
    sessions.push(s)
    return s
  }
  let encoder: ort.InferenceSession | null = null, decoder: ort.InferenceSession | null = null
  if (!current) {
    encoder = await load(candidate.includes('-q4') ? 'vision_encoder_q4f16' : 'vision_encoder_fp16')
    decoder = await load('prompt_encoder_mask_decoder_fp16')
  }
  const S = candidate.startsWith('sam3') ? 1008 : 1024, canvas = new OffscreenCanvas(S, S), ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  const results = []
  try {
    for (const entry of entries) {
      const bitmap = await image(entry.image), mask = await image(entry.mask), w = bitmap.width, h = bitmap.height
      const mc = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!
      mc.drawImage(mask, 0, 0, w, h)
      const rgba = mc.getImageData(0, 0, w, h).data, gt = new Uint8Array(w * h)
      const rgb = [128 * (entry.object & 1), 128 * ((entry.object >> 1) & 1), 128 * ((entry.object >> 2) & 1)]
      for (let i = 0; i < gt.length; i++) gt[i] = (entry.binary ? rgba[i * 4] >= 128 : rgb.every((c, j) => rgba[i * 4 + j] === c)) ? 1 : 0
      const draw = (c: OffscreenCanvasRenderingContext2D, width: number, height: number) => c.drawImage(bitmap, 0, 0, width, height)
      const t0 = performance.now()
      let enc: Awaited<ReturnType<SamTracker['encode']>> | null = null, emb: Record<string, ort.Tensor> = {}
      if (sam) enc = await sam.encode(draw)
      else {
        draw(ctx, S, S)
        const d = ctx.getImageData(0, 0, S, S).data, n = S * S, pixels = new Float32Array(n * 3)
        const mean = [.485, .456, .406], std = [.229, .224, .225]
        for (let c = 0; c < 3; c++) for (let i = 0; i < n; i++) pixels[c * n + i] = (d[i * 4 + c] / 255 - mean[c]) / std[c]
        emb = await encoder!.run({ pixel_values: new ort.Tensor('float32', pixels, [1, 3, S, S]) })
      }
      const encodeMs = performance.now() - t0
      const points: Point[] = [], curve: number[] = [], times: number[] = [], alternatives: number[][] = []
      let pred: Uint8Array | null = null, prior = new Float32Array(256 * 256)
      for (let click = 0; click < 20; click++) {
        const p = nextPoint(gt, pred, w, h)
        if (!p) break
        points.push(p)
        const t = performance.now()
        if (sam) {
          const ps = candidate === 'current-pad' ? [...points, { x: 0, y: 0, label: -1 as 0 }] : points
          const dec = await sam.decode(enc!, sam.noMemory(enc!), { points: ps, box: null })
          pred = resize(dec.logits, S, w, h)
          dec.highRes.dispose()
        } else {
          const iterative = maskInput
          // Meta-граф добавляет padding через Concat; повторная заглушка портит уточнение.
          const ps = candidate.includes('-context') && click ? [...selectionContext(points.slice(0, -1), p), p] : iterative ? [p] : points
          const coords = Float32Array.from(ps.flatMap(p => [p.x * S, p.y * S]))
          const labels = BigInt64Array.from(ps, p => BigInt(p.label))
          const inputTensors = {
            input_points: new ort.Tensor('float32', coords, [1, 1, ps.length, 2]),
            input_labels: new ort.Tensor('int64', labels, [1, 1, ps.length]),
            ...(iterative ? {
              input_masks: new ort.Tensor('float32', prior, [1, 1, 256, 256]),
              has_mask_input: new ort.Tensor('float32', Float32Array.of(click ? 1 : 0), [1]),
            } : { input_boxes: new ort.Tensor('float32', new Float32Array(0), [1, 0, 4]) }),
          }
          const out = await decoder!.run({ ...emb, ...inputTensors })
          const scores = out.iou_scores.data as Float32Array, logits = out.pred_masks.data as Float32Array
          const side = Number(out.pred_masks.dims.at(-1)), size = side * side
          let best = iterative && click === 0 ? 1 : 0
          if (!iterative || click === 0) for (let i = best + 1; i < scores.length; i++) if (scores[i] > scores[best]) best = i
          if (objectMode && click === 0) {
            const variants = (iterative ? [1, 2, 3] : [0, 1, 2]).map(i => ({ index: i, score: scores[i], area: resize(logits.subarray(i * size, (i + 1) * size), side, w, h).reduce((a, b) => a + b, 0) })).sort((a, b) => a.area - b.area)
            best = variants[objectVariant(variants)].index
          }
          const proposed = logits.slice(best * size, (best + 1) * size)
          if (objectMode && click && pred) {
            const pixels = refineCutMask(pred.map(v => v * 255), logitsToGrid(proposed, side, w, h) ?? new Uint8Array(w * h), w, h, p, scores[best])
            prior = selectionPrior(pixels, w, h)
            pred = pixels.map(v => v >= 128 ? 1 : 0)
          } else if (candidate === 'sam2-mask-local' && click) {
            // Добавление/удаление куска не меняет далёкие части объекта.
            const changes = new Uint8Array(size), seen = new Uint8Array(size), queue = new Int32Array(size)
            let nearest = -1, distance = Infinity
            for (let i = 0; i < size; i++) {
              changes[i] = p.label ? +(prior[i] <= 0 && proposed[i] > 0) : +(prior[i] > 0 && proposed[i] <= 0)
              if (changes[i]) {
                const d = (i % side + .5 - p.x * side) ** 2 + (Math.floor(i / side) + .5 - p.y * side) ** 2
                if (d < distance) { distance = d; nearest = i }
              }
            }
            if (nearest >= 0 && distance <= 16) {
              let head = 0, tail = 1
              queue[0] = nearest; seen[nearest] = 1
              while (head < tail) {
                const i = queue[head++], x = i % side, y = Math.floor(i / side)
                for (const q of [x ? i - 1 : -1, x + 1 < side ? i + 1 : -1, y ? i - side : -1, y + 1 < side ? i + side : -1]) {
                  if (q >= 0 && changes[q] && !seen[q]) { seen[q] = 1; queue[tail++] = q }
                }
              }
              for (const i of queue.subarray(0, tail)) prior[i] = proposed[i]
            }
          } else prior = proposed
          if (!objectMode || click === 0) pred = resize(prior, side, w, h)
          if (click === 0) for (let i = 0; i < scores.length; i++) {
            const m = resize(logits.subarray(i * size, (i + 1) * size), side, w, h)
            alternatives.push([scores[i], iou(m, gt), m.reduce((a, b) => a + b, 0)])
          }
          for (const tensor of Object.values(out)) tensor.dispose()
          for (const tensor of Object.values(inputTensors)) tensor.dispose()
        }
        times.push(performance.now() - t)
        curve.push(iou(pred, gt))
      }
      const row = { id: entry.id, label: entry.label, encodeMs, decodeMedianMs: median(times.slice(1)), decodeFirstMs: times[0], curve, points, alternatives }
      results.push(row)
      console.log('CUT-BENCH ' + JSON.stringify({ candidate, ...row }))
      if (entry.id.endsWith('00000') && pred) {
        const out = new OffscreenCanvas(w, h), c = out.getContext('2d')!
        c.drawImage(bitmap, 0, 0)
        const d = c.getImageData(0, 0, w, h)
        for (let i = 0; i < pred.length; i++) if (pred[i]) { d.data[i * 4] = d.data[i * 4] * .5 + 128; d.data[i * 4 + 1] *= .5; d.data[i * 4 + 2] *= .5 }
        c.putImageData(d, 0, 0)
        const bytes = new Uint8Array(await (await out.convertToBlob()).arrayBuffer())
        let binary = ''
        for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
        document.body.dataset.cutShot = btoa(binary)
        const picture = document.createElement('img')
        picture.dataset.cutShot = entry.id
        picture.src = `data:image/png;base64,${btoa(binary)}`
        picture.hidden = true
        document.body.append(picture)
      }
      if (enc) for (const t of Object.values(enc.out)) t.dispose()
      for (const t of Object.values(emb)) t.dispose()
      bitmap.close(); mask.close()
    }
  } finally {
    await sam?.release()
    for (const s of sessions) await s.release()
  }
  return results
}
