/// Переход: эффект проступает из пустоты и уходит, открывая картинку. Общий для всех эффектов, анимируется ключами.
/// «Появление» — впереди фронта пусто, у корректирующего слоя и фона там кадр без эффекта. «Снятие» — позади фронта картинка без эффекта.
/// Порядок точки у обоих ходов один, поэтому снятие идёт следом за появлением тем же рисунком.
/// Эффект с ячейками (ASCII, Пиксели) ведёт переход сам, по своим ячейкам; остальным его делает FxRunner одним проходом после эффекта.
import { HASH_GLSL } from './noiseGlsl'
import type { EffectParam, FxContext, FxImage, FxUniform, FxValues } from './types'

const group = { group: 'Переход', closed: true }
const SCATTER = 3
/** Рисунки по карте глубины видео и фото: ближнее первым и дальнее первым (`lib/depthMap.ts`) */
export const REVEAL_NEAR = 5
export const REVEAL_FAR = 6

export const REVEAL_PARAMS: EffectParam[] = [
  { key: 'rvIn', label: 'Появление', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1, ...group },
  { key: 'rvOut', label: 'Снятие', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...group },
  { key: 'rvPattern', label: 'Рисунок', type: 'select', min: 0, max: 6, def: 0, options: ['Волна', 'Из центра', 'К центру', 'Россыпь', 'Пятна', 'Ближнее первым', 'Дальнее первым'].map((label, value) => ({ value, label })), ...group },
  { key: 'rvAngle', label: 'Направление', type: 'angle', step: 1, digits: 0, def: 0, ...group, when: (v) => Math.round(v.rvPattern) === 0 },
  { key: 'rvSoft', label: 'Мягкость', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.3, ...group },
  { key: 'rvRough', label: 'Неровность', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.3, ...group, when: (v) => Math.round(v.rvPattern) !== SCATTER },
]

/** Шаг без ключей перехода (размытие из анимации появления) — без перехода. */
export const revealOn = (v: FxValues) => (v.rvIn ?? 1) < 1 || (v.rvOut ?? 0) > 0
/** Переход идёт по карте глубины слоя: ей нужен кадр карты. */
export const revealByDepth = (v: FxValues) => revealOn(v) && Math.round(v.rvPattern ?? 0) >= REVEAL_NEAR
/** Слой ещё не появился целиком: такой шаг нельзя пропустить, даже если сам эффект ничего не делает. */
export const revealHides = (v: FxValues) => (v.rvIn ?? 1) < 1

/**
 * После HASH_GLSL. revealOrder(q, r): когда точка проходит фронт, 0 — первой, 1 — последней. q — точка в долях слоя, строки сверху вниз;
 * r — своё случайное 0…1 у точки или ячейки. revealLocal(t, order): ход точки 0…1 при общем ходе t.
 * На краях хода точно 0 и 1 у всех точек: фронт начинается за 0 и кончается за 1 на свою ширину.
 */
