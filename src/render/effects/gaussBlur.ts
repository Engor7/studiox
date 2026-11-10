/// «Размытие по Гауссу». Значение параметра — σ в единицах слоя: растёт вместе со слоем.
import type { EffectDef } from './types'
import { VIGNETTE_GLSL, VIGNETTE_PARAMS, vignetteOn, vignetteUniforms } from './vignette'

/** Растянуть края слоя наружу. Крайний пиксель частично покрыт сглаживанием: читаем не ближе полутора пикселей к краю. */
const EXTEND = /* glsl */ `
uniform sampler2D uInput;
uniform vec4 uRect;
void main() {
  vec2 inset = 1.5 / vec2(textureSize(uInput, 0));
  vec2 mid = uRect.xy + uRect.zw * 0.5;
  o = texture(uInput, clamp(vUv, min(uRect.xy + inset, mid), max(uRect.xy + uRect.zw - inset, mid)));
}`

/** Результат не выходит за исходную альфу: края остаются чёткими. */
const CLIP = /* glsl */ `
uniform sampler2D uInput, uBlur;
void main() { o = texture(uBlur, vUv) * texture(uInput, vUv).a; }`

/** Размыто по краям, в середине чётко. */
const MIX = /* glsl */ `
uniform sampler2D uInput, uBlur;
${VIGNETTE_GLSL}
void main() { o = mix(texture(uInput, vUv), texture(uBlur, vUv), vignette(vUv)); }`

export const gaussBlur: EffectDef = {
  type: 'gaussBlur',
  name: 'Размытие по Гауссу',
  category: 'Размытие',
  canvas: { vignette: true },
  params: [
    { key: 'amount', label: 'Размытие', type: 'number', min: 0, max: 500, step: 0.25, digits: 1, def: 20 },
    { key: 'repeat', label: 'Повторять края', type: 'toggle', min: 0, max: 1, def: 0 },
    ...VIGNETTE_PARAMS,
  ],
  // Без этого края кадра темнеют и становятся прозрачными
  defaults: (t) => ({ repeat: t.solid ? 1 : 0 }),
  // Гаусс виден примерно до 3σ
  pad: (v) => v.amount * 3 + 2,
  render(ctx, input, v) {
    const sigma = v.amount * ctx.pxPerUnit
    if (sigma < 0.2) return input
    const repeat = v.repeat >= 0.5
    // У корректирующего слоя и группы цель без запаса: чтение за её краем и так прижато к крайнему пикселю, а для прозрачных краёв нужен запас
    const whole = ctx.rect[0] <= 0 && ctx.rect[1] <= 0 && ctx.rect[0] + ctx.rect[2] >= 1 && ctx.rect[1] + ctx.rect[3] >= 1
    const from = repeat && !whole ? ctx.pass(EXTEND, { uInput: input, uRect: ctx.rect }) : input
    let out = ctx.blur(from, sigma, !repeat && whole)
    if (repeat) out = ctx.pass(CLIP, { uInput: input, uBlur: out })
    if (vignetteOn(v)) out = ctx.pass(MIX, { uInput: input, uBlur: out, ...vignetteUniforms(ctx, v, input) })
    return out
  },
}
