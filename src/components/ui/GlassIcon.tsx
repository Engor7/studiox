/// Стеклянные иконки StudioX (2026-12-05): свои рисунки в стиле «матовое стекло над деталью». Три слоя:
/// задняя деталь с градиентом; переднее матовое стекло — сквозь него видна размытая задняя деталь; тонкий светлый
/// край стекла, гаснущий книзу. В покое — нейтральное стекло, при наведении на кнопку (или у нажатой) задняя деталь
/// и стекло окрашиваются в цвет иконки. Цвета — CSS-переменные (`.glass-icon` в index.css): ни перерисовки, ни анимации.
/// Иконки ставятся только туда, где их попросил пользователь.
import { useId } from 'react'
import { cx } from './controls'

/** Рисунок в сетке 24×24: задние детали и передние стёкла — пути SVG; дырки (кольца) — правилом evenodd. */
export interface GlassShape {
  back: string[]
  front: string[]
}

export const GLASS: Record<string, GlassShape> = {
  /** Вырезать объект — ножницы: кольца-ручки слева из матового стекла, толстые скруглённые лезвия вправо */
  cutout: {
    back: [
      'M7.47 10.7L20.14 20.71A0.9 0.9 0 0 0 21.35 19.38L10.23 7.68A2.05 2.05 0 0 0 7.47 10.7Z',
      'M10.23 16.32L21.35 4.62A0.9 0.9 0 0 0 20.14 3.29L7.47 13.3A2.05 2.05 0 0 0 10.23 16.32Z',
    ],
    front: [
      'M5.9 2.6a3.9 3.9 0 1 1 0 7.8a3.9 3.9 0 1 1 0 -7.8ZM5.9 4.85a1.65 1.65 0 1 0 0 3.3a1.65 1.65 0 1 0 0 -3.3Z',
      'M5.9 13.6a3.9 3.9 0 1 1 0 7.8a3.9 3.9 0 1 1 0 -7.8ZM5.9 15.85a1.65 1.65 0 1 0 0 3.3a1.65 1.65 0 1 0 0 -3.3Z',
    ],
  },
}

export type GlassTone = 'rose' | 'violet' | 'blue' | 'green' | 'amber' | 'magic'

export function GlassIcon({ shape, size = 20, tone = 'magic', className }: { shape: GlassShape; size?: number; tone?: GlassTone; className?: string }) {
  // Свои id у каждой копии: на странице может быть несколько одинаковых иконок
  const id = useId().replace(/:/g, '')
  const backFill = `url(#${id}b)`
  const stop = (v: string) => ({ stopColor: `var(${v})` })
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" data-glass-icon="" className={cx('glass-icon', `glass-${tone}`, className)}>
      <defs>
        <linearGradient id={`${id}b`} gradientUnits="userSpaceOnUse" x1="0" y1="2" x2="0" y2="22">
          <stop offset="0" style={stop('--gi-b0')} />
          <stop offset="1" style={stop('--gi-b1')} />
        </linearGradient>
        <linearGradient id={`${id}f`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" style={stop('--gi-f0')} />
          <stop offset="1" style={stop('--gi-f1')} />
        </linearGradient>
        {/* Свет на краю стекла: сверху, к середине гаснет */}
        <linearGradient id={`${id}e`} x1="0" y1="0" x2="0" y2="0.55">
          <stop offset="0" style={stop('--gi-e')} />
          <stop offset="1" style={{ ...stop('--gi-e'), stopOpacity: 0 }} />
        </linearGradient>
        {/* Задняя деталь видна вокруг стекла — под стеклом её место занимает размытая копия */}
        <mask id={`${id}o`} maskUnits="userSpaceOnUse" x="-12" y="-12" width="48" height="48">
          <rect x="-12" y="-12" width="48" height="48" fill="#fff" />
          {shape.front.map((d, i) => <path key={i} d={d} fill="#000" fillRule="evenodd" />)}
        </mask>
        <clipPath id={`${id}c`}>
          {shape.front.map((d, i) => <path key={i} d={d} clipRule="evenodd" />)}
        </clipPath>
        <filter id={`${id}r`} filterUnits="userSpaceOnUse" x="-12" y="-12" width="48" height="48">
          <feGaussianBlur stdDeviation="1.1" />
        </filter>
      </defs>
      <g mask={`url(#${id}o)`}>
        {shape.back.map((d, i) => <path key={i} d={d} fill={backFill} fillRule="evenodd" />)}
      </g>
      <g clipPath={`url(#${id}c)`}>
        <g filter={`url(#${id}r)`}>
          {shape.back.map((d, i) => <path key={i} d={d} fill={backFill} fillRule="evenodd" />)}
        </g>
        {shape.front.map((d, i) => (
          // Обводка по контуру, обрезанная стеклом: внутренний край толщиной в половину обводки
          <path key={i} d={d} fillRule="evenodd" fill={`url(#${id}f)`} stroke={`url(#${id}e)`} strokeWidth="1" />
        ))}
      </g>
    </svg>
  )
}
