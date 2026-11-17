/// Вспышки сериями по накопленной фазе частоты: огибающая и PCG в JS, цвет и мягкий ореол в шейдере.
import { hash01, pcg } from './noiseGlsl'
import type { EffectDef, FxValues } from './types'

const FRAGMENT = /* glsl */ `
uniform sampler2D uInput, uGlow;
uniform vec4 uColor;
uniform float uEnergy, uBloom;
uniform int uMode;
void main() {
  vec4 base = texture(uInput, vUv);
  vec3 rgb = base.a > 0.0 ? base.rgb / base.a : vec3(0.0);
  float mixAmount = min(uEnergy, 1.0);
  if (uMode == 0) rgb += uColor.rgb * uColor.a * uEnergy;
  else if (uMode == 1) rgb *= 1.0 + 3.0 * uEnergy;
  else if (uMode == 2) rgb = mix(rgb, 1.0 - rgb, mixAmount);
  else if (uMode == 3) rgb *= 1.0 - mixAmount;
  vec4 result = vec4(clamp(rgb, 0.0, 1.0) * base.a, base.a);
  vec3 glow = clamp(texture(uGlow, vUv).rgb * uEnergy * uBloom, 0.0, 1.0);
  result.rgb += (1.0 - result.rgb) * glow;
  result.a = max(result.a, max(result.r, max(result.g, result.b)));
  // Мигание гасит и ореол, иначе на месте исчезнувшего слоя остаётся свет.
  if (uMode == 4) result *= 1.0 - mixAmount;
  o = result;
}`

function energy(v: FxValues) {
  if (v.amount <= 0 || v.rate <= 0) return 0
  const ph = (v.ratePhase ?? 0) + v.shift
  const cycle = v.count > 0 ? v.count + v.pause * v.rate : 1
  const f = ((ph % cycle) + cycle) % cycle
  if (v.count > 0 && f >= v.count) return 0
  const t = f - Math.floor(f)
  if (t >= v.duty) return 0
  const edge = Math.max(0, Math.min(1, (t - v.duty * 0.95) / (v.duty * 0.05)))
  let e = (1 - edge * edge * (3 - 2 * edge)) * Math.exp(-t * v.decay * 8)
  if (v.random > 0) {
    const k = Math.floor(ph), seed = Math.floor(v.seed) >>> 0
    if (hash01(pcg(k, seed, 2)[0]) < v.random * 0.4) return 0
    e *= 1 + (hash01(pcg(k, seed, 1)[0]) - 1) * v.random
  }
  return e * v.amount
}

const form = { group: 'Форма', closed: true }

export const flash: EffectDef = {
  type: 'flash', name: 'Вспышка', category: 'Свет',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 3, step: 0.005, digits: 0, def: 1 },
    { key: 'rate', label: 'Вспышек в секунду', type: 'number', min: 0, max: 30, step: 0.1, digits: 1, def: 6, rate: true },
    { key: 'count', label: 'Вспышек подряд', type: 'number', min: 0, max: 20, step: 1, digits: 0, def: 3 },
    { key: 'pause', label: 'Пауза между сериями', type: 'number', min: 0, max: 20, step: 0.1, digits: 1, unit: 'с', def: 2, when: v => v.count > 0 },
    { key: 'mode', label: 'Вид', type: 'select', def: 0, options: ['Засветка', 'Экспозиция', 'Негатив', 'Затемнение', 'Мигание слоя'].map((label, value) => ({ value, label })) },
    { key: 'color', label: 'Цвет', type: 'color', def: [1, 1, 1, 1], when: v => v.mode === 0 },
    { key: 'decay', label: 'Затухание', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.7, ...form },
    { key: 'duty', label: 'Длина вспышки', type: 'percent', min: 0.05, max: 1, step: 0.005, digits: 0, def: 0.6, ...form },
    { key: 'random', label: 'Случайность', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...form },
    { key: 'bloom', label: 'Ореол', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.3, ...form },
    { key: 'shift', label: 'Сдвиг начала', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...form },
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...form },
  ],
  presets: [
    { label: 'Обычный', values: {} },
    { label: 'Одна вспышка', values: { count: 1, pause: 20, decay: 0.5, bloom: 0.6 } },
    { label: 'Стробоскоп', values: { rate: 12, count: 0, duty: 0.4, decay: 0 } },
    { label: 'Папарацци', values: { rate: 5, count: 0, random: 0.8 } },
    { label: 'Мигание лампы', values: { mode: 3, rate: 9, count: 0, random: 0.6 } },
    { label: 'Негатив-удар', values: { mode: 2, count: 2, rate: 10 } },
  ],
  // Пауза пропускает и пересэмплировку исходника: кадр остаётся до байта.
  neutral: v => energy(v) <= 0,
  animated: v => v.amount > 0 && v.rate > 0,
  pad: (v, box) => v.bloom > 0 && energy(v) > 0 ? box.height * 0.03 * 3 : 0,
  render(ctx, input, v) {
    const e = energy(v)
    if (e <= 0) return input
    const glow = v.bloom > 0 ? ctx.blur(input, ctx.rect[3] * input.height * 0.03) : input
    return ctx.pass(FRAGMENT, {
      uInput: input, uGlow: glow, uEnergy: e, uBloom: v.bloom, uColor: [...v.color], uMode: Math.round(v.mode),
    })
  },
}
