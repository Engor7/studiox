/// «Изгиб»: картинка гнётся одной из форм, и там, где гнётся, нарастают размытие, расхождение цвета, шум, затемнение и прозрачность.
/// Формы: Края (сжатие к краю и растяжка по второй оси, W2), Лента (ровная середина, края загибаются дугой к зрителю или от него, W3),
/// Рыбий глаз и подушка (радиальная модель вокруг центра на холсте, W3). Поверх любой формы — стеклянные рёбра.
/// Середина у «Краёв» и «Ленты» — вход до байта. Зоны — от цели эффекта: у папки и корректирующего от кадра (то, что за кадром, приходит из запаса),
/// у слоя — от его рамки, на фоне — от рамки слоя, у своей области корректирующего — от неё. Модель и формулы: docs/NOTES.md, «Изгиб».
import { EDGE_GLSL, EDGE_OPTIONS } from './edgeGlsl'
import { HASH_GLSL } from './noiseGlsl'
import { IOR, RIB_GLSL } from './ribGlsl'
import { SPECTRUM_GLSL } from './spectrumGlsl'
import type { EffectDef, EffectParam, FxContext, FxValues } from './types'

/** Отсчётов усреднения вдоль оси не больше: сжатие до 8 раз */
const MAX_AVG = 8
/** Отсчётов спектра не больше: шаг между ними — около пикселя, тогда белая линия расходится в сплошную радугу, а не в копии */
const MAX_TAPS = 64
/** Отсчётов усреднения поперёк сжатия у рыбьего глаза не больше */
const MAX_AVG_T = 4
/** Шагов одномерного размытия в каждую сторону не больше: дальше шаг растёт, гауссиана гладкая и при шаге σ/20 */
const MAX_LINE = 64
/** Интеграл нарастания по всей зоне G(1): S-образное, S-образное сильнее, Резкое, Плавное (номера — как хранятся в проекте) */
const G1 = [0.5, 0.5, 0.25, 1 / 3]
/**
 * Лента: зритель на расстоянии D длин зоны от начала загиба. Число снято с curveflow (журнал плана v2, этап W3, в истории git): зона 25%, D = 0,75, дуга 71° дают
 * высоту карточки по всей зоне с точностью 1%. Вогнутая лента при K = 1 — дуга 90° (высота у края ×2,33), выпуклая — 30°: дальше сжатие у края
 * больше 8 раз (столько отсчётов усреднения), а около 37° отображение перестаёт быть монотонным.
 */
const RIBBON_D = 0.75
const RIBBON_IN = Math.PI / 2
const RIBBON_OUT = Math.PI / 6

/**
 * Оси зоны. x — вдоль оси от начала рамки, y — поперёк от её середины, пиксели цели. Нарастание g(t) и его интеграл G(t) — аналитически:
 * отображение s(x) = a + z·(t + (C − 1)·G(t)) монотонно при C > 0, а с g(0) = g'(0) = 0 у границы зоны нет излома.
 */
const ZONES = /* glsl */ `
uniform vec2 uCenter, uHalf, uTurn;
uniform bool uVertical;
uniform float uZone, uC, uS, uY0;
uniform int uEase, uSides;
float ease(float t) {
  t = clamp(t, 0.0, 1.0);
  return uEase == 3 ? t * t : uEase == 0 ? t * t * (3.0 - 2.0 * t) : uEase == 1 ? t * t * t * (t * (t * 6.0 - 15.0) + 10.0) : t * t * t;
}
float easeSum(float t) {
  return uEase == 3 ? t * t * t / 3.0 : uEase == 0 ? t * t * t * (1.0 - 0.5 * t) : uEase == 1 ? t * t * t * t * (t * (t - 3.0) + 2.5) : 0.25 * t * t * t * t;
}
float mainLen() { return 2.0 * (uVertical ? uHalf.y : uHalf.x); }
vec2 toZone(vec2 p) {
  vec2 q = p - uCenter;
  q = vec2(uTurn.x * q.x + uTurn.y * q.y, -uTurn.y * q.x + uTurn.x * q.y);
  if (uVertical) q = q.yx;
  return vec2(q.x + 0.5 * mainLen(), q.y);
}
vec2 fromZone(vec2 z) {
  vec2 q = vec2(z.x - 0.5 * mainLen(), z.y);
  if (uVertical) q = q.yx;
  return uCenter + vec2(uTurn.x * q.x - uTurn.y * q.y, uTurn.y * q.x + uTurn.x * q.y);
}
// Глубина в зоне от её начала к краю, пиксели; side — +1 у конца оси (правый, нижний край), −1 у начала. Вне зон — не больше нуля
float depthIn(float x, out float side) {
  float end = uSides != 1 ? x - (mainLen() - uZone) : -1.0;
  float start = uSides != 2 ? uZone - x : -1.0;
  side = end > 0.0 ? 1.0 : -1.0;
  return max(end, start);
}
// Та же глубина в источнике. За рамкой отображение продолжается с наклоном C: размытию у края нужна картинка дальше
float along(float d) {
  float t = d / uZone;
  float s = t <= 1.0 ? t + (uC - 1.0) * easeSum(t) : 1.0 + (uC - 1.0) * easeSum(1.0) + uC * (t - 1.0);
  return s * uZone;
}
float srcX(float x) {
  float side;
  float d = depthIn(x, side);
  if (d <= 0.0) return x;
  return side > 0.0 ? mainLen() - uZone + along(d) : uZone - along(d);
}`

