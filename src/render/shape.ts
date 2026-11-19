/// Покрытие контура: R — заливка, G — обводка. Цвета не участвуют в растрировании.
import type { ShapeGeom } from '../lib/types'
import type { strokeTrim } from '../lib/paint'
import type { BezierPath } from '../lib/bezier'
import type { LineShape } from '../lib/linePath'
import { pathD } from '../lib/lineShapes'

/** Тот же Canvas-растр, что у фигуры; с волной берём уже смещённые точки обводки. */
export function rasterLineFill(path: BezierPath, shape: LineShape, wave: boolean, w: number, h: number, bucket: number, x0: number, y0: number) {
  const canvas = new OffscreenCanvas(w, h)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const fill = new Path2D(wave ? undefined : pathD(path, p => p))
  if (wave && shape.n) {
    fill.moveTo(shape.pts[0], shape.pts[1])
    for (let i = 1; i < shape.n; i++) fill.lineTo(shape.pts[i * 4], shape.pts[i * 4 + 1])
    fill.closePath()
  }
  ctx.setTransform(bucket, 0, 0, bucket, -x0 * bucket, -y0 * bucket)
  ctx.fillStyle = '#fff'
  ctx.fill(fill, 'evenodd')
  return canvas
}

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

function subpaths(geom: Extract<ShapeGeom, { kind: 'path' }>) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  let prefix = ''
  return (geom.d.match(/[Mm][^Mm]*/g) ?? []).map(d => {
    let part = d
    if (d[0] === 'm') {
      svg.setAttribute('d', prefix || 'M0 0')
      const previous = svg.getPointAtLength(svg.getTotalLength())
      const pair = d.slice(1).match(/^\s*([+-]?(?:\d*\.\d+|\d+\.?\d*)(?:e[+-]?\d+)?)[\s,]*([+-]?(?:\d*\.\d+|\d+\.?\d*)(?:e[+-]?\d+)?)/i)!
      part = `M${previous.x + Number(pair[1])} ${previous.y + Number(pair[2])} ${d.slice(1 + pair[0].length)}`
      // Пары после относительного moveto — относительные lineto.
      if (/^[\s,]*[+\-.\d]/.test(d.slice(1 + pair[0].length))) part = `M${previous.x + Number(pair[1])} ${previous.y + Number(pair[2])} l${d.slice(1 + pair[0].length)}`
    }
    prefix += d
    return { ...geom, d: part }
  })
}

export function rasterShape(geom: ShapeGeom, w: number, h: number, stroke: number, bucket: number, radius = 0, trim = { start: 0, end: 1, offset: 0 }, sequence = false) {
  // Canvas по умолчанию использует miterLimit=10: острый угол может выступать на пять толщин обводки.
  const pad = stroke * 5
  const halfW = Math.ceil((w / 2 + pad) * bucket) + 2
  const halfH = Math.ceil((h / 2 + pad) * bucket) + 2
  const canvas = new OffscreenCanvas(halfW * 2, halfH * 2)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const path = new Path2D()
  if (w > 0 && h > 0) {
    if (geom.kind === 'rect') {
      path.moveTo(0, -h / 2)
      path.lineTo(w / 2 - radius, -h / 2)
      if (radius > 0) {
        path.arcTo(w / 2, -h / 2, w / 2, h / 2, radius)
        path.arcTo(w / 2, h / 2, -w / 2, h / 2, radius)
        path.arcTo(-w / 2, h / 2, -w / 2, -h / 2, radius)
        path.arcTo(-w / 2, -h / 2, w / 2, -h / 2, radius)
      } else {
        // Нулевой arcTo в начале контура даёт другой dash на вырожденном сегменте Skia.
        path.lineTo(w / 2, h / 2)
        path.lineTo(-w / 2, h / 2)
        path.lineTo(-w / 2, -h / 2)
      }
      path.closePath()
    }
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
    if (geom.kind === 'path' && (trim.start > 0 || trim.end < 1)) {
      const parts = subpaths(geom), lengths = parts.map(g => pathLength(g, w, h, radius)), total = lengths.reduce((a, b) => a + b, 0)
      const start = ((trim.start + trim.offset) % 1 + 1) % 1, span = trim.end - trim.start
      let before = 0
      parts.forEach((g, i) => {
        const [x, y, vw, vh] = g.vb, p = new Path2D()
        p.addPath(new Path2D(g.d), new DOMMatrix([w / vw, 0, 0, h / vh, -w / 2 - x * w / vw, -h / 2 - y * h / vh]))
        for (const [lo, hi] of [[start, Math.min(1, start + span)], [0, Math.max(0, start + span - 1)]]) {
          const a = sequence ? Math.max(0, (lo * total - before) / lengths[i]) : lo, b = sequence ? Math.min(1, (hi * total - before) / lengths[i]) : hi
          if (b > a) { strokeDash(ctx, lengths[i], { start: a, end: b, offset: 0 }); ctx.stroke(p) }
        }
        before += lengths[i]
      })
    } else {
      if (trim.start > 0 || trim.end < 1) strokeDash(ctx, Math.max(1e-6, pathLength(geom, w, h, radius)), trim)
      ctx.stroke(path)
    }
  }
  const edge = ctx.getImageData(0, 0, canvas.width, canvas.height).data
  if (trim.start > 0 || trim.end < 1) {
    ctx.clearRect(-halfW / bucket, -halfH / bucket, canvas.width / bucket, canvas.height / bucket)
    ctx.setLineDash([])
    ctx.stroke(path)
    const full = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    for (let i = 3; i < edge.length; i += 4) edge[i] = Math.min(edge[i], full[i])
  }
  for (let i = 0; i < fill.length; i += 4) {
    fill[i] = fill[i + 3]
    let cover = edge[i + 3]
    if (geom.kind === 'rect') {
      // Полный прямоугольник остаётся прежним SDF; ограничиваем частичный штрих тем же покрытием.
      const x = Math.abs((i / 4 % canvas.width + 0.5 - halfW) / bucket) - w / 2 + radius
      const y = Math.abs((Math.floor(i / 4 / canvas.width) + 0.5 - halfH) / bucket) - h / 2 + radius
      const distance = Math.hypot(Math.max(x, 0), Math.max(y, 0)) + Math.min(Math.max(x, y), 0) - radius
      const sdf = Math.min(1, Math.max(0, 0.5 - (Math.abs(distance) - stroke / 2) * bucket))
      cover = Math.min(cover, Math.round(sdf * 255))
    }
    fill[i + 1] = cover
    fill[i + 2] = 0
    fill[i + 3] = 255
  }
  return { data: fill, width: canvas.width, height: canvas.height, halfW: halfW / bucket, halfH: halfH / bucket }
}
