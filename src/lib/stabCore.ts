/// Анализ движения кадра для стабилизации (T3), без стора и DOM — работает в воркере. На кадре a — углы Ши — Томаси
/// равномерно по сетке, их сдвиг на кадр b пирамидальным Лукасом — Канаде (из `trackCore`) с проверкой вперёд-назад,
/// затем подобие (сдвиг, поворот, масштаб) по RANSAC: движущийся в кадре объект не набирает большинства и путь не тащит.
/// Координаты — индексы пикселей рабочего кадра (центр пикселя i — i).
import { lkShift, type Gray, type Pyramid } from './trackCore'

/** Подобие q = [a −b; b a]·p + [tx, ty]. */
export interface Sim { a: number; b: number; tx: number; ty: number }

const EDGE = 10

/** Углы Ши — Томаси: сетка ячеек по пропорциям кадра, в каждой — сильнейший угол, если он не теряется на фоне лучших. */
export function corners(g: Gray, max = 300): number[] {
  const { w, h, d } = g
  const xx = new Float32Array(w * h), xy = new Float32Array(w * h), yy = new Float32Array(w * h)
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
      const gx = (d[i + 1] - d[i - 1]) / 2, gy = (d[i + w] - d[i - w]) / 2
      xx[i] = gx * gx; xy[i] = gx * gy; yy[i] = gy * gy
    }
  }
  // Сумма тензора по окну 5×5: два прохода коробкой
  const box = (a: Float32Array) => {
    const t = new Float32Array(w * h)
    for (let y = 0; y < h; y++) for (let x = 2; x < w - 2; x++) {
      const i = y * w + x
      t[i] = a[i - 2] + a[i - 1] + a[i] + a[i + 1] + a[i + 2]
    }
    const o = new Float32Array(w * h)
    for (let y = 2; y < h - 2; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x
      o[i] = t[i - 2 * w] + t[i - w] + t[i] + t[i + w] + t[i + 2 * w]
    }
    return o
  }
  const A = box(xx), B = box(xy), C = box(yy)
  const cols = Math.max(1, Math.round(Math.sqrt(max * w / h))), rows = Math.max(1, Math.round(max / cols))
  const best: { x: number; y: number; v: number }[] = []
  let top = 0
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x0 = Math.max(EDGE, Math.floor(c * w / cols)), x1 = Math.min(w - EDGE, Math.floor((c + 1) * w / cols))
      const y0 = Math.max(EDGE, Math.floor(r * h / rows)), y1 = Math.min(h - EDGE, Math.floor((r + 1) * h / rows))
      let bv = 0, bx = 0, by = 0
      for (let y = y0; y < y1; y++) {
        for (let x = x0, i = y * w + x0; x < x1; x++, i++) {
          const a = A[i], b = B[i], cc = C[i]
          const v = (a + cc) / 2 - Math.sqrt(((a - cc) / 2) ** 2 + b * b)
          if (v > bv) { bv = v; bx = x; by = y }
        }
      }
      if (bv > 0) { best.push({ x: bx, y: by, v: bv }); top = Math.max(top, bv) }
    }
  }
  const out: number[] = []
  // Порог от лучших и абсолютный: гладкое небо и шум кодека углами не считаются
  for (const p of best) if (p.v > top * 0.02 && p.v > 400) out.push(p.x, p.y)
  return out
}

/** Подобие по МНК для пар (p → q). */
function fit(p: number[], q: number[], idx: number[]): Sim | null {
  const n = idx.length
  if (n < 2) return null
  let px = 0, py = 0, qx = 0, qy = 0
  for (const i of idx) { px += p[2 * i]; py += p[2 * i + 1]; qx += q[2 * i]; qy += q[2 * i + 1] }
  px /= n; py /= n; qx /= n; qy /= n
  let ss = 0, sa = 0, sb = 0
  for (const i of idx) {
    const ux = p[2 * i] - px, uy = p[2 * i + 1] - py, vx = q[2 * i] - qx, vy = q[2 * i + 1] - qy
    ss += ux * ux + uy * uy
    sa += ux * vx + uy * vy
    sb += ux * vy - uy * vx
  }
  if (ss < 1e-9) return null
  const a = sa / ss, b = sb / ss
  return { a, b, tx: qx - (a * px - b * py), ty: qy - (b * px + a * py) }
}

