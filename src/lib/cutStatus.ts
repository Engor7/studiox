import { masks } from './masks'
import type { Subject, SubjectRuntime } from './types'

export const cutBusy = (rt?: SubjectRuntime) => !!rt && ['tracking', 'refining', 'queued'].includes(rt.phase)
export const cutCount = (s: Subject) => masks.count(s.id, s.kind === 'auto' ? 'fine' : 'coarse')
export const cutDirtyFrame = (s: Subject, rt?: SubjectRuntime) => {
  if (cutCount(s) <= s.keyframes.length) return null
  const frames = [rt?.dirtyFwd, rt?.dirtyBwd].filter((f): f is number => f != null && masks.has(s.id, f, 'coarse'))
  return frames.length ? Math.min(...frames) : null
}
export function cutCoverage(subjects: Subject[]) {
  const enabled = subjects.filter(s => s.enabled)
  if (!enabled.length) return { done: 0, total: 0 }
  const start = Math.min(...enabled.map(s => s.start)), end = Math.max(...enabled.map(s => s.end))
  let done = 0
  for (let f = start; f <= end; f++) {
    if (enabled.some(s => f >= s.start && f <= s.end && masks.has(s.id, f, s.kind === 'auto' ? 'fine' : 'coarse'))) done++
  }
  return { done, total: end - start + 1 }
}
