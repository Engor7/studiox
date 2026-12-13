/// Пара живёт на пересечении двух дорожек. Время перехода хранится обычными ключами исходного слоя.
import type { Clip } from './types'

export type Morph = NonNullable<Clip['morph']>
export const styles = { flow: 'Поток', magic: 'Магия', smear: 'Смаз', prism: 'Призма', silk: 'Шёлк', wave: 'Волна', twist: 'Вихрь', drop: 'Капля' }
export const styleHints: Record<Morph['style'], string> = {
  flow: 'Плавная смена формы и цвета',
  magic: 'Мягкое сияние с размытием в середине',
  smear: 'Шлейф вдоль движения',
  prism: 'Края расходятся на цветные полосы',
  silk: 'Края мягко стягиваются',
  wave: 'Волна цвета проходит по форме',
  twist: 'Изображение закручивается к центру',
  drop: 'Форма сжимается и раскрывается',
}
export const finishes = { spring: 'Пружина', bounce: 'Отскок', smooth: 'Плавно' }

export const morphOffset = (c: Clip, fps: number) => Math.round(c.start * fps) - c.animIn

function neighbours(a: Clip, b: Clip) {
  return a.morph?.track === b.track && a.parent === b.parent &&
    a.start < b.start + b.duration - 1e-6 && b.start < a.start + a.duration - 1e-6
}

function complete(c: Clip) {
  const keys = c.props.morphProgress.keys
  return keys.length >= 2 && keys[0].v === 0 && keys.at(-1)!.v === 1
}

export const MORPH_CONFLICT = 'Сначала завершите предыдущее превращение. Для каждого перехода нужны ключи от 0 до 100%.'

// Ключи можно менять и в графике, вставкой или сдвигом всего слоя.
// Проверяем итог жеста целиком, чтобы разрешить совместный перенос цепочки.
export function morphConflict(before: Clip[], after: Clip[], fps: number) {
  const sources = after.filter(c => c.morph)
  if (sources.length < 2) return false
  for (const a of sources) for (const b of sources) {
    if (a === b || !neighbours(a, b)) continue
    const end = a.props.morphProgress.keys.at(-1)
    const start = b.props.morphProgress.keys[0]
    if (end && start && complete(a) && complete(b) &&
      morphOffset(a, fps) + end.f <= morphOffset(b, fps) + start.f) continue
    // Не блокировать открытие старого проекта и правки других слоёв.
    const prevA = before.find(c => c.id === a.id)
    const prevB = before.find(c => c.id === b.id)
    if (!prevA && !prevB) continue
    if (prevA === a && prevB === b) continue
    return true
  }
  return false
}

// При перетаскивании ключей учитываем только неподвижного соседа.
export function morphKeyBounds(clips: Clip[], c: Clip, selected: ReadonlySet<string>, fps: number) {
  let min = -Infinity, max = Infinity
  for (const other of clips) {
    if (!other.morph) continue
    const keys = other.props.morphProgress.keys
    const end = keys.at(-1), start = keys[0]
    const delta = morphOffset(other, fps) - morphOffset(c, fps)
    if (neighbours(other, c) && end && !selected.has(end.id)) min = Math.max(min, delta + end.f)
    if (neighbours(c, other) && start && !selected.has(start.id)) max = Math.min(max, delta + start.f)
  }
  return { min, max }
}

// Соседние переходы могут иметь общий крайний кадр, но не середину.
export function morphRange(clips: Clip[], a: Clip, b: Clip, fps: number) {
  let first = Math.round(Math.max(a.start, b.start) * fps)
  let last = Math.round(Math.min(a.start + a.duration, b.start + b.duration) * fps) - 1
  for (const c of clips) {
    if (!neighbours(c, a)) continue
    if (!complete(c)) return { first, last: first }
    first = Math.max(first, morphOffset(c, fps) + c.props.morphProgress.keys.at(-1)!.f)
  }
  if (b.morph && a !== b) {
    if (!complete(b)) return { first, last: first }
    last = Math.min(last, morphOffset(b, fps) + b.props.morphProgress.keys[0].f)
  }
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
