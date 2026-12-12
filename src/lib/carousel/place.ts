/// Места карточек карусели в кадре t: один расчёт на карусель, дети берут своё из кэша.
/// На пути карточки сохраняют зазор «Отступ». У стопки и сферы свои формулы.
import { numAt, vecAt } from '../anim'
import { isActive } from '../project'
import { isVisibleAt } from '../tree'
import { trackIndex } from '../tracks'
import { applyMat4, worldMat4, type Mat4 } from '../transform'
import { framePose, toScreen } from '../space'
import { closingRadius, makePath, type CarPath } from './path'
import { CLOSED_FORMS, isPathForm } from './defs'
import { makeRibbon, type Ribbon } from './ribbon'
import { customPath } from './custom'
import { cardSize } from './size'
import { straighten } from './orientation'
import { appearanceAt, carouselTiming, edgeAt, positionAt } from './motion'
export { appearanceAt, carouselTiming, positionAt, stepCurve, velocityAt } from './motion'
import type { Carousel, Clip, GroupClip, Vec3 } from '../types'

type Size = { width: number; height: number }
type M3 = [Vec3, Vec3, Vec3]

export interface CardPlace {
  row: string
  /** Клип этой строки в кадре: по нему считается размер */
  clip: Clip
  index: number
  /** Место по длине пути (у путей) и половина длины карточки по пути */
  s: number
  half: number
  /** Размер карточки в единицах карусели: вписан в «Размер карточки», без «Крупнее» */
  w: number
  h: number
  /** Сколько карточек до главной места, со знаком */
  d: number
  scale: number
  opacity: number
  /** Участвует в выборе главной до анимации появления. */
  shown: boolean
  /** Яркость карточки: «Выделить главную» темнит остальные; 1 — как есть */
  dim: number
  bend: [number, number]
  ribbon?: Ribbon
  /** Центр и оси карточки в единицах карусели, уже с наклоном и поворотом вида */
  p: Vec3
  axes: M3
  /** Ребёнок (его опора в центре кадра) → папка */
  m: Mat4
}

export interface Places {
  group: GroupClip
  cards: CardPlace[]
  byRow: Map<string, CardPlace>
  path: CarPath | null
  /** Средний шаг карточки по пути */
  pitch: number
  /** Длина обёртки «По кругу» (замкнутый путь — его длина) */
  wrap: number
  /** Ось папки → вид карусели: опорная точка, наклон и поворот */
  base: Mat4
  /** Отрезок пути, который занимает карусель независимо от «Позиции»: по нему считаются её ближняя и дальняя точки */
  rest: [number, number] | null
}

const PARTICIPATES = new Set(['video', 'image', 'text', 'shape', 'line', 'group'])
const smooth = (x: number) => { const q = Math.max(0, Math.min(1, x)); return q * q * (3 - 2 * q) }
const mod = (x: number, m: number) => x - m * Math.floor(x / m)
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const norm = (a: Vec3): Vec3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }
const IDENT3: M3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
const rotY = (deg: number): M3 => { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [[c, 0, -s], [0, 1, 0], [s, 0, c]] }
const rotX = (deg: number): M3 => { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [[1, 0, 0], [0, c, s], [0, -s, c]] }
const rotZ = (deg: number): M3 => { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [[c, s, 0], [-s, c, 0], [0, 0, 1]] }
/** Матрицы по столбцам: m·v и a·b */
const mv = (m: M3, v: Vec3): Vec3 => [m[0][0] * v[0] + m[1][0] * v[1] + m[2][0] * v[2], m[0][1] * v[0] + m[1][1] * v[1] + m[2][1] * v[2], m[0][2] * v[0] + m[1][2] * v[1] + m[2][2] * v[2]]
const mm = (a: M3, b: M3): M3 => [mv(a, b[0]), mv(a, b[1]), mv(a, b[2])]

