/// Полотно на ветру: аналитические волны и складки искажают картинку, их наклон задаёт мягкий матовый свет.
import { HASH_GLSL } from './noiseGlsl'
import type { EffectDef } from './types'

const TAU = Math.PI * 2
const FRAGMENT = /* glsl */ `
${HASH_GLSL}
uniform sampler2D uInput;
uniform vec4 uRect, uPhase;
uniform vec2 uBox, uFlow;
uniform vec3 uLight;
uniform float uPx, uAmount, uWind, uDrape, uSize, uShade, uSheen, uWeave, uEdge;
uniform int uPins;
uniform uint uSeed;
const float TAU = 6.28318530718;

float cellRand(ivec2 c) {
  return hash01(pcg(uvec3(uint(c.x), uint(c.y), uSeed)).x);
}
// Значение шума и его аналитический градиент нужны, чтобы свет следовал изгибу складки.
vec3 noiseSlope(vec2 p) {
  ivec2 i = ivec2(floor(p));
  vec2 f = fract(p), s = f * f * (3.0 - 2.0 * f), ds = 6.0 * f * (1.0 - f);
  float a = cellRand(i), b = cellRand(i + ivec2(1, 0));
  float c = cellRand(i + ivec2(0, 1)), d = cellRand(i + ivec2(1, 1));
  return vec3(mix(mix(a, b, s.x), mix(c, d, s.x), s.y),
    mix(b - a, d - c, s.y) * ds.x, mix(c - a, d - b, s.x) * ds.y);
}
vec3 ramp(float t, vec2 gradient) {
  float s = clamp(t, 0.0, 1.0);
  return vec3(s * s * (3.0 - 2.0 * s), gradient * (6.0 * s * (1.0 - s)));
}
vec3 envelope(vec2 q) {
  if (uPins == 1) return ramp(q.y / 0.6, vec2(0.0, 1.0 / (0.6 * uBox.y)));
  if (uPins == 3) return ramp(q.x / 0.6, vec2(1.0 / (0.6 * uBox.x), 0.0));
  if (uPins == 2) {
    vec2 right = q - vec2(1.0, 0.0);
    float a = length(q), b = length(right);
    vec2 gradient = (q * b / max(a, 1e-6) + right * a / max(b, 1e-6)) / uBox;
    return ramp(a * b / 0.6, gradient / 0.6);
  }
  return vec3(1.0, 0.0, 0.0);
}
vec3 wave(vec2 p, float angle, float size, float amplitude, float phase, uint index) {
  vec2 dir = mat2(cos(angle), sin(angle), -sin(angle), cos(angle)) * uFlow;
  vec2 frequency = dir * TAU / size;
  float offset = TAU * hash01(pcg(uvec3(index, uSeed, 97u)).x);
  float t = dot(p, frequency) - phase + offset;
  return amplitude * vec3(sin(t), cos(t) * frequency);
}
vec4 readSource(vec2 p) {
  vec2 uv = uRect.xy + p / uBox * uRect.zw;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return vec4(0.0);
  return texture(uInput, uv);
}
void main() {
  vec2 q = (vUv - uRect.xy) / uRect.zw, p = q * uBox;
  vec3 env = envelope(q);
  vec3 waves = wave(p, 0.0, uSize, 1.0, uPhase.x, 0u)
    + wave(p, 0.610865238, uSize * 0.6, 0.5, uPhase.y, 1u)
    + wave(p, -0.872664626, uSize * 1.7, 0.35, uPhase.z, 2u)
    + wave(p, 1.396263402, uSize * 0.37, 0.25, uPhase.w, 3u);
  vec2 g = uWind * (waves.yz * env.x + waves.x * env.yz);
  vec3 noise = noiseSlope(p / (uSize * 3.0));
  float fold = p.x * TAU / (uSize * 0.8) + 2.0 * noise.x;
  vec2 foldGradient = vec2(TAU / (uSize * 0.8), 0.0) + 2.0 * noise.yz / (uSize * 3.0);
  vec3 hang = env;
  if (uPins == 1) {
    float weight = 1.0 - 0.5 * clamp(q.y, 0.0, 1.0);
    float dy = q.y > 0.0 && q.y < 1.0 ? -0.5 / uBox.y : 0.0;
    hang = vec3(env.x * weight, env.yz * weight + env.x * vec2(0.0, dy));
  }
  g += uDrape * (cos(fold) * foldGradient * hang.x + sin(fold) * hang.yz);
  g *= uSize * 0.04;
  // Ограничение наклона удерживает край в заявленном запасе даже при максимальном ветре.
  vec2 shift = g / max(1.0, length(g)) * uAmount;
  vec4 base = readSource(p + shift * uSize * 0.12);
  vec4 edge = readSource(p + shift * uSize * (0.12 + uEdge * 0.05));
  vec4 color = base.a > 0.0 ? base : edge;
  vec3 rgb = color.a > 0.0 ? color.rgb / color.a : vec3(0.0);
  vec3 normal = normalize(vec3(-g * uAmount * 2.0, 1.0));
  float diffuse = max(dot(normal, uLight), 0.0);
  float strength = uAmount * env.x;
  rgb *= mix(1.0, 0.55 + 0.6 * diffuse, uShade * strength);
  rgb += uSheen * strength * 0.25 * pow(diffuse, 6.0);
  if (1.5 * uPx >= 1.0) rgb *= 1.0 + uWeave * strength * 0.04 * sin(p.x * TAU / 3.0) * sin(p.y * TAU / 3.0);
  o = vec4(max(rgb, vec3(0.0)) * edge.a, edge.a);
}`

