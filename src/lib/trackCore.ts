/// Трекинг точки без стора и DOM (работает в воркере): серый кадр, пирамида, пирамидальный Лукас — Канаде по сдвигу
/// от кадра к кадру, затем уточнение по образцу с опорного кадра (сдвиг, масштаб, поворот): так трек не уплывает.
/// Координаты — индексы пикселей рабочего кадра (центр пикселя i — i), на уровне L пирамиды — x / 2^L.
export interface Gray { w: number; h: number; d: Float32Array }
export type Pyramid = Gray[]

/** Яркость 0..255 из RGBA. */
export function grayOf(rgba: Uint8ClampedArray, w: number, h: number): Gray {
  const d = new Float32Array(w * h)
  for (let i = 0, j = 0; i < d.length; i++, j += 4) d[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2]
  return { w, h, d }
}

/** Вдвое меньше: размытие [1 4 6 4 1]/16 по двум осям, берутся чётные пиксели (индекс i уровня ниже — 2i). */
function half(g: Gray): Gray {
  const { w, h, d } = g
  const W = (w + 1) >> 1, H = (h + 1) >> 1
  const row = new Float32Array(W * h)
  for (let y = 0; y < h; y++) {
    const o = y * w
    for (let X = 0; X < W; X++) {
      const x = 2 * X
      const a = d[o + Math.max(0, x - 2)], b = d[o + Math.max(0, x - 1)], c = d[o + x], e = d[o + Math.min(w - 1, x + 1)], f = d[o + Math.min(w - 1, x + 2)]
      row[y * W + X] = (a + 4 * b + 6 * c + 4 * e + f) / 16
    }
  }
  const out = new Float32Array(W * H)
  for (let Y = 0; Y < H; Y++) {
    const y = 2 * Y
    const r0 = Math.max(0, y - 2) * W, r1 = Math.max(0, y - 1) * W, r2 = y * W, r3 = Math.min(h - 1, y + 1) * W, r4 = Math.min(h - 1, y + 2) * W
    for (let X = 0; X < W; X++) out[Y * W + X] = (row[r0 + X] + 4 * row[r1 + X] + 6 * row[r2 + X] + 4 * row[r3 + X] + row[r4 + X]) / 16
  }
  return { w: W, h: H, d: out }
}

export function pyramid(g: Gray, levels: number): Pyramid {
  const out = [g]
  while (out.length < levels && out[out.length - 1].w > 40 && out[out.length - 1].h > 40) out.push(half(out[out.length - 1]))
  return out
}

/** Билинейное значение; за краем — край. */
function at(g: Gray, x: number, y: number) {
  const { w, h, d } = g
  x = x < 0 ? 0 : x > w - 1.001 ? w - 1.001 : x
  y = y < 0 ? 0 : y > h - 1.001 ? h - 1.001 : y
  const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * w + x0
  const a = d[i] + (d[i + 1] - d[i]) * fx
  const b = d[i + w] + (d[i + w + 1] - d[i + w]) * fx
  return a + (b - a) * fy
}

/** Сетка образца: смещения от центра с шагом, чтобы на стороне было не больше 25 отсчётов. */
function grid(r: number) {
  const n = Math.max(3, Math.min(12, Math.round(r)))
  const step = r / n, pts: number[] = []
  for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) pts.push(i * step, j * step)
  return pts
}

export interface Step { x: number; y: number; ok: boolean }

