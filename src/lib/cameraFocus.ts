/// Фокус камеры — слой «Фокус камеры» поверх всего: пока он идёт по времени, всё 3D (карточки каруселей, слои и папки с «3D»,
/// сдвинутые по Z или повёрнутые) размыто по глубине, как у объектива. Все числа — свойства с ключами.
/// «На что» — ключи по объектам: между ключом «А» и ключом «Б» фокус переезжает с глубины А на глубину Б с плавностью ключа,
/// обе глубины считаются в своём кадре — перевод на движущийся объект не промахивается.
/// Размытие — тонкая линза: на экране σ = A·|D − Dф| / D (D — расстояние от камеры). В единицах слоя D сокращается,
/// и σ линейна по Z — та же формула, что у блока «Глубина» (`DepthField`), поэтому рендер общий.
import { useEditor } from '../store/editor'
import { evalEase, EASY_EASE, LINEAR } from './ease'
import { lfAt, lfFrame, numAt, putKey } from './anim'
import { batchHistory } from './history'
import { writeProp } from './keys'
import { cameraZoom } from './props'
import { framePose, rayAt, rayPlane, toScreen, type CamPose } from './space'
import { applyMat4, worldMat4, type Mat4 } from './transform'
import { carouselPlaces } from './carousel/place'
import { clipEnd, newFocusClip, projectDuration, type ClipBox } from './project'
import { spatialHit } from './stageHit'
import { frameStart } from './timecode'
import { EPS, focusRows } from './tracks'
import { isVisibleAt } from './tree'
import type { DepthField } from './depth'
import type { BokehShape, Clip, Ease, FocusClip, Project, Prop, Vec3 } from './types'

type Size = { width: number; height: number }

export const BOKEH_SHAPES: { id: BokehShape; name: string }[] = [
  { id: 'soft', name: 'Мягкое' }, { id: 'disc', name: 'Круг' }, { id: 'hex', name: 'Шесть граней' }, { id: 'oval', name: 'Анаморфот' },
  { id: 'ring', name: 'Кольцо' }, { id: 'star', name: 'Звезда' }, { id: 'heart', name: 'Сердце' },
]
/** Номер формы для шейдера */
export const bokehCode = (s: BokehShape) => Math.max(0, BOKEH_SHAPES.findIndex(b => b.id === s))

/** Готовые виды: числа силы и форма боке. Цель не трогают. */
export const FOCUS_LOOKS: { id: string; name: string; title: string; v: Record<'focus.blur' | 'focus.zone' | 'focus.near' | 'focus.bokeh' | 'focus.chroma', number>; shape: BokehShape }[] = [
  { id: 'soft', name: 'Мягко', title: 'Лёгкое размытие, широкая резкая зона', v: { 'focus.blur': 0.28, 'focus.zone': 0.14, 'focus.near': 0, 'focus.bokeh': 0.15, 'focus.chroma': 0 }, shape: 'soft' },
  { id: 'cinema', name: 'Кино', title: 'Как объектив с открытой диафрагмой: главное резко, остальное мягко уходит', v: { 'focus.blur': 0.45, 'focus.zone': 0.08, 'focus.near': 0, 'focus.bokeh': 0.35, 'focus.chroma': 0 }, shape: 'disc' },
  { id: 'anamorphic', name: 'Анаморфот', title: 'Вытянутые пятна и лёгкая цветная кайма, как у широкоформатного кино', v: { 'focus.blur': 0.5, 'focus.zone': 0.07, 'focus.near': 0, 'focus.bokeh': 0.5, 'focus.chroma': 0.25 }, shape: 'oval' },
  { id: 'macro', name: 'Макро', title: 'Сильное размытие и узкая зона: сцена как миниатюра', v: { 'focus.blur': 0.9, 'focus.zone': 0.02, 'focus.near': 0.2, 'focus.bokeh': 0.5, 'focus.chroma': 0 }, shape: 'hex' },
]

/** Перевод по умолчанию: 0,6 с, мягко. */
export const PULL_DUR = 0.6
export const PULL_EASES: { name: string; ease: Ease }[] = [
  { name: 'Мягко', ease: EASY_EASE }, { name: 'Ровно', ease: LINEAR }, { name: 'Резко', ease: { kind: 'fn', fn: 'outExpo' } },
]

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
const TARGET = 'focus.target'

/** Действующий слой фокуса: верхний из видимых в момент t. */
export function focusLayer(clips: Clip[], t: number): FocusClip | null {
  let out: FocusClip | null = null
  for (const c of clips) if (c.kind === 'focus' && isVisibleAt(clips, c, t)) out = c
  return out
}

