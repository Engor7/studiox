/// «Shockwave»: от точки расходится фронт-линза. Он гнёт и размывает картинку, за ним тянется переливающаяся полоса,
/// край слоя загорается там, где фронт прошёл, и гаснет от центра; с фронтом летят искры. Ориентир — distortion-wave (Lucas Bonomi, MIT):
/// форма фронта, ход во времени и смешение цвета в OKLab повторены по смыслу, код свой.
/// Волна идёт от «Начала» до «Конца» в секундах шкалы слоя (как ключи): разрез и обрезка слоя её не двигают. Вне этого окна кадр до байта прежний.
/// Размеры в единицах слоя и растут с ним: при 4K картинка та же, только чётче.
import type { EffectDef, EffectParam, FxImage, FxValues } from './types'

const clamp = (x: number, a = 0, b = 1) => Math.min(Math.max(x, a), b)
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const smooth = (e0: number, e1: number, x: number) => { const t = clamp((x - e0) / (e1 - e0 || 1e-6)); return t * t * (3 - 2 * t) }

/** Кубическая кривая как в CSS: x → y, x от 0 до 1 */
function bezier(x1: number, y1: number, x2: number, y2: number) {
  const b = (t: number, p1: number, p2: number) => { const u = 1 - t; return 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t }
  return (x: number) => {
    if (x <= 0) return 0
    if (x >= 1) return 1
    let lo = 0, hi = 1
    for (let i = 0; i < 22; i++) { const m = (lo + hi) / 2; if (b(m, x1, x2) < x) lo = m; else hi = m }
    return b((lo + hi) / 2, y1, y2)
  }
}
/** Разгон фронта: резкий старт с долгим замедлением, плавный, ровный */
const EASES = [bezier(0.2, 1, 0.3, 1), bezier(0.42, 0, 0.58, 1), (x: number) => clamp(x)]
const easeClear = bezier(0.45, 0, 0.55, 1)

/**
 * Опорные числа для слоя около 360×740 (k = 1): длины — единицы слоя, времена — секунды при полной длине BASE_T.
 * Под настоящий слой длины умножаются на k, времена растягиваются на «Конец − Начало»
 */
const BASE = {
  anticipation: 0.25, travel: 3.2, linger: -0.2, rimFade: 2.4, hairDelay: 0.9, hairFade: 2.8, sparkLife: 3,
  pull: 14, inhale: 32, gatherGlow: 0.2, amplitude: 20, lensWidth: 90, aberration: 0.35, swell: 13,
  blur: 11, blurNear: 6, blurAhead: 54, blurBehind: 140, lead: 80, tail: 180, rimWidth: 14, rimSoftness: 200,
  hairWidth: 1.5, margin: 60, seam: 48, sparkSize: 1.8, spread: 0.65,
}
/** Полная длина опорного хода: последней гаснет тонкая линия по краю */
const BASE_T = BASE.anticipation + Math.max(BASE.travel * 0.6, BASE.linger + BASE.rimFade, BASE.linger + BASE.hairDelay + BASE.hairFade, BASE.sparkLife)

export const PALETTES: { label: string; colors: string[] }[] = [
  { label: 'Аврора', colors: ['#FF4FD8', '#A35BFF', '#5B7CFF', '#38D9FF', '#FFD36B', '#FF7A5C'] },
  { label: 'Океан', colors: ['#3A7BFF', '#2EE6D6', '#7C5CFF', '#1FB6FF', '#B8F2FF'] },
  { label: 'Мята', colors: ['#2BD67B', '#B6FF5C', '#1FC8A9', '#E8FFB0', '#3CE0C0'] },
  { label: 'Угли', colors: ['#FF5A3C', '#FFB23C', '#FF3C8E', '#FFE07A', '#FF7F50'] },
  { label: 'Электро', colors: ['#8FF7FF', '#3FA9FF', '#6B7CFF', '#C6FBFF'] },
]
const OWN = PALETTES.length

/** sRGB 0…1 → OKLab */
export function oklab(c: number[]): [number, number, number] {
  const [r, g, b] = c.slice(0, 3).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}
const hex = (h: string) => { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255] }

function paletteOf(v: FxValues): number[][] {
  const i = Math.round(v.palette)
  return i === OWN ? [v.color1, v.color2, v.color3].map((c) => oklab(c)) : (PALETTES[i] ?? PALETTES[0]).colors.map((h) => oklab(hex(h)))
}

