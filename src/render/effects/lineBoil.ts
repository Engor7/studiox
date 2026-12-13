/// Покадровая перерисовка: один изгиб на весь штрих и две более мелкие неровности пера.
import { HASH_GLSL } from './noiseGlsl'
import type { EffectDef } from './types'

const FRAGMENT = /* glsl */ `
${HASH_GLSL}
uniform sampler2D uInput;
uniform vec4 uRect;
uniform float uAmount, uSize;
uniform int uDrawing, uSeed;
uniform bool uSolid;

vec2 offsetAt(ivec2 cell, int salt) {
  uvec3 h = pcg(uvec3(cell, uDrawing) ^ uvec3(uSeed, salt, 0));
  return vec2(h.xy) / 2147483648.0 - 1.0;
}
vec2 stroke(vec2 p, int salt) {
  ivec2 i = ivec2(floor(p));
  vec2 t = smoothstep(0.0, 1.0, fract(p));
  return mix(mix(offsetAt(i, salt), offsetAt(i + ivec2(1, 0), salt), t.x),
             mix(offsetAt(i + ivec2(0, 1), salt), offsetAt(i + ivec2(1), salt), t.x), t.y);
}
void main() {
  vec2 size = vec2(textureSize(uInput, 0));
  vec2 pos = (vUv - uRect.xy) * size;
  vec2 p = pos / uSize;
  // Поворот сеток убирает общие перегибы на горизонтальных и вертикальных линиях.
  mat2 r = mat2(0.8, 0.6, -0.6, 0.8);
  vec2 d = 0.64 * stroke(r * p, 0) + 0.26 * stroke(2.7 * p, 1)
         + 0.10 * stroke(7.1 * transpose(r) * p, 2);
  if (uSolid) {
    // У фото и видео удерживаем каждую сторону по нормали, чтобы в кадр не попадала пустота.
    vec2 edge = min(pos, uRect.zw * size - pos);
    d *= smoothstep(vec2(1.0), vec2(2.0 + 2.0 * uAmount), edge);
  }
  o = texture(uInput, vUv + d * uAmount / size);
}`

export const lineBoil: EffectDef = {
  type: 'lineBoil',
  name: 'Дрожание от руки',
  category: 'Стилизация',
  params: [
    { key: 'amount', label: 'Сила', type: 'number', min: 0, max: 30, step: 0.1, digits: 1, unit: 'px', def: 4 },
    { key: 'size', label: 'Размер штриха', type: 'number', min: 8, max: 200, unit: 'px', def: 36 },
    { key: 'rate', label: 'Частота', type: 'number', min: 0, max: 120, unit: 'кадр/с', def: 12, rate: true },
    { key: 'seed', label: 'Вариант', type: 'number', min: 0, max: 9999, step: 1, def: 0 },
  ],
  neutral: v => v.amount === 0,
  pad: v => v.amount,
  overscan: (v, px) => v.amount * px,
  render(ctx, input, v) {
    return ctx.pass(FRAGMENT, {
      uInput: input, uRect: ctx.rect, uSolid: ctx.solid,
      uAmount: v.amount * ctx.pxPerUnit, uSize: v.size * ctx.pxPerUnit,
      // Граница смены может попасть на целый кадр с погрешностью интегрирования.
      uDrawing: Math.floor(v.ratePhase + 1e-8), uSeed: Math.round(v.seed),
    })
  },
}
