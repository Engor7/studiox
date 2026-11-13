/// Геометрия кадрирования: экранные линии, зоны в долях кадра и прилипание в единицах проекта.
import type { Color, Project } from './types'

export const GRID_KINDS = ['thirds', 'grid', 'golden', 'spiral', 'diagonals', 'triangles', 'center'] as const
export type GridKind = typeof GRID_KINDS[number]
export type SafeZone = 'all' | 'reels' | 'tiktok' | 'shorts' | 'titles'
export interface FrameGuides { x: number[]; y: number[] }
export interface OverlaySettings {
  enabled: boolean
  gridOn: boolean
  guidesOn: boolean
  safeOn: boolean
  kind: GridKind
  columns: number
  rows: number
  rotation: number
  reflected: boolean
  gridColor: Color
  guideColor: Color
  gridWidth: number
  guideWidth: number
  zone: SafeZone
}
export const DEFAULT_OVERLAY: OverlaySettings = {
  enabled: true, gridOn: false, guidesOn: false, safeOn: false,
  kind: 'thirds', columns: 4, rows: 4, rotation: 0, reflected: false,
  gridColor: [1, 1, 1, 0.35], guideColor: [76 / 255, 201 / 255, 240 / 255, 0.85],
  gridWidth: 1, guideWidth: 1, zone: 'all',
}
export const hasOverlay = (o: OverlaySettings) => o.gridOn || o.guidesOn || o.safeOn
const finite = (v: unknown, d: number) => typeof v === 'number' && Number.isFinite(v) ? v : d
const limit = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
export function reviveGuides(raw: unknown): FrameGuides {
  const r = raw as Partial<FrameGuides> | null
  const axis = (v: unknown) => Array.isArray(v) ? v.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)) : []
  return { x: axis(r?.x), y: axis(r?.y) }
}
export function reviveOverlay(raw: unknown): OverlaySettings {
  const r = (raw ?? {}) as Partial<OverlaySettings>, d = DEFAULT_OVERLAY
  const color = (v: unknown, fallback: Color): Color => Array.isArray(v) && v.length === 4 ? v.map((n, i) => limit(finite(n, fallback[i]), 0, 1)) as Color : fallback
  const bool = (v: unknown, fallback: boolean) => typeof v === 'boolean' ? v : fallback
  return {
    enabled: bool(r.enabled, d.enabled), gridOn: bool(r.gridOn, d.gridOn), guidesOn: bool(r.guidesOn, d.guidesOn), safeOn: bool(r.safeOn, d.safeOn),
    kind: GRID_KINDS.includes(r.kind as GridKind) ? r.kind! : d.kind,
    columns: Math.round(limit(finite(r.columns, 4), 2, 24)), rows: Math.round(limit(finite(r.rows, 4), 2, 24)),
    rotation: ((Math.round(finite(r.rotation, 0)) % 4) + 4) % 4, reflected: bool(r.reflected, false),
    gridColor: color(r.gridColor, d.gridColor), guideColor: color(r.guideColor, d.guideColor),
    gridWidth: limit(finite(r.gridWidth, 1), 0.5, 4), guideWidth: limit(finite(r.guideWidth, 1), 0.5, 4),
    zone: ['all', 'reels', 'tiktok', 'shorts', 'titles'].includes(r.zone ?? '') ? r.zone! : d.zone,
  }
}

export type Line = [number, number, number, number]
export interface Rect { x: number; y: number; w: number; h: number }
export const PHI = (1 + Math.sqrt(5)) / 2
export function gridFractions(o: Pick<OverlaySettings, 'kind' | 'columns' | 'rows'>): FrameGuides {
  const parts = (n: number) => Array.from({ length: n - 1 }, (_, i) => (i + 1) / n)
  if (o.kind === 'thirds') return { x: parts(3), y: parts(3) }
  if (o.kind === 'golden') return { x: [1 / PHI ** 2, 1 / PHI], y: [1 / PHI ** 2, 1 / PHI] }
  if (o.kind === 'grid') return { x: parts(o.columns), y: parts(o.rows) }
  return o.kind === 'center' ? { x: [0.5], y: [0.5] } : { x: [], y: [] }
}

/** Поворот в экранных единицах сохраняет окружности и прямые углы в непропорциональном кадре. */
function oriented(w: number, h: number, rotation: number, reflected: boolean) {
  const odd = rotation % 2 === 1, W = odd ? h : w, H = odd ? w : h
  const point = (x: number, y: number): [number, number] => {
    if (reflected) x = W - x
    if (rotation === 1) return [w - y, x]
    if (rotation === 2) return [w - x, h - y]
    if (rotation === 3) return [y, h - x]
    return [x, y]
  }
  return { W, H, point }
}

