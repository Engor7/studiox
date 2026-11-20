/// Перспектива колеса и грани куба. Каждая строка вывода рисуется ровно один раз: между полосами нет швов.
type Context = OffscreenCanvasRenderingContext2D
export interface SurfacePoint { y: number; scale: number; shade: number }

export function cubeSurface(y: number, height: number, angle: number, perspective: number): SurfacePoint {
  const r = height / 2, a = angle, z = r * (1 - Math.cos(a)) + y * Math.sin(a)
  const scale = height * (3.5 - perspective * 2.8) / (height * (3.5 - perspective * 2.8) + z)
  return { y: (r * Math.sin(a) + y * Math.cos(a)) * scale, scale, shade: 0.28 + 0.72 * Math.max(0, Math.cos(a)) ** 2 }
}

export function wheelSurface(y: number, height: number, offset: number, depth: number, neighbors = 1): SurfacePoint {
  const step = (0.48 + depth * 0.3) / (neighbors === 2 ? 1.6 : 1), r = height / step, a = offset * step + y / r
  const f = r * (2.8 - depth * 1.5), scale = f / (f + r * (1 - Math.cos(a)))
  return { y: r * Math.sin(a) * scale, scale, shade: 0.18 + 0.82 * Math.max(0, Math.cos(a)) ** 4 }
}

/** Источник — целая грань с текстом и его краской; свет умножает цвет и сохраняет альфу. */
export function projectSurface(ctx: Context, source: OffscreenCanvas, surface: (y: number) => SurfacePoint, alpha = 1) {
  const w = source.width, h = source.height, half = h / 2
  const rows = Array.from({ length: h + 1 }, (_, i) => surface(i - half))
  const top = Math.floor(rows[0].y), bottom = Math.ceil(rows[h].y)
  if (bottom <= top) return
  let i = 0
  ctx.save()
  const opacity = ctx.globalAlpha * alpha
  for (let y = top; y < bottom; y++) {
    const center = y + 0.5
    while (i < h - 1 && rows[i + 1].y < center) i++
    const a = rows[i], z = rows[i + 1], f = Math.max(0, Math.min(1, (center - a.y) / Math.max(1e-7, z.y - a.y)))
    const scale = a.scale + (z.scale - a.scale) * f, shade = a.shade + (z.shade - a.shade) * f
    const sy = i + f, sh = Math.min(h - sy, 1 / Math.max(0.05, z.y - a.y))
    ctx.globalAlpha = opacity * Math.max(0, Math.min(y + 1, rows[h].y) - Math.max(y, rows[0].y))
    ctx.filter = shade >= 0.999 ? 'none' : `brightness(${shade})`
    ctx.drawImage(source, 0, Math.max(0, sy - sh / 2), w, Math.max(0.01, sh), -w * scale / 2, y, w * scale, 1)
  }
  ctx.restore()
}
