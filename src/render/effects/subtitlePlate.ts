/// Плашка по рамке текста; обычный эффект слоя с ключами, один и тот же в превью и экспорте.
import type { EffectDef } from './types'

const DRAW = /* glsl */ `
uniform sampler2D uInput;
uniform vec2 uSize, uPad;
uniform vec4 uRect, uColor;
uniform float uRadius;
void main() {
  vec2 halfSize = uRect.zw * uSize * 0.5 + uPad;
  float r = min(uRadius, min(halfSize.x, halfSize.y));
  vec2 q = abs((vUv - uRect.xy - uRect.zw * 0.5) * uSize) - halfSize + r;
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
  float a = clamp(0.5 - d, 0.0, 1.0) * uColor.a;
  vec4 src = texture(uInput, vUv);
  o = src + vec4(uColor.rgb * a, a) * (1.0 - src.a);
}`

export const subtitlePlate: EffectDef = {
  type: 'subtitlePlate', name: 'Плашка', category: 'Стилизация',
  params: [
    { key: 'color', label: 'Цвет плашки', type: 'color', alpha: true, def: [0, 0, 0, 0.7] },
    { key: 'radius', label: 'Скругление', type: 'number', min: 0, max: 1000, step: 1, def: 12 },
    { key: 'padX', label: 'Отступ X', type: 'number', min: 0, max: 1000, step: 1, def: 16 },
    { key: 'padY', label: 'Отступ Y', type: 'number', min: 0, max: 1000, step: 1, def: 8 },
  ],
  pad: v => Math.max(v.padX, v.padY) + 2,
  neutral: v => v.color[3] === 0,
  render(ctx, input, v) {
    return ctx.pass(DRAW, { uInput: input, uSize: [input.width, input.height], uRect: ctx.rect, uPad: [v.padX * ctx.pxPerUnit, v.padY * ctx.pxPerUnit], uRadius: v.radius * ctx.pxPerUnit, uColor: [...v.color] })
  },
}
