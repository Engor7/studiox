/// Инструмент «Фигура» в шапке и его окно выбора фигур. Звуки открываются отдельно, в своём окне.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Circle, Clock3, Loader2, Search, Shapes, Square, Star, X } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { loadShapes, SHAPE_CATEGORIES, shapeSvgUrl, type ShapeEntry } from '../../lib/library'
import { addLibraryShape, QUICK_NAMES, QUICK_SHAPES, shapeColor, shapeNames, SHAPE_COLORS, SHAPE_DRAG, type QuickShape } from '../../lib/shapeLibrary'
import { Toggle, cx } from '../ui/controls'
import { GLASS, GlassIcon } from '../ui/GlassIcon'

const GLYPHS = { rect: Square, ellipse: Circle, star: Star }
const PAGE_SIZE = 30

const close = () => useEditor.setState({ libraryOpen: false })

/** Инструмент «Фигура» в шапке (просьба 2026-12-05): нажатие добавляет прямоугольник, зажатие мышью открывает окно
 *  фигур, как группы инструментов в Photoshop; правый клик и стрелка вниз — тоже окно. Отдельной стрелки нет. */
const HOLD_MS = 350

export function ShapeTool() {
  const open = useEditor((s) => s.libraryOpen)
  const anchor = useRef<HTMLButtonElement>(null)
  // Окно уже открылось зажатием: отпускание кнопки не должно ещё и добавить прямоугольник
  const hold = useRef({ timer: 0, fired: false })
  const stop = () => window.clearTimeout(hold.current.timer)
  const show = () => useEditor.setState({ libraryOpen: true })
  useEffect(() => stop, [])
  return <>
    <button ref={anchor} type="button" data-shapes-button="" aria-label="Фигура" aria-haspopup="dialog" aria-expanded={open}
      title="Фигура — нажми: прямоугольник; зажми: окно фигур"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        hold.current.fired = false
        stop()
        hold.current.timer = window.setTimeout(() => { hold.current.fired = true; show() }, HOLD_MS)
      }}
      onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
      onClick={() => {
        if (hold.current.fired) { hold.current.fired = false; return }
        if (open) close()
        void addLibraryShape('rect')
      }}
      onContextMenu={(e) => { e.preventDefault(); show() }}
      onKeyDown={(e) => {
        if (e.code === 'Enter' || e.code === 'Space') e.stopPropagation()
        if (e.code === 'ArrowDown') { e.preventDefault(); show() }
      }}
      className={cx('flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:bg-raised', open && 'bg-raised')}>
      <GlassIcon shape={GLASS.shape} size={20} tone="blue" />
    </button>
    {open && <ShapeMenu anchor={anchor} />}
  </>
}

