/// Навигация по сцене в свободном виде: двигается только вид редактора — ключи не ставятся, в историю и экспорт это не попадает.
import { useEditor } from '../store/editor'
import { vecAt } from './anim'
import { newLightClip, projectDuration } from './project'
import { fitOrbit, framePose, orbitFromPose, v3, viewPose, type SpaceViewMode } from './space'
import { renderTime } from './timecode'
import { applyMat4, parentMat4 } from './transform'
import type { LightType, Vec3 } from './types'

const st = () => useEditor.getState()
const fps = () => st().project.fps || 30
const now = () => renderTime(st().time, fps())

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
  const pose = framePose(s.project)
  const c = v3.add(pose.eye, pose.forward, pose.zoom)
  const corner = (x: number, y: number) => v3.add(v3.add(c, pose.right, (x * s.project.width) / 2), pose.down, (y * s.project.height) / 2)
  const out: Vec3[] = [pose.eye, corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)]
  for (const c of s.clips) {
    if (!c.props.position) continue
    const p = vecAt(c, 'position', t, f)
    out.push(applyMat4(parentMat4(s.clips, c, t, f, s.project), p[0], p[1], p[2]))
  }
  return out
}

/** Свободный вид оттуда, откуда смотрим сейчас: ничего не прыгает. */
function orbitHere() {
  const s = st()
  const from = viewPose(s.space, framePose(s.project))
  useEditor.setState({ space: { ...s.space, mode: 'free', orbit: orbitFromPose(from, from.zoom), orbitSet: true } })
}

export function setSpaceView(mode: SpaceViewMode) {
  const s = st()
  if (mode === s.space.mode) return
  if (mode === 'frame') return void useEditor.setState({ space: { ...s.space, mode } })
  // Кнопка: к прошлому свободному виду, а первый раз — общий план: кадр и камера сразу на виду
  const orbit = s.space.orbitSet ? s.space.orbit : fitOrbit(scenePoints(), OVERVIEW.yaw, OVERVIEW.pitch, fitSize())
  useEditor.setState({ space: { ...s.space, mode, orbit, orbitSet: true } })
}

// ---------------- жесты ----------------

export function navOrbit(dx: number, dy: number) {
  const s = st()
  const o = s.space.orbit
  const limit = Math.PI / 2 - 0.01
  useEditor.setState({ space: { ...s.space, orbit: { ...o, yaw: o.yaw + dx * 0.006, pitch: Math.max(-limit, Math.min(limit, o.pitch + dy * 0.006)) } } })
}

/** Сдвиг вида: dx, dy — пиксели проекта. */
export function navPan(dx: number, dy: number) {
  const s = st()
  const v = s.space
  const pose = viewPose(v, framePose(s.project))
  const k = v.orbit.dist / v.orbit.zoom
  const target = v3.add(v3.add(v.orbit.target, pose.right, -dx * k), pose.down, -dy * k)
  useEditor.setState({ space: { ...v, orbit: { ...v.orbit, target } } })
}

/** Приближение: f > 1 — ближе. */
export function navZoom(f: number) {
  const v = st().space
  useEditor.setState({ space: { ...v, orbit: { ...v.orbit, dist: Math.max(1, v.orbit.dist / f) } } })
}

/** D: показать выделенное; ничего не выделено — всю сцену. */
export function fitSelected() {
  const s = st()
  const f = fps()
  const t = now()
  const pts: Vec3[] = []
  for (const id of s.selection) {
    const c = s.clips.find((x) => x.id === id)
    if (!c?.props.position) continue
    const p = vecAt(c, 'position', t, f)
    pts.push(applyMat4(parentMat4(s.clips, c, t, f, s.project), p[0], p[1], p[2]))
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

// ---------------- свет ----------------

/** Новый свет: на всю длину ролика, от плейхеда. */
export function addLight(type: LightType) {
  const s = st()
  const start = Math.floor(s.time * fps() + 1e-3) / fps()
  const c = newLightClip(s.project, start, type, { duration: Math.max(1, projectDuration(s.clips) - start) || 5 })
  s.addClip(c)
  return c.id
}
