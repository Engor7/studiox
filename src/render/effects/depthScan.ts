/// «Волна по глубине»: светящийся фронт идёт сквозь сцену по её глубине — от ближнего к дальнему или обратно.
/// Сама по себе — скан, сонар, «сканер» в кадре; с «Пройдено» — переход: слой проявляется или исчезает по глубине,
/// цвет приходит волной. «Ход» анимируют ключами («Пустить» — ключи с плейхеда) или «Повторять» — волны сами, раз в N секунд.
import { COLOR_GLSL, linearRgb } from './colorMath'
import type { Color } from '../../lib/types'
import type { EffectDef, FxValues } from './types'

const FRAGMENT = /* glsl */ `
${COLOR_GLSL}
uniform sampler2D uInput, uDepth, uGlow;
uniform vec4 uRect;
uniform vec2 uAspect;
uniform vec3 uColor;
uniform float uFront, uWidth, uBand, uGlowAmount, uLines;
uniform int uPattern, uAfter;
uniform bool uFar;
float bandAt(vec2 uv) {
  float d = texture(uDepth, uv).r;
  float z = uFar ? 1.0 - d : d;
  // Ширина задана по глубине; узкая полоса на ровной глубине не рвётся: держим хотя бы полтора пикселя
  float w = max(uWidth, fwidth(z) * 1.5);
  float x = (uFront - z) / w;
  float b = exp(-x * x * 2.0) + (x > 0.0 ? exp(-x * 0.9) * 0.25 : 0.0);
  if (uPattern == 1) {
    // Линии постоянной глубины позади фронта
    float lx = z / uLines, lw = fwidth(lx) * 1.2;
    float line = 1.0 - smoothstep(0.0, max(lw, 1e-4), abs(fract(lx + 0.5) - 0.5));
    b = exp(-x * x * 2.0) * 0.5 + line * (x > 0.0 ? exp(-x * 0.35) : 0.0) * step(-1.0, x);
  } else if (uPattern >= 2) {
    // Сетка и точки — по кадру, шаг в долях большей стороны слоя
    vec2 g = (uv - uRect.xy) / uRect.zw * uAspect / uLines;
    float px = max(length(fwidth(g)), 1e-4);
    if (uPattern == 2) {
      vec2 f = abs(fract(g + 0.5) - 0.5);
      b *= 0.15 + 0.85 * (1.0 - smoothstep(0.0, px * 1.2, min(f.x, f.y)));
    } else {
      float r = length(fract(g) - 0.5);
      b *= 1.0 - smoothstep(0.17 - px * 0.7, 0.17 + px * 0.7, r);
    }
  }
  return b;
}
void main() {
  vec4 c = texture(uInput, vUv);
  if (c.a <= 0.0) { o = c; return; }
  float d = texture(uDepth, vUv).r, z = uFar ? 1.0 - d : d;
  // Пройдено фронтом: 1 — позади него, мягко на полуширину
  float passed = smoothstep(-uWidth, uWidth * 0.5, uFront - z);
  vec3 lin = toLin(c.rgb / c.a);
  float a = c.a;
  if (uAfter == 1) a *= passed;
  else if (uAfter == 2) a *= 1.0 - passed;
  else if (uAfter == 3) lin = mix(vec3(lum(lin)), lin, passed);
  else if (uAfter == 4) lin *= mix(0.12, 1.0, passed);
  // Фронт виден и там, где слой ещё скрыт: он и проявляет
  float b = bandAt(vUv) * uBand;
  vec3 add = uColor * b + uColor * texture(uGlow, vUv).r * uGlowAmount;
  float shown = max(a, uAfter == 1 || uAfter == 2 ? clamp(lum(add), 0.0, 1.0) * c.a : 0.0);
  vec3 rgb = a > 0.0 ? lin * a + add * c.a : add * c.a;
  o = vec4(toEnc(rgb / max(shown, 1e-5)) * shown, shown);
}`

/** Только полоса — для свечения вокруг неё */
const BAND = /* glsl */ `
uniform sampler2D uDepth;
uniform float uFront, uWidth;
uniform bool uFar;
void main() {
  float d = texture(uDepth, vUv).r, z = uFar ? 1.0 - d : d, x = (uFront - z) / max(uWidth, 1e-4);
  o = vec4(exp(-x * x * 2.0), 0.0, 0.0, 1.0);
}`

