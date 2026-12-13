/// Пара живёт на пересечении двух дорожек. Время перехода хранится обычными ключами исходного слоя.
import type { Clip } from './types'

export type Morph = NonNullable<Clip['morph']>
export const styles = { silk: 'Шёлк', wave: 'Волна', twist: 'Вихрь', drop: 'Капля' }
export const finishes = { spring: 'Пружина', bounce: 'Отскок', smooth: 'Плавно' }

// Соседние переходы могут иметь общий крайний кадр, но не середину.
export function morphRange(clips: Clip[], a: Clip, b: Clip, fps: number) {
  let first = Math.round(Math.max(a.start, b.start) * fps)
  let last = Math.round(Math.min(a.start + a.duration, b.start + b.duration) * fps) - 1
  for (const c of clips) {
    if (c.parent !== a.parent || c.morph?.track !== a.track || c.hidden) continue
    const end = c.props.morphProgress.keys.at(-1)
    if (end && c.start < a.start + a.duration && c.start + c.duration > a.start)
      first = Math.max(first, Math.min(Math.round(c.start * fps) - c.animIn + end.f, Math.round((c.start + c.duration) * fps) - 1))
  }
  const next = b.morph && b.props.morphProgress.keys[0]
  if (next) last = Math.min(last, Math.round(b.start * fps) - b.animIn + next.f)
  return { first, last }
}

export function canMorph(c: Clip) {
  return ['shape', 'image', 'video', 'text'].includes(c.kind) && !c.matteFrom && c.fxTarget !== 'back'
    && !(c.kind === 'text' && (c.textPath === 'ring' || c.textPath === 'layer'))
}

export function morphTargets(clips: Clip[], a: Clip, fps: number) {
  if (!canMorph(a) || clips.some(c => c.matteFrom?.track === a.track)) return []
  // Связь хранится по дорожке, в том числе после разреза. Запрещаем возврат к любому предку.
  const ancestors = new Set([a.track])
  for (const track of ancestors) {
    for (const c of clips) if (c.parent === a.parent && c.morph?.track === track) ancestors.add(c.track)
  }
  return clips.filter(b => {
    if (b.parent !== a.parent || ancestors.has(b.track) || !canMorph(b) || b.hidden) return false
    if (clips.some(c => c.matteFrom?.track === b.track || (c.track !== a.track && c.morph?.track === b.track))) return false
    const { first, last } = morphRange(clips, a, b, fps)
    return last > first
  })
}
