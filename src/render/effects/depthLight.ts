/// «Свет по глубине»: точечный свет внутри сцены видео или фото. Точка кадра стоит на своей глубине, свет — в своём месте
/// и на глубине того, что под ним (или своей). Освещённость по рельефу карты, тени — проход луча
/// от точки к свету по карте: что ближе луча, то и загораживает. Остальное темнеет («Темнее вокруг»), блеск и ореол — по желанию.
import { COLOR_GLSL, linearRgb } from './colorMath'
import { HASH_GLSL } from './noiseGlsl'
import type { Color } from '../../lib/types'
import type { EffectDef } from './types'

const FRAGMENT = /* glsl */ `
${HASH_GLSL}
${COLOR_GLSL}
uniform sampler2D uInput, uDepth;
uniform vec4 uRect;
uniform vec2 uAspect;
uniform vec3 uLight, uColor;
uniform float uAmount, uRadius, uAmbient, uShadows, uSoft, uRelief, uShine, uHalo, uLift;
// Сцена глубже кадра: глубина 0..1 растянута на DEPTH ширин — дальнее (небо) уходит из-под света, а не ловит его
const float DEPTH = 3.0;
float depthAt(vec2 q) { return texture(uDepth, uRect.xy + clamp(q, 0.0, 1.0) * uRect.zw).r; }
vec3 posOf(vec2 q, float d) { return vec3((q - 0.5) * uAspect, -d * DEPTH); }
void main() {
  vec4 c = texture(uInput, vUv);
  if (c.a <= 0.0) { o = c; return; }
  vec2 q = (vUv - uRect.xy) / uRect.zw;
  float d = depthAt(q);
  // «По предмету»: свет на глубине того, что под точкой (среднее по пятну — у края предмета не скачет), чуть перед ним
  float lz = uLight.z;
  if (lz < 0.0) {
    vec2 r = 0.015 / uAspect;
    lz = (depthAt(uLight.xy) * 2.0 + depthAt(uLight.xy + vec2(r.x, 0.0)) + depthAt(uLight.xy - vec2(r.x, 0.0))
      + depthAt(uLight.xy + vec2(0.0, r.y)) + depthAt(uLight.xy - vec2(0.0, r.y))) / 6.0 - uLift;
  }
  vec3 P = posOf(q, d), L = posOf(uLight.xy, lz), toL = L - P;
  float dist = length(toL);
  vec3 dir = toL / max(dist, 1e-5);
  // Рельеф по глубине на 0,6% кадра в обе стороны: мельче — шум карты, крупнее — теряются формы
  vec2 e = 0.006 / uAspect;
  float gx = (depthAt(q - vec2(e.x, 0.0)) - depthAt(q + vec2(e.x, 0.0))) / (2.0 * 0.006);
  float gy = (depthAt(q - vec2(0.0, e.y)) - depthAt(q + vec2(0.0, e.y))) / (2.0 * 0.006);
  vec3 n = normalize(vec3(gx * uRelief * 0.35, gy * uRelief * 0.35, 1.0));
  // Обёрнутый свет: поверхность, к которой свет сбоку, не гаснет в ноль
  float diffuse = clamp((dot(n, dir) + 0.6) / 1.6, 0.0, 1.0);
  float x = dist / uRadius;
  float att = (1.0 - smoothstep(1.5, 3.0, x)) / (1.0 + 2.5 * x * x);
  // Тень: от точки к свету; загораживает то, что ближе луча с запасом. Небо и самое дальнее теней не ловят
  float vis = 1.0;
  if (uShadows > 0.0 && att > 1e-3 && d < 0.985) {
    float occ = 0.0, j = hash01(pcg(uvec3(uvec2(gl_FragCoord.xy), 7u)).x);
    for (int i = 0; i < 24; i++) {
      float t = 0.03 + (float(i) + j) / 24.0 * 0.9;
      vec3 r = mix(P, L, t);
      vec2 rq = r.xy / uAspect + 0.5;
      if (any(lessThan(rq, vec2(0.0))) || any(greaterThan(rq, vec2(1.0)))) break;
      float above = (-depthAt(rq) * DEPTH) - r.z - 0.01 - t * 0.03;
      occ = max(occ, smoothstep(0.0, uSoft * DEPTH, above));
    }
    vis = 1.0 - occ * uShadows;
  }
  vec3 lin = toLin(c.rgb / c.a);
  float k = uAmount * att * vis;
  vec3 lit = lin * (1.0 - uAmbient) + lin * uColor * diffuse * k * 2.0;
  if (uShine > 0.0) {
    vec3 hv = normalize(dir + vec3(0.0, 0.0, 1.0));
    lit += uColor * pow(max(dot(n, hv), 0.0), 40.0) * uShine * k;
  }
  // Ореол самого источника — там, где он перед поверхностью
  if (uHalo > 0.0) {
    float s = length((q - uLight.xy) * uAspect) / max(uRadius * 0.3, 1e-3);
    lit += uColor * exp(-s * s) * uHalo * uAmount * smoothstep(lz - 0.05, lz + 0.02, d);
  }
  o = vec4(toEnc(lit) * c.a, c.a);
}`

