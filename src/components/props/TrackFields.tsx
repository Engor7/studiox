/// «Трекинг» в инспекторе видео и Null «Трек»: отследить точку, считать вперёд, назад или весь слой, ход расчёта со «Стоп»,
/// масштаб и поворот по двум рамкам, сглаживание и «Прикрепить слой» — из списка или пипеткой по холсту.
import { ChevronLeft, ChevronRight, ChevronsLeftRight, Crosshair, Pipette, Square } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { activeTrack, addTrack, attachCandidates, attachToTrack, attachedTo, runTrack, setTrackOptions, setTrackScaleRotate, stopTrack, tracksOf, useTracking } from '../../lib/tracking'
import { trackStatus } from '../../lib/trackKeys'
import { effectiveLocked } from '../../lib/tree'
import type { Clip } from '../../lib/types'
import { Button, FieldRow, ProgressBar, Segmented, Select, Slider, Toggle, cx } from '../ui/controls'

export function TrackFields({ clip }: { clip: Clip }) {
  const clips = useEditor((s) => s.clips)
  const selection = useEditor((s) => s.selection)
  const assets = useEditor((s) => s.assets)
  const active = useTracking((s) => s.active)
  const run = useTracking((s) => s.run)
  const pick = useTracking((s) => s.pick)
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const nul = activeTrack(clips, selection, active)
  const videoId = clip.kind === 'video' ? clip.id : nul?.tracker.clipId
  const list = videoId ? tracksOf(clips, videoId) : []
  if (!videoId) return null
  if (!nul) return <Button data-track-point="" disabled={locked} className="w-full" onClick={() => addTrack(videoId)}><Crosshair size={14} /> Отследить точку</Button>
  const video = clips.find((c) => c.id === videoId)
  const asset = video?.kind === 'video' ? assets[video.assetId] : undefined
  const status = asset?.kind === 'video' ? trackStatus(nul.tracker, asset.frameTimes) : []
  const good = status.filter((s) => s === 'good').length, lost = status.filter((s) => s === 'lost').length
  const running = run?.nullId === nul.id
  const busy = !!run
  const two = nul.tracker.boxes.length > 1
  const candidates = attachCandidates(clips, nul.id)
  const attached = attachedTo(clips, nul.id)
  return <div className="space-y-2.5" data-track-card={nul.id}>
    <div className="flex items-center gap-1.5">
      {list.length > 1 ? <Select data-track-select="" aria-label="Трек" className="min-w-0 flex-1" value={nul.id} onChange={(e) => useTracking.setState((s) => ({ active: { ...s.active, [videoId]: e.target.value } }))}>
        {list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </Select> : <span className="min-w-0 flex-1 truncate text-[12px] font-medium">{nul.name}</span>}
      <button type="button" data-track-point="" disabled={locked || busy} title="Ещё одна точка: новый Null «Трек»" onClick={() => addTrack(videoId)}
        className="flex h-[26px] items-center gap-1 rounded-md px-2 text-[11.5px] text-muted ring-1 ring-line hover:text-fg disabled:opacity-40"><Crosshair size={12} /> Ещё точка</button>
    </div>
    <div data-track-similarity="">
      <Toggle row checked={two} disabled={locked || busy} onChange={(on) => setTrackScaleRotate(nul.id, on)} label="Масштаб и поворот" hint="Вторая рамка: по двум точкам — ещё масштаб и поворот" />
    </div>
    {two && <FieldRow label="Опора">
      <div data-track-pivot="">
        <Segmented size="sm" value={nul.tracker.pivot} onChange={(pivot) => setTrackOptions(nul.id, { pivot })} options={[{ value: 'mid', label: 'Середина' }, { value: 'first', label: 'Рамка 1' }]} />
      </div>
    </FieldRow>}
    <div className="flex gap-1.5">
      <Button data-track-run="back" disabled={locked || busy} className="flex-1 !px-1 !py-1.5 !text-[11.5px]" title="Считать от этого кадра к началу слоя" onClick={() => runTrack(nul.id, 'back')}><ChevronLeft size={13} /> Назад</Button>
      <Button data-track-run="all" variant="primary" disabled={locked || busy} className="flex-[1.3] !px-1 !py-1.5 !text-[11.5px]" title="От этого кадра вперёд до конца и назад до начала" onClick={() => runTrack(nul.id, 'all')}><ChevronsLeftRight size={13} /> Весь слой</Button>
      <Button data-track-run="fwd" disabled={locked || busy} className="flex-1 !px-1 !py-1.5 !text-[11.5px]" title="Считать от этого кадра к концу слоя" onClick={() => runTrack(nul.id, 'fwd')}>Вперёд <ChevronRight size={13} /></Button>
    </div>
    {running ? <div className="space-y-1.5" data-track-progress="">
      <div className="flex items-center gap-2 text-[11.5px]">
        <span className="tabular-nums" data-track-frame="">Кадр {run.frame} из {run.total}</span>
        <Button data-track-stop="" className="ml-auto !px-2.5 !py-1 !text-[11.5px]" onClick={stopTrack}><Square size={11} fill="currentColor" /> Стоп</Button>
      </div>
      <ProgressBar value={run.frame / Math.max(1, run.total)} />
    </div> : <p data-track-status="" className="text-[11px] text-dim">
      {good > 1 ? <>Посчитано кадров: {good}{lost > 0 && <span className="text-amber-400/90"> · потеряно: {lost}</span>}</> : 'Поставь рамку на деталь и нажми «Весь слой»'}
    </p>}
    <div data-track-smooth="">
      <Slider label="Сгладить трек" value={nul.tracker.smooth} min={0} max={1} step={0.01} format={(v) => `${Math.round(v * 100)}%`} disabled={locked} onChange={(smooth) => setTrackOptions(nul.id, { smooth })} />
    </div>
    <FieldRow label="Прикрепить">
      <span className="flex items-center gap-1">
        <Select data-track-attach="" aria-label="Прикрепить слой" disabled={locked || !candidates.length} className="w-[150px]" value="" onChange={(e) => e.target.value && attachToTrack(nul.id, [e.target.value])}>
          <option value="">{candidates.length ? 'Слой…' : 'Нет слоёв'}</option>
          {candidates.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
        <button type="button" data-track-pick="" aria-pressed={pick === nul.id} disabled={locked} title="Выбрать на холсте: кликни по слою (Esc — отмена)"
          className={cx('flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-md ring-1', pick === nul.id ? 'bg-accent/20 text-accent ring-accent/70' : 'bg-bg text-muted ring-line hover:text-fg')}
          onClick={() => useTracking.setState({ pick: pick === nul.id ? null : nul.id })}><Pipette size={13} /></button>
      </span>
    </FieldRow>
    {attached.length > 0 && <p data-track-attached="" className="text-[11px] text-muted">Едут за треком: {attached.map((c) => c.name).join(', ')}</p>}
  </div>
}
