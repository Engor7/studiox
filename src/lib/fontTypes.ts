/// Записи каталогов шрифтов: библиотека программы (`public/library/fonts.json`) и снимок каталога Google.
import type { FontStyle } from './fontFile.ts'

export type { FontStyle }

/** Начертание библиотеки: файл от `/library/fonts/`, насыщенность или диапазон вариативного шрифта */
export interface LibFace {
  file: string
  weight: number | [number, number]
  italic?: boolean
}

export interface LibFamily {
  family: string
  style: FontStyle
  cyr: boolean
  /** files — файлы пользователя, google — скачано из Google Fonts */
  from: 'files' | 'google'
  faces: LibFace[]
}

export interface GoogleFont {
  family: string
  style: FontStyle
  weights: number[]
  italic?: boolean
  cyr?: boolean
  /** Место по популярности, 1 — самый популярный */
  pop: number
}
