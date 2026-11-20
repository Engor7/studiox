/// «Lens»: линза, как CC Lens в After Effects. Центр, размер и сила: плюс — выпуклая (середина крупнее, к краю сжимается, как шар),
/// минус — вогнутая. Вокруг линзы прозрачно, как в AE, или прежняя картинка — тогда это лупа поверх кадра.
/// Форма: круг (растягивается в эллипс), прямоугольник со скруглением или слой: его рамка, а при «Фону» — силуэт подложки. Любая форма — «звезда» вокруг центра:
/// r — доля пути от центра до края по лучу, картинка сдвигается вдоль луча по профилю силы, на краю r = 1 и сдвига нет.
/// От «Стекла» — дисперсия и тонкая кромка: линза читается преломлением, а не бликом. Длины — в единицах слоя, на фоне — по рамке слоя.
import { EDGE_GLSL } from './edgeGlsl'
import { SPECTRUM_GLSL } from './spectrumGlsl'
import type { EffectDef, EffectParam, FxContext, FxValues } from './types'

/** Отсчётов площади пикселя: вдоль радиуса (у края шара сжатие без предела) и поперёк */
const MAX_R = 8
const MAX_T = 4
const MAX_TAPS = 24
/** Наибольший отход выборки от точки у профиля силы 1, в долях радиуса: у шара r − (2/π)·asin r при r = √(1 − 4/π²), у вогнутой столько же */
const BEND = 0.2115
/** Раздвиг каналов при дисперсии 100%: красный дальше сдвига на столько, синий ближе */
const SPREAD = 0.3
/** Лучей в таблице силуэта: на краю в 2000 px между лучами около 6 px, между ними — линейно */
const RAYS = 2048

/** Формы: номера хранятся в проектах */
export const LENS_CIRCLE = 0
export const LENS_BOX = 1
export const LENS_LAYER = 2

/** Степень сквиркла по скруглению: 0 — прямоугольник (норма по большей координате), 100% — степень 4 */
export const lensPower = (round: number) => (round > 0 ? 4 / Math.min(1, round) : 0)

/** Точка контура на луче t (радианы) в осях линзы, полуразмеры a и b: тот же контур, что норма в шейдере */
export function lensPoint(form: number, a: number, b: number, round: number, t: number): [number, number] {
  const c = Math.cos(t), s = Math.sin(t)
  if (form !== LENS_BOX) return [a * c, b * s]
  const n = lensPower(round)
  if (n === 0) {
    const m = Math.max(Math.abs(c), Math.abs(s))
    return [(a * c) / m, (b * s) / m]
  }
  return [a * Math.sign(c) * Math.abs(c) ** (2 / n), b * Math.sign(s) * Math.abs(s) ** (2 / n)]
}

/** Норма в осях линзы: 1 — на контуре */
export function lensNorm(form: number, x: number, y: number, round: number) {
  const qx = Math.abs(x), qy = Math.abs(y)
  if (form !== LENS_BOX) return Math.hypot(qx, qy)
  const n = lensPower(round), m = Math.max(qx, qy)
  if (n === 0 || m === 0) return m
  return m * ((qx / m) ** n + (qy / m) ** n) ** (1 / n)
}

/**
 * Таблица силуэта: для каждого луча из центра — расстояние до последнего выхода из формы (альфа 0,5), пиксели цели.
 * Идём снаружи внутрь шагом в пиксель, место перехода — по линейной альфе. Число делится на 32 и остаток: в половинных числах 2000 px — с ошибкой в пиксель
 */
const RAY_TABLE = /* glsl */ `
uniform sampler2D uSil;
uniform vec2 uC, uBoxC, uBoxHalf, uBoxTurn;
uniform float uFar;
uniform bool uBoxOnly;
float alphaAt(vec2 p) {
  if (uBoxOnly) {
    vec2 d = p - uBoxC;
    vec2 q = abs(vec2(uBoxTurn.x * d.x + uBoxTurn.y * d.y, -uBoxTurn.y * d.x + uBoxTurn.x * d.y)) - uBoxHalf;
    return clamp(0.5 - max(q.x, q.y), 0.0, 1.0);
  }
  return texture(uSil, p / vec2(textureSize(uSil, 0))).a;
}
void main() {
  float t = floor(gl_FragCoord.x) / ${RAYS}.0 * 6.28318530718 - 3.14159265359;
  vec2 dir = vec2(cos(t), sin(t));
  float rho = 0.0, prev = 0.0;
  for (int i = 0; i < 16384; i++) {
    float l = uFar - float(i);
    if (l < 0.0) break;
    float a = alphaAt(uC + dir * l);
    if (a >= 0.5) { rho = l + (a - 0.5) / max(a - prev, 1e-6); break; }
    prev = a;
  }
  o = vec4(floor(rho / 32.0), rho - 32.0 * floor(rho / 32.0), 0.0, 1.0);
}`

