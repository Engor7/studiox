/// Стеклянные иконки StudioX (2026-12-05): свои рисунки в стиле «матовое стекло над деталью». Три слоя:
/// сплошная задняя деталь с градиентом; переднее стекло — крупное и полупрозрачное, перекрывает часть задней детали,
/// и сквозь него та видна размытым пятном (на этом перекрытии и держится вид стекла); тонкий светлый край стекла,
/// гаснущий книзу. В покое — нейтральное стекло, при наведении на кнопку (или у нажатой) задняя деталь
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
  /** Текст — сзади сплошная буква «А» (ножки и перекладина — толстые линии со скруглёнными концами), спереди
   *  стеклянный карандаш под 45°, остриём к низу правой ножки */
  text: {
    back: [
      'M4.55 20.16L10.25 4.26A1.65 1.65 0 0 0 7.15 3.14L1.45 19.04A1.65 1.65 0 0 0 4.55 20.16Z',
      'M7.15 4.26L12.85 20.16A1.65 1.65 0 0 0 15.95 19.04L10.25 3.14A1.65 1.65 0 0 0 7.15 4.26Z',
      'M4.94 15.6L12.46 15.6A1.4024999999999999 1.4024999999999999 0 0 0 12.46 12.8L4.94 12.8A1.4024999999999999 1.4024999999999999 0 0 0 4.94 15.6Z',
    ],
    front: [
      'M19.11 7.99L12.91 14.52Q12.67 14.77 12.56 15.1L10.83 20.14Q10.6 20.8 11.25 20.54L16.19 18.55Q16.52 18.42 16.76 18.17L22.96 11.64Q23.92 10.63 22.91 9.66L21.09 7.94Q20.08 6.97 19.11 7.99Z',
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
        <linearGradient id={`${id}e`} x1="0" y1="0" x2="0" y2="0.75">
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
          <path key={i} d={d} fillRule="evenodd" fill={`url(#${id}f)`} stroke={`url(#${id}e)`} strokeWidth="1" />
        ))}
      </g>
    </svg>
  )
}
