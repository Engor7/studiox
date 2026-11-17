/// «Сетка» поверх заливки: тонкие и крупные линии, знаки с ореолом и перспектива.
/// Рисунок в единицах слоя, движение разделено на целые ячейки и остаток ради точности длинного таймлайна.
import { MOTION_GLSL, MOTION_PARAMS, motionAnimated, motionOffset, motionUniforms } from './motion'
import { HASH_GLSL } from './noiseGlsl'
import type { EffectDef, FxValues } from './types'

const FRAGMENT = /* glsl */ `
${HASH_GLSL}
${MOTION_GLSL}
uniform sampler2D uInput;
uniform vec4 uRect, uColor, uMarkColor;
uniform vec2 uBox, uCell, uTurn;
uniform float uAmount, uOpacity, uWidth, uDashCount, uDash;
uniform float uMajorWidth, uMajorOpacity, uMarkSize, uGlow, uTwinkle, uTilt, uFade;
uniform int uStyle, uMarks, uMajor, uMarkAt;

float cover(float d, float radius, float aa) {
  return 1.0 - smoothstep(radius - aa, radius + aa, d);
}
ivec2 remainder(ivec2 n, int step) {
  return (n % step + step) % step;
}
float lineMask(vec2 p, float width, vec2 aa, float alongCell) {
  if (uStyle == 3) return 0.0;
  if (uStyle == 0) return cover(abs(p.x), width * 0.5, aa.x);
  float along = (fract(p.y / alongCell * uDashCount + 0.5) - 0.5) * alongCell / uDashCount;
  if (uStyle == 2) return cover(length(vec2(p.x, along)), width * 0.5, max(aa.x, aa.y));
  return cover(abs(p.x), width * 0.5, aa.x) * cover(abs(along), alongCell / uDashCount * uDash * 0.5, aa.y);
}
float markMask(vec2 p, float aa) {
  if (uMarks == 1) return cover(length(p), uMarkSize, aa);
  if (uMarks == 4) return cover(abs(length(p) - uMarkSize), uWidth * 0.5, aa);
  if (uMarks == 5) return cover(abs(p.x) + abs(p.y), uMarkSize, aa * 1.41421356);
  if (uMarks == 2) p = vec2(p.x + p.y, p.y - p.x) * 0.70710678;
  vec2 d = abs(p);
  return max(cover(d.x, uWidth * 0.5, aa) * cover(d.y, uMarkSize, aa),
             cover(d.y, uWidth * 0.5, aa) * cover(d.x, uMarkSize, aa));
}
void main() {
  vec4 base = texture(uInput, vUv);
  vec2 q = (vUv - uRect.xy) / uRect.zw;
  vec2 p = (q - 0.5) * uBox;
  p = mat2(uTurn.x, -uTurn.y, uTurn.y, uTurn.x) * p;
  float w = 1.0 - uTilt * 0.85 * (1.0 - clamp(q.y, 0.0, 1.0));
  p = vec2(p.x, p.y - uBox.y * 0.5) / w + vec2(0.0, uBox.y * 0.5);
  vec2 g = p / uCell;
  vec2 derivative = max(fwidth(g), vec2(1e-5));
  vec2 aa = derivative * uCell;
  ivec2 node;
  vec2 r = (motionCell(g + 0.5, 0, node) - 0.5) * uCell;
  ivec2 rem = uMajor > 0 ? remainder(node, uMajor) : ivec2(1);
  vec2 major = uMajor > 0 ? vec2(equal(rem, ivec2(0))) : vec2(0.0);
  vec2 width = uWidth * mix(vec2(1.0), vec2(uMajorWidth), major);
  vec2 opacity = mix(vec2(uOpacity), vec2(uMajorOpacity), major);
  vec2 lines = vec2(lineMask(r, width.x, aa, uCell.y), lineMask(r.yx, width.y, aa.yx, uCell.x));
  // Когда ячейка мельче трёх пикселей, рисунок затухает до появления муара.
  float resolved = 1.0 - smoothstep(0.25, 0.35, max(derivative.x, derivative.y));
  float flicker = mix(1.0, cellFlicker(node, 1u), uMFlicker);
  float line = max(lines.x * opacity.x, lines.y * opacity.y) * uColor.a * flicker;
  vec3 rgb = base.a > 0.0 ? base.rgb / base.a : vec3(0.0);
  vec3 pattern = mix(rgb, uColor.rgb, line);
  if (uMarks != 0 && (uMarkAt == 0 || uMajor > 0)) {
    ivec2 markNode = node;
    vec2 markR = r;
    // Ищем ближайший крупный узел, чтобы широкий ореол не обрывался на границе мелкой клетки.
    if (uMarkAt == 1 && uMajor > 0) {
      vec2 near = floor((r / uCell + vec2(rem)) / float(uMajor) + 0.5);
      markR = (r / uCell + vec2(rem) - near * float(uMajor)) * uCell;
      markNode = node - rem + ivec2(near) * uMajor;
    }
    float brightness = mix(1.0, cellFlicker(markNode, 3u), uTwinkle) * mix(1.0, cellFlicker(markNode, 1u), uMFlicker);
    float mark = markMask(markR, max(aa.x, aa.y)) * uMarkColor.a * brightness;
    pattern = mix(pattern, uMarkColor.rgb, mark);
    float radius = length(markR) / (uMarkSize * 3.0);
    float glow = uGlow * exp(-radius * radius) * uMarkColor.a * brightness;
    pattern += (1.0 - pattern) * uMarkColor.rgb * glow;
  }
  float edge = length((q - 0.5) * uBox) / (length(uBox) * 0.5);
  float amount = uAmount * resolved * (1.0 - uFade * smoothstep(0.3, 0.75, edge));
  o = vec4(mix(rgb, pattern, amount) * base.a, base.a);
}`

