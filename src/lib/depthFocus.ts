/// Фокус блока «Глубина» на холсте: шкала «близко — далеко» рядом с содержимым, линия, где плоскость фокуса режет слой
/// или путь карусели, и «навести»: клик по точке содержимого ставит фокус на её глубину. Каждый жест — одна отмена.
import { useEditor } from '../store/editor'
import { holdHistory } from './history'
import { writeProp } from './keys'
import { playback } from './playback'
import { depthAt } from './depth'
import { applyMat4, invMat4, worldMat4, type Mat4 } from './transform'
import { rayAt, rayPlane, toScreen, type CamPose } from './space'
import { effectiveLocked } from './tree'
import { carouselPlaces } from './carousel/place'
import { carouselDepth } from './carousel/depth'
import { isPathForm } from './carousel/defs'
import type { ClipBox } from './project'
import type { Clip, Vec3 } from './types'

type Size = { width: number; height: number }
type Leaf = { m4: Mat4; x0: number; y0: number; x1: number; y1: number }

export interface FocusOwner {
  near: number; far: number; focus: number
  /** Карусель с фокусом «На главной»: фокус едет сам, жест переключит на свой */
  main: boolean
  zone: number
  /** Слои, по которым ищется глубина под курсором */
  leaves: Leaf[]
  /** Точки пути карусели в мире (сэмплы) и половина высоты карточки поперёк пути */
  path: { p: Vec3; across: Vec3 }[] | null
}

/** Фокус есть, если размытие включено. */
export function focusOwner(clips: Clip[], clip: Clip, t: number, fps: number, size: Size, boxes: ClipBox[]): FocusOwner | null {
  const v = depthAt(clip, t, fps)
  if (!v || !(v.blur > 0)) return null
  const car = clip.kind === 'group' ? clip.carousel : null
  let main: number | null = null
  const leaves: Leaf[] = boxes.filter(b => !b.group && (b.id === clip.id || b.path.includes(clip.id)))
  let near = Infinity, far = -Infinity, path: FocusOwner['path'] = null
  const put = (z: number) => { near = Math.min(near, z); far = Math.max(far, z) }
  const places = car ? carouselPlaces(clips, clip, t, fps, size) : null
  if (places) {
    const world = worldMat4(clips, clip, t, fps, size), d = carouselDepth(places, world)
    if (d) { near = d.near; far = d.far; main = d.main }
    if (places.path && places.rest && isPathForm(car!.form)) {
      const [a, b] = places.rest, h = Math.max(...places.cards.map(c => c.h * c.scale)) / 2
      path = Array.from({ length: 241 }, (_, i) => {
        const q = places.path!.at(a + (b - a) * i / 240), across = car!.seat === 'face' ? [0, 1, 0] : q.B
        const at = (k: number) => { const l = applyMat4(places.base, q.p[0] + across[0] * k, q.p[1] + across[1] * k, q.p[2] + across[2] * k); return applyMat4(world, l[0], l[1], l[2]) }
        const p = at(0), top = at(-h)
        return { p, across: [top[0] - p[0], top[1] - p[1], top[2] - p[2]] as Vec3 }
      })
    }
  } else for (const l of leaves) for (const [x, y] of corners(l)) put(applyMat4(l.m4, x, y, 0)[2])
  if (clip.depthRange) [near, far] = clip.depthRange
  if (!(far - near > 1e-3)) return null
  const onMain = !!car && car.focus !== 'free' && main !== null
  return { near, far, focus: onMain ? main! : near + v.focus * (far - near), main: onMain, zone: v.zone, leaves, path }
}

const corners = (l: Leaf) => [[l.x0, l.y0], [l.x1, l.y0], [l.x1, l.y1], [l.x0, l.y1]]

/**
 * Линии пересечения плоскости фокуса с содержимым, в мире: ломаные. У карусели — со всей лентой карточек, а не со средней
 * линией пути: границы глубины считаются по краям карточек, и у концов шкалы плоскость режет уже только край ленты.
 */
export function focusLines(o: FocusOwner): Vec3[][] {
  const out: Vec3[][] = []
  if (o.path) {
    const rows = 16, path = o.path, reach = Math.max(4, Math.round(path.length / 12))
    const at = (i: number, v: number): Vec3 => { const s = path[i]; return [s.p[0] + s.across[0] * v, s.p[1] + s.across[1] * v, s.p[2] + s.across[2] * v] }
    // Пересечения в каждом ряду по высоте ленты (v от −1 до 1), место — дробный номер сэмпла
    const hits = Array.from({ length: rows + 1 }, (_, j) => {
      const v = -1 + 2 * j / rows, found: { i: number; p: Vec3; used?: boolean }[] = []
      for (let i = 1; i < path.length; i++) {
        const a = at(i - 1, v), b = at(i, v), da = a[2] - o.focus, db = b[2] - o.focus
        if (da === 0 || da * db >= 0) continue
        const k = da / (da - db)
        found.push({ i: i - 1 + k, p: [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, o.focus] })
      }
      return found
    })
    // Ряды сшиваются в ломаные по ближайшему месту на пути
    for (let j = 0; j <= rows; j++) for (const start of hits[j]) {
      if (start.used) continue
      start.used = true
      const line = [start.p]
      let cur = start
      for (let r = j + 1; r <= rows; r++) {
        const next = hits[r].filter(h => !h.used && Math.abs(h.i - cur.i) <= reach).sort((a, b) => Math.abs(a.i - cur.i) - Math.abs(b.i - cur.i))[0]
        if (!next) break
        next.used = true
        line.push(next.p)
        cur = next
      }
      if (line.length > 1) out.push(line)
    }
    return out
  }
  for (const l of o.leaves) {
    const c = corners(l).map(([x, y]) => applyMat4(l.m4, x, y, 0)), hits: Vec3[] = []
    for (let i = 0; i < 4; i++) {
      const a = c[i], b = c[(i + 1) % 4], da = a[2] - o.focus, db = b[2] - o.focus
      if (da === db) continue
      const k = da / (da - db)
      if (k >= 0 && k <= 1) hits.push([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, o.focus])
    }
    if (hits.length >= 2) out.push([hits[0], hits[hits.length - 1]])
  }
  return out
}

