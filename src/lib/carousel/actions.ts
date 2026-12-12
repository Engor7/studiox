/// Команды карусели: создать из выделения, перевести папку, сменить форму, вписать в кадр, сделать папкой.
/// Каждая — один шаг отмены. Интерфейс только вызывает их.
import { notify, useEditor } from '../../store/editor'
import { baseAt, editFrame, numAt, setPropValue, vecAt } from '../anim'
import { compensate, groupSelection } from '../groups'
import { batchHistory } from '../history'
import { toggleAnim, writeProp } from '../keys'
import { axisPath } from '../propAxes'
import { framePose, toScreen } from '../space'
import { applyMat4, evalTransform, invMat4, localMat4, mulMat4, parentMat4, worldMat4 } from '../transform'
import { effectiveLocked } from '../tree'
import { allCarDefs, carDefault, CLOSED_FORMS, isPathForm } from './defs'
import { closingRadius } from './path'
import { carouselPlaces, carouselRows, carouselTiming } from './place'
import { cardOutline } from './handles'
import { cardSize } from './size'
import type { Carousel, CarouselForm, Clip, GroupClip, Project, Prop, Value, Vec3 } from '../types'

const st = () => useEditor.getState()
const fps = () => st().project.fps || 30
const keyed = (c: Clip, path: string) => !!c.props[path]?.keys.length || [0, 1, 2].some(i => !!c.props[axisPath(path, i)]?.keys.length)
const groupOf = (id: string) => {
  const g = st().clips.find(c => c.id === id)
  return g?.kind === 'group' && !g.subtitles && !effectiveLocked(st().clips, g) ? g : null
}

export const FORM_SEAT: Record<CarouselForm, Carousel['seat']> = {
  line: 'face', arc: 'path', circle: 'path', ring: 'path', helix: 'path', wave: 'path', stack: 'face', sphere: 'path', inside: 'ribbon', lens: 'ribbon', sCurve: 'ribbon', twist: 'ribbon', custom: 'ribbon',
}
/** Взгляд чуть сверху у объёмных форм: иначе кольцо и спираль — плоская полоса */
const FORM_TILT: Partial<Record<CarouselForm, number>> = { ring: 14, helix: 16, sphere: 8, twist: 20 }

/** Выделенное — в новую карусель. */
export function carouselFromSelection(form: CarouselForm = 'line'): string | null {
  let id: string | null = null
  batchHistory(() => {
    id = groupSelection()
    if (id) makeCarousel(id, form)
  })
  return id
}

/** Обычная папка → карусель: карточки встают на путь, размер карточки — по пропорциям содержимого. */
export function makeCarousel(groupId: string, form: CarouselForm = 'line') {
  const group = groupOf(groupId)
  if (!group || group.carousel) return
  const s = st(), t = s.time, f = fps(), center: Vec3 = [s.project.width / 2, s.project.height / 2, 0]
  batchHistory(() => {
    const kids = carouselRows(s.clips, { ...group, carousel: { form } as Carousel }).flatMap(r => r.clips.filter(c => c.parent === groupId && !c.link))
    // Карточка стоит в своём месте пути: свой сдвиг и масштаб без ключей сбрасываются
    for (const c of kids) {
      if (c.props.position && !keyed(c, 'position')) writeProp(c.id, 'position', center)
      if (c.props.scale && !keyed(c, 'scale')) writeProp(c.id, 'scale', [1, 1, 1])
    }
    const ratios = kids.map(c => cardSize(c, t, f, s.project)).filter(Boolean).map(v => v![0] / v![1]).sort((a, b) => a - b)
    const ratio = ratios.length ? ratios[Math.floor(ratios.length / 2)] : 0.75
    const h = Math.round(0.3 * Math.min(s.project.width, s.project.height)), w = Math.round(h * ratio)
    const props: Record<string, Prop> = { ...st().clips.find(c => c.id === groupId)!.props }
    for (const d of allCarDefs()) props[d.path] = { v: Array.isArray(d.def) ? [...d.def] : d.def as number, keys: [] }
    props['car.cell'] = { v: [w, h, 0], keys: [] }
    props['car.gap'] = { v: Math.round(w * 0.06), keys: [] }
    s.updateClip(groupId, {
      carousel: { form, seat: FORM_SEAT[form], fit: 'contain', loop: false, close: false, motion: 'still', motionVersion: 1, fitScale: null },
      name: group.name === 'Папка' ? 'Карусель' : group.name, props,
    })
    setCarouselForm(groupId, form)
  })
  // Новая карусель — сразу с готовыми видами в панели
  useEditor.setState({ carouselLibrary: groupId })
}

