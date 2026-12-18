/// Правка появления и исчезновения одним действием, без перезаписи ключей и поведений.
import { useEditor } from '../store/editor'
import { checkpoint } from './history'
import { animFrames, canAnimate, findAnimPreset, makeAnim, presetFrames, supportsAnimation, type AnimEdge, type ClipAnim } from './enterExit'
import { effectiveLocked } from './tree'
import { selectedClips } from './selection'

export type AnimationPatch = Omit<Partial<ClipAnim>, 'from' | 'text' | 'origin'> & { from?: Partial<ClipAnim['from']>; text?: Partial<NonNullable<ClipAnim['text']>>; origin?: Partial<NonNullable<ClipAnim['origin']>> }

export function setAnimation(id: string, edge: AnimEdge, animation: ClipAnim | null) {
  const s = useEditor.getState()
  const c = s.clips.find(c => c.id === id)
  if (!c || !canAnimate(c) || (animation && !supportsAnimation(c, animation)) || effectiveLocked(s.clips, c)) return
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
  setAnimation(id, edge, preset ? { ...makeAnim(preset, frames ?? presetFrames(c, edge, preset, s.project.fps || 30)), origin: c[edge]?.origin, bend: c[edge]?.bend } : null)
  checkpoint()
}

export function applySelectedAnimation(id: string, edge: AnimEdge, preset: string | null) {
  const s = useEditor.getState(), source = s.clips.find(c => c.id === id)
  if (!source) return
  const fps = s.project.fps || 30, frames = preset ? presetFrames(source, edge, preset, fps) : 0
  // Письмо у каждого текста длится по своей длине, остальное — одинаково у всего выделения
  const own = !!preset && !!findAnimPreset(preset)?.text?.write
  checkpoint()
  for (const c of selectedClips(id)) {
    const a = preset ? makeAnim(preset, own ? presetFrames(c, edge, preset, fps) : frames) : null
    if (a?.text && c.kind === 'text' && c[edge]?.text?.timing) a.text = { ...a.text, timing: c[edge].text!.timing, wordDuration: c[edge].text!.wordDuration }
    setAnimation(c.id, edge, a ? { ...a, origin: c[edge]?.origin, bend: c[edge]?.bend } : null)
  }
  checkpoint()
}

export function changeSelectedAnimation(id: string, edge: AnimEdge, patch: AnimationPatch) {
  for (const c of selectedClips(id)) {
    const a = c[edge]
    if (a && (!patch.text || a.text)) {
      const p = useEditor.getState().project
      setAnimation(c.id, edge, { ...a, ...patch, origin: patch.origin ? { x: a.origin?.x ?? p.width / 2, y: a.origin?.y ?? p.height / 2, ...patch.origin } : 'origin' in patch ? undefined : a.origin,
        from: { ...a.from, ...patch.from }, text: a.text ? { ...a.text, ...patch.text } : undefined })
    }
  }
}
