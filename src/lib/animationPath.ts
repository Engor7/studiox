/// Геометрия редактирования берётся из того же трансформа, что кадр и смаз.
import { vecAt } from './anim'
import { animFrames, type AnimEdge, type ClipAnim } from './enterExit'
import { framePose, toScreen } from './space'
import { applyMat4, worldMat4 } from './transform'
import type { Clip, Project } from './types'

export interface AnimPathGeometry {
  id: string; edge: AnimEdge; animation: ClipAnim
  points: { x: number; y: number }[]; dots: { x: number; y: number }[]
  middle: { x: number; y: number }; straight: { x: number; y: number }; normal: { x: number; y: number }
}

export function animationPathGeometry(clips: Clip[], clip: Clip, edge: AnimEdge, project: Project): AnimPathGeometry | null {
  const animation = clip[edge], fps = project.fps || 30, n = animFrames(clip, fps)[edge === 'enter' ? 0 : 1]
  if (!animation?.origin || n <= 0) return null
  const camera = framePose(project), last = Math.max(0, Math.round(clip.duration * fps) - 1)
  const time = (p: number) => clip.start + (edge === 'enter' ? p * n : last - p * n) / fps
  const at = (p: number, a = animation) => {
    // У текста путь всей строки служит ориентиром; сами единицы считают этот же путь к своему месту.
    const copy = { ...clip, [edge]: { ...a, text: undefined } }
    const m = worldMat4(clips, copy, time(p), fps, project)
    const anchor = vecAt(copy, 'anchor', time(p), fps)
    // Путь опорной точки, независимо от масштаба/поворота появления.
    const end = toScreen(camera, applyMat4(m, ...anchor), project)
    return { x: end.x, y: end.y }
  }
  const geometric = { ...animation, ease: { kind: 'linear' } as const, finish: undefined }
  const straight = at(0.5, { ...geometric, bend: 0 }), middle = at(0.5, geometric)
  const end = at(0.5, { ...geometric, origin: undefined, from: { ...geometric.from, x: 0, y: 0, z: 0 }, via: undefined })
  const delta = { x: animation.origin.x - end.x, y: animation.origin.y - end.y }
  return { id: clip.id, edge, animation, points: Array.from({ length: Math.max(64, n) + 1 }, (_, i) => at(i / Math.max(64, n))),
    dots: Array.from({ length: n + 1 }, (_, i) => at(i / n)), middle, straight, normal: { x: -delta.y, y: delta.x } }
}
