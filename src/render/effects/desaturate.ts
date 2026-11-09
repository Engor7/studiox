/// «Обесцветить»: к яркости по весам Rec. 709.
import type { EffectDef } from './types'

const FRAGMENT = /* glsl */ `
uniform sampler2D uInput;
uniform float uAmount;
void main() {
  vec4 c = texture(uInput, vUv);
  float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
  o = vec4(mix(c.rgb, vec3(l), uAmount), c.a);
}`

export const desaturate: EffectDef = {
  type: 'desaturate',
  name: 'Обесцветить',
  category: 'Цвет',
  params: [{ key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 }],
  render: (ctx, input, v) => ctx.pass(FRAGMENT, { uInput: input, uAmount: v.amount }),
}
