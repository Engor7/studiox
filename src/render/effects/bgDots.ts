/// «Точки»: ровный или шахматный узор точек разной формы; размер может идти волной, точки — разбегаться и мерцать.
/// Точка ищется в своём ряду и в соседнем: в шахматном узоре крупная точка соседнего ряда заходит в чужую полосу.
import { BG_GLSL, bgPass, foldPhase, maskParams, whereParam } from './bgCommon'
import { MOTION_GLSL, MOTION_PARAMS, motionAnimated, motionOffset, motionUniforms } from './motion'
import type { EffectDef } from './types'

const FRAGMENT = /* glsl */ `
${BG_GLSL}
${MOTION_GLSL}
uniform vec4 uColor;
uniform vec2 uCell, uTurn, uWavePhase;
uniform float uOpacity, uDot, uWave, uWaveSize, uWaveF, uScatter, uVary;
uniform int uLayout, uShape, uWaveForm;

float box(vec2 p, vec2 b) {
  vec2 d = abs(p) - b;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}
// Расстояние со знаком до края точки радиуса r в единицах слоя.
float shape(vec2 l, float r) {
  if (uShape == 1) return box(l, vec2(r * 0.85));
  if (uShape == 2) return (abs(l.x) + abs(l.y) - r * 1.2) * 0.70710678;
  if (uShape == 3) return min(box(l, vec2(r, r * 0.3)), box(l, vec2(r * 0.3, r)));
  if (uShape == 4) return abs(length(l) - r * 0.8) - r * 0.2;
  return length(l) - r;
}
float wave(vec2 c) {
  if (uWaveForm == 1) return 0.5 + 0.5 * sin(6.2831853 * (length(c) / uWaveSize - uWaveF));
  if (uWaveForm == 2) return 0.5 + 0.5 * sin(6.2831853 * ((c.x + c.y) * 0.70710678 / uWaveSize - uWaveF));
  return smoothstep(0.2, 0.8, vnoise(c / uWaveSize + uWavePhase, 7u));
}
void main() {
  vec4 base = texture(uInput, vUv);
  vec2 q = bgQ();
  vec2 p = mat2(uTurn.x, uTurn.y, -uTurn.y, uTurn.x) * bgPoint(q);
  vec2 g = vec2(p.x, -p.y) / uCell;
  ivec2 node;
  vec2 r0 = motionCell(g + 0.5, 0, node) - 0.5;
  float px = 1.0 / uPx;
  float best = 1e9, alpha = 0.0;
  for (int k = 0; k < 2; k++) {
    int dy = k == 0 ? 0 : (r0.y < 0.0 ? -1 : 1);
    int row = node.y + dy;
    float shift = uLayout == 1 && (row & 1) == 1 ? 0.5 : 0.0;
    float lx = r0.x - shift;
    float n = floor(lx + 0.5);
    ivec2 id = ivec2(node.x + int(n), row);
    vec2 l = vec2(lx - n, r0.y - float(dy));
    vec2 jitter = (vec2(cellRand(id, 3u), cellRand(id, 4u)) - 0.5) * uScatter * (1.0 - uDot);
    vec2 local = (l - jitter) * uCell;
    vec2 center = p - vec2(local.x, -local.y);
    float size = uCell.x * uDot * 0.5 * mix(1.0, wave(center), uWave) * mix(1.0, 0.25 + cellRand(id, 5u), uVary);
    float d = shape(local, size);
    if (d < best) {
      best = d;
      alpha = (1.0 - smoothstep(-px * 0.5, px * 0.5, d)) * min(1.0, size / px) * mix(1.0, cellFlicker(id, 1u), uMFlicker);
    }
  }
  bgOut(base, uColor.rgb, alpha * uOpacity * uColor.a * bgFade(q));
}`

const waveGroup = { group: 'Волна', closed: true }
const view = { group: 'Вид', closed: true }

