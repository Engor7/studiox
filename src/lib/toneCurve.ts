/// Кривые цвета: точки, монотонный сплайн, таблица для рендера. Чистые функции: одни и те же в редакторе и в рендере.
export type CurvePoint = [number, number]
export const CURVE_CHANNELS = ['rgb', 'r', 'g', 'b'] as const
export type CurveChannel = (typeof CURVE_CHANNELS)[number]
export type CurvesData = Record<CurveChannel, CurvePoint[]>

/** Точки не ближе этого по x: иначе наклон между ними уходит в бесконечность. */
export const MIN_GAP = 0.01
const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
const diagonal = (): CurvePoint[] => [[0, 0], [1, 1]]

export const initCurves = (): CurvesData => ({ rgb: diagonal(), r: diagonal(), g: diagonal(), b: diagonal() })

export const isDiagonal = (pts: CurvePoint[]) => pts.length === 2 && pts[0][0] === 0 && pts[0][1] === 0 && pts[1][0] === 1 && pts[1][1] === 1
export const curvesNeutral = (d: CurvesData) => CURVE_CHANNELS.every((c) => isDiagonal(d[c]))

/** Точки из файла: только числа 0..1, по порядку, не слишком близко, не меньше двух. */
function revivePoints(raw: unknown): CurvePoint[] {
  if (!Array.isArray(raw)) return diagonal()
  const pts = raw
    .filter((p): p is [number, number] => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
    .map((p): CurvePoint => [clamp01(p[0]), clamp01(p[1])])
    .sort((a, b) => a[0] - b[0])
  const out: CurvePoint[] = []
  for (const p of pts) if (!out.length || p[0] - out[out.length - 1][0] >= MIN_GAP) out.push(p)
  return out.length >= 2 ? out : diagonal()
}

export function reviveCurves(raw: unknown): CurvesData {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return { rgb: revivePoints(o.rgb), r: revivePoints(o.r), g: revivePoints(o.g), b: revivePoints(o.b) }
}

/**
 * Монотонный сплайн (PCHIP): между точками не выгибается за их значения, поэтому кривая не даёт лишних перегибов.
 * До первой точки и после последней — горизонтально: это чёрная и белая точки, как в привычных редакторах.
 */
export function splineFn(pts: CurvePoint[]): (x: number) => number {
  const n = pts.length
  const h: number[] = []
  const d: number[] = []
  for (let i = 0; i < n - 1; i++) {
    h[i] = pts[i + 1][0] - pts[i][0]
    d[i] = (pts[i + 1][1] - pts[i][1]) / h[i]
  }
  const m: number[] = new Array(n)
  m[0] = d[0]
  m[n - 1] = d[n - 2]
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) m[i] = 0
    else {
      const w1 = 2 * h[i] + h[i - 1]
      const w2 = h[i] + 2 * h[i - 1]
      m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])
    }
  }
  return (x) => {
    if (x <= pts[0][0]) return pts[0][1]
    if (x >= pts[n - 1][0]) return pts[n - 1][1]
    let i = 0
    while (x > pts[i + 1][0]) i++
    const t = (x - pts[i][0]) / h[i]
    const t2 = t * t
    const t3 = t2 * t
    return (2 * t3 - 3 * t2 + 1) * pts[i][1] + (t3 - 2 * t2 + t) * h[i] * m[i] + (-2 * t3 + 3 * t2) * pts[i + 1][1] + (t3 - t2) * h[i] * m[i + 1]
  }
}

/** Таблица 256 × RGBA: каждый канал проходит свою кривую, потом общую. */
export function curvesTable(d: CurvesData) {
  const out = new Float32Array(256 * 4)
  const master = splineFn(d.rgb)
  const r = splineFn(d.r)
  const g = splineFn(d.g)
  const b = splineFn(d.b)
  for (let i = 0; i < 256; i++) {
    const x = i / 255
    out[i * 4] = clamp01(master(r(x)))
    out[i * 4 + 1] = clamp01(master(g(x)))
    out[i * 4 + 2] = clamp01(master(b(x)))
    out[i * 4 + 3] = 1
  }
  return out
}
