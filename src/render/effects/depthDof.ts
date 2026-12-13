/// «Размытие по глубине»: объектив с малой глубиной резкости по карте глубины видео или фото. Фокус — доля глубины
/// (на холсте — клик по предмету), вне зоны резкости кружок рассеяния растёт с расстоянием до неё.
/// Сбор вместо разброса: пиксель берёт соседей, чей кружок до него дотягивается, — так ближнее размытие ложится поверх
/// резкого края, а дальнее не затекает на резкий предмет (нет ореола). Вес — 1/r², светлое весит больше: блики — пятна.
/// Считается на уменьшенной копии, где наибольший кружок не больше REACH текселей; радиус сбора — по максимуму в плитке.
import { COLOR_GLSL } from './colorMath'
import type { EffectDef, FxValues } from './types'

const REACH = 24
const TILE = 8

const COC_GLSL = /* glsl */ `
uniform float uFocus, uZone, uAmount, uNear, uFar;
// Кружок в текселях рабочей копии, со знаком: меньше нуля — ближе фокуса
float cocOf(float z) {
  float d = max(abs(z - uFocus) - uZone * 0.5, 0.0);
  float r = uAmount * min(d / 0.5, 2.0);
  return z < uFocus ? -r * uNear : r * uFar;
}`

const COC = /* glsl */ `
uniform sampler2D uDepth;
${COC_GLSL}
void main() {
  float z = texture(uDepth, vUv).r;
  o = vec4(cocOf(z), z, 0.0, 1.0);
}`

/** Наибольший кружок в плитке (R) и наибольший ближний (G). */
const TILE_MAX = /* glsl */ `
uniform sampler2D uCoc;
void main() {
  ivec2 n = textureSize(uCoc, 0), b = ivec2(gl_FragCoord.xy) * ${TILE};
  float all = 0.0, near = 0.0;
  for (int j = 0; j < ${TILE}; j++) for (int i = 0; i < ${TILE}; i++) {
    float c = texelFetch(uCoc, min(b + ivec2(i, j), n - 1), 0).r;
    all = max(all, abs(c));
    near = max(near, -c);
  }
  o = vec4(all, near, 0.0, 1.0);
}`

const DILATE = /* glsl */ `
uniform sampler2D uTile;
void main() {
  ivec2 n = textureSize(uTile, 0), p = ivec2(gl_FragCoord.xy);
  vec2 m = vec2(0.0);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) m = max(m, texelFetch(uTile, clamp(p + ivec2(i, j), ivec2(0), n - 1), 0).rg);
  o = vec4(m, 0.0, 1.0);
}`

/** Сбор: uCover — вместо цвета доля веса от ближних соседей (она перекрывает резкое при сборке). */
const GATHER = /* glsl */ `
${COLOR_GLSL}
uniform sampler2D uColor, uCoc, uTile;
uniform float uBokeh;
uniform bool uCover;
uniform vec4 uRect;
void main() {
  vec2 cz = texture(uCoc, vUv).rg;
  float cp = cz.x, zp = cz.y, R = max(abs(cp), texture(uTile, vUv).r);
  if (R < 0.5) { o = uCover ? vec4(0.0) : texture(uColor, vUv); return; }
  vec2 px = 1.0 / vec2(textureSize(uColor, 0));
  // За краем слоя — его край: иначе пустой запас цели делал бы края кадра прозрачными
  vec2 lo = uRect.xy + px * 0.5, hi = uRect.xy + uRect.zw - px * 0.5;
  vec4 sum = vec4(0.0);
  float total = 0.0, near = 0.0;
  for (int i = 0; i < 96; i++) {
    float fi = float(i) + 0.5, a = fi * 2.39996323, r = sqrt(fi / 96.0) * R;
    vec2 uv = clamp(vUv + vec2(cos(a), sin(a)) * r * px, lo, hi);
    vec4 c = texture(uColor, uv);
    vec2 s = texture(uCoc, uv).rg;
    float rs = abs(s.x);
    // Дальнее не растекается по ближнему шире, чем размыт сам ближний пиксель
    if (s.y > zp) rs = min(rs, abs(cp));
    float w = clamp(rs - r + 0.5, 0.0, 1.0) / max(rs * rs, 0.25);
    w *= 1.0 + uBokeh * 6.0 * smoothstep(0.55, 1.0, lum(unpremul(c)));
    sum += c * w;
    total += w;
    if (s.x < 0.0 && s.y < zp - 1e-3) near += w;
  }
  if (uCover) o = vec4(total > 0.0 ? near / total : 0.0, 0.0, 0.0, 1.0);
  else o = total > 0.0 ? sum / total : texture(uColor, vUv);
}`

