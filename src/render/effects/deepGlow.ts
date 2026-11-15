/// «Глубокое свечение»: свет в линейном пространстве, восемь октав Гаусса с удвоением σ. Равная энергия на октаву даёт спад 1/r²,
/// как у настоящего света: плотное ядро и длинный мягкий хвост. Крупные октавы считаются на уменьшенных копиях: радиус в сотни единиц стоит
/// столько же, сколько маленький. Растяжение — те же октавы в повёрнутой сжатой копии, отсюда анаморфные полосы.
import type { EffectDef, FxContext, FxImage } from './types'
import { COLOR_GLSL, srgbToLinear } from './colorMath'

const OCT = 8
/** Ещё одна октава сверху: для радуги красный берёт радиус вдвое шире */
const ALL = OCT + 1

/** Свет: мягкая маска порога, насыщенность, окраска. Премультиплирован, линейный. Яркое светит полной силой, порог его не вычитает */
const LIGHT = /* glsl */ `
uniform sampler2D uInput;
uniform float uThresh, uKnee, uSat, uTintMix;
uniform vec3 uTint;
${COLOR_GLSL}
void main() {
  vec4 c = texture(uInput, vUv);
  vec3 rgb = toLin(unpremul(c));
  // По самому яркому каналу: насыщенный синий огонь так же ярок, как белый, хотя по яркости тёмный
  float y = maxOf(rgb);
  float k = uKnee * 0.5 * min(uThresh, 1.0 - uThresh);
  float m = clamp((y - uThresh + k) / max(2.0 * k, 1e-5), 0.0, 1.0);
  vec3 l = rgb * m * m * (3.0 - 2.0 * m);
  l = max(mix(vec3(lum(l)), l, uSat), 0.0);
  l = mix(l, uTint * maxOf(l), uTintMix);
  o = vec4(l * c.a, c.a);
}`

/** Повёрнутая сжатая копия: тексел шире вдоль оси в uTexel.x / uTexel.y раз, по оси — среднее n отсчётов, без пропусков. */
const SQUISH = /* glsl */ `
uniform sampler2D uLevel;
uniform vec2 uSize, uTexel, uCenter, uAxis;
uniform float uLevelPx;
uniform int uTaps;
void main() {
  vec2 q = (vUv * uSize - uSize * 0.5) * uTexel;
  vec2 perp = vec2(uAxis.y, -uAxis.x);
  vec2 lsize = vec2(textureSize(uLevel, 0));
  vec4 sum = vec4(0.0);
  for (int j = 0; j < 16; j++) {
    if (j >= uTaps) break;
    float u = q.x + ((float(j) + 0.5) / float(uTaps) - 0.5) * uTexel.x;
    vec2 t = (uCenter + uAxis * u + perp * q.y) / uLevelPx;
    // Самплер прижимает к краю, а за краем света нет
    vec2 cov = clamp(min(t, lsize - t) + 0.5, 0.0, 1.0);
    sum += texture(uLevel, t / lsize) * cov.x * cov.y;
  }
  o = sum / float(uTaps);
}`

