/// Неровные очаги прожигают слой: огонь, обугленная кайма и свет в прозрачность. Поле порядка общее с «Гуашью».
import { HASH_GLSL, hash01, pcg } from './noiseGlsl'
import type { EffectDef, FxValues } from './types'

export const ORDER_GLSL = /* glsl */ `
uniform vec2 uBox, uSpots[12];
uniform float uScale, uRough, uDMax;
uniform int uCount;
uniform uint uSeed;

float cellRand(ivec2 c, uint seed) { return hash01(pcg(uvec3(uint(c.x), uint(c.y), seed)).x); }
float vnoise(vec2 x, uint seed) {
  ivec2 i = ivec2(floor(x));
  vec2 f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(cellRand(i, seed), cellRand(i + ivec2(1, 0), seed), f.x),
             mix(cellRand(i + ivec2(0, 1), seed), cellRand(i + ivec2(1, 1), seed), f.x), f.y);
}
float fbm(vec2 x, uint seed) {
  float s = 0.0, a = 0.5;
  for (int k = 0; k < 4; k++) { s += a * vnoise(x, seed + uint(k) * 97u); x = x * 2.0 + 17.0; a *= 0.5; }
  return s / 0.9375;
}
float burnOrder(vec2 p) {
  float dMin = 1e20;
  for (int i = 0; i < 12; i++) {
    if (i >= uCount) break;
    dMin = min(dMin, length(p - uSpots[i] * uBox));
  }
  float ord = mix(dMin / uDMax, fbm(p / uScale, uSeed), uRough * 0.6);
  ord += (fbm(p / (uScale * 0.15), uSeed + 149u) - 0.5) * uRough * 0.15;
  return clamp(ord, 0.0, 1.0);
}`

const FRAGMENT = /* glsl */ `
${HASH_GLSL}
${ORDER_GLSL}
uniform sampler2D uInput;
uniform vec4 uRect, uC1, uC2;
uniform float uProgress, uEdge, uChar, uFlicker, uPx;
uniform bool uLightOnly;
void main() {
  vec4 base = texture(uInput, vUv);
  vec2 p = (vUv - uRect.xy) / uRect.zw * uBox;
  float d = (burnOrder(p) - (uProgress * 1.15 - 0.05)) * uDMax;
  float aa = max(0.75 / uPx, fwidth(d) * 0.75);
  float alive = smoothstep(-aa, aa, d);
  float band = uEdge > 0.0 ? 1.0 - smoothstep(uEdge - aa, uEdge + aa, d) : 0.0;
  vec4 fire = mix(uC2, uC1, clamp(d / max(uEdge, 0.001), 0.0, 1.0));
  fire.rgb *= 0.75 + 0.5 * vnoise(p / 8.0 + vec2(uFlicker), uSeed + 331u);
  fire.rgb = clamp(fire.rgb, 0.0, 1.0);
  if (uLightOnly) {
    float a = base.a * alive * band * fire.a;
    o = vec4(fire.rgb * a, a);
    return;
  }
  vec3 rgb = base.a > 0.0 ? base.rgb / base.a : vec3(0.0);
  float coal = uChar > 0.0 ? smoothstep(0.0, uChar, max(0.0, d - uEdge)) : 1.0;
  rgb *= mix(vec3(0.12, 0.07, 0.04), vec3(1.0), coal);
  rgb = mix(rgb, fire.rgb, band * fire.a);
  float a = base.a * alive;
  o = vec4(rgb * a, a);
}`

const COMPOSE = /* glsl */ `
uniform sampler2D uInput, uGlow;
uniform float uGlowMix;
void main() {
  vec4 base = texture(uInput, vUv);
  vec3 rgb = clamp(base.rgb + texture(uGlow, vUv).rgb * uGlowMix, 0.0, 1.0);
  o = vec4(rgb, max(base.a, max(rgb.r, max(rgb.g, rgb.b))));
}`

function progress(v: FxValues) {
  const p = v.auto >= 0.5 ? v.cp : v.p
  return v.dir >= 0.5 ? 1 - p : p
}

const fire = { group: 'Огонь', closed: true }
const spots = { group: 'Очаги', closed: true }

