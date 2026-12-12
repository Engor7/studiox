/// Размытие блока «Глубина» и «Края» карусели — шаг после эффектов слоя, в его пространстве, до проекции.
/// Сигма — по мировой Z пикселя (плоскость слоя или таблица 49 точек ленты) и по силе края вдоль пути; смесь уровней Гаусса.
/// У карусели уровни общие (`top`): одна и та же сигма на стыке соседних карточек даёт одну и ту же смесь, ступеней нет.
import type { DepthField } from '../../lib/depth'
import type { EffectDef, FxUniform, FxValues } from './types'
import type { Texture } from 'three'

const Z_AT = /* glsl */ `
float zAt(vec2 q) {
  if (uTab) {
    float x = clamp(q.x, 0.0, 1.0) * 48.0;
    int i = int(min(floor(x), 47.0));
    vec2 a = mix(uZ[i], uZ[i + 1], x - float(i));
    return mix(a.x, a.y, clamp(q.y, 0.0, 1.0));
  }
  return uDepth.x + dot(uDepth.yz, q - 0.5);
}
`

const MODEL_Z_AT = /* glsl */ `
uniform sampler2D uWorldZ, uWorldSpread;
float zAt(vec2 q) {
  vec4 d = texture(uWorldZ, vec2(clamp(q.x, 0.0, 1.0), 1.0 - clamp(q.y, 0.0, 1.0)));
  if (d.a > 0.0 && all(greaterThanEqual(q, vec2(0.0))) && all(lessThanEqual(q, vec2(1.0)))) return d.r;
  vec4 spread = texture(uWorldSpread, uRect.xy + q * uRect.zw);
  return spread.a > 1e-6 ? spread.r / spread.a : uDepth.x;
}
`

// Вне силуэта нужен Z ближайшей поверхности: иначе размытие скачком сужалось бы на краю модели.
const MODEL_SPREAD = /* glsl */ `
uniform sampler2D uWorldZ;
uniform vec4 uRect;
void main() {
  vec2 q = (vUv - uRect.xy) / uRect.zw;
  o = all(greaterThanEqual(q, vec2(0.0))) && all(lessThanEqual(q, vec2(1.0))) ? texture(uWorldZ, vec2(q.x, 1.0 - q.y)) : vec4(0.0);
}`

const FIELD = /* glsl */ `
uniform vec4 uRect;
uniform vec3 uDepth;
uniform bool uTab;
uniform vec2 uZ[49];
uniform float uFocus, uRange, uAmount, uNear, uFar, uMaxBlur, uSigmaMax, uEdgeBlur, uEdgeZone;
uniform bool uEdgeOn;
uniform float uR[9];
uniform vec2 uOutward[9];
vec2 outward(vec2 q) {
  float x = clamp(q.x, 0.0, 1.0) * 8.0;
  int i = int(min(floor(x), 7.0));
  return mix(uOutward[i], uOutward[i + 1], x - float(i));
}
${Z_AT}
// Место на экране камеры: 0 — центр кадра, 1 — его край; по девяти точкам ширины карточки
float edgeAt(vec2 q) {
  if (!uEdgeOn) return 0.0;
  float x = clamp(q.x, 0.0, 1.0) * 8.0;
  int i = int(min(floor(x), 7.0));
  float r = mix(uR[i], uR[i + 1], x - float(i));
  return smoothstep(0.0, 1.0, (r - uEdgeZone) / max(0.05, 1.0 - uEdgeZone));
}
vec2 qOf(vec2 uv) { return (uv - uRect.xy) / uRect.zw; }
float sigmaAt(vec2 uv) {
  vec2 q = qOf(uv);
  float z = zAt(q);
  float dist = max(abs(z - uFocus) - uRange * 0.5, 0.0);
  float a = min(uAmount * dist * 0.001 * (z < uFocus ? uNear : uFar), uMaxBlur), b = uEdgeBlur * edgeAt(q);
  return b > 0.0 ? sqrt(a * a + b * b) : a;
}
`

