/// Трансформ слоя: M = T(position) · Rz·Ry·Rx · S(scale) · T(−anchor). Чистые функции на любой доле кадра,
/// без объектов рендера: ими пользуются рендер, попадание на холсте, манипулятор и выделение.
/// Координаты слоя — пиксели проекта при масштабе 100%, (0,0) — центр слоя, X вправо, Y вниз, Z вглубь.
import { applyProximity, type Appearance } from './proximity'
import { animAt, animPath } from './enterExit'
import { framePose, rayAt, rayPlane, toScreen } from './space'
import { numAt, vecAt } from './anim'
import { trackIndex } from './tracks'
import { carouselSlot } from './carousel/place'
import { followProgress, motionPoint3, motionShape } from './motionPath'
import { linePoint } from './linePath'
import { followMat4, reframeMat4 } from './follow'
import type { Clip, GroupClip, Vec3 } from './types'

export interface LayerTransform {
  anchor: Vec3
  position: Vec3
  scale: Vec3
  rotX: number
  rotY: number
  rotZ: number
  opacity: number
  appearance?: Appearance[]
  influences?: { group: GroupClip; weight: number }[]
}

export function evalTransform(c: Clip, t: number, fps: number, size: { width: number; height: number }, parent: Mat4 = IDENT4, clips: Clip[] = []): LayerTransform {
  const v = rawTransform(c, t, fps, size, parent)
  if (c.followPath?.orient) v.rotZ += motionAngle(clips.length ? clips : [c], c, t, fps, size, parent) + numAt(c, 'followNose', t, fps, 0)
  applyProximity(clips, c, v, parent, size, t, fps)
  return v
}

function rawTransform(c: Clip, t: number, fps: number, size: { width: number; height: number }, parent: Mat4): LayerTransform {
  const r = vecAt(c, 'rotation', t, fps)
  // У текста по слою положение задаёт линия. Фиксированная плоскость также убирает
  // повторную растеризацию с другой субпиксельной фазой при правке позиции текста.
  const position: Vec3 = c.kind === 'text' && c.textPath === 'layer'
    ? applyMat4(invMat4(parent) ?? IDENT4, size.width / 2, size.height / 2, 0) : vecAt(c, 'position', t, fps)
  const a = transformAnimation(c, t, fps, size, parent, position)
  const scale = c.props.scale ? vecAt(c, 'scale', t, fps) : [1, 1, 1] as Vec3
  return {
    anchor: vecAt(c, 'anchor', t, fps),
    position: [position[0] + (a.x ? a.x * size.width : 0), position[1] + (a.y ? a.y * size.height : 0), position[2] + (a.z ? a.z * size.height : 0)],
    scale: [scale[0] * a.scale * a.scaleX, scale[1] * a.scale * a.scaleY, scale[2]],
    rotX: r[0] + a.rotateX,
    rotY: r[1] + a.rotateY,
    rotZ: r[2] + a.rotate,
    opacity: Math.min(1, Math.max(0, numAt(c, 'opacity', t, fps, 1))) * a.opacity,
  }
}

/** Абсолютный путь в кадре → прибавка в пространстве родителя, на текущей глубине слоя. */
export function transformAnimation(c: Clip, t: number, fps: number, size: { width: number; height: number }, parent: Mat4 = IDENT4, position = vecAt(c, 'position', t, fps)) {
  return animAt(c, t, fps, (a, progress, pose) => {
    const inv = invMat4(parent)
    if (!inv || !size.width || !size.height) return {}
    const camera = framePose(size), base = applyMat4(parent, ...position), end = toScreen(camera, base, size)
    const offset = animPath(a, progress, { x: a.origin!.x - end.x, y: a.origin!.y - end.y }, size, pose)
    const depth = applyMat4(parent, position[0], position[1], position[2] + pose.z * size.height)
    const hit = rayPlane(rayAt(camera, end.x + offset.x, end.y + offset.y, size), depth, camera.forward)
    if (!hit) return {}
    const p = applyMat4(inv, ...hit)
    return { x: (p[0] - position[0]) / size.width, y: (p[1] - position[1]) / size.height, z: (p[2] - position[2]) / size.height }
  })
}

