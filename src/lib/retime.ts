/// Смена частоты кадров сохраняет время, а не номера кадров: момент ключа в секундах тот же, ролик играет с той же скоростью.
/// Всё, что хранится в кадрах проекта, пересчитывается здесь: новые данные в кадрах добавлять сюда же.
/// Не трогаем: маски и Subject (кадры исходного файла), кривые ключей (нормированы), shutterAngle (это угол).
import { retimeTracking } from './cameraKeys'
import { clipEnd, hasSource, sourceDuration } from './project'
import { snapToFrame } from './timecode'
import { retimeSubtitles } from './subtitles'
import type { MarkRange } from '../store/editor'
import { MAX_TRAIL_FRAMES, type Asset, type Clip, type Key, type Project } from './types'

/** Убирает шум деления: 0,30000000000000004 с · 30 к/с это кадр 9 */
const clean = (x: number) => Math.round(x * 1e6) / 1e6

/** Границы клипа на новой сетке, кадры ролика. Клипы встык остаются встык, потому что у них одна граница и одно округление. */
type Span = [number, number]

const spanOf = (c: Clip, to: number): Span => {
  const a = Math.round(clean(c.start * to))
  return [a, Math.max(a + 1, Math.round(clean(clipEnd(c) * to)))]
}

/** Границы всех клипов. Клип короче нового кадра занимает целый кадр и отодвигает соседа по дорожке, иначе они наедут друг на друга. */
function clipSpans(clips: Clip[], to: number): Map<string, Span> {
  const spans = new Map<string, Span>()
  const last = new Map<string, number>()
  for (const c of [...clips].sort((x, y) => x.start - y.start)) {
    const [a0, b0] = spanOf(c, to)
    const a = Math.max(a0, last.get(c.track) ?? a0)
    const b = Math.max(b0, a + 1)
    spans.set(c.id, [a, b])
    last.set(c.track, b)
  }
  return spans
}

/** Ключи в новых кадрах. Попавшие на один кадр: остаётся последний, с этого момента действует его значение. */
function keysOnGrid(keys: Key[], at: (f: number) => number): Key[] {
  const out: Key[] = []
  for (const k of keys) {
    const f = at(k.f)
    if (out[out.length - 1]?.f === f) out.pop()
    out.push({ ...k, f })
  }
  return out
}

/** Один клип на новой частоте. span и assets задаёт весь проект: границы с учётом соседей и длина файла. */
export function retimeClip<C extends Clip>(c: C, from: number, to: number, span: Span = spanOf(c, to), assets: Record<string, Asset> = {}): C {
  const [a, b] = span
  // Кадр 0 шкалы слоя в кадрах ролика. Округляем положение в ролике, а не номер ключа:
  // ключи одного момента на разных слоях и в частях разреза попадают на один кадр, ошибка не больше половины нового кадра
  const zero = clean(c.start * from - c.animIn)
  const zero2 = Math.round((zero * to) / from)
  const oldEnd = clean(clipEnd(c) * from)
  // Ключ, который был виден в клипе, не уходит за его конец: последний кадр анимации остаётся на экране
  const at = (f: number) => {
    const abs = zero + f
    const next = Math.round((abs * to) / from)
    return (abs < oldEnd ? Math.min(next, b - 1) : next) - zero2
  }
  let props = c.props
  for (const path in c.props) {
    const p = c.props[path]
    if (!p.keys.length) continue
    if (props === c.props) props = { ...c.props }
    props[path] = { ...p, keys: keysOnGrid(p.keys, at) }
  }
  const animations = Object.fromEntries((['enter', 'exit'] as const).map((edge) => [edge, c[edge] ? { ...c[edge], frames: c[edge].frames > 0 ? Math.max(1, Math.round(c[edge].frames * to / from)) : 0 } : null]))
  const out = { ...c, ...animations, start: a / to, duration: (b - a) / to, animIn: a - zero2, props }
  if (hasSource(c) && hasSource(out)) {
    // Начало сдвинулось на сетку: исходник сдвигается на столько же, иначе картинка и звук разъедутся с ключами и соседями
    out.srcIn = Math.max(0, c.srcIn + clean(a / to - c.start))
    const len = sourceDuration(assets[c.assetId])
    if (len !== null) out.duration = Math.max(1 / to, Math.min(out.duration, len - out.srcIn))
  }
  return out
}

export interface Retimed {
  clips: Clip[]
  project: Project
}

/** Весь проект на новой частоте. Чистая функция; setFps применяет результат одним шагом истории. */
export function retimeProject(clips: Clip[], project: Project, next: number, assets: Record<string, Asset> = {}): Retimed {
  const from = project.fps || 30
  const spans = clipSpans(clips, next)
  const trail = project.trailFrames
  const nextProject = { ...project, fps: next }
  return {
    // Фразы субтитров встают на новую сетку от слов папки: время слов в секундах ролика то же
    // Ключи трека — по кадрам проекта из отсчётов в секундах файла: на новой сетке собираются заново
    clips: retimeTracking(retimeSubtitles(clips, clips.map((c) => retimeClip(c, from, next, spans.get(c.id), assets)), nextProject, from), nextProject, assets),
    project: {
      ...project,
      fps: next,
      // След был: на низкой частоте он короче кадра, но не исчезает совсем
      trailFrames: trail > 0 ? Math.min(MAX_TRAIL_FRAMES, Math.max(1, Math.round((trail * next) / from))) : 0,
    },
  }
}

/** Отрезок I/O на сетке кадра: не короче кадра. */
export function retimeRange(r: MarkRange | null, fps: number): MarkRange | null {
  if (!r) return r
  const a = snapToFrame(r.a, fps)
  return { a, b: Math.max(a + 1 / fps, snapToFrame(r.b, fps)) }
}

/** Выделенные ключи, которые ещё есть в слоях. Тот же набор, если никто не пропал. */
export function aliveKeys(clips: Clip[], selected: ReadonlySet<string>): ReadonlySet<string> {
  if (!selected.size) return selected
  const alive = new Set<string>()
  for (const c of clips) for (const path in c.props) for (const k of c.props[path].keys) if (selected.has(k.id)) alive.add(k.id)
  return alive.size === selected.size ? selected : alive
}
