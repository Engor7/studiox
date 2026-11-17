/// Рывок камеры: кривая пролёта и встряска в JS, зеркальное замощение и направленный смаз в одном проходе.
import { shakeAt } from './shake'
import type { EffectDef, FxValues } from './types'

const FRAGMENT = /* glsl */ `
uniform sampler2D uInput;
uniform vec4 uRect;
uniform vec2 uBox, uOffset, uDir, uTurn;
uniform float uZoom, uBlur, uSplit;

vec4 sampleAt(vec2 q) {
  q = abs(mod(q + 1.0, 2.0) - 1.0);
  vec2 texel = 0.5 / vec2(textureSize(uInput, 0));
  return texture(uInput, clamp(uRect.xy + q * uRect.zw, uRect.xy + texel, uRect.xy + uRect.zw - texel));
}
void main() {
  vec2 q = (vUv - uRect.xy) / uRect.zw;
  vec2 p = (q - 0.5) * uBox;
  p = vec2(uTurn.x * p.x + uTurn.y * p.y, -uTurn.y * p.x + uTurn.x * p.y) / uZoom;
  q = p / uBox + 0.5 - uOffset;
  vec2 fringe = uDir * (uSplit * uBlur * 0.15);
  vec4 sum = vec4(0.0);
  for (int i = 0; i < 16; i++) {
    float t = (float(i) + 0.5) / 16.0 - 0.5;
    vec2 src = q + uDir * (t * uBlur);
    vec4 g = sampleAt(src), r = sampleAt(src + fringe), b = sampleAt(src - fringe);
    sum += vec4(r.r, g.g, b.b, max(g.a, max(r.a, b.a)));
  }
  vec2 coverage = clamp((0.5 - abs((vUv - uRect.xy) / uRect.zw - 0.5)) * uRect.zw * vec2(textureSize(uInput, 0)) + 0.5, 0.0, 1.0);
  o = sum * (coverage.x * coverage.y / 16.0);
}`

function atEdge(p: number, mode: number) {
  return (p <= 0 && mode !== 2) || (p >= 1 && mode !== 1)
}

function progress(v: FxValues) {
  if (v.auto < 0.5) return v.p
  if (v.cd <= 0) return 1
  const duration = Math.max(1e-6, Math.min(v.duration, v.cd)), mode = Math.round(v.mode)
  const start = mode === 1 ? v.cd - duration : mode === 2 ? 0 : (v.cd - duration) * 0.5
  return Math.min(1, Math.max(0, (v.ct - start) / duration))
}

function path(p: number, k: number, mode: number) {
  if (mode === 1) return p ** k
  if (mode === 2) return -((1 - p) ** k)
  return p < 0.5 ? 0.5 * (2 * p) ** k : 1 - 0.5 * (2 - 2 * p) ** k
}

const detail = { group: 'Подробно', closed: true }

export const whip: EffectDef = {
  type: 'whip', name: 'Рывок', category: 'Переход', clipTime: true,
  params: [
    { key: 'auto', label: 'Автоматически', type: 'toggle', def: 1 },
    { key: 'duration', label: 'Длительность', type: 'number', min: 0.05, max: 10, step: 0.05, digits: 2, unit: 'с', def: 0.3, when: v => v.auto >= 0.5 },
    { key: 'p', label: 'Ход', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, when: v => v.auto < 0.5 },
    { key: 'mode', label: 'Где стоит', type: 'select', def: 0, options: ['Над стыком', 'Уход', 'Приход'].map((label, value) => ({ value, label })) },
    { key: 'angle', label: 'Направление', type: 'angle', step: 1, digits: 0, def: 0 },
    { key: 'dist', label: 'Пролёт', type: 'select', def: 2, options: [2, 4, 6].map(value => ({ value, label: `${value} ${value === 6 ? 'экранов' : 'экрана'}` })) },
    { key: 'blur', label: 'Смаз', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 1 },
    { key: 'shake', label: 'Встряска рукой', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.4 },
    { key: 'curve', label: 'Резкость рывка', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.6, ...detail },
    { key: 'shakeRot', label: 'Поворот встряски', type: 'angle', min: 0, max: 10, step: 0.1, digits: 1, def: 1.5, ...detail },
    { key: 'zoomAmp', label: 'Наезд', type: 'percent', min: 0, max: 0.5, step: 0.005, digits: 0, def: 0.08, ...detail },
    { key: 'split', label: 'Цветной сдвиг', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.3, ...detail },
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...detail },
  ],
  presets: [
    { label: 'Обычный', values: {} },
    { label: 'Резкий', values: { curve: 1, blur: 1.5, dist: 4 } },
    { label: 'Рукой', values: { shake: 0.9, shakeRot: 3, curve: 0.4 } },
    { label: 'Вверх', values: { angle: -90 } },
    { label: 'Наезд-рывок', values: { zoomAmp: 0.3, blur: 0.7 } },
    { label: 'Чистый', values: { shake: 0, split: 0 } },
  ],
  // Даже тождественный проход пересэмплирует кадр: точные края пропускаем до подготовки цели.
  neutral: v => atEdge(progress(v), Math.round(v.mode)),
  animated: v => v.auto >= 0.5,
  render(ctx, input, v) {
    const p = progress(v), mode = Math.round(v.mode)
    if (atEdge(p, mode)) return input
    const k = 2 + v.curve * 4, s = path(p, k, mode)
    const a = Math.max(0, p - 0.002), b = Math.min(1, p + 0.002)
    const speed = (path(b, k, mode) - path(a, k, mode)) / (b - a)
    const bell = mode === 1 ? p : mode === 2 ? 1 - p : 1 - (2 * p - 1) ** 2
    const angle = v.angle * Math.PI / 180, dir = [Math.cos(angle), Math.sin(angle)]
    const q = shakeAt(p * 9, Math.floor(v.seed))
    const cross = q.y * v.shake * 0.03 * bell
    const turn = q.r * v.shakeRot * v.shake * bell * Math.PI / 180
    return ctx.pass(FRAGMENT, {
      uInput: input, uRect: ctx.rect,
      uBox: [ctx.rect[2] * input.width / ctx.pxPerUnit, ctx.rect[3] * input.height / ctx.pxPerUnit],
      uOffset: [dir[0] * v.dist * s - dir[1] * cross, dir[1] * v.dist * s + dir[0] * cross],
      uDir: dir, uTurn: [Math.cos(turn), Math.sin(turn)], uZoom: 1 + v.zoomAmp * bell,
      uBlur: speed * v.dist * v.blur * 0.035, uSplit: v.split,
    })
  },
}