export const REVEAL_GLSL = /* glsl */ `
uniform float uRvIn, uRvOut, uRvSoft, uRvRough;
uniform int uRvPattern;
uniform vec2 uRvDir, uRvSize;
uniform vec4 uRvRect;
uniform uint uRvSeed;
uniform bool uRvKeep;
uniform sampler2D uRvDepth;
float rvHash(ivec2 c, uint salt) {
  return hash01(pcg(uvec3(uint(c.x), uint(c.y), uRvSeed * 2654435761u + salt * 2246822519u + 374761393u)).x);
}
float rvValue(vec2 x, uint salt) {
  ivec2 i = ivec2(floor(x));
  vec2 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(rvHash(i, salt), rvHash(i + ivec2(1, 0), salt), f.x), mix(rvHash(i + ivec2(0, 1), salt), rvHash(i + ivec2(1, 1), salt), f.x), f.y);
}
float revealOrder(vec2 q, float r) {
  if (uRvPattern == ${SCATTER}) return r;
  vec2 p = (q - 0.5) * uRvSize;
  float b;
  if (uRvPattern == 0) b = dot(p, uRvDir) / max(dot(abs(uRvDir), uRvSize), 1e-6) + 0.5;
  else if (uRvPattern < ${SCATTER}) {
    b = length(p) / max(length(uRvSize) * 0.5, 1e-6);
    if (uRvPattern == 2) b = 1.0 - b;
  } else if (uRvPattern >= ${REVEAL_NEAR}) {
    // По карте глубины: фронт идёт сквозь сцену
    b = texture(uRvDepth, uRvRect.xy + clamp(q, 0.0, 1.0) * uRvRect.zw).r;
    if (uRvPattern == ${REVEAL_FAR}) b = 1.0 - b;
  } else {
    vec2 x = q * uRvSize * 3.0;
    b = smoothstep(0.2, 0.8, 0.65 * rvValue(x, 11u) + 0.35 * rvValue(x * 2.0 + 17.0, 13u));
  }
  return (clamp(b, 0.0, 1.0) + r * uRvRough) / (1.0 + uRvRough);
}
float revealLocal(float t, float order) {
  float s = max(uRvSoft, 1e-3);
  return clamp((t * (1.0 + s) - order) / s, 0.0, 1.0);
}
// Случайное у точки без своих ячеек: у россыпи — квадраты слоя, иначе плавный шум, чтобы край фронта не рассыпался в зерно
float revealNoise(vec2 q) {
  vec2 x = q * uRvSize;
  if (uRvPattern == ${SCATTER}) return rvHash(ivec2(floor(x * 24.0)), 5u);
  return rvValue(x * 9.0, 7u);
}`

const MIX = /* glsl */ `
${HASH_GLSL}
uniform sampler2D uFrom, uTo;
${REVEAL_GLSL}
void main() {
  vec4 a = texture(uFrom, vUv), b = texture(uTo, vUv);
  vec2 q = (vUv - uRvRect.xy) / uRvRect.zw;
  // У россыпи вся клетка — одна точка: квадраты уходят целиком
  vec2 at = uRvPattern == ${SCATTER} ? (floor(q * uRvSize * 24.0) + 0.5) / (uRvSize * 24.0) : q;
  float order = revealOrder(at, revealNoise(q));
  // Края хода выбором, а не mix: b + (a − b) · 1 не всегда ровно a
  float take = smoothstep(0.0, 1.0, revealLocal(uRvOut, order));
  vec4 c = take >= 1.0 ? a : mix(b, a, take);
  float show = smoothstep(0.0, 1.0, revealLocal(uRvIn, order));
  o = uRvKeep ? (show <= 0.0 ? a : mix(a, c, show)) : c * show;
}`

export function revealUniforms(ctx: FxContext, v: FxValues, input: FxImage): Record<string, FxUniform> {
  const w = ctx.rect[2] * input.width
  const h = ctx.rect[3] * input.height
  const m = Math.max(w, h, 1e-6)
  const a = ((v.rvAngle ?? 0) * Math.PI) / 180
  // Рисунок по глубине у слоя без карты (текст, фигура, кадр ещё не посчитан) — волной
  const depth = revealByDepth(v) && ctx.depthMap ? ctx.depthMap() : undefined
  const pattern = Math.round(v.rvPattern ?? 0)
  return {
    uRvIn: v.rvIn ?? 1,
    uRvOut: v.rvOut ?? 0,
    uRvSoft: v.rvSoft ?? 0.3,
    uRvRough: Math.round(v.rvPattern ?? 0) === SCATTER ? 0 : (v.rvRough ?? 0.3),
    uRvPattern: pattern >= REVEAL_NEAR && !depth ? 0 : pattern,
    uRvDepth: depth ?? input,
    uRvDir: [Math.cos(a), Math.sin(a)],
    uRvSize: [w / m, h / m],
    uRvRect: ctx.rect,
    uRvSeed: Math.floor(v.seed ?? 0) >>> 0,
    uRvKeep: ctx.beneath,
  }
}

/** Переход для эффекта без своих ячеек: from — вход шага, to — его результат. */
export const revealMix = (ctx: FxContext, from: FxImage, to: FxImage, v: FxValues) =>
  ctx.pass(MIX, { uFrom: from, uTo: to, ...revealUniforms(ctx, v, from) })
