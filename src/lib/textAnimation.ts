/// Порядок и время текстовых единиц не зависят от истории воспроизведения.
import { animFrames, animPath, animPose, animProgress, type ClipAnim, type TextAnim } from './enterExit'
import { evalEase } from './ease'
import type { Clip } from './types'

export interface TextAnimationState { animation: ClipAnim; progress: number; wordProgress?: number[]; tail?: { animation: ClipAnim; progress: number } }
// Только временные копии Stage: WeakMap не удерживает слои и не попадает в документ/экспорт.
export const textAnimationPreviews = new WeakMap<Clip, TextAnimationState>()

export function textAnimationAt(c: Clip, time: number, fps: number): TextAnimationState | null {
  if (c.kind !== 'text') return null
  const preview = textAnimationPreviews.get(c)
  if (preview) return preview
  const lengths = animFrames(c, fps), f0 = (time - c.start) * fps
  const f = Math.abs(f0 - Math.round(f0)) <= fps * 1.1e-6 ? Math.round(f0) : f0
  const last = Math.max(0, Math.round(c.duration * fps) - 1)
  for (const [i, edge] of (['enter', 'exit'] as const).entries()) {
    const a = c[edge], n = lengths[i]
    if (edge === 'enter' && a?.text?.unit === 'word' && a.text.timing === 'speech' && c.words?.length) {
      const wordProgress = c.words.map(w => a.ease.kind === 'hold' ? Number(time - c.start >= w.t0 - 1e-6) : Math.min(1, Math.max(0, (time - c.start - w.t0) / Math.max(1e-6, Math.min(a.text!.wordDuration ?? 0.15, w.t1 - w.t0)))))
      if (wordProgress.some(p => p < 1)) {
        const end = c.exit, out = lengths[1]
        const progress = out > 0 ? Math.min(1, Math.max(0, (last - f) / out)) : 1
        return { animation: a, progress: 0, wordProgress, ...(end?.text && progress < 1 ? { tail: { animation: end, progress } } : {}) }
      }
      continue
    }
    if (!a?.text || n <= 0) continue
    const progress = Math.min(1, Math.max(0, (edge === 'enter' ? f : last - f) / n))
    if (progress < 1) return { animation: a, progress }
  }
  return null
}

export function textHash(s: string) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  h ^= h >>> 16
  h = Math.imul(h, 0x7feb352d)
  h ^= h >>> 15
  return h >>> 0
}

/** rank[index] — место единицы в очереди; при равном расстоянии от центра сначала левая. */
export function textRanks(count: number, order: NonNullable<ClipAnim['text']>['order'], id: string) {
  const indices = Array.from({ length: count }, (_, i) => i)
  if (order === 'end') indices.reverse()
  if (order === 'center') indices.sort((a, b) => Math.abs(a - (count - 1) / 2) - Math.abs(b - (count - 1) / 2) || a - b)
  if (order === 'edges') indices.sort((a, b) => Math.abs(b - (count - 1) / 2) - Math.abs(a - (count - 1) / 2) || a - b)
  if (order === 'random') indices.sort((a, b) => textHash(`${id}:${a}`) - textHash(`${id}:${b}`) || a - b)
  const ranks = new Array<number>(count)
  indices.forEach((index, rank) => { ranks[index] = rank })
  return ranks
}

export function textUnitProgress(progress: number, rank: number, count: number, overlap: number) {
  const step = 1 - Math.min(1, Math.max(0, overlap))
  return Math.min(1, Math.max(0, progress * (1 + Math.max(0, count - 1) * step) - rank * step))
}