/**
 * Лента и рыбий глаз, общее для всех проходов. Лента: в зоне — дуга кривизны κ, зритель на расстоянии D от начала загиба (единицы — длина зоны).
 * Точка дуги a: X = sin κa / κ, Z = D ∓ (1 − cos κa)/κ, на экране ξ = D·X/Z, высота ×D/Z. Обратное — замкнутой формой через разность арксинусов,
 * записанной без вычитания близких чисел: при малой кривизне иначе пропадает точность. За концом зоны — касательная.
 * Рыбий глаз: r_src = r·(1 + k₁r² + k₂r⁴) в долях радиуса, k₂ = 0,6·k₁² — производная не меньше 0,25 при любой силе; за радиусом — касательная.
 */
const SHAPES = /* glsl */ `
uniform float uRD, uRK, uRSign, uRSin2, uRA, uRSlope, uRScale;
uniform vec2 uFC, uFN;
uniform float uK1, uK2, uFZoom, uF1, uFD1, uFG;
uniform float uRibK, uRibW;
uniform bool uRibAll;
${RIB_GLSL}
vec2 turnIn(vec2 q) { return vec2(uTurn.x * q.x + uTurn.y * q.y, -uTurn.y * q.x + uTurn.x * q.y); }
vec2 turnOut(vec2 q) { return vec2(uTurn.x * q.x - uTurn.y * q.y, uTurn.y * q.x + uTurn.x * q.y); }
// Лента: для глубины на экране xi (доли зоны) — глубина источника a, высота k и сила изгиба g = (1 − cos κa)/(1 − cos θ)
float ribbon(float xi, out float k, out float g) {
  if (xi >= 1.0) { k = uRScale; g = 1.0; return uRA + uRSlope * (xi - 1.0); }
  float L = sqrt(uRD * uRD + xi * xi), c = uRD / L;
  float y = -uRSign * xi / L, dl = xi * uRD * uRK / L;
  float q = sqrt(max(1.0 - (y + dl) * (y + dl), 0.0));
  float m = xi * c * (c + y * (2.0 * y + dl) / (c + q));
  float w = m * uRK;
  float a = abs(w) < 1e-3 ? m * (1.0 + w * w / 6.0) : asin(clamp(w, -1.0, 1.0)) / uRK;
  float h = sin(0.5 * a * uRK);
  k = uRD / (uRD - uRSign * 2.0 * h * h / uRK);
  g = h * h / uRSin2;
  return a;
}
float ribbonAlong(float d) {
  float k, g;
  return ribbon(d / uZone, k, g) * uZone;
}
float axisSrc(float x) {
#if FORM == 0
  return srcX(x);
#else
  float side;
  float d = depthIn(x, side);
  if (d <= 0.0) return x;
  return side > 0.0 ? mainLen() - uZone + ribbonAlong(d) : uZone - ribbonAlong(d);
#endif
}
// Высота по второй оси на глубине d зоны
float axisScale(float d) {
#if FORM == 0
  return 1.0 + (uS - 1.0) * ease(d / uZone);
#else
  float k, g;
  ribbon(d / uZone, k, g);
  return k;
#endif
}
// Рыбий глаз: где точка в долях радиуса (оси рамки), отношение радиусов источника и экрана
vec2 fishNorm(vec2 p) { return turnIn(p - uFC) * uFN; }
float fishRatio(float r) {
  if (r <= 1.0) { float r2 = r * r; return uFZoom * (1.0 + r2 * (uK1 + uK2 * r2)); }
  return uFZoom * (uF1 + uFD1 * (r - 1.0)) / r;
}
vec2 fishSrc(vec2 p) {
  vec2 n = fishNorm(p);
  return uFC + turnOut(n * fishRatio(length(n)) / uFN);
}
// Сила изгиба: нормированное отклонение отношения радиусов от единицы, (k₁r² + k₂r⁴)/(k₁ + k₂). При k₁ → 0 — r²
float fishG(float r) {
  r = clamp(r, 0.0, 1.0);
  float r2 = r * r;
  return r2 * (1.0 + uFG * r2) / (1.0 + uFG);
}
// Сила изгиба формы по доле t (0 — где не гнётся, 1 — край зоны или радиус)
float bendG(float t) {
#if FORM == 0
  return ease(t);
#elif FORM == 2
  return fishG(t);
#else
  float k, g;
  ribbon(clamp(t, 0.0, 1.0), k, g);
  return g;
#endif
}
bool inBox(vec2 z) {
#if FORM == 2
  vec2 q = turnIn(fromZone(z) - uCenter);
  return all(lessThanEqual(abs(q), uHalf));
#else
  return z.x >= 0.0 && z.x <= mainLen();
#endif
}
// Доля t и сила g в точке; false — форма здесь не гнёт
bool bendAt(vec2 z, out float t, out float g) {
#if FORM == 2
  t = min(length(fishNorm(fromZone(z))), 1.0);
  g = fishG(t);
  return t > 0.0;
#else
  float side;
  float d = depthIn(z.x, side);
  t = d / uZone;
  g = d > 0.0 ? bendG(t) : 0.0;
  return d > 0.0;
#endif
}
// Стеклянные рёбра поперёк оси: сдвиг вдоль оси, пиксели. В зонах — ячейки от каждого края внутрь (зеркально), сила растёт с изгибом;
// по всей цели — ячейки от середины рамки. Уклон ребра — как у рифлёного стекла, луч — по Снеллиусу
float ribShift(vec2 z) {
#if RIBS == 0
  return 0.0;
#else
  float L = mainLen(), dir = 1.0, mask = 1.0, u;
  if (uRibAll || FORM == 2) u = z.x - 0.5 * L + 0.5 * uRibW;
  else {
    dir = z.x < 0.5 * L ? 1.0 : -1.0;
    u = min(z.x, L - z.x);
  }
  if (!uRibAll) {
    float t;
    if (!bendAt(z, t, mask)) return 0.0;
  }
  float soft = clamp(1.5 / uRibW, 0.02, 0.5);
  return dir * bend(vec2(ridge(fract(u / uRibW), soft) * uRibK, 0.0)).x * uRibW * mask;
#endif
}
// Наружу от того, что не гнётся, в пикселях цели: у краёв и ленты — вдоль оси к краю, у рыбьего глаза — от центра
vec2 outward(vec2 z, float side) {
#if FORM == 2
  vec2 n = turnIn(fromZone(z) - uFC);
  float l = length(n);
  return l > 0.0 ? turnOut(n / l) : vec2(0.0);
#else
  return fromZone(z + vec2(side, 0.0)) - fromZone(z);
#endif
}`

