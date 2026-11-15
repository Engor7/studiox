import { useEffect, useState, type ReactNode } from 'react'
import { Eye, EyeOff, Loader2, MousePointerClick, Brush, PenTool, Play, Plus, RotateCcw, Settings2, Square, Trash2, Undo2, Wand2, Check, Cpu, MoreHorizontal } from 'lucide-react'
import { IDLE_RUNTIME, useEditor, type PromptTool } from '../../store/editor'
import { MODELS, MODEL_ORDER, type ModelId } from '../../lib/models'
import { TRACKERS, TRACKER_ORDER } from '../../lib/trackers'
import { packMB, type ModelPack } from '../../lib/modelFiles'
import { useModelFiles } from '../../lib/modelStore'
import { undoCut, clearCutFrame, useCutSelect, showCutMarks, newCutObject, deleteCutObject } from '../../lib/cutSelect'
import { masks } from '../../lib/masks'
import { cutBusy, cutCount, cutCoverage, cutDirtyFrame } from '../../lib/cutStatus'
import { cutPlayer } from '../../lib/cutPlayer'
import { recomputeSubject, refineSubject, setMatting, setTracker, stopClip, trackClip, updateSubject, remainingSeconds } from '../../lib/engine'
import type { Subject, SubjectRuntime, CutClip } from '../../lib/types'
import { EdgesPanel } from '../panels/EdgesPanel'
import { Button, Dots, ProgressBar, Section, Segmented, Slider, Toggle, cx } from '../ui/controls'
import { ModelInstall } from '../ui/ModelInstall'

function statusText(s: Subject, rt: SubjectRuntime) {
  if (rt.phase === 'queued') return 'в очереди'
  if (rt.phase === 'tracking') return `ведение ${rt.done}/${rt.total || '…'}`
  if (rt.phase === 'refining') return `края ${rt.done}/${rt.total || '…'}`
  if (rt.phase === 'error') return 'ошибка'
  if (s.kind === 'tracked' && s.anchor < 0) return 'не выбран'
  const dirty = cutDirtyFrame(s, rt)
  if (dirty !== null) return `нужно обновить с кадра ${dirty + 1}`
  const count = cutCount(s), total = s.end - s.start + 1
  return count >= total && (!s.detail || s.kind === 'auto' || masks.count(s.id, 'fine') >= total) ? 'готово' : `посчитано ${count}/${total}`
}

export function CutPanel({ clip }: { clip: CutClip }) {
  const allSubjects = useEditor(s => s.subjects)
  const runtime = useEditor(s => s.runtime)
  const selectedId = useEditor(s => s.cut.subjectId)
  const updateClip = useEditor(s => s.updateClip)
  useEditor(s => s.maskVersion)
  const [menu, setMenu] = useState<string | null>(null)
  const subjects = allSubjects.filter(s => s.clipId === clip.id)
  const selected = subjects.find(s => s.id === selectedId)
  return <>
    <Section title="Объекты" icon={<MousePointerClick size={14} />}>
      <div className="space-y-1.5">
        {subjects.map(s => <div key={s.id} className="relative">
          <div data-cut-object={s.id} onPointerEnter={() => showCutMarks(s.id)} onPointerLeave={() => showCutMarks(null)}
            onClick={() => useEditor.getState().setCut({ subjectId: s.id, editing: s.kind === 'tracked' })}
            className={cx('group flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 ring-1', selectedId === s.id ? 'bg-accent-soft ring-accent/50' : 'bg-raised ring-line')}>
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: s.color }} />
            <div className="min-w-0 flex-1">
              <input aria-label="Имя объекта" value={s.name} onChange={e => updateSubject(s.id, { name: e.target.value })} className={cx('w-full bg-transparent text-[12px] outline-none', !s.enabled && 'text-dim line-through')} />
              <div data-cut-object-status className="text-[10.5px] text-dim">{statusText(s, runtime[s.id] ?? IDLE_RUNTIME)}</div>
            </div>
            {cutBusy(runtime[s.id]) && <Loader2 size={12} className="animate-spin text-muted" />}
            <button title="Дополнительно" onClick={e => { e.stopPropagation(); setMenu(menu === s.id ? null : s.id) }} className="text-dim hover:text-fg"><MoreHorizontal size={14} /></button>
            <button title={s.enabled ? 'Не вырезать этот объект' : 'Вырезать этот объект'} className="text-dim hover:text-fg" onClick={e => { e.stopPropagation(); updateSubject(s.id, { enabled: !s.enabled }) }}>{s.enabled ? <Eye size={13} /> : <EyeOff size={13} />}</button>
            <button title="Удалить объект" className="text-dim hover:text-accent" onClick={e => { e.stopPropagation(); deleteCutObject(s.id) }}><Trash2 size={13} /></button>
          </div>
          {menu === s.id && <div className="mt-1 flex flex-col gap-1 rounded-lg bg-bg p-2 ring-1 ring-line">
            <Button disabled={cutBusy(runtime[s.id]) || s.kind === 'tracked' && s.anchor < 0} onClick={() => { recomputeSubject(s.id); setMenu(null) }}><RotateCcw size={12} /> Пересчитать всё</Button>
            {s.kind === 'tracked' && s.detail && <Button disabled={cutBusy(runtime[s.id]) || !cutCount(s)} onClick={() => { refineSubject(s.id, true); setMenu(null) }}><Check size={12} /> Края заново</Button>}
          </div>}
        </div>)}
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        <Button className="!py-1.5 !text-[11.5px]" onClick={() => newCutObject(clip.id, 'tracked')}><Plus size={13} /> Объект</Button>
        <Button className="!py-1.5 !text-[11.5px]" onClick={() => newCutObject(clip.id, 'auto')} title="Автоматически вырезать главный объект"><Wand2 size={13} /> Авто</Button>
      </div>
    </Section>
    {selected?.kind === 'tracked' && <Section title="Инструменты"><SubjectTools s={selected} /></Section>}
    {(clip.kind === 'video' || selected && selected.detail) && <Section title={clip.kind === 'video' ? 'По видео' : 'Уточнение краёв'}><CutRun clip={clip} subjects={subjects} /></Section>}
    {selected?.kind === 'tracked' && <Section title="Детали краёв">
      <Toggle checked={selected.detail} onChange={detail => updateSubject(selected.id, { detail })} label="Детали краёв (волосы)" hint="Рассчитываются по кнопке вместе с ведением." />
      {selected.detail && <Slider label="Зона уточнения" value={selected.edge} min={0} max={1} defaultValue={.5} format={v => `${Math.round(v * 100)}%`} onChange={edge => updateSubject(selected.id, { edge })} />}
    </Section>}
    {clip.cutout && <EdgesPanel matte={clip.cutout.matte} onChange={matte => updateClip(clip.id, { cutout: { ...clip.cutout!, matte } })} />}
    <div className="p-4"><ModelSettings /></div>
  </>
}

