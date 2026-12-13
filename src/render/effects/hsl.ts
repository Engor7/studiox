/// «Цвет по диапазонам»: восемь секторов оттенка и свой диапазон, у каждого свой сдвиг, насыщенность и яркость. Между секторами значения перетекают плавно, серое не трогается.
import { rgbToHsv } from '../../lib/color'
import { COLOR_GLSL } from './colorMath'
import type { EffectDef, EffectParam } from './types'

/** Сектора: название и центр по кругу оттенков. */
export const HSL_SECTORS = [
  { label: 'Красный', hue: 0 },
  { label: 'Оранжевый', hue: 30 },
  { label: 'Жёлтый', hue: 60 },
  { label: 'Зелёный', hue: 120 },
  { label: 'Голубой', hue: 180 },
  { label: 'Синий', hue: 240 },
  { label: 'Фиолетовый', hue: 285 },
  { label: 'Пурпурный', hue: 330 },
]

const FRAGMENT = /* glsl */ `
uniform sampler2D uInput;
uniform vec3 uAdj[8];
uniform vec3 uPicked;
uniform vec2 uRange;
${COLOR_GLSL}
const float C[9] = float[9](${[...HSL_SECTORS.map((s) => s.hue.toFixed(1)), '360.0'].join(', ')});

vec3 hueToRgb(float h) {
  vec3 k = mod(vec3(5.0, 3.0, 1.0) + h / 60.0, 6.0);
  return 1.0 - clamp(min(k, 4.0 - k), 0.0, 1.0);
}

void main() {
  vec4 p = texture(uInput, vUv);
  vec3 full = unpremul(p);
  vec3 c = clamp(full, 0.0, 1.0);
  float mx = maxOf(c);
  float mn = minOf(c);
  float chroma = mx - mn;
  if (p.a <= 1e-5 || chroma < 1e-4) {
    o = p;
    return;
  }
  float h = mx == c.r ? mod((c.g - c.b) / chroma, 6.0) : mx == c.g ? (c.b - c.r) / chroma + 2.0 : (c.r - c.g) / chroma + 4.0;
  h *= 60.0;
  vec3 adj = uAdj[0];
  for (int i = 0; i < 8; i++) {
    if (h < C[i + 1]) {
      adj = mix(uAdj[i], uAdj[(i + 1) % 8], smoothstep(C[i], C[i + 1], h));
      break;
    }
  }
  float d = abs(h - uRange.x);
  float weight = 1.0 - smoothstep(0.0, uRange.y, min(d, 360.0 - d));
  adj = clamp(adj + uPicked * weight, -1.0, 1.0);
  // Почти серому оттенок считать не от чего: шум не должен становиться цветом
  float m = smoothstep(0.02, 0.15, chroma);
  // Сдвиг оттенка: тот же размах каналов на новом месте круга
  float l = (mx + mn) * 0.5;
  vec3 r = hueToRgb(h + adj.x * 30.0 * m);
  vec3 out1 = l + (r - 0.5) * chroma;
  // Насыщенность — к серому той же яркости, поэтому синий не светлеет
  out1 = mix(vec3(lum(out1)), out1, 1.0 + adj.y * m);
  // Яркость: вверх — к белому, вниз — к чёрному
  float z = adj.z * m;
  out1 = z > 0.0 ? mix(out1, vec3(1.0), z * 0.6) : out1 * (1.0 + z * 0.7);
  o = vec4((clamp(out1, 0.0, 1.0) + full - c) * p.a, p.a);
}`

const slider = (key: string, label: string): EffectParam => ({ key, label, type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0 })

/** Ключи параметров сектора: оттенок, насыщенность, яркость. */
export const hslKeys = (i: number) => [`h${i}`, `s${i}`, `l${i}`] as const

export const hsl: EffectDef = {
  type: 'hsl',
  name: 'Цвет по диапазонам',
  category: 'Цвет',
  params: [
    ...HSL_SECTORS.flatMap((s, i) => [slider(`h${i}`, `${s.label}: оттенок`), slider(`s${i}`, `${s.label}: насыщенность`), slider(`l${i}`, `${s.label}: яркость`)]),
    { key: 'sample', label: 'Образец', type: 'color', def: [0, 0, 0, 1] },
    { key: 'width', label: 'Допуск', type: 'number', unit: '°', def: 20, min: 1, max: 180, step: 1, digits: 0 },
    slider('h8', 'Образец: оттенок'), slider('s8', 'Образец: насыщенность'), slider('l8', 'Образец: яркость'),
  ],
  render(ctx, input, v) {
    const adj = HSL_SECTORS.flatMap((_, i) => hslKeys(i).map((k): number => v[k]))
    const [hue, saturation, brightness] = rgbToHsv(v.sample)
    const picked = hslKeys(8).map((k): number => saturation * brightness > 0.02 ? v[k] : 0)
    if (adj.every((x) => x === 0) && picked.every((x) => x === 0)) return input
    return ctx.pass(FRAGMENT, { uInput: input, uAdj: adj, uPicked: picked, uRange: [hue, v.width] })
  },
}
