/// Ряд, колонка и сетка по настоящим рамкам слоёв (поворот, масштаб, перспектива) и ручки отступа между соседями.
/// Чистые функции от снимка рамок: ими пользуются команды, ручки на холсте и проверки.
import { alignShift, type AlignItem, type Bounds } from './align'
import type { ArrangeAlign, ArrangeKind } from './layout'

export interface ArrangeParams { kind: ArrangeKind; gap: number; gapY: number; cols: number; align: ArrangeAlign }

const EDGE = { start: 0, center: 0.5, end: 1 } as const
const mid = (b: Bounds, axis: 'x' | 'y') => axis === 'x' ? (b.x0 + b.x1) / 2 : (b.y0 + b.y1) / 2

export const gridCols = (kind: ArrangeKind, cols: number, n: number) =>
  kind === 'row' ? n : kind === 'column' ? 1 : Math.max(1, Math.min(50, n, Math.round(cols)))

/** Как на холсте: ряд — слева направо, колонка — сверху вниз, сетка — строками по `cols` сверху вниз, в строке слева направо. */
export function canvasOrder<T>(entries: T[], bounds: (e: T) => Bounds, kind: ArrangeKind, cols: number): T[] {
  const by = (axis: 'x' | 'y') => (a: T, b: T) => mid(bounds(a), axis) - mid(bounds(b), axis) || mid(bounds(a), axis === 'x' ? 'y' : 'x') - mid(bounds(b), axis === 'x' ? 'y' : 'x')
  if (kind !== 'grid') return [...entries].sort(by(kind === 'row' ? 'x' : 'y'))
  const rows = [...entries].sort(by('y')), n = gridCols(kind, cols, entries.length), out: T[] = []
  for (let i = 0; i < rows.length; i += n) out.push(...rows.slice(i, i + n).sort(by('x')))
  return out
}

/** Края слоя по оси после сдвига: у наклонённого в 3D слоя углы движутся с разным масштабом перспективы. */
const span = (item: AlignItem, axis: 'x' | 'y', shift: number) => {
  const v = item.corners.map(p => p[axis] + p.k * shift)
  return [Math.min(...v), Math.max(...v)]
}

/** Ряд вдоль оси: каждый следующий начинается ровно через отступ от настоящего края предыдущего. */
function line(items: AlignItem[], axis: 'x' | 'y', gap: number, center: number) {
  const run = (start: number) => {
    let at = start
    const shifts = items.map(item => {
      const shift = alignShift(item, axis, 0, at)
      at = span(item, axis, shift)[1] + gap
      return shift
    })
    return { shifts, length: at - gap - start }
  }
  const size = items.reduce((sum, item) => sum + item.bounds[`${axis}1`] - item.bounds[`${axis}0`], 0) + gap * (items.length - 1)
  // Второй проход ставит середину точно: у перспективы ширина зависит от места
  const first = run(center - size / 2)
  return run(center - first.length / 2).shifts
}

