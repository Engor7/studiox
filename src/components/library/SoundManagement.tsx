/// Действия над библиотекой раскрываются внутри привычного окна звуков.
import { useRef, useState } from 'react'
import { FolderPlus, ListChecks, MoreHorizontal, Pencil, RotateCcw, Star, Trash2, Upload, X } from 'lucide-react'
import { Select, cx } from '../ui/controls'
import type { LibraryAction } from './useSoundManager'
import type { SfxEntry } from '../../lib/library'

type Form = { type: string; value: string }
export function SoundManagement({ categories, category, selected, entries, selecting, busy, deleted, trashCount, onSelecting, action, upload, favorite }: {
  categories: Record<string, string>; category: string; selected: string[]; entries: SfxEntry[]; selecting: boolean; busy: boolean; deleted: boolean; trashCount: number
  onSelecting: () => void; action: (input: LibraryAction) => Promise<boolean>; upload: (files: File[], cat: string) => Promise<void>; favorite: () => void
}) {
  const file = useRef<HTMLInputElement>(null)
  const [tools, setTools] = useState(false), [form, setForm] = useState<Form | null>(null), [confirm, setConfirm] = useState<'empty' | 'purge' | null>(null)
  const [target, setTarget] = useState('')
  const currentCat = Object.hasOwn(categories, category), ids = selected
  const uploadCat = currentCat ? category : Object.hasOwn(categories, target) ? target : Object.hasOwn(categories, 'imports') ? 'imports' : Object.keys(categories)[0]
  const button = 'inline-flex h-6 shrink-0 items-center gap-1 rounded px-1.5 text-[10.5px] text-muted hover:bg-raised hover:text-fg disabled:opacity-35'
  const run = async (input: LibraryAction) => { if (await action(input)) { setForm(null); setConfirm(null) } }
  return <div data-sound-management="" className="shrink-0 border-t border-line px-3 py-1.5">
    <input ref={file} data-sound-upload="" type="file" multiple accept=".mp3,.wav,audio/mpeg,audio/wav" className="hidden" onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ''; void upload(files, uploadCat) }} />
    <div className="flex items-center gap-1">
      {!deleted && <><button type="button" data-sound-upload-button="" disabled={busy || !uploadCat} className={button} onClick={() => file.current?.click()} title={`Добавить в «${categories[uploadCat] ?? ''}»`}><Upload size={12} />Добавить</button>
        {!currentCat && <Select aria-label="Категория новых звуков" className="max-w-28" value={uploadCat ?? ''} disabled={busy} onChange={(e) => setTarget(e.target.value)}>{Object.entries(categories).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Select>}</>}
      <button type="button" data-sound-select="" disabled={busy} aria-pressed={selecting} className={cx(button, selecting && 'bg-raised text-fg')} onClick={onSelecting}><ListChecks size={12} />{selecting ? 'Готово' : 'Выбрать'}</button>
      {deleted ? <button type="button" data-sound-empty-trash="" disabled={busy || !trashCount} className={cx(button, 'ml-auto')} onClick={() => setConfirm('empty')}><Trash2 size={12} />Очистить</button> : <button type="button" data-sound-category-tools="" title="Управление категориями" aria-expanded={tools} disabled={busy} className={cx(button, 'ml-auto')} onClick={() => { setTools(!tools); setForm(null) }}><MoreHorizontal size={15} /></button>}
    </div>
    {tools && !deleted && <div className="mt-1 flex flex-wrap gap-1" data-sound-category-actions="">
      <button type="button" data-sound-category-create="" disabled={busy} className={button} onClick={() => setForm({ type: 'category-create', value: '' })}><FolderPlus size={12} />Новая категория</button>
      {currentCat && <><button type="button" data-sound-category-rename="" disabled={busy} className={button} onClick={() => setForm({ type: 'category-rename', value: categories[category] })}><Pencil size={11} />Переименовать</button>
        <button type="button" data-sound-category-delete="" disabled={busy} className={button} onClick={() => { void run({ type: 'category-delete', cat: category }); setTools(false) }} title="Звуки категории будут перемещены в корзину"><Trash2 size={11} />В корзину</button></>}
    </div>}
    {selecting && <div data-sound-selection-tools="" className="mt-1.5 flex flex-wrap items-center gap-1 border-t border-line pt-1.5">
      <span data-sound-selection-count="" className="mr-1 text-[10px] text-dim">Выбрано: {ids.length}</span>
      {deleted ? <><button type="button" data-sound-restore="" disabled={busy || !ids.length} className={button} onClick={() => void run({ type: 'restore', ids })}><RotateCcw size={12} />Вернуть</button><button type="button" data-sound-purge="" disabled={busy || !ids.length} className={button} onClick={() => setConfirm('purge')}><Trash2 size={12} />Навсегда</button></> : <>
        <Select aria-label="Перенести звуки в категорию" value="" disabled={busy || !ids.length} className="max-w-32" onChange={(e) => { if (e.target.value) void run({ type: 'move', ids, cat: e.target.value }) }}><option value="" disabled>В категорию…</option>{Object.entries(categories).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</Select>
        <button type="button" data-sound-rename="" title="Переименовать звук" disabled={busy || ids.length !== 1} className={button} onClick={() => setForm({ type: 'rename', value: entries.find((e) => e.id === ids[0])?.name ?? '' })}><Pencil size={12} /></button>
        <button type="button" data-sound-bulk-favorite="" title="Избранное" disabled={busy || !ids.length} className={button} onClick={favorite}><Star size={12} /></button>
        <button type="button" data-sound-trash="" title="В корзину" disabled={busy || !ids.length} className={button} onClick={() => void run({ type: 'trash', ids })}><Trash2 size={12} /></button>
      </>}
    </div>}
    {form && <form data-sound-name-form="" className="mt-2 flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); void run({ type: form.type, name: form.value, ...(form.type === 'rename' ? { ids } : { cat: category }) }) }}>
      <input autoFocus data-sound-name-input="" aria-label={form.type === 'category-create' ? 'Название категории' : 'Новое название'} placeholder={form.type === 'category-create' ? 'Название категории' : 'Новое название'} value={form.value} maxLength={160} onChange={(e) => setForm({ ...form, value: e.target.value })} className="h-7 min-w-0 flex-1 rounded bg-bg px-2 text-[11px] ring-1 ring-line outline-none focus:ring-accent/60" />
      <button type="submit" data-sound-name-save="" disabled={busy || !form.value.trim()} className={button}>Сохранить</button><button type="button" title="Отмена" className={button} onClick={() => setForm(null)}><X size={12} /></button>
    </form>}
    {confirm && <div data-sound-confirm="" role="alertdialog" aria-label="Удалить звуки навсегда?" className="mt-2 rounded bg-raised p-2.5 text-[11px]">
      <div>Удалить звуки навсегда ({confirm === 'empty' ? trashCount : ids.length})? Вернуть их будет нельзя.</div>
      <div className="mt-2 flex gap-2"><button type="button" data-sound-confirm-yes="" disabled={busy} className={cx(button, 'bg-accent-soft text-accent')} onClick={() => void run({ type: confirm, ids })}>Удалить навсегда</button><button type="button" disabled={busy} data-sound-confirm-no="" className={button} onClick={() => setConfirm(null)}>Отмена</button></div>
    </div>}
  </div>
}
