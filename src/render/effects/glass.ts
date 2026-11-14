/// «Стекло»: слой становится линзой. На фоне («Применять к: Фону») гнёт то, что под слоем, в его силуэте; на самом слое — его же картинку.
/// Стекло читается преломлением, а не бликами: узкий крутой край гнёт по закону Снеллиуса и даёт тонкую линию контура,
/// «Линза» — пологий купол по всей форме — сдвигает и увеличивает то, что внутри. Свет — тонкая кайма и свет, прошедший насквозь.
/// Длины — в единицах слоя (на фоне — кадра). Рисунок поверхности привязан к слою и шевелится общим блоком движения.
import { MOTION_GLSL, MOTION_PARAMS, motionAnimated, motionOffset, motionUniforms } from './motion'
import { EDGE_GLSL, EDGE_OPTIONS } from './edgeGlsl'
import { HASH_GLSL } from './noiseGlsl'
import type { EffectDef, EffectParam, FxImage, FxValues } from './types'

/** Показатель преломления стекла. Силу задаёт «Преломление» — путь луча в стекле, а не он: отклонение ограничено при любом уклоне */
const IOR = 1.5
/** Наименьшее сглаживание высоты, пиксели цели: расстояние до края считается по пикселям, без него линия края и кайма ступенчатые */
const MIN_SOFT = 1.25
/** Отсчётов спектра при дисперсии */
const TAPS = 7

/** Высота поверхности от расстояния до края: красный — высота 0..1, зелёный — само расстояние в пикселях. */
const HEIGHT = /* glsl */ `
uniform sampler2D uDepth;
uniform float uEdge;
uniform int uProfile;
void main() {
  float d = texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r;
  float t = uEdge > 0.0 ? clamp(d / uEdge, 0.0, 1.0) : step(0.25, d);
  float q = (1.0 - t) * (1.0 - t);
  // Сквиркл: у самого края круче круга, к плоской части подходит мягче — без видимой границы скругления
  float h = uProfile == 0 ? sqrt(sqrt(max(1.0 - q * q, 0.0)))
    : uProfile == 1 ? sqrt(max(1.0 - q, 0.0))
    : uProfile == 2 ? t * t * (3.0 - 2.0 * t)
    : uProfile == 3 ? t
    : 1.0 - sqrt(max(1.0 - t * t, 0.0));
  o = vec4(h, d, 0.0, 1.0);
}`

const ALPHA = /* glsl */ `
uniform sampler2D uInput;
void main() { o = vec4(0.0, 0.0, 0.0, texture(uInput, vUv).a); }`

/** Силуэт своей области корректирующего: скруглённый прямоугольник с поворотом, край сглажен в пиксель. */
const REGION = /* glsl */ `
uniform sampler2D uInput;
uniform vec2 uCenter, uHalf, uTurn;
uniform float uRadius;
void main() {
  vec2 p = vUv * vec2(textureSize(uInput, 0)) - uCenter;
  vec2 q = vec2(uTurn.x * p.x + uTurn.y * p.y, -uTurn.y * p.x + uTurn.x * p.y);
  vec2 e = abs(q) - uHalf + uRadius;
  float d = length(max(e, 0.0)) + min(max(e.x, e.y), 0.0) - uRadius;
  o = vec4(0.0, 0.0, 0.0, clamp(0.5 - d, 0.0, 1.0));
}`

/** Тень отдельной картинкой: на фоне она ложится под слой, за его силуэт. */
const SHADOW = /* glsl */ `
uniform sampler2D uShadow;
uniform vec2 uOffset;
uniform vec4 uColor;
void main() {
  float s = texture(uShadow, vUv - uOffset).a * uColor.a;
  o = vec4(uColor.rgb * s, s);
}`

