/// Выбор шрифта: одна кнопка с именем, по клику — окно со списком всех источников.
/// Поиск, источники (Мои, Встроенные, Google, Система), категории, кириллица, избранное и недавние.
/// Названия можно показывать своим шрифтом или простым текстом. Шрифт Google по клику скачивается в программу.
/// «Примерка»: строка под мышью или выбранная стрелками сразу видна на холсте; Enter или клик — применить, Esc или клик мимо — вернуть.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Download, Eye, Loader2, Plus, Search, Star, Trash2 } from 'lucide-react'
import {
  addFontFiles, FONTS, fontDef, googlePreviewFamily, installGoogleFont, isInstalled, loadFontLibrary, loadGoogleCatalog,
  loadSystemFonts, nearestWeight, previewGoogleFont, pushRecent, removeLibraryFont, toggleFavorite, useFonts, type FontDef, type FontStyle,
} from '../../lib/fonts'
import { setFxPreview } from '../../lib/effects'
import type { TextClip } from '../../lib/types'
import { useEditor } from '../../store/editor'
import { cx, Select } from '../ui/controls'

type Source = 'all' | 'fav' | 'library' | 'builtin' | 'google' | 'system'
type Row =
  | { kind: 'head'; title: string; count?: number }
  | { kind: 'font'; def: FontDef; key: string }
  | { kind: 'system' }
  | { kind: 'empty'; text: string }

const SOURCES: { value: Source; label: string; title: string }[] = [
  { value: 'all', label: 'Все', title: 'Все источники' },
  { value: 'fav', label: '★', title: 'Избранное' },
  { value: 'library', label: 'Мои', title: 'Установленные в программу: свои файлы и скачанные из Google' },
  { value: 'builtin', label: 'Встроенные', title: 'Встроенные в StudioX' },
  { value: 'google', label: 'Google', title: 'Каталог Google Fonts: скачается в программу по клику' },
  { value: 'system', label: 'Система', title: 'Шрифты этого компьютера' },
]
const STYLES: { value: FontStyle | 'all'; label: string }[] = [
  { value: 'all', label: 'Все категории' }, { value: 'sans', label: 'Гротески' }, { value: 'serif', label: 'С засечками' },
  { value: 'display', label: 'Акцидентные' }, { value: 'hand', label: 'Рукописные' }, { value: 'mono', label: 'Моноширинные' },
]
const ROW = 30

let trying = 0
/**
 * Примерка шрифта на текстовом слое: подмена на холсте, в проект и отмену не попадает (как наведение на пресет).
 * Шрифт сначала загружается: иначе растр текста закэшировался бы запасным шрифтом.
 */
export function tryFontOn(clip: TextClip, t: FontTry) {
  const token = ++trying
  if (!t) {
    const cur = useEditor.getState().fxPreview
    if (cur?.clipId === clip.id && cur.patch && 'fontFamily' in cur.patch) setFxPreview(null)
    return
  }
  const fontWeight = nearestWeight(t.def, clip.fontWeight), italic = t.def.italic ? clip.italic : false
  void document.fonts.load(`${italic ? 'italic ' : ''}${fontWeight} 48px "${t.family}"`, clip.text || 'A').then(() => {
    if (token === trying) setFxPreview({ clipId: clip.id, values: {}, patch: { fontFamily: t.family, fontWeight, italic } as Partial<TextClip> })
  })
}
const sampleWeight = (d: FontDef) => d.weights.reduce((a, b) => (Math.abs(b - 400) < Math.abs(a - 400) ? b : a))

/** Примерка: def — шрифт строки, family — имя для рисования (у ещё не скачанного Google — образец), null — вернуть свой */
export type FontTry = { def: FontDef; family: string } | null

