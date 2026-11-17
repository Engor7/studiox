/// «Свет из окна»: на слой ложится свет сквозь окно, арку, жалюзи, листву, ветки, пальму или блики воды; остальное в мягкой тени.
/// Маска света рисуется отдельной картинкой в координатах окна (центр, поворот, скос лучей), размывается двумя радиусами — дальше от окна мягче —
/// и только потом кладётся: тень умножением на холодный цвет, свет экраном тёплого. Широкое размытие той же маски — отражённый свет комнаты у пятен.
import { foldPhase } from './bgCommon'
import { HASH_GLSL, hash01, pcg } from './noiseGlsl'
import type { EffectDef, FxValues } from './types'

/** Период шума движения в ячейках: фаза ветра и облаков сворачивается по нему, float шейдера не теряет точность. */
const PERIOD = 32
/** Период петли бликов воды в оборотах фазы: скорости точек — целые кратные, петля без шва. */
const WATER_LOOP = 6

const COMMON = /* glsl */ `
${HASH_GLSL}
uniform vec4 uRect;
uniform vec2 uBox, uCenter, uRot;
uniform float uScale, uSkew;
uniform uint uSeed;
const int P = ${PERIOD};
vec2 layerPoint() {
  vec2 q = (vUv - uRect.xy) / uRect.zw;
  return vec2(q.x - 0.5, 0.5 - q.y) * uBox;
}
// Координаты окна: центр, поворот, скос вдоль лучей. Окно занимает примерно круг ручки радиусом 1.
vec2 windowUv(vec2 p) {
  vec2 d = p - uCenter;
  vec2 r = vec2(uRot.x * d.x - uRot.y * d.y, uRot.y * d.x + uRot.x * d.y);
  r.x += uSkew * r.y;
  return r / uScale;
}
float rnd(ivec2 c, uint salt) {
  return hash01(pcg(uvec3(uint(c.x), uint(c.y), uSeed * 747796405u + salt)).x);
}
// Плавный шум 0..1; period > 0 — повторяется по X, чтобы сдвиг по свёрнутой фазе шёл без шва.
float vnoiseP(vec2 x, uint salt, int period) {
  ivec2 i = ivec2(floor(x));
  vec2 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  int i0 = period > 0 ? (i.x % period + period) % period : i.x;
  int i1 = period > 0 ? (i0 + 1) % period : i.x + 1;
  return mix(mix(rnd(ivec2(i0, i.y), salt), rnd(ivec2(i1, i.y), salt), f.x),
             mix(rnd(ivec2(i0, i.y + 1), salt), rnd(ivec2(i1, i.y + 1), salt), f.x), f.y);
}
float vnoise(vec2 x, uint salt) { return vnoiseP(x, salt, 0); }
float fbm(vec2 x, uint salt) {
  float s = 0.0, a = 0.5;
  for (int k = 0; k < 4; k++) { s += a * vnoise(x, salt + uint(k) * 97u); x = x * 2.0 + 17.0; a *= 0.5; }
  return s / 0.9375;
}`

