/// «Nebula»: светящийся фрактальный мир — скалы в тумане с ярким краем. Луч из неподвижной камеры идёт к поверхности,
/// заданной в лог-сферических координатах октавами косинусов; по пути копится расстояние до неё: пустота светится, скалы темнеют.
/// Последние шаги идут общим направлением и дают светлые струи. Рисунок периодичен по полёту, вращению и «клубится» с периодом 2π:
/// фазы сворачиваются на CPU, кадр на 3600-й секунде не теряет точность.
/// Слой задаёт, где мир виден («Внутри слоя») или на что ложится свет («Поверх»). Переход идёт по самому рисунку и светится на фронте.
import { MOTION_GLSL, MOTION_PARAMS, motionAnimated, motionOffset, motionUniforms } from './motion'
import { HASH_GLSL, hash01, pcg } from './noiseGlsl'
import { REVEAL_GLSL, revealUniforms } from './reveal'
import type { EffectDef, EffectParam, FxValues } from './types'

const STEPS = 50
/** С этого шага луч идёт общим направлением: светлые струи */
const TURN = 35
const OCTAVES = 8
const TAU = Math.PI * 2
/** Как быстро свет выше цвета уходит в белый: у образца так синий упирается в потолок, а зелёный растёт дальше — голубой, потом белый */
const WHITEN = '0.6'

const FRAGMENT = /* glsl */ `
${HASH_GLSL}
${REVEAL_GLSL}
${MOTION_GLSL}
uniform sampler2D uInput;
uniform vec4 uRect;
uniform vec2 uAspect;
uniform float uAmount, uScale, uDetail, uBright, uLight, uTilt, uFly, uSpin, uBoil, uRelief;
uniform vec3 uColor, uGlow;
uniform int uMode;
// Вариант: свой сдвиг фазы у каждой октавы — другие скалы, период 2π не ломается
uniform vec3 uOffA[${OCTAVES}], uOffB[${OCTAVES}];
// Поворот камеры (Сдвиг, Плывёт, Дрожание): cos и sin рысканья, cos и sin наклона
uniform vec4 uTurn;
uniform vec2 uFlickGrid;
float field(vec3 q, float relief, out float R) {
  R = length(q);
  vec3 p = vec3(log(max(R, 1e-6)) - uFly, -q.z / max(R, 1e-6) - 1.0, atan(q.x, q.y) - uSpin);
  float e = p.y + relief, s = 1.0;
  // Сдвиг на фазу кратен 2π по всем трём осям в каждой октаве: свёрнутая фаза даёт тот же рисунок
  vec3 boil = uBoil * vec3(1.0, -1.0, 2.0);
  for (int k = 0; k < ${OCTAVES}; k++) {
    float w = clamp(uDetail - float(k), 0.0, 1.0);
    if (w <= 0.0) break;
    e += w * cos(dot(cos(p * s + boil + uOffA[k]), sin(p.yzx * s + uOffB[k]))) / s;
    s += s;
  }
  return e;
}
// Мерцание: свет переливается пятнами — у каждой клетки крупной сетки своя фаза, между клетками плавно
float shimmer(vec2 q) {
  if (uMFlicker <= 0.0) return 1.0;
  vec2 g = q * uFlickGrid - 0.5, f = fract(g);
  ivec2 i = ivec2(floor(g));
  f = f * f * (3.0 - 2.0 * f);
  float a = mix(cellFlicker(i, 3u), cellFlicker(i + ivec2(1, 0), 3u), f.x);
  float b = mix(cellFlicker(i + ivec2(0, 1), 3u), cellFlicker(i + ivec2(1, 1), 3u), f.x);
  return mix(1.0, 2.0 * mix(a, b, f.y), uMFlicker);
}
void main() {
  vec4 c = texture(uInput, vUv);
  vec2 q = (vUv - uRect.xy) / uRect.zw;
  vec2 uv = (q - 0.5) * uAspect / uScale;
  vec3 d = vec3(uv * 0.5 + vec2(0.0, uTilt), 1.0);
  float sat = d.y;
  d.yz = mat2(uTurn.z, uTurn.w, -uTurn.w, uTurn.z) * d.yz;
  d.xz = mat2(uTurn.x, uTurn.y, -uTurn.y, uTurn.x) * d.xz;
  // Рельеф из картинки: светлое поднимает поверхность ближе к камере
  float relief = c.a > 0.0 ? (dot(c.rgb / c.a, vec3(0.299, 0.587, 0.114)) - 0.5) * uRelief : 0.0;
  vec3 at = vec3(0.0, -1.0, -1.0);
  float e = 0.0, R = 0.0, body = 0.0, light = 0.0;
  for (int i = 1; i <= ${STEPS}; i++) {
    e += float(i) / 2e4;
    if (i > ${TURN}) { d = vec3(-1.0); light += e; } else body += e;
    at += d * e * R * 0.2;
    e = field(at, relief, R);
  }
  // Тёмное — к чёрному, середина — выбранный цвет, ярче него — в белый. Так у любого цвета видны и скалы, и туман
  vec3 tint = mix(vec3(1.0), uColor, sat);
  float x = max(body / 9.0 * uBright, 0.0);
  vec3 world = tint * min(x, 1.0) + (1.0 - tint) * (1.0 - exp(-max(x - 1.0, 0.0) * ${WHITEN}));
  world = clamp(world + max(light, 0.0) / 9.0 * uGlow * uLight * shimmer(q), 0.0, 1.0);
  vec4 fx;
  if (uMode == 0) fx = vec4(world * c.a, c.a);
  else {
    vec3 cb = c.a > 0.0 ? c.rgb / c.a : vec3(0.0);
    fx = vec4((1.0 - (1.0 - cb) * (1.0 - world)) * c.a, c.a);
  }
  vec4 b = c + (fx - c) * uAmount;
  // Переход по самому рисунку: сначала проступает светлый туман, скалы последними. Фронт светится цветом света
  float r = clamp(dot(world, vec3(0.299, 0.587, 0.114)), 0.0, 1.0);
  float order = revealOrder(q, 1.0 - r);
  float take = smoothstep(0.0, 1.0, revealLocal(uRvOut, order));
  vec4 kept = take >= 1.0 ? c : mix(b, c, take);
  float show = smoothstep(0.0, 1.0, revealLocal(uRvIn, order));
  o = uRvKeep ? (show <= 0.0 ? c : mix(c, kept, show)) : kept * show;
  // Свет фронта — после проявления: иначе он гаснет вместе с прозрачностью и выглядит серой полосой
  float front = 4.0 * (show * (1.0 - show) + take * (1.0 - take));
  if (front <= 0.0) return;
  vec3 add = clamp(uGlow, 0.0, 1.0) * front * c.a * uAmount;
  o.a = max(o.a, max(add.r, max(add.g, add.b)));
  o.rgb = min(o.rgb + add, vec3(o.a));
}`

