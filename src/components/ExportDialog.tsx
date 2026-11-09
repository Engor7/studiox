import { useRef, useState } from 'react'
import { Download, Film, SquareDashed, X, AlertTriangle, CheckCircle2 } from 'lucide-react'
import { useEditor } from '../store/editor'
import { startExport, type ExportJob, type ExportFormat } from '../lib/exporter'
import { outputSize, projectDuration } from '../lib/project'
import { Button, ProgressBar, Segmented, cx } from './ui/controls'

const KINDS: { kind: ExportFormat; title: string; desc: string; icon: typeof Film }[] = [
  { kind: 'mp4', title: 'Готовый ролик', desc: 'MP4 (H.264) со звуком — все слои, как в превью', icon: Film },
  { kind: 'webm-alpha', title: 'С прозрачностью', desc: 'WebM (VP9) с альфа-каналом — пустой холст прозрачный. Для сборки в другом редакторе', icon: SquareDashed },
]

function download(url: string, name: string) {
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
}

export function ExportDialog() {
  const open = useEditor((s) => s.exportOpen)
  const ex = useEditor((s) => s.exportState)
  const project = useEditor((s) => s.project)
  const clips = useEditor((s) => s.clips)
  const runtime = useEditor((s) => s.runtime)
  const subjects = useEditor((s) => s.subjects)
  const assets = useEditor((s) => s.assets)
  const [kind, setKind] = useState<ExportFormat>('mp4')
  const [quality, setQuality] = useState<'high' | 'max'>('max')
  const job = useRef<ExportJob | null>(null)

  if (!open) return null
  const size = outputSize(project)
  const running = ex.status === 'running'
  const pending = subjects.filter((x) => {
    const rt = runtime[x.id]
    return rt && (rt.phase === 'tracking' || rt.phase === 'refining' || rt.phase === 'queued' || rt.dirtyFwd !== null || rt.dirtyBwd !== null)
  })

  const lost = new Set(clips.flatMap((c) => ('assetId' in c && assets[c.assetId]?.kind === 'missing' ? [c.assetId] : []))).size

  const setEx = (p: Partial<typeof ex>) => useEditor.setState((s) => ({ exportState: { ...s.exportState, ...p } }))

  const run = async () => {
    const s = useEditor.getState()
    if (ex.url) URL.revokeObjectURL(ex.url)
    setEx({ status: 'running', progress: 0, error: null, url: null, fileName: null })
    s.setExportOpen(true)
    const j = startExport({
      project: s.project,
      clips: s.clips,
      assets: s.assets,
      subjects: s.subjects,
      format: kind,
      quality,
      onProgress: (progress) => setEx({ progress }),
    })
    job.current = j
    try {
      const { blob, fileName } = await j.promise
      const url = URL.createObjectURL(blob)
      setEx({ status: 'done', progress: 1, url, fileName })
      download(url, fileName)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setEx({ status: msg.includes('cancel') || msg.includes('отмен') ? 'idle' : 'error', error: msg })
    } finally {
      job.current = null
    }
  }

  const close = () => {
    if (running) return
    useEditor.getState().setExportOpen(false)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm" onMouseDown={close}>
      <div
        className="w-full max-w-[460px] rounded-2xl bg-panel p-5 shadow-2xl ring-1 ring-line"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center">
          <h2 className="text-[15px] font-semibold">Экспорт</h2>
          <span className="ml-2 text-[12px] text-muted">
            {size.width}×{size.height} · {project.fps} к/с · {projectDuration(clips).toFixed(1)} с
          </span>
          <button type="button" onClick={close} disabled={running} className="ml-auto text-muted hover:text-fg disabled:opacity-30">
            <X size={18} />
          </button>
        </div>

        <div className="space-y-2">
          {KINDS.map(({ kind: k, title, desc, icon: Icon }) => (
            <button
              key={k}
              type="button"
              disabled={running}
              onClick={() => setKind(k)}
              className={cx(
                'flex w-full items-start gap-3 rounded-xl p-3 text-left ring-1 transition-colors',
                kind === k ? 'bg-accent-soft ring-accent/60' : 'bg-raised ring-line hover:ring-line-strong',
              )}
            >
              <Icon size={18} className={kind === k ? 'mt-0.5 text-accent' : 'mt-0.5 text-muted'} />
              <span>
                <span className="block font-semibold">{title}</span>
                <span className="block text-[12px] leading-snug text-muted">{desc}</span>
              </span>
            </button>
          ))}
        </div>

        <div className="mt-4 flex items-center gap-3">
          <span className="text-[12.5px] text-muted">Качество</span>
          <div className="flex-1">
            <Segmented
              size="sm"
              value={quality}
              onChange={setQuality}
              options={[
                { value: 'high', label: 'Высокое' },
                { value: 'max', label: 'Максимальное' },
              ]}
            />
          </div>
        </div>

        {pending.length > 0 && (
          <p className="mt-3 flex items-start gap-2 rounded-lg bg-warn/10 p-2.5 text-[12px] text-warn">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            Вырез досчитан не везде ({pending.map((x) => x.name).join(', ')}). Где маски нет, вырезанный слой будет пустым.
          </p>
        )}

        {lost > 0 && (
          <p className="mt-3 flex items-start gap-2 rounded-lg bg-warn/10 p-2.5 text-[12px] text-warn">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            Не найдено файлов: {lost}. Вместо них в ролик попадёт заглушка.
          </p>
        )}

        {running && (
          <div className="mt-4 space-y-1.5">
            <div className="flex justify-between text-[12px] text-muted">
              <span>Рендер и кодирование…</span>
              <span className="tabular-nums">{Math.round(ex.progress * 100)}%</span>
            </div>
            <ProgressBar value={ex.progress} />
          </div>
        )}
        {ex.status === 'error' && <p className="mt-3 rounded-lg bg-accent-soft p-2.5 text-[12px] text-accent">{ex.error}</p>}
        {ex.status === 'done' && ex.url && (
          <div className="mt-3 flex items-center gap-2 rounded-lg bg-ok/10 p-2.5 text-[12px] text-ok">
            <CheckCircle2 size={14} />
            <span className="flex-1 truncate">{ex.fileName}</span>
            <button type="button" className="font-semibold underline" onClick={() => download(ex.url!, ex.fileName!)}>
              Скачать ещё раз
            </button>
          </div>
        )}

        <div className="mt-5 flex justify-end gap-2">
          {running ? (
            <Button variant="danger" onClick={() => job.current?.cancel()}>
              Отменить
            </Button>
          ) : (
            <>
              <Button variant="ghost" onClick={close}>
                Закрыть
              </Button>
              <Button variant="primary" onClick={() => void run()}>
                <Download size={14} /> Экспортировать
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