const WARP = /* glsl */ `
${EDGE_GLSL}
${ZONES}
${SHAPES}
uniform sampler2D uInput;
uniform vec4 uReal;
uniform int uOutside, uAvg, uAvgT;
uniform bool uShrinkY, uExtend;
vec4 at(vec2 z) {
  return edgeTexture(uInput, fromZone(z) / vec2(textureSize(uInput, 0)), uReal, uOutside);
}
// Источник вдоль оси с рёбрами: рёбра лежат поверх изогнутой картинки
float mapX(float x, float y) {
  return axisSrc(x + ribShift(vec2(x, y)));
}
// Пиксель с серединой x собирает отрезок источника [s(x − ½), s(x + ½)]. Линейная выборка сама покрывает около пикселя, поэтому отсчёты
// расходятся только на лишнюю длину отрезка: без сжатия они совпадают. Число отсчётов одно на всю зону — без швов там, где сжатие проходит целое
vec4 footprint(float x, float y, float k) {
  float s0 = mapX(x - 0.5, y), s1 = mapX(x + 0.5, y);
  float mid = 0.5 * (s0 + s1), extra = max(s1 - s0 - 1.0, 0.0);
  float sy = uY0 + (y - uY0) / k;
  float ey = uShrinkY ? max(1.0 / k - 1.0, 0.0) : 0.0;
  vec4 sum = vec4(0.0);
  for (int i = 0; i < ${MAX_AVG}; i++) {
    if (i >= uAvg) break;
    float sx = mid + extra * ((float(i) + 0.5) / float(uAvg) - 0.5);
    sum += uShrinkY ? 0.5 * (at(vec2(sx, sy - 0.25 * ey)) + at(vec2(sx, sy + 0.25 * ey))) : at(vec2(sx, sy));
  }
  return sum / float(uAvg);
}
// Рыбий глаз с рёбрами: точка кадра → источник
vec2 mapFish(vec2 p) {
  vec2 z = toZone(p);
  z.x += ribShift(z);
  return fishSrc(fromZone(z));
}
// Та же площадь пикселя, что у оси, но по двум направлениям: вдоль радиуса и поперёк
vec4 fishFootprint(vec2 p) {
  vec2 n = turnIn(p - uFC);
  float l = length(n);
  vec2 er = l > 0.0 ? turnOut(n / l) : vec2(1.0, 0.0), et = vec2(-er.y, er.x);
  vec2 sr = mapFish(p + 0.5 * er) - mapFish(p - 0.5 * er), st = mapFish(p + 0.5 * et) - mapFish(p - 0.5 * et);
  vec2 mid = 0.25 * (mapFish(p + 0.5 * er) + mapFish(p - 0.5 * er) + mapFish(p + 0.5 * et) + mapFish(p - 0.5 * et));
  float lr = length(sr), lt = length(st);
  vec2 xr = lr > 0.0 ? sr * (max(lr - 1.0, 0.0) / lr) : vec2(0.0), xt = lt > 0.0 ? st * (max(lt - 1.0, 0.0) / lt) : vec2(0.0);
  vec2 size = vec2(textureSize(uInput, 0));
  vec4 sum = vec4(0.0);
  for (int i = 0; i < ${MAX_AVG}; i++) {
    if (i >= uAvg) break;
    for (int j = 0; j < ${MAX_AVG_T}; j++) {
      if (j >= uAvgT) break;
      vec2 q = mid + xr * ((float(i) + 0.5) / float(uAvg) - 0.5) + xt * ((float(j) + 0.5) / float(uAvgT) - 0.5);
      sum += edgeTexture(uInput, q / size, uReal, uOutside);
    }
  }
  return sum / float(uAvg * uAvgT);
}
void main() {
  ivec2 ip = ivec2(gl_FragCoord.xy);
  vec2 z = toZone(vUv * vec2(textureSize(uInput, 0)));
#if FORM == 2
  if (!inBox(z) && !uExtend) { o = texelFetch(uInput, ip, 0); return; }
  o = fishFootprint(fromZone(z));
#else
  float side;
  bool inside = z.x >= 0.0 && z.x <= mainLen();
#if RIBS
  float rib = ribShift(z);
  float d = depthIn(z.x + rib, side);
  if ((d <= 0.0 && rib == 0.0) || (!inside && !uExtend)) { o = texelFetch(uInput, ip, 0); return; }
  o = footprint(z.x, z.y, d > 0.0 ? axisScale(d) : 1.0);
#else
  float d = depthIn(z.x, side);
  if (d <= 0.0 || (!inside && !uExtend)) { o = texelFetch(uInput, ip, 0); return; }
  o = footprint(z.x, z.y, axisScale(d));
#endif
#endif
}`

/**
 * Цвет — вдоль оси по уже изогнутой картинке: спектр раздвигается на D·g, красный уходит к краю, синий — к середине, как луч через призму.
 * Отсчётов столько, чтобы шаг был около пикселя. Раздвиг делится на разность середин красного и синего по этим отсчётам: R − B ровно D·g.
 */
