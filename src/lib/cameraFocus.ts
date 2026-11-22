/// Фокус камеры: общая резкость для всего, что в 3D (карточки каруселей, слои и папки с «3D», сдвинутые по Z или повёрнутые).
/// Расстояние фокуса в момент t — чистая функция: цель → мировая Z её центра (у карусели — главной карточки).
/// Перевод — смесь глубин двух целей, каждая считается в своём кадре: перевод на движущийся объект не промахивается.
/// Размытие — тонкая линза: на экране σ = A·|D − Dф| / D (D — расстояние от камеры). В единицах слоя D сокращается,
/// и σ линейна по Z — та же формула, что у блока «Глубина» (`DepthField`), поэтому рендер общий.
import { useEditor } from '../store/editor'
import { evalEase, EASY_EASE, LINEAR } from './ease'
import { cameraZoom } from './props'
import { framePose, rayAt, rayPlane, toScreen, type CamPose } from './space'
import { applyMat4, worldMat4, type Mat4 } from './transform'
import { carouselPlaces } from './carousel/place'
import { newId, type ClipBox } from './project'
import { spatialHit } from './stageHit'
import type { DepthField } from './depth'
import type { CameraFocus, Clip, Ease, FocusAim, FocusPull, Project, Vec3 } from './types'

type Size = { width: number; height: number }

/** Готовые виды: числа силы. Цель и переводы не трогают. */
export const FOCUS_LOOKS: { id: string; name: string; title: string; v: Pick<CameraFocus, 'blur' | 'zone' | 'balance' | 'bokeh'> }[] = [
  { id: 'soft', name: 'Мягко', title: 'Лёгкое размытие, широкая резкая зона', v: { blur: 0.28, zone: 0.14, balance: 0, bokeh: 0.15 } },
  { id: 'cinema', name: 'Кино', title: 'Как объектив с открытой диафрагмой: главное резко, остальное мягко уходит', v: { blur: 0.45, zone: 0.08, balance: 0, bokeh: 0.35 } },
  { id: 'macro', name: 'Макро', title: 'Сильное размытие и узкая зона: сцена как миниатюра', v: { blur: 0.9, zone: 0.02, balance: 0.2, bokeh: 0.5 } },
]

/** Перевод по умолчанию: 0,6 с, мягко. */
export const PULL_DUR = 0.6

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

/** Мировая точка цели: центр слоя, у карусели — центр главной карточки, у папки — середина её слоёв. */
export function aimPoint(clips: Clip[], id: string, t: number, fps: number, size: Size): Vec3 | null {
  const c = clips.find(c => c.id === id)
  if (!c) return null
  if (c.kind === 'group') {
    const world = worldMat4(clips, c, t, fps, size)
    if (c.carousel) {
      const pl = carouselPlaces(clips, c, t, fps, size)
      if (!pl?.cards.length) return applyMat4(world, 0, 0, 0)
      // Главная — ближайшая к главному месту из видимых, как у блока «Глубина»
      const shown = pl.cards.filter(k => k.opacity > 0.01), pool = shown.length ? shown : pl.cards
      const main = pool.reduce((m, k) => Math.abs(k.d) < Math.abs(m.d) ? k : m, pool[0])
      return applyMat4(world, main.p[0], main.p[1], main.p[2])
    }
    const kids = clips.filter(k => k.parent === c.id).map(k => aimPoint(clips, k.id, t, fps, size)).filter((p): p is Vec3 => !!p)
    if (!kids.length) return applyMat4(world, 0, 0, 0)
    return [0, 1, 2].map(i => kids.reduce((s, p) => s + p[i], 0) / kids.length) as Vec3
  }
  return applyMat4(worldMat4(clips, c, t, fps, size), 0, 0, 0)
}

/** Мировая Z и точка одной цели: слой пропал — остаётся своё расстояние. */
function aimZ(clips: Clip[], a: FocusAim, t: number, fps: number, size: Size): { z: number; point: Vec3 | null } {
  const p = a.target ? aimPoint(clips, a.target, t, fps, size) : null
  return p ? { z: p[2], point: p } : { z: a.distance, point: null }
}

