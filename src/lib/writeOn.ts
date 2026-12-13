/// Прорисовка. Длина вдоль кривой задаёт и время, и фазу колебаний, поэтому уже пройденный след неподвижен.
import { polyline, type P2 } from './bezier'
import type { PathValue } from './types'

export const NIBS = { round: 'Круглая кисть', flat: 'Маркер', italic: 'Каллиграфия', dry: 'Сухая кисть' }
export const GESTURES = { even: 'Равномерно', hand: 'От руки', wave: 'Волна', rhythm: 'Ритмично' }
export interface WriteOn {
  nib: keyof typeof NIBS
  gesture: keyof typeof GESTURES
  reverse: boolean
  width: number
  progress: number
  amount: number
}

export function paintWriteOn(ctx: OffscreenCanvasRenderingContext2D, path: PathValue, pen: WriteOn) {
  const { nib, gesture, reverse, width, progress, amount } = pen
  if (progress <= 0 || width <= 0) return
  const pts = polyline(path, false, 64)
  if (reverse) pts.reverse()
  const lengths = [0]
  for (let i = 1; i < pts.length; i++) lengths.push(lengths[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
  const total = lengths[lengths.length - 1]
  if (!total) return
  const tau = 2 * Math.PI
  // Пульс меняет скорость без отскока назад. У кисти след начинается лёгким касанием.
  const beat = gesture === 'rhythm' ? 3 : gesture === 'hand' ? 5 : 0
  const p = beat ? progress - amount * 0.72 * Math.sin(progress * tau * beat) / (tau * beat) : progress
  const touch = nib === 'flat' ? 0 : Math.min(width * 0.5, total * 0.15)
  const reach = p * (total + touch)
  const end = Math.max(0, reach - touch)
  const diameter = touch && reach < touch ? width * reach / touch : width
  const step = Math.max(total / 4096, Math.min(4, width / 8))
  const points: P2[] = []
  let i = 1
  for (let j = 0; j <= Math.ceil(end / step); j++) {
    const s = Math.min(end, j * step)
    while (i < lengths.length - 1 && lengths[i] <= s) i++
    const a = pts[i - 1], b = pts[i]
    const t = (s - lengths[i - 1]) / (lengths[i] - lengths[i - 1] || 1)
    const phase = tau * s / Math.max(12, width)
    const drift = gesture === 'hand' ? 0.038 * Math.sin(phase * 0.8) + 0.018 * Math.sin(phase * 1.97)
      : gesture === 'wave' ? 0.19 * Math.sin(phase / 2.4) : 0
    const d = width * amount * drift * Math.sin(Math.PI * s / total)
    points.push([a[0] + (b[0] - a[0]) * t + d * Math.sin(phase / 3), a[1] + (b[1] - a[1]) * t + d * Math.cos(phase / 3)])
  }
  ctx.save()
  ctx.strokeStyle = '#fff'
  ctx.lineJoin = 'round'
  ctx.lineCap = nib === 'flat' ? 'butt' : 'round'
  // Наклонный эллипс пера. Обратное преобразование оси удерживает её на исходной кривой.
  const tilt = nib === 'italic' ? -Math.PI / 4 : 0
  const aspect = nib === 'italic' ? 0.32 : 1
  const c = Math.cos(tilt), h = Math.sin(tilt)
  ctx.rotate(tilt)
  ctx.scale(1, aspect)
  function stroke(size: number, offset = 0, trim = 0) {
    ctx.beginPath()
    ctx.lineWidth = size
    const n = Math.max(1, points.length - trim)
    for (let j = 0; j < n; j++) {
      const [x, y] = points[j]
      const u = c * x + h * y + offset * 0.55, v = (c * y - h * x) / aspect + offset
      if (!j) ctx.moveTo(u, v)
      ctx.lineTo(u, v)
    }
    ctx.stroke()
  }
  if (nib === 'dry') {
    stroke(diameter * 0.66)
    for (let j = 1; j <= 10; j++) {
      const side = j % 2 ? 1 : -1
      stroke(diameter * (0.012 + (j % 4) * 0.009), side * diameter * (0.31 + j * 0.017), Math.round((j % 4) * diameter * 0.06 / step))
    }
  } else stroke(diameter)
  ctx.restore()
}
