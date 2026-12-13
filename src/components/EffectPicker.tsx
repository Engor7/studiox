/// Окно выбора эффекта по ⌘E / Ctrl+E: посреди экрана, сверху поиск с фокусом. ↑↓ — выбор, Enter или клик — добавить
/// выделенным слоям, Esc или клик мимо — закрыть. Список тот же, что во вкладке «Эффекты» левой панели.
import { useEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { create } from 'zustand'
import { useEditor } from '../store/editor'
import { useFxList } from './EffectsBrowser'
import { cx } from './ui/controls'
import type { MenuItem } from './timeline/menus'

export const useEffectPicker = create<{ open: boolean }>(() => ({ open: false }))
export const openEffectPicker = () => useEffectPicker.setState({ open: true })
const close = () => useEffectPicker.setState({ open: false })

export function EffectPicker() {
  const open = useEffectPicker((s) => s.open)
  return open ? <Picker /> : null
}

function Picker() {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const recent = useEditor(s => s.effectRecent)
  const { shown, apply } = useFxList(query, recent)
  const listRef = useRef<HTMLDivElement>(null)
  const flat = shown.flatMap((g) => g.items)
  const cur = Math.min(active, flat.length - 1)

  // Выбранная строка всегда видна при ходе стрелками
  useEffect(() => {
    listRef.current?.querySelector('[data-fx-active]')?.scrollIntoView({ block: 'nearest' })
  }, [cur, query])

  const pick = (it: MenuItem | undefined) => {
    if (!it) return
    apply(it)
    close()
  }

  const onKey = (e: React.KeyboardEvent) => {
    const step = e.code === 'ArrowDown' ? 1 : e.code === 'ArrowUp' ? -1 : 0
    if (step) {
      e.preventDefault()
      if (flat.length) setActive((cur + step + flat.length) % flat.length)
    } else if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      e.preventDefault()
      pick(flat[cur])
    } else if (e.code === 'Escape' || ((e.metaKey || e.ctrlKey) && e.code === 'KeyE')) {
      e.preventDefault()
      close()
    }
  }

  let n = -1
  return (
    <div data-fx-picker="" className="fixed inset-0 z-50 flex items-center justify-center scrim p-6" onMouseDown={close}>
      <div
        role="dialog"
        aria-label="Добавить эффект"
        className="pop flex h-[min(480px,70vh)] w-full max-w-[420px] flex-col overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <label className="flex h-11 shrink-0 items-center gap-2.5 border-b border-line px-3.5">
          <Search size={15} className="shrink-0 text-dim" />
          <input
            data-fx-picker-search=""
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActive(0)
            }}
            onKeyDown={onKey}
            placeholder="Поиск эффекта"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-dim"
          />
        </label>
        {/* Клик по списку не уводит фокус из поиска: стрелки и Enter работают дальше */}
        <div ref={listRef} className="scroll-thin min-h-0 flex-1 overflow-y-auto py-1.5" onMouseDown={(e) => e.preventDefault()}>
          {shown.map((g) => (
            <section key={g.title} data-fx-recent={g.title === 'Недавние' ? '' : undefined} className="px-1.5 pb-1.5">
              <h3 className="px-2 py-1.5 text-[11px] font-medium text-dim">{g.title}</h3>
              {g.items.map((it) => {
                const i = ++n
                return (
                  <button
                    key={it.label}
                    type="button"
                    tabIndex={-1}
                    data-fx-pick={it.label}
                    data-fx-active={i === cur ? '' : undefined}
                    onMouseMove={() => i !== cur && setActive(i)}
                    onClick={() => pick(it)}
                    className={cx('flex h-7 w-full items-center px-2 text-left text-[12.5px] text-fg', i === cur && 'bg-hover')}
                  >
                    <span className="min-w-0 flex-1 truncate">{it.label}</span>
                    {i === cur && <span className="shrink-0 text-[11px] text-dim">↵</span>}
                  </button>
                )
              })}
            </section>
          ))}
          {!shown.length && <p className="px-4 py-6 text-center text-[12px] text-dim">Ничего не нашлось</p>}
        </div>
      </div>
    </div>
  )
}
