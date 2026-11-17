/// «Сетка» поверх заливки: клетка, пунктир, точки, плюсы, строки или шахматка; крупная сетка с аккуратными знаками в узлах.
/// Вид: честная перспектива пола, мягкое затухание, подсветка пятном и клетки, которые загораются и гаснут.
/// По умолчанию сетка лежит на всём прямоугольнике слоя и видна без заливки; «По заливке» — только внутри силуэта.
/// Линия тоньше пикселя рисуется шириной в пиксель с меньшей непрозрачностью: так нет ряби и пропадающих линий.
/// Движение разделено на целые ячейки и остаток ради точности длинного таймлайна.
import { MOTION_GLSL, MOTION_PARAMS, motionAnimated, motionOffset, motionUniforms } from './motion'
import { HASH_GLSL } from './noiseGlsl'
import type { EffectDef } from './types'

const FRAGMENT = /* glsl */ `
${HASH_GLSL}
${MOTION_GLSL}
uniform sampler2D uInput;
uniform vec4 uRect, uColor;
uniform vec2 uBox, uCell, uTurn, uSpot;
uniform float uAmount, uOpacity, uWidth, uDashes, uDash;
uniform float uMajorWidth, uMajorOpacity, uMarkSize, uGap, uTilt, uFade, uLight, uSpotR;
uniform float uLit, uLitOpacity, uLitF;
uniform uint uLitI, uSeed;
uniform int uPattern, uMajor, uMarks, uMarkAt, uMask, uWhere;

// Полоса полуширины hw на расстоянии d при размере пикселя px: тоньше пикселя — шириной в пиксель, но бледнее.
float band(float d, float hw, float px) {
  float h = max(hw, px * 0.5);
  return (1.0 - smoothstep(h - px * 0.5, h + px * 0.5, d)) * min(1.0, hw / h);
}
float cellRand(ivec2 c, uint salt) {
  return hash01(pcg(uvec3(uint(c.x), uint(c.y), uSeed * 747796405u + salt)).x);
}
// Клетка загорается и гаснет плавно, у каждой своя фаза; гаснет до нуля, поэтому смена жребия незаметна.
float litCell(ivec2 c) {
  if (uLit <= 0.0) return 0.0;
  float t = uLitF + cellRand(c, 11u);
  float s = floor(t);
  uint n = uLitI + uint(s) + pcg(uvec3(uint(c.x), uint(c.y), uSeed)).y;
  if (hash01(pcg(uvec3(uint(c.x), uint(c.y), n)).x) >= uLit) return 0.0;
  float w = sin(3.14159265 * (t - s));
  return w * w;
}
float markMask(vec2 r, float size, float hw, float px) {
  if (uMarks == 2) return band(length(r), size * 0.6, px);
  if (uMarks == 4) return band(abs(length(r) - size), hw, px);
  if (uMarks == 3) r = vec2(r.x + r.y, r.y - r.x) * 0.70710678;
  vec2 d = abs(r);
  return max(band(d.x, hw, px) * band(d.y, size, px), band(d.y, hw, px) * band(d.x, size, px));
}
void main() {
  vec4 base = texture(uInput, vUv);
  vec3 rgb = base.a > 0.0 ? base.rgb / base.a : vec3(0.0);
  vec2 q = (vUv - uRect.xy) / uRect.zw;
  vec2 s = vec2(q.x - 0.5, 0.5 - q.y) * uBox;
  // Перспектива: плоскость наклонена вокруг горизонтальной оси через центр кадра, камера смотрит в центр.
  float f = uBox.y * 1.25;
  float depth = 1.0;
  vec2 p = s;
  if (uTilt > 0.0) {
    float a = uTilt * 1.36;
    float den = f * cos(a) - s.y * sin(a);
    if (den <= f * 0.02) { o = base; return; }
    depth = f * cos(a) / den;
    vec3 h = vec3(s, f) * depth;
    p = vec2(h.x, h.y * cos(a) + (h.z - f) * sin(a));
  }
  p = mat2(uTurn.x, uTurn.y, -uTurn.y, uTurn.x) * p;
  vec2 g = vec2(p.x, -p.y) / uCell;
  vec2 px = max(fwidth(g), vec2(1e-6)) * uCell;
  ivec2 node;
  vec2 r = (motionCell(g + 0.5, 0, node) - 0.5) * uCell;
  // Клетка, в которой точка, — между узлами; знак остатка говорит, с какой стороны узла.
  ivec2 cell = node - ivec2(lessThan(r, vec2(0.0)));
  vec2 major = vec2(0.0);
  if (uMajor > 1) major = vec2(equal((node % uMajor + uMajor) % uMajor, ivec2(0)));
  vec2 hw = uWidth * 0.5 * mix(vec2(1.0), vec2(uMajorWidth), major);
  vec2 alpha = mix(vec2(uOpacity), vec2(uMajorOpacity), major);
  float flick = mix(1.0, cellFlicker(node, 1u), uMFlicker);
  // Знак в узле: на всех узлах или там, где сходятся крупные линии. Вокруг знака линии обрываются на «Отступ».
  bool marked = uMarks > 0 && (uPattern < 2 || uPattern == 4) && (uMarkAt == 1 || uMajor < 2 || min(major.x, major.y) > 0.5);
  float markHw = max(uWidth * 0.5, 0.0);
  float reach = uMarks == 2 ? uMarkSize * 0.6 : uMarks == 3 ? uMarkSize * 0.70710678 : uMarkSize + (uMarks == 4 ? markHw : 0.0);
  float hole = min(reach + uGap, 0.45 * min(uCell.x, uCell.y));
  vec2 cut = marked && uGap > 0.0 ? vec2(smoothstep(hole - px.y, hole + px.y, abs(r.y)), smoothstep(hole - px.x, hole + px.x, abs(r.x))) : vec2(1.0);
  float a = 0.0;
  if (uPattern == 0 || uPattern == 4) {
    float lx = uPattern == 4 ? 0.0 : band(abs(r.x), hw.x, px.x) * alpha.x * cut.x;
    a = max(lx, band(abs(r.y), hw.y, px.y) * alpha.y * cut.y);
  } else if (uPattern == 1) {
    vec2 along = (fract(g * uDashes) - 0.5) / uDashes * uCell.yx;
    vec2 dash = vec2(band(abs(along.x), uCell.x / uDashes * uDash * 0.5, px.x), band(abs(along.y), uCell.y / uDashes * uDash * 0.5, px.y));
    a = max(band(abs(r.x), hw.x, px.x) * dash.y * alpha.x * cut.x, band(abs(r.y), hw.y, px.y) * dash.x * alpha.y * cut.y);
  } else if (uPattern == 2) {
    float big = min(major.x, major.y);
    a = band(length(r), max(hw.x, hw.y) * 1.6, max(px.x, px.y)) * mix(uOpacity, uMajorOpacity, big) * flick;
  } else if (uPattern == 3) {
    float big = min(major.x, major.y);
    float arm = uMarkSize * mix(1.0, 1.5, big);
    a = markMask(r, arm, mix(hw.x, hw.y, 0.5), max(px.x, px.y)) * mix(uOpacity, uMajorOpacity, big) * flick;
  } else {
    // Шахматка: чётность клетки, на стыке плавный переход шириной в пиксель.
    vec2 side = clamp(r / px + 0.5, 0.0, 1.0);
    vec2 odd = vec2(node & 1);
    vec2 k = mix(1.0 - odd, odd, side);
    a = (k.x + k.y - 2.0 * k.x * k.y) * uOpacity;
  }
  if (marked) {
    float m = markMask(r, uMarkSize, max(hw.x, hw.y), max(px.x, px.y));
    a = max(a, m * min(1.0, max(alpha.x, alpha.y) * 1.8) * flick);
  }
  float edge = min(abs(r.x), abs(r.y));
  float lit = litCell(cell) * uLitOpacity * smoothstep(hw.x + px.x, hw.x + px.x * 3.0, edge);
  // Клетки мельче трёх пикселей гаснут до появления муара; вдали пол ещё и уходит в дымку.
  float fine = max(px.x / uCell.x, px.y / uCell.y);
  float vis = (1.0 - smoothstep(0.18, 0.33, fine)) * (uTilt > 0.0 ? 1.0 / (1.0 + (depth - 1.0) * 0.18) : 1.0);
  vec2 c = q - 0.5;
  float fade = 1.0;
  if (uMask == 1) fade = 1.0 - smoothstep(0.15, 0.72, length(c * vec2(uBox.x / uBox.y, 1.0)) / max(1.0, uBox.x / uBox.y));
  else if (uMask == 2) fade = smoothstep(0.0, 0.85, q.y);
  else if (uMask == 3) fade = smoothstep(0.0, 0.85, 1.0 - q.y);
  else if (uMask == 4) fade = 1.0 - smoothstep(0.2, 0.5, max(abs(c.x), abs(c.y)));
  vis *= mix(1.0, fade, uFade);
  if (uLight > 0.0) {
    vec2 d = (q - uSpot) * uBox / length(uBox);
    float spot = exp(-dot(d, d) / (uSpotR * uSpotR));
    vis *= mix(1.0, 0.08 + 1.5 * spot, uLight);
  }
  float cover = clamp(max(a, lit) * vis, 0.0, 1.0) * uColor.a * uAmount;
  if (uWhere == 1) { o = vec4(mix(rgb, uColor.rgb, cover) * base.a, base.a); return; }
  // Рисунок поверх слоя в его рамке: на непрозрачной заливке то же, что «По заливке», без заливки — сама сетка.
  cover *= float(all(greaterThanEqual(q, vec2(0.0))) && all(lessThanEqual(q, vec2(1.0))));
  o = vec4(uColor.rgb * cover, cover) + base * (1.0 - cover);
}`

