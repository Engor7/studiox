/// Монтаж на таймлайне с точностью до кадра: разрезать, склеить обратно, удалить кусок со сдвигом,
/// обрезать до плейхеда, копировать / вставить. Всё — как в обычных монтажках; вырез объектов
/// у видеослоёв переезжает в части без пересчёта (маски привязаны к кадрам исходника).
import { useEditor } from '../store/editor'
import { claimClipboard } from './systemClipboard'
import { joinProps, withFreshKeys } from './anim'
import { animFrames } from './enterExit'
import { behaviorSeed } from './behaviors'
import { cloneTree, shiftTrees } from './groups'
import { isSubtitleFolder, splitFolder } from './subtitles'
import { clearKeyClipboard } from './keys'
import { retimeClip } from './retime'
import { pickColor } from './objectColors'
import { canCut, clipEnd, hasSource, newId, projectDuration, srcEnd, srcTime } from './project'
import { ancestors, childLimits, effectiveLocked, growParents, withDescendants } from './tree'
import { EPS, firstFree, fits, focusRows, neighbors, normalize, siblingRows, toNewTrack, trackIds, trackIndex } from './tracks'
import { frameStart, snapToFrame } from './timecode'
import { sanitizeLinks } from './transform'
import { remapMattes } from './matte'
import { remapAdjustScopes } from './adjustScope'
import {
  clearClipboardMasks,
  commitClip,
  copyForClipboard,
  forkSubjects,
  joinSubjects,
  pasteSubjects,
  syncClipSubjects,
  type SubjectsCopy,
} from './engine'
import { duplicateClip, muteIfOverlaps, removeClip } from './edit'
import { combineClips } from './compound'
import { playback } from './playback'
import type { Clip, GroupClip } from './types'

const st = () => useEditor.getState()
const fps = () => st().project.fps || 30
const frame = () => 1 / fps()
const q = (t: number) => snapToFrame(t, fps())
const clipById = (id: string) => st().clips.find((c) => c.id === id)
/** Кадр под плейхедом — граница, по которой режем */
const playheadCut = () => frameStart(st().time, fps())
const seekTo = (t: number) => playback.seek(Math.max(0, t) + 1e-4)

/** Клипы, которые плейхед (момент t) режет пополам. Заблокированные не трогаем. */
const crossing = (t: number) => {
  const clips = st().clips
  const across = (c: Clip) => c.start < t - EPS && clipEnd(c) > t + EPS
  // Содержимое режется вместе со своей группой
  return clips.filter((c) => c.kind !== 'null' && across(c) && !effectiveLocked(clips, c) && !ancestors(clips, c).some(across))
}

/** Видеослоям — досчитать вырез на новых кадрах; всем — обновить <video> под слои. */
function finish(ids: Iterable<string>) {
  playback.syncClips()
  const clips = st().clips
  const done = new Set<string>()
  for (const id of ids) {
    const c = clipById(id)
    if (!c) continue
    for (const x of withDescendants(clips, c)) {
      if (!canCut(x) || done.has(x.id)) continue
      done.add(x.id)
      commitClip(x.id)
    }
  }
}

/** Заменить клип его изменённой версией (время), объекты выреза подгоняются. */
function replaceClip(p: Clip) {
  useEditor.setState((s) => ({ clips: normalize(s.clips.map((c) => (c.id === p.id ? p : c))) }))
  if (canCut(p)) syncClipSubjects(p.id)
}

/** Сдвинуть клипы дорожек tracks (null — всех), начинающиеся не раньше t, на d секунд. Дорожки с замком стоят на месте. */
export function shiftAfter(tracks: Set<string> | null, t: number, d: number, except?: string) {
  useEditor.setState((s) => {
    const frozen = new Set(s.clips.filter((c) => effectiveLocked(s.clips, c)).map((c) => c.track))
    // tracks не заданы — двигаем верхний уровень: содержимое групп едет вместе с ними
    const moved = s.clips.filter((c) => (tracks ? tracks.has(c.track) : !c.parent) && !frozen.has(c.track) && c.id !== except && c.start >= t - EPS)
    return { clips: shiftTrees(s.clips, moved.map((c) => c.id), d) }
  })
}

/**
 * Часть клипа на отрезке [a, b) таймлайна. Время исходника и шкала ключей сдвигаются так, чтобы кадры части
 * были теми же, что и в целом клипе: все ключи остаются, те, что вне части, лежат в запасе и участвуют в интерполяции.
 */
