/// Группы: собрать, разобрать, положить в группу и вынуть, копия и удаление дерева, рост группы под ребёнка.
/// Значения компенсируются через матрицу родителя на текущем кадре, как parenting в AE.
import { useEditor } from '../store/editor'
import { vecAt } from './anim'
import { measureText, textParams } from '../render/text'
import { pickColor } from './objectColors'
import { baseSize, clipEnd, cloneClip, newGroupClip, newId } from './project'
import { IDENT4, applyDir, applyMat4, eulerOf, invMat4, mulMat4, parentMat4, rotation3, worldMat4, type Mat4 } from './transform'
import { normalize, rehome, siblingRows, trackIds, trackIndex } from './tracks'
import { ancestors, effectiveLocked, growParents, withDescendants } from './tree'
import { frameStart } from './timecode'
import type { Clip, Prop, Vec3 } from './types'

const st = () => useEditor.getState()
const fps = () => st().project.fps || 30

// ---------------- компенсация трансформа ----------------

/**
 * Как меняются значения, если родитель слоя сменился: D = (новый родитель)⁻¹ · (старый родитель).
 * Позиция и точка цели идут через D целиком, ручки траектории — без сдвига. Масштаб — по длине осей D.
 * Итоговый поворот считается на текущем кадре, а его разница прибавляется ко всем ключам.
 */
function compensate(c: Clip, D: Mat4, t: number): Clip {
  if (!c.props.position) return c
  const pointOf = (v: Vec3): Vec3 => applyMat4(D, v[0], v[1], v[2])
  const dirOf = (v: Vec3): Vec3 => applyDir(D, v[0], v[1], v[2])
  const sx = Math.hypot(D[0], D[1], D[2])
  const sy = Math.hypot(D[4], D[5], D[6])
  const sz = Math.hypot(D[8], D[9], D[10])
  const mapVec = (p: Prop): Prop => ({
    v: pointOf(p.v as Vec3),
    keys: p.keys.map((k) => ({ ...k, v: pointOf(k.v as Vec3), path: k.path && { in: dirOf(k.path.in), out: dirOf(k.path.out) } })),
  })
  const props: Clip['props'] = { ...c.props, position: mapVec(c.props.position) }
  if (c.props.target) props.target = mapVec(c.props.target)
  if (c.props.scale && (Math.abs(sx - 1) > 1e-9 || Math.abs(sy - 1) > 1e-9 || Math.abs(sz - 1) > 1e-9)) {
    const scaled = (v: Vec3): Vec3 => [v[0] * sx, v[1] * sy, v[2] * sz]
    const p = c.props.scale
    props.scale = { v: scaled(p.v as Vec3), keys: p.keys.map((k) => ({ ...k, v: scaled(k.v as Vec3) })) }
  }
  const rot = c.props.rotation
  if (rot) {
    // Поворот D без масштаба
    const d3 = [D[0] / sx, D[1] / sx, D[2] / sx, D[4] / sy, D[5] / sy, D[6] / sy, D[8] / sz, D[9] / sz, D[10] / sz]
    const same = d3.every((v, i) => Math.abs(v - (i % 4 === 0 ? 1 : 0)) < 1e-9)
    let off: Vec3 = [0, 0, 0]
    if (!same) {
      const cur = vecAt(c, 'rotation', t, fps())
      const r = rotation3(cur[0], cur[1], cur[2])
      const o = new Array(9)
      for (let col = 0; col < 3; col++) for (let row = 0; row < 3; row++) o[col * 3 + row] = d3[row] * r[col * 3] + d3[row + 3] * r[col * 3 + 1] + d3[row + 6] * r[col * 3 + 2]
      const e = eulerOf(o)
      // Без целых оборотов: у вращающегося на 720° слоя числа не должны прыгать
      const wrap = (d: number) => d - 360 * Math.round(d / 360)
      off = [wrap(e[0] - cur[0]), wrap(e[1] - cur[1]), wrap(e[2] - cur[2])]
    }
    if (off.some((v) => Math.abs(v) > 1e-9)) {
      const turned = (v: Vec3): Vec3 => [v[0] + off[0], v[1] + off[1], v[2] + off[2]]
      props.rotation = { v: turned(rot.v as Vec3), keys: rot.keys.map((k) => ({ ...k, v: turned(k.v as Vec3) })) }
    }
  }
  return { ...c, props }
}