/** Строки карточек сверху вниз, как на таймлайне. */
export function carouselRows(clips: Clip[], group: GroupClip) {
  const children = trackIndex(clips).rows.get(group.track)?.children ?? []
  return children.filter(r => r.clips.some(c => c.parent === group.id && !c.link && PARTICIPATES.has(c.kind))).reverse()
}

const cache = new WeakMap<Clip[], Map<string, Places | null>>()

export function carouselPlaces(clips: Clip[], group: Clip, t: number, fps: number, size: Size): Places | null {
  if (group.kind !== 'group' || !group.carousel) return null
  let byKey = cache.get(clips)
  if (!byKey) cache.set(clips, byKey = new Map())
  const key = `${group.id}|${t}|${fps}|${size.width}x${size.height}`
  if (byKey.has(key)) return byKey.get(key)!
  if (byKey.size > 64) byKey.clear()
  // Защита от повторного входа: окно «По кругу» спрашивает матрицу самой папки
  byKey.set(key, null)
  const out = compute(clips, group, group.carousel, t, fps, size)
  byKey.set(key, out)
  return out
}

/** Место ребёнка в его карусели или null. */
export function carouselSlot(clips: Clip[], parent: Clip, child: Clip, t: number, fps: number, size: Size): CardPlace | null {
  if (child.link || child.parent !== parent.id || !PARTICIPATES.has(child.kind)) return null
  return carouselPlaces(clips, parent, t, fps, size)?.byRow.get(child.track) ?? null
}

