/// Выпадающая библиотека звуков: потоковое прослушивание отдельно от часов проекта, список с видимыми строками.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { AudioLines, ChevronDown, Clock3, Loader2, Search, Square, Star, Volume2, X } from 'lucide-react'
import { notify, useEditor } from '../../store/editor'
import { loadSfx, SFX_CATEGORIES, sfxUrl, type SfxEntry } from '../../lib/library'
import { playback } from '../../lib/playback'
import { addLibrarySound } from '../../lib/soundLibrary'
import { Select, cx } from '../ui/controls'
import { SOUND_ROW_H, SoundRow } from './SoundRow'

const close = () => useEditor.setState({ soundsOpen: false })

export function SoundsButton() {
  const open = useEditor((s) => s.soundsOpen)
  const anchor = useRef<HTMLButtonElement>(null)
  return <>
    <button type="button" ref={anchor} className="flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] text-muted hover:bg-raised hover:text-fg" data-sounds-button="" aria-haspopup="dialog" aria-expanded={open} onClick={() => useEditor.setState({ soundsOpen: !open, libraryOpen: false })}>
      <AudioLines size={14} /> Звуки <ChevronDown size={11} />
    </button>
    {open && <SoundsMenu anchor={anchor} />}
  </>
}

function SoundsMenu({ anchor }: { anchor: RefObject<HTMLButtonElement | null> }) {
  const favorites = useEditor((s) => s.sfxFavorites), recent = useEditor((s) => s.sfxRecent), volume = useEditor((s) => s.sfxVolume)
  const panel = useRef<HTMLDivElement>(null), scroll = useRef<HTMLDivElement>(null), audio = useRef<HTMLAudioElement>(null)
  const [at, setAt] = useState({ left: 8, top: 54, height: 640 })
  const [entries, setEntries] = useState<SfxEntry[] | null>(null), [error, setError] = useState(''), [retry, setRetry] = useState(0)
  const [category, setCategory] = useState('all'), [query, setQuery] = useState(''), [sort, setSort] = useState('order'), [length, setLength] = useState('all')
  const [active, setActive] = useState(''), [playing, setPlaying] = useState(false), [progress, setProgress] = useState(0), [scrollY, setScrollY] = useState(0)
  const request = useRef(0)
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.current?.getBoundingClientRect()
      if (!r || !panel.current) return
      const top = Math.max(48, r.bottom) + 6
      const height = Math.max(0, Math.min(640, window.innerHeight - top - 8))
      setAt({ left: Math.max(8, Math.min(r.right - panel.current.offsetWidth, window.innerWidth - panel.current.offsetWidth - 8)), top, height })
    }
    place(); window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [anchor])
  useEffect(() => {
    const el = audio.current!
    return () => { request.current++; el.pause(); el.removeAttribute('src'); el.load() }
  }, [])
  useEffect(() => { if (audio.current) audio.current.volume = volume }, [volume])
  useEffect(() => {
    let alive = true
    void loadSfx().then((v) => { if (alive) { setEntries(v); setError('') } }).catch(() => { if (alive) setError('Не удалось загрузить библиотеку') })
    return () => { alive = false }
  }, [retry])
  const byId = new Map(entries?.map((e) => [e.id, e]))
  const ids = category === 'favorites' ? favorites : category === 'recent' ? recent : (entries ?? []).filter((e) => category === 'all' || e.cat === category).map((e) => e.id)
  const shown = ids.flatMap((id) => { const e = byId.get(id); return e && e.name.toLowerCase().includes(query.trim().toLowerCase()) && (length === 'all' || (length === 'short' ? e.dur < 1 : length === 'medium' ? e.dur >= 1 && e.dur <= 5 : e.dur > 5)) ? [e] : [] })
  if (sort === 'short') shown.sort((a, b) => a.dur - b.dur)
  const pageKey = `${category}|${query}|${sort}|${length}`
  useLayoutEffect(() => { if (scroll.current) scroll.current.scrollTop = 0; setScrollY(0) }, [pageKey])
  const preview = (e: SfxEntry, fraction = 0) => {
    playback.pause()
    const el = audio.current!, n = ++request.current
    el.pause()
    if (el.getAttribute('src') !== sfxUrl(e)) el.src = sfxUrl(e)
    el.currentTime = Math.max(0, Math.min(e.dur - 0.001, e.dur * fraction))
    el.volume = volume
    setActive(e.id); setProgress(fraction); setPlaying(true)
    panel.current?.focus({ preventScroll: true })
    void el.play().catch((err: unknown) => {
      if (request.current !== n) return
      setPlaying(false)
      if (!(err instanceof DOMException && err.name === 'AbortError')) notify('Не удалось прослушать звук')
    })
  }
  const stop = () => { request.current++; audio.current?.pause(); setPlaying(false) }
  useEffect(() => {
    const down = (e: PointerEvent) => { if (!panel.current?.contains(e.target as Node) && !anchor.current?.contains(e.target as Node)) close() }
    const key = (e: KeyboardEvent) => {
      if (e.code === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); anchor.current?.focus(); return }
      const target = e.target as HTMLElement
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName) || target.isContentEditable || e.metaKey || e.ctrlKey || e.altKey) return
      if (!['ArrowUp', 'ArrowDown', 'Space', 'Enter'].includes(e.code)) return
      if (e.code === 'Enter' && target.closest('button')) return
      e.preventDefault(); e.stopImmediatePropagation()
      if (e.code === 'Space') { stop(); return }
      if (e.code === 'Enter') { if (active) void addLibrarySound(active); return }
      const i = Math.max(0, Math.min(shown.length - 1, shown.findIndex((e) => e.id === active) + (e.code === 'ArrowDown' ? 1 : -1)))
      if (!shown[i]) return
      preview(shown[i])
      const el = scroll.current!
      if (i * SOUND_ROW_H < el.scrollTop) el.scrollTop = i * SOUND_ROW_H
      else if ((i + 1) * SOUND_ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = (i + 1) * SOUND_ROW_H - el.clientHeight
    }
    window.addEventListener('pointerdown', down, true); window.addEventListener('keydown', key, true)
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true) }
  })
  const first = Math.max(0, Math.floor(scrollY / SOUND_ROW_H) - 4), count = Math.ceil(at.height / SOUND_ROW_H) + 8
  return createPortal(<div ref={panel} data-sounds-menu="" role="dialog" aria-label="Звуки" tabIndex={-1}
    className="fixed z-[60] flex w-[min(520px,calc(100vw-16px))] flex-col overflow-hidden rounded-lg bg-panel shadow-[0_16px_40px_-8px_#000] ring-1 ring-line-strong outline-none"
    style={at} onKeyDown={(e) => e.stopPropagation()} onDragEnd={(e) => { if (e.dataTransfer.dropEffect === 'copy') close() }}>
    <audio ref={audio} data-sound-preview="" preload="none" onEnded={() => setPlaying(false)} onTimeUpdate={() => { const el = audio.current!; setProgress(el.duration > 0 ? el.currentTime / el.duration : 0) }} />
    <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-3">
      <AudioLines size={14} className="text-muted" /><span className="text-[12px] font-semibold">Звуки</span>
      <button type="button" data-sound-stop="" title="Остановить прослушивание (пробел)" onClick={stop} disabled={!playing} className="ml-auto rounded p-1 text-muted hover:text-fg disabled:opacity-25"><Square size={12} /></button>
      <Volume2 size={13} className="text-dim" /><input data-sound-volume="" type="range" aria-label="Громкость прослушивания" min="0" max="1" step="0.01" value={volume} onChange={(e) => useEditor.setState({ sfxVolume: Number(e.target.value) })} className="w-20 accent-accent" />
      <button type="button" data-sounds-close="" title="Закрыть звуки" onClick={close} className="ml-1 rounded p-1 text-muted hover:bg-raised hover:text-fg"><X size={15} /></button>
    </div>
    <div className="flex shrink-0 items-center gap-2 p-3 pb-2">
      <label className="flex min-w-0 flex-1 items-center gap-2 rounded-md bg-bg px-2 py-1.5 ring-1 ring-line"><Search size={13} className="shrink-0 text-dim" /><input aria-label="Поиск звуков" placeholder="Найти звук" value={query} onChange={(e) => setQuery(e.target.value)} className="min-w-0 flex-1 bg-transparent text-[11px] outline-none" /></label>
      <Select aria-label="Порядок звуков" value={sort} onChange={(e) => setSort(e.target.value)}><option value="order">По порядку</option><option value="short">Короткие первыми</option></Select>
      <Select aria-label="Длительность звуков" value={length} onChange={(e) => setLength(e.target.value)}><option value="all">Любая длина</option><option value="short">До 1 с</option><option value="medium">1–5 с</option><option value="long">Дольше 5 с</option></Select>
    </div>
    <div className="scroll-thin flex max-h-28 shrink-0 flex-wrap gap-1 overflow-y-auto px-3 pb-2" data-sound-categories="">
      {[['all', 'Все'], ['favorites', 'Избранное'], ['recent', 'Недавние'], ...Object.entries(SFX_CATEGORIES)].map(([id, label]) => <button type="button" key={id} data-sound-category={id} aria-pressed={category === id} onClick={() => setCategory(id)} className={cx('flex items-center gap-1 rounded px-2 py-1 text-[10.5px]', category === id ? 'bg-raised text-fg' : 'text-dim hover:bg-raised/60 hover:text-muted')}>{id === 'favorites' && <Star size={10} />}{id === 'recent' && <Clock3 size={10} />}{label}</button>)}
    </div>
    <div data-sound-count="" className="shrink-0 border-y border-line px-3 py-1.5 text-[10px] text-dim">{shown.length} звуков</div>
    <div ref={scroll} data-sounds-scroll="" role="listbox" aria-label="Звуки библиотеки" onScroll={(e) => setScrollY(e.currentTarget.scrollTop)} className="scroll-thin min-h-0 flex-1 overflow-y-auto overscroll-contain">
      {error ? <div className="p-3 text-[11px] text-muted">{error}<button type="button" onClick={() => setRetry(retry + 1)} className="mt-2 block text-fg">Повторить</button></div> : entries === null ? <Loader2 size={18} className="mx-auto my-6 animate-spin text-dim" /> : !shown.length ? <div className="p-4 text-[11px] text-dim">{query ? 'Ничего не найдено' : category === 'favorites' ? 'Отметь звуки звёздочкой' : category === 'recent' ? 'Здесь появятся добавленные звуки' : 'В этой категории пока нет звуков'}</div> : <div style={{ paddingTop: first * SOUND_ROW_H, paddingBottom: Math.max(0, shown.length - first - count) * SOUND_ROW_H }}>
        {shown.slice(first, first + count).map((entry) => <SoundRow key={entry.id} entry={entry} active={active === entry.id} playing={active === entry.id && playing} progress={active === entry.id ? progress : 0} favorite={favorites.includes(entry.id)} onPreview={(f) => preview(entry, f)} onAdd={() => void addLibrarySound(entry.id)} onFavorite={() => useEditor.setState((s) => ({ sfxFavorites: s.sfxFavorites.includes(entry.id) ? s.sfxFavorites.filter((id) => id !== entry.id) : [...s.sfxFavorites, entry.id] }))} />)}
      </div>}
    </div>
    <div className="shrink-0 border-t border-line px-3 py-2 text-[10px] text-dim">↑ ↓ слушать · пробел стоп · двойной клик или Enter добавить</div>
  </div>, document.body)
}
