/// «Затемнить»: цвет к чёрному, альфа та же. С виньеткой — только по краям.
import type { EffectDef } from './types'
import { VIGNETTE_GLSL, VIGNETTE_PARAMS, vignetteOn, vignetteUniforms } from './vignette'

const FRAGMENT = /* glsl */ `
uniform sampler2D uInput;
uniform float uAmount;
void main() {
  vec4 c = texture(uInput, vUv);
  o = vec4(c.rgb * (1.0 - uAmount), c.a);
}`

const FRAGMENT_VIGNETTE = /* glsl */ `
uniform sampler2D uInput;
uniform float uAmount;
${VIGNETTE_GLSL}
void main() {
  vec4 c = texture(uInput, vUv);
  o = vec4(c.rgb * (1.0 - uAmount * vignette(vUv)), c.a);
}`

export const dim: EffectDef = {
  type: 'dim',
  name: 'Затемнить',
  category: 'Цвет',
  canvas: { vignette: true },
  params: [{ key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5 }, ...VIGNETTE_PARAMS],
  render: (ctx, input, v) => (vignetteOn(v) ? ctx.pass(FRAGMENT_VIGNETTE, { uInput: input, uAmount: v.amount, ...vignetteUniforms(ctx, v, input) }) : ctx.pass(FRAGMENT, { uInput: input, uAmount: v.amount })),
}
