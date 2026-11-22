/// Глубина точек линии: у каждой точки свой Z в единицах слоя, по умолчанию 0 — линия плоская и рисуется как раньше.
/// Ручки по глубине считаются сами из наклона между соседями: гладкая точка даёт гладкий изгиб в пространстве,
/// угловая точка без ручек остаётся углом, отрезок без ручек — прямым. Чистые функции: по ним рисуется линия,
/// встают буквы текста и движется слой по линии, их же показывает холст.
import { valueAt } from './anim'
import type { BezierPath } from './bezier'
import type { LineParams, LineShape } from './linePath'
import { applyDir, applyMat4, type Mat4 } from './transform'
import type { CamPose } from './space'
import type { LineClip, PathValue, Vec3 } from './types'

export type Cubic3 = [Vec3, Vec3, Vec3, Vec3]

/** Z точек в момент кадра, по одному на точку пути; недостающие — ноль. */
export function lineDepthAt(c: LineClip, t: number, fps: number, n: number): number[] {
  const v = valueAt<PathValue>(c, 'lineDepth', t, fps, [])
  return Array.from({ length: n }, (_, i) => Number.isFinite(v[i]) ? v[i] : 0)
}

export const hasDepth = (z: number[]) => z.some(v => Math.abs(v) > 1e-9)

/** Наклон глубины в точке: сколько Z на единицу длины в плоскости слоя, по соседним точкам. */
export function pointSlopes(path: BezierPath, z: number[]) {
  const pts = path.points, n = pts.length, closed = path.closed && n > 1
  const d = (a: number, b: number) => Math.hypot(pts[b].p[0] - pts[a].p[0], pts[b].p[1] - pts[a].p[1])
  return pts.map((_, k) => {
    const prev = k > 0 ? k - 1 : closed ? n - 1 : -1, next = k < n - 1 ? k + 1 : closed ? 0 : -1
    const l = (prev < 0 ? 0 : d(prev, k)) + (next < 0 ? 0 : d(k, next))
    return l > 1e-6 ? (z[next < 0 ? k : next] - z[prev < 0 ? k : prev]) / l : 0
  })
}

/** Отрезки пути в пространстве слоя. Z-ручка пропорциональна длине своей ручки: у гладкой точки касательная непрерывна. */
export function cubics3(path: BezierPath, z: number[]): Cubic3[] {
  const pts = path.points, n = pts.length, k = pointSlopes(path, z), out: Cubic3[] = []
  const segs = n < 2 ? 0 : path.closed ? n : n - 1
  for (let s = 0; s < segs; s++) {
    const a = pts[s], j = (s + 1) % n, b = pts[j]
    out.push([[a.p[0], a.p[1], z[s]], [a.p[0] + a.o[0], a.p[1] + a.o[1], z[s] + k[s] * Math.hypot(a.o[0], a.o[1])],
      [b.p[0] + b.i[0], b.p[1] + b.i[1], z[j] - k[j] * Math.hypot(b.i[0], b.i[1])], [b.p[0], b.p[1], z[j]]])
  }
  return out
}

export function cubic3At(c: Cubic3, u: number): Vec3 {
  const w = 1 - u, a = w * w * w, b = 3 * w * w * u, d = 3 * w * u * u, e = u * u * u
  return [0, 1, 2].map(i => a * c[0][i] + b * c[1][i] + d * c[2][i] + e * c[3][i]) as Vec3
}

/** Ломаная по кривой с длиной до каждой точки; m — перевод в другие координаты (длины уже в них). */
export interface Curve3 {
  xyz: Float64Array
  s: Float64Array
  n: number
  length: number
  closed: boolean
}

export function sampleCurve3(cubics: Cubic3[], closed: boolean, step: number, m?: Mat4): Curve3 {
  const pts: number[] = [], ss: number[] = []
  const put = (q: Vec3) => {
    const p = m ? applyMat4(m, q[0], q[1], q[2]) : q
    const k = pts.length
    ss.push(k ? ss[ss.length - 1] + Math.hypot(p[0] - pts[k - 3], p[1] - pts[k - 2], p[2] - pts[k - 1]) : 0)
    pts.push(p[0], p[1], p[2])
  }
  cubics.forEach((c, i) => {
    const hull = [1, 2, 3].reduce((l, j) => l + Math.hypot(c[j][0] - c[j - 1][0], c[j][1] - c[j - 1][1], c[j][2] - c[j - 1][2]), 0)
    const K = Math.min(4096, Math.max(8, Math.ceil(hull / Math.max(1e-6, step))))
    if (!i) put(c[0])
    for (let j = 1; j <= K; j++) put(cubic3At(c, j / K))
  })
  const n = ss.length
  return { xyz: Float64Array.from(pts), s: Float64Array.from(ss), n, length: n ? ss[n - 1] : 0, closed }
}

