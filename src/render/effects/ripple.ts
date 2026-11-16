/// «Ripple»: картинка как ткань или вода. Поверхность — гладкое поле высоты h, сдвиг выборки идёт по его наклону, свет — по нормали.
/// Формы: Ткань (складки бегут по направлению), Круги (рябь от центра), Всплеск (одна волна от центра по «Ходу», можно проявлять слой).
/// Всё в единицах слоя: рисунок в превью и в экспорте один. Время — накопленная фаза «Скорости», без состояния между кадрами.
import { EDGE_GLSL, EDGE_OPTIONS } from './edgeGlsl'
import type { EffectDef, EffectParam, FxContext, FxValues } from './types'

/**
 * Наибольший наклон поля в долях 2π/размер, по всем формам: ткань с полными складками — 0,5 + 0,29 + 0,26 + 0,28 на растяжение
 * сеткой 1 + 0,69; всплеск с узким кольцом (ширина 0,2) — cos·окно плюс производная окна, около 1,6. Для запаса за краем.
 */
const SLOPE = 2.3
/** Радуга: красный уходит на столько дальше сдвига, синий — на столько ближе */
const CHROMA = 0.6

const FRAGMENT = /* glsl */ `
uniform sampler2D uInput;
uniform vec4 uRect, uReal;
uniform vec2 uCenter, uFlow, uLightDir;
uniform vec3 uGlowColor;
uniform float uPx, uAmount, uSize, uPhase, uFolds, uRing, uShow, uWidth, uTail, uDent, uDentR, uDecay, uReach, uFade, uLight, uChroma, uGlow;
uniform int uForm, uOutside, uReveal;
uniform bool uKeep, uRainbow;
${EDGE_GLSL}
const float TAU = 6.28318530718;
// Ткань: три волны под разными углами по сетке, которую саму качает. Главная бежит по направлению на одну длину за оборот
float fabric(vec2 q) {
  float t = uPhase;
  q = vec2(dot(q, uFlow), dot(q, vec2(-uFlow.y, uFlow.x)));
  vec2 w = q + uFolds * 0.18 * vec2(sin(TAU * (0.61 * q.y + 0.13 * t) + 1.3), sin(TAU * (0.53 * q.x - 0.11 * t) + 0.4));
  return 0.5 * sin(TAU * (w.x - t))
    + 0.3 * sin(TAU * (0.71 * w.x + 0.66 * w.y - 0.8 * t) + 2.1)
    + 0.2 * sin(TAU * (-0.43 * w.x + 1.21 * w.y - 0.6 * t) + 4.2)
    + uFolds * 0.12 * sin(TAU * (1.9 * w.x + 1.3 * w.y - 1.7 * t) + 0.7);
}
// Окно волны: гладкое, ровно ноль за краями — до и после хода кадр не тронут. Впереди гребня — его ширина, позади — хвост колец
float ring(float x) {
  float u = clamp(x > 0.0 ? x / uWidth : x / uTail, -1.0, 1.0);
  float k = 1.0 - u * u;
  return k * k * k;
}
// Высота в точке q (единицы — размер волны), d — расстояние до центра в тех же единицах
float height(vec2 q) {
  if (uForm == 0) return fabric(q);
  float d = length(q - uCenter);
  if (uForm == 1) return cos(TAU * (d - uPhase)) * exp(-uDecay * d) * smoothstep(0.0, 0.75, d);
  // Всплеск: в центре — круглая вмятина, как от тычка, она отпружинивает, а наружу уходит волна с затухающими кольцами.
  // Радиус сглажен у центра: у кольца, рождающегося в точке, нет острого конуса
  float x = sqrt(d * d + 0.0625) - uRing;
  float dr = d / uDentR;
  return uFade * (ring(x) * cos(TAU * x) / sqrt(1.0 + 1.5 * max(uRing, 0.0)) - uDent * exp(-dr * dr));
}
vec3 hue(float h) { return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); }
// Внутри настоящей картинки — обычная выборка, вместе с полупокрытым крайним рядом: без сдвига кадр тот же. Правило «За краем» — только снаружи
vec4 at(vec2 uv) {
  if (all(greaterThanEqual(uv, uReal.xy)) && all(lessThanEqual(uv, uReal.zw))) return texture(uInput, uv);
  return edgeTexture(uInput, uv, uReal, uOutside);
}
void main() {
  vec2 size = vec2(textureSize(uInput, 0));
  vec2 q = (vUv - uRect.xy) * size / (uPx * uSize);
  const float e = 1.0 / 64.0;
  float h = height(q);
  // Наклон в долях 2π/размер: у простой волны единица. Шаг разности — 1/64 длины волны, ошибка меньше 0,2%
  vec2 g = vec2(height(q + vec2(e, 0.0)) - height(q - vec2(e, 0.0)), height(q + vec2(0.0, e)) - height(q - vec2(0.0, e))) / (2.0 * e * TAU);
  // Выборка — в сторону подъёма: на гребне картинка увеличена, как под линзой
  vec2 shift = g * uAmount * uPx / size;
  vec4 c = at(vUv + shift);
  if (uChroma > 0.0) {
    c.r = at(vUv + shift * (1.0 + uChroma)).r;
    c.b = at(vUv + shift * (1.0 - uChroma)).b;
  }
  if (uKeep) {
    // Ровные края: форма слоя прежняя, двигается только то, что внутри
    float a = texture(uInput, vUv).a;
    c = c.a > 0.0 ? c * (a / c.a) : vec4(0.0);
  }
  // Свет по нормали (−∇h, 1): склон к свету светлее, от света — темнее. Без бликов, мягко, как складка ткани
  float s = -dot(g, uLightDir);
  c.rgb *= max(0.0, 1.0 + uLight * 0.7 * s);
  if (uGlow > 0.0) {
    float crest = uForm == 0 ? smoothstep(0.2, 1.0, h) : max(h, 0.0) * max(h, 0.0);
    vec3 tint = uGlowColor;
    if (uRainbow) {
      vec2 r = q - uCenter;
      tint = mix(hue(atan(r.y, r.x) / TAU + 0.15 * uPhase + 0.5 * length(r) / max(uReach, 1e-3)), vec3(1.0), 0.25);
    }
    c.rgb += tint * (uGlow * crest * c.a);
  }
  if (uReveal > 0) {
    // Проявление по фронту: внутри волны слой есть, снаружи ещё нет. Граница — гребень, мягкость — полширины кольца
    float m = smoothstep(uShow + 0.5 * uWidth, uShow - 0.5 * uWidth, length(q - uCenter));
    c *= uReveal == 1 ? m : 1.0 - m;
  }
  o = c;
}`

