/// Блёстки на поверхности: неподвижные искры с независимыми вспышками, по умолчанию на светлых участках.
/// Положение задаёт номер искры, накопленная фаза меняет только яркость; перемотка не меняет рисунок.
import { HASH_GLSL } from './noiseGlsl'
import type { EffectDef, FxValues } from './types'

const VERTEX = /* glsl */ `
${HASH_GLSL}
uniform vec4 uRect;
uniform vec2 uPointRange;
uniform float uClock[16];
uniform float uSize, uVariety, uTwinkle;
uniform float uBurst, uOnLight, uThreshold, uRayLen, uColorMix;
uniform sampler2D uInput;
uniform vec4 uColor, uColor2;
uniform uint uSeed;
out float vOpacity, vScale, vStar;
out vec4 vColor;
uniform int uShape;
void main() {
  uint id = uint(gl_VertexID);
  uvec3 h = pcg(uvec3(id, uSeed, 1987u)), h2 = pcg(h);
  vec3 r = vec3(h) / 4294967296.0, s = vec3(h2) / 4294967296.0;
  int group = int(id % 16u);
  float clock = uClock[group];
  // Плавное мерцание разнесено по фазе: точки не гаснут все одновременно
  float light = 0.5 + 0.5 * sin(clock + s.y * 6.2831853);
  float twinkle = light * light * light;
  if (uBurst > 0.0) twinkle = pow(light, 1.0 + uBurst * 24.0) * (1.0 + uBurst * 2.0);
  vOpacity = (0.45 + 0.55 * r.z) * mix(1.0, twinkle, uTwinkle);
  vec2 uv = uRect.xy + r.xy * uRect.zw;
  if (uOnLight > 0.0) {
    vec4 base = texture(uInput, uv);
    float luminance = dot(base.rgb / max(base.a, 1e-6), vec3(0.2126, 0.7152, 0.0722));
    float low = min(uThreshold, 0.999);
    vOpacity *= mix(1.0, smoothstep(low, min(1.0, low + 0.35), luminance), uOnLight);
  }
  vec2 colorHash = vec2(pcg(h2).xy) / 4294967296.0;
  float blend = colorHash.x < uColorMix * 0.5 ? 1.0 : colorHash.y * uColorMix * 0.3;
  vColor = mix(uColor, uColor2, blend);
  float diameter = uSize * mix(1.0, 0.45 + 1.1 * s.z, uVariety);
  if (uShape >= 4) diameter *= uRayLen;
  float drawn = clamp(max(2.0, diameter), uPointRange.x, uPointRange.y);
  // Точка меньше пикселя сохраняет площадь, а не превращается в яркий квадрат размером с пиксель
  vScale = diameter / drawn;
  vStar = uShape == 1 || (uShape == 2 && r.z > 0.75) ? 1.0 : 0.0;
  gl_PointSize = drawn;
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}`

const FRAGMENT = /* glsl */ `
in float vOpacity, vScale, vStar;
in vec4 vColor;
uniform float uSoft;
uniform int uShape;
out vec4 o;
void main() {
  vec2 p = (gl_PointCoord - 0.5) * 2.0;
  float d = length(p);
  if (vStar > 0.5) {
    // Четыре вогнутых луча: без угла atan, определён и в самом центре
    vec2 q = abs(p);
    d = sqrt(q.x) + sqrt(q.y);
  }
  float aa = max(fwidth(d), 1e-4);
  float coverage = 1.0 - smoothstep(1.0 - max(uSoft, aa), 1.0, d);
  if (uShape >= 3) {
    vec2 q = abs(p);
    float diamond = q.x + q.y;
    float rays = min(max(q.x * 6.0, q.y), max(q.y * 6.0, q.x));
    float edge = uShape == 3 ? diamond : rays;
    float aa = max(fwidth(edge), 1e-4);
    // Сглаживание по обе стороны границы: внутреннее съедало длину тонких лучей при малом разрешении.
    coverage = 1.0 - smoothstep(1.0 - uSoft - aa * 0.5, 1.0 + aa * 0.5, edge);
    if (uShape >= 4) coverage *= max(0.0, 1.0 - max(q.x, q.y));
    if (uShape == 5) {
      float radius = length(p), aa = max(fwidth(radius), 1e-4);
      float gem = 1.0 - smoothstep(max(0.0, 0.35 - max(uSoft * 0.35, aa)), 0.35, radius);
      float core = 1.0 - smoothstep(0.0, max(0.1, aa), radius);
      coverage = min(1.0, gem + coverage * 0.6 + core);
    }
  }
  if (vScale < 1.0) {
    // Маленькая частица распределяет площадь между четырьмя пикселями.
    // Выборка круга одной точкой зависела от дробного положения и почти гасила пылинки
    float s = uSoft, s2 = s * s;
    float circle = 0.78539816 * (1.0 - s + 0.3 * s2);
    float star = (1.0 - 2.0 * s + 1.8 * s2 - 0.8 * s2 * s + s2 * s2 / 7.0) / 6.0;
    float area = mix(circle, star, vStar);
    if (uShape == 3) area = 0.5 * (1.0 - s + 0.3 * s2);
    if (uShape >= 4) area = uShape == 4 ? 0.08 : 0.12;
    coverage = 4.0 * vScale * vScale * area * max(0.0, 1.0 - abs(p.x)) * max(0.0, 1.0 - abs(p.y));
  }
  float a = coverage * vOpacity;
  a *= vColor.a;
  o = vec4(vColor.rgb * a, a);
}`

