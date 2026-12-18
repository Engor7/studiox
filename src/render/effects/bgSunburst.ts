/// Радиальные лучи. Подложка и лучи имеют собственные цвета и альфу, в просветах виден исходный слой.
import { BG_GLSL, bgPass, foldPhase, hex } from './bgCommon'
import { MOTION_GLSL, MOTION_PARAMS, motionAnimated, motionOffset, motionUniforms } from './motion'
import type { EffectDef, FxValues } from './types'

const FRAGMENT = /* glsl */ `
${BG_GLSL}
${MOTION_GLSL}
uniform vec2 uCenter, uOffset;
uniform vec4 uC1, uC2, uC3, uC4;
uniform int uMode;
uniform float uBack, uCount, uWidth, uAngle, uTwist, uSoft, uHole, uRadius, uGrain;
uniform float uPulse, uWave, uGlow, uPhase, uCycle;
const float TAU = 6.28318530718;

void main() {
  vec4 base = texture(uInput, vUv);
  vec2 q = bgQ();
  vec2 p = (q - uCenter) * uBox - uOffset;
  float len = length(p);
  float unit = 0.5 * length(uBox);
  float r = len / unit;
  float a = len > 0.0 ? atan(p.y, p.x) / TAU : 0.0;
  float bend = uTwist * r + uWave * sin(TAU * (1.5 * r - uPhase));
  float ray = (a - uAngle - bend) * uCount;
  float id = mod(floor(ray + 0.5), uCount);
  float d = abs(fract(ray + 0.5) - 0.5);

  // Производная atan на стыке ±π даёт видимый шов. Шаг по дуге считаем из радиуса,
  // а у центра, где на пиксель приходится несколько лучей, переходим к среднему покрытию.
  float px = uCount * length(vec2(1.0 / (TAU * max(1.0, len * uPx)), fwidth(bend)));
  float width = uWidth * (1.0 - uPulse * (0.5 - 0.5 * cos(TAU * uPhase)));
  float aa = max(px, uSoft * 0.5);
  float cover = width <= 0.5 ? band(d, width * 0.5, aa) : 1.0 - band(0.5 - d, (1.0 - width) * 0.5, aa);
  float center = smoothstep(0.25, 1.0, px);
  cover = mix(cover, width, center);
  float edge = 0.5 / (unit * uPx);
  if (uHole > 0.0) cover *= smoothstep(uHole - edge, uHole + edge + uSoft * 0.1, r);
  if (uMFlicker > 0.0) cover *= mix(1.0, cellFlicker(ivec2(int(id), 0), 91u), uMFlicker);

  float t = clamp(r / uRadius, 0.0, 1.0);
  float wash = 0.5 - 0.5 * cos(TAU * (t - uPhase));
  vec4 back = mix(uC1, uC2, mix(t, wash, uGlow));
  float k = 0.0;
  if (uMode == 1) k = t;
  if (uMode == 2) k = mix(mod(id, 2.0), 0.5, center);
  if (uMode == 3) k = mix(0.5 - 0.5 * cos(TAU * (id / uCount - uCycle)), 0.5, center);
  vec4 color = mix(uC3, uC4, k);
  float frontA = cover * color.a;
  float backA = back.a * uBack * (1.0 - frontA);
  float alpha = frontA + backA;
  vec3 rgb = (color.rgb * frontA + back.rgb * backA) / max(alpha, 1e-6);
  bgOut(base, rgb + uGrain * bgGrain(q) * 0.16, alpha);
}`

const shape = { group: 'Форма', closed: true }
const animation = { group: 'Анимация', closed: true }
const backing = (v: FxValues) => v.back >= 0.5
const cycling = (v: FxValues) => Math.round(v.mode) === 3
const pulsing = (v: FxValues) => v.pulse > 0 || v.wave > 0 || (backing(v) && v.glow > 0)
const palette = (a: string, b: string, c: string, d: string) => ({ c1: hex(a), c2: hex(b), c3: hex(c), c4: hex(d) })