const look = { group: 'Вид', closed: true }
const splash = (v: FxValues) => Math.round(v.form) === 2
const flowing = (v: FxValues) => Math.round(v.form) !== 2

const PARAMS: EffectParam[] = [
  { key: 'form', label: 'Форма', type: 'select', min: 0, max: 2, def: 0, options: [{ value: 0, label: 'Ткань' }, { value: 1, label: 'Круги' }, { value: 2, label: 'Всплеск' }] },
  { key: 'amount', label: 'Сила', type: 'number', min: 0, max: 400, step: 0.5, digits: 1, def: 24 },
  { key: 'size', label: 'Размер волны', type: 'number', min: 8, max: 4000, step: 1, digits: 0, def: 320 },
  { key: 'speed', label: 'Скорость', type: 'number', min: -10, max: 10, step: 0.01, digits: 2, unit: '/с', def: 0.25, rate: true, when: flowing },
  { key: 'progress', label: 'Ход', type: 'percent', min: 0, max: 1, step: 0.001, digits: 1, def: 0.4, when: splash },
  { key: 'width', label: 'Ширина гребня', type: 'percent', min: 0.2, max: 3, step: 0.01, digits: 0, def: 0.5, when: splash },
  { key: 'rings', label: 'Колец', type: 'number', min: 0.5, max: 8, step: 0.5, digits: 1, def: 3, when: splash },
  { key: 'depth', label: 'Вдавливание', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 0.8, when: splash },
  { key: 'decay', label: 'Затухание', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.3, when: (v) => Math.round(v.form) !== 0 },
  { key: 'reveal', label: 'Проявление', type: 'select', min: 0, max: 2, def: 0, when: splash, options: [{ value: 0, label: 'Нет' }, { value: 1, label: 'Появление' }, { value: 2, label: 'Исчезновение' }] },
  { key: 'folds', label: 'Складки', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.6, when: (v) => Math.round(v.form) === 0 },
  { key: 'angle', label: 'Направление', type: 'angle', min: -180, max: 180, step: 1, digits: 0, def: 30, when: (v) => Math.round(v.form) === 0 },
  { key: 'cx', label: 'Центр X', type: 'percent', min: -1, max: 2, def: 0.5, when: (v) => Math.round(v.form) !== 0 },
  { key: 'cy', label: 'Центр Y', type: 'percent', min: -1, max: 2, def: 0.5, when: (v) => Math.round(v.form) !== 0 },
  { key: 'light', label: 'Свет', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.35, ...look },
  { key: 'lightAngle', label: 'Угол света', type: 'angle', min: -180, max: 180, step: 1, digits: 0, def: -135, ...look, when: (v) => v.light > 0 },
  { key: 'chroma', label: 'Радуга', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...look },
  { key: 'glow', label: 'Сияние', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 0, ...look },
  { key: 'rainbow', label: 'Радужное сияние', type: 'toggle', min: 0, max: 1, def: 0, ...look, when: (v) => v.glow > 0 && Math.round(v.form) !== 0 },
  { key: 'glowColor', label: 'Цвет сияния', type: 'color', def: [0.85, 0.92, 1, 1], ...look, when: (v) => v.glow > 0 && (v.rainbow < 0.5 || Math.round(v.form) === 0) },
  { key: 'edges', label: 'Края', type: 'select', min: 0, max: 1, def: 1, ...look, options: [{ value: 0, label: 'Ровные' }, { value: 1, label: 'Колышутся' }] },
  { key: 'outside', label: 'За краем', type: 'select', def: 0, ...look, options: EDGE_OPTIONS, when: (v) => v.edges < 0.5 },
]

