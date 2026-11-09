/// «Тень»: по альфе слоя, от света не зависит. Направление — в кадре: при вращении слоя тень не крутится вместе с ним.
/// Расстояние, мягкость и размер — в единицах слоя, поэтому растут вместе с ним.
import type { EffectDef } from './types'

const ALPHA = /* glsl */ `
uniform sampler2D uInput;
void main() { o = vec4(0.0, 0.0, 0.0, texture(uInput, vUv).a); }`

const COMPOSE = /* glsl */ `
uniform sampler2D uInput, uShadow;
uniform vec2 uOffset;
uniform vec4 uColor;
uniform float uOpacity;
uniform bool uOnly;
void main() {
  float s = texture(uShadow, vUv - uOffset).a * uColor.a * uOpacity;
  vec4 shadow = vec4(uColor.rgb * s, s);
  o = uOnly ? shadow : texture(uInput, vUv) + shadow * (1.0 - texture(uInput, vUv).a);
}`

export const dropShadow: EffectDef = {
  type: 'dropShadow',
  name: 'Тень',
  category: 'Стилизация',
  params: [
    { key: 'color', label: 'Цвет', type: 'color', def: [0, 0, 0, 1] },
    { key: 'opacity', label: 'Непрозрачность', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.75 },
    { key: 'direction', label: 'Направление', type: 'angle', step: 1, digits: 1, def: 135 },
    { key: 'distance', label: 'Расстояние', type: 'number', min: 0, max: 2000, step: 0.5, digits: 1, def: 24 },
    { key: 'softness', label: 'Мягкость', type: 'number', min: 0, max: 1000, step: 0.5, digits: 1, def: 40 },
    { key: 'size', label: 'Размер', type: 'number', min: 0, max: 500, step: 0.25, digits: 1, def: 0 },
    { key: 'only', label: 'Только тень', type: 'toggle', min: 0, max: 1, def: 0 },
  ],
  // Гаусс виден примерно до 3σ, σ — половина мягкости
  pad: (v) => v.distance + v.size + v.softness * 1.5 + 2,
  render(ctx, input, v) {
    const px = ctx.pxPerUnit
    let shape = ctx.pass(ALPHA, { uInput: input })
    if (v.size > 0) shape = ctx.grow(shape, v.size * px)
    if (v.softness > 0) shape = ctx.blur(shape, (v.softness * px) / 2)
    // 0° — вверх, по часовой, как в AE. Строки сверху вниз, поэтому вниз — плюс
    const a = ((v.direction - ctx.rotation) * Math.PI) / 180
    const dist = v.distance * px
    return ctx.pass(COMPOSE, {
      uInput: input,
      uShadow: shape,
      uOffset: [(Math.sin(a) * dist) / input.width, (-Math.cos(a) * dist) / input.height],
      uColor: [v.color[0], v.color[1], v.color[2], v.color[3]],
      uOpacity: v.opacity,
      uOnly: v.only >= 0.5,
    })
  },
}
