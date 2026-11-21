/// Геометрия ручек: те же матрицы и поверхность ленты, что в рендере, без React и состояния редактора.
import { numAt } from '../anim'
import { applyMat4, evalTransform, invMat4, parentMat4, worldMat4 } from '../transform'
import { framePose, rayAt, rayPlane, toScreen, type CamPose } from '../space'
import { carouselPlaces, type CardPlace } from './place'
import { cardSize } from './size'
import { ribbonFrame, ribbonLocal } from './ribbon'
import type { Clip, GroupClip, Vec3 } from '../types'

type Size = { width: number; height: number }
export type CarouselHandleKind = 'size' | 'radius' | 'direction' | 'tilt' | 'rise' | 'wave' | 'card' | 'gap'
export interface CarouselHandle { id: string; kind: CarouselHandleKind; world: Vec3 }
export interface CarouselGuide { world: Vec3; back: boolean }

/** Периметр карточки, включая изгиб ленты и собственный трансформ ребёнка. */
export function cardOutline(clips: Clip[], c: CardPlace, t: number, fps: number, size: Size): Vec3[] {
  const dims = cardSize(c.clip, t, fps, size) ?? [c.w / c.scale, c.h / c.scale]
  const m = worldMat4(clips, c.clip, t, fps, size)
  const tf = evalTransform(c.clip, t, fps, size, parentMat4(clips, c.clip, t, fps, size), clips)
  const frame = ribbonFrame(tf, size), n = c.ribbon ? 48 : 1
  const at = (x: number, y: number) => {
    const p: Vec3 = [x * dims[0] / 2, y * dims[1] / 2, 0]
    return applyMat4(m, ...(c.ribbon ? ribbonLocal(c.ribbon, frame, ...p) : p))
  }
  return [...Array.from({ length: n + 1 }, (_, i) => at(-1 + 2 * i / n, -1)), ...Array.from({ length: n + 1 }, (_, i) => at(1 - 2 * i / n, 1))]
}