const place = { group: 'Место света', closed: true }
const detail = { group: 'Подробно', closed: true }

export const depthLight: EffectDef = {
  type: 'depthLight', name: 'Свет по глубине', category: 'Карта глубины',
  depthMap: true,
  canvas: { center: { x: 'x', y: 'y', place: true, depth: 'z' } },
  params: [
    { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 4, step: 0.005, digits: 0, def: 2.2 },
    { key: 'color', label: 'Цвет', type: 'color', def: [1, 0.78, 0.52, 1] },
    { key: 'radius', label: 'Дальность', type: 'percent', min: 0.05, max: 3, step: 0.005, digits: 0, def: 0.3 },
    { key: 'ambient', label: 'Темнее вокруг', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.55 },
    { key: 'shadows', label: 'Тени', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.6 },
    { key: 'zMode', label: 'Глубина света', type: 'select', def: 0, options: [{ value: 0, label: 'По предмету' }, { value: 1, label: 'Своя' }] },
    { key: 'lift', label: 'Перед предметом', type: 'percent', min: 0, max: 0.5, step: 0.002, digits: 1, def: 0.04, when: (v) => Math.round(v.zMode) === 0 },
    { key: 'z', label: 'Глубина', type: 'percent', min: 0, max: 1, step: 0.002, digits: 1, def: 0.2, when: (v) => Math.round(v.zMode) === 1 },
    { key: 'x', label: 'По ширине', type: 'percent', min: -0.5, max: 1.5, step: 0.001, digits: 1, def: 0.5, ...place },
    { key: 'y', label: 'По высоте', type: 'percent', min: -0.5, max: 1.5, step: 0.001, digits: 1, def: 0.6, ...place },
    { key: 'relief', label: 'Рельеф', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 0.6, ...detail },
    { key: 'soft', label: 'Мягкость теней', type: 'percent', min: 0.005, max: 0.5, step: 0.005, digits: 0, def: 0.06, ...detail },
    { key: 'shine', label: 'Блеск', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.15, ...detail },
    { key: 'halo', label: 'Ореол', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...detail },
  ],
  presets: [
    { label: 'Тёплая лампа', values: { amount: 2.2, color: [1, 0.78, 0.52, 1], radius: 0.3, ambient: 0.55, shadows: 0.6 } },
    { label: 'Луна', values: { amount: 1.1, color: [0.62, 0.74, 1, 1], radius: 1.4, ambient: 0.65, shadows: 0.9, lift: 0.3 } },
    { label: 'Неон', values: { amount: 2.2, color: [1, 0.2, 0.75, 1], radius: 0.4, ambient: 0.55, shadows: 0.6, halo: 0.5, shine: 0.4 } },
    { label: 'Прожектор', values: { amount: 2.6, color: [1, 0.96, 0.9, 1], radius: 0.3, ambient: 0.75, shadows: 1, soft: 0.04 } },
  ],
  neutral: (v) => v.amount <= 0 && v.ambient <= 0,
  render(ctx, input, v) {
    if (!ctx.depthMap) return input
    const w = ctx.rect[2] * input.width, h = ctx.rect[3] * input.height, m = Math.max(w, h, 1)
    return ctx.pass(FRAGMENT, {
      uInput: input, uDepth: ctx.depthMap(), uRect: ctx.rect, uAspect: [w / m, h / m],
      uLight: [v.x, v.y, Math.round(v.zMode) === 1 ? v.z : -1], uLift: v.lift, uColor: linearRgb(v.color as unknown as Color), uAmount: v.amount, uRadius: Math.max(0.01, v.radius),
      uAmbient: v.ambient, uShadows: v.shadows, uSoft: v.soft, uRelief: v.relief, uShine: v.shine, uHalo: v.halo,
    })
  },
}
