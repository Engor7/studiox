/// Геометрия строки в единицах слоя. Буквы, ручки и проверка пользуются одной линией.
export type TextPathKind = 'none' | 'arc' | 'circle' | 'wave'
export interface TextPathSpec {
  kind: TextPathKind
  bend: number
  radius: number
  start: number
  height: number
  wavelength: number
  phase: number
  shift: number
  length: number
  fit: boolean
  inside: boolean
  upright: boolean
}
export interface PathPoint { x: number; y: number; angle: number }
const TAU = Math.PI * 2
const sinc = (x: number) => Math.abs(x) < 1e-4 ? 1 - x * x / 6 : Math.sin(x) / x

export function createTextPath(p: TextPathSpec, width: number) {
  const span = Math.max(1, p.kind === 'arc' && p.fit ? p.length : width)
  const theta = p.bend * Math.PI / 180
  const radius = Math.max(1, p.radius)
  const circumference = TAU * radius
  const factor = p.fit ? p.kind === 'circle' ? circumference / Math.max(1, width) : span / Math.max(1, width) : 1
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
      const y = sag + n + s * a / 2 * sinc(a / 2) ** 2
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
