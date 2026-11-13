/// «Старая плёнка»: кадр гуляет в рамке, свет дышит, зерно кипит, пробегают царапины и пылинки, цвет выцвел.
/// Движение своё, по смыслу плёнки: всё случайное — от номера кадра плёнки (накопленная фаза «Частоты смены»), а не проекта.
/// Размеры — от короткой стороны слоя (кадр Full HD — 1): на любом слое и при любом качестве кадра плёнка та же, только чётче.
import { hash01, HASH_GLSL, pcg } from './noiseGlsl'
import type { EffectDef, EffectParam, FxImage, FxValues } from './types'
import { VIGNETTE_GLSL, VIGNETTE_PARAMS, vignetteOn, vignetteUniforms } from './vignette'

const SALT_WEAVE = 0x77ea5e
const SALT_DRIFT = 0x0d21f7
const SALT_LIGHT = 0x11647

/** Масштаб плёнки: короткая сторона слоя относительно кадра Full HD. */
const filmScale = (box: { width: number; height: number }) => Math.max(1e-3, Math.min(box.width, box.height) / 1080)

/** Размах дрожания кадра в единицах слоя: по вертикали вдвое больше, так гуляет плёнка в фильмовом канале. */
const weaveAmp = (v: FxValues, box: { width: number; height: number }): [number, number] => {
  const k = v.weave * filmScale(box) * 1080
  return [k * 0.0035, k * 0.007]
}

const smooth = (t: number) => t * t * (3 - 2 * t)
const pair = (a: number, b: number, salt: number): [number, number] => {
  const h = pcg(a >>> 0, b >>> 0, salt)
  return [hash01(h[0]) * 2 - 1, hash01(h[1]) * 2 - 1]
}

/** Положение кадра плёнки в долях размаха: рывок от номера кадра и медленный дрейф через несколько кадров. Внутри кадра плёнки не меняется. */
function weaveAt(step: number, seed: number): [number, number] {
  const j = pair(step, seed, SALT_WEAVE)
  const k = step / 6
  const n = Math.floor(k)
  const f = smooth(k - n)
  const a = pair(n, seed, SALT_DRIFT)
  const b = pair(n + 1, seed, SALT_DRIFT)
  return [0.6 * j[0] + 0.4 * (a[0] + (b[0] - a[0]) * f), 0.6 * j[1] + 0.4 * (a[1] + (b[1] - a[1]) * f)]
}

/** Яркость света: значение от кадра плёнки, к концу кадра слегка перетекает в следующее. */
function lightAt(phase: number, seed: number) {
  const n = Math.floor(phase + 1e-6)
  const f = Math.max(0, phase - n)
  const w = smooth(Math.min(1, Math.max(0, (f - 0.6) / 0.4)))
  const a = pair(n, seed, SALT_LIGHT)[0]
  const b = pair(n + 1, seed, SALT_LIGHT)[0]
  return a + (b - a) * w
}

/**
 * Дрожание кадра. Сплошной слой (видео, фото, кадр под корректирующим) увеличен ровно на размах и обрезан своим краем:
 * картинка гуляет в рамке, край не оголяется. Прозрачный (текст, фигура) едет вместе с альфой, запас — размах.
 */
const WEAVE = /* glsl */ `
uniform sampler2D uInput;
uniform vec4 uRect;
uniform vec2 uShift, uZoom;
uniform bool uSolid;
void main() {
  if (uSolid) {
    vec2 c = uRect.xy + uRect.zw * 0.5;
    o = texture(uInput, c + (vUv - c) / uZoom - uShift) * texture(uInput, vUv).a;
  } else {
    o = texture(uInput, vUv - uShift);
  }
}`

/** Яркое для ореола: тёплое, мягкий порог. */
const BRIGHT = /* glsl */ `
uniform sampler2D uInput;
void main() {
  vec4 b = texture(uInput, vUv);
  vec3 c = b.a > 0.0 ? b.rgb / b.a : vec3(0.0);
  float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
  o = vec4(c * vec3(1.0, 0.55, 0.28) * smoothstep(0.55, 1.0, y) * b.a, b.a);
}`

