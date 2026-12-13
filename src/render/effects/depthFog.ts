/// «Туман по глубине»: дымка густеет вдаль по карте глубины видео или фото. Смесь в линейном свете, альфа слоя прежняя.
/// Клубы — плавный шум, который несёт ветер и который сам клубится (накопленные фазы, без состояния); «У земли» прижимает
/// туман к низу кадра; «Свечение» — светлое в кадре рассеивается в тумане ореолом.
import { COLOR_GLSL, linearRgb } from './colorMath'
import { HASH_GLSL } from './noiseGlsl'
import type { Color } from '../../lib/types'
import type { EffectDef } from './types'

/** Плавный шум в 3D (третья ось — время клубов) и сумма октав. После HASH_GLSL. */
export const CLOUD_GLSL = /* glsl */ `
float cHash(ivec3 c, uint seed) { return hash01(pcg(uvec3(uint(c.x), uint(c.y), uint(c.z) * 747796405u + seed)).x); }
float cValue(vec3 x, uint seed) {
  ivec3 i = ivec3(floor(x));
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  float a = mix(mix(cHash(i, seed), cHash(i + ivec3(1, 0, 0), seed), f.x), mix(cHash(i + ivec3(0, 1, 0), seed), cHash(i + ivec3(1, 1, 0), seed), f.x), f.y);
  float b = mix(mix(cHash(i + ivec3(0, 0, 1), seed), cHash(i + ivec3(1, 0, 1), seed), f.x), mix(cHash(i + ivec3(0, 1, 1), seed), cHash(i + ivec3(1, 1, 1), seed), f.x), f.y);
  return mix(a, b, f.z);
}
float clouds(vec2 p, float t, uint seed) {
  float s = 0.0, w = 0.5, n = 0.0;
  for (int k = 0; k < 4; k++) {
    s += cValue(vec3(p, t), seed + uint(k) * 101u) * w;
    n += w;
    p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3;
    t *= 1.35;
    w *= 0.5;
  }
  return s / n;
}`

const FRAGMENT = /* glsl */ `
${HASH_GLSL}
${COLOR_GLSL}
${CLOUD_GLSL}
uniform sampler2D uInput, uDepth, uGlow;
uniform vec4 uRect;
uniform vec3 uColor;
uniform float uAlpha, uAmount, uStart, uEnd, uGround, uClouds, uScale, uSwirl, uGlowAmount, uCurve;
uniform vec2 uWind, uAspect;
uniform uint uSeed;
void main() {
  vec4 c = texture(uInput, vUv);
  if (c.a <= 0.0) { o = c; return; }
  vec2 q = (vUv - uRect.xy) / uRect.zw;
  float d = texture(uDepth, vUv).r;
  float f = smoothstep(uStart, max(uEnd, uStart + 1e-3), d);
  f = pow(f, uCurve);
  f *= 1.0 - uGround * (1.0 - smoothstep(0.0, 1.0, clamp(q.y, 0.0, 1.0)));
  if (uClouds > 0.0) {
    float n = clouds(q * uAspect * uScale + uWind, uSwirl, uSeed);
    f *= mix(1.0, smoothstep(0.15, 0.85, n) * 1.6, uClouds);
  }
  f = clamp(f * uAmount * uAlpha, 0.0, 1.0);
  vec3 lin = toLin(c.rgb / c.a);
  if (uGlowAmount > 0.0) lin += toLin(unpremul(texture(uGlow, vUv))) * uGlowAmount * f * 1.5;
  lin = mix(lin, uColor, f);
  o = vec4(toEnc(lin) * c.a, c.a);
}`

/** Светлое в кадре для ореола в тумане: только то, что ярче середины. */
const BRIGHT = /* glsl */ `
${COLOR_GLSL}
uniform sampler2D uInput;
void main() {
  vec4 c = texture(uInput, vUv);
  vec3 lin = toLin(unpremul(c));
  float k = smoothstep(0.35, 1.0, lum(lin));
  o = vec4(toEnc(lin * k) * c.a, c.a);
}`

