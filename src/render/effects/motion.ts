/// Движение рисунка: общий блок эффектов с рисунком (зёрна, пиксели, символы). Сдвиг, Плывёт и Дрожание двигают сетку,
/// Мерцание заставляет каждую ячейку жить своей жизнью. Состояния нет: всё из накопленных фаз (lib/fxClock.ts) и зерна эффекта.
/// Смещение считается в JS и уходит в шейдер целой и дробной частью в ячейках: на часовом ролике float шейдера не хватило бы.
import { hash01, pcg } from './noiseGlsl'
import type { EffectParam, FxUniform, FxValues } from './types'

const group = { group: 'Движение', closed: true }

/** Поставить в конец параметров эффекта; зерно — параметр `seed` самого эффекта. */
export const MOTION_PARAMS: EffectParam[] = [
  { key: 'mX', label: 'Сдвиг X', type: 'number', min: -5000, max: 5000, step: 1, digits: 1, def: 0, ...group },
  { key: 'mY', label: 'Сдвиг Y', type: 'number', min: -5000, max: 5000, step: 1, digits: 1, def: 0, ...group },
  { key: 'mDriftX', label: 'Плывёт X', type: 'number', min: -1000, max: 1000, step: 1, digits: 1, unit: '/с', def: 0, rate: true, ...group },
  { key: 'mDriftY', label: 'Плывёт Y', type: 'number', min: -1000, max: 1000, step: 1, digits: 1, unit: '/с', def: 0, rate: true, ...group },
  { key: 'mJitter', label: 'Дрожание', type: 'number', min: 0, max: 200, step: 0.5, digits: 1, def: 0, ...group },
  { key: 'mJitterRate', label: 'Частота дрожания', type: 'number', min: 0, max: 30, step: 0.5, digits: 1, unit: '/с', def: 8, rate: true, ...group, when: (v) => v.mJitter > 0 },
  { key: 'mFlicker', label: 'Мерцание', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0, ...group },
  { key: 'mFlickerRate', label: 'Частота мерцания', type: 'number', min: 0, max: 30, step: 0.5, digits: 1, unit: '/с', def: 4, rate: true, ...group, when: (v) => v.mFlicker > 0 },
  { key: 'mSoft', label: 'Плавность', type: 'percent', min: 0, max: 1, step: 0.005, digits: 0, def: 0.5, ...group, when: (v) => v.mJitter > 0 || v.mFlicker > 0 },
]

/** Готовые варианты над числами. Параметр не назван — значение по умолчанию. Сдвиг не трогают: это место рисунка, а не его движение */
export const MOTION_PRESETS: { label: string; values: Record<string, number> }[] = [
  { label: 'Нет', values: {} },
  { label: 'Дышит', values: { mJitter: 1.5, mJitterRate: 2, mSoft: 1 } },
  { label: 'Мерцает', values: { mFlicker: 0.6, mFlickerRate: 6, mSoft: 0.3 } },
  { label: 'Дрожит', values: { mJitter: 6, mJitterRate: 12, mSoft: 0 } },
  { label: 'Плывёт', values: { mDriftY: -40 } },
]

export const MOTION_PRESET_KEYS = MOTION_PARAMS.map((p) => p.key).filter((k) => k !== 'mX' && k !== 'mY')

/** Вес следующего значения внутри шага: 0 — держится до конца шага, 100% — перетекает весь шаг, без излома на границе. */
export const motionEase = (soft: number, f: number) => {
  if (soft <= 0) return 0
  const t = Math.min(1, Math.max(0, (f - (1 - soft)) / soft))
  return t * t * (3 - 2 * t)
}

const JITTER_SALT = 0x6a177e5

/** Точка в круге радиуса 1 от номера шага: размах по любому направлению одинаковый, среднее — ноль. */
function wobble(step: number, seed: number): [number, number] {
  const [a, b] = pcg(step >>> 0, seed >>> 0, JITTER_SALT)
  const angle = hash01(a) * 2 * Math.PI
  const r = Math.sqrt(hash01(b))
  return [r * Math.cos(angle), r * Math.sin(angle)]
}

