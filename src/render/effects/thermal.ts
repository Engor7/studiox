/// Термокарта: цвет следует размытому силуэту букв или яркости изображения. Движется температура самого содержимого, не фоновый градиент.
/// Переход собирает и плавит сам силуэт; время — интеграл скорости, все фазы свёрнуты в JS double до передачи в WebGL.
import { HASH_GLSL } from './noiseGlsl'
import { REVEAL_GLSL, revealUniforms } from './reveal'
import type { EffectDef, EffectParam, FxValues } from './types'

const PALETTES = [
  { label: 'Термальная', colors: ['#ff36ba', '#ff6328', '#fff5a4', '#35cfff', '#123ea1', '#081d45'] },
  { label: 'Поп', colors: ['#ff89bd', '#ff51b8', '#e992e2', '#bba5ff', '#9878ed', '#7147b0'] },
  { label: 'Пламя', colors: ['#cf174a', '#ff461c', '#ffa62c', '#fff2bc', '#a84530', '#261329'] },
  { label: 'Океан', colors: ['#8f62ff', '#508cff', '#bef9ff', '#43e2d1', '#08799e', '#071d48'] },
  { label: 'Кислота', colors: ['#c33cff', '#ff50cf', '#f7ffb3', '#b7ff31', '#23ad73', '#102c36'] },
  { label: 'Хром', colors: ['#b9c5ef', '#f5f8ff', '#929eb8', '#e1e8f2', '#4b5a78', '#151e30'] },
]
const OWN = PALETTES.length
const own = (v: FxValues) => Math.round(v.palette) === OWN
const TAU = Math.PI * 2
const wrap = (n: number) => ((n % 1) + 1) % 1
const hex = (h: string) => { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255, 1] }

// Максимальная альфа отделяет прозрачность материала от покрытия края. Порог «почти любая альфа» раздувал глиф на полпикселя
// при каждой плотности растра: после уменьшения 4K контур съезжал относительно Full HD
const LIGHT = /* glsl */ `
float lightness(vec4 c) {
  return dot(c.rgb, vec3(0.2126, 0.7152, 0.0722)) / max(c.a, 1e-6);
}`

// В той же пирамиде считаем среднее и дисперсию яркости с весом по альфе.
// Объединяем дисперсии напрямую: разность двух моментов в RGBA16F шумит на однотонном белом.
const PEAK = /* glsl */ `
${LIGHT}
uniform sampler2D uInput;
uniform bool uFirst;
void main() {
  ivec2 size = textureSize(uInput, 0), p = ivec2(gl_FragCoord.xy) * 2;
  vec4 samples[4];
  float weight = 0.0, sum = 0.0, peak = 0.0;
  for (int i = 0; i < 4; i++) {
    ivec2 at = p + ivec2(i % 2, i / 2);
    vec4 c = all(lessThan(at, size)) ? texelFetch(uInput, at, 0) : vec4(0.0);
    if (uFirst) c = vec4(lightness(c), 0.0, c.a, c.a);
    samples[i] = c;
    weight += c.b;
    sum += c.r * c.b;
    peak = max(peak, c.a);
  }
  float mean = sum / max(weight, 1e-8), variance = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 c = samples[i];
    float d = c.r - mean;
    variance += c.b * (c.g + d * d);
  }
  o = vec4(mean, variance / max(weight, 1e-8), weight * 0.25, peak);
}`

const FIELD = /* glsl */ `
${LIGHT}
uniform sampler2D uInput, uPeak;
void main() {
  vec4 c = texture(uInput, vUv);
  float shape = c.a / max(texelFetch(uPeak, ivec2(0), 0).a, 1e-6);
  o = vec4(lightness(c) * shape, shape, 0.0, c.a);
}`

