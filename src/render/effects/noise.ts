/// «Grain»: зерно, пятна, пылинки. Рисунок привязан к слою, а не к пикселям цели: в превью и в экспорте он один и тот же.
/// Случайность только от целочисленного хэша ячейки, номера смены, зерна и октавы: кадр не зависит от того, как к нему пришли.
import { BLEND_MODES, type BlendMode } from '../../lib/types'
import { BLEND_GLSL } from '../blendGlsl'
import { MOTION_GLSL, MOTION_PARAMS, motionAnimated, motionOffset, motionUniforms } from './motion'
import { HASH_GLSL } from './noiseGlsl'
import type { EffectDef, EffectParam, FxValues } from './types'
import { VIGNETTE_GLSL, VIGNETTE_PARAMS, vignetteOn, vignetteUniforms } from './vignette'

const OCTAVES = 5

const FRAGMENT = /* glsl */ `
${HASH_GLSL}
uniform sampler2D uInput;
uniform vec4 uRect;
uniform float uPx, uAmount, uSize, uSoft, uDetail, uDensity, uShadows, uLights, uShift;
uniform vec2 uTurn, uStretch;
uniform int uMode, uColor;
uniform uint uTick, uSeed;
uniform vec3 uC1, uC2;
uniform bool uVignette, uTall;
${BLEND_GLSL}
${VIGNETTE_GLSL}
${MOTION_GLSL}
// Ячейка: случайный цвет и «живая ли». Цвет умножен на покрытие, чтобы пустые соседи не подмешивали свой.
// Номер ячейки — с учётом движения рисунка: along и row уже сложены со смещением в целых
vec4 cell(int along, int row, uvec3 salt, uint level) {
  ivec2 c = uTall ? ivec2(row, along) : ivec2(along, row);
  vec3 v = vec3(pcg(uvec3(uint(c.x), uint(c.y), salt.x))) / 4294967296.0;
  float alive = uDensity >= 1.0 || float(pcg(uvec3(uint(c.x), uint(c.y), salt.y)).x) / 4294967296.0 < uDensity ? 1.0 : 0.0;
  // Мерцание: рисунок тот же, разброс ячейки живёт своей фазой. Множитель в среднем 1, поэтому средняя сила шума не меняется
  if (uMFlicker > 0.0) v = clamp(0.5 + (v - 0.5) * mix(1.0, 2.0 * cellFlicker(c, level), uMFlicker), 0.0, 1.0);
  return vec4(v * alive, alive);
}
float ease(float f) {
  return f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
}
// Ряд ячеек вдоль вытягивания. У каждого ряда свой сдвиг: иначе штрихи начинаются и кончаются на общих линиях, и видна сетка
// x и row — от остатка смещения, base — его целая часть
vec4 line(float x, int row, ivec2 base, uvec3 salt, uint level) {
  int r = row + base.y;
  if (uShift > 0.0) x += uShift * float(pcg(uvec3(uint(r), salt.z, 2654435769u)).x) / 4294967296.0;
  vec4 hard = cell(int(floor(x)) + base.x, r, salt, level);
  if (uSoft <= 0.0) return hard;
  // Значения стоят в серединах ячеек: при любой мягкости пятно остаётся на месте своей крупинки
  float h = x - 0.5;
  int i = int(floor(h)) + base.x;
  return mix(hard, mix(cell(i, r, salt, level), cell(i + 1, r, salt, level), ease(h - floor(h))), uSoft);
}
vec4 octave(vec2 g, ivec2 base, uvec3 salt, uint level) {
  if (uTall) { g = g.yx; base = base.yx; }
  int row = int(floor(g.y));
  if (uSoft <= 0.0) return line(g.x, row, base, salt, level);
  float h = g.y - 0.5;
  int j = int(floor(h));
  vec4 a = line(g.x, j, base, salt, level);
  vec4 b = line(g.x, j + 1, base, salt, level);
  return mix(row == j ? a : b, mix(a, b, ease(h - floor(h))), uSoft);
}
void main() {
  vec4 c = texture(uInput, vUv);
  if (c.a <= 0.0) { o = c; return; }
  vec2 p = (vUv - uRect.xy) * vec2(textureSize(uInput, 0)) / uPx;
  vec2 q = vec2(p.x * uTurn.x + p.y * uTurn.y, -p.x * uTurn.y + p.y * uTurn.x) * uStretch / uSize;
  vec4 sum = vec4(0.0);
  float total = 0.0;
  float scale = 1.0;
  for (int k = 0; k < ${OCTAVES}; k++) {
    float w = clamp(uDetail - float(k), 0.0, 1.0) / scale;
    if (w <= 0.0) break;
    vec4 n = octave(q * scale - motionFrac(k), -motionBase(k), pcg(uvec3(uTick, uSeed, uint(k))), uint(k));
    // Ячейка мельче пикселя цели: в пиксель попало бы несколько ячеек, и разброс их среднего меньше в корень из их числа.
    // Иначе уменьшенное превью зернистее экспорта. У вытянутой ячейки стороны разные, считаются отдельно
    vec2 side = min(vec2(1.0), uSize * uPx / (uStretch * scale));
    float s = sqrt(side.x * side.y);
    n = mix(vec4(vec3(0.5) * uDensity, uDensity), n, s);
    sum += n * w;
    total += w;
    scale *= 2.0;
  }
  sum /= total;
  float cover = sum.a;
  vec3 n = cover > 0.0 ? sum.rgb / cover : vec3(0.5);
  vec3 layer = uColor == 0 ? vec3(n.x) : n;
  if (uColor == 2) {
    // «Обычный» нейтрального цвета не имеет: один цвет ложится крупинками разной плотности
    if (uMode == 0) { layer = uC1; cover *= n.x; }
    else layer = mix(vec3(uMode == 1 ? 1.0 : uMode == 3 || uMode == 4 ? 0.5 : 0.0), uC1, n.x);
  }
  if (uColor == 3) layer = mix(uC2, uC1, n.x);
  vec3 cb = c.rgb / c.a;
  float tone = mix(uShadows, uLights, clamp(dot(cb, vec3(0.299, 0.587, 0.114)), 0.0, 1.0));
  float k = uAmount * cover * tone;
  if (uVignette) k *= vignette(vUv);
  // Прибавка к исходному, а не новая сборка цвета: при нулевой силе кадр прежний до последнего бита
  o = vec4(c.rgb + (blendMode(uMode, clamp(cb, 0.0, 1.0), layer) - cb) * (k * c.a), c.a);
}`

