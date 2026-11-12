/// «Пиксели»: мозаика от лёгкой до грубой и пиксельный декор. Маленькая фигура при крупном пикселе распадается на квадратики,
/// которые мерцают цветом и прозрачностью вразнобой, разлетаются, могут быть с зазором и скруглением.
/// Сетка от центра слоя в его единицах: при росте размера пиксели расходятся из центра, при 4K всё то же, только чётче.
/// Три шага: честное среднее по ячейкам (пирамида и площадь), цвет каждой ячейки, рисование по таблице.
import { MOTION_GLSL, MOTION_PARAMS, motionAnimated, motionOffset, motionUniforms } from './motion'
import { HASH_GLSL } from './noiseGlsl'
import { REVEAL_GLSL, revealOn, revealUniforms } from './reveal'
import type { EffectDef, EffectParam, FxImage, FxValues } from './types'
import { VIGNETTE_GLSL, VIGNETTE_PARAMS, vignetteOn, vignetteUniforms } from './vignette'

/** Среднее по ячейке из уровня пирамиды: доля каждого тексела — его площадь внутри ячейки. Премультиплированный цвет и покрытие вместе. */
const AVERAGE = /* glsl */ `
uniform sampler2D uLevel;
uniform vec2 uOrigin;
uniform float uStep;
void main() {
  vec2 a = uOrigin + floor(gl_FragCoord.xy) * uStep;
  vec2 b = a + uStep;
  ivec2 n = textureSize(uLevel, 0);
  ivec2 i0 = max(ivec2(floor(a)), ivec2(0));
  ivec2 i1 = min(ivec2(ceil(b)), n);
  vec4 sum = vec4(0.0);
  for (int y = i0.y; y < i1.y; y++) {
    float wy = min(b.y, float(y + 1)) - max(a.y, float(y));
    for (int x = i0.x; x < i1.x; x++) {
      float wx = min(b.x, float(x + 1)) - max(a.x, float(x));
      sum += texelFetch(uLevel, ivec2(x, y), 0) * (wx * wy);
    }
  }
  o = sum / (uStep * uStep);
}`

/** Цвет ячейки: порог, сплошные, цвет, разброс, мерцание. Результат премультиплирован. */
const CELLS = /* glsl */ `
${HASH_GLSL}
uniform sampler2D uAvg;
uniform ivec2 uLi0;
uniform float uThreshold, uFit, uDropout, uHueVar, uLumVar, uAlphaVar, uFkAlpha, uFkLum, uFkHue;
uniform bool uSolid;
uniform int uColor;
uniform vec3 uC1, uC2;
${MOTION_GLSL}
// Поворот оттенка — вращение вокруг оси серого: без atan, серое остаётся серым
vec3 hueTurn(vec3 c, float a) {
  vec3 k = vec3(0.5773503);
  float cs = cos(a);
  return c * cs + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - cs);
}
void main() {
  ivec2 t = ivec2(gl_FragCoord.xy);
  vec4 m = texelFetch(uAvg, t, 0);
  ivec2 cell = uLi0 + t - uMI;
  float a = m.a;
  // Порог от того, сколько слоя вообще может войти в ячейку: маленькая фигура не пропадает при любом сдвиге сетки
  if (a <= 1e-4 || a < uThreshold * uFit) { o = vec4(0.0); return; }
  uvec3 h = pcg(uvec3(uint(cell.x), uint(cell.y), uMSeed * 2654435761u + 40503u));
  uvec3 h2 = pcg(h + uvec3(1013904223u));
  if (hash01(h.x) < uDropout) { o = vec4(0.0); return; }
  // Среднее премультиплировано: деление на покрытие даёт истинный цвет, край не темнеет
  vec3 c = m.rgb / a;
  float alpha = uSolid ? 1.0 : min(1.0, a / uFit);
  // Мерцание: у ячейки своя фаза; f — насколько она сейчас «гаснет», с учётом силы
  float fl = uMFlicker > 0.0 ? cellFlicker(cell, 0u) : 0.5;
  float f = fl * uMFlicker;
  if (uColor == 1) c = uC1;
  if (uColor == 2) {
    float l = clamp(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
    c = mix(mix(uC2, uC1, l), mix(uC1, uC2, l), f * uFkHue);
  } else {
    c = hueTurn(c, ((hash01(h.y) - 0.5) * uHueVar + f * uFkHue) * 6.2831853);
  }
  float lum = (1.0 + (hash01(h.z) - 0.5) * 2.0 * uLumVar) * (1.0 + (fl - 0.5) * 2.0 * uFkLum * uMFlicker);
  c = clamp(c * max(lum, 0.0), 0.0, 1.0);
  alpha *= (1.0 - hash01(h2.x) * uAlphaVar) * (1.0 - f * uFkAlpha);
  o = vec4(c * alpha, alpha);
}`

