/// «Хромакей»: вырезает однотонный фон — зелёный, синий, любой цветной. Ключ цветоразностный, как у Keylight: «зелёность» пикселя —
/// насколько канал фона выше двух других — делится на ту же величину у цвета фона. Любой цвет фона сначала поворачивается вокруг серой
/// оси на место зелёного, поэтому синий, голубой или жёлтый фон ключуются той же формулой. Из полупрозрачного края (волосы, смаз,
/// стекло) вычитается сам фон: край не зеленит, тень на фоне остаётся полупрозрачной чёрной. Считается в той же кодировке sRGB,
/// в которой слои потом смешиваются: вырезанный слой поверх цвета фона даёт исходный кадр.
import type { Color } from '../../lib/types'
import { COLOR_GLSL } from './colorMath'
import type { EffectDef, FxValues } from './types'

/** Цвета фона: главный и до трёх оттенков, добавленных пипеткой с ⇧. Без оттенка (серый, чёрный) — слот пуст */
export const KEY_SLOTS = ['key', 'key2', 'key3', 'key4'] as const
/** Меньше этой «зелёности» у цвета фона ключевать нечего: серое не отличить от объекта */
const MIN_SCREEN = 0.05

/** Поворот вокруг серой оси, который ставит оттенок цвета на место зелёного: cos и sin угла. */
export function keyTurn(c: Color | readonly number[]): [number, number] {
  const x = c[0] - (c[1] + c[2]) / 2
  const y = (Math.sqrt(3) / 2) * (c[1] - c[2])
  const angle = (2 * Math.PI) / 3 - Math.atan2(y, x)
  return [Math.cos(angle), Math.sin(angle)]
}

/** «Зелёность» после поворота: канал фона минус больший из двух других. Тот же счёт, что в шейдере. */
export function screenOf(c: readonly number[], [cos, sin]: [number, number]): number {
  const t = (1 - cos) / 3, q = sin / Math.sqrt(3)
  const r = (cos + t) * c[0] + (t - q) * c[1] + (t + q) * c[2]
  const g = (t + q) * c[0] + (cos + t) * c[1] + (t - q) * c[2]
  const b = (t - q) * c[0] + (t + q) * c[1] + (cos + t) * c[2]
  return g - Math.max(r, b)
}

/** Годится ли цвет в цвет фона: у серого оттенка нет. */
export const isKeyColor = (c: readonly number[]) => screenOf(c, keyTurn(c)) >= MIN_SCREEN

/** Пороги ключа: ниже первого — чистый фон, выше второго — плотный объект. */
export const keyLevels = (v: { clean: number; solid: number }): [number, number] => [v.clean, Math.max(1 - v.solid, v.clean + 0.01)]

const dist2 = (a: readonly number[], b: readonly number[]) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2

/**
 * Насколько резко ближайший цвет фона перевешивает остальные: 1/s², s² — половина квадрата расстояния между ближайшими цветами фона.
 * Один цвет — неважно
 */
export function keySpread(keys: readonly (readonly number[])[]): number {
  const ok = keys.filter(isKeyColor)
  let d = Infinity
  for (let i = 0; i < ok.length; i++) for (let j = i + 1; j < ok.length; j++) d = Math.min(d, dist2(ok[i], ok[j]))
  return d === Infinity ? 0 : 1 / Math.max(1e-4, d / 2)
}

/** Непрозрачность цвета до порогов: 1 — совсем не фон, 0 — весь фон. Как в шейдере, для пипетки ⌥ и проверок. */
export function keyAlpha(c: readonly number[], keys: readonly (readonly number[])[]): number {
  const ok = keys.filter(isKeyColor), spread = keySpread(ok)
  const near = Math.min(...ok.map((k) => dist2(c, k)))
  let sw = 0, sm = 0
  for (const k of ok) {
    const turn = keyTurn(k), w = Math.exp(-(dist2(c, k) - near) * spread)
    sw += w
    sm += w * Math.min(1, Math.max(0, screenOf(c, turn) / screenOf(k, turn)))
  }
  return sw ? 1 - sm / sw : 1
}

