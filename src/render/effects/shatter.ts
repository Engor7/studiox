/// Цветные клетки слоя рассыпаются по ветру и собираются обратно: полёт зависит только от номера и хода.
/// Общая таблица порядка сохраняет совпадение вырезанных клеток и частиц, включая прозрачные слои.
import { HASH_GLSL } from './noiseGlsl'
import type { EffectDef, FxValues } from './types'

const FIELD = /* glsl */ `
${HASH_GLSL}
uniform sampler2D uInput;
uniform vec4 uRect;
uniform vec2 uBox, uStep, uDirection;
uniform uint uSeed;
uniform int uOrder;
void main() {
  ivec2 cell = ivec2(gl_FragCoord.xy);
  vec2 home = (vec2(cell) + 0.5) * uStep;
  float extent = max(1e-5, dot(abs(uDirection), uBox));
  float ord = 0.5 - dot(home - uBox * 0.5, uDirection) / extent;
  if (uOrder == 1) ord = length((home - uBox * 0.5) / max(1e-5, length(uBox * 0.5)));
  float random = hash01(pcg(uvec3(uvec2(cell), uSeed)).x);
  ord = uOrder == 2 ? random : mix(ord, random, 0.25);
  bool covered = texture(uInput, uRect.xy + home / uBox * uRect.zw).a >= 0.05;
  o = vec4(ord, covered ? ord : 10000.0, covered ? ord : -10000.0, 1.0);
}`

// Теоретические края порядка могут лежать в прозрачности: берём диапазон только настоящих частиц.
const RANGE = /* glsl */ `
uniform sampler2D uInput;
void main() {
  ivec2 size = textureSize(uInput, 0), p = ivec2(gl_FragCoord.xy) * 2;
  vec2 range = vec2(10000.0, -10000.0);
  for (int y = 0; y < 2; y++) for (int x = 0; x < 2; x++) {
    vec2 v = texelFetch(uInput, min(p + ivec2(x, y), size - 1), 0).gb;
    range = vec2(min(range.x, v.x), max(range.y, v.y));
  }
  o = vec4(0.0, range, 1.0);
}`

const PROGRESS = /* glsl */ `
uniform sampler2D uField, uRange;
uniform float uProgress, uLife;
float flight(ivec2 cell) {
  vec2 range = texelFetch(uRange, ivec2(0), 0).gb;
  float ord = clamp((texelFetch(uField, cell, 0).r - range.x) / max(1e-5, range.y - range.x), 0.0, 1.0);
  return clamp((uProgress * (1.0 + uLife) - ord) / uLife, 0.0, 1.0);
}`

const VERTEX = /* glsl */ `
${HASH_GLSL}
${PROGRESS}
uniform sampler2D uInput;
uniform vec4 uRect;
uniform vec2 uBox, uStep, uPointRange, uDirection;
uniform int uCols;
uniform uint uSeed;
uniform float uPx, uDist, uSpread, uBase, uTurb, uGravity, uFade, uShrink, uJitter;
uniform float uClock[16];
out vec4 vColor;
out float vScale, vDiameter;
float random(ivec2 c, uint seed) { return hash01(pcg(uvec3(uvec2(c), seed)).x); }
float vnoise(vec2 x, uint seed) {
  ivec2 i = ivec2(floor(x)); vec2 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(random(i, seed), random(i + ivec2(1, 0), seed), f.x),
             mix(random(i + ivec2(0, 1), seed), random(i + ivec2(1, 1), seed), f.x), f.y);
}
void main() {
  uint id = uint(gl_VertexID);
  ivec2 cell = ivec2(int(id) % uCols, int(id) / uCols);
  vec2 home = (vec2(cell) + 0.5) * uStep;
  vec4 color = texture(uInput, uRect.xy + home / uBox * uRect.zw);
  float t = flight(cell);
  vec3 r = vec3(pcg(uvec3(id, uSeed, 1987u))) / 4294967296.0;
  float angle = (r.x - 0.5) * uSpread * 3.14159265;
  vec2 direction = uDirection * cos(angle) + vec2(-uDirection.y, uDirection.x) * sin(angle);
  vec2 pos = home + direction * uDist * (0.4 + 0.6 * r.y) * (1.0 - (1.0 - t) * (1.0 - t));
  vec2 swirl = vec2(vnoise(home / 120.0 + vec2(t * 2.0), uSeed),
                    vnoise(home / 120.0 + vec2(31.0 + t * 2.0), uSeed)) - 0.5;
  pos += swirl * uDist * 0.35 * uTurb * t + vec2(0.0, uGravity * uDist * t * t);
  float clock = uClock[int(id % 16u)], own = r.z * 6.2831853;
  pos += vec2(sin(clock + own), cos(clock + own + r.x * 6.2831853)) * (0.5 * uJitter) * (1.0 - t);
  float diameter = min(uStep.x, uStep.y) * 0.92 * (1.0 - uShrink * t) * uPx;
  // Запас под сглаживание: обрезанный по диаметру спрайт теряет свет по всей окружности.
  float drawn = clamp(max(2.0, diameter + 2.0), uPointRange.x, uPointRange.y);
  vScale = diameter / drawn;
  vDiameter = diameter;
  gl_PointSize = drawn;
  // Частица должна успеть выйти за край: мгновенное затухание съедает облако ещё внутри слоя.
  vColor = color * pow(max(0.0, 1.0 - t * t), 1.0 + uFade * 3.0) * (t > 0.0 ? 1.0 : uBase);
  gl_Position = vec4((uRect.xy + pos / uBox * uRect.zw) * 2.0 - 1.0, 0.0, 1.0);
  if (color.a < 0.05 || vColor.a <= 0.0) gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
}`