export function piece<T extends Clip>(c: T, a: number, b: number, id: string = c.id): T {
  const s = Math.max(c.start, a)
  const e = Math.min(clipEnd(c), b)
  const p: Clip = { ...c, id, start: s, duration: Math.max(0, e - s), animIn: c.animIn + Math.round((s - c.start) * fps()) }
  if (p.kind === 'text' && p.counter) p.counter = { ...p.counter, seed: p.counter.seed ?? behaviorSeed(c.id) }
  if (p.kind === 'video' && p.reframe) p.reframe = { ...p.reframe, sourceRange: p.reframe.sourceRange ?? [p.srcIn, p.srcIn + c.duration * p.speed] }
  if (p.kind === 'group' && p.carousel && c.kind === 'group') {
    const [enter, exit] = animFrames(c, fps()), motionSpan = p.carousel.motionSpan ?? c.animIn / fps() + c.duration
    p.carousel = { ...p.carousel, motionSpan }
    if (c.enter && s > c.start) p.carousel.cutEnter = (c.animIn + enter) / fps()
    if (c.exit && e < clipEnd(c)) p.carousel.cutExit = motionSpan - c.duration + (exit - c.animIn) / fps()
  }
  if (hasSource(p) && hasSource(c)) p.srcIn = srcTime(c, s)
  return p as T
}

// ---------------- разрезать / склеить ----------------

/** Разрезать клип в момент t (по границе кадра). Возвращает id правой части или null. */
export function splitClip(id: string, t: number): string | null {
  const c = clipById(id)
  if (!c || c.kind === 'null') return null
  t = q(t)
  if (t <= c.start + frame() / 2 || t >= clipEnd(c) - frame() / 2) return null
  if (effectiveLocked(st().clips, c)) return null
  // Внутренние края теряют анимацию и затухание звука, как в монтажках: на стыке звук идёт подряд
  const inner = (side: 'fadeIn' | 'fadeOut') => (hasSource(c) ? { [side]: 0 } : {})
  const left = { ...piece(c, c.start, t), exit: null, ...inner('fadeOut') } as Clip
  // Часть — тот же объект и тот же цвет, но свои ключи: выделяются отдельно от левой части
  const right = withFreshKeys({ ...piece(c, t, clipEnd(c), newId(c.kind[0])), enter: null, ...inner('fadeIn') } as Clip)
  // Папка субтитров режется по словам: фраза на стыке делится по слову, а не пополам по тексту
  if (isSubtitleFolder(c)) {
    useEditor.setState((s) => ({ clips: splitFolder(s.clips, c, t, left as GroupClip, right as GroupClip, s.project) }))
    return right.id
  }
  // Группа: режутся и дети на границе; дети целиком после границы уходят к правой части. Строки содержимого части делят
  const kids = c.kind === 'group' ? [...(trackIndex(st().clips).kids.get(id) ?? [])] : []
  useEditor.setState((s) => ({ clips: s.clips.flatMap((x) => (x.id === id ? [left, right] : [x])) }))
  for (const k of kids) {
    if (k.start < t - EPS && clipEnd(k) > t + EPS) {
      const rid = splitClip(k.id, t)
      if (rid) moveToParent(rid, right.id)
    } else if (k.start >= t - EPS) moveToParent(k.id, right.id)
  }
  useEditor.setState((s) => ({ clips: normalize(s.clips) }))
  if (canCut(c)) forkSubjects(id, right.id)
  return right.id
}

/** Сменить родителя без компенсации: часть той же группы, координаты те же. */
function moveToParent(id: string, parent: string) {
  useEditor.setState((s) => ({ clips: s.clips.map((c) => (c.id === id ? { ...c, parent } : c)) }))
}

/**
 * ⌘B: разрезать по плейхеду. Выбранный слой (если он под плейхедом), иначе — все слои под плейхедом.
 * Выделение переходит на часть под плейхедом.
 */
export function splitAtPlayhead(all = false) {
  const s = st()
  const t = playheadCut()
  // Выделенные слои под плейхедом (и внутри групп), а если таких нет — все слои под плейхедом
  const chosen = st().clips.filter((c) => s.selection.includes(c.id) && !effectiveLocked(st().clips, c) && c.start < t - EPS && clipEnd(c) > t + EPS)
  const targets = !all && chosen.length ? chosen : crossing(t)
  const touched: string[] = []
  const nextSel = new Map<string, string>()
  for (const c of targets) {
    const r = splitClip(c.id, t)
    if (!r) continue
    touched.push(c.id, r)
    if (s.selection.includes(c.id)) nextSel.set(c.id, r)
  }
  if (nextSel.size) st().setSelection(s.selection.map((id) => nextSel.get(id) ?? id))
  finish(touched)
  return touched.length > 0
}

