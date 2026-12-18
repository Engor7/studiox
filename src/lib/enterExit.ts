/// Появление и исчезновение поверх ключей: шкала от краёв, пространственные позы и отдельное завершение.
import { evalEase } from './ease'
import { ANIM_PRESETS, LINE_ANIM_PRESETS, MODEL_ANIM_PRESETS, TEXT_ANIM_PRESETS } from './animationPresets'
import type { Clip, Ease } from './types'
import type { TextAnimGroup } from './textAnimationPresets'
export { ANIM_PRESETS, LINE_ANIM_PRESETS, MODEL_ANIM_PRESETS, TEXT_ANIM_PRESETS } from './animationPresets'

/** drawStart, drawEnd — видимая часть линии в долях её длины: прорисовка без ключей, у других слоёв не действует.
 * squash, sway, twist, liquid — пластичность (эффект «Желе» скрытым шагом): сжатие по высоте и изгиб в долях, закрутка в градусах, волны контура.
 * Только у единиц текста: tint — доля цвета палитры (0…1); glow — свечение, split — расслоение на два цвета, jitter — рывки вбок,
 * все три в долях размера шрифта, чтобы пресет выглядел одинаково у мелкого и крупного текста; scramble — доля знаков,
 * показанных случайными (0…1); skew — наклон, градусы (плюс — вправо). rotateX/rotateY у букв — переворот с затенением. */
export interface AnimFrom {
  opacity: number; x: number; y: number; scale: number; rotate: number; blur: number
  z?: number; rotateX?: number; rotateY?: number; scaleX?: number; scaleY?: number
  drawStart?: number; drawEnd?: number
  squash?: number; sway?: number; twist?: number; liquid?: number
  tint?: number; glow?: number; split?: number; scramble?: number; jitter?: number; skew?: number
}
export interface AnimVia { at: number; pose: Partial<AnimFrom> }
export interface AnimFinish { kind: 'none' | 'overshoot' | 'spring' | 'bounce'; amount: number; count: number }
export interface TextAnim {
  unit: 'char' | 'word' | 'line'
  order: 'start' | 'end' | 'center' | 'edges' | 'random'
  overlap: number
  clip: boolean
  pattern?: 'alternate' | 'fan' | 'scatter'
  /** Палитра для tint, glow и split: «#rrggbb», 1–5 цветов. Без неё буквы остаются своего цвета. */
  colors?: string[]
  /** solid — первый цвет; units — цвета по очереди у единиц; gradient — градиент через весь текст; flow — градиент переливается. */
  colorMode?: TextColorMode
  timing?: 'speech'
  /** Длина появления слова, секунды. */
  wordDuration?: number
  /** Письмо от руки: единицы открываются вдоль росчерков пера. rhythm — живость 0…1: торможение на изгибах и паузы на отрывах;
   * trail — сколько сохнут свежие чернила (цвет и свечение у кончика пера), в размерах шрифта пути пера; wipe — стирать с начала, вслед за пером. */
  write?: { rhythm: number; trail?: number; wipe?: boolean }
}
export type TextColorMode = 'solid' | 'units' | 'gradient' | 'flow'
export const TEXT_COLOR_MODES: readonly TextColorMode[] = ['solid', 'units', 'gradient', 'flow']
export interface ClipAnim {
  preset: string
  frames: number
  ease: Ease
  from: AnimFrom
  via?: AnimVia[]
  finish?: AnimFinish
  text?: TextAnim
  origin?: { x: number; y: number }
  bend?: number
}
export interface AnimPreset {
  id: string; name: string; desc: string; group: 'basic' | 'soft' | 'accent' | 'jelly' | '3d' | 'line'
  from: Partial<AnimFrom>; ease?: Ease; via?: AnimVia[]; finish?: AnimFinish
  text?: TextAnim
  textGroup?: TextAnimGroup
  duration?: number
}
export type AnimEdge = 'enter' | 'exit'
export const canAnimate = (c: Pick<Clip, 'kind'>) => ['video', 'image', 'text', 'shape', 'line', 'group', 'model'].includes(c.kind)
export const ANIM_NEUTRAL: Required<AnimFrom> = { opacity: 1, x: 0, y: 0, z: 0, scale: 1, scaleX: 1, scaleY: 1, rotate: 0, rotateX: 0, rotateY: 0, blur: 0, drawStart: 0, drawEnd: 1, squash: 0, sway: 0, twist: 0, liquid: 0, tint: 0, glow: 0, split: 0, scramble: 0, jitter: 0, skew: 0 }
const channels = Object.keys(ANIM_NEUTRAL) as (keyof AnimFrom)[]

