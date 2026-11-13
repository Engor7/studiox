/// Точка слоя ↔ точка холста: через матрицу слоя и камеру вида, поэтому повёрнутый в 3D слой правится в перспективе.
/// Общий для масок, виньетки на холсте и области корректирующего слоя. Координаты слоя — его единицы от центра,
/// у корректирующего и группы-картинки — пиксели проекта от центра кадра: их маски живут в кадре.
import type { ClipBox } from './project'
import { applyDir, applyMat4, invMat4, type Mat4 } from './transform'
import { rayAt, rayPlane, toScreen, v3, type CamPose } from './space'
import type { Clip } from './types'

export interface OverlayView {
  pose: CamPose
  /** Размер холста в пикселях проекта */
  project: { width: number; height: number }
}

/** Плоскость слоя: матрица в мир и края слоя в его единицах, после обрезки. */
export interface LayerFrame {
  m4: Mat4
  x0: number
  y0: number
  x1: number
  y1: number
}

/** Маски корректирующего слоя и группы — в координатах кадра. */
export const inFrame = (c: Clip, effect = false) => c.kind === 'adjust' || c.kind === 'group' || (effect && c.fxTarget === 'back')

export function frameOf(c: Clip, boxes: ClipBox[], project: { width: number; height: number }, effect = false): LayerFrame | null {
  if (inFrame(c, effect)) {
    const w = project.width / 2
    const h = project.height / 2
    return { m4: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, w, h, 0, 1], x0: -w, y0: -h, x1: w, y1: h }
  }
  const b = boxes.find((x) => x.id === c.id && !x.group)
  return b ? { m4: b.m4, x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 } : null
}

/** Точка слоя на холсте, пиксели проекта. null — за камерой. */
export function toStage(f: LayerFrame, view: OverlayView, x: number, y: number): [number, number] | null {
  const q = toScreen(view.pose, applyMat4(f.m4, x, y, 0), view.project)
  return q.depth > 1e-3 ? [q.x, q.y] : null
}

/** Точка слоя под точкой холста: луч из камеры на плоскость слоя. */
export function fromStage(f: LayerFrame, view: OverlayView, sx: number, sy: number): [number, number] | null {
  const inv = invMat4(f.m4)
  if (!inv) return null
  const n = v3.norm(applyDir(f.m4, 0, 0, 1))
  const hit = rayPlane(rayAt(view.pose, sx, sy, view.project), applyMat4(f.m4, 0, 0, 0), n)
  if (!hit) return null
  const l = applyMat4(inv, hit[0], hit[1], hit[2])
  return [l[0], l[1]]
}

/** Пикселей холста (проекта) на единицу слоя около точки: для порогов попадания и ширины ручек. */
export function stageScale(f: LayerFrame, view: OverlayView, x: number, y: number): number {
  const a = toStage(f, view, x, y)
  const b = toStage(f, view, x + 1, y)
  const c = toStage(f, view, x, y + 1)
  if (!a || !b || !c) return 1
  return Math.max(1e-6, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.hypot(c[0] - a[0], c[1] - a[1])))
}

let last: ClipBox[] = []

/** Рамки последнего кадра холста: по ним новая маска узнаёт размер слоя. */
export const rememberBoxes = (b: ClipBox[]) => {
  last = b
}
export const stageBoxes = () => last

/** Размер слоя в его единицах. Слоя нет на холсте — четверть кадра. */
export function layerSize(c: Clip, project: { width: number; height: number }, effect = false) {
  const f = frameOf(c, last, project, effect)
  return f ? { w: f.x1 - f.x0, h: f.y1 - f.y0 } : { w: project.width / 2, h: project.height / 2 }
}
