/// Краска растворяется в воде: искривлённый шум ведёт мягкий фронт, снос, размытие и кайму пигмента.
import { ORDER_GLSL } from './burn'
import { HASH_GLSL } from './noiseGlsl'
import type { EffectDef, FxValues } from './types'

const FIELD = /* glsl */ `
${HASH_GLSL}
${ORDER_GLSL}
uniform sampler2D uInput;
uniform vec4 uRect, uVisible;
uniform vec2 uPhase;
uniform float uDetail;
void main() {
  vec2 p = (vUv - uRect.xy) / uRect.zw * uBox;
  vec2 w = p / uScale;
  w += (vec2(fbm(w + vec2(13.7, 4.1), uSeed + 71u),
             fbm(w + vec2(5.3, 19.8), uSeed + 193u)) - 0.5) * (1.0 + uDetail * 2.0);
  float ord = fbm(w + uPhase, uSeed);
  bool visible = all(greaterThanEqual(vUv, uVisible.xy)) && all(lessThanEqual(vUv, uVisible.xy + uVisible.zw));
  bool covered = texture(uInput, vUv).a > 0.0 && visible;
  o = vec4(ord, covered ? ord : 10000.0, covered ? ord : -10000.0, 1.0);
}`

// Как у «Сжигания», настоящее поле не достигает теоретических 0 и 1: без нормировки появление начинается с пустой паузы.
const RANGE = /* glsl */ `
uniform sampler2D uInput;
void main() {
  ivec2 size = textureSize(uInput, 0), p = ivec2(gl_FragCoord.xy) * 2;
  vec2 range = vec2(10000.0, -10000.0);
  for (int y = 0; y < 2; y++) for (int x = 0; x < 2; x++) {
    vec2 v = texelFetch(uInput, min(p + ivec2(x, y), size - 1), 0).gb;
    range = vec2(min(range.x, v.x), max(range.y, v.y));
  }
  o = vec4(0.0, range, 1.0);
}`

const FRAGMENT = /* glsl */ `
uniform sampler2D uInput, uBlur, uField, uRange;
uniform vec2 uUnit, uDrift;
uniform vec4 uPigment;
uniform float uProgress, uSoft, uScale, uFlow, uRing, uDensity;
void main() {
  vec2 range = texelFetch(uRange, ivec2(0), 0).gb;
  float span = max(1e-5, range.y - range.x);
  float ord = (texture(uField, vUv).r - range.x) / span;
  float t = clamp((uProgress * (1.0 + uSoft) - ord) / uSoft, 0.0, 1.0);
  vec2 grad = vec2(texture(uField, vUv + vec2(uUnit.x, 0.0)).r - texture(uField, vUv - vec2(uUnit.x, 0.0)).r,
                   texture(uField, vUv + vec2(0.0, uUnit.y)).r - texture(uField, vUv - vec2(0.0, uUnit.y)).r) * (0.5 * uScale / span);
  // Производная в единицах разводов; ограничение сохраняет запас цели даже на тонких струйках.
  grad /= max(1.0, length(grad));
  vec2 uv = vUv - (vec2(-grad.y, grad.x) * uFlow * t + uDrift * t * t) * uUnit;
  vec4 c = mix(texture(uInput, uv), texture(uBlur, uv), smoothstep(0.0, 0.6, t));
  vec3 rgb = c.a > 0.0 ? c.rgb / c.a : vec3(0.0);
  float edge = (t - 0.25) / 0.12;
  float band = exp(-edge * edge);
  rgb = mix(rgb, rgb * rgb, band * uRing);
  float pigment = smoothstep(0.0, 0.3, t) * (1.0 - smoothstep(0.75, 1.0, t));
  rgb = mix(rgb, uPigment.rgb, pigment * uDensity * uPigment.a);
  float a = c.a * pow(max(0.0, 1.0 - t), 1.5);
  o = vec4(rgb * a, a);
}`

function progress(v: FxValues) {
  if (v.auto < 0.5) return v.dir >= 0.5 ? 1 - v.p : v.p
  if (v.cd <= 0) return v.dir >= 0.5 ? 0 : 1
  const duration = Math.max(1e-6, Math.min(v.duration, v.cd))
  const p = v.dir >= 0.5 ? 1 - v.ct / duration : 1 - (v.cd - v.ct) / duration
  // На границе окна погрешность секунд не должна включать пересэмплировку нетронутого слоя.
  return p <= 1e-9 ? 0 : p >= 1 - 1e-9 ? 1 : p
}