const COMPOSE = /* glsl */ `
uniform sampler2D uInput, uDepth, uBlur, uCover;
uniform float uScale;
uniform vec4 uRect;
${COC_GLSL}
void main() {
  vec4 sharp = texture(uInput, vUv);
  vec2 q = (vUv - uRect.xy) / uRect.zw;
  if (any(lessThan(q, vec2(0.0))) || any(greaterThan(q, vec2(1.0)))) { o = sharp; return; }
  float c = abs(cocOf(texture(uDepth, vUv).r)) * uScale;
  float m = max(smoothstep(0.35, 1.5, c), texture(uCover, vUv).r);
  o = m <= 0.0 ? sharp : mix(sharp, texture(uBlur, vUv), m);
}`

const detail = { group: 'Подробно', closed: true }

/** Наибольший кружок в пикселях цели. */
const reach = (v: FxValues, px: number) => v.amount * px * 2 * Math.max(v.near, v.far)

export const depthDof: EffectDef = {
  type: 'depthDof', name: 'Размытие по глубине', category: 'Карта глубины',
  depthMap: true,
  canvas: { pick: 'focus' },
  params: [
    { key: 'focus', label: 'Фокус', type: 'percent', min: 0, max: 1, step: 0.002, digits: 1, def: 0.15 },
    { key: 'amount', label: 'Размытие', type: 'number', min: 0, max: 200, step: 0.25, digits: 1, def: 18 },
    { key: 'zone', label: 'Зона резкости', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.08 },
    { key: 'bokeh', label: 'Блики', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.35 },
    { key: 'near', label: 'Спереди', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 1, ...detail },
    { key: 'far', label: 'Сзади', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 1, ...detail },
  ],
  presets: [
    { label: 'Портрет', values: { focus: 0.12, amount: 22, zone: 0.06, bokeh: 0.4 } },
    { label: 'Мягко', values: { focus: 0.15, amount: 9, zone: 0.12, bokeh: 0.2 } },
    { label: 'Макро', values: { focus: 0.1, amount: 45, zone: 0.02, bokeh: 0.6 } },
    { label: 'Фокус вдали', values: { focus: 0.85, amount: 26, zone: 0.1, bokeh: 0.35, near: 1.4 } },
  ],
  neutral: (v) => v.amount <= 0 || (v.near <= 0 && v.far <= 0),
  render(ctx, input, v) {
    if (!ctx.depthMap) return input
    const depth = ctx.depthMap()
    const R = reach(v, ctx.pxPerUnit)
    if (R < 0.5) return input
    const k = Math.max(1, R / REACH)
    const color = k > 1.001 ? ctx.boxDown(input, Math.ceil(input.width / k), Math.ceil(input.height / k)) : input
    // Пирамида даёт ступени по 2: настоящий масштаб рабочей копии
    const scale = color.width / input.width
    const coc = { uFocus: v.focus, uZone: v.zone, uAmount: v.amount * ctx.pxPerUnit * scale, uNear: v.near, uFar: v.far }
    const cz = ctx.passTo(COC, { uDepth: depth, ...coc }, color.width, color.height)
    const tiles = ctx.passTo(TILE_MAX, { uCoc: cz }, Math.ceil(color.width / TILE), Math.ceil(color.height / TILE))
    const tile = ctx.pass(DILATE, { uTile: tiles })
    const blur = ctx.passTo(GATHER, { uColor: color, uCoc: cz, uTile: tile, uBokeh: v.bokeh, uCover: false, uRect: ctx.rect }, color.width, color.height)
    const cover = ctx.passTo(GATHER, { uColor: color, uCoc: cz, uTile: tile, uBokeh: v.bokeh, uCover: true, uRect: ctx.rect }, color.width, color.height)
    return ctx.pass(COMPOSE, { uInput: input, uDepth: depth, uBlur: blur, uCover: cover, uScale: 1 / scale, uRect: ctx.rect, ...coc })
  },
}
