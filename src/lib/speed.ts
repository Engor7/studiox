/// Скорость клипа: видео и звук играют один и тот же кусок файла быстрее или медленнее, поэтому меняется длина.
/// Ключи остаются на своих кадрах видео. Стык с соседом остаётся стыком, а пустота после клипа — запас: замедленный
/// клип сначала занимает её и только потом двигает остальных. Отделённый звук меняет скорость вместе со своим видео,
/// субтитры едут за речью. Составной клип меняется целиком, с частями внутри.
import { notify, useEditor } from '../store/editor'
import { scaleKeys } from './anim'
import { inSync } from './audio'
import { compoundParts, isCompound } from './compound'
import { syncClipSubjects } from './engine'
import { shiftTrees } from './groups'
import { batchHistory } from './history'
import { clipEnd, clipTime, hasSource, projectDuration, SPEED_MAX, SPEED_MIN, srcEnd, srcTime } from './project'
import { followSpeech } from './subtitles'
import { EPS, fits, neighbors, normalize } from './tracks'
import { ancestors, childLimits, effectiveLocked, growParents, withDescendants } from './tree'
import type { AudioClip, Clip, GroupClip, Project, SourceClip } from './types'

const st = () => useEditor.getState()

/** Готовые скорости: кнопки в панели и меню клипа */
export const SPEEDS = [0.25, 0.5, 1, 1.5, 2, 4]

export const speedLabel = (v: number) => `${String(Math.round(v * 100) / 100).replace('.', ',')}×`

const clampSpeed = (v: number) => Math.min(SPEED_MAX, Math.max(SPEED_MIN, v))

/** Слой, у которого есть скорость: видео, звук и составной клип из них. */
export const hasSpeed = (clips: Clip[], c: Clip): c is SourceClip | GroupClip => hasSource(c) || (isCompound(c) && compoundParts(clips, c).length > 0)

/** Часть, по которой читается скорость: сам слой или первая часть составного клипа. */
export const speedPart = (clips: Clip[], c: Clip): SourceClip | null => (hasSource(c) ? c : isCompound(c) ? compoundParts(clips, c)[0] ?? null : null)

/** Конец куска файла. Длина клипа округлена до кадра вниз: потерянное меньше кадра помнит srcOut. */
function exactOut(c: SourceClip, fps: number) {
  const end = srcEnd(c), lost = (c.srcOut ?? -1) - end
  return lost > -1e-6 && lost < c.speed / fps - 1e-6 ? c.srcOut! : end
}

/** Окно слоя и его ключи в k раз длиннее. */
function retimed<C extends Clip>(c: C, k: number, start: number, frames: number, fps: number): C {
  const animIn = Math.round(c.animIn * k), last = c.animIn + Math.round(c.duration * fps) - 1
  const props = Object.fromEntries(Object.entries(c.props).map(([path, p]) => [path, scaleKeys(p, k, c.animIn, animIn, last, animIn + frames - 1)]))
  return { ...c, start, duration: frames / fps, animIn, props }
}

/**
 * Слой со всем содержимым в r раз быстрее, с началом в start; первым — он сам. Длина округляется вниз: за концом куска —
 * вырезанное, и лишний кадр был бы вспышкой. from — начало в файле, если кусок продолжает прошлую часть.
 */
