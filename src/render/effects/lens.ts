/// «Lens»: круглая линза, как CC Lens в After Effects. Центр, размер и сила: плюс — выпуклая (середина крупнее, к краю сжимается, как шар),
/// минус — вогнутая. Вокруг линзы прозрачно, как в AE, или прежняя картинка — тогда это лупа поверх кадра.
/// От «Стекла» — дисперсия и тонкая кромка: линза читается преломлением, а не бликом. Длины — в единицах слоя, на фоне — по рамке слоя.
import { EDGE_GLSL } from './edgeGlsl'
import { SPECTRUM_GLSL } from './spectrumGlsl'
import type { EffectDef, EffectParam, FxContext, FxValues } from './types'

/** Отсчётов площади пикселя: вдоль радиуса (у края шара сжатие без предела) и поперёк */
const MAX_R = 8
const MAX_T = 4
const MAX_TAPS = 24
/** Наибольший отход выборки от точки у профиля силы 1, в долях радиуса: у шара r − (2/π)·asin r при r = √(1 − 4/π²), у вогнутой столько же */
const BEND = 0.2115
/** Раздвиг каналов при дисперсии 100%: красный дальше сдвига на столько, синий ближе */
const SPREAD = 0.3

const FRAGMENT = /* glsl */ `
${EDGE_GLSL}
${SPECTRUM_GLSL}
uniform sampler2D uInput;
uniform vec4 uReal;
uniform vec2 uC;
uniform vec3 uRimColor;
uniform float uR, uK, uZoom, uSoft, uDisp, uRim, uRimW, uShade;
uniform int uOutside, uTaps;
uniform bool uKeep, uClip;
const float HALF_PI = 1.57079632679;
vec4 at(vec2 uv) {
  if (all(greaterThanEqual(uv, uReal.xy)) && all(lessThanEqual(uv, uReal.zw))) return texture(uInput, uv);
  return edgeTexture(uInput, uv, uReal, uOutside);
}
// Откуда берётся точка на расстоянии r (доли радиуса). Выпуклая — обратная к шару: r = sin θ, источник θ/(π/2),
// вогнутая — обратная к ней. Обе монотонны и на краю дают ровно край: снаружи шва нет. Мягкость сводит сдвиг к нулю у края
float profile(float r) {
  float b = uK >= 0.0 ? mix(r, asin(min(r, 1.0)) / HALF_PI, uK) : mix(r, sin(r * HALF_PI), -uK);
  float w = uSoft > 0.0 ? 1.0 - smoothstep(1.0 - uSoft, 1.0, r) : 1.0;
  return mix(r, b / uZoom, w);
}
vec2 map(vec2 p) {
  vec2 d = p - uC;
  float r = length(d) / uR;
  if (r >= 1.0) return p;
  r = max(r, 1e-4);
  return uC + d * (profile(r) / r);
}
void main() {
  vec2 size = vec2(textureSize(uInput, 0));
  vec2 p = vUv * size;
  vec2 d = p - uC;
  float l = length(d);
  vec4 around = uKeep ? texture(uInput, vUv) : vec4(0.0);
  // Покрытие круга: край сглажен в пиксель, мягкость без картинки вокруг гасит линзу к краю
  float cover = clamp(uR - l + 0.5, 0.0, 1.0);
  if (!uKeep && uSoft > 0.0) cover *= 1.0 - smoothstep(1.0 - uSoft, 1.0, l / uR);
  if (uClip && (any(lessThan(vUv, uReal.xy)) || any(greaterThan(vUv, uReal.zw)))) cover = 0.0;
  if (cover <= 0.0) { o = around; return; }
  // Площадь пикселя в источнике по двум направлениям: у края шара пиксель берёт длинный отрезок, без усреднения там рябь
  vec2 er = l > 0.0 ? d / l : vec2(1.0, 0.0), et = vec2(-er.y, er.x);
  vec2 mid = map(p);
  vec2 sr = map(p + 0.5 * er) - map(p - 0.5 * er), st = map(p + 0.5 * et) - map(p - 0.5 * et);
  float lr = length(sr), lt = length(st);
  vec2 xr = lr > 0.0 ? sr * (max(lr - 1.0, 0.0) / lr) : vec2(0.0), xt = lt > 0.0 ? st * (max(lt - 1.0, 0.0) / lt) : vec2(0.0);
  int nr = int(clamp(ceil(lr), 1.0, ${MAX_R}.0)), nt = int(clamp(ceil(lt), 1.0, ${MAX_T}.0));
  // Дисперсия раздвигает сам сдвиг: где линза картинку не двигает, цвета не расходятся. Альфа — наибольшая из канальных
  vec3 rgb = vec3(0.0), alpha = vec3(0.0), wsum = vec3(0.0);
  for (int k = 0; k < ${MAX_TAPS}; k++) {
    if (k >= uTaps) break;
    float s = (float(k) + 0.5) / float(uTaps);
    vec3 w = uTaps > 1 ? spectrum(s) : vec3(1.0);
    float f = 1.0 + uDisp * (0.5 - s);
    vec4 sum = vec4(0.0);
    for (int i = 0; i < ${MAX_R}; i++) {
      if (i >= nr) break;
      for (int j = 0; j < ${MAX_T}; j++) {
        if (j >= nt) break;
        vec2 q = mid + xr * ((float(i) + 0.5) / float(nr) - 0.5) + xt * ((float(j) + 0.5) / float(nt) - 0.5);
        sum += at((p + (q - p) * f) / size);
      }
    }
    sum /= float(nr * nt);
    rgb += w * sum.rgb;
    alpha += w * sum.a;
    wsum += w;
  }
  rgb /= wsum;
  alpha /= wsum;
  vec4 c = vec4(rgb, max(alpha.r, max(alpha.g, alpha.b)));
  // Объём: к краю шара свет уходит вбок, край темнее
  if (uShade > 0.0) {
    float r = min(l / uR, 1.0);
    c.rgb *= 1.0 - uShade * (1.0 - sqrt(1.0 - r * r));
  }
  // Кромка — тонкая линия по краю изнутри, поверх картинки, как ребро стекла
  if (uRim > 0.0) {
    float e = (uR - l) / uRimW;
    float g = uRim * exp(-e * e);
    c = c * (1.0 - g) + vec4(uRimColor, 1.0) * g;
  }
  o = mix(around, c, cover);
}`

