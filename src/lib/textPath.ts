/// Геометрия строки в единицах слоя. Буквы, ручки и проверка пользуются одной линией.
import { lineShape } from './linePath'
import type { BezierPath } from './bezier'
import type { DeepCurve } from './textCurve'

export type TextPathKind = 'none' | 'arc' | 'circle' | 'wave' | 'own' | 'layer' | 'ring'
export interface TextPathSpec {
  kind: TextPathKind
  bend: number
  radius: number
  start: number
  height: number
  wavelength: number
  phase: number
  shift: number
  offset?: number
  length: number
  fit: boolean
  inside: boolean
  upright: boolean
  anchor?: 'baseline' | 'center' | 'top' | 'bottom'
  reverse?: boolean
  origin?: number
  runEnd?: 'stop' | 'exit' | 'fly'
  curve?: BezierPath
  /** Линия в пространстве: раскладка по её длине, буквы ставит рендер (x, y точки — место в ровной строке) */
  deep?: DeepCurve
  align?: 'left' | 'center' | 'right'
  ends?: 'hide' | 'extend'
}
export interface PathPoint { x: number; y: number; angle: number }

/** Общие границы для генератора ключей и растра: ширина букв не меняется при растяжении интервалов. */
export function textRunSpan(length: number, anchor: number, factor: number, px: number, points: { s: number; margin: number; advance: number }[]) {
  const positions = points.map(p => p.s * factor)
  const front = Math.max(...points.map((p, i) => positions[i] + Math.max(p.advance / 2, p.margin)))
  const tail = Math.min(...points.map((p, i) => positions[i] - Math.max(p.advance / 2, p.margin)))
  const flyStart = length - anchor - tail + px * 0.5, flyLength = Math.max(px * 2, (front - tail) * 0.5)
  return { stop: length - anchor - front - 1, exit: length - anchor - Math.min(...positions) + px, fly: flyStart + flyLength, flyStart, flyLength }
}
const TAU = Math.PI * 2
const sinc = (x: number) => Math.abs(x) < 1e-4 ? 1 - x * x / 6 : Math.sin(x) / x

export function createTextPath(p: TextPathSpec, width: number) {
  if (p.deep) return createDeepPath(p, width)
  if (p.curve) return createCurvePath(p, width)
  const span = Math.max(1, p.kind === 'arc' && p.fit ? p.length : width)
  const theta = p.bend * Math.PI / 180
  const radius = Math.max(1, p.radius)
  const circumference = TAU * radius
  const factor = p.fit ? p.kind === 'circle' || p.kind === 'ring' ? circumference / Math.max(1, width) : span / Math.max(1, width) : 1
  const frequency = TAU / Math.max(1, p.wavelength)
  const waveY = (x: number) => -p.height * Math.sin((x + width / 2) * frequency - p.phase * TAU)
  const waveSlope = (x: number) => -p.height * frequency * Math.cos((x + width / 2) * frequency - p.phase * TAU)
  // Длина синусоиды интегрируется один раз: расстояния между буквами не меняются на крутых склонах.
  const range = Math.max(width, Math.abs(p.shift) + width, p.wavelength) * 2
  const steps = 2048, dx = range / steps
  const lengths = p.kind === 'wave' && !p.upright ? new Float64Array(steps * 2 + 1) : null
  if (lengths) {
    for (let i = 1; i < lengths.length; i++) lengths[i] = lengths[i - 1] + dx * Math.hypot(1, waveSlope((i - steps - 0.5) * dx))
  }
  const waveX = (s: number) => {
    const target = s + lengths![steps]
    let lo = 0, hi = steps * 2
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (lengths![m] <= target) lo = m; else hi = m }
    return (lo - steps + (target - lengths![lo]) / (lengths![hi] - lengths![lo])) * dx
  }
  const point = (s: number, n = 0): PathPoint => {
    const original = s
    s = s * factor + p.shift
    if (p.kind === 'arc') {
      const a = s * theta / Math.max(1, span - n * theta)
      // Разность косинусов через синусы сохраняет точность возле нулевого изгиба.
      const limit = Math.PI * 4 / 3, a0 = Math.abs(theta)
      // После 240° обычная стрела дуги начинает идти обратно. Продолжаем её по касательной,
      // чтобы тяга вверх увеличивала изгиб вплоть до полного оборота, сохраняя сам радиус.
      const sag = a0 > limit ? -Math.sign(theta) * span * (1.5 / limit + (a0 - limit) * (Math.sin(limit / 2) / (2 * limit) - 1.5 / limit ** 2))
        : -span * theta / 8 * sinc(theta / 4) ** 2
      const y = (p.origin ?? 0) + sag + n + s * a / 2 * sinc(a / 2) ** 2
      return { x: s * sinc(a), y, angle: a }
    }
    if (p.kind === 'circle') {
      const direction = p.inside ? -1 : 1
      const rowRadius = Math.max(1, radius - direction * n)
      const rowFactor = p.fit ? TAU * rowRadius / Math.max(1, width) : 1
      const a = direction * (((original + width / 2) * rowFactor + p.shift) / rowRadius + p.start * Math.PI / 180)
      const phi = (p.inside ? Math.PI / 2 : -Math.PI / 2) + a
      const angle = phi + direction * Math.PI / 2
      return { x: rowRadius * Math.cos(phi), y: rowRadius * Math.sin(phi), angle }
    }
    if (p.kind === 'wave') {
      if (p.upright) return { x: s, y: waveY(s) + n, angle: 0 }
      const x = waveX(s), a = Math.atan(waveSlope(x))
      return { x: x - n * Math.sin(a), y: waveY(x) + n * Math.cos(a), angle: p.upright ? 0 : a }
    }
    return { x: s, y: n, angle: 0 }
  }
  return { point, span, radius, factor, waveY, waveSlope }
}

