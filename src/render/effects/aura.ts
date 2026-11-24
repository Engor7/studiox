/// Аура: от слоя идёт облако — дым, туман, энергия — и чёткие частицы. Источник — сами пиксели слоя: то, что сдвинулось с прошлого кадра
/// (буквы в анимации, предметы в видео, слой целиком), и, слабее, весь силуэт в покое. Картинка слоя каждого кадра в координатах кадра
/// лежит в кольце (ctx.ring), облако заново проходит последние кадры жизни: сносится потоком и вихрями, тает, доливается из кадров.
/// Поэтому кадр после прыжка совпадает с кадром при проигрывании (недостающие кадры догоняет FrameRenderer.warmUp), а правка на паузе
/// сразу видна на всём облаке. «Уносит слой»: то же излучение, плюс слой уходит (или собирается) рваным фронтом с горящим краем;
/// исчезающие точки вспыхивают облаком, доля кусков («Частицы») улетает частицами.
import { TRAIL_SLOTS } from '../../lib/trail'
import { HASH_GLSL } from './noiseGlsl'
import type { EffectDef, FxImage, FxValues } from './types'

/** Длинная сторона кадра в кольце, пиксели клетки атласа */
const TILE_SIDE = 384
/** Длинная сторона облака */
const CLOUD_SIDE = 640
/** Шагов облака не больше: на 60 fps жизнь облака до 2 с */
export const MAX_AURA_STEPS = 120
const GROUPS = 16
/** Период поля вихрей по времени: целые ячейки шума по модулю 256 */
const FIELD_PERIOD = 256
const MAX_CELLS = 250000

// Шум и ротор: поток без стоков, дым закручивается, а не собирается в точки
const NOISE = /* glsl */ `
float cell3(ivec3 c) { return hash01(pcg(uvec3(uvec2(c.xy), uint(c.z & ${FIELD_PERIOD - 1}) + uSeed * ${FIELD_PERIOD}u)).x); }
float vnoise3(vec3 x) {
  ivec3 i = ivec3(floor(x));
  vec3 f = fract(x), u = f * f * (3.0 - 2.0 * f);
  float a = mix(mix(cell3(i), cell3(i + ivec3(1, 0, 0)), u.x), mix(cell3(i + ivec3(0, 1, 0)), cell3(i + ivec3(1, 1, 0)), u.x), u.y);
  float b = mix(mix(cell3(i + ivec3(0, 0, 1)), cell3(i + ivec3(1, 0, 1)), u.x), mix(cell3(i + ivec3(0, 1, 1)), cell3(i + ivec3(1, 1, 1)), u.x), u.y);
  return mix(a, b, u.z);
}
float potential(vec2 p, float z) { return vnoise3(vec3(p, z)) + 0.5 * vnoise3(vec3(p * 2.03 + 17.0, z * 1.7 + 5.0)); }
vec2 curl(vec2 p, float z) {
  const float e = 0.08;
  return vec2(potential(p + vec2(0.0, e), z) - potential(p - vec2(0.0, e), z), potential(p - vec2(e, 0.0), z) - potential(p + vec2(e, 0.0), z)) / (2.0 * e);
}`

// Когда точка уходит из слоя: фронт по порядку, рваный плавным шумом (как край сгорающей бумаги), а не клетки вразнобой.
// Одна функция у частиц, дыр в слое и кадров кольца: точка не бывает и там, и там
const ORDER = /* glsl */ `
uniform vec2 uBox, uStep;
uniform int uOrder, uTake, uReverse;
uniform float uCt, uWs, uWd, uGrain;
float dcell(ivec2 c) { return hash01(pcg(uvec3(uvec2(c), uSeed ^ 0x51ed27u)).x); }
float dnoise(vec2 x) {
  ivec2 i = ivec2(floor(x));
  vec2 f = fract(x), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(dcell(i), dcell(i + ivec2(1, 0)), u.x), mix(dcell(i + ivec2(0, 1)), dcell(i + ivec2(1, 1)), u.x), u.y);
}
// f — доля рамки слоя
float departsAt(vec2 f) {
  vec2 q = f * uBox / uGrain;
  float n = 0.55 * dnoise(q) + 0.3 * dnoise(q * 2.13 + 7.3) + 0.15 * dnoise(q * 4.37 + 3.1);
  float d = uOrder == 1 ? f.x : uOrder == 2 ? 1.0 - f.x : uOrder == 3 ? f.y : uOrder == 4 ? 1.0 - f.y : length(f - 0.5) * 1.4142136;
  float v = uOrder == 0 ? clamp((n - 0.5) * 2.4 + 0.5, 0.0, 1.0) : (d + (n - 0.5) * 0.6 + 0.3) / 1.6;
  return uWs + v * uWd;
}
float departs(ivec2 cell) { return departsAt((vec2(cell) + 0.5) * uStep / uBox); }
// Пиксель ещё в слое: в точке слоя p (доли рамки)
bool kept(vec2 p) {
  if (uTake == 0) return true;
  float t = departsAt(p);
  return uReverse == 1 ? uCt > t : uCt < t;
}`

