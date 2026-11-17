/// «Рельеф»: линии уровня, как на топографической карте; каждая n-я толще. Линии шевелятся на месте или рельеф перетекает;
/// оба движения идут по кругу в шуме и возвращаются.
/// Толщина постоянна на экране: расстояние до линии делится на fwidth высоты. Где линии сходятся теснее пикселя, они гаснут.
import { BG_GLSL, bgPass, foldPhase, maskParams, whereParam } from './bgCommon'
import { MOTION_PARAMS, motionAnimated, motionOffset } from './motion'
import type { EffectDef } from './types'

const FRAGMENT = /* glsl */ `
${BG_GLSL}
uniform vec4 uColor;
uniform vec2 uShift, uLoop;
uniform float uWiggle, uScale, uLevels, uOpacity, uWidth, uBands, uWarp, uDetail;
uniform int uMajor, uMove;

void main() {
  vec4 base = texture(uInput, vUv);
  vec2 q = bgQ();
  vec2 x = (bgPoint(q) - uShift) / uScale;
  x += (vec2(vnoise(x * 0.7 + 3.1, 11u), vnoise(x * 0.7 + 8.7, 12u)) - 0.5) * uWarp * 1.5;
  vec2 loop = uMove == 1 ? uLoop : vec2(0.0);
  // Шевеление: рельеф на месте, мелкое поле сдвигов ходит по кругу — линии дрожат около своего места.
  if (uMove == 0) x += (vec2(vnoise(x * 2.5 + uLoop, 15u), vnoise(x * 2.5 - uLoop + 7.3, 16u)) - 0.5) * 2.0 * uWiggle / uScale;
  float h = mix(vnoise(x + loop, 13u), fbm(x + loop, 14u), uDetail);
  // Шум редко выходит за 0,25..0,75: растягиваем, чтобы «Линий» было столько, сколько задано на кадр.
  float f = ((h - 0.5) * 2.0 + 0.5) * uLevels;
  float fw = max(fwidth(f), 1e-5);
  float d = abs(fract(f - 0.5) - 0.5) / fw;
  int level = int(floor(f + 0.5));
  bool major = uMajor > 0 && (level % uMajor + uMajor) % uMajor == 0;
  float hw = uWidth * uPx * 0.5 * (major ? 2.0 : 1.0);
  float line = band(d, hw, 1.0) * min(1.0, uOpacity * (major ? 1.5 : 1.0));
  line *= 1.0 - smoothstep(0.25, 0.5, fw);
  float shade = mod(floor(f), 2.0) < 0.5 ? uBands * 0.12 : 0.0;
  float cover = max(line, shade) * uColor.a * bgFade(q);
  bgOut(base, uColor.rgb, cover);
}`

const view = { group: 'Вид', closed: true }

export const bgTopo: EffectDef = {
  type: 'bgTopo',
  name: 'Рельеф',
  category: 'Фон',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
    { key: 'scale', label: 'Размер рельефа', type: 'number', min: 50, max: 5000, step: 1, digits: 0, def: 420 },
    { key: 'levels', label: 'Линий', type: 'number', min: 2, max: 60, step: 1, digits: 0, def: 14 },
    { key: 'color', label: 'Цвет', type: 'color', def: [1, 1, 1, 1] },
    { key: 'opacity', label: 'Непрозрачность', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.35 },
    { key: 'width', label: 'Толщина', type: 'number', min: 0.2, max: 20, step: 0.1, digits: 1, def: 1.2 },
    { key: 'move', label: 'Движение', type: 'select', def: 0, options: ['Шевелятся на месте', 'Перетекают'].map((label, value) => ({ value, label })) },
    { key: 'morph', label: 'Скорость', type: 'number', min: 0, max: 2, step: 0.01, digits: 2, unit: '/с', def: 0.12, rate: true },
    { key: 'wiggle', label: 'Размах шевеления', type: 'number', min: 0, max: 200, step: 0.5, digits: 1, def: 12, when: (v) => Math.round(v.move) === 0 },
    { key: 'major', label: 'Толстая: каждая', type: 'number', min: 0, max: 10, step: 1, digits: 0, def: 5, ...view },
    { key: 'bands', label: 'Заливка уровней', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...view },
    { key: 'warp', label: 'Изгибы', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.4, ...view },
    { key: 'detail', label: 'Мелкие детали', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.3, ...view },
    ...maskParams(view),
    whereParam(view),
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...view },
    ...MOTION_PARAMS.filter((p) => !p.key.startsWith('mFlicker')),
  ],
  presets: [
    { label: 'Карта высот', values: {} },
    { label: 'Густая', values: { levels: 36, width: 0.8 } },
    { label: 'Крупные острова', values: { scale: 900, levels: 8, major: 0 } },
    { label: 'С заливкой', values: { bands: 1, opacity: 0.25 } },
    { label: 'Живая', values: { move: 1, morph: 0.2, warp: 0.8 } },
  ],
  neutral: (v) => v.amount <= 0,
  animated: (v) => v.amount > 0 && ((v.morph > 0 && (Math.round(v.move) === 1 || v.wiggle > 0)) || motionAnimated(v)),
  render(ctx, input, v) {
    if (v.amount <= 0) return input
    const turn = foldPhase(v, 'morph') * 2 * Math.PI
    const [dx, dy] = motionOffset(v)
    return bgPass(ctx, input, v, FRAGMENT, {
      uColor: v.color, uShift: [dx, -dy], uLoop: [0.6 * Math.cos(turn), 0.6 * Math.sin(turn)], uMove: Math.round(v.move), uWiggle: v.wiggle,
      uScale: v.scale, uLevels: Math.round(v.levels), uOpacity: v.opacity, uWidth: v.width,
      uBands: v.bands, uWarp: v.warp, uDetail: v.detail, uMajor: Math.max(0, Math.round(v.major)),
    })
  },
}