/** Числа вида, которые у каждой формы свои: при смене формы и «Сбросить вид» они возвращаются к своим значениям. */
export const VIEW_PATHS = ['car.dir', 'car.radius', 'car.rise', 'car.amp', 'car.waveLen', 'car.coverage', 'car.twists', 'car.ribbonWidth', 'car.offset', 'car.fan', 'car.fanCurve',
  'car.fanPivot', 'car.shrink', 'car.taper', 'car.tilt', 'car.turn', 'car.mainStraight', 'car.mainRotation', 'car.mainScale', 'car.mainNear', 'car.mainTilt', 'car.mainDim', 'car.visible']

/** Кадр, в котором считается вид: слои, проект и время. Чистые функции ниже не трогают хранилище. */
export interface CarWorld { clips: Clip[]; project: Project; time: number; fps: number }
export const carWorld = (): CarWorld => ({ clips: st().clips, project: st().project, time: st().time, fps: fps() })
const withGroup = (w: CarWorld, g: GroupClip): CarWorld => ({ ...w, clips: w.clips.map(c => c.id === g.id ? g : c) })

/** Записать значение без хранилища: у свойства с ключами — ключ в кадре, как writeProp; нет свойства — создать. */
export function putProp(g: GroupClip, path: string, v: Value, w: CarWorld): GroupClip {
  if (!g.props[path]) return { ...g, props: { ...g.props, [path]: { v: structuredClone(v), keys: [] } } }
  return setPropValue(g, path, v, w.time, w.fps)
}
const putFree = (g: GroupClip, path: string, v: Value, w: CarWorld) => keyed(g, path) ? g : putProp(g, path, v, w)

/**
 * Вид формы: числа формы подобраны по карточкам, наклон, поворот и «Главная карточка» — свои у формы, поворот папки снят,
 * карусель вписана в кадр. Остаются карточки, размер карточки, отступ, посадка «Лентой», движение, глубина и края.
 * Свойства с ключами не трогаются.
 */
export function formView(w: CarWorld, group: GroupClip, form: CarouselForm, extra: Record<string, Value> = {}): GroupClip {
  const car = group.carousel!
  let g: GroupClip = { ...group, carousel: { ...car, form, seat: car.seat === 'ribbon' && !['stack', 'sphere'].includes(form) ? 'ribbon' : FORM_SEAT[form] } }
  for (const path of VIEW_PATHS) g = putFree(g, path, structuredClone(carDefault(path)) as Value, w)
  if (!keyed(g, 'rotation')) g = putProp(g, 'rotation', [0, 0, 0], w)
  const values = { ...formValuesOf(withGroup(w, g), g, form), 'car.tilt': FORM_TILT[form] ?? 0, ...extra }
  for (const [path, v] of Object.entries(values)) g = putFree(g, path, v, w)
  return fitted(w, g)
}

export function setCarouselForm(groupId: string, form: CarouselForm, extra: Record<string, number> = {}) {
  const group = groupOf(groupId)
  if (!group?.carousel) return
  const g = formView(carWorld(), group, form, extra)
  batchHistory(() => st().updateClip(groupId, { carousel: g.carousel, props: g.props }))
}

/** «Сбросить вид»: та же форма заново — свои числа, без поворотов, вписана в кадр. */
export function resetCarouselView(groupId: string) {
  const g = groupOf(groupId)
  if (g?.carousel) setCarouselForm(groupId, g.carousel.form)
}

/** Средняя и полная ширины карточек: от них считаются числа форм и готовых видов. */
export function cardMetrics(w: CarWorld, group: GroupClip) {
  const [cw, ch] = vecAt(group, 'car.cell', w.time, w.fps)
  const gap = baseAt(group, 'car.gap', editFrame(group, w.time, w.fps)) as number
  const ws = cardWidths(w, group), n = Math.max(1, ws.length)
  const avg = ws.length ? ws.reduce((a, b) => a + b, 0) / ws.length : cw
  return { cw, ch, gap, ws, n, avg, total: ws.reduce((a, b) => a + b, 0) + gap * ws.length }
}