// Кадр в кольцо: картинка слоя в координатах кадра. При распаде — только клетки, ушедшие за этот кадр: облако от них, а не от полёта слоя
const TILE_WRITE = /* glsl */ `
${HASH_GLSL}
uniform uint uSeed;
${ORDER}
uniform sampler2D uInput;
uniform vec4 uRect, uIA;
uniform vec2 uIB, uWorld, uOrigin, uUnit, uTap;
uniform float uFrameDt;
vec4 at(vec2 world) {
  vec2 local = mat2(uIA.xy, uIA.zw) * world + uIB, uv = uOrigin + local * uUnit;
  return kept((uv - uRect.xy) / uRect.zw) ? texture(uInput, uv) : vec4(0.0);
}
void main() {
  vec2 w = vUv * uWorld;
  o = 0.25 * (at(w + vec2(-uTap.x, -uTap.y)) + at(w + vec2(uTap.x, -uTap.y)) + at(w + vec2(-uTap.x, uTap.y)) + at(w + uTap));
}`

// Откуда идёт: разница с прошлым кадром кольца и, слабее, силуэт в покое
const EMIT = /* glsl */ `
uniform sampler2D uAtlas;
uniform int uCols, uRows, uRingSize, uNowSlot, uAvail, uSince, uSource;
uniform vec2 uTexel;
uniform float uMotion, uStill;
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec4 tileAt(int i, vec2 u) {
  int s = ((uNowSlot - i) % uRingSize + uRingSize) % uRingSize;
  u = clamp(u, uTexel * 0.5, 1.0 - uTexel * 0.5);
  return texture(uAtlas, (vec2(float(s % uCols), float(s / uCols)) + u) / vec2(float(uCols), float(uRows)));
}
// Сравнение после размытия: мелкая разница сжатия (кадр догона из кэша перемотки — JPEG) не считается движением
vec4 blurred(int i, vec2 u) {
  vec2 d = uTexel * 1.5;
  return 0.2 * (tileAt(i, u) + tileAt(i, u + vec2(d.x, 0.0)) + tileAt(i, u - vec2(d.x, 0.0)) + tileAt(i, u + vec2(0.0, d.y)) + tileAt(i, u - vec2(0.0, d.y)));
}
// Вес рождения в шаге i назад, col — цвет пикселя (премультиплирован)
float emitAt(int i, vec2 u, out vec4 col) {
  vec4 a = tileAt(i, u);
  bool prev = i + 1 <= uSince && i + 1 <= uAvail;
  vec4 b = prev ? tileAt(i + 1, u) : a;
  vec4 sa = prev ? blurred(i, u) : a, sb = prev ? blurred(i + 1, u) : a;
  float moved = max(abs(sa.a - sb.a), abs(luma(sa.rgb) - luma(sb.rgb)) * 1.2 + length(sa.rgb - sb.rgb) * 0.3);
  col = a.a >= b.a ? a : b;
  float still = a.a;
  if (uSource == 2) still *= smoothstep(0.3, 0.9, luma(a.a > 1e-4 ? a.rgb / a.a : vec3(0.0)));
  else if (uSource == 1 || uSource == 3) {
    vec4 l = tileAt(i, u - vec2(uTexel.x, 0.0)), r = tileAt(i, u + vec2(uTexel.x, 0.0)), d = tileAt(i, u - vec2(0.0, uTexel.y)), t = tileAt(i, u + vec2(0.0, uTexel.y));
    vec2 g = uSource == 1 ? vec2(r.a - l.a, t.a - d.a) : vec2(luma(r.rgb) - luma(l.rgb), luma(t.rgb) - luma(d.rgb));
    still = smoothstep(0.04, 0.3, length(g));
  }
  // Порог выше шума сжатия видео: дымит то, что правда сдвинулось
  // Сдвинувшийся пиксель дымит за один кадр: в разы сильнее покоя, иначе след за быстрой буквой бледный
  return uMotion * smoothstep(0.06, 0.25, moved) * 2.5 + uStill * still;
}
vec2 outward(int i, vec2 u) {
  vec2 g = vec2(tileAt(i, u + vec2(uTexel.x * 2.0, 0.0)).a - tileAt(i, u - vec2(uTexel.x * 2.0, 0.0)).a, tileAt(i, u + vec2(0.0, uTexel.y * 2.0)).a - tileAt(i, u - vec2(0.0, uTexel.y * 2.0)).a);
  return length(g) > 1e-3 ? -normalize(g) : vec2(0.0);
}`

const VELOCITY = /* glsl */ `
${HASH_GLSL}
uniform uint uSeed;
${NOISE}
uniform vec2 uWorld, uFlow;
uniform float uTurb, uSwirl, uField;
void main() {
  vec2 p = vUv * uWorld;
  o = vec4(uFlow + curl(p / uSwirl, uField) * (uTurb * uSwirl * 2.5), 0.0, 1.0);
}`