const FRAGMENT = /* glsl */ `
${EDGE_GLSL}
${SPECTRUM_GLSL}
uniform sampler2D uInput, uRays;
uniform vec4 uReal;
uniform vec2 uC, uHalf, uTurn;
uniform vec3 uRimColor;
uniform float uK, uZoom, uSoft, uDisp, uRim, uRimW, uShade, uN;
uniform int uOutside, uTaps, uForm;
uniform bool uKeep, uClip;
const float HALF_PI = 1.57079632679, TAU = 6.28318530718;
vec4 at(vec2 uv) {
  if (all(greaterThanEqual(uv, uReal.xy)) && all(lessThanEqual(uv, uReal.zw))) return texture(uInput, uv);
  return edgeTexture(uInput, uv, uReal, uOutside);
}
float rayAt(int i) {
  vec2 v = texelFetch(uRays, ivec2((i + ${RAYS}) % ${RAYS}, 0), 0).rg;
  return v.x * 32.0 + v.y;
}
// Доля пути от центра до края по лучу: 0 в центре, 1 на контуре
float norm(vec2 d) {
  if (uForm == 2) {
    float l = length(d);
    if (l <= 0.0) return 0.0;
    float x = (atan(d.y, d.x) + 3.14159265359) / TAU * ${RAYS}.0;
    float i = floor(x);
    float rho = mix(rayAt(int(i)), rayAt(int(i) + 1), x - i);
    return rho > 0.0 ? l / rho : 1e6;
  }
  vec2 q = abs(vec2(uTurn.x * d.x + uTurn.y * d.y, -uTurn.y * d.x + uTurn.x * d.y)) / uHalf;
  if (uForm == 0) return length(q);
  float m = max(q.x, q.y);
  if (uN <= 0.0 || m <= 0.0) return m;
  // Сквиркл через большую координату: степени чисел не больше единицы, без переполнения
  return m * pow(pow(q.x / m, uN) + pow(q.y / m, uN), 1.0 / uN);
}
// Откуда берётся точка на доле r. Выпуклая — обратная к шару: r = sin θ, источник θ/(π/2),
// вогнутая — обратная к ней. Обе монотонны и на краю дают ровно край: снаружи шва нет. Мягкость сводит сдвиг к нулю у края
float profile(float r) {
  float b = uK >= 0.0 ? mix(r, asin(min(r, 1.0)) / HALF_PI, uK) : mix(r, sin(r * HALF_PI), -uK);
  float w = uSoft > 0.0 ? 1.0 - smoothstep(1.0 - uSoft, 1.0, r) : 1.0;
  return mix(r, b / uZoom, w);
}
vec2 map(vec2 p) {
  vec2 d = p - uC;
  float r = norm(d);
  if (r >= 1.0) return p;
  r = max(r, 1e-4);
  return uC + d * (profile(r) / r);
}
void main() {
  vec2 size = vec2(textureSize(uInput, 0));
  vec2 p = vUv * size;
  vec2 d = p - uC;
  float l = length(d);
  float r = norm(d);
  vec4 around = uKeep ? texture(uInput, vUv) : vec4(0.0);
  // Расстояние до контура в пикселях — по наклону нормы: у круга и прямоугольника точное, у сквиркла и силуэта — с первым порядком
  vec2 g = vec2(norm(d + vec2(0.5, 0.0)) - norm(d - vec2(0.5, 0.0)), norm(d + vec2(0.0, 0.5)) - norm(d - vec2(0.0, 0.5)));
  float edge = (1.0 - r) / max(length(g), 1e-6);
  float cover = clamp(edge + 0.5, 0.0, 1.0);
  if (!uKeep && uSoft > 0.0) cover *= 1.0 - smoothstep(1.0 - uSoft, 1.0, r);
  if (uClip && (any(lessThan(vUv, uReal.xy)) || any(greaterThan(vUv, uReal.zw)))) cover = 0.0;
  if (cover <= 0.0) { o = around; return; }
  // Площадь пикселя в источнике по двум направлениям: у края шара пиксель берёт длинный отрезок, без усреднения там рябь
  vec2 er = l > 0.0 ? d / l : vec2(1.0, 0.0), et = vec2(-er.y, er.x);
  vec2 mid = map(p);
  vec2 sr = map(p + 0.5 * er) - map(p - 0.5 * er), st = map(p + 0.5 * et) - map(p - 0.5 * et);
  float lr = length(sr), lt = length(st);
  vec2 xr = lr > 0.0 ? sr * (max(lr - 1.0, 0.0) / lr) : vec2(0.0), xt = lt > 0.0 ? st * (max(lt - 1.0, 0.0) / lt) : vec2(0.0);
  int nr = int(clamp(ceil(lr), 1.0, ${MAX_R}.0)), nt = int(clamp(ceil(lt), 1.0, ${MAX_T}.0));
  // Дисперсия раздвигает сам сдвиг: где линза картинку не двигает, цвета не расходятся. Альфа — наибольшая из канальных
  vec3 rgb = vec3(0.0), alpha = vec3(0.0), wsum = vec3(0.0);
  for (int k = 0; k < ${MAX_TAPS}; k++) {
    if (k >= uTaps) break;
    float s = (float(k) + 0.5) / float(uTaps);
    vec3 w = uTaps > 1 ? spectrum(s) : vec3(1.0);
    float f = 1.0 + uDisp * (0.5 - s);
    vec4 sum = vec4(0.0);
    for (int i = 0; i < ${MAX_R}; i++) {
      if (i >= nr) break;
      for (int j = 0; j < ${MAX_T}; j++) {
        if (j >= nt) break;
        vec2 q = mid + xr * ((float(i) + 0.5) / float(nr) - 0.5) + xt * ((float(j) + 0.5) / float(nt) - 0.5);
        sum += at((p + (q - p) * f) / size);
      }
    }
    sum /= float(nr * nt);
    rgb += w * sum.rgb;
    alpha += w * sum.a;
    wsum += w;
  }
  rgb /= wsum;
  alpha /= wsum;
  vec4 c = vec4(rgb, max(alpha.r, max(alpha.g, alpha.b)));
  // Объём: к краю шара свет уходит вбок, край темнее
  if (uShade > 0.0) {
    float t = min(r, 1.0);
    c.rgb *= 1.0 - uShade * (1.0 - sqrt(1.0 - t * t));
  }
  // Кромка — тонкая линия по краю изнутри, поверх картинки, как ребро стекла
  if (uRim > 0.0) {
    float e = edge / uRimW;
    float k = uRim * exp(-e * e);
    c = c * (1.0 - k) + vec4(uRimColor, 1.0) * k;
  }
  o = mix(around, c, cover);
}`