/** Сложение октав. B-сплайн при увеличении: ни ступеней, ни ромбов от билинейной выборки. Сверху — «Белое ядро» и сложение по виду на чёрном. */
const COMPOSE = /* glsl */ `
uniform sampler2D uInput${Array.from({ length: ALL }, (_, i) => `, uG${i}`).join('')};
${Array.from({ length: ALL }, (_, i) => `uniform vec4 uA${i};\nuniform vec2 uB${i};\nuniform vec3 uW${i};`).join('\n')}
uniform float uHot, uVivid, uBright;
uniform bool uOnly;
${COLOR_GLSL}
vec4 bspline(sampler2D tex, vec2 t) {
  vec2 size = vec2(textureSize(tex, 0));
  vec2 p = t - 0.5, f = fract(p), i = floor(p);
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  vec2 w3 = f * f * f / 6.0;
  vec2 s0 = w0 + w1, s1 = 1.0 - s0;
  vec2 c0 = (i - 0.5 + w1 / s0) / size, c1 = (i + 1.5 + w3 / max(s1, 1e-6)) / size;
  return s0.x * s0.y * texture(tex, c0) + s1.x * s0.y * texture(tex, vec2(c1.x, c0.y))
    + s0.x * s1.y * texture(tex, vec2(c0.x, c1.y)) + s1.x * s1.y * texture(tex, c1);
}
vec3 hot(vec3 x) {
  // Ниже единицы — точно то же число. Выше: срезанная энергия переливается в остальные каналы, насыщенное ядро белеет как раскалённое.
  // С сочностью срез идёт по самому яркому каналу, а переливание в белое слабее: оттенок не съезжает и не выгорает
  float m = maxOf(x);
  if (m <= 1.0) return x;
  vec3 c = mix(min(x, vec3(1.0)), x / max(m, 1.0), uVivid);
  float over = dot(max(x - 1.0, 0.0), vec3(1.0));
  return c + (1.0 - c) * (1.0 - exp(-over * uHot * (1.0 - 0.7 * uVivid) * 2.0));
}
void main() {
  vec4 c = texture(uInput, vUv);
  vec2 p = vUv * vec2(textureSize(uInput, 0));
  vec3 g = vec3(0.0);
${Array.from({ length: ALL }, (_, i) => `  g += uW${i} * bspline(uG${i}, vec2(dot(uA${i}.xy, p), dot(uA${i}.zw, p)) + uB${i}).rgb;`).join('\n')}
  if (uVivid > 0.0) {
    // Сочность: из света уходит белая примесь (доля самого слабого канала), соотношение цветных — то же, поэтому оттенок прежний,
    // только гуще; сверху — больше света. Серый свет так и остаётся серым: цвета в нём нет
    float m = maxOf(g);
    vec3 n = g / max(m, 1e-6);
    float w = min(minOf(n) * uVivid, 0.999);
    g = (n - w) / (1.0 - w) * m * (1.0 + 2.0 * uVivid);
  }
  if (uBright > 0.0) {
    // Яркость: усиление с мягким потолком по самому яркому каналу, m·(1 + k)/(1 + k·m). Слабый и средний свет ярче в 1 + k раз,
    // единица остаётся единицей, пересвет не выше (1 + k)/k — ореол ярче, а ядро не выгорает в белое, как от «Силы».
    // Степень меньше единицы поднимала дальний хвост в туман на весь кадр. Оттенок тот же: все каналы умножаются на одно число
    float k = 4.0 * uBright;
    g *= (1.0 + k) / (1.0 + k * maxOf(g));
  }
  // Прибавка считается по виду слоя на чёрном: на непрозрачном это просто свет поверх, на прозрачном — тот же свет с альфой.
  // Где свечения нет, разность точно ноль и слой остаётся до байта
  vec3 x0 = toLin(c.rgb);
  vec3 e = max(toEnc(hot(x0 + max(g, 0.0))) - toEnc(x0), 0.0);
  vec3 rgb = uOnly ? e : c.rgb + e;
  float a = min(1.0, max(uOnly ? 0.0 : c.a, maxOf(rgb)));
  o = vec4(min(rgb, vec3(a)), a);
}`

/**
 * Веса октав по каналам, сумма каждого — 1. Ореол наклоняет энергию к крупным октавам. Радуга — дисперсия: у красного радиус больше
 * в 2^радуга раз, у синего во столько же меньше, то есть веса сдвинуты на долю октавы. Мельче нулевой октавы — нулевая: она почти резкая
 */
function weights(halo: number, chroma: number) {
  const t = (halo - 0.5) * 2
  const base = Array.from({ length: OCT }, (_, i) => 2 ** (t * 1.5 * (i - (OCT - 1) / 2)))
  const sum = base.reduce((a, b) => a + b, 0)
  return [chroma, 0, -chroma].map((d) => {
    const w = new Array<number>(ALL).fill(0)
    base.forEach((b, i) => {
      const at = Math.max(0, i + d), lo = Math.floor(at), f = at - lo
      w[lo] += (b / sum) * (1 - f)
      if (f) w[lo + 1] += (b / sum) * f
    })
    return w
  })
}

