/// Точки линии за точкой слежения (2026-11-23): конец линии держится за объектом в видео, остальные точки стоят.
/// Точка в мире = (мир линии)·(своя точка) + сдвиг объекта P(t) − P(at) — как «Следовать за» у слоя, только для одной
/// точки: в момент привязки сдвиг нулевой, точка не прыгает. Ручки изгиба едут вместе с точкой.
/// Свои точки линии (`linePath`) правятся как всегда: показанное минус сдвиг (`shiftFlat(…, −1)`).
import { STRIDE, fromFlat, toFlat, type BezierPath } from './bezier'
import { linePathAt } from './contour'
import { trackShift } from './follow'
import { worldMat4 } from './transform'
import type { Clip, LineClip, LinePin, PathValue } from './types'

type Size = { width: number; height: number }

/** Сдвиг каждой точки в единицах слоя в момент t (x, y подряд); null — ни одна точка сейчас не едет. */
export function pinShifts(clips: Clip[], c: LineClip, t: number, fps: number, size: Size, n: number): Float64Array | null {
  if (!c.pins?.length) return null
  const m = worldMat4(clips, c, t, fps, size)
  // Сдвиг мира → единицы слоя: обратная линейная часть матрицы в плоскости кадра (трекер знает только кадр)
  const det = m[0] * m[5] - m[1] * m[4]
  if (Math.abs(det) < 1e-12) return null
  let out: Float64Array | null = null
  for (const pin of c.pins) {
    if (pin.point >= n) continue
    const d = trackShift(clips, pin, t, fps, size)
    if (!d) continue
    out ??= new Float64Array(n * 2)
    out[pin.point * 2] = (m[5] * d[0] - m[4] * d[1]) / det
    out[pin.point * 2 + 1] = (m[0] * d[1] - m[1] * d[0]) / det
  }
  return out
}

/** Точки со сдвигом (sign = 1) или без него (−1): ручки относительные, их не трогаем. */
export function shiftFlat(v: PathValue, sh: Float64Array | null, sign: 1 | -1): PathValue {
  if (!sh) return v
  const out = [...v]
  for (let i = 0; i * STRIDE < out.length && i * 2 < sh.length; i++) {
    out[i * STRIDE] += sign * sh[i * 2]
    out[i * STRIDE + 1] += sign * sh[i * 2 + 1]
  }
  return out
}

/** Путь линии, каким он показан в момент t: свои точки и сдвиг привязанных. Без привязок — тот же объект. */
export function pinnedPathAt(clips: Clip[], c: LineClip, t: number, fps: number, size: Size): BezierPath {
  const path = linePathAt(c, t, fps)
  const sh = pinShifts(clips, c, t, fps, size, path.points.length)
  return sh ? fromFlat(shiftFlat(toFlat(path), sh, 1), path.closed) : path
}

/** Номера привязанных точек после вставки точки за номером s. */
export const pinsAfterInsert = (pins: LinePin[], s: number) => pins.map((p) => p.point > s ? { ...p, point: p.point + 1 } : p)

/** Номера привязанных точек после удаления: привязка убранной точки уходит. */
export const pinsAfterRemove = (pins: LinePin[], removed: number[]) =>
  pins.filter((p) => !removed.includes(p.point)).map((p) => ({ ...p, point: p.point - removed.filter((i) => i < p.point).length }))
