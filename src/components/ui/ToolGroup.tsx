/// Переключатель из нескольких кнопок-иконок (просьбы 2026-12-06, 2026-12-08, общий вид переключателей): подложка группы,
/// внутри с отступом 2 px выбранная кнопка — плашка светлее подложки. Радиусы 6/4 px, обводок нет — тонкая рамка внутри рамки выглядела
/// грязью. Так все переключатели: здесь, в `Segmented` и в своих рядах панелей (классы `SEG*`).
import type { ReactNode } from 'react'
import { cx, SEG, SEG_OFF, SEG_ON } from './controls'

export function ToolGroup({ children }: { children: ReactNode }) {
  return <div className={cx('flex items-center gap-0.5', SEG)}>{children}</div>
}

export function ToolBtn({ children, onClick, title, label, active, disabled, ...attrs }: { children: ReactNode; onClick: () => void; title: string; label?: string; active?: boolean; disabled?: boolean }) {
  return (
    <button
      {...attrs}
      type="button"
      title={title}
      onClick={onClick}
      onMouseDown={(e) => e.preventDefault()}
      aria-pressed={active}
      disabled={disabled}
      className={cx(
        'flex h-7 items-center justify-center transition-colors',
        label ? 'gap-1.5 px-2 text-[11.5px] font-medium' : 'w-8',
        active ? SEG_ON : disabled ? 'cursor-default text-muted opacity-50' : SEG_OFF,
      )}
    >
      {children}
      {label}
    </button>
  )
}