const MODES: BlendMode[] = ['overlay', 'softLight', 'add', 'screen', 'multiply', 'normal']
const modeIndex = (id: BlendMode) => BLEND_MODES.findIndex((m) => m.id === id)

const form = { group: 'Форма', closed: true }
const where = { group: 'Где виден', closed: true }

const PARAMS: EffectParam[] = [
  { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.25 },
  { key: 'size', label: 'Размер', type: 'number', min: 0.25, max: 200, step: 0.25, digits: 2, def: 1 },
  { key: 'soft', label: 'Мягкость', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0 },
  { key: 'blend', label: 'Наложение', type: 'select', def: modeIndex('overlay'), options: MODES.map((id) => ({ value: modeIndex(id), label: BLEND_MODES[modeIndex(id)].label })) },
  { key: 'color', label: 'Цвет', type: 'select', min: 0, max: 3, def: 0, options: [{ value: 0, label: 'Серый' }, { value: 1, label: 'Цветной' }, { value: 2, label: 'Один цвет' }, { value: 3, label: 'Два цвета' }] },
  { key: 'c1', label: 'Цвет 1', type: 'color', def: [1, 1, 1, 1], when: (v) => v.color >= 1.5 },
  { key: 'c2', label: 'Цвет 2', type: 'color', def: [0, 0, 0, 1], when: (v) => v.color >= 2.5 },
  // Просьба 2026-11-15: шум, который не шумит. Смена 0 это и делала, но по названию не найти, а «Движение» всё равно шевелило рисунок
  { key: 'still', label: 'Неподвижный', type: 'toggle', min: 0, max: 1, def: 0 },
  { key: 'speed', label: 'Смена в секунду', type: 'number', min: 0, max: 60, step: 1, digits: 1, def: 24, rate: true, when: (v) => v.still < 0.5 },
  { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1 },
  { key: 'detail', label: 'Детализация', type: 'number', min: 1, max: OCTAVES, step: 1, digits: 0, def: 1, ...form },
  { key: 'density', label: 'Плотность', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1, ...form },
  { key: 'stretch', label: 'Вытянуть', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0, ...form },
  { key: 'angle', label: 'Угол вытягивания', type: 'angle', min: 0, max: 180, step: 1, digits: 0, def: 0, ...form, when: (v) => v.stretch !== 0 },
  { key: 'shadows', label: 'В тенях', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1, ...where },
  { key: 'lights', label: 'В светах', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1, ...where },
  ...VIGNETTE_PARAMS,
  // Неподвижному движение рисунка не действует: строки скрыты, а скрытая скорость не копит фазу и не меняет подпись кэша
  ...MOTION_PARAMS.map((p) => (p.key === 'mX' || p.key === 'mY' ? p : { ...p, when: (v: FxValues) => v.still < 0.5 && (p.when?.(v) ?? true) })),
]

