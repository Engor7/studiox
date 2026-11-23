import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { Scissors, Undo2 } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { recognizeAgain, restartPauses, seekWord, setRoughLang, stopText, strikeWords, struckSet, toggleCut, toggleFillers, toggleRetake, toggleRetakes, undoText, usePauseEditor } from '../../lib/pauseEditor'
import { paragraphStarts } from '../../lib/roughText'
import { packsFor } from '../../lib/subtitleEditor'
import type { SpeechLang } from '../../lib/speech'
import { Button, cx, ProgressBar, Segmented } from '../ui/controls'
import { ModelInstall } from '../ui/ModelInstall'

const LANGS: { value: SpeechLang; label: string; title: string }[] = [
  { value: 'auto', label: 'Авто', title: 'Язык определится сам: русский или английский' },
  { value: 'ru', label: 'Русский', title: 'GigaAM v3' },
  { value: 'en', label: 'English', title: 'Parakeet TDT v3' },
]

const sec = (v: number) => `${v.toFixed(1).replace('.', ',')} с`

/** Выделение слов: от anchor до focus включительно */
interface Sel { anchor: number; focus: number }
const lo = (s: Sel) => Math.min(s.anchor, s.focus)
const hi = (s: Sel) => Math.max(s.anchor, s.focus)

/**
 * Вкладка «Текст»: расшифровка абзацами, паузы значками, паразиты и дубли подсвечены. Выделение — по словам, как в
 * текстовом поле: протянуть, Shift — расширить, двойной клик — слово, ⌘A — всё; Delete — вычеркнуть или вернуть.
 * Клик по слову — плейхед на него.
 */
