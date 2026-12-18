/// Зернистый градиент. Форма задаёт положение на шкале цвета, зерно рассеивает границы полос.
import { bgPass, hex } from './bgCommon'
import { chaosParams, colors, FLOW_GLSL, flowAnimated, flowCanvas, flowParams, flowUniforms, fraction, paletteGlsl, paletteParams, paletteUniforms, scale, speed, strength } from './flowCommon'
import type { EffectDef } from './types'

const shapes = ['Волна', 'Точки', 'Плитки Трюше', 'Углы', 'Круги', 'Капли', 'Сфера']
const FRAGMENT = /* glsl */ `
${FLOW_GLSL}
${paletteGlsl(7)}
uniform int uShape;
uniform float uSoftness, uIntensity, uNoise;

float tile(vec2 p) {
  vec2 f = fract(p);
  if (cellRand(ivec2(floor(p)), 43u) < 0.5) f.x = 1.0 - f.x;
  return abs(min(length(f), length(1.0 - f)) - 0.5);
}
float drop(vec2 p, vec2 center, float r) {
  vec2 d = p - center;
  return r * r / (dot(d, d) + 0.003);
}
float field(vec2 p, float t) {
  if (uShape == 0) {
    return 0.63 + p.y + 0.15 * cos(5.8 * p.x - t) + 0.10 * sin(3.2 * p.x + 0.7 * t);
  }
  if (uShape == 1) {
    vec2 id = floor(p / 1.45 + vec2(1.0, 0.5));
    vec2 center = (id - vec2(0.5, 0.0)) * 1.45;
    center += vec2(0.10, 0.19) * sin(t * vec2(0.7, 1.1) + id.x * 2.6 + id.y);
    return 1.08 - 2.5 * length(p - center);
  }
  if (uShape == 2) {
    float d = tile(p / 0.79 + vec2(1.0));
    return 0.76 - 4.8 * d + 0.11 * sin(4.0 * p.x + 3.0 * p.y - t);
  }
  if (uShape == 3) {
    // Световые пятна остаются в противоположных углах и у вертикального кадра.
    vec2 aspect = uBox / min(uBox.x, uBox.y);
    vec2 c = vec2(0.44, -0.48) * aspect + 0.09 * vec2(sin(t), cos(0.8 * t));
    vec2 axes = mix(vec2(1.0), aspect, 0.32);
    float a = length((p - c) / axes);
    float b = length((p + c) / axes);
    return 1.26 - 1.78 * min(a, b) + 0.08 * cos(4.0 * p.x + 0.6 * t);
  }
  if (uShape == 4) return 0.34 + 0.61 * cos(6.7 * length(p) - 0.6 * t);
  if (uShape == 5) {
    float s = drop(p, vec2(0.32 * cos(0.6 * t), 0.24 * sin(0.8 * t)), 0.17)
            + drop(p, vec2(-0.4 * cos(0.7 * t), 0.23 * cos(0.5 * t)), 0.10)
            + drop(p, vec2(0.24 * sin(t), -0.3 * cos(0.6 * t)), 0.15);
    return smoothstep(0.92, 1.04, s) * (0.34 + 0.37 * smoothstep(1.0, 2.0, s) + 0.25 * smoothstep(3.0, 9.0, s));
  }
  float z = sqrt(max(0.0, 0.25 - dot(p, p)));
  return 0.45 - dot(p, vec2(sin(t * 0.6), cos(t * 0.6))) + 0.3 * z;
}

void main() {
  vec2 p = flowPoint();
  vec2 warp = sin(5.0 * p.yx + uTime * vec2(-0.7, 0.6)) + 0.45 * cos(8.0 * p + uTime);
  float bend = uShape == 4 || uShape == 1 ? 0.012 : 0.075;
  vec2 offset = flowChaos(p) * (uShape == 1 || uShape == 2 ? 0.85 : 0.48);
  float level = field(p + offset + warp * uIntensity * bend, uTime) * pulse();
  vec2 q = bgQ();
  float grain = bgGrain(q);
  float scatter = cellRand(ivec2(floor(q * uBox * uPx)), 31u) - 0.5;
  float aa = min(0.5, fwidth(level) * float(uCount) * 0.5 + 0.001);
  level += (grain + scatter) * (0.21 * uIntensity * smoothstep(0.0, 0.25, uNoise) + 0.065 * uNoise);
  vec4 c = ramp(level, max(aa, sqrt(uSoftness) * 0.5));
  // Редкие контрастные зёрна видны и на однотонных участках.
  c.rgb = mix(c.rgb, vec3(step(0.0, grain)), uNoise * pow(abs(grain) * 2.0, 10.0));
  if (uShape == 6) {
    float r = length(p), edge = max(fwidth(r), 0.0001);
    c = mix(c, uPalette[0], smoothstep(0.5 - edge, 0.5 + edge, r));
  }
  bgOut(texture(uInput, vUv), c.rgb, c.a);
}`

export const bgGrainGradient: EffectDef = {
  type: 'bgGrainGradient',
  name: 'Зернистый градиент',
  category: 'Фон',
  params: [
    strength,
    { key: 'shape', label: 'Форма', type: 'select', def: 3, options: shapes.map((label, value) => ({ label, value })) },
    speed, scale, fraction('softness', 'Мягкость', 0.5), fraction('intensity', 'Искажение', 0.5), fraction('noise', 'Зерно', 0.25),
    ...chaosParams,
    ...paletteParams(4, '#7300ff', '#eba8ff', '#00bfff', '#2a00ff', '#ff56ab', '#ffc774', '#fff7de'),
    ...flowParams,
  ],
  presets: [
    { id: 'default', label: 'Углы', values: {} },
    { id: 'wave', label: 'Волна', values: { shape: 0, count: 3, back: hex('#000a0f'), ...colors('#c6750c', '#beae60', '#d7cbc6'), softness: 0.7, intensity: 0.15, noise: 0.5 } },
    { id: 'dots', label: 'Точки', values: { shape: 1, scale: 0.6, back: hex('#0a0000'), ...colors('#700000', '#0080ff', '#f2ebca', '#33cc33'), softness: 1, intensity: 1, noise: 0.7 } },
    { id: 'truchet', label: 'Трюше', values: { shape: 2, count: 3, back: hex('#0a0000'), ...colors('#702200', '#eaba7b', '#38b422'), softness: 0, intensity: 0.2, noise: 1 } },
    { id: 'ripple', label: 'Круги', values: { shape: 4, count: 3, scale: 0.5, back: hex('#140a00'), ...colors('#702d00', '#88ddae', '#2d0b1e'), noise: 0.5 } },
    { id: 'blob', label: 'Капли', values: { shape: 5, count: 3, scale: 1.3, back: hex('#0e0d16'), ...colors('#3e6274', '#a49c74', '#568b50'), softness: 0, intensity: 0.15, noise: 0.5 } },
    { id: 'sphere', label: 'Сфера', values: { shape: 6, scale: 0.85, intensity: 0.15, noise: 0.45, softness: 1 } },
  ],
  canvas: flowCanvas,
  neutral: v => v.amount <= 0,
  animated: flowAnimated,
  render(ctx, input, v) {
    if (v.amount <= 0) return input
    return bgPass(ctx, input, v, FRAGMENT, {
      ...flowUniforms(v), ...paletteUniforms(v, 7), uShape: Math.round(v.shape), uSoftness: v.softness, uIntensity: v.intensity, uNoise: v.noise,
    })
  },
}