/** Сменить родителя с компенсацией: на текущем кадре слой остаётся там же, где был. Анимация родителя не запекается. */
function withParent(clips: Clip[], c: Clip, parent: string | null, track: string, t: number): Clip {
  const f = fps()
  const oldP = parentMat4(clips, c, t, f)
  const np = parent ? clips.find((x) => x.id === parent) : undefined
  const newP = np ? worldMat4(clips, np, t, f) : IDENT4
  const inv = invMat4(newP)
  const out = inv ? compensate(c, mulMat4(inv, oldP), t) : c
  return { ...out, parent, track }
}

// ---------------- дерево во времени ----------------

/** Сдвинуть группы и клипы вместе с содержимым. */
export function shiftTrees(clips: Clip[], ids: Iterable<string>, d: number): Clip[] {
  const q = (t: number) => Math.round(t * fps()) / fps()
  const moved = new Set<string>()
  const { byId } = trackIndex(clips)
  for (const id of ids) {
    const c = byId.get(id)
    if (!c) continue
    for (const x of withDescendants(clips, c)) moved.add(x.id)
  }
  return clips.map((c) => (moved.has(c.id) ? { ...c, start: q(c.start + d) } : c))
}

// ---------------- копия дерева ----------------

/**
 * Копия клипа со всем содержимым: новые id, новые строки содержимого, новые родители, новые цвета.
 * Возвращает все новые клипы (корень последний) и соответствие старых id новым.
 */
export function cloneTree(all: Clip[], root: Clip, opts: { start?: number; track?: string; parent?: string | null; name?: string } = {}) {
  const list = withDescendants(all, root)
  const dt = opts.start === undefined ? 0 : opts.start - root.start
  const ids = new Map<string, string>()
  for (const c of list) ids.set(c.id, newId(c.kind[0]))
  const tracks = new Map<string, string>()
  const out: Clip[] = []
  const pool = [...all]
  for (const c of list) {
    const isRoot = c.id === root.id
    let track = opts.track ?? root.track
    if (!isRoot) {
      if (!tracks.has(c.track)) tracks.set(c.track, newId('k'))
      track = tracks.get(c.track)!
    }
    const near = out.filter((x) => x.track === track || x.parent === (c.parent ? ids.get(c.parent) : undefined))
    const color = pickColor(pool, near)
    const copy = cloneClip<Clip>(c, {
      id: ids.get(c.id),
      start: c.start + dt,
      track,
      parent: isRoot ? (opts.parent === undefined ? root.parent : opts.parent) : (ids.get(c.parent!) ?? null),
      color,
      name: isRoot && opts.name ? opts.name : c.name,
    } as Partial<Clip>)
    out.push(copy)
    pool.push(copy)
  }
  return { clips: out, ids }
}

// ---------------- собрать и разобрать ----------------

/** Новый пустой слой: группа без содержимого, над выделенным (или поверх всех). */
export function addEmptyLayer() {
  const s = st()
  const f = fps()
  const start = frameStart(s.time, f)
  const g = newGroupClip(s.project, start, { name: 'Пустой слой' })
  s.addClip(g)
  return g.id
}

/** Размер слоя при масштабе 100% в момент t, пиксели проекта. */
function layerSize(c: Clip, t: number): { w: number; h: number } | null {
  const s = st()
  const f = fps()
  if (c.kind === 'video' || c.kind === 'image') {
    const a = s.assets[c.assetId]
    return a ? baseSize(a, s.project) : null
  }
  if (c.kind === 'text') return measureText(c, textParams(c, t, f))
  if (c.kind === 'shape') {
    const v = vecAt(c, 'size', t, f)
    return { w: v[0], h: v[1] }
  }
  return null
}

/** Середина содержимого в координатах родителя на текущем кадре, с глубиной: от матриц слоёв и их размеров. */
function contentCenter(clips: Clip[], list: Clip[], parent: string | null, t: number): Vec3 {
  const f = fps()
  const lo: Vec3 = [Infinity, Infinity, Infinity]
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity]
  const np = parent ? clips.find((x) => x.id === parent) : undefined
  const inv = (np && invMat4(worldMat4(clips, np, t, f))) || IDENT4
  const add = (m: Mat4, x: number, y: number) => {
    const w = applyMat4(m, x, y, 0)
    const l = applyMat4(inv, w[0], w[1], w[2])
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i], l[i])
      hi[i] = Math.max(hi[i], l[i])
    }
  }
  const walk = (c: Clip) => {
    if (c.kind === 'group') {
      for (const k of trackIndex(clips).kids.get(c.id) ?? []) walk(k)
      return
    }
    const sz = layerSize(c, t)
    if (!sz) return
    const m = worldMat4(clips, c, t, f)
    add(m, -sz.w / 2, -sz.h / 2)
    add(m, sz.w / 2, -sz.h / 2)
    add(m, sz.w / 2, sz.h / 2)
    add(m, -sz.w / 2, sz.h / 2)
  }
  for (const c of list) walk(c)
  if (hi[0] < lo[0]) return [st().project.width / 2, st().project.height / 2, 0]
  return [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2]
}