/** Сдвиг образца вокруг p с кадра a на кадр b (Бугё): с верхнего уровня пирамиды вниз. r — полуразмер образца на уровне 0. */
export function lkShift(a: Pyramid, b: Pyramid, px: number, py: number, gx: number, gy: number, r: number): Step {
  const L = Math.min(a.length, b.length)
  let dx = gx / 2 ** (L - 1), dy = gy / 2 ** (L - 1)
  for (let l = L - 1; l >= 0; l--) {
    const s = 2 ** l, A = a[l], B = b[l], cx = px / s, cy = py / s
    // Окно — сама рамка на этом уровне: грубый уровень не захватывает фон вокруг детали
    const off = grid(Math.max(3, r / s))
    const n = off.length / 2
    const I = new Float32Array(n), Ix = new Float32Array(n), Iy = new Float32Array(n)
    let gxx = 0, gxy = 0, gyy = 0
    for (let k = 0; k < n; k++) {
      const x = cx + off[2 * k], y = cy + off[2 * k + 1]
      I[k] = at(A, x, y)
      Ix[k] = (at(A, x + 1, y) - at(A, x - 1, y)) / 2
      Iy[k] = (at(A, x, y + 1) - at(A, x, y - 1)) / 2
      gxx += Ix[k] * Ix[k]; gxy += Ix[k] * Iy[k]; gyy += Iy[k] * Iy[k]
    }
    const det = gxx * gyy - gxy * gxy
    if (det < 1e-6 * n * n) return { x: px + dx * s, y: py + dy * s, ok: false }
    let vx = 0, vy = 0
    for (let it = 0; it < 24; it++) {
      let bx = 0, by = 0
      for (let k = 0; k < n; k++) {
        const e = I[k] - at(B, cx + off[2 * k] + dx + vx, cy + off[2 * k + 1] + dy + vy)
        bx += e * Ix[k]; by += e * Iy[k]
      }
      const ex = (gyy * bx - gxy * by) / det, ey = (gxx * by - gxy * bx) / det
      vx += ex; vy += ey
      if (ex * ex + ey * ey < 1e-4) break
    }
    dx += vx; dy += vy
    if (l > 0) { dx *= 2; dy *= 2 }
  }
  return { x: px + dx, y: py + dy, ok: true }
}

/** Образец с опорного кадра: отсчёты, их градиенты и обратная матрица Гаусса — Ньютона для подобия (сдвиг, масштаб, поворот). */
export interface Template { off: number[]; T: Float32Array; sd: Float32Array; Hinv: number[]; mean: number; std: number; texture: number }

export function makeTemplate(g: Gray, px: number, py: number, r: number): Template | null {
  const off = grid(r)
  const n = off.length / 2
  const T = new Float32Array(n), sd = new Float32Array(n * 4)
  let mean = 0
  let gxx = 0, gxy = 0, gyy = 0
  for (let k = 0; k < n; k++) {
    const u = off[2 * k], v = off[2 * k + 1], x = px + u, y = py + v
    T[k] = at(g, x, y)
    mean += T[k]
    const tx = (at(g, x + 1, y) - at(g, x - 1, y)) / 2, ty = (at(g, x, y + 1) - at(g, x, y - 1)) / 2
    gxx += tx * tx; gxy += tx * ty; gyy += ty * ty
    // W(u; a, b, tx, ty) = [(1+a)u − bv + tx, bu + (1+a)v + ty]
    sd[4 * k] = tx * u + ty * v
    sd[4 * k + 1] = -tx * v + ty * u
    sd[4 * k + 2] = tx
    sd[4 * k + 3] = ty
  }
  mean /= n
  let varT = 0
  for (let k = 0; k < n; k++) varT += (T[k] - mean) ** 2
  const std = Math.sqrt(varT / n)
  const H = new Array(16).fill(0)
  for (let k = 0; k < n; k++) for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) H[i * 4 + j] += sd[4 * k + i] * sd[4 * k + j]
  const Hinv = inv4(H)
  // Наименьшее собственное значение тензора структуры на отсчёт: насколько есть за что зацепиться
  const tr = gxx + gyy, texture = (tr / 2 - Math.sqrt(Math.max(0, tr * tr / 4 - (gxx * gyy - gxy * gxy)))) / n
  if (!Hinv || std < 1) return null
  return { off, T, sd, Hinv, mean, std, texture }
}

function inv4(m: number[]): number[] | null {
  const a = m.slice(), o = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  for (let c = 0; c < 4; c++) {
    let p = c
    for (let r = c + 1; r < 4; r++) if (Math.abs(a[r * 4 + c]) > Math.abs(a[p * 4 + c])) p = r
    if (Math.abs(a[p * 4 + c]) < 1e-12) return null
    for (let k = 0; k < 4; k++) { [a[c * 4 + k], a[p * 4 + k]] = [a[p * 4 + k], a[c * 4 + k]]; [o[c * 4 + k], o[p * 4 + k]] = [o[p * 4 + k], o[c * 4 + k]] }
    const d = a[c * 4 + c]
    for (let k = 0; k < 4; k++) { a[c * 4 + k] /= d; o[c * 4 + k] /= d }
    for (let r = 0; r < 4; r++) if (r !== c) {
      const f = a[r * 4 + c]
      for (let k = 0; k < 4; k++) { a[r * 4 + k] -= f * a[c * 4 + k]; o[r * 4 + k] -= f * o[c * 4 + k] }
    }
  }
  return o
}