function ShapeMenu({ anchor }: { anchor: RefObject<HTMLButtonElement | null> }) {
  const favorites = useEditor((s) => s.shapeFavorites)
  const recent = useEditor((s) => s.shapeRecent)
  const previewColors = useEditor((s) => s.shapePreviewColors)
  const insertColors = useEditor((s) => s.shapeInsertColors)
  const panel = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const sentinel = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState({ left: 0, top: 0, height: 580, side: 'above' })
  const [entries, setEntries] = useState<ShapeEntry[]>([])
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [category, setCategory] = useState('all')
  const [query, setQuery] = useState('')
  const [light, setLight] = useState(false)
  const [page, setPage] = useState({ key: '', count: PAGE_SIZE })
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.current?.getBoundingClientRect()
      if (!r || !panel.current) return
      const above = Math.max(0, r.top - 14), below = Math.max(0, window.innerHeight - r.bottom - 14)
      const down = below >= 580 || below >= above
      const height = Math.min(580, down ? below : above)
      setAt({ left: Math.max(8, Math.min(r.left, window.innerWidth - panel.current.offsetWidth - 8)), top: down ? r.bottom + 6 : r.top - 6 - height, height, side: down ? 'below' : 'above' })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [anchor])
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!panel.current?.contains(e.target as Node) && !anchor.current?.contains(e.target as Node)) close()
    }
    const key = (e: KeyboardEvent) => {
      if (e.code === 'Escape') { e.stopImmediatePropagation(); close() }
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', key, true)
    }
  }, [anchor])
  useEffect(() => {
    let alive = true
    void loadShapes().then((e) => { if (alive) { setEntries(e); setError('') } }).catch(() => { if (alive) setError('Не удалось загрузить библиотеку') })
    return () => { alive = false }
  }, [retry])
  const byId = new Map(entries.map((e) => [e.id, e]))
  const names = shapeNames(entries)
  const ids = category === 'recent' ? recent : category === 'favorites' ? favorites : entries.filter((e) => category === 'all' || e.cat === category).map((e) => e.id)
  const shown = ids.filter((id) => (QUICK_NAMES[id as QuickShape] ?? names.get(id) ?? '').toLowerCase().includes(query.toLowerCase().trim()))
  const pageKey = `${category}|${query.trim().toLowerCase()}`
  const count = page.key === pageKey ? page.count : PAGE_SIZE
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
    setPage((p) => p.key === pageKey ? p : { key: pageKey, count: PAGE_SIZE })
  }, [pageKey])
  useEffect(() => {
    if (!sentinel.current || !scroll.current || count >= shown.length) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setPage((p) => ({ key: pageKey, count: Math.min(shown.length, (p.key === pageKey ? p.count : PAGE_SIZE) + PAGE_SIZE) }))
    }, { root: scroll.current, rootMargin: '120px' })
    observer.observe(sentinel.current)
    return () => observer.disconnect()
  }, [pageKey, count, shown.length])
  const drag = (e: React.DragEvent, id: string) => { e.dataTransfer.setData(SHAPE_DRAG, id); e.dataTransfer.effectAllowed = 'copy' }
  const favorite = (id: string) => useEditor.setState((s) => ({ shapeFavorites: s.shapeFavorites.includes(id) ? s.shapeFavorites.filter((v) => v !== id) : [...s.shapeFavorites, id] }))
  return createPortal(
    <div ref={panel} data-library="" data-shapes-menu="" data-shape-side={at.side} role="dialog" aria-label="Фигуры"
      className="fixed z-[60] flex w-[min(360px,calc(100vw-16px))] flex-col overflow-hidden rounded-lg bg-panel shadow-[0_16px_40px_-8px_#000] ring-1 ring-line-strong"
      style={{ left: at.left, top: at.top, height: at.height }}
      onKeyDown={(e) => { if ((e.code === 'Space' || e.code === 'Enter') && (e.target as HTMLElement).closest('button')) e.stopPropagation() }}
      onDragEnd={(e) => { if (e.dataTransfer.dropEffect === 'copy') close() }}>
      <svg width="0" height="0" aria-hidden="true" className="pointer-events-none absolute"><defs>
        {SHAPE_COLORS.map((color, i) => <filter key={color} id={`shape-tint-${i}`} colorInterpolationFilters="sRGB"><feFlood floodColor={color} /><feComposite in2="SourceGraphic" operator="in" /></filter>)}
      </defs></svg>
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-4">
        <Shapes size={14} className="text-muted" /><span className="text-[12px] font-semibold">Фигуры</span>
        <button type="button" title="Закрыть фигуры" data-library-close="" className="ml-auto rounded p-1 text-muted hover:bg-raised hover:text-fg" onClick={close}><X size={15} /></button>
      </div>
      <div className="grid shrink-0 grid-cols-3 gap-1 border-b border-line p-2">
        {QUICK_SHAPES.map((id) => { const Glyph = GLYPHS[id]; return <button type="button" key={id} data-shape-quick={id} draggable onDragStart={(e) => drag(e, id)} onClick={() => void addLibraryShape(id)} title={QUICK_NAMES[id]} style={{ color: previewColors ? shapeColor(id) : undefined }} className="flex flex-col items-center gap-1.5 rounded-md px-1 py-2 text-muted hover:bg-raised hover:text-fg"><Glyph size={28} strokeWidth={1.4} /><span className="max-w-full truncate text-[10px]">{QUICK_NAMES[id]}</span></button> })}
      </div>
      <div className="shrink-0 space-y-2 border-b border-line px-4 py-3">
        <div data-shape-preview-colors=""><Toggle label="Разноцветные миниатюры" checked={previewColors} onChange={(shapePreviewColors) => useEditor.setState({ shapePreviewColors })} /></div>
        <div data-shape-insert-colors=""><Toggle label="Добавлять с разными цветами" checked={insertColors} onChange={(shapeInsertColors) => useEditor.setState({ shapeInsertColors })} /></div>
      </div>
      <div className="shrink-0 p-3 pb-2">
        <label className="flex items-center gap-2 rounded-md bg-bg px-2 py-1.5 ring-1 ring-line"><Search size={13} className="shrink-0 text-dim" /><input aria-label="Поиск фигур" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Найти фигуру" className="min-w-0 flex-1 bg-transparent text-[11px] outline-none" /></label>
      </div>
      <div ref={scroll} className="scroll-thin min-h-0 flex-1 overflow-y-auto" data-library-scroll="">
        <div className="flex flex-wrap gap-1 px-3 pb-3" data-shape-categories="">
          {[['all', 'Все'], ['recent', 'Недавние'], ['favorites', 'Избранное'], ...Object.entries(SHAPE_CATEGORIES)].map(([id, label]) => <button type="button" key={id} data-shape-category={id} aria-pressed={category === id} onClick={() => setCategory(id)} className={cx('flex items-center gap-1 rounded px-2 py-1 text-[10.5px] transition', category === id ? 'bg-raised text-fg' : 'text-dim hover:bg-raised/60 hover:text-muted')}>{id === 'recent' && <Clock3 size={10} />}{id === 'favorites' && <Star size={10} />}{label}</button>)}
        </div>
        <div className="flex items-center justify-between border-t border-line px-3 py-2 text-[10px] text-dim"><span data-shape-count="">{shown.length} фигур</span><button type="button" data-shape-background="" aria-pressed={light} title="Фон миниатюр: светлый или тёмный" onClick={() => setLight(!light)} className="flex items-center gap-1.5 hover:text-fg"><span className={cx('h-3 w-3 rounded-sm ring-1 ring-line', light ? 'bg-white' : 'bg-bg')} />Фон</button></div>
        {error ? <div className="p-3 text-[11px] text-muted">{error}<button type="button" onClick={() => setRetry(retry + 1)} className="mt-2 block text-fg">Повторить</button></div> : !entries.length ? <Loader2 size={18} className="mx-auto my-6 animate-spin text-dim" /> : <div data-shape-grid="" className="grid grid-cols-3 gap-1.5 px-3 pb-3">
          {shown.slice(0, count).map((id) => {
            const entry = byId.get(id), Glyph = GLYPHS[id as QuickShape]
            const name = entry ? names.get(id)! : QUICK_NAMES[id as QuickShape]
            const color = shapeColor(id), filter = previewColors ? `url(#shape-tint-${SHAPE_COLORS.indexOf(color)})` : light ? 'invert(1)' : undefined
            return <div key={id} className="group relative aspect-square" style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 108px' }}>
              <button type="button" data-library-shape={id} title={name} aria-label={`Добавить: ${name}`} draggable onDragStart={(e) => drag(e, id)} onClick={() => void addLibraryShape(id)} className={cx('flex h-full w-full items-center justify-center rounded-md p-3 ring-1 ring-inset ring-line/60 transition hover:ring-muted', light ? 'bg-[#e5e5e5] text-[#343434]' : 'bg-bg text-fg')}>
                {entry ? <img src={shapeSvgUrl(entry)} alt="" loading="lazy" className="h-full w-full object-contain" style={{ filter }} /> : Glyph ? <Glyph size={32} strokeWidth={1.3} style={{ color: previewColors ? color : undefined }} /> : null}
              </button>
              <button type="button" data-shape-favorite={id} aria-label={`${favorites.includes(id) ? 'Убрать из' : 'Добавить в'} избранное: ${name}`} aria-pressed={favorites.includes(id)} onClick={() => favorite(id)} className={cx('absolute top-0.5 right-0.5 rounded p-1 transition hover:bg-panel focus:opacity-100', favorites.includes(id) ? 'text-accent' : 'text-muted opacity-0 group-hover:opacity-100')}><Star size={11} fill={favorites.includes(id) ? 'currentColor' : 'none'} /></button>
            </div>
          })}
        </div>}
        {count < shown.length && <div ref={sentinel} data-shape-more="" className="h-px" />}
        {!shown.length && entries.length > 0 && !error && <div className="px-3 pb-5 text-[11px] text-dim">{query ? 'Ничего не найдено' : category === 'favorites' ? 'Отметь фигуры звёздочкой' : 'Здесь появятся добавленные фигуры'}</div>}
      </div>
    </div>, document.body,
  )
}