const PRESETS: EffectDef['presets'] = [
  { label: 'Обычный', values: {} },
  { label: 'Плёночное зерно', values: { amount: 0.35, size: 1.5, soft: 0.5, shadows: 0.6, lights: 0.4 } },
  { label: 'Дымка', values: { amount: 0.6, size: 90, soft: 1, detail: 3, blend: modeIndex('softLight') } },
  { label: 'Пылинки', values: { amount: 0.9, size: 4, soft: 1, density: 0.02, blend: modeIndex('screen'), color: 2, c1: [1, 0.97, 0.9, 1] } },
  { label: 'Штрихи', values: { amount: 0.5, size: 3, soft: 0.5, stretch: 0.8, angle: 90 } },
  { label: 'Цветной', values: { amount: 0.5, size: 2, color: 1 } },
]

/** Номер смены рисунка — по накопленной фазе скорости. Запас 1e-6 — чтобы кадр, стоящий ровно на смене, не остался в прошлой из-за округления деления. */
const tick = (v: FxValues) => Math.floor(v.speedPhase + 1e-6)

/** Неподвижный: рисунок первого кадра. Сдвиг остаётся — это место рисунка, а не движение; плывёт, дрожание и мерцание стоят */
const frozen = (v: FxValues): FxValues => (v.still < 0.5 ? v : Object.assign({}, v, { speedPhase: 0, mDriftXPhase: 0, mDriftYPhase: 0, mJitter: 0, mFlicker: 0 }))

export const noise: EffectDef = {
  type: 'noise',
  name: 'Grain',
  category: 'Стилизация',
  canvas: { vignette: true },
  params: PARAMS,
  presets: PRESETS,
  // Замер 2026-11-24: «Дышит» (сдвиг меньше двух единиц) не перескакивает клетку зерна — кадр как при «Нет» до байта.
  // Зерно, сменяющееся чаще 4 раз в секунду, само новое почти каждый кадр: дрожание, сдвиг и мерцание поверх него не видны
  motionRow: { hide: ['Дышит'], when: (v) => v.speed <= 4 },
  animated: (v) => v.amount > 0 && v.still < 0.5 && (v.speed > 0 || motionAnimated(v)),
  render(ctx, input, values) {
    if (values.amount <= 0) return input
    const v = frozen(values)
    const a = (v.angle * Math.PI) / 180
    const k = 2 ** (v.stretch * 3)
    // Смещение — в ячейки той же сетки, что в шейдере: поворот, вытягивание, размер
    const [ox, oy] = motionOffset(v)
    const cells: [number, number] = [((ox * Math.cos(a) + oy * Math.sin(a)) / k) / v.size, ((-ox * Math.sin(a) + oy * Math.cos(a)) * k) / v.size]
    return ctx.pass(FRAGMENT, {
      uInput: input,
      uRect: ctx.rect,
      uPx: ctx.pxPerUnit,
      uAmount: v.amount,
      uSize: v.size,
      uSoft: v.soft,
      uDetail: v.detail,
      uDensity: v.density,
      uShadows: v.shadows,
      uLights: v.lights,
      uTurn: [Math.cos(a), Math.sin(a)],
      // Вдоль угла ячейка длиннее, поперёк во столько же раз короче: площадь и число крупинок те же
      uStretch: [1 / k, k],
      // Длинная сторона ячейки: вдоль угла или поперёк. Сдвиг рядов растёт вместе с вытягиванием, без него сетка прежняя
      uTall: v.stretch < 0,
      uShift: Math.min(1, Math.abs(v.stretch) * 4),
      uMode: Math.round(v.blend),
      uColor: Math.round(v.color),
      uTick: tick(v),
      uSeed: Math.floor(v.seed),
      uC1: [v.c1[0], v.c1[1], v.c1[2]],
      uC2: [v.c2[0], v.c2[1], v.c2[2]],
      uVignette: vignetteOn(v),
      // Выключенной виньетке поле произвольного контура не нужно
      ...vignetteUniforms(ctx, vignetteOn(v) ? v : Object.assign({}, v, { vShape: 0 }), input),
      ...motionUniforms(v, cells),
    })
  },
}