const COLOR = /* glsl */ `
${SPECTRUM_GLSL}
${ZONES}
${SHAPES}
uniform sampler2D uSharp;
uniform float uD;
void main() {
  ivec2 ip = ivec2(gl_FragCoord.xy);
  vec2 size = vec2(textureSize(uSharp, 0));
  vec2 z = toZone(vUv * size);
  float side, t, g;
#if FORM == 2
  float spread = bendAt(z, t, g) ? uD * g : 0.0;
#else
  float d = depthIn(z.x, side);
  float spread = d > 0.0 ? uD * bendG(d / uZone) : 0.0;
#endif
  if (spread <= 0.0) { o = texelFetch(uSharp, ip, 0); return; }
  int n = int(clamp(ceil(spread * 1.5) + 1.0, 2.0, ${MAX_TAPS}.0));
  float mr = 0.0, wr = 0.0;
  for (int i = 0; i < ${MAX_TAPS}; i++) {
    if (i >= n) break;
    float s = (float(i) + 0.5) / float(n), r = spectrum(s).r;
    mr += s * r; wr += r;
  }
  // Синий — зеркало красного: середины на mr/wr и 1 − mr/wr
  float scale = spread / max(1.0 - 2.0 * mr / wr, 1e-3);
  vec2 dir = outward(z, side) / size;
  vec3 rgb = vec3(0.0), cover = vec3(0.0), total = vec3(0.0);
  for (int i = 0; i < ${MAX_TAPS}; i++) {
    if (i >= n) break;
    float s = (float(i) + 0.5) / float(n);
    vec3 w = spectrum(s);
    vec4 c = texture(uSharp, vUv + dir * (s - 0.5) * scale);
    rgb += c.rgb * w;
    cover += c.a * w;
    total += w;
  }
  // Каналы пришли из разных мест, у каждого своя альфа. Общая — наибольшая: цвет остаётся премультиплированным, кайма видна и над пустотой
  vec3 a = cover / total;
  o = vec4(rgb / total, max(a.r, max(a.g, a.b)));
}`

const FINAL = /* glsl */ `
${HASH_GLSL}
${ZONES}
${SHAPES}
uniform sampler2D uInput, uSharp, uL1, uL2, uL3;
uniform float uBlur, uBlurStart, uNoise, uNoiseSize, uPx, uDark, uFade, uPrism;
uniform bool uNoiseColor;
uniform uint uTick, uSeed;
void main() {
  ivec2 ip = ivec2(gl_FragCoord.xy);
  vec2 p = vUv * vec2(textureSize(uInput, 0));
  vec2 z = toZone(p);
#if FORM == 2
  if (!inBox(z)) { o = texelFetch(uInput, ip, 0); return; }
  float t = min(length(fishNorm(fromZone(z))), 1.0), g = fishG(t);
#else
  float side;
  float d = depthIn(z.x, side);
#if RIBS
  // Где форма не гнёт, остаются рёбра «по всей цели»: изогнутая картинка без отделки
  if (z.x < 0.0 || z.x > mainLen()) { o = texelFetch(uInput, ip, 0); return; }
  if (d <= 0.0) { o = texelFetch(uSharp, ip, 0); return; }
#else
  if (d <= 0.0 || z.x < 0.0 || z.x > mainLen()) { o = texelFetch(uInput, ip, 0); return; }
#endif
  float t = d / uZone, g = bendG(t);
#endif
  vec4 c = texelFetch(uSharp, ip, 0);
  float sigma = uBlur > 0.0 ? uBlur * bendG((t - uBlurStart) / (1.0 - uBlurStart)) : 0.0;
  if (sigma > 0.0) {
    // Уровни σ/3, 2σ/3, σ. Смесь соседних — с той же дисперсией, что у нужного σ: ширина перехода растёт ровно по σ(t)
    float f = min(3.0 * sigma / uBlur, 3.0);
    float l = min(floor(f), 2.0);
    vec4 lo = l < 0.5 ? c : l < 1.5 ? texelFetch(uL1, ip, 0) : texelFetch(uL2, ip, 0);
    vec4 hi = l < 0.5 ? texelFetch(uL1, ip, 0) : l < 1.5 ? texelFetch(uL2, ip, 0) : texelFetch(uL3, ip, 0);
    c = mix(lo, hi, (f * f - l * l) / (2.0 * l + 1.0));
  }
  if (uNoise > 0.0 && c.a > 0.0) {
    // Сетка шума — в единицах слоя от середины рамки: при любом качестве кадра та же
    ivec2 cell = ivec2(floor((p - uCenter) / (uNoiseSize * uPx)));
    vec3 h = vec3(pcg(uvec3(uint(cell.x), uint(cell.y), uTick * 7919u + uSeed))) / 4294967296.0;
    vec3 d = ((uNoiseColor ? h : vec3(h.x)) - 0.5) * (uNoise * g * c.a);
    // Зерно ложится «Перекрытием»: чистые чёрный и белый оно не трогает, на пустом тёмном фоне зерна нет — только на изображении.
    // Сила ещё и ∝ покрытию: на ореоле размытия и цветной кайме над пустотой оно гаснет вместе с ними
    vec3 b = clamp(c.rgb / c.a, 0.0, 1.0);
    b = mix(b * (1.0 + 2.0 * d), b + 2.0 * d * (1.0 - b), step(0.5, b));
    c.rgb = clamp(b, 0.0, 1.0) * c.a;
  }
#if PRISM
  // Полосы призмы: свет картинки расходится в радугу полосами вдоль края, полторы радуги на зону. Чёрное остаётся чёрным, в среднем яркость та же
  vec3 hue = 0.5 + 0.5 * cos(6.2831853 * (1.5 * t + vec3(0.0, 0.3333, 0.6667)));
  c.rgb *= 1.0 + uPrism * g * (2.0 * hue - 1.0);
#endif
  c.rgb *= 1.0 - uDark * g;
  o = c * (1.0 - uFade * g);
}`

/**
 * Размытие одной оси: σ в пикселях цели, шаг — около пикселя, у больших σ реже, до ${MAX_LINE} шагов в каждую сторону.
 * Считается только там, где последний проход возьмёт размытие: в середине и до начала размытия — вход как есть
 */