const glass = { group: 'Стекло', closed: true }
const drawn = (v: FxValues) => Math.round(v.form) !== LENS_LAYER
const proportions = { group: 'Пропорции', closed: true, when: drawn }

const PARAMS: EffectParam[] = [
  { key: 'form', label: 'Форма', type: 'select', min: 0, max: 2, def: 0, options: [{ value: LENS_CIRCLE, label: 'Круг' }, { value: LENS_BOX, label: 'Прямоугольник' }, { value: LENS_LAYER, label: 'По форме слоя' }] },
  { key: 'strength', label: 'Сила', type: 'percent', min: -1, max: 1, step: 0.005, digits: 0, def: 0.6 },
  { key: 'size', label: 'Размер', type: 'percent', min: 0, max: 2, step: 0.002, digits: 1, def: 0.45, when: drawn },
  { key: 'round', label: 'Скругление', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.25, when: (v) => Math.round(v.form) === LENS_BOX },
  { key: 'cx', label: 'Центр X', type: 'percent', min: -1, max: 2, def: 0.5 },
  { key: 'cy', label: 'Центр Y', type: 'percent', min: -1, max: 2, def: 0.5 },
  { key: 'zoom', label: 'Увеличение', type: 'percent', min: 0.2, max: 4, step: 0.005, digits: 0, def: 1 },
  { key: 'soft', label: 'Мягкость края', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0 },
  { key: 'around', label: 'Вокруг линзы', type: 'select', min: 0, max: 1, def: 0, options: [{ value: 0, label: 'Прозрачно' }, { value: 1, label: 'Картинка' }] },
  { key: 'width', label: 'Ширина', type: 'percent', min: 0.05, max: 4, step: 0.005, digits: 0, def: 1, ...proportions },
  { key: 'height', label: 'Высота', type: 'percent', min: 0.05, max: 4, step: 0.005, digits: 0, def: 1, ...proportions },
  { key: 'rotation', label: 'Поворот', type: 'angle', min: -180, max: 180, step: 0.5, digits: 1, def: 0, ...proportions },
  { key: 'disp', label: 'Дисперсия', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...glass },
  { key: 'rim', label: 'Кромка', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...glass },
  { key: 'rimWidth', label: 'Толщина кромки', type: 'number', min: 0.25, max: 40, step: 0.05, digits: 2, def: 1.5, ...glass, when: (v) => v.rim > 0 },
  { key: 'rimColor', label: 'Цвет кромки', type: 'color', def: [1, 1, 1, 1], ...glass, when: (v) => v.rim > 0 },
  { key: 'shade', label: 'Объём', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...glass },
]

