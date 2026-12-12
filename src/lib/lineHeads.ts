/// Наконечники линии: у каждого конца свой — стрелки, точка, кольцо, точка в кольце, ромб, квадрат, черта.
/// Наконечник стоит на видимом конце и едет за прорисовкой; на коротком видимом участке вырастает с нуля.
/// Остриё — точно в конце пути, линия под наконечником укорочена на «врез». Покрытие наконечника объединяется
/// с линией (MAX), поэтому стык без двойной прозрачности, а цвет — цвет линии на этом конце.
import { linePoint, type LineShape } from './linePath'

export type LineHead = keyof typeof INK | 'none' | 'arrow' | 'sharp' | 'open' | 'dot' | 'ring' | 'target' | 'diamond' | 'square' | 'bar'

export const LINE_HEADS: { id: LineHead; name: string }[] = [
  { id: 'none', name: 'Нет' },
  { id: 'arrow', name: 'Стрелка' },
  { id: 'sharp', name: 'Острая' },
  { id: 'open', name: 'Открытая' },
  { id: 'bar', name: 'Черта' },
  { id: 'dot', name: 'Точка' },
  { id: 'ring', name: 'Кольцо' },
  { id: 'target', name: 'Точка в кольце' },
  { id: 'diamond', name: 'Ромб' },
  { id: 'square', name: 'Квадрат' },
  { id: 'flick', name: 'Росчерк' },
  { id: 'brush', name: 'Кисть' },
  { id: 'sketch', name: 'Набросок' },
  { id: 'loop', name: 'Петля' },
  { id: 'double', name: 'Двойной штрих' },
]

export const isLineHead = (v: unknown): v is LineHead => LINE_HEADS.some((h) => h.id === v)

// x, y и радиус пера в толщинах линии. Между опорными точками сглаживаем и путь, и нажим один раз.
type InkPoint = [number, number, number]
function stroke(...points: InkPoint[]) {
  const out = [points[0]]
  for (let i = 1; i < points.length; i++) {
    const a = points[Math.max(0, i - 2)], b = points[i - 1], c = points[i], d = points[Math.min(points.length - 1, i + 1)]
    for (let j = 1; j <= 10; j++) {
      const t = j / 10
      // Сплайн Катмулла — Рома проходит через заданные точки.
      const at = (k: number) => {
        const m = (c[k] - a[k]) / 2, n = (d[k] - b[k]) / 2, delta = c[k] - b[k]
        return b[k] + t * (m + t * (3 * delta - 2 * m - n + t * (m + n - 2 * delta)))
      }
      out.push([at(0), at(1), at(2)])
    }
  }
  return out
}

const INK = {
  flick: [stroke([-4.9, -2.5, 0.06], [-3, -1.85, 0.35], [-0.25, -0.28, 0.51], [0, 0, 0.49], [-1.9, 1.05, 0.43], [-3.6, 2.95, 0.05])],
  brush: [stroke([-3.1, -3, 0.09], [-2, -1.48, 0.63], [-0.28, -0.35, 0.76], [0, 0, 0.52], [-1.8, 0.89, 0.53], [-4.6, 1.62, 0.08])],
  sketch: [
    stroke([-4, -2.55, 0.09], [-1.65, -1.22, 0.39], [0, 0, 0.44], [-2.7, 1.56, 0.36], [-4.5, 2.75, 0.07]),
    stroke([-3.3, 1.75, 0.06], [-2.78, -0.33, 0.25], [-3.04, -2.32, 0.19], [-1.7, -1.96, 0.14], [0.25, -0.08, 0.04]),
  ],
  loop: [stroke([-4.8, -1.95, 0.07], [-2.2, -1.73, 0.35], [0, 0, 0.5], [-2.3, 2.28, 0.39], [-3.95, 2.38, 0.26], [-3.46, 0.86, 0.21], [-1.25, -0.67, 0.04])],
  double: [
    stroke([-3, -2.9, 0.05], [-1.78, -1.39, 0.38], [0, 0, 0.5], [-2.05, 1.39, 0.37], [-3.3, 2.65, 0.05]),
    stroke([-5.6, -2.28, 0.06], [-3.15, -0.13, 0.37], [-4.15, 0.88, 0.31], [-5.2, 2, 0.07]),
  ],
}

