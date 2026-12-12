/// «Цветокоррекция»: тон, цвет, тонирование. Цвет без премультипликации → линейный свет → правки → sRGB → премультипликация, альфа не меняется.
/// Тон — маски по яркости из многочленов: они гладкие на всём отрезке, изломов на границах нет.
import { LOOKS } from '../../lib/looks'
import { applyLook } from './lut'
import type { Color } from '../../lib/types'
import { COLOR_GLSL, unitTint } from './colorMath'
import type { EffectDef, EffectParam, FxValues } from './types'

const FRAGMENT = /* glsl */ `
uniform sampler2D uInput;
uniform vec3 uGain;
uniform float uContrast, uMids, uShadows, uHighlights, uWhites, uBlacks, uVibrance, uSaturation;
uniform vec3 uTintS, uTintM, uTintH, uTintAmount;
${COLOR_GLSL}
const float TAU = 6.2831853;
float enc1(float x) { return toEnc(vec3(x)).r; }
float lin1(float x) { return toLin(vec3(x)).r; }

// Цвет той же яркости L в охвате: лишнее уходит в сторону серого, поэтому яркость не теряется на обрезке
vec3 tintAt(vec3 tint, float L) {
  if (L >= 1.0) return vec3(L);
  vec3 t = tint * L;
  float m = maxOf(t);
  return m > 1.0 ? L + (t - L) * (1.0 - L) / (m - L) : t;
}

void main() {
  vec4 p = texture(uInput, vUv);
  if (p.a <= 1e-5) {
    o = p;
    return;
  }
  // Баланс белого и экспозиция — умножение в линейном свете
  vec3 c = toLin(unpremul(p)) * uGain;

  // Контраст: S-образная кривая по каналам, неподвижные точки 0, середина и 1. Значения за белым идут как есть
  vec3 e = toEnc(c);
  e -= uContrast * sin(TAU * clamp(e, 0.0, 1.0)) / TAU;
  c = toLin(e);

  // Тени, света, белые: сдвиг яркости. Только умножение сохраняет чистоту, и поднятый красный становится неоновым;
  // только сдвиг в кодировке выцветает. Поэтому пополам, на сером они совпадают
  float L = lum(c);
  float yy = enc1(L);
  float y = clamp(yy, 0.0, 1.0);
  float i = 1.0 - y;
  float dy = uMids * 16.0 * y * y * i * i + uShadows * 9.48 * y * i * i * i + uHighlights * 9.48 * y * y * y * i + uWhites * y * y * y * y;
  c = mix(c * lin1(max(yy + dy, 0.0)) / max(L, 1e-6), toLin(toEnc(c) + dy), 0.5);

  // Чёрные двигают саму чёрную точку: умножением её с нуля не сдвинуть
  c = toLin(toEnc(c) + uBlacks * i * i * i * i);

  // Сочность бережёт насыщенное и кожу, насыщенность действует на всё
  L = lum(c);
  float mx = maxOf(c);
  float sat = mx > 1e-5 ? (mx - minOf(c)) / mx : 0.0;
  // Оттенок серого не определён: atan(0, 0) и степень отрицательного числа дают NaN
  float dh = sat > 1e-4 ? (atan(1.7320508 * (c.g - c.b), 2.0 * c.r - c.g - c.b) - 0.31) / 0.3 : 3.0;
  float skin = exp(-dh * dh);
  float vib = uVibrance * (uVibrance > 0.0 ? 1.0 - sat : 1.0) * (1.0 - 0.8 * skin);
  c = mix(vec3(L), c, (1.0 + vib) * uSaturation);

  // Тонирование: смесь с цветом той же яркости, поэтому яркость сохраняется
  L = lum(c);
  y = clamp(enc1(L), 0.0, 1.0);
  float ws = 1.0 - smoothstep(0.0, 0.5, y);
  float wh = smoothstep(0.5, 1.0, y);
  c = mix(c, tintAt(uTintS, L), uTintAmount.x * ws);
  c = mix(c, tintAt(uTintM, L), uTintAmount.y * (1.0 - ws - wh));
  c = mix(c, tintAt(uTintH, L), uTintAmount.z * wh);

  o = vec4(toEnc(c) * p.a, p.a);
}`

