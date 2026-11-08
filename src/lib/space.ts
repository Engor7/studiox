/// Пространство: камера и виды, чистые функции. Камера задаётся осями в мире: вправо, вниз, вперёд (Y вниз, Z вглубь)
/// и расстоянием до плоскости кадра в пикселях проекта: при камере по умолчанию слой в Z = 0 виден пиксель в пиксель.
import { numAt, vecAt } from './anim'
import { cameraZoom } from './props'
import { applyDir, applyMat4, parentMat4, rotation3, type Mat4 } from './transform'
import type { CameraClip, Clip, Vec3 } from './types'

export interface CamPose {
  eye: Vec3
  right: Vec3
  down: Vec3
  forward: Vec3
  /** Расстояние до плоскости кадра, пиксели проекта */
  zoom: number
}

/** Камера — то, что пойдёт в экспорт; свободный — посмотреть на сцену со стороны. */
export type SpaceViewMode = 'frame' | 'free'

export interface SpaceView {
  mode: SpaceViewMode
  /** Свободный вид: вращение вокруг точки */
  orbit: { target: Vec3; dist: number; yaw: number; pitch: number; zoom: number }
  /** Свободным видом уже пользовались: кнопка возвращает к нему, а не к общему плану */
  orbitSet?: boolean
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2])
const norm = (a: Vec3): Vec3 => {
  const n = len(a) || 1
  return [a[0] / n, a[1] / n, a[2] / n]
}

export const v3 = { dot, cross, sub, add, len, norm }

/** Камера по умолчанию: смотрит вглубь, кадр в Z = 0 совпадает с холстом. */
export function defaultPose(p: { width: number; height: number }): CamPose {
  const zoom = cameraZoom(p)
  return { eye: [p.width / 2, p.height / 2, -zoom], right: [1, 0, 0], down: [0, 1, 0], forward: [0, 0, 1], zoom }
}

/** Оси камеры до её собственного поворота: с целью — на цель, без неё — как у группы. */
export function cameraBase(clips: Clip[], c: CameraClip, t: number, fps: number) {
  const pm = parentMat4(clips, c, t, fps)
  const pos = vecAt(c, 'position', t, fps)
  const eye = applyMat4(pm, pos[0], pos[1], pos[2])
  let right = norm(applyDir(pm, 1, 0, 0))
  let down = norm(applyDir(pm, 0, 1, 0))
  let forward = norm(cross(right, down))
  if (c.useTarget) {
    const tg = vecAt(c, 'target', t, fps)
    const toward = sub(applyMat4(pm, tg[0], tg[1], tg[2]), eye)
    if (len(toward) > 1e-6) {
      forward = norm(toward)
      // Вниз по оси группы; смотрим строго вдоль неё — берём другую ось
      let up = down
      if (Math.abs(dot(forward, up)) > 0.9999) up = norm(applyDir(pm, 0, 0, 1))
      right = norm(cross(up, forward))
      down = norm(cross(forward, right))
    }
  }
  return { eye, right, down, forward }
}

/** Камера-слой в момент t: положение и цель — через матрицу групп, поворот — поверх направления. */
export function cameraPose(clips: Clip[], c: CameraClip, t: number, fps: number, p: { width: number; height: number }): CamPose {
  const { eye, right, down, forward } = cameraBase(clips, c, t, fps)
  const rot = vecAt(c, 'rotation', t, fps)
  const r = rotation3(rot[0], rot[1], rot[2])
  const base = [right, down, forward]
  const mixAxis = (i: number): Vec3 => add(add([base[0][0] * r[i], base[0][1] * r[i], base[0][2] * r[i]], base[1], r[i + 1]), base[2], r[i + 2])
  return { eye, right: mixAxis(0), down: mixAxis(3), forward: mixAxis(6), zoom: cameraZoom(p, numAt(c, 'focal', t, fps, 50)) }
}

/** Камера кадра: слой камеры, а пока его нет — камера по умолчанию. */
export function poseOfCamera(clips: Clip[], cam: CameraClip | null, t: number, fps: number, p: { width: number; height: number }): CamPose {
  return cam ? cameraPose(clips, cam, t, fps, p) : defaultPose(p)
}

/** Оси свободного вида. */
function orbitAxes(yaw: number, pitch: number): { right: Vec3; down: Vec3; forward: Vec3 } {
  const forward: Vec3 = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)]
  const right = norm(cross([0, 1, 0], forward))
  const down = norm(cross(forward, right))
  return { right, down, forward }
}

/** Вид, из которого сейчас рисуется холст: через камеру или со стороны. */
export function viewPose(view: SpaceView, frame: CamPose): CamPose {
  if (view.mode === 'frame') return frame
  const { target, dist, yaw, pitch, zoom } = view.orbit
  const a = orbitAxes(yaw, pitch)
  return { ...a, eye: add(target, a.forward, -dist), zoom }
}

