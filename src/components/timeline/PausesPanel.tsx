import { useEffect } from 'react'
import { Play, Scissors, Square, X } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { applyPauses, closePauses, listenPauses, pauseTotal, restartPauses, seconds, setAllTracks, setPauseOptions, setRoughTab, stopPauses, usePauseEditor } from '../../lib/pauseEditor'
import { plural } from '../../lib/plural'
import { RoughText } from './RoughText'
import { PAUSE_DEFAULTS } from '../../lib/autoEdit'
import { playback } from '../../lib/playback'
import { refreshModels } from '../../lib/modelStore'
import { Button, ProgressBar, Segmented, Slider, Toggle } from '../ui/controls'
import { ModelInstall } from '../ui/ModelInstall'
import { isTextField } from '../../lib/focus'

const isTyping = isTextField

/** 1 пауза, 3 паузы, 14 пауз */
const pauses = (n: number) => {
  const d = n % 10
  const h = n % 100
  return `${n} ${d === 1 && h !== 11 ? 'пауза' : d >= 2 && d <= 4 && (h < 12 || h > 14) ? 'паузы' : 'пауз'}`
}

const sec = (v: number) => seconds(v).replace(/,0 с$/, ' с')
const sec2 = (v: number) => `${v.toFixed(2).replace('.', ',')} с`

/**
 * Окно «Черновой монтаж»: небольшое, над холстом, таймлайн открыт — разметка пауз лежит прямо на волне слоя.
 * Настройки меняют разметку сразу, «Прослушать» — без изменения проекта, «Применить» — один шаг отмены.
 */