/** ⌘G: группа из выделенных объектов. Позиция — центр рамки содержимого, поворот 0, масштаб 100%. На текущем кадре ничего не сдвигается. */
export function groupSelection(): string | null {
  const s = st()
  const idx = trackIndex(s.clips)
  const picked = s.selection.map((id) => idx.byId.get(id)).filter((c): c is Clip => !!c && !effectiveLocked(s.clips, c))
  // Если вместе с группой выделено что-то внутри неё — берём только саму группу
  const set = new Set(picked.map((c) => c.id))
  const tops = picked.filter((c) => !ancestors(s.clips, c).some((a) => set.has(a.id)))
  if (!tops.length) return null
  // Порядок в стопке сохраняется; группа встаёт на место верхнего объекта
  const order = new Map(s.clips.map((c, i) => [c.id, i]))
  tops.sort((a, b) => order.get(a.id)! - order.get(b.id)!)
  const top = tops[tops.length - 1]
  const parent = top.parent
  const t = frameStart(s.time, fps()) + 1e-6
  const center = contentCenter(s.clips, tops, parent, t)
  const start = Math.min(...tops.map((c) => c.start))
  const end = Math.max(...tops.map(clipEnd))
  // Строка группы — новая, сразу над строкой верхнего объекта
  const groupTrack = newId('k')
  const group = newGroupClip(s.project, start, { duration: end - start, track: groupTrack, parent, name: 'Группа', color: pickColor(s.clips, s.clips.filter((c) => c.track === top.track)) }, { position: center })
  // Строки содержимого: строка, целиком ушедшая в группу, остаётся той же; иначе ушедшие объекты получают новую
  const trackOf = new Map<string, string>()
  const newTrack = (old: string) => {
    let id = trackOf.get(old)
    if (!id) {
      const whole = s.clips.filter((c) => c.track === old).every((c) => set.has(c.id))
      id = whole ? old : newId('k')
      trackOf.set(old, id)
    }
    return id
  }
  const withG = [...s.clips, group]
  const moved = new Map<string, Clip>()
  for (const c of tops) moved.set(c.id, withParent(withG, c, group.id, newTrack(c.track), t))
  const mapped = withG.map((c) => moved.get(c.id) ?? c)
  // Порядок строк верхнего уровня: группа — там, где была строка верхнего объекта
  const sibs = siblingRows(s.clips, top.track).map((r) => r.id)
  const rank = sibs.flatMap((id) => (id === top.track ? [id, groupTrack] : [id]))
  const out = fixColors(normalize(mapped, [...rank, ...tops.map((c) => trackOf.get(c.track)!)]), tops.map((c) => c.id))
  useEditor.setState({ clips: out, selection: [group.id], keySelection: new Set() })
  return group.id
}

/** Положить клипы в группу, сохранив исходные строки и их порядок. */
export function moveIntoGroup(ids: string[], groupId: string): boolean {
  const s = st()
  const g = trackIndex(s.clips).byId.get(groupId)
  if (g?.kind !== 'group' || effectiveLocked(s.clips, g)) return false
  return reparentClips(ids, groupId, { above: trackIds(s.clips).at(-1) ?? null })
}

/** Вынуть клип на уровень выше или положить в другую группу: на заданную строку или на новую над заданной. */
export function reparentTo(id: string, parent: string | null, place: { track: string } | { above: string | null }): boolean {
  return reparentClips([id], parent, place)
}

