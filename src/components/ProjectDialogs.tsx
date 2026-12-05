/// Окна проекта: вопрос о несохранённых изменениях, список потерянных файлов, место на диске.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AudioLines, Film, Image as ImageIcon, Loader2 } from 'lucide-react'
import { notify, useEditor } from '../store/editor'
import { answerSave } from '../lib/persist/fileMenu'
import { ProjectError } from '../lib/persist/folder'
import { hasAccess, link } from '../lib/persist/handle'
import { relinkAsset, relinkFromFolder } from '../lib/persist/relink'
import { bytesLabel, cleanStorage, storageReport, type StorageReport, type StoredFile } from '../lib/persist/storage'
import { formatDuration } from '../lib/media'
import { plural } from '../lib/plural'
import { lostAssets } from '../lib/project'
import type { MissingAsset } from '../lib/types'
import { Button } from './ui/controls'

export function Dialog({ label, width, onCancel, children }: { label: string; width: number; onCancel: () => void; children: ReactNode }) {
  useEffect(() => {
    // Клавиши редактора не срабатывают сквозь окно: это проверяется в useHotkeys
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      onCancel()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onCancel])
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm" onMouseDown={onCancel}>
      <div className="w-full rounded-2xl bg-panel p-5 shadow-2xl ring-1 ring-line" style={{ maxWidth: width }} role="dialog" aria-label={label} onMouseDown={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>
  )
}

export function SaveAskDialog() {
  const open = useEditor((s) => s.askSave)
  const name = useEditor((s) => s.projectName)
  const folder = useEditor((s) => s.projectFolder)
  if (!open) return null
  return (
    <Dialog label="Сохранить изменения" width={400} onCancel={() => answerSave('cancel')}>
      <h2 className="text-[15px] font-semibold break-words">Сохранить изменения в «{name}»?</h2>
      <p className="mt-2 text-[12.5px] leading-snug text-muted">{folder ? 'Если не сохранить, правки после последнего сохранения пропадут.' : 'Проект ещё не сохранён в папку. Если не сохранить, он будет удалён из StudioX. Исходные файлы на компьютере останутся.'}</p>
      <div className="mt-5 flex items-center gap-2">
        <Button variant="danger" onClick={() => answerSave('discard')}>
          Не сохранять
        </Button>
        <Button variant="ghost" className="ml-auto" onClick={() => answerSave('cancel')}>
          Отмена
        </Button>
        <Button variant="primary" autoFocus onClick={() => answerSave('save')}>
          Сохранить
        </Button>
      </div>
    </Dialog>
  )
}

