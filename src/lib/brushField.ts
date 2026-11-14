/// Поле кисти: расстояния до капсул, объединение между мазками и последовательное стирание.
/// Внутренние полосы капсул заполняются сразу; расстояние считается только у видимого перехода.
import type { BrushStroke } from './types'

/** Обычный минимум при k=0; полиномиальный гладкий минимум при k>0. */
export function brushMin(a: number, b: number, k: number) {
  const h = Math.max(k - Math.abs(a - b), 0) / (k || 1)
  return Math.min(a, b) - h * h * k / 4
}

type Field = { sig: string; data: Float32Array }
const fields = new Map<string, Field>()
export const dropBrushField = (id: string) => fields.delete(id)
export const resetBrushFields = () => fields.clear()

/** Пересечение капсулы с горизонталью. Внутренняя полоса заполняется без квадратного корня на каждом пикселе. */
function span(x0: number, y0: number, x1: number, y1: number, r: number, y: number): [number, number] {
  let lo = Infinity, hi = -Infinity
  const a = r * r - (y - y0) * (y - y0), b = r * r - (y - y1) * (y - y1)
  if (a >= 0) { const d = Math.sqrt(a); lo = x0 - d; hi = x0 + d }
  if (b >= 0) { const d = Math.sqrt(b); lo = Math.min(lo, x1 - d); hi = Math.max(hi, x1 + d) }
  const dx = x1 - x0, dy = y1 - y0, l2 = dx * dx + dy * dy
  if (dy !== 0) {
    const x = x0 + dx * (y - y0) / dy, off = r * Math.sqrt(l2) / Math.abs(dy)
    const left = x - off, right = x + off
    const u = ((left - x0) * dx + (y - y0) * dy) / l2
    const v = ((right - x0) * dx + (y - y0) * dy) / l2
    if (u >= 0 && u <= 1) { lo = Math.min(lo, left); hi = Math.max(hi, left) }
    if (v >= 0 && v <= 1) { lo = Math.min(lo, right); hi = Math.max(hi, right) }
  }
  return [lo, hi]
}

/** R — расстояние внутрь в единицах слоя. За пределами видимого перехода поле насыщается. */
export function makeBrushField(id: string, strokes: BrushStroke[], fusion: number, box: number[], w: number, h: number, feather: number, expand: number): Float32Array {
  const sig = JSON.stringify([strokes, fusion, box, w, h, feather, expand])
  const hit = fields.get(id)
  if (hit?.sig === sig) return hit.data
  const sx = (box[2] - box[0]) / w, sy = (box[3] - box[1]) / h
  const band = Math.max(feather, sx, sy) / 2, limit = band + Math.abs(expand) + fusion * (1 + (strokes.length + 1) / 4) + Math.max(sx, sy)
  // Каждый будущий smin/smax сдвигает поле не более чем на k/4: запас исключает влияние насыщения на видимый край.
  const data = new Float32Array(w * h).fill(Infinity)
  const direct = !fusion && !strokes.some(s => s.erase)
  const tmp = direct ? data : new Float32Array(w * h)
  const px = (x: number) => Math.max(0, Math.min(w, Math.ceil((x - box[0]) / sx - 0.5)))
  const py = (y: number) => Math.max(0, Math.min(h, Math.ceil((y - box[1]) / sy - 0.5)))
  for (const stroke of strokes) {
    const p = stroke.pts, r = stroke.size / 2
    if (p.length < 2 || !(r > 0)) continue
    let bx0 = w, by0 = h, bx1 = 0, by1 = 0
    for (let i = 0; i < p.length; i += 2) {
      bx0 = Math.min(bx0, px(p[i] - r - limit)); bx1 = Math.max(bx1, px(p[i] + r + limit))
      by0 = Math.min(by0, py(p[i + 1] - r - limit)); by1 = Math.max(by1, py(p[i + 1] + r + limit))
    }
    if (!direct) for (let y = by0; y < by1; y++) tmp.fill(limit, y * w + bx0, y * w + bx1)
    for (let i = 0; i < Math.max(2, p.length - 2); i += 2) {
      const j = Math.min(i + 2, p.length - 2), x0 = p[i], y0 = p[i + 1], x1 = p[j], y1 = p[j + 1]
      const dx = x1 - x0, dy = y1 - y0, l2 = dx * dx + dy * dy
      for (let y = py(Math.min(y0, y1) - r - limit); y < py(Math.max(y0, y1) + r + limit); y++) {
        const yy = box[1] + (y + 0.5) * sy, outer = span(x0, y0, x1, y1, r + limit, yy)
        const a = px(outer[0]), b = px(outer[1])
        const inner = r > limit ? span(x0, y0, x1, y1, r - limit, yy) : [Infinity, -Infinity]
        const ia = Math.max(a, px(inner[0])), ib = Math.min(b, px(inner[1]))
        if (ib > ia) tmp.fill(-limit, y * w + ia, y * w + ib)
        for (let x = a; x < b; x++) {
          if (x >= ia && x < ib) { x = ib - 1; continue }
          const index = y * w + x, old = tmp[index]
          if (old <= -limit) continue
          const xx = box[0] + (x + 0.5) * sx, u = l2 ? Math.max(0, Math.min(1, ((xx - x0) * dx + (yy - y0) * dy) / l2)) : 0
          const d2 = (xx - x0 - u * dx) ** 2 + (yy - y0 - u * dy) ** 2
          if (old + r > 0 && d2 < (old + r) ** 2) tmp[index] = Math.max(-limit, Math.sqrt(d2) - r)
        }
      }
    }
    if (!direct) for (let y = by0; y < by1; y++) for (let x = bx0; x < bx1; x++) {
      const i = y * w + x
      data[i] = stroke.erase ? -brushMin(-data[i], tmp[i], fusion) : brushMin(data[i], tmp[i], fusion)
    }
  }
  for (let i = 0; i < data.length; i++) data[i] = Math.min(band, Math.max(-band, -data[i] + expand))
  fields.set(id, { sig, data })
  return data
}