export const findAnimPreset = (id: string | undefined) => TEXT_ANIM_PRESETS.find(p => p.id === id) ?? LINE_ANIM_PRESETS.find(p => p.id === id) ?? MODEL_ANIM_PRESETS.find(p => p.id === id) ?? ANIM_PRESETS.find(p => p.id === id)
export const defaultAnimFrames = (preset: string, fps: number) => Math.max(1, Math.round((findAnimPreset(preset)?.duration ?? 0.4) * fps))
/** Письму нужно время по длине текста: около 0,11 с на букву, но не дольше 60% клипа. Одновременные слова и строки пишутся как самая длинная. */
export function writeFrames(c: Clip, tx: TextAnim, fps: number) {
  const size = (s: string) => Array.from(s.replace(/\s/g, '')).length
  const parts = (c.kind === 'text' ? tx.unit === 'line' ? c.text.split('\n') : tx.unit === 'word' ? c.text.split(/\s+/) : Array.from(c.text) : []).map(size).filter(Boolean)
  const all = parts.reduce((s, n) => s + n, 0), longest = Math.max(1, ...parts)
  const seconds = 0.4 + 0.11 * (longest + (all - longest) * (1 - tx.overlap)) + (tx.colors || tx.write?.trail ? 0.3 : 0)
  return Math.max(1, Math.round(Math.min(Math.max(0.6, seconds), c.duration * 0.6) * fps))
}
/** Длина при выборе пресета: обычно остаётся прежней, а при переходе к письму и обратно — своя. */
export function presetFrames(c: Clip, edge: AnimEdge, preset: string, fps: number) {
  const tx = findAnimPreset(preset)?.text, old = c[edge]
  if (old && !!old.text?.write === !!tx?.write) return old.frames
  return tx?.write ? writeFrames(c, tx, fps) : defaultAnimFrames(preset, fps)
}
/** Пресеты слоя: у линии сначала прорисовка, на исчезновении первым — стирание. */
export const layerPresets = (c: Pick<Clip, 'kind'>, edge: AnimEdge): readonly AnimPreset[] => c.kind === 'model' ? MODEL_ANIM_PRESETS : c.kind !== 'line' ? ANIM_PRESETS
  : [...(edge === 'exit' ? [...LINE_ANIM_PRESETS].reverse() : LINE_ANIM_PRESETS), ...ANIM_PRESETS]
/** Анимация меняет видимую часть линии: такая нужна только линии. */
export const drawsLine = (a: Pick<ClipAnim, 'from' | 'via'>) => [a.from, ...(a.via ?? []).map(v => v.pose)].some(p => (p.drawStart ?? 0) !== 0 || (p.drawEnd ?? 1) !== 1)

/** Та же граница, что в библиотеке: смешанное выделение не переносит плоские пресеты на модели и наоборот. */
export const supportsAnimation = (c: Pick<Clip, 'kind'>, a: ClipAnim) => canAnimate(c)
  && (c.kind === 'model') === MODEL_ANIM_PRESETS.some(p => p.id === a.preset)
  && (!a.text || c.kind === 'text') && (!drawsLine(a) || c.kind === 'line')

export function makeAnim(preset: string, frames = 12): ClipAnim {
  const p = findAnimPreset(preset) ?? ANIM_PRESETS[0]
  return { preset: p.id, frames: Math.max(1, Math.round(frames)), ease: { ...(p.ease ?? { kind: 'fn', fn: 'outCubic' }) }, from: { ...ANIM_NEUTRAL, ...p.from },
    ...(p.via ? { via: p.via.map(v => ({ at: v.at, pose: { ...v.pose } })) } : {}), ...(p.finish ? { finish: { ...p.finish } } : {}), ...(p.text ? { text: { ...p.text, ...(p.text.colors ? { colors: [...p.text.colors] } : {}), ...(p.text.write ? { write: { ...p.text.write } } : {}) } } : {}) }
}

