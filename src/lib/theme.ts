/// Тема оформления: тёмная, светлая или как в системе (просьбы 2026-12-07), переключатель — «Меню → Тема». Это вид интерфейса,
/// а не проект: выбор в localStorage, в историю и в файл проекта не попадает. «Как в системе» следит за prefers-color-scheme
/// и меняет тему сразу, без перезагрузки. Цвета — переменные `--color-*` в index.css, светлая переопределяет их у
/// `html[data-theme=light]`. До загрузки модулей атрибут ставит скрипт в index.html (та же логика): без вспышки тёмного.
/// Холсты (кривые, индикаторы уровня) рисуют цветами из `themeColor` и перерисовываются по `useTheme`.
import { create } from 'zustand'

export type Theme = 'dark' | 'light'
export type ThemeChoice = Theme | 'system'

const KEY = 'studiox.theme'
const media = window.matchMedia('(prefers-color-scheme: light)')

const stored = (): ThemeChoice => {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'light' || v === 'system' ? v : 'dark'
  } catch {
    return 'dark'
  }
}

const resolve = (choice: ThemeChoice): Theme => (choice === 'system' ? (media.matches ? 'light' : 'dark') : choice)

const apply = (theme: Theme) => {
  if (theme === 'light') document.documentElement.dataset.theme = 'light'
  else delete document.documentElement.dataset.theme
}

/** choice — что выбрал пользователь, theme — что сейчас на экране */
export const useTheme = create<{ choice: ThemeChoice; theme: Theme }>(() => {
  const choice = stored()
  return { choice, theme: resolve(choice) }
})
apply(useTheme.getState().theme)

media.addEventListener('change', () => {
  const { choice } = useTheme.getState()
  if (choice !== 'system') return
  const theme = resolve(choice)
  apply(theme)
  useTheme.setState({ theme })
})

export function setTheme(choice: ThemeChoice) {
  try {
    localStorage.setItem(KEY, choice)
  } catch {}
  const theme = resolve(choice)
  apply(theme)
  useTheme.setState({ choice, theme })
}

/** Текущее значение цветовой переменной темы: `themeColor('line')` → '#262631'. Для рисования на canvas. */
export const themeColor = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(`--color-${name}`).trim()
