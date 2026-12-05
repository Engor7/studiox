/// Стеклянные иконки StudioX (2026-12-05): свои рисунки в стиле «матовое стекло над деталью». Три слоя:
/// задняя деталь с градиентом; переднее матовое стекло — сквозь него видна размытая задняя деталь; тонкий светлый
/// край стекла, гаснущий книзу. В покое — нейтральное стекло, при наведении на кнопку (или у нажатой) задняя деталь
/// и стекло окрашиваются в цвет иконки. Цвета — CSS-переменные (`.glass-icon` в index.css): ни перерисовки, ни анимации.
/// Иконки ставятся только туда, где их попросил пользователь.
import { useId } from 'react'
import { cx } from './controls'

/** Рисунок в сетке 24×24: задние детали и передние стёкла — пути SVG. */
export interface GlassShape {
  back: string[]
  front: string[]
}

export const GLASS: Record<string, GlassShape> = {
  /** Вырезать объект: человек (стекло) перед кругом-объектом — вырезаются и люди, и предметы */
  cutout: {
    back: ['M15.6 3.4a6.6 6.6 0 1 1 0 13.2a6.6 6.6 0 1 1 0-13.2Z'],
    front: [
      'M9 4.6a4 4 0 1 1 0 8a4 4 0 1 1 0-8Z',
      'M1.8 21c0-4.7 3.2-7.6 7.2-7.6s7.2 2.9 7.2 7.6c0 .6-.5 1-1.1 1H2.9c-.6 0-1.1-.4-1.1-1Z',
    ],
  },
}

export type GlassTone = 'rose' | 'violet' | 'blue' | 'green' | 'amber'

export function GlassIcon({ shape, size = 20, tone = 'rose', className }: { shape: GlassShape; size?: number; tone?: GlassTone; className?: string }) {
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
          {shape.front.map((d, i) => <path key={i} d={d} fill="#000" />)}
        </mask>
        <clipPath id={`${id}c`}>
          {shape.front.map((d, i) => <path key={i} d={d} />)}
        </clipPath>
        <filter id={`${id}r`} filterUnits="userSpaceOnUse" x="-12" y="-12" width="48" height="48">
          <feGaussianBlur stdDeviation="1.6" />
        </filter>
      </defs>
      <g mask={`url(#${id}o)`}>
        {shape.back.map((d, i) => <path key={i} d={d} fill={backFill} />)}
      </g>
      <g clipPath={`url(#${id}c)`}>
        <g filter={`url(#${id}r)`}>
          {shape.back.map((d, i) => <path key={i} d={d} fill={backFill} />)}
        </g>
        {shape.front.map((d, i) => (
          // Обводка по контуру, обрезанная стеклом: внутренний край толщиной в половину обводки
          <path key={i} d={d} fill={`url(#${id}f)`} stroke={`url(#${id}e)`} strokeWidth="1" />
        ))}
      </g>
    </svg>
  )
}