/** Где фронт сейчас: «Ход» от 0 до 1 проводит его от самого ближнего до самого дальнего с запасом на ширину полосы */
function frontOf(v: FxValues, time: number) {
  const p = v.every > 0 ? (((time - v.offset) / v.every) % 1 + 1) % 1 : Math.min(1, Math.max(0, v.progress))
  return -v.width * 2 + p * (1 + v.width * 4)
}

const look = { group: 'Вид', closed: true }

export const depthScan: EffectDef = {
  type: 'depthScan', name: 'Волна по глубине', category: 'Карта глубины',
  depthMap: true,
  params: [
    { key: 'progress', label: 'Ход', type: 'percent', min: 0, max: 1, step: 0.001, digits: 1, def: 0.4, when: (v) => !(v.every > 0) },
    { key: 'every', label: 'Повторять', type: 'number', min: 0, max: 10, step: 0.05, digits: 2, def: 0, unit: 'с' },
    { key: 'dir', label: 'Откуда', type: 'select', def: 0, options: [{ value: 0, label: 'Ближнее → дальнее' }, { value: 1, label: 'Дальнее → ближнее' }] },
    { key: 'after', label: 'Пройдено', type: 'select', def: 0, options: ['Как есть', 'Появляется', 'Исчезает', 'Цвет приходит', 'Свет приходит'].map((label, value) => ({ value, label })) },
    { key: 'color', label: 'Цвет', type: 'color', def: [0.45, 0.85, 1, 1] },
    { key: 'band', label: 'Яркость', type: 'percent', min: 0, max: 3, step: 0.005, digits: 0, def: 1 },
    { key: 'width', label: 'Ширина', type: 'percent', min: 0.005, max: 0.5, step: 0.001, digits: 1, def: 0.04 },
    { key: 'pattern', label: 'Узор', type: 'select', def: 0, options: ['Полоса', 'Линии', 'Сетка', 'Точки'].map((label, value) => ({ value, label })), ...look },
    { key: 'lines', label: 'Шаг узора', type: 'percent', min: 0.005, max: 0.2, step: 0.001, digits: 1, def: 0.025, when: (v) => v.pattern > 0, ...look },
    { key: 'glow', label: 'Свечение', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 0.5, ...look },
    { key: 'offset', label: 'Сдвиг повтора', type: 'number', min: 0, max: 10, step: 0.05, digits: 2, def: 0, unit: 'с', when: (v) => v.every > 0, ...look },
  ],
  presets: [
    { label: 'Скан', values: { after: 0, pattern: 1, color: [0.45, 0.85, 1, 1], band: 1, width: 0.04, glow: 0.5 } },
    { label: 'Сонар', values: { after: 4, pattern: 0, every: 2.5, color: [0.4, 1, 0.75, 1], band: 1.4, width: 0.03, glow: 0.8 } },
    { label: 'Проявление', values: { after: 1, pattern: 0, color: [1, 0.85, 0.6, 1], band: 1.2, width: 0.05, glow: 0.6 } },
    { label: 'Цвет волной', values: { after: 3, pattern: 0, color: [1, 1, 1, 1], band: 0.4, width: 0.08, glow: 0.2 } },
    { label: 'Сетка', values: { after: 0, pattern: 2, color: [1, 0.35, 0.8, 1], band: 1.5, width: 0.06, glow: 0.4, lines: 0.02 } },
  ],
  animated: (v) => v.every > 0,
  neutral: (v) => v.band <= 0 && v.glow <= 0 && Math.round(v.after) === 0,
  render(ctx, input, v) {
    if (!ctx.depthMap) return input
    const depth = ctx.depthMap()
    const front = frontOf(v, ctx.time), far = Math.round(v.dir) === 1
    const w = ctx.rect[2] * input.width, h = ctx.rect[3] * input.height, m = Math.max(w, h, 1)
    const band = v.glow > 0 ? ctx.blur(ctx.pass(BAND, { uDepth: depth, uFront: front, uWidth: v.width, uFar: far }), m * 0.012) : depth
    return ctx.pass(FRAGMENT, {
      uInput: input, uDepth: depth, uGlow: band, uRect: ctx.rect, uAspect: [w / m, h / m], uColor: linearRgb(v.color as unknown as Color),
      uFront: front, uWidth: v.width, uBand: v.band, uGlowAmount: v.glow > 0 ? v.glow : 0, uLines: v.lines,
      uPattern: Math.round(v.pattern), uAfter: Math.round(v.after), uFar: far,
    })
  },
}