/** Место образца на кадре: точка (x, y) и линейная часть подобия (a, b) = s·(cos, sin). */
export interface Warp { x: number; y: number; a: number; b: number }

/** Корреляция образца с кадром при данном подобии: −1..1. */
export function ncc(g: Gray, t: Template, w: Warp) {
  const n = t.T.length
  let m = 0
  const I = new Float32Array(n)
  for (let k = 0; k < n; k++) {
    const u = t.off[2 * k], v = t.off[2 * k + 1]
    I[k] = at(g, w.x + w.a * u - w.b * v, w.y + w.b * u + w.a * v)
    m += I[k]
  }
  m /= n
  let num = 0, den = 0
  for (let k = 0; k < n; k++) { num += (I[k] - m) * (t.T[k] - t.mean); den += (I[k] - m) ** 2 }
  return den < 1e-6 ? 0 : num / (Math.sqrt(den) * t.std * Math.sqrt(n))
}

/**
 * Уточнение по образцу (обратная композиция, подобие): яркость и контраст кадра подгоняются к образцу на каждом шаге,
 * поэтому смена света не сдвигает точку. Возвращает новое место или null, если не сошлось.
 */
export function refine(g: Gray, t: Template, w0: Warp): Warp | null {
  const n = t.T.length
  let { x, y, a, b } = w0
  const I = new Float32Array(n)
  for (let it = 0; it < 30; it++) {
    let m = 0
    for (let k = 0; k < n; k++) {
      const u = t.off[2 * k], v = t.off[2 * k + 1]
      I[k] = at(g, x + a * u - b * v, y + b * u + a * v)
      m += I[k]
    }
    m /= n
    let vI = 0
    for (let k = 0; k < n; k++) vI += (I[k] - m) ** 2
    const sI = Math.sqrt(vI / n)
    if (sI < 1e-3) return null
    const gain = t.std / sI
    const r = [0, 0, 0, 0]
    for (let k = 0; k < n; k++) {
      const e = (I[k] - m) * gain + t.mean - t.T[k]
      for (let i = 0; i < 4; i++) r[i] += t.sd[4 * k + i] * e
    }
    const dp = [0, 0, 0, 0]
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) dp[i] += t.Hinv[i * 4 + j] * r[j]
    // W ← W ∘ W(dp)⁻¹. Подобие: [[1+da, −db], [db, 1+da]], сдвиг (dx, dy)
    const A = 1 + dp[0], B = dp[1], q = A * A + B * B
    if (q < 1e-6) return null
    const ia = A / q, ib = -B / q
    const itx = -(ia * dp[2] - ib * dp[3]), ity = -(ib * dp[2] + ia * dp[3])
    const na = a * ia - b * ib, nb = a * ib + b * ia
    x += a * itx - b * ity
    y += b * itx + a * ity
    a = na; b = nb
    if (Math.abs(dp[2]) + Math.abs(dp[3]) < 2e-3 && Math.abs(dp[0]) + Math.abs(dp[1]) < 1e-4) break
    if (!Number.isFinite(x + y + a + b)) return null
  }
  return { x, y, a, b }
}

/** Наименьшее собственное значение тензора структуры вокруг точки, на отсчёт: пустое место (закрыли рукой) — около нуля. */
export function textureAt(g: Gray, px: number, py: number, r: number) {
  const off = grid(r), n = off.length / 2
  let gxx = 0, gxy = 0, gyy = 0
  for (let k = 0; k < n; k++) {
    const x = px + off[2 * k], y = py + off[2 * k + 1]
    const tx = (at(g, x + 1, y) - at(g, x - 1, y)) / 2, ty = (at(g, x, y + 1) - at(g, x, y - 1)) / 2
    gxx += tx * tx; gxy += tx * ty; gyy += ty * ty
  }
  const tr = gxx + gyy
  return (tr / 2 - Math.sqrt(Math.max(0, tr * tr / 4 - (gxx * gyy - gxy * gxy)))) / n
}

