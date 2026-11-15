/// Неуверенное уточнение SAM не должно заново вырезать уже выбранный объект.
import type { PromptPoint } from './types'

export function objectVariant(variants: { score: number; area: number; primary?: boolean }[]) {
  const primary = variants.findIndex(v => v.primary)
  if (primary >= 0) return primary
  let index = 0
  for (let i = 1; i < variants.length; i++) if (variants[i].score > variants[index].score) index = i
  const best = variants[index]?.score ?? 0
  // Две почти равные оценки — неоднозначность части и целого; предпочитаем целое.
  if (best >= .9) {
    for (let i = 0; i < variants.length; i++) if (variants[i].score >= best - .02 && variants[i].area > variants[index].area) index = i
    return index
  }
  let reliable = -1
  const threshold = Math.max(.25, (variants[index]?.score ?? 0) * .5)
  for (let i = 0; i < variants.length; i++) if (variants[i].score >= threshold && (reliable < 0 || variants[i].area >= variants[reliable].area)) reliable = i
  if (reliable >= 0) index = reliable
  return index
}

export function selectionPrior(pixels: Uint8Array, width: number, height: number) {
  const out = new Float32Array(65536)
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const a = Math.min(.999, Math.max(.001, pixels[Math.min(height - 1, Math.floor((y + .5) / 256 * height)) * width + Math.min(width - 1, Math.floor((x + .5) / 256 * width))] / 255))
    out[y * 256 + x] = Math.log(a / (1 - a))
  }
  return out
}

/** Постоянный размер контекста: опорный плюс последние плюс/минус, без накопления десятков точек. */
export function selectionContext(points: PromptPoint[], current: PromptPoint) {
  const anchor = points.find(p => p.label === 1)
  const positive = points.findLast(p => p.label === 1)
  const negative = points.findLast(p => p.label === 0)
  const context: PromptPoint[] = []
  for (const p of [anchor, positive, negative]) {
    if (p && Math.hypot(p.x - current.x, p.y - current.y) > .002 && !context.some(q => Math.hypot(q.x - p.x, q.y - p.y) < .002)) context.push(p)
  }
  return context
}

export function refineCutMask(base: Uint8Array, proposed: Uint8Array, w: number, h: number, point: PromptPoint, confidence = 0, limit = .019) {
  const out = base.slice(), changes = new Uint8Array(base.length), queue = new Int32Array(base.length)
  const px = point.x * w, py = point.y * h
  const distance = (i: number) => (i % w + .5 - px) ** 2 + (Math.floor(i / w) + .5 - py) ** 2
  let nearest = -1, nearestD = Infinity, area = 0, proposedArea = 0
  for (let i = 0; i < base.length; i++) {
    if (base[i] >= 128) area++
    if (proposed[i] >= 128) proposedArea++
    changes[i] = point.label ? +(base[i] < 128 && proposed[i] >= 128) : +(base[i] >= 128 && proposed[i] < 128)
    if (changes[i] && distance(i) < nearestD) { nearest = i; nearestD = distance(i) }
  }
  if (nearest < 0 || nearestD > (Math.max(w, h) / 256 * 4) ** 2) return out
  let head = 0, tail = 1
  queue[0] = nearest; changes[nearest] = 0
  while (head < tail) {
    const i = queue[head++], x = i % w, y = Math.floor(i / w)
    for (const j of [x ? i - 1 : -1, x + 1 < w ? i + 1 : -1, y ? i - w : -1, y + 1 < h ? i + w : -1]) {
      if (j >= 0 && changes[j]) { changes[j] = 0; queue[tail++] = j }
    }
  }
  if (limit === Infinity) {
    for (let i = 0; i < tail; i++) out[queue[i]] = proposed[queue[i]]
    return out
  }
  // Ограничиваем непроверенное изменение, чтобы единичный минус не стёр целый объект.
  // Точная большая правка остаётся кистью; новый объект выбирается обычным кликом.
  const growing = point.label === 1 && confidence >= .85 && proposedArea >= area * 3
  const budget = growing ? tail : Math.max(1, Math.floor(area * limit))
  const component = [...queue.subarray(0, tail)]
  if (tail > budget) component.sort((a, b) => distance(a) - distance(b))
  for (const i of component.slice(0, budget)) out[i] = proposed[i]
  return out
}