const GLSL_COMMON = /* glsl */ `
const float TAU = 6.28318530718;
float angleOf(vec2 v) { return dot(v, v) > 0.0 ? atan(v.y, v.x) : 0.0; }
`

/** Палитра в OKLab: плавный переход между соседними цветами по кругу */
const PALETTE_GLSL = /* glsl */ `
uniform vec3 uPal[8];
uniform int uPalN;
vec3 paletteAt(float u) {
  float x = fract(u) * float(uPalN);
  int i = min(int(floor(x)), uPalN - 1), j = (i + 1) % uPalN;
  return mix(uPal[i], uPal[j], smoothstep(0.0, 1.0, fract(x)));
}
vec3 oklabToSrgb(vec3 c) {
  float l = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z, m = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z, s = c.x - 0.0894841775 * c.y - 1.291485548 * c.z;
  l = l * l * l; m = m * m * m; s = s * s * s;
  vec3 lin = clamp(vec3(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s), 0.0, 1.0);
  return mix(12.92 * lin, 1.055 * pow(lin, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), lin));
}
`

const FRAGMENT = /* glsl */ `
uniform sampler2D uInput, uNear, uFar, uSparks;
uniform vec4 uRect;
uniform vec2 uBox, uOrigin;
uniform float uPx, uCorner, uTilt, uSquash, uRadius, uSwell, uEnergy, uPull, uGlow, uRim, uClear, uHairClear, uTime, uK, uSeam;
uniform float uAmp, uLensW, uAberr, uBlurMax, uBlurNear, uBlurAhead, uBlurBehind, uLead, uTail, uBand, uRimW, uRimSoft, uHairW;
uniform int uReveal;
uniform bool uLaunched, uBoxless, uBlurred, uSparked;
${GLSL_COMMON}
${PALETTE_GLSL}
float sdBox(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r; }
// Фронт — эллипс от точки (круг без «Вытянутости»), край колышется. d > 0 — впереди фронта, n — нормаль наружу, q — точка в осях фронта
struct Front { float d; vec2 n; vec2 q; float g; };
Front front(vec2 p) {
  vec2 dp = p - uOrigin;
  float cs = cos(uTilt), sn = sin(uTilt);
  vec2 q = vec2(cs * dp.x + sn * dp.y, -sn * dp.x + cs * dp.y);
  float mx = q.x * uSquash;
  float len = max(length(vec2(mx, q.y)), 1e-3 * uK);
  vec2 grad = vec2(mx * uSquash, q.y) / len;
  float g = max(length(grad), 1e-3);
  float a = angleOf(q);
  float wob = 0.5 * sin(3.0 * a + uTime * 1.3) + 0.3 * sin(5.0 * a - uTime * 0.9 + 2.1) + 0.2 * sin(2.0 * a + uTime * 2.0);
  vec2 n = grad / g;
  Front f;
  f.d = (len - uRadius) / g + uSwell * wob;
  f.n = vec2(cs * n.x - sn * n.y, sn * n.x + cs * n.y);
  f.q = q;
  f.g = g;
  return f;
}
// Сдвиг выборки не выводит за рамку слоя: внутри изгибается своё содержимое, прозрачность не проступает. Точка снаружи рамки не двигается
vec4 at(sampler2D s, vec2 off) {
  vec2 lo = uRect.xy, hi = uRect.xy + uRect.zw;
  return texture(s, clamp(vUv + off, min(vUv, lo), max(vUv, hi)));
}
vec4 level(vec2 off, float tn, float tf) {
  vec4 c = at(uInput, off);
  if (tn > 0.0) c = mix(c, at(uNear, off), tn);
  if (tf > 0.0) c = mix(c, at(uFar, off), tf);
  return c;
}
float gauss(float x) { return exp(-x * x); }
void main() {
  vec2 size = vec2(textureSize(uInput, 0));
  vec2 toUv = uPx / size;
  vec2 p = (vUv - uRect.xy) / toUv;
  vec2 hb = uBox * 0.5, c = p - hb;
  float sd = sdBox(c, hb, uCorner);
  float mask = clamp(0.5 - sd * uPx, 0.0, 1.0);
  Front f = front(p);
  vec2 r = p - uOrigin;
  float rl = max(length(r), uK);
  // Линза на фронте и вдох к точке перед стартом. Радуга — разнос каналов по тому же сдвигу
  float kl = f.d / (uLensW * (f.d > 0.0 ? 0.8 : 1.6));
  vec2 bulge = f.n * (uEnergy * uAmp * gauss(kl));
  vec2 suck = (r / rl) * (uPull * (rl / (rl + 60.0 * uK)) * exp(-rl / (700.0 * uK)));
  vec2 off = (suck - bulge) * toUv;
  vec2 sl = (bulge * 0.5 - suck * exp(-rl / (240.0 * uK))) * uAberr * toUv;
  float kb = f.d / (f.d > 0.0 ? uBlurAhead : uBlurBehind);
  float bl = uEnergy * uBlurMax * gauss(kb);
  float tn = uBlurred ? smoothstep(0.0, uBlurNear, bl) : 0.0;
  float tf = uBlurred && uBlurMax > uBlurNear ? smoothstep(uBlurNear, uBlurMax, bl) : 0.0;
  vec4 col = level(off, tn, tf);
  if (dot(sl, sl) > 0.0) {
    vec4 cr = level(off + sl, tn, tf), cb = level(off - sl, tn, tf);
    col = vec4(cr.r, col.g, cb.b, max(max(cr.a, col.a), cb.a));
  }
  // Силуэт — по несдвинутой альфе: углы и прозрачные места слоя не заливаются и не обрастают каймой
  float aU = texture(uInput, vUv).a;
  col *= min(1.0, aU / max(col.a, 1e-4));
  // Проявление: впереди фронта слоя ещё нет (или уже нет), стык — мягкий
  float cover = uLaunched ? smoothstep(-uSeam, uSeam, f.d) : 1.0;
  if (uReveal == 1) col *= 1.0 - cover;
  else if (uReveal == 2) col *= cover;
  // У слоя без своего фона (текст, фигура) свет только на содержимом и в мягком ореоле вокруг него, рамки не видно
  if (uBoxless) mask = max(aU, smoothstep(0.02, 0.5, texture(uFar, vUv).a) * 0.8);
  float inset = max(-sd, 0.0);
  float ang = angleOf(f.q);
  float lobes = 0.5 + 0.5 * sin(2.0 * ang + uTime * 1.4) * cos(ang - uTime * 0.6 + 0.8);
  // Полоса: короткий свет впереди фронта, длинный хвост позади, хвост неровный по углу
  float bandA = 0.0;
  if (uGlow > 0.0 && f.d < uLead) {
    if (f.d >= 0.0) bandA = exp(-4.5 * (f.d / uLead) * (f.d / uLead));
    else bandA = pow(1.0 - clamp(-f.d / (uTail * mix(0.55, 1.35, lobes)), 0.0, 1.0), 2.4);
    bandA *= uGlow * uBand;
  }
  // Край слоя: загорается, где фронт прошёл, гаснет от точки наружу. Толщина бугрится, по нему бежит блеск; тонкая линия гаснет позже
  float around = angleOf(c / uBox);
  float rimA = 0.0, hairA = 0.0, shimmer = 0.5;
  if (uRim > 0.0 && !uBoxless && inset < uRimW * 4.5) {
    float lumps = 0.5 * sin(around * 3.0 + uTime * 0.7) + 0.3 * sin(around * 5.0 - uTime * 1.2 + 2.0) + 0.2 * sin(around * 9.0 + uTime * 2.3 + 4.0);
    float thick = max(1.0 + 0.55 * lumps, 0.15);
    float reached = 1.0 - smoothstep(-uLead * 0.6, uLead * 0.4, f.d);
    float kept = smoothstep(-uRimSoft, uRimSoft, f.d + (uRadius - uClear) / f.g);
    shimmer = 0.5 + 0.5 * sin(uTime * 3.2 - around * 4.0);
    rimA = gauss(inset / (uRimW * thick)) * reached * kept * uRim * (0.72 + 0.28 * shimmer);
    float line = 1.0 - smoothstep(uHairW * 0.5, uHairW * 0.5 + 0.8 / uPx, inset);
    float hairKept = smoothstep(-uRimSoft, uRimSoft, f.d + (uRadius - uHairClear) / f.g);
    hairA = uHairW <= 0.0 ? 0.0 : line * reached * hairKept * uRim * 0.85 * mix(0.55, 1.0, smoothstep(0.2, 1.4, thick));
  }
  float a = (1.0 - (1.0 - bandA) * (1.0 - rimA)) * mask;
  hairA *= mask;
  vec4 res = col;
  if (a + hairA > 0.0005) {
    // Цвет течёт по углу и по времени; у самого фронта светлее и почти белый, в хвосте темнее и насыщеннее
    float flow = 0.6 + ang / TAU + uTime * 0.12 + f.d * 0.0016 / uK;
    vec3 lab = paletteAt(flow);
    lab.x += 0.1 * gauss((f.d - 28.0 * uK) / (48.0 * uK)) - 0.12 * gauss((f.d + 90.0 * uK) / (70.0 * uK));
    lab.yz *= 1.2;
    lab = mix(lab, vec3(0.985, 0.0, 0.0), 0.65 * gauss((f.d + 6.0 * uK) / max(24.0 * uK, 3.0 / uPx)));
    vec3 rimLab = paletteAt(around / TAU + uTime * 0.25 + inset * 0.0012 / uK);
    rimLab.yz *= 1.1;
    lab = mix(lab, rimLab, rimA / (rimA + bandA + 1e-4));
    float ea = clamp(a, 0.0, 1.0);
    res = vec4(oklabToSrgb(lab) * ea, ea) + col * (1.0 - ea);
    float ha = clamp(hairA, 0.0, 1.0);
    res = vec4(mix(oklabToSrgb(rimLab), vec3(1.0), 0.6 + 0.35 * shimmer) * ha, ha) + res * (1.0 - ha);
  }
  if (uSparked) {
    // У слоя с фоном искры в его рамке: за ней — чужой кадр, точки там выглядят сором
    vec4 s = min(texture(uSparks, vUv), vec4(1.0)) * (uBoxless ? 1.0 : clamp(0.5 - sd * uPx, 0.0, 1.0));
    res = s + res * (1.0 - s.a);
  }
  o = res;
}`