/** Объект для значения «На что»: 0 — своё расстояние; слой пропал — тоже расстояние. */
export function aimOf(clips: Clip[], c: FocusClip, v: number): string | null {
  const id = c.aims[Math.round(v) - 1]
  return id && clips.some(k => k.id === id) ? id : null
}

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
      const shown = pl.cards.filter(k => k.shown), pool = shown.length ? shown : pl.cards
      const main = pool.reduce((m, k) => Math.abs(k.d) < Math.abs(m.d) ? k : m, pool[0])
      return applyMat4(world, main.p[0], main.p[1], main.p[2])
    }
    const kids = clips.filter(k => k.parent === c.id).map(k => aimPoint(clips, k.id, t, fps, size)).filter((p): p is Vec3 => !!p)
    if (!kids.length) return applyMat4(world, 0, 0, 0)
    return [0, 1, 2].map(i => kids.reduce((s, p) => s + p[i], 0) / kids.length) as Vec3
  }
  return applyMat4(worldMat4(clips, c, t, fps, size), 0, 0, 0)
}

export interface FocusNow {
  /** Мировая Z фокуса */
  z: number
  /** Точка на кадре, куда смотрит фокус сейчас (пиксели проекта): на объекте или на своём месте; во время перевода — между ними */
  sight: { x: number; y: number }
  /** Объект, на котором фокус (без перевода) */
  target: string | null
  /** Идёт перевод: его доля 0..1 */
  pull: number | null
}

/** Фокус слоя в момент t. */
export function focusAt(project: Project, clips: Clip[], c: FocusClip, t: number, pose: CamPose = framePose(project)): FocusNow {
  const fps = project.fps || 30
  const one = (v: number) => {
    const id = aimOf(clips, c, v), p = id ? aimPoint(clips, id, t, fps, project) : null, q = p && toScreen(pose, p, project)
    const sight = q && q.depth > 1 ? { x: q.x, y: q.y } : { x: c.spot[0] * project.width, y: c.spot[1] * project.height }
    return { z: p ? p[2] : numAt(c, 'focus.distance', t, fps), sight, target: id }
  }
  const p = c.props[TARGET] as Prop<number> | undefined, k = p?.keys ?? []
  if (!p || !k.length) return { ...one(p?.v ?? 0), pull: null }
  const lf = lfAt(c, t, fps)
  if (lf <= k[0].f) return { ...one(k[0].v), pull: null }
  const i = k.findIndex(x => x.f > lf)
  if (i < 0) return { ...one(k[k.length - 1].v), pull: null }
  const a = k[i - 1], b = k[i]
  if (a.ease.kind === 'hold' || Math.round(a.v) === Math.round(b.v)) return { ...one(a.v), pull: null }
  const e = evalEase(a.ease, clamp01((lf - a.f) / (b.f - a.f))), A = one(a.v), B = one(b.v)
  return { z: A.z + (B.z - A.z) * e, sight: { x: A.sight.x + (B.sight.x - A.sight.x) * e, y: A.sight.y + (B.sight.y - A.sight.y) * e }, target: null, pull: (lf - a.f) / (b.f - a.f) }
}

/** Оптика кадра: всё, что нужно рендеру. null — слоя фокуса в этот момент нет. */
export interface CameraOptics {
  focus: number
  /** σ бесконечно далёкого, пиксели проекта */
  A: number
  /** Глубина резкой зоны, мировые единицы */
  R: number
  nearMul: number
  farMul: number
  /** Блики: насколько светлое весит больше в пятне */
  bokeh: number
  shape: number
  chroma: number
  /** Расстояние камеры до плоскости кадра */
  zoom: number
  /** Подсветка резкого (только превью) */
  peak: boolean
  /** Предел σ на экране, пиксели проекта: вплотную к камере размытие не растёт без конца */
  cap: number
}

export function cameraOptics(project: Project, clips: Clip[], t: number, peak = false): CameraOptics | null {
  const c = focusLayer(clips, t)
  if (!c) return null
  const fps = project.fps || 30, n = (path: string, def: number) => numAt(c, path, t, fps, def)
  const zoom = cameraZoom(project), short = Math.min(project.width, project.height)
  const blur = clamp01(n('focus.blur', 0.45)), b = 3 ** Math.max(-1, Math.min(1, n('focus.near', 0)))
  // Квадрат: внизу ползунка тонкая подстройка, вверху — миниатюра. 100% — σ бесконечности в 30% короткой стороны кадра
  return {
    focus: focusAt(project, clips, c, t).z, A: blur * blur * 0.3 * short, R: Math.max(0, n('focus.zone', 0.08)) * zoom,
    nearMul: Math.sqrt(b), farMul: 1 / Math.sqrt(b), bokeh: clamp01(n('focus.bokeh', 0.35)), shape: bokehCode(c.bokehShape),
    chroma: clamp01(n('focus.chroma', 0)), zoom, peak, cap: 0.05 * short,
  }
}

/** Слой в фокусе камеры, если он в 3D: карточка карусели, «3D» у него или у папки над ним, или его плоскость не плоскость кадра. */
export function inCameraFocus(clip: Clip, chain: Clip[], m4: Mat4, card: boolean): boolean {
  if (clip.kind === 'adjust' || clip.kind === 'mask' || clip.kind === 'light' || clip.kind === 'null' || clip.kind === 'audio' || clip.kind === 'focus') return false
  if (clip.kind === 'model' || card || clip.tool3d || chain.some(c => c.tool3d || c.kind === 'group' && !!c.carousel)) return true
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
    chroma: o.chroma, stretch: 0, dim: 0, dark: 0, farColor: [0, 0, 0, 1], colorEnd: 1, fog: 0, fogColor: [0, 0, 0, 0], bright: 0, bokeh: o.shape ? o.bokeh : 0, shape: o.shape, peak: o.peak,
  }
}

