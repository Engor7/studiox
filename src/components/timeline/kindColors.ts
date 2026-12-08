/// Цвета видов слоя на таймлайне. Просьба 2026-12-08: однотонные, разные и красивые; жёлтые, оранжевые и коричневые
/// заливки на тёмном выглядят уныло — их нет. Заливки клипов одной яркости (OKLCH L 0,52) и разного тона: были L 0,56 и C 0,19
/// или сколько влезает в sRGB (просьба 2026-12-08 «ярче все и красивее»), затем чуть темнее и спокойнее — L 0,52, C ×0,85
/// (просьба 2026-12-08 «чуть яркость убери, темнее немножко»);
/// звук — изумрудный; у служебных слоёв C 0,12, у папки — почти серый. Светлый тон — L 0,85 того же оттенка.
/// Светлая тема (просьба 2026-12-08 «подогнать цвета слоёв под белый, некоторые тусклые»): те же оттенки, заливка ярче —
/// L 0,66 и насыщенность ×1,25 от тёмной, значок в ней белый; второй тон — тёмный L 0,48 (значки в строках на белом, рамка выделенного).
/// KIND_FILL — заливка клипа, KIND_COLOR — второй тон: значок в строке и в клипе, рамка выделенного, окна клипов
/// на строках свойств, дорожки содержимого папки. Значения — переменные CSS, их правила для обеих тем ставит этот модуль:
/// смена темы перекрашивает клипы без перерисовки React. Холстам (волна, окна клипов) — `themeColor('kind-video-hi')`, `themeColor('wave-audio')`.
import type { Clip } from '../../lib/types'

type Kind = Clip['kind']
type Tones = [fill: string, tone: string]

const DARK: Record<Kind, Tones> = {
  video: ['#2365c4', '#b0d0ff'],
  image: ['#1c748c', '#77defe'],
  audio: ['#1d7b55', '#89e4b6'],
  text: ['#7f4ab2', '#dcbffe'],
  shape: ['#9f3b8b', '#fcb2e8'],
  line: ['#5a58c2', '#c3c9fe'],
  model: ['#1d7873', '#6be5dd'],
  mask: ['#387948', '#99e2a7'],
  focus: ['#1d7294', '#8cdafe'],
  adjust: ['#675ea0', '#ccc6fe'],
  null: ['#86538a', '#f2b5f6'],
  light: ['#2e6ea0', '#a3d4fe'],
  group: ['#636973', '#c6cedb'],
}

const LIGHT: Record<Kind, Tones> = {
  video: ['#448fff', '#0157c0'],
  image: ['#2ea1c1', '#066880'],
  audio: ['#30aa78', '#056f4a'],
  text: ['#b06af3', '#792eb6'],
  shape: ['#da56c0', '#9d1087'],
  line: ['#7f80fe', '#4f42ca'],
  model: ['#2fa69f', '#036c67'],
  mask: ['#52a867', '#0f7033'],
  focus: ['#309fcc', '#036789'],
  adjust: ['#9084db', '#5c4ea0'],
  null: ['#b975be', '#804086'],
  light: ['#4499db', '#04629c'],
  group: ['#8b93a0', '#575e6a'],
}

/** Волна звука: фон полосы и столбики. В тёмной — тёмный фон и светлые столбики; в светлой — заливка цветом клипа и белые столбики,
    как белые значки на ярких клипах (светлая полоса выглядела бледной, просьба 2026-12-09) */
const WAVE = {
  dark: { video: ['#0b3a80', '#b0d0ff'], audio: ['#034a30', '#89e4b6'] },
  light: { video: ['#448fff', '#0b4fb8'], audio: ['#30aa78', '#0b7a4e'] },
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
