/// Заливки одинаковой воспринимаемой яркости в каждой теме (OKLCH L 0,625 и 0,64).
/// На тёмном фоне поднимаем яркость, на белом оставляем запас контраста для белых значков.
/// Второй тон — значки строк, рамка выделения, окна на строках свойств и дорожки папки.
/// CSS-переменные переключаются без перерисовки React, canvas читает их через themeColor.
import type { Clip } from '../../lib/types'

type Kind = Clip['kind']
type Tones = [fill: string, tone: string]

const DARK: Record<Kind, Tones> = {
  video: ['#2f82fe', '#d1e3ff'],
  image: ['#0493ca', '#c1e8ff'],
  audio: ['#01a16c', '#a8f5cd'],
  text: ['#8967fe', '#e0ddff'],
  shape: ['#049d8b', '#96f6e5'],
  line: ['#e54942', '#ffd6d1'],
  model: ['#029ba0', '#90f5f9'],
  mask: ['#1da152', '#b3f4c1'],
  focus: ['#4d9f03', '#c5f0b1'],
  adjust: ['#6579f5', '#d7e0ff'],
  null: ['#5f8cb8', '#cbe5ff'],
  light: ['#0398b1', '#abeeff'],
  group: ['#7c8999', '#d4e3f5'],
}

const LIGHT: Record<Kind, Tones> = {
  video: ['#3a88ff', '#074498'],
  image: ['#0598d0', '#005070'],
  audio: ['#03a66f', '#015839'],
  text: ['#8d6eff', '#4b3494'],
  shape: ['#03a290', '#01564c'],
  line: ['#ee4a42', '#891515'],
  model: ['#06a0a5', '#015558'],
  mask: ['#12a753', '#015928'],
  focus: ['#50a401', '#275700'],
  adjust: ['#687dfe', '#323c99'],
  null: ['#5e91c2', '#204c75'],
  light: ['#009db7', '#035361'],
  group: ['#7c8ea3', '#3f4b59'],
}

// У видео под кадрами своя синяя полоса со светлой волной в обеих темах.
// У отдельного звука в светлой теме остаётся тёмная волна на изумрудном.
const WAVE = {
  dark: { video: ['#1858b6', DARK.video[1]], audio: ['#006746', DARK.audio[1]] },
  light: { video: ['#1956ba', '#b6deff'], audio: [LIGHT.audio[0], '#003e2b'] },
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
