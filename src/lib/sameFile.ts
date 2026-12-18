/// Части одного файла в составном клипе (2026-12-08). После «Убрать паузы» и ⌘J видео — это несколько частей одного
/// файла внутри составного клипа. Вырез и точки слежения у них общие: данные по времени файла, а показывает их та часть,
/// что сейчас в кадре. Чистые функции: без хранилища, годятся и для рендера.
import { srcEnd } from './project'
import type { Clip, GroupClip, VideoClip } from './types'

const compoundOf = (clips: Clip[], c: Clip) => {
  const p = c.parent ? clips.find((x) => x.id === c.parent) : undefined
  return p?.kind === 'group' && p.compound ? (p as GroupClip) : null
}

/** Части того же файла в том же составном клипе (с самим видео), по времени. Не в составном — только оно. */
export function sameFileParts(clips: Clip[], v: VideoClip): VideoClip[] {
  const g = compoundOf(clips, v)
  if (!g) return [v]
  return clips.filter((x): x is VideoClip => x.parent === g.id && x.kind === 'video' && x.assetId === v.assetId).sort((a, b) => a.start - b.start)
}

/** Чем точку видно снаружи: составной клип, если видео — его часть, иначе само видео. За ним едут слои. */
export const trackOwner = (clips: Clip[], v: VideoClip) => compoundOf(clips, v)?.id ?? v.id

/**
 * Части, у которых есть точка trackId, по id владельца: видео или составного клипа. Пусто — точки нет.
 */
export function trackParts(clips: Clip[], ownerId: string, trackId: string): VideoClip[] {
  const c = clips.find((x) => x.id === ownerId)
  if (!c) return []
  const has = (v: VideoClip) => v.tracks.some((t) => t.id === trackId)
  if (c.kind === 'video') return has(c) ? sameFileParts(clips, c) : []
  if (c.kind !== 'group' || !c.compound) return []
  return clips.filter((x): x is VideoClip => x.parent === c.id && x.kind === 'video' && has(x)).sort((a, b) => a.start - b.start)
}

/** Часть, что в кадре в момент t; между частями и за краями — ближайшая. */
export function partAt<T extends { start: number; duration: number }>(parts: T[], t: number): T {
  let best = parts[0]
  let d = Infinity
  for (const p of parts) {
    const e = t < p.start ? p.start - t : t >= p.start + p.duration ? t - (p.start + p.duration) : 0
    if (e < d) {
      d = e
      best = p
    }
  }
  return best
}

/** Часть, в которой показан момент файла s; если он вырезан — ближайшая по файлу. */
export function partOfSrc(parts: VideoClip[], s: number): VideoClip {
  let best = parts[0]
  let d = Infinity
  for (const p of parts) {
    const e = s < p.srcIn ? p.srcIn - s : s >= srcEnd(p) ? s - srcEnd(p) : 0
    if (e < d) {
      d = e
      best = p
    }
  }
  return best
}

/** Видео составного клипа, что в кадре в момент t (для выреза и трекинга по кнопке у составного клипа). */
export function videoPartAt(clips: Clip[], g: Clip | undefined, t: number): VideoClip | null {
  if (g?.kind !== 'group' || !g.compound) return null
  const parts = clips.filter((x): x is VideoClip => x.parent === g.id && x.kind === 'video').sort((a, b) => a.start - b.start)
  return parts.length ? partAt(parts, t) : null
}
