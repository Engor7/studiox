/// Цвет объекта: им рисуются ключи и метка объекта на клипе и в панели слева.
/// Палитра — 12 цветов OKLCH (L≈0.78, C≈0.16), порядок по золотому углу: соседние по порядку цвета сильно различаются.
import type { Clip } from './types'

export const OBJECT_COLORS = ['#ff898c', '#45d58e', '#c0a0ff', '#f5a41e', '#00d1ef', '#ff8aca', '#a0c84a', '#7fb5ff', '#ff9064', '#00d8b7', '#de96fd', '#dbb300']

/**
 * Первый цвет, которого нет у соседей по строке и который реже всего встречается в проекте.
 * Вся палитра уже у соседей — самый редкий среди них.
 */
export function pickColor(clips: Clip[], neighbors: Clip[]): string {
  const near = new Set(neighbors.map((c) => c.color))
  const used = new Map<string, number>()
  for (const c of clips) used.set(c.color, (used.get(c.color) ?? 0) + 1)
  let best: string | null = null
  let bestN = Infinity
  for (const col of OBJECT_COLORS) {
    if (near.has(col)) continue
    const n = used.get(col) ?? 0
    if (n < bestN) {
      best = col
      bestN = n
    }
  }
  if (best) return best
  for (const col of OBJECT_COLORS) {
    const n = neighbors.filter((c) => c.color === col).length
    if (n < bestN) {
      best = col
      bestN = n
    }
  }
  return best ?? OBJECT_COLORS[0]
}
