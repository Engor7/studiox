/// Появление и исчезновение поверх ключей: шкала от видимых краёв клипа, сдвиг в долях кадра.
import { evalEase } from './ease'
import type { Clip, Ease } from './types'

export interface ClipAnim {
  preset: string
  frames: number
  ease: Ease
  from: { opacity: number; x: number; y: number; scale: number; rotate: number; blur: number }
}

export type AnimEdge = 'enter' | 'exit'
export const canAnimate = (c: Pick<Clip, 'kind'>) => ['video', 'image', 'text', 'shape', 'group'].includes(c.kind)
const neutral = { opacity: 1, x: 0, y: 0, scale: 1, rotate: 0, blur: 0 }
export const ANIM_PRESETS = [
  { id: 'fade', name: 'Плавно', from: { opacity: 0 } },
  { id: 'rise', name: 'Всплытие', from: { opacity: 0, y: 0.06 } },
  { id: 'slide', name: 'Сдвиг', from: { opacity: 0, x: -0.25 } },
  { id: 'spring', name: 'Пружина', from: { opacity: 0, scale: 0.55 } },
  { id: 'blur', name: 'Размытие', from: { opacity: 0, blur: 30 } },
  { id: 'rotate', name: 'Поворот', from: { opacity: 0, rotate: -45, scale: 0.8 } },
] as const

export function makeAnim(preset: string, frames = 12): ClipAnim {
  const p = ANIM_PRESETS.find((p) => p.id === preset) ?? ANIM_PRESETS[0]
  return { preset: p.id, frames: Math.max(1, Math.round(frames)), ease: { kind: 'fn', fn: p.id === 'spring' ? 'outBack' : 'outCubic' }, from: { ...neutral, ...p.from } }
}

/** Даже при обрезке до одного кадра окна не перекрываются. Исходные длины остаются в запасе для растягивания. */
export function animFrames(c: Clip, fps: number): [number, number] {
  if (!canAnimate(c)) return [0, 0]
  const n = Math.max(0, Math.round(c.duration * fps) - 1)
  const a = c.enter?.frames ?? 0, b = c.exit?.frames ?? 0
  if (a + b <= n) return [a, b]
  const x = Math.round(n * a / (a + b))
  return [x, n - x]
}

export function animAt(c: Clip, t: number, fps: number) {
  const out = { ...neutral }
  const lengths = animFrames(c, fps)
  const f0 = (t - c.start) * fps
  // renderTime добавляет 1 мкс за границу кадра; выдержку на настоящих долях кадра не округляем.
  const f = Math.abs(f0 - Math.round(f0)) <= fps * 1.1e-6 ? Math.round(f0) : f0
  const last = Math.max(0, Math.round(c.duration * fps) - 1)
  for (const [i, edge] of (['enter', 'exit'] as const).entries()) {
    const a = c[edge], n = lengths[i]
    if (!a || n <= 0) continue
    const p = Math.min(1, Math.max(0, (edge === 'enter' ? f : last - f) / n))
    if (p >= 1) continue
    const q = 1 - evalEase(a.ease, p)
    out.opacity *= Math.min(1, Math.max(0, 1 + (a.from.opacity - 1) * q))
    out.scale *= Math.max(0.001, 1 + (a.from.scale - 1) * q)
    out.x += a.from.x * q
    out.y += a.from.y * q
    out.rotate += a.from.rotate * q
    out.blur += Math.max(0, a.from.blur * q)
  }
  return out
}
