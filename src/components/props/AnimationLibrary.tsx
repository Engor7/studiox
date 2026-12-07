/// Библиотека разделяет движение текста и целого слоя. Открывается рядом с кнопкой — вплотную справа от левой панели,
/// верхом на уровне кнопки (просьба 2026-12-06; раньше стояла у правого края окна).
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { TbSearch, TbX } from '../ui/icons'
import { TEXT_ANIM_PRESETS, layerPresets, type AnimEdge } from '../../lib/enterExit'
import { TEXT_ANIM_GROUPS, TEXT_UNITS } from '../../lib/textAnimationPresets'
import { applySelectedAnimation } from '../../lib/animationActions'
import { useEditor } from '../../store/editor'
import type { Clip } from '../../lib/types'
import { AnimationThumb } from './AnimationThumb'
import { cx, SEG, SEG_OFF, SEG_ON } from '../ui/controls'

const GROUPS = [{ id: 'all', name: 'Все' }, { id: 'basic', name: 'Базовые' }, { id: 'soft', name: 'Мягкие' }, { id: 'accent', name: 'Акцентные' }, { id: 'jelly', name: 'Пластичные' }, { id: '3d', name: '3D' }]
export type AnimationScope = 'text' | 'layer'

export function AnimationLibrary({ clip, edge, anchor, onClose, scope = 'layer' }: { clip: Clip; edge: AnimEdge; anchor: RefObject<HTMLButtonElement | null>; onClose: () => void; scope?: AnimationScope }) {
  const panel = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState(''), [group, setGroup] = useState('all')
  const [pos, setPos] = useState({ left: 0, top: 16, width: 560, height: 660 })
  const text = scope === 'text', model = clip.kind === 'model', source = text ? TEXT_ANIM_PRESETS : layerPresets(clip, edge)
  const groups = text ? [{ id: 'all', name: 'Все' }, ...TEXT_ANIM_GROUPS] : model ? GROUPS.filter(g => g.id === 'all' || source.some(p => p.group === g.id)) : clip.kind === 'line' ? [GROUPS[0], { id: 'line', name: 'Линия' }, ...GROUPS.slice(1)] : GROUPS
  useLayoutEffect(() => {
    const place = () => {
      const b = anchor.current?.getBoundingClientRect(), side = anchor.current?.closest('[data-effects-panel]')?.getBoundingClientRect()
      const left = Math.round((side?.right ?? 8) + 8), width = Math.min(560, innerWidth - left - 16), height = Math.min(660, innerHeight - 32)
      setPos({ left, top: Math.max(16, Math.min(b?.top ?? 60, innerHeight - height - 16)), width, height })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [anchor])
  useEffect(() => {
    search.current?.focus({ preventScroll: true })
    const down = (e: PointerEvent) => { if (e.target instanceof Node && !panel.current?.contains(e.target) && !anchor.current?.contains(e.target)) onClose() }
    const key = (e: KeyboardEvent) => { if (e.code === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); onClose(); anchor.current?.focus({ preventScroll: true }) } }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true); useEditor.setState({ animPreview: null }) }
  }, [anchor, onClose])
  const q = query.trim().toLocaleLowerCase('ru')
  const presets = source.filter(p => (group === 'all' || (text ? p.textGroup : p.group) === group) && (!q || `${p.name} ${p.desc} ${p.text ? TEXT_UNITS[p.text.unit] : ''}`.toLocaleLowerCase('ru').includes(q)))
  const sections = text ? TEXT_ANIM_GROUPS.map(g => ({ ...g, presets: presets.filter(p => p.textGroup === g.id) })).filter(g => g.presets.length) : [{ id: 'layer', name: '', desc: '', presets }]
  const top = () => panel.current?.querySelector('[data-anim-library-grid]')?.scrollTo(0, 0)
  return createPortal(<div ref={panel} data-anim-library={edge} data-anim-library-scope={model ? 'model' : scope} role="dialog" aria-modal="false" aria-label={text ? 'Библиотека анимаций текста' : model ? 'Библиотека анимаций 3D-модели' : edge === 'enter' ? 'Все анимации появления' : 'Все анимации исчезновения'}
    onPointerDown={e => e.stopPropagation()} className="fixed z-[60] flex flex-col overflow-hidden rounded-xl bg-panel shadow-[0_18px_60px_-12px_#000c] ring-1 ring-line-strong" style={pos}>
    <div className="shrink-0 border-b border-line px-4 pt-3 pb-3">
      <div className="mb-3 flex items-center gap-2"><div className="flex-1"><span className="text-[13px] font-semibold">{text ? 'Анимации текста' : model ? 'Анимации 3D-модели' : edge === 'enter' ? 'Анимации появления' : 'Анимации исчезновения'}</span>{(text || model) && <span className="ml-2 text-[11px] text-muted">{edge === 'enter' ? 'Появление' : 'Исчезновение'}</span>}</div><button type="button" aria-label="Закрыть библиотеку анимаций" onClick={onClose} className="rounded p-1 text-muted hover:bg-hover hover:text-fg"><TbX size={16} /></button></div>
      <label className="mb-3 flex h-8 items-center gap-2 rounded-md bg-bg px-2.5 ring-1 ring-line focus-within:ring-accent/60"><TbSearch size={14} className="text-dim" /><input ref={search} data-anim-search aria-label="Найти анимацию" placeholder="Найти анимацию" value={query} onChange={e => { setQuery(e.target.value); top() }} className="min-w-0 flex-1 bg-transparent text-[12px] outline-none" /><button type="button" aria-label="Очистить поиск" onClick={() => { setQuery(''); top(); search.current?.focus() }} className={cx('text-dim hover:text-fg', !query && 'invisible')}><TbX size={12} /></button></label>
      <div className={cx('flex gap-0.5', SEG)} role="tablist" aria-label="Категории анимаций">{groups.map(g => <button type="button" key={g.id} role="tab" aria-selected={group === g.id} data-anim-category={g.id} onClick={() => { setGroup(g.id); top() }} className={cx('min-w-0 flex-1 rounded-md px-1 py-1.5 text-[11px] transition-colors', group === g.id ? SEG_ON : SEG_OFF)}>{g.name}</button>)}</div>
    </div>
    <div data-anim-library-grid className="min-h-0 flex-1 overflow-y-auto p-3">
      {presets.length ? <div className="space-y-5">{sections.map(g => <div key={g.id} data-anim-library-section={g.id}>
        {text && <div className="mb-2.5 flex items-center gap-2 px-0.5"><div><div className="text-[12px] font-medium text-fg">{g.name}</div><div className="mt-0.5 text-[10.5px] text-dim">{g.desc}</div></div><div className="mx-1 h-px flex-1 bg-line" /><span className="font-mono text-[10px] text-dim">{g.presets.length}</span></div>}
        <div className={cx('grid gap-2', text ? 'grid-cols-3' : 'grid-cols-4')}>{g.presets.map(p => <AnimationThumb key={p.id} clip={clip} edge={edge} preset={p} large active={clip[edge]?.preset === p.id} onClick={() => { applySelectedAnimation(clip.id, edge, p.id); onClose() }} />)}</div>
      </div>)}</div> : <p className="py-12 text-center text-[12px] text-muted">По этому запросу ничего не найдено</p>}
    </div>
    <div className="flex shrink-0 items-center justify-between border-t border-line px-4 py-2 text-[10.5px] text-dim"><span>Наведи — посмотреть на холсте · клик — применить</span><span>{presets.length} / {source.length}</span></div>
  </div>, document.body)
}
