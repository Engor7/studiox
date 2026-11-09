/// «Кривые»: общая и по каналам, в кодировке sRGB, как в привычных редакторах. Точки лежат в effect.data, ключей у них нет.
import { curvesNeutral, curvesTable, initCurves, reviveCurves, type CurvesData } from '../../lib/toneCurve'
import { COLOR_GLSL } from './colorMath'
import type { EffectDef } from './types'

const FRAGMENT = /* glsl */ `
uniform sampler2D uInput, uLut;
uniform float uAmount;
${COLOR_GLSL}
float at(float x, int ch) { return texture(uLut, vec2((x * 255.0 + 0.5) / 256.0, 0.5))[ch]; }
void main() {
  vec4 p = texture(uInput, vUv);
  vec3 c = unpremul(p);
  vec3 in01 = clamp(c, 0.0, 1.0);
  vec3 graded = vec3(at(in01.r, 0), at(in01.g, 1), at(in01.b, 2)) + (c - in01);
  o = vec4(mix(c, graded, uAmount) * p.a, p.a);
}`

export const curves: EffectDef = {
  type: 'curves',
  name: 'Кривые',
  category: 'Цвет',
  params: [{ key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 }],
  data: { init: initCurves, revive: reviveCurves },
  render(ctx, input, v, data) {
    const d = data as CurvesData
    if (v.amount <= 0 || curvesNeutral(d)) return input
    return ctx.pass(FRAGMENT, { uInput: input, uLut: ctx.lut1d(`curves:${JSON.stringify(d)}`, () => curvesTable(d)), uAmount: v.amount })
  },
}
