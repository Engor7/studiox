/// «Трекинг» видео: точки слежения (данные видео, не слои) — фишки с цветом, рамка выбранной на холсте; «Назад»,
/// «Весь слой», «Вперёд», ход со «Стоп», «Сгладить»; кто едет за точкой и «Привязать слой» списком или пипеткой.
/// Ниже — «Держать в кадре»: видео едет и приближается так, что точка стоит в кольце «Где держать» на холсте.
import { ChevronLeft, ChevronRight, Crosshair, Pipette, Plus, RotateCcw, Square, Trash2, X } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { activeTrackOf, addTrack, followCandidates, followersOf, removeTrack, resetTrack, runTrack, setFollow, setReframe, setTrackSmooth, stopTrack, trackColor, useTracking } from '../../lib/tracking'
import { trackStatus } from '../../lib/trackData'
import { checkpoint } from '../../lib/history'
import { effectiveLocked } from '../../lib/tree'
import type { Clip, Reframe, VideoClip, VideoTrack } from '../../lib/types'
import { Button, Disclosure, FieldRow, ProgressBar, Select, Slider, Toggle, cx } from '../ui/controls'

export function TrackFields({ clip }: { clip: Clip }) {
  if (clip.kind !== 'video') return null
  return <div className="space-y-3">
    <Points video={clip} />
    {clip.tracks.some((t) => t.samples.length > 1) && <ReframeCard video={clip} />}
  </div>
}

const chip = 'flex h-[24px] items-center gap-1.5 rounded-md px-2 text-[11.5px] ring-1 transition-colors disabled:opacity-40'

function Points({ video }: { video: VideoClip }) {
  const active = useTracking((s) => s.active)
  const run = useTracking((s) => s.run)
  const locked = useEditor((s) => effectiveLocked(s.clips, video))
  const track = activeTrackOf(video, active)
  const busy = !!run
  if (!track) return <div className="space-y-1.5">
    <Button data-track-point="" disabled={locked} className="w-full" onClick={() => addTrack(video.id)}><Crosshair size={14} /> Отследить точку</Button>
    <p className="text-[11px] leading-snug text-dim">Рамку — на объект, потом «Весь слой». За точкой смогут ехать текст и картинки.</p>
  </div>
  const pick = (t: VideoTrack) => useTracking.setState((s) => ({ active: { ...s.active, [video.id]: t.id } }))
  return <div className="space-y-2.5" data-track-card={track.id}>
    <div className="flex flex-wrap items-center gap-1" data-track-list="">
      {video.tracks.map((t, i) => <button key={t.id} type="button" data-track-chip={t.id} aria-pressed={t === track} onClick={() => pick(t)}
        className={cx(chip, t === track ? 'bg-hover text-fg ring-line-strong' : 'text-muted ring-line hover:text-fg')}>
        <span className="h-[7px] w-[7px] rounded-full" style={{ background: trackColor(i) }} />{t.name}
      </button>)}
      <button type="button" data-track-point="" disabled={locked || busy} title="Ещё точка" onClick={() => addTrack(video.id)}
        className={cx(chip, 'px-1.5 text-muted ring-line hover:text-fg')}><Plus size={12} /></button>
    </div>
    <Run video={video} track={track} locked={locked} />
    <div data-track-smooth="">
      <Slider label="Сгладить" value={track.smooth} min={0} max={1} step={0.01} format={(v) => `${Math.round(v * 100)}%`} disabled={locked} onChange={(smooth) => setTrackSmooth(video.id, track.id, smooth)} />
    </div>
    <Followers video={video} track={track} locked={locked} />
  </div>
}