// Шаг облака: снос по полю назад во времени, таяние, старение цвета, новое из кадра
const CLOUD = /* glsl */ `
${HASH_GLSL}
uniform uint uSeed;
${EMIT}
uniform sampler2D uCloud, uVel;
uniform vec2 uWorld;
uniform float uDt, uKeep, uEmit, uAge;
uniform int uStepBack, uColorMode;
uniform vec3 uColorA, uColorB;
float vn(vec2 x) {
  ivec2 i = ivec2(floor(x));
  vec2 f = fract(x), s = f * f * (3.0 - 2.0 * f);
  float a = hash01(pcg(uvec3(uvec2(i), uSeed)).x), b = hash01(pcg(uvec3(uvec2(i + ivec2(1, 0)), uSeed)).x);
  float c = hash01(pcg(uvec3(uvec2(i + ivec2(0, 1)), uSeed)).x), d = hash01(pcg(uvec3(uvec2(i + ivec2(1, 1)), uSeed)).x);
  return mix(mix(a, b, s.x), mix(c, d, s.x), s.y);
}
void main() {
  vec2 p = vUv * uWorld, v = texture(uVel, vUv).xy;
  vec4 c = texture(uCloud, (p - v * uDt) / uWorld) * uKeep;
  if (uColorMode == 2) c.rgb = mix(c.rgb, uColorB * c.a, uAge);
  else if (uColorMode == 4) c.rgb = mix(c.rgb, uColorA * c.a, uAge);
  vec4 col;
  float w = emitAt(uStepBack, vUv, col) * uEmit;
  vec3 own = col.a > 1e-4 ? clamp(col.rgb / col.a, 0.0, 1.0) : vec3(0.0);
  vec3 e = uColorMode == 0 || uColorMode == 4 ? own : uColorMode == 3 ? (vn(p / 60.0) > 0.5 ? uColorA : uColorB) : uColorA;
  o = c + vec4(e * w, w);
}`

