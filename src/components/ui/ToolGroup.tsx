/// Переключатель из нескольких кнопок-иконок (просьба 2026-12-06, общий вид переключателей): подложка группы, внутри
/// с небольшим отступом выбранная кнопка, заметно светлее. Обводок нет ни у подложки, ни у кнопки — тонкая рамка внутри
/// рамки выглядела грязью. Так — «выделение / лезвие» на таймлайне и «Камера / Свободный» в шапке.
import type { ReactNode } from 'react'
import { cx } from './controls'

export function ToolGroup({ children }: { children: ReactNode }) {
  return <div className="flex items-center gap-0.5 rounded-lg bg-raised p-0.5">{children}</div>
}

export function ToolBtn({ children, onClick, title, active, ...attrs }: { children: ReactNode; onClick: () => void; title: string; active: boolean }) {
  return (
    <button
      {...attrs}
      type="button"
      title={title}
      onClick={onClick}
      onMouseDown={(e) => e.preventDefault()}
      aria-pressed={active}
      className={cx('flex h-7 w-8 items-center justify-center rounded-md transition-colors', active ? 'bg-line-strong text-fg' : 'text-muted hover:text-fg')}
    >
      {children}
    </button>
  )
}