function Run({ video, track, locked }: { video: VideoClip; track: VideoTrack; locked: boolean }) {
  const run = useTracking((s) => s.run)
  const asset = useEditor((s) => s.assets[video.assetId])
  const busy = !!run
  if (run?.trackId === track.id) return <div className="space-y-1.5" data-track-progress="">
    <div className="flex items-center gap-2 text-[11.5px]">
      <span className="tabular-nums text-muted" data-track-frame="">Кадр {run.frame} из {run.total}</span>
      <button type="button" data-track-stop="" onClick={stopTrack} className="ml-auto flex h-[22px] items-center gap-1 rounded-md px-2 text-[11px] text-muted ring-1 ring-line hover:text-fg"><Square size={9} fill="currentColor" /> Стоп</button>
    </div>
    <ProgressBar value={run.frame / Math.max(1, run.total)} />
  </div>
  const status = asset?.kind === 'video' ? trackStatus(track, asset.frameTimes) : []
  const good = status.filter((s) => s === 'good').length, lost = status.filter((s) => s === 'lost').length
  const side = 'flex h-[28px] w-[34px] shrink-0 items-center justify-center rounded-md text-muted ring-1 ring-line hover:text-fg disabled:opacity-40'
  return <div className="space-y-1.5">
    <div className="flex gap-1.5">
      <button type="button" data-track-run="back" disabled={locked || busy} title="Назад: от этого кадра к началу" className={side} onClick={() => runTrack(video.id, track.id, 'back')}><ChevronLeft size={15} /></button>
      <Button data-track-run="all" variant="primary" disabled={locked || busy} className="flex-1 !py-1.5 !text-[12px]" title="От этого кадра вперёд до конца и назад до начала" onClick={() => runTrack(video.id, track.id, 'all')}>Весь слой</Button>
      <button type="button" data-track-run="fwd" disabled={locked || busy} title="Вперёд: от этого кадра к концу" className={side} onClick={() => runTrack(video.id, track.id, 'fwd')}><ChevronRight size={15} /></button>
    </div>
    <div className="flex items-center gap-1">
      <p data-track-status="" className="min-w-0 flex-1 text-[11px] text-dim">
        {good > 1 ? <>Посчитано кадров: {good}{lost > 0 && <span className="text-amber-400/90"> · потеряно {lost}</span>}</> : 'Рамку — на объект и «Весь слой»'}
      </p>
      {track.samples.length > 1 && <button type="button" data-track-reset="" disabled={locked || busy} title="Сбросить посчитанное: рамка останется здесь" onClick={() => resetTrack(video.id, track.id)}
        className="flex h-[22px] w-[22px] items-center justify-center rounded-md text-dim hover:bg-raised hover:text-fg disabled:opacity-40"><RotateCcw size={12} /></button>}
      <button type="button" data-track-remove="" disabled={locked || busy} title={`Удалить «${track.name}»: слои за ней останутся на месте`} onClick={() => removeTrack(video.id, track.id)}
        className="flex h-[22px] w-[22px] items-center justify-center rounded-md text-dim hover:bg-raised hover:text-accent disabled:opacity-40"><Trash2 size={12} /></button>
    </div>
  </div>
}

