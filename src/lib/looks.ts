/// Луки: чистые функции rgb → rgb в кодировке sRGB, значения 0..1. При первом использовании запекаются в решётку 33³.
/// Новый лук — одна запись в конце списка: в проекте хранится номер.
export type Rgb = [number, number, number]

export const LOOK_SIZE = 33
const TAU = Math.PI * 2

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
const luma = (c: Rgb) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
const map = (c: Rgb, fn: (x: number) => number): Rgb => [fn(c[0]), fn(c[1]), fn(c[2])]
const times = (c: Rgb, k: Rgb): Rgb => [c[0] * k[0], c[1] * k[1], c[2] * k[2]]
/** Насыщенность: 0 — серый той же яркости, 1 — как есть. */
const saturate = (c: Rgb, k: number): Rgb => mix([luma(c), luma(c), luma(c)], c, k)
/** S-образная кривая: 0, середина и 1 на месте, при k > 0 контраст растёт. */
const sCurve = (x: number, k: number) => x - (k * Math.sin(TAU * clamp01(x))) / TAU
/** Цвет с заданной яркостью. */
const atLuma = (c: Rgb, y: number): Rgb => {
  const k = y / luma(c)
  return [c[0] * k, c[1] * k, c[2] * k]
}

const TEAL: Rgb = [0.1, 0.62, 0.72]
const ORANGE: Rgb = [1, 0.62, 0.28]

function tealOrange(c: Rgb): Rgb {
  const y = luma(c)
  const chroma = Math.max(...c) - Math.min(...c)
  // Цветное идёт к своей стороне, серое: тени в бирюзу, света в оранж
  const warm = smooth(-0.2, 0.2, c[0] - c[2])
  const split = smooth(0.12, 0.72, y)
  const side = mix(TEAL, ORANGE, clamp01(chroma * 3) * warm + (1 - clamp01(chroma * 3)) * split)
  // Белое остаётся белым, иначе света уходят в кремовый
  const graded = mix(c, atLuma(side, y), 0.36 * (1 - 0.8 * smooth(0.68, 1, y)))
  return map(saturate(graded, 1.08), (x) => sCurve(x, 0.3))
}

function warmFilm(c: Rgb): Rgb {
  const warmed = times(c, [1.04, 1, 0.9])
  // Чёрные чуть приподняты и теплее, света плавно загибаются
  const curved = map(warmed, (x) => sCurve(x, 0.22))
  const toe = mix(curved, [curved[0] + 0.045, curved[1] + 0.03, curved[2] + 0.012], (1 - clamp01(luma(c) * 2.2)) ** 2)
  return map(saturate(toe, 0.94), (x) => x - 0.1 * Math.max(0, x - 0.72) ** 2)
}

function coldNoir(c: Rgb): Rgb {
  const y = luma(c)
  const cold = saturate(c, 0.22)
  const tinted = times(cold, [0.9, 0.97, 1.1])
  const deep = map(tinted, (x) => clamp01(x) ** 1.18)
  return map(mix(deep, atLuma([0.32, 0.45, 0.68], luma(deep)), 0.22 * (1 - smooth(0.1, 0.6, y))), (x) => sCurve(x, 0.62))
}

function matteFaded(c: Rgb): Rgb {
  const soft = saturate(c, 0.68)
  const curved = map(soft, (x) => sCurve(x, -0.18))
  const lifted = map(curved, (x) => 0.1 + x * 0.8)
  return mix(lifted, times(lifted, [1.02, 1.015, 0.95]), smooth(0.25, 0.85, luma(c)))
}

function contrastBw(c: Rgb): Rgb {
  // Как плёнка с красноватым фильтром: небо темнее, кожа светлее
  const m = sCurve(clamp01(c[0] * 0.5 + c[1] * 0.42 + c[2] * 0.08), 0.85)
  return [m, m, m]
}

export const LOOKS: { label: string; fn: (c: Rgb) => Rgb }[] = [
  { label: 'Теал и оранж', fn: tealOrange },
  { label: 'Тёплая плёнка', fn: warmFilm },
  { label: 'Холодный нуар', fn: coldNoir },
  { label: 'Матовый выцветший', fn: matteFaded },
  { label: 'Контрастный ч/б', fn: contrastBw },
]

/** Решётка N³: RGBA, красный меняется быстрее всего, синий медленнее всего. */
export function bakeLook(index: number, n = LOOK_SIZE) {
  const fn = (LOOKS[index] ?? LOOKS[0]).fn
  const out = new Float32Array(n * n * n * 4)
  let i = 0
  for (let b = 0; b < n; b++) {
    for (let g = 0; g < n; g++) {
      for (let r = 0; r < n; r++) {
        const c = fn([r / (n - 1), g / (n - 1), b / (n - 1)])
        out[i++] = clamp01(c[0])
        out[i++] = clamp01(c[1])
        out[i++] = clamp01(c[2])
        out[i++] = 1
      }
    }
  }
  return out
}