const GLASS = /* glsl */ `
${HASH_GLSL}
${EDGE_GLSL}
uniform sampler2D uInput, uBg, uSil, uShape, uHeight, uShadow, uLens;
uniform vec4 uReal;
uniform int uOutside;
uniform bool uBack, uFlat, uShadowOn, uLensOn;
uniform float uEdge, uBulge, uDepth, uDisp, uEdgeStep, uLensSize, uLensStep, uLensK, uZoom, uTwist;
uniform vec2 uOffset;
uniform vec2 uLight;
uniform vec3 uLightColor, uTint, uShadowColor;
uniform float uSpec, uShine, uRim, uRimWidth, uRimBack, uVolume, uIrid;
uniform float uSheen, uSheenPos, uSheenWidth, uSheenReach;
uniform float uTintK, uSat, uBright, uShadowK;
uniform vec2 uShadowOffset;
uniform int uPattern;
uniform float uPatK, uPatSize;
uniform vec2 uAnchor, uTurn;
${MOTION_GLSL}

float lattice(ivec2 c, uint level) {
  float v = hash01(pcg(uvec3(uint(c.x), uint(c.y), uMSeed + level * 977u)).x);
  return uMFlicker > 0.0 ? mix(v, cellFlicker(c, level), uMFlicker) : v;
}
// Плавный шум: значение не нужно, только его уклон в ячейках сетки
vec2 rippleSlope(vec2 g, int level) {
  ivec2 c;
  vec2 f = motionCell(g, level, c);
  uint l = uint(level);
  float a = lattice(c, l), b = lattice(c + ivec2(1, 0), l), e = lattice(c + ivec2(0, 1), l), k = lattice(c + ivec2(1, 1), l);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 du = 30.0 * f * f * (f - 1.0) * (f - 1.0);
  return vec2(du.x * mix(b - a, k - e, u.y), du.y * mix(e - a, k - b, u.x));
}
// Ребро и плитка: наклон растёт от −1 до 1 поперёк ячейки, как у цилиндрической линзы. У стыка он сходит к нулю за пиксель: шва нет
float ridge(float f, float soft) {
  return (2.0 * f - 1.0) * smoothstep(0.0, soft, f) * smoothstep(0.0, soft, 1.0 - f);
}
// Уклон рисунка поверхности в осях слоя: длина около единицы при полной силе
vec2 patternSlope(vec2 q) {
  if (uPattern == 0) return vec2(0.0);
  vec2 g = q / uPatSize;
  if (uPattern == 3) return (rippleSlope(g, 0) + rippleSlope(g * 2.0, 1) * 0.5) * 0.7;
  ivec2 c;
  vec2 f = motionCell(g, 0, c);
  float soft = clamp(1.5 / uPatSize, 0.02, 0.5);
  if (uPattern == 1) {
    float k = uMFlicker > 0.0 ? mix(1.0, 2.0 * cellFlicker(ivec2(c.x, 0), 0u), uMFlicker) : 1.0;
    return vec2(ridge(f.x, soft) * k, 0.0);
  }
  float k = uMFlicker > 0.0 ? mix(1.0, 2.0 * cellFlicker(c, 0u), uMFlicker) : 1.0;
  return vec2(ridge(f.x, soft), ridge(f.y, soft)) * k;
}
// Куда уходит луч, прошедший поверхность с таким уклоном: тангенс отклонения от прямого взгляда
vec2 bend(vec2 slope) {
  vec3 n = normalize(vec3(slope, 1.0));
  vec3 r = refract(vec3(0.0, 0.0, -1.0), n, ${(1 / IOR).toFixed(6)});
  return r.xy / max(-r.z, 0.2);
}
// Своя картинка слоя: за её краем пусто, поэтому отсчёт ложится поверх несмещённого цвета. Луч за картинкой — по правилу «За краем»
vec4 own(vec2 uv, vec4 here) {
  vec4 c = edgeTexture(uBg, uv, uReal, uOutside);
  return uBack ? c : vec4(c.rgb + here.rgb * (1.0 - c.a), 1.0);
}
void main() {
  vec2 size = vec2(textureSize(uInput, 0));
  vec2 px = 1.0 / size;
  vec4 src = texture(uInput, vUv);
  float sil = uFlat ? 1.0 : texture(uSil, vUv).a;
  float shadow = uShadowOn ? texture(uShadow, vUv - uShadowOffset).a * uShadowK : 0.0;
  if (sil <= 0.0) {
    o = uBack ? src : vec4(uShadowColor * shadow, shadow);
    return;
  }
  // Высота и её уклон. У корректирующего слоя края нет: поверхность ровная, работает только рисунок
  float dist = 30000.0;
  vec2 slope = vec2(0.0), dome = vec2(0.0), outward = vec2(0.0);
  if (!uFlat) {
    dist = texture(uShape, vUv).g;
    // Шаг разности растёт с шириной края: у широкого края высота меняется на доли шага половинного числа за пиксель
    vec2 e = px * uEdgeStep;
    vec2 grad = vec2(
      texture(uHeight, vUv + vec2(e.x, 0.0)).r - texture(uHeight, vUv - vec2(e.x, 0.0)).r,
      texture(uHeight, vUv + vec2(0.0, e.y)).r - texture(uHeight, vUv - vec2(0.0, e.y)).r) / (2.0 * uEdgeStep);
    outward = -grad;
    slope = outward * uEdge * uBulge;
    if (uLensOn) {
      // Купол по всей форме: уклон размытого силуэта смотрит внутрь, к её середине. У прямого края он около 0,4
      vec2 w = px * uLensStep;
      dome = vec2(
        texture(uLens, vUv + vec2(w.x, 0.0)).a - texture(uLens, vUv - vec2(w.x, 0.0)).a,
        texture(uLens, vUv + vec2(0.0, w.y)).a - texture(uLens, vUv - vec2(0.0, w.y)).a) / (2.0 * uLensStep) * uLensSize;
    }
  }
  vec2 p = vUv * size - uAnchor;
  vec2 q = vec2(p.x * uTurn.x + p.y * uTurn.y, -p.x * uTurn.y + p.y * uTurn.x);
  vec2 ps = patternSlope(q);
  vec2 pat = vec2(ps.x * uTurn.x - ps.y * uTurn.y, ps.x * uTurn.y + ps.y * uTurn.x);

  // Преломление. Край гнёт по Снеллиусу: сильнее всего у самого контура, отсюда его тонкая линия. Линза сдвигает всё внутри.
  // Цвета расходятся там, где луч гнётся круто, — на крае и рисунке; пологую линзу дисперсия почти не трогает
  vec2 steep = bend(slope) * uDepth + pat * uPatK * uPatSize * 0.5;
  // Линза тянет к середине формы, закрутка — вдоль её контура; увеличение и смещение двигают всё, что видно сквозь стекло, разом
  vec2 wide = (dome * uLensK + vec2(-dome.y, dome.x) * uTwist) * uLensSize + p * uZoom + uOffset;
  vec4 here = vec4(0.0);
  if (!uBack) {
    vec4 raw = texture(uBg, vUv);
    here = raw.a > 0.0 ? vec4(raw.rgb / raw.a, 1.0) : vec4(0.0);
  }
  vec4 c;
  if (uDisp > 0.0) {
    vec4 sum = vec4(0.0);
    vec3 total = vec3(0.0);
    for (int i = 0; i < ${TAPS}; i++) {
      float s = float(i) / ${(TAPS - 1).toFixed(1)};
      float k = (s - 0.5) * uDisp;
      vec4 t = own(vUv + (steep * (1.0 + k) + wide * (1.0 + k * 0.05)) * px, here);
      vec3 w = vec3(clamp(1.0 - 2.0 * s, 0.0, 1.0), 1.0 - abs(2.0 * s - 1.0), clamp(2.0 * s - 1.0, 0.0, 1.0));
      sum += vec4(t.rgb * w, t.a * w.g);
      total += w;
    }
    c = vec4(sum.rgb / total, sum.a / total.g);
  } else c = own(vUv + (steep + wide) * px, here);

  // Цвет стекла. Всё прибавками к исходному: при нулевых значениях цвет прежний до бита
  vec3 rgb = c.a > 0.0 ? c.rgb / c.a : vec3(0.0);
  float alpha = c.a;
  float luma = dot(rgb, vec3(0.299, 0.587, 0.114));
  rgb = max(rgb + (rgb - luma) * (uSat - 1.0), 0.0);
  rgb += rgb * uBright;
  vec3 tinted = mix(uTint, rgb * uTint, 0.65 * alpha);
  rgb += (tinted - rgb) * uTintK;
  alpha += (1.0 - alpha) * uTintK;

  // Свет. Нормаль — из уклона края и рисунка; направление света задано в кадре
  vec3 n = normalize(vec3(slope + pat * abs(uPatK) * 1.2, 1.0));
  float facing = dot(n.xy, uLight);
  // Свет проходит стекло насквозь: дальняя от света сторона светлее, ближняя темнее. Без бликов, одной плавной тенью
  rgb += rgb * clamp(dot(dome, uLight) * 2.5 + dot(pat, uLight) * abs(uPatK) * 0.5, -1.0, 1.0) * uVolume;
  // Радужная плёнка: цвет зависит только от наклона, без угла через atan
  vec3 film = 0.5 + 0.5 * cos(6.2831853 * (facing * 1.5 + n.z * 2.0 + vec3(0.0, 0.3333, 0.6667)));
  vec3 lightColor = uLightColor * (1.0 + (film * 1.6 - 1.0) * uIrid);
  vec3 l3 = normalize(vec3(uLight * 0.766, 0.643));
  vec3 hv = normalize(l3 + vec3(0.0, 0.0, 1.0));
  float flatSpec = pow(hv.z, uShine);
  float glow = max(pow(max(dot(n, hv), 0.0), uShine) - flatSpec, 0.0) / (1.0 - flatSpec) * uSpec;
  if (uRim > 0.0 && !uFlat) {
    float band = 1.0 - smoothstep(0.0, uRimWidth, dist);
    float len = length(outward);
    float side = len > 1e-6 ? dot(outward / len, uLight) : 0.0;
    float lit = max(side, 0.0), back = max(-side, 0.0);
    glow += band * band * (0.12 + lit * lit + back * back * uRimBack) * uRim;
  }
  if (uSheen > 0.0) {
    float u = dot(p, uLight) / uSheenReach + uSheenPos;
    float a = u / uSheenWidth, b = (u + uSheenWidth * 1.7) / (uSheenWidth * 0.3);
    glow += (exp(-a * a) + 0.4 * exp(-b * b)) * uSheen;
  }
  rgb += film * uIrid * (1.0 - n.z) * 0.6;
  rgb += lightColor * glow;
  alpha += (1.0 - alpha) * clamp(glow, 0.0, 1.0);

  if (uBack) o = vec4(rgb * alpha, alpha);
  else {
    // Своя альфа слоя остаётся: стекло не толще его силуэта
    float a = alpha * sil;
    o = vec4(rgb * a, a) + vec4(uShadowColor * shadow, shadow) * (1.0 - a);
  }
}`