/** Кто едет за точкой и «Привязать слой» — списком или пипеткой по холсту. */
function Followers({ video, track, locked }: { video: VideoClip; track: VideoTrack; locked: boolean }) {
  const clips = useEditor((s) => s.clips)
  const pick = useTracking((s) => s.pick)
  const followers = followersOf(clips, video.id, track.id)
  const candidates = followCandidates(clips, video.id).filter((c) => !followers.includes(c))
  const picking = pick?.videoId === video.id && pick.trackId === track.id
  return <div className="space-y-1.5" data-track-followers="">
    {followers.length > 0 && <div className="flex flex-wrap items-center gap-1" data-track-attached="">
      <span className="mr-0.5 text-[11px] text-dim">Едут за точкой</span>
      {followers.map((c) => <span key={c.id} data-track-follower={c.id} className="flex h-[22px] items-center gap-1 rounded-md bg-bg pr-0.5 pl-1.5 text-[11px] ring-1 ring-line">
        <span className="h-[7px] w-[7px] rounded-[2px]" style={{ background: c.color }} />
        <span className="max-w-[110px] truncate">{c.name}</span>
        <button type="button" data-track-unfollow={c.id} disabled={locked} title="Отвязать: слой останется, где сейчас" onClick={() => setFollow([c.id], null)}
          className="flex h-[18px] w-[18px] items-center justify-center rounded text-dim hover:text-fg"><X size={11} /></button>
      </span>)}
    </div>}
    <div className="flex items-center gap-1">
      <Select data-track-attach="" aria-label="Привязать слой к точке" disabled={locked || !candidates.length} className="min-w-0 flex-1" value=""
        onChange={(e) => e.target.value && setFollow([e.target.value], { videoId: video.id, trackId: track.id })}>
        <option value="">{candidates.length ? (followers.length ? 'Привязать ещё слой…' : 'Привязать слой…') : 'Нет слоёв для привязки'}</option>
        {candidates.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </Select>
      <button type="button" data-track-pick="" aria-pressed={picking} disabled={locked} title="Выбрать слой на холсте (Esc — отмена)"
        className={cx('flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-md ring-1', picking ? 'bg-accent/20 text-accent ring-accent/70' : 'bg-bg text-muted ring-line hover:text-fg')}
        onClick={() => useTracking.setState({ pick: picking ? null : { videoId: video.id, trackId: track.id } })}><Pipette size={13} /></button>
    </div>
  </div>
}

/** «Держать в кадре»: видео едет и приближается так, что точка стоит в кольце на холсте. */
function ReframeCard({ video }: { video: VideoClip }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, video))
  const rf = video.reframe
  const step = (patch: Partial<Reframe> | null) => { checkpoint(); setReframe(video.id, patch); checkpoint() }
  const pct = (v: number) => `${Math.round(v * 100)}%`
  return <div className="space-y-2.5 border-t border-line pt-3" data-reframe-card="">
    <div data-reframe-toggle="">
      <Toggle row checked={!!rf} disabled={locked} onChange={(on) => step(on ? {} : null)} label="Держать в кадре" hint={rf ? 'Где держать — кольцо на холсте' : 'Видео едет и приближается за точкой'} />
    </div>
    {rf && <>
      {video.tracks.length > 1 && <FieldRow label="Точка">
        <Select data-reframe-track="" aria-label="Точка" disabled={locked} className="w-[140px]" value={rf.trackId ?? ''} onChange={(e) => step({ trackId: e.target.value || null })}>
          {video.tracks.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </Select>
      </FieldRow>}
      <div data-reframe-zoom=""><Slider label="Приблизить" value={rf.zoom} min={1} max={3} step={0.01} defaultValue={1} format={pct} disabled={locked} onChange={(zoom) => setReframe(video.id, { zoom })} /></div>
      <div data-reframe-smooth=""><Slider label="Плавность" value={rf.smooth} min={0} max={1} step={0.01} defaultValue={0.5} format={pct} disabled={locked} onChange={(smooth) => setReframe(video.id, { smooth })} /></div>
      <Disclosure title="Подробно" defaultOpen={false}>
        <div className="space-y-2">
          <div data-reframe-horizontal=""><Toggle row checked={rf.horizontal} disabled={locked} onChange={(horizontal) => step({ horizontal })} label="Только по горизонтали" /></div>
          <div data-reframe-cover=""><Toggle row checked={rf.cover} disabled={locked} onChange={(cover) => step({ cover })} label="Без пустых краёв" /></div>
          <FieldRow label="Где держать">
            <span className="flex items-center gap-1.5">
              <span data-reframe-hold="" className="tabular-nums text-[11.5px] text-muted">{pct(rf.hold[0])} · {pct(rf.hold[1])}</span>
              <button type="button" disabled={locked} onClick={() => step({ hold: [0.5, 0.5] })} className="rounded-md px-1.5 text-[11px] text-muted ring-1 ring-line hover:text-fg disabled:opacity-40">Центр</button>
            </span>
          </FieldRow>
        </div>
      </Disclosure>
    </>}
  </div>
}