const FRAGMENT = /* glsl */ `
in vec4 vColor;
in float vScale, vDiameter;
uniform int uShape;
out vec4 o;
void main() {
  vec2 p = (gl_PointCoord - 0.5) * 2.0;
  vec2 q = p / max(vScale, 1e-6);
  float d = uShape == 1 ? max(abs(q.x), abs(q.y)) : length(q);
  float aa = max(fwidth(d), 1e-4);
  float coverage = 1.0 - smoothstep(1.0 - aa * 0.5, 1.0 + aa * 0.5, d);
  if (vDiameter < 2.0) {
    // При мелком превью площадь сохраняется, иначе точки гаснут от дробного положения сетки.
    float area = uShape == 1 ? 1.0 : 0.78539816;
    coverage = 4.0 * vScale * vScale * area * max(0.0, 1.0 - abs(p.x)) * max(0.0, 1.0 - abs(p.y));
  }
  o = vColor * coverage;
}`

const COMPOSE = /* glsl */ `
${PROGRESS}
uniform sampler2D uInput, uPoints, uGlow;
uniform vec4 uRect;
uniform vec2 uBox, uStep;
uniform float uBase, uGlowMix;
void main() {
  vec2 p = (vUv - uRect.xy) / uRect.zw * uBox;
  ivec2 cell = clamp(ivec2(floor(p / uStep)), ivec2(0), textureSize(uField, 0) - 1);
  bool inside = all(greaterThanEqual(p, vec2(0.0))) && all(lessThan(p, uBox));
  float mask = inside && flight(cell) <= 0.0 ? 1.0 : 0.0;
  vec4 base = texture(uInput, vUv) * mask * (1.0 - uBase);
  o = clamp(base + texture(uPoints, vUv) + texture(uGlow, vUv) * uGlowMix, 0.0, 1.0);
}`

function progress(v: FxValues) {
  if (v.auto < 0.5) return v.dir >= 0.5 ? 1 - v.p : v.p
  if (v.cd <= 0) return v.dir >= 0.5 ? 0 : 1
  const duration = Math.max(1e-6, Math.min(v.duration, v.cd))
  const p = v.dir >= 0.5 ? 1 - v.ct / duration : 1 - (v.cd - v.ct) / duration
  return p <= 1e-9 ? 0 : p >= 1 - 1e-9 ? 1 : p
}

const flight = { group: 'Полёт', closed: true }
const view = { group: 'Вид', closed: true }

