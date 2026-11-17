/// «Бензин»: тёмная поверхность с радужными разводами, как плёнка бензина на воде; разводы текут и закручиваются вокруг точки.
/// Цвет — радуга тонкой плёнки по «толщине» слоя, видна она на склонах толщины, поэтому остаются ленты, а не радуга во весь кадр.
/// «Плёнка поверх» кладёт ту же радугу экраном на картинку слоя и чуть сдвигает её по склону толщины.
import { BG_GLSL, bgPass, foldPhase, hex, whereParam } from './bgCommon'
import type { EffectDef } from './types'

const FRAGMENT = /* glsl */ `
${BG_GLSL}
uniform vec2 uFlow, uStir;
uniform vec4 uBg, uF1, uF2, uF3, uF4, uF5;
uniform float uScale, uBands, uDark, uWarp, uSat, uShine, uRefract, uStirAmount, uStirSize;
uniform int uMode;

// Цвета плёнки по мере роста толщины, по кругу: после пятого снова первый, поэтому шва нет.
vec3 film(float t) {
  vec3 c[6] = vec3[6](uF1.rgb, uF2.rgb, uF3.rgb, uF4.rgb, uF5.rgb, uF1.rgb);
  float s = fract(t) * 5.0;
  int i = int(floor(s));
  return mix(c[i], c[i + 1], smoothstep(0.0, 1.0, fract(s)));
}
vec2 swirl(vec2 p) {
  vec2 d = (p - uStir) / min(uBox.x, uBox.y);
  float a = uStirAmount * 4.0 * exp(-dot(d, d) / (uStirSize * uStirSize));
  float c = cos(a), s = sin(a);
  return uStir + mat2(c, s, -s, c) * (p - uStir);
}
float thickness(vec2 p) {
  vec2 x = swirl(p) / uScale;
  x += (vec2(fbm(x + uFlow, 51u), fbm(x - uFlow + 5.2, 52u)) - 0.5) * uWarp;
  x += (vec2(fbm(x + uFlow.yx + 1.7, 53u), fbm(x + 9.2, 54u)) - 0.5) * uWarp;
  return fbm(x, 55u);
}
void main() {
  vec4 base = texture(uInput, vUv);
  vec2 q = bgQ();
  vec2 p = bgPoint(q);
  float d = thickness(p);
  vec2 grad = vec2(thickness(p + vec2(2.0, 0.0)) - d, thickness(p + vec2(0.0, 2.0)) - d) * 0.5;
  vec3 iri = film(d * uBands);
  iri = mix(vec3(dot(iri, vec3(0.299, 0.587, 0.114))), iri, uSat);
  // Склон толщины в шуме на единицу размера разводов: пологие места тёмные, крутые — радужные ленты.
  float seen = smoothstep(0.4, 2.0, length(grad) * uScale);
  float mask = mix(1.0, seen * seen, uDark);
  if (uMode == 1) {
    // Сдвиг по склону толщины в единицах слоя переводится в доли цели.
    vec2 shift = vec2(grad.x, -grad.y) * uScale * uRefract * 0.01 * uRect.zw / uBox;
    vec4 src = texture(uInput, vUv + shift);
    vec3 rgb = src.a > 0.0 ? src.rgb / src.a : vec3(0.0);
    vec3 film = iri * mask * uAmount;
    rgb += (1.0 - rgb) * film;
    o = vec4(rgb * src.a, src.a);
    return;
  }
  // Плёнка лежит на «Цвете фона»; прозрачный фон оставляет одни разводы поверх того, что ниже.
  vec3 film = iri * mask + uShine * 0.2 * mask * mask * mask;
  float alpha = mask + uBg.a * (1.0 - mask);
  vec3 color = (film + uBg.rgb * uBg.a * (1.0 - mask)) / max(alpha, 1e-4);
  color += bgGrain(q) * 0.012;
  bgOut(base, color, alpha);
}`

const colors = { group: 'Цвета', closed: true }
const view = { group: 'Вид', closed: true }
// Как у настоящей плёнки: золото, пурпур, синий, бирюза, зелень.
const FILM = ['#FFC252', '#DB42B8', '#4D52FF', '#29CCEB', '#6BF080'].map(hex)
const palette = (list: string[]) => Object.fromEntries(list.map((c, i) => [`f${i + 1}`, hex(c)]))
const stir = { group: 'Помешивание', closed: true }

