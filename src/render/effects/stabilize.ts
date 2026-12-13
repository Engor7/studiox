/// «Стабилизация» видео (T3): кадр слоя сдвигается, поворачивается и увеличивается против тряски, как «Стабилизатор
/// деформации» в AE — внутри слоя, его позиция, масштаб и поворот не трогаются. Поправку кадра даёт рендер из анализа
/// движения видео (`lib/stabPath.ts`, значения a0…a5 и ready). Выборка бикубическая (Катмулл — Ром): сдвиг на доли
/// пикселя и небольшое увеличение не мылят кадр, как билинейная.
import type { EffectDef, FxContext, FxImage, FxValues } from './types'

const FRAGMENT = /* glsl */ `
uniform sampler2D uInput;
uniform vec4 uRect;
uniform vec2 uBox;
uniform mat2 uLin;
uniform vec2 uShift;
uniform bool uSolid;

// Катмулл — Ром девятью билинейными выборками
vec4 cubic(vec2 uv) {
  vec2 size = vec2(textureSize(uInput, 0));
  vec2 sp = uv * size;
  vec2 p1 = floor(sp - 0.5) + 0.5;
  vec2 f = sp - p1;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 t0 = (p1 - 1.0) / size, t3 = (p1 + 2.0) / size, t12 = (p1 + w2 / w12) / size;
  vec4 r = texture(uInput, vec2(t0.x, t0.y)) * w0.x * w0.y
    + texture(uInput, vec2(t12.x, t0.y)) * w12.x * w0.y
    + texture(uInput, vec2(t3.x, t0.y)) * w3.x * w0.y
    + texture(uInput, vec2(t0.x, t12.y)) * w0.x * w12.y
    + texture(uInput, vec2(t12.x, t12.y)) * w12.x * w12.y
    + texture(uInput, vec2(t3.x, t12.y)) * w3.x * w12.y
    + texture(uInput, vec2(t0.x, t3.y)) * w0.x * w3.y
    + texture(uInput, vec2(t12.x, t3.y)) * w12.x * w3.y
    + texture(uInput, vec2(t3.x, t3.y)) * w3.x * w3.y;
  // Звон у резких краёв не выводит за допустимый премультиплированный цвет
  r = max(r, 0.0);
  return vec4(min(r.rgb, r.a), min(r.a, 1.0));
}

void main() {
  vec2 q = (vUv - uRect.xy) / uRect.zw;
  // Точка слоя (единицы слоя от середины) показывает кадр в Z·S⁻¹ от неё
  vec2 src = uLin * ((q - 0.5) * uBox) + uShift;
  vec2 s = src / uBox + 0.5;
  vec2 texel = 1.0 / vec2(textureSize(uInput, 0));
  vec2 lo = uRect.xy + texel * 1.5, hi = uRect.xy + uRect.zw - texel * 1.5;
  vec2 uv = uRect.xy + s * uRect.zw;
  // За краем кадра файла — пусто (видно только с «допустить края»), край сглажен на пиксель
  vec2 cover = clamp((0.5 - abs(s - 0.5)) * uRect.zw / texel + 0.5, 0.0, 1.0);
  o = cubic(clamp(uv, lo, hi)) * cover.x * cover.y;
  if (!uSolid) o *= step(0.0, q.x) * step(q.x, 1.0) * step(0.0, q.y) * step(q.y, 1.0);
}`

const detail = { group: 'Подробно', closed: true, fixed: true } as const

/** Точка слоя q показывает кадр файла в `(uLin·((q − 0,5)·uBox) + uShift) / uBox + 0,5`. Тем же путём идёт карта глубины слоя. */
export function stabMap(ctx: Pick<FxContext, 'rect' | 'pxPerUnit'>, input: FxImage, v: FxValues) {
  const box = [ctx.rect[2] * input.width / ctx.pxPerUnit, ctx.rect[3] * input.height / ctx.pxPerUnit]
  const L = Math.min(box[0], box[1])
  // A = Z·S (доли меньшей стороны → единицы слоя: сдвиг × L), в шейдер — обратная
  const a = v.a0, b = v.a1, c = v.a2, d = v.a3, e = v.a4 * L, f = v.a5 * L
  const det = a * d - b * c || 1e-12
  const ia = d / det, ib = -b / det, ic = -c / det, id = a / det
  // mat2 столбцами: (ia, ib) и (ic, id)
  return { uBox: box, uLin: [ia, ib, ic, id], uShift: [-(ia * e + ic * f), -(ib * e + id * f)] }
}

export const stabilize: EffectDef = {
  type: 'stabilize', name: 'Стабилизация', category: 'Видео',
  params: [
    { key: 'mode', label: 'Режим', type: 'select', def: 0, options: [{ value: 0, label: 'Плавно' }, { value: 1, label: 'Штатив' }] },
    { key: 'smooth', label: 'Плавность', type: 'percent', min: 0, max: 1, def: 0.5, fixed: true, when: (v) => v.mode < 0.5 },
    { key: 'rotate', label: 'Гасить повороты', type: 'toggle', def: 1, ...detail },
    { key: 'edges', label: 'Меньше увеличения, допустить края', type: 'toggle', def: 0, ...detail },
  ],
  stabilize: true,
  neutral: (v) => !v.ready,
  render(ctx, input, v) {
    if (!v.ready) return input
    return ctx.pass(FRAGMENT, { uInput: input, uRect: ctx.rect, ...stabMap(ctx, input, v), uSolid: ctx.solid })
  },
}
