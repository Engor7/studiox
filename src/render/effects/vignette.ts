/// Виньетка: общая для эффектов, которым нужно действовать только по краям. Параметры и функция маски.
/// Считается от прямоугольника слоя в его долях, поэтому форма следует пропорциям слоя: на вертикальном кадре овал вертикальный.
import type { EffectParam, FxContext, FxUniform, FxValues } from './types'
import type { Clip, Effect } from '../../lib/types'

export const VIGNETTE_SHAPE = ['vSize', 'vSoft', 'vRound', 'vX', 'vY']

/** Только прямой источник: повреждённая связь не превращается в цепочку или цикл. */
export const vignetteSource = (c: Clip, e: Effect) => c.effects.find((x) => x.id === e.vignetteFrom && x.id !== e.id && !x.vignetteFrom)

const on = (v: FxValues) => v.vignette >= 0.5
const shape = { group: 'Форма виньетки', when: on }

/** Переключатель и форма. Поставить в конец параметров эффекта. */
export const VIGNETTE_PARAMS: EffectParam[] = [
  { key: 'vignette', label: 'Виньетка', type: 'toggle', min: 0, max: 1, def: 0 },
  { key: 'vSize', label: 'Размер', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 1, ...shape },
  { key: 'vSoft', label: 'Мягкость', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5, ...shape },
  { key: 'vRound', label: 'Округлость', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1, ...shape },
  { key: 'vX', label: 'Центр X', type: 'percent', min: -1, max: 2, step: 0.005, digits: 0, def: 0.5, ...shape },
  { key: 'vY', label: 'Центр Y', type: 'percent', min: -1, max: 2, step: 0.005, digits: 0, def: 0.5, ...shape },
]

/**
 * vignette(uv): 0 в середине, 1 у краёв. Расстояние от центра — степенная норма в долях половины слоя:
 * степень 2 даёт эллипс, большая степень — прямоугольник. Размер 100% — маска доходит до 1 на середине сторон.
 */
export const VIGNETTE_GLSL = /* glsl */ `
uniform vec4 uVRect;
uniform vec2 uVCenter;
uniform float uVSize, uVSoft, uVRound;
float vignette(vec2 uv) {
  vec2 q = abs(uv - uVRect.xy - uVRect.zw * uVCenter) / max(uVRect.zw * 0.5, vec2(1e-6));
  float n = mix(12.0, 2.0, uVRound);
  float r = pow(pow(q.x, n) + pow(q.y, n), 1.0 / n);
  float t = clamp((r - uVSize * (1.0 - uVSoft)) / max(uVSize * uVSoft, 1e-4), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}`

export const vignetteUniforms = (ctx: FxContext, v: FxValues): Record<string, FxUniform> => ({
  uVRect: ctx.rect,
  uVCenter: [v.vX, v.vY],
  uVSize: v.vSize,
  uVSoft: v.vSoft,
  uVRound: v.vRound,
})

export const vignetteOn = on