/** Лезвие: разрезать клип (или все клипы, если all) в момент t. */
export function splitAt(t: number, clipId: string | null, all = false) {
  t = q(t)
  const targets = all || !clipId ? crossing(t).map((c) => c.id) : [clipId]
  const touched: string[] = []
  for (const id of targets) {
    const r = splitClip(id, t)
    if (r) touched.push(id, r)
  }
  finish(touched)
}

/** Можно ли склеить два соседних клипа обратно в один (b идёт сразу за a, исходник продолжается). */
export function canJoin(a: Clip, b: Clip) {
  if (a.id === b.id || a.track !== b.track || Math.abs(clipEnd(a) - b.start) > frame() / 2) return false
  // Содержимое разных частей группы склеивается вместе с самой группой, а не отдельно: иначе ушло бы за окно части
  if (a.parent !== b.parent || a.link !== b.link) return false
  if (Object.keys(a.props).some(path => !!a.props[path].split !== !!b.props[path]?.split) || Object.keys(b.props).some(path => !!b.props[path].split !== !!a.props[path]?.split)) return false
  // Разные стеки эффектов не склеить в один
  if (a.effects.map((e) => e.id).join() !== b.effects.map((e) => e.id).join()) return false
  if (a.effects.some((e, i) => JSON.stringify([e.data, e.vignetteFrom, e.front]) !== JSON.stringify([b.effects[i].data, b.effects[i].vignetteFrom, b.effects[i].front]))) return false
  // И разные маски: их числа склеиваются как свойства, а сам список — нет
  if (JSON.stringify([a.masks, a.effects.map((e) => e.masks), a.matteFrom]) !== JSON.stringify([b.masks, b.effects.map((e) => e.masks), b.matteFrom])) return false
  // И разные режимы наложения: картинка одной из частей изменилась бы
  if (a.blend !== b.blend) return false
  // Исходник продолжается с той же скоростью и тем же тоном
  const runs = hasSource(a) && hasSource(b) && a.assetId === b.assetId && a.speed === b.speed && a.keepPitch === b.keepPitch && Math.abs(srcEnd(a) - b.srcIn) < (frame() / 2) * a.speed
  if (a.kind === 'video' && b.kind === 'video') {
    // Звук у частей должен быть одинаково на месте (или одинаково убран)
    return runs && a.noAudio === b.noAudio
  }
  if (a.kind === 'audio' && b.kind === 'audio') return runs
  if (a.kind === 'image' && b.kind === 'image') return a.assetId === b.assetId
  if (a.kind === 'text' && b.kind === 'text') return a.text === b.text
  // Части одной фигуры и одной группы: тот же цвет и название
  if (a.kind === 'shape' && b.kind === 'shape') return a.color === b.color && a.name === b.name
  if (a.kind === 'line' && b.kind === 'line') return a.color === b.color && a.name === b.name && a.cap === b.cap && JSON.stringify(a.heads) === JSON.stringify(b.heads) && JSON.stringify(a.path) === JSON.stringify(b.path)
  if (a.kind === 'group' && b.kind === 'group') return a.color === b.color && a.name === b.name
  if (a.kind === 'light' && b.kind === 'light') return a.color === b.color && a.name === b.name && a.lightType === b.lightType
  if (a.kind === 'adjust' && b.kind === 'adjust') return a.color === b.color && a.name === b.name && a.scope === b.scope && a.scopeTrack === b.scopeTrack && a.area === b.area
  if (a.kind === 'mask' && b.kind === 'mask') return a.color === b.color && a.name === b.name
  return false
}



/** Сосед, с которым клип можно склеить: сначала справа, потом слева. */
export function joinPartner(id: string): [Clip, Clip] | null {
  const c = clipById(id)
  if (!c) return null
  const { prev, next } = neighbors(st().clips, c)
  if (next && canJoin(c, next)) return [c, next]
  if (prev && canJoin(prev, c)) return [prev, c]
  return null
}