/**
 * Поиск образца прошлого кадра в области поиска текущего: полный перебор корреляции на уровне пирамиды, где образец
 * ещё не меньше 6 пикселей. Дальше точное место уточняет Лукас — Канаде с этого уровня вниз. Как поиск в AE: не зависит
 * от того, куда деталь ехала, поэтому выдерживает тряску и рывки внутри области поиска.
 */
function search(a: Pyramid, b: Pyramid, px: number, py: number, cx: number, cy: number, r: number, R: number) {
  // Уровень: образец не мельче ~6 пикселей, а область поиска — не больше ±16 отсчётов
  const level = Math.max(0, Math.min(a.length - 1, Math.max(Math.round(Math.log2(r / 6)), Math.ceil(Math.log2(R / 16)))))
  const k = 2 ** level, A = a[level], B = b[level]
  const rl = Math.max(3, Math.round(r / k)), Rl = Math.max(2, Math.ceil(R / k))
  const n = (2 * rl + 1) ** 2, P = new Float32Array(n)
  // Перебор по целым пикселям уровня: точное место потом даёт Лукас — Канаде
  const ax = Math.round(px / k), ay = Math.round(py / k)
  const px0 = (x: number, w: number) => x < 0 ? 0 : x >= w ? w - 1 : x
  let m = 0
  for (let j = -rl, i = 0; j <= rl; j++) {
    const row = px0(ay + j, A.h) * A.w
    for (let x = -rl; x <= rl; x++, i++) { P[i] = A.d[row + px0(ax + x, A.w)]; m += P[i] }
  }
  m /= n
  let vp = 0
  for (let i = 0; i < n; i++) { P[i] -= m; vp += P[i] * P[i] }
  if (vp < 1e-6) return null
  const bx = Math.round(cx / k), by = Math.round(cy / k)
  let best = { ncc: -2, dx: 0, dy: 0 }
  for (let oy = -Rl; oy <= Rl; oy++) for (let ox = -Rl; ox <= Rl; ox++) {
    const qx = bx + ox, qy = by + oy
    let sq = 0, sqq = 0, num = 0
    for (let j = -rl, i = 0; j <= rl; j++) {
      const row = px0(qy + j, B.h) * B.w
      for (let x = -rl; x <= rl; x++, i++) { const q = B.d[row + px0(qx + x, B.w)]; sq += q; sqq += q * q; num += P[i] * q }
    }
    // Σ P·(Q − mean Q) = Σ P·Q, потому что Σ P = 0
    const vq = sqq - sq * sq / n
    const c = vq < 1e-6 ? -1 : num / Math.sqrt(vp * vq)
    if (c > best.ncc) best = { ncc: c, dx: (qx - ax) * k, dy: (qy - ay) * k }
  }
  return { ...best, level }
}

/** Состояние одной точки по ходу прохода. */
export interface PointState { tpl: Template; warp: Warp; vx: number; vy: number; r: number; R: number }

export interface PointResult { x: number; y: number; q: number }

/**
 * Один шаг точки с кадра prev на кадр cur. q: 1 — уверенно, 0,5 — под подозрением, 0 — потеряна (проход останавливается).
 * Проверка вперёд-назад: найденное место прогоняется обратно; ушло больше чем на долю пикселя — подозрение, на несколько — потеря.
 */