export function inkStrokes(h: HeadDraw) {
  return h.ink ? INK[h.ink] : []
}

/** Номер вида в шейдере */
const KIND: Record<Exclude<LineHead, keyof typeof INK>, number> = { none: 0, arrow: 1, sharp: 2, open: 3, dot: 4, ring: 5, target: 6, diamond: 7, square: 8, bar: 9 }

/** Форма в единицах слоя. Начало координат — конец пути, ось x — наружу вдоль линии. Смысл a–d — у каждого вида свой, как в шейдере. */
export interface HeadGeom {
  ink?: keyof typeof INK
  kind: number
  a: number
  b: number
  c: number
  d: number
  /** На сколько укоротить линию под наконечником */
  cut: number
  /** Наконечник целиком в круге этого радиуса вокруг конца */
  ext: number
  /** Длина вдоль линии: по ней направление и рост на коротком участке */
  along: number
}

/**
 * Форма наконечника. width — толщина линии, size — размер в долях толщины, r — полутолщина линии у самого конца
 * (после сужения), round — круглый конец линии: от него зависит, насколько её укоротить, чтобы конец не торчал.
 */
export function headGeom(head: LineHead, width: number, size: number, r: number, round: boolean): HeadGeom | null {
  if (head === 'none' || !(size > 0) || !(width > 0)) return null
  const U = width, B = width * size
  if (head === 'flick' || head === 'brush' || head === 'sketch' || head === 'loop' || head === 'double') {
    return { kind: 10, ink: head, a: B, b: 0, c: 0, d: 0, cut: 0, ext: 6.3 * B, along: 4 * B }
  }
  const kind = KIND[head]
  switch (head) {
    case 'arrow': {
      // Треугольник с чуть скруглёнными углами: остриё в конце, линия уходит внутрь, пока её конец не спрячется
      const H = 2.8 * B, W = 1.6 * B, k = 0.1 * B, sin = W / Math.hypot(H, W)
      return { kind, a: H, b: W, c: k, d: 0, cut: Math.min(0.85 * H, (r / sin) * 1.02), ext: Math.hypot(H, W) + k, along: H }
    }
    case 'sharp': {
      // Остриё с вырезом сзади: линия входит в вырез и кончается внутри
      const H = 3.4 * B, W = 1.75 * B, notch = 0.6 * H, sin = W / Math.hypot(H, W)
      return { kind, a: H, b: W, c: notch, d: 0, cut: Math.min(0.55 * H, Math.max(0.3 * H, (r / sin) * 1.02)), ext: Math.hypot(H, W), along: H }
    }
    case 'open': {
      // Галочка толщиной линии: линия кончается в самой вершине, круглый стык закрывает её конец
      const H = 2.2 * B, W = 2 * B
      return { kind, a: H, b: W, c: U / 2, d: 0, cut: 0, ext: Math.hypot(H, W) + U / 2, along: H }
    }
    case 'bar':
      return { kind, a: 2 * B, b: U / 2, c: 0, d: 0, cut: 0, ext: 2 * B + U / 2, along: U }
    case 'dot':
      return { kind, a: 1.5 * B, b: 0, c: 0, d: 0, cut: 0, ext: 1.5 * B, along: 1.5 * B }
    case 'ring': {
      // Кольцо впереди конца: конец пути лежит на его средней линии, линия касается кольца
      const R = 1.6 * B, half = 0.4 * U
      return { kind, a: R, b: half, c: 0, d: 0, cut: round ? r : 0, ext: 2 * R + half, along: 2 * R }
    }
    case 'target': {
      // Тонкое кольцо, зазор и точка в середине
      const R = 2 * B, half = 0.3 * U
      return { kind, a: R, b: half, c: Math.max(0, R - half - 0.55 * B), d: 0, cut: round ? r : 0, ext: 2 * R + half, along: 2 * R }
    }
    case 'diamond': {
      const a = 2.5 * B, b = 1.65 * B, k = 0.08 * B
      return { kind, a, b, c: k, d: 0, cut: 0, ext: Math.max(a, b), along: a }
    }
    case 'square': {
      const a = 1.5 * B
      return { kind, a, b: 0, c: 0.28 * a, d: 0, cut: 0, ext: a * Math.SQRT2, along: a }
    }
  }
}

