/// Обводка вырезает фон при сборке стопки. Вход — силуэт видимого слоя в координатах кадра.
/// Результат — маска того, что остаётся от нижней картинки.
import type { EffectDef } from './types'

const SILHOUETTE = /* glsl */ `
uniform sampler2D uInput;
uniform float uOpacity;
void main() {
  o = vec4(clamp(texture(uInput, vUv).a / max(uOpacity, 0.0001), 0.0, 1.0));
}`

const KEEP = /* glsl */ `
uniform sampler2D uShape, uGrown;
uniform float uAmount;
void main() {
  float a = texture(uShape, vUv).a;
  float expanded = texture(uGrown, vUv).a;
  o = vec4(1.0 - uAmount * max(0.0, expanded - a));
}`

export const knockout: EffectDef = {
  type: 'knockout', name: 'Прозрачная обводка', category: 'Стилизация',
  params: [
    { key: 'width', label: 'Толщина', type: 'number', min: 0, max: 500, step: 0.5, digits: 1, def: 8 },
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.01, digits: 0, def: 1 },
  ],
  data: { init: () => '', revive: v => typeof v === 'string' ? v : '' },
  neutral: v => v.width <= 0 || v.amount <= 0,
  render(ctx, input, v) {
    // Порог расширения не должен выключать обводку на середине затухания слоя.
    const opacity = v.sourceOpacity ?? 1
    const shape = opacity < 1 ? ctx.pass(SILHOUETTE, { uInput: input, uOpacity: opacity }) : input
    return ctx.pass(KEEP, { uShape: shape, uGrown: ctx.grow(shape, v.width * ctx.pxPerUnit), uAmount: opacity * v.amount })
  },
}
