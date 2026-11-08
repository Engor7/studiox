/// Трансформ слоя: M = T(position) · Rz·Ry·Rx · S(scale) · T(−anchor). Чистые функции на любой доле кадра,
/// без объектов рендера: ими пользуются рендер, попадание на холсте, манипулятор и выделение.
/// Координаты слоя — пиксели проекта при масштабе 100%, (0,0) — центр слоя, X вправо, Y вниз, Z вглубь.
/// У слоя, закреплённого в кадре, только поворот по Z и Z = 0: остальные значения хранятся и возвращаются, если снять закрепление.
import { numAt, vecAt } from './anim'
import { trackIndex } from './tracks'
import type { Clip, Vec3 } from './types'

/** Аффинная матрица [a, b, c, d, e, f]: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type Affine = [number, number, number, number, number, number]

export interface LayerTransform {
  anchor: Vec3
  position: Vec3
  scale: Vec3
  rotX: number
  rotY: number
  rotZ: number
  opacity: number
}

export function evalTransform(c: Clip, t: number, fps: number): LayerTransform {
  const r = vecAt(c, 'rotation', t, fps)
  return {
    anchor: vecAt(c, 'anchor', t, fps),
    position: vecAt(c, 'position', t, fps),
    scale: vecAt(c, 'scale', t, fps),
    rotX: r[0],
    rotY: r[1],
    rotZ: r[2],
    opacity: Math.min(1, Math.max(0, numAt(c, 'opacity', t, fps, 1))),
  }
}

export function layerMatrix(v: LayerTransform): Affine {
  const r = (v.rotZ * Math.PI) / 180
  const cos = Math.cos(r)
  const sin = Math.sin(r)
  const a = cos * v.scale[0]
  const b = sin * v.scale[0]
  const c = -sin * v.scale[1]
  const d = cos * v.scale[1]
  return [a, b, c, d, v.position[0] - (a * v.anchor[0] + c * v.anchor[1]), v.position[1] - (b * v.anchor[0] + d * v.anchor[1])]
}

/** Произведение матриц: сначала b, затем a. */
export function mulAffine(a: Affine, b: Affine): Affine {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ]
}

/** Обратная матрица. null — вырождена. */
export function invertAffine(m: Affine): Affine | null {
  const det = m[0] * m[3] - m[1] * m[2]
  if (Math.abs(det) < 1e-12) return null
  const a = m[3] / det
  const b = -m[1] / det
  const c = -m[2] / det
  const d = m[0] / det
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])]
}

/** Матрица всех групп над слоем в момент t; без групп — единичная. */
export function parentWorld(clips: Clip[], c: Clip, t: number, fps: number): Affine {
  let m: Affine = [1, 0, 0, 1, 0, 0]
  const { byId } = trackIndex(clips)
  const chain: Clip[] = []
  let p = c.parent ? byId.get(c.parent) : undefined
  while (p) {
    chain.push(p)
    p = p.parent ? byId.get(p.parent) : undefined
  }
  for (let i = chain.length - 1; i >= 0; i--) m = mulAffine(m, layerMatrix(evalTransform(chain[i], t, fps)))
  return m
}

/** Матрица слоя в пиксели проекта в момент t. */
export const worldMatrix = (clips: Clip[], c: Clip, t: number, fps: number) => mulAffine(parentWorld(clips, c, t, fps), layerMatrix(evalTransform(c, t, fps)))

export const applyAffine = (m: Affine, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]

/** Обратное преобразование точки. null — матрица вырождена (масштаб 0). */
export function invertPoint(m: Affine, x: number, y: number): [number, number] | null {
  const det = m[0] * m[3] - m[1] * m[2]
  if (Math.abs(det) < 1e-12) return null
  const dx = x - m[4]
  const dy = y - m[5]
  return [(m[3] * dx - m[2] * dy) / det, (m[0] * dy - m[1] * dx) / det]
}

// ---------------- матрицы 4×4 ----------------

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

/** Локальная матрица: у слоя, закреплённого в кадре, только поворот по Z и никакой глубины. */
export function localMat4(is3D: boolean, v: LayerTransform): Mat4 {
  if (!is3D) {
    const m = layerMatrix(v)
    return [m[0], m[1], 0, 0, m[2], m[3], 0, 0, 0, 0, 1, 0, m[4], m[5], 0, 1]
  }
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

/** Матрица всех групп над слоем. */
export function parentMat4(clips: Clip[], c: Clip, t: number, fps: number): Mat4 {
  const { byId } = trackIndex(clips)
  const chain: Clip[] = []
  let p = c.parent ? byId.get(c.parent) : undefined
  while (p) {
    chain.push(p)
    p = p.parent ? byId.get(p.parent) : undefined
  }
  let m = IDENT4
  for (let i = chain.length - 1; i >= 0; i--) m = mulMat4(m, localMat4(chain[i].is3D, evalTransform(chain[i], t, fps)))
  return m
}

/** Матрица слоя в мир в момент t. */
export const worldMat4 = (clips: Clip[], c: Clip, t: number, fps: number) => mulMat4(parentMat4(clips, c, t, fps), localMat4(c.is3D, evalTransform(c, t, fps)))
