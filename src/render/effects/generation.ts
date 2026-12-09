/// «Генерация»: слой проступает сквозь текущее поле RGB-точек. Волнующиеся кольца и сетка считаются из фаз,
/// без памяти прошлых кадров. Ориентир — Image Generation у UImaxxing; шейдер и устройство перехода свои.
import { MOTION_GLSL, MOTION_PARAMS, motionAnimated, motionOffset, motionUniforms } from './motion'
import { HASH_GLSL, hash01, pcg } from './noiseGlsl'
import type { EffectDef, FxValues } from './types'

const clamp = (x: number) => Math.min(1, Math.max(0, x))

function progress(v: FxValues) {
  if (v.auto < 0.5) return Math.round(v.mode) === 1 ? 1 - v.p : v.p
  const duration = Math.max(0.05, v.duration)
  // Шкала слоя сохраняется при разрезе; исчезновение привязано к последнему кадру клипа.
  return clamp((Math.round(v.mode) === 1 ? v.cd - v.ct : v.t) / duration)
}

const FRAGMENT = /* glsl */ `
${HASH_GLSL}
${MOTION_GLSL}
uniform sampler2D uInput;
uniform vec4 uRect, uColor;
uniform vec2 uBox;
uniform float uPx, uStep, uDot, uGlow, uBright, uPhase, uAmount, uProgress;
uniform bool uField, uTint;

float disc(vec2 p, vec2 center, float radius) {
  return clamp((radius - length(p - center)) * uStep * uPx + 0.5, 0.0, 1.0);
}
vec3 spectrum(vec2 p) {
  float r = length(p);
  float a = r > 1e-6 ? atan(p.y, p.x) : 0.0;
  float bend = (0.58 * sin(a * 3.0 + uPhase) + 0.24 * sin(a * 5.0 - uPhase * 2.0)) * smoothstep(0.10, 0.45, r);
  float wave = r * 7.5 - uPhase + bend;
  vec3 d = sin((vec3(wave) + vec3(0.38, 0.0, -0.38)) * 0.5) / 0.32;
  return exp(-d * d) * uBright;
}
void main() {
  vec4 base = texture(uInput, vUv);
  if (!uField && uProgress <= 0.0) { o = base * (1.0 - uAmount); return; }
  vec2 q = (vUv - uRect.xy) / uRect.zw;
  float unit = min(uBox.x, uBox.y);
  vec2 p = (q - 0.5) * uBox / unit;
  vec2 center = vec2(0.055 * cos(uPhase), 0.045 * sin(uPhase * 2.0));

  // Треугольная решётка с тремя отдельными люминофорами в каждой точке.
  vec2 grid = q * uBox / vec2(uStep, uStep * 0.8660254);
  ivec2 cell;
  vec2 local = motionCell(grid + 0.5, 0, cell) - 0.5;
  float shift = (cell.y & 1) == 1 ? 0.5 : 0.0;
  float col = floor(local.x - shift + 0.5);
  local.x -= shift + col;
  cell.x += int(col);
  local.y *= 0.8660254;
  vec2 at = p - local * uStep / unit;
  vec3 energy = spectrum(at - center);
  float radius = uDot * 0.18;
  vec3 triad = vec3(disc(local, vec2(-0.15, -0.10), radius), disc(local, vec2(0.15, -0.10), radius), disc(local, vec2(0.0, 0.16), radius));
  vec3 dots = mix(vec3(disc(local, vec2(0.0), uDot * 0.31)), triad, 0.18);
  float halo = exp(-dot(local, local) / 0.20) * uGlow * 0.28;
  vec3 field = energy * (dots + halo);
  if (uTint) field = uColor.rgb * uColor.a * max(field.r, max(field.g, field.b));
  field *= mix(1.0, cellFlicker(cell, 17u), uMFlicker);

  float show = 0.0, envelope = 1.0;
  if (!uField) {
    // Проявление из середины с неровным краем; в начале только поле, в конце точный исходник.
    float reach = max(length(uBox * 0.5) / unit, 0.001);
    float r = length(p) / reach;
    float order = clamp(r * 0.82 + 0.07 * sin(p.x * 9.0 + p.y * 5.0) * sin(p.y * 8.0), 0.0, 0.95);
    show = smoothstep(order - 0.12, order + 0.12, (uProgress - 0.22) / 0.78 * 1.3 - 0.15);
    envelope = smoothstep(0.0, 0.08, uProgress) * (1.0 - smoothstep(0.70, 1.0, uProgress));
  }
  vec3 light = clamp(field, 0.0, 1.0) * base.a * envelope;
  float alpha = max(light.r, max(light.g, light.b));
  vec4 image = base * show;
  // Экран в премультиплированном виде: прозрачные места слоя остаются прозрачными.
  vec4 result = vec4(image.rgb + light - image.rgb * light, image.a + alpha - image.a * alpha);
  o = mix(base, result, uAmount);
}`