/** Матрица 4×4 по столбцам, как у Three.js. */
export type Mat4 = number[]

export const IDENT4: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

/** Поворот Rz·Ry·Rx по столбцам (3×3): углы в градусах. */
export function rotation3(rx: number, ry: number, rz: number): number[] {
  const k = Math.PI / 180
  const sx = Math.sin(rx * k)
  const cx = Math.cos(rx * k)
  const sy = Math.sin(ry * k)
  const cy = Math.cos(ry * k)
  const sz = Math.sin(rz * k)
  const cz = Math.cos(rz * k)
  return [cz * cy, sz * cy, -sy, cz * sy * sx - sz * cx, sz * sy * sx + cz * cx, cy * sx, cz * sy * cx + sz * sx, sz * sy * cx - cz * sx, cy * cx]
}

/** Углы Rz·Ry·Rx из матрицы поворота 3×3 (по столбцам), в градусах. */
export function eulerOf(r: number[]): [number, number, number] {
  const d = 180 / Math.PI
  const sy = -r[2]
  if (Math.abs(sy) > 1 - 1e-9) {
    // Поворот Y на ±90°: X и Z совпали, весь остаток — в Z
    return [0, (Math.sign(sy) * 90), Math.atan2(-r[3], r[4]) * d]
  }
  return [Math.atan2(r[5], r[8]) * d, Math.asin(sy) * d, Math.atan2(r[1], r[0]) * d]
}

/** Локальная матрица слоя. */
export function localMat4(v: LayerTransform): Mat4 {
  const r = rotation3(v.rotX, v.rotY, v.rotZ)
  const [sx, sy, sz] = v.scale
  const c0 = [r[0] * sx, r[1] * sx, r[2] * sx]
  const c1 = [r[3] * sy, r[4] * sy, r[5] * sy]
  const c2 = [r[6] * sz, r[7] * sz, r[8] * sz]
  const [ax, ay, az] = v.anchor
  return [
    c0[0], c0[1], c0[2], 0,
    c1[0], c1[1], c1[2], 0,
    c2[0], c2[1], c2[2], 0,
    v.position[0] - (c0[0] * ax + c1[0] * ay + c2[0] * az),
    v.position[1] - (c0[1] * ax + c1[1] * ay + c2[1] * az),
    v.position[2] - (c0[2] * ax + c1[2] * ay + c2[2] * az),
    1,
  ]
}

/** Произведение: сначала b, затем a. */
export function mulMat4(a: Mat4, b: Mat4): Mat4 {
  const o = new Array(16)
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[r + 4] * b[c * 4 + 1] + a[r + 8] * b[c * 4 + 2] + a[r + 12] * b[c * 4 + 3]
  }
  return o
}

/** Обратная матрица. null — вырождена. */
export function invMat4(m: Mat4): Mat4 | null {
  const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m
  const b00 = a00 * a11 - a01 * a10
  const b01 = a00 * a12 - a02 * a10
  const b02 = a00 * a13 - a03 * a10
  const b03 = a01 * a12 - a02 * a11
  const b04 = a01 * a13 - a03 * a11
  const b05 = a02 * a13 - a03 * a12
  const b06 = a20 * a31 - a21 * a30
  const b07 = a20 * a32 - a22 * a30
  const b08 = a20 * a33 - a23 * a30
  const b09 = a21 * a32 - a22 * a31
  const b10 = a21 * a33 - a23 * a31
  const b11 = a22 * a33 - a23 * a32
  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06
  if (Math.abs(det) < 1e-14) return null
  const d = 1 / det
  return [
    (a11 * b11 - a12 * b10 + a13 * b09) * d,
    (a02 * b10 - a01 * b11 - a03 * b09) * d,
    (a31 * b05 - a32 * b04 + a33 * b03) * d,
    (a22 * b04 - a21 * b05 - a23 * b03) * d,
    (a12 * b08 - a10 * b11 - a13 * b07) * d,
    (a00 * b11 - a02 * b08 + a03 * b07) * d,
    (a32 * b02 - a30 * b05 - a33 * b01) * d,
    (a20 * b05 - a22 * b02 + a23 * b01) * d,
    (a10 * b10 - a11 * b08 + a13 * b06) * d,
    (a01 * b08 - a00 * b10 - a03 * b06) * d,
    (a30 * b04 - a31 * b02 + a33 * b00) * d,
    (a21 * b02 - a20 * b04 - a23 * b00) * d,
    (a11 * b07 - a10 * b09 - a12 * b06) * d,
    (a00 * b09 - a01 * b07 + a02 * b06) * d,
    (a31 * b01 - a30 * b03 - a32 * b00) * d,
    (a20 * b03 - a21 * b01 + a22 * b00) * d,
  ]
}

