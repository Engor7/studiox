/// Полный набор значений: пресет не наследует случайные правки предыдущего вида.
import type { Value } from '../../../lib/types'
import { PARAMS } from './params'
import { rgb } from './palettes'
import { initAscii, type AsciiData } from './styles'

export interface AsciiPreset {
  id: string
  label: string
  values: Record<string, Value>
  data: AsciiData
}

const color = (hex: string): Value => [...rgb(hex), 1]
const base: Record<string, Value> = { ...Object.fromEntries(PARAMS.map(p => [p.key, p.def])), colorMode: 0 }
const preset = (id: string, label: string, values: Record<string, Value> = {}, ramp?: string): AsciiPreset => ({
  id, label, values: { ...base, ...values }, data: { ...initAscii(), ...(ramp === undefined ? {} : { ramp }) },
})

export const ASCII_PRESETS: AsciiPreset[] = [
  preset('classic', 'Классика', { colorMode: 2, palette: 0, edges: 1 }),
  preset('mono', 'Моно'),
  preset('console', 'Консоль', { colorMode: 2, palette: 1, bgMode: 1 }),
  preset('amber', 'Янтарь', { style: 1, colorMode: 2, palette: 2, bgMode: 1, cols: 150 }),
  preset('rain', 'Цифровой дождь', { style: 3, colorMode: 2, palette: 1, bgMode: 1, mFlicker: 0.7, contrast: 25, mFlickerRate: 6 }),
  preset('newspaper', 'Газета', { style: 1, mono: color('14141A'), bgMode: 2, contrast: 20, cols: 150 }),
  preset('braille', 'Брайль', { style: 6, colorMode: 2, palette: 3, cols: 110 }),
  preset('halftone', 'Полутон', { style: 7, bgMode: 1, contrast: 20, cols: 90 }),
  preset('true-color', 'Истинный цвет', { style: 1, colorMode: 1, boost: 0.35, edges: 1, cols: 150 }),
  preset('bricks', 'Кирпичики', { style: 9, colorMode: 1, boost: 0.45, contrast: 12, cols: 64 }),
  preset('tiles', 'Плитки', { style: 10, colorMode: 1, boost: 0.3, bgMode: 3, bgColor: color('FAFAF9'), cutoff: 0.1, contrast: 14, tileInk: 1, cols: 110 }),
  preset('gray-tiles', 'Серые плитки', { style: 10, colorMode: 2, palette: 6, bgMode: 3, bgColor: color('FAFAF9'), contrast: 12, cutoff: 0.12, tileInk: 1, cols: 110 }),
  preset('particles', 'Частицы', { style: 11, colorMode: 1, bgMode: 1 }),
  preset('gradient', 'Символы на градиенте', { overlay: 1, style: 4, mono: color('FFFFFF'), glyphOp: 0.55, glyphFade: 0.7, scatter: 0.6, cols: 125, spacing: 0.62, cutoff: 0.1 }, ' .xXSO0#@'),
  preset('binary-gradient', 'Двоичный на градиенте', { overlay: 1, style: 4, mono: color('FFFFFF'), glyphOp: 0.72, glyphFade: 0.65, scatter: 0.3, cols: 165, spacing: 0.68, cutoff: 0.08 }, ' .o0018'),
  preset('dither-gradient', 'Дизеринг на градиенте', { overlay: 1, style: 8, mono: color('FFFFFF'), glyphOp: 0.45, glyphFade: 0.4, blend: 2, cols: 240, cutoff: 0, contrast: 10 }),
  preset('halftone-gradient', 'Полутон на градиенте', { overlay: 1, style: 7, mono: color('000000'), glyphOp: 0.45, blend: 4, invert: 1, cols: 110, cutoff: 0.04 }),
  preset('light', 'Лёгкий налёт', { overlay: 1, style: 2, mono: color('FFFFFF'), glyphOp: 0.25, glyphFade: 0.8, cols: 180, cutoff: 0.2 }),
  preset('edges', 'По краям', { colorMode: 1, vignette: 1, vSize: 0.9, vSoft: 0.4 }),
  // A4b: количество относится только к потоку. Подмешиваем его к исходнику для лёгкого применения.
  preset('scatter', 'Рассыпание', { style: 11, colorMode: 1, bgMode: 4, pSplash: 0.8, pBehavior: 4, overlay: 1, glyphOp: 0.45, mix: 0.35 }),
]
