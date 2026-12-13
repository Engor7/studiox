/// Карта глубины одного кадра в памяти и на диске: 16 бит между min и max кадра, разность с соседом слева
/// (в первом столбце — сверху), старшие и младшие байты отдельно, deflate. Гладкая глубина так сжимается вдвое-втрое.
/// Общий для воркера и редактора: без DOM и стора.
import { deflateSync, inflateSync } from 'fflate'

/** Длинная сторона хранимой карты: дальше края дорисовывает само видео (совместное увеличение в рендере). */
export const DEPTH_LONG = 640
/** Сколько квантилей кадра хранится: равные доли от 0 до 1. По ним строится общая шкала глубины. */
export const DEPTH_Q = 65

/** Сжать карту кадра (значения уже 0…65535). */
export function encodeDepth(v: Uint16Array, w: number, h: number): Uint8Array {
  const n = w * h
  const out = new Uint8Array(n * 2)
  for (let i = 0; i < n; i++) {
    const prev = i % w ? v[i - 1] : i >= w ? v[i - w] : 0
    const d = (v[i] - prev) & 0xffff
    out[i] = d >> 8
    out[n + i] = d & 255
  }
  return deflateSync(out, { level: 6 })
}

/** Разжать карту кадра в 16 бит. */
export function decodeDepth(data: Uint8Array, w: number, h: number): Uint16Array {
  const n = w * h
  const b = inflateSync(data, { out: new Uint8Array(n * 2) })
  const v = new Uint16Array(n)
  for (let i = 0; i < n; i++) {
    const prev = i % w ? v[i - 1] : i >= w ? v[i - w] : 0
    v[i] = (prev + ((b[i] << 8) | b[n + i])) & 0xffff
  }
  return v
}

/** Уменьшение площадью (каждый выходной пиксель — среднее своего прямоугольника входа), по осям отдельно. */
export function shrink(src: Float32Array, w: number, h: number, ow: number, oh: number): Float32Array {
  if (ow === w && oh === h) return src
  const axis = (n: number, on: number) => {
    const k = n / on
    const taps: { i: number; w: number }[][] = []
    for (let o = 0; o < on; o++) {
      const a = o * k, b = a + k, list: { i: number; w: number }[] = []
      for (let i = Math.floor(a); i < Math.min(n, Math.ceil(b)); i++) list.push({ i, w: (Math.min(b, i + 1) - Math.max(a, i)) / k })
      taps.push(list)
    }
    return taps
  }
  const tx = axis(w, ow), ty = axis(h, oh)
  const mid = new Float32Array(ow * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < ow; x++) {
    let s = 0
    for (const t of tx[x]) s += src[y * w + t.i] * t.w
    mid[y * ow + x] = s
  }
  const out = new Float32Array(ow * oh)
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
    let s = 0
    for (const t of ty[y]) s += mid[t.i * ow + x] * t.w
    out[y * ow + x] = s
  }
  return out
}

/** Квантили значений (по выборке каждого step-го пикселя): DEPTH_Q чисел от наименьшего к наибольшему. */
export function quantiles(v: Float32Array, step = 3): number[] {
  const s = new Float32Array(Math.ceil(v.length / step))
  for (let i = 0, j = 0; i < v.length; i += step, j++) s[j] = v[i]
  s.sort()
  return Array.from({ length: DEPTH_Q }, (_, k) => s[Math.min(s.length - 1, Math.round((k / (DEPTH_Q - 1)) * (s.length - 1)))])
}
