/// Звук слоёв, как в монтажках: отделить звук видео на свой слой (он ляжет прямо под видео),
/// удалить звук, соединить отделённый звук обратно с его видео.
import { notify, useEditor } from '../store/editor'
import { scaleKeys } from './anim'
import { pickColor } from './objectColors'
import { clipEnd, clipTime, hasSound, newAudioClip, newId, soundPart } from './project'
import { isAudioFx } from './audioFx/types'
import { playback } from './playback'
import { removeClip } from './edit'
import { normalize, siblingRows } from './tracks'
import type { AudioClip, Clip, SourceClip, VideoClip } from './types'

const st = () => useEditor.getState()
const halfFrame = () => 0.5 / (st().project.fps || 30)
const byId = (id: string) => st().clips.find((c) => c.id === id)

/** Звук и картинка идут синхронно: момент таймлайна соответствует одному и тому же моменту файла. */
export const inSync = (a: SourceClip, b: SourceClip) => a.speed === b.speed && Math.abs(clipTime(a, 0) - clipTime(b, 0)) < halfFrame()
/** Насколько клипы перекрываются по времени (меньше нуля — расстояние между ними). */
const overlap = (a: Clip, b: Clip) => Math.min(clipEnd(a), clipEnd(b)) - Math.max(a.start, b.start)

/** Видео без своих звуковых эффектов: после отделения они живут у звукового слоя. Громкость и панорама остаются, как раньше громкость. */
function withoutSoundFx(v: VideoClip): VideoClip {
  const fx = v.effects.filter((e) => isAudioFx(e.type))
  if (!fx.length) return v
  const own = (path: string) => fx.some((e) => path.startsWith(`fx:${e.type}:${e.id}.`))
  const behaviors = Object.entries(v.props).flatMap(([path, p]) => (own(path) ? (p.behaviors ?? []).map((b) => `bh:${b.type}:${b.id}.`) : []))
  return { ...v, effects: v.effects.filter((e) => !isAudioFx(e.type)), props: Object.fromEntries(Object.entries(v.props).filter(([path]) => !own(path) && !behaviors.some((b) => path.startsWith(b)))) }
}

/** Отделить звук видеослоя на новый звуковой слой — прямо под видео, синхронно с ним. */
export function detachAudio(id: string): string | null {
  const v = byId(id)
  if (v?.kind !== 'video' || !hasSound(v, st().assets)) return null
  const a = newAudioClip(st().project, v)
  const track = newId('k')
  useEditor.setState((s) => {
    a.color = pickColor(s.clips, [])
    const clips = s.clips.map((c) => (c.id === id && c.kind === 'video' ? { ...withoutSoundFx(c), noAudio: true } : c))
    // Новая дорожка встаёт прямо под дорожкой видео, на том же уровне
    clips.push({ ...a, track, parent: v.parent })
    const rank = siblingRows(s.clips, v.track).flatMap((r) => (r.id === v.track ? [track, r.id] : [r.id]))
    return { clips: normalize(clips, rank), selection: [a.id] }
  })
  playback.syncClips()
  notify('Звук отделён — он на новой дорожке под видео')
  return a.id
}

/** Удалить звук: у видео — убрать звук из слоя (вернуть можно в «Звуке»), звуковой слой — удалить целиком. */
export function removeAudio(id: string) {
  const c = byId(id)
  if (!c) return false
  if (c.kind === 'audio') {
    removeClip(id)
    return true
  }
  if (c.kind !== 'video' || c.noAudio) return false
  st().updateClip(id, { noAudio: true })
  notify('Звук удалён из слоя. Вернуть — «Звук» в инспекторе или ⌘Z')
  return true
}

interface Rejoin {
  /** Видео, к которым вернётся звук */
  videos: VideoClip[]
  /** Звуковые слои, которые исчезнут (станут снова звуком видео) */
  audios: AudioClip[]
  /** Звуковой слой, громкость которого достанется видео */
  from: AudioClip
}

/**
 * С чем соединится звук. Для звукового слоя — видео того же файла без звука: синхронные и перекрывающиеся
 * с ним, а если звук сдвинут — ближайшее. Для видео без звука — звуковой слой того же файла поверх него.
 */
