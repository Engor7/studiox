/// Плеер окна «Вырезать объект»: один исходник, только в пределах слоя.
import { useEditor } from '../store/editor'
import { frameAt, seekTime } from './frames'
import { clipFrameRange } from './project'
import type { VideoAsset, VideoClip } from './types'

const st = () => useEditor.getState()

export function cutContext() {
  const s = st()
  const clip = s.clips.find((c): c is VideoClip => c.id === s.cut.clipId && c.kind === 'video')
  const asset = clip ? (s.assets[clip.assetId] as VideoAsset | undefined) : undefined
  if (!clip || !asset) return null
  const [f0, f1] = clipFrameRange(clip, asset)
  return { clip, asset, f0, f1 }
}

export const cutPlayer = {
  el: null as HTMLVideoElement | null,
  /** Цель перемотки, отложенная до конца текущего поиска кадра (перемотки не наслаиваются) */
  pending: null as number | null,
  /** Превью подписывается, чтобы сразу показать кадр из кэша перемотки */
  onSeek: null as ((frame: number) => void) | null,

  attach(el: HTMLVideoElement | null) {
    this.el = el
  },

  toggle() {
    const el = this.el
    const c = cutContext()
    if (!el || !c) return
    if (el.paused) {
      const f = frameAt(c.asset.frameTimes, el.currentTime)
      if (f >= c.f1 || f < c.f0) this.seekFrame(c.f0)
      void el.play()
    } else el.pause()
  },

  pause() {
    this.el?.pause()
  },

  seekFrame(f: number) {
    const el = this.el
    const c = cutContext()
    if (!el || !c) return
    const k = Math.min(c.f1, Math.max(c.f0, f))
    const t = seekTime(c.asset.frameTimes, k, c.asset.fps)
    // Плейхед и кадр из кэша — сразу, точный кадр оригинала подтянется, когда найдётся
    st().setCut({ srcTime: t })
    this.onSeek?.(k)
    if (el.seeking) this.pending = t
    else el.currentTime = t
  },

  seek(srcT: number) {
    const c = cutContext()
    if (!c) return
    this.seekFrame(frameAt(c.asset.frameTimes, srcT))
  },

  step(dir: number) {
    const c = cutContext()
    if (!c) return
    this.pause()
    this.seekFrame(frameAt(c.asset.frameTimes, st().cut.srcTime) + dir)
  },

  frame() {
    const c = cutContext()
    return c ? Math.min(c.f1, Math.max(c.f0, frameAt(c.asset.frameTimes, st().cut.srcTime))) : 0
  },
}
