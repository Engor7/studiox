/// Список всех эффектов по разделам с поиском — во вкладке «Эффекты» левой панели под применёнными. Нажатие добавляет
/// эффект выделенным слоям; он раскрывается выше, в применённых (звуковой — в разделе «Звук» правой панели).
import { useState } from 'react'
import { TbChevronDown, TbFold, TbPlus, TbSearch, TbSelector, TbX } from './ui/icons'
import { selectedClip, useEditor, type EditorState } from '../store/editor'
import type { Clip } from '../lib/types'
import { EFFECTS } from '../render/effects'
import { EFFECT_CATEGORIES } from '../render/effects/types'
import { effectiveLocked } from '../lib/tree'
import { hasSound } from '../lib/project'
import { addSelectedStroke } from '../lib/maskEdit'
import { layerSize } from '../lib/layerOverlay'
import { setSectionOpen } from '../lib/sectionsOpen'
import { hasImage } from '../lib/props'
import { isAudioFx } from '../lib/audioFx/types'
import { setFxGroupsOpen, setFxListOpen, useSidePanel } from '../lib/sidePanel'
import { effectMenu, type MenuItem } from './timeline/menus'
import { audioMenu } from './props/EffectsPanel'
import { cx } from './ui/controls'
import { fxFilter, type FxEntry } from '../lib/fxSearch'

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
    return list.length ? [{ title }, ...list.map((d) => ({ label: d.name, effectType: d.type, disabled: true }))] : []
  })

/** Почему эффект не добавить выделенному слою; null — можно */
export function fxHint(s: EditorState): string | null {
  const clip = selectedClip(s)
  if (!clip) return 'Выдели слой — эффект добавится на него'
  if (effectiveLocked(s.clips, clip)) return 'Слой заблокирован'
  return hasImage(clip) || hasSound(clip, s.assets) ? null : 'У этого слоя нет ни картинки, ни звука'
}

/** Есть ли у слоя что показать в применённых над списком: эффекты картинки или счётчик у текста */
export function hasAppliedFx(clip: Clip): boolean {
  return hasImage(clip) && (clip.effects.some((e) => !isAudioFx(e.type)) || (clip.kind === 'text' && !!clip.counter))
}

/** Список эффектов для выделенного слоя: разделы по запросу, подсказка, если добавлять нельзя, и само добавление.
 *  Общий для левой панели и окна ⌘E. */
export function useFxList(query: string, recent?: string[]) {
  const clip = useEditor(selectedClip)
  const sound = useEditor((s) => !!clip && hasSound(clip, s.assets))
  const hint = useEditor(fxHint)

  const usable = !!clip && !hint
  const items = usable
    ? [...(hasImage(clip) ? effectMenu(clip.id) : []), ...(sound ? audioMenu(clip.id).map((it) => (it.title ? { title: `Звук · ${it.title}` } : it)) : [])]
    : preview()
  const q = query.trim()
  // В поиске эффектов находим и анимированную маску.
  const draw: MenuItem | null = usable && hasImage(clip) ? {
    label: 'Прорисовка по траектории', effectType: 'mask:draw',
    onClick: () => {
      setSectionOpen('Маски', true)
      addSelectedStroke(clip.id, layerSize(clip, useEditor.getState().project))
    },
  } : null
  const all = groups(items)
  const entry = (it: MenuItem): FxEntry => ({ label: it.label!, type: it.effectType })
  // Русское и английское название, транслит, не та раскладка — см. lib/fxSearch
  const match = fxFilter(q, [...all.flatMap((g) => g.items), ...(draw ? [draw] : [])].map(entry))
  const shown = all
    .map((g) => ({ ...g, items: match ? g.items.filter((it) => match(entry(it))) : g.items }))
    .filter((g) => g.items.length)
  if (draw && match && q.length >= 2 && match(entry(draw))) shown.push({ title: 'Маски', items: [draw] })

  const apply = (it: MenuItem) => {
    if (!clip) return
    const before = new Set(clip.effects.map((e) => e.id))
    it.onClick?.()
    const added = useEditor.getState().clips.find((c) => c.id === clip.id)?.effects.find((e) => !before.has(e.id))
    if (!added) return
    // Без смены выделения: эффект мог добавиться сразу нескольким слоям
    useEditor.setState({ inspectorEffect: { clipId: clip.id, effectId: added.id } })
  }

  if (recent?.length && !q && usable) {
    // Берём сами пункты меню, чтобы сохранить ограничения слоя и действие на всё выделение.
    const available = new Map(shown.flatMap(g => g.items).map(it => [it.effectType, it]))
    if (draw) available.set(draw.effectType, draw)
    const last = recent.flatMap(type => available.get(type) ?? []).slice(0, 3)
    if (last.length) {
      const rest = shown.map(g => ({ ...g, items: g.items.filter(it => !last.includes(it)) }))
      return { shown: [{ title: 'Недавние', items: last }, ...rest.filter(g => g.items.length)], apply, hint }
    }
  }
  return { shown, apply, hint }
}