export const FINISH_DEFAULTS: Record<AnimFinish['kind'], AnimFinish> = {
  none: { kind: 'none', amount: 0, count: 1 }, overshoot: { kind: 'overshoot', amount: 0.12, count: 1 },
  spring: { kind: 'spring', amount: 0.18, count: 2 }, bounce: { kind: 'bounce', amount: 0.22, count: 3 },
}

/** Старые Back/Elastic/Bounce остаются точными, пока пользователь явно не правит плавность или характер. */
export function finishOf(a: ClipAnim): AnimFinish {
  if (a.finish) return a.finish
  if (a.ease.kind !== 'fn') return FINISH_DEFAULTS.none
  const kind = a.ease.fn.endsWith('Back') ? 'overshoot' : a.ease.fn.endsWith('Elastic') ? 'spring' : a.ease.fn.endsWith('Bounce') ? 'bounce' : 'none'
  return kind === 'overshoot' ? { ...FINISH_DEFAULTS.overshoot, amount: 0.1 } : FINISH_DEFAULTS[kind]
}

export function approachEase(a: ClipAnim): Ease {
  if (!a.finish && a.ease.kind === 'fn' && /Back|Elastic|Bounce/.test(a.ease.fn)) return { kind: 'fn', fn: a.ease.fn.replace(/Back|Elastic|Bounce/, 'Cubic') as Extract<Ease, { kind: 'fn' }>['fn'] }
  return a.ease
}

const smooth = (x: number) => x * x * (3 - 2 * x)

/** Сила перелёта — превышение цели; отскок остаётся с одной стороны, пружина пересекает её. */
export function animProgress(a: ClipAnim, p: number): number {
  if (p <= 0) return 0
  if (p >= 1) return 1
  const f = a.finish
  if (!f || f.kind === 'none' || f.amount <= 0) return evalEase(a.ease, p)
  const amount = Math.max(0, Math.min(1, f.amount)), count = Math.max(1, Math.min(5, Math.round(f.count)))
  const peak = f.kind === 'overshoot' ? 0.68 : f.kind === 'spring' ? 0.42 : 0.48
  if (p <= peak) return Math.min(1, Math.max(0, evalEase(a.ease, p / peak))) * (f.kind === 'bounce' ? 1 : 1 + amount)
  const t = (p - peak) / (1 - peak)
  if (f.kind === 'overshoot') return 1 + amount * (1 - smooth(t))
  if (f.kind === 'spring') return 1 + amount * (1 - smooth(t)) * Math.cos(Math.PI * 2 * count * t)
  const ratio = 0.55, total = (1 - ratio ** count) / (1 - ratio)
  let start = 0
  for (let i = 0; i < count; i++) {
    const span = ratio ** i / total
    if (t <= start + span || i === count - 1) {
      const u = Math.min(1, Math.max(0, (t - start) / span))
      return 1 - amount * 0.45 ** i * 4 * u * (1 - u)
    }
    start += span
  }
  return 1
}

/** Путь задан в долях прогресса, поэтому длительность и fps не переписывают его геометрию. */
export function animPose(a: ClipAnim, progress: number): Required<AnimFrom> {
  const from = { ...ANIM_NEUTRAL, ...a.from }, out = { ...ANIM_NEUTRAL }
  if (!a.via?.length) {
    const q = 1 - progress
    for (const key of channels) out[key] += (from[key] - ANIM_NEUTRAL[key]) * q
    return out
  }
  const points = [{ at: 0, pose: from }, ...a.via.map(v => ({ at: v.at, pose: Object.fromEntries(channels.map(k => [k, v.pose[k] ?? ANIM_NEUTRAL[k] + (from[k] - ANIM_NEUTRAL[k]) * (1 - v.at)])) as Required<AnimFrom> })), { at: 1, pose: ANIM_NEUTRAL }]
  const tangent = (i: number, key: keyof AnimFrom) => { const lo = Math.max(0, i - 1), hi = Math.min(points.length - 1, i + 1); return (points[hi].pose[key] - points[lo].pose[key]) / (points[hi].at - points[lo].at) }
  const index = Math.max(0, points.findIndex(v => v.at >= progress) - 1)
  const lo = progress >= 1 ? points.length - 2 : index, hi = lo + 1, span = points[hi].at - points[lo].at
  const u = (progress - points[lo].at) / span
  for (const key of channels) {
    if (progress < 0) out[key] = from[key] + progress * tangent(0, key)
    else if (progress > 1) out[key] = ANIM_NEUTRAL[key] + (progress - 1) * tangent(points.length - 1, key)
    else out[key] = (2*u**3-3*u*u+1)*points[lo].pose[key] + (u**3-2*u*u+u)*span*tangent(lo,key) + (-2*u**3+3*u*u)*points[hi].pose[key] + (u**3-u*u)*span*tangent(hi,key)
  }
  return out
}

