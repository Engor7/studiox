/// «Переход по глубине»: видео или фото появляется или исчезает сквозь сцену — от дальнего к ближнему или обратно.
/// Каждая точка проходит свой ход, когда до её глубины доходит фронт; «Плавность» — сколько глубины меняется одновременно.
/// Виды: «Фокус» — план выходит из размытия со вспышкой света; «Слои» — сцена режется по глубине на пластины, они прилетают
/// от камеры и ложатся на место, отбрасывая тень; «Точки» — сцена сначала облако точек с параллаксом по глубине, точки садятся
/// и смыкаются в кадр; «Скан» — сначала светящиеся линии глубины и точки, как у 3D-сканера, потом картинка.
/// Время — от начала клипа (появление) или до конца (исчезновение), как у остальных переходов.
/// К переходу прикрепляются другие эффекты слоя (`lib/depthFront.ts`): каждый действует в своей зоне глубины и, если нужно, идёт
/// с фронтом по ней. «Проходит» — сам слой не появляется и не исчезает, по глубине идут только они.
import { COLOR_GLSL, linearRgb } from './colorMath'
import { HASH_GLSL } from './noiseGlsl'
import type { Color, DepthFront, FrontWhen } from '../../lib/types'
import type { EffectDef, FxContext, FxImage, FxValues } from './types'

/** Ход точки: 0 — её ещё нет, 1 — она на месте. После HASH_GLSL. r — неровность 0…1 у точки */
const PRESENT_GLSL = /* glsl */ `
uniform float uP, uSpread, uRough;
uniform bool uFar, uOut;
uniform uint uSeed;
float dpHash(ivec2 c, uint salt) { return hash01(pcg(uvec3(uvec2(c), uSeed * 2654435761u + salt)).x); }
float dpValue(vec2 x, uint salt) {
  ivec2 i = ivec2(floor(x));
  vec2 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(dpHash(i, salt), dpHash(i + ivec2(1, 0), salt), f.x), mix(dpHash(i + ivec2(0, 1), salt), dpHash(i + ivec2(1, 1), salt), f.x), f.y);
}
// Неровность фронта — плавный шум по слою (a — его стороны в долях большей), без зерна на краю
float dpRough(vec2 q, vec2 a) { return 0.65 * dpValue(q * a * 5.0, 3u) + 0.35 * dpValue(q * a * 13.0 + 7.0, 5u); }
float presentAt(float z, float r) {
  float ord = uFar ? 1.0 - z : z;
  ord = (ord + r * uRough) / (1.0 + uRough);
  float s = max(uSpread, 1e-3);
  float l = clamp((uP * (1.0 + s) - ord) / s, 0.0, 1.0);
  return uOut ? 1.0 - l : l;
}`

/** Карта хода: R — ход точки, G — глубина, B — её перепад на пиксель (для сглаживания края пластин) */
const PRESENT = /* glsl */ `
${HASH_GLSL}
${PRESENT_GLSL}
uniform sampler2D uDepth;
uniform vec4 uRect;
uniform vec2 uAspect;
void main() {
  // За краем слоя (запас других эффектов) — ход ближайшей точки слоя: ореол появляется вместе с краем
  vec2 q = clamp((vUv - uRect.xy) / uRect.zw, 0.0, 1.0);
  float z = texture(uDepth, uRect.xy + q * uRect.zw).r;
  o = vec4(presentAt(z, dpRough(q, uAspect)), z, fwidth(z), 1.0);
}`

/** Карта для эффектов по глубине: R — сглаженная глубина, G — неровность фронта у точки. Карты ещё нет — сцена на средней глубине */
const FRONT_MAP = /* glsl */ `
${HASH_GLSL}
${PRESENT_GLSL}
uniform sampler2D uDepth;
uniform bool uHas;
uniform vec4 uRect;
uniform vec2 uAspect;
void main() {
  vec2 q = clamp((vUv - uRect.xy) / uRect.zw, 0.0, 1.0);
  o = vec4(uHas ? texture(uDepth, uRect.xy + q * uRect.zw).r : 0.5, dpRough(q, uAspect), 0.0, 1.0);
}`

