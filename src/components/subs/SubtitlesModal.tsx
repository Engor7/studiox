import { useEffect, useMemo, useRef, useState } from 'react'
import { Captions, Pause, Play, X } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { refreshModels, useModelFiles } from '../../lib/modelStore'
import { applySubtitles, cancelRun, closeSubtitles, packsFor, runRecognition, seekSub, setDoc, togglePlay, useSubEditor } from '../../lib/subtitleEditor'
import { effectiveZone, safeRects } from '../../lib/overlays'
import { slots, withDisplay } from '../../lib/subtitles'
import type { SpeechLang } from '../../lib/speech'
import { Button, ProgressBar, Segmented } from '../ui/controls'
import { ModelInstall } from '../ui/ModelInstall'
import { SubText } from './SubText'
import { SubtitleSettings } from './SubtitleSettings'
import { SubtitleFiles } from './SubtitleFiles'
import { SubPreviewText } from './SubPreviewText'

const LANGS: { value: SpeechLang; label: string; title: string }[] = [
  { value: 'auto', label: 'Авто', title: 'Язык определится сам: русский или английский' },
  { value: 'ru', label: 'Русский', title: 'GigaAM v3' },
  { value: 'en', label: 'English', title: 'Parakeet TDT v3' },
]

const isTyping = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))

export const clock = (t: number) => {
  const m = Math.floor(t / 60)
  const s = t - m * 60
  return `${m}:${s.toFixed(1).padStart(4, '0')}`
}