/** Склеить два соседних клипа в один (левый поглощает правый). */
export function joinPair(aId: string, bId: string) {
  const a = clipById(aId)
  const b = clipById(bId)
  if (!a || !b || !canJoin(a, b)) return false
  // Ключи левой части до стыка плюс ключи правой от стыка: запас каждой части снова становится видимым у другой
  const merged = { ...a, duration: q(clipEnd(b) - a.start), exit: b.exit, ...(hasSource(b) ? { fadeOut: b.fadeOut, srcOut: b.srcOut } : {}), props: joinProps(a, b, fps()) } as Clip
  if (merged.kind === 'group' && merged.carousel && b.kind === 'group' && b.carousel) {
    // Уход берётся с внешнего края правой части. Целая папка снова следует длине клипа.
    const car = { ...merged.carousel, cutExit: b.carousel.cutExit }
    if (car.motionSpan && !merged.animIn && Math.abs(merged.duration - car.motionSpan) < EPS) delete car.motionSpan
    merged.carousel = car
  }
  if (canCut(a)) joinSubjects(a.id, b.id)
  useEditor.setState((s) => ({
    // Содержимое правой части группы переходит к левой
    clips: s.clips.filter((c) => c.id !== b.id).map((c) => {
      const x = c.id === a.id ? merged : c
      return x.parent === b.id || x.link === b.id ? { ...x, parent: x.parent === b.id ? a.id : x.parent, link: x.link === b.id ? a.id : x.link } : x
    }),
    selection: [...new Set(s.selection.map((x) => (x === b.id ? a.id : x)))],
  }))
  if (a.kind === 'group') {
    // Части содержимого у стыка снова становятся одним клипом
    const seam = clipEnd(a)
    const kids = trackIndex(st().clips).kids.get(a.id) ?? []
    for (const x of kids) {
      if (Math.abs(clipEnd(x) - seam) > frame() / 2) continue
      const y = kids.find((k) => k.track === x.track && Math.abs(k.start - seam) < frame() / 2)
      if (y) joinPair(x.id, y.id)
    }
  }
  if (canCut(a)) syncClipSubjects(a.id)
  finish([a.id])
  return true
}

/**
 * ⌘J: несколько выделенных — соединить в один клип (склеить обратно или составной клип); один — склеить с соседом;
 * без выделения — части, стык которых под плейхедом.
 */
export function joinSelected() {
  const s = st()
  if (s.selection.length > 1) return !!combineClips(s.selection)
  if (s.selection.length) {
    const pair = joinPartner(s.selection[s.selection.length - 1])
    return pair ? joinPair(pair[0].id, pair[1].id) : false
  }
  const t = playheadCut()
  let done = false
  for (const c of s.clips) {
    if (Math.abs(clipEnd(c) - t) > frame() / 2) continue
    const next = s.clips.find((x) => x.track === c.track && Math.abs(x.start - t) < frame() / 2)
    if (next && joinPair(c.id, next.id)) done = true
  }
  return done
}

// ---------------- удалить / обрезать ----------------

/** Удалить клип; ripple — сомкнуть: всё, что дальше на его дорожке, сдвигается на его место. */
export function deleteClip(id: string, ripple: boolean) {
  const c = clipById(id)
  if (!c || effectiveLocked(st().clips, c)) return
  removeClip(id)
  if (ripple) shiftAfter(new Set([c.track]), clipEnd(c), -c.duration)
}

/** Удалить несколько клипов. */
export function deleteClips(ids: string[], ripple: boolean) {
  for (const id of [...ids]) deleteClip(id, ripple)
}

/** Пустое место на дорожке в момент t: [a, b). null — там клип или дальше ничего нет. */
export function gapAt(track: string, t: number): { a: number; b: number } | null {
  const list = st()
    .clips.filter((c) => c.track === track)
    .sort((x, y) => x.start - y.start)
  let a = 0
  for (const c of list) {
    if (c.start > t + EPS) return c.start - a > EPS ? { a, b: c.start } : null
    a = Math.max(a, clipEnd(c))
    if (t < a - EPS) return null
  }
  return null
}

/** Убрать пустоту на дорожке: всё, что правее, сдвигается влево. */
export function closeGap(track: string, t: number) {
  const g = gapAt(track, t)
  if (g) shiftAfter(new Set([track]), g.b, -(g.b - g.a))
}

/**
 * Q / W: убрать у клипа всё до плейхеда (start) или после него (end) и сомкнуть дорожку.
 * Выбранный клип (если он под плейхедом), иначе — все клипы под плейхедом.
 */
export function trimToPlayhead(side: 'start' | 'end') {
  const s = st()
  const t = playheadCut()
  const chosen = st().clips.filter((c) => s.selection.includes(c.id) && !effectiveLocked(st().clips, c) && c.start < t - EPS && clipEnd(c) > t + EPS)
  const targets = chosen.length ? chosen : crossing(t)
  if (!targets.length) return false
  let seek: number | null = null
  for (const c of targets) {
    const end = clipEnd(c)
    if (side === 'start') {
      const p = piece(c, t, end)
      p.start = c.start
      replaceClip(p)
      shiftAfter(new Set([c.track]), end, -(t - c.start), c.id)
      seek = seek === null ? c.start : Math.min(seek, c.start)
    } else {
      replaceClip(piece(c, c.start, t))
      shiftAfter(new Set([c.track]), end, -(end - t), c.id)
    }
  }
  // Q: плейхед встаёт туда, где теперь тот же кадр
  if (seek !== null) seekTo(seek)
  finish(targets.map((c) => c.id))
  return true
}