const VERTEX = /* glsl */ `
${HASH_GLSL}
uniform uint uSeed;
${ORDER}
${EMIT}
${NOISE}
uniform sampler2D uInput;
uniform vec4 uRect, uHA[${TRAIL_SLOTS}], uHB[${TRAIL_SLOTS}], uIA;
uniform vec2 uOrigin, uUnit, uIB, uFlowDir, uPointRange, uWorld;
uniform float uFrac[${GROUPS}], uCycle[${GROUPS}], uLife[${GROUPS}];
uniform float uShare, uSlot, uScale, uPx, uSize, uGrow, uVariety, uFade, uSpread, uOutward, uInherit, uDrag, uFlow, uFps;
uniform float uTurb, uSwirl, uEvolve, uField, uJitter, uGain, uAlpha;
uniform vec3 uColorA, uColorB;
uniform int uColorMode, uShape, uCellCols;
out vec4 vColor;
out float vScale, vDiameter, vSpin, vStretch;
out vec2 vDir;
float damp(float a) { float k = uDrag * 4.0; return k > 1e-4 ? (1.0 - exp(-k * a)) / k : a; }
void hidden() { gl_PointSize = 1.0; vColor = vec4(0.0); gl_Position = vec4(2.0, 2.0, 0.0, 1.0); }
mat2 slotL(int k) { return mat2(uHA[k].xy, uHA[k].zw); }
void main() {
  uint id = uint(gl_VertexID);
  int g = int(id % ${GROUPS}u);
  float life = uLife[g], age;
  uvec3 h;
  vec2 start, out_ = vec2(0.0);
  vec4 px;
  int k;
  if (uTake == 1) {
    // Клетка слоя уходит в свой момент из того места, где слой был тогда
    ivec2 c = ivec2(int(id) % uCellCols, int(id) / uCellCols);
    vec2 r = (vec2(c) + 0.5) * uStep / uBox;
    float t = departs(c);
    // Частицами летит доля кусков («Частицы»), остальное уходит огнём и дымом облака
    if (hash01(pcg(uvec3(uvec2(c), uSeed ^ 0x2545f491u)).x) >= uShare) { hidden(); return; }
    age = uReverse == 1 ? t - uCt : uCt - t;
    if (age < 0.0 || age > life) { hidden(); return; }
    px = texture(uInput, uRect.xy + r * uRect.zw);
    // Собирающийся слой ещё не был там, где окажется: летит к нему нынешнему
    float past = uReverse == 1 ? 0.0 : age, f = clamp(past / uSlot, 0.0, ${TRAIL_SLOTS - 1}.0 - 0.001);
    k = int(f);
    vec2 local = (uRect.xy + r * uRect.zw - uOrigin) / uUnit;
    start = mix(slotL(k) * local + uHB[k].xy, slotL(k + 1) * local + uHB[k + 1].xy, f - float(k));
    h = pcg(uvec3(uvec2(c), uSeed ^ 0x9e3779b9u));
  } else {
    float u = uFrac[g] + hash01(pcg(uvec3(id, uSeed, 7919u)).x);
    age = fract(u) * life;
    int i = int(age * uFps);
    if (i > uAvail || i > uSince) { hidden(); return; }
    h = pcg(uvec3(id, uint(uCycle[g] + floor(u)), uSeed ^ 0x9e3779b9u));
    // Место рождения — в кадре, когда частица родилась: случайные точки, пока вес не примет одну
    bool found = false;
    uvec3 s = h;
    vec2 at = vec2(0.0);
    for (int j = 0; j < 12; j++) {
      s = pcg(s);
      at = vec2(s.xy) / 4294967296.0;
      if (min(1.0, emitAt(i, at, px)) > hash01(s.z)) { found = true; break; }
    }
    if (!found || px.a < 0.02) { hidden(); return; }
    start = at * uWorld;
    out_ = outward(i, at);
    k = min(int(age / uSlot), ${TRAIL_SLOTS - 2});
  }
  if (px.a < 0.02) { hidden(); return; }
  vec3 obj = clamp(px.rgb / px.a, 0.0, 1.0);
  vec2 vel = (uHB[k].xy - uHB[k + 1].xy) / uSlot;
  vec4 q = vec4(vec3(pcg(h + 1u)) / 4294967296.0, hash01(pcg(h + 3u).x));
  vec3 q2 = vec3(pcg(h + 2u)) / 4294967296.0;
  float angle = q.x * 6.2831853;
  vec2 random = vec2(cos(angle), sin(angle));
  vec2 dir = length(out_) > 0.5 ? mix(random, out_, uOutward) : random;
  dir = length(dir) > 1e-3 ? normalize(dir) : random;
  vec2 kick = vel * uInherit + dir * uSpread * uScale * (0.25 + 0.75 * q.y);
  vec2 flow = uFlowDir * uFlow * uScale * (0.6 + 0.8 * q.z);
  vec2 swirl = vec2(0.0), sv = vec2(0.0);
  float size = uSwirl * uScale, hs = age / 5.0;
  if (uTurb > 0.0) for (int j = 0; j < 5; j++) {
    float t = (float(j) + 0.5) * hs;
    sv = curl((start + kick * damp(t) + flow * t + swirl) / size, uField + (t - age) * uEvolve) * (uTurb * size * 2.5);
    swirl += sv * hs;
  }
  vec2 world = start + kick * damp(age) + flow * age + swirl;
  mat2 back = mat2(uIA.xy, uIA.zw);
  vec2 uv = uOrigin + (back * world + uIB) * uUnit;
  float x = age / life;
  // Уходящая клетка сначала ровно закрывает свою дыру в слое
  // Кусок слоя в полёте мельчает: пыль, а не блёстки
  float diameter = (uTake == 1 ? max(uStep.x, uStep.y) * (1.0 - 0.65 * x) : uSize * mix(1.0, 0.35 + 1.3 * q2.x, uVariety)) * uPx * (1.0 + uGrow * x);
  vec2 moving = back * (kick * exp(-uDrag * 4.0 * age) + flow + sv) * uPx;
  vStretch = uShape == 3 ? clamp(1.0 + length(moving) * 0.03 / max(diameter, 1e-3), 1.0, 8.0) : 1.0;
  vDir = length(moving) > 1e-4 ? normalize(moving) : vec2(1.0, 0.0);
  // Квадрат при повороте шире по диагонали
  float drawn = clamp(max(2.0, diameter * vStretch * (uShape == 0 ? 1.4142136 : 1.0) + 2.0), uPointRange.x, uPointRange.y);
  vScale = diameter / drawn;
  vDiameter = diameter;
  vSpin = uShape == 0 ? (q.x - 0.5) * 3.0 * x * uTurb : 0.0;
  gl_PointSize = drawn;
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
  vec3 c = uColorMode == 0 ? obj : uColorMode == 1 ? uColorA : uColorMode == 2 ? mix(uColorA, uColorB, x)
    : uColorMode == 3 ? mix(uColorA, uColorB, step(0.5, q2.y)) : mix(obj, uColorA, smoothstep(0.0, 0.7, x));
  // Разброс: поворот оттенка в YIQ и яркость
  float Y = dot(c, vec3(0.299, 0.587, 0.114)), I = dot(c, vec3(0.596, -0.274, -0.322)), Q = dot(c, vec3(0.211, -0.523, 0.312));
  float hue = (q2.z - 0.5) * uJitter * 3.14159265, ch = cos(hue), sh = sin(hue);
  vec2 iq = vec2(I * ch - Q * sh, I * sh + Q * ch);
  Y *= 1.0 + (q.w - 0.5) * uJitter;
  c = max(vec3(Y + 0.956 * iq.x + 0.621 * iq.y, Y - 0.272 * iq.x - 0.647 * iq.y, Y - 1.106 * iq.x + 1.703 * iq.y), 0.0) * uGain;
  float appear = uTake == 1 ? 1.0 : smoothstep(0.0, 0.06, x);
  float alpha = uAlpha * min(1.0, px.a * 1.5) * appear * pow(1.0 - x, (uTake == 1 ? 1.8 : 0.6) + uFade * 2.4);
  vColor = vec4(c * alpha, alpha);
}`

