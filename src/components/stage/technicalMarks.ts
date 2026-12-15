/// Экранная графика технического просмотра. Все размеры и зазоры заданы в CSS-пикселях.
import type { MotionSample } from '../../lib/technicalMotion'

export type Point = [number, number]
export type Pen = CanvasRenderingContext2D
export type Rect = { left: number; top: number; right: number; bottom: number }

const INK = '#0a0d16'
export const TRAIL_COLOR = '#d4d4d4'
const TAU = Math.PI * 2
export const distance = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1])

/** Тонкая тёмная кромка под цветом сохраняет контраст и на белом, и на пёстром видео. */
export function stroke(g: Pen, path: Path2D, color: string, width: number, alpha: number, dash: number[] = []) {
  g.setLineDash(dash)
  g.strokeStyle = INK
  g.lineWidth = width + (width >= 1.75 ? 2 : 1.5)
  g.globalAlpha = alpha * (width >= 1.75 ? 0.8 : 0.6)
  g.stroke(path)
  g.strokeStyle = color
  g.lineWidth = width
  g.globalAlpha = alpha
  g.stroke(path)
}

function fill(g: Pen, path: Path2D, color: string, alpha: number) {
  g.fillStyle = color
  g.globalAlpha = alpha
  g.fill(path)
}

function dot(x: number, y: number, r: number) {
  const path = new Path2D()
  path.arc(x, y, r, 0, TAU)
  return path
}

// В Canvas «transparent» даёт тёмный ободок на светлом фоне. Гасим только альфу.
function fade(g: Pen, x: number, y: number, from: number, to: number, color: string) {
  const gradient = g.createRadialGradient(x, y, from, x, y, to)
  gradient.addColorStop(0, color)
  gradient.addColorStop(1, `rgb(from ${color} r g b / 0)`)
  return gradient
}

/** Центр квадрата точно в углу проекции. Размер и ориентация, как у ручек редактора. */
export function corners(g: Pen, q: Point[], detail: boolean, alpha: number) {
  const size = detail ? 6 : 4
  const marks = new Path2D()
  for (const [x, y] of q) marks.rect(x - size / 2, y - size / 2, size, size)
  g.setLineDash([])
  g.strokeStyle = INK
  g.lineWidth = 2
  g.globalAlpha = alpha * 0.88
  g.stroke(marks)
  fill(g, marks, '#f5f7fb', alpha)
}

export function target(g: Pen, [x, y]: Point, color: string, alpha: number, active: boolean) {
  if (!Number.isFinite(x + y)) return
  if (active) {
    g.globalAlpha = alpha * 0.48
    g.fillStyle = fade(g, x, y, 5, 16, color)
    g.fillRect(x - 16, y - 16, 32, 32)
    fill(g, dot(x, y, 6.5), INK, alpha * 0.92)
    stroke(g, dot(x, y, 5), color, 1.75, alpha)
    fill(g, dot(x, y, 2), '#fff', alpha)
  } else {
    fill(g, dot(x, y, 3.75), INK, 0.92)
    fill(g, dot(x, y, 2.5), color, 1)
  }
}