/** Окно «Субтитры»: распознать речь, проверить и поправить текст, положить фразы на таймлайн. */
export function SubtitlesModal() {
  const [tab, setTab] = useState<'text' | 'view'>('text')
  const open = useSubEditor((s) => s.open)
  const folderId = useSubEditor((s) => s.folderId)
  const sources = useSubEditor((s) => s.sources)
  const doc = useSubEditor((s) => s.doc)
  const phase = useSubEditor((s) => s.phase)
  const clips = useEditor((s) => s.clips)
  const name = useMemo(() => (folderId ? clips.find((c) => c.id === folderId)?.name : clips.find((c) => c.id === sources[0])?.name) ?? '', [clips, folderId, sources])

  useEffect(() => {
    if (open) setTab('text')
    if (open) void refreshModels()
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[data-color-popover], [data-sub-style-library]')) return
      if ((e.metaKey || e.ctrlKey) && e.code === 'KeyF') {
        e.preventDefault()
        e.stopPropagation()
        useSubEditor.setState({ findOpen: true })
        requestAnimationFrame(() => document.querySelector<HTMLInputElement>('[data-sub-find]')?.focus())
        return
      }
      if (e.code === 'Escape') {
        e.stopPropagation()
        if (isTyping(e.target)) (e.target as HTMLElement).blur()
        else if (useSubEditor.getState().findOpen) useSubEditor.setState({ findOpen: false })
        else closeSubtitles()
        return
      }
      if (isTyping(e.target)) return
      if (e.metaKey || e.ctrlKey) {
        // Отмена и прочие команды редактора внутри окна не работают: правки в окне — черновик
        if (e.code === 'KeyZ') e.preventDefault()
        e.stopPropagation()
        return
      }
      e.stopPropagation()
      if (e.code === 'Space') {
        e.preventDefault()
        togglePlay()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open])

  if (!open) return null
  const words = doc?.words.length ?? 0
  return (
    <div data-subtitles className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="flex h-full max-h-[980px] w-full max-w-[1680px] flex-col overflow-hidden rounded-2xl bg-bg shadow-2xl ring-1 ring-line">
        <div className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-panel px-4">
          <Captions size={15} className="text-accent" />
          <span className="text-[14px] font-semibold">Субтитры</span>
          <span className="truncate text-[12px] text-muted">{name}</span>
          <button type="button" onClick={closeSubtitles} className="ml-auto text-muted hover:text-fg" title="Закрыть (Esc)">
            <X size={18} />
          </button>
        </div>
        <div className="flex min-h-0 flex-1">
          <main className="flex min-w-0 flex-1 flex-col gap-3 p-4">
            <SubPreview />
            <SubScrubber />
          </main>
          <aside className="flex w-[400px] shrink-0 flex-col border-l border-line bg-panel">
            {doc && <div role="tablist" aria-label="Настройки субтитров" className="shrink-0 border-b border-line p-3"><Segmented value={tab} onChange={setTab} options={[{ value: 'text', label: 'Текст' }, { value: 'view', label: 'Вид' }]} /></div>}
            {tab === 'text' || !doc ? <><RecognizePanel /><SubText /><SubtitleFiles /></> : <div data-sub-view className="min-h-0 flex-1 overflow-y-auto p-4"><SubtitleSettings doc={doc} onChange={patch => setDoc(withDisplay(doc, patch))} /></div>}
          </aside>
        </div>
        <div className="flex shrink-0 items-center gap-2 border-t border-line bg-panel px-4 py-3">
          <p className="mr-auto text-[11.5px] text-dim">
            {phase === 'running'
              ? 'Можно закрыть окно — распознавание остановится.'
              : words
                ? 'Клик по слову — послушать. Enter делит фразу, Backspace в начале склеивает с прошлой, ⌘F — найти и заменить.'
                : 'Выбери язык и нажми «Распознать».'}
          </p>
          <Button variant="ghost" onClick={closeSubtitles}>
            Отмена
          </Button>
          <Button variant="primary" disabled={!words || phase === 'running'} onClick={applySubtitles}>
            <span data-sub-done>Готово</span>
          </Button>
        </div>
      </div>
    </div>
  )
}

function RecognizePanel() {
  const doc = useSubEditor((s) => s.doc)
  const lang = useSubEditor((s) => s.lang)
  const phase = useSubEditor((s) => s.phase)
  const progress = useSubEditor((s) => s.progress)
  const stageAt = useSubEditor((s) => s.stageAt)
  const edited = useSubEditor((s) => s.edited)
  const error = useSubEditor((s) => s.error)
  const files = useModelFiles()
  const packs = packsFor(lang)
  const missing = packs.some((p) => files[p] && files[p]!.state !== 'ok')
  const [confirm, setConfirm] = useState(false)
  const running = phase === 'running'
  // Оставшееся время пересчитывается и между сообщениями воркера
  const [, tick] = useState(0)
  useEffect(() => {
    if (!running) return
    const id = setInterval(() => tick((n) => n + 1), 500)
    return () => clearInterval(id)
  }, [running])
  const start = () => {
    setConfirm(false)
    void runRecognition(lang)
  }
  const p = progress
  const label = !p
    ? 'Подготовка…'
    : p.stage === 'audio'
      ? 'Чтение звука'
      : p.stage === 'load'
        ? `Загрузка модели · ${Math.round(p.done / 1e6)} / ${Math.round(p.total / 1e6)} МБ`
        : p.stage === 'detect'
          ? 'Определение языка'
          : `Распознавание · ${p.lang === 'en' ? 'английский' : 'русский'}`
  const frac = p && p.total ? p.done / p.total : 0
  const elapsed = (performance.now() - stageAt) / 1000
  const left = p?.stage === 'recognize' && frac > 0.05 ? Math.max(0, (elapsed / frac) * (1 - frac)) : null

  return (
    <div className="space-y-3 border-b border-line p-4">
      <Segmented size="sm" value={lang} onChange={(v) => !running && useSubEditor.setState({ lang: v })} options={LANGS} />
      <ModelInstall packs={packs} />
      {running ? (
        <div data-sub-progress={p?.stage ?? 'start'} className="space-y-2">
          <div className="flex items-center gap-2 text-[11.5px]">
            <span className="font-medium">{label}</span>
            <span className="ml-auto tabular-nums text-dim">{left !== null ? `ещё ~${Math.ceil(left)} с` : p?.stage === 'recognize' ? `${Math.round(frac * 100)}%` : ''}</span>
          </div>
          <ProgressBar value={frac} indeterminate={!p || p.stage === 'audio' || p.stage === 'detect'} />
          <Button className="w-full !py-1.5 !text-[11.5px]" onClick={cancelRun}>
            Остановить
          </Button>
        </div>
      ) : confirm ? (
        <div data-sub-confirm className="space-y-2 rounded-xl bg-raised/60 p-3 ring-1 ring-line">
          <p className="text-[11.5px] leading-snug">Текст правили. Распознать заново — правки пропадут.</p>
          <div className="flex gap-1.5">
            <Button variant="primary" className="flex-1 !py-1.5 !text-[11.5px]" onClick={start}>
              Распознать
            </Button>
            <Button className="flex-1 !py-1.5 !text-[11.5px]" onClick={() => setConfirm(false)}>
              Оставить
            </Button>
          </div>
        </div>
      ) : (
        <Button variant={doc ? 'secondary' : 'primary'} className="w-full" disabled={missing} onClick={() => (doc && edited ? setConfirm(true) : start())}>
          <Captions size={14} /> <span data-sub-run>{doc ? 'Распознать заново' : 'Распознать'}</span>
        </Button>
      )}
      {error && <p data-sub-error className="rounded-lg bg-raised/60 px-3 py-2 text-[11.5px] leading-snug text-warn ring-1 ring-line">{error}</p>}
    </div>
  )
}

/** Кадр под плейхедом окна и фраза поверх, видом по умолчанию. Звук — из того же файла. */
function SubPreview() {
  const sources = useSubEditor((s) => s.sources)
  const origin = useSubEditor((s) => s.origin)
  const time = useSubEditor((s) => s.time)
  const seek = useSubEditor((s) => s.seek)
  const playing = useSubEditor((s) => s.playing && !s.preview)
  const preview = useSubEditor(s => s.preview)
  const clips = useEditor((s) => s.clips)
  const assets = useEditor((s) => s.assets)
  const project = useEditor((s) => s.project)
  const media = useRef<HTMLVideoElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const list = useMemo(() => clips.filter((c) => sources.includes(c.id)).sort((a, b) => a.start - b.start), [clips, sources])
  const at = (t: number) => list.find((c) => origin + t >= c.start - 1e-6 && origin + t < c.start + c.duration - 1e-6) ?? null
  const cur = at(preview?.time ?? time) ?? list[0] ?? null
  const asset = cur && (cur.kind === 'video' || cur.kind === 'audio') ? assets[cur.assetId] : undefined
  const url = asset && (asset.kind === 'video' || asset.kind === 'audio') ? asset.url : undefined
  const srcOf = (t: number) => (cur && (cur.kind === 'video' || cur.kind === 'audio') ? cur.srcIn + (origin + t - cur.start) : 0)

  // Переход: звук и кадр на time
  useEffect(() => {
    const v = media.current
    if (!v || !cur) return
    v.currentTime = Math.max(0, srcOf(useSubEditor.getState().preview?.time ?? useSubEditor.getState().time))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seek, url, preview])

  useEffect(() => {
    const v = media.current
    if (!v || !cur) return
    if (!playing) {
      v.pause()
      return
    }
    void v.play().catch(() => useSubEditor.setState({ playing: false }))
    let raf = 0
    const tick = () => {
      const s = useSubEditor.getState()
      const t = cur.start - origin + (v.currentTime - (cur.kind === 'video' || cur.kind === 'audio' ? cur.srcIn : 0))
      const end = cur.start + cur.duration - origin
      if (s.stopAt !== null && t >= s.stopAt) {
        useSubEditor.setState({ time: s.stopAt, playing: false, stopAt: null })
        return
      }
      if (t >= end - 1e-3) {
        // Следующий клип-источник или конец
        const next = list.find((c) => c.start - origin >= end - 1e-3)
        useSubEditor.setState(next ? { time: next.start - origin, seek: s.seek + 1 } : { time: Math.min(s.span, end), playing: false })
        return
      }
      useSubEditor.setState({ time: t })
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, url, cur?.id])

  const aspect = project.width / project.height
  return (
    <div ref={box} className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-xl bg-stage">
      <div data-sub-frame className="relative max-h-full max-w-full overflow-hidden bg-black" style={{ aspectRatio: `${aspect}`, height: aspect < 1.4 ? '100%' : undefined, width: aspect >= 1.4 ? '100%' : undefined, containerType: 'size' }}>
        {url && <video ref={media} src={url} className="hidden" playsInline preload="auto" />}
        {asset?.kind === 'audio' && <div className="absolute inset-0 flex items-center justify-center text-[12px] text-dim">Звук без картинки</div>}
        <SubPreviewText />
        <SubSafeZones />
      </div>
    </div>
  )
}

/** Шкала окна: фразы блоками, плейхед, клик и протяжка — переход. */
function SubScrubber() {
  const span = useSubEditor((s) => s.span)
  const time = useSubEditor((s) => s.time)
  const playing = useSubEditor((s) => s.playing)
  const doc = useSubEditor((s) => s.doc)
  const fps = useEditor((s) => s.project.fps) || 30
  const area = useRef<HTMLDivElement>(null)
  const list = doc ? slots(doc, 0, fps) : []
  const pos = (e: { clientX: number }) => {
    const r = area.current!.getBoundingClientRect()
    return ((e.clientX - r.left) / r.width) * span
  }
  const x = (t: number) => `${(Math.max(0, Math.min(span, t)) / Math.max(1e-6, span)) * 100}%`
  return (
    <div className="flex shrink-0 items-center gap-3">
      <button type="button" data-sub-play onClick={togglePlay} title="Пробел" className="flex h-8 w-8 items-center justify-center rounded-lg bg-raised text-fg ring-1 ring-line hover:bg-hover">
        {playing ? <Pause size={14} /> : <Play size={14} />}
      </button>
      <span className="shrink-0 whitespace-nowrap font-mono text-[11px] tabular-nums text-muted">
        {clock(time)} / {clock(span)}
      </span>
      <div
        ref={area}
        data-sub-scrub
        className="relative h-8 flex-1 cursor-pointer rounded-md bg-raised ring-1 ring-line"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          seekSub(pos(e))
        }}
        onPointerMove={(e) => e.buttons && seekSub(pos(e))}
      >
        {list.map((s) => (
          <div key={s.from} className="absolute inset-y-1.5 rounded-[3px] bg-accent/35 ring-1 ring-accent/50" style={{ left: x(s.start), width: `calc(${x(s.end)} - ${x(s.start)})` }} />
        ))}
        <div className="pointer-events-none absolute inset-y-0 w-px bg-fg" style={{ left: x(time) }} />
      </div>
    </div>
  )
}


/** Та же таблица зон, что на холсте; линии остаются только в интерфейсе. */
function SubSafeZones() {
  const p = useEditor(s => s.project), o = useEditor(s => s.overlay)
  if (!o.enabled || !o.safeOn) return null
  const rects = safeRects(p.width, p.height, effectiveZone(p, o.zone))
  return <svg data-sub-safe className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${p.width} ${p.height}`}>
    {rects.map((r, i) => <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} rx={2} fill="none" stroke="white" strokeOpacity={0.65} strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
  </svg>
}
