/// Окна проекта: вопрос о несохранённых изменениях и список потерянных файлов.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AudioLines, Film, Image as ImageIcon, Loader2 } from 'lucide-react'
import { notify, useEditor } from '../store/editor'
import { answerSave } from '../lib/persist/fileMenu'
import { ProjectError } from '../lib/persist/folder'
import { hasAccess, link } from '../lib/persist/handle'
import { relinkAsset, relinkFromFolder } from '../lib/persist/relink'
import { formatDuration } from '../lib/media'
import { lostAssets } from '../lib/project'
import type { MissingAsset } from '../lib/types'
import { Button } from './ui/controls'

function Dialog({ label, width, onCancel, children }: { label: string; width: number; onCancel: () => void; children: ReactNode }) {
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
        <div className="mt-0.5 truncate text-[11px] text-dim">{error ? <span className="text-accent">{error}</span> : m.kind === 'audio' ? formatDuration(m.duration) : `${m.width}×${m.height}${video ? ` · ${formatDuration(m.duration)}` : ''}`}</div>
      </div>
      <input
        ref={input}
        type="file"
        hidden
        accept={video ? 'video/*,.mov,.mkv' : m.kind === 'audio' ? 'audio/*,.mp3,.wav' : 'image/*'}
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