const FRAGMENT = /* glsl */ `
in vec4 vColor;
in float vScale, vDiameter, vSpin, vStretch;
in vec2 vDir;
uniform int uShape;
out vec4 o;
void main() {
  // Строки цели сверху вниз, а gl_PointCoord — снизу вверх
  vec2 p = (gl_PointCoord - 0.5) * 2.0 * vec2(1.0, -1.0);
  if (vDiameter < 2.0) {
    // Мелкая частица сохраняет площадь: иначе гаснет от дробного положения сетки
    float area = uShape == 0 ? 1.0 : 0.78539816;
    o = vColor * 4.0 * vScale * vScale * area * max(0.0, 1.0 - abs(p.x)) * max(0.0, 1.0 - abs(p.y));
    return;
  }
  p /= vScale;
  if (vStretch > 1.0) p = vec2(dot(p, vDir) / vStretch, dot(p, vec2(-vDir.y, vDir.x)));
  float cover;
  if (uShape == 0) {
    // Пиксель: чёткий квадрат, в полёте поворачивается
    float cs = cos(vSpin), sn = sin(vSpin);
    vec2 s = abs(mat2(cs, -sn, sn, cs) * p);
    float d = max(s.x, s.y);
    cover = 1.0 - smoothstep(1.0 - max(fwidth(d), 1e-4), 1.0, d);
  } else if (uShape == 2) {
    // Сгусток: плотное ядро и ореол
    float d2 = dot(p, p);
    cover = (exp(-d2 * 10.0) + 0.4 * exp(-d2 * 2.5)) * max(0.0, 1.0 - d2) * 1.6;
  } else {
    float d = length(p);
    cover = 1.0 - smoothstep(1.0 - max(fwidth(d), 1e-4), 1.0, d);
  }
  o = vColor * cover;
}`

const COMPOSE = /* glsl */ `
${HASH_GLSL}
uniform uint uSeed;
${ORDER}
uniform sampler2D uInput, uCloud, uHalo, uParts, uPartHalo;
uniform vec4 uRect, uFA;
uniform vec2 uFB, uWorld, uOrigin, uUnit;
uniform float uDensity, uGlow, uLayer, uEdge, uPartGlow;
uniform int uBehind, uColorMode;
uniform vec3 uColorA;
vec4 tone(vec4 s, float density) {
  // Плотность копится экспонентой и не выбеливает. Свет складывается
  float A = 1.0 - exp(-s.a * density);
  vec3 C = s.a > 1e-6 ? min(s.rgb / s.a, vec3(1.0)) * A : vec3(0.0), L = 1.0 - exp(-s.rgb * density);
  return mix(vec4(C, A), vec4(L, max(L.r, max(L.g, L.b))), uGlow);
}
void main() {
  vec4 base = texelFetch(uInput, ivec2(gl_FragCoord.xy), 0) * uLayer;
  vec2 lp = (vUv - uRect.xy) / uRect.zw;
  if (!kept(lp)) base = vec4(0.0);
  else if (uTake == 1 && uEdge > 0.0) {
    // Край, который вот-вот уйдёт (или только что собрался), горит цветом эффекта
    float heat = 1.0 - clamp(abs(departsAt(lp) - uCt) / uEdge, 0.0, 1.0);
    heat *= heat;
    vec3 hot = uColorMode == 0 ? min(base.rgb * 1.6 + 0.25 * base.a, vec3(base.a)) : uColorA * base.a;
    base.rgb = mix(base.rgb, hot, heat * 0.9);
  }
  vec2 world = mat2(uFA.xy, uFA.zw) * ((vUv - uOrigin) / uUnit) + uFB, cu = world / uWorld;
  vec4 cloud = vec4(0.0);
  if (all(greaterThanEqual(cu, vec2(0.0))) && all(lessThanEqual(cu, vec2(1.0))))
    cloud = tone(texture(uCloud, cu) + texture(uHalo, cu) * (uGlow * 0.7), uDensity);
  vec4 parts = tone(texture(uParts, vUv) + texture(uPartHalo, vUv) * uPartGlow, 4.0);
  vec4 fx = parts + cloud * (1.0 - parts.a);
  // За слоем — и облако, и частицы: рождённые на силуэте не сыплются точками по самим буквам
  o = uBehind == 1 ? base + fx * (1.0 - base.a) : fx + base * (1.0 - fx.a);
}`

const flight = { group: 'Полёт', closed: true }
const look = { group: 'Вид', closed: true }
const from = { group: 'Откуда', closed: true }
const opts = (list: string[]) => list.map((label, value) => ({ value, label }))
const takes = (v: FxValues) => v.mode >= 0.5
const idle = (v: FxValues) => !takes(v) && v.amount <= 0 && v.count < 1 && v.layer >= 1
const ALPHA = [1, 1, 0.6, 1]

/** Окно распада в секундах клипа: начало, длина, собирается ли слой (время частиц обратное). */
function windowOf(v: FxValues): [number, number, boolean] {
  const cd = v.cd ?? 0, d = Math.max(0.05, Math.min(v.duration, cd || v.duration))
  const when = Math.round(v.when)
  return when === 1 ? [0, d, true] : when === 2 ? [0, Math.max(0.05, cd), false] : [Math.max(0, cd - d), d, false]
}

/** «Слой → мир» из «мир → слой»: облако лежит в кадре, а выход эффекта — в цели слоя */
function forward(ia: number[], ib: number[]) {
  const [a, b, c, d] = ia, det = a * d - b * c || 1e-12
  const fa = [d / det, -b / det, -c / det, a / det]
  return { fa, fb: [-(fa[0] * ib[0] + fa[2] * ib[1]), -(fa[1] * ib[0] + fa[3] * ib[1])] }
}

