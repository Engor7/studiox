/// Ключи на строке таймлайна: собираются из клипов строки, рисуются на canvas (только видимая часть),
/// попадание считается в JS — тысячи ключей дешевле, чем DOM.
/// Значок светло-серый, выделенный — синий с белой обводкой (просьба 2026-12-08: без цветов объектов); форма — тип интерполяции.
import { useLayoutEffect, useRef } from 'react'
import { themeColor, useTheme } from '../../lib/theme'
import { keyTime, keyWindow } from '../../lib/anim'
import { keyShape, type KeyShape } from '../../lib/ease'
import { clipEnd } from '../../lib/project'
import type { Clip } from '../../lib/types'
import { T_PAD } from './layout'

/** Часть значка: ключи одного объекта в этой точке */
export interface KeyPart {
  clipId: string
  name: string
  color: string
  shape: KeyShape
  ids: string[]
  selected: boolean
  allSelected: boolean
  locked: boolean
  hidden: boolean
}

/** Значок: все ключи в одной точке строки. У разных объектов — свои части. */
export interface KeyMark {
  x: number
  t: number
  parts: KeyPart[]
}

export const KEY_R = 5.5
/** Ключи ближе этого (px) рисуются одним значком: иначе верхний прячет нижний */
const MERGE_PX = 1.5
export const KEY_HIT_PX = 7

/**
 * Значки строки. paths — какие свойства считать (все — сводка).
 * Части одного значка идут от верхнего объекта к нижнему.
 */
export function rowMarks(
  clips: Clip[],
  paths: (c: Clip) => string[],
  keySelection: ReadonlySet<string>,
  fps: number,
  pps: number,
  isLocked: (c: Clip) => boolean = (c) => c.locked,
  isHidden: (c: Clip) => boolean = (c) => c.hidden,
): KeyMark[] {
  const points: { t: number; x: number; clip: Clip; ids: string[]; shape: KeyShape }[] = []
  for (const c of clips) {
    const perFrame = new Map<number, { ids: string[]; shape: KeyShape }>()
    for (const path of paths(c)) {
      const p = c.props[path]
      if (!p) continue
      const [wa, wb] = keyWindow(c, fps)
      for (let i = 0; i < p.keys.length; i++) {
        const k = p.keys[i]
        if (k.f < wa || k.f > wb) continue
        const shape = keyShape(k.ease, p.keys[i - 1]?.ease, i + 1 < p.keys.length)
        const cur = perFrame.get(k.f)
        if (cur) {
          cur.ids.push(k.id)
          // Разные типы в одной точке сводки — ромб
          if (cur.shape !== shape) cur.shape = 'diamond'
        } else perFrame.set(k.f, { ids: [k.id], shape })
      }
    }
    for (const [f, v] of perFrame) {
      const t = keyTime(c, f, fps)
      points.push({ t, x: T_PAD + t * pps, clip: c, ids: v.ids, shape: v.shape })
    }
  }
  points.sort((a, b) => a.x - b.x)
  const marks: KeyMark[] = []
  for (const pt of points) {
    let m = marks[marks.length - 1]
    if (!m || pt.x - m.x >= MERGE_PX) {
      m = { x: pt.x, t: pt.t, parts: [] }
      marks.push(m)
    }
    let part = m.parts.find((x) => x.clipId === pt.clip.id)
    if (!part) {
      part = { clipId: pt.clip.id, name: pt.clip.name, color: pt.clip.color, shape: pt.shape, ids: [], selected: false, allSelected: true, locked: isLocked(pt.clip), hidden: isHidden(pt.clip) }
      m.parts.push(part)
    } else if (part.shape !== pt.shape) part.shape = 'diamond'
    for (const id of pt.ids) {
      part.ids.push(id)
      if (keySelection.has(id)) part.selected = true
      else part.allSelected = false
    }
  }
  // Верхний объект — первым: он позже в списке клипов
  const order = new Map(clips.map((c, i) => [c.id, i]))
  for (const m of marks) if (m.parts.length > 1) m.parts.sort((a, b) => (order.get(b.clipId) ?? 0) - (order.get(a.clipId) ?? 0))
  return marks
}

/** Значок под точкой x; среди близких — ближайший. Значки заблокированных объектов не отвечают. */
export function hitMark(marks: KeyMark[], x: number): KeyMark | null {
  let best: KeyMark | null = null
  let bd = KEY_HIT_PX + 1e-6
  for (const m of marks) {
    const d = Math.abs(m.x - x)
    if (d < bd && m.parts.some((p) => !p.locked)) {
      bd = d
      best = m
    }
  }
  return best
}