/** Сколько переводов уже начались к моменту t: действует цель последнего из них (или начальная). */
export const pullsBefore = (f: CameraFocus, t: number) => f.pulls.filter(p => p.t <= t + 1e-9).length

/** Цель, действующая в момент t: её правит панель и прицел. */
export const aimAt = (f: CameraFocus, t: number): FocusAim => f.pulls[pullsBefore(f, t) - 1] ?? f

export interface FocusNow {
  /** Мировая Z фокуса */
  z: number
  /** Точка цели на холсте, если фокус на объекте и перевода сейчас нет */
  point: Vec3 | null
  /** Идёт перевод: его доля 0..1 */
  pull: number | null
}

/** Фокус в момент t. Перевод начинается с того, где фокус был бы без него, — в том числе посреди прежнего перевода. */
export function focusAt(project: Project, clips: Clip[], t: number): FocusNow {
  const f = project.focus, fps = project.fps || 30
  const upTo = (n: number): FocusNow => {
    if (n === 0) { const a = aimZ(clips, f, t, fps, project); return { z: a.z, point: a.point, pull: null } }
    const p = f.pulls[n - 1], to = aimZ(clips, p, t, fps, project)
    if (t >= p.t + p.dur) return { z: to.z, point: to.point, pull: null }
    const k = evalEase(p.ease, clamp01((t - p.t) / Math.max(1e-6, p.dur)))
    const from = upTo(n - 1)
    return { z: from.z + (to.z - from.z) * k, point: null, pull: clamp01((t - p.t) / Math.max(1e-6, p.dur)) }
  }
  return upTo(pullsBefore(f, t))
}

/** Оптика кадра: всё, что нужно рендеру. null — фокус камеры выключен. */
export interface CameraOptics {
  focus: number
  /** σ бесконечно далёкого, пиксели проекта */
  A: number
  /** Глубина резкой зоны, мировые единицы */
  R: number
  nearMul: number
  farMul: number
  bokeh: number
  /** Расстояние камеры до плоскости кадра */
  zoom: number
  /** Подсветка резкого (только превью) */
  peak: boolean
  /** Предел σ на экране, пиксели проекта: вплотную к камере размытие не растёт без конца */
  cap: number
}

export function cameraOptics(project: Project, clips: Clip[], t: number, peak = false): CameraOptics | null {
  const f = project.focus
  if (!f?.on) return null
  const zoom = cameraZoom(project), short = Math.min(project.width, project.height)
  // Сила на краях: «Ближе сильнее» в обе стороны в 3 раза
  const b = 3 ** f.balance
  // Квадрат: внизу ползунка тонкая подстройка, вверху — миниатюра. 100% — σ бесконечности в 30% короткой стороны кадра
  return { focus: focusAt(project, clips, t).z, A: f.blur * f.blur * 0.3 * short, R: f.zone * zoom, nearMul: Math.sqrt(b), farMul: 1 / Math.sqrt(b), bokeh: f.bokeh, zoom, peak, cap: 0.05 * short }
}

/** Слой в фокусе камеры, если он в 3D: карточка карусели, «3D» у него или у папки над ним, или его плоскость не плоскость кадра. */
export function inCameraFocus(clip: Clip, chain: Clip[], m4: Mat4, card: boolean): boolean {
  if (clip.kind === 'adjust' || clip.kind === 'mask' || clip.kind === 'light' || clip.kind === 'null' || clip.kind === 'audio') return false
  if (card || clip.tool3d || chain.some(c => c.tool3d || c.kind === 'group' && !!c.carousel)) return true
  return Math.abs(m4[2]) > 1e-6 || Math.abs(m4[6]) > 1e-6 || Math.abs(m4[14]) > 1e-3
}

