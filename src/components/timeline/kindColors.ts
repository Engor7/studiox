/// Цвет вида слоя на таймлайне: клип, значок в строке, окна клипов на строках свойств.
/// Просьба 2026-12-08: цвета по смыслу и разные — видео синее, звук зелёный, картинка бирюзовая, текст фиолетовый,
/// фигуры и линии оранжевые, свет жёлтый, папка серебристая. Одной яркости, чтобы ни один не кричал громче других.
import type { Clip } from '../../lib/types'

export const KIND_COLOR: Record<Clip['kind'], string> = {
  video: '#4c9aff',
  image: '#2fc7b4',
  audio: '#3ecf8e',
  text: '#a78bfa',
  shape: '#ff8a4c',
  line: '#ffb340',
  model: '#ff6b6b',
  light: '#ffd84d',
  mask: '#a3e635',
  focus: '#38d0f0',
  adjust: '#818cf8',
  null: '#e879f9',
  group: '#9aa3b2',
}

/** Волна звука: фон полосы и столбики — тёмный и светлый тон цвета клипа */
export const WAVE_BG: Record<'video' | 'audio', string> = { video: '#0e1a2c', audio: '#0c2218' }
export const WAVE_FG: Record<'video' | 'audio', string> = { video: '#8dbcff', audio: '#7fe0ad' }