const LINE = /* glsl */ `
${ZONES}
${SHAPES}
uniform sampler2D uImg;
uniform vec2 uDir;
uniform float uSigma, uStep, uBlurStart;
uniform int uN;
void main() {
  float t, g;
  vec2 z = toZone(vUv * vec2(textureSize(uImg, 0)));
  if (!inBox(z) || !bendAt(z, t, g) || bendG((t - uBlurStart) / (1.0 - uBlurStart)) <= 0.0) { o = texelFetch(uImg, ivec2(gl_FragCoord.xy), 0); return; }
  vec4 sum = texture(uImg, vUv);
  float total = 1.0;
  for (int i = 1; i <= ${MAX_LINE}; i++) {
    if (i > uN) break;
    float x = float(i) * uStep, w = exp(-0.5 * x * x / (uSigma * uSigma));
    sum += w * (texture(uImg, vUv + uDir * x) + texture(uImg, vUv - uDir * x));
    total += 2.0 * w;
  }
  o = sum / total;
}`

/**
 * Форма, рёбра и полосы — константы препроцессора, а не ветки по uniform: «Края» без рёбер собираются в тот же машинный код, что в W2,
 * и кадр прежний до байта (ветки по uniform меняли сборку арифметики и давали ±1 уровень в сотне байт). Программа на каждый вариант своя
 */
const variant = (text: string, form: number, ribs: boolean, prism: boolean) => `#define FORM ${form}\n#define RIBS ${ribs ? 1 : 0}\n#define PRISM ${prism ? 1 : 0}\n${text}`

const zones = { group: 'Зоны', closed: true }
const ribs = { group: 'Рёбра', closed: true }
const finish = { group: 'Отделка', closed: true }

// Формы нет в значениях (старые вызовы pad с частью значений) — «Края»
const edges = (v: FxValues) => !(v.form >= 0.5)
const radial = (v: FxValues) => v.form >= 1.5
const ribbed = (v: FxValues) => v.ribs !== 0

const PARAMS: EffectParam[] = [
  { key: 'form', label: 'Форма', type: 'select', min: 0, max: 2, def: 0, options: [{ value: 0, label: 'Края' }, { value: 1, label: 'Лента' }, { value: 2, label: 'Рыбий глаз' }] },
  { key: 'axis', label: 'Ось', type: 'select', min: 0, max: 1, def: 0, options: [{ value: 0, label: 'Слева и справа' }, { value: 1, label: 'Сверху и снизу' }], when: (v) => !radial(v) || ribbed(v) },
  { key: 'zone', label: 'Ширина зоны', type: 'percent', min: 0, max: 0.5, step: 0.001, digits: 1, def: 0.08, when: (v) => !radial(v) },
  { key: 'compress', label: 'Сжатие', type: 'percent', min: 0.25, max: 8, step: 0.01, digits: 0, def: 3.5, when: edges },
  { key: 'stretch', label: 'Растяжка', type: 'percent', min: 0.5, max: 3, step: 0.005, digits: 0, def: 1.2, when: edges },
  // Плюс — лента вогнута, края ближе и выше; минус — выпукла, края уходят
  { key: 'curve', label: 'Кривизна', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0.8, when: (v) => v.form >= 0.5 && v.form < 1.5 },
  // Плюс — бочка, минус — подушка
  { key: 'fish', label: 'Сила', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0.6, when: radial },
  { key: 'radius', label: 'Радиус', type: 'percent', min: 0.05, max: 1, step: 0.005, digits: 0, def: 1, when: radial },
  { key: 'aspect', label: 'Пропорции', type: 'select', min: 0, max: 1, def: 1, options: [{ value: 1, label: 'По рамке' }, { value: 0, label: 'Круг' }], when: radial },
  { key: 'fill', label: 'Заполнить кадр', type: 'select', min: 0, max: 1, def: 1, options: [{ value: 1, label: 'Да' }, { value: 0, label: 'Нет' }], when: radial },
  { key: 'cx', label: 'Центр X', type: 'percent', min: -1, max: 2, step: 0.005, digits: 0, def: 0.5, when: radial },
  { key: 'cy', label: 'Центр Y', type: 'percent', min: -1, max: 2, step: 0.005, digits: 0, def: 0.5, when: radial },
  { key: 'blur', label: 'Размытие', type: 'number', min: 0, max: 200, step: 0.25, digits: 1, def: 12 },
  // Как у образцов: растянутое размыто только поперёк оси, граница вдоль оси остаётся резкой
  { key: 'blurDir', label: 'Направление', type: 'select', min: 0, max: 1, def: 0, options: [{ value: 0, label: 'Во все стороны' }, { value: 1, label: 'Вдоль растяжки' }], when: (v) => v.blur > 0 && !radial(v) },
  { key: 'color', label: 'Цвет', type: 'number', min: 0, max: 200, step: 0.25, digits: 1, def: 4 },
  { key: 'noise', label: 'Шум', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.06 },
  { key: 'sides', label: 'Края', type: 'select', min: 0, max: 2, def: 0, options: [{ value: 0, label: 'Оба' }, { value: 1, label: 'Левый · верхний' }, { value: 2, label: 'Правый · нижний' }], ...zones, when: (v) => !radial(v) },
  // Плавное (t²) — по умолчанию: изгиб начинается мягко и круче всего у самого края, без полки. S-образные насыщаются к краю — край ровный, потом подъём, потом снова ровно
  { key: 'ease', label: 'Нарастание', type: 'select', min: 0, max: 3, def: 3, options: [{ value: 3, label: 'Плавное' }, { value: 0, label: 'S-образное' }, { value: 1, label: 'S-образное сильнее' }, { value: 2, label: 'Резкое' }], ...zones, when: edges },
  { key: 'center', label: 'Центр растяжки', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5, ...zones, when: (v) => !radial(v) },
  { key: 'blurStart', label: 'Начало размытия', type: 'percent', min: 0, max: 0.95, step: 0.005, digits: 0, def: 0.35, ...zones },
  { key: 'outside', label: 'За краем', type: 'select', min: 0, max: 2, def: 0, options: EDGE_OPTIONS, ...zones },
  // Плюс — ребро увеличивает, как выпуклая линза; от 1,5 картинка в ребре переворачивается. Минус — уменьшает
  { key: 'ribs', label: 'Рёбра', type: 'percent', min: -3, max: 3, step: 0.005, digits: 0, def: 0, ...ribs },
  { key: 'ribWidth', label: 'Ширина рёбер', type: 'number', min: 2, max: 1000, step: 0.5, digits: 1, def: 40, ...ribs, when: ribbed },
  { key: 'ribArea', label: 'Где', type: 'select', min: 0, max: 1, def: 0, options: [{ value: 0, label: 'Только в зонах' }, { value: 1, label: 'По всей цели' }], ...ribs, when: ribbed },
  { key: 'prism', label: 'Полосы призмы', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...finish },
  { key: 'noiseSize', label: 'Размер шума', type: 'number', min: 0.25, max: 50, step: 0.25, digits: 2, def: 1, ...finish },
  { key: 'noiseColor', label: 'Цвет шума', type: 'select', min: 0, max: 1, def: 0, options: [{ value: 0, label: 'Серый' }, { value: 1, label: 'Цветной' }], ...finish },
  { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...finish },
  { key: 'darken', label: 'Затемнение', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...finish },
  { key: 'fade', label: 'Прозрачность', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...finish },
]