/**
 * Искры летят от точки вместе с фронтом, каждая своей скоростью, качаются и мерцают. Всё от номера искры, без случайности.
 * Цвет: белые, как волна (по углу вылета, течёт со временем) или свой
 */
const SPARK_VERTEX = /* glsl */ `
uniform vec4 uRect;
uniform vec2 uTarget, uOrigin, uPointRange;
uniform float uPx, uFly, uRadius, uR0, uK, uSpread, uReach, uLife, uSize, uVary, uTime, uTilt, uSquash, uBright, uHalo, uTwinkle, uFade;
uniform int uColorMode;
uniform vec3 uTint;
out float vA;
out float vR;
out float vG;
out float vPt;
out vec3 vColor;
${GLSL_COMMON}
${PALETTE_GLSL}
float h(float k) { return fract(float(gl_VertexID + 1) * k); }
void main() {
  float head = h(0.1618033989) * TAU, pace = 0.4 + 0.65 * sqrt(h(0.7548776662)), drift = 12.0 + 45.0 * h(0.569840291);
  float sway = 3.0 + 10.0 * h(0.4142135624), swayHz = 2.0 + 3.0 * h(0.7320508076), tw = 7.0 + 10.0 * h(0.2360679775);
  float ph = h(0.3819660113) * TAU, life = uLife * (0.45 + 0.55 * h(0.6457513111));
  float hs = h(0.8774), size = uSize * mix(1.0, hs * hs, uVary), bright = 0.35 + 0.65 * h(0.6055512755);
  float twinkle = 1.0 - uTwinkle + uTwinkle * sin(uTime * tw + ph);
  float a = (1.0 - smoothstep(life * 0.55, life, uFly)) * bright * twinkle * smoothstep(0.0, 0.08, uFly) * uFade;
  float sw = sway * max(uK, 0.3) * sin(swayHz * uFly + ph) * min(uFly / 0.25, 1.0);
  float rr = uR0 + (uRadius - uR0) * pace * uSpread + drift * uK * uFly * uReach;
  float co = cos(head), si = sin(head);
  vec2 l = vec2((co * rr - si * sw) / uSquash, si * rr + co * sw);
  float cs = cos(uTilt), sn = sin(uTilt);
  vec2 p = uOrigin + vec2(cs * l.x - sn * l.y, sn * l.x + cs * l.y);
  vec2 uv = uRect.xy + p * uPx / uTarget;
  vColor = uColorMode == 0 ? vec3(1.0) : uColorMode == 2 ? uTint : oklabToSrgb(paletteAt(head / TAU + uTime * 0.1) * vec3(1.0, 1.15, 1.15));
  vA = min(a * uBright, 1.0);
  vR = size * 0.5 * uPx;
  vG = uHalo > 0.0 ? max(vR * 3.0, 1.0) : 0.0;
  vPt = clamp(ceil(2.0 * max(vR + 1.0, vG * 2.5)) + 2.0, uPointRange.x, uPointRange.y);
  gl_PointSize = vPt;
  gl_Position = a > 0.0 ? vec4(uv * 2.0 - 1.0, 0.0, 1.0) : vec4(2.0, 2.0, 0.0, 1.0);
}`

