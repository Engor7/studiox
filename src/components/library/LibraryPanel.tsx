/// Общая левая панель библиотеки. Звуки подключаются на этапе 12.
import { useEffect, useState } from 'react'
import { ChevronLeft, Circle, Clock3, Loader2, Search, Shapes, Square, Star } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { loadShapes, SHAPE_CATEGORIES, shapeSvgUrl, type ShapeEntry } from '../../lib/library'
import { addLibraryShape, QUICK_NAMES, QUICK_SHAPES, shapeNames, SHAPE_DRAG, type QuickShape } from '../../lib/shapeLibrary'
import { cx } from '../ui/controls'

const GLYPHS = { rect: Square, ellipse: Circle, star: Star }

export function LibraryPanel() {
  const open = useEditor((s) => s.libraryOpen)
  const width = useEditor((s) => s.libraryWidth)
  const tab = useEditor((s) => s.libraryTab)
  const favorites = useEditor((s) => s.shapeFavorites)
  const recent = useEditor((s) => s.shapeRecent)
  const [entries, setEntries] = useState<ShapeEntry[]>([])
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [category, setCategory] = useState('all')
  const [query, setQuery] = useState('')
  const [light, setLight] = useState(false)
  useEffect(() => {
    if (!open || tab !== 'shapes') return
    let alive = true
    void loadShapes().then((e) => { if (alive) { setEntries(e); setError('') } }).catch(() => { if (alive) setError('Не удалось загрузить библиотеку') })
    return () => { alive = false }
  }, [open, tab, retry])
  if (!open) return null
  const byId = new Map(entries.map((e) => [e.id, e]))
  const names = shapeNames(entries)
  const ids = category === 'recent' ? recent : category === 'favorites' ? favorites : entries.filter((e) => category === 'all' || e.cat === category).map((e) => e.id)
  const shown = ids.filter((id) => (QUICK_NAMES[id as QuickShape] ?? names.get(id) ?? '').toLowerCase().includes(query.toLowerCase().trim()))
  const drag = (e: React.DragEvent, id: string) => { e.dataTransfer.setData(SHAPE_DRAG, id); e.dataTransfer.effectAllowed = 'copy' }
  const favorite = (id: string) => useEditor.setState((s) => ({ shapeFavorites: s.shapeFavorites.includes(id) ? s.shapeFavorites.filter((v) => v !== id) : [...s.shapeFavorites, id] }))
  const resize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const x = e.clientX, start = width, el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent) => useEditor.setState({ libraryWidth: Math.max(200, Math.min(360, start + ev.clientX - x)) })
    const stop = () => { el.removeEventListener('pointermove', move); el.removeEventListener('lostpointercapture', stop) }
    el.addEventListener('pointermove', move)
    el.addEventListener('lostpointercapture', stop)
  }
  return (
    <aside data-library="" className="relative flex min-h-0 shrink-0 flex-col border-r border-line bg-panel" style={{ width }} onKeyDown={(e) => {
      if ((e.code === 'Space' || e.code === 'Enter') && (e.target as HTMLElement).closest('button')) e.stopPropagation()
    }}>
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-line px-3">
        <Shapes size={14} className="mr-1 text-muted" />
        <button type="button" data-library-tab="shapes" className={cx('px-1.5 py-1 text-[12px] font-semibold', tab === 'shapes' ? 'text-fg' : 'text-dim')} onClick={() => useEditor.setState({ libraryTab: 'shapes' })}>Фигуры</button>
        <button type="button" data-library-tab="sounds" title="Библиотека звуков скоро появится" className={cx('px-1.5 py-1 text-[12px]', tab === 'sounds' ? 'text-fg' : 'text-dim')} onClick={() => useEditor.setState({ libraryTab: 'sounds' })}>Звуки</button>
        <button type="button" title="Свернуть библиотеку" data-library-close="" className="ml-auto rounded p-1 text-muted hover:bg-raised hover:text-fg" onClick={() => useEditor.setState({ libraryOpen: false })}><ChevronLeft size={15} /></button>
      </div>
      {tab === 'shapes' ? <>
        <div className="grid shrink-0 grid-cols-3 gap-1 border-b border-line p-2">
          {QUICK_SHAPES.map((id) => { const Glyph = GLYPHS[id]; return <button type="button" key={id} data-shape-quick={id} draggable onDragStart={(e) => drag(e, id)} onClick={() => void addLibraryShape(id)} title={QUICK_NAMES[id]} className="flex flex-col items-center gap-1.5 rounded-md px-1 py-2 text-muted hover:bg-raised hover:text-fg"><Glyph size={23} strokeWidth={1.4} /><span className="max-w-full truncate text-[10px]">{QUICK_NAMES[id]}</span></button> })}
        </div>
        <div className="shrink-0 p-3 pb-2">
          <label className="flex items-center gap-2 rounded-md bg-bg px-2 py-1.5 ring-1 ring-line"><Search size={13} className="shrink-0 text-dim" /><input aria-label="Поиск фигур" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Найти фигуру" className="min-w-0 flex-1 bg-transparent text-[11px] outline-none" /></label>
        </div>
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto" data-library-scroll="">
          <div className="flex flex-wrap gap-1 px-3 pb-3" data-shape-categories="">
            {[['all', 'Все'], ['recent', 'Недавние'], ['favorites', 'Избранное'], ...Object.entries(SHAPE_CATEGORIES)].map(([id, label]) => <button type="button" key={id} data-shape-category={id} aria-pressed={category === id} onClick={() => setCategory(id)} className={cx('flex items-center gap-1 rounded px-2 py-1 text-[10.5px] transition', category === id ? 'bg-raised text-fg' : 'text-dim hover:bg-raised/60 hover:text-muted')}>{id === 'recent' && <Clock3 size={10} />}{id === 'favorites' && <Star size={10} />}{label}</button>)}
          </div>
          <div className="flex items-center justify-between border-t border-line px-3 py-2 text-[10px] text-dim"><span data-shape-count="">{shown.length} фигур</span><button type="button" data-shape-background="" aria-pressed={light} title="Фон миниатюр: светлый или тёмный" onClick={() => setLight(!light)} className="flex items-center gap-1.5 hover:text-fg"><span className={cx('h-3 w-3 rounded-sm ring-1 ring-line', light ? 'bg-white' : 'bg-bg')} />Фон</button></div>
          {error ? <div className="p-3 text-[11px] text-muted">{error}<button type="button" onClick={() => setRetry(retry + 1)} className="mt-2 block text-fg">Повторить</button></div> : !entries.length ? <Loader2 size={18} className="mx-auto my-6 animate-spin text-dim" /> : <div data-shape-grid="" className="grid gap-1.5 px-3 pb-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(60px, 1fr))' }}>
            {shown.map((id) => {
              const entry = byId.get(id), Glyph = GLYPHS[id as QuickShape]
              const name = entry ? names.get(id)! : QUICK_NAMES[id as QuickShape]
              return <div key={id} className="group relative aspect-square" style={{ contentVisibility: 'auto', containIntrinsicSize: '72px' }}>
                <button type="button" data-library-shape={id} title={name} aria-label={`Добавить: ${name}`} draggable onDragStart={(e) => drag(e, id)} onClick={() => void addLibraryShape(id)} className={cx('flex h-full w-full items-center justify-center rounded-md p-3 ring-1 ring-inset ring-line/60 transition hover:ring-muted', light ? 'bg-[#e5e5e5] text-[#343434]' : 'bg-bg text-fg')}>
                  {entry ? <img src={shapeSvgUrl(entry)} alt="" loading="lazy" className={cx('h-full w-full object-contain', light && 'invert')} /> : Glyph ? <Glyph size={32} strokeWidth={1.3} /> : null}
                </button>
                <button type="button" data-shape-favorite={id} aria-label={`${favorites.includes(id) ? 'Убрать из' : 'Добавить в'} избранное: ${name}`} aria-pressed={favorites.includes(id)} onClick={() => favorite(id)} className={cx('absolute top-0.5 right-0.5 rounded p-1 transition hover:bg-panel focus:opacity-100', favorites.includes(id) ? 'text-accent' : 'text-muted opacity-0 group-hover:opacity-100')}><Star size={11} fill={favorites.includes(id) ? 'currentColor' : 'none'} /></button>
              </div>
            })}
          </div>}
          {!shown.length && entries.length > 0 && !error && <div className="px-3 pb-5 text-[11px] text-dim">{query ? 'Ничего не найдено' : category === 'favorites' ? 'Отметь фигуры звёздочкой' : 'Здесь появятся добавленные фигуры'}</div>}
        </div>
      </> : <div className="p-4 text-[12px] text-dim">Библиотека звуков скоро появится.</div>}
      <div data-library-resize="" role="separator" aria-label="Ширина библиотеки" aria-orientation="vertical" onPointerDown={resize} className="absolute inset-y-0 -right-1 z-20 w-2 cursor-col-resize touch-none" />
    </aside>
  )
}