/** Отрезок ломаной на расстоянии d от начала и доля внутри него. */
function locate(c: Curve3, d: number) {
  let lo = 0, hi = c.n - 1
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c.s[m] <= d) lo = m; else hi = m }
  const a = c.s[lo], b = c.s[hi]
  return { i: lo, f: b > a ? Math.min(1, Math.max(0, (d - a) / (b - a))) : 0 }
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k]
const norm = (a: Vec3): Vec3 => scale(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1))
const at = (c: Curve3, i: number): Vec3 => [c.xyz[i * 3], c.xyz[i * 3 + 1], c.xyz[i * 3 + 2]]

/** Касательная в точке ломаной: по соседям, у замкнутой — через шов. */
function tangentAt(c: Curve3, i: number): Vec3 {
  const last = c.n - 1
  const a = i > 0 ? i - 1 : c.closed ? last - 1 : 0, b = i < last ? i + 1 : c.closed ? 1 : last
  return norm(sub(at(c, b), at(c, a)))
}

/** Точка, касательная и опорное «вниз» на расстоянии d; за концами — продолжение по касательной. */
export function curvePoint(c: Curve3, frames: Float64Array, d: number): { p: Vec3; t: Vec3; down: Vec3 } {
  if (c.n < 2) return { p: c.n ? at(c, 0) : [0, 0, 0], t: [1, 0, 0], down: [0, 1, 0] }
  const L = c.length
  const extra = d < 0 && !c.closed ? d : d > L && !c.closed ? d - L : 0
  const dd = c.closed && L > 0 ? ((d % L) + L) % L : Math.min(L, Math.max(0, d))
  const { i, f } = locate(c, dd)
  const a = at(c, i), b = at(c, i + 1)
  const ta = tangentAt(c, i), tb = tangentAt(c, i + 1)
  const t = norm([ta[0] + (tb[0] - ta[0]) * f, ta[1] + (tb[1] - ta[1]) * f, ta[2] + (tb[2] - ta[2]) * f])
  const da: Vec3 = [frames[i * 3], frames[i * 3 + 1], frames[i * 3 + 2]], db: Vec3 = [frames[i * 3 + 3], frames[i * 3 + 4], frames[i * 3 + 5]]
  const raw: Vec3 = [da[0] + (db[0] - da[0]) * f, da[1] + (db[1] - da[1]) * f, da[2] + (db[2] - da[2]) * f]
  const down = norm(sub(raw, scale(t, dot(raw, t))))
  const p: Vec3 = [a[0] + (b[0] - a[0]) * f + t[0] * extra, a[1] + (b[1] - a[1]) * f + t[1] * extra, a[2] + (b[2] - a[2]) * f + t[2] * extra]
  return { p, t, down }
}

const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }

/**
 * «Вниз» для букв в каждой точке ломаной. along — как у линии на плоскости: буквы поворачиваются вместе с линией
 * с наименьшим закручиванием (двойное отражение), у плоской линии это ровно нормаль 2D. upright — буквы стоят:
 * «вниз» слоя линии без составляющей вдоль линии, на вертикальных участках — продолжение соседнего.
 * down и plane — оси Y и Z слоя линии в координатах кривой. twist — поворот букв вокруг линии.
 */
