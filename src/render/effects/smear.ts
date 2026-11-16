/// Смаз от линии старта: полосатая выборка назад по направлению и мягкий хвост, не затрагивающий чистую часть слоя.
import type { EffectDef, FxContext, FxImage } from './types'
import { HASH_GLSL } from './noiseGlsl'

const FIELD = /* glsl */ `
uniform vec4 uRect;
uniform vec2 uBox, uDir, uCenter;
uniform int uForm;
uniform float uStart, uRamp;
uniform bool uWhole;

float strength(vec2 p) {
  if (uWhole) return 1.0;
  float s = uForm == 0
    ? dot(p - uBox * 0.5, uDir) / max(dot(abs(uDir), uBox), 1e-4) + 0.5
    : length(p - uCenter * uBox) / max(length(uBox) * 0.5, 1e-4);
  float ramp = max(uRamp, 1e-6);
  return smoothstep(uStart - ramp * 0.5, uStart + ramp * 0.5, s);
}
`

const FRAGMENT = /* glsl */ `
${HASH_GLSL}
uniform sampler2D uInput;
uniform float uLength, uFade, uStreak, uStreakSize, uWobble, uPx;
uniform uint uSeed;
${FIELD}

float cellRand(ivec2 c, uint seed) {
  return hash01(pcg(uvec3(uint(c.x), uint(c.y), seed)).x);
}
float vnoise(vec2 p) {
  ivec2 i = ivec2(floor(p));
  vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(cellRand(i, uSeed), cellRand(i + ivec2(1, 0), uSeed), f.x),
             mix(cellRand(i + ivec2(0, 1), uSeed), cellRand(i + ivec2(1, 1), uSeed), f.x), f.y);
}
vec4 sampleAt(vec2 p) {
  vec2 uv = uRect.xy + p / uBox * uRect.zw;
  // Прижатый край текстуры иначе тянется бесконечно за пределы цели.
  vec2 coverage = clamp((0.5 - abs(uv - 0.5)) * vec2(textureSize(uInput, 0)) + 0.5, 0.0, 1.0);
  return texture(uInput, uv) * coverage.x * coverage.y;
}
void main() {
  vec2 p = (vUv - uRect.xy) / uRect.zw * uBox;
  float k = strength(p);
  vec2 d = uDir;
  if (uForm != 0) {
    vec2 r = p - uCenter * uBox;
    float radius = length(r);
    if (radius < 1e-4) { o = texture(uInput, vUv); return; }
    d = r / radius;
    if (uForm == 2) d = vec2(-d.y, d.x);
  }
  if (k <= 0.0) { o = texture(uInput, vUv); return; }
  float crossPos = dot(p, vec2(-d.y, d.x)) / uStreakSize;
  float len = uLength * k * mix(1.0, 0.3 + 1.4 * vnoise(vec2(crossPos, 0.0)), uStreak);
  float angle = (vnoise(p / (uStreakSize * 4.0)) - 0.5) * uWobble * 0.8;
  float cs = cos(angle), sn = sin(angle);
  d = vec2(cs * d.x - sn * d.y, sn * d.x + cs * d.y);
  float jitter = cellRand(ivec2(floor(p * uPx)), uSeed + 97u) - 0.5;
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int i = 0; i < 24; i++) {
    float t = float(i) / 23.0;
    float w = pow(max(1.0 - t, 0.0), 1.0 + 3.0 * uFade);
    sum += sampleAt(p - d * len * clamp(t + jitter / 23.0, 0.0, 1.0)) * w;
    total += w;
  }
  o = sum / total;
}`

const SPREAD = /* glsl */ `
uniform sampler2D uInput, uBlur;
${FIELD}
void main() {
  vec2 p = (vUv - uRect.xy) / uRect.zw * uBox;
  o = mix(texture(uInput, vUv), texture(uBlur, vUv), strength(p));
}`

type SmearOptions = { length: number; dir: [number, number]; fade: number }

function field(ctx: FxContext, input: FxImage, dir: [number, number], form = 0, start = 0, ramp = 0, center = [0.5, 0.5], whole = false) {
  return {
    uRect: ctx.rect, uBox: [ctx.rect[2] * input.width / ctx.pxPerUnit, ctx.rect[3] * input.height / ctx.pxPerUnit],
    uDir: dir, uForm: form, uStart: start, uRamp: ramp, uCenter: center, uWhole: whole,
  }
}