const MASK = /* glsl */ `
${COMMON}
uniform int uPattern;
uniform vec2 uHalf;
uniform float uCols, uRows, uBar, uSlats, uOpen, uAa;
uniform float uDensity, uLeaf, uStretch, uWind, uFlutter, uShimmer;
uniform float uGust, uFlick, uShim, uTurn;

float fill(float d) { return smoothstep(-uAa, uAa, d); }
// Линия полуширины hw на расстоянии d: тоньше пикселя — бледнее, без ряби.
float band(float d, float hw) {
  float h = max(hw, uAa);
  return (1.0 - smoothstep(h - uAa, h + uAa, d)) * min(1.0, hw / h);
}
vec4 rnd4(int i, uint salt) {
  uvec3 h = pcg(uvec3(uint(i + 4096), uSeed, salt));
  uvec3 g = pcg(h);
  return vec4(hash01(h.x), hash01(h.y), hash01(h.z), hash01(g.x));
}

// Окно из стёкол cols × rows с переплётом; у арки верх — полукруг с веером.
float panes(vec2 u, bool arch) {
  vec2 hs = uHalf;
  float hb = uBar * 0.5;
  float top = arch ? max(hs.y - hs.x, -hs.y * 0.5) : hs.y;
  float d = min(hs.x - abs(u.x), u.y + hs.y);
  vec2 a = u - vec2(0.0, top);
  bool dome = arch && u.y > top;
  d = min(d, dome ? hs.x - length(a) : top - u.y);
  float cw = 2.0 * hs.x / uCols;
  float fx = fract((u.x + hs.x) / cw);
  float dx = min(fx, 1.0 - fx) * cw - hb;
  float rh = (top + hs.y) / uRows;
  float fy = fract((u.y + hs.y) / rh);
  float dy = min(fy, 1.0 - fy) * rh - hb;
  if (dome) {
    // Веер: спицы от середины перекладины и полукольцо вокруг малого стекла
    float r = length(a);
    float ang = r > 1e-6 ? atan(a.y, a.x) : 0.0;
    float sector = 3.14159265 / uCols;
    float fk = fract(ang / sector);
    float inner = hs.x * 0.42;
    float ring = abs(r - inner) - hb;
    dx = r < inner ? ring : min(r * sin(min(fk, 1.0 - fk) * sector) - hb, ring);
    dy = u.y - top - hb;
  }
  return fill(min(d, min(dx, dy)));
}

// Жалюзи: прямоугольник окна, свет в щелях между ламелями, две тонкие тени шнуров поперёк.
float blinds(vec2 u) {
  vec2 hs = uHalf;
  float d = min(hs.x - abs(u.x), hs.y - abs(u.y));
  float sh = 2.0 * hs.y / uSlats;
  float f = fract((hs.y - u.y) / sh);
  float slit = (uOpen * 0.5 - abs(f - uOpen * 0.5)) * sh;
  float cord = band(min(abs(u.x - hs.x * 0.42), abs(u.x + hs.x * 0.42)), 0.005);
  return fill(min(d, slit)) * (1.0 - 0.8 * cord);
}

// Ветер: крона качается целиком, порывы бегут по ней — поле смещения едет по свёрнутой фазе.
vec2 windWarp(vec2 u) {
  vec2 x = u * 0.6;
  vec2 g = vec2(vnoiseP(x + vec2(uGust, 0.0), 11u, P), vnoiseP(x + vec2(uGust, 9.0), 12u, P)) - 0.5;
  return u + uWind * 0.12 * g;
}

// Листва: каждый просвет кроны даёт на стене эллипс — изображение солнца, поэтому пятна разного размера, но одной формы.
// Пятна сидят в ячейках, крупный шум кроны решает, где их гуще; в редких местах крона расступается светлыми полянами.
// Трепет качает и мерцает каждым пятном отдельно, ветер ведёт всю крону.
float leaves(vec2 u) {
  float cell = 0.26 * uLeaf;
  vec2 x = u / cell;
  float crown = fbm(u * 1.2 / uLeaf, 21u) + (0.5 - uDensity) * 0.4;
  float shake = uFlutter * clamp(uWind * 2.0, 0.0, 1.0);
  ivec2 i = ivec2(floor(x));
  // Неровный край пятен: общий для соседних ячеек сдвиг, поэтому пятна не рвутся на границах
  vec2 f = fract(x) + (vec2(vnoise(x * 2.3, 26u), vnoise(x * 2.3 + 7.1, 27u)) - 0.5) * 0.3;
  float aa = uAa / cell;
  float L = 0.0;
  for (int yy = -1; yy <= 1; yy++) for (int xx = -1; xx <= 1; xx++) {
    ivec2 c = i + ivec2(xx, yy);
    uvec3 h = pcg(uvec3(uint(c.x), uint(c.y), uSeed * 747796405u + 23u));
    uvec3 g = pcg(h);
    vec4 r = vec4(hash01(h.x), hash01(h.y), hash01(h.z), hash01(g.x));
    vec2 cc = vec2(c) + 0.5;
    float keep = smoothstep(0.3, 0.65, fbm(cc * cell * 1.2 / uLeaf, 21u) + (0.5 - uDensity) * 0.4);
    if (r.x >= keep) continue;
    vec2 jig = vec2(vnoiseP(vec2(uFlick + r.y * 32.0, float(c.x)), 33u, P), vnoiseP(vec2(uFlick + r.z * 32.0, float(c.y)), 34u, P)) - 0.5;
    vec2 o = 0.25 + 0.5 * r.yz + jig * 0.3 * shake;
    float rad = mix(0.2, 0.55, r.w * r.w);
    float spot = 1.0 - smoothstep(rad - aa, rad + aa, length(vec2(float(xx), float(yy)) + o - f));
    float twinkle = 1.0 - shake * 0.6 * vnoiseP(vec2(uFlick * 1.7 + hash01(g.y) * 32.0, float(c.x - c.y)), 35u, P);
    L = max(L, spot * twinkle);
  }
  return max(L, smoothstep(0.7, 0.82, crown));
}

// Тени листвы поверх другого света: доля тени растёт с густотой.
float canopy(vec2 u) {
  float n = fbm(u * 3.6 / uLeaf + 3.7, 24u) * 0.65 + vnoise(u * 10.0 / uLeaf, 25u) * 0.35;
  float th = mix(0.62, 0.42, uDensity);
  return smoothstep(th - 0.05, th + 0.05, n);
}

// Лист-эллипс длиной len от точки крепления o в направлении dir.
float leafAt(vec2 u, vec2 o, vec2 dir, float len) {
  vec2 v = u - o;
  vec2 e = vec2(dot(v, dir) - len, dot(v, vec2(-dir.y, dir.x)));
  float wd = len * 0.42;
  float r = length(e / vec2(len, wd));
  return 1.0 - smoothstep(1.0 - uAa / wd, 1.0 + uAa / wd, r);
}

// Ветки: пять изогнутых веток из-за края, сужаются к концу, от них прутики под ±40°; густые — с листьями на прутиках.
float branches(vec2 u) {
  float shade = 0.0;
  float leafy = smoothstep(0.45, 0.9, uDensity);
  for (int i = 0; i < 5; i++) {
    vec4 r = rnd4(i, 71u), s = rnd4(i, 72u);
    float a0 = mix(-1.6, 1.6, (float(i) + 0.2 + 0.6 * r.x) / 5.0);
    float b = (r.y - 0.5) * 0.8;
    float c = mix(1.3, 3.0, r.z);
    float ph = r.w * 6.2831853;
    float x0 = -2.8 + s.x * 0.5, x1 = mix(0.3, 2.6, s.y);
    float span = x1 - x0;
    float sway = uWind * 0.1 * (vnoiseP(vec2(uGust * 1.5, float(i) * 7.3), 73u, P) - 0.5) * 2.0;
    float t = clamp((u.x - x0) / span, 0.0, 1.0);
    float y = a0 + b * u.x + 0.15 * sin(u.x * c + ph) + sway * t * t;
    float dy = b + 0.15 * c * cos(u.x * c + ph) + sway * 2.0 * t / span;
    float d = abs(u.y - y) / sqrt(1.0 + dy * dy);
    float inside = smoothstep(x0 - 0.01, x0 + 0.02, u.x) * (1.0 - smoothstep(x1 - 0.1, x1, u.x));
    shade = max(shade, band(d, 0.024 * uLeaf * mix(1.6, 0.45, t)) * inside);
    float sp = 0.16 * uLeaf;
    int j0 = int(floor((u.x - x0) / sp));
    for (int k = -1; k <= 1; k++) {
      int j = j0 + k;
      vec4 q = rnd4(j * 7 + i * 131, 74u);
      float xj = x0 + (float(j) + 0.5 + (q.x - 0.5) * 0.5) * sp;
      if (xj < x0 + 0.15 || xj > x1 - 0.05) continue;
      float tj = (xj - x0) / span;
      float yj = a0 + b * xj + 0.15 * sin(xj * c + ph) + sway * tj * tj;
      float sj = b + 0.15 * c * cos(xj * c + ph) + sway * 2.0 * tj / span;
      float side = q.y < 0.5 ? -1.0 : 1.0;
      float ang = atan(sj) + side * 0.7;
      vec2 dir = vec2(cos(ang), sin(ang)), nrm = vec2(-dir.y, dir.x);
      float len = mix(0.2, 0.55, q.z) * uLeaf * (1.0 - 0.45 * tj);
      vec2 v = u - vec2(xj, yj);
      float along = dot(v, dir);
      // Прутик чуть загибается к свету и сужается к концу
      float bend = side * 0.3 * along * along / len;
      float across = dot(v, nrm) - bend;
      float wj = 0.024 * uLeaf * mix(1.6, 0.45, tj) * 0.75;
      float tw = wj * (1.0 - 0.8 * clamp(along / len, 0.0, 1.0));
      shade = max(shade, band(abs(across), tw) * step(0.0, along) * (1.0 - smoothstep(len - 0.02, len, along)));
      if (leafy > 0.0) {
        vec2 tip = vec2(xj, yj) + dir * len + nrm * side * 0.3 * len;
        float la = ang + side * 0.25;
        float l1 = leafAt(u, tip, vec2(cos(la), sin(la)), 0.07 * uLeaf);
        float lb = ang - side * 0.9;
        vec2 mid = vec2(xj, yj) + dir * len * 0.55 + nrm * side * 0.3 * len * 0.3;
        float l2 = leafAt(u, mid, vec2(cos(lb), sin(lb)), 0.055 * uLeaf);
        shade = max(shade, max(l1, l2 * step(0.4, q.w)) * leafy);
      }
    }
  }
  return 1.0 - shade;
}

// Пальма: веер из семи листьев от корня за окном. Каждый лист — дуга-черешок с перьями, перья смотрят к концу листа.
float palm(vec2 u) {
  vec2 root = vec2(-1.15, 1.05);
  float shade = 0.0;
  float wave = uFlutter * clamp(uWind * 2.0, 0.0, 1.0) * 0.5 * (vnoiseP(u * 3.0 + vec2(uFlick, 0.0), 84u, P) - 0.5);
  for (int k = 0; k < 7; k++) {
    vec4 r = rnd4(k, 81u);
    float th = mix(-2.0, 0.55, (float(k) + 0.5 + (r.x - 0.5) * 0.6) / 7.0);
    th += uWind * 0.07 * (vnoiseP(vec2(uGust * 1.3, float(k) * 5.1), 82u, P) - 0.5) * 2.0;
    float len = mix(1.7, 2.6, r.y);
    float R = 1.0 / mix(0.12, 0.4, r.z);
    vec2 dir = vec2(cos(th), sin(th)), nr = vec2(dir.y, -dir.x);
    vec2 C = root + nr * R;
    vec2 v0 = root - C, v = u - C;
    float cr = v.x * v0.y - v.y * v0.x, dt = dot(v0, v);
    float phi = abs(cr) + abs(dt) > 1e-6 ? atan(cr, dt) : 0.0;
    float x = phi * R / len;
    if (x <= 0.0 || x >= 1.0) continue;
    float t = length(v) - R;
    float at = abs(t);
    float rib = band(at, 0.012 * (1.0 - 0.7 * x));
    float lh = 0.32 * sqrt(max(sin(3.14159265 * x), 0.0)) * smoothstep(0.05, 0.2, x);
    float sp = 0.13 * uLeaf;
    float w = phi * R + at * 1.2 + at * at * 2.0 + wave * at;
    float cell = w / sp;
    float rr = rnd(ivec2(int(floor(cell)) + 4096, k * 2 + (t > 0.0 ? 1 : 0)), 83u);
    float lenK = lh * mix(0.7, 1.1, rr);
    float tip = clamp(at / max(lenK, 1e-4), 0.0, 1.0);
    float blade = band(abs(fract(cell) - 0.5) * sp * 0.6, sp * 0.3 * pow(1.0 - tip, 0.7) * mix(0.45, 1.0, smoothstep(0.0, 0.2, tip))) * step(at, lenK) * step(0.07, rr);
    shade = max(shade, max(rib, blade));
  }
  return clamp(1.0 - shade * uDensity * 1.6, 0.0, 1.0);
}

// Края ячеек Вороного: точки ходят по кругам с целыми скоростями, петля по свёрнутой фазе без шва.
float cellEdge(vec2 x, uint salt) {
  ivec2 i = ivec2(floor(x));
  vec2 f = fract(x);
  float f1 = 8.0, f2 = 8.0;
  for (int yy = -1; yy <= 1; yy++) for (int xx = -1; xx <= 1; xx++) {
    ivec2 c = i + ivec2(xx, yy);
    uvec3 h = pcg(uvec3(uint(c.x), uint(c.y), uSeed * 747796405u + salt));
    float sp = float(1u + h.z % 3u);
    vec2 o = 0.5 + 0.36 * vec2(sin(uTurn * sp + hash01(h.x) * 6.2831853), cos(uTurn * sp + hash01(h.y) * 6.2831853));
    float d = length(vec2(float(xx), float(yy)) + o - f);
    if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
  }
  return f2 - f1;
}
// Блики воды: светлая паутинка из двух слоёв ячеек на волнах, яркие узлы там, где слои сходятся.
float water(vec2 u) {
  vec2 c = vec2(cos(uTurn), sin(uTurn)) * 0.7;
  vec2 x = u * 2.4;
  x += (vec2(fbm(u * 1.1 + c, 91u), fbm(u * 1.1 + 5.3 + c.yx, 92u)) - 0.5) * (0.8 + uWind * 0.8);
  float wdt = mix(0.05, 0.2, uDensity);
  float l1 = 1.0 - smoothstep(0.0, wdt, cellEdge(x, 93u));
  float l2 = 1.0 - smoothstep(0.0, wdt * 1.2, cellEdge(x * 1.37 + 11.0, 94u));
  return clamp(l1 * 0.85 + l2 * 0.55, 0.0, 1.0);
}

void main() {
  vec2 u = windowUv(layerPoint());
  float L;
  if (uPattern == 0) L = panes(u, false);
  else if (uPattern == 1) L = panes(u, true);
  else if (uPattern == 2) L = blinds(u);
  else {
    // Тени вытянуты вдоль лучей
    vec2 w = windWarp(u / vec2(1.0, uStretch));
    if (uPattern == 3) L = leaves(w);
    else if (uPattern == 4) L = branches(w);
    else if (uPattern == 5) L = palm(w);
    else if (uPattern == 6) L = water(w);
    else L = panes(u, false) * (1.0 - 0.8 * canopy(w));
    L *= 1.0 - uShimmer * 0.35 * vnoiseP(w * 3.0 + vec2(uShim, 0.0), 95u, P);
  }
  o = vec4(L, L, L, 1.0);
}`

