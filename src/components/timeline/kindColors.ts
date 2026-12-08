/// Цвета видов слоя на таймлайне. Просьба 2026-12-08: однотонные, разные и красивые; жёлтые, оранжевые и коричневые
/// заливки на тёмном выглядят уныло — их нет. Заливки клипов одной яркости (OKLCH L 0,47) и разного тона, насыщенные («ярче и красивее»),
/// звук — изумрудный, не болотный; у служебных слоёв тон спокойнее, у папки — почти серый.
/// KIND_FILL — заливка клипа, KIND_COLOR — тот же тон светлым: значок в строке и в клипе, рамка выделенного, окна клипов
/// на строках свойств, дорожки содержимого папки.
import type { Clip } from '../../lib/types'

const PALETTE: Record<Clip['kind'], [fill: string, light: string]> = {
  video: ['#2759a2', '#8ec6ff'],
  image: ['#006981', '#63d6f1'],
  audio: ['#006f49', '#70ddb1'],
  text: ['#6e4199', '#d8aeff'],
  shape: ['#8a3478', '#fba4e0'],
  line: ['#4e4fa1', '#b4baff'],
  model: ['#006c67', '#6ed9d2'],
  mask: ['#376742', '#9fd3a9'],
  focus: ['#1f637f', '#8dceee'],
  adjust: ['#5a5385', '#c3bcf5'],
  null: ['#714b74', '#dfb3e1'],
  light: ['#375f80', '#9ecaef'],
  group: ['#565b63', '#bec4ce'],
}

const pick = (i: 0 | 1) => Object.fromEntries(Object.entries(PALETTE).map(([k, v]) => [k, v[i]])) as Record<Clip['kind'], string>
export const KIND_FILL = pick(0)
export const KIND_COLOR = pick(1)

/** Волна звука: фон полосы и столбики — тёмный и светлый тон цвета клипа */
export const WAVE_BG: Record<'video' | 'audio', string> = { video: '#163564', audio: '#063d2a' }
export const WAVE_FG: Record<'video' | 'audio', string> = { video: '#8ec6ff', audio: '#70ddb1' }
