/// Цель и своя область корректирующего слоя. Числа области — обычные свойства прямоугольной маски.
import { useEditor } from '../../store/editor'
import { adjustCandidates, adjustLabel } from '../../lib/adjustScope'
import { setAdjustArea } from '../../lib/maskEdit'
import { maskDefs } from '../../lib/props'
import { effectiveLocked } from '../../lib/tree'
import type { AdjustClip } from '../../lib/types'
import { FieldRow, Select, Disclosure, Toggle } from '../ui/controls'
import { PropLine } from './PropControls'

export function AdjustFields({ clip }: { clip: AdjustClip }) {
  const clips = useEditor((s) => s.clips)
  const update = useEditor((s) => s.updateClip)
  const rows = adjustCandidates(clips, clip)
  const area = clip.masks.find((m) => m.area)
  const locked = effectiveLocked(clips, clip)
  const value = clip.scope === 'track' ? clip.scopeTrack ?? 'missing' : clip.scope
  return <fieldset disabled={locked} className="min-w-0 space-y-2 disabled:opacity-40" data-adjust-fields="">
    <FieldRow label="Действует на">
        <Select id={`scope-${clip.id}`} data-adjust-scope="" value={value} onChange={(e) => {
          const v = e.target.value
          update(clip.id, v === 'all' || v === 'below' ? { scope: v, scopeTrack: null } : { scope: 'track', scopeTrack: v })
        }} className="w-[140px]">
          <option value="all">Всё ниже</option>
          <option value="below">Слой ниже</option>
          {clip.scope === 'track' && !rows.some((r) => r.id === clip.scopeTrack) && <option value={value} disabled>Слой удалён</option>}
          {rows.map((r) => <option key={r.id} value={r.id}>{r.clips.find((c) => c.parent === clip.parent)?.name ?? r.clips[0].name}</option>)}
        </Select>
    </FieldRow>
    <div data-adjust-area=""><Toggle row label="Своя область" checked={clip.area} onChange={(on) => setAdjustArea(clip.id, on)} /></div>
    {clip.area && area && <Disclosure title="Параметры области" defaultOpen={false}>
      {maskDefs(area).filter((d) => ['center', 'size', 'roundness', 'rotation', 'feather'].includes(d.path.split('.').at(-1)!)).map((d) => <div key={d.path} className="min-h-7"><PropLine clipId={clip.id} path={d.path} variant="inspector" /></div>)}
    </Disclosure>}
    <p className="text-[10.5px] leading-snug text-dim">{clip.scope === 'all' ? 'Эффекты действуют на всё, что под этим слоем.' : clip.scope === 'below' ? 'Эффекты действуют на ближайшую строку с картинкой ниже.' : `Эффекты действуют на «${adjustLabel(clips, clip)}».`} В свободном виде не применяются.</p>
  </fieldset>
}