export function handlesOf(clips: Clip[], group: GroupClip, t: number, fps: number, size: Size, pose: CamPose = framePose(size), guides = true) {
  const places = carouselPlaces(clips, group, t, fps, size)
  const handles: CarouselHandle[] = [], path: CarouselGuide[] = [], tiltArc: Vec3[] = []
  if (!places || !group.carousel || !places.cards.length) return { handles, path, tiltArc, outline: [] as Vec3[] }
  const car = group.carousel, W = worldMat4(clips, group, t, fps, size)
  const view = (p: Vec3) => applyMat4(W, ...applyMat4(places.base, ...p))
  const add = (kind: CarouselHandleKind, p: Vec3, id: string = kind) => handles.push({ id, kind, world: p })
  const v = (name: string, def = 0) => numAt(group, `car.${name}`, t, fps, def)
  const cards = places.cards.filter(c => c.opacity > 0.001)
  const main = [...cards].sort((a, b) => Math.abs(a.d) - Math.abs(b.d))[0]
  if (!main) return { handles, path, tiltArc, outline: [] as Vec3[] }
  const outlines = cards.map(c => cardOutline(clips, c, t, fps, size))
  const points = outlines.flat().map(p => toScreen(pose, p, size)).filter(p => p.depth > 1)
  const anchor = view([0, 0, 0]), outline: Vec3[] = []
  if (points.length) {
    const xs = points.map(p => p.x), ys = points.map(p => p.y)
    for (const [x, y] of [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)], [Math.min(...xs), Math.max(...ys)]]) {
      const p = rayPlane(rayAt(pose, x, y, size), anchor, pose.forward)
      if (p) { outline.push(p); add('size', p, `size:${outline.length - 1}`) }
    }
  }
  const edge = cardOutline(clips, main, t, fps, size)
  add('card', edge[Math.floor(edge.length / 2) - 1])
  const pth = places.path
  const r = v('radius', 600), rise = v('rise', 500)
  // Замкнутое кольцо вычисляет радиус из ширин карточек: берём настоящий, а не скрытое число панели.
  const R = pth && ['ring', 'twist', 'circle'].includes(car.form) ? pth.length / (2 * Math.PI) : r
  const turn = Math.hypot(2 * Math.PI * R, rise)
  const lo = Math.min(...cards.map(c => c.s - c.half)), hi = Math.max(...cards.map(c => c.s + c.half))
  if (pth) {
    if (['ring', 'circle', 'arc', 'helix'].includes(car.form)) {
      const s = car.form === 'helix' ? turn / 4 : car.form === 'arc' ? Math.min(Math.PI * R / 3, Math.max(places.pitch / 2, hi * 0.75)) : Math.PI * R / 2
      add('radius', view(pth.at(s).p))
    }
    if (['ring', 'helix', 'twist'].includes(car.form)) {
      const mid = car.form === 'helix' ? -turn / 8 : -Math.PI * R / 4
      add('tilt', view(pth.at(mid).p))
      if (guides) for (let i = 0; i <= 24; i++) tiltArc.push(view(pth.at(mid + (i / 24 - 0.5) * R * 0.5).p))
    }
    if (car.form === 'helix') add('rise', view(pth.at(turn / 2).p))
    if (['line', 'wave', 'sCurve'].includes(car.form)) add('direction', view(pth.at(Math.max(hi, places.pitch)).p))
    if (['wave', 'sCurve'].includes(car.form)) {
      const a = v('dir') * Math.PI / 180, x = v('waveLen', 1600) / 4, y = v('amp', 120)
      // Включает скоростной изгиб: гребень остаётся на той же волне при воспроизведении и ключах.
      let low = 0, high = Math.max(x + Math.abs(y) * 8, places.pitch)
      const along = (s: number) => { const p = pth.at(s).p; return p[0] * Math.cos(a) + p[1] * Math.sin(a) }
      for (let i = 0; i < 35; i++) { const m = (low + high) / 2; if (along(m) < x) low = m; else high = m }
      add('wave', view(pth.at((low + high) / 2).p))
    }
    const next = cards.filter(c => c.s > main.s + 1e-5).sort((a, b) => a.s - b.s)[0]
    if (next) add('gap', view(pth.at((main.s + main.half + next.s - next.half) / 2).p))
    if (guides) {
      const a = pth.closed ? 0 : Math.min(lo, car.form === 'helix' ? -turn / 4 : lo)
      const b = pth.closed ? pth.length : Math.max(hi, car.form === 'helix' ? turn / 2 : hi)
      const world = Array.from({ length: 129 }, (_, i) => view(pth.at(a + (b - a) * i / 128).p))
      const depths = world.map(p => toScreen(pose, p, size).depth), middle = (Math.min(...depths) + Math.max(...depths)) / 2
      world.forEach((p, i) => path.push({ world: p, back: depths[i] > middle + 1 }))
    }
  } else if (['sphere', 'tunnel'].includes(car.form)) {
    const inv = invMat4(places.base)
    const localZ = car.form === 'tunnel' && inv ? Math.min(...cards.map(c => applyMat4(inv, ...c.p)[2])) : 0
    add('radius', view([r, 0, localZ]))
    if (guides) for (let i = 0; i <= 128; i++) { const a = i / 128 * Math.PI * 2; path.push({ world: view([r * Math.cos(a), r * Math.sin(a), localZ]), back: false }) }
  } else if (car.form === 'wall' && cards.length > 1) {
    const next = cards.find(c => c.index === main.index + 1) ?? cards.find(c => c !== main)!
    const a = edge[edge.length / 2 - 1], b = cardOutline(clips, next, t, fps, size)[0]
    add('gap', a.map((v, i) => (v + b[i]) / 2) as Vec3)
  }
  return { handles, path, tiltArc, outline }
}
