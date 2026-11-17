/// Общее у фонов C2–C5: шум, полоса со сглаживанием, затухание, зерно и сборка поверх слоя.
/// «Весь слой» кладёт рисунок на рамку слоя и виден без заливки; «По заливке» — только внутри силуэта, цвет слоя под рисунком.
import { HASH_GLSL } from './noiseGlsl'
import type { EffectParam, FxContext, FxImage, FxUniform, FxValues } from './types'

/** Ставится первой строкой шейдера фона: дальше доступны q, p (единицы слоя от центра, ось Y вверх) через bgPoint. */
export const BG_GLSL = /* glsl */ `
${HASH_GLSL}
uniform sampler2D uInput;
uniform vec4 uRect;
uniform vec2 uBox;
uniform float uPx, uAmount, uFade;
uniform int uWhere, uMask;
uniform uint uSeed;
vec2 bgQ() { return (vUv - uRect.xy) / uRect.zw; }
vec2 bgPoint(vec2 q) { return vec2(q.x - 0.5, 0.5 - q.y) * uBox; }
float cellRand(ivec2 c, uint salt) {
  return hash01(pcg(uvec3(uint(c.x), uint(c.y), uSeed * 747796405u + salt)).x);
}
// Плавный шум 0..1. period > 0 — повторяется по X через period ячеек: фазу движения можно сворачивать.
float vnoiseP(vec2 x, uint salt, int period) {
  ivec2 i = ivec2(floor(x));
  vec2 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  int i0 = period > 0 ? (i.x % period + period) % period : i.x;
  int i1 = period > 0 ? (i0 + 1) % period : i.x + 1;
  return mix(mix(cellRand(ivec2(i0, i.y), salt), cellRand(ivec2(i1, i.y), salt), f.x),
             mix(cellRand(ivec2(i0, i.y + 1), salt), cellRand(ivec2(i1, i.y + 1), salt), f.x), f.y);
}
float vnoise(vec2 x, uint salt) { return vnoiseP(x, salt, 0); }
float fbm(vec2 x, uint salt) {
  float s = 0.0, a = 0.5;
  for (int k = 0; k < 4; k++) { s += a * vnoise(x, salt + uint(k) * 97u); x = x * 2.0 + 17.0; a *= 0.5; }
  return s / 0.9375;
}
// Полоса полуширины hw на расстоянии d при пикселе px: тоньше пикселя — пиксельная, но бледнее, без ряби.
float band(float d, float hw, float px) {
  float h = max(hw, px * 0.5);
  return (1.0 - smoothstep(h - px * 0.5, h + px * 0.5, d)) * min(1.0, hw / h);
}
float bgFade(vec2 q) {
  vec2 c = q - 0.5;
  float f = 1.0;
  if (uMask == 1) f = 1.0 - smoothstep(0.15, 0.72, length(c * vec2(uBox.x / uBox.y, 1.0)) / max(1.0, uBox.x / uBox.y));
  else if (uMask == 2) f = smoothstep(0.0, 0.85, q.y);
  else if (uMask == 3) f = smoothstep(0.0, 0.85, 1.0 - q.y);
  else if (uMask == 4) f = 1.0 - smoothstep(0.2, 0.5, max(abs(c.x), abs(c.y)));
  return mix(1.0, f, uFade);
}
// Зерно привязано к пикселю цели в рамке слоя: неподвижно и снимает полосы на плавных переходах.
float bgGrain(vec2 q) {
  ivec2 c = ivec2(floor(q * uBox * uPx));
  return hash01(pcg(uvec3(uint(c.x), uint(c.y), uSeed + 0x51f3u)).x) - 0.5;
}
void bgOut(vec4 base, vec3 color, float cover) {
  cover = clamp(cover, 0.0, 1.0) * uAmount;
  vec3 rgb = base.a > 0.0 ? base.rgb / base.a : vec3(0.0);
  if (uWhere == 1) { o = vec4(mix(rgb, color, cover) * base.a, base.a); return; }
  vec2 q = bgQ();
  cover *= float(all(greaterThanEqual(q, vec2(0.0))) && all(lessThanEqual(q, vec2(1.0))));
  o = vec4(clamp(color, 0.0, 1.0) * cover, cover) + base * (1.0 - cover);
}`

export const whereParam = (group: Partial<EffectParam>): EffectParam => ({
  key: 'where', label: 'Где', type: 'select', def: 0, options: ['Весь слой', 'По заливке'].map((label, value) => ({ value, label })), ...group,
} as EffectParam)

export const maskParams = (group: Partial<EffectParam>, def = 0): EffectParam[] => [
  { key: 'mask', label: 'Затухание', type: 'select', def, options: ['Нет', 'К краям', 'Вверх', 'Вниз', 'Рамкой'].map((label, value) => ({ value, label })), ...group } as EffectParam,
  { key: 'fade', label: 'Сила затухания', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1, ...group, when: (v: FxValues) => v.mask > 0 } as EffectParam,
]

/** Размер слоя в единицах слоя. */
export const bgBox = (ctx: FxContext, input: FxImage): [number, number] =>
  [ctx.rect[2] * input.width / ctx.pxPerUnit, ctx.rect[3] * input.height / ctx.pxPerUnit]

/** Проход фона с общими юниформами BG_GLSL. */
export function bgPass(ctx: FxContext, input: FxImage, v: FxValues, fragment: string, uniforms: Record<string, FxUniform>) {
  return ctx.pass(fragment, {
    uInput: input, uRect: ctx.rect, uBox: bgBox(ctx, input), uPx: ctx.pxPerUnit, uAmount: v.amount,
    uWhere: Math.round(v.where ?? 0), uMask: Math.round(v.mask ?? 0), uFade: v.fade ?? 0, uSeed: Math.floor(v.seed ?? 0) >>> 0,
    ...uniforms,
  })
}

/** Фаза скорости, свёрнутая по периоду: float шейдера не теряет точность на длинном ролике. */
export const foldPhase = (v: FxValues, key: string, period = 1) => {
  const ph = v[`${key}Phase`] ?? 0
  return ((ph % period) + period) % period
}

/** Цвет #RRGGBB в [r, g, b, 1]. */
export const hex = (s: string): [number, number, number, number] =>
  [parseInt(s.slice(1, 3), 16) / 255, parseInt(s.slice(3, 5), 16) / 255, parseInt(s.slice(5, 7), 16) / 255, 1]
