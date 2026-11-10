/// Радиальное размытие в линейном свете. Восьмеричные шаги дают 512 и более отсчётов без случайного сдвига.
import type { EffectDef, FxImage } from './types'
import { CLIP, EXTEND } from './edges'

const LINEAR = /* glsl */ `
uniform sampler2D uInput;
uniform float uThreshold;
uniform bool uHighlights;
vec3 linear(vec3 c) {
  c = max(c, vec3(0.0));
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
void main() {
  vec4 c = texture(uInput, vUv);
  vec3 rgb = c.a > 0.0 ? linear(c.rgb / c.a) : vec3(0.0);
  float y = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  float mask = uHighlights ? smoothstep(uThreshold, uThreshold + 0.1, y) : 1.0;
  o = vec4(rgb * c.a, c.a) * mask;
}`

const BLUR = /* glsl */ `
uniform sampler2D uInput;
uniform vec2 uCenter, uPath, uDigit;
uniform float uDecay, uChroma, uOffset;
uniform bool uRepeat;
vec4 sampleAt(vec2 d, float t, float chroma) {
  vec2 size = vec2(textureSize(uInput, 0));
  float a = -uPath.y * t;
  float cs = cos(a), sn = sin(a);
  vec2 q = vec2(cs * d.x - sn * d.y, sn * d.x + cs * d.y) * exp(-uPath.x * t - uOffset + chroma);
  vec2 uv = uCenter + q / size;
  if (!uRepeat) {
    // Самплер прижимает к краю цели. У корректирующего там тоже нужна прозрачность.
    vec2 cov = clamp((0.5 - abs(uv - 0.5)) * size + 0.5, 0.0, 1.0);
    return texture(uInput, uv) * cov.x * cov.y;
  }
  return texture(uInput, uv);
}
void main() {
  vec2 d = (vUv - uCenter) * vec2(textureSize(uInput, 0));
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int i = 0; i < 8; i++) {
    float t = uDigit.x + float(i) * uDigit.y;
    float weight = exp(-uDecay * 3.0 * abs(t));
    vec4 c = sampleAt(d, t, 0.0);
    if (uChroma > 0.0) {
      c.r = sampleAt(d, t, uChroma).r;
      c.b = sampleAt(d, t, -uChroma).b;
    }
    sum += c * weight;
    total += weight;
  }
  o = sum / total;
}`

const FINAL = /* glsl */ `
uniform sampler2D uInput, uBlur, uLight;
uniform vec2 uCenter, uLayerSize;
uniform float uClear, uSoft, uGlow;
vec3 srgb(vec3 c) {
  c = max(c, vec3(0.0));
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
void main() {
  vec4 c = texture(uBlur, vUv), light = texture(uLight, vUv);
  c.rgb += light.rgb * uGlow;
  c.a = max(c.a, min(1.0, light.a * uGlow));
  c.rgb = c.a > 0.0 ? srgb(c.rgb / c.a) * c.a : vec3(0.0);
  float r = length((vUv - uCenter) * vec2(textureSize(uInput, 0))) / max(0.5 * length(uLayerSize), 1e-6);
  float mask = uClear > 0.0 ? smoothstep(uClear, uClear + max(uClear * uSoft, 1e-6), r) : 1.0;
  o = mix(texture(uInput, vUv), c, mask);
}`

