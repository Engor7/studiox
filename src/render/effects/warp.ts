/// «Изгиб»: края цели сжимаются к краю и тянутся по второй оси, там же нарастают размытие, расхождение цвета, шум, затемнение и прозрачность.
/// Середина — вход до байта. Зоны — от цели эффекта: у папки и корректирующего от кадра (то, что за кадром, приходит из запаса),
/// у слоя — от его рамки, на фоне — от рамки слоя, у своей области корректирующего — от неё. Модель и формулы: plan/NOTES.md, «Изгиб».
import { EDGE_GLSL, EDGE_OPTIONS } from './edgeGlsl'
import { HASH_GLSL } from './noiseGlsl'
import { SPECTRUM_GLSL } from './spectrumGlsl'
import type { EffectDef, EffectParam, FxContext, FxValues } from './types'

/** Отсчётов усреднения вдоль оси не больше: сжатие до 8 раз */
const MAX_AVG = 8
/** Отсчётов спектра не больше: шаг между ними — около пикселя, тогда белая линия расходится в сплошную радугу, а не в копии */
const MAX_TAPS = 64
/** Интеграл нарастания по всей зоне G(1): S-образное, S-образное сильнее, Резкое, Плавное (номера — как хранятся в проекте) */
const G1 = [0.5, 0.5, 0.25, 1 / 3]

/**
 * Оси зоны. x — вдоль оси от начала рамки, y — поперёк от её середины, пиксели цели. Нарастание g(t) и его интеграл G(t) — аналитически:
 * отображение s(x) = a + z·(t + (C − 1)·G(t)) монотонно при C > 0, а с g(0) = g'(0) = 0 у границы зоны нет излома.
 */
const ZONES = /* glsl */ `
uniform vec2 uCenter, uHalf, uTurn;
uniform bool uVertical;
uniform float uZone, uC, uS, uY0;
uniform int uEase, uSides;
float ease(float t) {
  t = clamp(t, 0.0, 1.0);
  return uEase == 3 ? t * t : uEase == 0 ? t * t * (3.0 - 2.0 * t) : uEase == 1 ? t * t * t * (t * (t * 6.0 - 15.0) + 10.0) : t * t * t;
}
float easeSum(float t) {
  return uEase == 3 ? t * t * t / 3.0 : uEase == 0 ? t * t * t * (1.0 - 0.5 * t) : uEase == 1 ? t * t * t * t * (t * (t - 3.0) + 2.5) : 0.25 * t * t * t * t;
}
float mainLen() { return 2.0 * (uVertical ? uHalf.y : uHalf.x); }
vec2 toZone(vec2 p) {
  vec2 q = p - uCenter;
  q = vec2(uTurn.x * q.x + uTurn.y * q.y, -uTurn.y * q.x + uTurn.x * q.y);
  if (uVertical) q = q.yx;
  return vec2(q.x + 0.5 * mainLen(), q.y);
}
vec2 fromZone(vec2 z) {
  vec2 q = vec2(z.x - 0.5 * mainLen(), z.y);
  if (uVertical) q = q.yx;
  return uCenter + vec2(uTurn.x * q.x - uTurn.y * q.y, uTurn.y * q.x + uTurn.x * q.y);
}
// Глубина в зоне от её начала к краю, пиксели; side — +1 у конца оси (правый, нижний край), −1 у начала. Вне зон — не больше нуля
float depthIn(float x, out float side) {
  float end = uSides != 1 ? x - (mainLen() - uZone) : -1.0;
  float start = uSides != 2 ? uZone - x : -1.0;
  side = end > 0.0 ? 1.0 : -1.0;
  return max(end, start);
}
// Та же глубина в источнике. За рамкой отображение продолжается с наклоном C: размытию у края нужна картинка дальше
float along(float d) {
  float t = d / uZone;
  float s = t <= 1.0 ? t + (uC - 1.0) * easeSum(t) : 1.0 + (uC - 1.0) * easeSum(1.0) + uC * (t - 1.0);
  return s * uZone;
}
float srcX(float x) {
  float side;
  float d = depthIn(x, side);
  if (d <= 0.0) return x;
  return side > 0.0 ? mainLen() - uZone + along(d) : uZone - along(d);
}`