export function RoughText() {
  const clipId = usePauseEditor((s) => s.clipId)
  const words = usePauseEditor((s) => s.words)
  const marks = usePauseEditor((s) => s.marks)
  const cuts = usePauseEditor((s) => s.cuts)
  const at = usePauseEditor((s) => s.at)
  const phase = usePauseEditor((s) => s.textPhase)
  const progress = usePauseEditor((s) => s.textProgress)
  const error = usePauseEditor((s) => s.textError)
  const missing = usePauseEditor((s) => s.textMissing)
  const from = usePauseEditor((s) => s.wordsFrom)
  const lang = usePauseEditor((s) => s.lang)
  const pausePhase = usePauseEditor((s) => s.phase)
  const struck = useMemo(() => struckSet({ ...usePauseEditor.getState(), marks }), [marks])
  const [sel, setSel] = useState<Sel | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const drag = useRef<{ start: number; moved: boolean } | null>(null)

  // Слова сменились (распознали заново) — выделение прежних слов неверно
  useEffect(() => setSel(null), [words])

  // Слово под плейхедом: атрибут прямо на элементе, без перерисовки всего текста; при проигрывании — в поле зрения
  useEffect(() => {
    if (!words) return
    let last = -1
    const mark = (t: number, playing: boolean) => {
      const c = useEditor.getState().clips.find((x) => x.id === clipId)
      if (!c) return
      const local = t - c.start
      let i = -1
      for (let k = 0; k < words.length; k++) {
        if (words[k].t0 > local + 1e-6) break
        if (local < words[k].t1 + 0.12) i = k
      }
      if (i === last) return
      box.current?.querySelector('[data-current]')?.removeAttribute('data-current')
      last = i
      if (i < 0) return
      const el = box.current?.querySelector<HTMLElement>(`[data-w="${i}"]`)
      el?.setAttribute('data-current', '')
      if (playing && el && box.current) {
        const r = el.getBoundingClientRect()
        const b = box.current.getBoundingClientRect()
        if (r.top < b.top + 8 || r.bottom > b.bottom - 8) el.scrollIntoView({ block: 'center', behavior: 'smooth' })
      }
    }
    mark(useEditor.getState().time, false)
    return useEditor.subscribe((s, p) => s.time !== p.time && mark(s.time, s.playing))
  }, [words, clipId, marks])

  const paras = useMemo(() => (words ? paragraphStarts(words) : []), [words])
  /** Паузы плана перед словом: номер слова → номера пауз */
  const pausesAt = useMemo(() => {
    const m = new Map<number, number[]>()
    if (!words) return m
    cuts.forEach((k, ci) => {
      const mid = (k.a + k.b) / 2 - at
      let i = words.findIndex((w) => w.t0 >= mid)
      if (i < 0) i = words.length
      m.set(i, [...(m.get(i) ?? []), ci])
    })
    return m
  }, [cuts, words, at])
  const fillerOf = useMemo(() => {
    const m = new Map<number, 'sound' | 'word' | 'link'>()
    for (const f of marks.fillers) for (const i of f.w) m.set(i, f.kind)
    return m
  }, [marks.fillers])
  const retakeOf = useMemo(() => {
    const m = new Map<number, number>()
    marks.retakes.forEach((r, ri) => {
      for (let i = r.w0; i < r.w1; i++) m.set(i, ri)
    })
    return m
  }, [marks.retakes])

  if (!clipId) return null
  const hes = marks.fillers.filter((f) => f.kind !== 'link')
  const links = marks.fillers.filter((f) => f.kind === 'link')
  const allOn = (l: { on: boolean }[]) => l.length > 0 && l.every((x) => x.on)
  const selAllStruck = !!sel && Array.from({ length: hi(sel) - lo(sel) + 1 }, (_, k) => lo(sel) + k).every((i) => struck.has(i))
  const running = phase === 'running' || (pausePhase === 'running' && !words)
  const p = progress
  const frac = p && p.total && (p.stage === 'recognize' || p.stage === 'load') ? p.done / p.total : 0

  const wordAt = (e: { clientX: number; clientY: number }) => {
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-w]')
    return el && box.current?.contains(el) ? Number(el.dataset.w) : null
  }
  const down = (e: ReactPointerEvent) => {
    if (e.button !== 0) return
    box.current?.focus({ preventScroll: true })
    const i = wordAt(e)
    if (i === null) {
      if (!(e.target as HTMLElement).closest('[data-rough-pause], [data-rough-take]')) setSel(null)
      return
    }
    e.preventDefault()
    if (e.shiftKey && sel) return setSel({ anchor: sel.anchor, focus: i })
    if (e.detail >= 2) return setSel({ anchor: i, focus: i })
    drag.current = { start: i, moved: false }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    setSel(null)
  }
  const move = (e: ReactPointerEvent) => {
    const d = drag.current
    if (!d) return
    const i = wordAt(e)
    if (i === null || (!d.moved && i === d.start)) return
    d.moved = true
    setSel({ anchor: d.start, focus: i })
  }
  const up = () => {
    const d = drag.current
    drag.current = null
    if (d && !d.moved) seekWord(d.start)
  }
  const key = (e: ReactKeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey
    if ((e.code === 'Delete' || e.code === 'Backspace') && sel) {
      e.preventDefault()
      e.stopPropagation()
      strikeWords(lo(sel), hi(sel))
    } else if (mod && e.code === 'KeyZ') {
      if (undoText(e.shiftKey)) {
        e.preventDefault()
        e.stopPropagation()
      }
    } else if (mod && e.code === 'KeyA' && words?.length) {
      e.preventDefault()
      e.stopPropagation()
      setSel({ anchor: 0, focus: words.length - 1 })
    } else if (e.shiftKey && (e.code === 'ArrowLeft' || e.code === 'ArrowRight') && sel && words) {
      e.preventDefault()
      e.stopPropagation()
      setSel({ anchor: sel.anchor, focus: Math.max(0, Math.min(words.length - 1, sel.focus + (e.code === 'ArrowLeft' ? -1 : 1))) })
    } else if (e.code === 'Escape' && sel) {
      e.stopPropagation()
      setSel(null)
    }
  }

  const tools = words && words.length > 0 && (
    <div className="flex flex-wrap items-center gap-1.5">
      <Chip on={allOn(hes)} disabled={!hes.length} onClick={() => toggleFillers(['sound', 'word'])} data-rough-fillers={hes.length} title="Звуки раздумья: «э», «эм», «мм» — подсвечены жёлтым">
        {hes.length ? (allOn(hes) ? `Вернуть э, эм, мм (${hes.length})` : `Убрать все: э, эм, мм (${hes.length})`) : 'Паразитов нет'}
      </Chip>
      {marks.retakes.length > 0 && (
        <Chip on={allOn(marks.retakes)} onClick={toggleRetakes} data-rough-retakes={marks.retakes.length} title="Фразу сказали два раза подряд: первый раз вырезается, последний остаётся">
          {allOn(marks.retakes) ? `Вернуть дубли (${marks.retakes.length})` : `Убрать дубли (${marks.retakes.length})`}
        </Chip>
      )}
      {links.length > 0 && (
        <Chip on={allOn(links)} onClick={() => toggleFillers(['link'])} data-rough-links={links.length} title="«ну», «короче», «типа», «как бы» рядом с паузой. Часто нужны по смыслу — проверь на слух">
          {allOn(links) ? `Вернуть связки (${links.length})` : `Связки: ${[...new Set(links.map((f) => f.w.map((i) => words[i].text.replace(/[^\p{L} ]/gu, '').toLowerCase()).join(' ')))].slice(0, 3).join(', ')} (${links.length})`}
        </Chip>
      )}
      <button
        type="button"
        data-rough-cut=""
        disabled={!sel}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => sel && strikeWords(lo(sel), hi(sel))}
        className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-semibold text-fg ring-1 ring-line hover:bg-hover disabled:cursor-default disabled:text-dim disabled:hover:bg-transparent"
        title="Вычеркнуть выделенные слова (Delete). Вычеркнутое — вернуть"
      >
        {selAllStruck ? <Undo2 size={12} /> : <Scissors size={12} />} {selAllStruck ? 'Вернуть' : 'Вырезать'}
      </button>
    </div>
  )

  return (
    <div className="space-y-2.5">
      {missing && <ModelInstall packs={packsFor(lang)} />}
      {running && (
        <div data-rough-progress={p?.stage ?? 'start'} className="space-y-1.5">
          <div className="flex items-center gap-2 text-[11.5px]">
            <span className="font-medium">{!p || p.stage === 'audio' ? 'Читаю звук…' : p.stage === 'load' ? 'Загружаю распознавание…' : p.stage === 'detect' ? 'Ищу речь…' : 'Распознаю речь…'}</span>
            <span className="ml-auto tabular-nums text-dim">{frac ? `${Math.round(frac * 100)}%` : ''}</span>
            {phase === 'running' && (
              <button type="button" onClick={stopText} className="rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-muted ring-1 ring-line hover:bg-hover hover:text-fg">Стоп</button>
            )}
          </div>
          <ProgressBar value={frac} indeterminate={!frac} />
        </div>
      )}
      {error && <p data-rough-error="" className="rounded-lg bg-raised/60 px-2.5 py-2 text-[11.5px] leading-snug text-warn ring-1 ring-line">{error}</p>}
      {!running && !words && (phase === 'stopped' || phase === 'error' || missing) && (
        <Button className="w-full !py-1.5 !text-[11.5px]" disabled={!!missing && phase !== 'error'} onClick={() => (pausePhase === 'idle' ? recognizeAgain() : restartPauses())}>Распознать</Button>
      )}
      {tools}
      {words && words.length > 0 && (
        <div
          ref={box}
          tabIndex={0}
          data-rough-text=""
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={() => (drag.current = null)}
          onKeyDown={key}
          className="roughtext max-h-[44vh] min-h-[120px] overflow-y-auto rounded-lg bg-bg/60 px-3 py-2.5 text-[14px] leading-[26px] text-fg/90 ring-1 ring-line outline-none focus-visible:ring-line-strong"
        >
          {paras.map((s, pi) => {
            const e = paras[pi + 1] ?? words.length
            return (
              <p key={s} className="mb-2.5 last:mb-0">
                {Array.from({ length: e - s }, (_, k) => s + k).map((i) => {
                  const w = words[i]
                  const f = fillerOf.get(i)
                  const r = retakeOf.get(i)
                  const cut = struck.has(i)
                  const inSel = sel && i >= lo(sel) && i <= hi(sel)
                  return (
                    <Fragment key={i}>
                      {(pausesAt.get(i) ?? []).map((ci) => <PauseBadge key={`p${ci}`} i={ci} />)}
                      {r !== undefined && marks.retakes[r].w0 === i && (
                        <span data-rough-take={r} data-on={marks.retakes[r].on ? '' : undefined} className="rtake" onClick={() => toggleRetake(r)} title={marks.retakes[r].on ? 'Дубль вырезается. Клик — вернуть' : 'Дубль: эту фразу сказали ещё раз дальше. Клик — вырезать'}>
                          дубль
                        </span>
                      )}
                      <span
                        data-w={i}
                        data-cut={cut ? '' : undefined}
                        data-sel={inSel ? '' : undefined}
                        title={w.sound ? `Звук без слова, ${sec(w.t1 - w.t0)}: «э», «мм» — распознавание его не пишет` : f === 'link' ? 'Связка рядом с паузой: убрать — кнопкой «Связки»' : undefined}
                        className={cx('rw', f && f !== 'link' && 'rw-filler', w.sound && 'rw-sound', f === 'link' && 'rw-link', r !== undefined && 'rw-retake', cut && 'rw-cut')}
                      >
                        {w.text}
                      </span>{' '}
                    </Fragment>
                  )
                })}
                {pi === paras.length - 1 && (pausesAt.get(words.length) ?? []).map((ci) => <PauseBadge key={`p${ci}`} i={ci} />)}
              </p>
            )
          })}
        </div>
      )}
      {(words || from) && (
        <div className="flex items-center gap-2 text-[11px] text-dim">
          {from === 'subtitles' ? (
            <span data-rough-from="subtitles">Текст из субтитров слоя</span>
          ) : (
            <>
              <span className="shrink-0">Язык</span>
              <div className="w-[190px]"><Segmented size="xs" value={lang} onChange={setRoughLang} options={LANGS} /></div>
            </>
          )}
          <span className="ml-auto">Delete — вычеркнуть · ⌘Z</span>
        </div>
      )}
    </div>
  )
}