// Числа сняты с образцов (журнал плана v2, этапы W2 и W3, в истории git): зона около 8% ширины, размытие со второй трети зоны, растяжка у края 1,2;
// curveflow — лента с зоной 25% и дугой около 72° (K = 0,8); endless — зона 4,5%, растяжка 1,1, стеклянное ребро на всю зону
const PRESETS: EffectDef['presets'] = [
  { label: 'Сжатие краёв', values: {} },
  { label: 'Призма по краям', values: { compress: 4, stretch: 1.25, blur: 14, blurStart: 0.3, color: 22, noise: 0.08 } },
  { label: 'Растяжка вверх-вниз', values: { zone: 0.12, compress: 1, stretch: 1.4, blur: 8, blurStart: 0.4, color: 0, noise: 0 } },
  { label: 'Лента внутрь', values: { form: 1, zone: 0.25, curve: 0.8, blur: 0, color: 0, noise: 0 } },
  { label: 'Лента наружу', values: { form: 1, zone: 0.3, curve: -0.8, blur: 6, blurStart: 0.5, color: 0, noise: 0 } },
  { label: 'Рыбий глаз', values: { form: 2, fish: 0.6, blur: 6, blurStart: 0.6, color: 3, noise: 0 } },
  { label: 'Подушка', values: { form: 2, fish: -0.6, blur: 0, color: 0, noise: 0 } },
  { label: 'Стеклянные края', values: { zone: 0.06, compress: 1.5, stretch: 1.1, blur: 8, blurStart: 0.2, blurDir: 1, color: 3, noise: 0, ribs: 2, ribWidth: 48 } },
  { label: 'Стеклянная лента', values: { form: 1, zone: 0.3, curve: 0.6, blur: 0, color: 2, noise: 0, ribs: 0.8, ribWidth: 36, ribArea: 1 } },
]

const turn = (deg: number): [number, number] => [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)]
const decorated = (v: FxValues) => v.blur > 0 || v.color > 0 || v.noise > 0 || v.darken > 0 || v.fade > 0 || v.prism > 0
const ribsAll = (v: FxValues) => ribbed(v) && v.ribArea >= 0.5

/** Ничего не меняет: формы нет, отделки нет, рёбер нет. У «Краёв» и «Ленты» без зон остаются только рёбра по всей цели */
function idle(v: FxValues) {
  if (!radial(v) && v.zone <= 0) return !ribsAll(v)
  const bends = edges(v) ? v.compress !== 1 || v.stretch !== 1 : radial(v) ? v.fish !== 0 : v.curve !== 0
  return !bends && !decorated(v) && !ribbed(v)
}

/** Лента в долях зоны: угол дуги у края, кривизна, глубина источника и наклон у края, высота у края */
function ribbonOf(curve: number) {
  const sign = Math.sign(curve)
  const theta = Math.abs(curve) * (sign > 0 ? RIBBON_IN : RIBBON_OUT)
  const D = RIBBON_D
  const k = (D * Math.sin(theta) + sign * (1 - Math.cos(theta))) / D
  const a = theta / k
  const Z = D - (sign * (1 - Math.cos(theta))) / k
  // dξ/da у края: D·(cos φ·Z + σ·X·sin φ)/Z²
  const slope = (D * (Math.cos(theta) * Z + (sign * Math.sin(theta) * Math.sin(theta)) / k)) / (Z * Z)
  return { sign, theta, k, a, scale: D / Z, slope: 1 / slope }
}

/** Рыбий глаз: k₁ из силы, k₂ — чтобы производная оставалась не меньше 0,25; f(1) и f'(1) — для касательной за радиусом */
function fishOf(f: number) {
  const k1 = 0.6 * f, k2 = 0.6 * k1 * k1
  return { k1, k2, f1: 1 + k1 + k2, d1: 1 + 3 * k1 + 5 * k2 }
}
const fishRatio = (m: ReturnType<typeof fishOf>, r: number) => (r <= 1 ? 1 + r * r * (m.k1 + m.k2 * r * r) : (m.f1 + m.d1 * (r - 1)) / r)
const fishSlope = (m: ReturnType<typeof fishOf>, r: number) => (r <= 1 ? 1 + r * r * (3 * m.k1 + 5 * m.k2 * r * r) : m.d1)

