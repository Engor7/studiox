/// Окно выбора эффекта по ⌘E / Ctrl+E: посреди экрана, сверху поиск с фокусом. ↑↓ — выбор, Enter или клик — добавить
/// выделенным слоям, Esc или клик мимо — закрыть. Список тот же, что во вкладке «Эффекты» левой панели.
import { useEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { create } from 'zustand'
import { useEditor } from '../store/editor'
import { useFxList } from './EffectsBrowser'
import { cx } from './ui/controls'
import type { MenuItem } from './timeline/menus'
import { effectDef } from '../render/effects'
import { addEffect, canInfluence } from '../lib/effects'
import { canRide } from '../lib/depthFront'
import { addSelectedFrontEffect, patchSelectedFront } from '../lib/effectSelection'
import { fxFilter } from '../lib/fxSearch'

type Attach = { clipId: string } & (
  | { proximity: true; passId?: never; fixed?: never }
  | { proximity?: false; passId: string; fixed?: boolean }
)
export const useEffectPicker = create<{ open: boolean; attach?: Attach }>(() => ({ open: false }))
export const openEffectPicker = (attach?: Attach) => useEffectPicker.setState({ open: true, attach })
const close = () => useEffectPicker.setState({ open: false, attach: undefined })

type Group = { title: string; items: MenuItem[] }

/** Для перехода: только эффекты вида картинки (`canRide`); сверху — уже стоящие на слое, они прикрепляются как есть.
 *  shown — полный список без поиска: искать надо среди того, что можно прикрепить */
function attachList(shown: Group[], at: Attach, query: string): Group[] {
  const clip = useEditor.getState().clips.find((c) => c.id === at.clipId)
  const name = (type: string) => effectDef(type)?.name ?? type
  const eligible = (type?: string) => !!type && (at.proximity ? canInfluence(type) : canRide(type))
  const groups = shown.filter((g) => g.title !== 'Недавние' && g.title !== 'Маски' && g.title !== 'Текст')
  const own = at.proximity ? [] : (clip?.effects ?? []).filter((e) => !e.proximity && canRide(e.type) && e.front?.pass !== at.passId)
  const match = fxFilter(query, [
    ...own.map((e) => ({ label: name(e.type), type: e.type })),
    ...groups.flatMap((g) => g.items.filter((it) => eligible(it.effectType)).map((it) => ({ label: it.label!, type: it.effectType }))),
  ])
  const mine = match ? own.filter((e) => match({ label: name(e.type), type: e.type })) : own
  const onLayer: MenuItem[] = mine.map((e) => {
    const same = mine.filter((x) => x.type === e.type)
    return { label: same.length > 1 ? `${name(e.type)} ${same.indexOf(e) + 1}` : name(e.type), effectType: `on:${e.id}`, onClick: () => patchSelectedFront(at.clipId, e.id, { pass: at.passId, when: at.fixed ? 'always' : 'edge' }) }
  })
  const catalog = groups
    .map((g) => ({
      ...g,
      items: g.items.filter((it) => eligible(it.effectType) && (!match || match({ label: it.label!, type: it.effectType }))).map((it) => ({
        ...it,
        onClick: () => {
          const id = at.proximity ? addEffect(at.clipId, it.effectType!, {}, { proximityMix: 1 })
            : addSelectedFrontEffect(at.clipId, at.passId, it.effectType!)
          if (id) useEditor.setState({ inspectorEffect: { clipId: at.clipId, effectId: at.fixed ? at.passId : id } })
        },
      })),
    }))
    .filter((g) => g.items.length)
  return onLayer.length ? [{ title: 'На слое', items: onLayer }, ...catalog] : catalog
}

export function EffectPicker() {
  const open = useEffectPicker((s) => s.open)
  return open ? <Picker /> : null
}

function Picker() {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const recent = useEditor(s => s.effectRecent)
  const attach = useEffectPicker((s) => s.attach)
  const attachLabel = attach?.proximity ? 'Эффект влияния' : attach?.fixed ? 'Эффект по глубине' : 'Эффект перехода'
  // У перехода свой отбор: поиск — внутри attachList среди того, что можно прикрепить
  const list = useFxList(attach ? '' : query, attach ? undefined : recent)
  const { apply } = list
  const shown = attach ? attachList(list.shown, attach, query) : list.shown
  const listRef = useRef<HTMLDivElement>(null)
  const flat = shown.flatMap((g) => g.items)
  const cur = Math.min(active, flat.length - 1)

  // Выбранная строка всегда видна при ходе стрелками
  useEffect(() => {
    listRef.current?.querySelector('[data-fx-active]')?.scrollIntoView({ block: 'nearest' })
  }, [cur, query])

  const pick = (it: MenuItem | undefined) => {
    if (!it) return
    if (attach) it.onClick?.()
    else apply(it)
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
        aria-label={attach ? attachLabel : 'Добавить эффект'}
        className="pop flex h-[min(480px,70vh)] w-full max-w-[420px] flex-col overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <label className="flex h-11 shrink-0 items-center gap-2.5 border-b border-line px-3.5">
          <Search size={15} className="shrink-0 text-muted" />
          <input
            data-fx-picker-search=""
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActive(0)
            }}
            onKeyDown={onKey}
            placeholder={attach ? attachLabel : 'Поиск эффекта'}
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted"
          />
        </label>
        {/* Клик по списку не уводит фокус из поиска: стрелки и Enter работают дальше */}
        <div ref={listRef} className="scroll-thin min-h-0 flex-1 overflow-y-auto py-1.5" onMouseDown={(e) => e.preventDefault()}>
          {shown.map((g) => (
            <section key={g.title} data-fx-recent={g.title === 'Недавние' ? '' : undefined} data-fx-group={g.title} className="px-1.5 pb-1.5">
              <h3 className="px-2 py-1.5 text-[11px] font-medium text-muted">{g.title}</h3>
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
                    className={cx('flex h-7 w-full items-center px-2 text-left text-[12.5px] text-fg', i === cur && 'bg-accent-soft')}
                  >
                    <span className="min-w-0 flex-1 truncate">{it.label}</span>
                    {i === cur && <span className="shrink-0 text-[11px] text-accent">↵</span>}
                  </button>
                )
              })}
            </section>
          ))}
          {!shown.length && <p className="px-4 py-6 text-center text-[12px] text-muted">Ничего не нашлось</p>}
        </div>
      </div>
    </div>
  )
}