const KEY_GLSL = /* glsl */ `
uniform vec4 uKey[4];
uniform vec2 uTurn[4];
uniform vec2 uLevels;
uniform float uSpill, uWarm, uSpread;
uniform vec2 uSpillTurn;
${COLOR_GLSL}
// Цвет в повёрнутом виде, где цвет фона — зелёный
vec3 turned(vec3 c, vec2 cs) {
  float t = (1.0 - cs.x) / 3.0, q = cs.y * 0.57735027;
  return vec3(dot(vec3(cs.x + t, t - q, t + q), c), dot(vec3(t + q, cs.x + t, t - q), c), dot(vec3(t - q, t + q, cs.x + t), c));
}
float screenOf(vec3 c, vec2 cs) {
  vec3 r = turned(c, cs);
  return r.g - max(r.r, r.b);
}
// Остаток отсвета. У тёплого (волосы, кожа) зелёный выше среднего двух других — уже отсвет: волосы в отсвете желтеют и выходят
// из «зелёности», вычитание фона их не трогает. У холодного предел — больший канал: иначе бирюзовое посинело бы.
// Убирается только канал фона: сдвиг по его оси в исходных цветах
vec3 despill(vec3 c) {
  vec2 cs = uSpillTurn;
  float t = (1.0 - cs.x) / 3.0, q = cs.y * 0.57735027;
  vec3 r = turned(c, cs);
  float limit = r.r > r.b ? mix(r.r, (r.r + r.b) * 0.5, uWarm) : r.b;
  return max(c - max(r.g - limit, 0.0) * vec3(t + q, cs.x + t, t - q), 0.0);
}
// Сколько в пикселе фона (0..1) в альфе и сам этот фон — цвет фона, умноженный на долю, — в цвете. У каждого участка фона свой
// оттенок: решает ближайший к пикселю цвет фона, плавно, без скачка на границе. Тёмный оттенок из угла не съедает дым над светлым фоном
vec4 screenPart(vec3 c) {
  float near = 1e9;
  for (int i = 0; i < 4; i++) if (uKey[i].w > 0.0) near = min(near, dot(c - uKey[i].rgb, c - uKey[i].rgb));
  float sw = 0.0, sm = 0.0;
  vec3 sk = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    if (uKey[i].w <= 0.0) continue;
    vec3 d = c - uKey[i].rgb;
    float w = exp(-(dot(d, d) - near) * uSpread);
    float m = clamp(screenOf(c, uTurn[i]) * uKey[i].w, 0.0, 1.0);
    sw += w;
    sm += w * m;
    sk += w * m * uKey[i].rgb;
  }
  return vec4(sk, sm) / sw;
}
// Объект без фона, премультиплированный долей объекта: из пикселя вычтен фон ровно той «зелёности», что в нём есть.
// «Убрать отсвет» 0 оставляет исходный цвет
vec4 foreground(vec3 c) {
  vec4 s = screenPart(c);
  float raw = 1.0 - s.w;
  vec3 own = raw > 1e-4 ? min(max(c - s.rgb, 0.0) / raw, 1.0) : vec3(0.0);
  return vec4(mix(c, despill(own), uSpill) * raw, raw);
}
float levels(float raw) {
  return clamp((raw - uLevels.x) / (uLevels.y - uLevels.x), 0.0, 1.0);
}`

/** Всё за один проход: без правки края ничего соседнего не нужно. */
const KEY = /* glsl */ `
uniform sampler2D uInput;
uniform bool uMatte;
${KEY_GLSL}
void main() {
  vec4 p = texture(uInput, vUv);
  vec4 f = foreground(unpremul(p));
  float a = levels(f.a) * p.a;
  vec3 col = f.a > 1e-4 ? f.rgb / f.a : vec3(0.0);
  o = uMatte ? vec4(vec3(a), 1.0) : vec4(col * a, a);
}`

/** Объект без фона для края: цвет премультиплирован долей объекта до порогов, она — в альфе. */
const FORE = /* glsl */ `
uniform sampler2D uInput;
${KEY_GLSL}
void main() {
  vec4 p = texture(uInput, vUv);
  o = foreground(unpremul(p)) * p.a;
}`

/** Маска после порогов во всех каналах: её сжимают, расширяют и размывают общими проходами. */
const MATTE = /* glsl */ `
uniform sampler2D uInput;
${KEY_GLSL}
void main() {
  vec4 p = texture(uInput, vUv);
  o = vec4(levels(foreground(unpremul(p)).a) * p.a);
}`

const INVERT = /* glsl */ `
uniform sampler2D uInput;
void main() { o = vec4(1.0 - texture(uInput, vUv).a); }`

/**
 * Маска с правленым краем и цвет объекта. Где маска шире исходной доли объекта (расширение, растушёвка), своего цвета у пикселя
 * почти нет: он берётся у соседей — размытый объект, делённый на свою альфу
 */