/**
 * Линия в пространстве: расстояние по ней — как у плоской своей линии (выравнивание, растяжение, сдвиг, концы),
 * а точка остаётся местом буквы в ровной строке: на кривую клетку буквы ставит рендер.
 */
function createDeepPath(p: TextPathSpec, width: number) {
  const L = p.deep!.curve.length, closed = p.deep!.curve.closed
  const factor = p.fit ? L / Math.max(1, width) : 1
  const anchor = p.align === 'left' ? width * factor / 2 : p.align === 'right' ? L - width * factor / 2 : L / 2
  const point = (s: number, normal = 0) => {
    const distance = s * factor + anchor + p.shift
    const d = closed && L && !p.runEnd ? ((distance % L) + L) % L : distance
    return { x: s, y: normal, angle: 0, distance, opacity: closed && !p.runEnd || p.ends === 'extend' || d >= 0 && d <= L ? 1 : 0 }
  }
  return { point, span: L, radius: p.radius, factor, waveY: (_x: number) => 0, waveSlope: (_x: number) => 0 }
}

/** Таблица длин общая с линией; мелкий шаг нужен для букв на крутых изгибах. */
function createCurvePath(p: TextPathSpec, width: number) {
  const shape = lineShape(p.curve!, { width: 0, widthStart: 1, widthEnd: 1, amp: 0, waveLength: 1, phase: 0, ease: 0 }, 0.5)
  const n = shape.n, pts = shape.pts
  // У вертикальных букв волны расстояние задано по X. При превращении в свою
  // кривую сохраняем ту же раскладку; на немонотонном пути остаётся длина дуги.
  const horizontal = p.upright && !shape.closed && Array.from({ length: Math.max(0, n - 1) }, (_, i) => pts[(i + 1) * 4] >= pts[i * 4]).every(Boolean)
  const L = horizontal && n ? pts[(n - 1) * 4] - pts[0] : shape.length
  const along = (i: number) => horizontal ? (pts[i * 4] - pts[0]) / (L || 1) : pts[i * 4 + 3]
  const factor = p.fit ? L / Math.max(1, width) : 1
  const anchor = p.align === 'left' ? width * factor / 2 : p.align === 'right' ? L - width * factor / 2 : L / 2
  const point = (s: number, normal = 0) => {
    const distance = s * factor + anchor + p.shift
    let d = distance
    if (shape.closed && L && !p.runEnd) d = ((d % L) + L) % L
    const u = Math.max(0, Math.min(1, d / (L || 1)))
    let lo = 0, hi = n - 1
    while (hi - lo > 1) { const m = (hi + lo) >> 1; if (along(m) <= u) lo = m; else hi = m }
    if (n < 2) return { x: 0, y: 0, angle: 0, distance, opacity: 0 }
    const a = lo * 4, b = hi * 4
    const k = (u - along(lo)) / Math.max(1e-12, along(hi) - along(lo))
    const angle = Math.atan2(pts[b + 1] - pts[a + 1], pts[b] - pts[a])
    const extra = d < 0 ? d : d > L ? d - L : 0
    return { x: pts[a] + (pts[b] - pts[a]) * k + (horizontal ? extra : Math.cos(angle) * extra) - (p.upright ? 0 : Math.sin(angle) * normal),
      y: pts[a + 1] + (pts[b + 1] - pts[a + 1]) * k + (horizontal ? Math.tan(angle) * extra : Math.sin(angle) * extra) + (p.upright ? normal : Math.cos(angle) * normal),
      angle: p.upright ? 0 : angle, distance, opacity: shape.closed && !p.runEnd || p.ends === 'extend' || d >= 0 && d <= L ? 1 : 0 }
  }
  return { point, span: L, radius: p.radius, factor, waveY: (_x: number) => 0, waveSlope: (_x: number) => 0 }
}
