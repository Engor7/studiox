/// Блёстки на поверхности: неподвижные искры с независимыми вспышками, по умолчанию на светлых участках.
/// Положение задаёт номер искры, накопленная фаза меняет только яркость и длину лучей; перемотка не меняет рисунок.
/// Искры копят свет в плавающей цели выше 1: горячее ядро уходит в белое, цвет остаётся на лучах и ореоле.
import { HASH_GLSL } from './noiseGlsl'
import type { EffectDef, FxValues } from './types'

const VERTEX = /* glsl */ `
${HASH_GLSL}
uniform vec4 uRect;
uniform vec2 uPointRange;
uniform float uClock[16];
uniform float uSize, uVariety, uTwinkle;
uniform float uBurst, uOnLight, uThreshold, uRayLen, uColorMix;
uniform sampler2D uInput, uStats;
uniform vec4 uColor, uColor2;
uniform uint uSeed;
uniform int uShape;
out float vOpacity, vScale, vStar, vFlash, vHue, vPx;
out vec2 vTurn;
out vec4 vColor;
void main() {
  uint id = uint(gl_VertexID);
  uvec3 h = pcg(uvec3(id, uSeed, 1987u)), h2 = pcg(h), h3 = pcg(h2);
  vec3 r = vec3(h) / 4294967296.0, s = vec3(h2) / 4294967296.0;
  int group = int(id % 16u);
  float clock = uClock[group];
  // Плавное мерцание разнесено по фазе: точки не гаснут все одновременно
  float light = 0.5 + 0.5 * sin(clock + s.y * 6.2831853);
  float flash = uBurst > 0.0 ? pow(light, 1.0 + uBurst * 24.0) : light * light * light;
  vOpacity = (0.45 + 0.55 * r.z) * mix(1.0, flash * (1.0 + uBurst * 2.0), uTwinkle);
  vFlash = mix(1.0, flash, uTwinkle);
  vec2 uv = uRect.xy + r.xy * uRect.zw;
  vec4 base = texture(uInput, uv);
  // Центр искры только на самом слое: лучи и ореол выходят за край, а искр в пустоте нет
  vOpacity *= base.a;
  if (uOnLight > 0.0) {
    float luminance = dot(base.rgb / max(base.a, 1e-6), vec3(0.2126, 0.7152, 0.0722));
    float low = min(uThreshold, 0.999);
    float gate = smoothstep(low, min(1.0, low + 0.35), luminance);
    // Однотонный слой (фигура, текст одним цветом): светлых участков на нём нет, блёстки по всей поверхности
    vec4 st = texture(uStats, vec2(0.5));
    float mean = st.r / max(st.b, 1e-6), spread = sqrt(max(0.0, st.g / max(st.b, 1e-6) - mean * mean));
    gate = mix(gate, 1.0, 1.0 - smoothstep(0.02, 0.08, spread));
    vOpacity *= mix(1.0, gate, uOnLight);
  }
  vec2 colorHash = vec2(h3.xy) / 4294967296.0;
  float blend = colorHash.x < uColorMix * 0.5 ? 1.0 : colorHash.y * uColorMix * 0.3;
  vColor = mix(uColor, uColor2, blend);
  vHue = float(h3.z) / 4294967296.0;
  // Размеры по степенному закону: много мелких искр и редкие крупные — так блёстки выглядят богаче ровного разброса
  float diameter = uSize * mix(1.0, 0.4 + 2.2 * s.z * s.z * s.z, uVariety);
  if (uShape >= 4) diameter *= uRayLen;
  if (uShape == 3) diameter *= 1.6;
  vStar = uShape == 1 || (uShape == 2 && r.z > 0.6) ? 1.0 : 0.0;
  // Вогнутая звёздочка темнее круга того же размера: спрайт крупнее, чтобы на вид они были соразмерны
  if (vStar > 0.5) diameter *= 1.4;
  float drawn = clamp(max(2.0, diameter), uPointRange.x, uPointRange.y);
  // Точка меньше пикселя сохраняет площадь, а не превращается в яркий квадрат размером с пиксель.
  // Сравнение, а не одно деление: на Metal d / d бывает 0,99999994, и обычная искра рисовалась бы мягким квадратом
  vScale = diameter < drawn ? diameter / drawn : 1.0;
  vPx = 2.0 / drawn;
  // Звёзды смотрят почти в одну сторону, как блики через звёздный фильтр; на вспышке чуть доворачиваются
  float angle = (s.x - 0.5) * 0.24 + (1.0 - vFlash) * 0.2;
  vTurn = vec2(cos(angle), sin(angle));
  gl_PointSize = drawn;
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}`

