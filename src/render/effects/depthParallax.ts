/// «Объём»: фото или видео как 3D-снимок — камера чуть смещается, и ближнее едет сильнее дальнего (параллакс по карте глубины).
/// Движение само («Круг», «Маятник», «Наезд», «Вертиго») или вручную ключами сдвига и наезда. «Опора» — глубина, что стоит на месте.
/// Поиск по высоте: от ближнего слоя к дальнему ищется первая точка, которая после сдвига легла в этот пиксель, затем уточнение.
import type { EffectDef, FxValues } from './types'

const FRAGMENT = /* glsl */ `
uniform sampler2D uInput, uDepth;
uniform vec4 uRect;
uniform vec2 uAspect, uShift, uCenter;
uniform float uZoom, uPivot, uScale;
float heightAt(vec2 q) { return 1.0 - texture(uDepth, uRect.xy + clamp(q, 0.0, 1.0) * uRect.zw).r; }
// Откуда пришла точка высоты h, оказавшаяся в q: сдвиг ∝ (h − опора), наезд растягивает ближнее от центра
vec2 sourceOf(vec2 q, float h) {
  float k = h - uPivot;
  vec2 a = (q - uCenter) * uAspect - uShift * k;
  return uCenter + a / (uAspect * uScale * max(1.0 + uZoom * k, 0.05));
}
void main() {
  vec2 q = (vUv - uRect.xy) / uRect.zw;
  if (any(lessThan(q, vec2(0.0))) || any(greaterThan(q, vec2(1.0)))) { o = texture(uInput, vUv); return; }
  const int N = 40;
  float hPrev = 1.0;
  float hHit = 0.0;
  bool hit = false;
  for (int i = 1; i <= N; i++) {
    float h = 1.0 - float(i) / float(N);
    float dd = heightAt(sourceOf(q, h)) - h;
    if (dd >= 0.0) {
      // Между прошлым шагом (над поверхностью) и этим: уточнение делением пополам
      float lo = h, hi = hPrev;
      for (int j = 0; j < 4; j++) {
        float m = (lo + hi) * 0.5;
        if (heightAt(sourceOf(q, m)) - m >= 0.0) lo = m; else hi = m;
      }
      hHit = (lo + hi) * 0.5;
      hit = true;
      break;
    }
    hPrev = h;
  }
  vec2 s = sourceOf(q, hit ? hHit : 0.0);
  // За краем кадра — крайний пиксель слоя: при «Без краёв» туда не попасть
  s = clamp(s, vec2(0.0), vec2(1.0));
  o = texture(uInput, uRect.xy + s * uRect.zw);
}`

const hand = { when: (v: FxValues) => Math.round(v.motion) === 0 }
const auto = { when: (v: FxValues) => Math.round(v.motion) !== 0 }

/** Сдвиг (в долях большей стороны) и наезд в момент t по выбранному движению */
function moveOf(v: FxValues, time: number): [number, number, number] {
  const m = Math.round(v.motion), a = v.amount, T = Math.max(0.1, v.period)
  const ph = 2 * Math.PI * (time / T + v.phase)
  if (m === 0) return [v.shiftX, v.shiftY, v.zoom]
  if (m === 1) return [a * Math.cos(ph), a * 0.6 * Math.sin(ph), 0]
  if (m === 2) return [a * Math.sin(ph), 0, 0]
  // Наезд и вертиго — туда и обратно, плавно на краях
  const e = 0.5 - 0.5 * Math.cos(ph)
  return m === 3 ? [0, -a * 0.25 * e, a * 6 * e] : [0, 0, a * 8 * e]
}

export const depthParallax: EffectDef = {
  type: 'depthParallax', name: 'Объём', category: 'Карта глубины',
  depthMap: true,
  canvas: { pick: 'pivot' },
  params: [
    { key: 'motion', label: 'Движение', type: 'select', def: 1, options: ['Вручную', 'Круг', 'Маятник', 'Наезд', 'Вертиго'].map((label, value) => ({ value, label })) },
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 0.2, step: 0.0005, digits: 1, def: 0.025, ...auto },
    { key: 'period', label: 'Период', type: 'number', min: 0.5, max: 30, step: 0.1, digits: 1, def: 6, unit: 'с', ...auto },
    { key: 'shiftX', label: 'Сдвиг X', type: 'percent', min: -0.2, max: 0.2, step: 0.0005, digits: 1, def: 0.02, ...hand },
    { key: 'shiftY', label: 'Сдвиг Y', type: 'percent', min: -0.2, max: 0.2, step: 0.0005, digits: 1, def: 0, ...hand },
    { key: 'zoom', label: 'Наезд', type: 'percent', min: -1, max: 1, step: 0.002, digits: 0, def: 0, ...hand },
    { key: 'pivot', label: 'Опора', type: 'percent', min: 0, max: 1, step: 0.002, digits: 1, def: 0.35 },
    { key: 'edges', label: 'Без краёв', type: 'toggle', def: 1 },
    { key: 'smooth', label: 'Мягкость краёв', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.7, group: 'Подробно', closed: true },
    { key: 'phase', label: 'Сдвиг фазы', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, group: 'Подробно', closed: true, ...auto },
  ],
  presets: [
    { label: 'Живое фото', values: { motion: 1, amount: 0.02, period: 6, pivot: 0.35 } },
    { label: 'Маятник', values: { motion: 2, amount: 0.03, period: 5, pivot: 0.4 } },
    { label: 'Наезд', values: { motion: 3, amount: 0.03, period: 8, pivot: 0.5 } },
    { label: 'Вертиго', values: { motion: 4, amount: 0.04, period: 6, pivot: 0.15 } },
  ],
  animated: (v) => Math.round(v.motion) !== 0 && v.amount > 0,
  neutral: (v) => {
    const [x, y, z] = moveOf(v, 0)
    return Math.round(v.motion) === 0 ? x === 0 && y === 0 && z === 0 : v.amount <= 0
  },
  render(ctx, input, v) {
    if (!ctx.depthMap) return input
    const w = ctx.rect[2] * input.width, h = ctx.rect[3] * input.height, m = Math.max(w, h, 1)
    const [sx, sy, zoom] = moveOf(v, ctx.time)
    // Без краёв: наибольший сдвиг точки любой высоты закрывается увеличением всего кадра
    const k = Math.max(v.pivot, 1 - v.pivot)
    const span = Math.round(v.motion) === 0 ? Math.hypot(sx, sy) : v.amount
    const scale = v.edges >= 0.5 ? 1 + 2 * span * k * (m / Math.min(w, h)) + Math.max(0, -zoom) * k : 1
    // Сглаженные высоты: тонкое (тросы, ветки) и края предметов тянутся плавно, без пилы от шагов поиска
    const depth = v.smooth > 0 ? ctx.blur(ctx.depthMap(), v.smooth * 0.01 * m) : ctx.depthMap()
    return ctx.pass(FRAGMENT, {
      uInput: input, uDepth: depth, uRect: ctx.rect, uAspect: [w / m, h / m], uShift: [sx, -sy], uCenter: [0.5, 0.5],
      uZoom: zoom, uPivot: 1 - v.pivot, uScale: scale,
    })
  },
}
