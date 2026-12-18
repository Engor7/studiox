/// Нейрошум. Последовательные повороты и растяжения поля оставляют тонкие светящиеся перемычки между узлами.
import { bgPass, hex } from './bgCommon'
import { chaosParams, colors, FLOW_GLSL, flowAnimated, flowCanvas, flowParams, flowUniforms, fraction, scale, speed, strength } from './flowCommon'
import type { EffectDef } from './types'

const FRAGMENT = /* glsl */ `
${FLOW_GLSL}
uniform vec4 uBack, uMid, uFront;
uniform float uBrightness, uContrast;
void main() {
  vec2 q = flowPoint();
  vec2 p = (q + flowChaos(q) - vec2(0.18, 0.0)) * 5.2;
  p += 0.28 * sin(vec2(0.6, 0.9) * uTime + p.yx) + 0.16 * cos(1.7 * p + p.yx + uTime);
  float energy = 0.0, weight = 1.0;
  for (int i = 0; i < 12; ++i) {
    vec2 phase = vec2(0.7, -0.5) * uTime + float(i) * vec2(2.4, 1.7);
    vec2 a = p + 0.48 * sin(p.yx + phase);
    energy += weight * (1.0 - 0.5 * (cos(a.x) + cos(a.y)));
    p = 1.48 * p + 1.05 * sin(a);
    p = mat2(0.36, 0.933, -0.933, 0.36) * p;
    weight *= 0.60;
  }
  float light = (0.93 + uBrightness * 1.25) * pulse() / max(energy, 0.01);
  float body = pow(light, 1.0 + 3.6 * uContrast);
  vec4 c = mix(uBack, uMid, min(body, 1.0));
  c = mix(c, uFront, smoothstep(0.86, 1.3 - uContrast * 0.4, light));
  bgOut(texture(uInput, vUv), c.rgb, c.a);
}`

export const bgNeuroNoise: EffectDef = {
  type: 'bgNeuroNoise',
  name: 'Нейрошум',
  category: 'Фон',
  // При загрузке старого проекта отсутствующее свойство берёт 0 из реестра.
  defaults: () => ({ chaos: 0.6 }),
  params: [
    strength, speed, scale, ...chaosParams,
    fraction('brightness', 'Яркость', 0.05), fraction('contrast', 'Контраст', 0.3),
    { key: 'c1', label: 'Фон', type: 'color', alpha: true, def: hex('#000000') },
    { key: 'c2', label: 'Нити', type: 'color', alpha: true, def: hex('#47a6ff') },
    { key: 'c3', label: 'Узлы', type: 'color', alpha: true, def: hex('#ffffff') },
    ...flowParams,
  ],
  presets: [
    { id: 'default', label: 'Импульс', values: {} },
    { id: 'sensation', label: 'Ощущение', values: { ...colors('#8b42ff', '#fbff00', '#00c8ff'), scale: 3, chaos: 0.2, brightness: 0.19, contrast: 0.12 } },
    { id: 'bloodstream', label: 'Кровоток', values: { ...colors('#ffffff', '#ff0000', '#ff0000'), scale: 0.7, brightness: 0.24, contrast: 0.17 } },
    { id: 'ghost', label: 'Призрак', values: { ...colors('#ffffff', '#000000', '#ffffff'), scale: 0.55, brightness: 0, contrast: 1 } },
    { id: 'aurora', label: 'Сияние', values: { ...colors('#060f27', '#15dec3', '#ffedb9'), scale: 0.28, chaos: 0.8, eddySize: 1.55, variant: 17, brightness: 0.13, contrast: 0.19 } },
    { id: 'storm', label: 'Гроза', values: { ...colors('#100522', '#9455ff', '#e1eaff'), scale: 0.42, chaos: 1, eddySize: 0.55, variant: 42, brightness: 0.11, contrast: 0.58 } },
    { id: 'sparks', label: 'Искры', values: { ...colors('#160512', '#fc5714', '#fff4af'), scale: 0.12, chaos: 0.72, eddySize: 1.16, variant: 8, brightness: 0.08, contrast: 0.92 } },
  ],
  canvas: flowCanvas,
  neutral: v => v.amount <= 0,
  animated: flowAnimated,
  render(ctx, input, v) {
    if (v.amount <= 0) return input
    return bgPass(ctx, input, v, FRAGMENT, {
      ...flowUniforms(v), uBrightness: v.brightness, uContrast: v.contrast, uBack: v.c1, uMid: v.c2, uFront: v.c3,
    })
  },
}