function stretchTree(clips: Clip[], c: Clip, r: number, start: number, fps: number, from?: number): Clip[] {
  if (hasSource(c)) {
    const speed = clampSpeed(c.speed * r), srcOut = exactOut(c, fps), srcIn = from ?? c.srcIn
    const frames = Math.max(1, Math.floor(((srcOut - srcIn) / speed) * fps + 1e-4))
    return [{ ...retimed(c, c.speed / speed, start, frames, fps), speed, srcIn, srcOut }]
  }
  const q = (t: number) => Math.round((t / r) * fps) / fps
  if (c.kind !== 'group') return [retimed(c, 1 / r, start, Math.max(1, Math.round(q(c.duration) * fps)), fps)]
  const kids = clips.filter((x) => x.parent === c.id)
  const inside: Clip[] = []
  let end = start
  for (const track of new Set(kids.map((x) => x.track))) {
    const row = kids.filter((x) => x.track === track).sort((a, b) => a.start - b.start)
    let out: Clip[] = []
    const pairs: [Clip, Clip][] = []
    for (const x of row) {
      const [was, now] = pairs.at(-1) ?? []
      const at = was && now ? clipEnd(now) + q(x.start - clipEnd(was)) : start + q(x.start - c.start)
      const runs = was && now && hasSource(was) && hasSource(now) && hasSource(x) && was.assetId === x.assetId && Math.abs(srcEnd(was) - x.srcIn) < (0.5 * x.speed) / fps
      const tree = stretchTree(clips, x, r, at, fps, runs ? srcEnd(now) : undefined)
      out.push(...tree)
      pairs.push([x, tree[0]])
    }
    /** Где теперь момент t: у видео и звука — по секунде файла */
    const to = ([was, now]: [Clip, Clip], t: number) => (hasSource(was) && hasSource(now) ? clipTime(now, srcTime(was, t)) : now.start + (t - was.start) / r)
    // Начало составного клипа обрезано: его первый кадр остаётся первым
    const head = pairs.find(([was]) => was.start < c.start - EPS && clipEnd(was) > c.start + EPS)
    if (head) {
      const d = Math.round((start - to(head, c.start)) * fps) / fps
      out = out.map((x) => ({ ...x, start: x.start + d }))
      for (const p of pairs) p[1] = out.find((x) => x.id === p[1].id)!
    }
    const tail = pairs.findLast(([was]) => was.start < clipEnd(c) - EPS)
    if (tail) end = Math.max(end, clipEnd(tail[0]) <= clipEnd(c) + EPS ? clipEnd(tail[1]) + q(Math.max(0, clipEnd(c) - clipEnd(tail[0]))) : Math.floor(to(tail, clipEnd(c)) * fps + 1e-4) / fps)
    inside.push(...out)
  }
  return [retimed(c, 1 / r, start, Math.max(1, Math.round((end - start) * fps)), fps), ...inside]
}

/** Соседи правее слоя на его дорожке, по времени. */
const after = (clips: Clip[], c: Clip, from: number) => clips.filter((x) => x.track === c.track && x.id !== c.id && x.start >= from - EPS).sort((a, b) => a.start - b.start)

/** Докуда может дорасти слой, если двигать соседей: до слоя под замком и до предела своей папки. */
function maxEnd(clips: Clip[], c: Clip) {
  let free = 0, edge = clipEnd(c)
  for (const x of after(clips, c, edge)) {
    free += x.start - edge
    if (effectiveLocked(clips, x)) return clipEnd(c) + free
    edge = clipEnd(x)
  }
  return clipEnd(c) + free + (childLimits(clips, c).max - edge)
}

/** Отделённый звук видео: тот же файл, синхронно с картинкой и под ней. */
export const soundOf = (clips: Clip[], v: Clip): AudioClip[] =>
  v.kind !== 'video' || !v.noAudio ? [] : clips.filter((x): x is AudioClip => x.kind === 'audio' && x.assetId === v.assetId && inSync(x, v) && x.start < clipEnd(v) - EPS && clipEnd(x) > v.start + EPS && !effectiveLocked(clips, x))

/**
 * Конец слоя id переехал с was: соседи встык едут за ним, после пустоты стоят на месте, пока до них не дотянулись.
 * Сдвинутое видео берёт с собой свой отделённый звук, если тому есть место.
 */
function settleRow(clips: Clip[], id: string, was: number, fps: number): Clip[] {
  const c = clips.find((x) => x.id === id)!
  let out = clips, edge = was, end = clipEnd(c), joined = true
  for (const x of after(clips, c, was)) {
    joined &&= x.start - edge < EPS
    const start = joined && !effectiveLocked(clips, x) ? end : Math.max(x.start, end)
    const d = start - x.start
    if (Math.abs(d) < EPS) break
    const sounds = soundOf(out, x)
    out = growParents(shiftTrees(out, [x.id], d), x.id, fps)
    for (const s of sounds) if (fits(out, s.track, s.start + d, clipEnd(s) + d, s.id)) out = shiftTrees(out, [s.id], d)
    edge = clipEnd(x)
    end = start + x.duration
  }
  return out
}

