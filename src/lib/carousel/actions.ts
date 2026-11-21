/// Команды карусели: создать из выделения, перевести папку, сменить форму, вписать в кадр, сделать папкой.
/// Каждая — один шаг отмены. Интерфейс только вызывает их.
import { notify, useEditor } from '../../store/editor'
import { baseAt, editFrame, vecAt } from '../anim'
import { compensate, groupSelection } from '../groups'
import { batchHistory } from '../history'
import { toggleAnim, writeProp } from '../keys'
import { axisPath } from '../propAxes'
import { framePose, toScreen } from '../space'
import { applyMat4, evalTransform, invMat4, localMat4, mulMat4, parentMat4, worldMat4 } from '../transform'
import { effectiveLocked } from '../tree'
import { allCarDefs, carDefault, CLOSED_FORMS } from './defs'
import { closingRadius } from './path'
import { carouselPlaces, carouselRows } from './place'
import { cardOutline } from './handles'
import { cardSize } from './size'
import type { Carousel, CarouselForm, Clip, GroupClip, Prop, Value, Vec3 } from '../types'

const st = () => useEditor.getState()
const fps = () => st().project.fps || 30
const keyed = (c: Clip, path: string) => !!c.props[path]?.keys.length || [0, 1, 2].some(i => !!c.props[axisPath(path, i)]?.keys.length)
const groupOf = (id: string) => {
  const g = st().clips.find(c => c.id === id)
  return g?.kind === 'group' && !g.subtitles && !effectiveLocked(st().clips, g) ? g : null
}

export const FORM_SEAT: Record<CarouselForm, Carousel['seat']> = {
  line: 'face', arc: 'path', circle: 'path', ring: 'path', helix: 'path', wave: 'path', stack: 'face', wall: 'path', sphere: 'path', tunnel: 'path', inside: 'ribbon', sCurve: 'ribbon', twist: 'ribbon', custom: 'ribbon',
}
/** Взгляд чуть сверху у объёмных форм: иначе кольцо и спираль — плоская полоса */
const FORM_TILT: Partial<Record<CarouselForm, number>> = { ring: 14, helix: 16, sphere: 8, twist: 48 }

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
}

/** Числа вида, которые у каждой формы свои: при смене формы и «Сбросить вид» они возвращаются к своим значениям. */
const VIEW_PATHS = ['car.dir', 'car.radius', 'car.rise', 'car.amp', 'car.waveLen', 'car.coverage', 'car.twists', 'car.ribbonWidth', 'car.offset', 'car.fan', 'car.fanCurve',
  'car.fanPivot', 'car.shrink', 'car.cols', 'car.curve', 'car.perRing', 'car.depth', 'car.tilt', 'car.turn', 'car.mainStraight', 'car.mainRotation', 'car.mainScale', 'car.mainNear', 'car.mainTilt', 'car.visible']

/**
 * Новая форма — как готовый вид: числа формы подобраны по карточкам, наклон, поворот и «Главная карточка» — свои у формы,
 * поворот папки снят, карусель вписана в кадр. Остаются карточки, размер карточки, отступ, посадка «Лентой», движение,
 * глубина и края. Свойства с ключами не трогаются. Один шаг отмены.
 */
export function setCarouselForm(groupId: string, form: CarouselForm, extra: Record<string, number> = {}) {
  const group = groupOf(groupId)
  if (!group?.carousel) return
  batchHistory(() => {
    st().updateClip(groupId, { carousel: { ...group.carousel!, form, seat: group.carousel!.seat === 'ribbon' && !['stack', 'wall', 'sphere', 'tunnel'].includes(form) ? 'ribbon' : FORM_SEAT[form] } })
    let g = st().clips.find(c => c.id === groupId) as GroupClip
    for (const path of VIEW_PATHS) if (!keyed(g, path)) writeProp(groupId, path, structuredClone(carDefault(path)) as Value)
    if (!keyed(g, 'rotation')) writeAxes(groupId, 'rotation', [0, 0, 0])
    g = st().clips.find(c => c.id === groupId) as GroupClip
    const values = { ...formValues(g, form), 'car.tilt': FORM_TILT[form] ?? 0, ...extra }
    for (const [path, v] of Object.entries(values)) if (!keyed(g, path)) writeProp(groupId, path, v)
    fitToFrame(groupId)
  })
}

/** «Сбросить вид»: та же форма заново — свои числа, без поворотов, вписана в кадр. */
export function resetCarouselView(groupId: string) {
  const g = groupOf(groupId)
  if (g?.carousel) setCarouselForm(groupId, g.carousel.form)
}

/** Подбор чисел формы по размерам карточек: всё видно, ничего не налезает. */
function formValues(group: GroupClip, form: CarouselForm): Record<string, number | number[]> {
  const s = st(), t = s.time, f = fps()
  const [cw, ch] = vecAt(group, 'car.cell', t, f)
  const gap = baseAt(group, 'car.gap', editFrame(group, t, f)) as number
  const ws = cardWidths(group), n = Math.max(1, ws.length)
  const avg = ws.length ? ws.reduce((a, b) => a + b, 0) / ws.length : cw
  const total = ws.reduce((a, b) => a + b, 0) + gap * ws.length
  switch (form) {
    case 'arc': return { 'car.radius': Math.max(cw, total / (2 * Math.PI / 3)) }
    case 'circle': case 'ring': return { 'car.radius': closingRadius(ws.length ? ws : [cw], gap) }
    case 'helix': return { 'car.radius': 6 * (avg + gap) / (2 * Math.PI), 'car.rise': Math.round(ch * 1.6), 'car.ribbonWidth': ch }
    case 'inside': return { 'car.coverage': 140 }
    case 'twist': return { 'car.twists': 0.5, 'car.ribbonWidth': ch }
    case 'sCurve': return { 'car.amp': ch * 1.2, 'car.waveLen': total * 1.2 }
    case 'wave': return { 'car.amp': Math.round(ch * 0.3), 'car.waveLen': Math.round((avg + gap) * 4) }
    case 'stack': return { 'car.offset': [Math.round(cw * 0.08), -Math.round(ch * 0.05), 0], 'car.fan': 3, 'car.shrink': 0.3, 'car.mainStraight': 1 }
    case 'wall': return { 'car.cols': Math.max(1, Math.ceil(Math.sqrt(n))), 'car.curve': 40 }
    case 'sphere': return { 'car.radius': Math.round(Math.sqrt(n * cw * ch * 1.6 / (4 * Math.PI))) }
    case 'tunnel': return { 'car.perRing': 4, 'car.radius': Math.round(ch / 2 + gap), 'car.depth': Math.round(cw + gap) }
  }
  return {}
}

