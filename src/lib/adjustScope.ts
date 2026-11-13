/// Цель корректирующего — строка того же уровня, независимо от разрезов и времени её клипов.
import { siblingRows } from './tracks'
import type { AdjustClip, Clip } from './types'

export const canAdjust = (c: Clip) => ['video', 'image', 'shape', 'text', 'line', 'group'].includes(c.kind)

export function adjustCandidates(clips: Clip[], c: AdjustClip) {
  return siblingRows(clips, c.track).filter((r) => r.id !== c.track && r.clips.some(canAdjust))
}

export function adjustTrack(clips: Clip[], c: AdjustClip) {
  if (c.scope === 'track') return c.scopeTrack
  if (c.scope !== 'below') return null
  const rows = siblingRows(clips, c.track)
  return rows.slice(0, rows.findIndex((r) => r.id === c.track)).reverse().find((r) => r.clips.some(canAdjust))?.id ?? null
}

export function adjustLabel(clips: Clip[], c: AdjustClip) {
  const track = adjustTrack(clips, c)
  return clips.find((x) => x.track === track && x.parent === c.parent)?.name ?? (c.scope === 'below' ? 'Слой ниже' : 'Слой удалён')
}

/** Совместная копия целей и корректирующих следует за новыми строками, одиночная сохраняет прежнюю цель. */
export function remapAdjustScopes(clips: Clip[], copies: Map<string, string>) {
  const byId = new Map(clips.map((c) => [c.id, c]))
  const tracks = new Map<string, string>()
  for (const [from, to] of copies) {
    const a = byId.get(from), b = byId.get(to)
    if (a && b) tracks.set(a.track, b.track)
  }
  const added = new Set(copies.values())
  return clips.map((c) => added.has(c.id) && c.kind === 'adjust' && c.scopeTrack && tracks.has(c.scopeTrack) ? { ...c, scopeTrack: tracks.get(c.scopeTrack)! } : c)
}