/** Переход «Пикселей»: ячейка уровня k — четверть ячейки уровня k−1, дробление идёт деревом, без наложений. */
const REVEAL_DRAW = /* glsl */ `
uniform int uLevels;
uniform sampler2D uLvl1, uLvl2, uLvl3;
${REVEAL_GLSL}
float cellOrder(ivec2 j, int k) {
  vec2 center = (vec2(j) + 0.5) / float(1 << k) - 0.5 + uMF;
  return revealOrder((uBox * 0.5 + center * uSize) / uBox, rvHash(j - uMI * (1 << k), uint(31 + k)));
}
// 0 — сам эффект, 1…uLevels — честная мозаика всё мельче, uLevels + 1 — картинка
int takeStage(vec2 g, out ivec2 j) {
  float n = float(uLevels + 2);
  for (int k = 0; k <= 3; k++) {
    if (k > uLevels) break;
    j = ivec2(floor(g * float(1 << k)));
    if (revealLocal(uRvOut, cellOrder(j, k)) * n < float(k + 1)) return k;
  }
  return uLevels + 1;
}
// Все четыре ячейки сглаженной мозаики уже появились: рисуется прежняя мозаика, а не квадраты
bool grown(ivec2 l) {
  return revealLocal(uRvIn, cellOrder(l, 0)) >= 1.0 && revealLocal(uRvIn, cellOrder(l + ivec2(1, 0), 0)) >= 1.0
    && revealLocal(uRvIn, cellOrder(l + ivec2(0, 1), 0)) >= 1.0 && revealLocal(uRvIn, cellOrder(l + ivec2(1, 1), 0)) >= 1.0;
}
vec4 fetchIn(sampler2D s, ivec2 t) {
  return all(greaterThanEqual(t, ivec2(0))) && all(lessThan(t, textureSize(s, 0))) ? texelFetch(s, t, 0) : vec4(0.0);
}
vec4 levelAt(int k, ivec2 j) {
  ivec2 t = j - uLi0 * (1 << k);
  if (k == 1) return fetchIn(uLvl1, t);
  if (k == 2) return fetchIn(uLvl2, t);
  return fetchIn(uLvl3, t);
}
`

/**
 * Рисование по таблице ячеек. Обычная мозаика — чтение со сглаживанием на пиксель цели: без швов и без шагов при медленном дрейфе.
 * Переход дописывается в текст шейдера, только пока он идёт: без него работает прежний шейдер, кадр тот же до байта.
 */
