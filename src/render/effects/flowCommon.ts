/// Палитра с переменным числом цветов и координаты анимированных фонов.
import { BG_GLSL, foldPhase, hex, whereParam } from './bgCommon'
import { MOTION_GLSL, MOTION_PARAMS, motionAnimated, motionOffset, motionUniforms } from './motion'
import type { EffectParam, FxValues } from './types'

export const strength: EffectParam = { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 }
export const speed: EffectParam = { key: 'speed', label: 'Скорость', type: 'number', min: -10, max: 10, step: 0.01, digits: 2, def: 1, rate: true }
export const scale: EffectParam = { key: 'scale', label: 'Масштаб', type: 'percent', min: 0.05, max: 5, step: 0.01, digits: 0, def: 1 }
export const fraction = (key: string, label: string, def: number): EffectParam => ({ ...strength, key, label, def })

export const colors = (...list: string[]) => Object.fromEntries(list.map((c, i) => ['c' + (i + 1), hex(c)]))

export function paletteParams(count: number, ...list: string[]): EffectParam[] {
  const group = { group: 'Палитра', closed: true }
  return [
    { key: 'back', label: 'Фон', type: 'color', alpha: true, def: hex('#000000'), ...group },
    { key: 'count', label: 'Цветов', type: 'number', min: 1, max: list.length, step: 1, digits: 0, def: count, ...group },
    ...list.map((c, i): EffectParam => ({
      key: 'c' + (i + 1), label: 'Цвет ' + (i + 1), type: 'color', alpha: true, def: hex(c), ...group, when: v => Math.round(v.count) > i,
    })),
  ]
}

export const paletteUniforms = (v: FxValues, max: number) => ({
  uCount: Math.round(v.count), uPalette: [v.back, ...Array.from({ length: max }, (_, i) => v['c' + (i + 1)])].flat(),
})

export const paletteGlsl = (max: number) => /* glsl */ `
uniform int uCount;
uniform vec4 uPalette[${max + 1}];
vec4 ramp(float value, float width) {
  float t = clamp(value, 0.0, 1.0) * float(uCount);
  int i = min(int(t), uCount - 1);
  float k = smoothstep(0.5 - width, 0.5 + width, t - float(i));
  return mix(uPalette[i], uPalette[i + 1], k);
}`

const placement = { group: 'Положение', closed: true }
export const flowParams: EffectParam[] = [
  { key: 'rotation', label: 'Поворот', type: 'angle', step: 1, digits: 1, def: 0, ...placement },
  { ...fraction('cx', 'Центр X', 0.5), min: -1, max: 2, ...placement },
  { ...fraction('cy', 'Центр Y', 0.5), min: -1, max: 2, ...placement },
  whereParam(placement),
  ...MOTION_PARAMS,
]
export const flowCanvas = { center: { x: 'cx', y: 'cy', place: true as const } }
export const flowAnimated = (v: FxValues) => v.amount > 0 && (v.speed !== 0 || motionAnimated(v))

export function flowUniforms(v: FxValues) {
  const angle = v.rotation * Math.PI / 180
  return {
    ...motionUniforms(v, [0, 0]),
    uDir: [Math.cos(angle), Math.sin(angle)], uCenter: [v.cx, v.cy], uShift: motionOffset(v), uScale: v.scale,
    // Угловые частоты узоров кратны 0,1. После 20π все фазы совпадают.
    uTime: foldPhase(v, 'speed', 20 * Math.PI),
  }
}

export const FLOW_GLSL = /* glsl */ `
${BG_GLSL}
${MOTION_GLSL}
uniform vec2 uDir, uCenter, uShift;
uniform float uTime, uScale;
vec2 flowPoint() {
  vec2 p = (bgQ() - uCenter) * uBox - uShift;
  return vec2(dot(p, uDir), dot(p, vec2(-uDir.y, uDir.x))) / (min(uBox.x, uBox.y) * uScale);
}
float pulse() {
  return uMFlicker > 0.0 ? mix(1.0, 0.5 + cellFlicker(ivec2(0), 89u), uMFlicker) : 1.0;
}`
