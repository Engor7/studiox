/// Буква как след пера. Шрифт хранит только контур, поэтому росчерки восстанавливаются по силуэту:
/// ось штриха (утоньшение), граф оси, прямые продолжения на перекрёстках, порядок и направление руки.
/// Результат — поле «на какой длине пути перо накрыло этот пиксель»: показать букву до длины s — оставить пиксели с меньшим значением.
import type { P2 } from './bezier'

export interface PenLetter {
  /** Длина пути пера, пиксели разбора. Отрывы длины не занимают. */
  length: number
  /** Длина пути, на которой перо накрыло пиксель; у пустых пикселей — тоже, по ближайшему штриху. */
  at: Float32Array
  /** Точки пути для скорости: длина, кривизна (1/пиксель), подъём пера перед точкой (пиксели, −1 — его не было). */
  path: { s: number; bend: number; lift: number }[]
  /** Касания пера подряд: x, y, радиус, длина пути. По ним тем же движением ведётся обводка — просто более широким пером. */
  touches: Float32Array
  start: P2
  end: P2
}

interface Edge { a: number; b: number; px: P2[]; length: number; dead?: boolean }
interface Node { x: number; y: number; r: number }
/** free — конец ни к чему не примыкает. */
interface Stroke { pts: P2[]; closed: boolean; free: [boolean, boolean]; minX: number }

const dist = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1])
const lengthOf = (p: P2[]) => { let n = 0; for (let i = 1; i < p.length; i++) n += dist(p[i - 1], p[i]); return n }
/** Точка на расстоянии d от начала ломаной. */
function along(p: P2[], d: number): P2 {
  for (let i = 1; i < p.length; i++) {
    const n = dist(p[i - 1], p[i])
    if (d <= n) { const k = n ? d / n : 0; return [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * k, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * k] }
    d -= n
  }
  return p[p.length - 1]
}

/** Расстояние до края силуэта: два прохода с ходом коня, ошибка до 2%. */
function distances(ink: Uint8Array, w: number, h: number) {
  const d = new Float32Array(w * h), K = Math.SQRT2, N = Math.sqrt(5)
  for (let i = 0; i < d.length; i++) d[i] = ink[i] ? 1e6 : 0
  for (let y = 2; y < h - 2; y++) for (let x = 2, i = y * w + 2; x < w - 2; x++, i++) if (d[i]) {
    d[i] = Math.min(d[i], d[i - 1] + 1, d[i - w] + 1, d[i - w - 1] + K, d[i - w + 1] + K, d[i - 2 * w - 1] + N, d[i - 2 * w + 1] + N, d[i - w - 2] + N, d[i - w + 2] + N)
  }
  for (let y = h - 3; y >= 2; y--) for (let x = w - 3, i = y * w + x; x >= 2; x--, i--) if (d[i]) {
    d[i] = Math.min(d[i], d[i + 1] + 1, d[i + w] + 1, d[i + w + 1] + K, d[i + w - 1] + K, d[i + 2 * w + 1] + N, d[i + 2 * w - 1] + N, d[i + w + 2] + N, d[i + w - 2] + N)
  }
  return d
}

/** Связные области значения v. Возвращает номера (с единицы) и площади. */
function regions(a: Uint8Array, v: number, w: number, h: number) {
  const id = new Int32Array(w * h), area = [0], stack: number[] = []
  // Чернила связаны и по диагонали, пустота — только по сторонам
  const step = v ? [1, -1, w, -w, w + 1, w - 1, -w + 1, -w - 1] : [1, -1, w, -w]
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== v || id[i]) continue
    const n = area.length
    area.push(0)
    id[i] = n
    stack.push(i)
    while (stack.length) {
      const j = stack.pop()!
      area[n]++
      const x = j % w
      for (const s of step) {
        const k = j + s
        if (k < 0 || k >= a.length || a[k] !== v || id[k] || Math.abs(k % w - x) > 1) continue
        id[k] = n
        stack.push(k)
      }
    }
  }
  return { id, area }
}

