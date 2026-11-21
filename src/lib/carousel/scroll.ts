/// Ручная прокрутка: курсор проецируется на движение схваченной карточки, включая перспективу и свою линию.
import { useEditor } from '../../store/editor'
import { baseAt, editFrame, setPropValue } from '../anim'
import { holdHistory } from '../history'
import { playback } from '../playback'
import { applyMat4, worldMat4 } from '../transform'
import { toScreen, type CamPose } from '../space'
import { effectiveLocked } from '../tree'
import { setCarouselPosition } from './actions'
import { positionAt } from './motion'
import type { GroupClip } from '../types'

type Point = { x: number; y: number }
type View = { pose: CamPose; size: { width: number; height: number } }

export function beginCarouselScroll(groupId: string, childId: string, point: Point, view: View, threshold: number) {
  const s = useEditor.getState(), g = s.clips.find(c => c.id === groupId), child = s.clips.find(c => c.id === childId)
  if (g?.kind !== 'group' || !g.carousel || !child || effectiveLocked(s.clips, g)) return null
  playback.pause()
  const t = s.time, fps = s.project.fps, base = baseAt(g, 'car.pos', editFrame(g, t, fps)) as number
  // Берём центр реально схваченного слоя: у карточки могут быть свои ключи трансформа.
  const project = (value: number) => {
    const group = setPropValue(g, 'car.pos', value, t, fps)
    const clips = s.clips.map(c => c.id === g.id ? group : c)
    const m = worldMat4(clips, child, t, fps, s.project)
    return toScreen(view.pose, applyMat4(m, 0, 0, 0), view.size)
  }
  const initial = project(base)
  let value = base, moved = false, release: (() => void) | null = null
  return {
    get moved() { return moved },
    move(p: Point) {
      const dx = p.x - point.x, dy = p.y - point.y
      if (!moved && Math.hypot(dx, dy) < threshold) return
      if (!moved) { release = holdHistory(); moved = true }
      const target = { x: initial.x + dx, y: initial.y + dy }
      // Локальное решение сохраняет ветку на круге/спирали: далёкая обратная сторона не перехватывает курсор.
      for (let i = 0; i < 10; i++) {
        const at = project(value), h = 0.002, a = project(value - h), b = project(value + h)
        const vx = (b.x - a.x) / (2 * h), vy = (b.y - a.y) / (2 * h), vv = vx * vx + vy * vy
        if (vv < 1e-8) break
        const delta = Math.max(-0.5, Math.min(0.5, ((target.x - at.x) * vx + (target.y - at.y) * vy) / vv))
        value += delta
        if (Math.abs(delta) < 1e-5) break
      }
      setCarouselPosition(groupId, value)
    },
    end(free: boolean) {
      if (!moved) return
      const current = useEditor.getState().clips.find(c => c.id === groupId) as GroupClip | undefined
      const visual = current ? positionAt(current, t, fps) : value
      const target = value + Math.round(visual) - visual
      if (free || Math.abs(target - value) < 1e-7) { release?.(); return }
      const from = value, start = performance.now()
      const tick = (now: number) => {
        const q = Math.min(1, (now - start) / 160), p = 1 - (1 - q) ** 3
        setCarouselPosition(groupId, from + (target - from) * p)
        if (q < 1) requestAnimationFrame(tick)
        else release?.()
      }
      requestAnimationFrame(tick)
    },
  }
}