export function curveFrames(c: Curve3, mode: 'along' | 'upright', down: Vec3, plane: Vec3, twist = 0): Float64Array {
  const out = new Float64Array(c.n * 3)
  if (!c.n) return out
  const ts = Array.from({ length: c.n }, (_, i) => tangentAt(c, i))
  const fence = (t: Vec3) => sub(down, scale(t, dot(down, t)))
  const flat = (t: Vec3) => cross(plane, t)
  const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2])
  let r: Vec3
  if (mode === 'upright') {
    const f0 = fence(ts[0])
    r = norm(len(f0) > 0.2 ? f0 : flat(ts[0]))
  } else {
    const f0 = flat(ts[0])
    r = norm(len(f0) > 0.3 ? f0 : fence(ts[0]))
  }
  const put = (i: number, v: Vec3) => { out[i * 3] = v[0]; out[i * 3 + 1] = v[1]; out[i * 3 + 2] = v[2] }
  put(0, r)
  for (let i = 0; i + 1 < c.n; i++) {
    const v1 = sub(at(c, i + 1), at(c, i)), c1 = dot(v1, v1)
    let next: Vec3
    if (c1 < 1e-18) next = r
    else {
      const rl = sub(r, scale(v1, 2 / c1 * dot(v1, r))), tl = sub(ts[i], scale(v1, 2 / c1 * dot(v1, ts[i])))
      const v2 = sub(ts[i + 1], tl), c2 = dot(v2, v2)
      next = c2 < 1e-18 ? rl : sub(rl, scale(v2, 2 / c2 * dot(v2, rl)))
    }
    if (mode === 'upright') {
      // Стоя: «вниз» слоя, а там, где линия идёт почти вертикально, — перенос от соседа, без рывка
      const f = fence(ts[i + 1]), w = smooth(0.08, 0.35, len(f))
      const nf = norm(f), sign = dot(nf, next) < 0 && w < 1 ? -1 : 1
      next = norm([next[0] * (1 - w) + nf[0] * w * sign, next[1] * (1 - w) + nf[1] * w * sign, next[2] * (1 - w) + nf[2] * w * sign])
    }
    r = norm(sub(next, scale(ts[i + 1], dot(next, ts[i + 1]))))
    put(i + 1, r)
  }
  // Замкнутая линия: разница поворота на шве разносится по длине, буквы на шве не прыгают
  if (mode === 'along' && c.closed && c.n > 2 && c.length > 0) {
    const t0 = ts[0], first: Vec3 = [out[0], out[1], out[2]], last: Vec3 = [out[(c.n - 1) * 3], out[(c.n - 1) * 3 + 1], out[(c.n - 1) * 3 + 2]]
    const gap = Math.atan2(dot(cross(last, first), t0), dot(last, first))
    for (let i = 0; i < c.n; i++) rotateAt(out, i, ts[i], gap * c.s[i] / c.length)
  }
  if (twist) for (let i = 0; i < c.n; i++) rotateAt(out, i, ts[i], twist)
  return out
}

function rotateAt(out: Float64Array, i: number, t: Vec3, a: number) {
  const v: Vec3 = [out[i * 3], out[i * 3 + 1], out[i * 3 + 2]], w = cross(t, v), co = Math.cos(a), si = Math.sin(a)
  out[i * 3] = v[0] * co + w[0] * si
  out[i * 3 + 1] = v[1] * co + w[1] * si
  out[i * 3 + 2] = v[2] * co + w[2] * si
}

/** Оси Y и Z слоя линии в чужих координатах: опора для букв. */
export function lineAxes(m: Mat4) {
  return { down: norm(applyDir(m, 0, 1, 0)), plane: norm(applyDir(m, 0, 0, 1)) }
}

/** Точка линии на доле длины u в координатах слоя: для движения слоя по 3D-линии. */
export function curveAtFraction(c: Curve3, u: number): Vec3 {
  if (c.n < 2) return c.n ? at(c, 0) : [0, 0, 0]
  const { i, f } = locate(c, u * c.length)
  const a = at(c, i), b = at(c, i + 1)
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]
}

const MAX_POINTS = 120000
const TABLE = 1024

/** Плоскость к камере: оси камеры, начало на глубине D по взгляду. Единица — единица мира на этой глубине. */
export function facingMat4(pose: CamPose, D: number): Mat4 {
  const { right: r, down: d, forward: f, eye: e } = pose
  return [r[0], r[1], r[2], 0, d[0], d[1], d[2], 0, f[0], f[1], f[2], 0, e[0] + f[0] * D, e[1] + f[1] * D, e[2] + f[2] * D, 1]
}

/** Плоскость к камере через точку w: оси — оси камеры. */
export function facingMat4Of(pose: CamPose, w: Vec3): Mat4 {
  const m = facingMat4(pose, dot(sub(w, pose.eye), pose.forward))
  m[12] = w[0]
  m[13] = w[1]
  m[14] = w[2]
  return m
}

/** Глубина начала слоя по взгляду камеры: на ней стоит плоскость к камере. */
export function facingDepth(pose: CamPose, m4: Mat4) {
  const o = applyMat4(m4, 0, 0, 0)
  return Math.max(pose.zoom * 0.05, dot(sub(o, pose.eye), pose.forward))
}

/**
 * Линия с глубиной в перспективе: точки кривой спроецированы лучами камеры на плоскость к камере на глубине D,
 * толщина и волна уменьшаются с расстоянием. Доля длины — по длине в пространстве, поэтому прорисовка и пунктир
 * идут по настоящей линии. depth — во сколько раз точка на доле u дальше плоскости: по нему вырез закрывает линию.
 * band — наименьшая длина на экране на единицу доли: соседние участки сливаются в одну полосу без бусин.
 */