/** Слой или карусель под точкой холста (пиксели проекта). Карточка карусели — сама карусель: фокус идёт за главной. */
export function aimUnder(boxes: ClipBox[], clips: Clip[], pose: CamPose, size: Size, x: number, y: number): string | null {
  let best: { id: string; depth: number } | null = null
  for (const b of boxes) {
    if (b.group) continue
    const c = clips.find(k => k.id === b.id)
    if (!c || c.kind === 'mask' || c.kind === 'adjust' || c.kind === 'focus' || c.hidden) continue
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

// ---------------- действия ----------------

const st = () => useEditor.getState()
const focusClip = (id: string) => st().clips.find((c): c is FocusClip => c.id === id && c.kind === 'focus')

/**
 * «Фокус камеры» на панели: новый слой на строке фокуса верхнего уровня — с плейхеда до следующего фокуса строки
 * (первый — на весь ролик), фокус на выделенном или самом крупном 3D. Под плейхедом фокус уже есть — он выделяется.
 */
export function addFocusLayer(boxes: ClipBox[]): string {
  const s = st(), fps = s.project.fps || 30
  const row = focusRows(s.clips, null).at(-1)
  const t = row ? frameStart(s.time, fps) : 0
  const here = row?.clips.find(c => c.start <= t + EPS && clipEnd(c) > t + EPS)
  if (here) { s.select(here.id); return here.id }
  const next = row?.clips.find(c => c.start > t + EPS)
  const end = next?.start ?? Math.max(frameStart(projectDuration(s.clips), fps), t + 1)
  const target = mainObject(s.clips, s.selection, boxes)
  const c = newFocusClip(s.project, t, { duration: end - t, aims: target ? [target] : [] }, { [TARGET]: target ? 1 : 0 })
  batchHistory(() => {
    // Без выделения новый слой ложится на верхний уровень, а не внутрь папки выделенного
    s.select(null)
    st().addClip(c, row ? { track: row.id } : undefined)
  })
  return c.id
}

/** Номер объекта в «На что»: новый объект дописывается в конец. */
function indexOf(c: FocusClip, target: string | null): { aims: string[]; v: number } {
  if (!target) return { aims: c.aims, v: 0 }
  const i = c.aims.indexOf(target)
  return i >= 0 ? { aims: c.aims, v: i + 1 } : { aims: [...c.aims, target], v: c.aims.length + 1 }
}

/** Фокус на объект (null — на расстояние) на текущем кадре: с секундомером — ключ, как у любого свойства. */
export function setFocusTarget(id: string, target: string | null, distance?: number, spot?: [number, number]) {
  const c = focusClip(id)
  if (!c) return
  const { aims, v } = indexOf(c, target)
  batchHistory(() => {
    if (aims !== c.aims || spot) st().updateClip(id, { aims, ...(spot ? { spot } : null) } as Partial<FocusClip>)
    if (distance !== undefined) writeProp(id, 'focus.distance', Math.round(distance))
    writeProp(id, TARGET, v)
  })
}

/**
 * «Перевести сюда»: с текущего кадра за dur секунд фокус уходит на объект. Это два ключа «На что»: прежняя цель здесь
 * (с плавностью перевода) и новая через dur; ключи между ними убираются. Один шаг отмены.
 */
export function pullFocus(id: string, target: string | null, t: number, dur = PULL_DUR, ease: Ease = EASY_EASE, distance?: number) {
  const c = focusClip(id)
  if (!c) return
  const fps = st().project.fps || 30, f0 = lfFrame(c, t, fps), f1 = f0 + Math.max(1, Math.round(dur * fps))
  const { aims, v } = indexOf(c, target)
  const p = c.props[TARGET] as Prop<number>
  // Откуда: значение последнего ключа до этого кадра (во время прежнего перевода — его цель)
  const before = p.keys.filter(k => k.f <= f0).at(-1)?.v ?? (p.keys.length ? p.keys[0].v : p.v)
  let q: Prop = { ...p, keys: p.keys.filter(k => k.f < f0 || k.f > f1) }
  q = putKey(putKey(q, f0, Math.round(before)), f1, v)
  q = { ...q, keys: q.keys.map(k => k.f === f0 ? { ...k, ease } : k.f === f1 ? { ...k, ease: EASY_EASE } : k) }
  batchHistory(() => {
    st().updateClip(id, { aims, props: { ...c.props, [TARGET]: q } } as Partial<FocusClip>)
    if (distance !== undefined) writeProp(id, 'focus.distance', Math.round(distance))
  })
}

export function applyFocusLook(id: string, look: string) {
  const l = FOCUS_LOOKS.find(x => x.id === look)
  if (!l || !focusClip(id)) return
  batchHistory(() => {
    for (const [path, v] of Object.entries(l.v)) writeProp(id, path, v)
    st().updateClip(id, { bokehShape: l.shape } as Partial<FocusClip>)
  })
}
