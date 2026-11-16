/// Пиксельный экран: средний цвет клетки, пять фигур, вытянутые пиксели и ограниченная палитра с упорядоченным дизерингом.
/// Сетка в единицах слоя. Таблица считает цвет вместе с покрытием, чтобы прозрачные края не чернели.
import { MOTION_GLSL, MOTION_PARAMS, motionAnimated, motionOffset, motionUniforms } from './motion'
import { HASH_GLSL } from './noiseGlsl'
import { REVEAL_GLSL, revealOn, revealUniforms } from './reveal'
import type { EffectDef } from './types'

const AVERAGE = /* glsl */ `
uniform sampler2D uLevel;
uniform vec2 uOrigin, uStep;
void main() {
  vec2 a = uOrigin + floor(gl_FragCoord.xy) * uStep, b = a + uStep;
  ivec2 n = textureSize(uLevel, 0);
  ivec2 i0 = max(ivec2(floor(a)), ivec2(0)), i1 = min(ivec2(ceil(b)), n);
  vec4 sum = vec4(0.0);
  for (int y = i0.y; y < i1.y; y++) {
    float wy = min(b.y, float(y + 1)) - max(a.y, float(y));
    for (int x = i0.x; x < i1.x; x++) {
      float wx = min(b.x, float(x + 1)) - max(a.x, float(x));
      sum += texelFetch(uLevel, ivec2(x, y), 0) * (wx * wy);
    }
  }
  o = sum / (uStep.x * uStep.y);
}`

const fragment = (reveal: boolean) => /* glsl */ `
${HASH_GLSL}
uniform sampler2D uInput, uCells;
uniform vec4 uRect;
uniform vec2 uCell;
uniform ivec2 uLi0;
uniform float uPx, uAmount, uGap, uDither;
uniform int uShape, uPalette;
${MOTION_GLSL}
${reveal ? REVEAL_GLSL : ''}
// Матрица Байера 4×4: центрированный порог, средняя ошибка квантования не уводит яркость
float bayer(ivec2 cell) {
  ivec2 p = cell & 3;
  int lo = ((p.x & 1) ^ (p.y & 1)) * 2 + (p.y & 1);
  int hi = (((p.x >> 1) & 1) ^ ((p.y >> 1) & 1)) * 2 + ((p.y >> 1) & 1);
  return (float(lo * 4 + hi) + 0.5) / 16.0 - 0.5;
}
float shape(vec2 p, float side) {
  vec2 q = abs(p);
  if (uShape == 1) return length(p) - side;
  if (uShape == 2) return (q.x + q.y - side) * 0.70710678;
  if (uShape == 3) {
    q = abs(vec2(p.x + p.y, p.y - p.x) * 0.70710678);
  }
  if (uShape >= 3) return min(max(q.x - side, q.y - side * 0.28), max(q.x - side * 0.28, q.y - side));
  return max(q.x, q.y) - side;
}
void main() {
  vec2 target = vec2(textureSize(uInput, 0));
  vec2 p = (vUv - uRect.xy - uRect.zw * 0.5) * target / uPx;
  vec2 g = p / uCell + 0.5 - uMF;
  ivec2 local = ivec2(floor(g)), cell = local - uMI;
  ivec2 at = local - uLi0, n = textureSize(uCells, 0);
  vec4 base = texture(uInput, vUv);
  vec4 avg = all(greaterThanEqual(at, ivec2(0))) && all(lessThan(at, n)) ? texelFetch(uCells, at, 0) : vec4(0.0);
  vec3 rgb = avg.a > 0.0 ? avg.rgb / avg.a : vec3(0.0);
  if (uPalette > 0) {
    float d = bayer(cell) * uDither;
    if (uPalette == 1) rgb = vec3(step(0.5, dot(rgb, vec3(0.2126, 0.7152, 0.0722)) + d));
    else {
      vec3 levels = uPalette == 2 ? vec3(1.0, 3.0, 1.0) : vec3(7.0, 7.0, 3.0);
      rgb = clamp(floor(rgb * levels + 0.5 + d) / levels, 0.0, 1.0);
    }
  }
  rgb *= 1.0 - uMFlicker * 0.6 * cellFlicker(cell, 173u);
  float side = 0.5 * (1.0 - uGap);
  ${reveal ? `
  vec2 q = (vec2(local) + uMF) * uCell * uPx / (uRect.zw * target) + 0.5;
  float order = revealOrder(q, rvHash(cell, 53u));
  float show = smoothstep(0.0, 1.0, revealLocal(uRvIn, order));
  side *= show;
  ` : ''}
  float dist = shape(fract(g) - 0.5, side);
  float aa = max(fwidth(dist), 1e-6);
  float cov = side > 0.0 ? clamp(0.5 - dist / aa, 0.0, 1.0) : 0.0;
  if (uShape == 0 && side >= 0.5) cov = 1.0;
  vec4 tiles = vec4(rgb * avg.a, avg.a) * cov;
  vec4 result = mix(base, tiles, uAmount);
  ${reveal ? `
  float take = smoothstep(0.0, 1.0, revealLocal(uRvOut, order));
  // Снятая часть тоже подчиняется появлению: даже при Снятии 100% Появление 0% оставляет пустоту
  if (uRvKeep) {
    result = take >= 1.0 ? base : mix(result, base, take);
    result = show <= 0.0 ? base : mix(base, result, show);
  } else {
    vec4 source = base * show;
    result = take >= 1.0 ? source : mix(mix(source, tiles, uAmount), source, take);
  }
  ` : ''}
  o = result;
}`