const wind = { group: 'Ветер', closed: true }
const light = { group: 'Свет', closed: true }

export const cloth: EffectDef = {
  type: 'cloth', name: 'Ткань', category: 'Стилизация',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
    { key: 'wind', label: 'Ветер', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 0.5 },
    { key: 'speed', label: 'Скорость', type: 'number', min: 0, max: 5, step: 0.05, digits: 2, def: 1, rate: true },
    { key: 'drape', label: 'Складки', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5 },
    { key: 'foldSize', label: 'Размер складок', type: 'number', min: 20, max: 2000, step: 1, digits: 0, def: 260 },
    { key: 'pins', label: 'Крепление', type: 'select', def: 0, options: ['Нет', 'Сверху', 'Углы', 'Слева'].map((label, value) => ({ value, label })) },
    { key: 'angle', label: 'Направление ветра', type: 'angle', step: 1, digits: 0, def: 20, ...wind },
    { key: 'shade', label: 'Тени на складках', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.6, ...light },
    { key: 'sheen', label: 'Отсвет', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.2, ...light },
    { key: 'lightAngle', label: 'Откуда свет', type: 'angle', step: 1, digits: 0, def: -50, ...light },
    { key: 'weave', label: 'Фактура', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.2, ...light },
    { key: 'edge', label: 'Неровный край', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5, ...light },
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...light },
  ],
  presets: [
    { label: 'Обычный', values: {} },
    { label: 'Флаг', values: { pins: 3, wind: 1.2, speed: 1.6, angle: 0 } },
    { label: 'Штора', values: { pins: 1, drape: 1, wind: 0.15, foldSize: 160 } },
    { label: 'Шёлк', values: { sheen: 0.6, foldSize: 420, weave: 0, speed: 0.6 } },
    { label: 'Холст', values: { weave: 1, wind: 0.1, drape: 0.15 } },
    { label: 'Лёгкая рябь', values: { amount: 0.3 } },
  ],
  pad: v => v.amount * v.foldSize * 0.2 + 2,
  neutral: v => v.amount <= 0,
  animated: v => v.wind > 0 && v.speed > 0,
  render(ctx, input, v) {
    if (v.amount <= 0) return input
    const angle = v.angle * Math.PI / 180, lightAngle = v.lightAngle * Math.PI / 180
    const box = [ctx.rect[2] * input.width / ctx.pxPerUnit, ctx.rect[3] * input.height / ctx.pxPerUnit]
    return ctx.pass(FRAGMENT, {
      uInput: input, uRect: ctx.rect, uBox: box, uPx: ctx.pxPerUnit,
      uAmount: v.amount, uWind: v.wind, uDrape: v.drape, uSize: v.foldSize,
      uFlow: [Math.cos(angle), Math.sin(angle)],
      uPhase: [1, 1.6, 0.7, 2.3].map(rate => ((v.speedPhase ?? 0) * rate) % TAU),
      uLight: [Math.cos(lightAngle) * Math.SQRT1_2, Math.sin(lightAngle) * Math.SQRT1_2, Math.SQRT1_2],
      uPins: Math.round(v.pins), uSeed: Math.floor(v.seed) >>> 0,
      uShade: v.shade, uSheen: v.sheen, uWeave: v.weave, uEdge: v.edge,
    })
  },
}
