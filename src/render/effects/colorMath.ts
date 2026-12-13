/// Общее для цветовых эффектов. Цепочка хранит цвет премультиплированным и в кодировке sRGB, правки считаются без премультипликации.
import type { Color } from '../../lib/types'

export const COLOR_GLSL = /* glsl */ `
vec3 toLin(vec3 c) {
  c = max(c, vec3(0.0));
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
vec3 toEnc(vec3 c) {
  c = max(c, vec3(0.0));
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float maxOf(vec3 c) { return max(c.r, max(c.g, c.b)); }
float minOf(vec3 c) { return min(c.r, min(c.g, c.b)); }
vec3 unpremul(vec4 p) { return p.a > 1e-5 ? p.rgb / p.a : vec3(0.0); }
`

export const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)

/** Цвет в линейном свете как есть, без альфы. */
export const linearRgb = (c: Color): [number, number, number] => [srgbToLinear(c[0]), srgbToLinear(c[1]), srgbToLinear(c[2])]

/** Цвет в линейном свете с яркостью 1. Чёрный — нейтральный: тонировать нечем. */
export function unitTint(c: Color): [number, number, number] {
  const r = srgbToLinear(c[0])
  const g = srgbToLinear(c[1])
  const b = srgbToLinear(c[2])
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return l < 1e-4 ? [1, 1, 1] : [r / l, g / l, b / l]
}