/** Утоньшение Чжана–Суэня и снятие лишних пикселей ступенек: у обычной точки оси остаётся ровно два соседа. */
function thin(ink: Uint8Array, w: number) {
  const a = ink.slice()
  let live: number[] = []
  for (let i = 0; i < a.length; i++) if (a[i]) live.push(i)
  for (let removed = 1; removed;) {
    removed = 0
    for (const pass of [0, 1]) {
      const kill: number[] = []
      for (const i of live) {
        if (!a[i]) continue
        const n = a[i - w], ne = a[i - w + 1], e = a[i + 1], se = a[i + w + 1], s = a[i + w], sw = a[i + w - 1], we = a[i - 1], nw = a[i - w - 1]
        const count = n + ne + e + se + s + sw + we + nw
        if (count < 2 || count > 6) continue
        const turns = +(!n && !!ne) + +(!ne && !!e) + +(!e && !!se) + +(!se && !!s) + +(!s && !!sw) + +(!sw && !!we) + +(!we && !!nw) + +(!nw && !!n)
        if (turns !== 1) continue
        if (pass ? (n && e && we) || (n && s && we) : (n && e && s) || (e && s && we)) continue
        kill.push(i)
      }
      for (const i of kill) a[i] = 0
      removed += kill.length
    }
    live = live.filter(i => a[i])
  }
  for (const i of live) {
    const n = a[i - w], e = a[i + 1], s = a[i + w], we = a[i - 1]
    if ((n && e && !s && !we && !a[i + w - 1]) || (e && s && !n && !we && !a[i - w - 1]) || (s && we && !n && !e && !a[i - w + 1]) || (we && n && !e && !s && !a[i + w + 1])) a[i] = 0
  }
  return { axis: a, live: live.filter(i => a[i]) }
}

/** Граф оси: узлы — сросшиеся перекрёстки, рёбра — цепочки пикселей. b = −1 — свободный конец; a = b = −2 — замкнутая цепочка. */
function graph(axis: Uint8Array, live: number[], d: Float32Array, w: number) {
  const around = [1, -1, w, -w, w + 1, w - 1, -w + 1, -w - 1]
  const near = (i: number) => around.map(s => i + s).filter(k => axis[k])
  const owner = new Int32Array(axis.length).fill(-1), nodes: Node[] = [], edges: Edge[] = [], used = new Uint8Array(axis.length)
  const at = (i: number): P2 => [i % w + 0.5, Math.floor(i / w) + 0.5]
  for (const i of live) {
    if (owner[i] >= 0 || near(i).length < 3) continue
    const stack = [i], cluster: number[] = []
    owner[i] = nodes.length
    while (stack.length) {
      const j = stack.pop()!
      cluster.push(j)
      for (const k of near(j)) if (owner[k] < 0 && near(k).length >= 3) { owner[k] = nodes.length; stack.push(k) }
    }
    const pts = cluster.map(at)
    nodes.push({ x: pts.reduce((s, p) => s + p[0], 0) / pts.length, y: pts.reduce((s, p) => s + p[1], 0) / pts.length, r: Math.max(...cluster.map(j => d[j])) })
  }
  const walk = (from: number, first: number, a: number) => {
    const px = [first]
    let prev = from, cur = first, b = -1
    used[cur] = 1
    for (;;) {
      const next = near(cur).filter(k => k !== prev && !(used[k] && owner[k] < 0))
      const hub = next.find(k => owner[k] >= 0 && !(px.length === 1 && owner[k] === a))
      if (hub !== undefined) { b = owner[hub]; break }
      const on = next.find(k => owner[k] < 0)
      if (on === undefined) break
      prev = cur
      cur = on
      used[cur] = 1
      px.push(cur)
    }
    const pts = px.map(at)
    edges.push({ a, b, px: pts, length: lengthOf(pts) })
  }
  for (const i of live) if (owner[i] >= 0) for (const k of near(i)) if (owner[k] < 0 && !used[k]) walk(i, k, owner[i])
  for (const i of live) if (owner[i] < 0 && !used[i] && near(i).length <= 1) walk(-1, i, -1)
  for (const i of live) if (owner[i] < 0 && !used[i]) {
    walk(-1, i, -2)
    edges[edges.length - 1].b = -2
  }
  // Ребро в один-два пикселя, вернувшееся в свой же перекрёсток, — артефакт утоньшения
  return { nodes, edges: edges.filter(e => !(e.a >= 0 && e.a === e.b && e.length < 4)) }
}

