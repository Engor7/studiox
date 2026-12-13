/// Заливки одинаковой воспринимаемой яркости в каждой теме (OKLCH L 0,575 и 0,62).
/// На тёмном фоне поднимаем яркость, на белом оставляем запас контраста для белых значков.
/// Второй тон — значки строк, рамка выделения, окна на строках свойств и дорожки папки.
/// CSS-переменные переключаются без перерисовки React, canvas читает их через themeColor.
import type { Clip } from '../../lib/types'

type Kind = Clip['kind']
type Tones = [fill: string, tone: string]

const DARK: Record<Kind, Tones> = {
  video: ['#1370f2', '#c6dcff'],
  image: ['#018898', '#8aedfd'],
  audio: ['#008f5f', '#a1efc6'],
  text: ['#924edd', '#e2d1ff'],
  shape: ['#bc39aa', '#ffc6f2'],
  line: ['#6063ec', '#d1d8fe'],
  model: ['#058c80', '#8ef0e2'],
  mask: ['#328f31', '#b6ecb2'],
  focus: ['#0282b9', '#b5e2ff'],
  adjust: ['#786bb9', '#d9d5ff'],
  null: ['#b74e82', '#ffc9df'],
  light: ['#3983a0', '#aae5fe'],
  group: ['#717a86', '#d2dcea'],
}

const LIGHT: Record<Kind, Tones> = {
  video: ['#2b80ff', '#0b469b'],
  image: ['#0697a8', '#025660'],
  audio: ['#009f6a', '#015b3b'],
  text: ['#a159f1', '#5c2f8e'],
  shape: ['#cd44ba', '#78206c'],
  line: ['#6c71ff', '#3b3c9b'],
  model: ['#069b8d', '#025850'],
  mask: ['#3b9e39', '#015d06'],
  focus: ['#0290cd', '#015276'],
  adjust: ['#8677cc', '#4c3d86'],
  null: ['#ca5890', '#821b54'],
  light: ['#3d91b2', '#00546d'],
  group: ['#7a8799', '#444c58'],
}

// Волна в тёмной теме светлая на более глубоком фоне, в светлой — тёмная на заливке клипа.
const WAVE = {
  dark: { video: ['#114dad', DARK.video[1]], audio: ['#006746', DARK.audio[1]] },
  light: { video: [LIGHT.video[0], '#062e73'], audio: [LIGHT.audio[0], '#003e2b'] },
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
