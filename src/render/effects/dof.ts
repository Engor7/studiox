/// Глубина резкости в пространстве слоя: мировая Z задаёт смесь трёх уровней Гаусса до проекции.
import type { EffectDef, FxValues } from './types'

const sigmaAt = (v: FxValues, z: number) => Math.min(v.amount * Math.max(Math.abs(z - v.focus) - v.range / 2, 0) / 1000 * (z < v.focus ? v.near : v.far), v.maxBlur)
const maxSigma = (v: FxValues) => Math.max(...[-1, 1].flatMap(x => [-1, 1].map(y => sigmaAt(v, v.zc + x * v.zx / 2 + y * v.zy / 2))))

const FIELD = /* glsl */ `
uniform vec4 uRect;
uniform vec3 uDepth;
uniform float uFocus, uRange, uAmount, uNear, uFar, uMaxBlur, uSigmaMax;
float sigmaAt(vec2 uv) {
  vec2 q = (uv - uRect.xy) / uRect.zw;
  float z = uDepth.x + dot(uDepth.yz, q - 0.5);
  float dist = max(abs(z - uFocus) - uRange * 0.5, 0.0);
  return min(uAmount * dist * 0.001 * (z < uFocus ? uNear : uFar), uMaxBlur);
}
`

const COMBINE = /* glsl */ `
uniform sampler2D uInput, uB1, uB2, uB3;
uniform bool uTilt;
uniform float uChroma, uDim, uPx;
${FIELD}
vec4 blurred(vec2 uv, float k) {
  if (!uTilt) return texture(uB3, uv);
  if (k < 0.25) return mix(texture(uInput, uv), texture(uB1, uv), k * 4.0);
  if (k < 0.5) return mix(texture(uB1, uv), texture(uB2, uv), (k - 0.25) * 4.0);
  return mix(texture(uB2, uv), texture(uB3, uv), (k - 0.5) * 2.0);
}
void main() {
  float sigma = sigmaAt(vUv), k = clamp(sigma / uSigmaMax, 0.0, 1.0);
  vec4 c = blurred(vUv, k);
  if (uChroma > 0.0 && sigma > 0.0) {
    vec2 size = vec2(textureSize(uInput, 0));
    vec2 radial = (vUv - uRect.xy - uRect.zw * 0.5) * size;
    float len = length(radial);
    vec2 shift = len > 1e-6 ? radial / len * (uChroma * sigma * 0.6 * uPx) / size : vec2(0.0);
    vec4 r = blurred(vUv + shift, k), b = blurred(vUv - shift, k);
    // Цвета сдвинутых выборок возвращаются в альфу центра, сохраняя премультипликацию.
    c.r = r.a > 1e-6 ? r.r / r.a * c.a : 0.0;
    c.b = b.a > 1e-6 ? b.b / b.a * c.a : 0.0;
  }
  c.rgb *= 1.0 - uDim * clamp(sigma / uMaxBlur, 0.0, 1.0) * 0.6;
  o = c;
}`

const STRETCH = /* glsl */ `
uniform sampler2D uInput;
uniform vec2 uAxis;
uniform float uAxisSigma, uPx;
${FIELD}
void main() {
  float sigma = uAxisSigma * clamp(sigmaAt(vUv) / uSigmaMax, 0.0, 1.0) * uPx;
  vec2 stepUv = uAxis * sigma / vec2(textureSize(uInput, 0));
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int i = -6; i <= 6; i++) {
    float t = float(i) * 0.5, w = exp(-0.5 * t * t);
    sum += texture(uInput, vUv + stepUv * t) * w;
    total += w;
  }
  o = sum / total;
}`

const look = { group: 'Вид', closed: true }

export const dof: EffectDef = {
  type: 'dof', name: 'Глубина резкости', category: 'Размытие',
  depth: true, inherit: true,
  params: [
    { key: 'amount', label: 'Размытие', type: 'number', min: 0, max: 100, step: 0.25, digits: 2, def: 12 },
    { key: 'focus', label: 'Фокус, Z', type: 'number', min: -10000, max: 10000, step: 1, digits: 0, def: 0 },
    { key: 'range', label: 'Зона резкости', type: 'number', min: 0, max: 5000, step: 1, digits: 0, def: 100 },
    { key: 'near', label: 'Спереди', type: 'percent', min: 0, max: 3, def: 1 },
    { key: 'far', label: 'Сзади', type: 'percent', min: 0, max: 3, def: 1 },
    { key: 'maxBlur', label: 'Предел размытия', type: 'number', min: 1, max: 300, step: 1, digits: 0, def: 80, ...look },
    { key: 'chroma', label: 'Цветная кайма', type: 'percent', min: 0, max: 1, def: 0, ...look },
    { key: 'stretch', label: 'Растянуть', type: 'percent', min: -1, max: 1, def: 0, ...look },
    { key: 'dim', label: 'Затемнять вне фокуса', type: 'percent', min: 0, max: 1, def: 0, ...look },
  ],
  presets: [
    { label: 'Обычный', values: {} },
    { label: 'Мягкий задник', values: { near: 0, far: 1.5 } },
    { label: 'Миниатюра', values: { range: 40, amount: 30 } },
    { label: 'Кино', values: { stretch: 0.6, chroma: 0.25 } },
    { label: 'Сон', values: { amount: 20, chroma: 0.6, dim: 0.4 } },
  ],
  neutral: v => v.amount <= 0 || (v.zc !== undefined && maxSigma(v) === 0),
  pad: v => v.maxBlur * 3 * (1 + Math.abs(v.stretch) * 3) + 2,
  render(ctx, input, v) {
    if (v.amount <= 0 || v.zc === undefined) return input
    const sigmaMax = maxSigma(v)
    if (sigmaMax * ctx.pxPerUnit < 0.3) return input
    const tilt = Math.abs(v.zx) + Math.abs(v.zy) >= 1
    const b3 = ctx.blur(input, (tilt ? sigmaMax : sigmaAt(v, v.zc)) * ctx.pxPerUnit)
    const b1 = tilt ? ctx.blur(input, sigmaMax * ctx.pxPerUnit / 4) : b3
    const b2 = tilt ? ctx.blur(input, sigmaMax * ctx.pxPerUnit / 2) : b3
    const field = {
      uRect: ctx.rect, uDepth: [v.zc, v.zx, v.zy], uFocus: v.focus, uRange: v.range,
      uAmount: v.amount, uNear: v.near, uFar: v.far, uMaxBlur: v.maxBlur, uSigmaMax: sigmaMax,
    }
    let out = !tilt && v.chroma === 0 && v.dim === 0 ? b3 : ctx.pass(COMBINE, {
      uInput: input, uB1: b1, uB2: b2, uB3: b3, uTilt: tilt,
      ...field, uChroma: v.chroma, uDim: v.dim, uPx: ctx.pxPerUnit,
    })
    if (v.stretch !== 0) out = ctx.pass(STRETCH, {
      uInput: out, ...field, uAxis: v.stretch > 0 ? [1, 0] : [0, 1],
      uAxisSigma: sigmaMax * (2 ** (Math.abs(v.stretch) * 2) - 1), uPx: ctx.pxPerUnit,
    })
    return out
  },
}