/** Подбор чисел формы по размерам карточек: всё видно, ничего не налезает. */
export function formValuesOf(w: CarWorld, group: GroupClip, form: CarouselForm): Record<string, Value> {
  const { cw, ch, gap, ws, n, avg, total } = cardMetrics(w, group)
  switch (form) {
    case 'arc': return { 'car.radius': Math.max(cw, total / (2 * Math.PI / 3)) }
    case 'circle': case 'ring': return { 'car.radius': closingRadius(ws.length ? ws : [cw], gap) }
    case 'helix': return { 'car.radius': 6 * (avg + gap) / (2 * Math.PI), 'car.rise': Math.round(ch * 1.6), 'car.ribbonWidth': ch }
    case 'lens': return { 'car.radius': Math.round(avg * 1.15) }
    case 'inside': return { 'car.coverage': 140 }
    // Скрутка — сплошная лента: со щелями полуоборот читается как россыпь перевёрнутых карточек
    case 'twist': return { 'car.twists': 0.5, 'car.ribbonWidth': ch, 'car.gap': 0 }
    case 'sCurve': return { 'car.amp': ch * 1.2, 'car.waveLen': total * 1.2 }
    case 'wave': return { 'car.amp': Math.round(ch * 0.3), 'car.waveLen': Math.round((avg + gap) * 4) }
    case 'stack': return { 'car.offset': [Math.round(cw * 0.08), -Math.round(ch * 0.05), 0], 'car.fan': 3, 'car.shrink': 0.3, 'car.mainStraight': 1, 'car.visible': n > 7 ? 7 : 0 }
    case 'sphere': return { 'car.radius': Math.round(Math.sqrt(n * cw * ch * 1.6 / (4 * Math.PI))) }
  }
  return {}
}

/** Ширины карточек, вписанных в размер карточки. */
function cardWidths(w: CarWorld, group: GroupClip) {
  return carouselPlaces(w.clips, group, w.time, w.fps, w.project)?.cards.map(c => c.w) ?? []
}

/** Поля карусели (не числа): одна отмена, у всех выделенных каруселей. */
export function patchCarousel(groupId: string, patch: Partial<Carousel>) {
  const s = st(), ids = s.selection.includes(groupId) ? s.selection : [groupId]
  batchHistory(() => {
    for (const id of ids) {
      const g = groupOf(id)
      if (!g?.carousel) continue
      const carousel = { ...g.carousel, ...patch }
      for (const edge of ['enter', 'exit'] as const) {
        if (patch[edge] !== 'trace' || g.carousel[edge] === 'trace') continue
        const order = edge === 'enter' ? 'enterOrder' : 'exitOrder'
        const delay = edge === 'enter' ? 'car.stagger' : 'car.outStagger'
        const vertical = carousel.form === 'line' && Math.abs(Math.sin(numAt(g, 'car.dir', s.time, fps()) * Math.PI / 180)) > Math.SQRT1_2
        if (!patch[order] && (!carousel[order] || ['main', 'cw', 'ccw'].includes(carousel[order]))) {
          carousel[order] = carousel.form === 'helix' || vertical ? 'down' : 'start'
        }
        const value = g.props[delay]?.v
        if (!keyed(g, delay) && (value === 0 || value === 0.5)) writeProp(id, delay, 0.8)
      }
      st().updateClip(id, { carousel })
    }
  })
}

export function setCarouselMotion(groupId: string, motion: Carousel['motion']) {
  batchHistory(() => {
    patchCarousel(groupId, { motion, motionVersion: 1 })
    const s = st(), ids = s.selection.includes(groupId) ? s.selection : [groupId]
    if (motion === 'keys') for (const id of ids) {
      const g = groupOf(id)
      if (g?.carousel && !g.props['car.pos']?.keys.length) toggleAnim(id, 'car.pos')
    }
  })
}