export const petrol: EffectDef = {
  type: 'petrol',
  name: 'Бензин',
  category: 'Фон',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
    { key: 'mode', label: 'Режим', type: 'select', def: 0, options: ['Фон', 'Плёнка поверх'].map((label, value) => ({ value, label })) },
    { key: 'scale', label: 'Размер разводов', type: 'number', min: 50, max: 5000, step: 1, digits: 0, def: 500 },
    { key: 'bands', label: 'Переливов', type: 'number', min: 0.5, max: 8, step: 0.1, digits: 1, def: 2.5 },
    { key: 'flow', label: 'Течение', type: 'number', min: 0, max: 3, step: 0.01, digits: 2, unit: '/с', def: 0.15, rate: true },
    { key: 'dark', label: 'Тёмная основа', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.85 },
    { key: 'bg', label: 'Цвет фона', type: 'color', def: [0.02, 0.02, 0.03, 1], when: (v) => Math.round(v.mode) === 0 },
    ...FILM.map((def, i) => ({ key: `f${i + 1}`, label: `Цвет ${i + 1}`, type: 'color' as const, def, ...colors })),
    { key: 'warp', label: 'Закрученность', type: 'number', min: 0, max: 3, step: 0.05, digits: 2, def: 1.1, ...view },
    { key: 'sat', label: 'Насыщенность', type: 'percent', min: 0, max: 1.5, step: 0.005, digits: 0, def: 1, ...view },
    { key: 'shine', label: 'Отсвет', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.3, ...view },
    { key: 'refract', label: 'Искажение картинки', type: 'number', min: 0, max: 200, step: 1, digits: 0, def: 30, ...view, when: (v) => Math.round(v.mode) === 1 },
    { ...whereParam(view), when: (v) => Math.round(v.mode) === 0 },
    { key: 'stir', label: 'Помешивание', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 0, ...stir },
    { key: 'stirSize', label: 'Размер', type: 'percent', min: 0.05, max: 1, step: 0.005, digits: 0, def: 0.3, ...stir },
    { key: 'cx', label: 'Точка X', type: 'percent', min: -1, max: 2, step: 0.005, digits: 0, def: 0.5, ...stir },
    { key: 'cy', label: 'Точка Y', type: 'percent', min: -1, max: 2, step: 0.005, digits: 0, def: 0.5, ...stir },
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...stir },
  ],
  canvas: { center: { x: 'cx', y: 'cy', r: 'stirSize', place: true } },
  presets: [
    { label: 'Бензин', values: {} },
    { label: 'Перламутр', values: { dark: 0.1, sat: 0.5, bands: 1.5 } },
    { label: 'Нефть', values: { dark: 1, bands: 4, scale: 300 } },
    { label: 'Мыльный пузырь', values: { dark: 0, sat: 0.8, scale: 900, warp: 2.5 } },
    { label: 'Золото', values: palette(['#FFE29A', '#F2A93B', '#C2562E', '#7A2E5C', '#F7D774']) },
    { label: 'Холодный', values: palette(['#9AF0FF', '#3A7BFF', '#7B4DFF', '#2BD9C2', '#E6F7FF']) },
    { label: 'Розовый', values: palette(['#FF9AD5', '#C04DFF', '#FF6B8B', '#FFD1E8', '#8A5CFF']) },
    { label: 'На синем', values: { bg: [0.03, 0.07, 0.2, 1], dark: 0.9 } },
    { label: 'Без фона', values: { bg: [0, 0, 0, 0], dark: 1 } },
    { label: 'Плёнка на фото', values: { mode: 1, amount: 0.5 } },
  ],
  neutral: (v) => v.amount <= 0,
  animated: (v) => v.amount > 0 && v.flow > 0,
  render(ctx, input, v) {
    if (v.amount <= 0) return input
    // Течение — шум сдвигается по кругу и возвращается: фаза свёрнута по обороту.
    const turn = foldPhase(v, 'flow', 2 * Math.PI)
    const box = [ctx.rect[2] * input.width / ctx.pxPerUnit, ctx.rect[3] * input.height / ctx.pxPerUnit]
    return bgPass(ctx, input, v, FRAGMENT, {
      uFlow: [0.8 * Math.cos(turn), 0.8 * Math.sin(turn)],
      uStir: [(v.cx - 0.5) * box[0], (0.5 - v.cy) * box[1]], uStirAmount: v.stir, uStirSize: v.stirSize,
      uScale: v.scale, uBands: v.bands, uDark: v.dark, uWarp: v.warp, uSat: v.sat, uShine: v.shine, uRefract: v.refract,
      uMode: Math.round(v.mode), uBg: v.bg, uF1: v.f1, uF2: v.f2, uF3: v.f3, uF4: v.f4, uF5: v.f5,
    })
  },
}