export const bgSunburst: EffectDef = {
  type: 'bgSunburst',
  name: 'Лучи · Sunburst',
  category: 'Фон',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
    { key: 'count', label: 'Лучей', type: 'number', min: 2, max: 160, step: 1, digits: 0, def: 18 },
    { key: 'width', label: 'Ширина', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.46 },
    { key: 'rotation', label: 'Поворот', type: 'angle', step: 1, digits: 1, def: 0 },
    { key: 'spin', label: 'Вращение', type: 'number', min: -360, max: 360, unit: '°/с', step: 0.5, digits: 1, def: 6, rate: true },
    { key: 'back', label: 'Подложка', type: 'toggle', def: 1 },
    { key: 'c1', label: 'Фон в центре', type: 'color', alpha: true, def: hex('#FFB336'), when: backing },
    { key: 'c2', label: 'Фон по краям', type: 'color', alpha: true, def: hex('#DE3340'), when: backing },
    { key: 'mode', label: 'Цвет лучей', type: 'select', def: 1, options: ['Один цвет', 'Градиент', 'Через один', 'По кругу'].map((label, value) => ({ value, label })) },
    { key: 'c3', label: 'Первый цвет', type: 'color', alpha: true, def: hex('#FFF9BC') },
    { key: 'c4', label: 'Второй цвет', type: 'color', alpha: true, def: hex('#FF7638'), when: v => v.mode > 0 },
    { key: 'cx', label: 'Центр X', type: 'percent', min: -1, max: 2, step: 0.005, digits: 0, def: 0.5, ...shape },
    { key: 'cy', label: 'Центр Y', type: 'percent', min: -1, max: 2, step: 0.005, digits: 0, def: 0.5, ...shape },
    { key: 'twist', label: 'Закрутка', type: 'angle', min: -360, max: 360, step: 1, digits: 0, def: 0, ...shape },
    { key: 'soft', label: 'Мягкость', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...shape },
    { key: 'hole', label: 'Просвет', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...shape },
    { key: 'radius', label: 'Радиус цвета', type: 'percent', min: 0.05, max: 2, step: 0.005, digits: 0, def: 0.95, ...shape },
    { key: 'grain', label: 'Зерно', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.08, ...shape },
    { key: 'pulse', label: 'Пульс лучей', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...animation },
    { key: 'wave', label: 'Волна', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...animation },
    { key: 'glow', label: 'Перелив фона', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, when: backing, ...animation },
    { key: 'rate', label: 'Частота', type: 'number', min: -5, max: 5, step: 0.01, digits: 2, unit: '/с', def: 0.35, rate: true, ...animation, when: pulsing },
    { key: 'cycle', label: 'Бег цвета', type: 'number', min: -2, max: 2, step: 0.01, digits: 2, unit: '/с', def: 0, rate: true, ...animation, when: cycling },
    { key: 'seed', label: 'Зерно, номер', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 5, ...animation, when: v => v.mFlicker > 0 || v.mJitter > 0 || v.grain > 0 },
    ...MOTION_PARAMS,
  ],
  canvas: { center: { x: 'cx', y: 'cy', place: true } },
  presets: [
    { id: 'sun', label: 'Солнце', values: {} },
    { id: 'dawn', label: 'Рассвет', values: { cy: 0.88, count: 26, width: 0.34, spin: -2, soft: 0.38, glow: 0.42, rate: 0.12, ...palette('#FFF389', '#6C247E', '#FFFDC4', '#FC7082') } },
    { id: 'mint', label: 'Мятный вихрь', values: { count: 12, twist: 72, width: 0.54, spin: 9, wave: 0.08, ...palette('#0C958A', '#06315F', '#DCFFBF', '#1DDCBD') } },
    { id: 'candy', label: 'Карамель', values: { count: 16, mode: 2, width: 0.65, twist: -38, spin: -8, pulse: 0.27, ...palette('#FFF7E4', '#FFD6D0', '#FF4B60', '#FF9368') } },
    { id: 'electric', label: 'Неон', values: { count: 36, width: 0.27, mode: 3, cycle: 0.14, spin: 4, hole: 0.12, soft: 0.35, glow: 0.6, ...palette('#471E86', '#070A2D', '#43ECFF', '#FD62D3') } },
    { id: 'ocean', label: 'Прибой', values: { count: 9, spin: 0, wave: 0.38, rate: 0.23, pulse: 0.33, glow: 0.7, soft: 0.14, ...palette('#3E97FF', '#151780', '#C7FFFA', '#0080EA') } },
    { id: 'paper', label: 'Плакат', values: { count: 22, mode: 0, width: 0.51, grain: 0.65, spin: 0, rotation: 4, ...palette('#F8E7BA', '#F6C781', '#CD3A21', '#EC6933') } },
    { id: 'rays', label: 'Только лучи', values: { count: 28, width: 0.19, back: 0, spin: -5, hole: 0.17, pulse: 0.42, soft: 0.12, c3: hex('#FFFFFF'), c4: [1, 1, 1, 0.15] } },
  ],
  neutral: v => v.amount <= 0 || (!backing(v) && v.width <= 0),
  animated: v => v.amount > 0 && (v.spin !== 0 || (pulsing(v) && v.rate !== 0) || (cycling(v) && v.cycle !== 0) || motionAnimated(v)),
  render(ctx, input, v) {
    if (v.amount <= 0 || (!backing(v) && v.width <= 0)) return input
    return bgPass(ctx, input, v, FRAGMENT, {
      ...motionUniforms(v, [0, 0]),
      uCenter: [v.cx, v.cy], uOffset: motionOffset(v),
      uC1: v.c1, uC2: v.c2, uC3: v.c3, uC4: v.c4, uMode: Math.round(v.mode), uBack: backing(v) ? 1 : 0,
      uCount: Math.round(v.count), uWidth: v.width, uSoft: v.soft, uHole: v.hole, uRadius: v.radius, uGrain: v.grain,
      uAngle: ((v.rotation + foldPhase(v, 'spin', 360)) % 360) / 360, uTwist: v.twist / 360,
      uPulse: v.pulse, uWave: v.wave / 12, uGlow: v.glow, uPhase: foldPhase(v, 'rate'), uCycle: foldPhase(v, 'cycle'),
    })
  },
}