/** Свободный вид с этого ракурса, где видны все точки: расстояние — по самой дальней от центра на экране. */
export function fitOrbit(points: Vec3[], yaw: number, pitch: number, p: { width: number; height: number }, margin = 0.82): SpaceView['orbit'] {
  const zoom = cameraZoom(p)
  const a = orbitAxes(yaw, pitch)
  const box = [0, 1, 2].map((i) => [Math.min(...points.map((q) => q[i])), Math.max(...points.map((q) => q[i]))])
  const target: Vec3 = [(box[0][0] + box[0][1]) / 2, (box[1][0] + box[1][1]) / 2, (box[2][0] + box[2][1]) / 2]
  let dist = 1
  for (const q of points) {
    const rel = sub(q, target)
    const f = dot(rel, a.forward)
    const x = Math.abs(dot(rel, a.right))
    const y = Math.abs(dot(rel, a.down))
    dist = Math.max(dist, (x * zoom) / ((p.width / 2) * margin) - f, (y * zoom) / ((p.height / 2) * margin) - f, zoom * 0.05 - f)
  }
  return { target, dist, yaw, pitch, zoom }
}

/** Начальные параметры свободного вида: оттуда же, откуда сейчас смотрит камера. */
export function orbitFromPose(pose: CamPose, focus: number): SpaceView['orbit'] {
  const pitch = Math.asin(Math.max(-1, Math.min(1, pose.forward[1])))
  const yaw = Math.atan2(pose.forward[0], pose.forward[2])
  return { target: add(pose.eye, pose.forward, focus), dist: focus, yaw, pitch, zoom: pose.zoom }
}

/** Точка мира на экране, пиксели проекта. depth — глубина вдоль взгляда: меньше нуля — за камерой. */
export function toScreen(pose: CamPose, w: Vec3, p: { width: number; height: number }): { x: number; y: number; depth: number } {
  const rel = sub(w, pose.eye)
  const depth = dot(rel, pose.forward)
  const xc = dot(rel, pose.right)
  const yc = dot(rel, pose.down)
  const k = pose.zoom / (depth > 1e-3 ? depth : 1e-3)
  return { x: p.width / 2 + xc * k, y: p.height / 2 + yc * k, depth }
}

/** Луч через точку экрана (пиксели проекта). */
export function rayAt(pose: CamPose, sx: number, sy: number, p: { width: number; height: number }): { o: Vec3; d: Vec3 } {
  const dx = sx - p.width / 2
  const dy = sy - p.height / 2
  return { o: pose.eye, d: norm(add(add(pose.forward, pose.right, dx / pose.zoom), pose.down, dy / pose.zoom)) }
}

/** Пересечение луча с плоскостью (точка, нормаль). null — параллельны или позади. */
export function rayPlane(r: { o: Vec3; d: Vec3 }, point: Vec3, normal: Vec3): Vec3 | null {
  const den = dot(r.d, normal)
  if (Math.abs(den) < 1e-9) return null
  const t = dot(sub(point, r.o), normal) / den
  return t < 0 ? null : add(r.o, r.d, t)
}

/** Ближайшая к лучу точка на прямой (точка, направление): параметр вдоль прямой. */
export function rayLine(r: { o: Vec3; d: Vec3 }, point: Vec3, axis: Vec3): number {
  const w = sub(r.o, point)
  const a = dot(r.d, r.d)
  const b = dot(r.d, axis)
  const c = dot(axis, axis)
  const d = dot(r.d, w)
  const e = dot(axis, w)
  const den = a * c - b * b
  if (Math.abs(den) < 1e-9) return 0
  return (a * e - b * d) / den
}

/** Сколько единиц мира на экранный пиксель проекта на глубине depth: манипулятор одного размера на экране. */
export const worldPerPixel = (pose: CamPose, depth: number) => Math.max(depth, 1) / pose.zoom

/** Матрица камеры в мир (оси Three.js: X вправо, Y вверх, Z назад). */
export function cameraWorldMatrix(pose: CamPose): Mat4 {
  const { right: r, down: d, forward: f, eye: e } = pose
  return [r[0], r[1], r[2], 0, -d[0], -d[1], -d[2], 0, -f[0], -f[1], -f[2], 0, e[0], e[1], e[2], 1]
}

/** Обратная матрица камеры: мир в камеру. */
export function viewMatrix(pose: CamPose): Mat4 {
  const { right: r, down: d, forward: f, eye: e } = pose
  return [r[0], -d[0], -f[0], 0, r[1], -d[1], -f[1], 0, r[2], -d[2], -f[2], 0, -dot(r, e), dot(d, e), dot(f, e), 1]
}

/** Проекция в NDC. Размер кадра — пикселей проекта: не зависит от размера вывода. */
export function projMatrix(pose: CamPose, p: { width: number; height: number }, near: number, far: number): Mat4 {
  return [(2 * pose.zoom) / p.width, 0, 0, 0, 0, (2 * pose.zoom) / p.height, 0, 0, 0, 0, -(far + near) / (far - near), -1, 0, 0, (-2 * far * near) / (far - near), 0]
}
