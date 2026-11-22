/// Путь камеры (T2, его же берёт стабилизация T3): по желаемому положению на каждом кадре — плавный путь,
/// как у оператора, с жёсткими пределами (края видео, зона, где должен оставаться объект). Весь путь известен
/// заранее, поэтому задача решается целиком по клипу, симметрично во времени: сглаживание не запаздывает.
///
/// Минимум  Σ wᵢ(xᵢ − tᵢ)²  +  bend·Σ(xᵢ₊₁ − 2xᵢ + xᵢ₋₁)²  при  loᵢ ≤ xᵢ ≤ hiᵢ: второе слагаемое гасит ускорение
/// (дрожь трека камера не повторяет), пределы держат объект в зоне и кадр внутри видео. Пределы — активным множеством:
/// подматрица ленточной матрицы снова ленточная, каждая итерация — один проход Холецкого. Мёртвая зона через L1
/// на скорости пробовалась (перевзвешиванием) и спокойнее путь не делала — её роль играет зона удержания.

export interface PathInput {
  /** Желаемое значение на каждом кадре */
  target: ArrayLike<number>
  /** Вес данных: 0 — кадр без данных (объект потерян), путь там только плавный */
  weight: ArrayLike<number>
  /** Жёсткие пределы; lo > hi на кадре недопустимо (вызывающий решает, что важнее) */
  lo?: ArrayLike<number>
  hi?: ArrayLike<number>
  /** Время реакции в кадрах: 0 — путь точно по цели */
  frames: number
}

