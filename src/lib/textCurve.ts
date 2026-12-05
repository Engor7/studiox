/// Своя кривая и линия-источник в координатах текста; никаких зависимостей от интерфейса и кэшей по id.
import { numAt, valueAt } from './anim'
import { fromFlat } from './bezier'
import { pinnedPathAt } from './linePins'
import { applyDir, applyMat4, invMat4, mulMat4, worldMat4, type Mat4 } from './transform'
import { cubics3, curveFrames, hasDepth, lineAxes, lineDepthAt, sampleCurve3, type Curve3 } from './line3d'
import type { Clip, LineClip, PathValue, TextClip } from './types'

export function textCurve(c: TextClip, t: number, fps: number, clips: Clip[] = [], size = { width: 1920, height: 1080 }) {
  if (c.textPath === 'own') return fromFlat(valueAt<PathValue>(c, 'tpPath', t, fps, []), c.pathClosed)
  const line = c.textPath === 'layer' && clips.find(x => x.id === c.pathLine)
  if (!line || line.kind !== 'line') return null
  const inv = invMat4(worldMat4(clips, c, t, fps, size))
  if (!inv) return null
  const m = mulMat4(inv, worldMat4(clips, line, t, fps, size))
  const path = pinnedPathAt(clips, line, t, fps, size)
  return { ...path, points: path.points.map(q => ({ p: applyMat4(m, ...q.p, 0).slice(0, 2) as [number, number],
    i: applyDir(m, ...q.i, 0).slice(0, 2) as [number, number], o: applyDir(m, ...q.o, 0).slice(0, 2) as [number, number] })) }
}

/** Линия текста в пространстве: точки, «вниз» для букв и подпись. toJSON — подпись: в отпечатки растра кривая не попадает. */
export interface DeepCurve { curve: Curve3; frames: Float64Array; key: string; toJSON(): string }

const deepCache = new WeakMap<LineClip, { key: string; value: DeepCurve }>()

/**
 * Линия-источник уходит в глубину — у её точек есть Z, она не в плоскости текста или буквы наклонены. Тогда буквы встают
 * на неё в пространстве; плоская линия в плоскости текста остаётся прежней 2D-раскладкой (null).
 */
export function textCurve3(c: TextClip, t: number, fps: number, clips: Clip[] = [], size = { width: 1920, height: 1080 }): DeepCurve | null {
  const line = c.textPath === 'layer' && clips.find(x => x.id === c.pathLine)
  if (!line || line.kind !== 'line') return null
  const inv = invMat4(worldMat4(clips, c, t, fps, size))
  if (!inv) return null
  const m: Mat4 = mulMat4(inv, worldMat4(clips, line, t, fps, size))
  const path = pinnedPathAt(clips, line, t, fps, size), z = lineDepthAt(line, t, fps, path.points.length)
  const mode = c.pathUpright ? 'upright' : 'along', twist = numAt(c, 'tpTwist', t, fps) * Math.PI / 180
  // Наклонённые буквы выходят из плоскости: это уже пространство, даже у плоской линии
  if (!twist && !hasDepth(z) && Math.abs(m[2]) < 1e-9 && Math.abs(m[6]) < 1e-9 && Math.abs(m[14]) < 1e-6) return null
  const key = `${m.join(',')}|${JSON.stringify(path)}|${z.join(',')}|${mode}|${twist}`
  const hit = deepCache.get(line)
  if (hit?.key === key) return hit.value
  const closed = path.closed && path.points.length > 1
  const { down, plane } = lineAxes(m)
  let curve = sampleCurve3(cubics3(path, z), closed, 2, m), frames = curveFrames(curve, mode, down, plane, twist)
  // Стоящие буквы на замкнутой линии смотрят наружу, как у кольца: спереди читаются, сзади видны с обратной стороны.
  // Линия, нарисованная в другую сторону, обходится наоборот от той же первой точки
  if (mode === 'upright' && closed && facesInward(curve, frames)) {
    const order = [0, ...path.points.map((_, i) => i).slice(1).reverse()]
    const back = { closed, points: order.map(i => ({ p: path.points[i].p, i: path.points[i].o, o: path.points[i].i })) }
    curve = sampleCurve3(cubics3(back, order.map(i => z[i])), closed, 2, m)
    frames = curveFrames(curve, mode, down, plane, twist)
  }
  const sig = `${curve.n}|${curve.length.toFixed(3)}|${key.length}|${hashOf(key)}`
  const value: DeepCurve = { curve, frames, key: sig, toJSON: () => sig }
  deepCache.set(line, { key, value })
  return value
}

/** Лицо букв в среднем смотрит к середине линии. */
function facesInward(c: Curve3, frames: Float64Array) {
  const mid = [0, 1, 2].map(k => c.xyz.reduce((a, v, i) => i % 3 === k ? a + v : a, 0) / c.n)
  let sum = 0
  for (let i = 0; i + 1 < c.n; i++) {
    const t = [0, 1, 2].map(k => c.xyz[(i + 1) * 3 + k] - c.xyz[i * 3 + k]), d = [frames[i * 3], frames[i * 3 + 1], frames[i * 3 + 2]]
    const face = [-(t[1] * d[2] - t[2] * d[1]), -(t[2] * d[0] - t[0] * d[2]), -(t[0] * d[1] - t[1] * d[0])]
    sum += face.reduce((a, v, k) => a + v * (c.xyz[i * 3 + k] - mid[k]), 0)
  }
  return sum < 0
}

function hashOf(s: string) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return (h >>> 0).toString(36)
}
