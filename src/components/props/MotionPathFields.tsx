/// Траектория рядом с трансформом: один жест рисования или выбор видимой линии.
import { Crosshair, PenTool, Spline } from 'lucide-react'
import { useEditor } from '../../store/editor'
import { bindMotionLine, motionTargets, patchFollow, startMotionPath } from '../../lib/motionPathActions'
import { selectedClips } from '../../lib/selection'
import { effectiveLocked } from '../../lib/tree'
import type { Clip } from '../../lib/types'
import { Disclosure, FieldRow, Select, Toggle } from '../ui/controls'
import { PropLine } from './PropControls'

export function MotionPathFields({ clip }: { clip: Clip }) {
  const clips = useEditor(s => s.clips), selection = useEditor(s => s.selection)
  const free = useEditor(s => s.space.mode !== 'frame')
  const locked = effectiveLocked(clips, clip)
  const targets = motionTargets(clips, selection.includes(clip.id) ? selectedClips(clip.id).map(c => c.id) : [clip.id])
  const f = clip.followPath, following = f?.onLine && clips.some(c => c.id === clip.link && c.kind === 'line')
  return <fieldset data-motion-path="" className="min-w-0 space-y-1 border-t border-line pt-2" disabled={locked}>
    <div className="flex gap-1">
      <button type="button" data-draw-path="" disabled={free} className="flex h-7 flex-1 items-center justify-center gap-1.5 rounded bg-raised px-2 text-[11px] ring-1 ring-line enabled:hover:bg-hover disabled:opacity-40" onClick={() => startMotionPath(clip.id, 'free')}><Spline size={13} />Нарисовать путь</button>
      <button type="button" data-draw-path-pen="" disabled={free} title="Нарисовать путь пером" className="flex h-7 w-7 items-center justify-center rounded text-muted enabled:hover:bg-hover disabled:opacity-40" onClick={() => startMotionPath(clip.id, 'pen')}><PenTool size={13} /></button>
    </div>
    <FieldRow label="По линии">
      <Select data-motion-line="" aria-label="По линии" className="w-[140px]" value={following ? clip.link! : ''} onChange={e => bindMotionLine(clip.id, e.target.value || null)}>
        <option value="">Нет</option>{targets.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </Select>
      <button type="button" data-motion-pick="" disabled={free || !targets.length} title="Выбрать линию на холсте" className="flex h-6 w-6 items-center justify-center rounded text-muted enabled:hover:bg-hover disabled:opacity-40" onClick={() => startMotionPath(clip.id, 'pick')}><Crosshair size={13} /></button>
    </FieldRow>
    {following && <>
      {!f.end && <PropLine clipId={clip.id} path="pathProgress" variant="inspector" />}
      <Toggle row label="За концом прорисовки" checked={f.end} onChange={end => patchFollow(clip.id, { end })} />
      <Disclosure title="Интервал" defaultOpen={selection.length > 1}>
        <FieldRow label="Единицы"><Select data-motion-spacing="" aria-label="Единицы интервала" className="w-[140px]" value={f.spacing} onChange={e => patchFollow(clip.id, { spacing: e.target.value as 'path' | 'seconds' })}><option value="path">Доля пути</option><option value="seconds">Секунды</option></Select></FieldRow>
        <PropLine clipId={clip.id} path={f.spacing === 'seconds' ? 'followDelay' : 'followGap'} variant="inspector" />
      </Disclosure>
    </>}
    <Toggle row label="Поворачивать по ходу" checked={f?.orient ?? false} onChange={orient => patchFollow(clip.id, { orient })} />
    {f?.orient && <PropLine clipId={clip.id} path="followNose" variant="inspector" />}
  </fieldset>
}
