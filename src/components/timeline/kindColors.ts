/// Цвета видов слоя на таймлайне. Просьба 2026-12-08: однотонные, разные и красивые; жёлтые, оранжевые и коричневые
/// заливки на тёмном выглядят уныло — их нет. Заливки клипов одной яркости (OKLCH L 0,56) и разного тона, насыщенные: C 0,19
/// или сколько влезает в sRGB (просьба 2026-12-08 «ярче все и красивее», раньше L 0,47 и часть слоёв тусклее видео и звука);
/// звук — изумрудный; у служебных слоёв C 0,12, у папки — почти серый. Светлый тон — L 0,85 того же оттенка.
/// KIND_FILL — заливка клипа, KIND_COLOR — тот же тон светлым: значок в строке и в клипе, рамка выделенного, окна клипов
/// на строках свойств, дорожки содержимого папки.
import type { Clip } from '../../lib/types'

const PALETTE: Record<Clip['kind'], [fill: string, light: string]> = {
  video: ['#1b6fe1', '#b0d0ff'],
  image: ['#03819e', '#77defe'],
  audio: ['#038a5c', '#89e4b6'],
  text: ['#8f4dcb', '#dcbffe'],
  shape: ['#b53b9d', '#fcb2e8'],
  line: ['#635fdf', '#c3c9fe'],
  model: ['#058680', '#6be5dd'],
  mask: ['#37884d', '#99e2a7'],
  focus: ['#067fa8', '#8cdafe'],
  adjust: ['#7367b6', '#ccc6fe'],
  null: ['#975a9c', '#f2b5f6'],
  light: ['#297ab6', '#a3d4fe'],
  group: ['#6e7581', '#c6cedb'],
}

const pick = (i: 0 | 1) => Object.fromEntries(Object.entries(PALETTE).map(([k, v]) => [k, v[i]])) as Record<Clip['kind'], string>
export const KIND_FILL = pick(0)
export const KIND_COLOR = pick(1)

/** Волна звука: фон полосы и столбики — тёмный и светлый тон цвета клипа */
export const WAVE_BG: Record<'video' | 'audio', string> = { video: '#0b3a80', audio: '#034a30' }
export const WAVE_FG: Record<'video' | 'audio', string> = { video: '#b0d0ff', audio: '#89e4b6' }
