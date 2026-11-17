/// «Соты»: шестиугольники, ромбы или треугольники линиями, часть клеток мягко залита и мерцает.
/// Каждая форма считается в своей решётке, где клетки повторяются через целые шаги: сдвиг делится на целые шаги и остаток,
/// поэтому номер клетки не прыгает и через час движения, а заливка едет вместе с рисунком.
import { BG_GLSL, bgPass, maskParams, whereParam } from './bgCommon'
import { MOTION_GLSL, MOTION_PARAMS, motionAnimated, motionOffset, motionUniforms } from './motion'
import type { EffectDef } from './types'

const FRAGMENT = /* glsl */ `
${BG_GLSL}
${MOTION_GLSL}
uniform vec4 uColor, uFillColor;
uniform vec2 uTurn, uLatF;
uniform ivec2 uLatI;
uniform float uSize, uOpacity, uWidth, uFill, uShare, uInset;
uniform int uForm;

const vec2 HEX = vec2(1.0, 1.7320508);
// Расстояние до края клетки в долях размера и номер клетки.
float hexCell(vec2 x, out ivec2 id) {
  vec2 a = (floor(x / HEX) + 0.5) * HEX;
  vec2 b = (floor((x - HEX * 0.5) / HEX) + 1.0) * HEX;
  vec2 la = x - a, lb = x - b;
  bool first = dot(la, la) < dot(lb, lb);
  vec2 l = first ? la : lb;
  id = first ? ivec2(floor(x / HEX)) * 2 + 1 : ivec2(floor((x - HEX * 0.5) / HEX)) * 2 + 2;
  l = abs(l);
  return 0.5 - max(l.x, dot(l, vec2(0.5, 0.8660254)));
}
void main() {
  vec4 base = texture(uInput, vUv);
  vec2 q = bgQ();
  vec2 x = mat2(uTurn.x, uTurn.y, -uTurn.y, uTurn.x) * bgPoint(q) / uSize;
  float edge;
  ivec2 id;
  if (uForm == 0) {
    vec2 l = x / HEX - uLatF;
    edge = hexCell(fract(l) * HEX, id);
    // Решётка повторяется через HEX: у целого шага номер клетки сдвигается на два.
    id += (ivec2(floor(l)) - uLatI) * 2;
  } else if (uForm == 1) {
    vec2 g = vec2(x.x + x.y, x.x - x.y) * 0.70710678 - uLatF;
    vec2 f = fract(g);
    id = ivec2(floor(g)) - uLatI;
    edge = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
  } else {
    vec2 g = vec2(x.x - x.y * 0.57735027, x.y * 1.15470054) - uLatF;
    vec2 f = fract(g);
    bool up = f.x + f.y > 1.0;
    ivec2 c = ivec2(floor(g)) - uLatI;
    id = ivec2(c.x * 2 + int(up), c.y);
    edge = 0.8660254 * (up ? min(min(1.0 - f.x, 1.0 - f.y), f.x + f.y - 1.0) : min(min(f.x, f.y), 1.0 - f.x - f.y));
  }
  float d = edge * uSize, px = 1.0 / uPx;
  float line = uWidth > 0.0 ? band(d, uWidth * 0.5, px) * uOpacity * uColor.a : 0.0;
  float filled = cellRand(id, 9u) < uShare ? 1.0 : 0.0;
  float inner = smoothstep(uInset * uSize + uWidth * 0.5, uInset * uSize + uWidth * 0.5 + px, d);
  float fill = filled * inner * uFill * uFillColor.a * mix(1.0, cellFlicker(id, 5u), uMFlicker);
  // Линия поверх заливки: одно «поверх» на два цвета.
  float cover = 1.0 - (1.0 - line) * (1.0 - fill);
  vec3 color = cover > 0.0 ? (uColor.rgb * line + uFillColor.rgb * fill * (1.0 - line)) / cover : uColor.rgb;
  bgOut(base, color, cover * bgFade(q));
}`

