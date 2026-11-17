/// «Мягкий градиент»: четыре больших размытых цветных пятна медленно плавают и перетекают друг в друга.
/// Пути пятен считаются в JS из целых частот: всё повторяется через оборот, фазу можно свернуть. Вес пятна — мягкий максимум
/// в логарифмах, поэтому вдали от всех пятен цвет не проваливается в чёрный.
import { BG_GLSL, bgPass, foldPhase, hex, whereParam } from './bgCommon'
import { pcg } from './noiseGlsl'
import type { EffectDef } from './types'

const FRAGMENT = /* glsl */ `
${BG_GLSL}
uniform vec4 uC1, uC2, uC3, uC4;
uniform vec2 uP1, uP2, uP3, uP4, uWobble;
uniform float uSize, uContrast, uGrain;

void main() {
  vec4 base = texture(uInput, vUv);
  vec2 q = bgQ();
  vec2 k = uBox / min(uBox.x, uBox.y);
  // Лёгкое искривление: края пятен живые, а не круги.
  vec2 x = q * k;
  x += (vec2(fbm(x * 1.3 + uWobble, 41u), fbm(x * 1.3 - uWobble + 4.0, 42u)) - 0.5) * 0.35;
  float s = 1.0 / (uSize * uSize * 0.25);
  vec4 l = -vec4(dot(x - uP1 * k, x - uP1 * k), dot(x - uP2 * k, x - uP2 * k), dot(x - uP3 * k, x - uP3 * k), dot(x - uP4 * k, x - uP4 * k)) * s;
  float m = max(max(l.x, l.y), max(l.z, l.w));
  vec4 w = exp(l - m);
  vec3 color = (uC1.rgb * w.x + uC2.rgb * w.y + uC3.rgb * w.z + uC4.rgb * w.w) / (w.x + w.y + w.z + w.w);
  vec3 mean = (uC1.rgb + uC2.rgb + uC3.rgb + uC4.rgb) * 0.25;
  color = mean + (color - mean) * uContrast;
  color += bgGrain(q) * (0.006 + uGrain * 0.04);
  bgOut(base, color, 1.0);
}`

const view = { group: 'Вид', closed: true }
const palette = (list: string[]) => Object.fromEntries(list.map((c, i) => [`c${i + 1}`, hex(c)]))
const BASES: [number, number][] = [[0.25, 0.25], [0.75, 0.25], [0.75, 0.75], [0.25, 0.75]]

export const bgMesh: EffectDef = {
  type: 'bgMesh',
  name: 'Мягкий градиент',
  category: 'Фон',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
    ...['#FF5F6D', '#7A5CFF', '#22D3EE', '#FFC371'].map((c, i) => ({ key: `c${i + 1}`, label: `Цвет ${i + 1}`, type: 'color' as const, def: hex(c) })),
    { key: 'size', label: 'Размер пятен', type: 'percent', min: 0.2, max: 2, step: 0.005, digits: 0, def: 0.8 },
    { key: 'speed', label: 'Скорость', type: 'number', min: 0, max: 3, step: 0.01, digits: 2, unit: '/с', def: 0.2, rate: true },
    { key: 'move', label: 'Размах', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.6 },
    { key: 'contrast', label: 'Контраст', type: 'percent', min: 0.5, max: 2, step: 0.005, digits: 0, def: 1, ...view },
    { key: 'grain', label: 'Зерно', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.15, ...view },
    whereParam(view),
    { key: 'seed', label: 'Зерно: номер', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...view },
  ],
  presets: [
    { label: 'Закат', values: {} },
    { label: 'Океан', values: palette(['#0B3D91', '#1E88E5', '#00BCD4', '#64FFDA']) },
    { label: 'Неон', values: { ...palette(['#FF00C8', '#3D00FF', '#00E5FF', '#FF4FA3']), contrast: 1.4 } },
    { label: 'Пастель', values: palette(['#FFD1DC', '#D7C4F2', '#BFF0DC', '#FFD8B5']) },
    { label: 'Мята и лайм', values: palette(['#B8F2E6', '#5EE6A8', '#D4F75A', '#2EC4B6']) },
    { label: 'Ночной', values: palette(['#0A1A4A', '#3A1066', '#05060A', '#0B4D5C']) },
  ],
  neutral: (v) => v.amount <= 0,
  animated: (v) => v.amount > 0 && v.speed > 0 && v.move > 0,
  render(ctx, input, v) {
    if (v.amount <= 0) return input
    // Фаза в радианах: оборот за 2π, частоты целые — путь замкнут.
    const ph = foldPhase(v, 'speed', 2 * Math.PI)
    const seed = Math.floor(v.seed) >>> 0
    const spots = BASES.map(([bx, by], i) => {
      const [a, b, c] = pcg(i, seed, 0x3e5)
      const k = 1 + a % 3, m = 1 + b % 3, phi = (c % 6283) / 1000, psi = ((a ^ c) % 6283) / 1000
      return [bx + v.move * 0.35 * Math.cos(ph * k + phi), by + v.move * 0.35 * Math.sin(ph * m + psi)]
    })
    return bgPass(ctx, input, v, FRAGMENT, {
      uC1: v.c1, uC2: v.c2, uC3: v.c3, uC4: v.c4, uP1: spots[0], uP2: spots[1], uP3: spots[2], uP4: spots[3],
      uWobble: [0.4 * Math.cos(ph), 0.4 * Math.sin(ph)], uSize: v.size, uContrast: v.contrast, uGrain: v.grain,
    })
  },
}
