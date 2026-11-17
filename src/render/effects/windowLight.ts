/// «Свет из окна»: на слой ложится свет сквозь окно, арку, жалюзи, листву, ветки, пальму или блики воды; остальное в мягкой тени.
/// Маска света рисуется отдельной картинкой в координатах окна (центр, поворот, скос лучей), размывается двумя радиусами — дальше от окна мягче —
/// и только потом кладётся: тень умножением на холодный цвет, свет экраном тёплого. Широкое размытие той же маски — отражённый свет комнаты у пятен.
import { HASH_GLSL, hash01, pcg } from './noiseGlsl'
import type { Color } from '../../lib/types'
import type { EffectDef, FxUniform, FxValues } from './types'

/** Период шума движения в ячейках: фаза ветра и облаков сворачивается по нему, float шейдера не теряет точность. */
const PERIOD = 32
/** Половина стороны квадрата с деревом в координатах окна. */
const TREE = 2.4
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
uniform sampler2D uTree;
const float TREE = ${TREE.toFixed(2)};

float fill(float d) { return smoothstep(-uAa, uAa, d); }
// Линия полуширины hw на расстоянии d: тоньше пикселя — бледнее, без ряби.
float band(float d, float hw) {
  float h = max(hw, uAa);
  return (1.0 - smoothstep(h - uAa, h + uAa, d)) * min(1.0, hw / h);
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

// Ветки и пальма нарисованы заранее (drawTree, drawPalm) в квадрат координат окна, растут сверху — со стороны окна.
// Ветер гнёт их тем сильнее, чем дальше от корня; трепет мелко дрожит концами веток, листьями и перьями.
float drawn(vec2 w) {
  float bend = clamp((TREE - w.y) / (2.0 * TREE), 0.0, 1.0);
  vec2 sway = vec2(vnoiseP(w * 0.5 + vec2(uGust * 1.2, 0.0), 75u, P), vnoiseP(w * 0.5 + vec2(uGust * 1.2, 6.0), 76u, P)) - 0.5;
  vec2 tremble = vec2(vnoiseP(w * 6.0 + vec2(uFlick, 0.0), 77u, P), vnoiseP(w * 6.0 + vec2(uFlick, 3.0), 78u, P)) - 0.5;
  vec2 q = w + (sway * uWind * 0.14 + tremble * uFlutter * clamp(uWind * 2.0, 0.0, 1.0) * 0.02) * bend;
  vec2 st = vec2(q.x + TREE, TREE - q.y) / (2.0 * TREE);
  float inside = float(all(greaterThanEqual(st, vec2(0.0))) && all(lessThanEqual(st, vec2(1.0))));
  return 1.0 - texture(uTree, clamp(st, 0.0, 1.0)).r * 0.92 * inside;
}

// Полосы: широкие мягкие полосы света вдоль лучей, у окна их рвёт листва; дальше от окна свет горячее, по бокам — тень.
float stripes(vec2 u, vec2 w) {
  float n = vnoise(vec2(w.x * 3.4 / uLeaf, 0.5), 41u) * 0.6 + vnoise(vec2(w.x * 8.0 / uLeaf, 1.5), 42u) * 0.25 + vnoise(w * 1.6, 43u) * 0.25;
  float th = mix(0.36, 0.6, uDensity);
  float band = smoothstep(th - 0.07, th + 0.07, n);
  float side = 1.0 - smoothstep(0.7, 1.5, abs(u.x));
  float leafy = canopy(w) * smoothstep(-0.3, 1.2, u.y);
  float hot = 0.75 + 0.45 * exp(-dot(u - vec2(0.0, -0.5), u - vec2(0.0, -0.5)) * 0.9);
  return band * side * (1.0 - 0.8 * leafy) * hot;
}

// Тюль: светлый проём окна, сквозь ткань — мягкие вертикальные складки; ветер колышет их волной снизу.
float tulle(vec2 u, vec2 w) {
  vec2 hs = uHalf;
  float d = min(hs.x - abs(u.x), hs.y - abs(u.y));
  float lift = (hs.y - u.y) / (2.0 * hs.y);
  float wave = uWind * 0.12 * (vnoiseP(vec2(u.y * 1.5 + uGust, 2.0), 44u, P) - 0.5) * lift;
  float x = (u.x + wave) / (2.0 * hs.x) * 5.0 + (vnoise(vec2(u.x * 2.5, 0.7), 45u) - 0.5) * 1.4;
  float fold = 0.5 + 0.5 * cos(x * 6.2831853);
  float sheer = mix(0.7, 0.15, uDensity);
  return fill(d) * mix(sheer, 1.0, fold * fold) * (1.0 - 0.15 * vnoise(u * 9.0, 46u));
}

// Решётка: окно с косым переплётом ромбами.
float lattice(vec2 u) {
  vec2 hs = uHalf;
  float d = min(hs.x - abs(u.x), hs.y - abs(u.y));
  float cw = 2.0 * hs.x / uCols * 0.7071;
  vec2 t = vec2(u.x + u.y, u.x - u.y) * 0.7071 / cw;
  vec2 f = (0.5 - abs(fract(t) - 0.5)) * cw;
  return fill(min(d, min(f.x, f.y) - uBar * 0.5));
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
    else if (uPattern == 4 || uPattern == 5) L = drawn(w);
    else if (uPattern == 6) L = water(w);
    else if (uPattern == 7) L = panes(u, false) * (1.0 - 0.8 * canopy(w));
    else if (uPattern == 8) L = stripes(u, w);
    else if (uPattern == 9) L = tulle(u, w);
    else L = lattice(u) * (1.0 - 0.8 * canopy(w) * smoothstep(0.75, 1.0, uDensity));
    L *= 1.0 - uShimmer * 0.35 * vnoiseP(w * 3.0 + vec2(uShim, 0.0), 95u, P);
  }
  o = vec4(L, L, L, 1.0);
}`

const COMPOSE = /* glsl */ `
${COMMON}
uniform sampler2D uInput, uNear, uFar, uSpill;
uniform vec4 uLightColor, uShadowColor;
uniform float uAmount, uLight, uShadow, uClouds, uCloudAll, uCloudShift, uCloudSize, uGrowSpan;
uniform vec2 uPrism, uCast, uToWindow, uEdge;
uniform sampler2D uObj, uObjSoft, uObjEdge;
uniform int uObjOn;
uniform float uObjLight, uObjShadow, uObjVolume;
float lightAt(vec2 uv, float k) { return mix(texture(uNear, uv).r, texture(uFar, uv).r, k); }
void main() {
  vec4 base = texture(uInput, vUv);
  if (base.a <= 0.0) { o = base; return; }
  vec3 rgb = base.rgb / base.a;
  vec2 p = layerPoint();
  vec2 u = windowUv(p);
  // Дальше от верхнего края окна вдоль лучей — мягче
  float k = clamp(0.5 - u.y * uGrowSpan, 0.0, 1.0);
  // Радуга по краю: свет каждого цвета чуть сдвинут поперёк лучей, как после призмы в стекле
  vec3 L = vec3(lightAt(vUv + uPrism, k), lightAt(vUv, k), lightAt(vUv - uPrism, k)) * uCloudAll;
  vec2 c = p / uCloudSize + vec2(uCloudShift, 0.0);
  float cloud = vnoiseP(c, 61u, P) * 0.65 + vnoiseP(c * 2.0 + vec2(0.0, 5.0), 62u, P * 2) * 0.35;
  L *= 1.0 - uClouds * 0.4 * cloud;
  float amount = uAmount, obj = 0.0, blocked = 0.0, facing = 0.0;
  if (uObjOn == 1) {
    // Объект загораживает свет: на фон от него ложится тень в сторону от окна, у самого объекта гуще
    obj = texture(uObj, vUv).a;
    for (int i = 1; i <= 8; i++) {
      float t = float(i) / 8.0;
      blocked = max(blocked, texture(uObjSoft, vUv + uCast * t).a * (1.0 - 0.45 * t));
    }
    blocked *= 1.0 - obj;
    L *= 1.0 - uObjShadow * blocked;
    // Объём: склон размытого силуэта — наружная нормаль; край к окну светлее, обратный темнее
    vec2 grad = vec2(texture(uObjEdge, vUv + vec2(uEdge.x, 0.0)).a - texture(uObjEdge, vUv - vec2(uEdge.x, 0.0)).a,
                     texture(uObjEdge, vUv + vec2(0.0, uEdge.y)).a - texture(uObjEdge, vUv - vec2(0.0, uEdge.y)).a);
    facing = clamp(-dot(grad, uToWindow) * 1.5, -1.0, 1.0) * obj;
    amount *= mix(1.0, uObjLight, obj);
  }
  // Отражённый свет комнаты: тень рядом с пятнами чуть светлее
  vec3 lit = min(L + (1.0 - L) * texture(uSpill, vUv).r * 0.3, 1.0);
  rgb *= mix(vec3(1.0), uShadowColor.rgb, uShadow * (1.0 - lit) * amount);
  // Свет как экспозиция: цветная стена в свете ярче своим же цветом, а не белёсой; немного экрана — чтобы и тёмная стена посветлела
  vec3 g = uLightColor.rgb * L * uLight * amount;
  rgb = 1.0 - pow(max(1.0 - rgb, 0.0), 1.0 + 2.0 * g);
  rgb = min(rgb + (1.0 - rgb) * g * 0.25, 1.0);
  if (uObjOn == 1) {
    // Мягкая тень у основания видна и там, куда свет окна не попадает
    rgb *= 1.0 - blocked * uObjShadow * 0.22 * uAmount;
    vec3 rim = uLightColor.rgb * max(facing, 0.0) * uObjVolume * (0.35 + 0.65 * L.g) * uAmount;
    rgb = min(rgb + (1.0 - rgb) * rim * 0.8, 1.0);
    rgb *= mix(vec3(1.0), uShadowColor.rgb, max(-facing, 0.0) * uObjVolume * 0.5 * uAmount);
  }
  o = vec4(rgb * base.a, base.a);
}`

/** Плавный шум −1..1 по числу: покачивание и общая тень облаков считаются в JS одним числом на кадр. */
function noise1(x: number, seed: number, salt: number) {
  const i = Math.floor(x), f = x - i, w = f * f * (3 - 2 * f)
  const r = (n: number) => hash01(pcg(n >>> 0, seed, salt)[0]) * 2 - 1
  return r(i) + (r(i + 1) - r(i)) * w
}

/** Случайные 0..1 подряд из PCG: дерево одинаково при каждом построении. */
function stream(seed: number, salt: number) {
  let n = 0
  return () => hash01(pcg(n++, seed, salt)[0])
}

/** Холст атласа: чёрный квадрат координат окна −TREE..TREE, рисовать белым; at — точка окна в пиксели холста. */
function atlasCanvas() {
  const N = 2048, k = N / (2 * TREE)
  const canvas = new OffscreenCanvas(N, N), g = canvas.getContext('2d')!
  g.fillStyle = '#000'
  g.fillRect(0, 0, N, N)
  g.fillStyle = g.strokeStyle = '#fff'
  g.lineCap = g.lineJoin = 'round'
  const at = (x: number, y: number): [number, number] => [(x + TREE) * k, (TREE - y) * k]
  return { canvas, g, k, at }
}

/**
 * Пальма за окном: веер изогнутых черешков от корня сверху, на каждом по обе стороны узкие заострённые перья.
 * Перья свисают в одну сторону под своим весом, длиннее к середине листа, есть пропуски — поэтому без симметричной «ёлочки».
 */
function drawPalm(seed: number, density: number, leafSize: number) {
  const { canvas, g, k, at } = atlasCanvas()
  const rand = stream(seed, 0x51a)
  const root: [number, number] = [0.3 + (rand() - 0.5) * 0.3, TREE + 0.15]
  const fronds = 6
  for (let f = 0; f < fronds; f++) {
    const a = -Math.PI / 2 + (((f + 0.5) / fronds) - 0.5) * 2.9 + (rand() - 0.5) * 0.25
    const len = 2.2 + rand() * 1.1
    const dir = [Math.cos(a), Math.sin(a)]
    // Черешок — квадратичная кривая, конец клонится вниз
    const p1 = [root[0] + dir[0] * len * 0.55, root[1] + dir[1] * len * 0.55]
    const p2 = [root[0] + dir[0] * len, root[1] + dir[1] * len - len * (0.25 + rand() * 0.2)]
    const point = (t: number) => [0, 1].map((i) => (1 - t) ** 2 * root[i] + 2 * (1 - t) * t * p1[i] + t * t * p2[i])
    const tangent = (t: number) => {
      const d = [0, 1].map((i) => 2 * (1 - t) * (p1[i] - root[i]) + 2 * t * (p2[i] - p1[i]))
      const l = Math.hypot(d[0], d[1]) || 1
      return [d[0] / l, d[1] / l]
    }
    for (let i = 0; i < 24; i++) {
      const t0 = i / 24, t1 = (i + 1) / 24
      g.lineWidth = Math.max(0.03 * (1 - t0 * 0.8) * k, 1.2)
      g.beginPath()
      g.moveTo(...at(...(point(t0) as [number, number])))
      g.lineTo(...at(...(point(t1) as [number, number])))
      g.stroke()
    }
    const width = 0.032 * leafSize * (0.6 + density * 0.8)
    for (let t = 0.2; t < 0.98; t += 0.026 + rand() * 0.01) {
      const [bx, by] = point(t), [tx, ty] = tangent(t)
      for (const side of [-1, 1]) {
        if (rand() < 0.05 + (1 - density) * 0.2) continue
        const nx = -ty * side, ny = tx * side
        const beta = 0.75 + (rand() - 0.5) * 0.25
        const ex = tx * Math.cos(beta) + nx * Math.sin(beta), ey = ty * Math.cos(beta) + ny * Math.sin(beta)
        const l = 0.6 * Math.sin(Math.PI * (t * 0.85 + 0.1)) ** 0.6 * leafSize * (0.8 + rand() * 0.4)
        // Перо свисает вниз: конец ниже прямой, середина держит форму
        const tip = [bx + ex * l, by + ey * l - l * (0.3 + rand() * 0.15)]
        const mid = [bx + ex * l * 0.55, by + ey * l * 0.55]
        const px = -ey, py = ex
        g.beginPath()
        g.moveTo(...at(bx + px * width * 0.5, by + py * width * 0.5))
        g.quadraticCurveTo(...at(mid[0] + px * width * 0.6, mid[1] + py * width * 0.6), ...at(tip[0], tip[1]))
        g.quadraticCurveTo(...at(mid[0] - px * width * 0.6, mid[1] - py * width * 0.6), ...at(bx - px * width * 0.5, by - py * width * 0.5))
        g.closePath()
        g.fill()
      }
    }
  }
  return canvas
}

/**
 * Дерево за окном: ствол входит сверху квадрата координат окна (−TREE..TREE), ветвится до тонких прутьев, на концах — листья
 * по густоте. Белое на чёрном, рисуется один раз на зерно, густоту и размер листьев.
 */
function drawTree(seed: number, density: number, leafSize: number) {
  const { canvas, g, k, at } = atlasCanvas()
  const rand = stream(seed, 0x7a3)
  const leaf = (x: number, y: number, a: number, len: number) => {
    g.save()
    g.translate(...at(x, y))
    g.rotate(-a)
    g.beginPath()
    g.moveTo(0, 0)
    g.quadraticCurveTo(len * k * 0.5, len * k * 0.32, len * k, 0)
    g.quadraticCurveTo(len * k * 0.5, -len * k * 0.32, 0, 0)
    g.fill()
    g.restore()
  }
  const grow = (x: number, y: number, a: number, len: number, width: number, depth: number) => {
    const steps = 7
    for (let s = 0; s < steps; s++) {
      // Ветка петляет и чуть клонится вниз под своим весом
      a += (rand() - 0.5) * 0.45 - Math.cos(a) * 0.04 * (4 - depth)
      const nx = x + Math.cos(a) * len / steps, ny = y + Math.sin(a) * len / steps
      const w = width * (1 - 0.6 * (s + 1) / steps)
      g.lineWidth = Math.max(w * k * 1.6, 1.5)
      g.beginPath()
      g.moveTo(...at(x, y))
      g.lineTo(...at(nx, ny))
      g.stroke()
      if (depth > 0 && s > 0 && rand() < 0.45) {
        const side = rand() < 0.5 ? -1 : 1
        grow(nx, ny, a + side * (0.35 + rand() * 0.6), len * (0.45 + rand() * 0.3), w * 0.75, depth - 1)
      }
      if (depth <= 1) for (let j = 0; j < 3; j++) {
        if (rand() > density * 1.3 - 0.15) continue
        const side = rand() < 0.5 ? -1 : 1
        leaf(nx + (rand() - 0.5) * 0.04, ny + (rand() - 0.5) * 0.04, a + side * (0.5 + rand() * 0.8), (0.07 + rand() * 0.06) * leafSize)
      }
      x = nx
      y = ny
    }
  }
  const limbs = 2 + Math.floor(rand() * 2)
  for (let i = 0; i < limbs; i++) {
    const x = -0.9 + (i + 0.2 + rand() * 0.6) * (1.8 / limbs)
    grow(x, TREE + 0.1, -Math.PI / 2 + (rand() - 0.5) * 0.9, 2.4 + rand() * 1.2, 0.08 - i * 0.012, 4)
  }
  return canvas
}

const PATTERNS = ['Окно', 'Арка', 'Жалюзи', 'Листва', 'Ветки', 'Пальма', 'Блики воды', 'Окно и листва', 'Полосы', 'Тюль', 'Решётка']
const pattern = (v: FxValues) => Math.round(v.pattern)
const is = (...list: number[]) => (v: FxValues) => list.includes(pattern(v))
const nature = (v: FxValues) => pattern(v) >= 3
const still = (v: FxValues) => v.still >= 0.5
const shape = { group: 'Форма', closed: true }
const motion = { group: 'Движение', closed: true }
const wind = { group: 'Ветер', closed: true, when: nature }
const leaves = { pattern: 3, soft: 22, size: 0.45 }
const sunny: Record<string, number | Color> = { ...leaves, soft: 44, stretch: 3, angle: 58, skew: 0, light: 0.5, shadow: 0.45, shadowColor: [0.5, 0.52, 0.6, 1] }
const objects = { group: 'Объекты', closed: true }
const separate = { ...objects, when: (v: FxValues) => Math.round(v.objects) === 1 }
const stripes: Record<string, number | Color> = { pattern: 8, soft: 60, size: 0.6, light: 0.55, shadow: 0.6, shadowColor: [0.3, 0.28, 0.42, 1], lightColor: [1, 0.94, 0.86, 1] }

export const windowLight: EffectDef = {
  type: 'windowLight',
  name: 'Свет из окна',
  category: 'Свет',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
    { key: 'pattern', label: 'Что даёт тень', type: 'select', def: 0, options: PATTERNS.map((label, value) => ({ value, label })) },
    { key: 'still', label: 'Замереть', type: 'toggle', def: 0 },
    { key: 'cx', label: 'Центр X', type: 'percent', min: -1, max: 2, step: 0.005, digits: 0, def: 0.46 },
    { key: 'cy', label: 'Центр Y', type: 'percent', min: -1, max: 2, step: 0.005, digits: 0, def: 0.55 },
    { key: 'size', label: 'Размер', type: 'percent', min: 0.05, max: 1, step: 0.005, digits: 0, def: 0.55 },
    { key: 'angle', label: 'Поворот', type: 'angle', step: 1, digits: 0, def: 50 },
    { key: 'skew', label: 'Наклон лучей', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0.3 },
    { key: 'soft', label: 'Мягкость', type: 'number', min: 0, max: 300, step: 1, digits: 0, def: 28 },
    { key: 'light', label: 'Свет', type: 'percent', min: 0, max: 1.5, step: 0.005, digits: 0, def: 0.4 },
    { key: 'lightColor', label: 'Цвет света', type: 'color', def: [1, 0.93, 0.8, 1] },
    { key: 'shadow', label: 'Тень', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.45 },
    { key: 'shadowColor', label: 'Цвет тени', type: 'color', def: [0.38, 0.43, 0.6, 1] },
    { key: 'prism', label: 'Радуга по краю', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0 },
    { key: 'softGrow', label: 'Мягче вдаль', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5, ...shape },
    { key: 'aspect', label: 'Пропорции окна', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0.45, ...shape, when: is(0, 1, 2, 7, 9, 10) },
    { key: 'cols', label: 'Стёкол в ряд', type: 'number', min: 1, max: 6, step: 1, digits: 0, def: 2, ...shape, when: is(0, 1, 7, 10) },
    { key: 'rows', label: 'Рядов стёкол', type: 'number', min: 1, max: 8, step: 1, digits: 0, def: 3, ...shape, when: is(0, 1, 7) },
    { key: 'bar', label: 'Толщина переплёта', type: 'percent', min: 0, max: 0.3, step: 0.005, digits: 1, def: 0.06, ...shape, when: is(0, 1, 7, 10) },
    { key: 'slats', label: 'Ламелей', type: 'number', min: 3, max: 60, step: 1, digits: 0, def: 14, ...shape, when: is(2) },
    { key: 'open', label: 'Раскрытие', type: 'percent', min: 0.05, max: 0.95, step: 0.005, digits: 0, def: 0.55, ...shape, when: is(2) },
    { key: 'density', label: 'Густота', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5, ...shape, when: nature },
    { key: 'leaf', label: 'Размер листьев', type: 'percent', min: 0.1, max: 3, step: 0.005, digits: 0, def: 1, ...shape, when: is(3, 4, 5, 7, 8, 10) },
    { key: 'stretch', label: 'Вытянуть по лучу', type: 'percent', min: 1, max: 5, step: 0.005, digits: 0, def: 2.2, ...shape, when: nature },
    { key: 'objects', label: 'Объекты', type: 'select', def: 1, options: ['Как стена', 'Свет и тень от них'].map((label, value) => ({ value, label })), ...objects },
    { key: 'objLight', label: 'Узор на объектах', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5, ...separate },
    { key: 'objShadow', label: 'Тень от объектов', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.8, ...separate },
    { key: 'objLength', label: 'Длина тени', type: 'number', min: 0, max: 600, step: 1, digits: 0, def: 90, ...separate },
    { key: 'objSoft', label: 'Мягкость тени', type: 'number', min: 0, max: 200, step: 1, digits: 0, def: 16, ...separate },
    { key: 'objVolume', label: 'Объём', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5, ...separate },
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
  canvas: { box: { x: 'cx', y: 'cy', size: 'size', angle: 'angle', aspect: 'aspect', skew: 'skew', half: 0.7 } },
  presets: [
    { label: 'Окно утром', values: {} },
    { label: 'Арка', values: { pattern: 1, rows: 2 } },
    { label: 'Жалюзи', values: { pattern: 2, soft: 12 } },
    { label: 'Сквозь шторы', values: { soft: 120, softGrow: 1, light: 0.25 } },
    { label: 'Закат', values: { lightColor: [1, 0.6, 0.3, 1], light: 0.6, shadowColor: [0.3, 0.2, 0.45, 1], shadow: 0.7, skew: 0.7 } },
    { label: 'Лунный свет', values: { lightColor: [0.7, 0.8, 1, 1], light: 0.25, shadowColor: [0.1, 0.12, 0.25, 1], shadow: 0.8 } },
    { label: 'Призма', values: { prism: 0.6, soft: 16, light: 0.6, shadow: 0.5 } },
    { label: 'Солнечные зайчики', values: sunny },
    { label: 'Радужные зайчики', values: { ...sunny, prism: 0.5, shimmer: 0.6, light: 0.7 } },
    { label: 'Густая крона', values: { ...leaves, density: 0.8, soft: 16 } },
    { label: 'Золотой час', values: { ...leaves, lightColor: [1, 0.7, 0.35, 1], light: 0.7, shadowColor: [0.35, 0.2, 0.3, 1], shadow: 0.6 } },
    { label: 'Полосы', values: stripes },
    { label: 'Яркое солнце', values: { ...stripes, light: 0.95, shadow: 0.75, prism: 0.25 } },
    { label: 'Ветки зимой', values: { pattern: 4, density: 0.05, soft: 10, shadow: 0.45, wind: 0.25, stretch: 1.3 } },
    { label: 'Ветки с листьями', values: { pattern: 4, density: 0.7, soft: 14, shadow: 0.5, stretch: 1.3 } },
    { label: 'Пальма', values: { pattern: 5, soft: 8, softGrow: 0.4, stretch: 1.2, shadow: 0.55, size: 0.42 } },
    { label: 'Окно и листва', values: { pattern: 7, soft: 24, density: 0.3 } },
    { label: 'Тюль', values: { pattern: 9, soft: 18, light: 0.5 } },
    { label: 'Решётка', values: { pattern: 10, cols: 4, soft: 14 } },
    { label: 'У бассейна', values: { pattern: 6, lightColor: [0.8, 0.95, 1, 1], light: 0.5, shadow: 0.25, soft: 10 } },
  ],
  neutral: (v) => v.amount <= 0,
  objects: (v) => v.amount > 0 && Math.round(v.objects) === 1,
  animated: (v) => v.amount > 0 && !still(v) && ((v.sway > 0 && v.swayRate > 0) || (v.clouds > 0 && v.cloudRate > 0)
    || (nature(v) && v.windRate > 0 && (v.wind > 0 || v.shimmer > 0 || pattern(v) === 6))),
  render(ctx, input, v) {
    if (v.amount <= 0) return input
    const px = ctx.pxPerUnit
    const box: [number, number] = [ctx.rect[2] * input.width / px, ctx.rect[3] * input.height / px]
    // Размер — доля половины диагонали, как круг ручки на холсте
    const scale = Math.max(1e-3, v.size) * Math.hypot(box[0], box[1]) / 2
    const seed = Math.floor(v.seed) >>> 0
    // «Замереть» останавливает всё движение на виде первого кадра
    const phase = (key: string) => (still(v) ? 0 : v[`${key}Phase`] ?? 0)
    const fold = (key: string, period: number) => ((phase(key) % period) + period) % period
    const sway = phase('swayRate')
    const a = (v.angle * Math.PI) / 180
    const common = {
      uRect: ctx.rect, uBox: box, uScale: scale, uSkew: v.skew, uRot: [Math.cos(a), Math.sin(a)], uSeed: seed,
      uCenter: [(v.cx - 0.5) * box[0] + v.sway * noise1(sway, seed, 1), (0.5 - v.cy) * box[1] + v.sway * noise1(sway + 17, seed, 2)],
    }
    // Почти без мягкости маска нужна в полный размер, иначе край стекла расплывётся от увеличения
    const k = v.soft * 0.5 * px < 1.5 ? 1 : 0.5
    const wind = fold('windRate', PERIOD)
    const p = pattern(v)
    const density = Math.round(v.density * 50) / 50, leaf = Math.round(v.leaf * 50) / 50
    const tree = p === 4 ? ctx.atlas(`windowLight:tree:${seed}|${density}|${leaf}`, () => drawTree(seed, density, leaf))
      : p === 5 ? ctx.atlas(`windowLight:palm:${seed}|${density}|${leaf}`, () => drawPalm(seed, density, leaf))
      : ctx.atlas('windowLight:none', () => new OffscreenCanvas(1, 1))
    const mask = ctx.passTo(MASK, {
      ...common, uPattern: p, uHalf: [0.7 * 2 ** -v.aspect, 0.7 * 2 ** v.aspect], uTree: tree,
      uCols: Math.round(v.cols), uRows: Math.round(v.rows), uBar: v.bar, uSlats: Math.round(v.slats), uOpen: v.open,
      uAa: 0.75 / (px * k * scale), uDensity: v.density, uLeaf: v.leaf, uStretch: v.stretch,
      uWind: v.wind, uFlutter: v.flutter, uShimmer: v.shimmer,
      uGust: wind, uFlick: (wind * 3) % PERIOD, uShim: (wind * 2) % PERIOD, uTurn: (2 * Math.PI * fold('windRate', WATER_LOOP)) / WATER_LOOP,
    }, Math.max(1, Math.ceil(input.width * k)), Math.max(1, Math.ceil(input.height * k)))
    // Мягкость — σ размытия в половинах единиц слоя: при 28 переплёт ещё читается
    const sigma = v.soft * 0.5 * px * k
    const near = ctx.blur(mask, sigma)
    const far = v.softGrow > 0 ? ctx.blur(mask, sigma * (1 + v.softGrow * 3)) : near
    const spill = v.shadow > 0 ? ctx.blur(mask, Math.max(sigma * 4, scale * px * k * 0.35)) : near
    // Радуга: сдвиг поперёк лучей в долях цели
    const shift = v.prism * scale * 0.035
    // К окну по лучам: ось Y окна после скоса и поворота, в единицах слоя (Y вверх) и в долях цели (Y вниз)
    const tw = [-v.skew * Math.cos(a) + Math.sin(a), v.skew * Math.sin(a) + Math.cos(a)]
    const tl = Math.hypot(tw[0], tw[1]) || 1
    const uv = (x: number, y: number, len: number) => [x / tl * len / box[0] * ctx.rect[2], -y / tl * len / box[1] * ctx.rect[3]]
    const obj = ctx.objects && Math.round(v.objects) === 1 ? ctx.objects : undefined
    const edge = 6 * px
    const objUniforms: Record<string, FxUniform> = obj
      ? { uObjOn: 1, uObj: obj, uObjSoft: ctx.blur(obj, v.objSoft * 0.5 * px), uObjEdge: ctx.blur(obj, edge), uCast: uv(tw[0], tw[1], v.objLength),
          uToWindow: [tw[0] / tl, -tw[1] / tl], uEdge: [edge / input.width, edge / input.height], uObjLight: v.objLight, uObjShadow: v.objShadow, uObjVolume: v.objVolume }
      : { uObjOn: 0, uObj: input, uObjSoft: input, uObjEdge: input, uCast: [0, 0], uToWindow: [0, 0], uEdge: [0, 0], uObjLight: 0, uObjShadow: 0, uObjVolume: 0 }
    return ctx.pass(COMPOSE, {
      uInput: input, uNear: near, uFar: far, uSpill: spill, ...common, ...objUniforms,
      uAmount: v.amount, uLight: v.light, uShadow: v.shadow, uLightColor: v.lightColor, uShadowColor: v.shadowColor,
      uPrism: [Math.cos(a) * shift / box[0] * ctx.rect[2], Math.sin(a) * shift / box[1] * ctx.rect[3]],
      uGrowSpan: nature(v) ? 0.3 : 0.5,
      uClouds: v.clouds, uCloudAll: 1 - v.clouds * (0.5 + 0.5 * noise1(phase('cloudRate'), seed, 3)) * 0.6,
      uCloudShift: fold('cloudRate', PERIOD), uCloudSize: Math.min(box[0], box[1]) * 0.8,
    })
  },
}
