/// «Линии»: ряд плавных волнистых линий одна под другой, как шёлковые нити. Соседние похожи, но не одинаковы.
/// Линии шевелятся на месте (шум ходит по кругу и возвращается) или бегут вдоль себя.
/// Шум повторяется по X через 256 ячеек, поэтому фаза бега сворачивается без скачка. Цвет может переходить во второй слева направо.
import { BG_GLSL, bgPass, foldPhase, maskParams, whereParam } from './bgCommon'
import type { EffectDef } from './types'

const FRAGMENT = /* glsl */ `
${BG_GLSL}
uniform vec4 uColor, uColor2;
uniform vec2 uTurn, uLoop;
uniform float uGap, uAmp, uLen, uOpacity, uWidth, uPhase, uTogether, uEdge, uThick;

float flow(vec2 x) {
  float s = 0.0, a = 0.5;
  for (int k = 0; k < 3; k++) { s += a * vnoiseP(x, 21u + uint(k) * 97u, 256 << k); x = x * 2.0 + vec2(0.0, 17.0); a *= 0.5; }
  return s / 0.875;
}
void main() {
  vec4 base = texture(uInput, vUv);
  vec2 q = bgQ();
  vec2 p = mat2(uTurn.x, uTurn.y, -uTurn.y, uTurn.x) * bgPoint(q);
  float f = (p.y + uAmp * (flow(vec2(p.x / uLen + uPhase, p.y / (uGap * mix(1.0, 40.0, uTogether))) + uLoop) - 0.5) * 2.0) / uGap;
  float fw = max(fwidth(f), 1e-5);
  float d = abs(fract(f - 0.5) - 0.5) / fw;
  float hw = uWidth * uPx * 0.5 * (1.0 + uThick * 2.0 * (1.0 - abs(2.0 * q.y - 1.0)));
  float line = band(d, hw, 1.0) * uOpacity * (1.0 - smoothstep(0.25, 0.5, fw));
  vec2 c = q - 0.5;
  line *= 1.0 - uEdge * smoothstep(0.3, 0.75, length(c * vec2(uBox.x / uBox.y, 1.0)) / max(1.0, uBox.x / uBox.y));
  vec4 color = mix(uColor, uColor2, smoothstep(0.0, 1.0, q.x));
  bgOut(base, color.rgb, line * color.a * bgFade(q));
}`

const view = { group: 'Вид', closed: true }

export const bgLines: EffectDef = {
  type: 'bgLines',
  name: 'Линии',
  category: 'Фон',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
    { key: 'gap', label: 'Расстояние между линиями', type: 'number', min: 2, max: 600, step: 0.5, digits: 1, def: 24 },
    { key: 'amp', label: 'Размах волны', type: 'number', min: 0, max: 1000, step: 1, digits: 0, def: 90 },
    { key: 'len', label: 'Длина волны', type: 'number', min: 30, max: 5000, step: 1, digits: 0, def: 600 },
    { key: 'color', label: 'Цвет', type: 'color', def: [1, 1, 1, 1] },
    { key: 'opacity', label: 'Непрозрачность', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.4 },
    { key: 'width', label: 'Толщина', type: 'number', min: 0.2, max: 20, step: 0.1, digits: 1, def: 1 },
    { key: 'move', label: 'Движение', type: 'select', def: 0, options: ['Шевелятся на месте', 'Бегут'].map((label, value) => ({ value, label })) },
    { key: 'wiggle', label: 'Размах шевеления', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.4, when: (v) => Math.round(v.move) === 0 },
    { key: 'speed', label: 'Скорость', type: 'number', min: -3, max: 3, step: 0.01, digits: 2, unit: '/с', def: 0.15, rate: true },
    { key: 'color2', label: 'Цвет справа', type: 'color', def: [1, 1, 1, 1], ...view },
    { key: 'together', label: 'Согласованность', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.7, ...view },
    { key: 'angle', label: 'Поворот', type: 'angle', step: 1, digits: 0, def: 0, ...view },
    { key: 'edge', label: 'Гаснут к краям', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.4, ...view },
    { key: 'thick', label: 'Толще в середине', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...view },
    ...maskParams(view),
    whereParam(view),
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...view },
  ],
  presets: [
    { label: 'Шёлк', values: {} },
    { label: 'Спокойное море', values: { amp: 30, len: 900, together: 0.9 } },
    { label: 'Звук', values: { together: 0.2, amp: 140, len: 200, gap: 40 } },
    { label: 'Вертикальные', values: { angle: 90 } },
    { label: 'Плотные нити', values: { gap: 9, width: 0.6, opacity: 0.35 } },
    { label: 'Переход цвета', values: { color: [1, 0.55, 0.75, 1], color2: [0.45, 0.75, 1, 1], opacity: 0.6, thick: 0.6 } },
  ],
  neutral: (v) => v.amount <= 0,
  animated: (v) => v.amount > 0 && v.speed !== 0 && (Math.round(v.move) === 1 || v.wiggle > 0),
  render(ctx, input, v) {
    if (v.amount <= 0) return input
    const a = v.angle * Math.PI / 180
    // Шум повторяется через 256 по X: фазу сворачиваем по этому периоду.
    const run = Math.round(v.move) === 1
    const phase = run ? (((v.speedPhase ?? 0) % 256) + 256) % 256 : 0
    const turn = run ? 0 : foldPhase(v, 'speed') * 2 * Math.PI
    const loop = run ? [0, 0] : [v.wiggle * 0.8 * Math.cos(turn), v.wiggle * 0.8 * Math.sin(turn)]
    return bgPass(ctx, input, v, FRAGMENT, {
      uColor: v.color, uColor2: v.color2, uTurn: [Math.cos(a), Math.sin(a)], uGap: v.gap, uAmp: v.amp, uLen: v.len,
      uOpacity: v.opacity, uWidth: v.width, uPhase: phase, uLoop: loop, uTogether: v.together, uEdge: v.edge, uThick: v.thick,
    })
  },
}
