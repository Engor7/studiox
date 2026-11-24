/// Перспектива колеса, грани куба и створки табло. Каждая строка вывода рисуется ровно один раз: между полосами нет швов.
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

/** Створка табло на петле в y = 0: верхняя падает к зрителю, нижняя опускается от горизонтали. */
export function flapSurface(y: number, height: number, angle: number, focal: number, top: boolean): SurfacePoint {
  const d = top ? height / 2 - y : y + height / 2, z = d * Math.sin(angle), scale = focal / Math.max(focal * 0.2, focal - z)
  return { y: (top ? -1 : 1) * d * Math.cos(angle) * scale, scale, shade: (top ? 0.42 : 0.6) + (top ? 0.58 : 0.4) * Math.cos(angle) }
}

const pool = new Map<string, OffscreenCanvas>()
let pixels = 0
/** Размер источника влияет на округление drawImage: после 4K нельзя брать тот же увеличенный холст для Full HD. */
export function scratch(i: number, w: number, h: number) {
  const width = 2 ** Math.ceil(Math.log2(w + 2)), height = 2 ** Math.ceil(Math.log2(h + 2))
  const key = `${i}|${width}|${height}`
  let canvas = pool.get(key)
  if (!canvas) {
    canvas = new OffscreenCanvas(width, height)
    pixels += width * height
  }
  pool.delete(key)
  pool.set(key, canvas)
  while (pool.size > 1 && (pixels > 16 * 1024 * 1024 || pool.size > 32)) {
    const first = pool.keys().next().value!, old = pool.get(first)!
    pool.delete(first)
    pixels -= old.width * old.height
  }
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.filter = 'none'
  // Чтение со сдвигом в полпикселя захватывает соседний столбец: старое содержимое за краем тоже стирается.
  ctx.clearRect(0, 0, w + 2, h + 2)
  return ctx
}

/** Источник — целая грань с текстом и его краской; свет умножает цвет и сохраняет альфу (чёрный поверх source-atop, без фильтров). */
export function projectSurface(ctx: Context, source: OffscreenCanvas, w: number, h: number, surface: (y: number) => SurfacePoint, alpha = 1) {
  const half = h / 2
  const rows = Array.from({ length: h + 1 }, (_, i) => surface(i - half))
  const top = Math.floor(rows[0].y), bottom = Math.ceil(rows[h].y)
  if (bottom <= top) return
  const wide = Math.ceil(w * Math.max(...rows.map(r => r.scale))) + 2, tall = bottom - top
  const out = scratch(9, wide, tall)
  out.fillStyle = '#000'
  let i = 0
  for (let y = top; y < bottom; y++) {
    const center = y + 0.5
    while (i < h - 1 && rows[i + 1].y < center) i++
    const a = rows[i], z = rows[i + 1], f = Math.max(0, Math.min(1, (center - a.y) / Math.max(1e-7, z.y - a.y)))
    const scale = a.scale + (z.scale - a.scale) * f, shade = a.shade + (z.shade - a.shade) * f
    const sy = i + f, sh = Math.min(h - sy, 1 / Math.max(0.05, z.y - a.y))
    out.globalAlpha = Math.max(0, Math.min(y + 1, rows[h].y) - Math.max(y, rows[0].y))
    out.drawImage(source, 0, Math.max(0, sy - sh / 2), w, Math.max(0.01, sh), wide / 2 - w * scale / 2, y - top, w * scale, 1)
    if (shade < 0.999) {
      out.globalCompositeOperation = 'source-atop'; out.globalAlpha = 1 - Math.max(0, shade)
      out.fillRect(0, y - top, wide, 1)
      out.globalCompositeOperation = 'source-over'
    }
  }
  ctx.save()
  ctx.globalAlpha *= alpha
  ctx.drawImage(out.canvas, 0, 0, wide, tall, -wide / 2, top, wide, tall)
  ctx.restore()
}
