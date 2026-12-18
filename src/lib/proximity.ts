/// Влияние папки на отдельные объекты. Расстояния — в пикселях кадра камеры, до отклика.
import { colorAt, numAt, vecAt } from './anim'
import { framePose, toScreen } from './space'
import { trackIndex } from './tracks'
import { isVisibleAt } from './tree'
import { applyMat4, worldMat4, type LayerTransform } from './transform'
import type { Clip, Color, GroupClip } from './types'

export const reactions = {
  scale: 'Масштаб', shift: 'Сдвиг', turn: 'Поворот', opacity: 'Непрозрачность',
  tint: 'Цвет', glow: 'Свечение', blur: 'Размытие', pixels: 'Пикселизация',
}
export type Reaction = keyof typeof reactions
export interface Proximity {
  mode: 'wave' | 'circle' | 'layer'
  track: string | null
  enabled: boolean
  keep: boolean
  changes: Reaction[]
}

export function remapProximity(c: Clip, tracks: Map<string, string>): Clip {
  if (c.kind !== 'group' || !c.proximity?.track || !tracks.has(c.proximity.track)) return c
  return { ...c, proximity: { ...c.proximity, track: tracks.get(c.proximity.track)! } }
}

export interface Appearance {
  tint?: Color
  glow?: number
  blur?: number
  pixels?: number
}

type Size = { width: number; height: number }
const clamp = (x: number) => Math.max(0, Math.min(1, x))

export const canDrive = (c: Clip) => !!c.props.position && c.kind !== 'light' && c.kind !== 'mask'
export const canReact = (c: Clip) => canDrive(c) && c.kind !== 'null' && c.kind !== 'group'

/** Проекция на направление движения или расстояние от центра кольца. В крайних кадрах волна целиком за кадром. */
function waveDistance(g: GroupClip, p: Proximity, x: number, y: number, r: number, size: Size, t: number, fps: number) {
  const u = clamp(numAt(g, 'prox.progress', t, fps))
  let d: number, span: number
  if (p.mode === 'circle') {
    const [cx, cy] = vecAt(g, 'prox.center', t, fps)
    d = Math.hypot(x - cx, y - cy)
    span = Math.hypot(Math.max(cx, size.width - cx), Math.max(cy, size.height - cy))
  } else {
    const a = numAt(g, 'prox.angle', t, fps) * Math.PI / 180
    const dx = Math.cos(a), dy = Math.sin(a)
    span = size.width * Math.abs(dx) + size.height * Math.abs(dy)
    d = (x - size.width / 2) * dx + (y - size.height / 2) * dy + span / 2
  }
  const ahead = d + r - u * (span + 2 * r)
  return p.keep ? Math.max(0, ahead) : Math.abs(ahead)
}

// При взаимных привязках источник может быть потомком реагирующего слоя.
// Считаем его по исходной сцене без влияний, включая движение по линии и трекинг.
type Point = ReturnType<typeof toScreen>
interface SourceFrame {
  base: Clip[]
  t: number
  fps: number
  width: number
  height: number
  points: Map<string, Point | undefined>
}
const frames = new WeakMap<Clip[], SourceFrame>()
export function sourcePoint(clips: Clip[], track: string, size: Size, t: number, fps: number) {
  let frame = frames.get(clips)
  if (!frame || frame.t !== t || frame.fps !== fps || frame.width !== size.width || frame.height !== size.height) {
    const base = frame?.base ?? clips.map(c => c.kind === 'group' && c.proximity ? { ...c, proximity: null } : c)
    frame = { base, t, fps, width: size.width, height: size.height, points: new Map() }
    frames.set(clips, frame)
  }
  const { base, points } = frame
  if (!points.has(track)) {
    const c = trackIndex(base).rows.get(track)?.clips.find(c => canDrive(c) && isVisibleAt(base, c, t))
    const world = c && applyMat4(worldMat4(base, c, t, fps, size), ...vecAt(c, 'anchor', t, fps))
    points.set(track, world && toScreen(framePose(size), world, size))
  }
  return points.get(track)
}

export function applyProximity(clips: Clip[], c: Clip, v: LayerTransform, parent: number[], size: Size, t: number, fps: number) {
  if (!c.parent || !clips.length || !canReact(c)) return
  const { byId } = trackIndex(clips)
  let g = byId.get(c.parent)
  let anchor: Point | undefined
  while (g?.kind === 'group') {
    const p = g.proximity
    if (p?.enabled && (p.mode !== 'layer' || p.track !== c.track)) {
      anchor ??= toScreen(framePose(size), applyMat4(parent, ...v.position), size)
      if (anchor.depth <= 0) return
      const r = Math.max(1, numAt(g, 'prox.radius', t, fps))
      const source = p.mode === 'layer' && p.track ? sourcePoint(clips, p.track, size, t, fps) : null
      const distance = p.mode !== 'layer' ? waveDistance(g, p, anchor.x, anchor.y, r, size, t, fps)
        : source && source.depth > 0 ? Math.hypot(anchor.x - source.x, anchor.y - source.y) : Infinity
      const soft = clamp(numAt(g, 'prox.soft', t, fps))
      const f = clamp((1 - distance / r) / Math.max(.001, soft))
      const w = f * f * (3 - 2 * f) * clamp(numAt(g, 'prox.amount', t, fps))
      if (w > 0) {
        respond(v, g, p.changes, w, t, fps)
        if (g.fxOn && g.effects.some(e => e.proximity && e.enabled)) (v.influences ??= []).push({ group: g, weight: w })
      }
    }
    g = g.parent ? byId.get(g.parent) : undefined
  }
}

function respond(v: LayerTransform, g: GroupClip, changes: Reaction[], w: number, t: number, fps: number) {
  for (const change of changes) {
    const path = 'prox.' + change
    if (change === 'turn') {
      const [x, y, z] = vecAt(g, path, t, fps)
      v.rotX += x * w
      v.rotY += y * w
      v.rotZ += z * w
    } else if (change === 'shift') {
      const d = vecAt(g, path, t, fps)
      for (let i = 0; i < 3; i++) v.position[i] += d[i] * w
    } else if (change === 'scale') {
      const k = 1 + (Math.max(0, numAt(g, path, t, fps)) - 1) * w
      for (let i = 0; i < 3; i++) v.scale[i] *= k
    } else if (change === 'opacity') {
      v.opacity *= 1 + (clamp(numAt(g, path, t, fps)) - 1) * w
    } else if (change === 'tint') {
      const [r, green, blue, a] = colorAt(g, path, t, fps)
      if (a > 0) (v.appearance ??= []).push({ tint: [r, green, blue, a * w] })
    } else {
      const amount = Math.max(0, numAt(g, path, t, fps)) * w
      if (amount > 0) (v.appearance ??= []).push({ [change]: amount })
    }
  }
}