/** Цельные росчерки: короткие усики к углам убраны, на перекрёстках перо идёт туда, куда ведёт направление. */
function strokesOf(nodes: Node[], edges: Edge[], d: Float32Array, w: number): Stroke[] {
  const tip = (p: P2) => d[Math.floor(p[1]) * w + Math.floor(p[0])] ?? 0
  for (let round = 0; round < 2; round++) for (const e of edges) {
    if (e.dead || (e.a >= 0) === (e.b >= 0) || e.a === -2) continue
    const free = e.b < 0 ? e.px[e.px.length - 1] : e.px[0], n = nodes[Math.max(e.a, e.b)]
    // Настоящий штрих выступает за круг перекрёстка, усик к углу или засечке едва за него выходит
    if (Math.hypot(free[0] - n.x, free[1] - n.y) + tip(free) - n.r < 0.75 * n.r + 1) e.dead = true
  }
  // Перекрёсток толстых штрихов распадается на два рядом: считаем их одним
  const root = nodes.map((_, i) => i)
  const find = (i: number): number => root[i] === i ? i : find(root[i])
  for (const e of edges) if (!e.dead && e.a >= 0 && e.b >= 0 && find(e.a) !== find(e.b) && e.length < Math.max(nodes[e.a].r, nodes[e.b].r) * 1.1) {
    root[find(e.b)] = find(e.a)
    e.dead = true
  }
  type End = { e: Edge; side: 0 | 1; dir: P2 }
  const hubs = new Map<number, End[]>()
  const live = edges.filter(e => !e.dead)
  for (const e of live) for (const side of [0, 1] as const) {
    const id = side ? e.b : e.a
    if (id < 0) continue
    const key = find(id), r = nodes[id].r, px = side ? [...e.px].reverse() : e.px
    const p = along(px, Math.min(e.length * 0.3, r * 0.8)), q = along(px, Math.min(e.length, r * 2.4 + 4)), n = dist(p, q) || 1
    hubs.set(key, [...(hubs.get(key) ?? []), { e, side, dir: [(q[0] - p[0]) / n, (q[1] - p[1]) / n] }])
  }
  const joined = new Map<string, { e: Edge; side: 0 | 1 }>()
  const ids = new Map(live.map((e, i) => [e, i]))
  const keyOf = (v: { e: Edge; side: 0 | 1 }) => `${ids.get(v.e)}:${v.side}`
  for (const ends of hubs.values()) {
    const pairs: { i: number; j: number; cost: number }[] = []
    for (let i = 0; i < ends.length; i++) for (let j = i + 1; j < ends.length; j++) {
      const cos = -(ends[i].dir[0] * ends[j].dir[0] + ends[i].dir[1] * ends[j].dir[1])
      pairs.push({ i, j, cost: Math.acos(Math.max(-1, Math.min(1, cos))) })
    }
    const taken = new Set<number>()
    for (const p of pairs.sort((a, b) => a.cost - b.cost)) {
      if (taken.has(p.i) || taken.has(p.j) || (ends.length > 2 && p.cost > Math.PI / 3.2)) continue
      taken.add(p.i); taken.add(p.j)
      joined.set(keyOf(ends[p.i]), ends[p.j])
      joined.set(keyOf(ends[p.j]), ends[p.i])
    }
  }
  const out: Stroke[] = [], done = new Set<Edge>()
  const hub = (e: Edge, side: 0 | 1): P2[] => { const id = side ? e.b : e.a; return id < 0 ? [] : [[nodes[id].x, nodes[id].y]] }
  const build = (first: Edge, side: 0 | 1) => {
    // side — конец, с которого входим; у свободного входа перо начинает от центра перекрёстка
    const pts: P2[] = joined.has(`${ids.get(first)}:${side}`) ? [] : hub(first, side)
    const free: [boolean, boolean] = [!pts.length, true]
    let e = first, from = side, closed = first.a === -2
    for (;;) {
      done.add(e)
      pts.push(...(from ? [...e.px].reverse() : e.px))
      const to = (from ? 0 : 1) as 0 | 1, next = joined.get(`${ids.get(e)}:${to}`)
      if (!next) { const end = hub(e, to); pts.push(...end); free[1] = !end.length; break }
      if (done.has(next.e)) { closed = true; break }
      e = next.e
      from = next.side
    }
    out.push({ pts, closed, free, minX: Math.min(...pts.map(p => p[0])) })
  }
  for (const e of live) if (!done.has(e)) for (const side of [0, 1] as const) if (!done.has(e) && !joined.has(`${ids.get(e)}:${side}`)) build(e, side)
  for (const e of live) if (!done.has(e)) build(e, 0)
  return out
}