export function projectLine(path: BezierPath, z: number[], v: LineParams, m4: Mat4, pose: CamPose, D: number, step: number) {
  const closed = path.closed && path.points.length > 1
  const cubics = cubics3(path, z)
  const empty = { shape: { pts: new Float32Array(0), n: 0, length: 0, closed, maxR: 0, bbox: [0, 0, 0, 0] } as LineShape, depth: new Float32Array(TABLE).fill(1), band: 0, outline: [] as [number, number][] }
  if (!cubics.length) return empty
  const ls = Math.sqrt(Math.hypot(m4[0], m4[1], m4[2]) * Math.hypot(m4[4], m4[5], m4[6])) || 1
  const depthOf = (q: Vec3) => Math.max(D * 0.02, dot(sub(applyMat4(m4, q[0], q[1], q[2]), pose.eye), pose.forward))
  // Глубина — линейная функция, у кривой она не меньше, чем у её опорных точек
  const nearest = Math.min(...cubics.flatMap(c => c.map(depthOf)))
  const hull = cubics.reduce((l, c) => l + [1, 2, 3].reduce((a, j) => a + Math.hypot(c[j][0] - c[j - 1][0], c[j][1] - c[j - 1][1], c[j][2] - c[j - 1][2]), 0), 0)
  const amp = Math.max(0, v.amp), lambda0 = Math.max(1e-3, v.waveLength)
  let h = step / (ls * D / nearest)
  if (amp > 0) h = Math.min(h, lambda0 / 24)
  h = Math.max(h, hull / MAX_POINTS * 1.5)
  const c = sampleCurve3(cubics, closed, h)
  const L = c.length
  if (!(L > 1e-9) || c.n < 2) return empty
  const n = c.n, bx = new Float64Array(n), by = new Float64Array(n), mag = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const w = applyMat4(m4, c.xyz[i * 3], c.xyz[i * 3 + 1], c.xyz[i * 3 + 2]), rel = sub(w, pose.eye)
    const k = D / Math.max(D * 0.02, dot(rel, pose.forward))
    bx[i] = dot(rel, pose.right) * k
    by[i] = dot(rel, pose.down) * k
    mag[i] = k
  }
  // Волна — по нормали уже на экране, по длине в пространстве, как у плоской линии
  const lambda = closed ? L / Math.max(1, Math.round(L / lambda0)) : lambda0
  const ramp = Math.max(0, v.ease) * L
  const ease = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t) }
  const width = Math.max(0, v.width) / 2
  const taper = closed ? 0 : Math.min(1, Math.max(0, v.taper ?? 0))
  const tip = (u: number) => taper > 0 ? Math.sin((Math.PI / 2) * Math.min(1, Math.min(u, 1 - u) / (taper / 2))) : 1
  const pts = new Float32Array(n * 4)
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, maxR = 0
  for (let i = 0; i < n; i++) {
    const s = c.s[i], u = s / L
    let x = bx[i], y = by[i]
    if (amp > 0) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), dx = bx[b] - bx[a], dy = by[b] - by[a], dl = Math.hypot(dx, dy) || 1
      const env = closed || ramp <= 0 ? 1 : ease(s / ramp) * ease((L - s) / ramp)
      const off = amp * ls * mag[i] * env * Math.sin(2 * Math.PI * (s / lambda - v.phase))
      x -= dy / dl * off
      y += dx / dl * off
    }
    const r = width * Math.max(0, v.widthStart + (v.widthEnd - v.widthStart) * u) * tip(u) * ls * mag[i]
    pts.set([x, y, r, u], i * 4)
    x0 = Math.min(x0, x - r); y0 = Math.min(y0, y - r); x1 = Math.max(x1, x + r); y1 = Math.max(y1, y + r)
    maxR = Math.max(maxR, r)
  }
  let screen = 0, band = Infinity
  for (let i = 1; i < n; i++) {
    const l = Math.hypot(pts[i * 4] - pts[i * 4 - 4], pts[i * 4 + 1] - pts[i * 4 - 3]), du = pts[i * 4 + 3] - pts[i * 4 - 1]
    screen += l
    if (du > 1e-9) band = Math.min(band, l / du)
  }
  band = Math.max(band === Infinity ? screen : band, screen * 0.02)
  const depth = new Float32Array(TABLE)
  for (let j = 0; j < TABLE; j++) {
    const { i, f } = locate(c, j / (TABLE - 1) * L)
    depth[j] = 1 / (mag[i] + (mag[Math.min(n - 1, i + 1)] - mag[i]) * f)
  }
  // Контур для заливки замкнутой фигуры — та же проекция, не больше 4096 точек
  const every = Math.max(1, Math.ceil(n / 4096)), outline: [number, number][] = []
  for (let i = 0; i < n; i += every) outline.push([pts[i * 4], pts[i * 4 + 1]])
  return { shape: { pts, n, length: L, closed, maxR, bbox: [x0, y0, x1, y1] } as LineShape, depth, band, outline }
}
