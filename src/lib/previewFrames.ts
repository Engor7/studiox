/// Готовые кадры холста (зелёная полоса на линейке): что гасить после правки и точные кадры видео для фонового просчёта.
import { frameAt } from './frames'
import { clipEnd, srcTime } from './project'
import { VideoStream } from './stream'
import type { SceneVideo } from '../render/types'
import type { Asset, Clip, Project, VideoAsset, VideoClip } from './types'

let frames: readonly number[] = []
const listeners = new Set<() => void>()

export const previewFrames = {
  get: () => frames,
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  publish(ready: Iterable<number>) {
    const next = [...ready].sort((a, b) => a - b)
    if (next.length === frames.length && next.every((n, i) => n === frames[i])) return
    frames = next
    for (const listener of listeners) listener()
  },
}

/** Память ауры дольше слоя не живёт: 120 шагов на 30 fps */
const AURA_TAIL = 4

const json = new WeakMap<Clip, string>()
const text = (c: Clip) => {
  let s = json.get(c)
  if (s === undefined) json.set(c, (s = JSON.stringify(c)))
  return s
}

/**
 * Какие кадры кэша устарели после правки слоёв: окно каждого изменённого слоя и слоёв, которые на него ссылаются
 * (родитель, привязка, трек, путь). Аура задника и папки помнит прошлые кадры — её окно тянется дальше на хвост памяти.
 */
export function changedPreviewFrames(before: Clip[], after: Clip[], project: Project, assetsBefore?: Record<string, Asset>, assetsAfter?: Record<string, Asset>) {
  const old = new Map(before.map((c) => [c.id, c]))
  const next = new Map(after.map((c) => [c.id, c]))
  const changed = [...before.filter((c) => next.get(c.id) !== c), ...after.filter((c) => old.get(c.id) !== c)]
  if (assetsBefore && assetsAfter && assetsBefore !== assetsAfter) {
    // Файл в библиотеке обновляется часто (миниатюры, волна): гасить кадры, только если сменилось то, что рисуется
    const drawn = (a?: Asset) => a && [a.kind, 'file' in a ? a.file : 0, 'bitmap' in a ? a.bitmap : 0, 'width' in a ? a.width : 0, 'height' in a ? a.height : 0, 'frameTimes' in a ? a.frameTimes : 0]
    const same = (x?: Asset, y?: Asset) => x === y || (!!x && !!y && drawn(x)!.every((v, i) => v === drawn(y)![i]))
    for (const c of after) if ('assetId' in c && !same(assetsBefore[c.assetId], assetsAfter[c.assetId])) changed.push(c)
  }
  const ranges: [number, number][] = []
  const ids = new Set<string>()
  const add = (c: Clip) => {
    if (ids.has(c.id) && !changed.includes(c)) return
    ids.add(c.id)
    ranges.push([c.start, clipEnd(c)])
  }
  for (const c of changed) add(c)
  // Ссылки на изменённые слои: два прохода хватает на цепочку «слой → Null → папка»
  for (let pass = 0; pass < 2; pass++) {
    const known = [...ids]
    for (const c of after) if (!ids.has(c.id) && known.some((id) => text(c).includes(`"${id}"`))) add(c)
  }
  const fps = project.fps || 30
  const blur = project.motionBlur ? (project.trailFrames + project.shutterAngle / 360) / fps : 0
  const tail = after.some((c) => c.fxOn && c.effects.some((e) => e.enabled && e.type === 'aura') &&
    (c.fxTarget === 'back' || c.kind === 'group' || c.kind === 'adjust')) ? AURA_TAIL : 0
  return (frame: number) => {
    const t = frame / fps
    return ranges.some(([a, b]) => t >= a - blur - 1 / fps && t <= b + blur + tail + 1 / fps)
  }
}

/**
 * Точные кадры видео для фонового просчёта: у каждого слоя свой поток декодера, кадры по порядку, как при воспроизведении.
 * Шаг назад — поток заново с нужного места. null — кадр ещё декодируется.
 */
export class AheadVideo {
  private streams = new Map<string, { clip: VideoClip; stream: VideoStream; from: number }>()

  constructor(private wake: () => void) {}

  source(c: VideoClip, asset: VideoAsset, time: number): SceneVideo | null {
    const t = srcTime(c, time), want = frameAt(asset.frameTimes, t)
    let e = this.streams.get(c.id)
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!e || e.clip !== c || t < e.from - 1e-4) {
        e?.stream.close()
        e = { clip: c, stream: new VideoStream(c, asset, t, asset.duration + 1, this.wake), from: t }
        this.streams.set(c.id, e)
      }
      // Номер кадра считается с допуском (frameAt), поток — по времени: просим начало нужного кадра
      const f = e.stream.frame(Math.max(t, asset.frameTimes[want] ?? t))
      if (!f) return null
      const got = frameAt(asset.frameTimes, f.timestamp + 1e-4)
      if (got === want) return { image: f.canvas, key: `s${f.timestamp}`, frame: want, width: f.canvas.width, height: f.canvas.height }
      if (got < want) return null
      // Поток ушёл дальше нужного кадра: открыть заново с этого места
      e.from = Infinity
    }
    return null
  }

  get failed() {
    for (const e of this.streams.values()) if (e.stream.failed) return true
    return false
  }

  close() {
    for (const e of this.streams.values()) e.stream.close()
    this.streams.clear()
  }
}
