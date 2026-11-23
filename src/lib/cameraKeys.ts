/// «Камера за объектом» → ключи Null «Камера» (чистые функции, без стора). Видео привязано к этому Null, поэтому
/// мир видео = c + k·(видео без камеры): c — положение Null, k — его масштаб. Цель — деталь трека в точке «Где держать»:
/// c* = h − k·q, q — деталь в кадре без камеры. Путь c — `cameraPath`: плавно, без запаздывания, а пределы держат
/// объект в зоне вокруг точки и кадр внутри видео («Без пустых краёв»). Ключ на каждом кадре, массивом.
import { newKeyId, vecAt } from './anim'
import { cameraPath } from './cameraPath'
import { LINEAR } from './ease'
import { baseSize } from './project'
import { fileFrame, retimeTracks, trackStatus } from './trackKeys'
import { applyMat4, evalTransform, localMat4, mulMat4 } from './transform'
import type { Asset, Clip, Key, NullCamera, NullClip, Project, Vec3, VideoClip } from './types'

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export const DEFAULT_CAMERA: Omit<NullCamera, 'videoId' | 'trackId'> = { hold: [0.5, 0.5], smooth: 0.5, zoom: 1, cover: true, horizontal: false }

/** Проверка настроек при открытии проекта: битое — без камеры. */
export function reviveCamera(raw: unknown): NullCamera | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.videoId !== 'string') return null
  const hold = Array.isArray(r.hold) && r.hold.length === 2 && fin(r.hold[0]) && fin(r.hold[1]) ? [r.hold[0], r.hold[1]] as [number, number] : DEFAULT_CAMERA.hold
  return {
    videoId: r.videoId,
    trackId: typeof r.trackId === 'string' ? r.trackId : null,
    hold,
    smooth: fin(r.smooth) ? Math.min(1, Math.max(0, r.smooth)) : DEFAULT_CAMERA.smooth,
    zoom: fin(r.zoom) ? Math.min(8, Math.max(0.1, r.zoom)) : 1,
    cover: r.cover !== false,
    horizontal: r.horizontal === true,
  }
}

/** Время реакции камеры в кадрах при плавности s: 100% — около 0,4 с. */
export const reactionFrames = (smooth: number, fps: number) => smooth * 12 * fps / 30

/** Зона вокруг «Где держать», за которую объект не уходит при плавной камере: доля ширины и высоты кадра. */
const ZONE = 0.1

/** Сглаженный ряд (Гаусс σ кадров) по известным значениям: опора зоны, чтобы пределы не повторяли дрожь маски. */
function soften(v: Float64Array, known: Uint8Array, sigma: number) {
  const n = v.length, out = new Float64Array(v), R = Math.ceil(sigma * 3)
  for (let i = 0; i < n; i++) {
    if (!known[i]) continue
    let s = 0, ws = 0
    for (let j = Math.max(0, i - R); j <= Math.min(n - 1, i + R); j++) {
      if (!known[j]) continue
      const w = Math.exp(-((j - i) ** 2) / (2 * sigma * sigma))
      s += w * v[j]; ws += w
    }
    out[i] = s / ws
  }
  return out
}

/** Что камере нужно знать на каждом кадре: деталь без камеры, рамка видео без камеры, масштаб. */
export interface CameraFrames {
  f0: number
  /** Деталь трека в кадре без камеры (пиксели проекта); known — трек на кадре посчитан */
  qx: Float64Array; qy: Float64Array; known: Uint8Array
  /** Рамка видео без камеры */
  L: Float64Array; R: Float64Array; T: Float64Array; B: Float64Array
}

