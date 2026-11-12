/// Наружная обводка альфа-силуэта, в единицах слоя.
import type { EffectDef } from './types'

const COMPOSE = /* glsl */ `
uniform sampler2D uInput, uGrown;
uniform vec4 uColor;
void main() {
  vec4 c = texture(uInput, vUv);
  float alpha = texture(uGrown, vUv).a * uColor.a;
  o = c + vec4(uColor.rgb * alpha, alpha) * (1.0 - c.a);
}`

export const outline: EffectDef = {
  type: 'outline', name: 'Обводка', category: 'Стилизация',
  params: [
    { key: 'width', label: 'Толщина', type: 'number', min: 0, max: 500, step: 0.5, digits: 1, def: 4 },
    { key: 'color', label: 'Цвет', type: 'color', def: [1, 1, 1, 1] },
  ],
  pad: v => v.width + 2,
  neutral: v => v.width <= 0 || v.color[3] <= 0,
  render(ctx, input, v) {
    if (v.width <= 0 || v.color[3] <= 0) return input
    return ctx.pass(COMPOSE, { uInput: input, uGrown: ctx.grow(input, v.width * ctx.pxPerUnit), uColor: [...v.color] })
  },
}