export function FontPicker({ value, onPick, onTry, className }: { value: string; onPick: (def: FontDef) => void; onTry?: (t: FontTry) => void; className?: string }) {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const preview = useFonts((s) => s.preview)
  useEffect(() => { void loadFontLibrary() }, [])
  return (
    <>
      <button
        ref={anchor}
        type="button"
        data-font-trigger=""
        aria-label={`Шрифт: ${value}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Выбрать шрифт"
        onClick={() => setOpen(!open)}
        className={cx('flex h-7 min-w-0 items-center gap-1.5 bg-field pr-1.5 pl-2.5 text-left text-[12.5px] ring-1 ring-line hover:ring-line-strong', open && 'ring-accent/60', className)}
      >
        <span className="min-w-0 flex-1 truncate" style={preview ? { fontFamily: `"${value}", var(--font-sans)` } : undefined}>{value}</span>
        <ChevronDown size={13} className="shrink-0 text-dim" />
      </button>
      {open && <FontPanel anchor={anchor} value={value} onTry={onTry} onClose={() => setOpen(false)} onPick={(d) => { onTry?.(null); onPick(d); pushRecent(d.family); setOpen(false) }} />}
    </>
  )
}

function FontPanel({ anchor, value, onPick, onTry, onClose }: { anchor: RefObject<HTMLElement | null>; value: string; onPick: (d: FontDef) => void; onTry?: (t: FontTry) => void; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null), fileInput = useRef<HTMLInputElement>(null)
  const [at, setAt] = useState({ left: 8, top: 8, height: 560 })
  const [query, setQuery] = useState('')
  const [source, setSource] = useState<Source>('all')
  const [style, setStyle] = useState<FontStyle | 'all'>('all')
  const [active, setActive] = useState(-1)
  const [scroll, setScroll] = useState(0)
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null)
  const [removing, setRemoving] = useState('')
  const s = useFonts()

  useEffect(() => { void loadGoogleCatalog() }, [])
  useEffect(() => { if (source === 'system' && !s.system && !s.systemError) void loadSystemFonts() }, [source, s.system, s.systemError])

  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.current?.getBoundingClientRect(), p = panel.current
      if (!r || !p) return
      const height = Math.min(560, window.innerHeight - 16)
      const below = r.bottom + 6 + height <= window.innerHeight - 8
      setAt({ left: Math.max(8, Math.min(r.left, window.innerWidth - p.offsetWidth - 8)), top: below ? r.bottom + 6 : Math.max(8, Math.min(r.top - height - 6, window.innerHeight - height - 8)), height })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [anchor])

  useEffect(() => {
    const down = (e: PointerEvent) => { if (!panel.current?.contains(e.target as Node) && !anchor.current?.contains(e.target as Node)) onClose() }
    window.addEventListener('pointerdown', down, true)
    return () => window.removeEventListener('pointerdown', down, true)
  }, [anchor, onClose])

  const rows = useMemo<Row[]>(() => {
    const q = query.trim().toLowerCase()
    const fit = (d: FontDef) => (!q || d.family.toLowerCase().includes(q)) && (style === 'all' || d.style === style) && (!s.cyrOnly || !!d.cyr)
    const builtin = FONTS.map((f) => fontDef(f.family))
    const installed = new Set([...builtin, ...s.library].map((d) => d.family.toLowerCase()))
    const google: FontDef[] = (s.google ?? []).map((g) => ({ family: g.family, weights: g.weights, italic: g.italic, style: g.style, cyr: !!g.cyr, source: 'google' }))
    const byName = (names: string[]) => names.map((n) => fontDef(n)).filter((d) => d.source)
    const out: Row[] = []
    const section = (title: string, defs: FontDef[], key: string, always = false) => {
      const shown = defs.filter(fit)
      if (!shown.length && !always) return
      out.push({ kind: 'head', title, count: shown.length })
      for (const d of shown) out.push({ kind: 'font', def: d, key: `${key}:${d.family}` })
    }
    const systemSection = () => {
      if (!s.system) { out.push({ kind: 'head', title: 'Системные' }, { kind: 'system' }); return }
      section('Системные', s.system, 'system', source === 'system')
    }
    if (source === 'all') {
      if (!q) { section('Недавние', byName(s.recent), 'recent'); section('Избранное', byName(s.favorites), 'fav') }
      section('Мои шрифты', s.library, 'library')
      section('Встроенные', builtin, 'builtin')
      section('Google Fonts', google.filter((d) => !installed.has(d.family.toLowerCase())), 'google')
      if (s.system || q === '') systemSection()
    } else if (source === 'fav') section('Избранное', byName(s.favorites), 'fav', true)
    else if (source === 'library') section('Мои шрифты', s.library, 'library', true)
    else if (source === 'builtin') section('Встроенные', builtin, 'builtin', true)
    else if (source === 'google') section('Google Fonts', google, 'google', true)
    else systemSection()
    if (!out.some((r) => r.kind === 'font' || r.kind === 'system')) out.push({ kind: 'empty', text: source === 'fav' && !q ? 'Отметь шрифты звёздочкой — они соберутся здесь' : s.google === null && source === 'google' ? 'Загружаю каталог…' : 'Ничего не нашлось' })
    return out
  }, [query, source, style, s.cyrOnly, s.library, s.google, s.system, s.recent, s.favorites, s.extra])

  const fonts = rows.flatMap((r, i) => (r.kind === 'font' ? [i] : []))
  const height = at.height - 132
  const first = Math.max(0, Math.floor(scroll / ROW) - 4), last = Math.min(rows.length, Math.ceil((scroll + height) / ROW) + 4)

  // Образцы Google — только видимые строки и после остановки прокрутки: каждый образец — файл шрифта
  useEffect(() => {
    if (!s.preview) return
    const t = setTimeout(() => {
      for (const r of rows.slice(Math.floor(scroll / ROW), Math.ceil((scroll + height) / ROW) + 1)) if (r.kind === 'font' && r.def.source === 'google' && !isInstalled(r.def.family)) void previewGoogleFont(r.def.family)
    }, 120)
    return () => clearTimeout(t)
  }, [rows, scroll, height, s.preview])

  // Примерка идёт за активной строкой: и под мышью, и по стрелкам. Закрытие окна без выбора возвращает свой шрифт
  const tryRef = useRef(onTry)
  useLayoutEffect(() => { tryRef.current = onTry })
  const tryRow = rows[active]
  const tryDef = s.tryOn && onTry && tryRow?.kind === 'font' ? tryRow.def : null
  const tryFamily = tryDef?.family ?? ''
  useEffect(() => {
    const send = tryRef.current
    if (!send) return
    if (!tryDef) return send(null)
    let live = true
    if (tryDef.source !== 'google' || isInstalled(tryDef.family)) send({ def: fontDef(tryDef.family), family: tryDef.family })
    else void previewGoogleFont(tryDef.family).then((ok) => { if (live && ok) tryRef.current?.({ def: tryDef, family: googlePreviewFamily(tryDef.family) }) })
    return () => { live = false }
  }, [tryFamily]) // tryDef пересоздаётся при каждой сборке строк, примерка меняется только со шрифтом
  useEffect(() => () => tryRef.current?.(null), [])

  // При открытии список стоит на текущем шрифте
  const opened = useRef(false)
  useLayoutEffect(() => {
    if (opened.current || !rows.length) return
    opened.current = true
    const i = rows.findIndex((r) => r.kind === 'font' && r.def.family === value && !r.key.startsWith('recent') && !r.key.startsWith('fav'))
    if (i < 0) return
    setActive(i)
    const top = Math.max(0, i * ROW - height / 2)
    if (list.current) list.current.scrollTop = top
    setScroll(top)
  }, [rows, value, height])

  const reveal = (i: number) => {
    const el = list.current
    if (!el) return
    if (i * ROW < el.scrollTop) el.scrollTop = i * ROW
    else if ((i + 1) * ROW > el.scrollTop + el.clientHeight) el.scrollTop = (i + 1) * ROW - el.clientHeight
  }

  const pick = async (d: FontDef) => {
    if (busy) return
    if (d.source !== 'google' || isInstalled(d.family)) return onPick(fontDef(d.family))
    setBusy(d.family)
    setMessage({ text: `Скачиваю «${d.family}» в программу…` })
    try { onPick(await installGoogleFont(d.family)) }
    catch (e) { setMessage({ text: (e as Error).message, error: true }) }
    finally { setBusy('') }
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!fonts.length) return
      const pos = fonts.indexOf(active)
      const next = fonts[pos < 0 ? 0 : (pos + (e.key === 'ArrowDown' ? 1 : -1) + fonts.length) % fonts.length]
      setActive(next)
      reveal(next)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const r = rows[active]
      if (r?.kind === 'font') void pick(r.def)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onClose()
      anchor.current?.focus()
    }
  }

  const addFiles = async (files: File[]) => {
    if (!files.length) return
    setMessage({ text: `Добавляю файлы: ${files.length}…` })
    const { families, errors } = await addFontFiles(files)
    setMessage(errors.length ? { text: errors.join('\n'), error: true } : { text: `Добавлено: ${families.join(', ')}` })
    if (families.length === 1) { setSource('library'); setQuery(families[0]); setActive(-1) }
  }

  const remove = async (family: string) => {
    if (removing !== family) return setRemoving(family)
    setRemoving('')
    try { await removeLibraryFont(family); setMessage({ text: `«${family}» убран в корзину библиотеки` }) }
    catch (e) { setMessage({ text: (e as Error).message, error: true }) }
  }

  return createPortal(
    <div
      ref={panel}
      role="dialog"
      aria-label="Шрифты"
      data-font-panel=""
      className="pop fixed z-[120] flex w-[352px] max-w-[calc(100vw-16px)] flex-col overflow-hidden text-fg"
      style={{ left: at.left, top: at.top, height: at.height }}
      onKeyDown={onKey}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() }}
      onDrop={(e) => { e.preventDefault(); void addFiles([...e.dataTransfer.files].filter((f) => /\.(ttf|otf)$/i.test(f.name))) }}
    >
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line pr-1.5 pl-3">
        <Search size={14} className="shrink-0 text-dim" />
        <input
          data-font-search=""
          autoFocus
          value={query}
          onChange={(e) => { setQuery(e.target.value); setActive(-1); if (list.current) list.current.scrollTop = 0; setScroll(0) }}
          placeholder="Поиск шрифта"
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-dim"
        />
        {onTry && <button
          type="button"
          data-font-try=""
          aria-pressed={s.tryOn}
          title={s.tryOn ? 'Примерка на холсте включена: шрифт под мышью и по стрелкам ↑↓ сразу виден на тексте. Нажми, чтобы выключить' : 'Примерять шрифт на холсте при наведении и стрелками ↑↓'}
          onClick={() => useFonts.setState({ tryOn: !s.tryOn })}
          className={cx('flex h-6 w-7 shrink-0 items-center justify-center rounded-[3px]', s.tryOn ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-hover hover:text-fg')}
        >
          <Eye size={14} />
        </button>}
        <button
          type="button"
          data-font-preview=""
          aria-pressed={s.preview}
          title={s.preview ? 'Названия своим шрифтом — нажми, чтобы показывать простым текстом' : 'Показывать названия своим шрифтом'}
          onClick={() => useFonts.setState({ preview: !s.preview })}
          className={cx('flex h-6 shrink-0 items-center rounded-[3px] px-1.5 text-[12px] font-semibold', s.preview ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-hover hover:text-fg')}
        >
          <span style={{ fontFamily: '"Playfair Display", serif' }}>A</span><span>a</span>
        </button>
      </div>
      <div className="flex shrink-0 flex-col gap-1.5 border-b border-line px-2 py-2">
        <div className="flex rounded-[5px] bg-seg p-0.5" role="tablist" aria-label="Источник">
          {SOURCES.map((o) => (
            <button key={o.value} type="button" role="tab" data-font-source={o.value} aria-selected={source === o.value} title={o.title}
              onClick={() => { setSource(o.value); setActive(-1); if (list.current) list.current.scrollTop = 0; setScroll(0) }}
              className={cx('flex-1 rounded-[3px] px-1.5 py-[3px] text-[11px] font-medium whitespace-nowrap', source === o.value ? 'bg-seg-on text-seg-on-fg' : 'text-muted hover:text-fg')}>
              {o.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          <Select data-font-style="" aria-label="Категория" value={style} onChange={(e) => { setStyle(e.target.value as FontStyle | 'all'); setActive(-1) }} className="w-0 min-w-0 flex-1">
            {STYLES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
          <button type="button" data-font-cyr="" aria-pressed={s.cyrOnly} title="Только шрифты с русскими буквами"
            onClick={() => useFonts.setState({ cyrOnly: !s.cyrOnly })}
            className={cx('flex h-6 shrink-0 items-center gap-1 rounded-[3px] px-2 text-[11.5px] ring-1', s.cyrOnly ? 'bg-accent-soft text-accent ring-accent/40' : 'text-muted ring-line hover:text-fg')}>
            {s.cyrOnly && <Check size={11} />}Кириллица
          </button>
        </div>
      </div>
      <div
        ref={list}
        data-font-list=""
        className="scroll-thin relative min-h-0 flex-1 overflow-y-auto"
        onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
        onMouseDown={(e) => { if ((e.target as HTMLElement).closest('[data-font-row]')) e.preventDefault() }}
      >
        <div style={{ height: rows.length * ROW }} className="relative">
          {rows.slice(first, last).map((r, k) => {
            const i = first + k, top = i * ROW
            if (r.kind === 'head') return (
              <div key={`h${i}`} className="absolute inset-x-0 flex items-end px-3 pb-1 text-[10.5px] font-medium tracking-wide text-dim uppercase" style={{ top, height: ROW }}>
                {r.title}{r.count !== undefined && <span className="ml-1.5 font-normal normal-case">{r.count}</span>}
              </div>
            )
            if (r.kind === 'empty') return <p key="empty" className="absolute inset-x-0 px-4 pt-3 text-center text-[12px] text-dim" style={{ top }}>{r.text}</p>
            if (r.kind === 'system') return (
              <div key="system" className="absolute inset-x-0 flex items-center gap-2 px-3" style={{ top, height: ROW }}>
                {s.systemError ? <span className="text-[11.5px] text-dim">{s.systemError}</span>
                  : <button type="button" data-font-system="" onClick={() => void loadSystemFonts()} className="text-[12px] text-accent hover:underline">Показать шрифты этого компьютера</button>}
              </div>
            )
            const d = r.def, current = d.family === value, fav = s.favorites.includes(d.family)
            const remote = d.source === 'google' && !isInstalled(d.family)
            const fontFamily = remote ? `"${googlePreviewFamily(d.family)}", var(--font-sans)` : `"${d.family}", var(--font-sans)`
            return (
              <div
                key={r.key}
                data-font-row={d.family}
                data-font-key={r.key}
                data-font-active={i === active ? '' : undefined}
                aria-selected={current}
                onMouseMove={() => i !== active && setActive(i)}
                onClick={() => void pick(d)}
                className={cx('group absolute inset-x-1 flex cursor-default items-center gap-2 rounded-[3px] pr-1 pl-2', i === active && 'bg-hover')}
                style={{ top, height: ROW }}
              >
                <span className="w-3 shrink-0 text-accent">{current && <Check size={12} />}</span>
                <span
                  className={cx('min-w-0 flex-1 truncate', s.preview ? 'text-[15px] leading-[30px]' : 'text-[12.5px]', current && 'text-accent')}
                  style={s.preview ? { fontFamily, fontWeight: sampleWeight(d) } : undefined}
                >{d.family}</span>
                {removing === d.family
                  ? <button type="button" data-font-remove-confirm="" onClick={(e) => { e.stopPropagation(); void remove(d.family) }} onMouseLeave={() => setRemoving('')}
                      className="shrink-0 rounded-[3px] bg-danger/15 px-1.5 py-0.5 text-[11px] text-danger">Убрать?</button>
                  : <>
                    {d.source === 'library' && !r.key.startsWith('recent') && !r.key.startsWith('fav') && (
                      <button type="button" data-font-remove={d.family} title="Убрать из программы (в корзину библиотеки)" onClick={(e) => { e.stopPropagation(); void remove(d.family) }}
                        className="hidden h-6 w-6 shrink-0 items-center justify-center text-dim group-hover:flex hover:text-fg"><Trash2 size={12} /></button>
                    )}
                    <span className="w-6 shrink-0 text-right text-[10.5px] text-dim tabular-nums" title={`Начертаний: ${d.weights.length}${d.italic ? ', есть курсив' : ''}`}>
                      {busy === d.family ? <Loader2 size={12} className="ml-auto animate-spin" /> : remote ? <Download size={12} className="ml-auto" /> : d.weights.length > 1 ? d.weights.length : ''}
                    </span>
                    <button type="button" data-font-fav={d.family} aria-pressed={fav} title={fav ? 'Убрать из избранного' : 'В избранное'}
                      onClick={(e) => { e.stopPropagation(); toggleFavorite(d.family) }}
                      className={cx('h-6 w-6 shrink-0 items-center justify-center', fav ? 'flex text-amber-400' : 'hidden text-dim group-hover:flex hover:text-fg')}>
                      <Star size={12} fill={fav ? 'currentColor' : 'none'} />
                    </button>
                  </>}
              </div>
            )
          })}
        </div>
      </div>
      <div className="flex min-h-9 shrink-0 items-center gap-2 border-t border-line px-2 py-1">
        <button type="button" data-font-add="" onClick={() => fileInput.current?.click()} title="Свои TTF или OTF — или перетащи файлы в это окно"
          className="flex h-6 shrink-0 items-center gap-1 rounded-[3px] px-1.5 text-[11.5px] text-muted hover:bg-hover hover:text-fg">
          <Plus size={12} />Добавить файлы
        </button>
        <span data-font-message="" className={cx('min-w-0 flex-1 truncate text-right text-[11px]', message?.error ? 'text-danger' : 'text-dim')} title={message?.text}>
          {message?.text ?? `${FONTS.length + s.library.length} в программе`}
        </span>
        <input ref={fileInput} type="file" multiple accept=".ttf,.otf" className="hidden" onChange={(e) => { void addFiles([...(e.target.files ?? [])]); e.target.value = '' }} />
      </div>
    </div>,
    document.body,
  )
}
