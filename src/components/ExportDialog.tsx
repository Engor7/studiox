/// Рендер (до 2026-12-14 — «Экспорт»): пресеты, редкие настройки, подробный ход и результат одной задачи.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Download, X, AlertTriangle, Check, CheckCircle2, ChevronDown, ExternalLink } from 'lucide-react'
import { useEditor } from '../store/editor'
import { checkExportCodec, startExport, type ExportJob, type ExportPhase, type ExportProgress, type ExportWritable } from '../lib/exporter'
import { CODECS, EXPORT_PRESETS, bitrateOf, canSupersample, codecTitle, estimateBytes, loadExportSettings, presetOf, saveExportSettings, sizeOf, type ExportCodec, type ExportSettings, type ExportSize } from '../lib/exportPresets'
import { hasSound, projectDuration } from '../lib/project'
import { Disclosure, Select, Button, cx } from './ui/controls'
import { TbDeviceMobile, TbLeaf, TbVideoFilled, TbWorld } from './ui/icons'

/** По порядку EXPORT_PRESETS: студия, соцсети, веб, веб низкое — рисунки выбрал пользователь */
const ICONS = [TbVideoFilled, TbDeviceMobile, TbWorld, TbLeaf]
const PHASES: { id: ExportPhase; title: string }[] = [
  { id: 'prepare', title: 'Подготовка' }, { id: 'audio', title: 'Звук' }, { id: 'frames', title: 'Кадры' }, { id: 'finish', title: 'Запись файла' },
]
const SIZES: { id: ExportSize; title: string }[] = [
  { id: 'preset', title: 'По пресету' }, { id: 'project', title: 'Как в проекте' }, { id: '4k', title: '4K' },
  { id: '2k', title: '2K' }, { id: '1080', title: '1080' }, { id: '720', title: '720' },
]
const field = 'h-8 w-full min-w-0 border border-line bg-raised px-2 text-[12px] text-fg outline-none focus:border-accent'
const number = (v: number) => v.toLocaleString('ru-RU', { maximumFractionDigits: 1 })
const megabytes = (bytes: number) => `${number(bytes / 1e6)} МБ`
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${Math.floor(seconds % 60).toString().padStart(2, '0')}`

function download(url: string, name: string) {
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
}
function Setting({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid grid-cols-[100px_minmax(0,1fr)] items-center gap-3"><span className="text-[12px] text-muted">{label}</span>{children}</label>
}

export function ExportDialog() {
  const open = useEditor((s) => s.exportOpen)
  const ex = useEditor((s) => s.exportState)
  const project = useEditor((s) => s.project)
  const clips = useEditor((s) => s.clips)
  const runtime = useEditor((s) => s.runtime)
  const subjects = useEditor((s) => s.subjects)
  const assets = useEditor((s) => s.assets)
  const range = useEditor((s) => s.range)
  const projectName = useEditor((s) => s.projectName)
  const [settings, setSettings] = useState(loadExportSettings)
  const [expanded, setExpanded] = useState(false)
  const [picking, setPicking] = useState(false)
  const [support, setSupport] = useState<Partial<Record<ExportCodec, boolean>>>({})
  const job = useRef<ExportJob | null>(null)
  const mini = useRef<HTMLCanvasElement>(null)
  const running = ex.status === 'running'
  const size = sizeOf(project, settings.size, settings.preset)
  const codec = settings.alpha ? 'vp9' : settings.codec
  const bitrate = settings.bitrate === null ? bitrateOf(settings.preset, size, project.fps) : settings.bitrate * 1e6
  const sound = clips.some((c) => hasSound(c, assets))
  const audioBitrate = (settings.audioBitrate ?? presetOf(settings.preset).audio) * 1000
  const fullDuration = Math.round(projectDuration(clips) * project.fps) / project.fps
  const selectedRange = settings.marked && range ? { a: Math.max(0, range.a), b: Math.min(fullDuration, range.b) } : null
  const duration = selectedRange ? Math.max(0, Math.round((selectedRange.b - selectedRange.a) * project.fps) / project.fps) : fullDuration
  const estimate = estimateBytes(bitrate, duration, sound && settings.audio ? audioBitrate : 0)
  const extension = settings.alpha ? 'webm' : 'mp4'
  const fileName = `${(settings.name.trim() || projectName || 'studiox').replace(/\.(mp4|webm)$/i, '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')}.${extension}`
  const patch = (value: Partial<ExportSettings>) => setSettings((s) => ({ ...s, ...value }))
  const setEx = (value: Partial<typeof ex>) => useEditor.setState((s) => ({ exportState: { ...s.exportState, ...value } }))

  useEffect(() => { saveExportSettings(settings) }, [settings])
  useEffect(() => {
    if (!open) return
    let current = true
    setSupport({})
    void Promise.all(CODECS.map(async (c) => [c.id, await checkExportCodec(c.id, size, project.fps, bitrate).catch(() => false)] as const))
      .then((entries) => { if (current) setSupport(Object.fromEntries(entries)) })
    return () => { current = false }
  }, [open, size.width, size.height, project.fps, bitrate])
  useEffect(() => {
    if (!running) return
    const guard = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', guard)
    return () => window.removeEventListener('beforeunload', guard)
  }, [running])
  useEffect(() => {
    if (!open) return
    const key = (e: KeyboardEvent) => {
      if (e.code === 'Escape') { e.stopPropagation(); if (!running && !picking) useEditor.getState().setExportOpen(false) }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [open, running, picking])

  if (!open) return null
  const pending = subjects.filter((x) => {
    const rt = runtime[x.id]
    return rt && (rt.phase === 'tracking' || rt.phase === 'refining' || rt.phase === 'queued' || rt.dirtyFwd !== null || rt.dirtyBwd !== null)
  })
  const lost = new Set(clips.flatMap((c) => ('assetId' in c && assets[c.assetId]?.kind === 'missing' ? [c.assetId] : []))).size
  const close = () => { if (!running && !picking) useEditor.getState().setExportOpen(false) }
  const run = async () => {
    if (job.current || picking || support[codec] !== true || duration <= 0) return
    let writable: ExportWritable | undefined
    let handle: FileSystemFileHandle | null = null
    if (window.showSaveFilePicker) {
      setPicking(true)
      try {
        handle = await window.showSaveFilePicker({ id: 'studiox-export', suggestedName: fileName, startIn: 'videos',
          types: [{ description: settings.alpha ? 'WebM с прозрачностью' : 'Видео MP4', accept: { [settings.alpha ? 'video/webm' : 'video/mp4']: [`.${extension}`] } }] })
        writable = await handle.createWritable()
      } catch (err) {
        if (!(err instanceof DOMException && err.name === 'AbortError')) setEx({ status: 'error', error: 'Не удалось открыть файл для записи. Выбери другую папку и попробуй ещё раз' })
        return
      } finally { setPicking(false) }
    }
    const s = useEditor.getState()
    if (ex.url) URL.revokeObjectURL(ex.url)
    setEx({ status: 'running', progress: 0, detail: null, result: null, error: null, url: null, fileName: null })
    let lastUpdate = 0, lastPhase: ExportPhase | null = null
    const report = (detail: ExportProgress) => {
      const now = performance.now()
      if (now - lastUpdate < 100 && lastPhase === detail.phase && detail.frame < detail.frames) return
      lastUpdate = now
      lastPhase = detail.phase
      setEx({ detail, progress: detail.frame / detail.frames * 0.98 })
    }
    const j = startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects,
      format: settings.alpha ? 'webm-alpha' : 'mp4', codec, bitrate, size, audio: settings.audio, audioBitrate,
      range: selectedRange ?? undefined, supersample: settings.supersample && canSupersample(size), writable,
      fileName: handle?.name ?? fileName, onProgress: report,
      onThumbnail: (bitmap) => {
        const canvas = mini.current
        if (canvas) { canvas.width = bitmap.width; canvas.height = bitmap.height; canvas.getContext('2d')?.drawImage(bitmap, 0, 0) }
        bitmap.close()
      },
    })
    job.current = j
    try {
      const { blob, ...result } = await j.promise
      const file = blob ?? await handle!.getFile()
      const url = URL.createObjectURL(file)
      setEx({ status: 'done', progress: 1, url, fileName: result.fileName, result, inMemory: !!blob })
      if (blob) download(url, result.fileName)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      const cancelled = message.includes('отмен')
      setEx({ status: cancelled ? 'idle' : 'error', detail: null, progress: 0, error: cancelled ? null : message })
    } finally { job.current = null }
  }
  const detail = ex.detail
  const phaseIndex = PHASES.findIndex((p) => p.id === detail?.phase)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center scrim p-4" onMouseDown={close}>
      <div role="dialog" aria-modal="true" aria-label="Рендер" data-export-dialog data-hotkeys="off"
        className="modal flex max-h-[calc(100dvh-32px)] w-full max-w-[600px] flex-col overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex shrink-0 items-center border-b border-line px-6 py-4">
          <h2 className="text-[15px] font-semibold">Рендер{running ? `: ${settings.alpha ? 'С прозрачностью' : presetOf(settings.preset).title}` : ''}</h2>
          <button type="button" aria-label="Закрыть рендер" onClick={close} disabled={running || picking} className="-my-1 -mr-1 ml-auto p-1 text-muted enabled:hover:bg-hover enabled:hover:text-fg disabled:opacity-30"><X size={18} /></button>
        </div>
        <div className="overflow-y-auto px-6 py-5">
          {running ? <div data-export-progress className="space-y-5" aria-live="polite">
            <div className="flex items-end justify-between"><span className="text-[13px] text-muted">{PHASES[phaseIndex]?.title ?? 'Подготовка'}…</span><span className="text-[24px] leading-none font-semibold tabular-nums text-pending">{Math.floor(ex.progress * 100)}<span className="ml-0.5 text-[13px] text-muted">%</span></span></div>
            <div className="flex flex-wrap gap-x-4 gap-y-2 text-[11px]">{PHASES.map((p, i) => <span key={p.id} data-export-phase={p.id} className={cx('flex items-center gap-1', i === phaseIndex ? 'text-pending' : i < phaseIndex ? 'text-ok' : 'text-dim')}>{i < phaseIndex ? <Check size={12} /> : <span className={cx('h-1.5 w-1.5 rounded-full', i === phaseIndex ? 'animate-pulse bg-pending' : 'bg-line-strong')} />}{p.title}</span>)}</div>
            <div role="progressbar" aria-label="Ход рендера" aria-valuemin={0} aria-valuemax={100} aria-valuenow={detail?.phase === 'audio' ? undefined : Math.floor(ex.progress * 100)} className="h-1.5 w-full overflow-hidden rounded-[3px] bg-line">
              <div data-export-progress-fill className={cx('h-full bg-pending transition-[width] duration-150', detail?.phase === 'audio' && 'animate-pulse')} style={{ width: detail?.phase === 'audio' ? '35%' : `${ex.progress * 100}%` }} />
            </div>
            <div className="grid grid-cols-[1fr_136px] items-start gap-4">
              <div className="space-y-2 text-[12px] tabular-nums">
                <p data-export-frame className="font-medium">Кадр {detail?.frame ?? 0} из {detail?.frames ?? Math.round(duration * project.fps)}</p>
                <p className="text-muted">Скорость {number(detail?.fps ?? 0)} к/с · {number((detail?.fps ?? 0) / project.fps)}×</p>
                <p className="text-muted">Прошло {clock(detail?.elapsed ?? 0)}</p>
                <p className="text-muted">Осталось {detail?.eta == null ? 'считаю…' : `≈ ${clock(detail.eta)}`}</p>
                <p data-export-bytes className="text-muted">Файл {megabytes(detail?.bytes ?? 0)}</p>
              </div>
              <div className="flex h-[100px] items-center justify-center overflow-hidden bg-black ring-1 ring-line"><canvas ref={mini} data-export-thumbnail className="max-h-full max-w-full object-contain" /></div>
            </div>
          </div> : ex.status === 'done' && ex.result ? <div data-export-result className="space-y-4">
            <div className="flex items-center gap-3"><span data-export-success className="rounded-[3px] bg-ok/10 p-2 text-ok"><CheckCircle2 size={20} /></span><div className="min-w-0"><p className="text-[14px] font-semibold text-ok">Готово</p><p className="truncate text-[12px] text-muted" title={ex.fileName ?? ''}>{ex.fileName}</p></div></div>
            <p className="text-[12px] leading-6 text-muted">{megabytes(ex.result.bytes)} · {ex.result.width}×{ex.result.height} · {codecTitle(ex.result.codec)} · {number(ex.result.bitrate / 1e6)} Мбит/с<br />Заняло {clock(ex.result.elapsed)}{ex.inMemory ? ' · Файл скачан' : ' · Файл сохранён на диск'}</p>
            <div className="flex flex-wrap gap-4 text-[12px] font-medium">
              <a href={ex.url ?? undefined} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-accent"><ExternalLink size={14} />Открыть</a>
              {ex.inMemory && <button type="button" className="flex items-center gap-1.5 text-accent" onClick={() => download(ex.url!, ex.fileName!)}><Download size={14} />Скачать ещё раз</button>}
            </div>
          </div> : <>
            <div className="grid grid-cols-2 gap-2.5">{EXPORT_PRESETS.map((p, i) => {
              const Icon = ICONS[i]
              const selected = !settings.alpha && settings.preset === p.id
              return <button key={p.id} type="button" data-export-preset={p.id} aria-pressed={selected}
                onClick={() => setSettings((s) => ({ ...s, preset: p.id, alpha: false, size: 'preset', codec: 'avc', bitrate: null, audioBitrate: null }))}
                className={cx('relative flex min-h-[96px] flex-col items-start gap-2 rounded-[6px] border p-3.5 text-left transition-colors', selected ? 'border-accent/60 bg-accent-soft' : 'border-line bg-raised hover:border-line-strong')}>
                <Icon size={18} className={selected ? 'text-accent' : 'text-muted'} />
                {selected && <Check size={14} className="absolute top-3.5 right-3.5 text-accent" />}
                <span><span className="block text-[12.5px] font-semibold">{p.title}</span><span className="mt-0.5 block text-[11px] leading-snug text-muted">{p.desc}</span></span>
              </button>
            })}</div>
            <button type="button" data-export-alpha aria-pressed={settings.alpha} onClick={() => patch({ alpha: !settings.alpha })}
              className={cx('mt-3 flex w-full items-start gap-2 text-left text-[11px]', settings.alpha ? 'text-accent' : 'text-muted hover:text-fg')}>
              <span className={cx('mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border', settings.alpha ? 'border-accent bg-accent-soft' : 'border-line-strong')}>{settings.alpha && <Check size={11} />}</span>
              <span>С прозрачностью <span className="text-muted">· WebM, VP9 · программное кодирование, медленно</span></span>
            </button>
            <p data-export-summary className="mt-5 text-[12px] leading-5 tabular-nums text-fg">{size.width}×{size.height} · {project.fps} к/с · {codecTitle(codec)} · {number(bitrate / 1e6)} Мбит/с · <span className="text-muted">≈ {megabytes(estimate)}</span></p>
            <p className="mt-0.5 text-[11px] text-muted">{number(duration)} с{selectedRange ? ' · отмеченный отрезок' : ' · весь ролик'}</p>
            <div className="mt-4 border-t border-line pt-3">
              <Disclosure title="Настройки" open={expanded} onOpenChange={setExpanded} header={(toggle, open) => <button type="button" data-export-settings aria-expanded={open} onClick={toggle} className="prop-row h-7 w-full text-left text-[12px] text-muted hover:text-fg"><ChevronDown data-disclosure-arrow="" size={12} className={cx('mx-[1.5px] shrink-0 transition-transform', !open && '-rotate-90')} /><span className="prop-label">Настройки</span></button>}>
              <div className="space-y-3 py-3">
                <Setting label="Размер"><Select aria-label="Размер рендера" data-export-size className="w-full" value={settings.size} onChange={(e) => patch({ size: e.target.value as ExportSize })}>{SIZES.map((s) => { const z = sizeOf(project, s.id, settings.preset); return <option key={s.id} value={s.id}>{s.title} · {z.width}×{z.height}</option> })}</Select></Setting>
                {!settings.alpha && <Setting label="Кодек"><Select aria-label="Кодек" data-export-codec className="w-full" value={codec} onChange={(e) => patch({ codec: e.target.value as ExportCodec })}>{CODECS.map((c) => <option key={c.id} value={c.id} disabled={support[c.id] !== true}>{c.title}{support[c.id] === false ? ' — недоступен для этого размера и частоты' : support[c.id] == null ? ' — проверяю…' : ''}</option>)}</Select></Setting>}
                <p className="pl-[112px] text-[11px] leading-snug text-dim">{CODECS.find((c) => c.id === codec)?.desc}</p>
                <Setting label="Мбит/с"><div className="flex items-center gap-3"><input aria-label="Битрейт" data-export-bitrate className={cx(field, 'max-w-[120px]')} type="number" min={0.1} max={240} step={0.1} value={Number((bitrate / 1e6).toFixed(3))} onChange={(e) => { if (e.target.value) patch({ bitrate: Math.min(240, Math.max(0.1, Number(e.target.value))) }) }} /><span className="text-[11px] whitespace-nowrap text-dim">≈ {megabytes(estimate)}</span></div></Setting>
                {sound && <Setting label="Звук"><div className="flex min-w-0 items-center gap-3"><input aria-label="Звук в файле" type="checkbox" checked={settings.audio} onChange={(e) => patch({ audio: e.target.checked })} className="accent-accent" /><Select aria-label="Битрейт звука" className="flex-1" disabled={!settings.audio} value={audioBitrate / 1000} onChange={(e) => patch({ audioBitrate: Number(e.target.value) })}>{[128, 192, 256, 320].map((n) => <option key={n} value={n}>{n} кбит/с · {settings.alpha ? 'Opus' : 'AAC'}</option>)}</Select></div></Setting>}
                {range && <Setting label="Отрезок"><Select aria-label="Отрезок" className="w-full" value={settings.marked ? 'marked' : 'all'} onChange={(e) => patch({ marked: e.target.value === 'marked' })}><option value="all">Весь ролик</option><option value="marked">Отмеченный · {clock(range.a)} — {clock(range.b)}</option></Select></Setting>}
                <label className={cx('flex items-start gap-2.5 py-1', !canSupersample(size) && 'opacity-50')}><input data-export-supersample type="checkbox" className="mt-0.5 accent-accent" checked={settings.supersample && canSupersample(size)} disabled={!canSupersample(size)} onChange={(e) => patch({ supersample: e.target.checked })} /><span><span className="block text-[12px]">Улучшенный рендер</span><span className="mt-0.5 block text-[11px] leading-snug text-dim">{canSupersample(size) ? 'Чище края и мелкие детали. Кадр считается вдвое крупнее — в разы дольше' : 'Доступен до 2560×1440 в любом формате. Более крупный кадр уже достаточно чёткий'}</span></span></label>
                <Setting label="Имя файла"><input aria-label="Имя файла" className={field} value={settings.name} placeholder={projectName} maxLength={180} onChange={(e) => patch({ name: e.target.value })} /></Setting>
              </div></Disclosure>
            </div>
            {support[codec] === false && <p className="mt-3 text-[12px] text-warn">{codecTitle(codec)} недоступен для {size.width}×{size.height} при {project.fps} к/с. Выбери другой кодек или меньше размер в настройках</p>}
            {pending.length > 0 && <p className="mt-3 flex items-start gap-2 bg-warn/10 p-2.5 text-[12px] text-warn"><AlertTriangle size={14} className="mt-0.5 shrink-0" />Вырез досчитан не везде ({pending.map((x) => x.name).join(', ')}). Где маски нет, вырезанный слой будет пустым</p>}
            {lost > 0 && <p className="mt-3 flex items-start gap-2 bg-warn/10 p-2.5 text-[12px] text-warn"><AlertTriangle size={14} className="mt-0.5 shrink-0" />Не найдено файлов: {lost}. Вместо них в ролик попадёт заглушка</p>}
            {ex.status === 'error' && <p role="alert" data-export-error className="mt-3 rounded-[3px] bg-danger/10 p-3 text-[12px] leading-relaxed text-danger">{ex.error}</p>}
          </>}
        </div>
        <div className="flex shrink-0 justify-end gap-2 border-t border-line px-6 py-4">
          {running ? <Button variant="danger" onClick={() => job.current?.cancel()}>Отменить</Button> : <>
            <Button variant="ghost" onClick={close}>Закрыть</Button>
            {ex.status === 'done' ? <Button variant="primary" onClick={() => setEx({ status: 'idle' })}>Ещё рендер</Button> : <Button variant="primary" disabled={picking || support[codec] !== true || duration <= 0} onClick={() => void run()}><Download size={14} />{picking ? 'Выбор файла…' : 'Начать рендер'}</Button>}
          </>}
        </div>
      </div>
    </div>
  )
}