/** Ядро с ровным краем и мягкое свечение вокруг */
const SPARK_FRAGMENT = /* glsl */ `
uniform float uHalo;
in float vA;
in float vR;
in float vG;
in float vPt;
in vec3 vColor;
out vec4 o;
void main() {
  float r = length(gl_PointCoord - 0.5) * vPt;
  float core = clamp(vR - r + 0.5, 0.0, 1.0);
  float halo = vG > 0.0 ? uHalo * 0.6 * exp(-(r / vG) * (r / vG)) : 0.0;
  float cov = min(core + halo, 1.0) * vA;
  o = vec4(vColor * cov, cov);
}`

const HIDDEN = /* glsl */ `
void main() { o = vec4(0.0); }`

const look = { group: 'Вид', closed: true }
const spark = { group: 'Искры', closed: true }
const sparking = (v: FxValues) => v.sparks > 0
const own = (v: FxValues) => Math.round(v.palette) === OWN

const PARAMS: EffectParam[] = [
  { key: 'start', label: 'Начало', type: 'number', min: -3600, max: 3600, step: 0.05, digits: 2, unit: 'с', def: 0, fixed: true },
  { key: 'end', label: 'Конец', type: 'number', min: -3600, max: 3600, step: 0.05, digits: 2, unit: 'с', def: 3, fixed: true },
  { key: 'cx', label: 'Точка X', type: 'percent', min: -1, max: 2, def: 0.5 },
  { key: 'cy', label: 'Точка Y', type: 'percent', min: -1, max: 2, def: 0.5 },
  { key: 'palette', label: 'Цвета', type: 'select', min: 0, max: OWN, def: 0, options: [...PALETTES.map((p, value) => ({ value, label: p.label })), { value: OWN, label: 'Свои' }] },
  { key: 'color1', label: 'Цвет 1', type: 'color', def: [1, 0.31, 0.85, 1], when: own },
  { key: 'color2', label: 'Цвет 2', type: 'color', def: [0.36, 0.49, 1, 1], when: own },
  { key: 'color3', label: 'Цвет 3', type: 'color', def: [1, 0.83, 0.42, 1], when: own },
  { key: 'strength', label: 'Сила', type: 'percent', min: 0, max: 3, step: 0.005, digits: 0, def: 1 },
  { key: 'scale', label: 'Размер', type: 'percent', min: 0.2, max: 4, step: 0.01, digits: 0, def: 1 },
  { key: 'stretch', label: 'Вытянутость', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 0 },
  { key: 'angle', label: 'Направление', type: 'angle', min: -180, max: 180, step: 1, digits: 0, def: -90, when: (v) => v.stretch > 0 },
  { key: 'reveal', label: 'Проявление', type: 'select', min: 0, max: 2, def: 0, options: [{ value: 0, label: 'Нет' }, { value: 1, label: 'Появление' }, { value: 2, label: 'Исчезновение' }] },
  { key: 'ease', label: 'Разгон', type: 'select', min: 0, max: 2, def: 0, ...look, options: [{ value: 0, label: 'Рывком' }, { value: 1, label: 'Плавно' }, { value: 2, label: 'Ровно' }] },
  { key: 'lens', label: 'Линза', type: 'percent', min: 0, max: 4, step: 0.005, digits: 0, def: 1, ...look },
  { key: 'blur', label: 'Размытие', type: 'percent', min: 0, max: 4, step: 0.005, digits: 0, def: 1, ...look },
  { key: 'chroma', label: 'Радуга', type: 'percent', min: 0, max: 4, step: 0.005, digits: 0, def: 1, ...look },
  { key: 'band', label: 'Полоса', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.75, ...look },
  { key: 'bandWidth', label: 'Ширина полосы', type: 'percent', min: 0.2, max: 4, step: 0.01, digits: 0, def: 1, ...look },
  { key: 'rim', label: 'Свечение края', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.7, ...look },
  { key: 'rimWidth', label: 'Ширина края', type: 'percent', min: 0.2, max: 4, step: 0.01, digits: 0, def: 1, ...look, when: (v) => v.rim > 0 },
  { key: 'corner', label: 'Скругление края', type: 'number', min: 0, max: 2000, step: 1, digits: 0, def: 0, ...look, when: (v) => v.rim > 0 },
  { key: 'lensWidth', label: 'Ширина линзы', type: 'percent', min: 0.2, max: 4, step: 0.01, digits: 0, def: 1, ...look, when: (v) => v.lens > 0 || v.blur > 0 },
  { key: 'hair', label: 'Тонкая линия', type: 'percent', min: 0, max: 6, step: 0.01, digits: 0, def: 1, ...look, when: (v) => v.rim > 0 },
  { key: 'wobble', label: 'Колыхание', type: 'percent', min: 0, max: 4, step: 0.01, digits: 0, def: 1, ...look },
  { key: 'sparks', label: 'Количество', type: 'number', min: 0, max: 600, step: 1, digits: 0, def: 90, ...spark },
  { key: 'sparkSize', label: 'Размер', type: 'percent', min: 0.2, max: 10, step: 0.01, digits: 0, def: 1.5, ...spark, when: sparking },
  { key: 'sparkVary', label: 'Разброс размера', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.45, ...spark, when: sparking },
  { key: 'sparkColor', label: 'Цвет', type: 'select', min: 0, max: 2, def: 0, ...spark, when: sparking, options: [{ value: 0, label: 'Белые' }, { value: 1, label: 'Как волна' }, { value: 2, label: 'Свой' }] },
  { key: 'sparkTint', label: 'Свой цвет', type: 'color', def: [1, 0.86, 0.55, 1], ...spark, when: (v) => sparking(v) && Math.round(v.sparkColor) === 2 },
  { key: 'sparkBright', label: 'Яркость', type: 'percent', min: 0, max: 3, step: 0.005, digits: 0, def: 1, ...spark, when: sparking },
  { key: 'sparkGlow', label: 'Свечение', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 0.4, ...spark, when: sparking },
  { key: 'sparkLife', label: 'Время жизни', type: 'percent', min: 0.2, max: 3, step: 0.01, digits: 0, def: 1, ...spark, when: sparking },
  { key: 'sparkReach', label: 'Разлёт', type: 'percent', min: 0, max: 3, step: 0.01, digits: 0, def: 1, ...spark, when: sparking },
  { key: 'sparkTwinkle', label: 'Мерцание', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.25, ...spark, when: sparking },
]