/** Сдвинуть клип по времени: группу — вместе с содержимым; ребёнок при этом растит свои группы. */
export function moveClipTime(id: string, start: number) {
  const c = clipById(id)
  if (!c) return
  const limits = childLimits(st().clips, c)
  let s = Math.min(limits.max - c.duration, Math.max(limits.min, start))
  // Фокус камеры упирается в соседний фокус строки, как при перетаскивании
  if (c.kind === 'focus') {
    const { prev, next } = neighbors(st().clips, c)
    s = Math.max(prev ? clipEnd(prev) : 0, Math.min(s, (next ? next.start : Infinity) - c.duration))
  }
  useEditor.setState((x) => ({ clips: growParents(shiftTrees(x.clips, [id], s - c.start), id, fps()) }))
}

/** ⌥←/→ для всех выделенных: сдвиг без наезда на соседей, не входящих в выделение. */
export function nudgeClips(ids: string[], frames: number) {
  const s = st()
  const list = ids.map(clipById).filter((c): c is Clip => !!c && !effectiveLocked(s.clips, c))
  // Выделенное внутри выделенной группы едет вместе с ней
  const set = new Set(list.map((c) => c.id))
  const tops = list.filter((c) => !ancestors(s.clips, c).some((a) => set.has(a.id)))
  let d = frames * frame()
  for (const c of tops) {
    const others = s.clips.filter((x) => x.track === c.track && !set.has(x.id) && x.id !== c.id)
    for (const o of others) {
      if (clipEnd(o) <= c.start + EPS) d = Math.max(d, clipEnd(o) - c.start)
      if (o.start >= clipEnd(c) - EPS) d = Math.min(d, o.start - clipEnd(c))
    }
    d = Math.max(d, -c.start)
  }
  if (Math.abs(d) <= EPS) return
  useEditor.setState((x) => {
    let out = shiftTrees(x.clips, tops.map((c) => c.id), d)
    for (const c of tops) out = growParents(out, c.id, fps())
    return { clips: out }
  })
}

/**
 * [ и ] (как в AE): начало или конец каждого выделенного слоя — на кадр под плейхедом, у каждого своё.
 * Конец встаёт после этого кадра: кадр под плейхедом остаётся последним кадром слоя. Наехавший уходит на новую строку.
 */
export function alignToPlayhead(ids: string[], edge: 'start' | 'end') {
  const s = st()
  const list = ids.map(clipById).filter((c): c is Clip => !!c && !effectiveLocked(s.clips, c))
  const set = new Set(list.map((c) => c.id))
  const tops = list.filter((c) => !ancestors(s.clips, c).some((a) => set.has(a.id)))
  if (!tops.length) return false
  const t = frameStart(s.time, fps())
  for (const c of tops) moveClipTime(c.id, edge === 'start' ? t : t + frame() - c.duration)
  for (const c of tops) settleClip(c.id)
  return true
}

/** Если клип после правки времени наехал на соседа — переносим его на новую дорожку над своей. */
export function settleClip(id: string) {
  const c = clipById(id)
  if (!c || fits(st().clips, c.track, c.start, clipEnd(c), c.id)) return
  useEditor.setState((s) => ({ clips: toNewTrack(s.clips, [id]).clips }))
}

/** Вынести клип на свою дорожку (прямо над текущей). */
export function detachClip(id: string) {
  useEditor.setState((s) => ({ clips: toNewTrack(s.clips, [id]).clips }))
}

// ---------------- отрезок I / O ----------------

export const projectEnd = () => projectDuration(st().clips)

export function setRange(a: number, b: number) {
  a = Math.max(0, q(a))
  b = q(b)
  if (b - a < frame() / 2) b = a + frame()
  useEditor.setState({ range: { a, b } })
}

export const clearRange = () => useEditor.setState({ range: null })

/** I: начало отрезка — кадр под плейхедом (он входит в отрезок). */
export function markIn(t = st().time) {
  const a = frameStart(t, fps())
  const r = st().range
  let b = r?.b ?? Math.max(projectEnd(), a + frame())
  if (b <= a + EPS) b = Math.max(projectEnd(), a + frame())
  setRange(a, b)
}