/** Раздел «Все эффекты» под применёнными: кнопка раскрывает поиск и список. Нельзя добавить — названия полупрозрачные,
 *  без поясняющих надписей (просьба 2026-12-06). У выделенного слоя без эффектов панель иначе пустая, поэтому список
 *  с поиском открыт сразу и не сворачивается (просьба 2026-12-08); с первым эффектом — снова как запомнила кнопка. */
export function EffectsBrowser() {
  const stored = useSidePanel((s) => s.listOpen)
  const forced = useEditor((s) => { const c = selectedClip(s); return !!c && !fxHint(s) && !hasAppliedFx(c) })
  const open = stored || forced
  const [query, setQuery] = useState('')
  const { shown, apply } = useFxList(query)
  const closed = useSidePanel((s) => s.closedFxGroups)
  const searching = !!query.trim()
  const anyOpen = shown.some(g => !closed.has(g.title))
  const toggleLabel = anyOpen ? 'Свернуть все разделы' : 'Развернуть все разделы'

  return (
    // Нижняя линия — как у разделов правой панели (Section); последним в панели её нет
    <div data-fx-browser="" className="border-b border-line">
      {/* Кнопка и поиск прилипают к верху, когда список прокручен */}
      <div className="sticky top-0 z-10 bg-panel">
        <button
          type="button"
          data-fx-list-toggle=""
          aria-expanded={open}
          disabled={forced}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setFxListOpen(!open)}
          className="flex h-10 w-full items-center gap-2 px-4 text-left text-[12.5px] font-medium text-muted transition-colors enabled:hover:text-fg"
        >
          Все эффекты
          {!forced && <TbChevronDown size={14} className={cx('ml-auto transition-transform', !open && '-rotate-90')} />}
        </button>
        {open && (
          <div className="flex items-center gap-2 px-3 pb-2">
            <div className="flex h-[30px] min-w-0 flex-1 items-center gap-2 rounded-[4px] bg-field px-2.5 ring-1 ring-line focus-within:ring-accent/60">
              <label className="flex h-full min-w-0 flex-1 items-center gap-2">
                <TbSearch size={13} className="shrink-0 text-dim" />
                <input
                  data-fx-search=""
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Escape' && (query ? setQuery('') : e.currentTarget.blur())}
                  placeholder="Поиск эффектов"
                  className="min-w-0 flex-1 bg-transparent text-[12px] outline-none placeholder:text-muted"
                />
              </label>
              {query && (
                <button
                  type="button"
                  data-fx-clear=""
                  aria-label="Очистить поиск"
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => setQuery('')}
                  className="-mr-1 grid size-6 place-items-center text-muted hover:text-fg"
                >
                  <TbX size={14} />
                </button>
              )}
            </div>
            {!searching && shown.length > 1 && (
              <button
                type="button"
                data-fx-groups-toggle=""
                title={toggleLabel}
                aria-label={toggleLabel}
                onMouseDown={e => e.preventDefault()}
                onClick={() => setFxGroupsOpen(shown.map(g => g.title), !anyOpen)}
                className="grid size-[30px] shrink-0 place-items-center text-muted hover:bg-hover hover:text-fg"
              >
                {anyOpen ? <TbFold size={16} /> : <TbSelector size={16} />}
              </button>
            )}
          </div>
        )}
      </div>
      {open && (
        <div className="pb-3">
          {shown.map(g => {
            const expanded = searching || !closed.has(g.title)
            return (
              <section key={g.title} className="mx-2 border-b border-line last:border-0">
                <h3>
                  <button
                    type="button"
                    data-fx-group={g.title}
                    aria-expanded={expanded}
                    disabled={searching}
                    onMouseDown={e => e.preventDefault()}
                    onClick={() => setFxGroupsOpen([g.title], !expanded)}
                    className="flex h-8 w-full items-center gap-1.5 px-2 text-left text-[12px] font-medium text-fg enabled:hover:bg-hover"
                  >
                    {!searching && <TbChevronDown size={14} className={cx('text-muted transition-transform', !expanded && '-rotate-90')} />}
                    {g.title}
                    <span className="ml-auto text-[11px] font-normal tabular-nums text-muted">{g.items.length}</span>
                  </button>
                </h3>
                {expanded && g.items.map((it) => (
                  <button
                    key={it.label}
                    type="button"
                    data-fx-add={it.label}
                    disabled={it.disabled}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => apply(it)}
                    className={cx('group flex h-[29px] w-full items-center gap-2 pl-7 pr-2 text-left text-[12.5px] text-fg transition-colors', it.disabled ? 'opacity-40' : 'hover:bg-hover')}
                  >
                    <span className="min-w-0 flex-1 truncate">{it.label}</span>
                    {!it.disabled && <TbPlus size={13} className="shrink-0 text-dim opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />}
                  </button>
                ))}
              </section>
            )
          })}
          {!shown.length && <p className="px-4 py-6 text-center text-[12px] text-dim">Ничего не нашлось</p>}
        </div>
      )}
    </div>
  )
}