const err2 = (m: Sim, p: number[], q: number[], i: number) => {
  const x = p[2 * i], y = p[2 * i + 1]
  const ex = m.a * x - m.b * y + m.tx - q[2 * i], ey = m.b * x + m.a * y + m.ty - q[2 * i + 1]
  return ex * ex + ey * ey
}

/** Детерминированный ГПСЧ (mulberry32): анализ одного файла всегда даёт одно и то же. */
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** RANSAC по парам точек, затем уточнение по согласным. thr — допуск в пикселях. */
export function ransacSim(p: number[], q: number[], thr: number, seed = 1): { m: Sim; inliers: number } | null {
  const n = p.length / 2
  if (n < 6) return null
  const rand = rng(seed)
  const t2 = thr * thr
  let bestIdx: number[] = []
  for (let it = 0; it < 300; it++) {
    const i = Math.floor(rand() * n)
    let j = Math.floor(rand() * (n - 1))
    if (j >= i) j++
    const dx = p[2 * j] - p[2 * i], dy = p[2 * j + 1] - p[2 * i + 1]
    // Близкие точки плохо задают поворот и масштаб
    if (dx * dx + dy * dy < 400) continue
    const m = fit(p, q, [i, j])
    if (!m) continue
    const idx: number[] = []
    for (let k = 0; k < n; k++) if (err2(m, p, q, k) < t2) idx.push(k)
    if (idx.length > bestIdx.length) bestIdx = idx
  }
  if (bestIdx.length < Math.max(6, n * 0.2)) return null
  let m = fit(p, q, bestIdx)!
  // Уточнение с допуском вдвое уже: объект, идущий почти как фон, не сдвигает итог
  for (let r = 0; r < 3; r++) {
    const idx: number[] = []
    for (let k = 0; k < n; k++) if (err2(m, p, q, k) < t2 / 4) idx.push(k)
    if (idx.length < 6) break
    m = fit(p, q, idx) ?? m
    bestIdx = idx
  }
  return { m, inliers: bestIdx.length }
}

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b)
  return s.length ? s[s.length >> 1] : 0
}

/**
 * Движение кадра a → b: подобие в пикселях рабочего кадра. Сначала грубый общий сдвиг по сильным углам большим окном
 * (тряска бывает больше окна), потом все углы малым окном от него, вперёд и назад. null — кадр без опор.
 */
export function frameMotion(a: Pyramid, b: Pyramid, pts: number[], seed = 1): { m: Sim; inliers: number; points: number } | null {
  const n = pts.length / 2
  if (n < 6) return null
  const coarse: number[][] = [[], []]
  for (let k = 0; k < n; k += Math.max(1, Math.floor(n / 40))) {
    const s = lkShift(a, b, pts[2 * k], pts[2 * k + 1], 0, 0, 12)
    if (s.ok) { coarse[0].push(s.x - pts[2 * k]); coarse[1].push(s.y - pts[2 * k + 1]) }
  }
  const gx = median(coarse[0]), gy = median(coarse[1])
  const p: number[] = [], q: number[] = []
  for (let k = 0; k < n; k++) {
    const x = pts[2 * k], y = pts[2 * k + 1]
    const f = lkShift(a, b, x, y, gx, gy, 6)
    if (!f.ok) continue
    const r = lkShift(b, a, f.x, f.y, x - f.x, y - f.y, 6)
    if (!r.ok || (r.x - x) ** 2 + (r.y - y) ** 2 > 0.5 * 0.5) continue
    p.push(x, y); q.push(f.x, f.y)
  }
  const res = ransacSim(p, q, 0.8, seed)
  return res && { ...res, points: p.length / 2 }
}

/**
 * Подобие в пикселях рабочего кадра w×h → в долях меньшей стороны от середины кадра:
 * [dx, dy, dθ (рад), ds (логарифм масштаба)].
 */
export function toUnits(m: Sim, w: number, h: number): [number, number, number, number] {
  const cx = (w - 1) / 2, cy = (h - 1) / 2, short = Math.min(w, h)
  const tx = m.a * cx - m.b * cy + m.tx - cx, ty = m.b * cx + m.a * cy + m.ty - cy
  return [tx / short, ty / short, Math.atan2(m.b, m.a), Math.log(Math.hypot(m.a, m.b))]
}