export function rejoinPlan(id: string, clips = st().clips): Rejoin | null {
  const c = clips.find((x) => x.id === id)
  if (!c) return null
  const silent = (assetId: string) => clips.filter((x): x is VideoClip => x.kind === 'video' && x.noAudio && x.assetId === assetId)
  let from: AudioClip | undefined
  let videos: VideoClip[]
  if (c.kind === 'audio') {
    from = c
    const cands = silent(c.assetId)
    videos = cands.filter((v) => inSync(v, c) && overlap(v, c) > 0)
    if (!videos.length) {
      // Звук сдвинут относительно картинки — соединяем с ближайшим видео, звук снова встанет синхронно
      const gap = (v: VideoClip) => Math.max(0, -overlap(v, c))
      const best = [...cands].sort((p, q) => gap(p) - gap(q) || overlap(q, c) - overlap(p, c))[0]
      if (!best) return null
      videos = [best]
    }
  } else if (c.kind === 'video' && c.noAudio) {
    const cands = clips.filter((x): x is AudioClip => x.kind === 'audio' && x.assetId === c.assetId && overlap(x, c) > 0)
    from = cands.find((x) => inSync(x, c)) ?? cands.sort((p, q) => overlap(q, c) - overlap(p, c))[0]
    if (!from) return null
    const a = from
    videos = [c, ...silent(c.assetId).filter((v) => v.id !== c.id && inSync(v, c) && overlap(v, a) > 0)]
  } else return null
  const a = from
  // Части того же звука (если его разрезали) над теми же видео — тоже возвращаются в видео
  const audios = clips.filter(
    (x): x is AudioClip => x.kind === 'audio' && x.assetId === a.assetId && (x.id === a.id || (inSync(x, a) && videos.some((v) => overlap(x, v) > 0))),
  )
  return { videos, audios, from: a }
}

/** Соединить звук с видео: звуковые слои исчезают, видео снова со своим звуком (синхронно с картинкой). */
export function joinAudio(id: string) {
  const plan = rejoinPlan(id)
  if (!plan) return false
  const vids = new Set(plan.videos.map((v) => v.id))
  const auds = new Set(plan.audios.map((a) => a.id))
  const from = plan.from
  const { muted } = from
  const fps = st().project.fps || 30
  const shifted = !plan.videos.some((v) => inSync(v, from))
  const sound = soundPart(from)
  const near = (a: number, b: number) => Math.abs(a - b) < halfFrame()
  // Громкость, панорама, звуковые эффекты и их ключи переходят к видео: те же моменты исходника — те же значения.
  // Появление и затухание — тем видео, чей край совпадает с краем звука
  const withSound = (v: VideoClip): VideoClip => {
    const zero = v.animIn + Math.round(((from.srcIn - v.srcIn) / v.speed) * fps)
    const own = withoutSoundFx(v)
    const props = Object.fromEntries(Object.entries(sound.props).map(([path, p]) => [path, scaleKeys(p, from.speed / v.speed, from.animIn, zero)]))
    return { ...own, noAudio: false, keepPitch: from.keepPitch, muted, fadeIn: near(v.start, from.start) ? from.fadeIn : 0, fadeOut: near(clipEnd(v), clipEnd(from)) ? from.fadeOut : 0, effects: [...own.effects, ...sound.effects], props: { ...own.props, ...props } }
  }
  useEditor.setState((s) => ({
    clips: s.clips
      .filter((c) => !auds.has(c.id))
      .map((c) => (vids.has(c.id) && c.kind === 'video' ? withSound(c) : c)),
    selection: s.selection.map((x) => (auds.has(x) ? plan.videos[0].id : x)),
  }))
  playback.syncClips()
  notify(shifted ? 'Звук снова в видео — и снова синхронно с картинкой' : 'Звук снова в видео')
  return true
}

/** Вернуть звук видео: соединить с отделённым звуком, если он есть, иначе — просто вернуть звук файла. */
export function restoreAudio(id: string) {
  if (rejoinPlan(id)) return joinAudio(id)
  const c = byId(id)
  if (c?.kind !== 'video' || !c.noAudio) return false
  st().updateClip(id, { noAudio: false })
  return true
}
