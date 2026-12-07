/// Тема оформления: тёмная или светлая (просьба 2026-12-07), переключатель — «Меню → Тема». Это вид интерфейса, а не проект:
/// запоминается в localStorage, в историю и в файл проекта не попадает. Цвета — переменные `--color-*` в index.css, светлая
/// переопределяет их у `html[data-theme=light]`. До загрузки модулей атрибут ставит скрипт в index.html: без вспышки тёмного.
/// Холсты (волна звука, кривые, индикаторы уровня) рисуют цветами из `themeColor` и перерисовываются по `useTheme`.
import { create } from 'zustand'

export type Theme = 'dark' | 'light'

const KEY = 'studiox.theme'

const stored = (): Theme => {
  try {
    return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

const apply = (theme: Theme) => {
  if (theme === 'light') document.documentElement.dataset.theme = 'light'
  else delete document.documentElement.dataset.theme
}

export const useTheme = create<{ theme: Theme }>(() => ({ theme: stored() }))
apply(useTheme.getState().theme)

export function setTheme(theme: Theme) {
  try {
    localStorage.setItem(KEY, theme)
  } catch {}
  apply(theme)
  useTheme.setState({ theme })
}

/** Текущее значение цветовой переменной темы: `themeColor('line')` → '#262631'. Для рисования на canvas. */
export const themeColor = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(`--color-${name}`).trim()
