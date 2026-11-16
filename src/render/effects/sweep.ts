/// Косая полоса света внутри силуэта: положение вручную или проход с паузой по накопленной фазе скорости.
import type { EffectDef } from './types'

const FRAGMENT = /* glsl */ `
uniform sampler2D uInput;
uniform vec4 uRect, uColor;
uniform vec2 uDir;
uniform float uCenter, uWidth, uSoft, uSecond, uGap, uEdge, uOnLight, uAmount;
uniform int uMode;

float band(float s, float c, float w) {
  float outer = w * 0.5;
  // При нулевой мягкости края smoothstep всё равно должны различаться, в том числе на Metal.
  float inner = min(outer * (1.0 - uSoft), outer - 1e-6);
  return 1.0 - smoothstep(inner, outer, abs(s - c));
}
float profile(float s, float c) {
  return band(s, c, uWidth) + uSecond * band(s, c - uGap, uWidth * 0.35);
}
void main() {
  vec4 base = texture(uInput, vUv);
  vec3 rgb = base.a > 0.0 ? base.rgb / base.a : vec3(0.0);
  vec2 q = (vUv - uRect.xy) / uRect.zw;
  float s = dot(q - 0.5, uDir) / dot(abs(uDir), vec2(1.0)) + 0.5;
  vec3 weight = vec3(profile(s, uCenter + uEdge * 0.02), profile(s, uCenter), profile(s, uCenter - uEdge * 0.02));
  weight *= mix(1.0, dot(rgb, vec3(0.2126, 0.7152, 0.0722)) * 1.6, uOnLight) * uColor.a * uAmount;
  vec3 light = weight * uColor.rgb;
  vec3 result;
  if (uMode == 1) result = rgb + light;
  else if (uMode == 2) {
    vec3 overlay = mix(2.0 * rgb * uColor.rgb, 1.0 - 2.0 * (1.0 - rgb) * (1.0 - uColor.rgb), step(vec3(0.5), rgb));
    result = mix(rgb, overlay, clamp(weight, 0.0, 1.0));
  } else result = rgb + (1.0 - rgb) * clamp(light, 0.0, 1.0);
  o = vec4(clamp(result, 0.0, 1.0) * base.a, base.a);
}`

const look = { group: 'Вид', closed: true }

export const sweep: EffectDef = {
  type: 'sweep', name: 'Блик', category: 'Свет',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 0.8 },
    { key: 'pos', label: 'Положение', type: 'percent', min: -0.5, max: 1.5, step: 0.005, digits: 0, def: 0.5, when: v => v.speed <= 0 },
    { key: 'speed', label: 'Проходов в секунду', type: 'number', min: 0, max: 5, step: 0.05, digits: 2, def: 0.5, rate: true },
    { key: 'pause', label: 'Пауза между проходами', type: 'percent', min: 0, max: 0.9, step: 0.005, digits: 0, def: 0.5 },
    { key: 'angle', label: 'Наклон', type: 'angle', step: 1, digits: 0, def: 20 },
    { key: 'width', label: 'Ширина', type: 'percent', min: 0.01, max: 1, step: 0.005, digits: 0, def: 0.18 },
    { key: 'soft', label: 'Мягкость', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.7 },
    { key: 'color', label: 'Цвет', type: 'color', def: [1, 1, 1, 1] },
    { key: 'mode', label: 'Наложение', type: 'select', def: 0, options: ['Экран', 'Добавление', 'Перекрытие'].map((label, value) => ({ value, label })), ...look },
    { key: 'second', label: 'Вторая полоса', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.35, ...look },
    { key: 'gap', label: 'Отступ второй', type: 'percent', min: 0, max: 0.5, step: 0.005, digits: 0, def: 0.12, ...look },
    { key: 'edge', label: 'Цветной край', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.15, ...look },
    { key: 'onLight', label: 'Сильнее на светлом', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.3, ...look },
    { key: 'back', label: 'Обратно', type: 'toggle', def: 0, ...look },
  ],
  presets: [
    { label: 'Обычный', values: {} },
    { label: 'Стекло', values: { width: 0.1, edge: 0.65, angle: 30 } },
    { label: 'Металл', values: { width: 0.35, mode: 2, second: 0.6 } },
    { label: 'Быстрый блеск', values: { speed: 1.5, pause: 0.7 } },
    { label: 'Медленный свет', values: { width: 0.5, soft: 1, speed: 0.15, pause: 0 } },
  ],
  neutral: v => v.amount <= 0 || v.color[3] <= 0,
  animated: v => v.speed > 0,
  render(ctx, input, v) {
    if (v.amount <= 0 || v.color[3] <= 0) return input
    const angle = v.angle * Math.PI / 180
    const box = [ctx.rect[2] * input.width / ctx.pxPerUnit, ctx.rect[3] * input.height / ctx.pxPerUnit]
    const dir = [Math.cos(angle) * box[0], Math.sin(angle) * box[1]]
    let center: number = v.pos
    if (v.speed > 0) {
      const phase = ((v.speedPhase ?? 0) % 1 + 1) % 1
      const t = Math.min(1, phase / Math.max(0.1, 1 - v.pause))
      center = -v.width - 0.2 + (1 + 2 * v.width + 0.4) * t
      if (v.back) center = 1 - center
    }
    return ctx.pass(FRAGMENT, {
      uInput: input, uRect: ctx.rect, uDir: dir, uCenter: center, uWidth: v.width, uSoft: v.soft,
      uColor: [...v.color], uAmount: v.amount, uMode: Math.round(v.mode), uSecond: v.second,
      uGap: v.gap, uEdge: v.edge, uOnLight: v.onLight,
    })
  },
}