/**
 * Поле глубины для слоя с матрицей m4: σ в единицах слоя. На экране σ = A·max(|D−Dф| − R/2, 0)/D, а единица слоя видна
 * размером s·zoom/D пикселей — D сокращается. Предел размытия — в пикселях экрана на глубине zc (у карусели — её середины).
 */
export function cameraField(o: CameraOptics, m4: Mat4, zc: number): DepthField {
  const s = Math.sqrt(Math.hypot(m4[0], m4[1], m4[2]) * Math.hypot(m4[4], m4[5], m4[6])) || 1
  const unit = s * o.zoom
  return {
    near: o.focus - 1, far: o.focus + 1, focus: o.focus, range: o.R, amount: o.A * 1000 / unit,
    nearMul: o.nearMul, farMul: o.farMul, maxBlur: Math.max(1, o.cap * Math.max(1, zc + o.zoom) / unit),
    chroma: 0, stretch: 0, dim: 0, dark: 0, fog: 0, fogColor: [0, 0, 0, 0], bright: 0, bokeh: o.bokeh, peak: o.peak,
  }
}

/** Слой или карусель под точкой холста (пиксели проекта). Карточка карусели — сама карусель: фокус идёт за главной. */
export function aimUnder(boxes: ClipBox[], clips: Clip[], pose: CamPose, size: Size, x: number, y: number): string | null {
  let best: { id: string; depth: number } | null = null
  for (const b of boxes) {
    if (b.group) continue
    const c = clips.find(k => k.id === b.id)
    if (!c || c.kind === 'mask' || c.kind === 'adjust' || c.hidden) continue
    const depth = spatialHit(b, pose, size, x, y, 0)
    if (depth === null || best && depth >= best.depth) continue
    const car = b.path.find(id => { const g = clips.find(k => k.id === id); return g?.kind === 'group' && !!g.carousel })
    best = { id: car ?? b.id, depth }
  }
  return best?.id ?? null
}

/** Мировая Z под точкой холста: плоскость ближайшего слоя под ней; мимо всех — null. */
export function depthUnderPoint(boxes: ClipBox[], pose: CamPose, size: Size, x: number, y: number): number | null {
  let best: { z: number; depth: number } | null = null
  for (const b of boxes) {
    if (b.group) continue
    const depth = spatialHit(b, pose, size, x, y, 0)
    if (depth === null || best && depth >= best.depth) continue
    const m = b.m4, ray = rayAt(pose, x, y, size)
    const n: Vec3 = [m[1] * m[6] - m[2] * m[5], m[2] * m[4] - m[0] * m[6], m[0] * m[5] - m[1] * m[4]]
    const hit = rayPlane(ray, applyMat4(m, 0, 0, 0), n)
    if (hit) best = { z: hit[2], depth }
  }
  return best?.z ?? null
}

/** Где стоит прицел: на точке цели или на своём месте кадра; во время перевода — едет от прежней цели к новой. Пиксели проекта. */
export function sightAt(project: Project, clips: Clip[], t: number, pose: CamPose = framePose(project)): { x: number; y: number } {
  const f = project.focus, fps = project.fps || 30, n = pullsBefore(f, t)
  const at = (a: FocusAim) => {
    const p = a.target ? aimPoint(clips, a.target, t, fps, project) : null, q = p && toScreen(pose, p, project)
    return q && q.depth > 1 ? { x: q.x, y: q.y } : { x: a.at[0] * project.width, y: a.at[1] * project.height }
  }
  const p = f.pulls[n - 1]
  if (!p || t >= p.t + p.dur) return at(p ?? f)
  const k = evalEase(p.ease, clamp01((t - p.t) / Math.max(1e-6, p.dur))), a = at(f.pulls[n - 2] ?? f), b = at(p)
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }
}

// ---------------- действия ----------------

const st = () => useEditor.getState()
const setFocus = (f: CameraFocus) => st().setProject({ focus: f })

