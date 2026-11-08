/** Общая шкала кадров: индекс кадра ↔ время. Маски всех объектов привязаны к индексам. */

/** Индекс кадра, который показывается в момент t (сек). */
export function frameAt(times: Float64Array, t: number): number {
  const n = times.length
  if (n === 0) return 0
  const eps = 0.002
  if (t < times[0] + eps) return 0
  let lo = 0
  let hi = n - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (times[mid] <= t + eps) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** Время, на которое нужно перемотать <video>, чтобы гарантированно показать кадр i. */
export function seekTime(times: Float64Array, i: number, fps: number): number {
  const n = times.length
  if (n === 0) return 0
  const k = Math.min(n - 1, Math.max(0, i))
  const next = k + 1 < n ? times[k + 1] : times[k] + 1 / (fps || 30)
  return times[k] + Math.min(next - times[k], 1 / (fps || 30)) * 0.3
}

export function clampFrame(times: Float64Array, i: number) {
  return Math.min(times.length - 1, Math.max(0, Math.round(i)))
}