export function stepPoint(prev: Pyramid, cur: Pyramid, s: PointState): PointResult {
  const p = s.warp
  const lost = (): PointResult => ({ x: p.x, y: p.y, q: 0 })
  const g = cur[0]
  // Где искать: внешняя рамка вокруг прошлого места, сдвинутая на полскорости — и ровный ход, и тряска камеры
  const cx = p.x + s.vx / 2, cy = p.y + s.vy / 2
  const hit = search(prev, cur, p.x, p.y, cx, cy, s.r, s.R)
  if (!hit || hit.ncc < 0.4) return lost()
  const A = prev.slice(0, hit.level + 1), B = cur.slice(0, hit.level + 1)
  const fwd = lkShift(A, B, p.x, p.y, hit.dx, hit.dy, s.r)
  if (!fwd.ok || fwd.x < 0 || fwd.y < 0 || fwd.x > g.w - 1 || fwd.y > g.h - 1) return lost()
  if (Math.hypot(fwd.x - p.x - hit.dx, fwd.y - p.y - hit.dy) > 2 ** hit.level * 2) return lost()
  const back = lkShift(B, A, fwd.x, fwd.y, p.x - fwd.x, p.y - fwd.y, s.r)
  const fb = back.ok ? Math.hypot(back.x - p.x, back.y - p.y) : Infinity
  if (fb > 3 || textureAt(g, fwd.x, fwd.y, s.r) < s.tpl.texture * 0.12) return lost()
  const w = refine(g, s.tpl, { x: fwd.x, y: fwd.y, a: p.a, b: p.b })
  const c = w ? ncc(g, s.tpl, w) : 0
  let next: Warp
  if (w && c > 0.6 && Math.hypot(w.x - fwd.x, w.y - fwd.y) < Math.max(2, s.r * 0.3) && Math.abs(Math.hypot(w.a, w.b) / Math.hypot(p.a, p.b) - 1) < 0.15) next = w
  else {
    // Образец больше не похож (поворот, свет), а сдвиг надёжный: образец берётся заново с этого кадра — «адаптация» AE
    const lk = ncc(g, { ...s.tpl, ...flat(prev[0], p, s) }, { x: fwd.x, y: fwd.y, a: 1, b: 0 })
    if (fb > 1 || lk < 0.7) return lost()
    const t = makeTemplate(g, fwd.x, fwd.y, s.r)
    if (!t) return lost()
    const scale = Math.hypot(p.a, p.b), turn = Math.atan2(p.b, p.a)
    s.tpl = rescale(t, scale, turn)
    next = { x: fwd.x, y: fwd.y, a: p.a, b: p.b }
  }
  s.vx = next.x - p.x
  s.vy = next.y - p.y
  s.warp = next
  return { x: next.x, y: next.y, q: fb < 0.5 && c > 0.8 ? 1 : 0.5 }
}

/** Образец с прошлого кадра без подобия: для проверки сходства соседних кадров. */
function flat(g: Gray, p: Warp, s: PointState): Pick<Template, 'T' | 'mean' | 'std'> {
  const off = s.tpl.off, n = off.length / 2, T = new Float32Array(n)
  let mean = 0
  for (let k = 0; k < n; k++) { T[k] = at(g, p.x + off[2 * k], p.y + off[2 * k + 1]); mean += T[k] }
  mean /= n
  let v = 0
  for (let k = 0; k < n; k++) v += (T[k] - mean) ** 2
  return { T, mean, std: Math.sqrt(v / n) }
}

/**
 * Новый образец снят в осях кадра, а подобие точки накоплено от опорного. Чтобы масштаб и поворот продолжались,
 * сетка образца переводится в оси опорного кадра: отсчёт u нового образца — это u' = W⁻¹·u в осях опоры.
 */
function rescale(t: Template, scale: number, turn: number): Template {
  const c = Math.cos(turn) / scale, s = Math.sin(turn) / scale
  const off = t.off.slice()
  for (let k = 0; k < off.length; k += 2) {
    const u = t.off[k], v = t.off[k + 1]
    off[k] = c * u + s * v
    off[k + 1] = -s * u + c * v
  }
  // Градиенты по новой сетке: производная по u' = производная по u, умноженная на W
  const n = off.length / 2, sd = new Float32Array(n * 4)
  const a = Math.cos(turn) * scale, b = Math.sin(turn) * scale
  for (let k = 0; k < n; k++) {
    const gx = t.sd[4 * k + 2], gy = t.sd[4 * k + 3]
    const tx = a * gx + b * gy, ty = -b * gx + a * gy
    const u = off[2 * k], v = off[2 * k + 1]
    sd[4 * k] = tx * u + ty * v
    sd[4 * k + 1] = -tx * v + ty * u
    sd[4 * k + 2] = tx
    sd[4 * k + 3] = ty
  }
  const H = new Array(16).fill(0)
  for (let k = 0; k < n; k++) for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) H[i * 4 + j] += sd[4 * k + i] * sd[4 * k + j]
  return { ...t, off, sd, Hinv: inv4(H) ?? t.Hinv }
}
