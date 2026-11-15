/// Геометрия области поиска. Контур указывает предметы, но никогда не становится их альфой.
import type { PromptBox, PromptPoint } from './types'
export type CutPoint = { x: number; y: number }
export interface CutRegion { points: CutPoint[]; kind: 'loop' | 'stroke'; size: number }
export const REGION_SIDE = 256

export function regionBounds(points: CutPoint[]): PromptBox {
  return { x0: Math.min(...points.map(p => p.x)), y0: Math.min(...points.map(p => p.y)), x1: Math.max(...points.map(p => p.x)), y1: Math.max(...points.map(p => p.y)) }
}

export function regionGeometry(region: CutRegion, width = REGION_SIDE, height = width) {
  const S = REGION_SIDE, canvas = new OffscreenCanvas(S, S), ctx = canvas.getContext('2d')!
  const points = region.points.map(p => ({ x: Math.max(0, Math.min(1, p.x)), y: Math.max(0, Math.min(1, p.y)) }))
  const bounds = regionBounds(points)
  const rx = region.kind === 'stroke' ? region.size / width / 2 : 0, ry = region.kind === 'stroke' ? region.size / height / 2 : 0
  const box = { x0: Math.max(0, bounds.x0 - rx), y0: Math.max(0, bounds.y0 - ry), x1: Math.min(1, bounds.x1 + rx), y1: Math.min(1, bounds.y1 + ry) }
  ctx.scale(S / width, S / height)
  ctx.beginPath()
  points.forEach((p, i) => i ? ctx.lineTo(p.x * width, p.y * height) : ctx.moveTo(p.x * width, p.y * height))
  if (region.kind === 'loop') { ctx.closePath(); ctx.fill() }
  else {
    ctx.lineWidth = region.size; ctx.lineCap = 'round'; ctx.lineJoin = 'round'
    if (points.length === 1) { ctx.arc(points[0].x * width, points[0].y * height, region.size / 2, 0, Math.PI * 2); ctx.fill() }
    else ctx.stroke()
  }
  const rgba = ctx.getImageData(0, 0, S, S).data
  const inside = Uint8Array.from({ length: S * S }, (_, i) => +(rgba[i * 4 + 3] >= 128))
  const area = inside.reduce((a, b) => a + b, 0)
  const seeds: PromptPoint[] = []
  if (region.kind === 'loop' && area) {
    // Плотность зависит от площади, а не размера исходника: 20–60 подсказок на любую обводку.
    let step = Math.sqrt(area / 24) / S
    for (let attempt = 0; attempt < 8; attempt++) {
      seeds.length = 0
      for (let y = box.y0 + step / 2; y < box.y1; y += step) for (let x = box.x0 + step / 2; x < box.x1; x += step) {
        if (inside[Math.min(S - 1, Math.floor(y * S)) * S + Math.min(S - 1, Math.floor(x * S))]) seeds.push({ x, y, label: 1 })
      }
      if (seeds.length >= 20 && seeds.length <= 60) break
      step *= seeds.length < 20 ? .85 : 1.2
    }
    if (seeds.length > 60) seeds.splice(60)
  } else if (region.kind === 'stroke' && points.length) {
    let length = 0
    for (let i = 1; i < points.length; i++) length += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)
    const step = Math.max(1 / S, length / 23)
    seeds.push({ ...points[0], label: 1 })
    let carry = 0
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i], d = Math.hypot(b.x - a.x, b.y - a.y)
      let t = step - carry
      while (t <= d) { seeds.push({ x: a.x + (b.x - a.x) * t / d, y: a.y + (b.y - a.y) * t / d, label: 1 }); t += step }
      carry = d - (t - step)
    }
    const last = points.at(-1)!
    if (Math.hypot(last.x - seeds.at(-1)!.x, last.y - seeds.at(-1)!.y) > step / 2) seeds.push({ ...last, label: 1 })
    // Ось сохраняет короткие/тонкие штрихи. Дополнительная сетка ищет и в ширине
    // круглой кисти; разные width/height не превращают её в эллипс исходника.
    const gridStep = Math.max(1, Math.sqrt(area / 24)) / S
    for (let y = box.y0 + gridStep / 2; y < box.y1; y += gridStep) for (let x = box.x0 + gridStep / 2; x < box.x1; x += gridStep) {
      if (inside[Math.min(S - 1, Math.floor(y * S)) * S + Math.min(S - 1, Math.floor(x * S))] && !seeds.some(p => Math.hypot(p.x - x, p.y - y) < gridStep / 3)) seeds.push({ x, y, label: 1 })
    }
  }
  const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2
  const outside: PromptPoint[] = []
  for (let i = 0; i < points.length; i += Math.max(1, Math.floor(points.length / 6))) {
    const p = points[i], x = Math.max(0, Math.min(1, cx + (p.x - cx) * 1.2)), y = Math.max(0, Math.min(1, cy + (p.y - cy) * 1.2))
    if (!inside[Math.min(S - 1, Math.floor(y * S)) * S + Math.min(S - 1, Math.floor(x * S))]) outside.push({ x, y, label: 0 })
  }
  return { inside, area, box, seeds, outside }
}