/** Рамка зон в пикселях цели: на фоне — рамка слоя, у своей области корректирующего — она, иначе — сам слой или кадр */
function zoneBox(ctx: FxContext, w: number, h: number) {
  if (ctx.cover && ctx.anchor) return ctx.anchor
  if (ctx.beneath && ctx.region) return ctx.region
  const r = ctx.rect
  return { x: (r[0] + r[2] / 2) * w, y: (r[1] + r[3] / 2) * h, width: r[2] * w, height: r[3] * h, rotation: 0 }
}

/** Рыбий глаз в рамке (пиксели): центр, нормировка в доли радиуса по осям рамки, дальний угол в этих долях, масштаб «Заполнить» */
function fishFrame(v: FxValues, box: { width: number; height: number }) {
  const hw = box.width / 2, hh = box.height / 2
  const r = Math.max(0.05, v.radius)
  const norm: [number, number] = v.aspect >= 0.5 ? [1 / (hw * r * Math.SQRT2), 1 / (hh * r * Math.SQRT2)] : [1 / (Math.hypot(hw, hh) * r), 1 / (Math.hypot(hw, hh) * r)]
  const off: [number, number] = [(v.cx - 0.5) * box.width, (v.cy - 0.5) * box.height]
  let far = 0
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) far = Math.max(far, Math.hypot((sx * hw - off[0]) * norm[0], (sy * hh - off[1]) * norm[1]))
  const m = fishOf(v.fish)
  // У бочки отношение радиусов растёт к краю: дальний угол кадра берёт ровно угол источника, остальное — внутри
  const zoom = v.fill >= 0.5 && v.fish > 0 ? 1 / fishRatio(m, far) : 1
  return { norm, off, far, m, zoom }
}

/** Наибольшее сжатие от рёбер: 1 + наибольшая скорость, с которой сдвиг растёт поперёк ребра (у вогнутых, K < 0) */
function ribSqueeze(k: number) {
  if (k === 0) return 1
  const bendX = (s: number) => {
    const n = Math.hypot(s, 1), nx = s / n, nz = 1 / n, eta = 1 / IOR
    const c = nz, kk = 1 - eta * eta * (1 - c * c)
    const rx = eta * 0 + (eta * c - Math.sqrt(kk)) * nx, rz = -eta + (eta * c - Math.sqrt(kk)) * nz
    return rx / Math.max(-rz, 0.2)
  }
  let most = 0
  for (let i = 0; i < 64; i++) {
    const f0 = i / 64, f1 = (i + 1) / 64
    most = Math.max(most, (bendX((2 * f1 - 1) * k) - bendX((2 * f0 - 1) * k)) * 64)
  }
  return 1 + Math.max(0, most)
}
/** Наибольший сдвиг рёбер, единицы слоя */
const ribReach = (v: FxValues) => (ribbed(v) ? Math.min(1.2, Math.abs(v.ribs) * 0.4) * v.ribWidth : 0)

/** Насколько растяжка выводит картинку за рамку поперёк оси: у края рамки точка уходит от линии центра в S раз */
const spill = (v: FxValues, across: number) => Math.max(0, (edges(v) ? v.stretch : v.curve > 0 ? ribbonOf(v.curve).scale : 1) - 1) * across * (0.5 + Math.abs(v.center - 0.5))

