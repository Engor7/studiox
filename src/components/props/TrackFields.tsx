/// «Трекинг» в инспекторе видео, Null «Трек» и «Камера»: отследить точку, считать вперёд, назад или весь слой, ход
/// расчёта со «Стоп», «Сбросить» посчитанное, сглаживание и «Прикрепить слой» — из списка или пипеткой по холсту. Ниже — «Камера за объектом»:
/// видео едет так, что трек держится в точке кадра. «Масштаб и поворот» — вторая рамка; выбора опоры нет: прикреплённый
/// слой едет одинаково при любой опоре, выбор только путал. Последней — «Стабилизировать»: анализ с ходом и «Стоп»,
/// затем режим, плавность и увеличение без нового анализа.
import { ChevronLeft, ChevronRight, ChevronsLeftRight, Crosshair, Pipette, RotateCcw, Square, Trash2, Vibrate, Video, X } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { activeTrack, addTrack, attachCandidates, attachToTrack, attachedTo, resetTrack, runTrack, setTrackOptions, setTrackScaleRotate, stopTrack, tracksOf, useTracking } from '../../lib/tracking'
import { trackStatus } from '../../lib/trackKeys'
import { activeCamera, addCamera, defaultTrack, isCamera, setCameraOptions } from '../../lib/followCamera'
import { removeClip } from '../../lib/edit'
import { removeStab, setStabOptions, stabInfo, stabTripodHere, stabilize, stopStab, useStab } from '../../lib/stabilize'
import { STRONG_ZOOM } from '../../lib/stabPath'
import { currentFrame } from '../../lib/tracking'
import { checkpoint } from '../../lib/history'
import { effectiveLocked } from '../../lib/tree'
import type { Clip, NullClip, NullTrack, VideoClip } from '../../lib/types'
import { Button, FieldRow, ProgressBar, Segmented, Select, Slider, Toggle, cx } from '../ui/controls'

export function TrackFields({ clip }: { clip: Clip }) {
  const clips = useEditor((s) => s.clips)
  const selection = useEditor((s) => s.selection)
  const active = useTracking((s) => s.active)
  const nul = activeTrack(clips, selection, active)
  const videoId = clip.kind === 'video' ? clip.id : isCamera(clip) ? clip.camera.videoId : nul?.tracker.clipId
  const video = clips.find((c): c is VideoClip => c.id === videoId && c.kind === 'video')
  if (!video) return null
  return <div className="space-y-3">
    {!isCamera(clip) && <TrackCard clip={clip} video={video} />}
    {(clip.kind === 'video' || isCamera(clip)) && <CameraCard video={video} />}
    {clip.kind === 'video' && <div className="border-t border-line pt-3"><StabCard video={video} /></div>}
  </div>
}

