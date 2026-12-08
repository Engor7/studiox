/// Цвета видов слоя на таймлайне. Просьба 2026-12-08: однотонные, разные и красивые; жёлтые, оранжевые и коричневые
/// заливки на тёмном выглядят уныло — их нет. Заливки клипов одной яркости (OKLCH L 0,52) и разного тона: были L 0,56 и C 0,19
/// или сколько влезает в sRGB (просьба 2026-12-08 «ярче все и красивее»), затем чуть темнее и спокойнее — L 0,52, C ×0,85
/// (просьба 2026-12-08 «чуть яркость убери, темнее немножко»);
/// звук — изумрудный; у служебных слоёв C 0,12, у папки — почти серый. Светлый тон — L 0,85 того же оттенка.
/// KIND_FILL — заливка клипа, KIND_COLOR — тот же тон светлым: значок в строке и в клипе, рамка выделенного, окна клипов
/// на строках свойств, дорожки содержимого папки.
import type { Clip } from '../../lib/types'

const PALETTE: Record<Clip['kind'], [fill: string, light: string]> = {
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

const pick = (i: 0 | 1) => Object.fromEntries(Object.entries(PALETTE).map(([k, v]) => [k, v[i]])) as Record<Clip['kind'], string>
export const KIND_FILL = pick(0)
export const KIND_COLOR = pick(1)

/** Волна звука: фон полосы и столбики — тёмный и светлый тон цвета клипа */
export const WAVE_BG: Record<'video' | 'audio', string> = { video: '#0b3a80', audio: '#034a30' }
export const WAVE_FG: Record<'video' | 'audio', string> = { video: '#b0d0ff', audio: '#89e4b6' }
