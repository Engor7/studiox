/// «Затемнить»: цвет к чёрному, альфа та же.
import type { EffectDef } from './types'

const FRAGMENT = /* glsl */ `
uniform sampler2D uInput;
uniform float uAmount;
void main() {
  vec4 c = texture(uInput, vUv);
  o = vec4(c.rgb * (1.0 - uAmount), c.a);
}`

export const dim: EffectDef = {
  type: 'dim',
  name: 'Затемнить',
  params: [{ key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5 }],
  render: (ctx, input, v) => ctx.pass(FRAGMENT, { uInput: input, uAmount: v.amount }),
}
