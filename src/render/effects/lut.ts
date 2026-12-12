/// Lut: готовый цветовой образ из lib/looks.ts и его сила. Таблица применяется к цвету без премультипликации, в кодировке sRGB.
import { bakeLook, LOOK_SIZE, LOOKS } from '../../lib/looks'
import { COLOR_GLSL } from './colorMath'
import type { EffectDef, FxContext, FxImage } from './types'

const FRAGMENT = /* glsl */ `
uniform sampler2D uInput;
uniform sampler3D uLut;
uniform float uSize, uAmount;
${COLOR_GLSL}
void main() {
  vec4 p = texture(uInput, vUv);
  vec3 c = unpremul(p);
  vec3 in01 = clamp(c, 0.0, 1.0);
  vec3 graded = texture(uLut, (in01 * (uSize - 1.0) + 0.5) / uSize).rgb + (c - in01);
  o = vec4(mix(c, graded, uAmount) * p.a, p.a);
}`

export const lut: EffectDef = {
  type: 'lut',
  name: 'Lut',
  category: 'Цвет',
  params: [
    { key: 'look', label: 'Пресет', type: 'select', def: 0, options: LOOKS.map((l, i) => ({ value: i, label: l.label })) },
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
  ],
  render(ctx, input, v) {
    return applyLook(ctx, input, v.look, v.amount)
  },
}

export function applyLook(ctx: FxContext, input: FxImage, index: number, amount: number) {
  if (amount <= 0) return input
  const look = Math.round(index)
  return ctx.pass(FRAGMENT, { uInput: input, uLut: ctx.lut3d(`look:${look}`, LOOK_SIZE, () => bakeLook(look)), uSize: LOOK_SIZE, uAmount: amount })
}
