/// Тряска поверх картинки: плавный целочисленный шум в JS, обратное преобразование и смаз за один проход.
import { hash01, pcg } from './noiseGlsl'
import type { EffectDef } from './types'

function noise1(phase: number, channel: number, seed: number) {
  const step = Math.floor(phase), t = phase - step
  const a = hash01(pcg(step >>> 0, seed >>> 0, channel)[0]) * 2 - 1
  const b = hash01(pcg((step + 1) >>> 0, seed >>> 0, channel)[0]) * 2 - 1
  return a + (b - a) * t * t * (3 - 2 * t)
}

export function shakeAt(phase: number, seed: number, rough = 0.1) {
  const n = (channel: number) => noise1(phase, channel, seed) * (1 - rough * 0.5)
    + noise1(phase * 3.1 + 7, channel, seed) * rough * 0.6
  return { x: n(0), y: n(1), r: n(2), z: n(3) }
}

const FRAGMENT = /* glsl */ `
uniform sampler2D uInput;
uniform vec4 uRect;
uniform vec2 uBox, uShift, uVelocity, uTurn;
uniform float uZoom, uSpin, uZoomSpeed, uBlur;
uniform bool uSolid;

vec4 sampleAt(vec2 p) {
  vec2 q = p / uBox;
  vec2 texel = 1.0 / vec2(textureSize(uInput, 0));
  if (uSolid) {
    q = abs(mod(q + 1.0, 2.0) - 1.0);
    return texture(uInput, clamp(uRect.xy + q * uRect.zw, uRect.xy + texel * 0.5, uRect.xy + uRect.zw - texel * 0.5));
  }
  vec2 uv = uRect.xy + q * uRect.zw;
  vec2 coverage = clamp((0.5 - abs(uv - 0.5)) / texel + 0.5, 0.0, 1.0);
  return texture(uInput, uv) * coverage.x * coverage.y;
}
void main() {
  vec2 q = (vUv - uRect.xy) / uRect.zw;
  vec2 p = (q - 0.5) * uBox;
  vec2 r = vec2(uTurn.x * p.x + uTurn.y * p.y, -uTurn.y * p.x + uTurn.x * p.y) / uZoom;
  vec2 src = r + uBox * 0.5 - uShift;
  vec2 velocity = -uVelocity + vec2(r.y, -r.x) * uSpin - r * uZoomSpeed / uZoom;
  vec4 sum = vec4(0.0);
  for (int i = 0; i < 8; i++) {
    float t = (float(i) + 0.5) / 8.0 - 0.5;
    sum += sampleAt(src + velocity * (t * uBlur));
  }
  o = sum / 8.0;
  if (uSolid) {
    // Запас цели нужен тексту; сплошная фотография сохраняет исходный прямоугольник.
    vec2 coverage = clamp((0.5 - abs(q - 0.5)) * uRect.zw * vec2(textureSize(uInput, 0)) + 0.5, 0.0, 1.0);
    o *= coverage.x * coverage.y;
  }
}`

const detail = { group: 'Подробно', closed: true }

export const shake: EffectDef = {
  type: 'shake', name: 'Тряска камеры', category: 'Стилизация',
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 3, def: 1 },
    { key: 'freq', label: 'Частота', type: 'number', min: 0, max: 30, step: 0.1, digits: 1, unit: '/с', def: 1.2, rate: true },
    { key: 'shift', label: 'Сдвиг', type: 'number', min: 0, max: 400, step: 1, def: 14 },
    { key: 'rot', label: 'Поворот', type: 'angle', min: 0, max: 20, step: 0.1, digits: 1, def: 0.5 },
    { key: 'rough', label: 'Рывки', type: 'percent', min: 0, max: 1, def: 0.1 },
    { key: 'blur', label: 'Смаз в движении', type: 'percent', min: 0, max: 2, def: 0.3 },
    { key: 'zoomAmp', label: 'Наезд', type: 'percent', min: 0, max: 0.3, def: 0.01, ...detail },
    { key: 'zoom', label: 'Запас по краям', type: 'percent', min: 1, max: 1.5, def: 1.04, ...detail },
    { key: 'axisX', label: 'По горизонтали', type: 'percent', min: 0, max: 1, def: 1, ...detail },
    { key: 'axisY', label: 'По вертикали', type: 'percent', min: 0, max: 1, def: 1, ...detail },
    { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1, ...detail },
  ],
  presets: [
    { label: 'Ручная камера', values: {} },
    { label: 'Дыхание', values: { freq: 0.4, shift: 8, zoomAmp: 0.02, rot: 0.2 } },
    { label: 'Тряска', values: { freq: 9, shift: 22, rot: 1.2, rough: 0.6, blur: 0.8 } },
    { label: 'Удар', values: { freq: 16, shift: 40, rough: 1, blur: 1 } },
    { label: 'Землетрясение', values: { freq: 12, shift: 60, rot: 2.5 } },
    { label: 'Поезд', values: { freq: 6, shift: 6, axisX: 0.2 } },
  ],
  neutral: v => v.amount <= 0,
  animated: v => v.freq > 0,
  pad: (v, box) => (v.shift + 0.02 * box.height) * v.amount + 2,
  render(ctx, input, v) {
    if (v.amount <= 0) return input
    const phase = v.freqPhase ?? 0, seed = Math.floor(v.seed)
    const s = shakeAt(phase, seed, v.rough)
    const a = shakeAt(phase - 0.02, seed, v.rough), b = shakeAt(phase + 0.02, seed, v.rough)
    const shutter = v.freq / (0.04 * 48)
    const shift = v.shift * v.amount, rot = v.rot * v.amount * Math.PI / 180
    const angle = s.r * rot, zoom = Math.max(0.1, v.zoom + s.z * v.zoomAmp * v.amount)
    return ctx.pass(FRAGMENT, {
      uInput: input, uRect: ctx.rect,
      uBox: [ctx.rect[2] * input.width / ctx.pxPerUnit, ctx.rect[3] * input.height / ctx.pxPerUnit],
      uShift: [s.x * shift * v.axisX, s.y * shift * v.axisY],
      uVelocity: [(b.x - a.x) * shift * v.axisX * shutter, (b.y - a.y) * shift * v.axisY * shutter],
      uTurn: [Math.cos(angle), Math.sin(angle)], uZoom: zoom,
      uSpin: (b.r - a.r) * rot * shutter,
      uZoomSpeed: (b.z - a.z) * v.zoomAmp * v.amount * shutter,
      uBlur: v.blur, uSolid: ctx.solid,
    })
  },
}