const COMPOSE = /* glsl */ `
uniform sampler2D uInput, uPoints, uGlow;
uniform float uAmount, uGlowK;
void main() {
  vec4 base = texture(uInput, vUv);
  // Экранное сложение осветляет исходник и не создаёт непрозрачных точек за его силуэтом
  vec3 dust = texture(uPoints, vUv).rgb + texture(uGlow, vUv).rgb * uGlowK * 0.8;
  vec3 light = 1.0 - exp(-3.0 * dust);
  o = vec4(base.rgb + (base.a - base.rgb) * light * uAmount, base.a);
}`

const view = { group: 'Вид частиц', closed: true }
const twinkle = { group: 'Мерцание', closed: true }
const idle = (v: FxValues) => v.amount <= 0 || v.count <= 0 || (v.color[3] <= 0 && (v.colorMix <= 0 || v.color2[3] <= 0))

export const glitter: EffectDef = {
  type: 'glitter',
  name: 'Блёстки',
  category: 'Стилизация',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
    { key: 'count', label: 'Количество', type: 'number', min: 0, max: 5000, step: 1, digits: 0, def: 400 },
    { key: 'size', label: 'Размер', type: 'number', min: 0.2, max: 80, step: 0.1, digits: 1, def: 5 },
    { key: 'color', label: 'Цвет', type: 'color', def: [1, 1, 1, 1] },
    { key: 'onLight', label: 'Только на светлом', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
    { key: 'threshold', label: 'Порог света', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.55, ...view, when: (v) => v.onLight > 0 },
    { key: 'shape', label: 'Форма', type: 'select', def: 4, options: ['Точки', 'Звёздочки', 'Смешанные', 'Ромбы', 'Лучи', 'Стразы'].map((label, value) => ({ value, label })), ...view },
    { key: 'color2', label: 'Второй цвет', type: 'color', def: [1, 0.6, 0.85, 1], ...view },
    { key: 'colorMix', label: 'Разные цвета', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...view },
    { key: 'rayLen', label: 'Длина лучей', type: 'percent', min: 1, max: 6, step: 0.01, digits: 0, def: 3, ...view, when: (v) => v.shape >= 4 },
    { key: 'variety', label: 'Разный размер', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.65, ...view },
    { key: 'soft', label: 'Мягкость', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.15, ...view },
    { key: 'glow', label: 'Ореол', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.25, ...view },
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...view },
    { key: 'speed', label: 'Скорость', type: 'number', min: 0, max: 5, step: 0.05, digits: 2, unit: '×', def: 1, rate: true, ...twinkle },
    { key: 'twinkle', label: 'Глубина мерцания', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1, ...twinkle },
    { key: 'burst', label: 'Короткие вспышки', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.75, ...twinkle },
  ],
  presets: [
    { label: 'Блики на светлом', values: {} },
    { label: 'Стразы', values: { shape: 5, count: 60, size: 6, burst: 0.7, glow: 0.5, onLight: 0 } },
    { label: 'Гламур', values: { shape: 2, color2: [1, 0.6, 0.85, 1], colorMix: 0.6, count: 500, size: 3.5, burst: 0.5, onLight: 0 } },
    { label: 'Золотые искры', values: { shape: 4, color: [1, 0.65, 0.16, 1], count: 300, size: 4, burst: 0.65, glow: 0.35, onLight: 0.8 } },
    { label: 'Мелкое мерцание', values: { shape: 0, count: 1800, size: 1.5, burst: 0.65, glow: 0.15 } },
    { label: 'Ромбы', values: { shape: 3, count: 220, size: 4, burst: 0.7, onLight: 0 } },
    { label: 'Длинные лучи', values: { shape: 4, count: 120, size: 6, rayLen: 5, burst: 0.85, glow: 0.3 } },
  ],
  neutral: idle,
  animated: (v) => !idle(v) && v.speed > 0 && v.twinkle > 0,
  render(ctx, input, v) {
    if (idle(v)) return input
    const phase = v.speedPhase ?? 0
    // Фазы свёрнуты в JS double: часовой таймлайн не теряет точность мерцания на GPU.
    const clock = Array.from({ length: 16 }, (_, i) => ((phase * (4 + i) / 16) % 1) * 2 * Math.PI)
    const points = ctx.points(VERTEX, FRAGMENT, {
      uRect: ctx.rect, uClock: clock,
      uSize: Math.max(0.2, v.size) * ctx.pxPerUnit, uVariety: v.variety, uTwinkle: v.twinkle,
      uSeed: Math.floor(v.seed) >>> 0, uShape: Math.round(v.shape), uSoft: v.soft,
      uInput: input, uBurst: v.burst, uOnLight: v.onLight, uThreshold: v.threshold, uRayLen: v.rayLen,
      uColor: v.color, uColor2: v.color2, uColorMix: v.colorMix,
    }, Math.min(5000, Math.max(0, Math.round(v.count))), input)
    const glow = v.glow > 0 ? ctx.blur(points, Math.max(1, v.size) * ctx.pxPerUnit) : points
    return ctx.pass(COMPOSE, {
      uInput: input, uPoints: points, uGlow: glow, uAmount: v.amount, uGlowK: v.glow,
    })
  },
}