/** Пауза плана в тексте: её длина; клик — снять или вернуть */
function PauseBadge({ i }: { i: number }) {
  const k = usePauseEditor((s) => s.cuts[i])
  if (!k) return null
  const len = Math.max(k.pause ?? 0, k.b - k.a)
  return (
    <span data-rough-pause={i} data-on={k.on ? '' : undefined} className="rpause" onClick={() => toggleCut(i)} title={k.on ? `Пауза ${sec(len)}: вырежется ${sec(k.b - k.a)}. Клик — оставить` : 'Пауза останется. Клик — укоротить'}>
      ⏸ {sec(len)}
    </span>
  )
}

function Chip({ on, disabled, onClick, title, children, ...attrs }: { on: boolean; disabled?: boolean; onClick: () => void; title: string; children: React.ReactNode } & Record<`data-${string}`, unknown>) {
  return (
    <button
      type="button"
      {...attrs}
      disabled={disabled}
      title={title}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={cx(
        'rounded-md px-2 py-1 text-[11.5px] font-semibold ring-1 transition-colors disabled:cursor-default',
        disabled ? 'text-dim ring-line' : on ? 'bg-[#ff3b5222] text-[#ff8a9a] ring-[#ff3b5255] hover:bg-[#ff3b5233]' : 'bg-raised text-fg ring-line hover:bg-hover',
      )}
    >
      {children}
    </button>
  )
}
