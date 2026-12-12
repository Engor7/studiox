/// Пара живёт на пересечении двух дорожек. Время перехода хранится обычными ключами исходного слоя.
import type { Clip } from './types'

export type Morph = NonNullable<Clip['morph']>
export const styles = { silk: 'Шёлк', wave: 'Волна', twist: 'Вихрь', drop: 'Капля' }
export const finishes = { spring: 'Пружина', bounce: 'Отскок', smooth: 'Плавно' }

export function morphRange(a: Clip, b: Clip, fps: number) {
  const first = Math.round(Math.max(a.start, b.start) * fps)
  const last = Math.round(Math.min(a.start + a.duration, b.start + b.duration) * fps) - 1
  return { first, last }
}

export function canMorph(c: Clip) {
  return ['shape', 'image', 'video', 'text'].includes(c.kind) && !c.matteFrom && c.fxTarget !== 'back'
    && !(c.kind === 'text' && (c.textPath === 'ring' || c.textPath === 'layer'))
}

export function morphTargets(clips: Clip[], a: Clip, fps: number) {
  if (!canMorph(a) || clips.some(c => c.morph?.track === a.track || c.matteFrom?.track === a.track)) return []
  return clips.filter(b => {
    const { first, last } = morphRange(a, b, fps)
    return b.parent === a.parent && b.track !== a.track && canMorph(b) && !b.hidden && !b.morph && last > first
      && !clips.some(c => c.matteFrom?.track === b.track || (c.track !== a.track && c.morph?.track === b.track))
  })
}
