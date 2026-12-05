/// Дорожки таймлайна. Каждый клип лежит на дорожке (строке); клипы одной дорожки не перекрываются.
/// Строки вкладываются в строки: родитель строки — строка, на которой лежат группы её клипов. Части разрезанной
/// группы делят одни дочерние строки. Массив clips — порядок наложения снизу вверх:
/// flatten(строка) = [...flatten(дочерние строки), ...клипы строки по времени], поэтому клипы одной строки идут подряд.
import { clipEnd, newId } from './project'
import type { Clip } from './types'

export const EPS = 1e-4

export interface TrackRow {
  id: string
  /** Клипы дорожки по времени */
  clips: Clip[]
  /** Строка родителя; null — верхний уровень */
  parent: string | null
  /** Строки содержимого, снизу вверх */
  children: TrackRow[]
}

export interface TrackIndex {
  /** Строки верхнего уровня, снизу вверх */
  roots: TrackRow[]
  rows: Map<string, TrackRow>
  byId: Map<string, Clip>
  /** Прямые дети группы */
  kids: Map<string, Clip[]>
}

const byStart = (a: Clip, b: Clip) => a.start - b.start
const cache = new WeakMap<Clip[], TrackIndex>()

/** Индекс строк и клипов. Мемоизирован по идентичности массива: можно звать хоть на каждом кадре. */
export function trackIndex(clips: Clip[]): TrackIndex {
  let idx = cache.get(clips)
  if (idx) return idx
  const byId = new Map<string, Clip>()
  for (const c of clips) byId.set(c.id, c)
  const rows = new Map<string, TrackRow>()
  const kids = new Map<string, Clip[]>()
  for (const c of clips) {
    let r = rows.get(c.track)
    if (!r) {
      // Родитель строки — строка родителя её клипов: у всех клипов строки она одна (инвариант)
      r = { id: c.track, clips: [], parent: (c.parent && byId.get(c.parent)?.track) || null, children: [] }
      rows.set(c.track, r)
    }
    r.clips.push(c)
    if (c.parent) {
      const list = kids.get(c.parent)
      if (list) list.push(c)
      else kids.set(c.parent, [c])
    }
  }
  const roots: TrackRow[] = []
  for (const r of rows.values()) {
    r.clips.sort(byStart)
    const up = r.parent ? rows.get(r.parent) : null
    if (up) up.children.push(r)
    else roots.push(r)
  }
  idx = { roots, rows, byId, kids }
  cache.set(clips, idx)
  return idx
}

/** Строки верхнего уровня, снизу вверх. Копия: индекс общий, его нельзя переставлять на месте. */
export const tracksOf = (clips: Clip[]): TrackRow[] => [...trackIndex(clips).roots]

/** Соседи строки по уровню, снизу вверх. */
export function siblingRows(clips: Clip[], track: string): TrackRow[] {
  const idx = trackIndex(clips)
  const r = idx.rows.get(track)
  return r?.parent ? (idx.rows.get(r.parent)?.children ?? idx.roots) : idx.roots
}

/** id всех дорожек в порядке массива. */
export function trackIds(clips: Clip[]): string[] {
  return [...trackIndex(clips).rows.keys()]
}

/** Строк верхнего уровня (среди соседей, когда задан track). */
export const trackCount = (clips: Clip[], track?: string) => (track ? siblingRows(clips, track) : trackIndex(clips).roots).length

/** Место строки клипа среди соседних строк. */
export function trackIndexOf(clips: Clip[], clipId: string) {
  const c = trackIndex(clips).byId.get(clipId)
  return c ? siblingRows(clips, c.track).findIndex((r) => r.id === c.track) : -1
}

/** Строка фокуса камеры: на ней только слои фокуса. */
export const isFocusRow = (r: TrackRow) => r.clips.length > 0 && r.clips.every((c) => c.kind === 'focus')

