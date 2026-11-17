/// «Глубина»: крупные плавные складки и лепестки из пяти цветов, тёмные провалы и яркие гребни, медленно дышит волной.
/// Форма: лепестки, складки, волны, кольца, спираль или капли вокруг своего центра. Поле — искривлённый шум, тон раскладывается по пяти цветам; зерно в конце снимает полосы на плавных переходах.
import { BG_GLSL, bgBox, bgPass, foldPhase, hex, whereParam } from './bgCommon'
import type { EffectDef } from './types'

const FRAGMENT = /* glsl */ `
${BG_GLSL}
uniform vec4 uC1, uC2, uC3, uC4, uC5;
uniform vec2 uTurn, uCenter;
uniform float uCount, uTwist, uStretch, uScale, uWarp, uContrast, uSteps, uSoftness, uLift, uGrain, uVignette, uWaveAmp, uWaves, uPhase;
uniform int uMode;

vec3 ramp(float t) {
  float s = clamp(t, 0.0, 1.0) * 4.0;
  float f = smoothstep(0.0, 1.0, fract(s));
  if (s < 1.0) return mix(uC1.rgb, uC2.rgb, f);
  if (s < 2.0) return mix(uC2.rgb, uC3.rgb, f);
  if (s < 3.0) return mix(uC3.rgb, uC4.rgb, f);
  if (s < 4.0) return mix(uC4.rgb, uC5.rgb, f);
  return uC5.rgb;
}
void main() {
  vec4 base = texture(uInput, vUv);
  vec2 q = bgQ();
  vec2 x = mat2(uTurn.x, uTurn.y, -uTurn.y, uTurn.x) * (bgPoint(q) - uCenter) / min(uBox.x, uBox.y) / uScale;
  x *= vec2(exp2(-uStretch), exp2(uStretch));
  x += uWaveAmp * sin(x.yx * uWaves + uPhase);
  x += (vec2(fbm(x + 1.7, 31u), fbm(x + 9.2, 32u)) - 0.5) * uWarp * 0.5;
  x += (vec2(fbm(x + 5.3, 33u), fbm(x + 2.8, 34u)) - 0.5) * uWarp * 0.5;
  float n = fbm(x, 35u);
  float t;
  float r = length(x);
  float angle = r > 1e-6 ? atan(x.y, x.x) : 0.0;
  if (uMode == 1) t = n;
  else if (uMode == 2) t = 0.5 + 0.5 * sin(x.y * uCount * 0.8 + n * 4.0);
  else if (uMode == 3) t = (0.5 + 0.5 * sin(r * uCount * 2.5 - n * 5.0)) * smoothstep(1.8, 0.2, r);
  else if (uMode == 4) t = mix(n * 0.8, 0.5 + 0.5 * sin(angle * uCount + r * uTwist * 6.0 + n * 3.0), smoothstep(0.03, 0.2, r)) * smoothstep(1.8, 0.2, r);
  else if (uMode == 5) t = smoothstep(0.42, 0.7, n) * (0.75 + 0.25 * fbm(x * 3.0 + 4.0, 36u));
  else {
    float petal = 0.5 + 0.5 * sin(angle * uCount + n * 6.0 - r * 3.0 * uTwist);
    // У самого центра угол меняется слишком быстро и лепестки сходятся в острую воронку: там остаётся мягкий шум.
    t = mix(n * 0.8, pow(petal, 1.5), smoothstep(0.03, 0.2, r)) * smoothstep(1.6, 0.1, r);
  }
  t = clamp((t - 0.5) * uContrast + 0.5 + uLift, 0.0, 1.0);
  if (uSteps > 0.0) {
    float s = t * uSteps;
    t = (floor(s) + smoothstep(0.5 - uSoftness * 0.5, 0.5 + uSoftness * 0.5, fract(s))) / uSteps;
  }
  vec3 color = ramp(t);
  float edge = length(q - 0.5) / 0.70710678;
  color *= 1.0 - uVignette * smoothstep(0.35, 1.0, edge);
  color += bgGrain(q) * (0.008 + uGrain * 0.05);
  bgOut(base, color, 1.0);
}`

const shape = { group: 'Форма', closed: true }
const view = { group: 'Вид', closed: true }
const motion = { group: 'Движение', closed: true }
const colors = ['#04051A', '#08195E', '#1E5CFF', '#3FD8FF', '#EEF1F6'].map(hex)
const palette = (list: string[]) => Object.fromEntries(list.map((c, i) => [`c${i + 1}`, hex(c)]))

