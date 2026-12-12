/// Поверхность общей ленты. Таблица одна для рендера, рамки и измерения стыков; всё в плоских осях карточки.
import { applyMat4, invMat4, localMat4, mulMat4, type LayerTransform, type Mat4 } from '../transform'
import type { Vec3 } from '../types'
import type { CarPath } from './path'

export interface Ribbon { width: number; points: Vec3[]; bins: Vec3[]; joined: boolean }
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

export function makeRibbon(path: CarPath, s: number, w: number, scale: number, joined: boolean): Ribbon {
  const c = path.at(s), axes = [c.T, c.B, c.N]
  // У спирали B не перпендикулярна касательной центра: плоская система всё равно ортонормальна
  const convert = (v: Vec3): Vec3 => axes.map(a => dot(a, v)) as Vec3
  const points: Vec3[] = [], bins: Vec3[] = []
  for (let j = 0; j <= 48; j++) {
    const at = s + (j / 48 - 0.5) * w, p = path.at(at)
    points.push(convert(p.p.map((x, k) => (x - c.p[k]) / scale) as Vec3))
    const bin = convert(p.B), height = path.heightAt?.(at)
    bins.push(height === undefined ? bin : bin.map(v => v * height) as Vec3)
  }
  return { width: w / scale, points, bins, joined }
}

export function ribbonPoint(r: Ribbon, x: number, y: number, z = 0): Vec3 {
  const u = (x / r.width + 0.5) * 48, i = Math.max(0, Math.min(47, Math.floor(u))), f = u - i
  const p = r.points[i].map((v, k) => v + (r.points[i + 1][k] - v) * f)
  const b = r.bins[i].map((v, k) => v + (r.bins[i + 1][k] - v) * f)
  const t = r.points[i + 1].map((v, k) => v - r.points[i][k])
  const n = [t[1] * b[2] - t[2] * b[1], t[2] * b[0] - t[0] * b[2], t[0] * b[1] - t[1] * b[0]], len = Math.hypot(...n) || 1
  return p.map((v, k) => v + b[k] * y + n[k] / len * z) as Vec3
}

/** Слой со своим сдвигом, опорой, поворотом и ключами → плоские оси карточки. */
export function ribbonFrame(tf: LayerTransform, size: { width: number; height: number }): Mat4 {
  return mulMat4([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -size.width / 2, -size.height / 2, 0, 1], localMat4(tf))
}

export function ribbonLocal(r: Ribbon, frame: Mat4, x: number, y: number, z = 0): Vec3 {
  const p = applyMat4(frame, x, y, z), inv = invMat4(frame)
  return inv ? applyMat4(inv, ...ribbonPoint(r, ...p)) : [x, y, z]
}