/** «Фокус»: то, что уже пришло, — его размывают целиком, чтобы ещё пустое не подмешивалось */
const FOCUS_MASK = /* glsl */ `
uniform sampler2D uInput, uPresent;
void main() { o = texture(uInput, vUv) * smoothstep(0.0, 0.5, texture(uPresent, vUv).r); }`

const FOCUS = /* glsl */ `
${COLOR_GLSL}
uniform sampler2D uInput, uPresent, uMask, uNear, uFar;
uniform vec3 uColor;
uniform float uGlow;
void main() {
  vec4 c0 = texture(uInput, vUv);
  float e = texture(uPresent, vUv).r;
  if (e >= 1.0) { o = c0; return; }
  // Размытие сходит по мере хода: два уровня, между ними плавно — без ступеней
  float f = 1.0 - smoothstep(0.1, 1.0, e);
  vec4 c = f > 0.5 ? mix(texture(uNear, vUv), texture(uFar, vUv), f * 2.0 - 1.0) : mix(texture(uMask, vUv), texture(uNear, vUv), f * 2.0);
  if (c.a <= 0.0) { o = vec4(0.0); return; }
  // Свет прихода: план вспыхивает и гаснет, пока проявляется; светлое в кадре вспыхивает сильнее — как засветка объектива
  vec3 lin = toLin(c.rgb / c.a);
  float flash = uGlow * 3.5 * e * (1.0 - e) * (1.0 - e);
  lin += uColor * flash * (0.35 + lum(lin));
  o = vec4(toEnc(lin) * c.a, c.a);
}`

/**
 * «Слои»: пластины глубины, ближние первыми, каждую сверху вниз поверх уже собранного. uCover — только покрытие пластин в полёте
 * (для тени). Тень от них ложится на севшие, когда летящие ближе севших: появление сзади вперёд и исчезновение спереди назад
 */
const SLICES = /* glsl */ `
${HASH_GLSL}
${COLOR_GLSL}
${PRESENT_GLSL}
uniform sampler2D uInput, uPresent, uShade;
uniform vec4 uRect;
uniform vec3 uColor;
uniform float uGlow, uPush, uPx, uShadow;
uniform int uCount;
uniform bool uCover;
void main() {
  vec2 q = (vUv - uRect.xy) / uRect.zw;
  float n = float(uCount);
  vec4 acc = vec4(0.0);
  for (int j = 0; j < 16; j++) {
    if (j >= uCount || acc.a >= 0.999) break;
    float e = presentAt((float(j) + 0.5) / n, 0.0);
    if (e <= 0.0 || uCover && e >= 1.0) continue;
    // Пластина летит от камеры и мягко садится: крупнее в начале, на месте ровно 1
    float k = 1.0 - e;
    float s = 1.0 + uPush * k * k * (2.0 - k);
    vec2 qs = e >= 1.0 ? q : 0.5 + (q - 0.5) / s;
    if (any(lessThan(qs, vec2(0.0))) || any(greaterThan(qs, vec2(1.0)))) continue;
    vec2 uv = e >= 1.0 ? vUv : uRect.xy + qs * uRect.zw;
    vec3 zd = texture(uPresent, uv).gba;
    float u = zd.x * n - float(j);
    float lo = j == 0 ? 1e3 : u, hi = j == uCount - 1 ? 1e3 : 1.0 - u;
    float w;
    // На месте — точное деление на пластины (у каждой точки одна), в полёте — сглаженный край
    if (e >= 1.0) w = lo >= 0.0 && hi > 0.0 ? 1.0 : 0.0;
    else {
      float fw = max(zd.y * n / s, 1e-4);
      w = clamp(min(lo, hi) / fw + 0.5, 0.0, 1.0);
    }
    if (w <= 0.0) continue;
    vec4 c = texture(uInput, uv);
    if (e < 1.0 && c.a > 0.0) {
      // Свет на пластине в полёте и кромка по её краю
      float fw = max(zd.y * n / s, 1e-4);
      float rim = 1.0 - smoothstep(0.0, 2.5 * uPx, min(lo, hi) / fw);
      vec3 lin = toLin(c.rgb / c.a) + uColor * uGlow * k * (0.35 + 2.0 * rim);
      c = vec4(toEnc(lin) * c.a, c.a);
    } else if (uShadow > 0.0) c.rgb *= 1.0 - uShadow * texture(uShade, vUv).r;
    acc += (1.0 - acc.a) * c * (w * smoothstep(0.0, 0.3, e));
  }
  o = uCover ? vec4(acc.a, 0.0, 0.0, 1.0) : acc;
}`

