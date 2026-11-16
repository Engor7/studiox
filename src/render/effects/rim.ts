/// Тонкие светлые линии по глубине силуэта, с мягким свечением и бегущим отблеском.
import type { EffectDef } from './types'

const LINES = /* glsl */ `
uniform sampler2D uInput, uDepth;
uniform vec4 uRect, uC1, uC2;
uniform vec2 uBox;
uniform float uPx, uWidth, uInset, uGap, uWidth2, uRun, uRunSize, uTurn;
uniform int uLines;

float line(float depth, float center, float width) {
  float aa = 0.75 / uPx;
  return 1.0 - smoothstep(width * 0.5 - aa, width * 0.5 + aa, abs(depth - center));
}
void main() {
  float alpha = texture(uInput, vUv).a;
  float depth = texture(uDepth, vUv).r / uPx;
  float mask = line(depth, uInset + uWidth * 0.5, uWidth);
  if (uLines == 2 && uWidth2 > 0.0) {
    mask = max(mask, line(depth, uInset + uWidth + uGap, uWidth * uWidth2));
  }
  vec2 p = ((vUv - uRect.xy) / uRect.zw - 0.5) * uBox;
  float angle = abs(p.x) + abs(p.y) > 1e-6 ? atan(p.y, p.x) : 0.0;
  float t = fract(angle / 6.2831853 + uTurn);
  vec4 color = mix(uC1, uC2, 0.5 - 0.5 * cos(6.2831853 * t));
  float run = 1.0 - smoothstep(0.0, uRunSize, min(t, 1.0 - t) * 2.0);
  float light = mix(1.0 - uRun * 0.7, 1.0 + uRun, run);
  float a = clamp(mask * light, 0.0, 1.0) * alpha * color.a;
  o = vec4(color.rgb * a, a);
}`

const COMPOSE = /* glsl */ `
uniform sampler2D uInput, uLines, uGlow;
uniform float uAmount, uGlowMix;
void main() {
  vec4 base = texture(uInput, vUv);
  vec3 rgb = base.a > 0.0 ? base.rgb / base.a : vec3(0.0);
  vec3 glow = clamp(texture(uGlow, vUv).rgb * uGlowMix * uAmount, 0.0, 1.0);
  vec3 light = clamp(texture(uLines, vUv).rgb * uAmount + glow, 0.0, 1.0);
  vec3 result = (rgb + (1.0 - rgb) * light) * base.a + glow * (1.0 - base.a);
  float alpha = max(base.a, max(result.r, max(result.g, result.b)));
  o = vec4(result, alpha);
}`

const second = { group: 'Вторая линия', closed: true }
const motion = { group: 'Движение', closed: true }

export const rim: EffectDef = {
  type: 'rim', name: 'Кромка', category: 'Свет',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 1 },
    { key: 'width', label: 'Толщина', type: 'number', min: 0, max: 60, step: 0.1, digits: 1, def: 2 },
    { key: 'inset', label: 'Отступ от края', type: 'number', min: 0, max: 300, step: 1, digits: 0, def: 6 },
    { key: 'c1', label: 'Цвет', type: 'color', def: [1, 1, 1, 1] },
    { key: 'c2', label: 'Второй цвет', type: 'color', def: [0.4, 0.75, 1, 1] },
    { key: 'glow', label: 'Свечение', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5 },
    { key: 'glowSize', label: 'Размер свечения', type: 'number', min: 0, max: 200, step: 1, digits: 0, def: 18, when: v => v.glow > 0 },
    { key: 'lines', label: 'Линий', type: 'select', def: 1, options: ['Одна', 'Две'].map((label, i) => ({ value: i + 1, label })), ...second },
    { key: 'gap', label: 'Расстояние', type: 'number', min: 0, max: 200, step: 1, digits: 0, def: 8, ...second },
    { key: 'width2', label: 'Толщина второй', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 0.5, ...second },
    { key: 'run', label: 'Бегущий свет', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.6, ...motion },
    { key: 'runSize', label: 'Длина участка', type: 'percent', min: 0.02, max: 1, step: 0.005, digits: 0, def: 0.3, ...motion },
    { key: 'speed', label: 'Оборотов в секунду', type: 'number', min: -3, max: 3, step: 0.01, digits: 2, def: 0.2, rate: true, ...motion },
    { key: 'angle', label: 'Начало', type: 'angle', step: 1, digits: 0, def: -45, ...motion },
  ],
  presets: [
    { label: 'Обычный', values: {} },
    { label: 'Стекло', values: { width: 1.5, inset: 3, glow: 0.2, run: 0.8 } },
    { label: 'Неон', values: { width: 4, glow: 1, glowSize: 40, c1: [1, 0.1, 0.8, 1], c2: [0.1, 0.85, 1, 1] } },
    { label: 'Двойная рамка', values: { lines: 2, width2: 1, glow: 0, run: 0 } },
    { label: 'Золото', values: { width: 3, c1: [1, 0.88, 0.5, 1], c2: [0.85, 0.42, 0.08, 1], run: 1, runSize: 0.15 } },
  ],
  neutral: v => v.amount <= 0 || v.width <= 0,
  animated: v => v.run > 0 && v.speed !== 0,
  // Даже без свечения полю глубины нужен прозрачный пиксель за краем слоя.
  pad: v => v.glow > 0 ? v.glowSize * 3 + 2 : 2,
  render(ctx, input, v) {
    if (v.amount <= 0 || v.width <= 0) return input
    const px = ctx.pxPerUnit
    const depth = ctx.depth(input, (v.inset + v.gap + v.width * 4) * px)
    const lines = ctx.pass(LINES, {
      uInput: input, uDepth: depth, uRect: ctx.rect, uPx: px,
      uBox: [ctx.rect[2] * input.width / px, ctx.rect[3] * input.height / px],
      uWidth: v.width, uInset: v.inset, uGap: v.gap, uWidth2: v.width2, uLines: Math.round(v.lines),
      uC1: [...v.c1], uC2: [...v.c2], uRun: v.run, uRunSize: v.runSize,
      uTurn: (v.angle / 360) % 1 - (v.run > 0 ? (v.speedPhase ?? 0) % 1 : 0),
    })
    const glow = v.glow > 0 ? ctx.blur(lines, v.glowSize * px) : lines
    return ctx.pass(COMPOSE, { uInput: input, uLines: lines, uGlow: glow, uAmount: v.amount, uGlowMix: v.glow })
  },
}