/** O: конец отрезка — после кадра под плейхедом (он тоже входит). */
export function markOut(t = st().time) {
  const b = frameStart(t, fps()) + frame()
  const r = st().range
  let a = r?.a ?? 0
  if (a >= b - EPS) a = 0
  setRange(a, b)
}

/** X: отрезок — ровно выбранный клип. */
export function markClip(id?: string) {
  const list = (id ? [id] : st().selection).map(clipById).filter((c): c is Clip => !!c)
  if (list.length) setRange(Math.min(...list.map((c) => c.start)), Math.max(...list.map(clipEnd)))
}

/** На какие дорожки действует отрезок: дорожки выделенных слоёв, а если ничего не выделено — все. */
export function rangeTracks(): Set<string> | null {
  const list = st().selection.map(clipById).filter((c): c is Clip => !!c)
  return list.length ? new Set(list.map((c) => c.track)) : null
}

/**
 * Удалить кусок [a, b) у слоёв отрезка. ripple — сомкнуть: всё, что правее, сдвигается влево,
 * части по краям куска встают встык.
 */
export function removeRange(ripple: boolean) {
  const r = st().range
  if (!r) return false
  const a = q(r.a)
  const b = q(r.b)
  if (b - a < frame() / 2) return false
  const { touched } = cutSpan(a, b, rangeTracks(), ripple)
  useEditor.setState({ range: null })
  if (ripple) seekTo(a)
  finish(touched)
  return true
}

/** Что осталось у стыка после cutSpan: части, кончающиеся на a, и части, начинавшиеся на b. */
export interface SpanEdges {
  left: string[]
  right: string[]
  touched: Set<string>
}

/**
 * Ядро удаления куска [a, b) (по кадрам) на дорожках tracks (null — все, группы целиком), без отметок, плейхеда и
 * досчёта выреза: им пользуется и черновой монтаж. Вызывающий сам зовёт finishCuts(touched).
 */
export function cutSpan(a: number, b: number, tracks: Set<string> | null, ripple: boolean): SpanEdges {
  const edges: SpanEdges = { left: [], right: [], touched: new Set() }
  // Группы — целиком: содержимое идёт вместе с ними
  const clips = st().clips
  const ids = clips.filter((c) => c.kind !== 'null' && !effectiveLocked(clips, c) && (tracks ? tracks.has(c.track) : !c.parent) && c.start < b - EPS && clipEnd(c) > a + EPS).map((c) => c.id)
  for (const id of ids) {
    const c = clipById(id)
    if (!c) continue
    const keepLeft = c.start < a - EPS
    const keepRight = clipEnd(c) > b + EPS
    if (keepLeft && keepRight) {
      const mid = splitClip(id, a)
      const rest = mid && splitClip(mid, b)
      if (mid) removeClip(mid)
      edges.touched.add(id)
      edges.left.push(id)
      if (rest) {
        edges.touched.add(rest)
        edges.right.push(rest)
      }
    } else if (keepLeft) {
      replaceClip(piece(c, c.start, a))
      edges.touched.add(id)
      edges.left.push(id)
    } else if (keepRight) {
      replaceClip(piece(c, b, clipEnd(c)))
      edges.touched.add(id)
      edges.right.push(id)
    } else removeClip(id)
  }
  if (ripple) shiftAfter(tracks, b, -(b - a))
  return edges
}

/** Досчитать вырез у разрезанных видеослоёв и обновить <video>: после одной или нескольких cutSpan. */
export const finishCuts = (ids: Iterable<string>) => finish(ids)

// ---------------- буфер обмена ----------------

interface ClipboardItem {
  /** Корень копии */
  clip: Clip
  /** Всё дерево на момент копирования: корень и содержимое */
  tree: Clip[]
  /** Смещение от начала скопированного куска, с */
  offset: number
  /** Вырез у видеослоёв дерева, по id */
  subjects: Map<string, SubjectsCopy>
}

/** fps — на какой частоте скопировали: ключи и animIn в её кадрах */
let clipboard: { items: ClipboardItem[]; span: number; fps: number } | null = null
let clipTag = 0

export const hasClipboard = () => !!clipboard
export const clearClipboard = () => {
  clipboard = null
}
/** Слои в буфере: их файлы ещё понадобятся при вставке. */
export const clipboardClips = () => clipboard?.items.flatMap((x) => [x.clip, ...x.tree]) ?? []

function clipboardItem(c: Clip, offset: number, tag: string, root?: Clip): ClipboardItem {
  const clips = st().clips
  const original = clipById(c.id) ?? c
  const list = withDescendants(clips, original)
  const subjects = new Map<string, SubjectsCopy>()
  for (const x of list) {
    if (!canCut(x)) continue
    const sub = copyForClipboard(x.id, tag)
    if (sub) subjects.set(x.id, sub)
  }
  return { clip: root ?? c, tree: list, offset, subjects }
}