const PRESETS: EffectDef['presets'] = [
  { id: 'fabric', label: 'Ткань', values: {} },
  { id: 'silk', label: 'Шёлк на ветру', values: { amount: 40, size: 520, folds: 1, speed: 0.35, light: 0.55, angle: 10 } },
  { id: 'flag', label: 'Флаг', values: { amount: 55, size: 700, folds: 0.8, speed: 0.5, light: 0.75, angle: 0 } },
  { id: 'water', label: 'Вода', values: { amount: 10, size: 140, folds: 1, speed: 0.4, light: 0.15, chroma: 0.2, edges: 0 } },
  { id: 'mirage', label: 'Мираж', values: { amount: 7, size: 70, folds: 1, speed: 0.8, light: 0, chroma: 0.7, edges: 0 } },
  { id: 'circles', label: 'Круги на воде', values: { form: 1, amount: 12, size: 110, speed: 0.6, decay: 0.4, light: 0.3, edges: 0 } },
  { id: 'pulse', label: 'Пульс', values: { form: 1, amount: 22, size: 320, speed: 0.3, decay: 0.2, light: 0.2, chroma: 0.4, glow: 0.35, rainbow: 1, edges: 0 } },
  { id: 'one', label: 'Одна волна', values: { form: 2, amount: 55, size: 420, width: 0.9, rings: 1, depth: 0.6, progress: 0.3, decay: 0.4, light: 0.45, chroma: 0.12, edges: 0 } },
  { id: 'two', label: 'Две волны', values: { form: 2, amount: 50, size: 360, width: 0.8, rings: 2, depth: 0.6, progress: 0.33, decay: 0.4, light: 0.4, chroma: 0.12, edges: 0 } },
  { id: 'splash', label: 'Всплеск', values: { form: 2, amount: 60, size: 280, width: 0.5, rings: 3, depth: 0.8, progress: 0.3, decay: 0.3, light: 0.3, chroma: 0.35, edges: 0 } },
  { id: 'drop', label: 'Капля', values: { form: 2, amount: 35, size: 120, width: 0.4, rings: 6, depth: 1.2, progress: 0.3, decay: 0.6, light: 0.4, chroma: 0.15, edges: 0 } },
  { id: 'shock', label: 'Ударная волна', values: { form: 2, amount: 70, size: 260, width: 0.35, rings: 1, depth: 1, progress: 0.28, decay: 0.5, light: 0.45, chroma: 0.3, glow: 0.3, glowColor: [1, 1, 1, 1], edges: 0 } },
  { id: 'glow', label: 'Сияние', values: { form: 2, amount: 45, size: 360, width: 0.6, rings: 2, depth: 0.5, progress: 0.32, decay: 0.2, light: 0.1, chroma: 0.5, glow: 0.7, rainbow: 1, edges: 0 } },
  { id: 'reveal', label: 'Появление волной', values: { form: 2, amount: 50, size: 300, width: 0.6, rings: 2, depth: 0.6, progress: 0.3, decay: 0.5, light: 0.25, chroma: 0.3, glow: 0.25, reveal: 1 } },
]

/** Ничего не меняет: нет ни сдвига, ни света, ни сияния, а у всплеска без проявления волна ещё не началась или уже ушла */
function idle(v: FxValues) {
  const reveal = splash(v) ? Math.round(v.reveal) : 0
  if (splash(v) && (v.progress <= 0 || v.progress >= 1)) return reveal === 0 || (reveal === 1) === v.progress >= 1
  return v.amount <= 0 && v.light <= 0 && v.glow <= 0 && reveal === 0
}

/**
 * Вмятина всплеска, пока фронт прошёл s длин волны: быстро продавливается, отпружинивает чуть вверх и гаснет.
 * Последняя четверть хода сводит её ровно в ноль — к 100% кадр прежний
 */