export function shapePath(ctx: CanvasRenderingContext2D, shape: KeyShape, x: number, y: number, r: number) {
  ctx.beginPath()
  if (shape === 'diamond') {
    ctx.moveTo(x, y - r)
    ctx.lineTo(x + r, y)
    ctx.lineTo(x, y + r)
    ctx.lineTo(x - r, y)
  } else if (shape === 'square') {
    const a = r * 0.78
    ctx.rect(x - a, y - a, a * 2, a * 2)
  } else {
    // Песочные часы: как в AE, сужение в середине, но значок остаётся различимым на малом размере
    const a = r * 0.84
    const b = r * 0.2
    ctx.moveTo(x - a, y - r * 0.92)
    ctx.lineTo(x + a, y - r * 0.92)
    ctx.lineTo(x + b, y)
    ctx.lineTo(x + a, y + r * 0.92)
    ctx.lineTo(x - a, y + r * 0.92)
    ctx.lineTo(x - b, y)
  }
  ctx.closePath()
}

/** Один значок: у каждого объекта своя вертикальная полоска своей формы (до 4). */
function drawMark(ctx: CanvasRenderingContext2D, m: KeyMark, x: number, y: number, r: number, ink: { key: string; line: string; on: string; onLine: string }) {
  const parts = m.parts.slice(0, 4)
  const n = parts.length
  const selected = m.parts.some((p) => p.selected)
  const w = r * 2 + 3
  parts.forEach((p, i) => {
    ctx.save()
    if (n > 1) {
      ctx.beginPath()
      ctx.rect(x - w / 2 + (w * i) / n, y - w / 2, w / n, w)
      ctx.clip()
    }
    ctx.globalAlpha = p.hidden || p.locked ? 0.45 : 1
    shapePath(ctx, p.shape, x, y, r)
    ctx.fillStyle = p.selected ? ink.on : ink.key
    ctx.fill()
    ctx.globalAlpha = 1
    ctx.lineJoin = 'round'
    // Обводка — только где она задана темой: в светлой ключи сплошные, без каёмки (просьба 2026-12-09 «не аккуратно»)
    const line = selected ? ink.onLine : ink.line
    if (line !== 'transparent') {
      ctx.strokeStyle = line
      ctx.lineWidth = selected ? 1.2 : 1
      ctx.stroke()
    }
    ctx.restore()
  })
}

/** Окно клипа на строке свойства: видно, где значения действуют. */
export const clipBands = (clips: Clip[], pps: number) => clips.map((c) => ({ x0: T_PAD + c.start * pps, x1: T_PAD + clipEnd(c) * pps, kind: c.kind }))

export function KeyCanvas({
  marks,
  bands,
  y,
  left,
  width,
  height,
}: {
  marks: KeyMark[]
  bands?: { x0: number; x1: number; kind: Clip['kind'] }[]
  /** Центр значков по вертикали */
  y: number
  /** Видимая часть дорожек: левый край (px от начала дорожек) и ширина */
  left: number
  width: number
  height: number
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const theme = useTheme((s) => s.theme)
  useLayoutEffect(() => {
    const cv = ref.current
    if (!cv) return
    // В светлой теме ключи почти чёрные и без обводки (просьбы 2026-12-09): цвета — токены key, key-line, key-on-line
    const ink = { key: themeColor('key'), line: themeColor('key-line'), on: themeColor('accent'), onLine: themeColor('key-on-line') }
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const W = Math.max(1, Math.round(width * dpr))
    const H = Math.max(1, Math.round(height * dpr))
    if (cv.width !== W) cv.width = W
    if (cv.height !== H) cv.height = H
    const ctx = cv.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)
    // Окна клипов на строках свойств (просьба 2026-12-08): заливка тоном вида чуть заметнее, цветных краёв нет — границы
    // окна, в том числе между соседними клипами, — черта цветом фона окна
    if (bands) {
      const edge = themeColor('bg')
      for (const b of bands) {
        const a = Math.max(0, b.x0 - left)
        const e = Math.min(width, b.x1 - left)
        if (e <= a) continue
        ctx.globalAlpha = 0.14
        ctx.fillStyle = themeColor(`kind-${b.kind}-hi`)
        ctx.fillRect(a, 3, e - a, height - 6)
        ctx.globalAlpha = 1
        ctx.fillStyle = edge
        if (b.x0 - left >= 0) ctx.fillRect(a, 3, 1, height - 6)
        if (b.x1 - left <= width) ctx.fillRect(e - 1, 3, 1, height - 6)
      }
    }
    for (const m of marks) {
      const x = m.x - left
      if (x < -KEY_R * 2 || x > width + KEY_R * 2) continue
      // На целый пиксель экрана: ромб остаётся резким
      drawMark(ctx, m, Math.round(x * dpr) / dpr, y, KEY_R, ink)
    }
  }, [marks, bands, y, left, width, height, theme])
  return <canvas ref={ref} className="pointer-events-none absolute top-0 z-[3]" style={{ left, width, height }} />
}
