/// Кнопка «Звуки» в шапке и выпадающая библиотека звуков: потоковое прослушивание отдельно от часов проекта, список с видимыми строками.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { AudioLines, Clock3, Loader2, Search, Star, Trash2, Volume2, X } from 'lucide-react'
import { notify, useEditor } from '../../store/editor'
import { sfxUrl, type SfxEntry } from '../../lib/library'
import { playback } from '../../lib/playback'
import { addLibrarySound } from '../../lib/soundLibrary'
import { Select, Toggle, cx } from '../ui/controls'
import { SoundsIcon } from '../ui/ToolIcons'
import { SOUND_ROW_GAP, SOUND_ROW_H, SoundRow, soundSize } from './SoundRow'

import { useSoundManager, type LibraryAction } from './useSoundManager'
import { SoundManagement } from './SoundManagement'
import { underButton } from '../ui/holdPress'

const close = () => useEditor.setState({ soundsOpen: false })
const PAGE_SIZE = 12

export function SoundsButton() {
  const open = useEditor((s) => s.soundsOpen)
  const anchor = useRef<HTMLButtonElement>(null)
  return <>
    <button
      type="button"
      ref={anchor}
      data-sounds-button=""
      aria-label="Звуки"
      aria-haspopup="dialog"
      aria-expanded={open}
      title="Звуки — библиотека: прослушать и положить на таймлайн"
      onClick={() => useEditor.setState({ soundsOpen: !open, libraryOpen: false })}
      className={cx('flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-raised hover:text-fg', open ? 'bg-raised text-fg' : 'text-muted')}
    >
      <SoundsIcon />
    </button>
    {open && <SoundsMenu anchor={anchor} />}
  </>
}

