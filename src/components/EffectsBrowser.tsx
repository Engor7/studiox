/// Список всех эффектов по разделам с поиском — во вкладке «Эффекты» левой панели под применёнными. Нажатие добавляет
/// эффект выделенным слоям; он раскрывается выше, в применённых (звуковой — в разделе «Звук» правой панели).
import { useState } from 'react'
import { ChevronDown, Plus, Search } from 'lucide-react'
import { selectedClip, useEditor, type EditorState } from '../store/editor'
import { EFFECTS } from '../render/effects'
import { EFFECT_CATEGORIES } from '../render/effects/types'
import { effectiveLocked } from '../lib/tree'
import { hasSound } from '../lib/project'
import { hasImage } from '../lib/props'
import { setFxListOpen, useSidePanel } from '../lib/sidePanel'
import { effectMenu, type MenuItem } from './timeline/menus'
import { audioMenu } from './props/EffectsPanel'
import { cx } from './ui/controls'

interface Group {
  title: string
  items: MenuItem[]
}

/** Плоское меню с подписями разделов → разделы */
function groups(items: MenuItem[]): Group[] {
  const out: Group[] = []
  for (const it of items) {
    if (it.title) out.push({ title: it.title, items: [] })
    else if (it.label && out.length) out.at(-1)!.items.push(it)
  }
  return out
}

/** Без выделения: весь список для обзора, нажимать нечего */
const preview = (): MenuItem[] =>
  EFFECT_CATEGORIES.flatMap((title) => {
    const list = EFFECTS.filter((d) => d.category === title)
    return list.length ? [{ title }, ...list.map((d) => ({ label: d.name, disabled: true }))] : []
  })

/** Почему эффект не добавить выделенному слою; null — можно */
export function fxHint(s: EditorState): string | null {
  const clip = selectedClip(s)
  if (!clip) return 'Выдели слой — эффект добавится на него'
  if (effectiveLocked(s.clips, clip)) return 'Слой заблокирован'
  return hasImage(clip) || hasSound(clip, s.assets) ? null : 'У этого слоя нет ни картинки, ни звука'
}

/** Список эффектов для выделенного слоя: разделы по запросу, подсказка, если добавлять нельзя, и само добавление.
 *  Общий для левой панели и окна ⌘E. */
export function useFxList(query: string) {
  const clip = useEditor(selectedClip)
  const sound = useEditor((s) => !!clip && hasSound(clip, s.assets))
  const hint = useEditor(fxHint)

  const usable = !!clip && !hint
  const items = usable
    ? [...(hasImage(clip) ? effectMenu(clip.id) : []), ...(sound ? audioMenu(clip.id).map((it) => (it.title ? { title: `Звук · ${it.title}` } : it)) : [])]
    : preview()
  const q = query.trim().toLowerCase()
  const shown = groups(items)
    .map((g) => ({ ...g, items: q ? g.items.filter((it) => it.label!.toLowerCase().includes(q)) : g.items }))
    .filter((g) => g.items.length)

  const apply = (it: MenuItem) => {
    if (!clip) return
    const before = new Set(clip.effects.map((e) => e.id))
    it.onClick?.()
    const added = useEditor.getState().clips.find((c) => c.id === clip.id)?.effects.find((e) => !before.has(e.id))
    if (!added) return
    // Без смены выделения: эффект мог добавиться сразу нескольким слоям
    useEditor.setState({ inspectorEffect: { clipId: clip.id, effectId: added.id } })
  }

  return { shown, apply, hint }
}

/** Раздел «Все эффекты» под применёнными: кнопка раскрывает поиск и список. Нельзя добавить — названия полупрозрачные,
 *  без поясняющих надписей (просьба 2026-12-06). */
export function EffectsBrowser() {
  const open = useSidePanel((s) => s.listOpen)
  const [query, setQuery] = useState('')
  const { shown, apply } = useFxList(query)

  return (
    // Нижняя линия — как у разделов правой панели (Section): блок кончается чертой, свёрнутый или раскрытый
    <div data-fx-browser="" className="border-b border-line">
      {/* Кнопка и поиск прилипают к верху, когда список прокручен */}
      <div className="sticky top-0 z-10 bg-panel">
        <button
          type="button"
          data-fx-list-toggle=""
          aria-expanded={open}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setFxListOpen(!open)}
          className="flex w-full items-center gap-2 px-4 py-3 text-left text-[12px] font-semibold tracking-[0.08em] text-muted uppercase transition-colors hover:text-fg"
        >
          Все эффекты
          <ChevronDown size={14} className={cx('ml-auto transition-transform', !open && '-rotate-90')} />
        </button>
        {open && (
          <div className="px-3 pb-1">
            <label className="flex h-[30px] items-center gap-2 rounded-lg bg-bg px-2.5 ring-1 ring-line focus-within:ring-accent/60">
              <Search size={13} className="shrink-0 text-dim" />
              <input
                data-fx-search=""
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Escape' && (query ? setQuery('') : e.currentTarget.blur())}
                placeholder="Поиск"
                className="min-w-0 flex-1 bg-transparent text-[12px] outline-none placeholder:text-dim"
              />
            </label>
          </div>
        )}
      </div>
      {open && (
        <div className="pb-3">
          {shown.map((g) => (
            <section key={g.title} className="px-2 pt-2">
              <h3 className="px-2 py-1 text-[10.5px] font-semibold tracking-[0.08em] text-dim uppercase">{g.title}</h3>
              {g.items.map((it) => (
                <button
                  key={it.label}
                  type="button"
                  data-fx-add={it.label}
                  disabled={it.disabled}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => apply(it)}
                  className={cx('group flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[12.5px] text-fg transition-colors', it.disabled ? 'opacity-40' : 'hover:bg-hover')}
                >
                  <span className="min-w-0 flex-1 truncate">{it.label}</span>
                  {!it.disabled && <Plus size={13} className="shrink-0 text-dim opacity-0 group-hover:opacity-100" />}
                </button>
              ))}
            </section>
          ))}
          {!shown.length && <p className="px-4 py-6 text-center text-[12px] text-dim">Ничего не нашлось</p>}
        </div>
      )}
    </div>
  )
}