export function PausesPanel() {
  const clipId = usePauseEditor((s) => s.clipId)
  const phase = usePauseEditor((s) => s.phase)
  const progress = usePauseEditor((s) => s.progress)
  const error = usePauseEditor((s) => s.error)
  const missing = usePauseEditor((s) => s.missing)
  const opts = usePauseEditor((s) => s.opts)
  const allTracks = usePauseEditor((s) => s.allTracks)
  const totalCount = usePauseEditor((s) => pauseTotal(s).count)
  const totalWords = usePauseEditor((s) => pauseTotal(s).words)
  const totalSeconds = usePauseEditor((s) => pauseTotal(s).seconds)
  const total = { count: totalCount, words: totalWords, seconds: totalSeconds }
  const count = usePauseEditor((s) => s.cuts.length)
  const tab = usePauseEditor((s) => s.tab)
  const hasWords = usePauseEditor((s) => !!s.words?.length)
  const name = useEditor((s) => s.clips.find((c) => c.id === clipId)?.name ?? '')
  const playing = useEditor((s) => s.playing)
  const listening = playing && playback.auditioning

  useEffect(() => {
    if (!clipId) return
    void refreshModels()
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Escape' || isTyping(e.target) || document.querySelector('[data-subtitles]')) return
      // Esc в тексте с выделением — снять выделение, окно остаётся
      if (e.target instanceof Element && e.target.closest('[data-rough-text]') && document.querySelector('[data-rough-text] [data-sel]')) return
      e.stopPropagation()
      closePauses()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [clipId])

  if (!clipId) return null
  const running = phase === 'running'
  const p = progress
  const frac = p && p.stage === 'detect' && p.total ? p.done / p.total : 0
  const ready = phase === 'idle' && !missing && (count > 0 || total.words > 0)
  const something = total.count + total.words > 0
  return (
    <div data-pauses-panel="" data-tab={tab} className={`fixed top-[64px] right-[356px] z-40 overflow-hidden rounded-xl bg-panel shadow-[0_18px_50px_-12px_var(--color-shade)] ring-1 ring-line ${tab === 'text' ? 'w-[460px]' : 'w-[300px]'}`}>
      <div className="flex h-10 items-center gap-2 border-b border-line px-3">
        <Scissors size={13} className="shrink-0 text-accent" />
        <span className="shrink-0 text-[12.5px] font-semibold">Черновой монтаж</span>
        <span className="min-w-0 truncate text-[11px] text-dim">{name}</span>
        <button type="button" data-pauses-close="" onClick={closePauses} className="ml-auto shrink-0 text-muted hover:text-fg" title="Закрыть (Esc): разметка пропадёт, проект не изменится">
          <X size={15} />
        </button>
      </div>
      <div className="border-b border-line px-3 py-2" data-rough-tabs="">
        <Segmented size="sm" value={tab} onChange={setRoughTab} options={[
          { value: 'text', label: 'Текст', title: 'Расшифровка речи: вычеркнуть слова, убрать «э», «мм» и дубли' },
          { value: 'pauses', label: 'Паузы', title: 'Паузы на волне слоя: длина, запас, режим' },
        ]} />
      </div>
      {tab === 'text' ? <div className="p-3"><RoughText /></div> : (
      <div className="space-y-3 p-3">
        {missing && <ModelInstall packs={[missing]} />}
        {running && (
          <div data-pause-progress={p?.stage ?? 'start'} className="space-y-1.5">
            <div className="flex items-center gap-2 text-[11.5px]">
              <span className="font-medium">{!p || p.stage === 'audio' ? 'Читаю звук…' : p.stage === 'load' ? 'Загружаю детектор речи…' : 'Ищу паузы…'}</span>
              <span className="ml-auto tabular-nums text-dim">{frac ? `${Math.round(frac * 100)}%` : ''}</span>
              <button type="button" data-pause-stop="" onClick={stopPauses} className="rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-muted ring-1 ring-line hover:bg-hover hover:text-fg">
                Стоп
              </button>
            </div>
            <ProgressBar value={frac} indeterminate={!frac} />
          </div>
        )}
        {error && <p data-pause-error="" className="rounded-lg bg-raised/60 px-2.5 py-2 text-[11.5px] leading-snug text-warn ring-1 ring-line">{error}</p>}
        <div data-pause-min=""><Slider label="Пауза длиннее" value={opts.min} min={0.2} max={3} step={0.05} defaultValue={PAUSE_DEFAULTS.min} format={sec2} onChange={(min) => setPauseOptions({ min })} /></div>
        <div data-pause-keep=""><Slider label="Оставлять от паузы" value={opts.keep} min={0} max={0.5} step={0.01} defaultValue={PAUSE_DEFAULTS.keep} format={sec2} onChange={(keep) => setPauseOptions({ keep })} /></div>
        <div data-pause-pad=""><Slider label="Запас вокруг речи" value={opts.pad} min={0} max={0.3} step={0.01} defaultValue={PAUSE_DEFAULTS.pad} format={sec2} onChange={(pad) => setPauseOptions({ pad })} /></div>
        <div data-pause-mode="">
          <Segmented size="sm" value={opts.mode} onChange={(mode) => setPauseOptions({ mode })} options={[
            { value: 'speech', label: 'Речь', title: 'Паузы в речи: детектор речи и громкость. Дыхание и шум без голоса — тоже пауза' },
            { value: 'loud', label: 'По громкости', title: 'Только тишина по громкости, без нейросети: для материала без голоса' },
          ]} />
        </div>
        <div data-pause-all=""><Toggle row label="Все дорожки" checked={allTracks} onChange={setAllTracks} /></div>
      </div>
      )}
      <div className="space-y-2.5 border-t border-line p-3">
        {tab === 'text' && <div data-pause-all=""><Toggle row label="Все дорожки" checked={allTracks} onChange={setAllTracks} /></div>}
        <p data-pause-total={`${total.count}|${total.seconds.toFixed(3)}`} data-rough-words={total.words} className="text-[12px] tabular-nums">
          {running ? <span className="text-dim">Разметка появится на волне слоя</span>
            : phase === 'stopped' ? <span className="text-dim">Анализ остановлен</span>
            : phase === 'idle' && !something && !missing ? <span className="text-dim">{tab === 'text' && hasWords ? 'Выдели слова и нажми Delete — они вырежутся' : `Пауз длиннее ${sec2(opts.min)} нет`}</span>
            : <>{[total.count ? pauses(total.count) : '', total.words ? `${total.words} ${plural(total.words, 'слово', 'слова', 'слов')}` : ''].filter(Boolean).join(' · ')} · <span className="text-muted">ролик станет короче на {sec(total.seconds)}</span></>}
        </p>
        <div className="flex gap-1.5">
          {phase !== 'idle' && !running ? (
            <Button className="flex-1 !py-1.5 !text-[11.5px]" onClick={restartPauses}>Ещё раз</Button>
          ) : (
            <Button className="flex-1 !py-1.5 !text-[11.5px]" disabled={!ready || !something} onClick={listenPauses} title="Проиграть без размеченного: проект не меняется. Пробел — стоп">
              {listening ? <Square size={12} /> : <Play size={12} />} <span data-pause-listen="">{listening ? 'Стоп' : 'Прослушать'}</span>
            </Button>
          )}
          <Button variant="primary" className="flex-1 !py-1.5 !text-[11.5px]" disabled={!ready || !something} onClick={applyPauses}>
            <span data-pause-apply="">Применить</span>
          </Button>
        </div>
      </div>
    </div>
  )
}