/** Сглаживание пиксельной цепочки скользящим средним, концы на месте. */
function smooth(p: P2[], half: number, closed: boolean): P2[] {
  let out = p
  for (let pass = 0; pass < 2; pass++) {
    const src = out, n = src.length
    out = src.map((_, i) => {
      const k = closed ? Math.min(half, Math.floor((n - 1) / 2)) : Math.min(half, i, n - 1 - i)
      let x = 0, y = 0
      for (let j = -k; j <= k; j++) { const q = src[((i + j) % n + n) % n]; x += q[0]; y += q[1] }
      return [x / (2 * k + 1), y / (2 * k + 1)]
    })
  }
  return out
}

/**
 * Печатный угол: вниз идёт стойка, вбок — перекладина или овал. side = 1 — вправо («р», «П», «Е», «5»), −1 — влево («а», «g», «9»).
 * Рукой это два движения из одной точки, а не подъём по стойке. Вершины «л», «м», «А» сюда не попадают: обе ноги круто вниз.
 * bottom — нижний угол замкнутого контура («Ь», «D»), там овал приходит к стойке.
 */
function cornerAt(p: P2[], em: number, side: 1 | -1, bottom = false) {
  const d = em * 0.12, n = lengthOf(p), reach = Math.ceil(d * 1.5)
  let total = 0, best = -1, sharp = Math.PI * 0.72
  for (let i = 1; i < p.length; i++) {
    total += dist(p[i - 1], p[i])
    if (total < d || total > n - d) continue
    const back = p.slice(Math.max(0, i - reach), i + 1).reverse(), ahead = p.slice(i, i + reach + 1)
    const legs = (k: number) => [back, ahead].map(v => { const q = along(v, k); return Math.atan2((q[1] - p[i][1]) * (bottom ? -1 : 1), (q[0] - p[i][0]) * side) })
    const [u, v] = legs(d), down = Math.max(u, v), across = Math.min(u, v)
    if (Math.abs(down - Math.PI / 2) > 0.6 || Math.abs(across) > 0.6 || down - across > sharp) continue
    // У маленького круглого овала такой поворот набегает дугой: настоящий угол виден и вблизи
    const [u2, v2] = legs(d / 2)
    if (Math.abs(u2 - v2) > Math.PI * 0.78) continue
    // Слева от угла овал и петля «е», хвостик «С»: угол там — только над прямой стойкой
    if (side < 0) {
      const leg = u > v ? p.slice(0, i + 1).reverse() : p.slice(i), q = along(leg, em * 0.34)
      if (Math.atan2(q[1] - p[i][1], Math.abs(q[0] - p[i][0])) < 0.95 || dist(q, p[i]) < em * 0.31) continue
    }
    sharp = down - across
    best = i
  }
  return best
}
function atCorners(s: Stroke, em: number): Stroke[] {
  const part = (pts: P2[], free: Stroke['free'] = [true, true]): Stroke => ({ pts, closed: false, free, minX: Math.min(...pts.map(p => p[0])) })
  if (!s.closed) {
    for (const side of [1, -1] as const) {
      const i = cornerAt(s.pts, em, side)
      if (i > 0) return [...atCorners(part(s.pts.slice(0, i + 1), [s.free[0], true]), em), ...atCorners(part(s.pts.slice(i), [true, s.free[1]]), em)]
    }
    return [s]
  }
  // Контур замкнут: угол ищется и на стыке начала с концом
  const i = cornerAt([...s.pts, ...s.pts], em, 1)
  if (i < 0) return [s]
  const k = i % s.pts.length, turned = [...s.pts.slice(k), ...s.pts.slice(0, k + 1)]
  const ahead = along(turned, em * 0.12), pts = ahead[1] - turned[0][1] > ahead[0] - turned[0][0] ? turned : turned.reverse()
  const j = cornerAt(pts, em, 1, true)
  return j < 0 ? [part(pts)] : [part(pts.slice(0, j + 1)), part(pts.slice(j))]
}

