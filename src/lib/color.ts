/// Цвета интерфейса: sRGB 0–1, оттенок в градусах, насыщенность и яркость/светлота 0–1.
import type { Color } from './types'

export type ColorSpace = [number, number, number]
export type ColorFormat = 'HEX' | 'RGB' | 'HSL'
export const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
const hue = (h: number) => ((h % 360) + 360) % 360

export function rgbToHsv(c: Color): ColorSpace {
  const [r, g, b] = c, hi = Math.max(r, g, b), lo = Math.min(r, g, b), d = hi - lo
  const h = !d ? 0 : hi === r ? (g - b) / d : hi === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [hue(h * 60), hi ? d / hi : 0, hi]
}

export function hsvToRgb([h, s, v]: ColorSpace, alpha = 1): Color {
  const part = (n: number) => { const k = (n + hue(h) / 60) % 6; return v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1))) }
  return [part(5), part(3), part(1), alpha]
}

export function rgbToHsl(c: Color): ColorSpace {
  const [h, s, v] = rgbToHsv(c), l = v * (1 - s / 2)
  return [h, l === 0 || l === 1 ? 0 : (v - l) / Math.min(l, 1 - l), l]
}

export function hslToRgb([h, s, l]: ColorSpace, alpha = 1): Color {
  const v = l + s * Math.min(l, 1 - l)
  return hsvToRgb([h, v ? 2 * (1 - l / v) : 0, v], alpha)
}

export function formatColor(c: Color, format: ColorFormat = 'HEX', alpha = false) {
  if (format === 'HEX') return `#${c.slice(0, alpha ? 4 : 3).map(v => Math.round(clamp01(v) * 255).toString(16).padStart(2, '0')).join('').toUpperCase()}`
  if (format === 'RGB') return `rgb(${c.slice(0, 3).map(v => Math.round(clamp01(v) * 255)).join(', ')})`
  const [h, s, l] = rgbToHsl(c)
  return `hsl(${+h.toFixed(2)}, ${+(s * 100).toFixed(2)}%, ${+(l * 100).toFixed(2)}%)`
}

/** components сохраняет собственную альфу других выделенных слоёв, если её не вводили явно. */
export function parseColor(raw: string, alpha = 1): { color: Color; components: number[] } | null {
  const text = raw.trim()
  const hex = text.match(/^#?([\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i)
  if (hex) {
    const s = hex[1].length === 3 ? [...hex[1]].map(x => x + x).join('') : hex[1]
    const values = s.match(/../g)!.map(x => parseInt(x, 16) / 255)
    return { color: [values[0], values[1], values[2], values[3] ?? alpha], components: values.length === 4 ? [0, 1, 2, 3] : [0, 1, 2] }
  }
  const fn = text.match(/^(rgb|hsl)\(\s*([^()]*)\s*\)$/i)
  if (!fn) return null
  const parts = fn[2].trim().split(/\s*,\s*|\s+/)
  if (parts.length !== 3 || parts.some(x => !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)%?$/.test(x))) return null
  const values = parts.map(parseFloat)
  if (fn[1].toLowerCase() === 'rgb') {
    if (parts.some((x, i) => values[i] < 0 || values[i] > (x.endsWith('%') ? 100 : 255))) return null
    return { color: [...values.map((v, i) => v / (parts[i].endsWith('%') ? 100 : 255)), alpha] as Color, components: [0, 1, 2] }
  }
  if (parts[0].endsWith('%') || !parts[1].endsWith('%') || !parts[2].endsWith('%') || values[0] < 0 || values[0] > 360 || values.slice(1).some(v => v < 0 || v > 100)) return null
  return { color: hslToRgb([values[0], values[1] / 100, values[2] / 100], alpha), components: [0, 1, 2] }
}