const COMPOSE = /* glsl */ `
uniform sampler2D uFore, uNear, uMatte;
uniform bool uMatteView;
void main() {
  vec4 f = texture(uFore, vUv);
  vec4 n = texture(uNear, vUv);
  float a = texture(uMatte, vUv).a;
  vec3 own = f.a > 1e-4 ? f.rgb / f.a : vec3(0.0);
  vec3 near = n.a > 1e-4 ? n.rgb / n.a : own;
  vec3 col = mix(near, own, smoothstep(0.02, 0.3, f.a));
  o = uMatteView ? vec4(vec3(a), 1.0) : vec4(min(col, vec3(1.0)) * a, a);
}`

const KEY_COLORS = (v: FxValues) => KEY_SLOTS.map((k) => v[k] as Color)

/** Цвета фона в юниформы: цвет и 1/«зелёность» (0 — пустой слот), поворот. */
function keyUniforms(v: FxValues) {
  const key: number[] = [], turn: number[] = []
  for (const c of KEY_COLORS(v)) {
    const t = keyTurn(c), s = screenOf(c, t)
    key.push(c[0], c[1], c[2], s >= MIN_SCREEN ? 1 / s : 0)
    turn.push(...t)
  }
  // Отсвет — по главному цвету фона, если он годен, иначе по первому годному оттенку
  const main = KEY_COLORS(v).find(isKeyColor) ?? v.key
  return { uKey: key, uTurn: turn, uLevels: keyLevels({ clean: v.clean, solid: v.solid }), uSpill: v.spill, uWarm: v.warm, uSpillTurn: keyTurn(main), uSpread: keySpread(KEY_COLORS(v)) }
}

/** Просмотр маски: значение effect.data только на время просмотра (lib/effects.ts setFxPreview), в проект не пишется */
export const MATTE_VIEW = 'matte'

const percent = (key: string, label: string, def: number, group?: string) => ({ key, label, type: 'percent' as const, min: 0, max: 1, step: 0.005, digits: 0, def, ...(group ? { group, closed: true as const } : {}) })

export const chromaKey: EffectDef = {
  type: 'chromaKey',
  name: 'Хромакей',
  category: 'Видео',
  params: [
    { key: 'key', label: 'Цвет фона', type: 'color', def: [0, 177 / 255, 64 / 255, 1] },
    ...KEY_SLOTS.slice(1).map((key, i) => ({ key, label: `Оттенок ${i + 2}`, type: 'color' as const, def: [0, 0, 0, 1] as Color })),
    percent('clean', 'Чистка фона', 0.15),
    percent('solid', 'Плотность объекта', 0.25),
    percent('spill', 'Убрать отсвет', 1, 'Отсвет'),
    percent('warm', 'С волос и кожи', 1, 'Отсвет'),
    { key: 'shrink', label: 'Сжать край', type: 'number', min: -20, max: 20, step: 0.1, digits: 1, def: 0, group: 'Край', closed: true },
    { key: 'soften', label: 'Растушёвка', type: 'number', min: 0, max: 40, step: 0.1, digits: 1, def: 0, group: 'Край', closed: true },
  ],
  cutout: true,
  neutral: (v) => !KEY_COLORS(v).some(isKeyColor),
  render(ctx, input, v, data) {
    if (!KEY_COLORS(v).some(isKeyColor)) return input
    const keys = keyUniforms(v)
    const view = data === MATTE_VIEW
    const shrink = v.shrink * ctx.pxPerUnit
    // Растушёвка — ширина перехода, как у масок: σ ступени smoothstep такой ширины
    const sigma = (v.soften / Math.sqrt(20)) * ctx.pxPerUnit
    if (Math.abs(shrink) < 0.25 && sigma < 0.2) return ctx.pass(KEY, { uInput: input, uMatte: view, ...keys })
    const fore = ctx.pass(FORE, { uInput: input, ...keys })
    let matte = ctx.pass(MATTE, { uInput: input, ...keys })
    if (shrink >= 0.25) matte = ctx.pass(INVERT, { uInput: ctx.grow(ctx.pass(INVERT, { uInput: matte }), shrink) })
    else if (shrink <= -0.25) matte = ctx.grow(matte, -shrink)
    matte = ctx.blur(matte, sigma)
    // Цвет соседей нужен там, где маска выходит за долю объекта: при расширении и растушёвке
    const reach = Math.max(0, -shrink) + sigma * 3
    const near = reach >= 0.5 ? ctx.blur(fore, Math.max(1, reach / 2)) : fore
    return ctx.pass(COMPOSE, { uFore: fore, uNear: near, uMatte: matte, uMatteView: view })
  },
}
