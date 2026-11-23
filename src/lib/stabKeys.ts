/// Стабилизация (T3) → ключи Null «Стабилизация» (чистые функции, без стора). Видео привязано к этому Null без
/// компенсации, поэтому мир видео = N·Mv: Mv — собственный трансформ видео, N — ключи Null. Поправка S задаётся в кадре
/// файла, значит N = Mv·Z·S·Mv⁻¹ — видео можно двигать и масштабировать, ключи пересобираются (`stabilize.ts`).
///
/// Путь камеры P_j (мир → кадр j) накапливается из движения кадров анализа. «Плавно» — путь сглажен `cameraPath`
/// (симметрично, без запаздывания, медленное движение остаётся), «Штатив» — путь стоит на опорном кадре. Поправка
/// S_j = Q_j·P_j⁻¹. Увеличение Z одно на весь слой — наименьшее, при котором край видео не заходит в видимую часть.
import { cameraPath } from './cameraPath'
import { LINEAR } from './ease'
import { baseSize } from './project'
import { fileFrame } from './trackKeys'
import { evalTransform, localMat4 } from './transform'
import type { Asset, Clip, Key, NullClip, NullStab, Project, Vec3, VideoClip, VideoMotion } from './types'

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export const DEFAULT_STAB: Omit<NullStab, 'videoId' | 'ref'> = { mode: 'smooth', smooth: 0.5, rotate: true, edges: false }

/** Тряска «сильная», если для кадра без краёв нужно больше этого увеличения. */
export const STRONG_ZOOM = 1.25
/** Увеличение не больше: дальше видео превращается в кашу, лучше края. */
const MAX_ZOOM = 3

export function reviveStab(raw: unknown): NullStab | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.videoId !== 'string') return null
  return {
    videoId: r.videoId,
    mode: r.mode === 'tripod' ? 'tripod' : 'smooth',
    smooth: fin(r.smooth) ? Math.min(1, Math.max(0, r.smooth)) : DEFAULT_STAB.smooth,
    rotate: r.rotate !== false,
    edges: r.edges === true,
    ref: fin(r.ref) ? r.ref : 0,
  }
}

export function reviveMotion(raw: unknown): VideoMotion | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (!Array.isArray(r.t) || !Array.isArray(r.m) || !r.t.length || r.m.length !== r.t.length * 4) return null
  if (!r.t.every(fin) || !r.m.every(fin)) return null
  for (let i = 1; i < r.t.length; i++) if (r.t[i] <= r.t[i - 1]) return null
  return { t: r.t, m: r.m }
}

/** Плавность → время реакции пути в кадрах файла: 50% — около 7 кадров при 30 к/с, 100% — 20 (2/3 с). */
export const stabFrames = (smooth: number, fps: number) => 20 * smooth ** 1.5 * fps / 30

/** Аффинное 2D: x' = a·x + c·y + e, y' = b·x + d·y + f. */
type Aff = [number, number, number, number, number, number]
const mul = (A: Aff, B: Aff): Aff => [
  A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1],
  A[0] * B[2] + A[2] * B[3], A[1] * B[2] + A[3] * B[3],
  A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5],
]
const inv = (A: Aff): Aff => {
  const det = A[0] * A[3] - A[1] * A[2] || 1e-12
  const a = A[3] / det, b = -A[1] / det, c = -A[2] / det, d = A[0] / det
  return [a, b, c, d, -(a * A[4] + c * A[5]), -(b * A[4] + d * A[5])]
}
const apply = (A: Aff, x: number, y: number): [number, number] => [A[0] * x + A[2] * y + A[4], A[1] * x + A[3] * y + A[5]]
const sim = (th: number, ls: number, tx: number, ty: number): Aff => {
  const s = Math.exp(ls), c = Math.cos(th) * s, n = Math.sin(th) * s
  return [c, n, -n, c, tx, ty]
}

/** Путь камеры по кадрам анализа: P_j — подобие «мир (кадр 0) → кадр j» параметрами (поворот, лог. масштаб, сдвиг). */
export function cameraTrail(motion: VideoMotion) {
  const n = motion.t.length
  const th = new Float64Array(n), ls = new Float64Array(n), tx = new Float64Array(n), ty = new Float64Array(n)
  for (let j = 1; j < n; j++) {
    const [dx, dy, dt, ds] = motion.m.slice(4 * j, 4 * j + 4)
    const s = Math.exp(ds), c = Math.cos(dt) * s, sn = Math.sin(dt) * s
    // P_j = H_j·P_{j−1}: поворот и масштаб складываются, сдвиг — через H_j
    th[j] = th[j - 1] + dt
    ls[j] = ls[j - 1] + ds
    tx[j] = c * tx[j - 1] - sn * ty[j - 1] + dx
    ty[j] = sn * tx[j - 1] + c * ty[j - 1] + dy
  }
  return { th, ls, tx, ty }
}