const WARP = /* glsl */ `
${EDGE_GLSL}
${ZONES}
uniform sampler2D uInput;
uniform vec4 uReal;
uniform int uOutside, uAvg;
uniform bool uShrinkY, uExtend;
vec4 at(vec2 z) {
  return edgeTexture(uInput, fromZone(z) / vec2(textureSize(uInput, 0)), uReal, uOutside);
}
// Пиксель с серединой x собирает отрезок источника [s(x − ½), s(x + ½)]. Линейная выборка сама покрывает около пикселя, поэтому отсчёты
// расходятся только на лишнюю длину отрезка: без сжатия они совпадают. Число отсчётов одно на всю зону — без швов там, где сжатие проходит целое
vec4 footprint(float x, float y, float k) {
  float s0 = srcX(x - 0.5), s1 = srcX(x + 0.5);
  float mid = 0.5 * (s0 + s1), extra = max(s1 - s0 - 1.0, 0.0);
  float sy = uY0 + (y - uY0) / k;
  float ey = uShrinkY ? max(1.0 / k - 1.0, 0.0) : 0.0;
  vec4 sum = vec4(0.0);
  for (int i = 0; i < ${MAX_AVG}; i++) {
    if (i >= uAvg) break;
    float sx = mid + extra * ((float(i) + 0.5) / float(uAvg) - 0.5);
    sum += uShrinkY ? 0.5 * (at(vec2(sx, sy - 0.25 * ey)) + at(vec2(sx, sy + 0.25 * ey))) : at(vec2(sx, sy));
  }
  return sum / float(uAvg);
}
void main() {
  ivec2 ip = ivec2(gl_FragCoord.xy);
  vec2 z = toZone(vUv * vec2(textureSize(uInput, 0)));
  float side;
  float d = depthIn(z.x, side);
  bool inside = z.x >= 0.0 && z.x <= mainLen();
  if (d <= 0.0 || (!inside && !uExtend)) { o = texelFetch(uInput, ip, 0); return; }
  float k = 1.0 + (uS - 1.0) * ease(d / uZone);
  o = footprint(z.x, z.y, k);
}`

/**
 * Цвет — вдоль оси по уже изогнутой картинке: спектр раздвигается на D·g, красный уходит к краю, синий — к середине, как луч через призму.
 * Отсчётов столько, чтобы шаг был около пикселя. Раздвиг делится на разность середин красного и синего по этим отсчётам: R − B ровно D·g.
 */
const COLOR = /* glsl */ `
${SPECTRUM_GLSL}
${ZONES}
uniform sampler2D uSharp;
uniform float uD;
void main() {
  ivec2 ip = ivec2(gl_FragCoord.xy);
  vec2 size = vec2(textureSize(uSharp, 0));
  vec2 z = toZone(vUv * size);
  float side;
  float d = depthIn(z.x, side);
  float spread = d > 0.0 ? uD * ease(d / uZone) : 0.0;
  if (spread <= 0.0) { o = texelFetch(uSharp, ip, 0); return; }
  int n = int(clamp(ceil(spread * 1.5) + 1.0, 2.0, ${MAX_TAPS}.0));
  float mr = 0.0, wr = 0.0;
  for (int i = 0; i < ${MAX_TAPS}; i++) {
    if (i >= n) break;
    float s = (float(i) + 0.5) / float(n), r = spectrum(s).r;
    mr += s * r; wr += r;
  }
  // Синий — зеркало красного: середины на mr/wr и 1 − mr/wr
  float scale = spread / max(1.0 - 2.0 * mr / wr, 1e-3);
  vec2 dir = (fromZone(z + vec2(side, 0.0)) - fromZone(z)) / size;
  vec3 rgb = vec3(0.0), cover = vec3(0.0), total = vec3(0.0);
  for (int i = 0; i < ${MAX_TAPS}; i++) {
    if (i >= n) break;
    float s = (float(i) + 0.5) / float(n);
    vec3 w = spectrum(s);
    vec4 c = texture(uSharp, vUv + dir * (s - 0.5) * scale);
    rgb += c.rgb * w;
    cover += c.a * w;
    total += w;
  }
  // Каналы пришли из разных мест, у каждого своя альфа. Общая — наибольшая: цвет остаётся премультиплированным, кайма видна и над пустотой
  vec3 a = cover / total;
  o = vec4(rgb / total, max(a.r, max(a.g, a.b)));
}`