/** «Карточек в кадре» у бесконечного ряда: вписывается видимая часть, а не весь ряд. */
export function endlessSpan(g: GroupClip) {
  const car = g.carousel
  if (!car || CLOSED_FORMS.includes(car.form) || !isPathForm(car.form)) return 0
  if (car.motion === 'steps' && car.fitSteps) return car.frameCards ?? 5
  return car.loop ? car.frameCards ?? 0 : 0
}

/** Углы карточек в осях папки. */
function cardCorners(w: CarWorld, group: GroupClip): Vec3[] {
  const places = carouselPlaces(w.clips, group, w.time, w.fps, w.project)
  const inv = invMat4(worldMat4(w.clips, group, w.time, w.fps, w.project))
  if (!places || !inv) return []
  const out: Vec3[] = []
  const span = endlessSpan(group)
  for (const c of places.cards) {
    if (c.opacity <= 0.001 || span && Math.abs(c.d) > span / 2) continue
    for (const p of cardOutline(w.clips, c, w.time, w.fps, w.project)) out.push(applyMat4(inv, ...p))
  }
  return out
}

/** Рамка карточек в кадре камеры при масштабе и положении папки. */
function frameBox(w: CarWorld, group: GroupClip, local: Vec3[], scale: number, position: Vec3) {
  const P = w.project
  const pm = parentMat4(w.clips, group, w.time, w.fps, P), tf = evalTransform(group, w.time, w.fps, P, pm, w.clips)
  const W = mulMat4(pm, localMat4({ ...tf, position, scale: [scale, scale, scale] }))
  const pts = local.map(l => applyMat4(W, l[0], l[1], l[2]))
  const pose = framePose(P), q = pts.map(p => toScreen(pose, p, P))
  const xs = q.map(v => v.x), ys = q.map(v => v.y)
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), near: Math.min(...pts.map(p => p[2])), depth: q.reduce((a, v) => a + v.depth, 0) / q.length }
}

/** Карусель целиком в кадре камеры с полями 6%, ближняя карточка на глубине кадра.
 * У бесконечного ряда шов «По кругу» уходит за видимую часть кадра, то есть места карточек зависят от вписывания: несколько проходов. */
export function fitted(w0: CarWorld, group: GroupClip): GroupClip {
  let g = group
  for (let i = 0; i < (endlessSpan(group) || group.carousel?.loop || group.carousel?.fitSteps ? 4 : 1); i++) {
    const next = fitOnce(w0, g)
    if (next === g) break
    g = next
  }
  return g
}

function fitOnce(w0: CarWorld, group: GroupClip): GroupClip {
  // Вписываем готовую раскладку даже на первом пустом кадре появления.
  const timing = carouselTiming(group, w0.fps), start = timing.origin + timing.enter
  const w = withGroup(w0, group)
  if (group.carousel?.motion === 'steps' && group.carousel.fitSteps) w.time = start
  else if (timing.enter || timing.exit) w.time = Math.max(start, Math.min(start + timing.show, w.time))
  const local = cardCorners(w, group)
  if (!local.length) return group
  const P = w.project, zoom = framePose(P).zoom
  let scale = Math.abs(vecAt(group, 'scale', w.time, w.fps)[0]) || 1
  const position = [...vecAt(group, 'position', w.time, w.fps)] as Vec3
  for (let i = 0; i < 60; i++) {
    let b = frameBox(w, group, local, scale, position)
    position[2] -= b.near
    b = frameBox(w, group, local, scale, position)
    const r = Math.max((b.x1 - b.x0) / (P.width * 0.88), (b.y1 - b.y0) / (P.height * 0.88))
    const dx = P.width / 2 - (b.x0 + b.x1) / 2, dy = P.height / 2 - (b.y0 + b.y1) / 2
    if (Math.abs(r - 1) < 1e-5 && Math.abs(dx) < 0.02 && Math.abs(dy) < 0.02) break
    position[0] += dx * b.depth / zoom
    position[1] += dy * b.depth / zoom
    if (r > 0) scale /= r ** 0.9
  }
  let g = putProp(group, 'position', position, w)
  g = putProp(g, 'scale', [scale, scale, scale], w)
  return { ...g, carousel: { ...g.carousel!, fitScale: scale } }
}

