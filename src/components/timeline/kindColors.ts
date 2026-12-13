/// Заливки по всему цветовому кругу, чтобы вид слоя находился среди многих (просьба 2026-12-14: розовый вернуть, видео синее,
/// звук зелёный). Нежные и не кричащие (просьбы того же дня «чуть нежнее» дважды): OKLCH L 0,59–0,64, C 0,09–0,15, белый значок от 3,4:1.
/// Жёлтых и коричневых нет (просьба 2026-12-08): тона 60–120° пропущены, свет — голубой, фокус — травяной.
/// Заливки в обеих темах одни, второй тон в тёмной светлый, в светлой глубокий.
/// Второй тон — значки строк, рамка выделения, окна на строках свойств и дорожки папки.
/// CSS-переменные переключаются без перерисовки React, canvas читает их через themeColor.
import type { Clip } from '../../lib/types'

type Kind = Clip['kind']
type Tones = [fill: string, tone: string]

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

const LIGHT: Record<Kind, Tones> = {
  video: ['#537dcc', '#2e5297'],
  image: ['#956bc9', '#63418b'],
  audio: ['#4c9763', '#146635'],
  text: ['#c6648f', '#86345a'],
  shape: ['#c87340', '#873d02'],
  line: ['#339890', '#01635d'],
  model: ['#3f8ab7', '#025c85'],
  mask: ['#ca6161', '#8c3436'],
  focus: ['#609545', '#336314'],
  adjust: ['#b362b6', '#763a78'],
  null: ['#6d74c7', '#474b96'],
  light: ['#3596a8', '#01606e'],
  group: ['#748192', '#4a5666'],
}

// У видео под кадрами своя синяя полоса со светлой волной в обеих темах.
// У отдельного звука в светлой теме — тёмная волна на зелёном цвета заливки.
const WAVE = {
  dark: { video: ['#345d9a', DARK.video[1]], audio: ['#346443', '#b1f0c1'] },
  light: { video: ['#345d9a', '#b4defc'], audio: [LIGHT.audio[0], '#1a3e26'] },
}

const kinds = Object.keys(DARK) as Kind[]
const vars = (pal: Record<Kind, Tones>, wave: typeof WAVE.dark) => [
  ...kinds.map((k) => `--color-kind-${k}: ${pal[k][0]}; --color-kind-${k}-hi: ${pal[k][1]};`),
  ...(['video', 'audio'] as const).map((k) => `--color-wave-${k}: ${wave[k][0]}; --color-wave-${k}-hi: ${wave[k][1]};`),
].join(' ')

const style = document.createElement('style')
style.dataset.kindColors = ''
style.textContent = `:root { ${vars(DARK, WAVE.dark)} } :root[data-theme='light'] { ${vars(LIGHT, WAVE.light)} }`
document.head.append(style)

export const KIND_FILL = Object.fromEntries(kinds.map((k) => [k, `var(--color-kind-${k})`])) as Record<Kind, string>
export const KIND_COLOR = Object.fromEntries(kinds.map((k) => [k, `var(--color-kind-${k}-hi)`])) as Record<Kind, string>
