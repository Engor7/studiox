/// Постоянные эффекты по карте. Карточка задаёт силу на краях каждой зоны, сами шаги остаются в порядке стека.
import type { DepthFront } from '../../lib/types'
import type { EffectDef, FxContext, FxImage, FxValues } from './types'

export const depthZone: EffectDef = {
  type: 'depthZone', name: 'Эффекты по глубине', category: 'Карта глубины', depthMap: true,
  params: [
    { key: 'nearGain', label: 'Сила вблизи', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0 },
    { key: 'farGain', label: 'Сила вдали', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
  ],
  presets: [
    { label: 'Сильнее вдали', values: {} },
    { label: 'Сильнее вблизи', values: { nearGain: 1, farGain: 0 } },
    { label: 'Равномерно', values: { nearGain: 1, farGain: 1 } },
  ],
  neutral: () => true,
  render: (_, input) => input,
}

// Если обе силы округляются в ноль, пропускаем и подготовку цели RGBA16F: она сама вносит округление.
const LEVELS = 65535
export const zoneInactive = (v: FxValues) => Math.round(Math.max(v.nearGain, v.farGain) * LEVELS) === 0

const MIX = /* glsl */ `
uniform sampler2D uFrom, uTo, uDepth;
uniform vec2 uGain;
uniform float uNear, uFar, uSoft;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float z = texelFetch(uDepth, p, 0).r;
  float s = max(uSoft, 1e-4);
  float mask = (uNear <= 0.0 ? 1.0 : smoothstep(uNear - s, uNear, z))
             * (uFar >= 1.0 ? 1.0 : 1.0 - smoothstep(uFar, uFar + s, z));
  float t = uFar > uNear ? smoothstep(uNear, uFar, z) : 0.5;
  // Точность исходной карты — 16 бит. Округление до смешивания сохраняет точные края при записи в RGBA16F.
  float w = round(mask * mix(uGain.x, uGain.y, t) * ${LEVELS}.0) / ${LEVELS}.0;
  vec4 a = texelFetch(uFrom, p, 0), b = texelFetch(uTo, p, 0);
  o = w <= 0.0 ? a : w >= 1.0 ? b : mix(a, b, w);
}`

export function zoneMix(ctx: FxContext, from: FxImage, to: FxImage, v: FxValues, f: DepthFront) {
  return ctx.depthMap ? ctx.pass(MIX, {
    uFrom: from, uTo: to, uDepth: ctx.depthMap(), uGain: [v.nearGain, v.farGain],
    uNear: f.near, uFar: f.far, uSoft: f.soft,
  }) : from
}