/** Точка через матрицу. */
export const applyMat4 = (m: Mat4, x: number, y: number, z: number): Vec3 => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]]

/** Направление через матрицу: без сдвига. */
export const applyDir = (m: Mat4, x: number, y: number, z: number): Vec3 => [m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z]

/** Папка задаёт движение, только пока у слоя нет отдельной привязки. */
export function transformParent(clips: Clip[], c: Clip): Clip | undefined {
  const { byId } = trackIndex(clips)
  return (c.link ? byId.get(c.link) : undefined) ?? (c.parent ? byId.get(c.parent) : undefined)
}

export const canTransform = (c: Clip) => c.kind !== 'audio' && c.kind !== 'adjust' && !!c.props.position

/** Проверяем и цепочку папок: папку нельзя вести за её непривязанным содержимым. */
export function canLink(clips: Clip[], child: Clip, target: Clip | null): boolean {
  if (!canTransform(child) || (target && !canTransform(target))) return false
  const seen = new Set([child.id])
  let p = target ?? transformParent(clips, { ...child, link: null })
  while (p) {
    if (seen.has(p.id)) return false
    seen.add(p.id)
    p = transformParent(clips, p)
  }
  return true
}

/** Чужой документ или буфер не должны оставлять висячие ссылки и циклы. */
export function sanitizeLinks(clips: Clip[]): Clip[] {
  const { byId } = trackIndex(clips)
  const bad = new Set(clips.filter((c) => c.link && (!byId.has(c.link) || !canLink(clips, c, byId.get(c.link)!))).map((c) => c.id))
  return bad.size ? clips.map((c) => bad.has(c.id) ? { ...c, link: null } : c) : clips
}

/** Родители движения от ближайшего к дальнему. Защита нужна и во время чтения повреждённых документов. */
export function transformAncestors(clips: Clip[], c: Clip): Clip[] {
  const chain: Clip[] = []
  const seen = new Set([c.id])
  let p = transformParent(clips, c)
  while (p && !seen.has(p.id)) {
    seen.add(p.id)
    chain.push(p)
    p = transformParent(clips, p)
  }
  return chain
}

/** Место между папкой и ребёнком: все инструменты получают тот же трансформ, что и рендер. */
export function slotMat4(clips: Clip[], parent: Clip, child: Clip, t: number, fps: number, size: { width: number; height: number }): Mat4 | null {
  if (child.followPath?.onLine && child.link === parent.id && parent.kind === 'line') {
    const shape = motionShape(parent, t, fps), u = followProgress(child, parent, t, fps)
    const p = motionPoint3(parent, t, fps, u) ?? (shape.n > 1 ? [...linePoint(shape, u).slice(0, 2), 0] : [0, 0, 0])
    return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, p[0], p[1], p[2], 1]
  }
  return carouselSlot(clips, parent, child, t, fps, size)?.m ?? null
}

/**
 * Матрица всех родителей движения над слоем. Звено со «Следовать за точкой» сначала уезжает за точкой (поправка
 * в мире, слева), видео с «Держать в кадре» — сдвигается и приближается между родителями и собой (справа).
 */