export const aura: EffectDef = {
  type: 'aura', name: 'Аура', category: 'Частицы', clipTime: true,
  trail: (v) => v.life,
  params: [
    { key: 'mode', label: 'Что делает', type: 'select', def: 0, options: opts(['Излучает', 'Уносит слой']) },
    { key: 'when', label: 'Когда', type: 'select', def: 0, options: opts(['Распадается в конце', 'Собирается в начале', 'Весь клип']), when: takes },
    { key: 'duration', label: 'Длительность', type: 'number', min: 0.05, max: 20, step: 0.05, digits: 2, unit: 'с', def: 1.5, when: (v) => takes(v) && v.when !== 2 },
    { key: 'order', label: 'Порядок', type: 'select', def: 1, options: opts(['Случайно', 'Слева', 'Справа', 'Сверху', 'Снизу', 'Из центра']), when: takes },
    { key: 'amount', label: 'Облако', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.8 },
    { key: 'count', label: 'Частицы', type: 'number', min: 0, max: 60000, step: 10, digits: 0, def: 0 },
    { key: 'size', label: 'Размер частиц', type: 'number', min: 0.5, max: 100, step: 0.5, digits: 1, def: 3 },
    { key: 'shape', label: 'Вид частиц', type: 'select', def: 1, options: opts(['Пиксели', 'Точки', 'Сгустки', 'Искры']) },
    { key: 'life', label: 'Жизнь', type: 'number', min: 0.1, max: 4, step: 0.05, digits: 2, unit: 'с', def: 1.5 },
    { key: 'colorMode', label: 'Цвет', type: 'select', def: 0, options: opts(['Как у объекта', 'Свой', 'Градиент', 'Два вперемешку', 'От объекта к цвету']) },
    { key: 'color', label: 'Первый цвет', type: 'color', def: [0.35, 0.8, 1, 1], when: (v) => v.colorMode >= 1 },
    { key: 'color2', label: 'Второй цвет', type: 'color', def: [0.7, 0.3, 1, 1], when: (v) => v.colorMode === 2 || v.colorMode === 3 },
    { key: 'glow', label: 'Свечение', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.4 },
    { key: 'motion', label: 'От движения', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1, ...from },
    { key: 'still', label: 'В покое', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.25, ...from },
    { key: 'source', label: 'В покое — откуда', type: 'select', def: 0, options: opts(['Весь слой', 'Края', 'Светлое', 'Контуры']), ...from },
    { key: 'behind', label: 'Облако за слоем', type: 'toggle', def: 1, ...from },
    { key: 'layer', label: 'Слой', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1, ...from },
    { key: 'flow', label: 'Поток', type: 'number', min: 0, max: 1500, step: 1, digits: 0, def: 60, ...flight },
    { key: 'angle', label: 'Направление', type: 'angle', step: 1, digits: 0, def: -90, ...flight },
    { key: 'turb', label: 'Завихрения', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.6, ...flight },
    { key: 'swirl', label: 'Размер вихрей', type: 'number', min: 10, max: 1000, step: 1, digits: 0, def: 90, ...flight },
    { key: 'evolve', label: 'Изменчивость', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 0.5, ...flight },
    { key: 'spread', label: 'Разлёт частиц', type: 'number', min: 0, max: 1500, step: 1, digits: 0, def: 80, ...flight },
    { key: 'outward', label: 'От краёв', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5, ...flight },
    { key: 'inherit', label: 'Инерция', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0.2, ...flight },
    { key: 'drag', label: 'Торможение', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5, ...flight },
    { key: 'soft', label: 'Мягкость облака', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.3, ...look },
    { key: 'grow', label: 'Частицы растут', type: 'number', min: 0, max: 6, step: 0.05, digits: 2, unit: '×', def: 0, ...look },
    { key: 'variety', label: 'Разный размер', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.6, ...look },
    { key: 'fade', label: 'Тают', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.4, ...look },
    { key: 'jitter', label: 'Разброс цвета', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.1, ...look },
    { key: 'gain', label: 'Яркость', type: 'percent', min: 0, max: 3, step: 0.005, digits: 0, def: 1, ...look },
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...look },
  ],
  // Видео и фото непрозрачны: облако за ними не видно, и в покое весь кадр не дымит
  defaults: (t): Record<string, number> => (t.solid ? { still: 0, source: 3, behind: 0 } : {}),
  presets: [
    { label: 'Аура', values: {} },
    { label: 'Дым', values: { amount: 1, count: 0, colorMode: 1, color: [0.86, 0.88, 0.92, 1], glow: 0, flow: 90, turb: 0.7, swirl: 120, soft: 0.5, still: 0.3 } },
    { label: 'Энергия', values: { amount: 0.9, count: 1500, shape: 2, size: 4, colorMode: 2, color: [0.3, 0.85, 1, 1], color2: [0.6, 0.2, 1, 1], glow: 1, flow: 30, turb: 0.9, swirl: 60, gain: 1.4, spread: 160, outward: 0.9 } },
    { label: 'Пыль', values: { amount: 0.25, count: 20000, shape: 1, size: 2.5, glow: 0.2, flow: 30, spread: 140, drag: 0.7, turb: 0.4, life: 2 } },
    { label: 'Пламя', values: { amount: 1, count: 250, shape: 3, size: 2.5, colorMode: 2, color: [1, 0.85, 0.35, 1], color2: [1, 0.15, 0.05, 1], glow: 1, flow: 260, turb: 0.8, swirl: 50, life: 0.8, still: 0.6, source: 1, gain: 1.3 } },
    { label: 'Призрак', values: { amount: 0.7, count: 0, colorMode: 4, color: [0.7, 0.9, 1, 1], glow: 0.5, flow: 15, turb: 0.4, swirl: 220, life: 2.5, still: 0.15, soft: 0.6 } },
    { label: 'Искры', values: { amount: 0.15, count: 4000, shape: 3, size: 2.5, colorMode: 3, color: [1, 0.8, 0.3, 1], color2: [1, 1, 1, 1], glow: 1, flow: 0, spread: 420, outward: 0.8, drag: 0.6, turb: 0.25, life: 0.8, gain: 1.6 } },
    { label: 'Распад в пыль', values: { mode: 1, count: 60000, still: 0, when: 0, duration: 1.5, order: 1, shape: 0, size: 4, amount: 0.5, life: 1.6, flow: 60, spread: 120, outward: 0.3, turb: 0.6, glow: 0.2 } },
    { label: 'Собирается', values: { mode: 1, count: 60000, still: 0, when: 1, duration: 1.2, order: 0, shape: 0, size: 4, amount: 0.3, life: 1.2, flow: 0, spread: 260, outward: 0, turb: 0.5, glow: 0.3 } },
    { label: 'Пепел', values: { mode: 1, count: 60000, still: 0, when: 0, duration: 2, order: 2, shape: 0, size: 5, amount: 0.6, colorMode: 4, color: [0.45, 0.43, 0.42, 1], life: 2.2, flow: 90, angle: -100, spread: 60, turb: 0.7, glow: 0, jitter: 0.25, fade: 0.2 } },
  ],
  neutral: idle,
  animated: (v) => !idle(v),
  // Весь кадр: облако идёт от букв в анимации и предметов в видео, которые улетают дальше любой прикидки по полёту слоя
  pad: (v) => Math.min(8000, Math.max(0, (v.cover as number) ?? 0)),
  render(ctx, input, v) {
    if (idle(v)) return input
    const W = input.width, H = input.height, R = ctx.rect, fps = (v.fps as number) || 30
    // Слой: его единицы, начало — центр цели. Папка и корректирующий: пиксели проекта, начало — угол кадра
    const px = ctx.layer ? ctx.pxPerUnit : ctx.pixelRatio
    const unit = [px / W, px / H], origin = ctx.layer ? [0.5, 0.5] : [R[0], R[1]]
    const box = [R[2] * W / px, R[3] * H / px]
    const take = takes(v), life = Math.max(0.1, v.life)
    const pw = (v.pw as number) || box[0], ph = (v.ph as number) || box[1], world = [pw, ph]
    const motion = ctx.layer && v.ha?.length ? v : { ha: Array(TRAIL_SLOTS).fill([1, 0, 0, 1]).flat(), hb: Array(TRAIL_SLOTS).fill([0, 0, 0, 0]).flat(), ia: [1, 0, 0, 1], ib: [0, 0], scale: 1, slot: life / (TRAIL_SLOTS - 1) }
    const ia = motion.ia as number[], ib = motion.ib as number[], scale = ctx.layer ? motion.scale as number : 1
    // Клетки распада
    let cs = Math.max(0.5, v.size, Math.sqrt(box[0] * box[1] / MAX_CELLS))
    let cols = Math.max(1, Math.ceil(box[0] / cs)), rows = Math.max(1, Math.ceil(box[1] / cs))
    while (cols * rows > MAX_CELLS) {
      cs *= 1.01
      cols = Math.max(1, Math.ceil(box[0] / cs))
      rows = Math.max(1, Math.ceil(box[1] / cs))
    }
    const [ws, wd, reverse] = windowOf(v)
    const seed = Math.floor(v.seed) >>> 0
    // Пятна рваного края: восьмая часть длинной стороны слоя
    const order = { uBox: box, uStep: [box[0] / cols, box[1] / rows], uOrder: Math.round(v.order), uCt: v.ct ?? 0, uWs: ws, uWd: wd, uTake: take ? 1 : 0, uReverse: reverse ? 1 : 0, uSeed: seed, uGrain: Math.max(box[0], box[1]) / 8 }
    // Кадр в кольцо
    const steps = Math.min(MAX_AURA_STEPS, Math.ceil(life * fps))
    const k = Math.min(1, TILE_SIDE / Math.max(pw, ph)), tw = Math.max(8, Math.round(pw * k)), th = Math.max(8, Math.round(ph * k))
    const ring = ctx.ring(steps + 2, tw, th, `${v.stamp}|${take ? `${Math.round(v.order)}|${ws}|${wd}|${reverse}|${cols}x${rows}|${seed}` : ''}`)
    const tap = Math.hypot(ia[0], ia[1]) > 0 ? 0.25 * pw / tw : 0
    ring.write(ctx.frame, TILE_WRITE, { ...order, uInput: input, uRect: R, uIA: ia, uIB: ib, uWorld: world, uOrigin: origin, uUnit: unit, uTap: [tap, tap * (ph / th) / (pw / tw)], uFrameDt: 1 / fps })
    if (ctx.warming) return input
    // Сколько прошлых кадров есть подряд; до появления слоя — пусто, а не нехватка
    const since = Math.max(0, ctx.frame - ((v.first as number) ?? ctx.frame))
    // Спросить про каждый нужный кадр: недостающие догонит FrameRenderer.warmUp все разом, а не по одному за проход
    let avail = 0, gap = false
    for (let i = 1; i <= Math.min(steps, since); i++) {
      const ok = ring.has(ctx.frame - i)
      if (!ok) gap = true
      else if (!gap) avail = i
    }
    const emit = {
      uAtlas: ring.atlas, uCols: ring.cols, uRows: ring.rows, uRingSize: ring.size, uNowSlot: ring.slot(ctx.frame), uAvail: avail, uSince: since,
      uTexel: [1 / tw, 1 / th], uMotion: v.motion, uStill: v.still, uSource: Math.round(v.source),
    }
    const a = v.angle * Math.PI / 180, flowDir = [Math.cos(a), Math.sin(a)]
    const colors = { uColorA: v.color.slice(0, 3), uColorB: v.color2.slice(0, 3), uColorMode: Math.round(v.colorMode) }
    const empty = (w: number, h: number) => ctx.passTo('void main() { o = vec4(0.0); }', {}, w, h)
    // Облако: заново по последним кадрам жизни, от старого к нынешнему
    const kc = Math.min(1, CLOUD_SIDE / Math.max(pw, ph)), cw = Math.max(8, Math.round(pw * kc)), ch = Math.max(8, Math.round(ph * kc))
    let cloud: FxImage = empty(cw, ch)
    if (v.amount > 0) {
      const dt = 1 / fps, keep = Math.exp(-3 * dt / life), vw = Math.max(4, Math.round(cw / 4)), vh = Math.max(4, Math.round(ch / 4))
      for (let i = Math.min(avail, steps); i >= 0; i--) {
        const t = (ctx.frame - i) / fps
        const vel = ctx.passTo(VELOCITY, { uSeed: seed, uWorld: world, uFlow: flowDir.map((d) => d * v.flow * scale), uTurb: v.turb, uSwirl: Math.max(1, v.swirl * scale), uField: (t * v.evolve) % FIELD_PERIOD }, vw, vh)
        const next = ctx.passTo(CLOUD, { ...emit, uSeed: seed, uCloud: cloud, uVel: vel, uWorld: world, uDt: dt, uKeep: keep, uEmit: 0.06 * v.amount, uAge: 1 - Math.exp(-2 * dt / life), uStepBack: i, ...colors }, cw, ch)
        ctx.release(vel)
        ctx.release(cloud)
        cloud = next
      }
    }
    const sigma = v.soft * 6 * cw / pw
    const smooth = sigma > 0.3 ? ctx.blur(cloud, sigma, true) : cloud
    const halo = v.glow > 0 ? ctx.blur(cloud, Math.max(1, 14 * cw / pw), true) : smooth
    // Частицы
    const wanted = Math.min(60000, Math.max(0, Math.round(v.count)))
    const count = take ? (wanted > 0 ? cols * rows : 0) : wanted
    const groups = Array.from({ length: GROUPS }, (_, g) => life * (1 - 0.45 * g / (GROUPS - 1)))
    const phase = groups.map((L) => ctx.time / L)
    const shape = Math.round(v.shape)
    const parts = count > 0 ? ctx.points(VERTEX, FRAGMENT, {
      ...order, ...emit, ...colors, uShare: take ? (wanted >= 60000 ? 1 : wanted / (cols * rows)) : 1, uInput: input, uRect: R, uOrigin: origin, uUnit: unit, uCellCols: cols, uWorld: world,
      uHA: motion.ha as number[], uHB: motion.hb as number[], uIA: ia, uIB: ib, uSlot: motion.slot as number, uScale: scale, uFps: fps,
      uFrac: phase.map((p) => p - Math.floor(p)), uCycle: phase.map((p) => Math.floor(p) % 16777216), uLife: groups,
      uPx: px, uSize: v.size, uGrow: v.grow, uVariety: v.variety, uFade: v.fade,
      uSpread: v.spread, uOutward: v.outward, uInherit: v.inherit, uDrag: v.drag, uFlow: v.flow, uFlowDir: flowDir,
      uTurb: v.turb, uSwirl: Math.max(1, v.swirl), uEvolve: v.evolve, uField: (ctx.time * v.evolve) % FIELD_PERIOD, uJitter: v.jitter, uGain: v.gain,
      uAlpha: ALPHA[shape] ?? 1, uShape: shape,
    }, count, input) : empty(W, H)
    const partHalo = v.glow > 0 && count > 0 && !take ? ctx.blur(parts, Math.max(1.5, Math.max(v.size, 3) * px * 1.5), true) : parts
    const { fa, fb } = forward(ia, ib)
    return ctx.pass(COMPOSE, {
      ...order, uInput: input, uCloud: smooth, uHalo: halo, uParts: parts, uPartHalo: partHalo, uRect: R,
      uFA: fa, uFB: fb, uWorld: world, uOrigin: origin, uUnit: unit,
      uDensity: 1.6, uGlow: v.glow, uLayer: v.layer, uBehind: v.behind >= 0.5 ? 1 : 0,
      uEdge: wd * 0.1, uPartGlow: take ? 0 : v.glow * 0.8, uColorMode: colors.uColorMode, uColorA: colors.uColorA,
    })
  },
}