const FRAGMENT = /* glsl */ `
${HASH_GLSL}
${REVEAL_GLSL}
${LIGHT}
uniform sampler2D uInput, uField, uSoftInput, uPeak;
uniform int uSource;
uniform vec4 uRect;
uniform vec2 uSize, uBox, uDir, uClock, uOffset;
uniform vec4 uPal[6];
uniform float uAmount, uTone, uScale, uSoft, uGrain, uTravel, uPx, uVariation, uHalo, uColorScale, uColorAmount;
uniform int uMove;
uniform bool uColorOn;
uniform ivec2 uColorI;
uniform vec2 uColorF;
const float TAU = 6.28318530718;
vec4 temperature(float t) {
  float p = clamp(t, 0.0, 1.0) * 5.0;
  int i = min(int(floor(p)), 4);
  float f = mix(p - float(i), smoothstep(0.0, 1.0, p - float(i)), uSoft);
  return mix(uPal[i], uPal[i + 1], f);
}
float colorFlow(vec2 p) {
  vec2 q = vec2(dot(p, uDir), dot(p, vec2(-uDir.y, uDir.x))) * TAU / uScale + uOffset;
  float t = uClock.x, w = uClock.y;
  float base = q.x * 0.065 + q.y * 0.035;
  // Все изгибы относятся к координатам цвета. Силуэт всегда читается из несмещённого исходника
  if (uMove == 4) return uClock.x / TAU;
  float moving;
  if (uMove == 0) moving = base + 0.19 * sin(q.x * 0.48 + 0.8 * sin(q.y * 0.5 - t) + t) + 0.16 * cos(q.y * 0.6 + t);
  else if (uMove == 1) moving = 0.5 + 0.24 * sin(q.x * 0.38 + t) + 0.22 * cos(q.y * 0.46 - t) + 0.12 * sin((q.x + q.y) * 0.33 + w);
  else if (uMove == 2) {
    vec2 center = q + vec2(sin(t) * 0.8, 3.0 + cos(t) * 0.7);
    float angle = dot(center, center) > 0.0 ? atan(center.y, center.x) : 0.0;
    moving = angle / TAU + t / TAU + 0.15 * sin(length(center) * 0.65 - t);
  } else {
    vec2 turn = vec2(cos(t), sin(t));
    moving = dot(q, turn) * 0.09 + 0.14 * sin(dot(q, vec2(-turn.y, turn.x)) * 0.55 + w) + t / TAU;
  }
  return moving;
}
float dyeHash(ivec2 cell, uint salt) {
  return hash01(pcg(uvec3(uvec2(cell), uRvSeed * 747796405u + salt)).x);
}
float dyeNoise(vec2 p, ivec2 base, uint salt) {
  ivec2 cell = ivec2(floor(p)) + base;
  vec2 f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(dyeHash(cell, salt), dyeHash(cell + ivec2(1, 0), salt), f.x), mix(dyeHash(cell + ivec2(0, 1), salt), dyeHash(cell + ivec2(1, 1), salt), f.x), f.y);
}
float colorCloud(vec2 p) {
  vec2 q = p / uColorScale - uColorF;
  ivec2 base = -uColorI;
  vec2 bend = vec2(dyeNoise(q, base, 31u), dyeNoise(q, base, 47u)) - 0.5;
  // Мягкие двумерные области: без одномерного фронта, повторяющихся полос и синусоидальной раскраски
  float n = 0.8 * dyeNoise(q + bend * 1.2, base, 67u) + 0.2 * dyeNoise(q * 2.0 + 3.7, base * 2, 71u);
  return smoothstep(0.3, 0.85, n);
}
void main() {
  vec4 src = texture(uInput, vUv);
  vec2 q = (vUv - uRect.xy) / uRect.zw;
  vec2 p = ((vUv - uRect.xy) * uSize - uBox * 0.5) / uPx;
  float order = revealOrder(q, revealNoise(q));
  float show = smoothstep(0.0, 1.0, revealLocal(uRvIn, order));
  float take = smoothstep(0.0, 1.0, revealLocal(uRvOut, order));
  if (show <= 0.0) { o = uRvKeep ? src : vec4(0.0); return; }
  if (take >= 1.0 && show >= 1.0) { o = src; return; }
  float front = 4.0 * (show * (1.0 - show) + take * (1.0 - take));
  vec4 f = texture(uField, vUv);
  vec4 soft = texture(uSoftInput, vUv);
  vec4 stats = texelFetch(uPeak, ivec2(0), 0);
  float sigma = sqrt(max(stats.g, 0.0));
  // У однотонных букв работает силуэт. У выреза плавно включаем фактуру даже при прозрачном фоне.
  float image = uSource == 0 ? smoothstep(0.012, 0.075, sigma) : float(uSource == 2);
  float local = f.r / max(f.g, 1e-6);
  float detail = (lightness(soft) - local) * smoothstep(0.0, 0.2, soft.a / max(stats.a, 1e-6));
  // Широкое поле ведёт перелив, узкое возвращает детали. Мягкое сжатие оставляет запас в светах и тенях.
  float level = (local - mix(0.5, stats.r, 0.85)) / (0.13 + sigma);
  float relief = level * inversesqrt(1.0 + level * level);
  float density = mix(f.g, 0.53 - 0.47 * relief - 0.68 * detail, image);
  float cloud = uColorOn ? colorCloud(p) * uColorAmount : 0.0;
  float phase = colorFlow(p);
  // В сердцевине силуэта нет запаса выше 1. Ведём блик от кромки внутрь без паузы на пределе палитры.
  float pulse = sin((phase + 0.32 * f.g) * TAU);
  float silhouette = (pulse - 0.65 * f.g) * uVariation * 0.55 - cloud * (0.25 + f.g * 0.75);
  // Соседние тона прогреваются по очереди. На крайних тонах амплитуда меньше, чтобы не выбеливать детали.
  float moving = sin((phase + 0.33 * relief) * TAU) * uVariation;
  float flow = (moving * 0.38 + (0.5 * uColorAmount * float(uColorOn) - cloud) * 0.32) * (1.0 - 0.65 * relief * relief);
  float heat = density - (uTone - 0.35) * 0.8 + mix(silhouette, flow, image);
  vec4 color = temperature(heat - front * uTravel * 0.3);
  float visible = smoothstep(0.0, 1.0, clamp(show + (f.g - 0.5) * front * uTravel, 0.0, 1.0));
  float opacity = f.g > 1e-6 ? clamp(f.a / f.g, 0.0, 1.0) : 0.0;
  float halo = smoothstep(0.01, 0.3, f.g) * opacity * uHalo;
  float a = soft.a;
  float coverage = (a + halo * (1.0 - a)) * visible;
  // Зерно привязано к единицам слоя: 4K сохраняет рисунок, на пустом месте зерна нет
  float grain = hash01(pcg(uvec3(ivec2(floor(p)), uRvSeed)).x) - 0.5;
  vec3 rgb = clamp(color.rgb + grain * uGrain * 0.28, 0.0, 1.0);
  vec4 thermal = vec4(rgb * coverage * color.a, coverage * color.a);
  // Снятие возвращает исходник. Сила смешивает и альфу: почти нулевой эффект не оставляет чужого ореола
  vec4 fx = take >= 1.0 ? src : mix(thermal, src * show, take);
  if (uRvKeep) fx = mix(src, fx, show);
  o = uAmount >= 1.0 ? fx : mix(src * (uRvKeep ? 1.0 : show), fx, uAmount);
}`