/** Подобие переносит весь путь пресета, включая via; дуга имеет заданную высоту на середине.
 * Все величины здесь в пикселях: иначе поворот в непропорциональном кадре искажает путь. */
export function animPath(a: ClipAnim, progress: number, delta: { x: number; y: number }, size: { width: number; height: number }, pose = animPose(a, progress)) {
  const x = a.from.x * size.width, y = a.from.y * size.height, length2 = x * x + y * y
  let px = delta.x * (1 - progress), py = delta.y * (1 - progress)
  if (length2 > 1e-12) {
    const re = (delta.x * x + delta.y * y) / length2, im = (delta.y * x - delta.x * y) / length2
    const vx = pose.x * size.width, vy = pose.y * size.height
    px = re * vx - im * vy; py = im * vx + re * vy
  }
  // За концами продолжаем касательную, как animPose: завершение сохраняет свой характер.
  const arc = (progress < 0 ? 4 * progress : progress > 1 ? 4 * (1 - progress) : 4 * progress * (1 - progress)) * (a.bend ?? 0)
  return { x: px - delta.y * arc, y: py + delta.x * arc }
}

/** Даже при обрезке до одного кадра окна не перекрываются. Исходные длины остаются в запасе. */
export function animFrames(c: Clip, fps: number): [number, number] {
  if (!canAnimate(c)) return [0, 0]
  const n = Math.max(0, Math.round(c.duration * fps) - 1), a = c.enter?.frames ?? 0, b = c.exit?.frames ?? 0
  if (a + b <= n) return [a, b]
  const x = Math.round(n * a / (a + b))
  return [x, n - x]
}

export function animAt(c: Clip, t: number, fps: number, path?: (a: ClipAnim, progress: number, pose: Required<AnimFrom>) => Partial<Pick<AnimFrom, 'x' | 'y' | 'z'>>) {
  const out = { ...ANIM_NEUTRAL }, lengths = animFrames(c, fps), f0 = (t - c.start) * fps
  // renderTime добавляет 1 мкс за границу кадра; настоящие доли выдержки не округляем.
  const f = Math.abs(f0 - Math.round(f0)) <= fps * 1.1e-6 ? Math.round(f0) : f0
  const last = Math.max(0, Math.round(c.duration * fps) - 1)
  for (const [i, edge] of (['enter', 'exit'] as const).entries()) {
    const a = c[edge], n = lengths[i]
    if (!a || n <= 0 || (c.kind === 'text' && a.text)) continue
    const p = Math.min(1, Math.max(0, (edge === 'enter' ? f : last - f) / n))
    if (p >= 1) continue
    const progress = animProgress(a, p), v = animPose(a, progress)
    if (a.origin && path) Object.assign(v, path(a, progress, v))
    if (a.finish && a.finish.kind !== 'none' && a.finish.amount > 0) {
      // Характер движения не должен повторно гасить слой или возвращать размытие при каждом отскоке.
      const visual = animPose(a, evalEase(a.ease, p))
      v.opacity = visual.opacity
      v.blur = visual.blur
    }
    // Прорисовка складывается вложением: окно исчезновения берётся внутри окна появления
    const s = out.drawStart, e = out.drawEnd
    out.drawStart = s + (e - s) * Math.min(1, Math.max(0, v.drawStart))
    out.drawEnd = s + (e - s) * Math.min(1, Math.max(0, v.drawEnd))
    out.opacity *= Math.min(1, Math.max(0, v.opacity))
    out.scale *= Math.max(0.001, v.scale)
    out.scaleX *= Math.max(0.001, v.scaleX)
    out.scaleY *= Math.max(0.001, v.scaleY)
    for (const k of ['x', 'y', 'z', 'rotate', 'rotateX', 'rotateY', 'squash', 'sway', 'twist'] as const) out[k] += v[k]
    out.blur += Math.max(0, v.blur)
    out.liquid += Math.max(0, v.liquid)
  }
  return out
}