/** Один снимок для компенсации всех слоёв: промежуточные родители не влияют на следующий слой. */
export function reparentClips(ids: string[], parent: string | null | ((c: Clip) => string | null), place: { track: string } | { above: string | null }): boolean {
  const s = st()
  const set = new Set(ids)
  const picked = s.clips.filter((c) => set.has(c.id) && !effectiveLocked(s.clips, c))
  const tops = picked.filter((c) => !ancestors(s.clips, c).some((a) => picked.some((x) => x.id === a.id)))
  if (!tops.length) return false
  const parentOf = (c: Clip) => typeof parent === 'function' ? parent(c) : parent
  if (tops.some((c) => {
    const p = s.clips.find((x) => x.id === parentOf(c))
    return p && (effectiveLocked(s.clips, p) || tops.some((x) => x.id === p.id || ancestors(s.clips, p).some((a) => a.id === x.id)))
  })) return false
  const moving = new Set(tops.map((c) => c.id))
  const t = frameStart(s.time, fps()) + 1e-6
  const tracks = new Map<string, string>()
  for (const c of tops) if (!tracks.has(c.track)) {
    const whole = s.clips.filter((x) => x.track === c.track).every((x) => moving.has(x.id))
    tracks.set(c.track, 'track' in place ? place.track : whole ? c.track : newId('k'))
  }
  let out = s.clips.map((c) => {
    if (!moving.has(c.id)) return c
    const p = parentOf(c), track = tracks.get(c.track)!
    return p === c.parent ? { ...c, track } : withParent(s.clips, c, p, track, t)
  })
  for (const c of tops) if (c.kind === 'group') out = rehome(out, c.id)
  if ('above' in place) {
    const order = trackIds(s.clips)
    const at = place.above ? order.indexOf(place.above) + 1 : 0
    const added = [...tracks.values()]
    const before = order.slice(0, at).filter((id) => !added.includes(id))
    const after = order.slice(at).filter((id) => !added.includes(id))
    out = normalize(out, [...before, ...added, ...after])
  } else out = normalize(out, trackIds(s.clips))
  for (const c of tops) out = growParents(out, c.id, fps())
  useEditor.setState({ clips: fixColors(out, moving) })
  return true
}

/** Вынуть клипы из их групп на уровень выше: новая строка прямо над строкой группы. */
export function takeOutOfGroup(ids: string[]) {
  for (const id of ids) {
    const s = st()
    const c = s.clips.find((x) => x.id === id)
    const g = c?.parent ? s.clips.find((x) => x.id === c.parent) : undefined
    if (c && g) reparentTo(id, g.parent, { above: g.track })
  }
}

/** ⇧⌘G: разгруппировать. Содержимое остаётся на месте на текущем кадре, анимация самой группы не запекается. */
export function ungroupSelection(): boolean {
  const s = st()
  const idx = trackIndex(s.clips)
  const groups = s.selection.map((id) => idx.byId.get(id)).filter((c): c is Clip => c?.kind === 'group' && !c.locked)
  if (!groups.length) return false
  let clips = s.clips
  const t = frameStart(s.time, fps()) + 1e-6
  const selected: string[] = []
  for (const g of groups) {
    const kids = trackIndex(clips).kids.get(g.id) ?? []
    const parts = clips.filter((c) => c.track === g.track)
    const sharedKids = parts.length > 1
    // Строки содержимого встают на место строки группы
    const tracks = new Map<string, string>()
    const moved = new Map<string, Clip>()
    for (const k of kids) {
      if (!tracks.has(k.track)) tracks.set(k.track, sharedKids ? newId('k') : k.track)
      moved.set(k.id, withParent(clips, k, g.parent, tracks.get(k.track)!, t))
      selected.push(k.id)
    }
    const sibs = siblingRows(clips, g.track).map((r) => r.id)
    const keep = parts.length > 1
    const rank = sibs.flatMap((id) => (id === g.track ? [...tracks.values(), ...(keep ? [id] : [])] : [id]))
    clips = clips.filter((c) => c.id !== g.id).map((c) => moved.get(c.id) ?? c)
    clips = normalize(clips, rank)
  }
  useEditor.setState({ clips, selection: selected, keySelection: new Set() })
  return true
}

/** Соседи объекта по строке и по группе: у них должны быть другие цвета. */
export function neighborsOf(clips: Clip[], c: Clip) {
  return clips.filter((x) => x.id !== c.id && (x.track === c.track || (c.parent && x.parent === c.parent)))
}

/** Объект попал на новое место, а там уже есть такой цвет — берёт другой: объекты строки и группы различаются по цвету. */
export function fixColors(clips: Clip[], ids: Iterable<string>): Clip[] {
  let out = clips
  for (const id of ids) {
    const c = out.find((x) => x.id === id)
    if (!c) continue
    const near = neighborsOf(out, c)
    if (!near.some((x) => x.color === c.color)) continue
    const color = pickColor(out, near)
    out = out.map((x) => (x.id === id ? { ...x, color } : x))
  }
  return out
}