export const pixelate: EffectDef = {
  type: 'pixelate',
  name: 'Пиксельный экран',
  category: 'Стилизация',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
    { key: 'size', label: 'Размер пикселя', type: 'number', min: 1, max: 500, step: 1, digits: 1, def: 16 },
    { key: 'shape', label: 'Форма', type: 'select', def: 0, options: ['Квадраты', 'Круги', 'Ромбы', 'Крестики', 'Плюсы'].map((label, value) => ({ value, label })) },
    { key: 'aspect', label: 'Пропорции', type: 'select', def: 0, options: ['Квадратные', 'Горизонтальные', 'Вертикальные'].map((label, value) => ({ value, label })) },
    { key: 'gap', label: 'Зазор', type: 'percent', min: 0, max: 0.9, step: 0.005, digits: 0, def: 0 },
    { key: 'palette', label: 'Палитра', type: 'select', def: 0, options: ['Исходная', 'Чёрно-белая · 1 бит', '16 цветов · 4 бита', '256 цветов · 8 бит'].map((label, value) => ({ value, label })) },
    { key: 'dither', label: 'Дизеринг', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.8, when: (v) => v.palette > 0 },
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, group: 'Движение', closed: true },
    ...MOTION_PARAMS,
  ],
  presets: [
    { label: 'Крупные пиксели', values: {} },
    { label: 'Точки', values: { size: 10, shape: 1, gap: 0.12 } },
    { label: 'Ромбы', values: { size: 16, shape: 2, gap: 0.05 } },
    { label: 'Крестики', values: { size: 14, shape: 3, gap: 0.08 } },
    { label: 'Плюсы', values: { size: 14, shape: 4, gap: 0.08 } },
    { label: 'Ретро · 16 цветов', values: { size: 8, palette: 2, dither: 1 } },
    { label: 'Чёрно-белая печать', values: { size: 5, palette: 1, dither: 1 } },
    { label: 'Полосы', values: { size: 6, aspect: 1, gap: 0.12, palette: 3 } },
  ],
  neutral: (v) => v.amount <= 0,
  pad: (v) => v.amount > 0 ? v.size * (Math.round(v.aspect) ? 4 : 1) + 2 : 0,
  animated: (v) => v.amount > 0 && motionAnimated(v),
  ownReveal: (v) => v.amount > 0,
  render(ctx, input, v) {
    if (v.amount <= 0) return input
    const px = ctx.pxPerUnit, W = input.width, H = input.height, r = ctx.rect
    const aspect = Math.round(v.aspect)
    const cell = [Math.max(1 / px, v.size * (aspect === 1 ? 4 : 1)), Math.max(1 / px, v.size * (aspect === 2 ? 4 : 1))]
    const step = cell.map((x) => x * px)
    const offset = motionOffset(v), move = offset.map((x, i) => x / cell[i])
    const whole = move.map(Math.floor), frac = move.map((x, i) => x - whole[i])
    const origin = [(r[0] + r[2] / 2) * W, (r[1] + r[3] / 2) * H]
    const li0 = origin.map((x, i) => Math.floor(-x / step[i] + 0.5 - frac[i]))
    const cols = Math.min(8192, Math.ceil(W / step[0]) + 2), rows = Math.min(8192, Math.ceil(H / step[1]) + 2)
    const min = Math.min(...step)
    const level = ctx.boxDown(input, Math.ceil(W * 4 / min), Math.ceil(H * 4 / min))
    let n = 0
    while (Math.ceil(W / 2 ** n) !== level.width || Math.ceil(H / 2 ** n) !== level.height) n++
    const k = 2 ** -n
    const cells = ctx.passTo(AVERAGE, {
      uLevel: level, uOrigin: origin.map((x, i) => (x + (li0[i] - 0.5 + frac[i]) * step[i]) * k), uStep: step.map((x) => x * k),
    }, cols, rows)
    return ctx.pass(fragment(revealOn(v)), {
      uInput: input, uCells: cells, uRect: r, uPx: px, uCell: cell, uLi0: li0,
      uAmount: v.amount, uGap: v.gap, uShape: Math.round(v.shape), uPalette: Math.round(v.palette), uDither: v.dither,
      ...motionUniforms(v, [move[0], move[1]]),
      ...(revealOn(v) ? revealUniforms(ctx, v, input) : {}),
    })
  },
}