const COMPOSE = /* glsl */ `
${COMMON}
uniform sampler2D uInput, uNear, uFar, uSpill;
uniform vec4 uLightColor, uShadowColor;
uniform float uAmount, uLight, uShadow, uClouds, uCloudAll, uCloudShift, uCloudSize, uGrowSpan;
void main() {
  vec4 base = texture(uInput, vUv);
  if (base.a <= 0.0) { o = base; return; }
  vec3 rgb = base.rgb / base.a;
  vec2 p = layerPoint();
  vec2 u = windowUv(p);
  // Дальше от верхнего края окна вдоль лучей — мягче
  float k = clamp(0.5 - u.y * uGrowSpan, 0.0, 1.0);
  float L = mix(texture(uNear, vUv).r, texture(uFar, vUv).r, k) * uCloudAll;
  vec2 c = p / uCloudSize + vec2(uCloudShift, 0.0);
  float cloud = vnoiseP(c, 61u, P) * 0.65 + vnoiseP(c * 2.0 + vec2(0.0, 5.0), 62u, P * 2) * 0.35;
  L *= 1.0 - uClouds * 0.4 * cloud;
  // Отражённый свет комнаты: тень рядом с пятнами чуть светлее
  float lit = L + (1.0 - L) * texture(uSpill, vUv).r * 0.3;
  rgb *= mix(vec3(1.0), uShadowColor.rgb, uShadow * (1.0 - lit) * uAmount);
  rgb += (1.0 - rgb) * uLightColor.rgb * L * uLight * uAmount;
  o = vec4(rgb * base.a, base.a);
}`

