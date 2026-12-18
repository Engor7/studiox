/// Северное сияние. Несколько складчатых световых завес на разной высоте, со звёздами за ними.
import { bgPass, hex } from './bgCommon'
import { chaosParams, colors, FLOW_GLSL, flowAnimated, flowCanvas, flowParams, flowUniforms, fraction, scale, speed, strength } from './flowCommon'
import type { EffectDef } from './types'

const FRAGMENT = /* glsl */ `
${FLOW_GLSL}
uniform vec4 uSky, uBase, uTip;
uniform float uHeight, uThreads, uStars, uBrightness;

float stars(vec2 p) {
  vec2 q = p * 32.0;
  ivec2 cell = ivec2(floor(q));
  vec2 d = fract(q) - 0.5 - 0.33 * randomOffset(cell, 283u);
  float k = cellRand(cell, 191u);
  float r = 0.016 + 0.032 * k * k;
  float area = r * r + 0.14 * dot(fwidth(q), fwidth(q));
  return step(1.0 - 0.5 * uStars, k) * exp(-dot(d, d) / area) * r * r / area;
}
vec3 curtain(vec2 p, float layer) {
  float t = uTime, phase = layer * 4.3;
  float x = p.x * (1.0 + 0.21 * layer) + phase - p.y * 0.12;
  float bend = 4.1 * x + 0.4 * t + 0.69 * sin(x * 5.3 - 0.3 * t + phase);
  float fold = x + 0.105 * sin(bend * 1.7 + 0.4 * t) + 0.04 * sin(13.0 * x - 0.6 * t);
  float edge = 0.21 - 0.17 * layer + 0.13 * sin(bend) + 0.045 * sin(12.0 * fold + 0.5 * t);
  float ray = fold * 26.0 + 1.8 * sin(0.7 * t + 4.0 * x);
  float streak = vnoiseP(vec2(ray, layer), 47u, 0) - 0.5;
  float fine = vnoiseP(vec2(ray * 3.8, layer), 83u, 0) - 0.5;
  // Если нить уже пикселя, усредняем её до среднего свечения завесы.
  float lines = streak * (1.0 - smoothstep(0.35, 1.0, fwidth(ray)))
              + 0.7 * fine * (1.0 - smoothstep(0.1, 0.32, fwidth(ray)));
  float h = (edge - p.y) / (0.055 + 0.42 * uHeight);
  float glow = exp(-abs(h) * 2.2);
  float body = smoothstep(-0.15, 0.14, h) * exp(-max(0.0, h) * 1.65);
  float weight = 0.58 + 0.42 * sin(7.0 * x + sin(bend) - 0.6 * t);
  float intensity = (0.29 * glow + body * max(0.0, 1.3 + 2.6 * uThreads * lines)) * weight;
  return mix(uBase.rgb, uTip.rgb, smoothstep(0.0, 1.05, h + 0.17 * layer)) * intensity;
}
void main() {
  vec2 p = flowPoint();
  vec2 q = p + 0.42 * flowChaos(p);
  vec3 light = curtain(q, 0.0) + 0.74 * curtain(q, 1.0) + 0.43 * curtain(q, 2.0);
  light = 1.0 - exp(-light * (3.4 * uBrightness * pulse()));
  float star = uStars > 0.0 ? stars(p) : 0.0;
  light = mix(light, vec3(1.0), star);
  float alpha = max(max(light.r, light.g), light.b);
  vec4 sky = vec4(uSky.rgb * uSky.a, uSky.a);
  vec4 color = vec4(light, alpha) + sky * (1.0 - alpha);
  bgOut(texture(uInput, vUv), color.rgb / max(color.a, 1e-6), color.a);
}`

export const bgAurora: EffectDef = {
  type: 'bgAurora',
  name: 'Северное сияние',
  category: 'Фон',
  params: [
    strength, speed, scale, fraction('height', 'Высота лучей', 0.65), fraction('threads', 'Полосы', 0.7),
    fraction('brightness', 'Яркость', 0.58), fraction('stars', 'Звёзды', 0.5), ...chaosParams,
    { key: 'c1', label: 'Небо', type: 'color', alpha: true, def: hex('#050b21') },
    { key: 'c2', label: 'Кромка', type: 'color', def: hex('#18ff9a') },
    { key: 'c3', label: 'Верх лучей', type: 'color', def: hex('#7b48ff') },
    ...flowParams,
  ],
  presets: [
    { id: 'default', label: 'Полярная ночь', values: {} },
    { id: 'silk', label: 'Шёлк', values: { ...colors('#140721', '#ff5096', '#ffc580'), chaos: 0.36, scale: 1.5, rotation: -22, stars: 0, threads: 0.22 } },
    { id: 'ice', label: 'Лёд', values: { ...colors('#000818', '#52dfff', '#3421ef'), chaos: 0.18, variant: 23, height: 0.93, threads: 1, rotation: 12, stars: 0.92 } },
    { id: 'solar', label: 'Солнечный ветер', values: { ...colors('#1a040f', '#ff9c27', '#ff1443'), chaos: 0.83, variant: 9, height: 0.24, rotation: 35, scale: 0.86, stars: 0.12 } },
  ],
  canvas: flowCanvas,
  neutral: v => v.amount <= 0,
  animated: flowAnimated,
  render(ctx, input, v) {
    if (v.amount <= 0) return input
    return bgPass(ctx, input, v, FRAGMENT, {
      ...flowUniforms(v), uHeight: v.height, uThreads: v.threads, uBrightness: v.brightness, uStars: v.stars,
      uSky: v.c1, uBase: v.c2, uTip: v.c3,
    })
  },
}