const fillGroup = { group: 'Заливка', closed: true }
const view = { group: 'Вид', closed: true }

/** Переход из координат в долях размера в решётку формы, где клетки повторяются через целые шаги. */
function lattice(form: number, x: number, y: number): [number, number] {
  if (form === 0) return [x, y / 1.7320508]
  if (form === 1) return [(x + y) * 0.70710678, (x - y) * 0.70710678]
  return [x - y * 0.57735027, y * 1.15470054]
}

export const bgCells: EffectDef = {
  type: 'bgCells',
  name: 'Соты',
  category: 'Фон',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
    { key: 'form', label: 'Клетки', type: 'select', def: 0, options: ['Шестиугольники', 'Ромбы', 'Треугольники'].map((label, value) => ({ value, label })) },
    { key: 'size', label: 'Размер', type: 'number', min: 8, max: 2000, step: 1, digits: 1, def: 90 },
    { key: 'color', label: 'Цвет линий', type: 'color', def: [1, 1, 1, 1] },
    { key: 'opacity', label: 'Непрозрачность линий', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.25 },
    { key: 'width', label: 'Толщина', type: 'number', min: 0, max: 40, step: 0.1, digits: 1, def: 1.2 },
    { key: 'fill', label: 'Заливка клеток', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.12, ...fillGroup },
    { key: 'fillColor', label: 'Цвет заливки', type: 'color', def: [1, 1, 1, 1], ...fillGroup, when: (v) => v.fill > 0 },
    { key: 'share', label: 'Доля залитых', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.15, ...fillGroup, when: (v) => v.fill > 0 },
    { key: 'inset', label: 'Зазор заливки', type: 'percent', min: 0, max: 0.5, step: 0.005, digits: 0, def: 0.06, ...fillGroup, when: (v) => v.fill > 0 },
    { key: 'angle', label: 'Поворот', type: 'angle', step: 1, digits: 0, def: 0, ...view },
    ...maskParams(view),
    whereParam(view),
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...view },
    ...MOTION_PARAMS,
  ],
  presets: [
    { label: 'Соты', values: {} },
    { label: 'Соты с огоньками', values: { share: 0.2, fill: 0.22, mFlicker: 0.8, mFlickerRate: 1, mSoft: 1 } },
    { label: 'Ромбы', values: { form: 1, size: 70 } },
    { label: 'Треугольники', values: { form: 2, share: 0.25, fill: 0.08 } },
    { label: 'Толстые соты', values: { width: 7, opacity: 0.16, fill: 0, size: 120 } },
    { label: 'Только заливка', values: { width: 0, share: 0.5, inset: 0.1, fill: 0.14, mask: 1, fade: 0.8 } },
  ],
  neutral: (v) => v.amount <= 0,
  animated: (v) => v.amount > 0 && motionAnimated(v),
  render(ctx, input, v) {
    if (v.amount <= 0) return input
    const a = v.angle * Math.PI / 180, c = Math.cos(a), s = Math.sin(a)
    const form = Math.round(v.form)
    // Сдвиг рисунка — в координатах после поворота (ось Y вверх), в долях размера и затем в решётке формы.
    const [dx, dy] = motionOffset(v)
    const [lx, ly] = lattice(form, (dx * c - dy * s) / v.size, -(dx * s + dy * c) / v.size)
    const li = [Math.floor(lx), Math.floor(ly)]
    return bgPass(ctx, input, v, FRAGMENT, {
      uColor: v.color, uFillColor: v.fillColor, uTurn: [c, s], uSize: v.size, uOpacity: v.opacity, uWidth: v.width,
      uFill: v.fill, uShare: v.share, uInset: v.inset, uForm: form, uLatI: li, uLatF: [lx - li[0], ly - li[1]],
      ...motionUniforms(v, [0, 0]),
    })
  },
}
