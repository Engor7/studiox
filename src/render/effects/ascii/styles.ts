/// Наборы символов от редких к плотным. Пробел — настоящий первый символ.
export const CLASSIC = ' .:-=+*#%@'
export const OUTLINES = '-/|\\'
export const hasOutlines = (style: number) => [0, 1, 2, 4].includes(Math.round(style))
export const isParticles = (style: number) => Math.round(style) === 11
export const REMOVED_FINISH = ['bloom', 'scanlines', 'curvature', 'chroma', 'vignetteDark', 'grain', 'flicker']
export const KINDS = ['ramp', 'blocks', 'braille', 'dots', 'dither', 'bricks', 'tiles', 'particles'] as const
export const STYLES: { label: string; kind: typeof KINDS[number]; ramp: string; aspect?: number }[] = [
  { label: 'Классика', kind: 'ramp', ramp: CLASSIC },
  { label: 'Подробный', kind: 'ramp', ramp: ' .\'`^",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$' },
  { label: 'Редкий', kind: 'ramp', ramp: ' .:+#' },
  { label: 'Двоичный', kind: 'ramp', ramp: ' 01' },
  { label: 'Свои символы', kind: 'ramp', ramp: CLASSIC },
  { label: 'Блоки', kind: 'blocks', ramp: '', aspect: 1 },
  { label: 'Брайль', kind: 'braille', ramp: '', aspect: 0.5 },
  { label: 'Точки', kind: 'dots', ramp: '', aspect: 1 },
  { label: 'Дизеринг', kind: 'dither', ramp: '', aspect: 1 },
  { label: 'Кирпичики', kind: 'bricks', ramp: '', aspect: 1 },
  { label: 'Плитки', kind: 'tiles', ramp: ' :;t%SX8#@', aspect: 0.69 },
  { label: 'Частицы', kind: 'particles', ramp: '', aspect: 1 },
]

export interface AsciiData { ramp: string; particleVersion: number }
export const initAscii = (): AsciiData => ({ ramp: CLASSIC, particleVersion: 2 })
/** Не режем суррогатные пары; предел ограничивает размер GPU-текстуры, пустой набор остаётся пробелом. */
export function reviveAscii(raw: unknown): AsciiData {
  const data = raw as Partial<AsciiData> | null, ramp = data?.ramp
  return { ramp: typeof ramp === 'string' ? Array.from(ramp.replace(/[\r\n\t]/g, ' ')).slice(0, 256).join('') || ' ' : CLASSIC, particleVersion: data?.particleVersion === 2 ? 2 : 1 }
}
