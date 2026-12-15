/// Короткий участок движения вокруг показанного кадра. Только математика трансформа, без рендера соседних кадров.
import { vecAt } from './anim'
import { behaviorBreaks, isDynamic } from './behaviors'
import { axisPath } from './propAxes'
import type { ClipBox } from './project'
import { toScreen } from './space'
import { applyMat4, tracked, transformAncestors, worldMat4 } from './transform'
import { effectiveWindow } from './tree'
import type { Clip, Project } from './types'
import type { ViewInfo } from '../render/FrameRenderer'

type Point = [number, number]
export interface MotionSample {
  f: number
  pivot: Point
  corner?: Point
  opposite?: Point
}

const CHANNELS = ['position', 'rotation', 'scale', 'anchor', 'size', 'pathProgress']
const moving = (c: Clip) => c.enter || c.exit || tracked(c) || c.followPath?.onLine ||
  c.kind === 'group' && c.carousel || CHANNELS.some(key => isDynamic(c.props[key]))

/** Удержание, повторы и меандр не соединяем линией через весь экран. */
function cuts(layers: Clip[], start: number, end: number, fps: number) {
  const out: number[] = []
  for (const c of layers) for (const key of CHANNELS) {
    if (!isDynamic(c.props[key])) continue
    const paths = c.props[key].split ? [0, 1, 2].map(i => axisPath(key, i)) : [key]
    const shift = Math.round(c.start * fps) - c.animIn
    for (const path of paths) {
      if (!c.props[path]) continue
      for (const f of behaviorBreaks(c, path, start - shift, end - shift + 1, fps)) out.push(f + shift)
    }
  }
  return out
}

export function technicalMotion(clips: Clip[], c: Clip, project: Project, view: ViewInfo) {
  const layers = [c, ...transformAncestors(clips, c)]
  if (!layers.some(moving)) return null
  const fps = project.fps || 30
  const [a, b] = effectiveWindow(clips, c)
  const first = Math.round(a * fps), last = Math.round(b * fps) - 1
  // Сетка привязана к шкале проекта. При 120 к/с число точек такое же, как при 30.
  const stride = Math.ceil(fps / 30), radius = Math.max(1, Math.round(0.8 * fps))
  const cache = new Map<number, MotionSample>()
  let breaks: number[] = [], lo = Infinity, hi = -Infinity
  let bounds = ''
  const sample = (f: number, box: ClipBox) => {
    const saved = cache.get(f)
    if (saved) return saved
    const t = f / fps + 1e-6
    const m = worldMat4(clips, c, t, fps, project)
    const point = (x: number, y: number, z = 0): Point => {
      const q = toScreen(view.pose, applyMat4(m, x, y, z), view.size)
      return q.depth > 1 ? [q.x, q.y] : [NaN, NaN]
    }
    const s: MotionSample = { f, pivot: point(...vecAt(c, 'anchor', t, fps)) }
    // Для вращения и масштаба на месте опора неподвижна. У модели и гнутой ленты
    // рамка в другой плоскости, её углы нельзя переносить матрицей слоя.
    if (!box.layer && !box.outline && !box.line && !box.group) {
      if (c.kind === 'shape') {
        const [w, h] = vecAt(c, 'size', t, fps)
        s.corner = point(-w / 2, -h / 2)
        s.opposite = point(w / 2, h / 2)
      } else {
        s.corner = point(box.x0, box.y0)
        s.opposite = point(box.x1, box.y1)
      }
    }
    cache.set(f, s)
    return s
  }
  return (frame: number, box: ClipBox) => {
    const key = c.kind === 'shape' ? '' : [box.x0, box.y0, box.x1, box.y1].join()
    if (key !== bounds) { bounds = key; cache.clear() }
    let from = Math.max(first, frame - radius), to = Math.min(last, frame + radius)
    if (from < lo || to > hi) {
      lo = Math.max(first, from - fps)
      hi = Math.min(last, to + fps)
      breaks = cuts(layers, lo, hi, fps)
    }
    for (const cut of breaks) {
      if (cut <= frame) from = Math.max(from, Math.ceil(cut))
      else to = Math.min(to, Math.ceil(cut) - 1)
    }
    for (const f of cache.keys()) if (f < from || f > to) cache.delete(f)
    const points: MotionSample[] = []
    for (let f = from; f <= to; f++) {
      if (f === frame) points.push({ f, pivot: box.pivot, corner: box.quad[0], opposite: box.quad[2] })
      else if (f === from || f === to || f % stride === 0) points.push(sample(f, box))
    }
    return points
  }
}