const final = (masked: boolean) => /* glsl */ `
${HASH_GLSL}
${masked ? VIGNETTE_GLSL : ''}
uniform sampler2D uInput, uBase, uHalo;
uniform vec4 uRect;
uniform vec2 uBox;
uniform float uPx, uS, uMix, uFade, uWarmth, uHalation, uEdges, uLight, uGrain, uGrainSize, uScratches, uDust;
uniform int uLook;
uniform bool uHasHalo;
uniform uint uStep, uSeed;

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// Цвет: поднятый чёрный и ниже контраст, теплота, вид. Всё — умножение на яркость и смешение с ней: тени не уходят в цвет
vec3 grade(vec3 c) {
  if (uFade > 0.0) {
    c = vec3(0.11 * uFade) + c * (1.0 - 0.17 * uFade);
    c = mix(vec3(luma(c)), c, 1.0 - 0.3 * uFade);
  }
  if (uWarmth != 0.0) c *= vec3(1.0 + 0.07 * uWarmth, 1.0 + 0.01 * uWarmth, 1.0 - 0.1 * uWarmth);
  float y = luma(c);
  if (uLook == 1) c = y * vec3(1.0, 0.86, 0.66);
  if (uLook == 2) c = vec3(y);
  if (uLook == 3) c = mix(vec3(y), c, 0.55) * vec3(0.88, 0.97, 1.0);
  return c;
}

float noise1(float t, uint salt) {
  float i = floor(t);
  float f = t - i;
  float a = hash01(pcg(uvec3(uint(int(i)), salt, 0x3c6ef372u)).x);
  float b = hash01(pcg(uvec3(uint(int(i) + 1), salt, 0x3c6ef372u)).x);
  return mix(a, b, f * f * (3.0 - 2.0 * f));
}

// Царапины: до 8 вертикальных штрихов. Каждый живёт несколько кадров плёнки, с наклоном, изгибом, обрывами и своей яркостью.
// x — светлые, y — тёмные
vec2 scratches(vec2 p, float px) {
  vec2 acc = vec2(0.0);
  float yn = p.y / uBox.y;
  for (int i = 0; i < 8; i++) {
    uvec3 own = pcg(uvec3(uint(i), uSeed, 0x5c7a1u));
    uint life = 3u + own.x % 5u;
    uint t = uStep + own.y % life;
    uint age = t % life;
    uvec3 h = pcg(uvec3(uint(i), t / life, uSeed ^ 0x2f1du));
    if (hash01(h.x) >= uScratches * 0.9) continue;
    uvec3 g = pcg(h + uvec3(7u, 11u, 13u));
    float x = hash01(h.y) * uBox.x
      + (hash01(h.z) - 0.5) * 0.08 * uBox.y * (yn - 0.5)
      + (hash01(g.x) - 0.5) * 0.012 * uBox.y * sin(3.14159 * yn * (0.6 + hash01(g.y)) + hash01(g.z) * 6.28)
      + float(age) * (hash01(g.y) - 0.5) * 3.0 * uS;
    // Ширина в единицах слоя, но не тоньше пикселя цели: иначе в мелком превью царапина пропадёт
    float w = max((0.5 + 1.3 * hash01(g.x)) * uS, px);
    float d = (p.x - x) / w;
    float a = exp(-2.0 * d * d);
    a *= smoothstep(0.28, 0.5, noise1(yn * (5.0 + 12.0 * hash01(h.x)) + 40.0 * hash01(g.z), h.z));
    a *= 0.35 + 0.65 * hash01(g.y ^ h.x);
    if (hash01(g.z ^ 0x9e37u) < 0.3) acc.y = max(acc.y, a);
    else acc.x = max(acc.x, a);
  }
  return acc;
}

// Пыль и волоски: в крупной клетке с вероятностью от «Пыли» пятнышко неправильной формы или изогнутый волосок. Живёт один кадр плёнки
vec2 dust(vec2 p, float px) {
  float cell = 110.0 * uS;
  ivec2 c0 = ivec2(floor(p / cell));
  vec2 acc = vec2(0.0);
  for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) {
    ivec2 c = c0 + ivec2(dx, dy);
    uvec3 h = pcg(uvec3(uint(c.x), uint(c.y), uStep * 747796405u + uSeed * 2891336453u + 17u));
    if (hash01(h.x) >= uDust * 0.16) continue;
    uvec3 g = pcg(h + uvec3(0x51u, 0x73u, 0x95u));
    vec2 q = p - (vec2(c) + vec2(hash01(h.y), hash01(h.z))) * cell;
    float a;
    if (hash01(g.x) < 0.78) {
      // Пятнышко: радиус гуляет по углу. Угол — через степени единичного вектора, без atan
      float len = length(q);
      vec2 u = len > 1e-6 ? q / len : vec2(1.0, 0.0);
      float c2 = u.x * u.x - u.y * u.y, s2 = 2.0 * u.x * u.y;
      float c3 = u.x * (4.0 * u.x * u.x - 3.0), s3 = u.y * (3.0 - 4.0 * u.y * u.y);
      uvec3 k = pcg(g + uvec3(3u));
      float r = (0.8 + 4.0 * hash01(g.y)) * uS * (1.0 + 0.22 * ((hash01(k.x) * 2.0 - 1.0) * c3 + (hash01(k.y) * 2.0 - 1.0) * s3) + 0.14 * ((hash01(k.z) * 2.0 - 1.0) * c2 + (hash01(g.z) * 2.0 - 1.0) * s2));
      a = clamp(0.5 - (len - max(r, 0.5 * px)) / (1.3 * px), 0.0, 1.0) * (0.6 + 0.4 * hash01(k.x ^ k.y));
    } else {
      // Независимые ручки Безье дают асимметричные дуги, крючки и S-изгибы вместо одинаковых полумесяцев
      uvec3 k = pcg(g + uvec3(19u, 31u, 47u));
      float len = (18.0 + 76.0 * hash01(g.y)) * uS;
      float a0 = hash01(g.z) * 6.2831853;
      vec2 dir = vec2(cos(a0), sin(a0));
      vec2 v = vec2(dot(q, dir), dot(q, vec2(-dir.y, dir.x)));
      vec2 p0 = vec2(-0.5 * len, 0.0), p3 = vec2(0.5 * len, 0.0);
      vec2 p1 = len * vec2(-0.6 + 0.75 * hash01(k.x), (hash01(k.y) - 0.5) * 1.8);
      vec2 p2 = len * vec2(0.6 - 0.75 * hash01(k.x ^ g.x), (hash01(k.z) - 0.5) * 1.8);
      vec2 lo = min(min(p0, p1), min(p2, p3)) - 2.0 * max(uS, px);
      vec2 hi = max(max(p0, p1), max(p2, p3)) + 2.0 * max(uS, px);
      if (any(lessThan(v, lo)) || any(greaterThan(v, hi))) continue;
      float d2 = dot(v - p0, v - p0), along = 0.0;
      vec2 prev = p0;
      for (int j = 1; j <= 12; j++) {
        float t = float(j) / 12.0, s = 1.0 - t;
        vec2 next = s * s * s * p0 + 3.0 * s * t * (s * p1 + t * p2) + t * t * t * p3;
        vec2 seg = next - prev;
        float f = clamp(dot(v - prev, seg) / max(dot(seg, seg), 1e-6), 0.0, 1.0);
        vec2 delta = v - prev - f * seg;
        float dd = dot(delta, delta);
        if (dd < d2) { d2 = dd; along = (float(j - 1) + f) / 12.0; }
        prev = next;
      }
      float thick = (0.25 + 0.45 * hash01(k.x ^ k.y)) * uS * (0.45 + 0.55 * sin(3.14159265 * along));
      a = clamp(0.5 - (sqrt(d2) - max(thick, 0.5 * px)) / px, 0.0, 1.0);
      a *= smoothstep(0.0, 0.04, along) * smoothstep(0.0, 0.08, 1.0 - along) * (0.5 + 0.4 * hash01(k.z ^ g.y));
    }
    if (hash01(g.x ^ 0x2545u) < 0.7) acc.y = max(acc.y, a);
    else acc.x = max(acc.x, a);
  }
  return acc;
}

float vnoise(vec2 q, uint salt) {
  vec2 i = floor(q);
  vec2 f = q - i;
  ivec2 c = ivec2(i);
  float a = hash01(pcg(uvec3(uint(c.x), uint(c.y), salt)).x);
  float b = hash01(pcg(uvec3(uint(c.x + 1), uint(c.y), salt)).x);
  float d = hash01(pcg(uvec3(uint(c.x), uint(c.y + 1), salt)).x);
  float e = hash01(pcg(uvec3(uint(c.x + 1), uint(c.y + 1), salt)).x);
  vec2 s = f * f * (3.0 - 2.0 * f);
  return mix(mix(a, b, s.x), mix(d, e, s.x), s.y);
}

void main() {
  vec4 src = texture(uInput, vUv);
  vec4 b = texture(uBase, vUv);
  float amount = ${masked ? 'uMix * vignette(vUv)' : 'uMix'};
  if (b.a <= 0.0) { o = src + (b - src) * amount; return; }
  vec3 c0 = b.rgb / b.a;
  vec3 c = c0;
  vec2 p = (vUv - uRect.xy) * vec2(textureSize(uInput, 0)) / uPx;
  float px = 1.0 / uPx;
  if (uHasHalo) c = 1.0 - (1.0 - c) * (1.0 - clamp(texture(uHalo, vUv).rgb * uHalation * 1.3, 0.0, 1.0));
  c = grade(c);
  if (uLight != 1.0) c *= uLight;
  if (uEdges > 0.0) {
    vec2 e = (p / uBox - 0.5) * 2.0;
    float r = length(e * vec2(1.0, 0.92));
    c *= 1.0 - uEdges * 0.6 * smoothstep(0.45, 1.45, r);
  }
  if (uScratches > 0.0) {
    vec2 s = scratches(p, px);
    c = mix(c, vec3(0.97, 0.95, 0.9), s.x * 0.7);
    c *= 1.0 - s.y * 0.55;
  }
  if (uDust > 0.0) {
    vec2 d = dust(p, px);
    c = mix(c, vec3(0.95, 0.94, 0.9), d.x * 0.8);
    c *= 1.0 - d.y * 0.85;
  }
  if (uGrain > 0.0) {
    float g = uGrainSize * uS;
    vec2 q = p / g;
    uint salt = uStep * 2654435761u + uSeed;
    // Две сетки, вторая повёрнута и мельче: зерно не складывается в клетку
    float n = mix(vnoise(q, salt), vnoise(mat2(0.8, 0.6, -0.6, 0.8) * q * 1.7 + 31.7, salt ^ 0x68e31da4u), 0.45) - 0.5;
    vec3 tint = vec3(hash01(pcg(uvec3(uint(int(floor(q.x))), uint(int(floor(q.y))), salt ^ 0x1b873593u)).x) - 0.5);
    // Зерно мельче пикселя цели усредняется в пикселе: разброс падает, превью не зернистее экспорта
    float k = uGrain * 0.5 * min(1.0, g * uPx) * mix(0.3, 1.0, 4.0 * clamp(luma(c), 0.0, 1.0) * (1.0 - clamp(luma(c), 0.0, 1.0)));
    c += (vec3(n) + 0.15 * tint) * k;
  }
  c = clamp(c, 0.0, 1.0);
  // Прибавка к исходному: при нулях кадр прежний до бита
  vec4 r = vec4(b.rgb + (c - c0) * b.a, b.a);
  o = src + (r - src) * amount;
}`