function LostRow({ asset }: { asset: MissingAsset }) {
  const m = asset.meta
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const video = m.kind === 'video'
  const pick = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    setError(null)
    try {
      await relinkAsset(asset.id, file)
    } catch (err) {
      if (!(err instanceof ProjectError)) console.warn('Привязка файла', err)
      setError(err instanceof ProjectError ? err.message : 'Этот файл не открывается')
    } finally {
      setBusy(false)
    }
  }
  return (
    <li className="flex items-center gap-3 border-b border-line px-3 py-2.5 last:border-b-0">
      <span className="shrink-0 text-dim">{video ? <Film size={15} /> : m.kind === 'audio' ? <AudioLines size={15} /> : <ImageIcon size={15} />}</span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[12.5px] text-fg" title={asset.name}>
          {asset.name}
        </div>
        <div className="mt-0.5 truncate text-[11px] text-dim">{error ? <span className="text-accent">{error}</span> : m.kind === 'audio' ? formatDuration(m.duration) : m.kind === 'model' ? '3D-модель' : `${m.width}×${m.height}${video ? ` · ${formatDuration(m.duration)}` : ''}`}</div>
      </div>
      <input
        ref={input}
        type="file"
        hidden
        accept={video ? 'video/*,.mov,.mkv' : m.kind === 'audio' ? 'audio/*,.mp3,.wav' : m.kind === 'model' ? '.glb,.gltf,.fbx,.obj,.stl' : 'image/*'}
        onChange={(e) => {
          void pick(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      <Button className="shrink-0 !py-1.5 !text-[11.5px]" disabled={busy} onClick={() => input.current?.click()}>
        {busy && <Loader2 size={12} className="animate-spin" />} Найти файл
      </Button>
    </li>
  )
}

function RelinkBody() {
  const clips = useEditor((s) => s.clips)
  const assets = useEditor((s) => s.assets)
  const folder = useEditor((s) => s.projectFolder)
  const lost = lostAssets(clips, assets)
  const [locked, setLocked] = useState(false)
  useEffect(() => {
    if (link.dir) void hasAccess(link.dir).then((ok) => setLocked(!ok), () => setLocked(false))
  }, [])
  const close = () => useEditor.setState({ relinkOpen: false })
  return (
    <Dialog label="Не найдены файлы" width={480} onCancel={close}>
      <h2 className="text-[15px] font-semibold">Не найдены файлы</h2>
      <p className="mt-2 text-[12.5px] leading-snug text-muted">{locked ? `Файлы лежат в папке «${folder}», но браузер не даёт к ней доступа. Открой доступ или покажи файлы вручную.` : 'Слои на месте, вместо кадра заглушка. Покажи, где лежат файлы, и слои привяжутся заново.'}</p>
      <ul className="scroll-thin mt-4 max-h-[42vh] overflow-y-auto rounded-lg bg-raised ring-1 ring-line">
        {lost.map((a) => (
          <LostRow key={a.id} asset={a} />
        ))}
      </ul>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={close}>
          Закрыть
        </Button>
        {locked && (
          <Button
            variant="primary"
            onClick={() =>
              void relinkFromFolder().then((n) => {
                setLocked(false)
                if (!n) notify('В папке проекта этих файлов нет')
              })
            }
          >
            Открыть доступ к папке
          </Button>
        )}
      </div>
    </Dialog>
  )
}

/** Пока проект поднимается, редактор пуст и ничего не принимает. */
export function OpeningOverlay() {
  const opening = useEditor((s) => s.opening)
  if (!opening) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <span className="boot-quiet flex items-center gap-2 text-[13px] text-muted">
        <Loader2 size={15} className="animate-spin" /> Открываю проект…
      </span>
    </div>
  )
}

export function RelinkDialog() {
  const open = useEditor((s) => s.relinkOpen)
  return open ? <RelinkBody /> : null
}

const files = (n: number) => `${n} ${plural(n, 'файл', 'файла', 'файлов')}`

function SizeRow({ row, label, hint, bytes, icon }: { row: string; label: string; hint?: string; bytes: number | null; icon?: ReactNode }) {
  return (
    <li data-storage-row={row} data-bytes={bytes ?? undefined} className="flex items-center gap-2.5 px-3 py-2 text-[12.5px]">
      {icon && <span className="shrink-0 text-dim">{icon}</span>}
      <span className="min-w-0 truncate text-fg" title={label}>
        {label}
      </span>
      {hint && <span className="shrink-0 text-[11px] text-dim">{hint}</span>}
      <span className="ml-auto shrink-0 pl-2 tabular-nums text-muted">{bytes === null ? 'не найден' : bytesLabel(bytes)}</span>
    </li>
  )
}

const fileIcon = (f: StoredFile) => (f.kind === 'video' ? <Film size={14} /> : f.kind === 'audio' ? <AudioLines size={14} /> : <ImageIcon size={14} />)
const list = 'mt-2 divide-y divide-line rounded-lg bg-raised ring-1 ring-line'

function StorageBody() {
  const [report, setReport] = useState<StorageReport | null>(null)
  const [busy, setBusy] = useState(false)
  const close = () => useEditor.setState({ storageOpen: false })
  const count = () =>
    storageReport().then(setReport, (err) => {
      console.warn('Место на диске', err)
      notify('Не удалось посчитать место')
      close()
    })
  useEffect(() => void count(), [])
  const clean = async () => {
    setBusy(true)
    try {
      notify(`Освобождено ${bytesLabel(await cleanStorage())}`)
    } catch (err) {
      console.warn('Очистка', err)
      notify('Не удалось очистить')
    }
    await count()
    setBusy(false)
  }
  const r = report
  const extra = r ? r.unused.length + (r.staleMaskBytes ? 1 : 0) + (r.leftovers ? 1 : 0) + r.models.length : 0
  const heldBytes = r?.held.reduce((a, f) => a + f.bytes, 0) ?? 0
  return (
    <Dialog label="Место на диске" width={440} onCancel={close}>
      <div className="flex items-baseline">
        <h2 className="text-[15px] font-semibold">Место на диске</h2>
        {r && (
          <span data-storage-total={r.disk} className="ml-auto text-[12px] tabular-nums text-muted">
            {bytesLabel(r.disk)}
            {r.quota !== null && <span className="text-dim"> из {bytesLabel(r.quota)}</span>}
          </span>
        )}
      </div>
      {!r ? (
        <div className="flex h-40 items-center justify-center gap-2 text-[12.5px] text-muted">
          <Loader2 size={14} className="animate-spin" /> Считаю…
        </div>
      ) : (
        <>
          <ul className={`${list} mt-4`}>
            <SizeRow row="media" label="Копии файлов" hint={files(r.files)} bytes={r.media} />
            <SizeRow row="masks" label="Маски выреза" bytes={r.masks} />
            <SizeRow row="autosave" label="Автосохранение" bytes={r.autosave} />
            {r.foreign > 0 && <SizeRow row="foreign" label="Прочее" bytes={r.foreign} />}
            <SizeRow row="frames" label="Кадры для перемотки" hint="в памяти" bytes={r.frames} />
          </ul>
          <div className="mt-5 flex items-baseline text-[12.5px]">
            <span className="font-medium text-fg">Можно освободить</span>
            {r.free > 0 && (
              <span data-storage-free={r.free} className="ml-auto tabular-nums text-muted">
                {bytesLabel(r.free)}
              </span>
            )}
          </div>
          {extra ? (
            <ul data-storage-unused className={`${list} scroll-thin max-h-[30vh] overflow-y-auto`}>
              {r.unused.map((f) => (
                <SizeRow key={f.id} row="unused" label={f.name} icon={fileIcon(f)} bytes={f.bytes || null} />
              ))}
              {r.staleMaskBytes > 0 && <SizeRow row="stale-masks" label="Маски удалённых объектов" bytes={r.staleMaskBytes} />}
              {r.leftovers > 0 && <SizeRow row="leftovers" label="Остатки прежних версий" bytes={r.leftovers} />}
              {r.models.map((m) => (
                <li key={m} data-storage-row={`models-${m}`} className="flex items-center px-3 py-2 text-[12.5px]">
                  <span className="text-fg">{m === 'cut' ? 'Нейросети выреза' : 'Нейросети речи'}</span>
                  <span className="ml-auto text-muted">в памяти</span>
                </li>
              ))}
            </ul>
          ) : (
            <p data-storage-clean className="mt-1.5 text-[12px] text-dim">
              Освобождать нечего
            </p>
          )}
          {r.held.length > 0 && (
            <p data-storage-held className="mt-2.5 text-[11.5px] leading-snug text-dim">
              Ещё {files(r.held.length)} ({bytesLabel(heldBytes)}) {plural(r.held.length, 'нужен', 'нужны', 'нужны')} для отмены или вставки из буфера. При следующем запуске {plural(r.held.length, 'уйдёт сам', 'уйдут сами', 'уйдут сами')}.
            </p>
          )}
        </>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={close}>
          Закрыть
        </Button>
        <Button variant="primary" disabled={!extra || busy} onClick={() => void clean()}>
          {busy && <Loader2 size={12} className="animate-spin" />} Очистить
        </Button>
      </div>
    </Dialog>
  )
}

export function StorageDialog() {
  const open = useEditor((s) => s.storageOpen)
  return open ? <StorageBody /> : null
}