export function textUnitPose(a: ClipAnim, p: number, index = 0, count = 1, id = '', path?: { delta: { x: number; y: number }; width: number; height: number }) {
  const pattern = a.text?.pattern
  if (pattern) {
    const n = count > 1 ? 2 * index / (count - 1) - 1 : 0
    const noise = (axis: string) => (textHash(`${id}:${index}:${axis}`) / 0xffffffff * 2 - 1)
    const sign = index % 2 ? -1 : 1
    const x = pattern === 'scatter' ? noise('x') : pattern === 'fan' ? n : sign
    const y = pattern === 'scatter' ? noise('y') : pattern === 'fan' ? 0.4 + 0.6 * Math.abs(n) : sign
    const r = pattern === 'scatter' ? noise('rotate') : pattern === 'fan' ? n : sign
    // Наклон и перевороты букв следуют знаку поворота: у чередования соседи наклоняются и переворачиваются навстречу.
    const pose = (v: Partial<ClipAnim['from']>) => ({ ...v, ...(!a.origin && v.x !== undefined ? { x: v.x * x } : {}), ...(!a.origin && v.y !== undefined ? { y: v.y * y } : {}),
      ...Object.fromEntries((['rotate', 'skew', 'rotateX', 'rotateY'] as const).flatMap(k => v[k] !== undefined ? [[k, v[k]! * r]] : [])) })
    a = { ...a, from: { ...a.from, ...pose(a.from) }, via: a.via?.map(v => ({ ...v, pose: pose(v.pose) })) }
  }
  const progress = animProgress(a, p), v = animPose(a, progress)
  if (a.origin && path) {
    const offset = animPath(a, progress, path.delta, path, v)
    v.x = offset.x / path.width; v.y = offset.y / path.height
  }
  if (a.finish && a.finish.kind !== 'none' && a.finish.amount > 0) {
    // Пружина и отскок — характер движения: цвет, свечение и перебор знаков не вспыхивают на каждом колебании.
    const visual = animPose(a, evalEase(a.ease, p))
    for (const k of ['opacity', 'blur', 'tint', 'glow', 'split', 'scramble', 'jitter'] as const) v[k] = visual[k]
  }
  v.opacity = Math.min(1, Math.max(0, v.opacity))
  v.tint = Math.min(1, Math.max(0, v.tint))
  v.scramble = Math.min(1, Math.max(0, v.scramble))
  for (const k of ['blur', 'glow', 'split'] as const) v[k] = Math.max(0, v[k])
  v.scale = Math.max(0.001, v.scale)
  return v
}

export type Rgb = [number, number, number]
/** Расслоение без своей палитры — привычная пара красный/бирюзовый. */
export const SPLIT_COLORS = ['#ff2d55', '#22e4ff']
export const hexRgb = (hex: string): Rgb => { const n = parseInt(hex.slice(1, 7), 16) || 0; return [(n >> 16) & 255, (n >> 8) & 255, n & 255] }
export const mixRgb = (a: Rgb, b: Rgb, k: number): Rgb => [0, 1, 2].map(i => a[i] + (b[i] - a[i]) * k) as Rgb

/** Цвет палитры в точке текста: frac — положение 0…1 по ширине текста, phase — сдвиг перелива (цикл — единица). */
export function textPaletteAt(tx: Pick<TextAnim, 'colors' | 'colorMode'>, index: number, frac: number, phase: number): Rgb {
  const colors = (tx.colors?.length ? tx.colors : ['#ffffff']).map(hexRgb), n = colors.length, mode = tx.colorMode ?? 'solid'
  if (n === 1 || mode === 'solid') return colors[0]
  if (mode === 'units') return colors[((index % n) + n) % n]
  if (mode === 'gradient') {
    const t = Math.min(1, Math.max(0, frac)) * (n - 1), i = Math.min(n - 2, Math.floor(t))
    return mixRgb(colors[i], colors[i + 1], t - i)
  }
  // Перелив: палитра по кругу, на ширине текста половина круга, за анимацию круг проходит один раз.
  const t = (((frac * 0.5 - phase) % 1) + 1) % 1 * n, i = Math.floor(t) % n
  return mixRgb(colors[i], colors[(i + 1) % n], t - Math.floor(t))
}

const SCRAMBLE_SETS = { cyr: 'АБВГДЕЖЗИКЛМНОПРСТУФХЦЧШЩЫЭЮЯ', lat: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', dig: '0123456789', sym: '#%&*+=<>/?!$' }
/** Перебор знаков: каждая буква с долей amount показана случайной из своего алфавита, смена — на каждом шаге step. */
export function scrambleText(text: string, amount: number, seed: string, step: number) {
  if (amount <= 0) return text
  return Array.from(text).map((ch, j) => {
    if (/\s/.test(ch) || textHash(`${seed}:${j}:${step}:on`) / 0xffffffff >= amount) return ch
    const r = textHash(`${seed}:${j}:${step}:ch`), lower = ch !== ch.toLocaleUpperCase()
    const set = r % 10 < 3 ? SCRAMBLE_SETS.sym : /[0-9]/.test(ch) ? SCRAMBLE_SETS.dig : /[а-яё]/i.test(ch) ? SCRAMBLE_SETS.cyr : SCRAMBLE_SETS.lat
    const out = Array.from(set)[(r >>> 4) % Array.from(set).length]
    return lower ? out.toLocaleLowerCase() : out
  }).join('')
}
/** Случайное смещение рывка −1…1, меняется каждые два кадра анимации. */
export const jitterAt = (seed: string, step: number) => textHash(`${seed}:${step}:jit`) / 0xffffffff * 2 - 1
/** Шаг смены случайного: раз в два кадра анимации, от её прогресса, без накопленного состояния. */
export const randomStep = (state: TextAnimationState) => Math.floor(state.progress * state.animation.frames / 2 + 1e-6)