/** Скопировать кусок [a, b) у слоёв отрезка (или у всех слоёв). */
export function copyRange() {
  const s = st()
  if (!s.range) return false
  const a = q(s.range.a)
  const b = q(s.range.b)
  const tracks = rangeTracks()
  const src = s.clips.filter((c) => (tracks ? tracks.has(c.track) : !c.parent) && c.start < b - EPS && clipEnd(c) > a + EPS)
  if (!src.length) return false
  clearKeyClipboard()
  clearClipboardMasks()
  const tag = String(++clipTag)
  clipboard = { items: src.map((c) => clipboardItem(c, Math.max(c.start, a) - a, tag, piece(c, a, b))), span: b - a, fps: fps() }
  claimClipboard(src.map((c) => c.name).join(', '))
  return true
}

/** Скопировать клипы целиком (с вырезом и со всем содержимым групп). */
export function copyClips(ids: string[]) {
  const clips = st().clips
  const list = ids.map(clipById).filter((c): c is Clip => !!c)
  const set = new Set(list.map((c) => c.id))
  // Выделенное внутри выделенной группы и так копируется с ней
  const tops = list.filter((c) => !ancestors(clips, c).some((a) => set.has(a.id)))
  if (!tops.length) return false
  clearKeyClipboard()
  clearClipboardMasks()
  const tag = String(++clipTag)
  const from = Math.min(...tops.map((c) => c.start))
  const to = Math.max(...tops.map(clipEnd))
  // Порядок в стопке сохраняется при вставке
  const order = new Map(clips.map((c, i) => [c.id, i]))
  tops.sort((a, b) => order.get(a.id)! - order.get(b.id)!)
  clipboard = { items: tops.map((c) => clipboardItem(c, c.start - from, tag)), span: to - from, fps: fps() }
  claimClipboard(tops.map((c) => c.name).join(', '))
  return true
}

export const copyClip = (id: string) => copyClips([id])

/** ⌘C: отрезок I/O (у его слоёв), иначе выделенные клипы. */
export function copySelection() {
  const s = st()
  if (s.range) return copyRange()
  return s.selection.length ? copyClips(s.selection) : false
}

/** ⌘X: скопировать и убрать (без сдвига — остаётся пустота, как в монтажках). */
export function cutSelection() {
  const s = st()
  if (s.range) return copyRange() && removeRange(false)
  if (!s.selection.length || !copyClips(s.selection)) return false
  deleteClips(s.selection, false)
  return true
}

/** Раздвинуть все дорожки в момент t на d секунд (клипы под плейхедом разрезаются). */
function insertGap(t: number, d: number) {
  for (const c of crossing(t)) splitClip(c.id, t)
  shiftAfter(null, t, d)
}

/**
 * ⌘V: вставить с плейхеда. Один клип — на дорожку выбранного слоя, иначе — на ту, откуда скопирован;
 * если там занято — на новую дорожку над ней. Группа вставляется со всем содержимым: новые id, новые строки, новые цвета.
 * insert (⇧⌘V) — сначала раздвинуть ролик на длину куска.
 */