export function cameraFrames(nul: NullClip, cam: NullCamera, clips: Clip[], project: Project, assets: Record<string, Asset>): CameraFrames | null {
  const video = clips.find((c): c is VideoClip => c.id === cam.videoId && c.kind === 'video')
  const asset = video && assets[video.assetId]
  if (!video || !asset || asset.kind !== 'video') return null
  const fps = project.fps || 30
  const n = Math.max(1, Math.round(nul.duration * fps))
  const track = cam.trackId ? clips.find((c): c is NullClip => c.id === cam.trackId && c.kind === 'null' && !!c.tracker && c.tracker.clipId === video.id) : undefined
  const status = track?.tracker ? trackStatus(track.tracker, asset.frameTimes) : null
  const size = baseSize(asset, project)
  const below = video.link ? clips.find((c) => c.id === video.link) : undefined
  const stab = below?.kind === 'null' && below.stab?.videoId === video.id && below.link === nul.id ? below : undefined
  const out: CameraFrames = { f0: nul.animIn, qx: new Float64Array(n), qy: new Float64Array(n), known: new Uint8Array(n), L: new Float64Array(n), R: new Float64Array(n), T: new Float64Array(n), B: new Float64Array(n) }
  for (let k = 0; k < n; k++) {
    const t = nul.start + k / fps + 1e-6
    const own = localMat4(evalTransform(video, t, fps, project, undefined, clips))
    // Стабилизация под камерой: камера ведёт уже стабилизированный кадр
    const m = stab ? mulMat4(localMat4(evalTransform(stab, t, fps, project, undefined, clips)), own) : own
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => applyMat4(m, sx * size.w / 2, sy * size.h / 2, 0))
    out.L[k] = Math.min(...corners.map((p) => p[0])); out.R[k] = Math.max(...corners.map((p) => p[0]))
    out.T[k] = Math.min(...corners.map((p) => p[1])); out.B[k] = Math.max(...corners.map((p) => p[1]))
    let o: Vec3 = [0, 0, 0]
    if (track && status) {
      const i = fileFrame(asset.frameTimes, video.srcIn + (t - video.start))
      const inside = t >= video.start && t < video.start + video.duration
      if (inside && i >= 0 && status[i] === 'good') {
        o = vecAt(track, 'position', t, fps)
        out.known[k] = 1
      }
    } else out.known[k] = 1
    const q = applyMat4(m, o[0], o[1], 0)
    out.qx[k] = q[0]; out.qy[k] = q[1]
  }
  return out
}

/** Масштаб камеры на кадре: «Приблизить», а с «Без пустых краёв» — от масштаба, при котором видео заполняет кадр. */
const zoomAt = (cam: NullCamera, d: CameraFrames, k: number, W: number, H: number) =>
  cam.zoom * (cam.cover ? Math.max(1, W / Math.max(1e-6, d.R[k] - d.L[k]), H / Math.max(1e-6, d.B[k] - d.T[k])) : 1)

/** Путь камеры по одной оси: положение Null на каждом кадре. */
function axisPath(cam: NullCamera, d: CameraFrames, zoom: Float64Array, axis: 0 | 1, size: number, fps: number, follow: boolean) {
  const n = zoom.length
  const h = cam.hold[axis] * size
  const q = axis ? d.qy : d.qx, lo0 = axis ? d.T : d.L, hi0 = axis ? d.B : d.R
  const target = new Float64Array(n), weight = new Float64Array(n), lo = new Float64Array(n), hi = new Float64Array(n)
  // Без слежения по оси (только по горизонтали) середина видео — в «Где держать»
  const known = follow ? d.known : new Uint8Array(n).fill(1)
  const src = follow ? q : Float64Array.from({ length: n }, (_, k) => (lo0[k] + hi0[k]) / 2)
  const frames = follow ? reactionFrames(cam.smooth, fps) : 0
  const soft = frames > 0 ? soften(src, known, 1.5) : src
  for (let k = 0; k < n; k++) {
    const z = zoom[k]
    target[k] = h - z * src[k]
    weight[k] = known[k] ? 1 : 0
    lo[k] = -Infinity; hi[k] = Infinity
    if (frames > 0 && known[k]) {
      // Объект не уходит из зоны вокруг точки: предел по слегка сглаженному пути, иначе он повторил бы дрожь маски
      const c = h - z * soft[k], band = ZONE * size
      lo[k] = c - band; hi[k] = c + band
    }
    if (cam.cover) {
      // Край видео не заходит внутрь кадра: c + z·lo0 ≤ 0 и c + z·hi0 ≥ size. Край важнее зоны
      const a = size - z * hi0[k], b = -z * lo0[k]
      if (a <= b) {
        lo[k] = Math.max(lo[k], a); hi[k] = Math.min(hi[k], b)
        if (lo[k] > hi[k]) { const v = lo[k] > b ? b : a; lo[k] = v; hi[k] = v }
      } else { lo[k] = hi[k] = (a + b) / 2 }
    }
  }
  return cameraPath({ target, weight, lo, hi, frames })
}

