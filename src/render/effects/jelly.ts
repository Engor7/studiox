/// Желе: тело слоя тянется, сжимается, гнётся и течёт, как желе или вода в невесомости. Отставание от движения слоя — lib/jelly.ts.
/// Все искажения обратимы точно (кроме волн жидкости, они малы): каждый пиксель цели читает своё место в исходной картинке.
import type { EffectDef, FxValues } from './types'

const TAU = Math.PI * 2
const FRAGMENT = /* glsl */ `
uniform sampler2D uInput;
uniform vec4 uRect;
uniform vec2 uBox, uAnchor, uAxis, uCenter;
uniform vec3 uPhase;
uniform float uExtent, uReach, uSquash, uSway, uTwist, uLiquid, uWaves, uBell;
vec2 turn(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
void main() {
  vec2 q = (vUv - uRect.xy) / uRect.zw;
  vec2 p = (q - uAnchor) * uBox;
  // Закрутка вокруг середины тела растёт к краям; расстояние до середины при повороте сохраняется, поэтому обратное точное
  vec2 t = p - uCenter;
  p = uCenter + turn(t, -uTwist * smoothstep(0.0, uReach, length(t)));
  vec2 side = vec2(-uAxis.y, uAxis.x);
  float u = dot(p, uAxis) / uExtent, v = dot(p, side);
  v -= uSway * 0.45 * uExtent * u * u;
  // Сжатие сохраняет площадь, а бока выгибаются в середине тела: бочка при сжатии, талия при растяжении
  float k = max(0.3, 1.0 + 0.6 * uSquash), us = u / k;
  float bell = uBell > 0.5 ? 0.35 + 0.65 * sin(3.14159265 * clamp(us, 0.0, 1.0)) : max(0.0, 1.0 - 0.55 * us * us);
  v /= mix(1.0, 1.0 / k, bell);
  p = uAxis * us * uExtent + side * v;
  vec2 d = p - uCenter;
  float r = length(d);
  if (uLiquid > 0.0 && r > 1e-4) {
    float a = atan(d.y, d.x);
    float m = sin(uWaves * a + uPhase.x) + 0.55 * sin((uWaves + 1.0) * a - uPhase.y) + 0.3 * sin((2.0 * uWaves - 1.0) * a + uPhase.z);
    d /= 1.0 + uLiquid * 0.075 * m;
    d += uLiquid * 0.035 * uExtent * vec2(sin(d.y / uExtent * 3.0 + uPhase.y), sin(d.x / uExtent * 3.0 - uPhase.x));
    p = uCenter + d;
  }
  vec2 uv = uRect.xy + (uAnchor + p / uBox) * uRect.zw;
  o = any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0))) ? vec4(0.0) : texture(uInput, uv);
}`

/** Опора: точка в долях слоя (строки сверху вниз) и ось от неё в тело. */
const ANCHORS: { at: [number, number]; axis: [number, number] }[] = [
  { at: [0.5, 0.5], axis: [0, -1] }, { at: [0.5, 1], axis: [0, -1] }, { at: [0.5, 0], axis: [0, 1] }, { at: [0, 0.5], axis: [1, 0] }, { at: [1, 0.5], axis: [-1, 0] },
]
/** Отклик насыщается: сильный рывок не выворачивает слой наизнанку. */
const soft = (x: number) => x / Math.sqrt(1 + x * x)

/** Итоговая форма кадра: ручные значения, собственное покачивание и отставание от движения. */
function shape(v: FxValues, box: { width: number; height: number }) {
  const anchor = ANCHORS[Math.min(4, Math.max(0, Math.round(v.anchor ?? 0)))], center = anchor === ANCHORS[0]
  const extent = Math.max(1e-3, (anchor.axis[0] ? box.width : box.height) * (center ? 0.5 : 1))
  const lagAlong = (v.mx ?? 0) * anchor.axis[0] + (v.my ?? 0) * anchor.axis[1], lagSide = -(v.mx ?? 0) * anchor.axis[1] + (v.my ?? 0) * anchor.axis[0]
  const wob = v.wobble > 0 ? TAU * (v.freqPhase ?? 0) : 0, k = v.amount, g = v.inertia ?? 0
  return {
    anchor, center, extent,
    squash: k * (v.squash + v.wobble * 0.3 * Math.sin(wob) + (g > 0 ? soft(g * (lagAlong / extent + (v.ms ?? 0))) : 0)),
    sway: k * (v.sway + v.wobble * 0.45 * Math.sin(wob * 0.73 + 1.7) + (g > 0 ? soft(g * 1.5 * lagSide / extent) : 0)),
    twist: k * (v.twist + (g > 0 ? 120 * soft(g * (v.mr ?? 0) / 120) : 0)) * Math.PI / 180,
    liquid: k * Math.max(0, v.liquid),
  }
}

const motion = { group: 'Движение' }
const form = { group: 'Форма', closed: true }
const liquid = { group: 'Жидкость', closed: true }

