/// Математика масок в воркере: перевод выходов сетей в общую сетку масок и сведение
/// маски трекера (какой объект) с альфой сети матирования (детали краёв).
import { deflateSync } from 'fflate'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export function pack(mask: Uint8Array): ArrayBuffer {
  const packed = deflateSync(mask, { level: 1 })
  return packed.byteOffset === 0 && packed.byteLength === packed.buffer.byteLength
    ? (packed.buffer as ArrayBuffer)
    : (packed.slice().buffer as ArrayBuffer)
}

/** Таблица билинейной выборки по одной оси: выходной пиксель → два входных и вес. */
function axis(outN: number, inN: number, offset = 0, span = outN) {
  const i0 = new Int32Array(outN)
  const i1 = new Int32Array(outN)
  const w = new Float32Array(outN)
  for (let o = 0; o < outN; o++) {
    const src = Math.min(inN - 1, Math.max(0, ((o + 0.5 - offset) / span) * inN - 0.5))
    const a = Math.floor(src)
    i0[o] = a
    i1[o] = Math.min(inN - 1, a + 1)
    w[o] = src - a
  }
  return { i0, i1, w }
}

/** Логиты SAM (квадрат S×S на растянутом кадре) → маска 0..255 в сетке gw×gh. null — пусто. */
export function logitsToGrid(logits: Float32Array, S: number, gw: number, gh: number): Uint8Array | null {
  const ax = axis(gw, S)
  const ay = axis(gh, S)
  const out = new Uint8Array(gw * gh)
  let any = false
  for (let y = 0; y < gh; y++) {
    const r0 = ay.i0[y] * S
    const r1 = ay.i1[y] * S
    const wy = ay.w[y]
    const row = y * gw
    for (let x = 0; x < gw; x++) {
      const x0 = ax.i0[x]
      const x1 = ax.i1[x]
      const wx = ax.w[x]
      const top = logits[r0 + x0] + (logits[r0 + x1] - logits[r0 + x0]) * wx
      const bot = logits[r1 + x0] + (logits[r1 + x1] - logits[r1 + x0]) * wx
      const l = top + (bot - top) * wy
      if (l > 6) {
        out[row + x] = 255
        any = true
      } else if (l > -6) {
        const v = Math.round(255 / (1 + Math.exp(-l)))
        out[row + x] = v
        if (v >= 128) any = true
      }
    }
  }
  return any ? out : null
}

/** Альфа сети (aw×ah) на прямоугольнике rect сетки → вписывает в маску out (gw×gh). */
export function sampleAlpha(alpha: Uint8Array, aw: number, ah: number, rect: Rect, gw: number, out: Uint8Array) {
  const ax = axis(rect.w, aw)
  const ay = axis(rect.h, ah)
  for (let y = 0; y < rect.h; y++) {
    const r0 = ay.i0[y] * aw
    const r1 = ay.i1[y] * aw
    const wy = ay.w[y]
    const row = (rect.y + y) * gw + rect.x
    for (let x = 0; x < rect.w; x++) {
      const x0 = ax.i0[x]
      const x1 = ax.i1[x]
      const wx = ax.w[x]
      const top = alpha[r0 + x0] + (alpha[r0 + x1] - alpha[r0 + x0]) * wx
      const bot = alpha[r1 + x0] + (alpha[r1 + x1] - alpha[r1 + x0]) * wx
      out[row + x] = Math.round(top + (bot - top) * wy)
    }
  }
}

/** Ограничивающий прямоугольник маски (по порогу 50%). */
export function bbox(mask: Uint8Array, gw: number, gh: number): Rect | null {
  let x0 = gw, y0 = gh, x1 = -1, y1 = -1
  for (let y = 0; y < gh; y++) {
    const row = y * gw
    for (let x = 0; x < gw; x++) {
      if (mask[row + x] >= 128) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        y1 = y
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}

export function expandRect(r: Rect, pad: number, gw: number, gh: number): Rect {
  const x0 = Math.max(0, Math.floor(r.x - pad))
  const y0 = Math.max(0, Math.floor(r.y - pad))
  const x1 = Math.min(gw, Math.ceil(r.x + r.w + pad))
  const y1 = Math.min(gh, Math.ceil(r.y + r.h + pad))
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

/** Сумма в окне ±r по одной оси (с повтором краёв) — основа для морфологии и размытия. */
function boxSum(src: Float32Array, w: number, h: number, r: number, horizontal: boolean, dst: Float32Array) {
  const len = horizontal ? w : h
  const lines = horizontal ? h : w
  const stride = horizontal ? 1 : w
  const lineStep = horizontal ? w : 1
  for (let l = 0; l < lines; l++) {
    const base = l * lineStep
    const at = (i: number) => src[base + Math.min(len - 1, Math.max(0, i)) * stride]
    let s = 0
    for (let i = -r; i <= r; i++) s += at(i)
    for (let i = 0; i < len; i++) {
      dst[base + i * stride] = s
      s += at(i + r + 1) - at(i - r)
    }
  }
}

function box2d(src: Float32Array, w: number, h: number, r: number) {
  const tmp = new Float32Array(src.length)
  const out = new Float32Array(src.length)
  boxSum(src, w, h, r, true, tmp)
  boxSum(tmp, w, h, r, false, out)
  return out
}

/**
 * Сводит маску трекера с альфой сети матирования внутри прямоугольника `rect`:
 * — сеть может добавить детали (волосы) не дальше `band` пикселей от контура трекера;
 * — внутри объекта (глубже `band`) маска всегда плотная — без дыр;
 * — если сеть «увидела» на кропе другой объект, остаётся маска трекера.
 */
export function fuseWithMatting(coarse: Uint8Array, matte: Uint8Array, gw: number, rect: Rect, band: number): Uint8Array {
  const { w, h } = rect
  const n = w * h
  const B = new Float32Array(n)
  let area = 0
  let overlap = 0
  for (let y = 0; y < h; y++) {
    const row = (rect.y + y) * gw + rect.x
    for (let x = 0; x < w; x++) {
      const inside = coarse[row + x] >= 128 ? 1 : 0
      B[y * w + x] = inside
      if (inside) {
        area++
        overlap += matte[row + x] / 255
      }
    }
  }
  const out = coarse.slice()
  if (area === 0 || overlap / area < 0.45) return out

  const r = Math.max(1, Math.round(band))
  const win = (2 * r + 1) * (2 * r + 1)
  const sum = box2d(B, w, h, r)
  // Мягкая «зона разрешения» вокруг контура: дилатация + размытие, чтобы не было резких срезов
  const dil = new Float32Array(n)
  for (let i = 0; i < n; i++) dil[i] = sum[i] > 0.5 ? 1 : 0
  const rs = Math.max(1, Math.round(r / 3))
  const gate = box2d(dil, w, h, rs)
  const gw2 = (2 * rs + 1) * (2 * rs + 1)
  for (let y = 0; y < h; y++) {
    const row = (rect.y + y) * gw + rect.x
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const core = sum[i] >= win - 0.5
      const g = gate[i] / gw2
      const m = matte[row + x] * g
      out[row + x] = core ? 255 : Math.round(m)
    }
  }
  // Вне прямоугольника остаётся маска трекера (там она и так пустая: кроп берётся с запасом)
  return out
}

/** Альфа на весь кадр (aw×ah) → сетка gw×gh. */
export function alphaToGrid(alpha: Uint8Array, aw: number, ah: number, gw: number, gh: number) {
  const out = new Uint8Array(gw * gh)
  sampleAlpha(alpha, aw, ah, { x: 0, y: 0, w: gw, h: gh }, gw, out)
  return out
}
