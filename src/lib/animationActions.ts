/// Правка появления и исчезновения одним действием, без перезаписи ключей и поведений.
import { useEditor } from '../store/editor'
import { checkpoint } from './history'
import { animFrames, canAnimate, makeAnim, type AnimEdge, type ClipAnim } from './enterExit'
import { effectiveLocked } from './tree'

export function setAnimation(id: string, edge: AnimEdge, animation: ClipAnim | null) {
  const s = useEditor.getState()
  const c = s.clips.find(c => c.id === id)
  if (!c || !canAnimate(c) || effectiveLocked(s.clips, c)) return
  const fps = s.project.fps || 30
  const other = animFrames(c, fps)[edge === 'enter' ? 1 : 0]
  const max = Math.max(0, Math.round(c.duration * fps) - 1 - other)
  const a = animation && max > 0 ? { ...animation, frames: Math.min(max, Math.max(1, Math.round(animation.frames))) } : null
  const opposite = edge === 'enter' ? 'exit' : 'enter'
  const sibling = c[opposite]
  // После обрезки новая длина должна стать именно длиной под мышью, без повторного сжатия окон.
  s.updateClip(id, { [edge]: a, ...(a && sibling ? { [opposite]: { ...sibling, frames: other } } : {}) })
}

export function applyAnimation(id: string, edge: AnimEdge, preset: string | null, frames?: number) {
  const s = useEditor.getState()
  const c = s.clips.find(c => c.id === id)
  if (!c) return
  checkpoint()
  setAnimation(id, edge, preset ? makeAnim(preset, frames ?? c[edge]?.frames ?? Math.round((s.project.fps || 30) * 0.4)) : null)
  checkpoint()
}