const FRAGMENT = /* glsl */ `
in float vOpacity, vScale, vStar, vFlash, vHue, vPx;
in vec2 vTurn;
in vec4 vColor;
uniform float uSoft, uRayLen, uIris;
uniform int uShape;
out vec4 o;
const float SQRT_PI = 1.7724539;

// Луч от центра в обе стороны: сужается к концу, яркость падает как (1 − u)^1,3. Уже половины пикселя он не становится и
// гаснет медленнее площади: иначе тонкий луч мелкой искры мерцает лесенкой или пропадает совсем.
float ray(float along, float across, float len, float width) {
  float a = pow(max(0.0, 1.0 - abs(along) / len), 1.3);
  float w = width * (0.25 + 0.75 * a), wd = max(w, vPx * 0.45);
  return a * exp(-across * across / (wd * wd)) * sqrt(w / wd);
}
// Интеграл луча по площади спрайта: 2·len·√π·width·∫a(0,25 + 0,75a)du, a = (1 − u)^1,3
float rayArea(float len, float width) { return 2.0 * len * SQRT_PI * width * (0.25 / 2.3 + 0.75 / 3.6); }

// Искра: горячее ядро, четыре главных луча, тонкие диагонали и мягкий ореол. Лучи растут вместе со вспышкой.
float star(vec2 q, float core, float width, float diag, float diagK, out float area) {
  float len = mix(0.5, 1.0, vFlash), r2 = dot(q, q);
  float c = max(core, vPx * 0.5), halo = core * 2.6;
  float v = 2.2 * exp(-r2 / (c * c)) * (core * core) / (c * c) + 0.1 * vFlash * exp(-r2 / (halo * halo));
  v += 1.5 * (ray(q.x, q.y, len, width) + ray(q.y, q.x, len, width));
  vec2 d = vec2(q.x + q.y, q.y - q.x) * 0.70710678;
  v += 1.5 * diagK * (ray(d.x, d.y, len * diag, width * 0.7) + ray(d.y, d.x, len * diag, width * 0.7));
  area = (3.14159265 * (2.2 * core * core + 0.1 * vFlash * halo * halo) + 3.0 * (rayArea(len, width) + diagK * rayArea(len * diag, width * 0.7))) * 0.25;
  return v;
}

void main() {
  vec2 p = (gl_PointCoord - 0.5) * 2.0;
  vec2 q = vec2(vTurn.x * p.x - vTurn.y * p.y, vTurn.y * p.x + vTurn.x * p.y);
  float soft = 0.6 + 2.7 * uSoft;
  float coverage = 0.0, area = 0.0;
  if (uShape == 0 || (uShape == 2 && vStar < 0.5)) {
    // Точка — выпуклая блёстка: в центре полная яркость, к краю на 45% темнее
    float d = length(p), aa = max(fwidth(d), 1e-4);
    coverage = (1.0 - smoothstep(1.0 - max(uSoft, aa), 1.0, d)) * (1.0 - 0.45 * min(1.0, d * d));
    float s = uSoft, s2 = s * s;
    area = 0.78539816 * (1.0 - s + 0.3 * s2) * 0.775;
  } else if (uShape == 1 || uShape == 2) {
    // Звёздочка ✦: вогнутые лучи с чётким краем, к центру светлее, в середине горячее ядро и тонкие диагонали.
    // На вспышке звёздочка раскрывается из половины своего размера
    float len = mix(0.55, 1.0, vFlash);
    vec2 a = abs(q) / len;
    float d = pow(pow(a.x, 0.6) + pow(a.y, 0.6), 1.0 / 0.6), aa = max(fwidth(d), 1e-4);
    float body = 1.0 - smoothstep(1.0 - max(uSoft * 0.6, aa), 1.0 + aa * 0.5, d);
    float shade = 1.0 - min(d, 1.0);
    coverage = body * (0.35 + 0.65 * shade * shade);
    // Площадь ✦ с этой заливкой — 0,448 len² (численно), у ядра π·1,6·c², у диагоналей — интеграл луча
    float c = 0.1 * len * soft, cd = max(c, vPx * 0.5), r2 = dot(q, q);
    coverage += 1.6 * exp(-r2 / (cd * cd)) * (c * c) / (cd * cd);
    vec2 g = vec2(q.x + q.y, q.y - q.x) * 0.70710678;
    coverage += 0.35 * (ray(g.x, g.y, len * 0.42, 0.035 * soft) + ray(g.y, g.x, len * 0.42, 0.035 * soft));
    area = (0.448 * len * len + 3.14159265 * 1.6 * c * c + 0.35 * 2.0 * rayArea(len * 0.42, 0.035 * soft)) * 0.25;
  } else if (uShape == 4) {
    float k = 2.0 / uRayLen;
    coverage = star(q, 0.1 * k * soft, 0.09 * k * soft, 0.45, 0.4, area);
  } else if (uShape == 3) {
    // Ромб с гранями: свет сверху слева, светлая площадка в середине, на вспышке — искра поверх
    vec2 a = abs(q) / 0.62;
    float edge = a.x * 1.25 + a.y, aa = max(fwidth(edge), 1e-4);
    float body = 1.0 - smoothstep(1.0 - uSoft - aa * 0.5, 1.0 + aa * 0.5, edge);
    float facet = q.y < 0.0 ? (q.x < 0.0 ? 1.0 : 0.72) : (q.x < 0.0 ? 0.5 : 0.32);
    facet = mix(facet, 1.0, 1.0 - smoothstep(0.34, 0.4, edge));
    float glint = star(q, 0.07 * soft, 0.035 * soft, 0.5, 0.3, area);
    coverage = body * facet * 0.5 + glint * 0.6 * vFlash * vFlash;
    area = 0.615 * 0.65 * 0.5 * 0.25 + area * 0.6 * vFlash * vFlash;
  } else {
    // Страз: круглая огранка — грани светятся по очереди со вспышкой, светлый ободок и лучи.
    // Яркость граней симметрична относительно центра: вспышка не сдвигает центр тяжести искры.
    float rg = 0.35, r = length(q), aa = max(fwidth(r), 1e-4);
    float body = 1.0 - smoothstep(rg - max(uSoft * 0.35 * rg, aa), rg, r);
    vec2 a = abs(q);
    float sector = (q.x * q.y > 0.0 ? 0.0 : 2.0) + (a.x > a.y ? 1.0 : 0.0);
    float facet = 0.4 + 0.6 * (0.5 + 0.5 * sin(sector * 2.39996 + vHue * 6.2831853 + vFlash * 4.0));
    facet = mix(facet, 1.0, 1.0 - smoothstep(rg * 0.4, rg * 0.48, r));
    float t = (r - rg * 0.86) / (rg * 0.12), rim = exp(-t * t) * 0.5;
    float k = 2.0 / uRayLen;
    float glint = star(q, 0.1 * k * soft, 0.07 * k * soft, 0.35, 0.25, area);
    // Ободок горит только на вспышке, грани тускнеют: угасший страз не похож на пузырь с кольцом
    coverage = body * (facet * 0.5 * mix(0.4, 1.0, vFlash) + rim * vFlash) + glint * vFlash;
    area = 3.14159265 * rg * rg * 0.6 * mix(0.4, 1.0, vFlash) * 0.25 + area * vFlash;
  }
  if (vScale < 1.0) {
    // Маленькая частица распределяет площадь между четырьмя пикселями.
    // Выборка формы одной точкой зависела от дробного положения и почти гасила искры
    coverage = 4.0 * vScale * vScale * area * max(0.0, 1.0 - abs(p.x)) * max(0.0, 1.0 - abs(p.y));
  }
  vec3 tint = vColor.rgb;
  if (uIris > 0.0) {
    // Голографический перелив: у каждой искры свой оттенок, вдоль лучей он уходит дальше по спектру
    vec3 spectrum = mix(0.5 + 0.5 * cos(6.2831853 * (vHue + length(q) * 0.35 + vec3(0.0, 0.333, 0.667))), vec3(1.0), 0.2);
    tint = mix(tint, spectrum * max(tint.r, max(tint.g, tint.b)), uIris);
  }
  float a = coverage * vOpacity * vColor.a;
  o = vec4(tint * a, a);
}`