/** Строки фокуса среди соседей уровня строки level (null — верхний уровень), снизу вверх. */
export function focusRows(clips: Clip[], level: string | null): TrackRow[] {
  return (level ? siblingRows(clips, level) : trackIndex(clips).roots).filter(isFocusRow)
}

/**
 * Фокус камеры не делит строку с другими слоями и держится одной строкой на уровне: фокус с чужой строки (вставка,
 * перенос) и с лишней строки фокуса уходит на верхнюю строку фокуса, где свободно. Вторая строка остаётся, только
 * пока фокусы на ней наезжают по времени на верхние. Id новой строки выводится из старой: во время жеста он тот же.
 */
function separateFocus(clips: Clip[]): Clip[] {
  if (!clips.some((c) => c.kind === 'focus')) return clips
  const idx = trackIndex(clips)
  const rowClips = new Map<string, Clip[]>()
  const onRow = (id: string) => rowClips.get(id) ?? idx.rows.get(id)?.clips ?? []
  const free = (id: string, c: Clip) => !onRow(id).some((x) => x.id !== c.id && x.start < clipEnd(c) - EPS && clipEnd(x) > c.start + EPS)
  const moves = new Map<string, string>()
  const move = (c: Clip, from: string, to: string) => {
    rowClips.set(from, onRow(from).filter((x) => x.id !== c.id))
    rowClips.set(to, [...onRow(to), c])
    moves.set(c.id, to)
  }
  for (const sibs of [idx.roots, ...[...idx.rows.values()].map((r) => r.children)]) {
    if (!sibs.some((r) => r.clips.some((c) => c.kind === 'focus'))) continue
    const own = new Set(sibs.map((s) => s.id))
    // Сверху вниз: верхняя строка фокуса собирает всё, что на неё помещается
    const focus = [...sibs].reverse().filter(isFocusRow).map((s) => s.id)
    for (const [i, id] of focus.entries()) {
      const rest = onRow(id)
      if (rest.every((c) => focus.slice(0, i).some((to) => free(to, c)))) for (const c of rest) move(c, id, focus.slice(0, i).find((to) => free(to, c))!)
    }
    for (const r of sibs) {
      if (isFocusRow(r)) continue
      for (const c of r.clips) {
        if (c.kind !== 'focus') continue
        let to = focus.find((id) => free(id, c))
        if (!to) {
          to = `${r.id}f`
          while ((idx.rows.has(to) && !own.has(to)) || !free(to, c)) to += 'f'
          focus.push(to)
        }
        move(c, r.id, to)
      }
    }
  }
  return moves.size ? clips.map((c) => (moves.has(c.id) ? { ...c, track: moves.get(c.id)! } : c)) : clips
}

/**
 * Собрать массив из дерева. rank задаёт порядок соседних строк; строки без ранга идут как встречаются.
 * Строки фокуса камеры всегда сверху своего уровня: в корне — над всеми, в папке — над её содержимым.
 */
function flatten(input: Clip[], rank?: Map<string, number>): Clip[] {
  const clips = separateFocus(input)
  const idx = trackIndex(clips)
  const out: Clip[] = []
  const ranked = (rows: TrackRow[]) => {
    const list = rank ? rows.map((r, i) => ({ r, k: rank.get(r.id) ?? 1e9 + i })).sort((a, b) => a.k - b.k).map((x) => x.r) : rows
    return list.some(isFocusRow) ? [...list.filter((r) => !isFocusRow(r)), ...list.filter(isFocusRow)] : list
  }
  const walk = (rows: TrackRow[]) => {
    for (const r of rows) {
      walk(ranked(r.children))
      out.push(...r.clips)
    }
  }
  walk(ranked(idx.roots))
  return out.length === input.length && out.every((c, i) => c === input[i]) ? input : out
}

/**
 * Клипы одной дорожки — подряд, по времени; содержимое группы — сразу под строкой группы;
 * соседние дорожки — в порядке order (по умолчанию — как встречаются). Если порядок уже такой — тот же массив.
 */
export function normalize(clips: Clip[], order?: string[]): Clip[] {
  return flatten(clips, order ? new Map(order.map((id, i) => [id, i])) : undefined)
}