const FINAL = final(false)
const FINAL_VIGNETTE = final(true)

const color = { group: 'Цвет', closed: true }

const PARAMS: EffectParam[] = [
  { key: 'mix', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
  { key: 'look', label: 'Вид', type: 'select', min: 0, max: 3, def: 0, options: [{ value: 0, label: 'Цветная' }, { value: 1, label: 'Сепия' }, { value: 2, label: 'Чёрно-белая' }, { value: 3, label: 'Холодная' }] },
  { key: 'rate', label: 'Частота смены', type: 'number', min: 0, max: 30, step: 1, digits: 1, unit: '/с', def: 18, rate: true },
  { key: 'weave', label: 'Дрожание кадра', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.25 },
  { key: 'lightFlicker', label: 'Мерцание света', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.25 },
  { key: 'grain', label: 'Зерно', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.35 },
  { key: 'grainSize', label: 'Размер зерна', type: 'number', min: 0.5, max: 4, step: 0.1, digits: 1, def: 1.2 },
  { key: 'scratches', label: 'Царапины', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.25 },
  { key: 'dust', label: 'Пыль и волоски', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.3 },
  { key: 'fade', label: 'Выцветание', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.35, ...color },
  { key: 'warmth', label: 'Теплота', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0.15, ...color },
  { key: 'soft', label: 'Мягкость', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.15, ...color },
  { key: 'halation', label: 'Ореол', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.2, ...color },
  { key: 'edges', label: 'Тёмные края', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.3, ...color },
  { key: 'seed', label: 'Зерно случайности', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1 },
  ...VIGNETTE_PARAMS,
]

export const film: EffectDef = {
  type: 'film',
  name: 'Старая плёнка',
  category: 'Стилизация',
  canvas: { vignette: true },
  params: PARAMS,
  pad: (v, box) => (v.mix > 0 ? Math.max(...weaveAmp(v, box)) : 0),
  animated: (v) => v.mix > 0 && v.rate > 0 && (v.weave > 0 || v.lightFlicker > 0 || v.grain > 0 || v.scratches > 0 || v.dust > 0),
  render(ctx, input, v) {
    if (v.mix <= 0) return input
    const W = input.width
    const H = input.height
    const px = ctx.pxPerUnit
    const [, , rw, rh] = ctx.rect
    const box = { width: (rw * W) / px, height: (rh * H) / px }
    const s = filmScale(box)
    const phase = v.ratePhase ?? 0
    const step = Math.floor(phase + 1e-6)
    const seed = Math.floor(v.seed)
    let base: FxImage = input
    if (v.weave > 0) {
      const [ax, ay] = weaveAmp(v, box)
      const [wx, wy] = weaveAt(step, seed)
      base = ctx.pass(WEAVE, {
        uInput: input,
        uRect: ctx.rect,
        uShift: [(wx * ax * px) / W, (wy * ay * px) / H],
        uZoom: [1 + (2 * ax) / box.width, 1 + (2 * ay) / box.height],
        uSolid: ctx.solid,
      })
    }
    // Под виньеткой исходник уже сдвинут: смешение с неподвижным кадром дало бы двойной контур.
    const masked = vignetteOn(v)
    const source = masked ? base : input
    if (v.soft > 0) base = ctx.blur(base, v.soft * 1.6 * s * px)
    const halo = v.halation > 0 ? ctx.blur(ctx.pass(BRIGHT, { uInput: base }), 14 * s * px) : null
    return ctx.pass(masked ? FINAL_VIGNETTE : FINAL, {
      uInput: source,
      uBase: base,
      uHalo: halo ?? base,
      uHasHalo: !!halo,
      uRect: ctx.rect,
      uBox: [box.width, box.height],
      uPx: px,
      uS: s,
      uMix: v.mix,
      uFade: v.fade,
      uWarmth: v.warmth,
      uHalation: v.halation,
      uEdges: v.edges,
      uLight: v.lightFlicker > 0 ? 1 + 0.14 * v.lightFlicker * lightAt(phase, seed) : 1,
      uGrain: v.grain,
      uGrainSize: v.grainSize,
      uScratches: v.scratches,
      uDust: v.dust,
      uLook: Math.round(v.look),
      uStep: step >>> 0,
      uSeed: seed >>> 0,
      ...(masked ? vignetteUniforms(ctx, v, input) : {}),
    })
  },
}