function compute(clips: Clip[], group: GroupClip, car: Carousel, t: number, fps: number, size: Size): Places {
  const num = (path: string, def = 0) => numAt(group, path, t, fps, def)
  const rows = carouselRows(clips, group), n = rows.length
  // «Выделить главную»: остальные темнее на долю, главная (main = 1) как есть
  const mainDim = Math.max(0, Math.min(1, num('car.mainDim')))
  const [cw, ch] = vecAt(group, 'car.cell', t, fps).map(v => Math.max(1, v))
  const gap = num('car.gap', 20)
  const cards = rows.map((r, index) => {
    const clip = r.clips.find(c => c.parent === group.id && !c.link && PARTICIPATES.has(c.kind) && isActive(c, t))
      ?? r.clips.find(c => c.parent === group.id && !c.link && PARTICIPATES.has(c.kind))!
    // Собственный масштаб карточки без ключей входит в её размер: иначе вписанная карточка уменьшилась бы дважды
    const own = Array.isArray(clip.props.scale?.v) ? (clip.props.scale.v as number[]).map(v => Math.abs(v) || 1) : [1, 1]
    const raw = cardSize(clip, t, fps, size)
    const ribbonHeight = car.seat === 'ribbon' && ['twist', 'helix'].includes(car.form) ? num('car.ribbonWidth', ch) : ch
    const natural = raw ? [raw[0] * own[0], raw[1] * own[1]] : [cw, ch]
    const k = car.seat === 'ribbon' ? ribbonHeight / natural[1] : car.fit === 'height' ? ch / natural[1] : Math.min(cw / natural[0], ch / natural[1])
    return { row: r.id, clip, index, w: natural[0] * k, h: natural[1] * k, fit: k, shown: isVisibleAt(clips, clip, t) && numAt(clip, 'opacity', t, fps, 1) > 0 }
  })
  const anchor = vecAt(group, 'anchor', t, fps)
  const view = mm(rotX(num('car.tilt')), rotY(num('car.turn')))
  const base = place3(anchor, view, 1, [0, 0])
  const pos = positionAt(group, t, fps, n)
  let stackUp: Vec3 = [0, 1, 0]
  const mainStraight = Math.max(0, Math.min(1, num('car.mainStraight'))), mainRotation = vecAt(group, 'car.mainRotation', t, fps)
  const mainAxes = (axes: M3, weight: number): M3 => {
    const flat = straighten(axes, mainStraight * weight)
    return mainRotation.some(v => v !== 0) && weight > 0 ? mm(mm(rotZ(mainRotation[2] * weight), mm(rotY(mainRotation[1] * weight), rotX(mainRotation[0] * weight))), flat) : flat
  }
  const places: CardPlace[] = []
  let path: CarPath | null = null, pitch = Math.max(1, cw + gap), wrap = 0, rest: [number, number] | null = null

  if (isPathForm(car.form)) {
    const ribbon = car.seat === 'ribbon'
    let radius = num('car.radius', 600)
    if ((car.form === 'ring' && car.close || car.form === 'twist') && n) radius = closingRadius(cards.map(c => c.w), gap, car.seat === 'path')
    const span = cards.reduce((a, c) => a + c.w + gap, 0)
    const flex = car.flex && ['line', 'wave'].includes(car.form) ? flexAt(group, t, fps, n) * num('car.flex', 0.6) * ch : 0
    path = (car.form === 'custom' ? customPath(clips, group, t, fps, size) : null) ?? makePath(car.form === 'line' && flex ? 'wave' : car.form, { span, taper: car.form === 'lens' ? num('car.taper', 0.45) : undefined, coverage: num('car.coverage', 140), twists: num('car.twists', 0.5), dir: num('car.dir'), radius, rise: num('car.rise', 500), amp: (car.form === 'line' ? 0 : num('car.amp', 120)) + flex, waveLen: num('car.waveLen', 1600) }) ?? makePath('line', { dir: 0, radius: 1, rise: 0, amp: 0, waveLen: 1 })!
    const T0 = path.at(0).T
    const half = (c: { w: number; h: number }) => ribbon ? c.w / 2
      : car.seat === 'face' ? (car.form === 'line' || car.form === 'wave' ? (c.w * Math.abs(T0[0]) + c.h * Math.abs(T0[1])) / 2 : c.w / 2)
        : path!.half(c.w)
    const halves = cards.map(half)
    // Накопленные места: зазор «Отступ» между краями соседей по длине пути
    const at: number[] = []
    for (let i = 0; i < n; i++) at.push(i ? at[i - 1] + halves[i - 1] + gap + halves[i] : 0)
    const period = n ? at[n - 1] + halves[n - 1] + gap + halves[0] : 0
    pitch = n ? Math.max(1e-6, period / n) : pitch
    const closed = CLOSED_FORMS.includes(car.form), auto = car.motion === 'steps' || car.motion === 'drive'
    const loop = closed || car.loop || (car.motion === 'steps' && car.fitSteps)
    // Сдвиг на «Позицию»: целая — ровно на место соседа, дробная — между местами
    const shiftAt = (q: number) => {
      if (!n) return 0
      const k = Math.floor(q), f = q - k, i = mod(k, n), turns = Math.floor(k / n)
      const a = at[i] + turns * period, b = i + 1 < n ? at[i + 1] + turns * period : (turns + 1) * period
      return a + (b - a) * f
    }
    // Замкнутое и «По кругу»: первая карточка на главном месте. Иначе ряд стоит серединой на главном месте
    const shift = shiftAt(pos) + (loop || !n ? 0 : (at[n - 1] + halves[n - 1] - halves[0]) / 2)
    let center = 0
    wrap = closed ? path.length : loop ? period : 0
    let fadeSeam = false
    if (!closed && loop && n) {
      // Шов «По кругу» уводим за кадр: обёртка не короче видимой части пути плюс карточка
      const seen = visibleSpan(clips, group, t, fps, size, path, base, Math.max(...halves) * 2, period)
      if (seen) {
        const need = seen.b - seen.a + 2 * Math.max(...halves) + gap
        // У короткого ряда нельзя удлинять период автоматики пустыми местами:
        // после последней карточки снова идёт первая. Видимый стык гасим с обеих сторон.
        fadeSeam = auto && period < need
        if (!fadeSeam) {
          wrap = Math.max(period, need)
          center = (seen.a + seen.b) / 2
        }
      }
    }
    const total = n ? at[n - 1] + halves[n - 1] + halves[0] : 0
    rest = closed ? [0, path.length] : wrap > 0 ? [center - wrap / 2, center + wrap / 2] : [-total / 2, total / 2]
    const raw = at.map(a => {
      const s = a - shift
      return wrap > 0 ? center + mod(s - center + wrap / 2, wrap) - wrap / 2 : s
    })
    // Главная карточка крупнее: соседи расступаются на прибавку, зазор остаётся «Отступом»
    const mainScale = num('car.mainScale', 1), near = num('car.mainNear'), tilt = num('car.mainTilt'), shown = num('car.visible')
    const dOf = (s: number) => s / pitch
    const weight = raw.map(s => 1 - smooth(Math.abs(dOf(s))))
    const primaryWeight = Math.max(...weight.filter((_, i) => cards[i].shown), 0)
    const primaryDistance = Math.min(...raw.filter((_, i) => cards[i].shown).map(s => Math.abs(dOf(s))))
    const grow = raw.map((_, i) => (1 + (mainScale - 1) * weight[i]))
    const diff = (a: number, b: number) => wrap > 0 ? mod(a - b + wrap / 2, wrap) - wrap / 2 : a - b
    const expanded = grow.flatMap((v, j) => v === 1 ? [] : [j])
    const s = raw.map((si, i) => {
      let out = si
      for (const j of expanded) if (j !== i) out += Math.sign(diff(si, raw[j])) * (grow[j] - 1) * halves[j]
      return out
    })
    for (let i = 0; i < n; i++) {
      const c = cards[i], pt = path.at(s[i]), d = dOf(s[i])
      let axes: M3 = car.seat === 'face' ? IDENT3 : [pt.T, pt.B, pt.N]
      if (tilt && d) axes = mm(axes, rotY(-Math.sign(d) * tilt * Math.min(Math.abs(d), 1)))
      const main = primaryWeight ? Math.min(1, weight[i] / primaryWeight) : Number.isFinite(primaryDistance) ? 1 - smooth(Math.max(0, Math.abs(d) - primaryDistance)) : 0
      axes = mainAxes(axes, main)
      const p: Vec3 = [pt.p[0], pt.p[1], pt.p[2] - near * weight[i]]
      let opacity = 1
      if (fadeSeam && wrap > 0) opacity *= smooth((wrap / 2 - Math.abs(raw[i])) / (pitch * 0.5))
      if (shown > 0) opacity *= 1 - smooth(Math.abs(d) - (shown / 2 - 0.5))
      const place = finish(c, s[i], halves[i] * grow[i], d, c.fit * grow[i], opacity, [0, 0], p, axes, main)
      if (ribbon) place.ribbon = makeRibbon(path, s[i], c.w * grow[i], place.scale, Math.abs(gap) < 1e-7)
      places.push(place)
    }
  } else {
    const step = place2(car.form, cards, { cw, ch, gap, n, pos, swipe: car.swipe, offset: vecAt(group, 'car.offset', t, fps), pivot: vecAt(group, 'car.fanPivot', t, fps), num })
    const rotate = car.form === 'stack' && mainRotation.some(v => v !== 0) ? mm(rotZ(mainRotation[2]), mm(rotY(mainRotation[1]), rotX(mainRotation[0]))) : null
    if (car.form === 'stack') stackUp = rotate ? mv(view, rotate[1]) : view[1]
    for (const [i, c] of cards.entries()) {
      const q = step[i], axes = car.seat === 'face' && car.form !== 'stack' ? IDENT3 : q.axes
      places.push(finish(c, 0, c.w / 2, q.d, c.fit * q.scale, q.opacity ?? 1, [0, 0], rotate ? mv(rotate, q.p) : q.p, rotate ? mm(rotate, axes) : axes, q.main))
    }
  }

  function finish(c: typeof cards[number], s: number, half: number, d: number, scale: number, opacity: number, bend: [number, number], p: Vec3, axes: M3, main: number): CardPlace {
    const vp = mv(view, p), va = mm(view, axes)
    const pv: Vec3 = [anchor[0] + vp[0], anchor[1] + vp[1], anchor[2] + vp[2]]
    return { row: c.row, clip: c.clip, index: c.index, shown: c.shown && opacity > 0.001, s, half, w: c.w, h: c.h, d, scale, opacity, dim: 1 - mainDim * (1 - Math.max(0, Math.min(1, main))), bend,
      p: pv, axes: va, m: place3(pv, va, scale, [size.width / 2, size.height / 2]) }
  }

  // Очередь строится по местам показа, а не по исходным номерам строк. Скрытые
  // карточки и невидимый хвост стопки не тратят время и не влияют на главную.
  const edge = edgeAt(group, t, fps)
  if (edge) {
    const order = places.filter(c => c.shown)
    if (edge.order === 'main') order.sort((a, b) => Math.abs(a.d) - Math.abs(b.d))
    if (edge.order === 'start' || edge.order === 'end') {
      // На бесконечном ряду первая строка может стоять в середине видимого пути.
      if (path && !path.closed) order.sort((a, b) => a.s - b.s)
    }
    if (edge.order === 'down' || edge.order === 'up') {
      const world = worldMat4(clips, group, t, fps, size), pose = framePose(size)
      const y = (p: Vec3) => toScreen(pose, applyMat4(world, ...p), size).y
      if (car.form === 'helix') {
        // Проекции соседних витков перекрываются. По оси определяем только
        // направление, а внутри витка всегда идём по непрерывной дуге.
        const dy = y(applyMat4(base, 0, -num('car.rise', 500), 0)) - y(anchor)
        order.sort((a, b) => dy < 0 ? b.s - a.s : a.s - b.s)
      } else {
        const heights = new Map(order.map(c => [c, y(c.p)]))
        order.sort((a, b) => heights.get(a)! - heights.get(b)! || a.s - b.s)
      }
    }
    if ((edge.order === 'cw' || edge.order === 'ccw') && path?.closed && order.length) {
      // Знак обхода в кадре меняется, если смотреть с другой стороны кольца.
      const world = worldMat4(clips, group, t, fps, size), pose = framePose(size), loop = path
      const [a, b, c] = [0, 0.25, 0.5].map(f => {
        const p = applyMat4(base, ...loop.at(f * loop.length).p)
        return toScreen(pose, applyMat4(world, ...p), size)
      })
      const cw = (b.x - a.x) * (c.y - a.y) > (b.y - a.y) * (c.x - a.x)
      const sign = cw === (edge.order === 'cw') ? 1 : -1
      const start = edge.start === 'first' ? order[0].s : edge.start === 'last' ? order[order.length - 1].s
        : order.reduce((m, p) => Math.abs(p.d) < Math.abs(m.d) ? p : m).s
      const distance = (p: CardPlace) => mod(sign * (p.s - start), loop.length)
      order.sort((a, b) => distance(a) - distance(b))
    }
    const ranks = new Map(order.map((c, i) => [c, i]))
    for (const c of places) {
      const a = appearanceAt(group, t, fps, ranks.get(c) ?? 0, order.length, edge)
      const tilt = a.turn ? rotY(a.turn) : a.flip ? rotX(a.flip) : null
      const rotation = a.spin ? rotZ(a.spin) : car.form === 'stack' ? tilt : null
      if (rotation) {
        const p = mv(rotation, [c.p[0] - anchor[0], c.p[1] - anchor[1], c.p[2] - anchor[2]])
        c.p = [anchor[0] + p[0], anchor[1] + p[1], anchor[2] + p[2]]
        c.axes = mm(rotation, c.axes)
      } else if (tilt) c.axes = mm(c.axes, tilt)
      if (a.lift) {
        // У вертикального ряда сборка вдоль Y бросила бы карточку прямо на соседку.
        // Подъём идёт поперёк пути, в стопке все карточки едут параллельно.
        const lateral = path ? path.at(c.s).B : null
        const axis = lateral ? mv(view, lateral) : stackUp
        for (let k = 0; k < 3; k++) c.p[k] += axis[k] * a.lift * c.h
      }
      c.p[2] += a.depth * ch
      const margin = Math.max(0, gap) / Math.max(1, c.half * 2)
      c.scale *= path ? Math.min(a.scale, 1 + margin) : a.scale
      c.opacity *= a.opacity
      c.m = place3(c.p, c.axes, c.scale, [size.width / 2, size.height / 2])
    }
  }

  return { group, cards: places, byRow: new Map(places.map(p => [p.row, p])), path, pitch, wrap, base, rest }
}