/** Среднее яркости и её квадрата по силуэту: однотонный слой отличается от фото разбросом яркости. */
const STATS = /* glsl */ `
uniform sampler2D uInput;
void main() {
  vec4 c = texture(uInput, vUv);
  float l = dot(c.rgb / max(c.a, 1e-6), vec3(0.2126, 0.7152, 0.0722));
  o = vec4(l * c.a, l * l * c.a, c.a, 1.0);
}`

const AVERAGE = /* glsl */ `
uniform sampler2D uLevel;
void main() {
  ivec2 n = textureSize(uLevel, 0);
  vec4 sum = vec4(0.0);
  for (int y = 0; y < 16; y++) {
    if (y >= n.y) break;
    for (int x = 0; x < 16; x++) {
      if (x >= n.x) break;
      sum += texelFetch(uLevel, ivec2(x, y), 0);
    }
  }
  o = sum / float(n.x * n.y);
}`

const COMPOSE = /* glsl */ `
uniform sampler2D uInput, uPoints, uGlow, uWide, uShade;
uniform float uAmount, uGlowK;
void main() {
  vec4 base = texture(uInput, vUv);
  // На почти белом свету некуда расти: тело искры серебрится (темнеет по своей форме), горячее ядро остаётся белым —
  // как серебряные блёстки на белой бумаге. На тёмном и среднем этого нет. Отвергнуто: размытая тень вокруг — грязные пятна
  float luminance = dot(base.rgb / max(base.a, 1e-6), vec3(0.2126, 0.7152, 0.0722));
  base.rgb *= 1.0 - (1.0 - exp(-1.5 * texture(uShade, vUv).a)) * smoothstep(0.82, 1.0, luminance) * 0.75 * uAmount;
  vec3 dust = texture(uPoints, vUv).rgb + (texture(uGlow, vUv).rgb * 0.8 + texture(uWide, vUv).rgb * 0.6) * uGlowK;
  vec3 light = (1.0 - exp(-3.0 * dust)) * uAmount;
  // Экранное сложение: на слое осветляет его, за краем лучи и ореол ложатся светом поверх того, что ниже
  o = vec4(base.rgb + (1.0 - base.rgb) * light, base.a + (1.0 - base.a) * max(light.r, max(light.g, light.b)));
}`