/** «Точки»: сцена как облако точек — точка на клетку слоя стоит на своей глубине, пока не пришла, облако развёрнуто
 * параллаксом (ближнее смещено сильнее, как при облёте камерой); по ходу точки садятся на место, растут и сливаются в кадр.
 * Сумма взвешенная: в R G B — цвет × вес, в A — вес */
const PARTICLE_VERTEX = /* glsl */ `
${HASH_GLSL}
${COLOR_GLSL}
uniform sampler2D uInput, uPresent;
uniform vec4 uRect;
uniform vec2 uBox, uStep, uPointRange;
uniform int uCols;
uniform uint uSeed;
uniform float uPx, uPush, uGlow;
uniform vec3 uColor;
out vec4 vColor;
out float vScale;
void main() {
  uint id = uint(gl_VertexID);
  ivec2 cell = ivec2(int(id) % uCols, int(id) / uCols);
  vec3 r = vec3(pcg(uvec3(id, uSeed, 1987u))) / 4294967296.0;
  // Место внутри клетки случайное: облако не стоит ровной сеткой
  vec2 home = (vec2(cell) + 0.2 + 0.6 * vec2(r.y, r.z)) * uStep;
  vec2 uv = uRect.xy + home / uBox * uRect.zw;
  vec3 pz = texture(uPresent, uv).rgb;
  float e = pz.r;
  vec4 color = texture(uInput, uv);
  gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
  if (e <= 0.0 || e >= 1.0 || color.a <= 0.0) return;
  float k = 1.0 - e, ease = k * k * (3.0 - 2.0 * k);
  // Параллакс по глубине: ближнее (z → 0) выдвинуто к камере и сдвинуто вбок сильнее дальнего
  float near = 1.0 - pz.g, span = max(uBox.x, uBox.y);
  vec2 c = uBox * 0.5;
  vec2 pos = c + (home - c) * (1.0 + uPush * 0.5 * near * ease) + vec2(0.9, -0.25) * span * uPush * 0.12 * (near - 0.5) * ease;
  // Пока в облаке — мелкая чёткая точка, на месте — с запасом на клетку: точки смыкаются
  float diameter = max(uStep.x, uStep.y) * mix(1.5, 0.5 + 0.3 * r.x, ease) * uPx;
  float drawn = clamp(max(2.0, diameter + 2.0), uPointRange.x, uPointRange.y);
  vScale = diameter / drawn;
  gl_PointSize = drawn;
  vec3 lin = toLin(color.rgb / color.a) * (1.0 + uGlow * ease) + uColor * uGlow * 0.15 * ease;
  vColor = vec4(lin, 1.0) * color.a * smoothstep(0.0, 0.2, e);
  gl_Position = vec4((uRect.xy + pos / uBox * uRect.zw) * 2.0 - 1.0, 0.0, 1.0);
}`

const PARTICLE_FRAGMENT = /* glsl */ `
in vec4 vColor;
in float vScale;
out vec4 o;
void main() {
  float d = length((gl_PointCoord - 0.5) * 2.0) / max(vScale, 1e-6);
  float aa = max(fwidth(d), 1e-4);
  o = vColor * (1.0 - smoothstep(1.0 - aa, 1.0 + aa, d));
}`

const PARTICLE_COMPOSE = /* glsl */ `
${COLOR_GLSL}
uniform sampler2D uInput, uPresent, uPoints;
void main() {
  vec4 c0 = texture(uInput, vUv);
  float e = texture(uPresent, vUv).r;
  if (e >= 1.0) { o = c0; return; }
  // Цвет — среднее взвешенное перекрытых точек, покрытие насыщается плавно
  vec4 p = texture(uPoints, vUv);
  float cover = 1.0 - exp(-p.a * 6.0);
  vec4 cloud = p.a > 1e-5 ? vec4(toEnc(p.rgb / p.a) * cover, cover) : vec4(0.0);
  o = mix(cloud, c0, smoothstep(0.6, 1.0, e));
}`