/** В слившейся области ось сползает к соседнему штриху. Путь через неё — плавная дуга между чистыми участками по их направлениям. */
function bridge(pts: P2[], merged: boolean[], pad: number, step: number) {
  const look = Math.max(4, Math.round(pad * 1.5)), clean = [...pts]
  for (let i = 0; i < pts.length; i++) {
    if (!merged[i]) continue
    let j = i
    while (j + 1 < pts.length && merged.slice(j + 1, j + 2 + pad * 2).some(Boolean)) j++
    const a = i - pad, b = j + pad
    i = j
    if (a < look || b > pts.length - 1 - look || (b - a) * step > Math.max(24, pad * 16)) continue
    const A = clean[a], B = clean[b], n = dist(A, B), from = dist(clean[a - look], A) || 1, to = dist(B, clean[b + look]) || 1
    const u: P2 = [(A[0] - clean[a - look][0]) / from * n, (A[1] - clean[a - look][1]) / from * n], v: P2 = [(clean[b + look][0] - B[0]) / to * n, (clean[b + look][1] - B[1]) / to * n]
    for (let k = a + 1; k < b; k++) {
      const t = (k - a) / (b - a), t2 = t * t, t3 = t2 * t, h = [2 * t3 - 3 * t2 + 1, t3 - 2 * t2 + t, 3 * t2 - 2 * t3, t3 - t2]
      pts[k] = [h[0] * A[0] + h[1] * u[0] + h[2] * B[0] + h[3] * v[0], h[0] * A[1] + h[1] * u[1] + h[2] * B[1] + h[3] * v[1]]
    }
  }
}

/** Рука ведёт вниз и вправо. Плюс — направление от a к b естественное. */
const natural = (a: P2, b: P2) => (b[0] - a[0]) + 0.85 * (b[1] - a[1])

/** Порядок и направление: слева направо, с ближайшего к перу конца; знаки над и под буквой — последними. */
function order(groups: { strokes: Stroke[]; mark: boolean; minX: number }[], em: number) {
  const out: P2[][] = []
  let pen: P2 | null = null
  for (const g of groups.sort((a, b) => Number(a.mark) - Number(b.mark) || a.minX - b.minX)) {
    const rest = g.strokes.map(s => {
      if (s.closed) {
        // Овал: с верхней точки против часовой стрелки
        let top = 0, area = 0
        s.pts.forEach((p, i) => { if (p[1] - 0.25 * p[0] < s.pts[top][1] - 0.25 * s.pts[top][0]) top = i; const q = s.pts[(i + 1) % s.pts.length]; area += p[0] * q[1] - q[0] * p[1] })
        const turned = [...s.pts.slice(top), ...s.pts.slice(0, top + 1)]
        return { ...s, pts: area > 0 ? turned.reverse() : turned }
      }
      // Одним концом на перекрёстке («6», «9», «б», «5»): с верхнего конца, даже если он правее
      const a = s.pts[0], b = s.pts[s.pts.length - 1], rise = s.free[0] === s.free[1] || Math.abs(a[1] - b[1]) < 0.1 * em ? 0 : Math.sign(b[1] - a[1]) * 0.8 * em
      return natural(a, b) + rise < 0 ? { ...s, pts: [...s.pts].reverse() } : s
    })
    let first = true
    while (rest.length) {
      let best = 0, cost = Infinity, flip = false
      rest.forEach((s, i) => {
        const a = s.pts[0], b = s.pts[s.pts.length - 1]
        const place = (p: P2) => 0.6 * s.minX + 0.4 * p[0] + 0.35 * p[1]
        const forward: number = (first || !pen ? 0 : dist(pen, a)) + 1.5 * place(a)
        // Против естественного направления — только если перо уже стоит у этого конца
        const back: number = first || !pen || s.closed ? Infinity : dist(pen, b) + 1.5 * place(b) + 0.3 * em
        if (Math.min(forward, back) < cost) { cost = Math.min(forward, back); best = i; flip = back < forward }
      })
      const [s] = rest.splice(best, 1)
      const pts: P2[] = flip ? [...s.pts].reverse() : s.pts
      out.push(pts)
      pen = pts[pts.length - 1]
      first = false
    }
  }
  return out
}