export const bgDeep: EffectDef = {
  type: 'bgDeep',
  name: 'Глубина',
  category: 'Фон',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
    { key: 'mode', label: 'Форма', type: 'select', def: 0, options: ['Лепестки', 'Складки', 'Волны', 'Кольца', 'Спираль', 'Капли'].map((label, value) => ({ value, label })) },
    ...colors.map((def, i) => ({ key: `c${i + 1}`, label: `Цвет ${i + 1}`, type: 'color' as const, def })),
    { key: 'scale', label: 'Масштаб', type: 'percent', min: 0.2, max: 4, step: 0.005, digits: 0, def: 1.15 },
    { key: 'warp', label: 'Искривление', type: 'number', min: 0, max: 5, step: 0.05, digits: 2, def: 2.6 },
    { key: 'speed', label: 'Скорость', type: 'number', min: 0, max: 5, step: 0.01, digits: 2, unit: '/с', def: 1, rate: true },
    { key: 'count', label: 'Лепестков', type: 'number', min: 1, max: 16, step: 1, digits: 0, def: 5, ...shape, when: (v) => [0, 4].includes(Math.round(v.mode)) },
    { key: 'rings', label: 'Колец', type: 'number', min: 1, max: 16, step: 0.5, digits: 1, def: 4, ...shape, when: (v) => [2, 3].includes(Math.round(v.mode)) },
    { key: 'twist', label: 'Закрутка', type: 'number', min: -3, max: 3, step: 0.05, digits: 2, def: 1, ...shape, when: (v) => [0, 4].includes(Math.round(v.mode)) },
    { key: 'stretch', label: 'Вытянуть', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0, ...shape },
    { key: 'cx', label: 'Центр X', type: 'percent', min: -1, max: 2, step: 0.005, digits: 0, def: 0.5, ...shape },
    { key: 'cy', label: 'Центр Y', type: 'percent', min: -1, max: 2, step: 0.005, digits: 0, def: 0.5, ...shape },
    { key: 'contrast', label: 'Контраст', type: 'percent', min: 0.5, max: 2.5, step: 0.005, digits: 0, def: 1.35, ...view },
    { key: 'bands', label: 'Ступени', type: 'number', min: 0, max: 12, step: 1, digits: 0, def: 0, ...view },
    { key: 'softness', label: 'Мягкость ступеней', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5, ...view, when: (v) => v.bands > 0 },
    { key: 'rotation', label: 'Поворот', type: 'angle', step: 1, digits: 0, def: 20, ...view },
    { key: 'lift', label: 'Подъём тёмного', type: 'percent', min: 0, max: 0.5, step: 0.005, digits: 0, def: 0.04, ...view },
    { key: 'grain', label: 'Зерно', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5, ...view },
    { key: 'vignette', label: 'Затемнение краёв', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.85, ...view },
    whereParam(view),
    { key: 'aAmount', label: 'Размах движения', type: 'percent', min: 0, max: 0.5, step: 0.005, digits: 0, def: 0.05, ...motion },
    { key: 'aWaves', label: 'Волн', type: 'number', min: 1, max: 12, step: 1, digits: 0, def: 6, ...motion },
    { key: 'seed', label: 'Зерно: номер', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 27, ...motion },
  ],
  canvas: { center: { x: 'cx', y: 'cy', place: true } },
  presets: [
    { label: 'Бездна', values: {} },
    { label: 'Закат', values: { mode: 1, ...palette(['#12051F', '#4A0E4E', '#B5246B', '#FF7A3D', '#FFE9A8']) } },
    { label: 'Изумруд', values: { mode: 2, ...palette(['#02100C', '#063D2E', '#0E8A68', '#3FE0B5', '#E4FFF6']) } },
    { label: 'Монохром', values: { bands: 6, softness: 0.8, ...palette(['#000000', '#2A2A2A', '#6E6E6E', '#B9B9B9', '#F4F4F4']) } },
    { label: 'Спокойный', values: { warp: 1, contrast: 1, speed: 0.4 } },
    { label: 'Кольца', values: { mode: 3, rings: 3, warp: 1.6 } },
    { label: 'Спираль', values: { mode: 4, count: 4, twist: 2, warp: 0.5, contrast: 1.5 } },
    { label: 'Капли', values: { mode: 5, warp: 1.8, contrast: 1.6 } },
  ],
  neutral: (v) => v.amount <= 0,
  animated: (v) => v.amount > 0 && v.speed > 0 && v.aAmount > 0,
  render(ctx, input, v) {
    if (v.amount <= 0) return input
    const a = v.rotation * Math.PI / 180
    const box = bgBox(ctx, input)
    const mode = Math.round(v.mode)
    return bgPass(ctx, input, v, FRAGMENT, {
      uC1: v.c1, uC2: v.c2, uC3: v.c3, uC4: v.c4, uC5: v.c5, uTurn: [Math.cos(a), Math.sin(a)], uCenter: [(v.cx - 0.5) * box[0], (0.5 - v.cy) * box[1]],
      uCount: mode === 2 || mode === 3 ? v.rings * (mode === 2 ? 1.25 : 1) : Math.round(v.count), uTwist: v.twist, uStretch: v.stretch,
      uScale: v.scale, uWarp: v.warp, uContrast: v.contrast, uSteps: Math.round(v.bands), uSoftness: v.softness,
      uLift: v.lift, uGrain: v.grain, uVignette: v.vignette, uWaveAmp: v.aAmount, uWaves: Math.round(v.aWaves),
      // Фаза волны по кругу 2π: 0,3 радиана в секунду на единицу скорости — медленное дыхание.
      uPhase: (foldPhase(v, 'speed', 2 * Math.PI / 0.3)) * 0.3,
    })
  },
}