export const burn: EffectDef = {
  type: 'burn', name: 'Сжигание', category: 'Переход', clipProgress: true,
  canvas: { center: { x: 'cx', y: 'cy', place: true } },
  params: [
    { key: 'auto', label: 'По длине слоя', type: 'toggle', def: 1 },
    { key: 'p', label: 'Ход', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, when: v => v.auto < 0.5 },
    { key: 'dir', label: 'Что делает', type: 'select', def: 0, options: ['Исчезает', 'Появляется'].map((label, value) => ({ value, label })) },
    { key: 'spots', label: 'Очагов', type: 'number', min: 1, max: 12, step: 1, digits: 0, def: 4 },
    { key: 'scale', label: 'Размер пятен', type: 'number', min: 20, max: 2000, step: 1, digits: 0, def: 220 },
    { key: 'rough', label: 'Неровность края', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.55 },
    { key: 'edge', label: 'Ширина огня', type: 'number', min: 0, max: 200, step: 1, digits: 0, def: 14 },
    { key: 'char', label: 'Обугливание', type: 'number', min: 0, max: 400, step: 1, digits: 0, def: 40 },
    { key: 'c1', label: 'Цвет огня', type: 'color', def: [1, 0.35, 0.05, 1], ...fire },
    { key: 'c2', label: 'Цвет жара', type: 'color', def: [1, 0.9, 0.55, 1], ...fire },
    { key: 'glow', label: 'Свечение', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.6, ...fire },
    { key: 'flicker', label: 'Мерцание', type: 'number', min: 0, max: 30, step: 0.1, digits: 1, unit: '/с', def: 6, rate: true, ...fire },
    { key: 'point', label: 'Из точки', type: 'toggle', def: 0, ...spots },
    { key: 'cx', label: 'Точка X', type: 'percent', min: -1, max: 2, step: 0.005, digits: 0, def: 0.5, ...spots, when: v => v.point >= 0.5 },
    { key: 'cy', label: 'Точка Y', type: 'percent', min: -1, max: 2, step: 0.005, digits: 0, def: 0.5, ...spots, when: v => v.point >= 0.5 },
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...spots },
  ],
  presets: [
    { label: 'Обычный', values: {} },
    { label: 'Из точки', values: { point: 1 } },
    { label: 'Мелкие искры', values: { spots: 12, scale: 90, rough: 0.8 } },
    { label: 'Синее пламя', values: { c1: [0.1, 0.4, 1, 1], c2: [0.7, 0.95, 1, 1] } },
    { label: 'Бумага', values: { char: 90, edge: 6, glow: 0.3 } },
    { label: 'Чистый край', values: { rough: 0.15, char: 0 } },
  ],
  neutral: v => progress(v) <= 0,
  animated: v => progress(v) > 0 && progress(v) < 1 && (v.auto >= 0.5 || v.flicker > 0),
  pad: v => v.glow > 0 ? v.edge * 4 + 2 : 0,
  render(ctx, input, v) {
    const p = progress(v)
    if (p <= 0) return input
    if (p >= 1) return ctx.pass('void main() { o = vec4(0.0); }', { uInput: input })
    const box = [ctx.rect[2] * input.width / ctx.pxPerUnit, ctx.rect[3] * input.height / ctx.pxPerUnit]
    const seed = Math.floor(v.seed) >>> 0
    const count = v.point >= 0.5 ? 1 : Math.max(1, Math.min(12, Math.round(v.spots)))
    const centers = Array.from({ length: 12 }, (_, i) => {
      const h = pcg(i, seed, 1987)
      return v.point >= 0.5 ? [v.cx, v.cy] : [hash01(h[0]), hash01(h[1])]
    }).flat()
    const uniforms = {
      uInput: input, uRect: ctx.rect, uBox: box, uSpots: centers, uCount: count, uSeed: seed,
      uDMax: Math.max(1, Math.hypot(...box) / Math.sqrt(count)), uScale: Math.max(1, v.scale), uRough: v.rough,
      uProgress: p, uEdge: v.edge, uChar: v.char, uC1: [...v.c1], uC2: [...v.c2],
      uFlicker: (v.flickerPhase ?? 0) % 64, uPx: ctx.pxPerUnit,
    }
    const result = ctx.pass(FRAGMENT, { ...uniforms, uLightOnly: false })
    if (v.glow <= 0 || v.edge <= 0) return result
    const light = ctx.pass(FRAGMENT, { ...uniforms, uLightOnly: true })
    const glow = ctx.blur(light, v.edge * 1.5 * ctx.pxPerUnit)
    return ctx.pass(COMPOSE, { uInput: result, uGlow: glow, uGlowMix: v.glow })
  },
}
