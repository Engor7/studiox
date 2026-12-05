/// Стеклянные иконки StudioX (2026-12-05): свои рисунки в стиле «матовое стекло над деталью». Три слоя:
/// сплошная задняя деталь с градиентом; переднее стекло — крупное и полупрозрачное, перекрывает часть задней детали,
/// и сквозь него та видна размытым пятном (на этом перекрытии и держится вид стекла); тонкий светлый край стекла,
/// гаснущий книзу. В покое — нейтральное стекло, при наведении на кнопку (или у нажатой) задняя деталь
/// и стекло окрашиваются в цвет иконки. Цвета — CSS-переменные (`.glass-icon` в index.css): ни перерисовки, ни анимации.
/// Иконки ставятся только туда, где их попросил пользователь.
import { useId } from 'react'
import { cx } from './controls'

/** Рисунок в сетке 24×24: задние детали и передние стёкла — пути SVG; дырки (кольца) — правилом evenodd.
 *  top — чёткие детали поверх стекла (обойма карандаша), окрашены как задняя деталь. */
export interface GlassShape {
  back: string[]
  front: string[]
  top?: string[]
}

export const GLASS: Record<string, GlassShape> = {
  /** Вырезать объект — ножницы из двух половинок: задняя (кольцо сверху, лезвие вниз) сплошная, передняя — стекло,
   *  лежит на ней крест-накрест. Контур половинки общий у кольца и лезвия, вогнутые углы скруглены */
  cutout: {
    back: [
      'M5.68 10.19Q6.87 10.1 7.81 10.85L20.08 20.7A1.15 1.15 0 0 0 21.63 19.01L10.79 7.61Q9.96 6.74 9.95 5.54A4 4 0 1 0 5.68 10.19ZM6 4.5a1.7 1.7 0 1 0 0 3.4a1.7 1.7 0 1 0 0 -3.4Z',
    ],
    front: [
      'M9.95 18.46Q9.96 17.26 10.79 16.39L21.63 4.99A1.15 1.15 0 0 0 20.08 3.3L7.81 13.15Q6.87 13.9 5.68 13.81A4 4 0 1 0 9.95 18.46ZM6 16.1a1.7 1.7 0 1 0 0 3.4a1.7 1.7 0 1 0 0 -3.4Z',
    ],
  },
  /** Фигура — сзади сплошной круг, спереди стеклянный скруглённый квадрат, перекрывает его нижнюю левую четверть */
  shape: {
    back: [
      'M15 2.8a6.2 6.2 0 1 1 0 12.4a6.2 6.2 0 1 1 0 -12.4Z',
    ],
    front: [
      'M6.1 7.8H12.9A3.3 3.3 0 0 1 16.2 11.1V17.9A3.3 3.3 0 0 1 12.9 21.2H6.1A3.3 3.3 0 0 1 2.8 17.9V11.1A3.3 3.3 0 0 1 6.1 7.8Z',
    ],
  },
  /** Текст — по образцу draw-text: сзади тонкая буква «А», спереди толстый короткий стеклянный карандаш под 45°,
   *  остриём вниз влево, правая ножка буквы уходит под него; поверх стекла — обойма у острия */
  text: {
    back: [
      'M3.43 16.8L8.63 3.4A1.1 1.1 0 0 0 6.57 2.6L1.37 16A1.1 1.1 0 0 0 3.43 16.8Z',
      'M6.57 3.4L11.77 16.8A1.1 1.1 0 0 0 13.83 16L8.63 2.6A1.1 1.1 0 0 0 6.57 3.4Z',
      'M4.11 13.1L11.09 13.1A1.1 1.1 0 0 0 11.09 10.9L4.11 10.9A1.1 1.1 0 0 0 4.11 13.1Z',
    ],
    front: [
      'M17.71 8.11L10.12 15.7Q9.84 15.98 9.79 16.38L9.34 19.91Q9.2 21 10.29 20.86L13.82 20.41Q14.22 20.36 14.5 20.08L22.09 12.49Q23.79 10.79 22.09 9.09L21.11 8.11Q19.41 6.41 17.71 8.11Z',
    ],
    top: [
      'M10.72 15.17L11.14 14.74Q11.36 14.53 11.57 14.74L15.46 18.63Q15.67 18.84 15.46 19.06L15.03 19.48Q14.82 19.69 14.61 19.48L10.72 15.59Q10.51 15.38 10.72 15.17Z',
    ],
  },
}

export type GlassTone = 'rose' | 'violet' | 'blue' | 'green' | 'amber' | 'magic'

export function GlassIcon({ shape, size = 22, tone = 'magic', className }: { shape: GlassShape; size?: number; tone?: GlassTone; className?: string }) {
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
        {/* Свет на краю стекла: ярко сверху, ниже — слабый, но не гаснет: на 20 px по нему читается контур стекла */}
        <linearGradient id={`${id}e`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" style={stop('--gi-e')} />
          <stop offset="0.7" style={{ ...stop('--gi-e'), stopOpacity: 0.3 }} />
          <stop offset="1" style={{ ...stop('--gi-e'), stopOpacity: 0.3 }} />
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
          <feGaussianBlur stdDeviation="1.6" />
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
          <path key={i} d={d} fillRule="evenodd" fill={`url(#${id}f)`} stroke={`url(#${id}e)`} strokeWidth="1.1" />
        ))}
      </g>
      {shape.top?.map((d, i) => <path key={i} d={d} fill={backFill} fillRule="evenodd" />)}
    </svg>
  )
}
