/// «Следовать за» в «Трансформе» любого слоя: выбрать точку слежения из видео проекта — слой едет за ней с этого
/// кадра без прыжка. «Повторять»: масштаб и поворот — по отдельности, место повторяется всегда. Под включённым —
/// «Сила»: трекер намерил не так, как хочется, — слой растёт или поворачивается сильнее или слабее.
/// Строки нет, пока в проекте нет ни одной точки.
import { TbCurrentLocation } from '../ui/icons'
import { useEditor } from '../../store/editor'
import { allTracks, followCandidates, setFollow, setFollowAmount, setFollowRepeat, trackColor } from '../../lib/tracking'
import { selectedClips } from '../../lib/selection'
import { effectiveLocked } from '../../lib/tree'
import type { Clip } from '../../lib/types'
import { FieldRow, Select, Slider, cx } from '../ui/controls'

export function FollowField({ clip }: { clip: Clip }) {
  const clips = useEditor((s) => s.clips)
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const points = allTracks(clips).filter((p) => p.video.id !== clip.id && followCandidates(clips, p.video.id).some((c) => c.id === clip.id))
  const f = clip.follow
  if (!points.length && !f) return null
  const value = f ? `${f.videoId}|${f.trackId}` : ''
  const ids = () => selectedClips(clip.id).map((c) => c.id)
  return <div data-follow-field="" className="space-y-1">
    <FieldRow label="Следовать за">
      <span className="flex min-w-0 items-center gap-1.5">
        {f && <TbCurrentLocation size={12} className="shrink-0" style={{ color: trackColor(points.find((p) => p.video.id === f.videoId)?.video.tracks.findIndex((t) => t.id === f.trackId) ?? 0) }} />}
        <Select data-follow-select="" aria-label="Следовать за точкой" disabled={locked} className="w-[170px]" value={value}
          onChange={(e) => {
            const [videoId, trackId] = e.target.value.split('|')
            setFollow(ids(), e.target.value ? { videoId, trackId } : null)
          }}>
          <option value="">Нет</option>
          {points.map((p) => <option key={`${p.video.id}|${p.track.id}`} value={`${p.video.id}|${p.track.id}`}>{p.track.name} · {p.video.name}</option>)}
        </Select>
      </span>
    </FieldRow>
    {f && <FieldRow label="Повторять">
      <span className="flex gap-1" data-follow-repeat="">
        {([['scale', 'Масштаб', 'Слой растёт и уменьшается вместе с объектом'], ['rotate', 'Поворот', 'Слой поворачивается вместе с объектом']] as const).map(([key, label, title]) =>
          <button key={key} type="button" data-follow-toggle={key} aria-pressed={f[key]} disabled={locked} title={title} onClick={() => setFollowRepeat(ids(), { [key]: !f[key] })}
            className={cx('h-[24px] rounded-md px-2.5 text-[11.5px] ring-1 transition-colors disabled:opacity-40', f[key] ? 'bg-accent/15 text-fg ring-accent/60' : 'text-muted ring-line hover:text-fg')}>{label}</button>)}
      </span>
    </FieldRow>}
    {f?.scale && <div data-follow-amount="scale">
      <Slider label="Сила масштаба" value={f.scaleAmt} min={0} max={3} step={0.01} defaultValue={1} format={(v) => `${Math.round(v * 100)}%`} disabled={locked} onChange={(scaleAmt) => setFollowAmount(ids(), { scaleAmt })} />
    </div>}
    {f?.scale && <div data-follow-amount="dist">
      <Slider label="Отлёт от точки" value={f.distAmt} min={0} max={1} step={0.01} defaultValue={1} format={(v) => `${Math.round(v * 100)}%`} disabled={locked} onChange={(distAmt) => setFollowAmount(ids(), { distAmt })} />
    </div>}
    {f?.rotate && <div data-follow-amount="rotate">
      <Slider label="Сила поворота" value={f.rotateAmt} min={0} max={3} step={0.01} defaultValue={1} format={(v) => `${Math.round(v * 100)}%`} disabled={locked} onChange={(rotateAmt) => setFollowAmount(ids(), { rotateAmt })} />
    </div>}
  </div>
}