/** «Скан»: линии равной глубины в цвете света бегут впереди картинки, за ними она заполняется */
const SCAN = /* glsl */ `
${COLOR_GLSL}
uniform sampler2D uInput, uPresent;
uniform vec3 uColor;
uniform float uGlow, uLines, uDot, uFront;
void main() {
  vec4 c0 = texture(uInput, vUv);
  vec3 pz = texture(uPresent, vUv).rgb;
  float e = pz.r;
  // Ширина фронта на экране: на ровной глубине (небо, стена) он во всю площадь — там гасим, остаётся край у предметов
  float across = max(fwidth(e), 1e-6) / 0.05;
  if (e >= 1.0) { o = c0; return; }
  if (c0.a <= 0.0 || e <= 0.0) { o = vec4(0.0); return; }
  float lx = pz.g / uLines, lw = max(pz.b / uLines, 1e-4) * 1.2;
  // Линии между уровнями, а не на них: дальний край карты (небо) ровно 1 и лёг бы на линию целиком; на ровном линий нет
  float line = (1.0 - smoothstep(0.0, lw, abs(fract(lx) - 0.5))) * smoothstep(1e-5, 1e-4, pz.b);
  float lines = smoothstep(0.0, 0.1, e) * (1.0 - smoothstep(0.45, 0.9, e));
  float fx = (e - 0.06) / 0.05, front = exp(-fx * fx) * clamp(across * uFront, 0.0, 1.0);
  // Сетка точек, как у лидара: видна там, где линий глубины нет
  vec2 g = gl_FragCoord.xy / uDot;
  float dot = 1.0 - smoothstep(0.12, 0.22, length(fract(g) - 0.5));
  float fill = smoothstep(0.3, 0.95, e);
  vec3 light = uColor * (uGlow * (line * lines * 1.6 + front * 1.2 + dot * lines * 0.45) + lines * 0.05);
  float a = max(fill, clamp(maxOf(light), 0.0, 1.0)) * c0.a;
  vec3 lin = toLin(c0.rgb / c0.a) * fill + light;
  o = vec4(toEnc(lin / max(a / c0.a, 1e-5)) * a, a);
}`

const EMPTY = 'void main() { o = vec4(0.0); }'

/** «Эффектами»: своего вида нет — точка просто проступает по ходу, вид дают прикреплённые эффекты */
const PLAIN = /* glsl */ `
uniform sampler2D uInput, uPresent;
void main() {
  float e = texture(uPresent, vUv).r;
  o = e >= 1.0 ? texture(uInput, vUv) : texture(uInput, vUv) * smoothstep(0.0, 1.0, e);
}`

/**
 * Эффект перехода: вход шага (a) и его результат (b) по зоне глубины и ходу. Зона [near, far] — целиком, за краями спад шириной soft
 * (край у 0 и 1 не размывается). uWhen: 0 — всегда, 1 — до волны, 2 — край перехода, 3 — после волны. Край у появления — сильнее
 * всего, пока точка только проступает, и сходит, когда она на месте; у исчезновения — то же назад; у «Проходит» — полоса.
 * У «Проходит» волна идёт по самой зоне (дальний край зоны для неё 0, ближний 1): проход по среднему плану — вся «Длительность».
 * У появления и исчезновения фронт общий с самим переходом: иначе эффект шёл бы не там, где проступает слой.
 * Края — выбором, без mix: вне зоны точно вход, где эффект целиком — точно результат
 */
