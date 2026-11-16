/// Цветная внутренняя тень по глубине силуэта: мягкий спад от края и вращение палитры вокруг центра слоя.
import { HASH_GLSL } from './noiseGlsl'
import type { EffectDef } from './types'

const FRAGMENT = /* glsl */ `
${HASH_GLSL}
uniform sampler2D uInput, uDepth;
uniform vec4 uRect, uC1, uC2, uC3;
uniform vec2 uBox, uOffset;
uniform float uPx, uSize, uSoft, uAmount, uTurn, uGrain;
uniform int uColors, uMode;
uniform uint uSeed;

vec4 palette(float t) {
  if (uColors == 1) return uC1;
  float p = t * float(uColors);
  float f = smoothstep(0.0, 1.0, fract(p));
  if (uColors == 2) return p < 1.0 ? mix(uC1, uC2, f) : mix(uC2, uC1, f);
  if (p < 1.0) return mix(uC1, uC2, f);
  return p < 2.0 ? mix(uC2, uC3, f) : mix(uC3, uC1, f);
}
void main() {
  vec4 base = texture(uInput, vUv);
  vec3 rgb = base.a > 0.0 ? base.rgb / base.a : vec3(0.0);
  vec2 q = (vUv - uRect.xy) / uRect.zw;
  vec2 uv = vUv - uOffset;
  float depth = any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))
    ? 0.0 : texture(uDepth, uv).r / uPx;
  float m = pow(max(1.0 - smoothstep(uSize * (1.0 - uSoft) * 0.5, uSize, depth), 0.0), 1.5);
  ivec2 cell = ivec2(floor(q * uBox));
  float grain = (hash01(pcg(uvec3(uint(cell.x), uint(cell.y), uSeed)).x) - 0.5) * uGrain * 0.15;
  // Зерно затухает вместе с тенью, чтобы не засветить нетронутый центр фигуры.
  m = clamp(m + grain * m, 0.0, 1.0) * uAmount * base.a;
  vec2 d = q - 0.5;
  float a = abs(d.x) + abs(d.y) > 1e-6 ? atan(d.y, d.x) : 0.0;
  // Начало палитры: розовый слева, синий сверху, жёлтый справа.
  vec4 color = palette(fract(a / 6.2831853 + 0.6 + uTurn));
  // У самого центра угол неопределён: сводим цвета плавно, без стыка внутри букв.
  vec4 middle = uColors == 1 ? uC1 : uColors == 2 ? (uC1 + uC2) * 0.5 : (uC1 + uC2 + uC3) / 3.0;
  color = mix(middle, color, smoothstep(0.0, 0.12, length(d)));
  m *= color.a;
  vec3 result = uMode == 1 ? mix(rgb, rgb * color.rgb, m) : rgb + (1.0 - rgb) * color.rgb * m;
  o = vec4(result * base.a, base.a);
}`

const colors = { group: 'Цвета', closed: true }
const shape = { group: 'Форма', closed: true }

export const innerShadow: EffectDef = {
  type: 'innerShadow', name: 'Внутренняя тень', category: 'Стилизация',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.9 },
    { key: 'size', label: 'Размер', type: 'number', min: 0, max: 600, step: 1, digits: 0, def: 60 },
    { key: 'soft', label: 'Мягкость', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.8 },
    { key: 'c1', label: 'Цвет 1', type: 'color', def: [1, 0.3, 0.6, 1] },
    { key: 'c2', label: 'Цвет 2', type: 'color', def: [0.3, 0.5, 1, 1], when: v => v.colors >= 2 },
    { key: 'c3', label: 'Цвет 3', type: 'color', def: [1, 0.75, 0.2, 1], when: v => v.colors >= 3 },
    { key: 'colors', label: 'Цветов', type: 'select', def: 3, options: ['Один', 'Два', 'Три'].map((label, i) => ({ value: i + 1, label })) },
    { key: 'mode', label: 'Вид', type: 'select', def: 0, options: ['Свечение', 'Тень'].map((label, value) => ({ value, label })) },
    { key: 'angle', label: 'Поворот цветов', type: 'angle', step: 1, digits: 0, def: 0, ...colors },
    { key: 'spin', label: 'Вращение', type: 'number', min: -2, max: 2, step: 0.01, digits: 2, unit: 'об/с', def: 0.05, rate: true, ...colors },
    { key: 'offX', label: 'Сдвиг X', type: 'number', min: -300, max: 300, step: 1, digits: 0, def: 0, ...shape },
    { key: 'offY', label: 'Сдвиг Y', type: 'number', min: -300, max: 300, step: 1, digits: 0, def: 0, ...shape },
    { key: 'grain', label: 'Зерно', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.1, ...shape },
    { key: 'seed', label: 'Зерно: номер', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...shape },
  ],
  presets: [
    { label: 'Обычный', values: {} },
    { label: 'Неон', values: { colors: 2, c1: [0.1, 0.85, 1, 1], c2: [1, 0.1, 0.8, 1], size: 90 } },
    { label: 'Закат', values: { c1: [1, 0.4, 0.08, 1], c2: [1, 0.2, 0.5, 1], c3: [0.45, 0.2, 1, 1], size: 140, soft: 1 } },
    { label: 'Глубокая тень', values: { mode: 1, colors: 1, c1: [0, 0, 0, 1], size: 40, offX: 8, offY: 8 } },
    { label: 'Перламутр', values: { c1: [1, 0.75, 0.88, 1], c2: [0.7, 0.85, 1, 1], c3: [1, 0.92, 0.7, 1], amount: 0.6, spin: 0.1 } },
  ],
  neutral: v => v.amount <= 0 || v.size <= 0,
  animated: v => v.spin !== 0,
  // Полю глубины нужен прозрачный пиксель за настоящим краем слоя.
  pad: v => v.amount > 0 && v.size > 0 ? 2 : 0,
  overscan: (v, px) => v.amount > 0 && v.size > 0 ? (v.size + Math.max(Math.abs(v.offX), Math.abs(v.offY))) * px + 2 : 0,
  render(ctx, input, v) {
    if (v.amount <= 0 || v.size <= 0) return input
    const px = ctx.pxPerUnit
    const depth = ctx.depth(input, v.size * px)
    // На узких штрихах сырая глубина имеет гребень посередине: мягкая тень не должна выглядеть фаской.
    const softDepth = v.soft > 0 ? ctx.blur(depth, v.size * px * v.soft * 0.25) : depth
    return ctx.pass(FRAGMENT, {
      uInput: input, uDepth: softDepth, uRect: ctx.rect,
      uBox: [ctx.rect[2] * input.width / px, ctx.rect[3] * input.height / px],
      uPx: px, uSize: v.size, uSoft: v.soft, uAmount: v.amount,
      uOffset: [v.offX * px / input.width, v.offY * px / input.height],
      uC1: [...v.c1], uC2: [...v.c2], uC3: [...v.c3], uColors: Math.round(v.colors), uMode: Math.round(v.mode),
      uTurn: ((v.angle / 360) % 1 + (v.spinPhase ?? 0) % 1) % 1,
      uGrain: v.grain, uSeed: Math.floor(v.seed) >>> 0,
    })
  },
}
