/// Заливки по всему цветовому кругу, чтобы вид слоя находился среди многих (просьба 2026-12-14: розовый вернуть, видео синее,
/// звук зелёный). Нежные и не кричащие (просьбы того же дня «чуть нежнее» дважды): OKLCH L 0,59–0,64, C 0,09–0,15, белый значок от 3,4:1.
/// Жёлтых и коричневых нет (просьба 2026-12-08): тона 60–120° пропущены, свет — голубой, фокус — травяной.
/// В светлой теме заливки светлее, второй тон в тёмной светлый, в светлой глубокий.
/// Второй тон — значки строк, рамка выделения, окна на строках свойств и дорожки папки.
/// CSS-переменные переключаются без перерисовки React, canvas читает их через themeColor.
import type { Clip } from '../../lib/types'

type Kind = Clip['kind']
// Третий тон — рамка выделенного клипа; без него рамка вторым тоном
type Tones = [fill: string, tone: string, ring?: string]

const DARK: Record<Kind, Tones> = {
  video: ['#537dcc', '#c3d8ff'],
  image: ['#956bc9', '#e0cdfe'],
  audio: ['#4c9763', '#b6e5c1'],
  text: ['#c6648f', '#fec5db'],
  shape: ['#c87340', '#fecbaf'],
  line: ['#339890', '#a2e7e0'],
  model: ['#3f8ab7', '#afdffe'],
  mask: ['#ca6161', '#fec8c5'],
  focus: ['#609545', '#c3e3b5'],
  adjust: ['#b362b6', '#f0c8f1'],
  null: ['#6d74c7', '#ced5fe'],
  light: ['#3596a8', '#a1e4f2'],
  group: ['#748192', '#cbd9ec'],
}

// Светлая тема: заливки светлее и нежнее тёмной (просьба 2026-12-14: «сильно тёмные, не красиво») — у каждой
// яркость подобрана так, чтобы белый значок держал 3:1. Третий тон — рамка выделенного: насыщенный средний тон вида,
// не почти чёрный глубокий (просьба того же дня: «выделение чёрное не красиво»)
const LIGHT: Record<Kind, Tones> = {
  video: ['#6d93da', '#2e5297', '#3468cf'],
  image: ['#a783d7', '#63418b', '#864ac5'],
  audio: ['#61a173', '#146635', '#018542'],
  text: ['#d0789d', '#86345a', '#b63676'],
  shape: ['#cd8156', '#873d02', '#ad5004'],
  line: ['#4ea199', '#01635d', '#018078'],
  model: ['#5b9ac3', '#025c85', '#0277ab'],
  mask: ['#d77877', '#8c3436', '#bf353e'],
  focus: ['#71a05b', '#336314', '#3d8201'],
  adjust: ['#c27ac5', '#763a78', '#a438aa'],
  null: ['#868ed9', '#474b96', '#5c5fcb'],
  light: ['#4f9eae', '#01606e', '#047c8e'],
  group: ['#8795a6', '#4a5666', '#5f7086'],
}

// У видео под кадрами своя синяя полоса со светлой волной в обеих темах.
// У отдельного звука в светлой теме — тёмная волна на зелёном цвета заливки.
const WAVE = {
  dark: { video: ['#345d9a', DARK.video[1]], audio: ['#346443', '#b1f0c1'] },
  light: { video: ['#345d9a', '#b4defc'], audio: [LIGHT.audio[0], '#1a3e26'] },
}

const kinds = Object.keys(DARK) as Kind[]
const vars = (pal: Record<Kind, Tones>, wave: typeof WAVE.dark) => [
  ...kinds.map((k) => `--color-kind-${k}: ${pal[k][0]}; --color-kind-${k}-hi: ${pal[k][1]}; --color-kind-${k}-ring: ${pal[k][2] ?? pal[k][1]};`),
  ...(['video', 'audio'] as const).map((k) => `--color-wave-${k}: ${wave[k][0]}; --color-wave-${k}-hi: ${wave[k][1]};`),
].join(' ')

const style = document.createElement('style')
style.dataset.kindColors = ''
style.textContent = `:root { ${vars(DARK, WAVE.dark)} } :root[data-theme='light'] { ${vars(LIGHT, WAVE.light)} }`
document.head.append(style)

export const KIND_FILL = Object.fromEntries(kinds.map((k) => [k, `var(--color-kind-${k})`])) as Record<Kind, string>
export const KIND_COLOR = Object.fromEntries(kinds.map((k) => [k, `var(--color-kind-${k}-hi)`])) as Record<Kind, string>
export const KIND_RING = Object.fromEntries(kinds.map((k) => [k, `var(--color-kind-${k}-ring)`])) as Record<Kind, string>