/** ink — силуэт буквы с пустым полем не уже трёх пикселей, em — пикселей в размере шрифта. */
export function penLetter(source: Uint8Array, w: number, h: number, em: number): PenLetter | null {
  const ink = source.slice()
  // Дырки фактуры внутри штриха дали бы ложные петли, крапинки вокруг — сотни отрывов пера
  const speck = (em * 0.035) ** 2, holes = regions(ink, 0, w, h)
  for (let i = 0; i < ink.length; i++) if (!ink[i] && holes.area[holes.id[i]] < speck) ink[i] = 1
  const parts = regions(ink, 1, w, h), biggest = Math.max(0, ...parts.area)
  if (!biggest) return null
  const keep = parts.area.map(a => a >= Math.min(speck, biggest * 0.2))
  for (let i = 0; i < ink.length; i++) if (ink[i] && !keep[parts.id[i]]) ink[i] = 0
  const d = distances(ink, w, h), { axis, live } = thin(ink, w)
  const g = graph(axis, live, d, w)
  const part = (p: P2) => parts.id[Math.floor(p[1]) * w + Math.floor(p[0])]
  const groups = new Map<number, { strokes: Stroke[]; top: number; bottom: number; minX: number; area: number; mark: boolean }>()
  for (let i = 0; i < ink.length; i++) if (ink[i]) {
    const id = parts.id[i], y = Math.floor(i / w), x = i % w
    let v = groups.get(id)
    if (!v) groups.set(id, v = { strokes: [], top: y, bottom: y, minX: x, area: parts.area[id], mark: false })
    v.bottom = y
    v.minX = Math.min(v.minX, x)
  }
  const owner = (e: Edge) => part(e.px[0])
  const byPart = new Map<number, Edge[]>()
  for (const e of g.edges) byPart.set(owner(e), [...(byPart.get(owner(e)) ?? []), e])
  for (const [id, v] of groups) {
    v.strokes = strokesOf(g.nodes, byPart.get(id) ?? [], d, w).filter(s => s.pts.length).flatMap(s => atCorners(s, em))
    if (!v.strokes.length) {
      // Точка: вся область — одно касание
      let best = -1
      for (let i = 0; i < ink.length; i++) if (parts.id[i] === id && (best < 0 || d[i] > d[best])) best = i
      const p: P2 = [best % w + 0.5, Math.floor(best / w) + 0.5]
      v.strokes = [{ pts: [p], closed: false, free: [true, true], minX: p[0] }]
    }
    v.mark = v.bottom - v.top < 0.3 * em && v.area < biggest * 0.35
  }
  const radius = (p: P2) => d[Math.min(h - 1, Math.max(0, Math.floor(p[1]))) * w + Math.min(w - 1, Math.max(0, Math.floor(p[0])))]
  const at = new Float32Array(w * h).fill(-1), path: PenLetter['path'] = [], touches: number[] = [], by = new Uint8Array(w * h)
  let turn = 0
  const stamp = (x: number, y: number, r: number, s: number) => {
    if (s >= (touches.at(-1) ?? -9) + Math.max(1.5, r * 0.15)) touches.push(x, y, Math.max(0.5, r - 1.5), s)
    const y0 = Math.max(0, Math.ceil(y - r - 0.5)), y1 = Math.min(h - 1, Math.floor(y + r - 0.5))
    for (let j = y0; j <= y1; j++) {
      const dy = j + 0.5 - y, hw = Math.sqrt(Math.max(0, r * r - dy * dy))
      const x0 = Math.max(0, Math.ceil(x - hw - 0.5)), x1 = Math.min(w - 1, Math.floor(x + hw - 0.5))
      for (let i = j * w + x0; i <= j * w + x1; i++) if (at[i] < 0) { at[i] = s; by[i] = turn }
    }
  }
  let length = 0, pen: P2 | null = null, start: P2 | null = null
  for (const raw of order([...groups.values()], em)) {
    const mid = raw.map(radius).sort((a, b) => a - b)[raw.length >> 1], closed = raw.length > 8 && dist(raw[0], raw[raw.length - 1]) < 2
    const line = smooth(raw, Math.max(2, Math.min(10, Math.round(mid * 0.6))), closed), n = lengthOf(line)
    const count = Math.max(1, Math.ceil(n)), pts = Array.from({ length: count + 1 }, (_, i) => along(line, n * i / count))
    // На перекрёстке силуэты слиты и круг вздувается в соседний штрих: перо идёт своей обычной толщиной, настоящие нажимы длиннее.
    // Недобранное по краям откроется вместе с ближайшей точкой пути
    const rs = pts.map(radius), win = Math.max(1, Math.round(mid * 3))
    const low = rs.map((_, i) => Math.min(...rs.slice(Math.max(0, i - win), i + win + 1)))
    const r = low.map((_, i) => Math.max(1, ...low.slice(Math.max(0, i - win), i + win + 1)))
    bridge(pts, rs.map((v, i) => v > r[i] * 1.12 + 0.7), Math.round(mid), n / count)
    const head = along(line, Math.min(n, mid * 2 + 2)), aim = dist(line[0], head) || 1
    const dir: P2 = n > 1 ? [(head[0] - line[0][0]) / aim, (head[1] - line[0][1]) / aim] : [0, 0]
    turn = Math.min(255, turn + 1)
    path.push({ s: length, bend: 0, lift: pen ? dist(pen, pts[0]) : -1 })
    start ??= pts[0]
    // Касание: круг растёт от кончика штриха, а не появляется целиком
    for (let k = 0; k < r[0]; k++) stamp(pts[0][0] - dir[0] * (r[0] - k), pts[0][1] - dir[1] * (r[0] - k), k + 1.5, length + k)
    length += r[0]
    const step = n / count, reach = Math.max(3, Math.round(em * 0.02))
    pts.forEach((p, i) => {
      stamp(p[0], p[1], r[i] + 1.5, length + i * step)
      if (i % 4 && i < count) return
      const a = pts[Math.max(0, i - reach)], b = pts[Math.min(count, i + reach)], u = Math.atan2(p[1] - a[1], p[0] - a[0]), v = Math.atan2(b[1] - p[1], b[0] - p[0])
      const turn = i >= 2 && i <= count - 2 ? Math.abs(Math.atan2(Math.sin(v - u), Math.cos(v - u))) : 0
      path.push({ s: length + i * step, bend: turn / Math.max(1, (dist(a, p) + dist(p, b)) / 2), lift: -1 })
    })
    length += n
    pen = pts[count]
  }
  // Уголки, крапинки и поле вокруг открываются вместе с ближайшим штрихом
  const queue = new Int32Array(w * h), far = new Uint16Array(w * h), seed = new Int32Array(w * h)
  let tail = 0
  for (let i = 0; i < at.length; i++) if (at[i] >= 0) { queue[tail++] = i; seed[i] = i }
  for (let q = 0; q < tail; q++) {
    const i = queue[q], x = i % w
    for (const s of [1, -1, w, -w]) {
      const k = i + s
      if (k < 0 || k >= at.length || at[k] >= 0 || Math.abs(k % w - x) > 1) continue
      far[k] = far[i] + 1
      seed[k] = seed[i]
      by[k] = by[i]
      at[k] = Math.min(length, at[i] + 1)
      queue[tail++] = k
    }
  }
  // Клин между двумя штрихами на стыке ждёт второго: иначе у первого торчали бы осколки соседа
  for (let q = 0; q < tail; q++) {
    const i = queue[q]
    if (!far[i] || !source[i] || by[i] === turn) continue
    const x = i % w, y = (i - x) / w, reach = Math.ceil(far[i] * 1.6 + 3), step = reach > 16 ? 2 : 1
    let best = -1, near = reach * reach, late = by[seed[i]]
    for (let j = Math.max(0, y - reach); j <= Math.min(h - 1, y + reach); j += step) for (let k = Math.max(0, x - reach); k <= Math.min(w - 1, x + reach); k += step) {
      const n = j * w + k, gap = (k - x) ** 2 + (j - y) ** 2
      if (far[n] || gap > near && by[n] <= late || by[n] < late || gap > reach * reach || (by[n] === late && best < 0)) continue
      if (by[n] > late || gap < near) { best = n; near = gap; late = by[n] }
    }
    if (best >= 0) at[i] = Math.min(length, at[best] + Math.sqrt(near))
  }
  return { length, at, path, touches: Float32Array.from(touches), start: start!, end: pen! }
}