export const bgDots: EffectDef = {
  type: 'bgDots',
  name: 'Точки',
  category: 'Фон',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
    { key: 'step', label: 'Шаг', type: 'number', min: 4, max: 1000, step: 1, digits: 1, def: 40 },
    { key: 'dot', label: 'Размер точки', type: 'percent', min: 0.02, max: 1, step: 0.005, digits: 0, def: 0.1 },
    { key: 'color', label: 'Цвет', type: 'color', def: [1, 1, 1, 1] },
    { key: 'opacity', label: 'Непрозрачность', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.35 },
    { key: 'layout', label: 'Узор', type: 'select', def: 0, options: ['Квадратом', 'В шахматном порядке'].map((label, value) => ({ value, label })) },
    { key: 'shape', label: 'Форма', type: 'select', def: 0, options: ['Круг', 'Квадрат', 'Ромб', 'Плюс', 'Кольцо'].map((label, value) => ({ value, label })) },
    { key: 'wave', label: 'Волна размера', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...waveGroup },
    { key: 'waveForm', label: 'Вид волны', type: 'select', def: 0, options: ['Пятнами', 'От центра', 'По диагонали'].map((label, value) => ({ value, label })), ...waveGroup, when: (v) => v.wave > 0 },
    { key: 'waveSize', label: 'Размер волны', type: 'number', min: 50, max: 5000, step: 1, digits: 0, def: 600, ...waveGroup, when: (v) => v.wave > 0 },
    { key: 'waveSpeed', label: 'Скорость волны', type: 'number', min: -3, max: 3, step: 0.01, digits: 2, unit: '/с', def: 0.2, rate: true, ...waveGroup, when: (v) => v.wave > 0 },
    { key: 'scatter', label: 'Разброс', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...view },
    { key: 'vary', label: 'Разный размер', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...view },
    { key: 'angle', label: 'Поворот', type: 'angle', step: 1, digits: 0, def: 0, ...view },
    ...maskParams(view),
    whereParam(view),
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...view },
    ...MOTION_PARAMS,
  ],
  presets: [
    { label: 'Обычные', values: {} },
    { label: 'Полутон', values: { wave: 1, waveForm: 2, dot: 0.9, step: 28, waveSize: 3000, waveSpeed: 0, opacity: 0.5, layout: 1 } },
    { label: 'Дышащие пятна', values: { wave: 0.9, waveForm: 0, dot: 0.4, step: 36, opacity: 0.4, waveSpeed: 0.08 } },
    { label: 'Круги на воде', values: { wave: 1, waveForm: 1, waveSpeed: 0.5, dot: 0.5, step: 30, waveSize: 400, opacity: 0.45 } },
    { label: 'Плюсики', values: { shape: 3, step: 60, dot: 0.22, opacity: 0.3, mask: 1, fade: 0.8 } },
    { label: 'Кольца', values: { shape: 4, step: 56, dot: 0.3, opacity: 0.3, layout: 1 } },
    { label: 'Звёздное поле', values: { step: 70, dot: 0.06, vary: 1, scatter: 1, opacity: 0.8, mFlicker: 0.7, mFlickerRate: 1.5, mSoft: 1 } },
  ],
  neutral: (v) => v.amount <= 0,
  animated: (v) => v.amount > 0 && (motionAnimated(v) || (v.wave > 0 && v.waveSpeed !== 0)),
  render(ctx, input, v) {
    if (v.amount <= 0) return input
    const a = v.angle * Math.PI / 180, c = Math.cos(a), s = Math.sin(a)
    const cell = [v.step, v.step * (Math.round(v.layout) === 1 ? 0.8660254 : 1)]
    const [dx, dy] = motionOffset(v)
    const cells: [number, number] = [(dx * c - dy * s) / cell[0], (dx * s + dy * c) / cell[1]]
    // Пятна ходят по кругу в шуме и возвращаются: оборот волны — единица фазы.
    const turn = foldPhase(v, 'waveSpeed') * 2 * Math.PI
    return bgPass(ctx, input, v, FRAGMENT, {
      uColor: v.color, uCell: cell, uTurn: [c, s], uOpacity: v.opacity, uDot: v.dot,
      uLayout: Math.round(v.layout), uShape: Math.round(v.shape), uScatter: v.scatter, uVary: v.vary,
      uWave: v.wave, uWaveForm: Math.round(v.waveForm), uWaveSize: v.waveSize, uWaveF: foldPhase(v, 'waveSpeed'),
      uWavePhase: [1.3 * Math.cos(turn), 1.3 * Math.sin(turn)],
      ...motionUniforms(v, cells),
    })
  },
}