function SubjectTools({ s }: { s: Subject }) {
  const tool = useEditor(x => x.cut.tool)
  useEditor(x => x.cut.srcTime)
  const selection = useCutSelect(), frame = cutPlayer.frame()
  const tools: { value: PromptTool; label: ReactNode; title: string }[] = [
    { value: 'add', label: <><MousePointerClick size={12} /> Выбор</>, title: 'Кликнуть или обвести (V)' },
    { value: 'pen', label: <><PenTool size={12} /> Перо</>, title: 'Обвести по точкам (P)' },
    { value: 'brush', label: <><Brush size={12} /> Кисть</>, title: 'Выделить или поправить (B)' },
  ]
  return <div className="space-y-2">
    <Segmented size="sm" value={tool} onChange={t => { if (t === 'brush') window.dispatchEvent(new Event('cut-brush-open')); useEditor.getState().setCut({ tool: t, editing: true }) }} options={tools} />
    <div className="flex items-center gap-2 text-[11px] text-dim">
      <p className="flex-1">{tool === 'brush' ? '⌥ — стереть · [ ] — размер' : tool === 'pen' ? 'Enter — замкнуть · Esc — отменить' : 'Обведи или кликни · ⇧/⌥ — добавить/убрать'}</p>
      <button title="Отменить (⌘Z)" onClick={() => undoCut()} className="hover:text-fg"><Undo2 size={14} /></button>
      <button title="Очистить кадр" disabled={!s.keyframes.some(k => k.frame === frame)} onClick={() => clearCutFrame(s.id, frame)} className="hover:text-accent disabled:opacity-30"><Trash2 size={14} /></button>
    </div>
    {tool === 'brush' && <>
      <div data-cut-brush-mode><Segmented size="sm" value={selection.brushMode} onChange={brushMode => useCutSelect.setState({ brushMode })} options={[{ value: 'object', label: 'Объект' }, { value: 'exact', label: 'Точно' }]} /></div>
      <Slider label="Размер кисти" value={selection.brushSize} min={1} max={600} defaultValue={40} format={v => `${Math.round(v)} px`} onChange={brushSize => useCutSelect.setState({ brushSize })} />
      {selection.brushMode === 'exact' && <Slider label="Мягкость" value={selection.softness} min={0} max={1} defaultValue={0} format={v => `${Math.round(v * 100)}%`} onChange={softness => useCutSelect.setState({ softness })} />}
    </>}
    {selection.error && <p data-cut-error className="text-[11px] text-accent">{selection.error}</p>}
  </div>
}