export const shatter: EffectDef = {
  type: 'shatter', name: 'Распад на частицы', category: 'Частицы', clipTime: true,
  params: [
    { key: 'auto', label: 'Автоматически', type: 'toggle', def: 1 },
    { key: 'duration', label: 'Длительность', type: 'number', min: 0.05, max: 10, step: 0.05, digits: 2, unit: 'с', def: 0.5, when: v => v.auto >= 0.5 },
    { key: 'p', label: 'Ход', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, when: v => v.auto < 0.5 },
    { key: 'dir', label: 'Что делает', type: 'select', def: 0, options: ['Исчезает', 'Появляется'].map((label, value) => ({ value, label })) },
    { key: 'size', label: 'Размер частиц', type: 'number', min: 2, max: 60, step: 0.5, digits: 1, def: 6 },
    { key: 'dist', label: 'Дальность', type: 'number', min: 0, max: 3000, step: 1, digits: 0, def: 500 },
    { key: 'angle', label: 'Направление', type: 'angle', step: 1, digits: 0, def: -60 },
    { key: 'spread', label: 'Разлёт', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5 },
    { key: 'order', label: 'Порядок', type: 'select', def: 0, options: ['Волной', 'Из центра', 'Случайно'].map((label, value) => ({ value, label })) },
    { key: 'base', label: 'Состоит из частиц', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0 },
    { key: 'life', label: 'Длина полёта', type: 'percent', min: 0.1, max: 1, step: 0.005, digits: 0, def: 0.5, ...flight },
    { key: 'turb', label: 'Завихрения', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5, ...flight },
    { key: 'gravity', label: 'Тяжесть', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0, ...flight },
    { key: 'fade', label: 'Тают', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.7, ...flight },
    { key: 'shrink', label: 'Уменьшаются', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.4, ...flight },
    { key: 'shape', label: 'Форма', type: 'select', def: 0, options: ['Точки', 'Квадраты'].map((label, value) => ({ value, label })), ...view },
    { key: 'glow', label: 'Свечение', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.2, ...view },
    { key: 'jitter', label: 'Дрожат на месте', type: 'number', min: 0, max: 40, step: 0.5, digits: 1, def: 0, ...view },
    { key: 'jitterRate', label: 'Частота дрожания', type: 'number', min: 0, max: 10, step: 0.05, digits: 2, def: 1, rate: true, ...view, when: v => v.jitter > 0 },
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...view },
  ],
  presets: [
    { label: 'Обычный', values: {} },
    { label: 'Песок', values: { size: 3, gravity: 0.8, angle: 30, turb: 0.2 } },
    { label: 'Искры вверх', values: { angle: -90, glow: 0.8, fade: 1 } },
    { label: 'Взрыв', values: { order: 1, spread: 1, dist: 900, life: 0.8 } },
    { label: 'Пиксели', values: { shape: 1, size: 14, turb: 0, spread: 0.1 } },
    { label: 'Живые точки', values: { base: 1, jitter: 3, auto: 0, p: 0 } },
  ],
  neutral: v => progress(v) <= 0 && v.base <= 0,
  animated: v => v.jitter > 0 && v.jitterRate > 0,
  pad: v => Math.min(4000, v.dist * 1.4 + v.jitter + 2),
  render(ctx, input, v) {
    const p = progress(v)
    if (p <= 0 && v.base <= 0) return input
    if (p >= 1) return ctx.pass('void main() { o = vec4(0.0); }', { uInput: input })
    const box = [ctx.rect[2] * input.width / ctx.pxPerUnit, ctx.rect[3] * input.height / ctx.pxPerUnit]
    let cs = Math.max(2, v.size, Math.sqrt(box[0] * box[1] / 250000), box[0] / 250000, box[1] / 250000)
    const cells = (length: number) => Math.max(1, Math.ceil(length / cs - 1e-9))
    let cols = cells(box[0]), rows = cells(box[1])
    // Округлённая сетка тоже должна укладываться в лимит, даже на длинном узком слое.
    while (cols * rows > 250000) {
      cs *= Math.max(1.001, Math.sqrt(cols * rows / 250000))
      cols = cells(box[0])
      rows = cells(box[1])
    }
    const step = [box[0] / cols, box[1] / rows], angle = v.angle * Math.PI / 180
    const seed = Math.floor(v.seed) >>> 0
    const field = ctx.passTo(FIELD, {
      uInput: input, uRect: ctx.rect, uBox: box, uStep: step,
      uDirection: [Math.cos(angle), Math.sin(angle)], uOrder: Math.round(v.order), uSeed: seed,
    }, cols, rows)
    let range = field
    while (range.width > 1 || range.height > 1) range = ctx.passTo(RANGE, { uInput: range }, Math.ceil(range.width / 2), Math.ceil(range.height / 2))
    const uniforms = {
      uInput: input, uField: field, uRange: range, uRect: ctx.rect, uBox: box, uStep: step,
      uProgress: Math.max(0, p), uLife: Math.max(0.1, v.life), uBase: v.base,
    }
    const phase = v.jitterRatePhase ?? 0
    const points = ctx.points(VERTEX, FRAGMENT, {
      ...uniforms, uCols: cols, uSeed: seed, uPx: ctx.pxPerUnit,
      uDirection: [Math.cos(angle), Math.sin(angle)], uDist: v.dist, uSpread: v.spread,
      uTurb: v.turb, uGravity: v.gravity, uFade: v.fade, uShrink: v.shrink, uShape: Math.round(v.shape), uJitter: v.jitter,
      uClock: Array.from({ length: 16 }, (_, i) => ((phase * (16 + i) / 16) % 1) * 2 * Math.PI),
    }, cols * rows, input)
    const glow = v.glow > 0 ? ctx.blur(points, cs * 1.5 * ctx.pxPerUnit) : points
    return ctx.pass(COMPOSE, { ...uniforms, uPoints: points, uGlow: glow, uGlowMix: v.glow })
  },
}