const lines = { group: 'Линии', closed: true }
const major = { group: 'Крупная сетка', closed: true }
const marks = { group: 'Знаки', closed: true }
const view = { group: 'Вид', closed: true }

export const bgGrid: EffectDef = {
  type: 'bgGrid',
  name: 'Сетка',
  category: 'Фон',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
    { key: 'size', label: 'Размер клетки', type: 'number', min: 4, max: 2000, step: 1, digits: 1, def: 68 },
    { key: 'color', label: 'Цвет линий', type: 'color', def: [1, 1, 1, 1] },
    { key: 'opacity', label: 'Непрозрачность линий', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.3 },
    { key: 'width', label: 'Толщина', type: 'number', min: 0.2, max: 40, step: 0.1, digits: 1, def: 1.5 },
    { key: 'style', label: 'Линии', type: 'select', def: 0, options: ['Сплошные', 'Пунктир', 'Точками', 'Нет'].map((label, value) => ({ value, label })) },
    { key: 'marks', label: 'На пересечениях', type: 'select', def: 1, options: ['Ничего', 'Точка', 'Крестик', 'Плюс', 'Кружок', 'Ромб'].map((label, value) => ({ value, label })) },
    { key: 'dashCount', label: 'Штрихов на клетку', type: 'number', min: 1, max: 20, step: 1, digits: 0, def: 4, ...lines, when: (v) => v.style === 1 || v.style === 2 },
    { key: 'dash', label: 'Длина штриха', type: 'percent', min: 0.05, max: 0.95, step: 0.005, digits: 0, def: 0.5, ...lines, when: (v) => v.style === 1 },
    { key: 'ratio', label: 'Вытянуть клетку', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0, ...lines },
    { key: 'angle', label: 'Поворот', type: 'angle', step: 1, digits: 0, def: 0, ...lines },
    { key: 'major', label: 'Крупная сетка: каждая', type: 'number', min: 0, max: 16, step: 1, digits: 0, def: 2, ...major },
    { key: 'majorWidth', label: 'Толщина крупной', type: 'percent', min: 1, max: 6, step: 0.01, digits: 0, def: 1.6, ...major },
    { key: 'majorOpacity', label: 'Непрозрачность крупной', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.55, ...major },
    { key: 'markAt', label: 'Где знаки', type: 'select', def: 1, options: ['На всех', 'Только на крупных'].map((label, value) => ({ value, label })), ...marks },
    { key: 'markSize', label: 'Размер знака', type: 'number', min: 0.5, max: 200, step: 0.5, digits: 1, def: 5, ...marks },
    { key: 'markColor', label: 'Цвет знака', type: 'color', def: [1, 1, 1, 1], ...marks },
    { key: 'markGlow', label: 'Свечение знака', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.6, ...marks },
    { key: 'twinkle', label: 'Знаки мерцают', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...marks },
    { key: 'tilt', label: 'Уходит вдаль', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...view },
    { key: 'fade', label: 'Гаснет к краям', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...view },
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...view },
    ...MOTION_PARAMS.map((p) => p.key === 'mFlickerRate' ? { ...p, when: (v: FxValues) => v.mFlicker > 0 || v.twinkle > 0 }
      : p.key === 'mSoft' ? { ...p, when: (v: FxValues) => v.mJitter > 0 || v.mFlicker > 0 || v.twinkle > 0 } : p),
  ],
  presets: [
    { label: 'Как в образце', values: {} },
    { label: 'Миллиметровка', values: { size: 20, major: 5, marks: 0 } },
    { label: 'Пунктир', values: { style: 1, marks: 3, markAt: 0 } },
    { label: 'Только знаки', values: { style: 3, marks: 3, markSize: 7, markAt: 0 } },
    { label: 'Точечная сетка', values: { style: 2, dashCount: 6 } },
    { label: 'Пол вдаль', values: { tilt: 0.7, fade: 0.6, mDriftY: 40 } },
    { label: 'Кружки', values: { marks: 4, markSize: 10 } },
  ],
  neutral: (v) => v.amount <= 0,
  animated: (v) => v.amount > 0 && (motionAnimated(v) || (v.twinkle > 0 && v.mFlickerRate > 0)),
  render(ctx, input, v) {
    if (v.amount <= 0) return input
    const a = v.angle * Math.PI / 180, c = Math.cos(a), s = Math.sin(a)
    const box = [ctx.rect[2] * input.width / ctx.pxPerUnit, ctx.rect[3] * input.height / ctx.pxPerUnit]
    const cell = [v.size * 2 ** v.ratio, v.size * 2 ** -v.ratio]
    const [dx, dy] = motionOffset(v)
    const cells: [number, number] = [(dx * c + dy * s) / cell[0], (-dx * s + dy * c) / cell[1]]
    // У знаков своя сила мерцания, но общие часы и плавность из группы движения.
    const motion = motionUniforms(Object.assign({}, v, { mFlicker: Math.max(v.mFlicker, v.twinkle) }), cells)
    return ctx.pass(FRAGMENT, {
      uInput: input, uRect: ctx.rect, uBox: box, uCell: cell, uTurn: [c, s],
      uAmount: v.amount, uColor: v.color, uOpacity: v.opacity, uWidth: v.width,
      uStyle: Math.round(v.style), uDashCount: Math.max(1, Math.round(v.dashCount)), uDash: v.dash,
      uMajor: Math.max(0, Math.round(v.major)), uMajorWidth: v.majorWidth, uMajorOpacity: v.majorOpacity,
      uMarks: Math.round(v.marks), uMarkAt: Math.round(v.markAt), uMarkSize: v.markSize,
      uMarkColor: v.markColor, uGlow: v.markGlow, uTwinkle: v.twinkle, uTilt: v.tilt, uFade: v.fade,
      ...motion, uMFlicker: v.mFlicker,
    })
  },
}