/** Пирамида света: уровень l — точные средние 2^l×2^l пикселей. Строится по мере надобности. */
function pyramid(ctx: FxContext, light: FxImage) {
  const levels = [light]
  return (l: number) => {
    while (levels.length <= l) {
      const top = levels[levels.length - 1]
      levels.push(ctx.boxDown(top, Math.ceil(top.width / 2), Math.ceil(top.height / 2)))
    }
    return levels[l]
  }
}

export const deepGlow: EffectDef = {
  type: 'deepGlow',
  name: 'Глубокое свечение',
  category: 'Стилизация',
  presets: [
    { label: 'Мягкое', values: {} },
    { label: 'Неон', values: { intensity: 2.2, vivid: 0.35, radius: 70, halo: 0.38, sat: 1.5, hot: 0.85 } },
    { label: 'Дымка', values: { intensity: 0.9, radius: 420, halo: 0.78, sat: 0.85, hot: 0.2 } },
    { label: 'Анаморф', values: { intensity: 1.8, radius: 420, halo: 0.5, stretch: 1, tint: [0.45, 0.7, 1, 1], tintMix: 0.75, hot: 0.6 } },
    { label: 'Призма', values: { intensity: 1.5, radius: 160, halo: 0.5, chroma: 0.8, sat: 1.2, hot: 0.5 } },
    { label: 'Солнце', values: { intensity: 1.7, radius: 360, halo: 0.58, tint: [1, 0.62, 0.28, 1], tintMix: 0.5, hot: 0.8 } },
  ],
  params: [
    { key: 'intensity', label: 'Сила', type: 'percent', min: 0, max: 5, def: 1 },
    { key: 'vivid', label: 'Сочность', type: 'percent', min: 0, max: 1, def: 0 },
    { key: 'bright', label: 'Яркость', type: 'percent', min: 0, max: 1, def: 0 },
    { key: 'radius', label: 'Радиус', type: 'number', min: 0, max: 800, step: 0.5, digits: 1, def: 120 },
    { key: 'halo', label: 'Ореол', type: 'percent', min: 0, max: 1, def: 0.5 },
    { key: 'thresh', label: 'Порог', type: 'percent', min: 0, max: 1, def: 0 },
    { key: 'knee', label: 'Мягкость порога', type: 'percent', min: 0, max: 1, def: 0.5 },
    { key: 'hot', label: 'Белое ядро', type: 'percent', min: 0, max: 1, def: 0.5 },
    { key: 'sat', label: 'Насыщенность', type: 'percent', min: 0, max: 2, def: 1, group: 'Цвет', closed: true },
    { key: 'tint', label: 'Цвет', type: 'color', def: [1, 0.62, 0.28, 1], group: 'Цвет', closed: true },
    { key: 'tintMix', label: 'Окраска', type: 'percent', min: 0, max: 1, def: 0, group: 'Цвет', closed: true },
    { key: 'chroma', label: 'Радуга', type: 'percent', min: 0, max: 1, def: 0, group: 'Цвет', closed: true },
    { key: 'stretch', label: 'Растяжение', type: 'percent', min: 0, max: 1, def: 0, group: 'Форма', closed: true },
    { key: 'angle', label: 'Угол', type: 'angle', min: -180, max: 180, step: 0.5, digits: 1, def: 0, group: 'Форма', closed: true },
    { key: 'only', label: 'Только свечение', type: 'toggle', min: 0, max: 1, def: 0 },
  ],
  // На видео и фото светится яркое, у текста и фигур — вся форма. Огни на фото малы по площади: их свету нужна сила больше
  defaults: (t): Record<string, number> => (t.solid ? { thresh: 0.6, intensity: 2.5 } : {}),
  neutral: (v) => !v.intensity || !v.radius,
  // Хвост крупной октавы заметен до ~2σ, при широком ореоле — до 3,5σ, яркость (до 5×) — ещё на σ дальше. У красного в радуге σ больше
  pad: (v) => v.radius * 2 ** v.chroma * (2 + 1.5 * v.halo + v.bright) + 2,
  render(ctx, input, v) {
    if (!v.intensity || !v.radius) return input
    const tint = [srgbToLinear(v.tint[0]), srgbToLinear(v.tint[1]), srgbToLinear(v.tint[2])]
    const peak = Math.max(...tint, 1e-4)
    const light = ctx.pass(LIGHT, { uInput: input, uThresh: v.thresh, uKnee: v.knee, uSat: v.sat, uTintMix: v.tintMix, uTint: tint.map((c) => c / peak) })
    const level = pyramid(ctx, light)
    const maxL = Math.max(0, Math.floor(Math.log2(Math.min(input.width, input.height) / 2)))
    // Октава считается на уровне, где её σ — 3–6 текселей. Дисперсию вносят уменьшение (4^L − 1)/12 и B-сплайн 4^L/3: вычитаем
    const levelFor = (sigma: number) => Math.max(0, Math.min(maxL, Math.floor(Math.log2(Math.max(1, sigma / 3)))))
    const left = (sigma: number, tex: number, L: number) => Math.sqrt(Math.max(0, sigma * sigma - (4 ** L - 1) / 12 - (tex * tex) / 3)) / tex
    const top = v.radius * ctx.pxPerUnit
    const k = 2 ** (v.stretch * 4)
    const w = weights(v.halo, v.chroma)
    const uniforms: Record<string, number | boolean | number[] | FxImage> = { uInput: input, uHot: v.hot, uVivid: v.vivid, uBright: v.bright, uOnly: v.only >= 0.5 }
    // Направление в кадре, а не на слое: 0° — по горизонтали, против часовой. Строки сверху вниз
    const phi = ((v.angle + ctx.rotation) * Math.PI) / 180
    const axis = [Math.cos(phi), -Math.sin(phi)]
    const center = [input.width / 2, input.height / 2]
    for (let i = 0; i < ALL; i++) {
      // Лишняя октава нужна только радуге: без неё её место занимает предыдущая с нулевым весом
      if (i === OCT && !v.chroma) {
        for (const k of ['uG', 'uA', 'uB']) uniforms[`${k}${i}`] = uniforms[`${k}${i - 1}`]
        uniforms[`uW${i}`] = [0, 0, 0]
        continue
      }
      const sigma = top * 2 ** (i - OCT + 1)
      let img: FxImage, A: number[], B: number[]
      if (k <= 1.0001) {
        const L = levelFor(sigma)
        const px = 2 ** L
        img = ctx.blur(level(L), left(sigma, px, L), true)
        A = [1 / px, 0, 0, 1 / px]
        B = [0, 0]
      } else {
        const L = levelFor(sigma / k)
        const ty = 2 ** L, tx = ty * k
        const ex = Math.abs(axis[0]) * input.width + Math.abs(axis[1]) * input.height
        const ey = Math.abs(axis[1]) * input.width + Math.abs(axis[0]) * input.height
        const size = [Math.ceil(ex / tx) + 2, Math.ceil(ey / ty) + 2]
        const squished = ctx.passTo(SQUISH, { uLevel: level(L), uSize: size, uTexel: [tx, ty], uCenter: center, uAxis: axis, uLevelPx: ty, uTaps: Math.min(16, Math.ceil(k)) }, size[0], size[1])
        img = ctx.blur(squished, left(sigma / k, ty, L), true)
        const perp = [axis[1], -axis[0]]
        A = [axis[0] / tx, axis[1] / tx, perp[0] / ty, perp[1] / ty]
        B = [size[0] / 2 - (axis[0] * center[0] + axis[1] * center[1]) / tx, size[1] / 2 - (perp[0] * center[0] + perp[1] * center[1]) / ty]
      }
      uniforms[`uG${i}`] = img
      uniforms[`uA${i}`] = A
      uniforms[`uB${i}`] = B
      uniforms[`uW${i}`] = [w[0][i], w[1][i], w[2][i]].map((x) => x * v.intensity)
    }
    return ctx.pass(COMPOSE, uniforms)
  },
}
