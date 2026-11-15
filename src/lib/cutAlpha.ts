/// Альфа интерактивной сегментации: плотные области и сглаживание только нулевого контура.
/** Уверенность SAM — не прозрачность предмета. Ширина перехода — один пиксель сетки результата. */
export function cutAlpha(logits: Float32Array, size: number, width: number, height: number) {
  const out = new Uint8Array(width * height)
  const left = new Int32Array(width), right = new Int32Array(width), weight = new Float32Array(width)
  for (let x = 0; x < width; x++) {
    const sx = Math.max(0, Math.min(size - 1, (x + .5) / width * size - .5))
    left[x] = Math.floor(sx); right[x] = Math.min(size - 1, left[x] + 1); weight[x] = sx - left[x]
  }
  for (let y = 0; y < height; y++) {
    const sy = Math.max(0, Math.min(size - 1, (y + .5) / height * size - .5)), y0 = Math.floor(sy), y1 = Math.min(size - 1, y0 + 1), fy = sy - y0
    for (let x = 0; x < width; x++) {
      const x0 = left[x], x1 = right[x], fx = weight[x]
      const a = logits[y0 * size + x0], b = logits[y0 * size + x1], c = logits[y1 * size + x0], d = logits[y1 * size + x1]
      if (a > 0 && b > 0 && c > 0 && d > 0) { out[y * width + x] = 255; continue }
      if (a < 0 && b < 0 && c < 0 && d < 0) continue
      const value = (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy
      const dx = ((b - a) * (1 - fy) + (d - c) * fy) * size / width
      const dy = ((c - a) * (1 - fx) + (d - b) * fx) * size / height
      const coverage = .5 + value / Math.max(1e-6, Math.sqrt(dx * dx + dy * dy))
      out[y * width + x] = Math.round(255 * Math.max(0, Math.min(1, coverage)))
    }
  }
  // AA относится к границе выбранных пикселей. Изолированное субпиксельное колебание
  // logits не должно давать дымку внутри плотной области или вдали от объекта.
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, value = out[i]
    if (value === 0 || value === 255) continue
    const inside = value >= 128
    let boundary = false
    for (let dy = -1; dy <= 1 && !boundary; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy
      if (nx >= 0 && nx < width && ny >= 0 && ny < height && (out[ny * width + nx] >= 128) !== inside) { boundary = true; break }
    }
    if (!boundary) out[i] = inside ? 255 : 0
  }
  return out
}

/** Вероятности корректора уже в сетке кадра. Прозрачность остаётся только у контура. */
export function denseCutMask(confidence: Uint8Array, width: number, height: number) {
  const out = new Uint8Array(confidence.length)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, value = confidence[i]
    const left = confidence[y * width + Math.max(0, x - 1)], right = confidence[y * width + Math.min(width - 1, x + 1)]
    const up = confidence[Math.max(0, y - 1) * width + x], down = confidence[Math.min(height - 1, y + 1) * width + x]
    const inside = value >= 128
    if ((left >= 128) === inside && (right >= 128) === inside && (up >= 128) === inside && (down >= 128) === inside) { out[i] = inside ? 255 : 0; continue }
    const dx = (right - left) / 2, dy = (down - up) / 2
    out[i] = Math.round(255 * Math.max(0, Math.min(1, .5 + (value - 127.5) / Math.max(1, Math.sqrt(dx * dx + dy * dy)))))
  }
  return out
}

/** Поправка обновляет и AA в одном пикселе вокруг неё; иначе остаётся старый полупрозрачный контур. */
export function correctedCutAlpha(native: Uint8Array, previous: Uint8Array, accepted: Uint8Array, width: number, height: number, add: boolean) {
  const out = denseCutMask(accepted, width, height), dirty = new Uint8Array(accepted.length)
  for (let i = 0; i < accepted.length; i++) {
    if (accepted[i] === previous[i]) continue
    const x = i % width, y = Math.floor(i / width)
    for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
      for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) dirty[ny * width + nx] = 1
    }
  }
  for (let i = 0; i < out.length; i++) {
    // Вне поправки и её AA намеренная мягкая кисть остаётся до байта.
    out[i] = !dirty[i] ? native[i] : add ? Math.max(native[i], out[i]) : Math.min(native[i], out[i])
  }
  return out
}