/** Дрожание сетки в единицах слоя. Запас 1e-6 у номера шага — как у смены шума: кадр ровно на шаге не остаётся в прошлом. */
export function jitterOffset(v: FxValues): [number, number] {
  if (!(v.mJitter > 0)) return [0, 0]
  const phase = v.mJitterRatePhase ?? 0
  const n = Math.floor(phase + 1e-6)
  const w = motionEase(v.mSoft, Math.max(0, phase - n))
  const seed = Math.floor(v.seed ?? 0)
  const a = wobble(n, seed)
  const b = wobble(n + 1, seed)
  return [(a[0] + (b[0] - a[0]) * w) * v.mJitter, (a[1] + (b[1] - a[1]) * w) * v.mJitter]
}

/** Смещение рисунка в единицах слоя: сдвиг, путь по скорости (фаза), дрожание. */
export function motionOffset(v: FxValues): [number, number] {
  const [jx, jy] = jitterOffset(v)
  return [v.mX + (v.mDriftXPhase ?? 0) + jx, v.mY + (v.mDriftYPhase ?? 0) + jy]
}

/** Есть ли у рисунка своё движение: эффект подмешивает в свой animated. Сдвиг без ключей неподвижен, с ключами меняет подпись сам */
export const motionAnimated = (v: FxValues) => v.mDriftX !== 0 || v.mDriftY !== 0 || (v.mJitter > 0 && v.mJitterRate > 0) || (v.mFlicker > 0 && v.mFlickerRate > 0)

/** Юниформы MOTION_GLSL. cells — смещение рисунка в ячейках сетки эффекта (у каждого эффекта своя сетка: размер, поворот). */
export function motionUniforms(v: FxValues, cells: [number, number]): Record<string, FxUniform> {
  const ix = Math.floor(cells[0])
  const iy = Math.floor(cells[1])
  const phase = v.mFlicker > 0 ? (v.mFlickerRatePhase ?? 0) : 0
  const n = Math.floor(phase)
  return {
    uMI: [ix, iy],
    uMF: [cells[0] - ix, cells[1] - iy],
    uMFlicker: v.mFlicker,
    uMFlickI: n >>> 0,
    uMFlickF: phase - n,
    uMSoft: v.mSoft,
    uMSeed: Math.floor(v.seed ?? 0) >>> 0,
  }
}

/**
 * После HASH_GLSL. Смещение в ячейках: целая часть uMI, дробная uMF. Номер ячейки складывается в целых, остаток отдельно.
 * motionCell(g, level, cell): g — положение в ячейках без движения, сетка мельче в 2^level раз (октавы шума); возвращает положение в ячейке.
 * cellFlicker(cell, salt): 0..1, у каждой ячейки своя фаза, поэтому ячейки мерцают вразнобой, а не все разом.
 */
export const MOTION_GLSL = /* glsl */ `
uniform ivec2 uMI;
uniform vec2 uMF;
uniform float uMFlicker, uMFlickF, uMSoft;
uniform uint uMFlickI, uMSeed;
ivec2 motionBase(int level) {
  return uMI * (1 << level) + ivec2(floor(uMF * float(1 << level)));
}
vec2 motionFrac(int level) {
  return fract(uMF * float(1 << level));
}
vec2 motionCell(vec2 g, int level, out ivec2 cell) {
  vec2 h = g - motionFrac(level);
  vec2 f = floor(h);
  cell = ivec2(f) - motionBase(level);
  return h - f;
}
float motionEase(float f) {
  return uMSoft > 0.0 ? smoothstep(1.0 - uMSoft, 1.0, f) : 0.0;
}
float cellFlicker(ivec2 cell, uint salt) {
  uvec3 own = pcg(uvec3(uint(cell.x), uint(cell.y), uMSeed * 747796405u + salt * 2891336453u + 1442695041u));
  float t = uMFlickF + hash01(own.x);
  float s = floor(t);
  uint n = uMFlickI + uint(s) + own.y;
  float a = hash01(pcg(uvec3(uint(cell.x), uint(cell.y), n)).x);
  float b = hash01(pcg(uvec3(uint(cell.x), uint(cell.y), n + 1u)).x);
  return mix(a, b, motionEase(t - s));
}`
