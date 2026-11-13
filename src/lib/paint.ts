/// Цвета и координаты покрытия: всё анимируемое остаётся обычными свойствами слоя.
import { colorAt, numAt, valueAt } from './anim'
import type { Clip, Color, LineClip, Paint, ShapeClip, TextClip } from './types'

export type PaintClip = ShapeClip | TextClip | LineClip
export type PaintSide = 'fill' | 'stroke'
export const isPainted = (c: Clip): c is PaintClip => c.kind === 'shape' || c.kind === 'text' || c.kind === 'line'
/** У линии нет заливки: выключенная окраска вместо поля */
const NO_FILL: Paint = { on: false, mode: 'solid', stops: [] }
export const paintOf = (c: PaintClip, side: PaintSide): Paint => side === 'stroke' ? c.strokePaint : c.kind === 'line' ? NO_FILL : c.fillPaint
export const paintKey = (side: PaintSide) => side === 'fill' ? 'fillPaint' : 'strokePaint'
export const solidPath = (c: PaintClip, side: PaintSide) => c.kind === 'text' ? side === 'fill' ? 'textColor' : 'strokeColor' : side
/** Режимы окраски слоя: «Вдоль линии» есть только у линии */
export const paintModes = (c: Pick<Clip, 'kind'>) => ['solid', 'linear', 'radial', 'conic', ...(c.kind === 'line' ? ['along'] : [])] as Paint['mode'][]
export const paintPath = (side: PaintSide, key: string, id?: string) => `paint:${side}${id ? `:${id}` : ''}.${key}`
const clamp = (v: number) => Math.min(1, Math.max(0, v))

export function paintAt(c: PaintClip, side: PaintSide, time: number, fps: number) {
  const p = paintOf(c, side)
  const color = colorAt(c, solidPath(c, side), time, fps)
  const stops = p?.mode !== 'solid' ? (p?.stops ?? []).map(s => ({
    color: valueAt<Color>(c, paintPath(side, 'color', s.id), time, fps, color).map(clamp) as Color,
    pos: clamp(numAt(c, paintPath(side, 'pos', s.id), time, fps)),
  })).sort((a, b) => a.pos - b.pos) : []
  return { on: p?.on !== false, mode: stops.length >= 2 ? p!.mode : 'solid', color: color.map(clamp) as Color, stops,
    angle: numAt(c, paintPath(side, 'angle'), time, fps),
    center: valueAt(c, paintPath(side, 'center'), time, fps, [0.5, 0.5, 0]),
    scale: Math.max(0.001, numAt(c, paintPath(side, 'scale'), time, fps, 1)),
  }
}

export function strokeTrim(c: PaintClip, time: number, fps: number) {
  return { start: clamp(numAt(c, 'strokeStart', time, fps)), end: clamp(numAt(c, 'strokeEnd', time, fps, 1)), offset: numAt(c, 'strokeOffset', time, fps) }
}
export const trimmed = (v: ReturnType<typeof strokeTrim>) => v.start > 0 || v.end < 1
function sameSolid(c: PaintClip, side: PaintSide) {
  const paint = paintOf(c, side), solid = c.props[solidPath(c, side)]
  if (!paint || paint.mode === 'solid') return true
  if (!solid || solid.keys.length || solid.behaviors?.length) return false
  return paint.stops.length >= 2 && paint.stops.every(s => {
    const p = c.props[paintPath(side, 'color', s.id)]
    return p && !p.keys.length && !p.behaviors?.length && JSON.stringify(p.v) === JSON.stringify(solid.v)
  })
}
/** Только что созданный одноцветный градиент сохраняет прежний растр и сглаживание до байта. */
export const painted = (c: ShapeClip | TextClip) => !sameSolid(c, 'fill') || !sameSolid(c, 'stroke') || c.fillPaint?.on === false || c.strokePaint?.on === false && !(c.props.strokeWidth?.v === 0 && !c.props.strokeWidth.keys.length && !c.props.strokeWidth.behaviors?.length)

/** Интерполяция в sRGB между премультиплированными точками не даёт цветного ореола у прозрачного края. */
export function paintColor(stops: { pos: number; color: Color }[], pos: number): Color {
  const sorted = [...stops].sort((a, b) => a.pos - b.pos)
  let a = sorted[0], b = sorted.at(-1)!
  for (const s of sorted) { if (s.pos <= pos) a = s; if (s.pos >= pos) { b = s; break } }
  const t = clamp((pos - a.pos) / Math.max(1e-6, b.pos - a.pos)), alpha = a.color[3] * (1 - t) + b.color[3] * t
  return [0, 1, 2].map(i => alpha > 0 ? (a.color[i] * a.color[3] * (1 - t) + b.color[i] * b.color[3] * t) / alpha : 0).concat(alpha) as Color
}

export function revivePaint(raw: unknown, fallback: Paint, along = false): Paint {
  if (!raw || typeof raw !== 'object') return { ...fallback, stops: [] }
  const p = raw as Paint
  const stops = Array.isArray(p.stops) ? [...new Set(p.stops.flatMap(s => s && typeof s.id === 'string' && /^[\w-]+$/.test(s.id) ? [s.id] : []))].slice(0, 8).map(id => ({ id })) : []
  return { on: p.on !== false, mode: ['linear', 'radial', 'conic', ...(along ? ['along'] : [])].includes(p.mode) && stops.length >= 2 ? p.mode : 'solid', stops }
}