const FINAL = /* glsl */ `
${HASH_GLSL}
${ZONES}
uniform sampler2D uInput, uSharp, uL1, uL2, uL3;
uniform float uBlur, uBlurStart, uNoise, uNoiseSize, uPx, uDark, uFade;
uniform bool uNoiseColor;
uniform uint uTick, uSeed;
void main() {
  ivec2 ip = ivec2(gl_FragCoord.xy);
  vec2 p = vUv * vec2(textureSize(uInput, 0));
  vec2 z = toZone(p);
  float side;
  float d = depthIn(z.x, side);
  if (d <= 0.0 || z.x < 0.0 || z.x > mainLen()) { o = texelFetch(uInput, ip, 0); return; }
  float t = d / uZone, g = ease(t);
  vec4 c = texelFetch(uSharp, ip, 0);
  float sigma = uBlur > 0.0 ? uBlur * ease((t - uBlurStart) / (1.0 - uBlurStart)) : 0.0;
  if (sigma > 0.0) {
    // Уровни σ/3, 2σ/3, σ. Смесь соседних — с той же дисперсией, что у нужного σ: ширина перехода растёт ровно по σ(t)
    float f = min(3.0 * sigma / uBlur, 3.0);
    float l = min(floor(f), 2.0);
    vec4 lo = l < 0.5 ? c : l < 1.5 ? texelFetch(uL1, ip, 0) : texelFetch(uL2, ip, 0);
    vec4 hi = l < 0.5 ? texelFetch(uL1, ip, 0) : l < 1.5 ? texelFetch(uL2, ip, 0) : texelFetch(uL3, ip, 0);
    c = mix(lo, hi, (f * f - l * l) / (2.0 * l + 1.0));
  }
  if (uNoise > 0.0 && c.a > 0.0) {
    // Сетка шума — в единицах слоя от середины рамки: при любом качестве кадра та же
    ivec2 cell = ivec2(floor((p - uCenter) / (uNoiseSize * uPx)));
    vec3 h = vec3(pcg(uvec3(uint(cell.x), uint(cell.y), uTick * 7919u + uSeed))) / 4294967296.0;
    vec3 d = ((uNoiseColor ? h : vec3(h.x)) - 0.5) * (uNoise * g * c.a);
    // Зерно ложится «Перекрытием»: чистые чёрный и белый оно не трогает, на пустом тёмном фоне зерна нет — только на изображении.
    // Сила ещё и ∝ покрытию: на ореоле размытия и цветной кайме над пустотой оно гаснет вместе с ними
    vec3 b = clamp(c.rgb / c.a, 0.0, 1.0);
    b = mix(b * (1.0 + 2.0 * d), b + 2.0 * d * (1.0 - b), step(0.5, b));
    c.rgb = clamp(b, 0.0, 1.0) * c.a;
  }
  c.rgb *= 1.0 - uDark * g;
  o = c * (1.0 - uFade * g);
}`

const zones = { group: 'Зоны', closed: true }
const finish = { group: 'Отделка', closed: true }