export function dentAt(v: FxValues, s: number) {
  const p = Math.min(1, Math.max(0, v.progress)), t = Math.min(1, Math.max(0, (p - 0.75) / 0.25))
  return v.depth * (1 - Math.exp(-s / 0.12)) * Math.exp(-s / 0.9) * Math.cos(TAU * 0.45 * s) * (1 - t * t * (3 - 2 * t))
}
const TAU = Math.PI * 2

/** Сколько слой уходит за свою рамку: сдвиг с радугой. Ровные края держат форму слоя */
const reach = (v: FxValues) => (v.edges < 0.5 ? 0 : v.amount * SLOPE * (1 + CHROMA * v.chroma) + 2)

/** Центр и дальний угол рамки слоя, единицы слоя */
function frame(ctx: FxContext, w: number, h: number, v: FxValues) {
  const bw = (ctx.rect[2] * w) / ctx.pxPerUnit, bh = (ctx.rect[3] * h) / ctx.pxPerUnit
  const c = [v.cx * bw, v.cy * bh]
  let far = 0
  for (const x of [0, bw]) for (const y of [0, bh]) far = Math.max(far, Math.hypot(x - c[0], y - c[1]))
  return { c, far }
}

export const ripple: EffectDef = {
  type: 'ripple',
  name: 'Ripple',
  category: 'Стилизация',
  // Точка, откуда идёт волна: клик по холсту ставит её туда. У ткани центра нет
  canvas: { center: { x: 'cx', y: 'cy', place: true, unless: ['form', 0] } },
  params: PARAMS,
  presets: PRESETS,
  // Непрозрачной картинке привычнее ровный край кадра, тексту и фигурам — колышущийся силуэт
  defaults: (t) => ({ edges: t.solid ? 0 : 1 }),
  pad: (v) => (idle(v) ? 0 : reach(v)),
  overscan: (v, px) => (idle(v) ? 0 : v.amount * SLOPE * (1 + CHROMA * v.chroma) * px + 2),
  animated: (v) => !idle(v) && flowing(v) && v.speed !== 0,
  neutral: idle,
  render(ctx, input, v) {
    if (idle(v)) return input
    const form = Math.round(v.form)
    const size = Math.max(1, v.size)
    const { c, far } = frame(ctx, input.width, input.height, v)
    const r = ctx.rect
    const width = Math.max(0.2, v.width)
    const tail = Math.max(0.5, v.rings)
    // Ход: гребень от центра (0%) до дальнего угла (100%) — волна уходит за край ровно к концу хода. Хвост колец гаснет в последней пятой части
    const ring = -width + v.progress * (far / size + width)
    // Проявление: граница доходит до угла целиком, на 100% слой виден везде
    const show = -width + v.progress * (far / size + 2 * width)
    const end = Math.min(1, Math.max(0, (v.progress - 0.8) / 0.2))
    const flow = (v.angle * Math.PI) / 180
    // Свет задан в кадре: на повёрнутом слое он не крутится вместе с ним
    const light = ((v.lightAngle - ctx.rotation) * Math.PI) / 180
    const keep = ctx.layer && v.edges < 0.5
    return ctx.pass(FRAGMENT, {
      uInput: input,
      uRect: r,
      // У слоя с ровными краями настоящая картинка — его рамка, за ней правило «За краем». Колышущийся слой за рамкой пуст
      uReal: ctx.layer ? [r[0], r[1], r[0] + r[2], r[1] + r[3]] : ctx.real,
      uOutside: ctx.layer ? (keep ? Math.round(v.outside) : 2) : ctx.bounded ? 2 : Math.round(v.outside),
      uKeep: keep,
      uCenter: [c[0] / size, c[1] / size],
      uFlow: [Math.cos(flow), Math.sin(flow)],
      uLightDir: [Math.cos(light), Math.sin(light)],
      uPx: ctx.pxPerUnit,
      uAmount: form === 2 && (v.progress <= 0 || v.progress >= 1) ? 0 : v.amount,
      uSize: size,
      uPhase: flowing(v) ? v.speedPhase : 0,
      uFolds: v.folds,
      uRing: ring,
      uShow: show,
      uWidth: width,
      uTail: tail,
      uDent: dentAt(v, ring + width),
      uDentR: 0.9 * Math.max(0.3, width),
      // Круги гаснут к дальнему углу рамки, всплеск — по мере хода
      uDecay: (3 * v.decay * size) / Math.max(far, 1e-3),
      uReach: far / size,
      uFade: (1 - v.decay * v.progress) * (1 - end * end * (3 - 2 * end)),
      uLight: v.light,
      uChroma: v.chroma * CHROMA,
      uGlow: v.glow,
      uGlowColor: [v.glowColor[0], v.glowColor[1], v.glowColor[2]],
      uRainbow: v.rainbow >= 0.5 && form !== 0,
      uForm: form,
      uReveal: form === 2 ? Math.round(v.reveal) : 0,
    })
  },
}