const PRESETS: EffectDef['presets'] = [
  { id: 'aurora', label: 'Аврора', values: {} },
  { id: 'ocean', label: 'Океан', values: { palette: 1 } },
  { id: 'mint', label: 'Мята', values: { palette: 2 } },
  { id: 'ember', label: 'Угли', values: { palette: 3 } },
  { id: 'electric', label: 'Электро', values: { palette: 4, chroma: 1.6, sparks: 160, sparkColor: 1, sparkGlow: 0.9, sparkBright: 1.4 } },
  { id: 'strong', label: 'Сильная', values: { strength: 1.6, lens: 1.6, blur: 1.6, chroma: 1.8, band: 0.9, bandWidth: 1.5, sparks: 120 } },
  { id: 'soft', label: 'Мягкая', values: { strength: 0.6, lens: 0.6, blur: 0.6, chroma: 0.5, band: 0.55, bandWidth: 1.4, rim: 0.5, sparks: 40, ease: 1 } },
  { id: 'wide', label: 'Широкая', values: { scale: 2, bandWidth: 1.6, sparks: 140 } },
  { id: 'up', label: 'Снизу вверх', values: { stretch: 0.4, angle: -90, cy: 1, strength: 1.4, lens: 1.6, blur: 1.6, chroma: 2.1, band: 0.9, bandWidth: 1.5 } },
  { id: 'light', label: 'Только свет', values: { lens: 0, blur: 0, chroma: 0, strength: 0.4, band: 0.9, sparks: 120 } },
  { id: 'appear', label: 'Появление', values: { reveal: 1, bandWidth: 1.3 } },
  { id: 'vanish', label: 'Исчезновение', values: { reveal: 2, palette: 3, bandWidth: 1.3 } },
]