/** Мировая Z содержимого под курсором (точка в пикселях проекта на экране вида). */
export function depthUnder(o: FocusOwner, pose: CamPose, pointer: { x: number; y: number }, size: Size): number | null {
  if (o.path) {
    // Точка пути под курсором с учётом высоты карточки; из нескольких — ближняя к зрителю
    let best: { z: number; d: number } | null = null
    for (const s of o.path) {
      const q = toScreen(pose, s.p, size), top = toScreen(pose, [s.p[0] + s.across[0], s.p[1] + s.across[1], s.p[2] + s.across[2]], size)
      if (q.depth <= 1) continue
      const h = Math.max(8, Math.hypot(top.x - q.x, top.y - q.y)), d = Math.hypot(q.x - pointer.x, q.y - pointer.y) / h
      if (!best || (d < 1 && (best.d >= 1 || s.p[2] < best.z)) || (best.d >= 1 && d < best.d)) best = { z: s.p[2], d }
    }
    return best?.z ?? null
  }
  const ray = rayAt(pose, pointer.x, pointer.y, size)
  let best: { z: number; t: number; out: number } | null = null
  for (const l of o.leaves) {
    const m = l.m4, inv = invMat4(m)
    if (!inv) continue
    const hit = rayPlane(ray, applyMat4(m, 0, 0, 0), normal(m))
    if (!hit) continue
    const q = applyMat4(inv, hit[0], hit[1], hit[2])
    // За краем слоя тоже годится: фокус продолжает идти по его плоскости, но слой под курсором важнее
    const out = Math.max(l.x0 - q[0], q[0] - l.x1, l.y0 - q[1], q[1] - l.y1, 0)
    const t = Math.hypot(hit[0] - ray.o[0], hit[1] - ray.o[1], hit[2] - ray.o[2])
    if (!best || out < best.out - 1e-6 || Math.abs(out - best.out) <= 1e-6 && t < best.t) best = { z: hit[2], t, out }
  }
  return best?.z ?? null
}

const normal = (m: Mat4): Vec3 => {
  const a: Vec3 = [m[0], m[1], m[2]], b: Vec3 = [m[4], m[5], m[6]]
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/** Где на экране показать шкалу: справа от содержимого. Пиксели вида. */
export function focusBounds(o: FocusOwner, pose: CamPose, size: Size) {
  const pts = o.path ? o.path.flatMap(s => [s.p, [s.p[0] + s.across[0], s.p[1] + s.across[1], s.p[2] + s.across[2]] as Vec3, [s.p[0] - s.across[0], s.p[1] - s.across[1], s.p[2] - s.across[2]] as Vec3])
    : o.leaves.flatMap(l => corners(l).map(([x, y]) => applyMat4(l.m4, x, y, 0)))
  const all = pts.map(p => ({ p, q: toScreen(pose, p, size) })).filter(v => v.q.depth > 1), q = all.map(v => v.q)
  if (!q.length) return null
  // Ближнее содержимое на экране выше дальнего — шкала переворачивается: бегунок идёт туда же, куда линия фокуса
  const zs = all.map(v => v.p[2]), lo = Math.min(...zs), hi = Math.max(...zs), cut = (hi - lo) * 0.25
  const meanY = (keep: (z: number) => boolean) => { const ys = all.filter(v => keep(v.p[2])).map(v => v.q.y); return ys.reduce((a, b) => a + b, 0) / Math.max(1, ys.length) }
  const nearTop = hi - lo > 1e-3 && meanY(z => z <= lo + cut) < meanY(z => z >= hi - cut) - 1
  return { x0: Math.min(...q.map(v => v.x)), x1: Math.max(...q.map(v => v.x)), y0: Math.min(...q.map(v => v.y)), y1: Math.max(...q.map(v => v.y)), nearTop }
}

/**
 * Жест фокуса: по шкале (доля глубины из положения курсора) или по содержимому (глубина точки под курсором).
 * У карусели с фокусом «На главной» первый же жест переключает на свой — в том же шаге отмены.
 */
export function beginFocusDrag(id: string, boxes: ClipBox[], pose: CamPose, view: Size, by: { content: true } | { ruler: (p: { x: number; y: number }) => number }) {
  const s = useEditor.getState(), clip = s.clips.find(c => c.id === id)
  if (!clip || effectiveLocked(s.clips, clip)) return null
  const owner = focusOwner(s.clips, clip, s.time, s.project.fps, s.project, boxes)
  if (!owner) return null
  playback.pause()
  let release: (() => void) | null = null, ended = false
  return {
    move(p: { x: number; y: number }) {
      if (ended) return
      let f: number
      if ('ruler' in by) f = by.ruler(p)
      else {
        const z = depthUnder(owner, pose, p, view)
        if (z === null) return
        f = (z - owner.near) / (owner.far - owner.near)
      }
      if (!release) {
        release = holdHistory()
        const c = useEditor.getState().clips.find(c => c.id === id)
        if (c?.kind === 'group' && c.carousel && c.carousel.focus !== 'free') useEditor.getState().updateClip(id, { carousel: { ...c.carousel, focus: 'free' } })
      }
      writeProp(id, 'depth.focus', Math.min(1, Math.max(0, f)))
    },
    end() { if (!ended) { ended = true; release?.() } },
  }
}