/** «Карточек в кадре» у бесконечного ряда: сразу вписать по ним, одна отмена. */
export function setFrameCards(groupId: string, n: number) {
  const group = groupOf(groupId)
  if (!group?.carousel) return
  const g = fitted(carWorld(), { ...group, carousel: { ...group.carousel, frameCards: Math.max(0, Math.round(n * 2) / 2) } })
  batchHistory(() => st().updateClip(groupId, { carousel: g.carousel, props: g.props }))
}

/** «Вписать в кадр». */
export function fitToFrame(groupId: string) {
  const group = groupOf(groupId)
  if (!group?.carousel) return
  const g = fitted(carWorld(), group)
  if (g !== group) batchHistory(() => st().updateClip(groupId, { carousel: g.carousel, props: g.props }))
}

/** «Сделать папкой»: карточки остаются там, где стоят в этом кадре; свойства карусели уходят. */
export function carouselToFolder(groupId: string) {
  const group = groupOf(groupId)
  if (!group?.carousel) return
  const s = st(), t = s.time, f = fps()
  const places = carouselPlaces(s.clips, group, t, f, s.project)
  const without = s.clips.map(c => c.id === groupId ? { ...group, carousel: null } : c)
  const clips = s.clips.map(c => {
    if (c.parent !== groupId || c.link || !places?.byRow.has(c.track)) return c
    const inv = invMat4(parentMat4(without, c, t, f, s.project))
    return inv ? compensate(c, mulMat4(inv, parentMat4(s.clips, c, t, f, s.project)), t) : c
  })
  batchHistory(() => {
    useEditor.setState({ clips })
    const g = st().clips.find(c => c.id === groupId)!
    const props = Object.fromEntries(Object.entries(g.props).filter(([path]) => !path.startsWith('car.') && !path.startsWith('lay.')))
    st().updateClip(groupId, { carousel: null, name: g.name === 'Карусель' ? 'Папка' : g.name, props })
  })
  if (Object.entries(group.props).some(([path, p]) => path.startsWith('car.') && p.keys.length)) notify('Карусель анимирована: карточки остались, как в этом кадре')
}

/** Подсказки, которые пишут радиус: «Угол дуги» и «Карточек на виток». Ширины карточек от радиуса не зависят. */
function spanOf(group: GroupClip) {
  const s = st(), ws = cardWidths(carWorld(), group), car = group.carousel!
  const rise = baseAt(group, 'car.rise', editFrame(group, s.time, fps())) as number
  const gap = baseAt(group, 'car.gap', editFrame(group, s.time, fps())) as number
  return (R: number) => {
    const turn = 2 * Math.PI * R, ca = car.form === 'helix' ? turn / Math.hypot(turn, rise) : 1
    const half = (w: number) => car.seat === 'path' ? R * Math.atan(w / (2 * R)) / ca : w / 2
    const cards = ws.reduce((a, w) => a + 2 * half(w), 0)
    return car.form === 'helix' ? Math.hypot(turn, rise) / ((cards + gap * ws.length) / Math.max(1, ws.length)) : (cards + gap * Math.max(0, ws.length - 1)) / R * 180 / Math.PI
  }
}

const radiusOf = (g: GroupClip) => baseAt(g, 'car.radius', editFrame(g, st().time, fps())) as number

/** Угол дуги в градусах или карточек на виток спирали при нынешнем радиусе. */
export const radiusHint = (group: GroupClip) => cardWidths(carWorld(), group).length ? spanOf(group)(radiusOf(group)) : 0

/** Радиус, при котором подсказка равна value: она монотонна по радиусу, делим пополам. */
export function setRadiusHint(groupId: string, value: number) {
  const g = groupOf(groupId)
  if (!g?.carousel || !(value > 0) || !cardWidths(carWorld(), g).length) return
  const at = spanOf(g)
  let lo = 0.5, hi = 2e5
  const rising = at(hi) > at(lo)
  for (let i = 0; i < 100; i++) {
    const m = Math.sqrt(lo * hi)
    if ((at(m) < value) === rising) lo = m; else hi = m
  }
  writeProp(groupId, 'car.radius', Math.sqrt(lo * hi))
}

export const isClosedForm = (f: CarouselForm) => CLOSED_FORMS.includes(f)
export const carDefaultValue = carDefault
