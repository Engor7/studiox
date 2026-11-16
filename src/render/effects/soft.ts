/// «Мягкость»: смягчающий фильтр, как диффузионный (Pro-Mist) на объективе. Свет считается в линейном пространстве:
/// «Дымка» — размытая копия светлее кадра ложится поверх только там, где светлее (тёмное не мылится, светлое расползается в туман),
/// «Свечение» — яркое светит мягким ореолом с плотным ядром и длинным хвостом. Сверху — поднятые тени, контраст, насыщенность и тепло.
/// «Сила» ведёт всё сразу: 0 — кадр до байта.
import type { EffectDef, FxImage } from './types'
import { COLOR_GLSL } from './colorMath'
import { EXTEND } from './edges'

/** Вид на чёрном в линейном свете: у непрозрачного это сам кадр, у текста — свет формы. */
const LIN = /* glsl */ `
uniform sampler2D uInput;
${COLOR_GLSL}
void main() {
  vec4 c = texture(uInput, vUv);
  o = vec4(toLin(c.rgb), c.a);
}`

/** Яркое: мягкий порог по самому яркому каналу. */
const LIGHT = /* glsl */ `
uniform sampler2D uLin;
uniform float uThresh;
${COLOR_GLSL}
void main() {
  vec4 c = texture(uLin, vUv);
  float y = maxOf(c.rgb);
  float k = 0.5 * min(uThresh, 1.0 - uThresh) + 0.02;
  float m = smoothstep(uThresh - k, uThresh + k, y);
  o = vec4(c.rgb * m, c.a * m);
}`

const COMPOSE = /* glsl */ `
uniform sampler2D uInput, uHaze, uCore, uTail;
uniform float uHazeMix, uBloom, uLift, uContrast, uSat, uWarm;
uniform bool uSolid;
${COLOR_GLSL}
// Свет прибавляется с насыщением к белому: малая прибавка — та же, большая не выгорает плоским пятном, своё яркое не сжимается
vec3 addLight(vec3 base, vec3 glow) {
  vec3 room = max(1.0 - base, 1e-4);
  return base + room * (1.0 - exp(-glow / room));
}
void main() {
  vec4 c = texture(uInput, vUv);
  vec3 x = toLin(c.rgb);
  vec4 h = texture(uHaze, vUv);
  // Дымка — «Светлее» с размытой копией: тени и края не размываются в серое, свет заходит в тёмное
  x = mix(x, max(x, h.rgb), uHazeMix);
  vec3 glow = (texture(uCore, vUv).rgb * 0.4 + texture(uTail, vUv).rgb * 0.6) * uBloom;
  x = addLight(x, glow);
  vec3 rgb = toEnc(x);
  float a = c.a;
  if (!uSolid) {
    // Прозрачный слой: свет выходит за форму, альфа растёт вместе с ним
    a = min(1.0, max(a, maxOf(rgb)));
    rgb = min(rgb, vec3(a));
  }
  // Цвет — без премультипликации: тени поднимаются только внутри слоя
  vec3 e = a > 1e-5 ? rgb / a : vec3(0.0);
  vec3 l = toLin(e);
  l *= vec3(1.0 + 0.10 * uWarm, 1.0 + 0.01 * uWarm, 1.0 - 0.12 * uWarm);
  e = toEnc(l);
  e = 0.5 + (e - 0.5) * uContrast;
  e = uLift + e * (1.0 - uLift);
  e = mix(vec3(lum(e)), e, uSat);
  e = clamp(e, 0.0, 1.0);
  o = vec4(e * a, a);
}`