const PARAMS: EffectParam[] = [
  { key: 'axis', label: 'Ось', type: 'select', min: 0, max: 1, def: 0, options: [{ value: 0, label: 'Слева и справа' }, { value: 1, label: 'Сверху и снизу' }] },
  { key: 'zone', label: 'Ширина зоны', type: 'percent', min: 0, max: 0.5, step: 0.001, digits: 1, def: 0.08 },
  { key: 'compress', label: 'Сжатие', type: 'percent', min: 0.25, max: 8, step: 0.01, digits: 0, def: 3.5 },
  { key: 'stretch', label: 'Растяжка', type: 'percent', min: 0.5, max: 3, step: 0.005, digits: 0, def: 1.2 },
  { key: 'blur', label: 'Размытие', type: 'number', min: 0, max: 200, step: 0.25, digits: 1, def: 12 },
  { key: 'color', label: 'Цвет', type: 'number', min: 0, max: 200, step: 0.25, digits: 1, def: 4 },
  { key: 'noise', label: 'Шум', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.06 },
  { key: 'sides', label: 'Края', type: 'select', min: 0, max: 2, def: 0, options: [{ value: 0, label: 'Оба' }, { value: 1, label: 'Левый · верхний' }, { value: 2, label: 'Правый · нижний' }], ...zones },
  // Плавное (t²) — по умолчанию: изгиб начинается мягко и круче всего у самого края, без полки. S-образные насыщаются к краю — край ровный, потом подъём, потом снова ровно
  { key: 'ease', label: 'Нарастание', type: 'select', min: 0, max: 3, def: 3, options: [{ value: 3, label: 'Плавное' }, { value: 0, label: 'S-образное' }, { value: 1, label: 'S-образное сильнее' }, { value: 2, label: 'Резкое' }], ...zones },
  { key: 'center', label: 'Центр растяжки', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5, ...zones },
  { key: 'blurStart', label: 'Начало размытия', type: 'percent', min: 0, max: 0.95, step: 0.005, digits: 0, def: 0.35, ...zones },
  { key: 'outside', label: 'За краем', type: 'select', min: 0, max: 2, def: 0, options: EDGE_OPTIONS, ...zones },
  { key: 'noiseSize', label: 'Размер шума', type: 'number', min: 0.25, max: 50, step: 0.25, digits: 2, def: 1, ...finish },
  { key: 'noiseColor', label: 'Цвет шума', type: 'select', min: 0, max: 1, def: 0, options: [{ value: 0, label: 'Серый' }, { value: 1, label: 'Цветной' }], ...finish },
  { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...finish },
  { key: 'darken', label: 'Затемнение', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...finish },
  { key: 'fade', label: 'Прозрачность', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...finish },
]

// Числа сняты с образцов (plan/JOURNAL.md, W2): зона около 8% ширины, размытие со второй трети зоны, растяжка у края 1,2
const PRESETS: EffectDef['presets'] = [
  { label: 'Сжатие краёв', values: {} },
  { label: 'Призма по краям', values: { compress: 4, stretch: 1.25, blur: 14, blurStart: 0.3, color: 22, noise: 0.08 } },
  { label: 'Растяжка вверх-вниз', values: { zone: 0.12, compress: 1, stretch: 1.4, blur: 8, blurStart: 0.4, color: 0, noise: 0 } },
]

const idle = (v: FxValues) => v.zone <= 0 || (v.compress === 1 && v.stretch === 1 && v.blur <= 0 && v.color <= 0 && v.noise <= 0 && v.darken <= 0 && v.fade <= 0)
const turn = (deg: number): [number, number] => [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)]

/** Рамка зон в пикселях цели: на фоне — рамка слоя, у своей области корректирующего — она, иначе — сам слой или кадр */
function zoneBox(ctx: FxContext, w: number, h: number) {
  if (ctx.cover && ctx.anchor) return ctx.anchor
  if (ctx.beneath && ctx.region) return ctx.region
  const r = ctx.rect
  return { x: (r[0] + r[2] / 2) * w, y: (r[1] + r[3] / 2) * h, width: r[2] * w, height: r[3] * h, rotation: 0 }
}

/** Насколько растяжка выводит картинку за рамку поперёк оси: у края рамки точка уходит от линии центра в S раз */
const spill = (v: FxValues, across: number) => Math.max(0, v.stretch - 1) * across * (0.5 + Math.abs(v.center - 0.5))