const active = (v: FxValues) => v.end > v.start && v.t > v.start && v.t < v.end
/** Слоя нет: до хода при появлении, после хода при исчезновении */
const hidden = (v: FxValues) => {
  const reveal = Math.round(v.reveal), late = v.end <= v.start ? v.t >= v.start : v.t >= v.end
  return !active(v) && (reveal === 1 ? !late : reveal === 2 && late)
}

/**
 * Состояние волны в момент кадра: время от начала, радиус фронта, сила линзы, свет полосы и края, гашение края. Единицы — слоя, box — его рамка.
 * Числа те же, что идут в шейдер; проверка e2e считает по ним ожидаемое
 */
export function waveAt(v: FxValues, box: { width: number; height: number }) {
  const D = v.end - v.start, f = D / BASE_T
  const k = Math.max(0.12, Math.sqrt(box.width * box.height) / 516) * v.scale
  const s = Math.max(0, v.strength)
  const c = {
    anticipation: BASE.anticipation * f, travel: BASE.travel * f, linger: BASE.linger * f, rimFade: BASE.rimFade * f,
    hairDelay: BASE.hairDelay * f, hairFade: BASE.hairFade * f, sparkLife: BASE.sparkLife * f,
    pull: Math.min(BASE.pull * k * s, Math.min(box.width, box.height) * 0.065), inhale: BASE.inhale * k * s,
    swell: BASE.swell * k * s * v.wobble, margin: BASE.margin * k, rimSoftness: BASE.rimSoftness * k,
  }
  const time = clamp(v.t - v.start, 0, D)
  const fly = time - c.anticipation, pre = smooth(0, c.anticipation, time)
  const prog = clamp(fly / c.travel), e = (EASES[Math.round(v.ease)] ?? EASES[0])(prog)
  const ox = v.cx * box.width, oy = v.cy * box.height
  const r0 = Math.min(box.width, box.height) * 0.08
  const squashMax = 1 + v.stretch
  const tilt = (v.angle * Math.PI) / 180 - Math.PI / 2
  // Дальний угол рамки в мере фронта: волна уходит за край целиком
  const cs = Math.cos(tilt), sn = Math.sin(tilt)
  let far = 0
  for (const [x, y] of [[0, 0], [box.width, 0], [0, box.height], [box.width, box.height]]) {
    const dx = x - ox, dy = y - oy
    far = Math.max(far, Math.hypot((cs * dx + sn * dy) * squashMax, -sn * dx + cs * dy))
  }
  const reach = far + c.swell * squashMax + c.margin
  const fade = 1 - smooth(0.2, 0.55, prog)
  const lift = BASE.gatherGlow * 0.5
  return {
    k, time, fly, prog, ox, oy, r0, tilt, D,
    launched: fly > 0,
    squash: lerp(1, squashMax, smooth(0, 0.5, e)),
    radius: fly < 0 ? r0 + c.inhale * (1 - pre) : r0 + (reach + c.margin * 1.6 - r0) * e,
    swell: c.swell * smooth(0, 0.3, e),
    energy: smooth(0, 0.05, prog) * fade,
    pull: c.pull * pre * (1 - smooth(0, 0.22 * f, fly)),
    glow: fly < 0 ? lift * pre : lerp(lift, 1, smooth(0, 0.07, prog)) * fade,
    clear: lerp(r0 - c.rimSoftness, reach + c.rimSoftness, easeClear((fly - c.linger) / c.rimFade)),
    hairClear: lerp(r0 - c.rimSoftness, reach + c.rimSoftness, easeClear((fly - c.linger - c.hairDelay) / c.hairFade)),
    rim: v.rim * smooth(0, 0.1, prog) * (1 - smooth(0.9, 1, time / D)),
    sparkLife: c.sparkLife,
  }
}

