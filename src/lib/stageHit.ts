/// Попадание в слой на холсте: глубина точки под курсором на его плоскости или null. Общая для выделения и фокуса камеры.
import { lineContains, lineDistance } from './linePath'
import { modelRay } from './model3d'
import type { ClipBox } from './project'
import { rayAt, toScreen, v3, worldPerPixel, type CamPose } from './space'
import { applyDir, applyMat4, invMat4 } from './transform'

export function spatialHit(b: ClipBox, pose: CamPose, size: { width: number; height: number }, x: number, y: number, marginPx: number) {
  if (b.mesh) {
    const ray = rayAt(pose, x, y, size)
    const w = modelRay(b.mesh.asset, b.mesh.matrix, ray.o, ray.d)
    return w ? v3.dot(v3.sub(w, pose.eye), pose.forward) : null
  }
  if (b.outline) {
    let inside = false
    for (let i = 0, j = b.outline.length - 1; i < b.outline.length; j = i++) {
      const a = b.outline[i], c = b.outline[j]
      if ((a[1] > y) !== (c[1] > y) && x < (c[0] - a[0]) * (y - a[1]) / (c[1] - a[1]) + a[0]) inside = !inside
    }
    return inside ? toScreen(pose, applyMat4(b.m4, (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, 0), size).depth : null
  }
  const inv = invMat4(b.m4)
  if (!inv) return null
  const ray = rayAt(pose, x, y, size)
  const o = applyMat4(inv, ray.o[0], ray.o[1], ray.o[2])
  const d = applyDir(inv, ray.d[0], ray.d[1], ray.d[2])
  if (Math.abs(d[2]) < 1e-9) return null
  const s = -o[2] / d[2]
  if (s <= 0) return null
  const lx = o[0] + d[0] * s
  const ly = o[1] + d[1] * s
  const w = applyMat4(b.m4, lx, ly, 0)
  const depth = v3.dot(v3.sub(w, pose.eye), pose.forward)
  const m = marginPx * worldPerPixel(pose, depth)
  const mx = m / Math.max(1e-6, Math.hypot(b.m4[0], b.m4[1], b.m4[2]))
  const my = m / Math.max(1e-6, Math.hypot(b.m4[4], b.m4[5], b.m4[6]))
  if (b.line) return (b.lineFill && lineContains(b.line, lx, ly)) || lineDistance(b.line, lx, ly) <= Math.max(mx, my) ? depth : null
  return lx >= b.x0 - mx && lx <= b.x1 + mx && ly >= b.y0 - my && ly <= b.y1 + my ? depth : null
}
