/// CRT: развёртка и RGB-люминофор с фильтрацией в мелком превью, выпуклый экран, ореол и бегущая полоса.
import { EDGE_GLSL } from './edgeGlsl'
import { HASH_GLSL } from './noiseGlsl'
import type { EffectDef } from './types'

const FRAGMENT = /* glsl */ `
${HASH_GLSL}
uniform sampler2D uInput, uGlow;
uniform vec4 uRect, uReal;
uniform float uPx, uAmount, uLineSize, uScan, uMask, uChroma, uCurve, uGlowK, uNoise, uRoll, uPhase;
uniform uint uStep, uSeed;
uniform int uTint;
${EDGE_GLSL}
// Среднее косинуса по площади пикселя: тонкие линии не превращаются в муар в уменьшенном превью
float stripe(float x) {
  float w = fwidth(x) * 3.14159265;
  float weight = w > 1e-4 ? sin(w) / w : 1.0;
  return cos(x * 6.2831853) * weight;
}
vec4 at(vec2 uv) { return edgeTexture(uInput, uv, uReal, 2); }
void main() {
  vec2 target = vec2(textureSize(uInput, 0));
  vec2 q = (vUv - uRect.xy) / uRect.zw;
  vec2 p = q * uRect.zw * target / uPx;
  vec2 c = q * 2.0 - 1.0;
  vec2 uv = uRect.xy + (0.5 + c * (1.0 + uCurve * 0.15 * dot(c, c)) * 0.5) * uRect.zw;
  vec4 base = texture(uInput, vUv), color = at(uv);
  if (uChroma > 0.0) {
    vec2 shift = vec2(uChroma * uPx / target.x, 0.0);
    vec4 r = at(uv + shift), b = at(uv - shift);
    color = vec4(r.r, color.g, b.b, max(color.a, max(r.a, b.a)));
  }
  color.rgb += texture(uGlow, uv).rgb * uGlowK * 0.35;
  vec3 rgb = color.a > 0.0 ? color.rgb / color.a : vec3(0.0);
  if (uTint > 0) {
    float y = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    rgb = y * (uTint == 1 ? vec3(0.25, 1.0, 0.42) : vec3(1.0, 0.65, 0.18));
  }
  rgb *= 1.0 - uScan * 0.5 * (1.0 - stripe(p.y / uLineSize));
  vec3 phosphor = vec3(stripe(p.x / uLineSize), stripe(p.x / uLineSize - 1.0 / 3.0), stripe(p.x / uLineSize - 2.0 / 3.0));
  rgb *= 1.0 - uMask * 0.5 * (1.0 - phosphor);
  // Полоса идёт в долях высоты, поэтому на 4K и после разреза остаётся на том же месте
  float band = max(0.0, 1.0 - abs(fract(q.y - uPhase) - 0.5) * 12.0);
  rgb *= 1.0 + uRoll * band * 0.3;
  float grain = hash01(pcg(uvec3(uvec2(ivec2(floor(p))), uStep + uSeed * 747796405u)).x) - 0.5;
  rgb = max(vec3(0.0), rgb + grain * uNoise * 0.25);
  vec4 result = vec4(rgb * color.a, color.a);
  o = mix(base, result, uAmount);
}`

const screen = { group: 'Экран', closed: true }
const movement = { group: 'Движение экрана', closed: true }

export const crt: EffectDef = {
  type: 'crt',
  name: 'CRT-экран',
  category: 'Стилизация',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
    { key: 'scan', label: 'Развёртка', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.35 },
    { key: 'lineSize', label: 'Шаг линий', type: 'number', min: 1, max: 40, step: 0.5, digits: 1, def: 4 },
    { key: 'mask', label: 'Люминофор RGB', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.25 },
    { key: 'chroma', label: 'Цветные края', type: 'number', min: 0, max: 50, step: 0.5, digits: 1, def: 1.5 },
    { key: 'curve', label: 'Выпуклость', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.15, ...screen },
    { key: 'glow', label: 'Ореол', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.25, ...screen },
    { key: 'tint', label: 'Цвет экрана', type: 'select', def: 0, options: ['Цветной', 'Зелёный', 'Янтарный'].map((label, value) => ({ value, label })), ...screen },
    { key: 'noise', label: 'Шум сигнала', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.08, ...movement },
    { key: 'roll', label: 'Бегущая полоса', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.15, ...movement },
    { key: 'speed', label: 'Скорость', type: 'number', min: 0, max: 5, step: 0.05, digits: 2, def: 0.2, rate: true, ...movement, when: (v) => v.roll > 0 || v.noise > 0 },
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...movement },
  ],
  presets: [
    { label: 'Телевизор', values: {} },
    { label: 'Аркадный автомат', values: { scan: 0.55, mask: 0.5, lineSize: 5, chroma: 2.5, glow: 0.5, curve: 0.3 } },
    { label: 'Компьютерный монитор', values: { scan: 0.2, mask: 0.35, lineSize: 3, chroma: 0.5, glow: 0.1, curve: 0.05, noise: 0.02, roll: 0 } },
    { label: 'Зелёный терминал', values: { tint: 1, scan: 0.45, mask: 0, chroma: 0, glow: 0.6, curve: 0.2 } },
    { label: 'Янтарный терминал', values: { tint: 2, scan: 0.4, mask: 0, chroma: 0, glow: 0.4, curve: 0.2 } },
  ],
  neutral: (v) => v.amount <= 0,
  animated: (v) => v.amount > 0 && v.speed > 0 && (v.noise > 0 || v.roll > 0),
  render(ctx, input, v) {
    if (v.amount <= 0) return input
    const phase = v.speedPhase ?? 0
    return ctx.pass(FRAGMENT, {
      uInput: input, uGlow: v.glow > 0 ? ctx.blur(input, 3 * ctx.pxPerUnit) : input,
      uRect: ctx.rect, uReal: ctx.real, uPx: ctx.pxPerUnit, uAmount: v.amount,
      uScan: v.scan, uMask: v.mask, uLineSize: Math.max(1, v.lineSize), uChroma: v.chroma,
      uCurve: v.curve, uGlowK: v.glow, uTint: Math.round(v.tint), uNoise: v.noise, uRoll: v.roll,
      uPhase: phase % 1, uStep: Math.floor(phase * 120 + 1e-6) >>> 0, uSeed: Math.floor(v.seed) >>> 0,
    })
  },
}