/** Плавный шум −1..1 по числу: покачивание и общая тень облаков считаются в JS одним числом на кадр. */
function noise1(x: number, seed: number, salt: number) {
  const i = Math.floor(x), f = x - i, w = f * f * (3 - 2 * f)
  const r = (n: number) => hash01(pcg(n >>> 0, seed, salt)[0]) * 2 - 1
  return r(i) + (r(i + 1) - r(i)) * w
}

const PATTERNS = ['Окно', 'Арка', 'Жалюзи', 'Листва', 'Ветки', 'Пальма', 'Блики воды', 'Окно и листва']
const pattern = (v: FxValues) => Math.round(v.pattern)
const framed = (v: FxValues) => [0, 1, 7].includes(pattern(v))
const nature = (v: FxValues) => pattern(v) >= 3
const shape = { group: 'Форма', closed: true }
const motion = { group: 'Движение', closed: true }
const wind = { group: 'Ветер', closed: true, when: nature }
const leaves = { pattern: 3, soft: 22 }

export const windowLight: EffectDef = {
  type: 'windowLight',
  name: 'Свет из окна',
  category: 'Свет',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
    { key: 'pattern', label: 'Что даёт тень', type: 'select', def: 0, options: PATTERNS.map((label, value) => ({ value, label })) },
    { key: 'cx', label: 'Центр X', type: 'percent', min: -1, max: 2, step: 0.005, digits: 0, def: 0.5 },
    { key: 'cy', label: 'Центр Y', type: 'percent', min: -1, max: 2, step: 0.005, digits: 0, def: 0.45 },
    { key: 'size', label: 'Размер', type: 'percent', min: 0.05, max: 1, step: 0.005, digits: 0, def: 0.45 },
    { key: 'angle', label: 'Поворот', type: 'angle', step: 1, digits: 0, def: -25 },
    { key: 'skew', label: 'Наклон лучей', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0.35 },
    { key: 'soft', label: 'Мягкость', type: 'number', min: 0, max: 300, step: 1, digits: 0, def: 28 },
    { key: 'light', label: 'Свет', type: 'percent', min: 0, max: 1.5, step: 0.005, digits: 0, def: 0.35 },
    { key: 'lightColor', label: 'Цвет света', type: 'color', def: [1, 0.93, 0.8, 1] },
    { key: 'shadow', label: 'Тень', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.45 },
    { key: 'shadowColor', label: 'Цвет тени', type: 'color', def: [0.38, 0.43, 0.6, 1] },
    { key: 'softGrow', label: 'Мягче вдаль', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5, ...shape },
    { key: 'aspect', label: 'Пропорции окна', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0.3, ...shape, when: framed },
    { key: 'cols', label: 'Стёкол в ряд', type: 'number', min: 1, max: 6, step: 1, digits: 0, def: 2, ...shape, when: framed },
    { key: 'rows', label: 'Рядов стёкол', type: 'number', min: 1, max: 8, step: 1, digits: 0, def: 3, ...shape, when: framed },
    { key: 'bar', label: 'Толщина переплёта', type: 'percent', min: 0, max: 0.3, step: 0.005, digits: 1, def: 0.06, ...shape, when: framed },
    { key: 'slats', label: 'Ламелей', type: 'number', min: 3, max: 60, step: 1, digits: 0, def: 14, ...shape, when: (v) => pattern(v) === 2 },
    { key: 'open', label: 'Раскрытие', type: 'percent', min: 0.05, max: 0.95, step: 0.005, digits: 0, def: 0.55, ...shape, when: (v) => pattern(v) === 2 },
    { key: 'density', label: 'Густота', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5, ...shape, when: nature },
    { key: 'leaf', label: 'Размер листьев', type: 'percent', min: 0.1, max: 3, step: 0.005, digits: 0, def: 1, ...shape, when: (v) => [3, 4, 5, 7].includes(pattern(v)) },
    { key: 'stretch', label: 'Вытянуть по лучу', type: 'percent', min: 1, max: 5, step: 0.005, digits: 0, def: 2.2, ...shape, when: nature },
    { key: 'sway', label: 'Покачивание', type: 'number', min: 0, max: 60, step: 0.5, digits: 1, def: 6, ...motion },
    { key: 'swayRate', label: 'Частота покачивания', type: 'number', min: 0, max: 3, step: 0.01, digits: 2, unit: '/с', def: 0.15, rate: true, ...motion },
    { key: 'clouds', label: 'Облака', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.25, ...motion },
    { key: 'cloudRate', label: 'Скорость облаков', type: 'number', min: 0, max: 2, step: 0.01, digits: 2, unit: '/с', def: 0.1, rate: true, ...motion },
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...motion },
    { key: 'wind', label: 'Ветер', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 0.5, ...wind },
    { key: 'windRate', label: 'Скорость ветра', type: 'number', min: 0, max: 3, step: 0.01, digits: 2, unit: '/с', def: 0.4, rate: true, ...wind },
    { key: 'flutter', label: 'Трепет листьев', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.4, ...wind },
    { key: 'shimmer', label: 'Переливы света', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.3, ...wind },
  ],
  canvas: { center: { x: 'cx', y: 'cy', r: 'size', place: true } },
  presets: [
    { label: 'Окно утром', values: {} },
    { label: 'Арка', values: { pattern: 1, rows: 2 } },
    { label: 'Жалюзи', values: { pattern: 2, angle: -10, soft: 12 } },
    { label: 'Сквозь шторы', values: { soft: 120, softGrow: 1, light: 0.25 } },
    { label: 'Закат', values: { lightColor: [1, 0.6, 0.3, 1], light: 0.6, shadowColor: [0.3, 0.2, 0.45, 1], shadow: 0.7, skew: 0.7 } },
    { label: 'Лунный свет', values: { lightColor: [0.7, 0.8, 1, 1], light: 0.25, shadowColor: [0.1, 0.12, 0.25, 1], shadow: 0.8 } },
    { label: 'Листва как в образце', values: { ...leaves, soft: 44, stretch: 3, angle: 58, skew: 0, light: 0.5, shadow: 0.45, shadowColor: [0.5, 0.52, 0.6, 1] } },
    { label: 'Густая крона', values: { ...leaves, density: 0.8, soft: 16 } },
    { label: 'Ветки зимой', values: { pattern: 4, soft: 14, shadow: 0.4, wind: 0.2, stretch: 1.6 } },
    { label: 'Пальма', values: { pattern: 5, soft: 10, softGrow: 0.3, angle: -15, stretch: 1.4, shadow: 0.55 } },
    { label: 'У бассейна', values: { pattern: 6, lightColor: [0.8, 0.95, 1, 1], light: 0.5, shadow: 0.25, soft: 10 } },
    { label: 'Золотой час', values: { ...leaves, lightColor: [1, 0.7, 0.35, 1], light: 0.7, shadowColor: [0.35, 0.2, 0.3, 1], shadow: 0.6 } },
    { label: 'Окно и листва', values: { pattern: 7, soft: 24, density: 0.3 } },
  ],
  neutral: (v) => v.amount <= 0,
  animated: (v) => v.amount > 0 && ((v.sway > 0 && v.swayRate > 0) || (v.clouds > 0 && v.cloudRate > 0)
    || (nature(v) && v.windRate > 0 && (v.wind > 0 || v.shimmer > 0 || pattern(v) === 6))),
  render(ctx, input, v) {
    if (v.amount <= 0) return input
    const px = ctx.pxPerUnit
    const box: [number, number] = [ctx.rect[2] * input.width / px, ctx.rect[3] * input.height / px]
    // Размер — доля половины диагонали, как круг ручки на холсте
    const scale = Math.max(1e-3, v.size) * Math.hypot(box[0], box[1]) / 2
    const seed = Math.floor(v.seed) >>> 0
    const sway = v.swayRatePhase ?? 0
    const a = (v.angle * Math.PI) / 180
    const common = {
      uRect: ctx.rect, uBox: box, uScale: scale, uSkew: v.skew, uRot: [Math.cos(a), Math.sin(a)], uSeed: seed,
      uCenter: [(v.cx - 0.5) * box[0] + v.sway * noise1(sway, seed, 1), (0.5 - v.cy) * box[1] + v.sway * noise1(sway + 17, seed, 2)],
    }
    // Почти без мягкости маска нужна в полный размер, иначе край стекла расплывётся от увеличения
    const k = v.soft * 0.5 * px < 1.5 ? 1 : 0.5
    const wind = foldPhase(v, 'windRate', PERIOD)
    const mask = ctx.passTo(MASK, {
      ...common, uPattern: pattern(v), uHalf: [0.7 * 2 ** -v.aspect, 0.7 * 2 ** v.aspect],
      uCols: Math.round(v.cols), uRows: Math.round(v.rows), uBar: v.bar, uSlats: Math.round(v.slats), uOpen: v.open,
      uAa: 0.75 / (px * k * scale), uDensity: v.density, uLeaf: v.leaf, uStretch: v.stretch,
      uWind: v.wind, uFlutter: v.flutter, uShimmer: v.shimmer,
      uGust: wind, uFlick: (wind * 3) % PERIOD, uShim: (wind * 2) % PERIOD, uTurn: (2 * Math.PI * foldPhase(v, 'windRate', WATER_LOOP)) / WATER_LOOP,
    }, Math.max(1, Math.ceil(input.width * k)), Math.max(1, Math.ceil(input.height * k)))
    // Мягкость — σ размытия в половинах единиц слоя: при 28 переплёт ещё читается
    const sigma = v.soft * 0.5 * px * k
    const near = ctx.blur(mask, sigma)
    const far = v.softGrow > 0 ? ctx.blur(mask, sigma * (1 + v.softGrow * 3)) : near
    const spill = v.shadow > 0 ? ctx.blur(mask, Math.max(sigma * 4, scale * px * k * 0.35)) : near
    const cloudPhase = v.cloudRatePhase ?? 0
    return ctx.pass(COMPOSE, {
      uInput: input, uNear: near, uFar: far, uSpill: spill, ...common,
      uAmount: v.amount, uLight: v.light, uShadow: v.shadow, uLightColor: v.lightColor, uShadowColor: v.shadowColor,
      uGrowSpan: nature(v) ? 0.3 : 0.5,
      uClouds: v.clouds, uCloudAll: 1 - v.clouds * (0.5 + 0.5 * noise1(cloudPhase, seed, 3)) * 0.6,
      uCloudShift: foldPhase(v, 'cloudRate', PERIOD), uCloudSize: Math.min(box[0], box[1]) * 0.8,
    })
  },
}