const PRESETS: EffectDef['presets'] = [
  { id: 'cc', label: 'Как CC Lens', values: {} },
  { id: 'ball', label: 'Хрустальный шар', values: { strength: 1, zoom: 0.55, disp: 0.35, rim: 0.55, shade: 0.4 } },
  { id: 'planet', label: 'Планета', values: { strength: 1, zoom: 0.42, shade: 0.7 } },
  { id: 'loupe', label: 'Лупа', values: { around: 1, size: 0.3, strength: 0.35, zoom: 1.6, disp: 0.2, rim: 0.7 } },
  { id: 'drop', label: 'Капля', values: { around: 1, size: 0.25, strength: 1, disp: 0.5, rim: 0.45, shade: 0.15 } },
  { id: 'tile', label: 'Плитка', values: { form: LENS_BOX, round: 0.4, around: 1, size: 0.32, strength: 0.7, disp: 0.3, rim: 0.5 } },
  { id: 'screen', label: 'Экран', values: { form: LENS_LAYER, around: 1, strength: 0.5, shade: 0.3 } },
  { id: 'bulge', label: 'Вздутие', values: { around: 1, strength: 0.5, zoom: 1.7, soft: 1 } },
  { id: 'pinch', label: 'Вогнутая', values: { around: 1, strength: -0.9, disp: 0.3, rim: 0.5 } },
  { id: 'dent', label: 'Вмятина', values: { around: 1, strength: -0.3, zoom: 0.75, soft: 1 } },
]

/** Кадр не меняется: картинка вокруг, внутри ни сдвига, ни отделки — или линзы нет вовсе */
function idle(v: FxValues) {
  if (Math.round(v.around) !== 1) return false
  const empty = drawn(v) && (v.size <= 0 || v.width <= 0 || v.height <= 0)
  return empty || (v.strength === 0 && v.zoom === 1 && v.rim <= 0 && v.shade <= 0)
}

/** Рамка, к которой привязана линза, пиксели цели: на фоне — сам слой, у своей области корректирующего — она, иначе `ctx.rect` */
function boxOf(ctx: FxContext, w: number, h: number) {
  if (ctx.cover && ctx.anchor) return ctx.anchor
  if (ctx.beneath && ctx.region) return ctx.region
  const r = ctx.rect
  return { x: (r[0] + r[2] / 2) * w, y: (r[1] + r[3] / 2) * h, width: r[2] * w, height: r[3] * h, rotation: 0 }
}

/** Полуразмеры линзы в рамке w×h: размер — доля половины диагонали, как у контура на холсте, ширина и высота — множители */
export const lensHalf = (v: FxValues, w: number, h: number): [number, number] => {
  const r = Math.max(0, v.size) * Math.hypot(w, h) / 2
  return [r * v.width, r * v.height]
}

/** Как далеко за рамку w×h линза достаёт: описанный круг формы и выборка из-за него при увеличении меньше 100%. Силуэт — внутри слоя */
function reach(v: FxValues, w: number, h: number) {
  if (!drawn(v)) return 0
  const [a, b] = lensHalf(v, w, h), x = v.cx * w, y = v.cy * h
  const r = Math.hypot(a, b) * Math.max(1, 1 / Math.max(0.2, v.zoom)) * (1 + SPREAD * v.disp / 2)
  return Math.min(r, Math.max(0, r - Math.min(x, w - x, y, h - y)))
}

