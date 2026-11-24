/// Готовые кадры холста для полосы на линейке.
import { clipEnd, isActive } from './project'
import { renderTime } from './timecode'
import type { Clip, Project } from './types'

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

export function changedPreviewFrames(before: Clip[], after: Clip[], project: Project) {
  const old = new Map(before.map(c => [c.id, c]))
  const next = new Map(after.map(c => [c.id, c]))
  const changed = [...before.filter(c => next.get(c.id) !== c), ...after.filter(c => old.get(c.id) !== c)]
  const ids = new Set(changed.map(c => c.id))
  const changedVideo = changed.some(c => c.kind === 'video')
  const clips = [...before, ...after]
  const fps = project.fps || 30
  const margin = project.motionBlur ? (project.trailFrames + project.shutterAngle / 360) / fps : 0
  // Привязки и перестановки дорожек могут действовать за пределами видимости исходного слоя.
  const dependent = (c: Clip) => (c.link && ids.has(c.link)) || (c.follow && ids.has(c.follow.videoId)) ||
    (c.kind === 'line' && changedVideo) || c.followPath ||
    (c.kind === 'focus' && ids.has(c.id))
  const surviving = after.filter(c => old.has(c.id))
  const changesOrder = before.filter(c => next.has(c.id)).some((c, i) => c.id !== surviving[i]?.id || c.track !== surviving[i]?.track || c.parent !== surviving[i]?.parent)
  const sceneTrail = clips.some(c => (c.parent || c.kind === 'group' || c.kind === 'adjust' || c.fxTarget === 'back' || c.kind === 'model') &&
    c.fxOn && c.effects.some(e => e.enabled && e.type === 'aura'))
  const global = changesOrder || sceneTrail || clips.some(dependent)
  const visual = changed.filter(c => c.kind !== 'audio' && c.kind !== 'null' && !c.hidden)
  return (frame: number) => {
    if (!changed.length) return false
    if (global) return true
    const t = renderTime(frame / fps, fps)
    return visual.some(c => margin > 0
      ? t + margin >= c.start - 1e-4 && t - margin < clipEnd(c)
      : isActive(c, t))
  }
}