const FRONT_MIX = /* glsl */ `
uniform sampler2D uFrom, uTo, uFront;
uniform int uWhen, uMode;
uniform float uP, uSpread, uRough, uNear, uFarZ, uSoft;
uniform bool uFar;
void main() {
  vec4 a = texture(uFrom, vUv), b = texture(uTo, vUv);
  vec2 f = texture(uFront, vUv).rg;
  float z = f.x, s = max(uSoft, 1e-4);
  float w = (uNear <= 0.0 ? 1.0 : smoothstep(uNear - s, uNear, z)) * (uFarZ >= 1.0 ? 1.0 : 1.0 - smoothstep(uFarZ, uFarZ + s, z));
  if (uWhen > 0 && w > 0.0) {
    float zr = uMode == 2 ? clamp((z - uNear) / max(uFarZ - uNear, 1e-4), 0.0, 1.0) : z;
    float ord = ((uFar ? 1.0 - zr : zr) + f.y * uRough) / (1.0 + uRough);
    float sp = max(uSpread, 1e-3);
    float l = clamp((uP * (1.0 + sp) - ord) / sp, 0.0, 1.0);
    // k — сколько точки уже видно: у появления растёт с ходом, у исчезновения убывает
    float k = uMode == 1 ? 1.0 - l : l;
    float edge = uMode == 2 ? smoothstep(0.0, 0.5, l) * (1.0 - smoothstep(0.5, 1.0, l)) : smoothstep(0.0, 0.1, k) * (1.0 - smoothstep(0.35, 1.0, k));
    w *= uWhen == 1 ? 1.0 - smoothstep(0.0, 1.0, l) : uWhen == 3 ? smoothstep(0.0, 1.0, l) : edge;
  }
  o = w <= 0.0 ? a : w >= 1.0 ? b : mix(a, b, w);
}`

const PASS = 2
const dirOf = (v: FxValues) => Math.round(v.dir)

/**
 * Ход фронта 0…1: появление и «Проходит» — от начала шкалы слоя (разрез их не перезапускает), «Проходит» — с «Начала»;
 * исчезновение — к концу клипа
 */
function progress(v: FxValues) {
  if (v.auto < 0.5) return Math.min(1, Math.max(0, v.p))
  const out = dirOf(v) === 1
  if (out && v.cd <= 0) return 0
  // Исчезновение не длиннее клипа: иначе первый кадр уже наполовину пуст
  const duration = Math.max(0.05, out ? Math.min(v.duration, v.cd) : v.duration)
  const p = out ? 1 - (v.cd - v.ct) / duration : (v.t - (dirOf(v) === PASS ? v.start : 0)) / duration
  // Вычитание секунд на границе окна может оставить 2e-16: точные концы
  return p <= 1e-9 ? 0 : p >= 1 - 1e-9 ? 1 : p
}

/** Слой целиком на месте или целиком пуст. «Проходит» сам слой не меняет */
const whole = (v: FxValues) => {
  if (dirOf(v) === PASS) return 'shown'
  const p = progress(v), out = dirOf(v) === 1
  return out ? (p <= 0 ? 'shown' : p >= 1 ? 'gone' : '') : p >= 1 ? 'shown' : p <= 0 ? 'gone' : ''
}

/** «Вид» у перехода есть, пока он не «Проходит»; свой рисунок и свет — у всех видов, кроме «Эффектами» */
const own = (v: FxValues) => dirOf(v) !== PASS
const EFFECTS = 4
const drawn = (v: FxValues) => own(v) && Math.round(v.style) !== EFFECTS
const style = (n: number) => ({ when: (v: FxValues) => own(v) && Math.round(v.style) === n })
const detail = { group: 'Подробно', closed: true }
const frontRough = (v: FxValues) => (own(v) && Math.round(v.style) === 1 ? 0 : v.rough)
const layerSize = (ctx: FxContext, input: FxImage) => {
  const w = ctx.rect[2] * input.width, h = ctx.rect[3] * input.height
  return { w, h, m: Math.max(w, h, 1) }
}

const WHEN: FrontWhen[] = ['always', 'before', 'edge', 'after']
/** Прежнее «во время прохода» — край перехода (как `frontWhen` в lib/depthFront: оттуда сюда не импортировать — круг модулей) */
const frontWhen = (f: DepthFront): FrontWhen => ((f.when as string) === 'during' ? 'edge' : WHEN.includes(f.when) ? f.when : 'edge')
const wholeZone = (f: DepthFront) => f.near <= 0 && f.far >= 1

/**
 * Как действует эффект перехода в этот момент (v — значения перехода): skip — нигде (ход ещё не начался или кончился, а эффект
 * на краю перехода, до волны после неё или после волны до неё), plain — везде как обычно (зона — вся сцена), mix — по карте
 */
export function frontUse(v: FxValues, f: DepthFront): 'skip' | 'plain' | 'mix' {
  const when = frontWhen(f)
  if (when !== 'always') {
    const p = progress(v)
    if (p > 0 && p < 1) return 'mix'
    if (when === 'edge' || (when === 'after') !== p >= 1) return 'skip'
  }
  return wholeZone(f) ? 'plain' : 'mix'
}