const COMBINE = /* glsl */ `
uniform sampler2D uInput, uB1, uB2, uB3;
uniform bool uTilt;
uniform float uChroma, uDim, uPx, uBokeh;
uniform int uShape;
${FIELD}
vec4 blurred(vec2 uv, float k) {
  if (!uTilt) return texture(uB3, uv);
  if (k < 0.25) return mix(texture(uInput, uv), texture(uB1, uv), k * 4.0);
  if (k < 0.5) return mix(texture(uB1, uv), texture(uB2, uv), (k - 0.25) * 4.0);
  return mix(texture(uB2, uv), texture(uB3, uv), (k - 0.5) * 2.0);
}
// Боке: пятно формы диафрагмы. Выборки — 112 точек спиралью в круге радиуса R из чуть размытого уровня (между ними нет зерна),
// вес — внутри ли фигуры: по кругу, без квадратной сетки. R подобран так, чтобы размер пятна был как у Гаусса σ. Светлое весит больше: блики становятся пятнами с краем
float inShape(vec2 p) {
  float l = length(p);
  if (uShape == 2) return 1.0 - smoothstep(0.86, 0.95, max(abs(p.x) * 0.866 + abs(p.y) * 0.5, abs(p.y)));
  if (uShape == 4) return smoothstep(0.55, 0.72, l) * (1.0 - smoothstep(0.9, 1.0, l)) * (0.6 + 0.6 * smoothstep(0.7, 0.95, l));
  if (uShape == 5) {
    if (l < 1e-4) return 1.0;
    float a = atan(p.y, p.x), c = 0.5 + 0.5 * cos(5.0 * a - 1.5708);
    return 1.0 - smoothstep(0.88, 1.0, l / mix(0.42, 1.0, c * c));
  }
  if (uShape == 6) {
    vec2 q = p * 1.25 + vec2(0.0, 0.12);
    float a = q.x * q.x + q.y * q.y - 1.0, f = a * a * a - q.x * q.x * q.y * q.y * q.y;
    return 1.0 - smoothstep(-0.03, 0.03, f);
  }
  return 1.0 - smoothstep(0.88, 1.0, l);
}
vec4 shaped(vec2 uv, float sigma, float k) {
  vec2 px = 1.0 / vec2(textureSize(uInput, 0));
  // Овал — анаморфот: пятно вдвое выше ширины
  vec2 r = vec2(uShape == 3 ? 1.45 : uShape == 5 ? 2.5 : uShape == 6 ? 2.4 : 2.1, uShape == 3 ? 2.9 : uShape == 5 ? 2.5 : uShape == 6 ? 2.4 : 2.1) * sigma * uPx;
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int i = 0; i < 112; i++) {
    float fi = float(i) + 0.5, a = fi * 2.39996323;
    vec2 p = vec2(cos(a), sin(a)) * sqrt(fi / 112.0);
    float w = inShape(p);
    if (w <= 0.0) continue;
    vec4 c = blurred(uv + p * r * px, k * 0.3);
    float l = c.a > 1e-4 ? dot(c.rgb / c.a, vec3(0.299, 0.587, 0.114)) : 0.0;
    w *= 1.0 + uBokeh * 5.0 * smoothstep(0.55, 1.0, l);
    sum += c * w;
    total += w;
  }
  return total > 0.0 ? sum / total : texture(uInput, uv);
}
void main() {
  float sigma = sigmaAt(vUv), k = clamp(sigma / uSigmaMax, 0.0, 1.0);
  vec4 c = blurred(vUv, k);
  if (uShape > 0 && sigma * uPx > 0.5) c = shaped(vUv, sigma, k);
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

/** Подсветка резкого (focus peaking): тонкая цветная кайма на контрастных краях там, где размытия нет. Только превью. */
const PEAK = /* glsl */ `
uniform sampler2D uInput;
uniform float uPx;
${FIELD}
float lumAt(vec2 uv) { vec4 c = texture(uInput, uv); return dot(c.rgb, vec3(0.299, 0.587, 0.114)) + c.a * 0.25; }
void main() {
  vec4 c = texture(uInput, vUv);
  vec2 d = 1.5 / vec2(textureSize(uInput, 0));
  float gx = lumAt(vUv + vec2(d.x, 0.0)) - lumAt(vUv - vec2(d.x, 0.0)), gy = lumAt(vUv + vec2(0.0, d.y)) - lumAt(vUv - vec2(0.0, d.y));
  float sharp = 1.0 - smoothstep(0.35, 1.0, sigmaAt(vUv) * uPx);
  float e = smoothstep(0.1, 0.3, length(vec2(gx, gy))) * sharp;
  o = mix(c, vec4(0.36, 1.0, 0.5, 1.0), e * 0.9);
}`

/** Сомкнутая лента: картинка продлевается за левый и правый край, иначе размытие сделало бы стык полупрозрачным. */
const EXTEND = /* glsl */ `
uniform sampler2D uInput;
uniform vec4 uRect;
void main() {
  float hw = 0.5 / float(textureSize(uInput, 0).x);
  o = texture(uInput, vec2(clamp(vUv.x, uRect.x + hw, uRect.x + uRect.z - hw), vUv.y));
}`

/** Смаз края: от главной карточки наружу, длина растёт с силой края в этом пикселе. */
const SMEAR = /* glsl */ `
uniform sampler2D uInput;
uniform vec2 uTexel;
uniform float uLength;
${FIELD}
void main() {
  vec2 q = qOf(vUv);
  float len = uLength * edgeAt(q);
  vec2 delta = outward(q) * uTexel * len;
  vec4 sum = texture(uInput, vUv);
  float total = 1.0;
  if (len > 0.0) for (int i = 1; i <= 24; i++) {
    float t = float(i) / 24.0, w = (1.0 - t) * (1.0 - t);
    sum += texture(uInput, vUv - delta * t) * w;
    total += w;
  }
  o = sum / total;
}`

/** Цветная кайма и вспышка: красный и синий расходятся по направлению к краю, цвет высветляется к белому. */
const LIGHT = /* glsl */ `
uniform sampler2D uInput;
uniform vec2 uTexel;
uniform float uFringe, uFlare;
${FIELD}
void main() {
  vec2 q = qOf(vUv);
  float e = edgeAt(q);
  vec2 shift = outward(q) * uTexel * uFringe * e;
  vec4 c = texture(uInput, vUv), r = texture(uInput, vUv + shift), b = texture(uInput, vUv - shift);
  float alpha = max(c.a, max(r.a, b.a));
  if (alpha <= 0.0) { o = vec4(0.0); return; }
  vec3 rgb = vec3(r.r, c.g, b.b) / alpha;
  float flare = uFlare * e;
  rgb += (1.0 - rgb) * flare * 0.5;
  rgb = clamp(rgb * (1.0 + flare * 0.6), 0.0, 1.0);
  o = vec4(rgb * alpha, alpha);
}`

/** Края: место на экране в девяти точках ширины карточки (0 — центр кадра, 1 — край) и числа блока. */
export interface EdgeAt { r: number[]; dir: number[]; zone: number; flare: number; smear: number; fringe: number; blur: number }

/** Шаг для слоя: глубина его пикселей — плоскость zc/zx/zy или таблица (верх, низ) по 49 точкам ширины. */
export interface DepthStepInput {
  field: DepthField | null
  zc: number; zx: number; zy: number
  table?: number[]
  bounds?: number[]
  /** Общая наибольшая сигма карусели; 0 — уровни по самому слою */
  top: number
  joined: boolean
  edge?: EdgeAt
}

const smooth = (x: number) => { const q = Math.min(1, Math.max(0, x)); return q * q * (3 - 2 * q) }
const edgeAt = (e: EdgeAt, r: number) => smooth((r - e.zone) / Math.max(0.05, 1 - e.zone))

export interface DepthStepData { table: number[] | null; r: number[] | null; dir: number[] | null; world?: Texture }

/** Числа шага: наибольшие сигма и сила края по границам слоя, всё остальное — как есть. null — шаг ничего не меняет. */
export function depthStepValues(s: DepthStepInput): { values: FxValues; data: DepthStepData } | null {
  const f = s.field, e = s.edge
  const zs = s.bounds ?? s.table ?? [-1, 1].flatMap(x => [-1, 1].map(y => s.zc + x * s.zx / 2 + y * s.zy / 2))
  const sig = (z: number) => f ? Math.min(f.amount * Math.max(Math.abs(z - f.focus) - f.range / 2, 0) / 1000 * (z < f.focus ? f.nearMul : f.farMul), f.maxBlur) : 0
  const depthMax = f && f.amount > 0 ? Math.max(...zs.map(sig)) : 0
  const edgeMax = e ? Math.max(...e.r.map(r => edgeAt(e, r))) : 0
  const sigmaMax = Math.hypot(depthMax, e ? e.blur * edgeMax : 0)
  const lit = e && edgeMax > 0 && (e.smear > 0 || e.fringe > 0 || e.flare > 0)
  if (sigmaMax <= 0 && !lit && !f?.peak) return null
  const n = (x: number | undefined) => x ?? 0
  return {
    values: {
      zc: s.zc, zx: s.zx, zy: s.zy, tab: s.table ? 1 : 0, top: s.top, joined: s.joined ? 1 : 0, sigmaMax, depthMax, sigmaC: f && f.amount > 0 ? sig(s.zc) : 0,
      focus: n(f?.focus), range: n(f?.range), amount: depthMax > 0 ? f!.amount : 0, near: n(f?.nearMul), far: n(f?.farMul), maxBlur: f?.maxBlur ?? 80,
      chroma: depthMax > 0 ? n(f?.chroma) : 0, bokeh: depthMax > 0 ? n(f?.bokeh) : 0, shape: depthMax > 0 ? n(f?.shape) : 0, peak: f?.peak ? 1 : 0, stretch: depthMax > 0 ? n(f?.stretch) : 0, dim: depthMax > 0 ? n(f?.dim) : 0,
      // Наружу — туда, где карточка ближе к краю кадра
      eOn: e && edgeMax > 0 ? 1 : 0, eZone: n(e?.zone), eBlur: edgeMax > 0 ? n(e?.blur) : 0, eSmear: edgeMax * n(e?.smear) > 0 ? n(e?.smear) : 0, eFringe: n(e?.fringe), eFlare: n(e?.flare),
    } as unknown as FxValues,
    data: { table: s.table ?? null, r: e?.r ?? null, dir: e?.dir ?? null },
  }
}

export const depthBlur: EffectDef = {
  type: 'depthBlur', name: 'Глубина', category: 'Размытие', params: [],
  pad: v => v.sigmaMax * 3 * (1 + Math.abs(v.stretch) * 3) + v.eSmear + v.eFringe * (4 + v.eSmear * 0.05) + 2,
  neutral: v => !(v.sigmaMax > 0) && !(v.eOn > 0) && !(v.peak > 0),
  render(ctx, input, v, data) {
    const px = ctx.pxPerUnit, d = data as DepthStepData
    const spread = d.world ? ctx.blur(ctx.pass(MODEL_SPREAD, { uWorldZ: d.world, uRect: ctx.rect }), v.sigmaMax * px) : null
    // У плоских слоёв остаётся прежняя программа: внешняя карта Z нужна только настоящему объёму.
    const pass = (fragment: string, uniforms: Record<string, FxUniform>) => d.world
      ? ctx.pass(fragment.replace(Z_AT, MODEL_Z_AT), { ...uniforms, uWorldZ: d.world, uWorldSpread: spread! }) : ctx.pass(fragment, uniforms)
    const field = {
      uRect: ctx.rect, uDepth: [v.zc, v.zx, v.zy], uTab: v.tab > 0, uZ: d.table ?? ZERO_TAB,
      uFocus: v.focus, uRange: v.range, uAmount: v.amount, uNear: v.near, uFar: v.far, uMaxBlur: v.maxBlur,
      uEdgeOn: v.eOn > 0, uR: d.r ?? ZERO_R, uOutward: d.dir ?? ZERO_DIR, uEdgeZone: v.eZone, uEdgeBlur: v.eBlur, uSigmaMax: 1,
    }
    let img = v.joined > 0 ? ctx.pass(EXTEND, { uInput: input, uRect: ctx.rect }) : input
    if (v.sigmaMax * px >= 0.3 || v.eBlur > 0 && v.sigmaMax > 0) {
      // Уровни: свои у слоя (как у прежнего эффекта) или общие у карусели; лишние сверху не считаются
      const S = v.top > 0 ? v.top : v.sigmaMax
      // Боке берёт выборки из уровней мягче своего: нужны все три
      const tilt = !!d.world || v.tab > 0 || Math.abs(v.zx) + Math.abs(v.zy) >= 1 || v.eOn > 0 && v.eBlur > 0 || v.top > 0 || v.shape > 0
      const b1 = tilt ? ctx.blur(img, S * px / 4) : null
      const b2 = tilt && v.sigmaMax > S / 4 ? ctx.blur(img, S * px / 2) : b1
      const b3 = !tilt ? ctx.blur(img, v.sigmaC * px) : v.sigmaMax > S / 2 ? ctx.blur(img, S * px) : b2!
      field.uSigmaMax = S
      const base = img
      img = !tilt && v.chroma === 0 && v.dim === 0 ? b3 : pass(COMBINE, {
        uInput: base, uB1: b1 ?? b3, uB2: b2 ?? b3, uB3: b3, uTilt: tilt, ...field, uChroma: v.chroma, uDim: v.dim, uPx: px, uBokeh: v.bokeh, uShape: Math.round(v.shape),
      })
      if (v.stretch !== 0) img = pass(STRETCH, {
        uInput: img, ...field, uAxis: v.stretch > 0 ? [1, 0] : [0, 1], uAxisSigma: S * (2 ** (Math.abs(v.stretch) * 2) - 1), uPx: px,
      })
    }
    if (v.peak > 0) img = pass(PEAK, { uInput: img, ...field, uSigmaMax: Math.max(field.uSigmaMax, 1e-6), uPx: px })
    if (v.eOn > 0) {
      const uTexel = [1 / img.width, 1 / img.height]
      if (v.eSmear > 0) img = pass(SMEAR, { uInput: img, ...field, uTexel, uLength: v.eSmear * px })
      if (v.eFringe > 0 || v.eFlare > 0) {
        const shift = v.eFringe * (4 + v.eSmear * 0.05) * px
        img = pass(LIGHT, { uInput: img, ...field, uTexel, uFringe: shift, uFlare: v.eFlare })
      }
    }
    return img
  },
}

const ZERO_TAB = new Array(98).fill(0)
const ZERO_R = new Array(9).fill(0)
const ZERO_DIR = new Array(18).fill(0)
