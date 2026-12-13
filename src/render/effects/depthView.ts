/// «Просмотр карты глубины»: сама глубина видео или фото картинкой — проверить, как нейросеть увидела сцену, или как стиль.
/// Ч/Б (ближе светлее), тепловая шкала, два своих цвета, изолинии поверх кадра. «Сила» смешивает с исходным кадром.
import { COLOR_GLSL, linearRgb } from './colorMath'
import type { Color } from '../../lib/types'
import type { EffectDef } from './types'

const FRAGMENT = /* glsl */ `
${COLOR_GLSL}
uniform sampler2D uInput, uDepth;
uniform int uLook;
uniform float uMix, uStep, uWidth;
uniform bool uInvert;
uniform vec3 uNear, uFar, uLine;
// Тепловая шкала (приближение Turbo): тёмно-синий — красный
vec3 turbo(float x) {
  x = clamp(x, 0.0, 1.0);
  vec4 kr = vec4(0.13572138, 4.61539260, -42.66032258, 132.13108234);
  vec2 kr2 = vec2(-152.94239396, 59.28637943);
  vec4 kg = vec4(0.09140261, 2.19418839, 4.84296658, -14.18503333);
  vec2 kg2 = vec2(4.27729857, 2.82956604);
  vec4 kb = vec4(0.10667330, 12.64194608, -60.58204836, 110.36276771);
  vec2 kb2 = vec2(-89.90310912, 27.34824973);
  vec4 v4 = vec4(1.0, x, x * x, x * x * x);
  vec2 v2 = v4.zw * v4.z;
  return clamp(vec3(dot(v4, kr) + dot(v2, kr2), dot(v4, kg) + dot(v2, kg2), dot(v4, kb) + dot(v2, kb2)), 0.0, 1.0);
}
void main() {
  vec4 c = texture(uInput, vUv);
  if (c.a <= 0.0) { o = c; return; }
  float d = texture(uDepth, vUv).r;
  float near = uInvert ? d : 1.0 - d;
  vec3 rgb = c.rgb / c.a, look;
  if (uLook == 0) look = vec3(near);
  else if (uLook == 1) look = turbo(near);
  else if (uLook == 2) look = toEnc(mix(uFar, uNear, near));
  else {
    // Изолинии: ровная толщина в пикселях по fwidth, сглаженный край
    // На ровном (небо на самом краю шкалы) линий нет: там вся площадь лежала бы на одном уровне
    float x = d / uStep, w = fwidth(x) * uWidth;
    float line = w > 1e-5 && d < 0.999 ? 1.0 - smoothstep(0.0, w, abs(fract(x + 0.5) - 0.5)) : 0.0;
    look = mix(rgb, toEnc(uLine), line);
  }
  o = vec4(mix(rgb, look, uMix) * c.a, c.a);
}`

export const depthView: EffectDef = {
  type: 'depthView', name: 'Просмотр карты глубины', category: 'Карта глубины',
  depthMap: true,
  params: [
    { key: 'look', label: 'Вид', type: 'select', def: 0, options: ['Ч/Б', 'Тепловая', 'Два цвета', 'Изолинии'].map((label, value) => ({ value, label })) },
    { key: 'mix', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
    { key: 'near', label: 'Ближе', type: 'color', def: [1, 0.36, 0.62, 1], when: (v) => v.look === 2 },
    { key: 'far', label: 'Дальше', type: 'color', def: [0.08, 0.1, 0.3, 1], when: (v) => v.look === 2 },
    { key: 'line', label: 'Цвет линий', type: 'color', def: [1, 1, 1, 1], when: (v) => v.look === 3 },
    { key: 'step', label: 'Шаг линий', type: 'percent', min: 0.01, max: 0.5, step: 0.005, digits: 1, def: 0.05, when: (v) => v.look === 3 },
    { key: 'width', label: 'Толщина', type: 'number', min: 0.5, max: 8, step: 0.1, digits: 1, def: 1.5, when: (v) => v.look === 3 },
    { key: 'invert', label: 'Ближе темнее', type: 'toggle', def: 0, when: (v) => v.look < 3 },
  ],
  neutral: (v) => v.mix <= 0,
  render(ctx, input, v) {
    if (!ctx.depthMap) return input
    return ctx.pass(FRAGMENT, {
      uInput: input, uDepth: ctx.depthMap(), uLook: Math.round(v.look), uMix: v.mix, uStep: v.step, uWidth: v.width, uInvert: v.invert >= 0.5,
      uNear: linearRgb(v.near as unknown as Color), uFar: linearRgb(v.far as unknown as Color), uLine: linearRgb(v.line as unknown as Color),
    })
  },
}
