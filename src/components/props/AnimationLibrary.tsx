/// Выпадающая библиотека оставляет середину холста открытой для просмотра выбранного движения.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Search, X } from 'lucide-react'
import { ANIM_PRESETS, type AnimEdge } from '../../lib/enterExit'
import { applySelectedAnimation } from '../../lib/animationActions'
import { useEditor } from '../../store/editor'
import type { Clip } from '../../lib/types'
import { AnimationThumb } from './AnimationThumb'
import { cx } from '../ui/controls'

const GROUPS = [{ id: 'all', name: 'Все' }, { id: 'basic', name: 'Базовые' }, { id: 'soft', name: 'Мягкие' }, { id: 'accent', name: 'Акцентные' }, { id: '3d', name: '3D' }]

export function AnimationLibrary({ clip, edge, anchor, onClose }: { clip: Clip; edge: AnimEdge; anchor: RefObject<HTMLButtonElement | null>; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState(''), [group, setGroup] = useState('all')
  const [pos, setPos] = useState({ left: 0, top: 16, width: 560, height: 660 })
  useLayoutEffect(() => {
    const place = () => { const width = Math.min(560, innerWidth - 32), height = Math.min(660, innerHeight - 32), b = anchor.current?.getBoundingClientRect(); setPos({ left: innerWidth - width - 16, top: Math.max(16, Math.min((b?.bottom ?? 60) + 6, innerHeight - height - 16)), width, height }) }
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
  const presets = ANIM_PRESETS.filter(p => (group === 'all' || p.group === group) && (!q || `${p.name} ${p.desc}`.toLocaleLowerCase('ru').includes(q)))
  return createPortal(<div ref={panel} data-anim-library={edge} role="dialog" aria-modal="false" aria-label={edge === 'enter' ? 'Все анимации появления' : 'Все анимации исчезновения'}
    onPointerDown={e => e.stopPropagation()} className="fixed z-[60] flex flex-col overflow-hidden rounded-xl bg-panel shadow-[0_18px_60px_-12px_#000c] ring-1 ring-line-strong" style={pos}>
    <div className="shrink-0 border-b border-line px-4 pt-3 pb-3">
      <div className="mb-3 flex items-center gap-2"><span className="flex-1 text-[13px] font-semibold">{edge === 'enter' ? 'Анимации появления' : 'Анимации исчезновения'}</span><span className="font-mono text-[11px] text-dim">{ANIM_PRESETS.length}</span><button type="button" aria-label="Закрыть библиотеку анимаций" onClick={onClose} className="rounded p-1 text-muted hover:bg-hover hover:text-fg"><X size={16} /></button></div>
      <label className="mb-3 flex h-8 items-center gap-2 rounded-md bg-bg px-2.5 ring-1 ring-line focus-within:ring-accent/60"><Search size={14} className="text-dim" /><input ref={search} data-anim-search aria-label="Найти анимацию" placeholder="Найти анимацию" value={query} onChange={e => setQuery(e.target.value)} className="min-w-0 flex-1 bg-transparent text-[12px] outline-none" /><button type="button" aria-label="Очистить поиск" onClick={() => { setQuery(''); search.current?.focus() }} className={cx('text-dim hover:text-fg', !query && 'invisible')}><X size={12} /></button></label>
      <div className="flex gap-1" role="tablist" aria-label="Категории анимаций">{GROUPS.map(g => <button type="button" key={g.id} role="tab" aria-selected={group === g.id} data-anim-category={g.id} onClick={() => { setGroup(g.id); panel.current?.querySelector('[data-anim-library-grid]')?.scrollTo(0, 0) }} className={cx('flex-1 rounded-md px-1 py-1.5 text-[11px] transition-colors', group === g.id ? 'bg-accent/15 text-accent' : 'text-muted hover:bg-hover hover:text-fg')}>{g.name}</button>)}</div>
    </div>
    <div data-anim-library-grid className="min-h-0 flex-1 overflow-y-auto p-3">
      {presets.length ? <div className="grid grid-cols-4 gap-2">{presets.map(p => <AnimationThumb key={p.id} clip={clip} edge={edge} preset={p} large active={clip[edge]?.preset === p.id} onClick={() => { applySelectedAnimation(clip.id, edge, p.id); onClose() }} />)}</div> : <p className="py-12 text-center text-[12px] text-muted">По этому запросу ничего не найдено</p>}
    </div>
    <div className="flex shrink-0 items-center justify-between border-t border-line px-4 py-2 text-[10.5px] text-dim"><span>Наведи — посмотреть на холсте · клик — применить</span><span>{presets.length} / {ANIM_PRESETS.length}</span></div>
  </div>, document.body)
}
