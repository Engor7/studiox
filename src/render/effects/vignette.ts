/// Виньетка: общая для эффектов, которым нужно действовать только по краям. Параметры и функция маски.
/// Считается от прямоугольника слоя в его долях, поэтому форма следует пропорциям слоя: на вертикальном кадре овал вертикальный.
import type { EffectParam, FxContext, FxImage, FxUniform, FxValues } from './types'
import type { Clip, Effect, PathValue } from '../../lib/types'
import { pointCount } from '../../lib/bezier'

export const VIGNETTE_SHAPE = ['vShape', 'vPath', 'vSize', 'vWidth', 'vHeight', 'vRotation', 'vSoft', 'vRound', 'vX', 'vY']

/** Основа пера: четыре угла или овал с ручками, дальше каждую точку можно менять отдельно. */
export function newVignettePath(rect: boolean): PathValue {
  if (rect) return [-1, -1, 0, 0, 0, 0, 1, -1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, -1, 1, 0, 0, 0, 0]
  const k = 0.5522847498307936
  return [1, 0, 0, -k, 0, k, 0, 1, k, 0, -k, 0, -1, 0, 0, k, 0, -k, 0, -1, -k, 0, k, 0]
}

/** Тот же контур, что в шейдере: у прямоугольника норма по большей координате. */
export const vignetteNorm = (x: number, y: number, round: number, rect: boolean) => {
  if (rect) return Math.max(Math.abs(x), Math.abs(y))
  const n = 12 - 10 * round
  return (Math.abs(x) ** n + Math.abs(y) ** n) ** (1 / n)
}

export function vignettePoint(r: number, a: number, round: number, rect: boolean): [number, number] {
  const cs = Math.cos(a), sn = Math.sin(a)
  if (rect) {
    const k = r / Math.max(Math.abs(cs), Math.abs(sn))
    return [cs * k, sn * k]
  }
  const power = 2 / (12 - 10 * round)
  return [r * Math.sign(cs) * Math.abs(cs) ** power, r * Math.sign(sn) * Math.abs(sn) ** power]
}

/** Только прямой источник: повреждённая связь не превращается в цепочку или цикл. */
export const vignetteSource = (c: Clip, e: Effect) => c.effects.find((x) => x.id === e.vignetteFrom && x.id !== e.id && !x.vignetteFrom)

const on = (v: FxValues) => v.vignette >= 0.5
const shape = { group: 'Форма виньетки', when: on }

/** Переключатель и форма. Поставить в конец параметров эффекта. */
export const VIGNETTE_PARAMS: EffectParam[] = [
  { key: 'vignette', label: 'Виньетка', type: 'toggle', min: 0, max: 1, def: 0 },
  { key: 'vShape', label: 'Контур', type: 'select', min: 0, max: 2, def: 0, options: [{ value: 0, label: 'Округлая' }, { value: 1, label: 'Прямоугольник' }, { value: 2, label: 'Произвольная' }], ...shape },
  { key: 'vPath', label: 'Точки', type: 'path', def: [], ...shape, when: (v) => on(v) && v.vShape >= 1.5 },
  { key: 'vSize', label: 'Размер', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 1, ...shape },
  { key: 'vWidth', label: 'Ширина', type: 'percent', min: 0.01, max: 4, step: 0.005, digits: 0, def: 1, ...shape },
  { key: 'vHeight', label: 'Высота', type: 'percent', min: 0.01, max: 4, step: 0.005, digits: 0, def: 1, ...shape },
  { key: 'vRotation', label: 'Поворот', type: 'angle', step: 0.5, digits: 1, def: 0, ...shape },
  { key: 'vSoft', label: 'Мягкость', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5, ...shape },
  { key: 'vRound', label: 'Округлость', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1, ...shape, when: (v) => on(v) && (v.vShape ?? 0) < 0.5 },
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
uniform vec2 uVStretch, uVRotate, uVPixels;
uniform bool uVRotated;
uniform sampler2D uVPath;
uniform vec4 uVPathRect;
uniform float uVShape, uVSize, uVSoft, uVRound;
float vignette(vec2 uv) {
  vec2 p = uv - uVRect.xy - uVRect.zw * uVCenter;
  if (uVRotated) {
    vec2 d = p * uVPixels;
    p = vec2(d.x * uVRotate.x + d.y * uVRotate.y, -d.x * uVRotate.y + d.y * uVRotate.x) / uVPixels;
  }
  vec2 q = p / max(uVRect.zw * 0.5 * uVStretch, vec2(1e-6));
  if (uVShape >= 1.5) {
    vec2 uvPath = (q / max(uVSize, 1e-6) - uVPathRect.xy) / uVPathRect.zw;
    if (any(lessThan(uvPath, vec2(0.0))) || any(greaterThan(uvPath, vec2(1.0)))) return 1.0;
    vec4 field = texture(uVPath, uvPath);
    if (uVSoft < 1e-4) return 1.0 - field.a;
    float t = clamp(field.r / uVSoft, 0.0, 1.0);
    return 1.0 - t * t * (3.0 - 2.0 * t);
  }
  q = abs(q);
  float n = mix(12.0, 2.0, uVRound);
  float r = uVShape >= 0.5 ? max(q.x, q.y) : pow(pow(q.x, n) + pow(q.y, n), 1.0 / n);
  float t = clamp((r - uVSize * (1.0 - uVSoft)) / max(uVSize * uVSoft, 1e-4), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}`

export const vignetteUniforms = (ctx: FxContext, v: FxValues, input: FxImage): Record<string, FxUniform> => {
  const angle = ((v.vRotation ?? 0) % 360) * Math.PI / 180
  const custom = v.vShape >= 1.5
  const path = pointCount(v.vPath ?? []) >= 3 ? v.vPath : newVignettePath(true)
  const density = Math.max(ctx.rect[2] * input.width * (v.vWidth ?? 1), ctx.rect[3] * input.height * (v.vHeight ?? 1)) * (v.vSize ?? 1) / 2
  const field = custom ? ctx.pathField(path, density, v.vSoft < 1e-4) : null
  return {
    uVRect: ctx.rect,
    uVCenter: [v.vX, v.vY],
    uVStretch: [v.vWidth ?? 1, v.vHeight ?? 1],
    uVRotate: [Math.cos(angle), Math.sin(angle)],
    uVRotated: angle !== 0,
    uVPixels: [input.width, input.height],
    uVShape: v.vShape ?? 0,
    uVPath: field?.image ?? input,
    uVPathRect: field?.box ?? [-1, -1, 2, 2],
    uVSize: v.vSize,
    uVSoft: v.vSoft,
    uVRound: v.vRound,
  }
}

export const vignetteOn = on
