/// Пары для обычного текста и общего вида субтитров. Размеры заданы в долях кегля заголовка.
import { hexToColor } from './props'
import type { TextClip, Value } from './types'

function pair(id: string, name: string, fontFamily: string, fontWeight: number, family: string, weight: number, italic: boolean, color: string, size: number, overlap: number, gap: number, ink = '#ffffff') {
  return {
    id, name,
    fields: { fontFamily, fontWeight, italic: false, accent: { fontFamily: family, fontWeight: weight, italic } },
    values: { textColor: hexToColor(ink), accentColor: hexToColor(color), accentSize: size, accentOverlap: overlap, accentGap: gap, strokeWidth: 0, letterSpacing: 0, lineHeight: 1 },
  }
}

export const TITLE_PAIRS = [
  pair('diary', 'Дневник', 'Onest', 900, 'Caveat', 700, false, '#ffdc63', 0.94, 0.235, 0.043),
  pair('cover', 'Обложка', 'Unbounded', 800, 'Playfair Display', 600, true, '#ffd2bd', 0.64, 0.165, 0.036),
  pair('coast', 'Побережье', 'Oswald', 700, 'Pacifico', 400, false, '#9effeb', 0.62, 0.20, 0.04),
  pair('film', 'Кинопроба', 'Prata', 400, 'Marck Script', 400, false, '#ffffff', 0.84, 0.19, 0.03, '#ffb28b'),
  pair('sport', 'Спринт', 'Alumni Sans', 900, 'Montserrat', 900, true, '#d6ff41', 0.48, 0.105, 0.03),
  pair('vinyl', 'Винил', 'Dela Gothic One', 400, 'Lobster', 400, false, '#ff7188', 0.70, 0.19, 0.04, '#fff0d6'),
]

export type TitlePair = typeof TITLE_PAIRS[number]

export function pairPatch(c: TextClip, pair: TitlePair): Partial<TextClip> {
  const props = { ...c.props }
  for (const [path, v] of Object.entries<Value>(pair.values)) if (!props[path]?.keys.length) props[path] = { ...props[path], v, keys: [] }
  return { ...pair.fields, uppercase: true, props, fillPaint: { on: true, mode: 'solid', stops: [] } }
}

/** Перенос пользователя важнее автоматического отделения последнего слова. */
export function pairLines(text: string) {
  const lines = text.trim().split('\n')
  if (lines.length === 1) return lines[0].replace(/\s+(\S+)$/, '\n$1').split('\n')
  return lines
}
