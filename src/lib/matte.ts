/// Маска по другому слою: слой виден только там, где есть источник. Источник — строка таймлайна. Цепочек и циклов нет:
/// источник сам без маски по слою, слой не берёт маску у своей строки, своих папок и своего содержимого.
import { remapProximity } from './proximity'
import { remapOutlines } from './knockout'
import { hasImage } from './props'
import { ancestors, descendants, effectiveHidden } from './tree'
import type { Clip, MatteFrom } from './types'

/** Может ли слой брать маску у другого: у него есть картинка, и сам он не слой «Маска». */
export const canHaveMatte = (c: Clip) => hasImage(c) && c.kind !== 'mask'

/** Может ли строка давать маску: на ней есть что нарисовать. */
const canBeSource = (c: Clip) => c.kind !== 'audio' && c.kind !== 'light' && c.kind !== 'null' && c.kind !== 'adjust'

export function canMatte(clips: Clip[], clip: Clip, track: string): boolean {
  if (!canHaveMatte(clip) || track === clip.track) return false
  const src = clips.filter((c) => c.track === track)
  if (!src.length || !src.every(canBeSource)) return false
  // Цепочка: источник сам с маской по слою, или этот слой уже чей-то источник
  if (src.some((c) => c.matteFrom)) return false
  if (clips.some((c) => c.matteFrom?.track === clip.track)) return false
  // Цикл через папки: источник — папка этого слоя или его содержимое
  if (ancestors(clips, clip).some((a) => a.track === track)) return false
  if (clip.kind === 'group' && descendants(clips, clip.id).some((d) => d.track === track)) return false
  if (src.some((s) => ancestors(clips, s).some((a) => a.track === clip.track))) return false
  return true
}

/** Строки, которые подойдут слою как источник: по одной на строку, верхние первыми. */
export function matteCandidates(clips: Clip[], clip: Clip): Clip[] {
  const seen = new Set<string>()
  const out: Clip[] = []
  for (let i = clips.length - 1; i >= 0; i--) {
    const c = clips[i]
    if (seen.has(c.track)) continue
    seen.add(c.track)
    if (canMatte(clips, clip, c.track)) out.push(c)
  }
  // Слои «Маска» — первыми: для того они и есть
  return out.sort((a, b) => Number(b.kind === 'mask') - Number(a.kind === 'mask'))
}

/**
 * Маски, нарушающие правила (чтение документа, вставка), снимаются по порядку: снятая уже не мешает следующим.
 * Удалённая строка не нарушение: маска просто не действует.
 */
export function sanitizeMattes(clips: Clip[]): Clip[] {
  let out = clips
  for (const c of clips) {
    const m = c.matteFrom
    if (!m) continue
    const base = out.map((x) => (x.id === c.id ? { ...x, matteFrom: null } : x))
    const exists = out.some((x) => x.track === m.track)
    if (exists ? canMatte(base, { ...c, matteFrom: null }, m.track) : canHaveMatte(c)) continue
    out = base
  }
  return out
}

/** Состояние источника в момент t. Глаз выключен или строки нет — маска не действует; на строке пусто — слоя нет, как в AE. */
export function matteState(clips: Clip[], m: MatteFrom, t: number): 'off' | 'empty' | 'on' {
  const src = clips.filter((c) => c.track === m.track)
  if (!src.length) return 'off'
  const now = src.filter((c) => t >= c.start && t < c.start + c.duration)
  if (now.some((c) => effectiveHidden(clips, c))) return 'off'
  return now.length ? 'on' : 'empty'
}

/** Копии вместе с источником указывают на копию источника; копия без источника — на тот же. copies — старый id → новый. */
export function remapMattes(clips: Clip[], copies: Map<string, string>): Clip[] {
  const byId = new Map(clips.map((c) => [c.id, c]))
  const tracks = new Map<string, string>()
  for (const [from, to] of copies) {
    const a = byId.get(from)
    const b = byId.get(to)
    if (a && b && a.track !== b.track) tracks.set(a.track, b.track)
  }
  const added = new Set(copies.values())
  const out = clips.map(c => {
    if (!added.has(c.id)) return c
    const copy = remapOutlines(remapProximity(c, tracks), tracks)
    return c.matteFrom && tracks.has(c.matteFrom.track) ? { ...copy, matteFrom: { ...c.matteFrom, track: tracks.get(c.matteFrom.track)! } } : copy
  })
  return sanitizeMattes(out.map(c => added.has(c.id) && c.morph && tracks.has(c.morph.track)
    ? { ...c, morph: { ...c.morph, track: tracks.get(c.morph.track)! } } : c))
}
