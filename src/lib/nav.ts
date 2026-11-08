/// Навигация по сцене: двигается только вид редактора — ключи не ставятся, в историю и экспорт это не попадает.
/// Исключение — «Вести камеру»: тогда навигация в виде «Камера» двигает камеру как обычное изменение значения.
import { useEditor } from '../store/editor'
import { vecAt } from './anim'
import { writeProp } from './keys'
import { newCameraClip, newLightClip, projectDuration } from './project'
import { cameraPose, fitOrbit, orbitFromPose, poseOfCamera, v3, viewPose, type CamPose, type SpaceViewMode } from './space'
import { renderTime } from './timecode'
import { applyMat4, invMat4, parentMat4 } from './transform'
import type { CameraClip, Clip, LightType, Vec3 } from './types'

const st = () => useEditor.getState()
const fps = () => st().project.fps || 30
const now = () => renderTime(st().time, fps())

/** Камера ролика. Пока её не трогали, слоя нет: кадр снимает камера по умолчанию. */
export const activeCamera = (): CameraClip | null => st().clips.find((c): c is CameraClip => c.kind === 'camera') ?? null

/** Откуда снят кадр. */
export function framePose(): CamPose {
  const s = st()
  return poseOfCamera(s.clips, activeCamera(), now(), fps(), s.project)
}

/** Текущий вид редактора. */
export const currentPose = () => viewPose(st().space, framePose())

/** Общий план свободного вида: чуть слева и сверху. Видно и кадр, и откуда он снят. */
const OVERVIEW = { yaw: 0.6, pitch: 0.3 }

/** Размер окна свободного вида, пиксели проекта: его задаёт холст. */
let viewport: { width: number; height: number } | null = null
export const setViewport = (v: { width: number; height: number }) => {
  viewport = v
}
const fitSize = () => viewport ?? st().project

/** Точки сцены: углы кадра, камера, пивоты слоёв и свет. Чтобы общий план показывал сразу всё. */
function scenePoints(): Vec3[] {
  const s = st()
  const f = fps()
  const t = now()
  const pose = framePose()
  const c = v3.add(pose.eye, pose.forward, pose.zoom)
  const corner = (x: number, y: number) => v3.add(v3.add(c, pose.right, (x * s.project.width) / 2), pose.down, (y * s.project.height) / 2)
  const out: Vec3[] = [pose.eye, corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)]
  for (const c of s.clips) {
    if (!c.is3D || !c.props.position) continue
    const p = vecAt(c, 'position', t, f)
    out.push(applyMat4(parentMat4(s.clips, c, t, f), p[0], p[1], p[2]))
  }
  return out
}

/** Свободный вид оттуда, откуда смотрим сейчас: жест продолжает картинку, ничего не прыгает. */
function orbitHere() {
  const s = st()
  const from = currentPose()
  useEditor.setState({ space: { ...s.space, mode: 'free', orbit: orbitFromPose(from, focusDistance(from)), orbitSet: true } })
}

export function setSpaceView(mode: SpaceViewMode) {
  const s = st()
  if (mode === s.space.mode) return
  if (mode === 'frame') return void useEditor.setState({ space: { ...s.space, mode } })
  // Кнопка: к прошлому свободному виду, а первый раз — общий план: кадр и камера сразу на виду
  const orbit = s.space.orbitSet ? s.space.orbit : fitOrbit(scenePoints(), OVERVIEW.yaw, OVERVIEW.pitch, fitSize())
  useEditor.setState({ space: { ...s.space, mode, orbit, orbitSet: true } })
}

/** Куда смотрит вид: на цель камеры или на расстояние кадра. */
function focusDistance(from: CamPose) {
  const cam = activeCamera()
  if (cam?.useTarget) {
    const s = st()
    const tg = vecAt(cam, 'target', now(), fps())
    const w = applyMat4(parentMat4(s.clips, cam, now(), fps()), tg[0], tg[1], tg[2])
    return Math.max(1, v3.len(v3.sub(w, from.eye)))
  }
  return from.zoom
}

// ---------------- жесты ----------------

/** Камеру ведёт навигация: вид «Камера» и включена кнопка. */
const driving = () => st().space.mode === 'frame' && st().driveCamera

/** Начали вращать в виде «Камера» — вид сам становится свободным. */
export function navOrbit(dx: number, dy: number) {
  if (driving()) return driveOrbit(dx, dy)
  if (st().space.mode !== 'free') orbitHere()
  const s = st()
  const o = s.space.orbit
  const limit = Math.PI / 2 - 0.01
  useEditor.setState({ space: { ...s.space, orbit: { ...o, yaw: o.yaw + dx * 0.006, pitch: Math.max(-limit, Math.min(limit, o.pitch + dy * 0.006)) } } })
}

/** Сдвиг вида: dx, dy — пиксели проекта. */
export function navPan(dx: number, dy: number) {
  if (driving()) return drivePan(dx, dy)
  if (st().space.mode !== 'free') orbitHere()
  const v = st().space
  const pose = viewPose(v, framePose())
  const k = v.orbit.dist / v.orbit.zoom
  const target = v3.add(v3.add(v.orbit.target, pose.right, -dx * k), pose.down, -dy * k)
  useEditor.setState({ space: { ...v, orbit: { ...v.orbit, target } } })
}