export const jelly: EffectDef = {
  type: 'jelly', name: 'Желе', category: 'Стилизация', motion: true,
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 1 },
    { key: 'anchor', label: 'Опора', type: 'select', def: 1, options: ['Центр', 'Низ', 'Верх', 'Слева', 'Справа'].map((label, value) => ({ value, label })) },
    { key: 'inertia', label: 'Инерция', type: 'percent', min: 0, max: 3, step: 0.005, digits: 0, def: 1, ...motion },
    { key: 'freq', label: 'Упругость', type: 'number', min: 0.3, max: 10, step: 0.05, digits: 2, unit: ' Гц', def: 2.5, rate: true, ...motion },
    { key: 'damp', label: 'Вязкость', type: 'percent', min: 0.02, max: 0.98, step: 0.005, digits: 0, def: 0.22, ...motion },
    { key: 'wobble', label: 'Покачивание', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...motion },
    { key: 'squash', label: 'Сжатие', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0, ...form },
    { key: 'sway', label: 'Изгиб', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0, ...form },
    { key: 'twist', label: 'Закрутка', type: 'angle', min: -720, max: 720, step: 1, digits: 0, def: 0, ...form },
    { key: 'liquid', label: 'Волны', type: 'percent', min: 0, max: 1.5, step: 0.005, digits: 0, def: 0, ...liquid },
    { key: 'waves', label: 'Число волн', type: 'number', min: 2, max: 9, step: 1, digits: 0, def: 3, ...liquid },
    { key: 'flow', label: 'Течение', type: 'number', min: 0, max: 5, step: 0.05, digits: 2, unit: ' Гц', def: 0.5, rate: true, ...liquid },
  ],
  presets: [
    { label: 'Желе', values: {} },
    { label: 'Пудинг', values: { freq: 3, damp: 0.16, wobble: 0.25 } },
    { label: 'Капля', values: { anchor: 0, liquid: 0.45, freq: 1.8, damp: 0.3 } },
    { label: 'Невесомость', values: { anchor: 0, liquid: 0.7, wobble: 0.35, freq: 0.7, flow: 0.35, inertia: 0.6 } },
    { label: 'Резина', values: { freq: 4.5, damp: 0.12, inertia: 1.6 } },
    { label: 'Тесто', values: { freq: 1.1, damp: 0.6, inertia: 2.2 } },
  ],
  // Растяжение уводит дальний край вдоль оси, сплющивание — бока поперёк; изгиб растёт с квадратом растянутой длины
  pad: (v, box) => {
    const s = shape(v, box), reach = Math.hypot(box.width, box.height) / 2
    const k = Math.max(0.3, 1 + 0.6 * Math.min(1.5, Math.max(-1.1, s.squash))), side = (s.anchor.axis[0] ? box.height : box.width) / 2
    return s.extent * (Math.max(0, k - 1) + 0.45 * Math.min(1.5, Math.abs(s.sway)) * k * k + 0.15 * s.liquid) + side * Math.max(0, 1 / k - 1)
      + reach * (Math.min(1, Math.abs(s.twist) * 0.35) + 0.1 * s.liquid) + 2
  },
  neutral: v => v.amount <= 0 || (!v.squash && !v.sway && !v.twist && !(v.liquid > 0) && !(v.wobble > 0) && (!(v.inertia > 0) || (!v.mx && !v.my && !v.ms && !v.mr))),
  animated: v => v.wobble > 0 || (v.liquid > 0 && v.flow > 0),
  render(ctx, input, v) {
    const box = { width: ctx.rect[2] * input.width / ctx.pxPerUnit, height: ctx.rect[3] * input.height / ctx.pxPerUnit }
    const s = shape(v, box), fp = TAU * (v.flowPhase ?? 0)
    if (!s.squash && !s.sway && !s.twist && !s.liquid) return input
    return ctx.pass(FRAGMENT, {
      uInput: input, uRect: ctx.rect, uBox: [box.width, box.height],
      uAnchor: s.anchor.at, uAxis: s.anchor.axis, uCenter: [(0.5 - s.anchor.at[0]) * box.width, (0.5 - s.anchor.at[1]) * box.height],
      uExtent: s.extent, uReach: Math.hypot(box.width, box.height) / 2, uBell: s.center ? 0 : 1,
      uSquash: Math.min(1.5, Math.max(-1.1, s.squash)), uSway: Math.min(1.5, Math.max(-1.5, s.sway)), uTwist: s.twist, uLiquid: Math.min(1.5, s.liquid),
      uWaves: Math.round(v.waves), uPhase: [fp % TAU, (fp * 1.37 + 1) % TAU, (fp * 0.81 + 2) % TAU],
    })
  },
}

/** Пластичность появления — скрытый шаг этого эффекта: опора снизу, как у желе на тарелке, без инерции, волны текут от начала слоя. */
export function jellyAnimValues(a: { squash: number; sway: number; twist: number; liquid: number }, since: number): FxValues {
  return { amount: 1, anchor: 1, inertia: 0, freq: 2.5, freqPhase: 0, damp: 0.22, wobble: 0, squash: a.squash, sway: a.sway, twist: a.twist, liquid: Math.max(0, a.liquid), waves: 3, flow: 0.6, flowPhase: since * 0.6 } as unknown as FxValues
}
export const jellyActive = (a: { squash: number; sway: number; twist: number; liquid: number }) => !!a.squash || !!a.sway || !!a.twist || a.liquid > 0
