/// Правка появления и исчезновения одним действием, без перезаписи ключей и поведений.
import { useEditor } from '../store/editor'
import { checkpoint } from './history'
import { animFrames, canAnimate, drawsLine, makeAnim, type AnimEdge, type ClipAnim } from './enterExit'
import { effectiveLocked } from './tree'
import { selectedClips } from './selection'

export type AnimationPatch = Omit<Partial<ClipAnim>, 'from' | 'text'> & { from?: Partial<ClipAnim['from']>; text?: Partial<NonNullable<ClipAnim['text']>> }

export function setAnimation(id: string, edge: AnimEdge, animation: ClipAnim | null) {
  const s = useEditor.getState()
  const c = s.clips.find(c => c.id === id)
  if (!c || !canAnimate(c) || (animation?.text && c.kind !== 'text') || (animation && drawsLine(animation) && c.kind !== 'line') || effectiveLocked(s.clips, c)) return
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

export function applySelectedAnimation(id: string, edge: AnimEdge, preset: string | null) {
  const s = useEditor.getState(), source = s.clips.find(c => c.id === id)
  if (!source) return
  const frames = source[edge]?.frames ?? Math.round((s.project.fps || 30) * 0.4)
  checkpoint()
  for (const c of selectedClips(id)) setAnimation(c.id, edge, preset ? makeAnim(preset, frames) : null)
  checkpoint()
}

export function changeSelectedAnimation(id: string, edge: AnimEdge, patch: AnimationPatch) {
  for (const c of selectedClips(id)) {
    const a = c[edge]
    if (a && (!patch.text || a.text)) setAnimation(c.id, edge, { ...a, ...patch, from: { ...a.from, ...patch.from }, text: a.text ? { ...a.text, ...patch.text } : undefined })
  }
}