const light = { group: 'Свет', closed: true }
const color = { group: 'Цвет', closed: true }
const bendGroup = { group: 'Искажение', closed: true }
const surface = { group: 'Поверхность', closed: true }
const shade = { group: 'Тень', closed: true }

const patterned = (v: FxValues) => v.pattern >= 0.5
const sheen = (v: FxValues) => v.sheen > 0
const shadowed = (v: FxValues) => v.shadow > 0

const PARAMS: EffectParam[] = [
  { key: 'edge', label: 'Край', type: 'number', min: 0, max: 300, step: 0.5, digits: 1, def: 18 },
  { key: 'refraction', label: 'Преломление', type: 'number', min: -600, max: 600, step: 0.5, digits: 1, def: 44 },
  { key: 'lens', label: 'Линза', type: 'percent', min: -3, max: 3, step: 0.01, digits: 0, def: 0.35 },
  { key: 'frost', label: 'Матовость', type: 'number', min: 0, max: 200, step: 0.25, digits: 1, def: 1.5 },
  { key: 'dispersion', label: 'Дисперсия', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.45 },
  { key: 'rim', label: 'Кайма', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 0.55 },
  { key: 'angle', label: 'Угол света', type: 'angle', step: 1, digits: 0, def: -30 },
  { key: 'profile', label: 'Профиль', type: 'select', min: 0, max: 4, def: 0, options: [{ value: 0, label: 'Жидкий' }, { value: 1, label: 'Линза' }, { value: 2, label: 'Мягкий' }, { value: 3, label: 'Фаска' }, { value: 4, label: 'Вогнутый' }], ...bendGroup },
  { key: 'bulge', label: 'Выпуклость', type: 'percent', min: 0, max: 3, step: 0.005, digits: 0, def: 1, ...bendGroup },
  { key: 'soften', label: 'Сглаживание', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...bendGroup },
  { key: 'lensSize', label: 'Размер линзы', type: 'number', min: 2, max: 600, step: 0.5, digits: 1, def: 70, ...bendGroup },
  { key: 'zoom', label: 'Увеличение', type: 'percent', min: 0.25, max: 4, step: 0.005, digits: 0, def: 1, ...bendGroup },
  { key: 'offsetX', label: 'Смещение X', type: 'number', min: -1000, max: 1000, step: 0.5, digits: 1, def: 0, ...bendGroup },
  { key: 'offsetY', label: 'Смещение Y', type: 'number', min: -1000, max: 1000, step: 0.5, digits: 1, def: 0, ...bendGroup },
  { key: 'twist', label: 'Закрутка', type: 'percent', min: -3, max: 3, step: 0.01, digits: 0, def: 0, ...bendGroup },
  { key: 'outside', label: 'За краем', type: 'select', min: 0, max: 2, def: 0, options: EDGE_OPTIONS, ...bendGroup },
  { key: 'lightColor', label: 'Цвет света', type: 'color', def: [1, 1, 1, 1], ...light },
  { key: 'rimWidth', label: 'Ширина каймы', type: 'number', min: 0.25, max: 40, step: 0.25, digits: 2, def: 1.5, ...light },
  { key: 'rimBack', label: 'Обратная кайма', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.7, ...light },
  { key: 'volume', label: 'Объём', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.12, ...light },
  { key: 'spec', label: 'Блик', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 0, ...light },
  { key: 'shine', label: 'Резкость блика', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.6, ...light, when: (v) => v.spec > 0 },
  { key: 'irid', label: 'Радужность', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...light },
  { key: 'sheen', label: 'Полоса блика', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...light },
  { key: 'sheenPos', label: 'Положение полосы', type: 'percent', min: -2, max: 2, step: 0.005, digits: 0, def: 0, ...light, when: sheen },
  { key: 'sheenWidth', label: 'Ширина полосы', type: 'percent', min: 0.02, max: 1, step: 0.005, digits: 0, def: 0.22, ...light, when: sheen },
  { key: 'tint', label: 'Оттенок', type: 'color', def: [1, 1, 1, 1], ...color },
  { key: 'tintAmount', label: 'Сила оттенка', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.05, ...color },
  { key: 'saturation', label: 'Насыщенность', type: 'percent', min: 0, max: 3, step: 0.005, digits: 0, def: 1.1, ...color },
  { key: 'brightness', label: 'Яркость', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0.04, ...color },
  { key: 'pattern', label: 'Узор', type: 'select', min: 0, max: 3, def: 0, options: [{ value: 0, label: 'Гладкое' }, { value: 1, label: 'Рифлёное' }, { value: 2, label: 'Плитка' }, { value: 3, label: 'Рябь' }], ...surface },
  { key: 'patAmount', label: 'Сила узора', type: 'percent', min: -2, max: 2, step: 0.005, digits: 0, def: 0.6, ...surface, when: patterned },
  { key: 'patSize', label: 'Размер узора', type: 'number', min: 2, max: 1000, step: 0.5, digits: 1, def: 48, ...surface, when: patterned },
  { key: 'patAngle', label: 'Угол узора', type: 'angle', step: 1, digits: 0, def: 0, ...surface, when: patterned },
  { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...surface, when: (v) => v.pattern >= 2.5 || (patterned(v) && (v.mJitter > 0 || v.mFlicker > 0)) },
  { key: 'shadow', label: 'Тень', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...shade },
  { key: 'shadowColor', label: 'Цвет тени', type: 'color', def: [0, 0, 0, 1], ...shade, when: shadowed },
  { key: 'shadowDistance', label: 'Расстояние', type: 'number', min: 0, max: 500, step: 0.5, digits: 1, def: 26, ...shade, when: shadowed },
  { key: 'shadowSoft', label: 'Мягкость', type: 'number', min: 0, max: 500, step: 0.5, digits: 1, def: 70, ...shade, when: shadowed },
  // Двигать можно только рисунок: без узора группа не нужна
  ...MOTION_PARAMS.map((p): EffectParam => ({ ...p, when: (v) => patterned(v) && (p.when?.(v) ?? true) })),
]