const DRAW = (rv: boolean) => /* glsl */ `
${HASH_GLSL}
uniform sampler2D uInput, uCells;
uniform vec4 uRect;
uniform vec2 uBox;
uniform ivec2 uLi0;
uniform float uPx, uSize, uMix, uGap, uRound, uScatter, uSizeVar;
uniform bool uShapes, uVignette;
${VIGNETTE_GLSL}
${MOTION_GLSL}
vec4 cellAt(ivec2 local) {
  ivec2 t = local - uLi0;
  ivec2 n = textureSize(uCells, 0);
  return all(greaterThanEqual(t, ivec2(0))) && all(lessThan(t, n)) ? texelFetch(uCells, t, 0) : vec4(0.0);
}
${rv ? REVEAL_DRAW : ''}
float roundBox(vec2 q, float side, float r) {
  vec2 d = abs(q) - vec2(side - r);
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
}
void main() {
  vec4 c = texture(uInput, vUv);
  vec2 p = (vUv - uRect.xy) * vec2(textureSize(uInput, 0)) / uPx;
  // Ячейки от центра слоя: центр ячейки 0 — на центре слоя, а не на её углу
  vec2 g = (p - uBox * 0.5) / uSize + 0.5 - uMF;
  float w = 1.0 / (uSize * uPx);
  vec4 r = vec4(0.0);
  ${rv ? `ivec2 fine;
  int stage = uRvOut > 0.0 ? takeStage(g, fine) : 0;
  bool grow = uRvIn < 1.0;
  if (stage > uLevels) r = c;
  else if (stage > 0) r = levelAt(stage, fine);
  else if (!uShapes && (!grow || grown(ivec2(floor(g - 0.5))))) {` : 'if (!uShapes) {'}
    vec2 h = g - 0.5;
    vec2 i0 = floor(h);
    vec2 t = clamp((h - i0 - 0.5) / w + 0.5, 0.0, 1.0);
    ivec2 l = ivec2(i0);
    r = mix(mix(cellAt(l), cellAt(l + ivec2(1, 0)), t.x), mix(cellAt(l + ivec2(0, 1)), cellAt(l + ivec2(1, 1)), t.x), t.y);
  } else {
    ivec2 own = ivec2(floor(g));
    int R = uScatter + w > 1.0 ? 2 : 1;
    // Сверху вниз по номеру ячейки, один порядок для всех пикселей. Покрытие складывается до полного:
    // у соседних фигур без зазора край ровно делится между ними, у наложенных верхняя закрывает нижнюю
    for (int dy = 2; dy >= -2; dy--) {
      if (abs(dy) > R) continue;
      for (int dx = 2; dx >= -2; dx--) {
        if (abs(dx) > R) continue;
        ivec2 l = own + ivec2(dx, dy);
        vec4 cv = cellAt(l);
        if (cv.a <= 0.0) continue;
        ${rv ? '// Снятая соседняя ячейка уже раздроблена и сюда не дотягивается\n        if (uRvOut > 0.0 && revealLocal(uRvOut, cellOrder(l, 0)) * float(uLevels + 2) >= 1.0) continue;' : ''}
        ivec2 cell = l - uMI;
        uvec3 h = pcg(uvec3(uint(cell.x), uint(cell.y), uMSeed * 2246822519u + 3266489917u));
        float ang = hash01(h.x) * 6.2831853;
        vec2 shift = uScatter * sqrt(hash01(h.y)) * vec2(cos(ang), sin(ang));
        float side = 0.5 * (1.0 - uGap) * (1.0 - uSizeVar * hash01(h.z));
        ${rv ? `// Появление: квадрат растёт из своего центра
        if (grow) {
          side *= smoothstep(0.0, 1.0, revealLocal(uRvIn, cellOrder(l, 0)));
          if (side <= 0.0) continue;
        }` : ''}
        vec2 q = g - vec2(l) - 0.5 - shift;
        float d = roundBox(q, side, uRound * side);
        // Сглаживание по расстоянию верно для фигуры крупнее пикселя. Мельче — ограничено точной площадью квадрата в пикселе,
        // у скруглённого ещё и долей его площади: иначе в мелком превью квадратик с зазором заливал бы весь пиксель
        vec2 ov = max(min(q + w * 0.5, vec2(side)) - max(q - w * 0.5, vec2(-side)), 0.0) / w;
        float rr = uRound * side;
        float area = 1.0 - 0.2146018 * rr * rr / max(side * side, 1e-12);
        float cov = min(clamp(0.5 - d / w, 0.0, 1.0), ov.x * ov.y * mix(1.0, area, clamp(w / (2.0 * side), 0.0, 1.0))) * cv.a;
        if (cov <= 0.0) continue;
        float k = min(cov, 1.0 - r.a) / cv.a;
        r += cv * k;
        if (r.a >= 1.0) break;
      }
      if (r.a >= 1.0) break;
    }
  }
  float k = uMix;
  if (uVignette) k *= vignette(vUv);
  ${rv ? `o = stage > uLevels ? c : mix(c, r, k);
  if (grow) {
    // Пока ячейка не появилась, не видно и картинки под неполной силой. Под корректирующим слоем там кадр как был, а не дыра
    float own = smoothstep(0.0, 1.0, revealLocal(uRvIn, cellOrder(ivec2(floor(g)), 0)));
    o = uRvKeep ? (own <= 0.0 ? c : mix(c, o, own)) : o - c * (1.0 - k) * (1.0 - own);
  }` : 'o = mix(c, r, k);'}
}`

const spread = { group: 'Разброс', closed: true }
const flicker = { group: 'Как мерцает', closed: true, when: (v: FxValues) => v.mFlicker > 0 }

const PARAMS: EffectParam[] = [
  { key: 'size', label: 'Размер', type: 'number', min: 1, max: 1000, step: 1, digits: 1, def: 40 },
  { key: 'mix', label: 'Сила', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1 },
  { key: 'gap', label: 'Зазор', type: 'percent', min: 0, max: 0.9, step: 0.005, digits: 0, def: 0 },
  { key: 'round', label: 'Скругление', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0 },
  { key: 'threshold', label: 'Порог', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.3 },
  { key: 'solid', label: 'Сплошные', type: 'toggle', min: 0, max: 1, def: 1 },
  { key: 'color', label: 'Цвет', type: 'select', min: 0, max: 2, def: 0, options: [{ value: 0, label: 'Как на слое' }, { value: 1, label: 'Один цвет' }, { value: 2, label: 'Два цвета' }] },
  { key: 'c1', label: 'Цвет 1', type: 'color', def: [1, 1, 1, 1], when: (v) => v.color >= 0.5 },
  { key: 'c2', label: 'Цвет 2', type: 'color', def: [0, 0, 0, 1], when: (v) => v.color >= 1.5 },
  { key: 'dropout', label: 'Пропуски', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...spread },
  { key: 'scatter', label: 'Разлёт', type: 'percent', min: 0, max: 2, step: 0.005, digits: 0, def: 0, ...spread },
  { key: 'sizeVar', label: 'Разный размер', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...spread },
  { key: 'hueVar', label: 'Разный оттенок', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...spread },
  { key: 'lumVar', label: 'Разная яркость', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...spread },
  { key: 'alphaVar', label: 'Разная прозрачность', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...spread },
  { key: 'seed', label: 'Зерно', type: 'number', min: 0, max: 9999, step: 1, digits: 0, def: 1 },
  ...VIGNETTE_PARAMS,
  ...MOTION_PARAMS,
  { key: 'fkAlpha', label: 'Мерцает прозрачность', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 1, ...flicker },
  { key: 'fkLum', label: 'Мерцает яркость', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.3, ...flicker },
  { key: 'fkHue', label: 'Мерцает оттенок', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...flicker },
]

const PRESETS: EffectDef['presets'] = [
  { label: 'Мозаика', values: {} },
  { label: 'Подложка', values: { size: 24, gap: 0.06, mFlicker: 0.15, mFlickerRate: 2, mSoft: 1 } },
  { label: 'Декор', values: { size: 14, gap: 0.12, round: 0.15, scatter: 0.4, dropout: 0.25, mFlicker: 0.8, mFlickerRate: 5 } },
  { label: 'Экран', values: { size: 8, gap: 0.25, round: 1 } },
]

/** Сторона таблицы ячеек не больше этой: мельче пикселя цели ячейки не бывают, сторона цели — не больше 8192. */
const MAX_CELLS = 8192

export const pixels: EffectDef = {
  type: 'pixels',
  name: 'Пиксели',
  category: 'Стилизация',
  canvas: { vignette: true },
  params: PARAMS,
  presets: PRESETS,
  // Пиксель шире фигуры и разлетевшийся пиксель рисуются за краем слоя. Сдвиг и дрожание не в запасе: двигается сетка, а не картинка
  pad: (v) => (v.mix > 0 ? v.size * (1 + v.scatter) : 0),
  animated: (v) => v.mix > 0 && motionAnimated(v),
  ownReveal: (v) => v.mix > 0,
  render(ctx, input, v) {
    if (v.mix <= 0) return input
    const px = ctx.pxPerUnit
    const W = input.width
    const H = input.height
    const [rx, ry, rw, rh] = ctx.rect
    const box = [(rw * W) / px, (rh * H) / px]
    // Ячейка не мельче пикселя цели: мельче рисунок всё равно не виден, а таблица росла бы без меры
    const size = Math.max(v.size, 1 / px)
    const cellPx = size * px
    const [ox, oy] = motionOffset(v)
    const cells: [number, number] = [ox / size, oy / size]
    const F = [cells[0] - Math.floor(cells[0]), cells[1] - Math.floor(cells[1])]
    // Номер ячейки у левого верхнего угла цели в сетке без целой части смещения; таблица идёт от него
    const li0 = [Math.floor((-(rx * W) / px - box[0] / 2) / size + 0.5 - F[0]), Math.floor((-(ry * H) / px - box[1] / 2) / size + 0.5 - F[1])]
    const cols = Math.min(MAX_CELLS, Math.ceil(W / cellPx) + 2)
    const rows = Math.min(MAX_CELLS, Math.ceil(H / cellPx) + 2)
    // Уровень пирамиды, где в ячейке от 4 до 8 текселов: дальше среднее по площади точное и недорогое
    const level = ctx.boxDown(input, Math.ceil((W * 4) / cellPx), Math.ceil((H * 4) / cellPx))
    let n = 0
    while (Math.ceil(W / 2 ** n) !== level.width || Math.ceil(H / 2 ** n) !== level.height) n++
    const k = 2 ** -n
    const avg = ctx.passTo(AVERAGE, { uLevel: level, uOrigin: [(rx * W + (box[0] / 2 + (li0[0] - 0.5 + F[0]) * size) * px) * k, (ry * H + (box[1] / 2 + (li0[1] - 0.5 + F[1]) * size) * px) * k], uStep: cellPx * k }, cols, rows)
    // Снятие дробит ячейки до трёх раз: честное среднее каждого уровня от того же начала сетки, пока ячейка не мельче пикселя
    const levels: FxImage[] = []
    if (revealOn(v) && v.rvOut > 0) {
      for (let d = 1; d <= 3; d++) {
        const f = 2 ** d
        if (cellPx / f < 1 || cols * f > MAX_CELLS || rows * f > MAX_CELLS) break
        const fine = ctx.boxDown(input, Math.ceil((W * 4 * f) / cellPx), Math.ceil((H * 4 * f) / cellPx))
        let m = 0
        while (Math.ceil(W / 2 ** m) !== fine.width || Math.ceil(H / 2 ** m) !== fine.height) m++
        const kf = 2 ** -m
        levels.push(ctx.passTo(AVERAGE, { uLevel: fine, uOrigin: [(rx * W + (box[0] / 2 + (li0[0] - 0.5 + F[0]) * size) * px) * kf, (ry * H + (box[1] / 2 + (li0[1] - 0.5 + F[1]) * size) * px) * kf], uStep: (cellPx / f) * kf }, cols * f, rows * f))
      }
    }
    const motion = motionUniforms(v, cells)
    // Сколько слоя может войти в ячейку по каждой оси: слой шириной w перекрывает какую-то ячейку хотя бы на min(size, w/2)
    const fit = Math.min(1, box[0] / (2 * size)) * Math.min(1, box[1] / (2 * size))
    const table = ctx.passTo(CELLS, {
      uAvg: avg,
      uLi0: li0,
      uThreshold: v.threshold,
      uFit: Math.max(fit, 1e-6),
      uSolid: v.solid >= 0.5,
      uColor: Math.round(v.color),
      uC1: [v.c1[0], v.c1[1], v.c1[2]],
      uC2: [v.c2[0], v.c2[1], v.c2[2]],
      uDropout: v.dropout,
      uHueVar: v.hueVar,
      uLumVar: v.lumVar,
      uAlphaVar: v.alphaVar,
      uFkAlpha: v.fkAlpha,
      uFkLum: v.fkLum,
      uFkHue: v.fkHue,
      ...motion,
    }, cols, rows)
    return ctx.pass(DRAW(revealOn(v)), {
      uInput: input,
      uCells: table,
      uRect: ctx.rect,
      uBox: box,
      uLi0: li0,
      uPx: px,
      uSize: size,
      uMix: v.mix,
      uGap: v.gap,
      uRound: v.round,
      uScatter: v.scatter,
      uSizeVar: v.sizeVar,
      uShapes: v.gap > 0 || v.round > 0 || v.scatter > 0 || v.sizeVar > 0,
      uVignette: vignetteOn(v),
      ...vignetteUniforms(ctx, vignetteOn(v) ? v : Object.assign({}, v, { vShape: 0 }), input),
      ...motion,
      ...(revealOn(v) ? { uLevels: levels.length, uLvl1: levels[0] ?? table, uLvl2: levels[1] ?? table, uLvl3: levels[2] ?? table, ...revealUniforms(ctx, v, input) } : {}),
    })
  },
}