const detail = { group: 'Вид поля', closed: true }
const transitioning = (v: FxValues) => Math.round(v.mode) !== 2
const automatic = (v: FxValues) => transitioning(v) && v.auto >= 0.5

export const generation: EffectDef = {
  type: 'generation', name: 'Генерация', category: 'Переход', layerTime: true, clipTime: true, frameBounds: true,
  params: [
    { key: 'mode', label: 'Что делает', type: 'select', def: 0, options: ['Появляется', 'Исчезает', 'Только поле'].map((label, value) => ({ value, label })) },
    { key: 'auto', label: 'Автоматически', type: 'toggle', def: 1, when: transitioning },
    { key: 'duration', label: 'Длительность', type: 'number', min: 0.05, max: 30, step: 0.05, digits: 2, unit: 'с', def: 3, when: automatic },
    { key: 'p', label: 'Ход', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, when: v => transitioning(v) && v.auto < 0.5 },
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
    { key: 'palette', label: 'Цвета', type: 'select', def: 0, options: [{ value: 0, label: 'Спектр RGB' }, { value: 1, label: 'Свой цвет' }] },
    { key: 'color', label: 'Цвет', type: 'color', def: [0.25, 0.65, 1, 1], when: v => v.palette >= 0.5 },
    { key: 'step', label: 'Шаг точек', type: 'number', min: 3, max: 80, step: 1, digits: 0, def: 8, ...detail },
    { key: 'dot', label: 'Размер точек', type: 'percent', min: 0.2, max: 1.5, step: 0.01, digits: 0, def: 1.2, ...detail },
    { key: 'glow', label: 'Ореол', type: 'percent', min: 0, max: 2, step: 0.01, digits: 0, def: 0.6, ...detail },
    { key: 'bright', label: 'Яркость', type: 'percent', min: 0, max: 3, step: 0.01, digits: 0, def: 2, ...detail },
    { key: 'seed', label: 'Вариант', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 0, ...detail },
    { key: 'speed', label: 'Скорость поля', type: 'number', min: -3, max: 3, step: 0.01, digits: 2, unit: '/с', def: 0.5, rate: true, group: 'Движение', closed: true },
    ...MOTION_PARAMS,
  ],
  presets: [
    { label: 'Генерация', values: {} },
    { label: 'Мелкие точки', values: { step: 7, dot: 1, glow: 0.35 } },
    { label: 'Крупные точки', values: { step: 24, dot: 1.1, glow: 0.3 } },
    { label: 'Лёд', values: { palette: 1, color: [0.25, 0.65, 1, 1], glow: 1 } },
    { label: 'Пламя', values: { palette: 1, color: [1, 0.3, 0.06, 1], speed: 0.35 } },
    { label: 'Световое поле', values: { mode: 2 } },
  ],
  neutral: v => v.amount <= 0 || (transitioning(v) && progress(v) >= 1),
  animated: v => v.amount > 0 && (v.speed !== 0 || motionAnimated(v)) && (!transitioning(v) || (progress(v) > 0 && progress(v) < 1)),
  render(ctx, input, v) {
    const p = progress(v), field = !transitioning(v)
    if (v.amount <= 0 || (!field && p >= 1)) return input
    const rect = ctx.visibleRect ?? ctx.rect
    const box = [rect[2] * input.width / ctx.pxPerUnit, rect[3] * input.height / ctx.pxPerUnit]
    const [dx, dy] = motionOffset(v)
    const seed = Math.floor(v.seed)
    const phase = ((v.speedPhase ?? 0) % 1 + 1) % 1
    const offset = seed ? hash01(pcg(seed, 17, 83)[0]) * Math.PI * 2 : 0
    return ctx.pass(FRAGMENT, {
      uInput: input, uRect: rect, uBox: box, uPx: ctx.pxPerUnit,
      uStep: v.step, uDot: v.dot, uGlow: v.glow, uBright: v.bright,
      uPhase: phase * Math.PI * 2 + offset,
      uAmount: v.amount, uProgress: p, uField: field, uTint: v.palette >= 0.5,
      uColor: v.color,
      ...motionUniforms(v, [dx / v.step, dy / (v.step * 0.8660254)]),
    })
  },
}