export function cameraPath(input: PathInput): Float64Array {
  const n = input.target.length
  const out = new Float64Array(n)
  if (!n) return out
  const t = Float64Array.from(input.target)
  const w = Float64Array.from(input.weight, (v) => Math.max(0, v))
  const lo = Float64Array.from(input.lo ?? new Float64Array(n).fill(-Infinity))
  const hi = Float64Array.from(input.hi ?? new Float64Array(n).fill(Infinity))
  // Совсем без данных путь не определён: лёгкая тяга к среднему известных целей
  let wsum = 0, tsum = 0
  for (let i = 0; i < n; i++) { wsum += w[i]; tsum += w[i] * t[i] }
  const mean = wsum > 0 ? tsum / wsum : 0
  for (let i = 0; i < n; i++) if (w[i] === 0) { w[i] = 1e-6; t[i] = Number.isFinite(t[i]) ? t[i] : mean }
  if (input.frames <= 0.05 || n < 3) {
    // Точно по цели; где данных нет — прямая между соседними известными
    const known: number[] = []
    for (let i = 0; i < n; i++) if (input.weight[i] > 0) known.push(i)
    for (let i = 0, k = 0; i < n; i++) {
      while (k < known.length && known[k] < i) k++
      const a = known[k - 1], b = known[k]
      const v = b === i ? t[i] : a === undefined ? (b === undefined ? mean : t[b]) : b === undefined ? t[a] : t[a] + (t[b] - t[a]) * (i - a) / (b - a)
      out[i] = clamp(v, lo[i], hi[i])
    }
    return out
  }
  const x = solveBox(t, w, input.frames ** 4, lo, hi)
  for (let i = 0; i < n; i++) out[i] = clamp(x[i], lo[i], hi[i])
  return out
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

/** Матрица A = W + bend·D2ᵀD2 — пятидиагональная: a0 — диагональ, a1 — (i, i+1), a2 — (i, i+2). */
function system(w: Float64Array, bend: number) {
  const n = w.length
  const a0 = Float64Array.from(w), a1 = new Float64Array(n), a2 = new Float64Array(n)
  // Вторая разность на тройке (i−1, i, i+1) с коэффициентами (1, −2, 1)
  for (let i = 1; i < n - 1; i++) {
    const j = i - 1
    a0[j] += bend; a0[i] += 4 * bend; a0[i + 1] += bend
    a1[j] -= 2 * bend; a1[i] -= 2 * bend
    a2[j] += bend
  }
  return { a0, a1, a2 }
}

/** Решение с пределами: свободные — ленточным Холецким, упёршиеся — на своей границе (активное множество). */
function solveBox(t: Float64Array, w: Float64Array, bend: number, lo: Float64Array, hi: Float64Array): Float64Array {
  const n = t.length
  const { a0, a1, a2 } = system(w, bend)
  const b = new Float64Array(n)
  for (let i = 0; i < n; i++) b[i] = w[i] * t[i]
  const A = (i: number, j: number) => {
    const d = j - i
    return d === 0 ? a0[i] : d === 1 ? a1[i] : d === -1 ? a1[j] : d === 2 ? a2[i] : d === -2 ? a2[j] : 0
  }
  // −1 — на нижней границе, 1 — на верхней, 0 — свободна
  const fixed = new Int8Array(n)
  const x = new Float64Array(n)
  for (let it = 0; it < 80; it++) {
    for (let i = 0; i < n; i++) if (fixed[i]) x[i] = fixed[i] < 0 ? lo[i] : hi[i]
    solveFree(A, b, x, fixed)
    let changed = false
    for (let i = 0; i < n; i++) {
      if (fixed[i]) continue
      if (x[i] < lo[i] - 1e-9) { fixed[i] = -1; changed = true }
      else if (x[i] > hi[i] + 1e-9) { fixed[i] = 1; changed = true }
    }
    if (changed) continue
    // Упёршиеся, которых граница больше не держит (градиент тянет внутрь), отпускаем
    for (let i = 0; i < n; i++) {
      if (!fixed[i]) continue
      let g = -b[i]
      for (let j = Math.max(0, i - 2); j <= Math.min(n - 1, i + 2); j++) g += A(i, j) * x[j]
      if ((fixed[i] < 0 && g < -1e-9) || (fixed[i] > 0 && g > 1e-9)) { fixed[i] = 0; changed = true }
    }
    if (!changed) break
  }
  return x
}

/** A_FF·x_F = b_F − A_FX·x_X: подматрица свободных снова пятидиагональная в их порядке. */
function solveFree(A: (i: number, j: number) => number, b: Float64Array, x: Float64Array, fixed: Int8Array) {
  const n = b.length
  const idx: number[] = []
  for (let i = 0; i < n; i++) if (!fixed[i]) idx.push(i)
  const m = idx.length
  if (!m) return
  const d0 = new Float64Array(m), d1 = new Float64Array(m), d2 = new Float64Array(m), y = new Float64Array(m)
  for (let k = 0; k < m; k++) {
    const i = idx[k]
    d0[k] = A(i, i)
    if (k + 1 < m) d1[k] = A(i, idx[k + 1])
    if (k + 2 < m) d2[k] = A(i, idx[k + 2])
    let rhs = b[i]
    for (let j = Math.max(0, i - 2); j <= Math.min(n - 1, i + 2); j++) if (fixed[j]) rhs -= A(i, j) * x[j]
    y[k] = rhs
  }
  // Холецкий для ленты ширины 2: L — диагональ l0 и поддиагонали l1, l2
  const l0 = new Float64Array(m), l1 = new Float64Array(m), l2 = new Float64Array(m)
  for (let k = 0; k < m; k++) {
    const p2 = k >= 2 ? d2[k - 2] / l0[k - 2] : 0
    const p1 = k >= 1 ? (d1[k - 1] - (k >= 2 ? l1[k - 1] * p2 : 0)) / l0[k - 1] : 0
    l2[k] = p2; l1[k] = p1
    const diag = d0[k] - p1 * p1 - p2 * p2
    l0[k] = Math.sqrt(Math.max(diag, 1e-12))
  }
  // l1[k] — элемент (k, k−1), l2[k] — (k, k−2)
  const z = new Float64Array(m)
  for (let k = 0; k < m; k++) z[k] = (y[k] - (k >= 1 ? l1[k] * z[k - 1] : 0) - (k >= 2 ? l2[k] * z[k - 2] : 0)) / l0[k]
  const v = new Float64Array(m)
  for (let k = m - 1; k >= 0; k--) v[k] = (z[k] - (k + 1 < m ? l1[k + 1] * v[k + 1] : 0) - (k + 2 < m ? l2[k + 2] * v[k + 2] : 0)) / l0[k]
  for (let k = 0; k < m; k++) x[idx[k]] = v[k]
}
