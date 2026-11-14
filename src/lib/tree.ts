/// Дерево слоёв поверх плоского массива clips: предки, потомки, действие глаза, замка и динамика через родителей,
/// окно времени с учётом всех групп. Индекс мемоизирован, вызывать можно часто.
import { clipEnd } from './project'
import { neighbors, trackIndex } from './tracks'
import type { Clip } from './types'

/** Предки клипа: от прямого родителя вверх. */
export function ancestors(clips: Clip[], c: Clip): Clip[] {
  const { byId } = trackIndex(clips)
  const out: Clip[] = []
  let p = c.parent ? byId.get(c.parent) : undefined
  while (p) {
    out.push(p)
    p = p.parent ? byId.get(p.parent) : undefined
  }
  return out
}

/** Все потомки группы (в порядке наложения снизу вверх). */
export function descendants(clips: Clip[], id: string): Clip[] {
  const { kids } = trackIndex(clips)
  const out: Clip[] = []
  const walk = (g: string) => {
    for (const k of kids.get(g) ?? []) {
      if (k.kind === 'group') walk(k.id)
      out.push(k)
    }
  }
  walk(id)
  return out
}

/** Клип и всё, что внутри него. */
export const withDescendants = (clips: Clip[], c: Clip) => (c.kind === 'group' ? [...descendants(clips, c.id), c] : [c])

const anyUp = (clips: Clip[], c: Clip, flag: (x: Clip) => boolean) => flag(c) || ancestors(clips, c).some(flag)

/** Скрыт сам или через группу. */
export const effectiveHidden = (clips: Clip[], c: Clip) => anyUp(clips, c, (x) => x.hidden)
/** Заблокирован сам или через группу. */
export const effectiveLocked = (clips: Clip[], c: Clip) => anyUp(clips, c, (x) => x.locked)
/** Звук выключен сам или через группу. */
export const effectiveMuted = (clips: Clip[], c: Clip) => anyUp(clips, c, (x) => (x.kind === 'group' || x.kind === 'video' || x.kind === 'audio') && x.muted)

/** Окно клипа с учётом всех групп: вне окна группы содержимое не видно и не слышно. */
export function effectiveWindow(clips: Clip[], c: Clip): [number, number] {
  let a = c.start
  let b = clipEnd(c)
  for (const p of ancestors(clips, c)) {
    a = Math.max(a, p.start)
    b = Math.min(b, clipEnd(p))
  }
  return [a, b]
}

/** Клип виден в момент t: не скрыт и попадает в окна всех своих групп. */
export function isVisibleAt(clips: Clip[], c: Clip, t: number) {
  if (effectiveHidden(clips, c)) return false
  const [a, b] = effectiveWindow(clips, c)
  return t >= a - 1e-4 && t < b - 1e-4
}

/**
 * Куда может уйти ребёнок: группа растёт, если на её строке свободно, иначе ребёнок упирается.
 * Возвращает границы времени для самого клипа. stopAt — предки, чьи края ограничиваются отдельно тем же жестом.
 */
export function childLimits(clips: Clip[], c: Clip, stopAt?: ReadonlySet<string>): { min: number; max: number } {
  let min = 0
  let max = Infinity
  for (const p of ancestors(clips, c)) {
    if (stopAt?.has(p.id)) break
    const { prev, next } = neighbors(clips, p)
    if (prev) min = Math.max(min, clipEnd(prev))
    if (next) max = Math.min(max, next.start)
  }
  return { min, max }
}

/** Группы растут без сдвига ключей по ролику. stopAt — родители, края которых правят явно тем же жестом. */
export function growParents(clips: Clip[], id: string, fps: number, stopAt?: ReadonlySet<string>): Clip[] {
  const c = trackIndex(clips).byId.get(id)
  if (!c?.parent) return clips
  let out = clips
  let inner = { start: c.start, end: clipEnd(c) }
  for (const p of ancestors(clips, c)) {
    if (stopAt?.has(p.id)) break
    const start = Math.min(p.start, inner.start)
    const end = Math.max(clipEnd(p), inner.end)
    if (start < p.start - 1e-6 || end > clipEnd(p) + 1e-6) {
      const animIn = p.animIn + Math.round((start - p.start) * fps)
      out = out.map((x) => (x.id === p.id ? ({ ...x, start, duration: end - start, animIn } as Clip) : x))
    }
    inner = { start, end }
  }
  return out
}
