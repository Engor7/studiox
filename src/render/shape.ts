/// Покрытие контура: R — заливка, G — обводка. Цвета не участвуют в растрировании.
import type { ShapeGeom } from '../lib/types'
import type { strokeTrim } from '../lib/paint'

export function strokeDash(ctx: OffscreenCanvasRenderingContext2D, length: number, trim: ReturnType<typeof strokeTrim>) {
  const span = Math.max(0, trim.end - trim.start)
  if (span >= 1) { ctx.setLineDash([]); return }
  ctx.setLineDash([span * length, (1 - span) * length])
  ctx.lineDashOffset = -(trim.start + trim.offset) * length
}

const lengths = new WeakMap<ShapeGeom, { key: string; length: number }>()
function pathLength(geom: ShapeGeom, w: number, h: number, radius: number) {
  const key = `${w}|${h}|${radius}`, cached = lengths.get(geom)
  if (cached?.key === key) return cached.length
  let length: number
  if (geom.kind === 'rect') length = 2 * (w + h - 4 * radius) + 2 * Math.PI * radius
  else {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    svg.setAttribute('d', geom.kind === 'ellipse' ? `M${w / 2} 0 A${w / 2} ${h / 2} 0 1 1 ${-w / 2} 0 A${w / 2} ${h / 2} 0 1 1 ${w / 2} 0` : geom.d)
    const total = svg.getTotalLength()
    if (geom.kind === 'ellipse' || w / geom.vb[2] === h / geom.vb[3]) length = total * (geom.kind === 'ellipse' ? 1 : w / geom.vb[2])
    else {
      // Неравномерный размер меняет длины сегментов по-разному. Измеряем в локальных единицах слоя.
      const sx = w / geom.vb[2], sy = h / geom.vb[3], steps = Math.min(16384, Math.max(256, Math.ceil(total * Math.max(sx, sy))))
      const segment = (a: number, b: number, from: DOMPoint, to: DOMPoint, depth = 0): number => {
        const distance = Math.hypot((to.x - from.x) * sx, (to.y - from.y) * sy)
        // getPointAtLength перескакивает между подконтурами; этот пробел не входит в длину штриха.
        if (distance <= (b - a) * Math.max(sx, sy) + 1e-3) return distance
        if (depth >= 20) return 0
        const mid = (a + b) / 2, point = svg.getPointAtLength(mid)
        return segment(a, mid, from, point, depth + 1) + segment(mid, b, point, to, depth + 1)
      }
      let prev = svg.getPointAtLength(0)
      length = 0
      for (let i = 1; i <= steps; i++) {
        const p = svg.getPointAtLength(total * i / steps)
        length += segment(total * (i - 1) / steps, total * i / steps, prev, p)
        prev = p
      }
    }
  }
  lengths.set(geom, { key, length })
  return length
}

export function rasterShape(geom: ShapeGeom, w: number, h: number, stroke: number, bucket: number, radius = 0, trim = { start: 0, end: 1, offset: 0 }) {
  // Canvas по умолчанию использует miterLimit=10: острый угол может выступать на пять толщин обводки.
  const pad = stroke * 5
  const halfW = Math.ceil((w / 2 + pad) * bucket) + 2
  const halfH = Math.ceil((h / 2 + pad) * bucket) + 2
  const canvas = new OffscreenCanvas(halfW * 2, halfH * 2)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const path = new Path2D()
  if (w > 0 && h > 0) {
    if (geom.kind === 'rect') path.roundRect(-w / 2, -h / 2, w, h, radius)
    else if (geom.kind === 'ellipse') path.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2)
    else {
      const [x, y, vw, vh] = geom.vb
      path.addPath(new Path2D(geom.d), new DOMMatrix([w / vw, 0, 0, h / vh, -w / 2 - x * w / vw, -h / 2 - y * h / vh]))
    }
  }
  ctx.setTransform(bucket, 0, 0, bucket, halfW, halfH)
  ctx.fillStyle = '#fff'
  ctx.fill(path, 'nonzero')
  const fill = ctx.getImageData(0, 0, canvas.width, canvas.height).data
  ctx.clearRect(-halfW / bucket, -halfH / bucket, canvas.width / bucket, canvas.height / bucket)
  if (stroke > 0 && trim.end > trim.start) {
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = stroke
    if (trim.start > 0 || trim.end < 1) strokeDash(ctx, Math.max(1e-6, pathLength(geom, w, h, radius)), trim)
    ctx.stroke(path)
  }
  const edge = ctx.getImageData(0, 0, canvas.width, canvas.height).data
  for (let i = 0; i < fill.length; i += 4) {
    fill[i] = fill[i + 3]
    fill[i + 1] = edge[i + 3]
    fill[i + 2] = 0
    fill[i + 3] = 255
  }
  return { data: fill, width: canvas.width, height: canvas.height, halfW: halfW / bucket, halfH: halfH / bucket }
}
