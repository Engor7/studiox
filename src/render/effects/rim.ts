/// Бегущие блики огибают силуэт снаружи или осветляют готовую обводку, плавно затухая вдали от света.
import type { EffectDef, FxValues } from './types'

const LIGHT = /* glsl */ `
uniform sampler2D uInput, uField;
uniform vec4 uRect, uC1, uC2;
uniform vec2 uBox;
uniform float uSize, uTurn, uSecondTurn, uSecond, uWidth, uPx;
uniform int uCount, uPlacement;

float beam(float t) {
  float d = abs(fract(t + 0.5) - 0.5);
  return 1.0 - smoothstep(0.0, uSize * 0.5, d);
}
void main() {
  float alpha = texture(uInput, vUv).a;
  float edge;
  if (uPlacement == 1) {
    float depth = texture(uField, vUv).r / uPx;
    float aa = 0.75 / uPx;
    edge = alpha * (1.0 - smoothstep(uWidth - aa, uWidth + aa, depth));
  } else edge = max(0.0, texture(uField, vUv).a - alpha);
  vec2 p = ((vUv - uRect.xy) / uRect.zw - 0.5) * uBox;
  float angle = abs(p.x) + abs(p.y) > 1e-6 ? atan(p.y, p.x) : 0.0;
  float t = angle / 6.2831853 - uTurn;
  vec3 light = uC1.rgb * uC1.a * beam(t);
  if (uCount == 2) light += uC2.rgb * uC2.a * uSecond * beam(t - uSecondTurn);
  vec3 rgb = clamp(light, 0.0, 1.0) * edge;
  o = vec4(rgb, max(rgb.r, max(rgb.g, rgb.b)));
}`

const COMPOSE = /* glsl */ `
uniform sampler2D uInput, uLight, uGlow;
uniform float uAmount, uGlowMix;
uniform int uPlacement;
void main() {
  vec4 base = texture(uInput, vUv);
  vec3 rim = texture(uLight, vUv).rgb * uAmount;
  vec3 glow = texture(uGlow, vUv).rgb * uGlowMix * uAmount;
  vec3 rgb;
  if (uPlacement == 1) rgb = base.rgb + (vec3(base.a) - base.rgb) * clamp(rim, 0.0, 1.0);
  else rgb = base.rgb + rim;
  rgb = clamp(rgb + glow * (1.0 - base.a), 0.0, 1.0);
  o = vec4(rgb, max(base.a, max(rgb.r, max(rgb.g, rgb.b))));
}`

const second = { group: 'Второй блик', closed: true, when: (v: FxValues) => v.lines === 2 }
const glow = { group: 'Свечение', closed: true }
const motion = { group: 'Движение', closed: true }

export const rim: EffectDef = {
  type: 'rim', name: 'Кромка', category: 'Свет',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 1 },
    { key: 'placement', label: 'Расположение', type: 'select', def: 0, options: ['Снаружи', 'Поверх обводки'].map((label, value) => ({ value, label })) },
    { key: 'width', label: 'Толщина', type: 'number', min: 0, max: 60, step: 0.1, digits: 1, def: 2 },
    { key: 'runSize', label: 'Длина блика', type: 'percent', min: 0.02, max: 1, step: 0.005, digits: 0, def: 0.4 },
    { key: 'c1', label: 'Цвет', type: 'color', def: [1, 1, 1, 1] },
    { key: 'lines', label: 'Бликов', type: 'select', def: 2, options: ['Один', 'Два'].map((label, i) => ({ value: i + 1, label })) },
    { key: 'c2', label: 'Цвет', type: 'color', def: [0.4, 0.75, 1, 1], ...second },
    { key: 'strength2', label: 'Яркость', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 0.85, ...second },
    { key: 'angle2', label: 'Сдвиг по краю', type: 'angle', step: 1, digits: 0, def: 180, ...second },
    { key: 'glow', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5, ...glow },
    { key: 'glowSize', label: 'Размер', type: 'number', min: 0, max: 200, step: 1, digits: 0, def: 18, ...glow, when: v => v.glow > 0 },
    { key: 'speed', label: 'Оборотов в секунду', type: 'number', min: -3, max: 3, step: 0.01, digits: 2, def: 0.2, rate: true, ...motion },
    { key: 'angle', label: 'Начало', type: 'angle', step: 1, digits: 0, def: -135, ...motion },
  ],
  presets: [
    { label: 'Обычный', values: {} },
    { label: 'Стекло', values: { lines: 1, width: 1.5, runSize: 0.45, glow: 0.2 } },
    { label: 'Неон', values: { width: 3, glow: 1, glowSize: 26, c1: [1, 0.1, 0.8, 1], c2: [0.1, 0.85, 1, 1] } },
    { label: 'С двух углов', values: { width: 1.5, runSize: 0.28, strength2: 1, speed: 0, glow: 0.3 } },
    { label: 'Золото', values: { width: 2.5, c1: [1, 0.88, 0.5, 1], c2: [0.85, 0.42, 0.08, 1], runSize: 0.28 } },
  ],
  neutral: v => v.amount <= 0 || v.width <= 0,
  animated: v => v.speed !== 0,
  pad: v => (v.placement === 1 ? 0 : v.width) + (v.glow > 0 ? v.glowSize * 3 : 0) + 2,
  render(ctx, input, v) {
    if (v.amount <= 0 || v.width <= 0) return input
    const px = ctx.pxPerUnit
    const placement = Math.round(v.placement)
    const field = placement === 1 ? ctx.depth(input, (v.width + 2) * px) : ctx.grow(input, v.width * px)
    const light = ctx.pass(LIGHT, {
      uInput: input, uField: field, uRect: ctx.rect, uPlacement: placement, uWidth: v.width, uPx: px,
      uBox: [ctx.rect[2] * input.width / px, ctx.rect[3] * input.height / px],
      uC1: [...v.c1], uC2: [...v.c2], uCount: Math.round(v.lines), uSize: v.runSize,
      uSecond: v.strength2, uSecondTurn: (v.angle2 / 360) % 1,
      uTurn: (v.angle / 360) % 1 + (v.speedPhase ?? 0) % 1,
    })
    const blurred = v.glow > 0 ? ctx.blur(light, v.glowSize * px) : light
    return ctx.pass(COMPOSE, { uInput: input, uLight: light, uGlow: blurred, uAmount: v.amount, uGlowMix: v.glow, uPlacement: placement })
  },
}