/** Сплошной след светлеет у опоры. Интервалы между точками показывают скорость. */
export function trail(g: Pen, samples: MotionSample[], key: 'pivot' | 'corner' | 'opposite', frame: number, fps: number,
  k: number, alpha: number, detail: boolean, obstacles?: Rect[]) {
  const now = samples.findIndex(s => s.f === frame)
  const origin = samples[now]?.[key]
  if (!origin || !Number.isFinite(origin[0] + origin[1])) return false
  const ox = origin[0] * k, oy = origin[1] * k
  const arrowAt = detail ? Infinity : 26
  let drawn = false
  for (const dir of [-1, 1]) {
    const past = dir < 0
    const path = new Path2D(), marks = new Path2D()
    let x = ox, y = oy, length = 0, lastMark = 0
    let ax = ox, ay = oy, u = 0, v = 0
    path.moveTo(x, y)
    for (let i = now + dir; samples[i]; i += dir) {
      const s = samples[i], p = s[key]
      if (!p || !Number.isFinite(p[0] + p[1])) break
      const dx = p[0] * k - x, dy = p[1] * k - y, step = Math.hypot(dx, dy)
      if (step > 16000) break
      if (step < 0.25) continue
      obstacles?.push({ left: Math.min(x, x + dx), right: Math.max(x, x + dx), top: Math.min(y, y + dy), bottom: Math.max(y, y + dy) })
      length += step
      x += dx
      y += dy
      path.lineTo(x, y)
      // В тесном кадре стрелка остаётся рядом со своей опорой, даже когда пути сходятся в одну точку.
      if (!past && length - step < arrowAt) {
        u = dx / step
        v = dy / step
        const back = Math.max(0, length - arrowAt)
        ax = x - u * back
        ay = y - v * back
      }
      if (past && detail && length > 14 && length - lastMark > 9 && s.f % Math.max(1, Math.round(fps / 8)) === 0) {
        const radius = 2.6 - Math.min(1, Math.abs(s.f - frame) / fps)
        marks.moveTo(x + radius, y)
        marks.arc(x, y, radius, 0, TAU)
        lastMark = length
      }
    }
    if (length < 6) continue
    drawn = true
    if (past) {
      stroke(g, path, TRAIL_COLOR, detail ? 2 : 1.5, alpha)
      if (detail) {
        g.strokeStyle = fade(g, ox, oy, 0, length, TRAIL_COLOR)
        g.lineWidth = 6
        g.globalAlpha = 0.16 * alpha
        g.stroke(path)
        if (length > 18 && length - lastMark > 6) marks.addPath(dot(x, y, 2.1))
        g.strokeStyle = INK
        g.lineWidth = 1.75
        g.globalAlpha = alpha * 0.8
        g.stroke(marks)
        fill(g, marks, TRAIL_COLOR, alpha)
      }
    } else {
      stroke(g, path, TRAIL_COLOR, detail ? 2 : 1.5, alpha, detail ? [5.5, 6.5] : [4, 5.5])
      if (length < 17 || alpha < 0.4) continue
      const r = detail ? 7 : 5
      const arrow = new Path2D()
      arrow.moveTo(ax, ay)
      arrow.lineTo(ax - r * (u + v * 0.46), ay - r * (v - u * 0.46))
      arrow.lineTo(ax - r * u * 0.74, ay - r * v * 0.74)
      arrow.lineTo(ax - r * (u - v * 0.46), ay - r * (v + u * 0.46))
      arrow.closePath()
      stroke(g, arrow, TRAIL_COLOR, 1, alpha)
      fill(g, arrow, TRAIL_COLOR, alpha)
    }
  }
  return drawn
}

export interface Readout {
  x: number
  y: number
  pivot: Point
  color: string
  elapsed: number
}

/** Координаты не перекрывают соседние объекты, линии движения и другие подписи.
 * Гасим их по мере сближения, без перестановки табличек при каждом пересечении. */
export function readout(g: Pen, label: Readout, obstacles: Rect[], viewport: Rect) {
  const { x, y, color, pivot, elapsed } = label
  const left = Math.round(x) - 48, top = Math.round(y) - 32
  const right = left + 96, bottom = top + 22
  let space = Math.min(left - viewport.left, viewport.right - right, top - viewport.top, viewport.bottom - bottom)
  if (space <= 2) return
  for (const r of obstacles) {
    space = Math.min(space, Math.max(left - r.right, r.left - right, top - r.bottom, r.top - bottom))
    if (space <= 2) return
  }
  obstacles.push({ left, top, right, bottom })
  const alpha = Math.min(1, (space - 2) / 7)
  const card = new Path2D()
  card.roundRect(left, top, 96, 22, 5)
  fill(g, card, INK, alpha * 0.94)
  g.setLineDash([])
  g.strokeStyle = '#ffffff'
  g.globalAlpha = alpha * 0.17
  g.lineWidth = 1
  g.stroke(card)
  g.fillStyle = '#ffffff'
  g.fillRect(left + 7, bottom - 3, 82, 1)
  g.globalAlpha = alpha
  g.fillStyle = color
  g.fillRect(left + 7, bottom - 3, 82 * Math.max(0, Math.min(1, elapsed)), 1)
  g.font = '600 10px system-ui, sans-serif'
  g.textAlign = 'left'
  g.fillText('X', left + 8, top + 14)
  g.fillText('Y', left + 52, top + 14)
  g.font = '500 11px Menlo, monospace'
  g.fillStyle = '#f6f8ff'
  g.fillText(String(Math.round(pivot[0])), left + 19, top + 14, 28)
  g.fillText(String(Math.round(pivot[1])), left + 63, top + 14, 28)
}