export const soft: EffectDef = {
  type: 'soft',
  name: 'Мягкость',
  category: 'Стилизация',
  presets: [
    { label: 'Мягкое', values: {} },
    { label: 'Лёгкое', values: { amount: 0.35, haze: 0.4, bloom: 0.35, radius: 30, lift: 0.03, contrast: 0.95, sat: 1, warm: 0.05 } },
    { label: 'Мечта', values: { amount: 1, haze: 0.85, bloom: 0.9, radius: 70, thresh: 0.45, lift: 0.1, contrast: 0.8, sat: 0.85, warm: 0.25 } },
    { label: 'Pro-Mist', values: { amount: 0.8, haze: 0.35, bloom: 1, radius: 55, thresh: 0.6, lift: 0.02, contrast: 0.92, sat: 0.95, warm: 0 } },
    { label: 'Тёплая плёнка', values: { amount: 0.8, haze: 0.5, bloom: 0.6, radius: 45, lift: 0.08, contrast: 0.88, sat: 0.9, warm: 0.6 } },
    { label: 'Холодное утро', values: { amount: 0.8, haze: 0.65, bloom: 0.5, radius: 50, lift: 0.07, contrast: 0.85, sat: 0.8, warm: -0.5 } },
  ],
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, def: 0.7 },
    { key: 'haze', label: 'Дымка', type: 'percent', min: 0, max: 1, def: 0.55 },
    { key: 'bloom', label: 'Свечение', type: 'percent', min: 0, max: 2, def: 0.6 },
    { key: 'radius', label: 'Радиус', type: 'number', min: 0, max: 300, step: 0.5, digits: 1, def: 40 },
    { key: 'thresh', label: 'Порог свечения', type: 'percent', min: 0, max: 1, def: 0.55 },
    { key: 'lift', label: 'Поднять тени', type: 'percent', min: 0, max: 0.3, def: 0.05, group: 'Цвет' },
    { key: 'contrast', label: 'Контраст', type: 'percent', min: 0.5, max: 1.5, def: 0.9, group: 'Цвет' },
    { key: 'sat', label: 'Насыщенность', type: 'percent', min: 0, max: 2, def: 0.92, group: 'Цвет' },
    { key: 'warm', label: 'Тепло', type: 'percent', min: -1, max: 1, def: 0.12, group: 'Цвет' },
  ],
  // На тексте и фигурах вся форма яркая: порог ниже, чтобы светилась она, а не только белое
  defaults: (t): Record<string, number> => (t.solid ? {} : { thresh: 0.2 }),
  neutral: (v) => !v.amount,
  // Хвост свечения виден до ~3σ. У непрозрачного слоя свет за край не выходит, но запас не мешает
  pad: (v) => (v.amount ? v.radius * 3 + 2 : 0),
  render(ctx, input, v) {
    if (!v.amount) return input
    const sigma = v.radius * ctx.pxPerUnit
    const solid = ctx.solid
    // Непрозрачный слой размывается с повтором края: иначе по краю кадра темнеет кайма
    const whole = ctx.rect[0] <= 0 && ctx.rect[1] <= 0 && ctx.rect[0] + ctx.rect[2] >= 1 && ctx.rect[1] + ctx.rect[3] >= 1
    const src = solid ? ctx.extend(whole ? input : ctx.pass(EXTEND, { uInput: input, uRect: ctx.rect }), 1) : input
    const lin = ctx.pass(LIN, { uInput: src })
    const blur = (img: FxImage, s: number) => (s < 0.2 ? img : ctx.blur(img, s, !solid))
    const haze = blur(lin, sigma * 0.5)
    const light = ctx.pass(LIGHT, { uLin: lin, uThresh: v.thresh })
    const core = blur(light, sigma * 0.25)
    const tail = blur(light, sigma)
    const a = v.amount
    return ctx.pass(COMPOSE, {
      uInput: input,
      uHaze: haze,
      uCore: core,
      uTail: tail,
      uHazeMix: v.haze * a,
      uBloom: v.bloom * a,
      uLift: v.lift * a,
      uContrast: 1 + (v.contrast - 1) * a,
      uSat: 1 + (v.sat - 1) * a,
      uWarm: v.warm * a,
      uSolid: solid,
    })
  },
}