/** Наконечник к рисованию: место (единицы слоя), направление наружу, доля длины для окраски. */
export interface HeadDraw extends HeadGeom {
  x: number
  y: number
  dx: number
  dy: number
  u: number
}

/**
 * Где стоит наконечник: точка линии на доле u и направление наружу (sign: 1 — конец, −1 — начало).
 * Направление — по хорде длиной в половину наконечника назад по линии: на изгибе тело стрелки ложится вдоль линии,
 * а не по касательной в самом кончике.
 */
export function headPlace(sh: LineShape, u: number, sign: 1 | -1, back: number): { x: number; y: number; dx: number; dy: number } {
  const p = linePoint(sh, u), L = Math.max(1e-9, sh.length)
  const wrap = (v: number) => (sh.closed ? v - Math.floor(v) : Math.min(1, Math.max(0, v)))
  for (const k of [1, 0.25, 0.02]) {
    const q = linePoint(sh, wrap(u - (sign * back * k) / L))
    const dx = p[0] - q[0], dy = p[1] - q[1], l = Math.hypot(dx, dy)
    if (l > 1e-6) return { x: p[0], y: p[1], dx: dx / l, dy: dy / l }
  }
  return { x: p[0], y: p[1], dx: sign, dy: 0 }
}

const smooth = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t) }
/** Выскок с лёгким перелётом размера (easeOutBack): от 0 до 1 через ~1,1 */
const pop = (x: number) => { const t = Math.min(1, Math.max(0, x)) - 1, c = 1.70158; return 1 + (c + 1) * t * t * t + c * t * t }

/** Сколько пути ещё не дорисовано, доля длины, у просмотра анимации: в его копии прорисовка уже переведена в «Начало» и «Конец». */
export const headPreview = new WeakMap<object, number>()

export interface HeadOptions {
  heads: { start: LineHead; end: LineHead }
  /** Размеры начала и конца в долях толщины */
  sizes: [number, number]
  width: number
  round: boolean
}

/**
 * Наконечники на концах видимой части [s0, s1] (доли до сдвига, как у lineSpans) и сама видимая часть, укороченная на врезы.
 * У замкнутого пути целиком концов нет. grow — наконечник вырастает, пока видимая часть короче двух его длин.
 * remaining — «в конце прорисовки»: сколько пути ещё не дорисовано (единицы слоя); наконечник выскакивает на последних полутора своих длинах.
 */
export function placeHeads(sh: LineShape, o: HeadOptions, s0: number, s1: number, offset: number, grow = true, remaining?: number): { heads: HeadDraw[]; s0: number; s1: number } {
  const a0 = Math.min(1, Math.max(0, s0)), b0 = Math.min(1, Math.max(0, s1))
  const none = { heads: [], s0, s1 }
  if (sh.n < 2 || b0 <= a0 || (sh.closed && b0 - a0 >= 1) || (o.heads.start === 'none' && o.heads.end === 'none')) return none
  // Те же доли, что у видимых участков: начало первого и конец последнего
  const k = Math.floor(a0 + offset), ua = a0 + offset - k, ub = b0 + offset - k > 1 ? b0 + offset - k - 1 : b0 + offset - k
  const L = Math.max(1e-9, sh.length), vis = (b0 - a0) * L
  const heads: HeadDraw[] = [], cut = [0, 0]
  const ends = [[o.heads.start, o.sizes[0], ua, -1], [o.heads.end, o.sizes[1], ub, 1]] as const
  ends.forEach(([head, size, u, sign], i) => {
    const r = linePoint(sh, u)[2], full = headGeom(head, o.width, size, r, o.round)
    if (!full) return
    const g = (grow ? smooth(vis / (2 * full.along)) : 1) * (remaining === undefined ? 1 : pop(1 - remaining / (1.5 * full.along)))
    const geo = g !== 1 ? headGeom(head, o.width, size * g, r, o.round) : full
    if (!geo) return
    heads.push({ ...geo, ...headPlace(sh, u, sign, geo.along * 0.5), u })
    cut[i] = geo.cut
  })
  return { heads, s0: a0 + cut[0] / L, s1: b0 - cut[1] / L }
}