function SoundsMenu({ anchor }: { anchor: RefObject<HTMLButtonElement | null> }) {
  const favorites = useEditor((s) => s.sfxFavorites), recent = useEditor((s) => s.sfxRecent), volume = useEditor((s) => s.sfxVolume)
  const hover = useEditor((s) => s.sfxHover)
  const panel = useRef<HTMLDivElement>(null), scroll = useRef<HTMLDivElement>(null), audio = useRef<HTMLAudioElement>(null)
  const [at, setAt] = useState({ left: 8, top: 54, height: 640 })
  const manager = useSoundManager()
  const { state, writable, busy, error, message, progress: uploading } = manager
  const [selecting, setSelecting] = useState(false), [selected, setSelected] = useState<string[]>([])
  const selectionAnchor = useRef('')
  const [category, setCategory] = useState('all'), [query, setQuery] = useState(''), [sort, setSort] = useState('order'), [length, setLength] = useState('all')
  const deleted = category === 'trash'
  const entries = state ? (deleted ? state.trash : state.entries) : null
  const categories = state?.categories ?? {}
  const [active, setActive] = useState(''), [playing, setPlaying] = useState(false), [progress, setProgress] = useState(0), [scrollY, setScrollY] = useState(0)
  const [listHeight, setListHeight] = useState(300)
  const [page, setPage] = useState({ key: '', count: PAGE_SIZE })
  const request = useRef(0)
  const keyScroll = useRef<number | null>(null)
  const current = useRef({ id: '', playing: false })
  const hovered = useRef<string | null>(null)
  const hoverAfterScroll = useRef(false)
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.current?.getBoundingClientRect()
      if (!r || !panel.current) return
      // Кнопка в шапке — окно под ней от её левого края, ниже границы шапки
      const bottom = Math.max(r.bottom, anchor.current?.closest('header')?.getBoundingClientRect().bottom ?? 0)
      const above = Math.max(0, r.top - 14), below = Math.max(0, window.innerHeight - bottom - 14)
      const down = below >= 640 || below >= above
      const height = Math.min(640, down ? below : above)
      setAt({ left: underButton(r, panel.current.offsetWidth), top: down ? bottom + 6 : r.top - 6 - height, height })
    }
    place(); window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [anchor])
  useEffect(() => {
    const el = audio.current!
    return () => { request.current++; el.pause(); el.removeAttribute('src'); el.load() }
  }, [])
  useEffect(() => { if (audio.current) audio.current.volume = volume }, [volume])
  useLayoutEffect(() => {
    const el = scroll.current!
    const observer = new ResizeObserver(() => setListHeight(el.clientHeight))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const shown = useMemo(() => {
    const byId = new Map(entries?.map((e) => [e.id, e]))
    const ids = category === 'favorites' ? favorites : category === 'recent' ? recent : (entries ?? []).filter((e) => category === 'all' || category === 'trash' || e.cat === category).map((e) => e.id)
    const queryText = query.trim().toLowerCase()
    const list = ids.flatMap((id) => { const e = byId.get(id); return e && e.name.toLowerCase().includes(queryText) && (length === 'all' || (length === 'short' ? e.dur < 1 : length === 'medium' ? e.dur >= 1 && e.dur <= 5 : e.dur > 5)) ? [e] : [] })
    return sort === 'short' ? list.sort((a, b) => a.dur - b.dur) : sort === 'name' ? list.sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true })) : sort === 'size' ? list.sort((a, b) => b.size - a.size) : sort === 'new' ? list.sort((a, b) => (b.added ?? 0) - (a.added ?? 0)) : list
  }, [entries, category, favorites, recent, query, length, sort])
  const pageKey = `${category}|${query}|${sort}|${length}`
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
    keyScroll.current = null
    setSelected([]); selectionAnchor.current = ''
    setScrollY(0)
    setPage({ key: pageKey, count: PAGE_SIZE })
  }, [pageKey])
  const play = useCallback((e: SfxEntry, fraction = 0, focus = true) => {
    playback.pause()
    const el = audio.current!, n = ++request.current
    el.pause()
    const url = deleted ? `/api/library/sfx/trash/${e.id}` : sfxUrl(e)
    if (el.getAttribute('src') !== url) el.src = url
    el.currentTime = Math.max(0, Math.min(e.dur - 0.001, e.dur * fraction))
    el.volume = useEditor.getState().sfxVolume
    current.current = { id: e.id, playing: true }
    setActive(e.id); setProgress(fraction); setPlaying(true)
    if (focus) panel.current?.focus({ preventScroll: true })
    void el.play().catch((err: unknown) => {
      if (request.current !== n) return
      current.current.playing = false
      setPlaying(false)
      if (!(err instanceof DOMException && err.name === 'AbortError')) notify('Не удалось прослушать звук')
    })
  }, [deleted])
  const stop = useCallback(() => { request.current++; current.current.playing = false; audio.current?.pause(); setPlaying(false) }, [])
  const preview = useCallback((entry: SfxEntry, fraction?: number) => {
    if (fraction === undefined && current.current.id === entry.id && current.current.playing) stop()
    else play(entry, fraction ?? 0)
  }, [play, stop])
  const enter = useCallback((entry: SfxEntry) => {
    if (selecting || !useEditor.getState().sfxHover || hoverAfterScroll.current) return
    hovered.current = entry.id
    play(entry, 0, false)
  }, [play, selecting])
  const leave = useCallback((id: string) => {
    if (hovered.current !== id) return
    hovered.current = null
    if (current.current.id === id) stop()
  }, [stop])
  const favorite = useCallback((id: string) => useEditor.setState((s) => ({ sfxFavorites: s.sfxFavorites.includes(id) ? s.sfxFavorites.filter((v) => v !== id) : [...s.sfxFavorites, id] })), [])
  const add = useCallback((id: string) => { void addLibrarySound(id) }, [])
  const select = useCallback((id: string, event: MouseEvent) => {
    if (busy || !writable) return
    stop(); setSelecting(true)
    const start = shown.findIndex((e) => e.id === selectionAnchor.current), end = shown.findIndex((e) => e.id === id)
    if (event.shiftKey && start >= 0 && end >= 0) {
      const range = shown.slice(Math.min(start, end), Math.max(start, end) + 1).map((e) => e.id)
      setSelected((prev) => [...new Set(event.metaKey || event.ctrlKey ? [...prev, ...range] : range)])
    } else {
      selectionAnchor.current = id
      setSelected((prev) => prev.includes(id) ? prev.filter((v) => v !== id) : [...prev, id])
    }
  }, [busy, writable, shown, stop])
  const action = async (input: LibraryAction) => {
    stop()
    const done = await manager.action(input)
    if (done) { setSelected([]); if (input.type === 'category-delete') setCategory('all') }
    return done
  }
  const upload = (files: File[], cat: string) => { stop(); return manager.upload(files, cat) }
  const bulkFavorite = () => useEditor.setState((s) => {
    const remove = selected.every((id) => s.sfxFavorites.includes(id))
    return { sfxFavorites: remove ? s.sfxFavorites.filter((id) => !selected.includes(id)) : [...new Set([...s.sfxFavorites, ...selected])] }
  })
  useEffect(() => { hovered.current = null; stop() }, [pageKey, stop])
  const count = Math.min(shown.length, page.key === pageKey ? page.count : PAGE_SIZE)
  const step = SOUND_ROW_H + SOUND_ROW_GAP, totalRows = Math.ceil(count / 2)
  const firstRow = Math.min(Math.max(0, totalRows - 1), Math.max(0, Math.floor((scrollY - 12) / step) - 1))
  const rowCount = Math.ceil(listHeight / step) + 2
  const visible = useMemo(() => shown.slice(firstRow * 2, Math.min(count, (firstRow + rowCount) * 2)), [shown, firstRow, rowCount, count])
  useLayoutEffect(() => {
    if (keyScroll.current === null || !scroll.current) return
    const el = scroll.current, top = 12 + Math.floor(keyScroll.current / 2) * step
    // clientHeight округляет дробную высоту и может оставить полпикселя выбранной карточки за краем.
    const height = el.getBoundingClientRect().height
    keyScroll.current = null
    if (top < el.scrollTop) el.scrollTop = top
    else if (top + SOUND_ROW_H > el.scrollTop + height) el.scrollTop = Math.ceil(top + SOUND_ROW_H - height)
  }, [active, count, step])
  useEffect(() => {
    if (hovered.current && !visible.some((e) => e.id === hovered.current)) leave(hovered.current)
    if (current.current.playing && !shown.some((e) => e.id === current.current.id)) stop()
  }, [visible, shown, leave, stop])
  useEffect(() => {
    const down = (e: PointerEvent) => { if (!panel.current?.contains(e.target as Node) && !anchor.current?.contains(e.target as Node)) close() }
    const key = (e: KeyboardEvent) => {
      if (e.code === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); anchor.current?.focus(); return }
      const target = e.target as HTMLElement
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName) || target.isContentEditable || e.metaKey || e.ctrlKey || e.altKey) return
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Enter', 'Delete', 'Backspace'].includes(e.code)) return
      if (e.code === 'Enter' && target.closest('button')) return
      e.preventDefault(); e.stopImmediatePropagation()
      if (e.code === 'Delete' || e.code === 'Backspace') {
        if (writable && !deleted && !busy && (selected.length || shown.some((e) => e.id === active))) void action({ type: 'trash', ids: selected.length ? selected : [active] })
        return
      }
      if (e.code === 'Space') { stop(); return }
      if (e.code === 'Enter') { if (shown.some((e) => e.id === active) && !deleted && !selecting) void addLibrarySound(active); return }
      const at = shown.findIndex((e) => e.id === active)
      const delta = e.code === 'ArrowDown' ? 2 : e.code === 'ArrowUp' ? -2 : e.code === 'ArrowRight' ? 1 : -1
      const i = Math.max(0, Math.min(shown.length - 1, at < 0 ? 0 : at + delta))
      if (!shown[i]) return
      if (i >= count) setPage({ key: pageKey, count: Math.min(shown.length, Math.ceil((i + 1) / PAGE_SIZE) * PAGE_SIZE) })
      keyScroll.current = i
      play(shown[i])
    }
    window.addEventListener('pointerdown', down, true); window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true) }
  })
  return createPortal(<div ref={panel} data-sounds-menu="" role="dialog" aria-label="Звуки" tabIndex={-1}
    onDragOver={(e) => { if (writable && !deleted && e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = busy ? 'none' : 'copy' } }}
    onDragEnter={(e) => { if (e.dataTransfer.types.includes('Files')) e.stopPropagation() }}
    onDrop={(e) => { if (!e.dataTransfer.types.includes('Files')) return; e.preventDefault(); e.stopPropagation(); if (writable && !deleted && !busy) void upload(Array.from(e.dataTransfer.files), Object.hasOwn(categories, category) ? category : Object.hasOwn(categories, 'imports') ? 'imports' : Object.keys(categories)[0]) }}
    className="fixed z-[60] flex w-[min(520px,calc(100vw-16px))] flex-col overflow-hidden rounded-lg bg-panel shadow-[0_16px_40px_-8px_var(--color-shade)] ring-1 ring-line-strong outline-none"
    style={at} onKeyDown={(e) => e.stopPropagation()} onDragEnd={(e) => { if (e.dataTransfer.dropEffect === 'copy') close() }}>
    <audio ref={audio} data-sound-preview="" preload="none" onEnded={() => { current.current.playing = false; setPlaying(false) }} onTimeUpdate={() => { const el = audio.current!; setProgress(el.duration > 0 ? Math.min(1, el.currentTime / el.duration) : 0) }} />
    <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-3">
      <AudioLines size={14} className="text-muted" /><span className="text-[12px] font-semibold">Звуки</span>
      <Volume2 size={13} className="ml-auto text-dim" /><div className="flex w-20 shrink-0 items-center"><input data-sound-volume="" type="range" aria-label="Громкость прослушивания" min="0" max="1" step="0.01" value={volume} style={{ '--p': `${volume * 100}%` } as CSSProperties} onChange={(e) => useEditor.setState({ sfxVolume: Number(e.target.value) })} className="range" /></div>
      <button type="button" data-sounds-close="" title="Закрыть звуки" onClick={close} className="ml-1 rounded p-1 text-muted hover:bg-raised hover:text-fg"><X size={15} /></button>
    </div>
    <div className="flex shrink-0 items-center gap-2 p-3 pb-2">
      <label className="flex min-w-0 flex-1 items-center gap-2 rounded-md bg-bg px-2 py-1.5 ring-1 ring-line"><Search size={13} className="shrink-0 text-dim" /><input aria-label="Поиск звуков" placeholder="Найти звук" value={query} onChange={(e) => setQuery(e.target.value)} className="min-w-0 flex-1 bg-transparent text-[11px] outline-none" /></label>
      <Select aria-label="Порядок звуков" value={sort} onChange={(e) => setSort(e.target.value)}><option value="order">По порядку</option><option value="short">Короткие первыми</option><option value="name">По названию</option><option value="size">По размеру</option><option value="new">Сначала новые</option></Select>
      <Select aria-label="Длительность звуков" value={length} onChange={(e) => setLength(e.target.value)}><option value="all">Любая длина</option><option value="short">До 1 с</option><option value="medium">1–5 с</option><option value="long">Дольше 5 с</option></Select>
    </div>
    <div className="scroll-thin flex max-h-28 shrink-0 flex-wrap gap-1 overflow-y-auto px-3 pb-2" data-sound-categories="">
      {[['all', 'Все'], ['favorites', 'Избранное'], ['recent', 'Недавние'], ...(writable ? [['trash', 'Корзина']] : []), ...Object.entries(categories)].map(([id, label]) => <button type="button" key={id} data-sound-category={id} aria-pressed={category === id} onClick={() => setCategory(id)} className={cx('flex items-center gap-1 rounded px-2 py-1 text-[10.5px]', category === id ? 'bg-raised text-fg' : 'text-dim hover:bg-raised/60 hover:text-muted')}>{id === 'trash' && <Trash2 size={10} />}{id === 'favorites' && <Star size={10} />}{id === 'recent' && <Clock3 size={10} />}<span data-sound-category-label="">{label}</span>{(id === 'trash' || Object.hasOwn(categories, id)) && <span className="text-dim">{id === 'trash' ? state?.trash.length : state?.entries.filter((e) => e.cat === id).length}</span>}</button>)}
    </div>
    <div className="flex shrink-0 items-center justify-between border-y border-line px-3 py-2">
      <span data-sound-count="" className="text-[10px] text-dim">{shown.length} звуков · {soundSize(shown.reduce((sum, e) => sum + e.size, 0))}</span>
      <div data-sound-hover="" className="w-[165px]" title="Начинать прослушивание при наведении и останавливать, когда указатель уходит"><Toggle label="При наведении" checked={hover} onChange={(sfxHover) => { hovered.current = null; stop(); useEditor.setState({ sfxHover }) }} /></div>
    </div>
    {writable && <SoundManagement key={category} categories={categories} category={category} selected={selected} entries={entries ?? []} selecting={selecting} busy={busy} deleted={deleted} trashCount={state?.trash.length ?? 0} onSelecting={() => { stop(); setSelecting(!selecting); setSelected([]) }} action={action} upload={upload} favorite={bulkFavorite} />}
    {uploading && <div data-sound-upload-progress="" role="status" className="shrink-0 px-3 py-2 text-[10px] text-muted"><div className="truncate">{uploading.index}/{uploading.total} · {uploading.name} · {uploading.value < 1 ? `${Math.round(uploading.value * 100)}%` : 'Проверка и волна…'}</div><progress className="mt-1 h-1 w-full accent-accent" max="1" value={uploading.value} /></div>}
    {(message || (error && entries !== null)) && <div data-sound-message="" role="status" className={cx('max-h-14 shrink-0 overflow-y-auto px-3 py-1 text-[10px]', error ? 'text-warn' : 'text-muted')}>{error || message}</div>}
    <div ref={scroll} data-sounds-scroll="" data-sounds-shown={count} role="listbox" aria-label="Звуки библиотеки" aria-multiselectable={selecting} onScroll={(e) => {
      const el = e.currentTarget
      setScrollY(el.scrollTop)
      hoverAfterScroll.current = true
      if (hovered.current) leave(hovered.current)
      // Высота растёт только при прокрутке к концу уже открывшейся порции.
      if (count < shown.length && el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - step) {
        setPage((p) => ({ key: pageKey, count: Math.min(shown.length, (p.key === pageKey ? p.count : PAGE_SIZE) + PAGE_SIZE) }))
      }
    }} onPointerMove={(e) => {
      // Смена карточек под неподвижным указателем при прокрутке не начинает прослушивание.
      if (!hoverAfterScroll.current || e.pointerType !== 'mouse' || (!e.movementX && !e.movementY)) return
      hoverAfterScroll.current = false
      const id = (e.target as Element).closest('[data-sound-row]')?.getAttribute('data-sound-row')
      const entry = visible.find((v) => v.id === id)
      if (entry) enter(entry)
    }} className="scroll-thin min-h-0 flex-1 overflow-y-auto overscroll-contain">
      {error && entries === null ? <div className="p-3 text-[11px] text-muted">{error}<button type="button" onClick={() => void manager.refresh()} className="mt-2 block text-fg">Повторить</button></div> : entries === null ? <Loader2 size={18} className="mx-auto my-6 animate-spin text-dim" /> : !shown.length ? <div className="p-4 text-[11px] text-dim">{query ? 'Ничего не найдено' : category === 'favorites' ? 'Отметь звуки звёздочкой' : category === 'recent' ? 'Здесь появятся добавленные звуки' : 'В этой категории пока нет звуков'}</div> : <div className="relative" style={{ height: totalRows * step - SOUND_ROW_GAP + 24 }}>
        <div data-sound-grid="" className="absolute right-3 left-3 grid grid-cols-2 gap-2" style={{ top: 12 + firstRow * step }}>
          {visible.map((entry) => <SoundRow key={entry.id} entry={entry} active={active === entry.id} playing={active === entry.id && playing} progress={active === entry.id ? progress : 0} favorite={favorites.includes(entry.id)} selecting={selecting} selected={selected.includes(entry.id)} deleted={deleted} detail={selecting || deleted ? `${categories[entry.cat] ?? entry.categoryName ?? 'Без категории'} · ${soundSize(entry.size)}` : undefined} onSelect={select} onPreview={preview} onAdd={add} onFavorite={favorite} onEnter={enter} onLeave={leave} />)}
        </div>
      </div>}
    </div>
    <div className="shrink-0 border-t border-line px-3 py-2 text-[10px] text-dim">{!writable ? 'Библиотека доступна только для чтения · ' : ''}{deleted ? 'Звуки в корзине можно слушать и восстановить' : selecting ? 'Клик — выделить · Shift — диапазон · по волне — слушать' : 'Клик — слушать / стоп · по волне — с места · Enter — добавить'}</div>
  </div>, document.body)
}