/** Положение и масштаб камеры на каждом кадре её шкалы. */
export function cameraSolve(nul: NullClip, cam: NullCamera, clips: Clip[], project: Project, assets: Record<string, Asset>) {
  const d = cameraFrames(nul, cam, clips, project, assets)
  if (!d) return null
  const fps = project.fps || 30
  const n = d.qx.length
  const zoom = Float64Array.from({ length: n }, (_, k) => zoomAt(cam, d, k, project.width, project.height))
  const x = axisPath(cam, d, zoom, 0, project.width, fps, true)
  const y = axisPath(cam, d, zoom, 1, project.height, fps, !cam.horizontal)
  return { f0: d.f0, x, y, zoom, frames: d }
}

/** Ключи Null «Камера» на каждом кадре. Видео или трека нет — тот же Null. */
export function withCameraKeys(nul: NullClip, clips: Clip[], project: Project, assets: Record<string, Asset>): NullClip {
  const cam = nul.camera
  const solved = cam && cameraSolve(nul, cam, clips, project, assets)
  if (!solved) return nul
  const pos: Key<Vec3>[] = [], scale: Key<Vec3>[] = []
  const flat = solved.zoom.every((z) => Math.abs(z - solved.zoom[0]) < 1e-9)
  for (let k = 0; k < solved.x.length; k++) {
    pos.push({ id: newKeyId(), f: solved.f0 + k, v: [solved.x[k], solved.y[k], 0], ease: LINEAR })
    if (!flat) scale.push({ id: newKeyId(), f: solved.f0 + k, v: [solved.zoom[k], solved.zoom[k], 1], ease: LINEAR })
  }
  const z = solved.zoom[0]
  return {
    ...nul,
    props: {
      ...nul.props,
      position: { ...nul.props.position, v: pos[0]?.v ?? [0, 0, 0], keys: pos },
      scale: { ...nul.props.scale, v: [z, z, 1], keys: scale },
      rotation: { ...nul.props.rotation, v: [0, 0, 0], keys: [] },
      anchor: { ...nul.props.anchor, v: [0, 0, 0], keys: [] },
    },
  }
}

/** Пересобрать ключи камер (после треков: камера стоит на их ключах). only — только камеры этих треков или видео. */
export function retimeCameras(clips: Clip[], project: Project, assets: Record<string, Asset>, only?: Set<string>): Clip[] {
  let out = clips
  for (const c of clips) {
    if (c.kind !== 'null' || !c.camera) continue
    if (only && !only.has(c.id) && !only.has(c.camera.videoId) && !(c.camera.trackId && only.has(c.camera.trackId))) continue
    const next = withCameraKeys(c, out, project, assets)
    if (next !== c) out = out.map((x) => x.id === c.id ? next : x)
  }
  return out
}

/** Треки, затем камеры над ними: после смены частоты или размера кадра. */
export const retimeTracking = (clips: Clip[], project: Project, assets: Record<string, Asset>) => retimeCameras(retimeTracks(clips, project, assets), project, assets)