function TrackCard({ clip, video }: { clip: Clip; video: VideoClip }) {
  const clips = useEditor((s) => s.clips)
  const selection = useEditor((s) => s.selection)
  const active = useTracking((s) => s.active)
  const run = useTracking((s) => s.run)
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const nul = activeTrack(clips, selection, active)
  const videoId = video.id
  const list = tracksOf(clips, videoId)
  const busy = !!run
  if (!nul) return <Button data-track-point="" disabled={locked} className="w-full" onClick={() => addTrack(videoId)}><Crosshair size={14} /> Отследить точку</Button>
  return <div className="space-y-2.5" data-track-card={nul.id}>
    <div className="flex items-center gap-1.5">
      {list.length > 1 ? <Select data-track-select="" aria-label="Трек" className="min-w-0 flex-1" value={nul.id} onChange={(e) => useTracking.setState((s) => ({ active: { ...s.active, [videoId]: e.target.value } }))}>
        {list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </Select> : <span className="min-w-0 flex-1 truncate text-[12px] font-medium">{nul.name}</span>}
      <button type="button" data-track-point="" disabled={locked || busy} title="Ещё одна точка: новый Null «Трек»" onClick={() => addTrack(videoId)}
        className="flex h-[26px] items-center gap-1 rounded-md px-2 text-[11.5px] text-muted ring-1 ring-line hover:text-fg disabled:opacity-40"><Crosshair size={12} /> Ещё точка</button>
    </div>
    <PointCard nul={nul} locked={locked} />
    <Attach nul={nul} locked={locked} />
  </div>
}

function PointCard({ nul, locked }: { nul: NullClip & { tracker: NullTrack }; locked: boolean }) {
  const assets = useEditor((s) => s.assets)
  const video = useEditor((s) => s.clips.find((c) => c.id === nul.tracker.clipId))
  const run = useTracking((s) => s.run)
  const asset = video?.kind === 'video' ? assets[video.assetId] : undefined
  const status = asset?.kind === 'video' ? trackStatus(nul.tracker, asset.frameTimes) : []
  const good = status.filter((s) => s === 'good').length, lost = status.filter((s) => s === 'lost').length
  const running = run?.nullId === nul.id
  const busy = !!run
  const two = nul.tracker.boxes.length > 1
  return <>
    <div data-track-similarity="">
      <Toggle row checked={two} disabled={locked || busy} onChange={(on) => setTrackScaleRotate(nul.id, on)} label="Масштаб и поворот"
        hint={two ? 'Рамки 1 и 2 — на две детали одного объекта, подальше друг от друга: прикреплённое растёт и поворачивается вместе с ним'
          : 'Объект приближается или поворачивается? Включи — появится вторая рамка'} />
    </div>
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
    </div> : <div className="flex items-center gap-2">
      <p data-track-status="" className="min-w-0 flex-1 text-[11px] text-dim">
        {good > 1 ? <>Посчитано кадров: {good}{lost > 0 && <span className="text-amber-400/90"> · потеряно: {lost}</span>}</> : two ? 'Поставь рамки 1 и 2 на детали объекта и нажми «Весь слой»' : 'Поставь рамку на деталь и нажми «Весь слой»'}
      </p>
      {nul.tracker.samples.length > 1 && <button type="button" data-track-reset="" disabled={locked} title="Убрать посчитанное: рамка остаётся здесь, ставь её на другую деталь и считай заново" onClick={() => resetTrack(nul.id)}
        className="flex h-[22px] shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] text-muted ring-1 ring-line hover:text-fg disabled:opacity-40"><RotateCcw size={11} /> Сбросить</button>}
    </div>}
    <div data-track-smooth="">
      <Slider label="Сгладить трек" value={nul.tracker.smooth} min={0} max={1} step={0.01} format={(v) => `${Math.round(v * 100)}%`} disabled={locked} onChange={(smooth) => setTrackOptions(nul.id, { smooth })} />
    </div>
  </>
}

/** «Прикрепить слой» к треку: списком или пипеткой по холсту. */
function Attach({ nul, locked }: { nul: NullClip & { tracker: NullTrack }; locked: boolean }) {
  const clips = useEditor((s) => s.clips)
  const pick = useTracking((s) => s.pick)
  const candidates = attachCandidates(clips, nul.id)
  const attached = attachedTo(clips, nul.id)
  return <>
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
  </>
}