/** Свободно ли место [start, end) на дорожке (кроме клипов ignore). */
export function fits(clips: Clip[], track: string, start: number, end: number, ignore?: string | Set<string>) {
  const skip = (id: string) => (typeof ignore === 'string' ? id === ignore : !!ignore?.has(id))
  return !clips.some((c) => c.track === track && !skip(c.id) && c.start < end - EPS && clipEnd(c) > start + EPS)
}

/** Соседи клипа на его дорожке. */
export function neighbors(clips: Clip[], clip: Clip) {
  let prev: Clip | null = null
  let next: Clip | null = null
  for (const c of clips) {
    if (c.track !== clip.track || c.id === clip.id) continue
    if (clipEnd(c) <= clip.start + EPS && (!prev || clipEnd(c) > clipEnd(prev))) prev = c
    if (c.start >= clipEnd(clip) - EPS && (!next || c.start < next.start)) next = c
  }
  return { prev, next }
}

/** Переставить дорожку на место index среди соседних строк (0 — самая нижняя). */
export function moveTrack(clips: Clip[], track: string, index: number): Clip[] {
  return moveTracks(clips, [track], index)
}

/** Собрать строки на месте index среди соседей первой строки; их взаимный порядок сохраняется. */
export function moveTracks(clips: Clip[], ids: string[], index: number): Clip[] {
  if (!ids.length) return clips
  const sibs = siblingRows(clips, ids[0])
  const set = new Set(ids)
  const moving = sibs.filter((r) => set.has(r.id))
  if (!moving.length) return clips
  const rest = sibs.filter((r) => !set.has(r.id))
  rest.splice(Math.max(0, Math.min(rest.length, index)), 0, ...moving)
  return normalize(clips, rest.map((r) => r.id))
}

/**
 * Часть группы ушла на другую строку: дети не могут делить строки с детьми частей, оставшихся на старой.
 * Такие дети получают свои новые строки, порядок между ними сохраняется.
 */
export function rehome(clips: Clip[], groupId: string): Clip[] {
  const own = clips.filter((c) => c.parent === groupId)
  const { byId } = trackIndex(clips)
  const parentTrack = byId.get(groupId)?.track
  const map = new Map<string, string>()
  for (const k of own) {
    if (!map.has(k.track) && clips.some((x) => x.track === k.track && (x.parent ? byId.get(x.parent)?.track : null) !== parentTrack)) map.set(k.track, newId('k'))
  }
  if (!map.size) return clips
  let out = clips.map((c) => (c.parent === groupId && map.has(c.track) ? { ...c, track: map.get(c.track)! } : c))
  for (const k of own) if (k.kind === 'group' && map.has(k.track)) out = rehome(out, k.id)
  return out
}

/**
 * Перенести клипы на новую дорожку того же уровня. above — id дорожки, над которой она встанет;
 * null — в самый низ уровня, undefined — над текущей дорожкой первого клипа.
 */
export function toNewTrack(clips: Clip[], ids: string[], above?: string | null): { clips: Clip[]; track: string } {
  const track = newId('k')
  const set = new Set(ids)
  const first = clips.find((c) => set.has(c.id))
  const ref = above === undefined ? (first?.track ?? null) : above
  // Порядок соседних строк: новая встаёт сразу над ref. Если строка ref опустеет, ранг всё равно задаёт место
  const levelOf = (ref && trackIndex(clips).rows.has(ref) ? ref : first?.track) ?? ''
  const sibs = siblingRows(clips, levelOf).map((r) => r.id)
  const rank = new Map(sibs.map((id, i) => [id, i]))
  rank.set(track, ref === null ? -1 : (rank.get(ref) ?? sibs.length) + 0.5)
  let moved = clips.map((c) => (set.has(c.id) ? { ...c, track } : c))
  for (const c of moved) if (set.has(c.id) && c.kind === 'group') moved = rehome(moved, c.id)
  return { clips: flatten(moved, rank), track }
}