const water = { group: 'Вода', closed: true }

export const ink: EffectDef = {
  type: 'ink', name: 'Гуашь', category: 'Переход', clipTime: true, frameBounds: true,
  params: [
    { key: 'auto', label: 'Автоматически', type: 'toggle', def: 1 },
    { key: 'duration', label: 'Длительность', type: 'number', min: 0.05, max: 10, step: 0.05, digits: 2, unit: 'с', def: 0.5, when: v => v.auto >= 0.5 },
    { key: 'p', label: 'Ход', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, when: v => v.auto < 0.5 },
    { key: 'dir', label: 'Что делает', type: 'select', def: 0, options: ['Исчезает', 'Появляется'].map((label, value) => ({ value, label })) },
    { key: 'scale', label: 'Размер разводов', type: 'number', min: 20, max: 3000, step: 1, digits: 0, def: 320 },
    { key: 'soft', label: 'Мягкость края', type: 'percent', min: 0.05, max: 1, step: 0.005, digits: 0, def: 0.6 },
    { key: 'flow', label: 'Растекание', type: 'number', min: 0, max: 600, step: 1, digits: 0, def: 60 },
    { key: 'blur', label: 'Размытие', type: 'number', min: 0, max: 300, step: 1, digits: 0, def: 30 },
    { key: 'ring', label: 'Кайма пигмента', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.35 },
    { key: 'swirl', label: 'Течение', type: 'number', min: 0, max: 3, step: 0.01, digits: 2, unit: '/с', def: 0.15, rate: true, ...water },
    { key: 'detail', label: 'Струйки', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5, ...water },
    { key: 'angle', label: 'Куда сносит', type: 'angle', def: 90, ...water },
    { key: 'drift', label: 'Снос', type: 'number', min: 0, max: 600, step: 1, digits: 0, def: 40, ...water },
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...water },
  ],
  presets: [
    { label: 'Обычный', values: {} },
    { label: 'Акварель', values: { soft: 1, blur: 60, ring: 0.6, flow: 30 } },
    { label: 'Тушь', values: { scale: 160, detail: 1, ring: 0.1, soft: 0.3 } },
    { label: 'Стекает вниз', values: { drift: 300, angle: 90 } },
    { label: 'Туман', values: { scale: 800, blur: 120, flow: 0 } },
  ],
  neutral: v => progress(v) <= 0,
  animated: v => progress(v) > 0 && progress(v) < 1 && (v.auto >= 0.5 || v.swirl > 0),
  pad: v => v.flow + v.drift + v.blur * 3 + 2,
  render(ctx, input, v) {
    const p = progress(v)
    if (p <= 0) return input
    if (p >= 1) return ctx.pass('void main() { o = vec4(0.0); }', { uInput: input })
    const box = [ctx.rect[2] * input.width / ctx.pxPerUnit, ctx.rect[3] * input.height / ctx.pxPerUnit]
    const phase = (v.swirlPhase ?? 0) % (Math.PI * 2)
    const field = ctx.pass(FIELD, {
      uInput: input, uRect: ctx.rect, uVisible: ctx.visibleRect ?? ctx.rect, uBox: box, uScale: Math.max(1, v.scale),
      uSeed: Math.floor(v.seed) >>> 0, uDetail: v.detail, uPhase: [Math.cos(phase), Math.sin(phase)],
    })
    let range = field
    while (range.width > 1 || range.height > 1) range = ctx.passTo(RANGE, { uInput: range }, Math.ceil(range.width / 2), Math.ceil(range.height / 2))
    const blur = v.blur > 0 ? ctx.blur(input, v.blur * ctx.pxPerUnit) : input
    const angle = v.angle * Math.PI / 180
    return ctx.pass(FRAGMENT, {
      uInput: input, uBlur: blur, uField: field, uRange: range,
      uUnit: [ctx.rect[2] / box[0], ctx.rect[3] / box[1]],
      uDrift: [Math.cos(angle) * v.drift, Math.sin(angle) * v.drift],
      uProgress: p, uSoft: Math.max(0.05, v.soft), uScale: v.scale, uFlow: v.flow, uRing: v.ring,
      uPigment: v.pigment ? [...v.pigment] : [0, 0, 0, 0], uDensity: v.density ?? 0,
    })
  },
}