/** Поправка S_j каждого кадра анализа в долях меньшей стороны файла от середины кадра. */
export function stabCorrections(motion: VideoMotion, stab: NullStab): Aff[] {
  const P = cameraTrail(motion)
  const n = motion.t.length
  const fileFps = n > 1 ? (n - 1) / Math.max(1e-6, motion.t[n - 1] - motion.t[0]) : 30
  let Q: { th: ArrayLike<number>; ls: ArrayLike<number>; tx: ArrayLike<number>; ty: ArrayLike<number> }
  if (stab.mode === 'tripod') {
    const r = Math.max(0, Math.min(n - 1, fileFrame(motion.t, stab.ref)))
    const fill = (v: Float64Array) => new Float64Array(n).fill(v[r])
    Q = { th: fill(P.th), ls: fill(P.ls), tx: fill(P.tx), ty: fill(P.ty) }
  } else {
    const frames = stabFrames(stab.smooth, fileFps), weight = new Float64Array(n).fill(1)
    const path = (v: Float64Array) => cameraPath({ target: v, weight, frames })
    Q = { th: path(P.th), ls: path(P.ls), tx: path(P.tx), ty: path(P.ty) }
  }
  const out: Aff[] = []
  for (let j = 0; j < n; j++) {
    // Без «Поворота» путь поворачивается как снято: поворот не гасится
    const qth = stab.rotate ? Q.th[j] : P.th[j]
    out.push(mul(sim(qth, Q.ls[j], Q.tx[j], Q.ty[j]), inv(sim(P.th[j], P.ls[j], P.tx[j], P.ty[j]))))
  }
  return out
}

/** Выпуклый многоугольник, обрезанный полуплоскостью a·x + b·y ≤ c (Сазерленд — Ходжмен). */
function clipHalf(poly: [number, number][], a: number, b: number, c: number) {
  const out: [number, number][] = []
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length]
    const fp = a * p[0] + b * p[1] - c, fq = a * q[0] + b * q[1] - c
    if (fp <= 0) out.push(p)
    if ((fp < 0 && fq > 0) || (fp > 0 && fq < 0)) {
      const k = fp / (fp - fq)
      out.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k])
    }
  }
  return out
}

export interface StabSolved {
  f0: number
  pos: Vec3[]
  rot: number[]
  scale: [number, number][]
  /** Применённое увеличение и нужное, чтобы краёв не было */
  zoom: number
  need: number
}

