/// Наборы символов от редких к плотным. Пробел — настоящий первый символ.
export const CLASSIC = ' .:-=+*#%@'
export const STYLES = [
  { label: 'Классика', ramp: CLASSIC },
  { label: 'Подробный', ramp: ' .\'`^",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$' },
  { label: 'Редкий', ramp: ' .:+#' },
  { label: 'Двоичный', ramp: ' 01' },
  { label: 'Свои символы', ramp: CLASSIC },
]

export interface AsciiData { ramp: string }
export const initAscii = (): AsciiData => ({ ramp: CLASSIC })
/** Не режем суррогатные пары; предел ограничивает размер GPU-текстуры, пустой набор остаётся пробелом. */
export function reviveAscii(raw: unknown): AsciiData {
  const ramp = (raw as Partial<AsciiData> | null)?.ramp
  return { ramp: typeof ramp === 'string' ? Array.from(ramp.replace(/[\r\n\t]/g, ' ')).slice(0, 256).join('') || ' ' : CLASSIC }
}