export function paste(insert = false, at?: { t: number; track: string }) {
  if (!clipboard) return false
  // Частоту сменили после копирования: копия живёт в кадрах прежней
  if (clipboard.fps !== fps()) {
    const from = clipboard.fps
    const to = (c: Clip) => retimeClip(c, from, fps())
    clipboard = { ...clipboard, fps: fps(), items: clipboard.items.map((it) => ({ ...it, clip: to(it.clip), tree: it.tree.map(to) })) }
  }
  const cb = clipboard
  const t = at ? q(at.t) : playheadCut()
  const selId = st().selection[st().selection.length - 1]
  const sel = at ? ({ track: at.track } as Clip) : selId ? clipById(selId) : undefined
  if (insert) insertGap(t, cb.span)
  const groups = new Map<string, ClipboardItem[]>()
  for (const it of cb.items) {
    const g = groups.get(it.clip.track)
    if (g) g.push(it)
    else groups.set(it.clip.track, [it])
  }
  const pasted: string[] = []
  const finishIds: string[] = []
  const copies = new Map<string, string>()
  for (const [from, items] of groups) {
    const clips = st().clips
    const pref = cb.items.length === 1 && sel ? sel.track : from
    const exists = clips.some((c) => c.track === pref)
    // Фокус камеры — на строку фокуса уровня, в первое свободное место: второй строки фокуса не бывает
    const focusRow = exists && items.every((it) => it.clip.kind === 'focus') ? focusRows(clips, pref).at(-1)?.id : undefined
    const free = !!focusRow || (exists && items.every((it) => fits(clips, pref, q(t + it.offset), q(t + it.offset) + it.clip.duration)))
    // Занято — новая дорожка прямо над той, откуда копировали (или поверх всех)
    const track = focusRow ?? (free ? pref : newId('k'))
    const parent = exists ? (clips.find((c) => c.track === pref)?.parent ?? null) : null
    const placed: Clip[] = []
    for (const it of items) {
      const pool = [...clips, ...placed]
      // Корень копии — кусок отрезка или клип целиком; содержимое — как было, сдвинутое на то же время
      const treeRoot = it.tree[it.tree.length - 1]
      const at = q(t + it.offset)
      const start = focusRow ? firstFree(pool.filter((x) => x.track === focusRow), { ...it.clip, start: at }) : at
      const tree = it.tree.map((c) => (c.id === treeRoot.id ? ({ ...it.clip, id: c.id } as Clip) : c))
      const { clips: list, ids } = cloneTree(tree, tree[tree.length - 1], { start, track, parent })
      for (const [fromId, toId] of ids) copies.set(fromId, toId)
      for (const c of list) {
        const near = pool.filter((x) => x.track === c.track)
        if (near.some((x) => x.color === c.color)) c.color = pickColor(pool, near)
        placed.push(c)
        pool.push(c)
      }
      pasted.push(ids.get(treeRoot.id)!)
      for (const [oldId, sub] of it.subjects) {
        const nid = ids.get(oldId)
        if (nid) pasteSubjects(sub, nid)
      }
      finishIds.push(...ids.values())
    }
    const rank = free
      ? trackIds(clips)
      : (exists ? siblingRows(clips, pref).map((r) => r.id) : trackIndex(clips).roots.map((r) => r.id)).flatMap((id) => (id === pref ? [id, track] : [id]))
    useEditor.setState({ clips: normalize([...clips, ...placed], free || exists ? rank : [...rank, track]) })
  }
  if (pasted.length) {
    const added = new Set(copies.values())
    const clips = st().clips.map(c => {
      if (!added.has(c.id)) return c
      const link = c.link ? copies.get(c.link) ?? c.link : null
      return { ...c, link, ...(c.kind === 'group' && c.carousel?.lineId ? { carousel: { ...c.carousel, lineId: copies.get(c.carousel.lineId) ?? c.carousel.lineId } } : {}) }
    })
    useEditor.setState({ clips: remapAdjustScopes(remapMattes(sanitizeLinks(clips), copies), copies), selection: pasted, keySelection: new Set() })
    // Внутри группы копия растит группу
    useEditor.setState((s) => {
      let out = s.clips
      for (const id of pasted) out = growParents(out, id, fps())
      return { clips: out }
    })
  }
  // Вставили видео поверх другого видео — звук копии выключаем (один раз скажем об этом)
  let muted = false
  for (const id of finishIds) muted = muteIfOverlaps(id, !muted) || muted
  finish(finishIds)
  return pasted.length > 0
}

/** ⌥ + перетаскивание клипа: копия на новой дорожке прямо над ним; тянуть дальше будем её. */
export function duplicateForDrag(id: string) {
  // Звук решим, когда копию отпустят: легла поверх другого видео — без звука, отдельно — со звуком
  return duplicateClip(id, false)
}

/** ⌥-копию отпустили: звук как у оригинала, но если она поверх другого видео — выключен. */
export function settleDragCopy(id: string, original: Clip) {
  if (!hasSource(original) || original.muted) return
  st().updateClip(id, { muted: false })
  muteIfOverlaps(id)
}

// ---------------- переходы по монтажу ----------------

/** Точки монтажа: края клипов и отрезка, начало ролика. */
export function editPoints() {
  const s = st()
  const pts = new Set<number>([0])
  for (const c of s.clips) {
    pts.add(q(c.start))
    pts.add(q(clipEnd(c)))
  }
  if (s.range) {
    pts.add(q(s.range.a))
    pts.add(q(s.range.b))
  }
  return [...pts].sort((a, b) => a - b)
}

/** ↑ / ↓: к предыдущей / следующей точке монтажа. */
export function jumpEdit(dir: 1 | -1) {
  const t = playheadCut()
  const pts = editPoints()
  const target = dir > 0 ? pts.find((p) => p > t + EPS) : pts.findLast((p) => p < t - EPS)
  if (target !== undefined) {
    playback.pause()
    seekTo(target)
  }
}