export const warp: EffectDef = {
  type: 'warp',
  name: 'Изгиб',
  category: 'Стилизация',
  canvas: { zones: { width: 'zone', axis: 'axis', sides: 'sides' } },
  params: PARAMS,
  presets: PRESETS,
  // Слою: растяжка выводит его края поперёк оси за рамку, размытие — ещё на 3σ
  pad: (v, box) => (idle(v) ? 0 : spill(v, v.axis >= 0.5 ? box.width : box.height) + v.blur * 3 + 2),
  // Папке и корректирующему: сжатие берёт картинку из-за края кадра на z·W·(C − 1)·G(1), сжатая растяжка (S < 1) — из-за верха и низа
  overscan(v, px, frame) {
    if (idle(v)) return 0
    const vertical = v.axis >= 0.5
    const main = vertical ? frame.height : frame.width
    const across = vertical ? frame.width : frame.height
    const c = Math.max(1, v.compress)
    const along = v.zone * main * (c - 1) * G1[Math.round(v.ease)] + c * (v.blur * 3 + v.color) * px
    const out = v.stretch < 1 ? across * (0.5 + Math.abs(v.center - 0.5)) * (1 / v.stretch - 1) : 0
    return Math.max(along, out + v.blur * 3 * px) + 2
  },
  animated: (v) => !idle(v) && v.noise > 0,
  neutral: idle,
  render(ctx, input, v) {
    if (idle(v)) return input
    const box = zoneBox(ctx, input.width, input.height)
    const vertical = v.axis >= 0.5
    const r = ctx.rect
    // У слоя вдоль оси за рамкой — правило «За краем», поперёк — его пустой запас: растянутый край слоя уходит в прозрачность.
    // У папки за окном запаса пусто по-настоящему: фото, которого нет, не появляется отражением
    const real = ctx.layer ? (vertical ? [-8, r[1], 9, r[1] + r[3]] : [r[0], -8, r[0] + r[2], 9]) : ctx.real
    const outside = ctx.bounded && !ctx.layer ? 2 : Math.round(v.outside)
    const geometry = {
      uCenter: [box.x, box.y],
      uHalf: [box.width / 2, box.height / 2],
      uTurn: turn(box.rotation),
      uVertical: vertical,
      uZone: Math.min(0.5, v.zone) * (vertical ? box.height : box.width),
      uC: v.compress,
      uS: v.stretch,
      uY0: (v.center - 0.5) * (vertical ? box.width : box.height),
      uEase: Math.round(v.ease),
      uSides: Math.round(v.sides),
    }
    const px = ctx.pxPerUnit
    const blur = v.blur * px
    const sharp = ctx.pass(WARP, {
      uInput: input,
      ...geometry,
      uReal: real,
      uOutside: outside,
      uAvg: Math.min(MAX_AVG, Math.max(1, Math.ceil(v.compress - 1e-6))),
      uShrinkY: v.stretch < 1,
      // Размытию и цвету у края рамки нужна картинка и за ней: отображение продолжается, лишнее срежет последний проход
      uExtend: blur > 0 || v.color > 0,
    })
    if (blur <= 0 && v.color <= 0 && v.noise <= 0 && v.darken <= 0 && v.fade <= 0) return sharp
    const colored = v.color > 0 ? ctx.pass(COLOR, { uSharp: sharp, ...geometry, uD: v.color * px }) : sharp
    const [l1, l2, l3] = blur > 0 ? [1, 2, 3].map((l) => ctx.blur(colored, (blur * l) / 3)) : [colored, colored, colored]
    return ctx.pass(FINAL, {
      uInput: input,
      uSharp: colored,
      uL1: l1,
      uL2: l2,
      uL3: l3,
      ...geometry,
      uBlur: blur,
      uBlurStart: v.blurStart,
      uNoise: v.noise,
      uNoiseSize: v.noiseSize,
      uPx: px,
      uNoiseColor: v.noiseColor >= 0.5,
      uTick: Math.max(0, ctx.frame),
      uSeed: Math.floor(v.seed),
      uDark: v.darken,
      uFade: v.fade,
    })
  },
}