interface SpeedResult {
  clips: Clip[]
  /** Клип не поместился целиком: дальше слой под замком или край папки */
  limited: boolean
}

/** Отделённый звук — на ту же скорость: секунды файла снова звучат под своими кадрами. */
function followVideo(clips: Clip[], was: SourceClip, now: SourceClip, a: AudioClip, fps: number): Clip[] {
  const cur = clips.find((x) => x.id === a.id)!
  const snap = (t: number) => Math.round(t * fps) / fps
  const to = (t: number) => snap(clipTime(now, srcTime(was, t)))
  const prev = neighbors(clips, cur).prev
  // Раньше начала файла и прошлого клипа на дорожке звук не начнётся
  const start = Math.max(prev ? clipEnd(prev) : 0, Math.ceil(clipTime(now, 0) * fps - 1e-4) / fps, to(a.start))
  const same = Math.abs(clipEnd(a) - clipEnd(was)) < 0.5 / fps
  const end = Math.min(maxEnd(clips, cur), Math.max(start + 1 / fps, same ? clipEnd(now) : to(clipEnd(a))))
  const next = { ...retimed(a, a.speed / now.speed, start, Math.max(1, Math.round((end - start) * fps)), fps), speed: now.speed, srcIn: Math.max(0, srcTime(now, start)), srcOut: null }
  return settleRow(growParents(clips.map((x) => (x.id === a.id ? next : x)), a.id, fps), a.id, clipEnd(cur), fps)
}

/** Край тянут мышью: side — какой, frames — сколько кадров клип должен занять. Другой край и соседи стоят. */
interface Edge {
  side: 'start' | 'end'
  frames: number
}

/** Слой на скорости v. Без edge соседи уступают место. */
function withSpeed(clips: Clip[], id: string, v: number, fps: number, edge?: Edge): SpeedResult {
  const c = clips.find((x) => x.id === id)
  const part = c && speedPart(clips, c)
  if (!c || !part || effectiveLocked(clips, c)) return { clips, limited: false }
  const r = clampSpeed(v) / part.speed
  if (Math.abs(r - 1) < 1e-9) return { clips, limited: false }
  let tree = stretchTree(clips, c, r, c.start, fps)
  let top = tree[0]
  // Длину задала мышь: скорость посчитана из неё. У составного клипа части округлены каждая, и пустого кадра в конце быть не должно
  if (edge) top = { ...top, duration: hasSource(top) ? edge.frames / fps : Math.min(top.duration, edge.frames / fps) }
  const limit = edge ? Infinity : maxEnd(clips, c)
  const limited = clipEnd(top) > limit + EPS
  if (limited) top = { ...top, duration: Math.max(1 / fps, Math.round((limit - top.start) * fps) / fps) }
  tree[0] = top
  if (edge?.side === 'start') {
    const d = clipEnd(c) - clipEnd(top)
    tree = tree.map((x) => ({ ...x, start: Math.round((x.start + d) * fps) / fps }))
    top = tree[0]
  }
  const next = new Map(tree.map((x) => [x.id, x]))
  let out = growParents(clips.map((x) => next.get(x.id) ?? x), id, fps)
  if (hasSource(c) && hasSource(top)) for (const a of soundOf(clips, c)) out = followVideo(out, c, top, a, fps)
  if (!edge) out = settleRow(out, id, clipEnd(c), fps)
  return { clips: out, limited }
}

/** Сколько секунд файла играет слой: длина, которую он займёт на скорости 1. У составного клипа — по его первой части. */
const playedLength = (clips: Clip[], c: Clip, fps: number) => (hasSource(c) ? exactOut(c, fps) - c.srcIn : c.duration * (speedPart(clips, c)?.speed ?? 1))

/** Скорость, с которой слой займёт duration секунд. */
export function speedFor(clips: Clip[], c: Clip, duration: number, fps: number) {
  return clampSpeed(playedLength(clips, c, fps) / duration)
}

