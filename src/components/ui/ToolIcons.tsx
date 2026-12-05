/// Иконки инструментов шапки (2026-12-05): рисунки, которые выбрал пользователь, цвет — currentColor, как у lucide.
/// «Фигура» — Fluent UI System Icons (Microsoft, MIT), «Текст» и «Вырезать объект» — Tabler Icons (Paweł Kuna, MIT).

type IconProps = { size?: number; className?: string }

/** Фигура: круг за скруглённым квадратом, заливка */
export function ShapesIcon({ size = 20, className }: IconProps) {
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} aria-hidden="true" className={className}>
      <path fill="currentColor" d="M23.25 15.5h7.603C29.887 8.993 24.276 4 17.5 4C10.044 4 4 10.044 4 17.5c0 6.776 4.993 12.387 11.5 13.353V23.25a7.75 7.75 0 0 1 7.75-7.75m0 2.5A5.25 5.25 0 0 0 18 23.25v15.5c0 2.9 2.35 5.25 5.25 5.25h15.5c2.9 0 5.25-2.35 5.25-5.25v-15.5c0-2.9-2.35-5.25-5.25-5.25z" />
    </svg>
  )
}

/** Текст: большая и маленькая «Т» */
export function TextIcon({ size = 20, className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" className={className}>
      <path fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 7V5h13v2m-6-2v14m2 0H8m7-6v-1h6v1m-3-1v7m-1 0h2" />
    </svg>
  )
}

/** Вырезать объект: ножницы, кольца слева */
export function ScissorsIcon({ size = 20, className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" className={className}>
      <path fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 7a3 3 0 1 0 6 0a3 3 0 1 0-6 0m0 10a3 3 0 1 0 6 0a3 3 0 1 0-6 0m5.6-8.4L19 19M8.6 15.4L19 5" />
    </svg>
  )
}
