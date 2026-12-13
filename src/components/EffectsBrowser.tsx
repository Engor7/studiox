/// Список всех эффектов по разделам с поиском — во вкладке «Эффекты» левой панели под применёнными. Нажатие добавляет
/// эффект выделенным слоям; он раскрывается выше, в применённых (звуковой — в разделе «Звук» правой панели).
import { useState } from 'react'
import { TbChevronDown, TbPlus, TbSearch } from './ui/icons'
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
  const q = query.trim().toLowerCase()
  const shown = groups(items)
    .map((g) => ({ ...g, items: q ? g.items.filter((it) => it.label!.toLowerCase().includes(q)) : g.items }))
    .filter((g) => g.items.length)

  // В поиске эффектов находим и анимированную маску.
  const label = 'Прорисовка по траектории'
  const drawMatch = q.length >= 2 && [label.toLowerCase(), 'рисование от руки', 'кисть', 'write on'].some(name => name.includes(q))
  const draw: MenuItem | null = usable && hasImage(clip) ? {
    label, effectType: 'mask:draw',
    onClick: () => {
      setSectionOpen('Маски', true)
      addSelectedStroke(clip.id, layerSize(clip, useEditor.getState().project))
    },
  } : null
  if (draw && drawMatch) shown.push({ title: 'Маски', items: [draw] })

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
          <div className="px-3 pb-1">
            <label className="flex h-[30px] items-center gap-2 rounded-[3px] bg-field px-2.5 ring-1 ring-line focus-within:ring-accent/60">
              <TbSearch size={13} className="shrink-0 text-dim" />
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
              <h3 className="px-2 py-1 text-[11px] font-medium text-dim">{g.title}</h3>
              {g.items.map((it) => (
                <button
                  key={it.label}
                  type="button"
                  data-fx-add={it.label}
                  disabled={it.disabled}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => apply(it)}
                  className={cx('group flex h-7 w-full items-center gap-2 px-2 text-left text-[12.5px] text-fg transition-colors', it.disabled ? 'opacity-40' : 'hover:bg-hover')}
                >
                  <span className="min-w-0 flex-1 truncate">{it.label}</span>
                  {!it.disabled && <TbPlus size={13} className="shrink-0 text-dim opacity-0 group-hover:opacity-100" />}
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