const view = { group: 'Вид частиц', closed: true }
const twinkle = { group: 'Мерцание', closed: true }
const idle = (v: FxValues) => v.amount <= 0 || v.count <= 0 || (v.color[3] <= 0 && (v.colorMix <= 0 || v.color2[3] <= 0))
/** Пикселей цели до края самой большой искры, в размерах «Размера» */
const reach = (v: FxValues) => (1 + 1.6 * v.variety) * (v.shape >= 4 ? v.rayLen : v.shape === 3 ? 1.6 : v.shape > 0 ? 1.4 : 1) / 2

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
    { key: 'iris', label: 'Перелив', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...view },
    { key: 'rayLen', label: 'Длина лучей', type: 'percent', min: 1, max: 6, step: 0.01, digits: 0, def: 3, ...view, when: (v) => v.shape >= 4 },
    { key: 'variety', label: 'Разный размер', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.65, ...view },
    { key: 'soft', label: 'Мягкость', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.15, ...view },
    { key: 'glow', label: 'Ореол', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.25, ...view },
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...view },
    { key: 'speed', label: 'Скорость', type: 'number', min: 0, max: 5, step: 0.05, digits: 2, unit: '×', def: 1, rate: true, ...twinkle },
    { key: 'twinkle', label: 'Глубина мерцания', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.85, ...twinkle },
    { key: 'burst', label: 'Короткие вспышки', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.75, ...twinkle },
  ],
  presets: [
    { label: 'Блики на светлом', values: {} },
    { label: 'Стразы', values: { shape: 5, count: 90, size: 8, burst: 0.7, glow: 0.5, onLight: 0 } },
    { label: 'Гламур', values: { shape: 2, color2: [1, 0.6, 0.85, 1], colorMix: 0.6, count: 900, size: 4, burst: 0.5, glow: 0.4, onLight: 0 } },
    { label: 'Золотые искры', values: { shape: 4, color: [1, 0.65, 0.16, 1], count: 300, size: 4, burst: 0.65, glow: 0.35, onLight: 0.8 } },
    { label: 'Мелкое мерцание', values: { shape: 0, count: 1800, size: 1.5, burst: 0.65, glow: 0.15 } },
    { label: 'Ромбы', values: { shape: 3, count: 220, size: 4, burst: 0.7, onLight: 0 } },
    { label: 'Длинные лучи', values: { shape: 4, count: 120, size: 6, rayLen: 5, burst: 0.85, glow: 0.3 } },
    { label: 'Голография', values: { shape: 4, count: 300, size: 6, iris: 1, burst: 0.7, glow: 0.4, onLight: 0 } },
  ],
  neutral: idle,
  animated: (v) => !idle(v) && v.speed > 0 && v.twinkle > 0,
  // Лучи и ореол крайних искр выходят за край слоя: цели нужен запас, иначе они обрезаны прямой линией
  pad: (v) => idle(v) ? 0 : v.size * (reach(v) + (v.glow > 0 ? 6 : 0)) + 1,
  render(ctx, input, v) {
    if (idle(v)) return input
    const phase = v.speedPhase ?? 0
    // Фазы свёрнуты в JS double: часовой таймлайн не теряет точность мерцания на GPU.
    const clock = Array.from({ length: 16 }, (_, i) => ((phase * (4 + i) / 16) % 1) * 2 * Math.PI)
    const stats = v.onLight > 0 ? ctx.passTo(AVERAGE, { uLevel: ctx.boxDown(ctx.pass(STATS, { uInput: input }), 1, 1) }, 1, 1) : input
    const points = ctx.points(VERTEX, FRAGMENT, {
      uRect: ctx.rect, uClock: clock,
      uSize: Math.max(0.2, v.size) * ctx.pxPerUnit, uVariety: v.variety, uTwinkle: v.twinkle,
      uSeed: Math.floor(v.seed) >>> 0, uShape: Math.round(v.shape), uSoft: v.soft,
      uInput: input, uStats: stats, uBurst: v.burst, uOnLight: v.onLight, uThreshold: v.threshold, uRayLen: v.rayLen,
      uColor: v.color, uColor2: v.color2, uColorMix: v.colorMix, uIris: v.iris,
    }, Math.min(5000, Math.max(0, Math.round(v.count))), input)
    const size = Math.max(1, v.size) * ctx.pxPerUnit
    const glow = v.glow > 0 ? ctx.blur(points, size * 0.6) : points
    // Широкий ореол из уже размытого: σ складываются квадратами, второй большой проход дешевле
    const wide = v.glow > 0 ? ctx.blur(glow, size * 1.9) : points
    return ctx.pass(COMPOSE, {
      uInput: input, uPoints: points, uGlow: glow, uWide: wide, uShade: points, uAmount: v.amount, uGlowK: v.glow,
    })
  },
}