const look = { group: 'Вид', closed: true }
const move = { group: 'Движение', closed: true }

const PARAMS: EffectParam[] = [
  { key: 'mode', label: 'Как наложить', type: 'select', min: 0, max: 1, def: 0, options: [{ value: 0, label: 'Внутри слоя' }, { value: 1, label: 'Поверх' }] },
  { key: 'amount', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
  { key: 'color', label: 'Цвет', type: 'color', def: [0, 0.4, 1, 1] },
  { key: 'glow', label: 'Цвет света', type: 'color', def: [1, 0.8, 0.5, 1] },
  { key: 'seed', label: 'Вариант', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 0 },
  { key: 'scale', label: 'Масштаб', type: 'percent', min: 0.1, max: 5, step: 0.01, digits: 0, def: 1 },
  { key: 'light', label: 'Свет', type: 'percent', min: 0, max: 4, step: 0.01, digits: 0, def: 2, ...look },
  { key: 'bright', label: 'Яркость', type: 'percent', min: 0, max: 3, step: 0.01, digits: 0, def: 1, ...look },
  { key: 'detail', label: 'Детализация', type: 'number', min: 1, max: OCTAVES, step: 0.1, digits: 1, def: OCTAVES, ...look },
  { key: 'tilt', label: 'Наклон', type: 'angle', min: -60, max: 75, step: 1, digits: 0, def: 45, ...look },
  { key: 'relief', label: 'Рельеф из картинки', type: 'percent', min: 0, max: 2, step: 0.01, digits: 0, def: 0, ...look },
  { key: 'boil', label: 'Клубится', type: 'number', min: -3, max: 3, step: 0.01, digits: 2, unit: '/с', def: 0.3, rate: true, ...move },
  { key: 'fly', label: 'Полёт', type: 'number', min: -3, max: 3, step: 0.01, digits: 2, unit: '/с', def: 0, rate: true, ...move },
  { key: 'spin', label: 'Вращение', type: 'number', min: -3, max: 3, step: 0.01, digits: 2, unit: '/с', def: 0, rate: true, ...move },
  // Общее движение по смыслу мира: Сдвиг и Плывёт поворачивают камеру, Дышит и Дрожит её качают, Мерцает переливает свет
  ...MOTION_PARAMS,
]

/** Свет по умолчанию — дополнение к цвету, как у формулы-образца: голубой даёт тёплый белый край */
const PRESETS: EffectDef['presets'] = [
  { id: 'ice', label: 'Лёд', values: {} },
  { id: 'fire', label: 'Огонь', values: { color: [1, 0.25, 0, 1], glow: [1, 0.85, 0.4, 1] } },
  { id: 'aurora', label: 'Сияние', values: { color: [0, 1, 0.55, 1], glow: [0.75, 0.45, 1, 1] } },
  { id: 'violet', label: 'Фиолет', values: { color: [0.55, 0.1, 1, 1], glow: [1, 0.6, 0.85, 1] } },
  { id: 'gold', label: 'Золото', values: { color: [0.9, 0.6, 0.1, 1], glow: [1, 0.95, 0.8, 1], light: 1.4 } },
  { id: 'smoke', label: 'Дым', values: { color: [0.55, 0.55, 0.6, 1], glow: [1, 1, 1, 1], light: 1.2, bright: 0.8 } },
  { id: 'over', label: 'Свет поверх', values: { mode: 1, bright: 0.25, light: 2.5 } },
  { id: 'flight', label: 'Полёт', values: { fly: 0.5, spin: 0.5, boil: 0 } },
]

const wrap = (x: number) => ((x % TAU) + TAU) % TAU
const moving = (v: FxValues) => v.boil !== 0 || v.fly !== 0 || v.spin !== 0 || motionAnimated(v)

/** Сдвиги фаз октав от варианта. Вариант 0 — без сдвига, как у образца */
function octaveOffsets(seed: number) {
  const a: number[] = [], b: number[] = []
  for (let k = 0; k < OCTAVES; k++) {
    const [x, y, z] = seed ? pcg(seed >>> 0, k, 0x9e3779b9) : [0, 0, 0]
    const [u, w, t] = seed ? pcg(seed >>> 0, k, 0x85ebca6b) : [0, 0, 0]
    a.push(hash01(x) * TAU, hash01(y) * TAU, hash01(z) * TAU)
    b.push(hash01(u) * TAU, hash01(w) * TAU, hash01(t) * TAU)
  }
  return { a, b }
}

export const nebula: EffectDef = {
  type: 'nebula',
  name: 'Nebula',
  category: 'Стилизация',
  params: PARAMS,
  presets: PRESETS,
  animated: (v) => v.amount > 0 && moving(v),
  // Фронт перехода идёт по самому рисунку: сначала светлый туман, скалы последними
  defaults: () => ({ rvRough: 1 }),
  neutral: (v) => v.amount <= 0,
  ownReveal: (v) => v.amount > 0,
  render(ctx, input, v) {
    if (v.amount <= 0) return input
    const w = ctx.rect[2] * input.width, h = ctx.rect[3] * input.height, m = Math.max(w, h, 1e-6)
    // Ширина слоя сдвигом — полный оборот камеры
    const [ox, oy] = motionOffset(v), units = m / ctx.pxPerUnit
    const yaw = wrap((ox / units) * TAU), pitch = wrap((oy / units) * TAU)
    const off = octaveOffsets(Math.floor(v.seed))
    return ctx.pass(FRAGMENT, {
      uInput: input,
      uRect: ctx.rect,
      // Строки сверху вниз: верх слоя — плюс по y мира
      uAspect: [w / m, -h / m],
      uAmount: v.amount,
      uScale: Math.max(0.01, v.scale),
      uDetail: v.detail,
      uBright: v.bright,
      uLight: v.light,
      uTilt: Math.tan((Math.max(-60, Math.min(75, v.tilt)) * Math.PI) / 180),
      uFly: wrap(v.flyPhase),
      uSpin: wrap(v.spinPhase),
      uBoil: wrap(v.boilPhase),
      uRelief: v.relief,
      uColor: [v.color[0], v.color[1], v.color[2]],
      uGlow: [v.glow[0], v.glow[1], v.glow[2]],
      uMode: Math.round(v.mode),
      uOffA: off.a,
      uOffB: off.b,
      uTurn: [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)],
      uFlickGrid: [(5 * w) / m, (5 * h) / m],
      ...motionUniforms(v, [0, 0]),
      ...revealUniforms(ctx, v, input),
    })
  },
}