// Каждый вид называет всё, что отличает его от первого: остальное берётся по умолчанию
const PRESETS: EffectDef['presets'] = [
  { label: 'Жидкое стекло', values: {} },
  { label: 'Прозрачное', values: { edge: 10, refraction: 26, lens: 0.2, frost: 0, dispersion: 0.3, rim: 0.4, rimWidth: 1, volume: 0.06, tintAmount: 0, saturation: 1, brightness: 0 } },
  { label: 'Изгиб света', values: { edge: 8, refraction: 130, lens: 1.1, lensSize: 46, frost: 0.5, dispersion: 0.5, rim: 0.12, rimWidth: 1, volume: 0.06, tintAmount: 0, saturation: 1, brightness: 0 } },
  { label: 'Линза', values: { edge: 26, refraction: 70, lens: 0.3, lensSize: 110, frost: 1.5, dispersion: 0.7, rim: 0.5, volume: 0.16, tintAmount: 0.1, brightness: 0.06, shadow: 0.3, shadowDistance: 70, shadowSoft: 130 } },
  { label: 'Матовое', values: { edge: 14, refraction: 30, lens: 0.25, frost: 22, dispersion: 0.15, rim: 0.5, volume: 0.1, tintAmount: 0.14, saturation: 1.3, brightness: 0.06 } },
  { label: 'Капля', values: { profile: 1, edge: 44, refraction: 20, lens: 0.55, lensSize: 50, frost: 0, dispersion: 0.4, rim: 0.5, rimBack: 1, volume: 0.3, spec: 0.35, shine: 0.9, soften: 0.35, tintAmount: 0, saturation: 1.15, shadow: 0.35, shadowDistance: 10, shadowSoft: 26 } },
  { label: 'Хрусталь', values: { profile: 3, edge: 16, refraction: 30, lens: 0.2, frost: 0, dispersion: 1, rim: 0.9, rimWidth: 1.25, volume: 0.12, spec: 0.3, shine: 0.9, irid: 0.2, tintAmount: 0, saturation: 1.2, brightness: 0.04 } },
  { label: 'Рифлёное', values: { edge: 8, refraction: 24, lens: 0, frost: 1, dispersion: 0.25, rim: 0.45, volume: 0.15, pattern: 1, patAmount: 0.75, patSize: 26, tintAmount: 0.04 } },
  { label: 'Стеклоблоки', values: { edge: 8, refraction: 24, lens: 0, frost: 0.5, dispersion: 0.3, rim: 0.45, volume: 0.15, pattern: 2, patAmount: 0.7, patSize: 60, tintAmount: 0.04 } },
  { label: 'Живая вода', values: { edge: 20, refraction: 40, lens: 0.4, frost: 0, dispersion: 0.3, rim: 0.4, volume: 0.15, soften: 0.4, pattern: 3, patAmount: 0.35, patSize: 140, mDriftY: 18, mFlicker: 1, mFlickerRate: 0.6, mSoft: 1, tintAmount: 0, saturation: 1.15 } },
  { label: 'Дымчатое', values: { edge: 14, refraction: 36, lens: 0.3, frost: 8, dispersion: 0.25, rim: 0.5, volume: 0.12, tint: [0.03, 0.04, 0.06, 1], tintAmount: 0.5, saturation: 0.9, brightness: 0, shadow: 0.4 } },
  { label: 'Цветное', values: { edge: 18, refraction: 44, lens: 0.4, frost: 3, dispersion: 0.5, rim: 0.6, volume: 0.15, tint: [0.22, 0.48, 1, 1], tintAmount: 0.45, saturation: 1.4, brightness: 0.08, shadow: 0.32, shadowColor: [0.04, 0.1, 0.4, 1] } },
  { label: 'Лёд', values: { edge: 16, refraction: 40, lens: 0.25, frost: 9, dispersion: 0.3, rim: 0.8, volume: 0.15, pattern: 3, patAmount: 0.45, patSize: 30, tint: [0.78, 0.92, 1, 1], tintAmount: 0.26, saturation: 0.85, brightness: 0.1 } },
  { label: 'Голограмма', values: { edge: 18, refraction: 44, lens: 0.4, frost: 1, dispersion: 1, rim: 1, rimWidth: 2.5, volume: 0.12, irid: 0.85, sheen: 0.3, sheenPos: -0.25, tintAmount: 0.03, saturation: 1.4, brightness: 0.05 } },
  { label: 'Глянец', values: { edge: 12, refraction: 26, lens: 0.2, frost: 6, dispersion: 0.2, rim: 0.6, volume: 0.1, sheen: 0.2, sheenPos: -0.35, sheenWidth: 0.12, tintAmount: 0.1, saturation: 1.15, brightness: 0.05 } },
]