export const radialBlur: EffectDef = {
  type: 'radialBlur',
  name: 'Радиальное размытие',
  category: 'Размытие',
  canvas: { center: { x: 'cx', y: 'cy', r: 'clear' } },
  presets: [
    { label: 'Лучи', values: { zoom: 0.3, spin: 0 } },
    { label: 'По кругу', values: { zoom: 0, spin: 60 } },
    { label: 'Спираль', values: { zoom: 0.3, spin: 30 } },
  ],
  params: [
    { key: 'zoom', label: 'Лучи', type: 'percent', min: 0, max: 1, def: 0.3 },
    { key: 'spin', label: 'Вращение', type: 'angle', min: -360, max: 360, step: 0.5, def: 0 },
    { key: 'cx', label: 'Центр X', type: 'percent', min: -1, max: 2, def: 0.5 },
    { key: 'cy', label: 'Центр Y', type: 'percent', min: -1, max: 2, def: 0.5 },
    { key: 'dir', label: 'Направление', type: 'select', min: 0, max: 2, def: 0, options: [{ value: 0, label: 'В обе стороны' }, { value: 1, label: 'Наружу' }, { value: 2, label: 'Внутрь' }] },
    { key: 'decay', label: 'Затухание', type: 'percent', min: 0, max: 1, def: 0 },
    { key: 'repeat', label: 'Повторять края', type: 'toggle', min: 0, max: 1, def: 0 },
    { key: 'clear', label: 'Чистый центр', type: 'percent', min: 0, max: 1, def: 0, group: 'Центр', closed: true },
    { key: 'clearSoft', label: 'Мягкость центра', type: 'percent', min: 0, max: 1, def: 0.5, group: 'Центр', closed: true },
    { key: 'glow', label: 'Свечение', type: 'percent', min: 0, max: 2, def: 0, group: 'Лучи света', closed: true },
    { key: 'thresh', label: 'Порог', type: 'percent', min: 0, max: 1, def: 0.7, group: 'Лучи света', closed: true },
    { key: 'chroma', label: 'Цветные края', type: 'percent', min: 0, max: 1, def: 0, group: 'Лучи света', closed: true },
  ],
  defaults: (t) => ({ repeat: t.solid ? 1 : 0 }),
  neutral: (v) => !v.zoom && !v.spin && !v.glow,
  pad(v, box) {
    if (v.repeat >= 0.5 || (!v.zoom && !v.spin)) return 0
    const r = Math.hypot(Math.max(v.cx, 1 - v.cx) * box.width, Math.max(v.cy, 1 - v.cy) * box.height)
    // Полный круг проходит и через противоположную точку, хотя концы дуги совпадают.
    const arc = Math.min(Math.PI, Math.abs(v.spin) * Math.PI / 180)
    return r * ((1 + v.zoom) * Math.exp(v.zoom * v.chroma * 0.15) - 1 + 2 * Math.sin(arc / 2)) + 2
  },
  render(ctx, input, v) {
    if (!v.zoom && !v.spin && !v.glow) return input
    const repeat = v.repeat >= 0.5
    const from = repeat ? ctx.pass(EXTEND, { uInput: input, uRect: ctx.rect }) : input
    const center = [ctx.rect[0] + v.cx * ctx.rect[2], ctx.rect[1] + v.cy * ctx.rect[3]]
    const size = [ctx.rect[2] * input.width, ctx.rect[3] * input.height]
    const radius = Math.hypot(Math.max(v.cx, 1 - v.cx) * size[0], Math.max(v.cy, 1 - v.cy) * size[1])
    const lo = v.dir === 1 ? 0 : v.dir === 2 ? -1 : -0.5
    const hi = lo + 1
    // Линейные масштабы не складываются между проходами. Логарифмы складываются точно: концы следа — d·(1 + zoom·t).
    // Логарифм нуля не определён. Нижний радиус — единица слоя, чтобы качество кадра не меняло путь.
    const a = Math.log(Math.max(1 / Math.max(1, radius / ctx.pxPerUnit), 1 + v.zoom * lo)), b = Math.log(1 + v.zoom * hi)
    const spin = v.spin * Math.PI / 180
    const path = [b - a, spin]
    const passes = Math.min(5, Math.max(3, Math.ceil(Math.log(Math.max(1, radius * (Math.abs(b - a) + Math.abs(spin)) * 2)) / Math.log(8))))
    const count = 8 ** passes - 1
    const blur = (image: FxImage) => {
      let out = image
      for (let p = 0; p < passes; p++) {
        // Сначала мелкий шаг: крупный первым сжимал бы точку между текселями и терял её.
        const step = 8 ** p / count
        const start = v.dir === 1 ? 0 : v.dir === 2 ? -7 * step : -3.5 * step
        // Смещение логарифмического интервала и вращения имеют разные середины.
        const offset = p === 0 ? a - path[0] * lo : 0
        out = ctx.pass(BLUR, { uInput: out, uCenter: center, uPath: path, uDigit: [start, step], uDecay: v.decay, uChroma: p === passes - 1 ? v.zoom * v.chroma * 0.15 : 0, uRepeat: repeat, uOffset: offset })
      }
      return out
    }
    const linear = (highlights: boolean) => ctx.pass(LINEAR, { uInput: from, uThreshold: v.thresh, uHighlights: highlights })
    const base = blur(linear(false))
    const light = v.glow ? blur(linear(true)) : base
    let out = ctx.pass(FINAL, { uInput: input, uBlur: base, uLight: light, uCenter: center, uLayerSize: size, uClear: v.clear, uSoft: v.clearSoft, uGlow: v.glow })
    if (repeat) out = ctx.pass(CLIP, { uInput: input, uBlur: out })
    return out
  },
}