const major = { group: 'Крупная сетка', closed: true }
const nodes = { group: 'Узлы', closed: true }
const look = { group: 'Свет и затухание', closed: true }
const cells = { group: 'Клетки', closed: true }
const view = { group: 'Вид', closed: true }
const lined = (v: Record<string, number>) => Math.round(v.pattern) < 2 || Math.round(v.pattern) === 4

export const bgGrid: EffectDef = {
  type: 'bgGrid',
  name: 'Сетка',
  category: 'Фон',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
    { key: 'pattern', label: 'Узор', type: 'select', def: 0, options: ['Клетка', 'Пунктир', 'Точки', 'Плюсы', 'Строки', 'Шахматка'].map((label, value) => ({ value, label })) },
    { key: 'size', label: 'Размер клетки', type: 'number', min: 4, max: 2000, step: 1, digits: 1, def: 64 },
    { key: 'color', label: 'Цвет', type: 'color', def: [1, 1, 1, 1] },
    { key: 'opacity', label: 'Непрозрачность', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.2 },
    { key: 'width', label: 'Толщина', type: 'number', min: 0.2, max: 40, step: 0.1, digits: 1, def: 1, when: (v) => Math.round(v.pattern) !== 5 },
    { key: 'dashes', label: 'Штрихов на клетку', type: 'number', min: 1, max: 20, step: 1, digits: 0, def: 4, when: (v) => Math.round(v.pattern) === 1 },
    { key: 'dash', label: 'Длина штриха', type: 'percent', min: 0.05, max: 0.95, step: 0.005, digits: 0, def: 0.5, when: (v) => Math.round(v.pattern) === 1 },
    { key: 'markSize', label: 'Размер плюса', type: 'number', min: 0.5, max: 200, step: 0.5, digits: 1, def: 5, when: (v) => Math.round(v.pattern) === 3 },
    { key: 'major', label: 'Крупная: каждая', type: 'number', min: 0, max: 16, step: 1, digits: 0, def: 2, ...major, when: (v) => Math.round(v.pattern) !== 5 },
    { key: 'majorWidth', label: 'Толщина крупной', type: 'percent', min: 1, max: 4, step: 0.01, digits: 0, def: 1, ...major, when: (v) => v.major > 1 && Math.round(v.pattern) !== 5 },
    { key: 'majorOpacity', label: 'Непрозрачность крупной', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.45, ...major, when: (v) => v.major > 1 && Math.round(v.pattern) !== 5 },
    { key: 'marks', label: 'Знак в узлах', type: 'select', def: 1, options: ['Нет', 'Плюс', 'Точка', 'Крестик', 'Кружок'].map((label, value) => ({ value, label })), ...nodes, when: lined },
    { key: 'markAt', label: 'Где', type: 'select', def: 0, options: ['На крупных', 'На всех'].map((label, value) => ({ value, label })), ...nodes, when: (v) => lined(v) && v.marks > 0 && v.major > 1 },
    { key: 'markArm', label: 'Размер знака', type: 'number', min: 0.5, max: 200, step: 0.5, digits: 1, def: 7, ...nodes, when: (v) => lined(v) && v.marks > 0 },
    { key: 'gap', label: 'Отступ', type: 'number', min: 0, max: 200, step: 0.5, digits: 1, def: 4, ...nodes, when: (v) => lined(v) && v.marks > 0 },
    { key: 'mask', label: 'Затухание', type: 'select', def: 0, options: ['Нет', 'К краям', 'Вверх', 'Вниз', 'Рамкой'].map((label, value) => ({ value, label })), ...look },
    { key: 'fade', label: 'Сила затухания', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1, ...look, when: (v) => v.mask > 0 },
    { key: 'light', label: 'Подсветка', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...look },
    { key: 'cx', label: 'Свет X', type: 'percent', min: -1, max: 2, step: 0.005, digits: 0, def: 0.5, ...look, when: (v) => v.light > 0 },
    { key: 'cy', label: 'Свет Y', type: 'percent', min: -1, max: 2, step: 0.005, digits: 0, def: 0.4, ...look, when: (v) => v.light > 0 },
    { key: 'spot', label: 'Размер света', type: 'percent', min: 0.05, max: 1.5, step: 0.005, digits: 0, def: 0.4, ...look, when: (v) => v.light > 0 },
    { key: 'roam', label: 'Свет ходит', type: 'number', min: 0, max: 2, step: 0.01, digits: 2, unit: '/с', def: 0, rate: true, ...look, when: (v) => v.light > 0 },
    { key: 'lit', label: 'Загораются', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...cells },
    { key: 'litOpacity', label: 'Яркость клеток', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.14, ...cells, when: (v) => v.lit > 0 },
    { key: 'litRate', label: 'Смена', type: 'number', min: 0, max: 5, step: 0.05, digits: 2, unit: '/с', def: 0.4, rate: true, ...cells, when: (v) => v.lit > 0 },
    { key: 'where', label: 'Где', type: 'select', def: 0, options: ['Весь слой', 'По заливке'].map((label, value) => ({ value, label })), ...view },
    { key: 'tilt', label: 'Пол вдаль', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...view },
    { key: 'ratio', label: 'Вытянуть клетку', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0, ...view },
    { key: 'angle', label: 'Поворот', type: 'angle', step: 1, digits: 0, def: 0, ...view },
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...view },
    ...MOTION_PARAMS,
  ],
  canvas: { center: { x: 'cx', y: 'cy', place: true } },
  presets: [
    { label: 'Обычная', values: {} },
    { label: 'Чертёж', values: { size: 24, major: 5, opacity: 0.1, majorOpacity: 0.3, marks: 0 } },
    { label: 'Точки', values: { pattern: 2, size: 32, opacity: 0.3, majorOpacity: 0.3, mask: 1 } },
    { label: 'Плюсы', values: { pattern: 3, size: 80, opacity: 0.3, majorOpacity: 0.55, markSize: 6 } },
    { label: 'Перекрестья', values: { size: 96, major: 0, opacity: 0.28, marks: 4, markArm: 7, gap: 6, mask: 1, fade: 0.7 } },
    { label: 'Плитка', values: { size: 140, width: 8, color: [0, 0, 0, 1], opacity: 0.28, major: 0, marks: 0 } },
    { label: 'Пунктир', values: { pattern: 1, size: 72, opacity: 0.22, majorOpacity: 0.22, marks: 0 } },
    { label: 'Тетрадь', values: { pattern: 4, size: 44, opacity: 0.14, major: 0, marks: 0, mask: 2, fade: 0.6 } },
    { label: 'Шахматка', values: { pattern: 5, size: 120, opacity: 0.05, mask: 1, fade: 0.8 } },
    { label: 'Подсветка', values: { size: 48, opacity: 0.3, majorOpacity: 0.5, light: 1, cy: 0.35, spot: 0.45, roam: 0.08 } },
    { label: 'Живые клетки', values: { size: 64, major: 0, marks: 0, opacity: 0.12, lit: 0.12, litOpacity: 0.16, mask: 1 } },
    { label: 'Пол', values: { tilt: 0.75, size: 90, major: 4, majorOpacity: 0.6, marks: 0, opacity: 0.4, mask: 2, fade: 0.5, mDriftY: -40 } },
  ],
  neutral: (v) => v.amount <= 0,
  animated: (v) => v.amount > 0 && (motionAnimated(v) || (v.light > 0 && v.roam > 0) || (v.lit > 0 && v.litRate > 0)),
  render(ctx, input, v) {
    if (v.amount <= 0) return input
    const a = v.angle * Math.PI / 180, c = Math.cos(a), s = Math.sin(a)
    const box = [ctx.rect[2] * input.width / ctx.pxPerUnit, ctx.rect[3] * input.height / ctx.pxPerUnit]
    const cell = [v.size * 2 ** v.ratio, v.size * 2 ** -v.ratio]
    // Сдвиг в координатах рисунка: после поворота, ось Y вниз, как у номеров узлов.
    const [dx, dy] = motionOffset(v)
    const cells: [number, number] = [(dx * c - dy * s) / cell[0], (dx * s + dy * c) / cell[1]]
    // Свет обходит восьмёркой вокруг своего места и возвращается: фаза свёрнута до оборота.
    const roam = ((v.roamPhase ?? 0) % 1) * 2 * Math.PI
    const lit = v.lit > 0 ? (v.litRatePhase ?? 0) : 0
    const pattern = Math.round(v.pattern)
    return ctx.pass(FRAGMENT, {
      uInput: input, uRect: ctx.rect, uBox: box, uCell: cell, uTurn: [c, s],
      uAmount: v.amount, uColor: v.color, uOpacity: v.opacity, uWidth: v.width,
      uPattern: pattern, uDashes: Math.max(1, Math.round(v.dashes)), uDash: v.dash,
      uMajor: pattern === 5 ? 0 : Math.max(0, Math.round(v.major)), uMajorWidth: v.majorWidth, uMajorOpacity: v.majorOpacity,
      uMarks: Math.round(v.marks), uMarkAt: Math.round(v.markAt), uGap: v.gap, uMarkSize: pattern === 3 ? v.markSize : v.markArm,
      uWhere: Math.round(v.where), uMask: Math.round(v.mask), uFade: v.fade, uTilt: v.tilt,
      uLight: v.light, uSpot: [v.cx + 0.22 * Math.sin(roam), v.cy + 0.12 * Math.sin(2 * roam)], uSpotR: v.spot * 0.6,
      uLit: v.lit, uLitOpacity: v.litOpacity, uLitI: Math.floor(lit) >>> 0, uLitF: lit - Math.floor(lit),
      uSeed: Math.floor(v.seed) >>> 0,
      ...motionUniforms(v, cells),
    })
  },
}