const glass = { group: 'Стекло', closed: true }

const PARAMS: EffectParam[] = [
  { key: 'strength', label: 'Сила', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0.6 },
  { key: 'size', label: 'Размер', type: 'percent', min: 0, max: 1, step: 0.002, digits: 1, def: 0.45 },
  { key: 'cx', label: 'Центр X', type: 'percent', min: -1, max: 2, def: 0.5 },
  { key: 'cy', label: 'Центр Y', type: 'percent', min: -1, max: 2, def: 0.5 },
  { key: 'zoom', label: 'Увеличение', type: 'percent', min: 0.2, max: 4, step: 0.005, digits: 0, def: 1 },
  { key: 'soft', label: 'Мягкость края', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0 },
  { key: 'around', label: 'Вокруг линзы', type: 'select', min: 0, max: 1, def: 0, options: [{ value: 0, label: 'Прозрачно' }, { value: 1, label: 'Картинка' }] },
  { key: 'disp', label: 'Дисперсия', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...glass },
  { key: 'rim', label: 'Кромка', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...glass },
  { key: 'rimWidth', label: 'Толщина кромки', type: 'number', min: 0.25, max: 40, step: 0.05, digits: 2, def: 1.5, ...glass, when: (v) => v.rim > 0 },
  { key: 'rimColor', label: 'Цвет кромки', type: 'color', def: [1, 1, 1, 1], ...glass, when: (v) => v.rim > 0 },
  { key: 'shade', label: 'Объём', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...glass },
]

const PRESETS: EffectDef['presets'] = [
  { id: 'cc', label: 'Как CC Lens', values: {} },
  { id: 'ball', label: 'Хрустальный шар', values: { strength: 1, zoom: 0.55, disp: 0.35, rim: 0.55, shade: 0.4 } },
  { id: 'planet', label: 'Планета', values: { strength: 1, zoom: 0.42, shade: 0.7 } },
  { id: 'loupe', label: 'Лупа', values: { around: 1, size: 0.3, strength: 0.35, zoom: 1.6, disp: 0.2, rim: 0.7 } },
  { id: 'drop', label: 'Капля', values: { around: 1, size: 0.25, strength: 1, disp: 0.5, rim: 0.45, shade: 0.15 } },
  { id: 'bulge', label: 'Вздутие', values: { around: 1, strength: 0.5, zoom: 1.7, soft: 1 } },
  { id: 'pinch', label: 'Вогнутая', values: { around: 1, strength: -0.9, disp: 0.3, rim: 0.5 } },
  { id: 'dent', label: 'Вмятина', values: { around: 1, strength: -0.3, zoom: 0.75, soft: 1 } },
]