/** «Камера за объектом»; когда камера есть — её настройки. */
function CameraCard({ video }: { video: VideoClip }) {
  const clips = useEditor((s) => s.clips)
  const selection = useEditor((s) => s.selection)
  const active = useTracking((s) => s.active)
  const locked = useEditor((s) => effectiveLocked(s.clips, video))
  const cam = activeCamera(clips, selection) ?? activeCamera(clips, [video.id])
  const tracks = tracksOf(clips, video.id)
  const busy = !!useTracking((s) => s.run)
  if (!cam) return tracks.length ? <div className="border-t border-line pt-3">
    <Button data-follow-camera="" disabled={locked || busy} className="w-full" title="Видео двигается так, что трек держится в точке кадра"
      onClick={() => addCamera(video.id, defaultTrack(video.id, active[video.id]))}><Video size={14} /> Камера за объектом</Button>
  </div> : null
  const c = cam.camera
  const set = (patch: Partial<typeof c>) => setCameraOptions(cam.id, patch)
  return <div className="space-y-2.5 border-t border-line pt-3" data-camera-card={cam.id}>
    <div className="flex items-center gap-1.5">
      <Video size={13} className="text-muted" />
      <span className="min-w-0 flex-1 truncate text-[12px] font-medium">{cam.name}</span>
      <button type="button" data-camera-remove="" disabled={locked} title="Убрать камеру: видео вернётся на прежнее место" onClick={() => { checkpoint(); removeClip(cam.id); checkpoint() }}
        className="flex h-[24px] w-[24px] items-center justify-center rounded-md text-muted ring-1 ring-line hover:text-accent disabled:opacity-40"><Trash2 size={12} /></button>
    </div>
    <FieldRow label="Трек">
      <Select data-camera-track="" aria-label="Трек камеры" disabled={locked} className="w-[160px]" value={c.trackId ?? ''} onChange={(e) => set({ trackId: e.target.value || null })}>
        {tracks.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        <option value="">Середина видео</option>
      </Select>
    </FieldRow>
    <FieldRow label="Где держать">
      <span className="flex items-center gap-1.5">
        <span data-camera-hold="" className="tabular-nums text-[11.5px] text-muted">{Math.round(c.hold[0] * 100)}% · {Math.round(c.hold[1] * 100)}%</span>
        <button type="button" disabled={locked} title="В середину кадра" onClick={() => { checkpoint(); set({ hold: [0.5, 0.5] }); checkpoint() }}
          className="rounded-md px-1.5 text-[11px] text-muted ring-1 ring-line hover:text-fg disabled:opacity-40">Центр</button>
      </span>
    </FieldRow>
    <div data-camera-smooth="">
      <Slider label="Плавность" value={c.smooth} min={0} max={1} step={0.01} defaultValue={0.5} format={(v) => `${Math.round(v * 100)}%`} disabled={locked} onChange={(smooth) => set({ smooth })} />
    </div>
    <div data-camera-zoom="">
      <Slider label="Приблизить" value={c.zoom} min={1} max={3} step={0.01} defaultValue={1} format={(v) => `${Math.round(v * 100)}%`} disabled={locked} onChange={(zoom) => set({ zoom })} />
    </div>
    <div data-camera-cover="">
      <Toggle row checked={c.cover} disabled={locked} onChange={(cover) => { checkpoint(); set({ cover }); checkpoint() }} label="Без пустых краёв" hint="Кадр не выезжает за край видео: камера упирается в край" />
    </div>
    <div data-camera-horizontal="">
      <Toggle row checked={c.horizontal} disabled={locked} onChange={(horizontal) => { checkpoint(); set({ horizontal }); checkpoint() }} label="Только по горизонтали" />
    </div>
  </div>
}

/**
 * «Стабилизировать»: анализ с ходом и «Стоп»; потом — компактно: режим, плавность, поворот. Увеличение — тихой
 * цифрой в шапке; предупреждение и «Допустить края» — только при сильной тряске.
 */
function StabCard({ video }: { video: VideoClip }) {
  const run = useStab((s) => s.run)
  const time = useEditor((s) => s.time)
  const asset = useEditor((s) => s.assets[video.assetId])
  const locked = useEditor((s) => effectiveLocked(s.clips, video))
  const busy = !!useTracking((s) => s.run)
  if (run?.videoId === video.id) return <div className="space-y-1.5" data-stab-progress="">
    <div className="flex items-center gap-2 text-[11.5px]">
      <span className="tabular-nums text-muted" data-stab-frame="">Анализ движения · {run.frame} из {run.total}</span>
      <button type="button" data-stab-stop="" onClick={stopStab} className="ml-auto flex h-[22px] items-center gap-1 rounded-md px-2 text-[11px] text-muted ring-1 ring-line hover:text-fg"><Square size={9} fill="currentColor" /> Стоп</button>
    </div>
    <ProgressBar value={run.frame / Math.max(1, run.total)} />
  </div>
  const st = video.stab
  if (!st) return <Button data-stabilize="" disabled={locked || busy || !!run} className="w-full" title="Убрать тряску: кадр станет ровным, как с гимбала"
    onClick={() => stabilize(video.id)}><Vibrate size={14} /> Стабилизировать</Button>
  const id = video.id
  const step = (patch: Partial<typeof st>) => { checkpoint(); setStabOptions(id, patch); checkpoint() }
  const info = stabInfo(video)
  const strong = !!info && info.need > STRONG_ZOOM
  const pct = (v: number) => `${Math.round(v * 100)}%`
  const here = asset?.kind === 'video' ? currentFrame(video, asset, time) : null
  const offRef = st.mode === 'tripod' && here && Math.abs(here.t - st.ref) > 1e-3
  return <div className={cx('space-y-2.5', locked && 'pointer-events-none opacity-50')} data-stab-card="">
    <div className="flex items-center gap-1.5">
      <Vibrate size={13} className="text-accent" />
      <span className="text-[12px] font-medium">Стабилизация</span>
      {info && <span data-stab-zoom="" title="Увеличение, чтобы по краям не было пустоты" className="tabular-nums text-[11px] text-dim">{pct(info.zoom)}</span>}
      <button type="button" data-stab-remove="" title="Убрать стабилизацию: видео снова как снято" onClick={() => removeStab(id)}
        className="ml-auto flex h-[22px] w-[22px] items-center justify-center rounded-md text-dim hover:bg-raised hover:text-fg"><X size={13} /></button>
    </div>
    <div data-stab-mode={st.mode}>
      <Segmented size="sm" value={st.mode} onChange={(mode) => mode === 'tripod' ? (checkpoint(), stabTripodHere(id), checkpoint()) : step({ mode })} options={[
        { value: 'smooth', label: 'Плавно', title: 'Тряска уходит, задуманное движение камеры остаётся' },
        { value: 'tripod', label: 'Штатив', title: 'Кадр стоит на месте — для съёмки, где камера должна стоять: говорящая голова, предметка' },
      ]} />
    </div>
    {st.mode === 'smooth'
      ? <div data-stab-smooth=""><Slider label="Плавность" value={st.smooth} min={0} max={1} step={0.01} defaultValue={0.5} format={pct} onChange={(smooth) => setStabOptions(id, { smooth })} /></div>
      : offRef && <button type="button" data-stab-ref="" onClick={() => { checkpoint(); stabTripodHere(id); checkpoint() }}
        className="text-[11px] text-dim underline decoration-line underline-offset-2 hover:text-fg">Держать кадр, как на этом</button>}
    <div data-stab-rotate=""><Toggle row checked={st.rotate} onChange={(rotate) => step({ rotate })} label="Гасить повороты" /></div>
    {(strong || st.edges) && <div className="space-y-1.5 rounded-md bg-amber-400/[0.06] px-2.5 py-2 ring-1 ring-amber-400/20" data-stab-strong="">
      <p data-stab-status="" className="text-[11px] text-amber-300/90">
        {st.mode === 'tripod' ? 'Камера движется — «Штатив» сильно увеличивает кадр. Здесь лучше «Плавно»' : 'Сильная тряска — кадр сильно увеличен'}
      </p>
      <div data-stab-edges=""><Toggle row checked={st.edges} onChange={(edges) => step({ edges })} label="Меньше увеличения, допустить края" /></div>
    </div>}
  </div>
}
