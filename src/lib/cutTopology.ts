/// Удаляет только малые неуверенные островки и замкнутые дырки в исходной сетке SAM.
import type { PromptPoint } from './types'

export function cleanCutLogits<T extends ArrayBufferLike>(source: Float32Array<T>, size: number, points: PromptPoint[] = []) {
  const visited = new Uint8Array(source.length), queue = new Int32Array(source.length)
  const protectedPixels = [new Set<number>(), new Set<number>()]
  for (const p of points) protectedPixels[p.label ? 1 : 0].add(Math.min(size - 1, Math.max(0, Math.floor(p.y * size))) * size + Math.min(size - 1, Math.max(0, Math.floor(p.x * size))))
  const small: { pixels: number[]; inside: boolean; confidence: number; protected: boolean; border: boolean }[] = []
  let largest = 0
  for (let start = 0; start < source.length; start++) {
    if (visited[start]) continue
    const inside = source[start] >= 0
    let head = 0, tail = 1, confidence = 0, border = false, protectedPoint = false
    queue[0] = start; visited[start] = 1
    while (head < tail) {
      const i = queue[head++], x = i % size, y = Math.floor(i / size)
      confidence = Math.max(confidence, Math.abs(source[i]))
      border ||= x === 0 || y === 0 || x === size - 1 || y === size - 1
      protectedPoint ||= protectedPixels[inside ? 1 : 0].has(i)
      // Диагональные просветы и тонкие связанные детали остаются связанными.
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy, j = ny * size + nx
        if (nx < 0 || nx >= size || ny < 0 || ny >= size || visited[j] || (source[j] >= 0) !== inside) continue
        visited[j] = 1; queue[tail++] = j
      }
    }
    if (inside) largest = Math.max(largest, tail)
    if (tail <= Math.max(8, source.length * .05)) small.push({ pixels: [...queue.subarray(0, tail)], inside, confidence, protected: protectedPoint, border })
  }
  let out: Float32Array<T> | Float32Array<ArrayBuffer> = source
  for (const c of small) {
    // Дырку считаем мусором только если она микроскопическая относительно предмета
    // и её confidence ещё не насыщен (±6 — граница насыщения SAM в compose.ts).
    // Структурные отверстия маленьких предметов и уверенные просветы сохраняются.
    const certain = c.confidence >= (c.inside ? 3 : 6)
    if (c.protected || certain || !c.inside && (c.border || c.pixels.length > Math.min(8, largest * .01)) || c.inside && c.pixels.length > largest * .05) continue
    if (out === source) out = source.slice()
    for (const i of c.pixels) out[i] = c.inside ? -.1 : .1
  }
  return out
}