const bipolar = (key: string, label: string, group: string): EffectParam => ({ key, label, type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0, group })
const tone = (key: string, label: string) => bipolar(key, label, 'Тон')
const color = (key: string, label: string) => bipolar(key, label, 'Цвет')
const TINT = { group: 'Тонирование', closed: true }
const amount = (key: string, label: string): EffectParam => ({ key, label, type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...TINT })

const NEUTRAL = ['mids', 'exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temperature', 'tint', 'vibrance', 'saturation', 'tintShadows', 'tintMids', 'tintHighs']
const isNeutral = (v: FxValues) => NEUTRAL.every((k) => v[k] === 0)

/** Множители каналов: баланс белого при неизменной яркости белого, потом экспозиция. */
function gains(v: FxValues): [number, number, number] {
  const r = 2 ** (v.temperature * 0.8 + v.tint * 0.25)
  const g = 2 ** (-v.tint * 0.5)
  const b = 2 ** (-v.temperature * 0.8 + v.tint * 0.25)
  const k = 2 ** v.exposure / (0.2126 * r + 0.7152 * g + 0.0722 * b)
  return [r * k, g * k, b * k]
}

// Вверх и вниз маски работают с разным запасом: тени нельзя опустить сильнее, чем позволяет монотонность кривой у нуля, то же со светами у единицы
const shadowsGain = (x: number) => x * (x > 0 ? 0.25 : 0.1)
const highlightsGain = (x: number) => x * (x > 0 ? 0.1 : 0.25)

export const colorCorrect: EffectDef = {
  type: 'colorCorrect',
  name: 'Цветокоррекция',
  category: 'Цвет',
  params: [
    { key: 'exposure', label: 'Экспозиция', type: 'number', min: -4, max: 4, step: 0.01, digits: 2, def: 0, group: 'Тон' },
    tone('contrast', 'Контраст'),
    tone('highlights', 'Света'),
    tone('shadows', 'Тени'),
    tone('mids', 'Средние'),
    tone('whites', 'Белые'),
    tone('blacks', 'Чёрные'),
    color('temperature', 'Температура'),
    color('tint', 'Оттенок'),
    color('vibrance', 'Сочность'),
    color('saturation', 'Насыщенность'),
    { key: 'colorShadows', label: 'Цвет теней', type: 'color', def: [0.15, 0.35, 0.6, 1], ...TINT },
    amount('tintShadows', 'Сила в тенях'),
    { key: 'colorMids', label: 'Цвет средних', type: 'color', def: [0.7, 0.55, 0.4, 1], ...TINT },
    amount('tintMids', 'Сила в средних'),
    { key: 'colorHighs', label: 'Цвет светов', type: 'color', def: [1, 0.8, 0.55, 1], ...TINT },
    amount('tintHighs', 'Сила в светах'),
    { key: 'look', label: 'Пресет', type: 'select', def: 0, group: 'LUT', options: [{ value: 0, label: 'Без LUT' }, ...LOOKS.map((l, i) => ({ value: i + 1, label: l.label }))] },
    { ...amount('lookAmount', 'Сила LUT'), group: 'LUT', def: 1, closed: false },
  ],
  render(ctx, input, v) {
    const corrected = isNeutral(v) ? input : ctx.pass(FRAGMENT, {
      uInput: input,
      uGain: gains(v),
      uMids: v.mids * 0.18,
      uContrast: v.contrast * 0.8,
      uShadows: shadowsGain(v.shadows),
      uHighlights: highlightsGain(v.highlights),
      uWhites: v.whites * 0.25,
      uBlacks: v.blacks * 0.25,
      uVibrance: v.vibrance,
      uSaturation: 1 + v.saturation,
      uTintS: unitTint(v.colorShadows as Color),
      uTintM: unitTint(v.colorMids as Color),
      uTintH: unitTint(v.colorHighs as Color),
      uTintAmount: [v.tintShadows, v.tintMids, v.tintHighs],
    })
    const look = Math.round(v.look)
    return look > 0 ? applyLook(ctx, corrected, look - 1, v.lookAmount) : corrected
  },
}