export function stabSolve(nul: NullClip, stab: NullStab, clips: Clip[], project: Project, assets: Record<string, Asset>): StabSolved | null {
  const video = clips.find((c): c is VideoClip => c.id === stab.videoId && c.kind === 'video')
  const asset = video && assets[video.assetId]
  const motion = video?.motion
  if (!video || !asset || asset.kind !== 'video' || !motion) return null
  const S = stabCorrections(motion, stab)
  const fps = project.fps || 30
  const n = Math.max(1, Math.round(nul.duration * fps))
  const size = baseSize(asset, project), hw = size.w / 2 - 1, hh = size.h / 2 - 1, L = Math.min(size.w, size.h)
  const W = project.width, H = project.height
  const frames: { Mv: Aff; S: Aff; c: [number, number] }[] = []
  let need = 1
  for (let k = 0; k < n; k++) {
    const t = nul.start + k / fps + 1e-6
    const j = Math.max(0, Math.min(motion.t.length - 1, fileFrame(motion.t, video.srcIn + (t - video.start))))
    const m = localMat4(evalTransform(video, t, fps, project, undefined, clips))
    const Mv: Aff = [m[0], m[1], m[4], m[5], m[12], m[13]]
    // Поправка в единицах слоя: доли меньшей стороны → пиксели основы видео
    const Sj: Aff = [S[j][0], S[j][1], S[j][2], S[j][3], S[j][4] * L, S[j][5] * L]
    // Видимая часть видео в его единицах: прямоугольник видео ∩ кадр проекта
    const iv = inv(Mv)
    let V: [number, number][] = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]]
    const F = [[0, 0], [W, 0], [W, H], [0, H]].map(([x, y]) => apply(iv, x, y))
    for (let e = 0; e < 4 && V.length; e++) {
      const p = F[e], q = F[(e + 1) % 4]
      // Внутренняя сторона ребра кадра — та же, где середина кадра
      const a = q[1] - p[1], b = p[0] - q[0], c = a * p[0] + b * p[1]
      const mid = apply(iv, W / 2, H / 2), sign = a * mid[0] + b * mid[1] - c > 0 ? -1 : 1
      V = clipHalf(V, sign * a, sign * b, sign * c)
    }
    const c: [number, number] = V.length ? [V.reduce((s, p) => s + p[0], 0) / V.length, V.reduce((s, p) => s + p[1], 0) / V.length] : [0, 0]
    frames.push({ Mv, S: Sj, c })
    // Точка x видимой части показывает кадр файла в S⁻¹(c + (x − c)/z): она обязана лежать внутри видео
    const Si = inv(Sj), o = apply(Si, c[0], c[1])
    let u = 1
    for (const x of V) {
      const dx = x[0] - c[0], dy = x[1] - c[1]
      const B = [Si[0] * dx + Si[2] * dy, Si[1] * dx + Si[3] * dy]
      for (const [A, Bk, lim] of [[o[0], B[0], hw], [o[1], B[1], hh]]) {
        if (Math.abs(A) >= lim) { u = 0; continue }
        if (Bk > 1e-12) u = Math.min(u, (lim - A) / Bk)
        else if (Bk < -1e-12) u = Math.min(u, (-lim - A) / Bk)
      }
    }
    need = Math.max(need, u > 1 / MAX_ZOOM ? 1 / u : MAX_ZOOM)
  }
  const z = stab.edges ? 1 + (need - 1) / 2 : need
  const pos: Vec3[] = [], rot: number[] = [], scale: [number, number][] = []
  let prev = 0
  for (const f of frames) {
    const Z: Aff = [z, 0, 0, z, f.c[0] * (1 - z), f.c[1] * (1 - z)]
    const N = mul(f.Mv, mul(Z, mul(f.S, inv(f.Mv))))
    const p = apply(N, W / 2, H / 2)
    const sx = Math.hypot(N[0], N[1]), sy = (N[0] * N[3] - N[1] * N[2]) / sx
    let r = Math.atan2(N[1], N[0]) * 180 / Math.PI
    // Без скачка через ±180°
    while (r - prev > 180) r -= 360
    while (r - prev < -180) r += 360
    prev = r
    pos.push([p[0], p[1], 0]); rot.push(r); scale.push([sx, sy])
  }
  return { f0: nul.animIn, pos, rot, scale, zoom: z, need }
}

/** Ключи Null «Стабилизация» на каждом кадре; номера ключей постоянны — пересчёт с тем же итогом ничего не меняет. */
export function withStabKeys(nul: NullClip, clips: Clip[], project: Project, assets: Record<string, Asset>): NullClip {
  const stab = nul.stab
  const s = stab && stabSolve(nul, stab, clips, project, assets)
  if (!s) return nul
  const key = (p: string, k: number, v: Vec3): Key<Vec3> => ({ id: `${nul.id}.${p}${k}`, f: s.f0 + k, v, ease: LINEAR })
  const r6 = (v: number) => Math.round(v * 1e6) / 1e6
  const pos = s.pos.map((v, k) => key('p', k, [r6(v[0]), r6(v[1]), 0]))
  const rot = s.rot.map((v, k) => key('r', k, [0, 0, r6(v)]))
  const scale = s.scale.map((v, k) => key('s', k, [r6(v[0]), r6(v[1]), 1]))
  const W = project.width, H = project.height
  return {
    ...nul,
    props: {
      ...nul.props,
      position: { ...nul.props.position, v: pos[0]?.v ?? [W / 2, H / 2, 0], keys: pos },
      rotation: { ...nul.props.rotation, v: rot[0]?.v ?? [0, 0, 0], keys: rot },
      scale: { ...nul.props.scale, v: scale[0]?.v ?? [1, 1, 1], keys: scale },
      anchor: { ...nul.props.anchor, v: [W / 2, H / 2, 0], keys: [] },
    },
  }
}
