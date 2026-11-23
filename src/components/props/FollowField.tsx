/// «Следовать за» в «Трансформе» любого слоя: выбрать точку слежения из видео проекта — слой едет за ней с этого
/// кадра без прыжка. «Повторять масштаб и поворот» — слой ещё растёт и поворачивается вместе с объектом.
/// Строки нет, пока в проекте нет ни одной точки.
import { Crosshair } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { allTracks, followCandidates, setFollow, setFollowScale, trackColor } from '../../lib/tracking'
import { selectedClips } from '../../lib/selection'
import { effectiveLocked } from '../../lib/tree'
import type { Clip } from '../../lib/types'
import { FieldRow, Select, Toggle } from '../ui/controls'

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
        {f && <Crosshair size={12} className="shrink-0" style={{ color: trackColor(points.find((p) => p.video.id === f.videoId)?.video.tracks.findIndex((t) => t.id === f.trackId) ?? 0) }} />}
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
    {f && <div data-follow-scale="">
      <Toggle row checked={f.scale} disabled={locked} onChange={(on) => setFollowScale(ids(), on)} label="Повторять масштаб и поворот" />
    </div>}
  </div>
}