export const colorWave: EffectDef = {
  type: 'colorWave',
  name: 'Shockwave',
  category: 'Стилизация',
  canvas: { center: { x: 'cx', y: 'cy', place: true } },
  layerTime: true,
  params: PARAMS,
  presets: PRESETS,
  // Ореол вокруг содержимого слоя без фона выходит за рамку на три σ дальнего размытия
  pad: (v, box) => (active(v) ? 3 * Math.max(BASE.blur * waveAt(v, box).k * v.blur, BASE.blurNear * waveAt(v, box).k) : 0),
  animated: active,
  neutral: (v) => !active(v) && !hidden(v),
  render(ctx, input, v) {
    if (hidden(v)) return ctx.pass(HIDDEN, { uInput: input })
    if (!active(v)) return input
    const r = ctx.rect, px = ctx.pxPerUnit
    const box = { width: (r[2] * input.width) / px, height: (r[3] * input.height) / px }
    const w = waveAt(v, box), k = w.k
    const s = Math.max(0, v.strength)
    const boxless = !ctx.solid
    const blurNear = Math.max(BASE.blurNear * k * v.blur, 1.2 / px), blurMax = Math.max(BASE.blur * k * v.blur, blurNear)
    // Размытые копии нужны только пока линза жива; у слоя без фона дальняя копия — ещё и ореол вокруг содержимого
    const blurred = v.blur > 0 && w.energy > 0
    const near = blurred ? ctx.blur(input, blurNear * px) : input
    const farImg = blurred || boxless ? ctx.blur(input, blurMax * px) : input
    const count = Math.round(v.sparks)
    let sparks: FxImage = input
    const pal = paletteOf(v)
    const flat = new Array(24).fill(0)
    pal.slice(0, 8).forEach((c, i) => flat.splice(i * 3, 3, ...c))
    const life = w.sparkLife * v.sparkLife
    const sparked = count > 0 && v.sparkBright > 0 && w.launched && w.fly < life
    if (sparked) {
      sparks = ctx.points(SPARK_VERTEX, SPARK_FRAGMENT, {
        uRect: r, uTarget: [input.width, input.height], uOrigin: [w.ox, w.oy], uPx: px, uFly: w.fly, uRadius: w.radius, uR0: w.r0,
        uK: k, uSpread: BASE.spread * v.sparkReach, uReach: v.sparkReach, uLife: life, uSize: BASE.sparkSize * k * v.sparkSize, uVary: v.sparkVary,
        uTime: w.time, uTilt: w.tilt, uSquash: w.squash, uBright: v.sparkBright, uHalo: v.sparkGlow, uTwinkle: v.sparkTwinkle,
        // К концу хода искры гаснут вместе с краем: после «Конца» кадр прежний, без обрыва
        uFade: 1 - smooth(0.9, 1, w.time / w.D),
        uColorMode: Math.round(v.sparkColor), uTint: v.sparkTint.slice(0, 3), uPal: flat, uPalN: Math.min(pal.length, 8),
      }, count, input)
    }
    return ctx.pass(FRAGMENT, {
      uInput: input, uNear: near, uFar: farImg, uSparks: sparks,
      uRect: r, uBox: [box.width, box.height], uOrigin: [w.ox, w.oy], uPx: px,
      uCorner: Math.min(v.corner, box.width / 2, box.height / 2),
      uTilt: w.tilt, uSquash: w.squash, uRadius: w.radius, uSwell: w.swell, uEnergy: w.energy, uPull: w.pull, uGlow: w.glow,
      uRim: w.rim, uClear: w.clear, uHairClear: w.hairClear, uTime: w.time, uK: k, uSeam: BASE.seam * k,
      uAmp: BASE.amplitude * k * s * v.lens, uLensW: BASE.lensWidth * k * v.lensWidth, uAberr: BASE.aberration * s * v.chroma,
      uBlurMax: blurMax, uBlurNear: blurNear, uBlurAhead: BASE.blurAhead * k, uBlurBehind: BASE.blurBehind * k,
      uLead: BASE.lead * k * v.bandWidth, uTail: BASE.tail * k * v.bandWidth, uBand: v.band,
      uRimW: Math.max(BASE.rimWidth * k * v.rimWidth, 2.5 / px), uRimSoft: BASE.rimSoftness * k, uHairW: BASE.hairWidth * k * v.hair,
      uPal: flat, uPalN: Math.min(pal.length, 8), uReveal: Math.round(v.reveal),
      uLaunched: w.launched, uBoxless: boxless, uBlurred: blurred, uSparked: sparked,
    })
  },
}