/** Сдвиги в плоскости кадра для каждого слоя (порядок `items` — порядок раскладки) вокруг точки `origin`. */
export function arrangeShifts(items: AlignItem[], P: ArrangeParams, origin: [number, number]): [number, number][] {
  const cross = P.kind === 'column' ? 'x' : 'y', edge = EDGE[P.align]
  const crossShift = (item: AlignItem, lo: number, hi: number) => alignShift(item, cross, edge, lo + (hi - lo) * edge)
  if (P.kind !== 'grid') {
    const along = line(items, P.kind === 'row' ? 'x' : 'y', P.gap, origin[P.kind === 'row' ? 0 : 1])
    const size = Math.max(...items.map(item => item.bounds[`${cross}1`] - item.bounds[`${cross}0`]))
    const c = origin[cross === 'x' ? 0 : 1], cs = items.map(item => crossShift(item, c - size / 2, c + size / 2))
    return items.map((_, i) => P.kind === 'row' ? [along[i], cs[i]] : [cs[i], along[i]])
  }
  const n = items.length, cols = gridCols('grid', P.cols, n), rows = Math.ceil(n / cols)
  const w = Array<number>(cols).fill(0), h = Array<number>(rows).fill(0)
  items.forEach((item, i) => {
    w[i % cols] = Math.max(w[i % cols], item.bounds.x1 - item.bounds.x0)
    h[Math.floor(i / cols)] = Math.max(h[Math.floor(i / cols)], item.bounds.y1 - item.bounds.y0)
  })
  const starts = (sizes: number[], gap: number, center: number) => {
    let at = center - (sizes.reduce((a, b) => a + b, 0) + gap * (sizes.length - 1)) / 2
    return sizes.map(size => { const s = at; at += size + gap; return s })
  }
  const x = starts(w, P.gap, origin[0]), y = starts(h, P.gapY, origin[1])
  return items.map((item, i) => {
    const col = i % cols, row = Math.floor(i / cols)
    return [alignShift(item, 'x', 0.5, x[col] + w[col] / 2), crossShift(item, y[row], y[row] + h[row])]
  })
}

/** Ручка отступа: ромб посреди промежутка. `m` — как быстро ромб едет при росте отступа (центр раскладки стоит). */
export interface GapHandle { axis: 'x' | 'y'; key: string; x: number; y: number; m: number; gap: Bounds }

function between(a: Bounds, b: Bounds, axis: 'x' | 'y', lo?: number, hi?: number): Omit<GapHandle, 'key' | 'm'> {
  const o = axis === 'x' ? 'y' : 'x'
  let o0 = Math.max(a[`${o}0`], b[`${o}0`]), o1 = Math.min(a[`${o}1`], b[`${o}1`])
  if (o0 > o1) o0 = o1 = (mid(a, o) + mid(b, o)) / 2
  const g0 = lo ?? a[`${axis}1`], g1 = hi ?? b[`${axis}0`], c = (g0 + g1) / 2, oc = (o0 + o1) / 2
  const gap = axis === 'x' ? { x0: g0, x1: g1, y0: o0, y1: o1 } : { x0: o0, x1: o1, y0: g0, y1: g1 }
  return { axis, x: axis === 'x' ? c : oc, y: axis === 'x' ? oc : c, gap }
}

/** Ручки между соседями по рамкам в порядке раскладки; у сетки — между столбцами в каждой строке и между строками в каждом столбце. */
export function gapHandles(bounds: Bounds[], P: ArrangeParams): GapHandle[] {
  const n = bounds.length, cols = gridCols(P.kind, P.cols, n), rows = Math.ceil(n / cols), out: GapHandle[] = []
  const at = (r: number, c: number) => r * cols + c < n ? bounds[r * cols + c] : null
  for (let r = 0; r < rows; r++) for (let c = 0; c + 1 < cols; c++) {
    const a = at(r, c), b = at(r, c + 1)
    if (a && b) out.push({ ...between(a, b, 'x'), key: `x${r}-${c}`, m: c + 0.5 - (cols - 1) / 2 })
  }
  for (let r = 0; r + 1 < rows; r++) {
    // Промежуток строк — от самого низкого края строки до самого высокого края следующей
    const lo = Math.max(...bounds.slice(r * cols, (r + 1) * cols).map(b => b.y1)), hi = Math.min(...bounds.slice((r + 1) * cols, (r + 2) * cols).map(b => b.y0))
    for (let c = 0; c < cols; c++) {
      const a = at(r, c), b = at(r + 1, c)
      if (a && b) out.push({ ...between(a, b, 'y', lo, hi), key: `y${r}-${c}`, m: r + 0.5 - (rows - 1) / 2 })
    }
  }
  return out
}

/** Отступ по тяге ромба: от центра раскладки наружу — больше. Крайние ромбы идут за мышью, средние — не быстрее её. */
export const gapFromDrag = (start: number, delta: number, m: number) => Math.round(start + (m < 0 ? -1 : 1) * delta / Math.max(1, Math.abs(m)))