export const lens: EffectDef = {
  type: 'lens',
  name: 'Lens',
  category: 'Стилизация',
  // Своя правка на холсте (LensFxOverlay): форма, ручки сторон, поворот. Центр — для кнопки «На холсте» под полями центра
  canvas: { center: { x: 'cx', y: 'cy', place: true }, lens: true },
  params: PARAMS,
  presets: PRESETS,
  // Слою: линза больше рамки выносит выпуклую картинку за неё
  pad: (v, box) => (idle(v) ? 0 : reach(v, box.width, box.height) + 2),
  overscan: (v, _px, frame) => (idle(v) ? 0 : reach(v, frame.width, frame.height) + 2),
  neutral: idle,
  render(ctx, input, v) {
    if (idle(v)) return input
    const box = boxOf(ctx, input.width, input.height)
    const form = Math.min(2, Math.max(0, Math.round(v.form)))
    const [ha, hb] = lensHalf(v, box.width, box.height)
    const turn = (box.rotation * Math.PI) / 180, ox = (v.cx - 0.5) * box.width, oy = (v.cy - 0.5) * box.height
    const center = [box.x + Math.cos(turn) * ox - Math.sin(turn) * oy, box.y + Math.sin(turn) * ox + Math.cos(turn) * oy]
    const angle = turn + ((form === LENS_LAYER ? 0 : v.rotation) * Math.PI) / 180
    const zoom = Math.max(0.2, v.zoom), strength = Math.min(1, Math.max(-1, v.strength))
    const r = ctx.rect
    // Силуэт: на фоне — сам слой-подложка (фигура становится стеклом). На самом слое, у корректирующего и папки — рамка:
    // по силуэту букв лучи из центра заливали промежутки между буквами, а рамкой текст выпучивается целиком
    let rays = input
    let far = 0
    if (form === LENS_LAYER) {
      for (const [x, y] of [[0, 0], [input.width, 0], [0, input.height], [input.width, input.height]]) far = Math.max(far, Math.hypot(x - center[0], y - center[1]))
      rays = ctx.passTo(RAY_TABLE, {
        uSil: ctx.cover ?? input,
        uC: center,
        uFar: Math.min(16383, Math.ceil(far)),
        uBoxOnly: !ctx.cover,
        uBoxC: [box.x, box.y],
        uBoxHalf: [box.width / 2, box.height / 2],
        uBoxTurn: [Math.cos(turn), Math.sin(turn)],
      }, RAYS, 1)
    }
    // Отсчётов спектра — по раздвигу в пикселях, шаг около пикселя: семь отсчётов разводили тонкую линию на копии
    const extent = form === LENS_LAYER ? far : Math.hypot(ha, hb)
    const spread = SPREAD * v.disp * extent * (BEND * Math.abs(strength) + Math.abs(1 / zoom - 1))
    return ctx.pass(FRAGMENT, {
      uInput: input,
      uRays: rays,
      // У слоя настоящая картинка — его рамка. За ней у фото и видео отражение: сжатый шар внутри рамки слоя заполнен, без пустой полосы.
      // У текста и фигур за рамкой пусто, у папки за окном запаса — тоже, у корректирующего и фона за кадром — отражение
      uReal: ctx.layer ? [r[0], r[1], r[0] + r[2], r[1] + r[3]] : ctx.real,
      uOutside: ctx.layer ? (ctx.solid ? 0 : 2) : ctx.bounded ? 2 : 0,
      uForm: form,
      uC: center,
      uHalf: [Math.max(1e-3, ha), Math.max(1e-3, hb)],
      uTurn: [Math.cos(angle), Math.sin(angle)],
      uN: lensPower(v.round),
      uK: strength,
      uZoom: zoom,
      uSoft: Math.min(1, Math.max(0, v.soft)),
      uDisp: SPREAD * v.disp,
      uTaps: spread > 0.5 ? Math.min(MAX_TAPS, Math.max(3, Math.ceil(spread))) : 1,
      uRim: Math.min(1, Math.max(0, v.rim)) * v.rimColor[3],
      uRimW: Math.max(0.25, v.rimWidth) * ctx.pxPerUnit,
      uRimColor: [v.rimColor[0], v.rimColor[1], v.rimColor[2]],
      uShade: Math.min(1, Math.max(0, v.shade)),
      uKeep: Math.round(v.around) === 1,
      // Фото и видео линза не выносит за рамку, как слой в AE: иначе отражение за краем рисовалось бы на пустых полях кадра
      uClip: ctx.layer && ctx.solid,
    })
  },
}
