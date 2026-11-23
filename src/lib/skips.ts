/// Время с вырезанными кусками: «Прослушать» черновой монтаж до применения. Играют те же куски слоёв
/// с тем же сглаживанием стыков, что даст «Применить», а плейхед перескакивает через вырезанное.
import { clipEnd } from './project'
import { ancestors, effectiveLocked } from './tree'
import { EPS } from './tracks'
import type { Clip, SourceClip } from './types'

export interface Skips {
  /** Вырезаемые куски таймлайна [a, b), по возрастанию, без наложений */
  cuts: { a: number; b: number }[]
  /** На каких дорожках режут: null — на всех */
  tracks: Set<string> | null
  /** Сглаживание звука на стыке, с */
  join: number
}

/** Время таймлайна после вырезов: всё правее куска сдвигается на его длину, внутри куска — на его начало. */
export function afterCuts(cuts: { a: number; b: number }[], t: number) {
  let d = 0
  for (const k of cuts) {
    if (t >= k.b) d += k.b - k.a
    else if (t > k.a) d += t - k.a
  }
  return t - d
}

/** Обратно: момент таймлайна, который прозвучит в момент v после вырезов. Начало куска — уже его конец. */
export function beforeCuts(cuts: { a: number; b: number }[], v: number) {
  let t = v
  for (const k of cuts) if (t >= k.a - 1e-9) t += k.b - k.a
  return t
}

/** Слой режется вырезами: не заморожен замком и лежит на дорожке выреза (сам или его папка). */
export function cutByTracks(clips: Clip[], c: Clip, tracks: Set<string> | null) {
  if (effectiveLocked(clips, c)) return false
  return !tracks || tracks.has(c.track) || ancestors(clips, c).some((g) => tracks.has(g.track))
}

/**
 * Части звучащего окна слоя между вырезами — как после «Применить»: время сомкнуто, исходник и ключи на месте,
 * край, созданный вырезом, сглажен join, свои края слоя — со своим появлением и затуханием.
 */
export function keptPieces(c: SourceClip, win: [number, number], cuts: { a: number; b: number }[], join: number, fps: number): { clip: SourceClip; win: [number, number] }[] {
  const parts: [number, number][] = []
  let s = win[0]
  for (const k of cuts) {
    if (k.b <= s + EPS) continue
    if (k.a >= win[1] - EPS) break
    if (k.a > s + EPS) parts.push([s, k.a])
    s = Math.max(s, k.b)
  }
  if (s < win[1] - EPS) parts.push([s, win[1]])
  const atCut = (t: number, edge: 'a' | 'b') => cuts.some((k) => Math.abs(k[edge] - t) < EPS)
  return parts.map(([p0, p1], i) => {
    const from = Math.max(c.start, p0)
    const to = Math.min(clipEnd(c), p1)
    const start = afterCuts(cuts, from)
    const clip: SourceClip = {
      ...c,
      id: `${c.id}~${i}`,
      start,
      duration: to - from,
      srcIn: c.srcIn + (from - c.start),
      animIn: c.animIn + Math.round((from - c.start) * fps),
      fadeIn: atCut(from, 'b') ? join : from > c.start + EPS ? 0 : c.fadeIn,
      fadeOut: atCut(to, 'a') ? join : to < clipEnd(c) - EPS ? 0 : c.fadeOut,
    }
    return { clip, win: [afterCuts(cuts, p0), afterCuts(cuts, p0) + (p1 - p0)] as [number, number] }
  })
}