/** Приближение: f > 1 — ближе. */
export function navZoom(f: number) {
  if (driving()) return driveZoom(f)
  if (st().space.mode !== 'free') orbitHere()
  const v = st().space
  useEditor.setState({ space: { ...v, orbit: { ...v.orbit, dist: Math.max(1, v.orbit.dist / f) } } })
}

/** F: показать выделенное; ничего не выделено — всю сцену. */
export function fitSelected() {
  const s = st()
  const f = fps()
  const t = now()
  const pts: Vec3[] = []
  for (const id of s.selection) {
    const c = s.clips.find((x) => x.id === id)
    if (!c?.props.position) continue
    const p = vecAt(c, 'position', t, f)
    pts.push(applyMat4(parentMat4(s.clips, c, t, f), p[0], p[1], p[2]))
  }
  if (!pts.length) {
    const free = s.space.mode === 'free'
    const orbit = fitOrbit(scenePoints(), free ? s.space.orbit.yaw : OVERVIEW.yaw, free ? s.space.orbit.pitch : OVERVIEW.pitch, fitSize())
    return void useEditor.setState({ space: { ...s.space, mode: 'free', orbit, orbitSet: true } })
  }
  if (s.space.mode !== 'free') orbitHere()
  const v = st().space
  const center = pts.reduce<Vec3>((a, b) => [a[0] + b[0] / pts.length, a[1] + b[1] / pts.length, a[2] + b[2] / pts.length], [0, 0, 0])
  const m = Math.max(s.project.width, s.project.height)
  useEditor.setState({ space: { ...v, orbit: { ...v.orbit, target: center, dist: Math.max(m * 0.9, v.orbit.zoom * 0.6) } } })
}

// ---------------- камера и свет ----------------

/** Кнопка «Вести камеру»: если камеры ещё нет, создаёт её. */
export function toggleDriveCamera() {
  const s = st()
  if (s.driveCamera) return void useEditor.setState({ driveCamera: false })
  if (!activeCamera()) addCamera()
  useEditor.setState({ driveCamera: true, space: { ...st().space, mode: 'frame' } })
}

/** Камера одна: есть — выделить её, нет — создать с параметрами камеры по умолчанию, поэтому кадр не прыгает. */
export function addCamera() {
  const s = st()
  const have = activeCamera()
  if (have) {
    s.select(have.id)
    return have.id
  }
  const c = newCameraClip(s.project, 0, { duration: projectDuration(s.clips) || 5 })
  s.addClip(c)
  return c.id
}

/** Новый свет: на всю длину ролика, от плейхеда. */
export function addLight(type: LightType) {
  const s = st()
  const start = Math.floor(s.time * fps() + 1e-3) / fps()
  const c = newLightClip(s.project, start, type, { duration: Math.max(1, projectDuration(s.clips) - start) || 5 })
  s.addClip(c)
  return c.id
}

// ---------------- «Вести камеру» ----------------

/** В координаты родителя камеры. */
function toCamParent(c: Clip, w: Vec3): Vec3 {
  const s = st()
  const inv = invMat4(parentMat4(s.clips, c, now(), fps()))
  return inv ? applyMat4(inv, w[0], w[1], w[2]) : w
}

function driveMove(c: CameraClip, delta: Vec3) {
  const s = st()
  const t = now()
  const f = fps()
  const pm = parentMat4(s.clips, c, t, f)
  const shift = (path: string) => {
    const v = vecAt(c, path, t, f)
    const w = v3.add(applyMat4(pm, v[0], v[1], v[2]), delta)
    writeProp(c.id, path, toCamParent(c, w))
  }
  shift('position')
  if (c.useTarget) shift('target')
}

function drivePan(dx: number, dy: number) {
  const c = activeCamera()
  if (!c) return
  const s = st()
  const pose = cameraPose(s.clips, c, now(), fps(), s.project)
  const k = focusDistance(pose) / pose.zoom
  driveMove(c, v3.add(v3.add([0, 0, 0], pose.right, -dx * k), pose.down, -dy * k))
}

function driveZoom(f: number) {
  const c = activeCamera()
  if (!c) return
  const s = st()
  const pose = cameraPose(s.clips, c, now(), fps(), s.project)
  const dist = focusDistance(pose)
  const next = Math.max(1, dist / f)
  const eye = v3.add(pose.eye, pose.forward, dist - next)
  writeProp(c.id, 'position', toCamParent(c, eye))
}

function driveOrbit(dx: number, dy: number) {
  const c = activeCamera()
  if (!c) return
  const s = st()
  const t = now()
  const f = fps()
  const pose = cameraPose(s.clips, c, t, f, s.project)
  if (c.useTarget) {
    // Камера идёт по сфере вокруг цели, цель на месте
    const dist = focusDistance(pose)
    const target = v3.add(pose.eye, pose.forward, dist)
    const pitch0 = Math.asin(Math.max(-1, Math.min(1, pose.forward[1])))
    const yaw = Math.atan2(pose.forward[0], pose.forward[2]) + dx * 0.006
    const limit = Math.PI / 2 - 0.01
    const pitch = Math.max(-limit, Math.min(limit, pitch0 + dy * 0.006))
    const fw: Vec3 = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)]
    writeProp(c.id, 'position', toCamParent(c, v3.add(target, fw, -dist)))
    return
  }
  // Без цели — поворот на месте
  const r = vecAt(c, 'rotation', t, f)
  writeProp(c.id, 'rotation', [r[0] - dy * 0.3, r[1] + dx * 0.3, r[2]])
}