/** Включить: цель — выделенное, если оно в 3D, иначе самое крупное 3D на кадре. Сила — «Кино», если её не трогали. */
export function enableFocus(on: boolean, boxes: ClipBox[]) {
  const s = st(), f = s.project.focus
  if (!on) return setFocus({ ...f, on: false })
  const target = f.target && s.clips.some(c => c.id === f.target) ? f.target : mainObject(s.clips, s.selection, boxes)
  const distance = target ? f.distance : 0
  setFocus({ ...f, on: true, target, distance })
}

/** Главный объект сцены: выделенный (карточка — её карусель), иначе самый крупный на экране из тех, что в 3D. */
export function mainObject(clips: Clip[], selection: string[], boxes: ClipBox[]): string | null {
  const carOf = (id: string) => {
    let c = clips.find(k => k.id === id)
    for (let p = c; p; p = p.parent ? clips.find(k => k.id === p!.parent) : undefined) if (p.kind === 'group' && p.carousel) c = p
    return c
  }
  const in3d = (b: ClipBox) => {
    const c = clips.find(k => k.id === b.id), chain = b.path.map(id => clips.find(k => k.id === id)).filter((k): k is Clip => !!k)
    return !!c && inCameraFocus(c, chain, b.m4, chain.some(k => k.kind === 'group' && !!k.carousel))
  }
  const own = selection.length === 1 ? carOf(selection[0]) : undefined
  if (own && boxes.some(b => (b.id === own.id || b.path.includes(own.id)) && !b.group && in3d(b))) return own.id
  const area = new Map<string, number>()
  for (const b of boxes) {
    if (b.group || !in3d(b)) continue
    const q = b.outline ?? b.quad
    let a = 0
    for (let i = 0; i < q.length; i++) { const p = q[i], n = q[(i + 1) % q.length]; a += p[0] * n[1] - n[0] * p[1] }
    const id = carOf(b.id)?.id ?? b.id
    area.set(id, (area.get(id) ?? 0) + Math.abs(a) / 2)
  }
  return [...area].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
}

/** Правка цели, действующей в момент t: начальной или последнего начавшегося перевода. */
export function setAim(t: number, patch: Partial<FocusAim>) {
  const f = st().project.focus, n = pullsBefore(f, t)
  if (!n) return setFocus({ ...f, ...patch })
  setFocus({ ...f, pulls: f.pulls.map((p, i) => i === n - 1 ? { ...p, ...patch } : p) })
}

/** Перевести фокус сюда: с момента t за dur секунд на новую цель. Перевод на том же кадре заменяется. Один шаг отмены. */
export function addPull(t: number, aim: FocusAim, dur = PULL_DUR, ease: Ease = EASY_EASE): string {
  const f = st().project.focus, fps = st().project.fps || 30
  const same = f.pulls.find(p => Math.abs(p.t - t) < 0.5 / fps)
  const pull: FocusPull = { id: same?.id ?? newId('pull'), t, dur, ease, target: aim.target, distance: aim.distance, at: aim.at }
  setFocus({ ...f, on: true, pulls: [...f.pulls.filter(p => p !== same), pull].sort((a, b) => a.t - b.t) })
  return pull.id
}

export function patchPull(id: string, patch: Partial<Omit<FocusPull, 'id'>>) {
  const f = st().project.focus
  setFocus({ ...f, pulls: f.pulls.map(p => p.id === id ? { ...p, ...patch } : p).sort((a, b) => a.t - b.t) })
}

export function removePull(id: string) {
  const f = st().project.focus
  setFocus({ ...f, pulls: f.pulls.filter(p => p.id !== id) })
}

export function applyFocusLook(id: string) {
  const look = FOCUS_LOOKS.find(l => l.id === id)
  if (look) setFocus({ ...st().project.focus, on: true, ...look.v })
}

export const PULL_EASES: { name: string; ease: Ease }[] = [
  { name: 'Мягко', ease: EASY_EASE }, { name: 'Ровно', ease: LINEAR }, { name: 'Резко', ease: { kind: 'fn', fn: 'outExpo' } },
]