export function gridGeometry(w: number, h: number, o: Pick<OverlaySettings, 'kind' | 'columns' | 'rows' | 'rotation' | 'reflected'>) {
  const lines: Line[] = [], squares: Line[] = []
  const f = gridFractions(o)
  if (o.kind !== 'center') {
    for (const x of f.x) lines.push([x * w, 0, x * w, h])
    for (const y of f.y) lines.push([0, y * h, w, y * h])
  }
  if (o.kind === 'center') lines.push([w / 2 - 12, h / 2, w / 2 + 12, h / 2], [w / 2, h / 2 - 12, w / 2, h / 2 + 12])
  if (o.kind === 'diagonals') {
    const s = Math.min(w, h)
    lines.push([0, 0, s, s], [w, 0, w - s, s], [0, h, s, h - s], [w, h, w - s, h - s])
  }
  const { W, H, point } = oriented(w, h, o.rotation, o.reflected)
  if (o.kind === 'triangles') {
    const t = W * W / (W * W + H * H)
    const u = H * H / (W * W + H * H)
    for (const [a, b, c, d] of [[0, 0, W, H], [W, 0, W * t, H * t], [0, H, W * u, H * u]]) lines.push([...point(a, b), ...point(c, d)])
  }
  let spiral = '', start: [number, number] | null = null
  if (o.kind === 'spiral') {
    let rw = Math.min(W, H * PHI), rh = rw / PHI
    let x = (W - rw) / 2, y = (H - rh) / 2
    const path: string[] = []
    for (let i = 0; i < 12; i++) {
      const side = i % 4, s = Math.min(rw, rh)
      const sx = side === 2 ? x + rw - s : x
      const sy = side === 3 ? y + rh - s : y
      const centers = [[sx + s, sy + s], [sx, sy + s], [sx, sy], [sx + s, sy]]
      const [cx, cy] = centers[side], a = Math.PI + side * Math.PI / 2
      const p = point(cx + s * Math.cos(a), cy + s * Math.sin(a))
      const q = point(cx + s * Math.cos(a + Math.PI / 2), cy + s * Math.sin(a + Math.PI / 2))
      if (!i) { start = p; path.push(`M${p.join(' ')}`) }
      path.push(`A${s} ${s} 0 0 ${o.reflected ? 0 : 1} ${q.join(' ')}`)
      for (const l of [[sx, sy, sx + s, sy], [sx + s, sy, sx + s, sy + s], [sx + s, sy + s, sx, sy + s], [sx, sy + s, sx, sy]]) squares.push([...point(l[0], l[1]), ...point(l[2], l[3])])
      if (side === 0) { x += s; rw -= s }
      if (side === 1) { y += s; rh -= s }
      if (side === 2) rw -= s
      if (side === 3) rh -= s
    }
    spiral = path.join(' ')
  }
  return { lines, squares, spiral, start }
}

// Отступы слева/сверху/справа/снизу. Сверено 2026-11-13; шаблоны относятся к рекламе с интерфейсом.
export const SAFE_MARGINS = {
  // Meta Ads Guide, Reels: 6% / 14% / 6% / 35%, округлено до целого px для 1080×1920.
  // https://www.facebook.com/business/help/980593475366490
  reels: [65 / 1080, 269 / 1920, 65 / 1080, 672 / 1920],
  // TikTok In-Feed Standard LTR: 720×1280, 80/160/80/440. Справа запас 242 px под кнопки рекламы (AdKit).
  // https://ads.tiktok.com/help/article/tiktok-auction-in-feed-ads?lang=en — June 2026, шаблон доступен ссылкой ZIP.
  // https://adkit.so/tools/safe-zones/tiktok — план G1, исходный замер март 2026.
  tiktok: [120 / 1080, 240 / 1920, 242 / 1080, 660 / 1920],
  // Официальная YouTube Shorts Ads FAQ: верх 10%, низ 25%, справа 10%; заменяет оценки из плана.
  // https://business.google.com/us/ad-solutions/youtube-ads/shorts-ads/#frequently-asked-questions
  shorts: [0, 0.1, 0.1, 0.25],
} satisfies Record<string, [number, number, number, number]>
export const isVertical = (p: { width: number; height: number }) => Math.abs(p.width / p.height / (9 / 16) - 1) <= 0.01
export const effectiveZone = (p: { width: number; height: number }, zone: SafeZone): SafeZone => isVertical(p) ? zone : 'titles'
export function safeRects(w: number, h: number, zone: SafeZone): Rect[] {
  if (zone === 'titles') return [0.93, 0.9].map(k => ({ x: w * (1 - k) / 2, y: h * (1 - k) / 2, w: w * k, h: h * k }))
  const m = zone === 'all' ? SAFE_MARGINS.reels.map((_, i) => Math.max(...Object.values(SAFE_MARGINS).map(m => m[i]))) : SAFE_MARGINS[zone]
  return [{ x: m[0] * w, y: m[1] * h, w: (1 - m[0] - m[2]) * w, h: (1 - m[1] - m[3]) * h }]
}

export function overlayCandidates(p: Pick<Project, 'width' | 'height' | 'guides'>, o: OverlaySettings): FrameGuides {
  const out: FrameGuides = { x: [], y: [] }
  if (!o.enabled) return out
  if (o.guidesOn) { out.x.push(...p.guides.x); out.y.push(...p.guides.y) }
  if (o.gridOn) {
    const f = gridFractions(o)
    out.x.push(...f.x.map(x => x * p.width)); out.y.push(...f.y.map(y => y * p.height))
  }
  if (o.safeOn) for (const r of safeRects(p.width, p.height, effectiveZone(p, o.zone))) {
    out.x.push(r.x, r.x + r.w); out.y.push(r.y, r.y + r.h)
  }
  return out
}
/** Ближайшая пара: и опорная точка, и края рамки одинаково важны. */
export function nearestSnap(points: number[], targets: number[], threshold: number) {
  let best: { delta: number; target: number } | null = null
  for (const p of points) for (const target of targets) {
    const delta = target - p
    if (Math.abs(delta) < threshold && (!best || Math.abs(delta) < Math.abs(best.delta))) best = { delta, target }
  }
  return best
}
export const rulerStep = (scale: number) => {
  const target = 45 / Math.max(scale, 1e-6), base = 10 ** Math.floor(Math.log10(target))
  return [1, 2, 5, 10].map(k => k * base).find(k => k >= target)!
}
