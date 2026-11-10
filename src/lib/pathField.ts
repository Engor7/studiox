/// Поле расстояний замкнутого контура: Canvas даёт покрытие края, два евклидовых преобразования — расстояние внутри и снаружи.
/// Положительное — внутри. Координаты контура произвольные; шаг растра хранится в box, поэтому масштаб не меняет мягкость.
import { cubicAt, pointCount, segment, segmentCount, toPath2D } from './bezier'
import type { PathValue } from './types'

export function pathBounds(path: PathValue) {
  const n = pointCount(path)
  if (!n) return [-1, -1, 1, 1] as const
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  const take = ([x, y]: [number, number]) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
  take([path[0], path[1]])
  for (let i = 0; i < segmentCount(n, true); i++) {
    const c = segment(path, i)
    take(c[3])
    for (const axis of [0, 1]) {
      const [p, q, r, s] = c.map((p) => p[axis])
      const a = -p + 3 * q - 3 * r + s, b = 2 * (p - 2 * q + r), d = q - p
      const disc = b * b - 4 * a * d
      const roots = Math.abs(a) < 1e-12 ? (Math.abs(b) < 1e-12 ? [] : [-d / b]) : disc < 0 ? [] : [(-b + Math.sqrt(disc)) / (2 * a), (-b - Math.sqrt(disc)) / (2 * a)]
      for (const t of roots) if (t > 0 && t < 1) take(cubicAt(c, t))
    }
  }
  return [x0, y0, x1, y1] as const
}

export function pathFieldLayout(path: PathValue, density: number, maxSide: number) {
  const [x0, y0, x1, y1] = pathBounds(path)
  const scale = Math.min(2 ** Math.ceil(Math.log2(Math.max(16, density))), (maxSide - 8) / Math.max(x1 - x0, y1 - y0, 1e-4))
  const w = Math.max(8, Math.ceil((x1 - x0) * scale) + 8), h = Math.max(8, Math.ceil((y1 - y0) * scale) + 8)
  return { w, h, scale, box: [x0 - 4 / scale, y0 - 4 / scale, w / scale, h / scale] as [number, number, number, number] }
}

/** Нижняя огибающая парабол: квадрат расстояния до ближайшего нулевого элемента за линейное время. */
function distanceLine(input: Float64Array, output: Float64Array, n: number, sites: Int32Array, ends: Float64Array) {
  let k = -1
  for (let q = 0; q < n; q++) {
    if (!Number.isFinite(input[q])) continue
    let s = -Infinity
    while (k >= 0) {
      const p = sites[k]
      s = (input[q] + q * q - input[p] - p * p) / (2 * (q - p))
      if (s > ends[k]) break
      k--
    }
    k++
    sites[k] = q
    ends[k] = k ? s : -Infinity
    ends[k + 1] = Infinity
  }
  if (k < 0) {
    output.fill(Infinity, 0, n)
    return
  }
  let j = 0
  for (let q = 0; q < n; q++) {
    while (ends[j + 1] < q) j++
    const d = q - sites[j]
    output[q] = d * d + input[sites[j]]
  }
}

function distances(alpha: Uint8ClampedArray, w: number, h: number, inside: boolean) {
  const result = new Float32Array(w * h)
  const n = Math.max(w, h), input = new Float64Array(n), output = new Float64Array(n), sites = new Int32Array(n), ends = new Float64Array(n + 1)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) input[x] = (alpha[(y * w + x) * 4 + 3] >= 128) === inside ? 0 : Infinity
    distanceLine(input, output, w, sites, ends)
    for (let x = 0; x < w; x++) result[y * w + x] = output[x]
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) input[y] = result[y * w + x]
    distanceLine(input, output, h, sites, ends)
    for (let y = 0; y < h; y++) result[y * w + x] = output[y]
  }
  return result
}

export function makePathField(path: PathValue, layout: ReturnType<typeof pathFieldLayout>) {
  const { w, h, box, scale } = layout
  const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!
  ctx.fillStyle = '#fff'
  if (pointCount(path) >= 3) ctx.fill(toPath2D(path, true, (x, y) => [(x - box[0]) * scale, (y - box[1]) * scale]))
  const alpha = ctx.getImageData(0, 0, w, h).data
  const toInside = distances(alpha, w, h, true), toOutside = distances(alpha, w, h, false)
  const data = new Float32Array(w * h * 4)
  for (let i = 0; i < w * h; i++) {
    const a = alpha[i * 4 + 3] / 255
    const d = a > 0 && a < 1 ? a - 0.5 : a >= 0.5 ? Math.sqrt(toOutside[i]) - 0.5 : 0.5 - Math.sqrt(toInside[i])
    data[i * 4] = Number.isFinite(d) ? d / scale : -box[2] - box[3]
    data[i * 4 + 3] = a
  }
  return data
}