/** Карта глубины для эффектов по глубине: одна на переход, на всех его эффекты */
export function frontMap(ctx: FxContext, input: FxImage, v: FxValues): FxImage {
  const { w, h, m } = layerSize(ctx, input)
  return ctx.pass(FRONT_MAP, {
    uDepth: ctx.depthMap ? ctx.blur(ctx.depthMap(), m * 0.002) : input, uHas: !!ctx.depthMap, uRect: ctx.rect, uAspect: [w / m, h / m], uSeed: Math.floor(v.seed) >>> 0,
  })
}

/** Шаг эффекта по глубине: from — его вход, to — результат, map — карта перехода, v — значения перехода */
export const frontMix = (ctx: FxContext, from: FxImage, to: FxImage, map: FxImage, v: FxValues, f: DepthFront) =>
  ctx.pass(FRONT_MIX, {
    uFrom: from, uTo: to, uFront: map, uWhen: WHEN.indexOf(frontWhen(f)), uMode: dirOf(v), uP: progress(v), uSpread: Math.max(0.02, v.spread), uRough: frontRough(v),
    uFar: Math.round(v.from) === 0, uNear: f.near, uFarZ: f.far, uSoft: f.soft,
  })

export const depthPass: EffectDef = {
  type: 'depthPass', name: 'Переход по глубине', category: 'Карта глубины', clipTime: true, layerTime: true,
  depthMap: true,
  params: [
    { key: 'dir', label: 'Что делает', type: 'select', def: 0, options: ['Появляется', 'Исчезает', 'Проходит'].map((label, value) => ({ value, label })) },
    { key: 'style', label: 'Вид', type: 'select', def: 0, options: ['Фокус', 'Слои', 'Точки', 'Скан', 'Эффектами'].map((label, value) => ({ value, label })), when: own },
    { key: 'from', label: 'Направление', type: 'select', def: 0, options: ['Сзади вперёд', 'Спереди назад'].map((label, value) => ({ value, label })) },
    { key: 'auto', label: 'Автоматически', type: 'toggle', def: 1 },
    { key: 'start', label: 'Начало', type: 'number', min: 0, max: 3600, step: 0.05, digits: 2, unit: 'с', def: 0, when: (v) => v.auto >= 0.5 && dirOf(v) === PASS },
    { key: 'duration', label: 'Длительность', type: 'number', min: 0.05, max: 10, step: 0.05, digits: 2, unit: 'с', def: 1.5, when: (v) => v.auto >= 0.5 },
    { key: 'p', label: 'Ход', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, when: (v) => v.auto < 0.5 },
    { key: 'spread', label: 'Плавность', type: 'percent', min: 0.02, max: 1, step: 0.005, digits: 0, def: 0.4 },
    { key: 'blur', label: 'Размытие', type: 'number', min: 0, max: 200, step: 0.5, digits: 1, def: 28, ...style(0) },
    { key: 'count', label: 'Пластин', type: 'number', min: 2, max: 16, step: 1, digits: 0, def: 6, ...style(1) },
    { key: 'size', label: 'Размер точек', type: 'number', min: 2, max: 40, step: 0.5, digits: 1, def: 5, ...style(2) },
    { key: 'shadow', label: 'Тень', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.6, ...style(1) },
    { key: 'push', label: 'Вылет', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.35, when: (v) => own(v) && (Math.round(v.style) === 1 || Math.round(v.style) === 2) },
    { key: 'lines', label: 'Шаг линий', type: 'percent', min: 0.005, max: 0.2, step: 0.001, digits: 1, def: 0.025, ...style(3) },
    { key: 'color', label: 'Цвет света', type: 'color', def: [1, 0.9, 0.75, 1], when: drawn },
    { key: 'glow', label: 'Свет', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 0.6, when: drawn },
    { key: 'rough', label: 'Неровность', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.15, ...detail, when: (v) => !own(v) || Math.round(v.style) !== 1 },
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...detail },
  ],
  presets: [
    { label: 'Фокус', values: {} },
    { label: 'Сияние', values: { glow: 1.6, blur: 45, color: [1, 0.8, 0.55, 1] } },
    { label: 'Слои', values: { style: 1 } },
    { label: 'Бумага', values: { style: 1, count: 9, glow: 0, shadow: 0.9 } },
    { label: 'Облако точек', values: { style: 2, color: [0.7, 0.85, 1, 1] } },
    { label: 'Скан', values: { style: 3, color: [0.35, 0.9, 1, 1], glow: 1 } },
    { label: 'Топография', values: { style: 3, color: [1, 0.72, 0.4, 1], glow: 0.8, lines: 0.012 } },
  ],
  neutral: (v) => whole(v) === 'shown',
  render(ctx, input, v) {
    const state = whole(v)
    if (state === 'shown') return input
    if (state === 'gone' || !ctx.depthMap) return state === 'gone' ? ctx.pass(EMPTY, { uInput: input }) : input
    const { w, h, m } = layerSize(ctx, input)
    const kind = Math.round(v.style)
    // Сглаженная глубина: фронт и края пластин идут по предметам, а не по шуму карты на тонком
    const depth = ctx.blur(ctx.depthMap(), m * 0.002)
    const order = {
      uP: progress(v), uSpread: Math.max(0.02, v.spread), uRough: frontRough(v), uFar: Math.round(v.from) === 0, uOut: dirOf(v) === 1,
      uSeed: Math.floor(v.seed) >>> 0,
    }
    const present = ctx.pass(PRESENT, { uDepth: depth, uRect: ctx.rect, uAspect: [w / m, h / m], ...order })
    const light = { uColor: linearRgb(v.color as unknown as Color), uGlow: v.glow }
    if (kind === 1) {
      const slices = {
        uInput: input, uPresent: present, uRect: ctx.rect, uPush: v.push, uPx: ctx.pxPerUnit, uCount: Math.max(2, Math.min(16, Math.round(v.count))), ...order, ...light,
        uShade: input, uShadow: 0, uCover: false,
      }
      if (v.shadow <= 0 || order.uFar === order.uOut) return ctx.pass(SLICES, slices)
      // Тень парящей пластины: её покрытие, размытое без сдвига, темнит севшее вокруг. Со сдвигом вниз тень ближнего плана
      // (он внизу кадра) уходила бы под него же и была не видна
      const shade = ctx.blur(ctx.pass(SLICES, { ...slices, uCover: true }), m * 0.012)
      return ctx.pass(SLICES, { ...slices, uShade: shade, uShadow: Math.min(1, v.shadow) })
    }
    if (kind === 2) {
      const box = [w / ctx.pxPerUnit, h / ctx.pxPerUnit]
      let cs = Math.max(2, v.size, Math.sqrt(box[0] * box[1] / 250000))
      let cols = Math.max(1, Math.ceil(box[0] / cs)), rows = Math.max(1, Math.ceil(box[1] / cs))
      while (cols * rows > 250000) {
        cs *= 1.01
        cols = Math.max(1, Math.ceil(box[0] / cs))
        rows = Math.max(1, Math.ceil(box[1] / cs))
      }
      const points = ctx.points(PARTICLE_VERTEX, PARTICLE_FRAGMENT, {
        uInput: input, uPresent: present, uRect: ctx.rect, uBox: box, uStep: [box[0] / cols, box[1] / rows],
        uCols: cols, uPx: ctx.pxPerUnit, uPush: v.push, uSeed: order.uSeed, ...light,
      }, cols * rows, input)
      return ctx.pass(PARTICLE_COMPOSE, { uInput: input, uPresent: present, uPoints: points })
    }
    if (kind === EFFECTS) return ctx.pass(PLAIN, { uInput: input, uPresent: present })
    if (kind === 3) {
      // Шаг точек и ширина фронта — от размера слоя: на 4K то же, что на Full HD
      return ctx.pass(SCAN, { uInput: input, uPresent: present, uLines: Math.max(0.005, v.lines), uDot: Math.max(3, m * 0.006), uFront: m * 0.012, ...light })
    }
    const mask = ctx.pass(FOCUS_MASK, { uInput: input, uPresent: present })
    const sigma = v.blur * ctx.pxPerUnit
    return ctx.pass(FOCUS, {
      uInput: input, uPresent: present, uMask: mask, uNear: ctx.blur(mask, sigma * 0.3), uFar: ctx.blur(mask, sigma), ...light,
    })
  },
}