/** Кадр не меняется: картинка вокруг, внутри ни сдвига, ни отделки — или линзы нет вовсе */
function idle(v: FxValues) {
  if (Math.round(v.around) !== 1) return false
  return v.size <= 0 || (v.strength === 0 && v.zoom === 1 && v.rim <= 0 && v.shade <= 0)
}

/** Рамка, к которой привязана линза, пиксели цели: на фоне — сам слой, у своей области корректирующего — она, иначе `ctx.rect` */
function boxOf(ctx: FxContext, w: number, h: number) {
  if (ctx.cover && ctx.anchor) return ctx.anchor
  if (ctx.beneath && ctx.region) return ctx.region
  const r = ctx.rect
  return { x: (r[0] + r[2] / 2) * w, y: (r[1] + r[3] / 2) * h, width: r[2] * w, height: r[3] * h, rotation: 0 }
}

/** Центр и радиус в рамке w×h: радиус — доля половины диагонали, как у кольца на холсте */
const circle = (v: FxValues, w: number, h: number) => ({ x: v.cx * w, y: v.cy * h, r: Math.max(0, v.size) * Math.hypot(w, h) / 2 })

/** Как далеко за рамку w×h линза достаёт: сам круг и выборка из-за него при увеличении меньше 100% */
function reach(v: FxValues, w: number, h: number) {
  const c = circle(v, w, h)
  const r = c.r * Math.max(1, 1 / Math.max(0.2, v.zoom)) * (1 + SPREAD * v.disp / 2)
  return Math.min(r, Math.max(0, r - Math.min(c.x, w - c.x, c.y, h - c.y)))
}

export const lens: EffectDef = {
  type: 'lens',
  name: 'Lens',
  category: 'Стилизация',
  canvas: { center: { x: 'cx', y: 'cy', r: 'size', place: true } },
  params: PARAMS,
  presets: PRESETS,
  // Слою: круг больше рамки выносит выпуклую картинку за неё
  pad: (v, box) => (idle(v) ? 0 : reach(v, box.width, box.height) + 2),
  overscan: (v, _px, frame) => (idle(v) ? 0 : reach(v, frame.width, frame.height) + 2),
  neutral: idle,
  render(ctx, input, v) {
    if (idle(v)) return input
    const box = boxOf(ctx, input.width, input.height)
    const c = circle(v, box.width, box.height)
    const a = (box.rotation * Math.PI) / 180, ox = c.x - box.width / 2, oy = c.y - box.height / 2
    const zoom = Math.max(0.2, v.zoom), strength = Math.min(1, Math.max(-1, v.strength))
    const r = ctx.rect
    // Отсчётов спектра — по раздвигу в пикселях, шаг около пикселя: семь отсчётов разводили тонкую линию на копии
    const spread = SPREAD * v.disp * c.r * (BEND * Math.abs(strength) + Math.abs(1 / zoom - 1))
    return ctx.pass(FRAGMENT, {
      uInput: input,
      // У слоя настоящая картинка — его рамка. За ней у фото и видео отражение: сжатый шар внутри рамки слоя заполнен, без пустой полосы.
      // У текста и фигур за рамкой пусто, у папки за окном запаса — тоже, у корректирующего и фона за кадром — отражение
      uReal: ctx.layer ? [r[0], r[1], r[0] + r[2], r[1] + r[3]] : ctx.real,
      uOutside: ctx.layer ? (ctx.solid ? 0 : 2) : ctx.bounded ? 2 : 0,
      uC: [box.x + Math.cos(a) * ox - Math.sin(a) * oy, box.y + Math.sin(a) * ox + Math.cos(a) * oy],
      uR: Math.max(1e-3, c.r),
      uK: strength,
      uZoom: zoom,
      uSoft: Math.min(1, Math.max(0, v.soft)),
      uDisp: SPREAD * v.disp,
      uTaps: spread > 0.5 ? Math.min(MAX_TAPS, Math.max(3, Math.ceil(spread))) : 1,
      uRim: Math.min(1, Math.max(0, v.rim)) * v.rimColor[3],
      uRimW: Math.max(0.25, v.rimWidth) * ctx.pxPerUnit,
      uRimColor: [v.rimColor[0], v.rimColor[1], v.rimColor[2]],
      uShade: Math.min(1, Math.max(0, v.shade)),
      uKeep: Math.round(v.around) === 1,
      // Фото и видео линза не выносит за рамку, как слой в AE: иначе отражение за краем рисовалось бы на пустых полях кадра
      uClip: ctx.layer && ctx.solid,
    })
  },
}