/** Ширины карточек, вписанных в размер карточки. */
function cardWidths(group: GroupClip) {
  const s = st()
  return carouselPlaces(s.clips, group, s.time, fps(), s.project)?.cards.map(c => c.w) ?? []
}

/** Поля карусели (не числа): одна отмена, у всех выделенных каруселей. */
export function patchCarousel(groupId: string, patch: Partial<Carousel>) {
  const s = st(), ids = s.selection.includes(groupId) ? s.selection : [groupId]
  batchHistory(() => {
    for (const id of ids) {
      const g = groupOf(id)
      if (g?.carousel) st().updateClip(id, { carousel: { ...g.carousel, ...patch } })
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

/** Общая запись ручной прокрутки: в режиме ключей первый жест сразу включает секундомер. */
export function setCarouselPosition(groupId: string, value: number) {
  const g = groupOf(groupId)
  if (!g?.carousel) return
  if (g.carousel.motion === 'keys' && !g.props['car.pos']?.keys.length) toggleAnim(groupId, 'car.pos')
  writeProp(groupId, 'car.pos', value)
}

/** Углы всех карточек в осях папки. */
function cardCorners(group: GroupClip): Vec3[] {
  const s = st(), t = s.time, f = fps(), places = carouselPlaces(s.clips, group, t, f, s.project)
  const inv = invMat4(worldMat4(s.clips, group, t, f, s.project))
  if (!places || !inv) return []
  const out: Vec3[] = []
  for (const c of places.cards) {
    if (c.opacity <= 0.001) continue
    for (const p of cardOutline(s.clips, c, t, f, s.project)) out.push(applyMat4(inv, ...p))
  }
  return out
}

/** Рамка карточек в кадре камеры при масштабе и положении папки. */
function frameBox(group: GroupClip, local: Vec3[], scale: number, position: Vec3) {
  const s = st(), t = s.time, f = fps(), P = s.project
  const pm = parentMat4(s.clips, group, t, f, P), tf = evalTransform(group, t, f, P, pm, s.clips)
  const W = mulMat4(pm, localMat4({ ...tf, position, scale: [scale, scale, scale] }))
  const pts = local.map(l => applyMat4(W, l[0], l[1], l[2]))
  const pose = framePose(P), q = pts.map(p => toScreen(pose, p, P))
  const xs = q.map(v => v.x), ys = q.map(v => v.y)
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), near: Math.min(...pts.map(p => p[2])), depth: q.reduce((a, v) => a + v.depth, 0) / q.length }
}

/** «Вписать в кадр»: карусель целиком в кадре камеры с полями 6%, ближняя карточка на глубине кадра. */
export function fitToFrame(groupId: string) {
  const group = groupOf(groupId)
  if (!group?.carousel) return
  const local = cardCorners(group)
  if (!local.length) return
  const s = st(), P = s.project, t = s.time, f = fps(), zoom = framePose(P).zoom
  let scale = Math.abs(vecAt(group, 'scale', t, f)[0]) || 1
  const position = [...vecAt(group, 'position', t, f)] as Vec3
  for (let i = 0; i < 60; i++) {
    let b = frameBox(group, local, scale, position)
    position[2] -= b.near
    b = frameBox(group, local, scale, position)
    const r = Math.max((b.x1 - b.x0) / (P.width * 0.88), (b.y1 - b.y0) / (P.height * 0.88))
    const dx = P.width / 2 - (b.x0 + b.x1) / 2, dy = P.height / 2 - (b.y0 + b.y1) / 2
    if (Math.abs(r - 1) < 1e-5 && Math.abs(dx) < 0.02 && Math.abs(dy) < 0.02) break
    position[0] += dx * b.depth / zoom
    position[1] += dy * b.depth / zoom
    if (r > 0) scale /= r ** 0.9
  }
  batchHistory(() => {
    writeAxes(groupId, 'position', position)
    writeAxes(groupId, 'scale', [scale, scale, scale])
    const g = st().clips.find(c => c.id === groupId) as GroupClip
    st().updateClip(groupId, { carousel: { ...g.carousel!, fitScale: scale } })
  })
}

function writeAxes(id: string, path: string, v: Vec3) {
  const c = st().clips.find(x => x.id === id)!
  if (c.props[path]?.split) v.forEach((x, i) => writeProp(id, axisPath(path, i), x))
  else writeProp(id, path, v)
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
  const s = st(), ws = cardWidths(group), car = group.carousel!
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
export const radiusHint = (group: GroupClip) => cardWidths(group).length ? spanOf(group)(radiusOf(group)) : 0

/** Радиус, при котором подсказка равна value: она монотонна по радиусу, делим пополам. */
export function setRadiusHint(groupId: string, value: number) {
  const g = groupOf(groupId)
  if (!g?.carousel || !(value > 0) || !cardWidths(g).length) return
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