export const warp: EffectDef = {
  type: 'warp',
  name: 'Изгиб',
  category: 'Стилизация',
  // Линии зон у «Краёв» и «Ленты», у рыбьего глаза — его центр и радиус
  canvas: { zones: { width: 'zone', axis: 'axis', sides: 'sides', unless: ['form', 2] }, center: { x: 'cx', y: 'cy', r: 'radius' } },
  params: PARAMS,
  presets: PRESETS,
  // Слою: растяжка выводит его края поперёк оси за рамку, размытие — ещё на 3σ
  pad: (v, box) => (idle(v) ? 0 : (radial(v) ? 0 : spill(v, v.axis >= 0.5 ? box.width : box.height)) + v.blur * 3 + 2),
  // Папке и корректирующему: сжатие берёт картинку из-за края кадра на z·W·(C − 1)·G(1), сжатая растяжка (S < 1) — из-за верха и низа
  overscan(v, px, frame) {
    if (idle(v)) return 0
    const vertical = v.axis >= 0.5
    const main = vertical ? frame.height : frame.width
    const across = vertical ? frame.width : frame.height
    const blur = (v.blur * 3 + v.color) * px
    const rib = ribReach(v) * px
    if (radial(v)) {
      const f = fishFrame(v, frame)
      const reach = Math.max(0, f.zoom * fishRatio(f.m, f.far) - 1) * f.far / Math.min(f.norm[0], f.norm[1])
      return reach + Math.max(1, f.zoom * fishSlope(f.m, f.far)) * blur + rib + 2
    }
    if (edges(v)) {
      const c = Math.max(1, v.compress)
      const along = v.zone * main * (c - 1) * G1[Math.round(v.ease)] + c * blur + rib * c
      const out = v.stretch < 1 ? across * (0.5 + Math.abs(v.center - 0.5)) * (1 / v.stretch - 1) : 0
      return Math.max(along, out + v.blur * 3 * px) + 2
    }
    // Без кривизны лента ровная: отображение тождественно
    const r = v.curve === 0 ? { a: 1, slope: 1, scale: 1 } : ribbonOf(v.curve)
    const s = Math.max(1, r.slope)
    const along = v.zone * main * Math.max(0, r.a - 1) + s * (blur + rib)
    const out = r.scale < 1 ? across * (0.5 + Math.abs(v.center - 0.5)) * (1 / r.scale - 1) : 0
    return Math.max(along, out + v.blur * 3 * px) + 2
  },
  animated: (v) => !idle(v) && v.noise > 0,
  neutral: idle,
  render(ctx, input, v) {
    if (idle(v)) return input
    const box = zoneBox(ctx, input.width, input.height)
    const vertical = v.axis >= 0.5
    const r = ctx.rect
    const form = Math.round(v.form)
    // Лента без кривизны — предел малой кривизны: ровно, сила изгиба t², как у «Краёв» с плавным нарастанием
    const flat = form === 1 && v.curve === 0
    const shape = flat ? 0 : form
    // У слоя вдоль оси за рамкой — правило «За краем», поперёк — его пустой запас: растянутый край слоя уходит в прозрачность.
    // У рыбьего глаза картинка слоя — вся рамка. У папки за окном запаса пусто по-настоящему: фото, которого нет, не появляется отражением
    const real = ctx.layer ? (form === 2 ? [r[0], r[1], r[0] + r[2], r[1] + r[3]] : vertical ? [-8, r[1], 9, r[1] + r[3]] : [r[0], -8, r[0] + r[2], 9]) : ctx.real
    const outside = ctx.bounded && !ctx.layer ? 2 : Math.round(v.outside)
    const px = ctx.pxPerUnit
    const ribbon = ribbonOf(form === 1 && !flat ? v.curve : 1)
    const fish = fishFrame(v, box)
    const own = turn(box.rotation)
    const center = [box.x + own[0] * fish.off[0] - own[1] * fish.off[1], box.y + own[1] * fish.off[0] + own[0] * fish.off[1]]
    const kind = (text: string) => variant(text, shape, ribbed(v), v.prism > 0)
    const geometry = {
      uCenter: [box.x, box.y],
      uHalf: [box.width / 2, box.height / 2],
      uTurn: own,
      uVertical: vertical,
      uZone: Math.max(1e-3, Math.min(0.5, v.zone) * (vertical ? box.height : box.width)),
      uC: flat ? 1 : v.compress,
      uS: flat ? 1 : v.stretch,
      uY0: (v.center - 0.5) * (vertical ? box.width : box.height),
      uEase: flat ? 3 : Math.round(v.ease),
      uSides: form === 2 ? 0 : Math.round(v.sides),
      uRD: RIBBON_D,
      uRK: ribbon.k,
      uRSign: ribbon.sign,
      uRSin2: Math.sin(ribbon.theta / 2) ** 2,
      uRA: ribbon.a,
      uRSlope: ribbon.slope,
      uRScale: ribbon.scale,
      uFC: center,
      uFN: fish.norm,
      uK1: fish.m.k1,
      uK2: fish.m.k2,
      uFZoom: fish.zoom,
      uF1: fish.m.f1,
      uFD1: fish.m.d1,
      uFG: fish.m.k1 === 0 ? 0 : fish.m.k2 / fish.m.k1,
      uRibK: v.ribs,
      uRibW: Math.max(1, v.ribWidth * px),
      uRibAll: ribsAll(v),
    }
    const blur = v.blur * px
    // Сжатие на всю зону — одно число отсчётов: у краёв C, у выпуклой ленты — наклон у края, у рыбьего глаза — вдоль радиуса и поперёк
    const ribK = ribSqueeze(v.ribs)
    const squeeze = shape === 0 ? Math.max(1, v.compress) : shape === 1 ? Math.max(1, ribbon.slope) : Math.max(1, fish.zoom * fishSlope(fish.m, Math.max(1, fish.far)))
    const tangent = Math.max(1, fish.zoom * fishRatio(fish.m, fish.far))
    const sharp = ctx.pass(kind(WARP), {
      uInput: input,
      ...geometry,
      uReal: real,
      uOutside: outside,
      uAvg: Math.min(MAX_AVG, Math.max(1, Math.ceil(squeeze * ribK - 1e-6))),
      uAvgT: Math.min(MAX_AVG_T, Math.max(1, Math.ceil(tangent - 1e-6))),
      uShrinkY: shape === 0 ? v.stretch < 1 : shape === 1 && ribbon.scale < 1,
      // Размытию и цвету у края рамки нужна картинка и за ней: отображение продолжается, лишнее срежет последний проход
      uExtend: blur > 0 || v.color > 0,
    })
    if (!decorated(v)) return sharp
    const colored = v.color > 0 ? ctx.pass(kind(COLOR), { uSharp: sharp, ...geometry, uD: v.color * px }) : sharp
    // «Вдоль растяжки» — одномерно поперёк оси, в осях рамки
    const line = v.blurDir >= 0.5 && form !== 2
    const across = vertical ? [own[0], own[1]] : [-own[1], own[0]]
    const level = (sigma: number) => {
      if (!line) return ctx.blur(colored, sigma)
      if (sigma < 0.2) return colored
      const n = Math.min(MAX_LINE, Math.ceil(3 * sigma))
      return ctx.pass(kind(LINE), { uImg: colored, ...geometry, uBlurStart: v.blurStart, uDir: [across[0] / input.width, across[1] / input.height], uSigma: sigma, uStep: (3 * sigma) / n, uN: n })
    }
    const [l1, l2, l3] = blur > 0 ? [1, 2, 3].map((l) => level((blur * l) / 3)) : [colored, colored, colored]
    return ctx.pass(kind(FINAL), {
      uInput: input,
      uSharp: colored,
      uL1: l1,
      uL2: l2,
      uL3: l3,
      ...geometry,
      uBlur: blur,
      uBlurStart: v.blurStart,
      uNoise: v.noise,
      uNoiseSize: v.noiseSize,
      uPx: px,
      uNoiseColor: v.noiseColor >= 0.5,
      uTick: Math.max(0, ctx.frame),
      uSeed: Math.floor(v.seed),
      uDark: v.darken,
      uFade: v.fade,
      uPrism: v.prism,
    })
  },
}