const lensOn = (v: FxValues) => v.lens !== 0 || v.twist !== 0 || v.volume > 0
const turn = (deg: number): [number, number] => [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)]

/** Ничего не меняет: ни света, ни цвета, ни искажения. Тогда шаг пропускается, и кадр прежний до бита */
const idle = (v: FxValues) =>
  v.frost <= 0 && v.spec <= 0 && v.rim <= 0 && v.volume <= 0 && v.irid <= 0 && v.sheen <= 0 && v.tintAmount <= 0 && v.saturation === 1 && v.brightness === 0 && v.shadow <= 0 &&
  (v.refraction === 0 || v.edge <= 0 || v.bulge <= 0) && v.lens === 0 && v.twist === 0 && v.zoom === 1 && v.offsetX === 0 && v.offsetY === 0 && (!patterned(v) || v.patAmount === 0)

export const glass: EffectDef = {
  type: 'glass',
  name: 'Стекло',
  category: 'Стилизация',
  params: PARAMS,
  presets: PRESETS,
  // Тень слоя ложится за его край; пара пикселей — чтобы за силуэтом всегда было «снаружи»
  pad: (v) => (v.shadow > 0 ? v.shadowDistance + v.shadowSoft * 1.5 : 0) + 2,
  // За кадром нужна вся форма в пределах того, что видит стекло у края: край, луч, купол линзы (3σ), матовость, тень
  overscan: (v, px) => (idle(v) ? 0 : Math.max(v.edge, Math.abs(v.refraction), lensOn(v) ? v.lensSize * 3 : 0, v.frost * 3, v.rim > 0 ? v.rimWidth : 0, v.shadow > 0 ? v.shadowDistance + v.shadowSoft * 1.5 : 0) * px + 2),
  animated: (v) => patterned(v) && v.patAmount !== 0 && motionAnimated(v),
  neutral: idle,
  render(ctx, input, v) {
    if (idle(v)) return input
    const px = ctx.pxPerUnit
    const back = !!ctx.cover
    const region = ctx.beneath && !back ? ctx.region : undefined
    // Корректирующий слой без своей области: стекло на весь кадр, края у него нет. Со своей областью — форма из неё
    const flat = ctx.beneath && !back && !region
    const sil = ctx.cover ?? (region ? ctx.pass(REGION, {
      uInput: input,
      uCenter: [region.x, region.y],
      uHalf: [region.width / 2, region.height / 2],
      uRadius: Math.min(region.radius, region.width / 2, region.height / 2),
      uTurn: turn(region.rotation),
    }) : input)
    const edge = v.edge * px
    const rimWidth = v.rimWidth * px
    let shape: FxImage = input
    let height: FxImage = input
    if (!flat) {
      shape = ctx.pass(HEIGHT, { uDepth: ctx.depth(sil, Math.max(edge, v.rim > 0 ? rimWidth : 0) + 2), uEdge: edge, uProfile: Math.round(v.profile) })
      height = ctx.blur(shape, Math.max(MIN_SOFT, v.soften * edge * 0.5))
    }
    // Купол линзы и тень берут один и тот же силуэт
    const domed = !flat && lensOn(v)
    const lensSize = v.lensSize * px
    const shadowOn = v.shadow > 0 && !flat && !region
    const alpha = domed || shadowOn ? ctx.pass(ALPHA, { uInput: sil }) : input
    const lens = domed ? ctx.blur(alpha, lensSize) : input
    // Матовость у края кадра размывает и то, что за ним: картинка достраивается по правилу «За краем»
    const bg = v.frost > 0 ? ctx.blur(ctx.extend(input, Math.round(v.outside)), v.frost * px) : input
    // 0° — свет сверху, по часовой. На самом слое цель повёрнута вместе с ним: свет остаётся в кадре
    const a = ((v.angle - ctx.rotation) * Math.PI) / 180
    const to: [number, number] = [Math.sin(a), -Math.cos(a)]
    const [w, h] = [input.width, input.height]
    const anchor = ctx.anchor ?? region ?? { x: (ctx.rect[0] + ctx.rect[2] / 2) * w, y: (ctx.rect[1] + ctx.rect[3] / 2) * h, width: ctx.rect[2] * w, height: ctx.rect[3] * h, rotation: 0 }
    const own = turn(anchor.rotation)
    // Полоса блика идёт поперёк света: её ход — половина рамки слоя вдоль него
    const reach = Math.max(1, (Math.abs(to[0] * own[0] + to[1] * own[1]) * anchor.width + Math.abs(-to[0] * own[1] + to[1] * own[0]) * anchor.height) / 2)
    let blurred: FxImage = input
    const offset: [number, number] = [(-to[0] * v.shadowDistance * px) / w, (-to[1] * v.shadowDistance * px) / h]
    if (shadowOn) {
      blurred = v.shadowSoft > 0 ? ctx.blur(alpha, (v.shadowSoft * px) / 2) : alpha
      // На фоне результат остаётся только в силуэте: тень уходит под слой отдельной картинкой
      if (back) ctx.under?.(ctx.pass(SHADOW, { uShadow: blurred, uOffset: offset, uColor: [v.shadowColor[0], v.shadowColor[1], v.shadowColor[2], v.shadow] }))
    }
    const size = v.patSize * px
    const pattern = patterned(v) && v.patAmount !== 0 ? Math.round(v.pattern) : 0
    const grid = turn(anchor.rotation + v.patAngle)
    // Смещение рисунка — в ячейки его сетки: в осях узора
    const [ox, oy] = pattern ? motionOffset(v) : [0, 0]
    const cells: [number, number] = [(ox * grid[0] + oy * grid[1]) / v.patSize, (-ox * grid[1] + oy * grid[0]) / v.patSize]
    return ctx.pass(GLASS, {
      uInput: input,
      uBg: bg,
      uSil: sil,
      uShape: shape,
      uHeight: height,
      uShadow: blurred,
      uLens: lens,
      uBack: back || ctx.beneath,
      uFlat: flat,
      uShadowOn: shadowOn && !back,
      uLensOn: domed,
      uReal: ctx.real,
      uOutside: Math.round(v.outside),
      uLensSize: lensSize,
      // Размытый силуэт меняется медленно: разность через треть σ, иначе в ней остаётся шум половинных чисел
      uLensStep: Math.max(1, lensSize * 0.35),
      uLensK: v.lens * 2.5,
      uTwist: v.twist * 2.5,
      // Увеличение 200% — точка берётся вдвое ближе к середине слоя
      uZoom: 1 / v.zoom - 1,
      uOffset: [-v.offsetX * px, -v.offsetY * px],
      uEdgeStep: Math.max(1, edge * 0.04),
      uEdge: edge,
      uBulge: v.bulge,
      uDepth: v.refraction * px,
      uDisp: v.dispersion * 0.7,
      uLight: to,
      uLightColor: [v.lightColor[0], v.lightColor[1], v.lightColor[2]],
      uTint: [v.tint[0], v.tint[1], v.tint[2]],
      uShadowColor: [v.shadowColor[0], v.shadowColor[1], v.shadowColor[2]],
      uSpec: v.spec,
      uShine: 6 + 214 * v.shine * v.shine,
      uRim: v.rim,
      uRimWidth: rimWidth,
      uRimBack: v.rimBack,
      uVolume: v.volume,
      uIrid: v.irid,
      uSheen: v.sheen,
      uSheenPos: v.sheenPos,
      uSheenWidth: v.sheenWidth,
      uSheenReach: reach,
      uTintK: v.tintAmount,
      uSat: v.saturation,
      uBright: v.brightness,
      uShadowK: v.shadow,
      uShadowOffset: offset,
      uPattern: pattern,
      uPatK: v.patAmount,
      uPatSize: size,
      uAnchor: [anchor.x, anchor.y],
      uTurn: grid,
      ...motionUniforms(pattern ? v : Object.assign({}, v, { mFlicker: 0 }), cells),
    })
  },
}
