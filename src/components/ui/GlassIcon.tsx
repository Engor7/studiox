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
  /** Вырезать объект — вырезание нейросетью: толстые скруглённые лезвия, кольца-ручки — матовое стекло; искры ИИ отдельно, в углу */
  cutout: {
    back: [
      'M10.18 15.37L20.92 9.95A0.93 0.93 0 0 0 20.2 8.24L8.82 12.12A1.77 1.77 0 1 0 10.18 15.37Z',
      'M14.08 17.38L17.96 6A0.93 0.93 0 0 0 16.25 5.28L10.83 16.02A1.77 1.77 0 1 0 14.08 17.38Z',
      'M5.3 1.9Q6.35 4.35 8.8 5.4Q6.35 6.45 5.3 8.9Q4.25 6.45 1.8 5.4Q4.25 4.35 5.3 1.9Z',
      'M10.9 0.75Q11.35 1.85 12.45 2.3Q11.35 2.75 10.9 3.85Q10.45 2.75 9.35 2.3Q10.45 1.85 10.9 0.75Z',
    ],
    front: [
      'M6.66 11.27a3.21 3.21 0 1 1 0 6.42a3.21 3.21 0 1 1 0 -6.42ZM6.66 12.9a1.58 1.58 0 1 0 0 3.16a1.58 1.58 0 1 0 0 -3.16Z',
      'M11.72 16.33a3.21 3.21 0 1 1 0 6.42a3.21 3.21 0 1 1 0 -6.42ZM11.72 17.96a1.58 1.58 0 1 0 0 3.16a1.58 1.58 0 1 0 0 -3.16Z',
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