/** Общий проход для краёв карусели: весь слой, без линии старта и рисунка полос. */
export function smearPass(ctx: FxContext, input: FxImage, opts: SmearOptions): FxImage {
  if (opts.length <= 0) return input
  const norm = Math.hypot(...opts.dir)
  if (norm < 1e-4) return input
  const dir: [number, number] = [opts.dir[0] / norm, opts.dir[1] / norm]
  return ctx.pass(FRAGMENT, {
    uInput: input, ...field(ctx, input, dir, 0, 0, 0, [0.5, 0.5], true),
    uLength: opts.length, uFade: opts.fade, uStreak: 0, uStreakSize: 24, uWobble: 0, uPx: ctx.pxPerUnit, uSeed: 1,
  })
}

const look = { group: 'Вид', closed: true }
const centered = { when: (v: Record<string, number>) => v.form !== 0 }

export const smear: EffectDef = {
  type: 'smear', name: 'Смаз', category: 'Размытие',
  canvas: { center: { x: 'cx', y: 'cy', place: true, unless: ['form', 0] } },
  params: [
    { key: 'length', label: 'Длина', type: 'number', min: 0, max: 2000, step: 1, digits: 0, def: 160 },
    { key: 'form', label: 'Форма', type: 'select', def: 0, options: ['Прямо', 'От центра', 'По кругу'].map((label, value) => ({ value, label })) },
    { key: 'angle', label: 'Направление', type: 'angle', step: 1, digits: 0, def: 0, when: v => v.form === 0 },
    { key: 'start', label: 'Откуда начинается', type: 'percent', min: 0, max: 1, def: 0.35 },
    { key: 'ramp', label: 'Плавность начала', type: 'percent', min: 0, max: 1, def: 0.4 },
    { key: 'spread', label: 'Расплывается', type: 'percent', min: 0, max: 1, def: 0.5 },
    { key: 'fade', label: 'Тает к концу', type: 'percent', min: 0, max: 1, def: 0.5 },
    { key: 'cx', label: 'Центр X', type: 'percent', min: -1, max: 2, def: 0.5, ...centered },
    { key: 'cy', label: 'Центр Y', type: 'percent', min: -1, max: 2, def: 0.5, ...centered },
    { key: 'streak', label: 'Полосы', type: 'percent', min: 0, max: 1, def: 0.4, ...look },
    { key: 'streakSize', label: 'Размер полос', type: 'number', min: 1, max: 400, step: 1, digits: 0, def: 24, ...look },
    { key: 'wobble', label: 'Неровность', type: 'percent', min: 0, max: 1, def: 0.2, ...look },
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...look },
  ],
  presets: [
    { label: 'Обычный', values: {} },
    { label: 'Мазок вправо', values: { length: 320, streak: 0.7 } },
    { label: 'Разлёт', values: { form: 1, length: 240, start: 0.2 } },
    { label: 'Вихрь', values: { form: 2, length: 200 } },
    { label: 'Тает вниз', values: { angle: 90, length: 400, fade: 0.9, spread: 0.8 } },
  ],
  neutral: v => v.length <= 0,
  pad: v => v.length + 2,
  render(ctx, input, v) {
    if (v.length <= 0) return input
    const angle = v.angle * Math.PI / 180
    const dir: [number, number] = [Math.cos(angle), Math.sin(angle)]
    const uniforms = field(ctx, input, dir, Math.round(v.form), v.start, v.ramp, [v.cx, v.cy])
    const sharp = ctx.pass(FRAGMENT, {
      uInput: input, ...uniforms, uLength: v.length, uFade: v.fade, uStreak: v.streak,
      uStreakSize: Math.max(1, v.streakSize), uWobble: v.wobble, uPx: ctx.pxPerUnit, uSeed: Math.floor(v.seed) >>> 0,
    })
    if (v.spread <= 0) return sharp
    const blurred = ctx.blur(sharp, v.spread * v.length * 0.08 * ctx.pxPerUnit)
    return ctx.pass(SPREAD, { uInput: sharp, uBlur: blurred, ...uniforms })
  },
}
