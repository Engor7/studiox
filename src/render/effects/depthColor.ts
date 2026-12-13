/// «Цвет по глубине»: ближнее и дальнее тонируются своими цветами, яркость и насыщенность — отдельно для дальнего и
/// ближнего (выделить человека, приглушив фон). Тон сохраняет яркость пикселя: цвет — единичной яркости, в линейном свете.
import { COLOR_GLSL, unitTint } from './colorMath'
import type { Color } from '../../lib/types'
import type { EffectDef } from './types'

const FRAGMENT = /* glsl */ `
${COLOR_GLSL}
uniform sampler2D uInput, uDepth;
uniform vec3 uNear, uFar;
uniform float uNearAmount, uFarAmount, uSplit, uSoft, uNearBright, uFarBright, uNearSat, uFarSat;
vec3 grade(vec3 lin, vec3 tint, float amount, float bright, float sat) {
  lin = mix(lin, lin * tint, amount);
  float l = lum(lin);
  lin = max(mix(vec3(l), lin, 1.0 + sat), 0.0);
  return lin * exp2(bright * 2.0);
}
void main() {
  vec4 c = texture(uInput, vUv);
  if (c.a <= 0.0) { o = c; return; }
  float d = texture(uDepth, vUv).r;
  float far = smoothstep(uSplit - uSoft * 0.5, uSplit + uSoft * 0.5 + 1e-4, d);
  vec3 lin = toLin(c.rgb / c.a);
  vec3 a = grade(lin, uNear, uNearAmount, uNearBright, uNearSat), b = grade(lin, uFar, uFarAmount, uFarBright, uFarSat);
  o = vec4(toEnc(mix(a, b, far)) * c.a, c.a);
}`

const more = { group: 'Свет и цвет', closed: true }

export const depthColor: EffectDef = {
  type: 'depthColor', name: 'Цвет по глубине', category: 'Карта глубины',
  depthMap: true,
  canvas: { pick: 'split' },
  params: [
    { key: 'near', label: 'Ближе', type: 'color', def: [1, 0.7, 0.42, 1] },
    { key: 'nearAmount', label: 'Сила вблизи', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.35 },
    { key: 'far', label: 'Дальше', type: 'color', def: [0.33, 0.55, 1, 1] },
    { key: 'farAmount', label: 'Сила вдали', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5 },
    { key: 'split', label: 'Граница', type: 'percent', min: 0, max: 1, step: 0.002, digits: 1, def: 0.45 },
    { key: 'soft', label: 'Мягкость', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5 },
    { key: 'farBright', label: 'Яркость вдали', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0, ...more },
    { key: 'farSat', label: 'Насыщенность вдали', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0, ...more },
    { key: 'nearBright', label: 'Яркость вблизи', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0, ...more },
    { key: 'nearSat', label: 'Насыщенность вблизи', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0, ...more },
  ],
  presets: [
    { label: 'Тёплое и холодное', values: { nearAmount: 0.35, farAmount: 0.5 } },
    { label: 'Главное ярче', values: { nearAmount: 0, farAmount: 0, farBright: -0.45, farSat: -0.6, nearSat: 0.15, split: 0.3, soft: 0.25 } },
    { label: 'Закат вдали', values: { near: [1, 0.92, 0.85, 1], nearAmount: 0.1, far: [1, 0.45, 0.25, 1], farAmount: 0.7, split: 0.55 } },
    { label: 'Ночь вдали', values: { nearAmount: 0, far: [0.25, 0.4, 1, 1], farAmount: 0.8, farBright: -0.6, farSat: -0.3, split: 0.4, soft: 0.4 } },
  ],
  neutral: (v) => v.nearAmount <= 0 && v.farAmount <= 0 && !v.farBright && !v.farSat && !v.nearBright && !v.nearSat,
  render(ctx, input, v) {
    if (!ctx.depthMap) return input
    return ctx.pass(FRAGMENT, {
      uInput: input, uDepth: ctx.depthMap(), uNear: unitTint(v.near as unknown as Color), uFar: unitTint(v.far as unknown as Color),
      uNearAmount: v.nearAmount, uFarAmount: v.farAmount, uSplit: v.split, uSoft: v.soft,
      uNearBright: v.nearBright, uFarBright: v.farBright, uNearSat: v.nearSat, uFarSat: v.farSat,
    })
  },
}