/** Сколько кадров может занять слой, пока тянут его край: от самой большой скорости до самой малой и не дальше соседей. */
export function edgeFrames(clips: Clip[], c: Clip, side: Edge['side'], fps: number): [number, number] {
  const len = playedLength(clips, c, fps) * fps, { prev, next } = neighbors(clips, c), lim = childLimits(clips, c)
  const room = side === 'start' ? clipEnd(c) - Math.max(lim.min, prev ? clipEnd(prev) : 0) : Math.min(lim.max, next ? next.start : Infinity) - c.start
  const hi = Math.floor(Math.min(len / SPEED_MIN, room * fps) + 1e-4)
  return [Math.min(hi, Math.max(1, Math.ceil(len / SPEED_MAX - 1e-4))), hi]
}

/** Клип тянут за край: та же часть файла занимает frames кадров. */
export function stretchEdge(clips: Clip[], id: string, edge: Edge, project: Project): Clip[] {
  const fps = project.fps || 30, c = clips.find((x) => x.id === id)
  if (!c || edge.frames === Math.round(c.duration * fps)) return clips
  return followSpeech(clips, withSpeed(clips, id, speedFor(clips, c, edge.frames / fps, fps), fps, edge).clips, project)
}

/** Скорость v у нескольких слоёв, слева направо. Отделённый звук, чьё видео тоже выделено, меняется вместе с ним один раз. */
function speedClips(clips: Clip[], ids: string[], v: number, project: Project): SpeedResult {
  const fps = project.fps || 30
  const list = ids.flatMap((id) => clips.find((c) => c.id === id) ?? []).filter((c) => hasSpeed(clips, c) && !ancestors(clips, c).some((p) => ids.includes(p.id)))
  const along = new Set(list.flatMap((c) => soundOf(clips, c).map((a) => a.id)))
  let out: SpeedResult = { clips, limited: false }
  for (const c of list.filter((x) => !along.has(x.id)).sort((a, b) => a.start - b.start)) {
    const n = withSpeed(out.clips, c.id, v, fps)
    out = { clips: n.clips, limited: out.limited || n.limited }
  }
  return out.clips === clips ? out : { ...out, clips: followSpeech(clips, out.clips, project) }
}

/**
 * Прошлая смена скорости. Пока после неё ничего не правили, новая считается от того же исходного состояния: ползунок
 * вернули на 1× — вернулись и кадры, и ключи, и пустота за клипом.
 */
let last: { ids: string; base: Clip[]; result: Clip[] } | null = null

/** Показать результат: видео с вырезом получают свой отрезок кадров, плейхед не остаётся за концом ролика. */
export function commitSpeed(before: Clip[], next: Clip[]) {
  useEditor.setState({ clips: next })
  for (const c of next) if (c.kind === 'video' && c.cutout && !before.includes(c)) syncClipSubjects(c.id)
  const end = projectDuration(next)
  if (st().time > end) useEditor.setState({ time: Math.max(0, end - 1e-3) })
}

/** Скорость слоёв — из панели, меню и команд. */
export function setSpeed(ids: string[], v: number): boolean {
  const { clips, project } = st(), key = ids.join()
  const base = last && last.ids === key && last.result === clips ? last.base : clips
  const r = speedClips(base, ids, clampSpeed(v), project)
  if (r.clips === clips) return false
  const next = r.clips === base ? base : normalize(r.clips)
  // Каждое нажатие — свой шаг отмены, весь ход ползунка — один
  batchHistory(() => commitSpeed(clips, next))
  last = { ids: key, base, result: next }
  if (r.limited) notify('Клип обрезан: дальше слой под замком или край папки')
  return true
}

/** Тон звука у слоёв, их частей и отделённого звука. */
export function setKeepPitch(ids: string[], keepPitch: boolean) {
  const { clips } = st()
  const list = new Set(ids.flatMap((id) => clips.find((c) => c.id === id) ?? []).flatMap((c) => [...withDescendants(clips, c), ...soundOf(clips, c)]).map((c) => c.id))
  batchHistory(() => useEditor.setState({ clips: clips.map((c) => (list.has(c.id) && hasSource(c) && !effectiveLocked(clips, c) ? { ...c, keepPitch } : c)) }))
}