const clouds = { group: 'Клубы', closed: true }
const more = { group: 'Ещё', closed: true }

export const depthFog: EffectDef = {
  type: 'depthFog', name: 'Туман по глубине', category: 'Карта глубины',
  depthMap: true,
  params: [
    { key: 'amount', label: 'Плотность', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.7 },
    { key: 'color', label: 'Цвет', type: 'color', def: [0.8, 0.84, 0.9, 1] },
    { key: 'start', label: 'Начало', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.35 },
    { key: 'end', label: 'Полный туман', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
    { key: 'ground', label: 'У земли', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0 },
    { key: 'clouds', label: 'Клубы', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...clouds },
    { key: 'scale', label: 'Размер клубов', type: 'percent', min: 0.1, max: 3, step: 0.01, digits: 0, def: 1, ...clouds, when: (v) => v.clouds > 0 },
    { key: 'wind', label: 'Ветер', type: 'number', min: -2, max: 2, step: 0.01, digits: 2, unit: '/с', def: 0.05, rate: true, ...clouds, when: (v) => v.clouds > 0 },
    { key: 'windAngle', label: 'Куда ветер', type: 'angle', step: 1, digits: 0, def: 0, ...clouds, when: (v) => v.clouds > 0 },
    { key: 'swirl', label: 'Клубится', type: 'number', min: 0, max: 3, step: 0.01, digits: 2, unit: '/с', def: 0.15, rate: true, ...clouds, when: (v) => v.clouds > 0 },
    { key: 'glow', label: 'Свечение', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...more },
    { key: 'curve', label: 'Нарастание', type: 'percent', min: 0.25, max: 4, step: 0.01, digits: 0, def: 1, ...more },
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...more },
  ],
  presets: [
    { label: 'Дымка', values: { amount: 0.7, color: [0.8, 0.84, 0.9, 1], start: 0.35, end: 1 } },
    { label: 'Утренний туман', values: { amount: 0.85, color: [0.92, 0.93, 0.95, 1], start: 0.2, end: 0.9, ground: 0.6, clouds: 0.5, glow: 0.4 } },
    { label: 'Закатная', values: { amount: 0.75, color: [1, 0.72, 0.5, 1], start: 0.3, end: 1, glow: 0.6 } },
    { label: 'Ночная', values: { amount: 0.8, color: [0.08, 0.12, 0.22, 1], start: 0.25, end: 0.95, curve: 0.7 } },
    { label: 'Дым', values: { amount: 0.8, color: [0.55, 0.55, 0.58, 1], start: 0.15, end: 0.85, clouds: 0.8, scale: 1.4, swirl: 0.3, wind: 0.08 } },
  ],
  animated: (v) => v.clouds > 0 && (v.wind !== 0 || v.swirl > 0),
  neutral: (v) => v.amount <= 0,
  render(ctx, input, v) {
    if (!ctx.depthMap) return input
    const color = v.color as unknown as Color
    const w = ctx.rect[2] * input.width, h = ctx.rect[3] * input.height, m = Math.max(w, h, 1)
    const a = (v.windAngle * Math.PI) / 180
    const glow = v.glow > 0 ? ctx.blur(ctx.pass(BRIGHT, { uInput: input }), Math.max(w, h) * 0.035) : input
    return ctx.pass(FRAGMENT, {
      uInput: input, uDepth: ctx.depthMap(), uGlow: glow, uRect: ctx.rect,
      uColor: linearRgb(color), uAlpha: color[3] ?? 1, uAmount: v.amount, uStart: v.start, uEnd: v.end, uGround: v.ground,
      uClouds: v.clouds, uScale: 3 * v.scale, uSwirl: v.swirlPhase ?? 0, uGlowAmount: v.glow, uCurve: v.curve,
      uWind: [Math.cos(a) * -(v.windPhase ?? 0) * 3 * v.scale, Math.sin(a) * -(v.windPhase ?? 0) * 3 * v.scale], uAspect: [w / m, h / m],
      uSeed: Math.floor(v.seed) >>> 0,
    })
  },
}
