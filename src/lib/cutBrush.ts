/// Капсулы кисти в единицах исходника. Мазок считается один раз, пересечения не накапливают непрозрачность.
export function paintCutBrush(base: Uint8Array, w: number, h: number, sourceW: number, sourceH: number, points: { x: number; y: number }[], size: number, softness: number, erase: boolean) {
  const coverage = new Float32Array(base.length), out = base.slice(), radius = size / 2
  const path = points.map(p => ({ x: p.x * sourceW, y: p.y * sourceH }))
  const inner = radius * (1 - softness), edge = Math.max(.001, radius - inner)
  for (let j = 0; j < path.length; j++) {
    const a = path[j], b = path[Math.min(j + 1, path.length - 1)], dx = b.x - a.x, dy = b.y - a.y
    const length = Math.max(.0001, dx * dx + dy * dy)
    const x0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - radius) / sourceW * w))
    const x1 = Math.min(w - 1, Math.ceil((Math.max(a.x, b.x) + radius) / sourceW * w))
    const y0 = Math.max(0, Math.floor((Math.min(a.y, b.y) - radius) / sourceH * h))
    const y1 = Math.min(h - 1, Math.ceil((Math.max(a.y, b.y) + radius) / sourceH * h))
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = (x + .5) / w * sourceW - a.x, py = (y + .5) / h * sourceH - a.y
      const t = Math.min(1, Math.max(0, (px * dx + py * dy) / length)), d2 = (px - t * dx) ** 2 + (py - t * dy) ** 2
      const alpha = softness ? Math.min(1, Math.max(0, (radius - Math.sqrt(d2)) / edge)) : d2 <= radius * radius ? 1 : 0
      coverage[y * w + x] = Math.max(coverage[y * w + x], alpha)
    }
  }
  for (let i = 0; i < out.length; i++) if (coverage[i]) out[i] = Math.round(erase ? out[i] * (1 - coverage[i]) : out[i] + (255 - out[i]) * coverage[i])
  return out
}