function CutRun({ clip, subjects }: { clip: CutClip; subjects: Subject[] }) {
  const runtime = useEditor(s => s.runtime)
  useEditor(s => s.maskVersion)
  const [, tick] = useState(0)
  const active = subjects.find(s => cutBusy(runtime[s.id]))
  useEffect(() => { if (!active) return; const timer = setInterval(() => tick(x => x + 1), 1000); return () => clearInterval(timer) }, [active?.id])
  const enabled = subjects.filter(s => s.enabled), coverage = cutCoverage(subjects)
  const dirty = enabled.flatMap(s => { const f = cutDirtyFrame(s, runtime[s.id]); return f === null ? [] : [f] })
  const needsEdges = enabled.some(s => s.kind === 'tracked' && s.detail && masks.count(s.id, 'fine') < s.end - s.start + 1)
  const ready = enabled.length > 0 && enabled.every(s => cutCount(s) >= s.end - s.start + 1) && !dirty.length && !needsEdges
  const rt = active ? runtime[active.id] : null, remaining = active ? remainingSeconds(active.id) : null
  return <div data-cut-run className="space-y-2">
    {active && rt ? <>
      <p className="text-[11.5px] text-muted">{rt.phase === 'queued' ? 'Подготовка…' : `${rt.phase === 'refining' || active.kind === 'auto' ? 'Края' : 'Ведение'} ${rt.done} / ${rt.total}${remaining === null ? '' : ` · осталось ~${remaining} с`}`}</p>
      <ProgressBar value={rt.total ? rt.done / rt.total : 0} indeterminate />
      <Button variant="danger" className="w-full" onClick={() => stopClip(clip.id)} title="Enter или Esc"><Square size={12} fill="currentColor" /> Стоп</Button>
    </> : <>
      {coverage.done > 0 && coverage.done < coverage.total && <p data-cut-stopped className="text-[11.5px] text-muted">Остановлено на {coverage.done} из {coverage.total}</p>}
      <Button variant="primary" className="w-full" disabled={ready || !enabled.some(s => s.kind === 'auto' || s.anchor >= 0)} onClick={() => trackClip(clip.id)} title="Enter">
        {!ready && <Play size={13} fill="currentColor" />}{ready ? 'Готово' : clip.kind === 'image' ? 'Уточнить края' : dirty.length ? `Обновить с кадра ${Math.min(...dirty) + 1}` : coverage.done <= enabled.length ? 'Прогнать по видео' : 'Досчитать'}
      </Button>
    </>}
    {subjects.map(s => runtime[s.id]?.error && <p key={s.id} className="text-[11px] text-accent">{runtime[s.id].error}</p>)}
  </div>
}

function ModelSettings() {
  const [open, setOpen] = useState(false)
  const tracker = useEditor((s) => s.tracker)
  const matting = useEditor((s) => s.matting)
  const load = useEditor((s) => s.modelLoad)
  const files = useModelFiles()
  const size = (pack: ModelPack) =>
    files[pack] && files[pack].state !== 'ok' ? <span className="whitespace-nowrap text-warn">не установлена</span> : `${packMB(pack)} МБ`
  return (
    <div className="rounded-xl ring-1 ring-line">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-[11.5px] text-muted hover:text-fg"
      >
        <Settings2 size={13} />
        <span className="flex-1">
          Нейросети: <span className="text-fg/90">{TRACKERS[tracker].name}</span> · <span className="text-fg/90">{MODELS[matting].name}</span>
        </span>
        {load.matting?.device === 'wasm' && <Cpu size={13} className="text-warn" />}
      </button>
      {open && (
        <div className="space-y-3 border-t border-line p-3">
          <ModelInstall packs={['sam2.1-select', 'cut-objects', 'cut-refine', TRACKERS[tracker].pack, MODELS[matting].pack]} />
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-dim">Ведение по видео (SAM 2.1)</div>
            {TRACKER_ORDER.map((id) => {
              const t = TRACKERS[id]
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTracker(id)}
                  className={cx(
                    'w-full rounded-lg p-2.5 text-left ring-1 transition-colors',
                    tracker === id ? 'bg-accent-soft ring-accent/60' : 'bg-raised ring-line hover:ring-line-strong',
                  )}
                >
                  <div className="flex items-center gap-2 text-[12px]">
                    <b>{t.name}</b>
                    <span className="text-dim">{t.model}</span>
                    <span className="ml-auto text-[10.5px] text-dim">{size(t.pack)}</span>
                  </div>
                  <p className="mt-0.5 text-[11px] leading-snug text-muted">{t.tagline}</p>
                </button>
              )
            })}
          </div>
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-dim">Края и «главный объект»</div>
            {MODEL_ORDER.map((id: ModelId) => {
              const m = MODELS[id]
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setMatting(id)}
                  className={cx(
                    'w-full rounded-lg p-2.5 text-left ring-1 transition-colors',
                    matting === id ? 'bg-accent-soft ring-accent/60' : 'bg-raised ring-line hover:ring-line-strong',
                  )}
                >
                  <div className="flex items-center gap-2 text-[12px]">
                    <b>{m.name}</b>
                    <span className="ml-auto flex items-center gap-3 text-[10.5px] text-dim">
                      <span className="flex items-center gap-1">
                        качество <Dots value={m.quality} />
                      </span>
                      {size(m.pack)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] leading-snug text-muted">{m.tagline}</p>
                </button>
              )
            })}
            <p className="text-[10.5px] text-dim">Смена сети не пересчитывает готовое — нажми «Края заново» у объекта.</p>
          </div>
        </div>
      )}
    </div>
  )
}