/** Матрица: точка (ox, oy) ребёнка — в p, оси — axes с масштабом k. */
function place3(p: Vec3, axes: M3, k: number, [ox, oy]: [number, number]): Mat4 {
  const [X, Y, Z] = axes
  return [
    X[0] * k, X[1] * k, X[2] * k, 0,
    Y[0] * k, Y[1] * k, Y[2] * k, 0,
    Z[0] * k, Z[1] * k, Z[2] * k, 0,
    p[0] - (X[0] * ox + Y[0] * oy) * k, p[1] - (X[1] * ox + Y[1] * oy) * k, p[2] - (X[2] * ox + Y[2] * oy) * k, 1,
  ]
}

/** main — насколько карточка главная: 1 — главная, 0 — нет */
interface Placed { p: Vec3; axes: M3; scale: number; d: number; main: number; opacity?: number }
interface FormCtx { cw: number; ch: number; gap: number; n: number; pos: number; swipe: Carousel['swipe']; offset: Vec3; pivot: Vec3; num: (path: string, def?: number) => number }

/** Расклады, которые не путь. */
function place2(form: Carousel['form'], cards: { w: number; h: number; shown: boolean }[], ctx: FormCtx): Placed[] {
  const { cw, ch, n, pos, num } = ctx
  switch (form) {
    case 'stack': {
      const shrink = num('car.shrink', 0.3), fan = num('car.fan', 3), [ox, oy] = ctx.offset
      const straight = Math.max(0, Math.min(1, num('car.mainStraight'))), curve = Math.max(-1, Math.min(1, num('car.fanCurve')))
      const pivot: Vec3 = [ctx.pivot[0] * cw / 2, ctx.pivot[1] * ch / 2, 0]
      const limit = num('car.visible'), last = (limit > 0 ? Math.min(n, Math.max(1, limit)) : n) - 1
      const mid = last / 2, slots = cards.map((_, i) => n > 1 ? mod(i - pos, n) : 0)
      const spreadAt = (depth: number) => curve && last > 0 ? depth - curve * depth * (1 - depth / last) : depth
      const u = n > 1 ? mod(pos, 1) : 0
      const frontAt = (offset: number) => Math.min(...slots.map((_, i) => cards[i].shown ? mod(i - Math.floor(pos) - offset, n) : n), last)
      const first = frontAt(0), next = u ? frontAt(1) : first
      // Плавно выравниваем следующую ещё под верхней. Поворот и сдвиг хвоста
      // зависят лишь от соседних мест, независимо от количества карточек в папке.
      const front = spreadAt(first) + (spreadAt(Math.max(0, next + 1 - u)) - spreadAt(first)) * smooth(u / 0.68)
      return cards.map((_, i) => {
        const place = slots[i], crossing = place > n - 1 && n > 1
        // Переход через шов только в невидимой части жеста. Верхняя не проходит
        // сквозь всю стопку, а следующая спокойно занимает её место.
        const leaving = crossing && u < 0.72
        const depth = leaving ? 0 : Math.min(place, last + 1)
        const spread = spreadAt(Math.min(depth, last)), base = mid * (1 - straight) + front * straight
        const angle = fan * (leaving ? -mid * (1 - straight) : spread - base)
        const scale = (1 - shrink * 0.2) ** depth
        const rotated = pivot[0] || pivot[1] ? mv(rotZ(fan * spread), pivot) : pivot
        const off = pivot[0] || pivot[1] ? mv(rotZ(-fan * base), [pivot[0] - scale * rotated[0], pivot[1] - scale * rotated[1], 0]) : pivot
        const slide = leaving ? smooth(u / 0.7) : 0
        const x = ox * depth + off[0] + cw * slide * (ctx.swipe === 'up' ? 0 : ctx.swipe === 'diagonal' ? 0.62 : 0.85)
        const y = oy * depth + off[1] - ch * slide * (ctx.swipe === 'up' ? 0.85 : ctx.swipe === 'diagonal' ? 0.62 : 0)
        const opacity = leaving ? 1 - smooth((u - 0.39) / 0.29)
          : (crossing ? smooth((u - 0.74) / 0.26) : 1) * (1 - smooth(place - last))
        const main = leaving ? 1 - smooth((u - 0.33) / 0.35) : Math.max(0, 1 - Math.abs(place - (u ? next : first)))
        return { p: [x, y, depth * 2], axes: rotZ(angle), scale: scale * (1 - slide * 0.12), d: leaving ? -u : place, main, opacity }
      })
    }
    case 'sphere': {
      const R = Math.max(1, num('car.radius', 600))
      return cards.map((_, i) => {
        const y = 1 - 2 * (i + 0.5) / Math.max(n, 1), r = Math.sqrt(Math.max(0, 1 - y * y))
        const lon = (i * 137.50776 + pos * 360 / Math.max(n, 1)) * Math.PI / 180
        const u: Vec3 = [r * Math.sin(lon), y, -r * Math.cos(lon)], Z: Vec3 = [-u[0], -u[1], -u[2]]
        const Y = r > 1e-4 ? norm([-u[0] * u[1], 1 - u[1] * u[1], -u[2] * u[1]]) : [0, 0, Math.sign(y)] as Vec3
        return { p: [u[0] * R, u[1] * R, u[2] * R], axes: [cross(Y, Z), Y, Z], scale: 1, d: i - pos, main: Math.max(0, -u[2]) ** 2 }
      })
    }
  }
  return cards.map(() => ({ p: [0, 0, 0], axes: IDENT3, scale: 1, d: 0, main: 1 }))
}