export function parentMat4(clips: Clip[], c: Clip, t: number, fps: number, size: { width: number; height: number }): Mat4 {
  const chain = transformAncestors(clips, c)
  let m = IDENT4
  for (let i = chain.length - 1; i >= 0; i--) {
    m = withTracking(clips, chain[i], m, t, fps, size)
    m = mulMat4(m, localMat4(evalTransform(chain[i], t, fps, size, m, clips)))
    const below = i ? chain[i - 1] : c, slot = slotMat4(clips, chain[i], below, t, fps, size)
    if (slot) m = mulMat4(m, slot)
  }
  return withTracking(clips, c, m, t, fps, size)
}

/** Поправки трекинга звена над матрицей его родителей. */
function withTracking(clips: Clip[], c: Clip, m: Mat4, t: number, fps: number, size: { width: number; height: number }): Mat4 {
  if (c.kind === 'video' && c.reframe) {
    const r = reframeMat4(clips, c, t, fps, size)
    if (r) m = mulMat4(m, r)
  }
  if (c.follow) {
    const f = followMat4(clips, c, t, fps, size, m)
    if (f) m = mulMat4(f, m)
  }
  return m
}

/** Трекинг меняет родительскую матрицу: такой слой считается через `parentMat4`, даже без привязки. */
export const tracked = (c: Clip) => !!c.follow || (c.kind === 'video' && !!c.reframe)

/** Матрица слоя в мир в момент t. */
export function worldMat4(clips: Clip[], c: Clip, t: number, fps: number, size: { width: number; height: number }) {
  const parent = parentMat4(clips, c, t, fps, size)
  return mulMat4(parent, localMat4(evalTransform(c, t, fps, size, parent, clips)))
}

/** Производная на дробной доле времени, а не хорда между кадрами. В паузе ищем последнее движение.
 * Родители уже ориентированы; собственный поворот не меняет положение опорной точки и не замыкает расчёт. */
export function motionAngle(clips: Clip[], c: Clip, t: number, fps: number, size: { width: number; height: number }, parent = parentMat4(clips, c, t, fps, size)) {
  // Область — весь слой до разреза и обрезки: от нулевого кадра шкалы ключей до последнего ключа.
  // Иначе на краю части производная односторонняя, и разрез поворачивает растр.
  const lo = Math.min(c.start, c.start - c.animIn / fps), dt = 1e-4
  let hi = c.start + Math.max(0, c.duration - 1 / fps)
  for (const prop of Object.values(c.props)) for (const key of prop.keys) hi = Math.max(hi, c.start + (key.f - c.animIn) / fps)
  const at = Math.max(lo, Math.min(hi, t))
  const point = (time: number) => {
    const pm = parentMat4(clips, c, time, fps, size)
    return applyMat4(pm, ...rawTransform(c, time, fps, size, pm).position)
  }
  const derivative = (time: number) => {
    const a = point(Math.max(lo, time - dt)), b = point(Math.min(hi, time + dt))
    return [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as Vec3
  }
  let d = derivative(at)
  if (Math.hypot(...d) < 1e-7) {
    const times = new Set<number>([lo + dt, hi - dt])
    for (const layer of [c, ...transformAncestors(clips, c)]) {
      for (const prop of Object.values(layer.props)) for (const key of prop.keys) {
        const time = layer.start + (key.f - layer.animIn) / fps
        times.add(time - dt); times.add(time + dt)
      }
    }
    for (let i = 1; i <= 64; i++) times.add(lo + (hi - lo) * i / 64)
    const all = [...times].filter(x => x >= lo && x <= hi)
    const before = all.filter(x => x <= at).sort((a, b) => b - a), after = all.filter(x => x > at).sort((a, b) => a - b)
    for (const time of [...before, ...after]) {
      d = derivative(time)
      if (Math.hypot(...d) >= 1e-7) break
    }
  }
  const inv = invMat4(parent), local = inv ? applyDir(inv, ...d) : d
  const angle = Math.hypot(local[0], local[1]) > 1e-9 ? Math.atan2(local[1], local[0]) * 180 / Math.PI : 0
  // Разрез меняет порядок вычитания времени. Шум производной ниже микроградуса не должен менять растр.
  return Math.round(angle * 1e6) / 1e6
}