const look = { group: 'Вид', closed: true }
const motion = { group: 'Движение термокарты', closed: true }
const params: EffectParam[] = [
  { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
  { key: 'palette', label: 'Цвета', type: 'select', def: 0, options: [...PALETTES.map((p, value) => ({ value, label: p.label })), { value: OWN, label: 'Свои' }] },
  ...['Цвет 1', 'Цвет 2', 'Цвет 3', 'Цвет 4', 'Цвет 5', 'Цвет 6'].map((label, i): EffectParam => ({ key: `color${i}`, label, type: 'color', def: hex(PALETTES[0].colors[i]) as [number, number, number, number], when: own })),
  { key: 'tone', label: 'Нагрев', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.35 },
  { key: 'blur', label: 'Размытие', type: 'number', min: 0, max: 80, step: 0.25, digits: 1, def: 0.65 },
  { key: 'variation', label: 'Сила переливания', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.3 },
  { key: 'soft', label: 'Плавность цвета', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.65 },
  { key: 'speed', label: 'Скорость нагрева', type: 'number', min: 0, max: 5, step: 0.01, digits: 2, unit: '×', def: 0.18, rate: true },
  { key: 'colorSpeed', label: 'Скорость цветов', type: 'number', min: 0, max: 2, step: 0.01, digits: 2, unit: '/с', def: 0.12, rate: true },
  { key: 'source', label: 'Рисунок из', type: 'select', def: 0, options: [{ value: 0, label: 'Автоматически' }, { value: 1, label: 'Силуэта' }, { value: 2, label: 'Изображения' }], ...look },
  { key: 'radius', label: 'Область цвета', type: 'number', min: 0.5, max: 160, step: 0.5, digits: 1, def: 26, ...look },
  { key: 'halo', label: 'Ореол', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.3, ...look },
  { key: 'grain', label: 'Зернистость', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.08, ...look },
  { key: 'move', label: 'Движение нагрева', type: 'select', def: 0, options: ['Течение тепла', 'Горячие пятна', 'Обход контура', 'Блики', 'Пульсация'].map((label, value) => ({ value, label })), ...motion },
  { key: 'colorAmount', label: 'Сила цветового потока', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.65, ...motion },
  { key: 'colorScale', label: 'Размер цветового потока', type: 'number', min: 20, max: 2000, step: 1, digits: 0, def: 220, ...motion },
  { key: 'scale', label: 'Размер перелива', type: 'number', min: 10, max: 1000, step: 1, digits: 0, def: 180, ...motion },
  { key: 'angle', label: 'Направление', type: 'angle', step: 1, digits: 0, def: -25, ...motion },
  { key: 'travel', label: 'Плавность появления', type: 'percent', min: 0, max: 3, step: 0.01, digits: 0, def: 0.35, ...motion },
  { key: 'seed', label: 'Вариант', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 0, ...motion },
]

export const thermal: EffectDef = {
  type: 'thermal',
  name: 'Термокарта',
  category: 'Стилизация',
  params,
  presets: [
    { label: 'Термальная', values: { tone: 0.35 } },
    { label: 'Поп', values: { palette: 1, radius: 32, blur: 3, grain: 0.02, variation: 0.2 } },
    { label: 'Пламя', values: { palette: 2, move: 0, angle: -90, speed: 0.22, variation: 0.4 } },
    { label: 'Океан', values: { palette: 3, move: 1, speed: 0.12 } },
    { label: 'Кислота', values: { palette: 4, move: 3, speed: 0.2 } },
    { label: 'Хром', values: { palette: 5, grain: 0, move: 3, speed: 0.12, variation: 0.5 } },
    { label: 'Мягкое сияние', values: { palette: 1, halo: 0.6, radius: 40, blur: 6, grain: 0, move: 1 } },
    { label: 'Горячие пятна', values: { move: 1, speed: 0.25, scale: 120, variation: 0.55 } },
    { label: 'Тепловизор', values: { palette: 0, source: 2, radius: 4, blur: 2, grain: 0.02, variation: 0.25 } },
  ],
  pad: (v) => v.amount <= 0 ? 0 : v.radius * 1.2 + v.blur * 4 + 2,
  neutral: (v) => v.amount <= 0,
  animated: (v) => v.amount > 0 && ((v.speed > 0 && v.variation > 0) || (v.colorSpeed > 0 && v.colorAmount > 0)),
  ownReveal: (v) => v.amount > 0,
  render(ctx, input, v) {
    if (v.amount <= 0) return input
    let peak = input
    do {
      peak = ctx.passTo(PEAK, { uInput: peak, uFirst: peak === input }, Math.ceil(peak.width / 2), Math.ceil(peak.height / 2))
    } while (peak.width > 1 || peak.height > 1)
    const source = Math.round(v.source)
    const raw = ctx.pass(FIELD, { uInput: input, uPeak: peak })
    const field = ctx.blur(raw, (v.radius * 0.18 + v.blur) * ctx.pxPerUnit, true)
    const softInput = v.blur > 0 ? ctx.blur(input, v.blur * ctx.pxPerUnit, true) : input
    const pal = own(v) ? Array.from({ length: 6 }, (_, i) => [...v[`color${i}`]]) : (PALETTES[Math.round(v.palette)] ?? PALETTES[0]).colors.map(hex)
    const phase = v.speedPhase ?? 0, angle = v.angle * Math.PI / 180
    const seed = Math.floor(v.seed)
    const colorPhase = v.colorSpeedPhase ?? 0
    const colorOffset = [colorPhase * Math.cos(angle), colorPhase * Math.sin(angle)]
    const colorI = colorOffset.map(Math.floor)
    return ctx.pass(FRAGMENT, {
      uInput: input, uField: field, uPeak: peak, uSource: source === 0 && ctx.solid ? 2 : source, uSoftInput: softInput, uRect: ctx.rect,
      // Координаты в единицах слоя, независимо от качества кадра и масштаба превью
      uSize: [input.width, input.height], uBox: [ctx.rect[2] * input.width, ctx.rect[3] * input.height], uScale: v.scale, uPx: ctx.pxPerUnit,
      uDir: [Math.cos(angle), Math.sin(angle)],
      uClock: [wrap(phase) * TAU, wrap(phase * 2) * TAU],
      uOffset: [seed ? wrap(seed * 0.61803398875) * TAU : 0, seed ? wrap(seed * 0.41421356237) * TAU : 0],
      uPal: pal.flat(), uAmount: v.amount, uTone: v.tone,
      uSoft: v.soft, uGrain: v.grain, uMove: Math.round(v.move), uTravel: v.travel, uVariation: v.variation, uHalo: v.halo,
      uColorI: colorI, uColorF: colorOffset.map((x, i) => x - colorI[i]), uColorScale: v.colorScale, uColorAmount: v.colorAmount,
      uColorOn: v.colorAmount > 0 && (v.colorSpeed > 0 || (v.colorSpeedPhase ?? 0) !== 0),
      ...revealUniforms(ctx, v, input),
    })
  },
}