/** Отрезок пути, который попадает в кадр камеры (с запасом на карточку). null — путь не виден. */
function visibleSpan(clips: Clip[], group: GroupClip, t: number, fps: number, size: Size, path: CarPath, base: Mat4, card: number, period: number) {
  const world = worldMat4(clips, group, t, fps, size), pose = framePose(size)
  const m = (p: Vec3) => { const b = applyMat4(base, p[0], p[1], p[2]); return applyMat4(world, b[0], b[1], b[2]) }
  const scale = Math.max(1e-6, Math.cbrt(Math.abs(det3(world))))
  const reach = 3 * Math.max(period, Math.hypot(size.width, size.height) / scale), count = 720
  let a = Infinity, b = -Infinity
  for (let i = 0; i <= count; i++) {
    const s = -reach + 2 * reach * i / count, q = toScreen(pose, m(path.at(s).p), size)
    if (q.depth <= 1) continue
    const pad = card * scale * pose.zoom / q.depth
    if (q.x > -pad && q.x < size.width + pad && q.y > -pad && q.y < size.height + pad) { a = Math.min(a, s); b = Math.max(b, s) }
  }
  return a <= b ? { a, b } : null
}

const det3 = (m: Mat4) => m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2])

/** Средняя скорость по окну успокоения: интеграл производной позиции, без состояния и зависимости от порядка кадров. */
export function flexAt(group: GroupClip, t: number, fps: number, count = 0) {
  const clock = carouselTiming(group, fps)
  if (clock.exit) t = Math.min(t, clock.origin + clock.enter + clock.show)
  const settle = Math.max(0.05, numAt(group, 'car.settle', t, fps, 0.5))
  return Math.tanh((positionAt(group, t, fps, count) - positionAt(group, t - settle, fps, count)) / settle * 0.5)
}
