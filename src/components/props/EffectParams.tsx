/// Общие строки параметров и связь форм виньеток для стандартных и собственных карточек.
import { isDynamic } from '../../lib/behaviors'
import { setVignetteLink } from '../../lib/effects'
import { shownFxDefs, type PropDef } from '../../lib/props'
import { useEditor } from '../../store/editor'
import { effectiveLocked } from '../../lib/tree'
import { effectDef } from '../../render/effects'
import type { Clip, Effect } from '../../lib/types'
import { FieldRow, Select, Disclosure } from '../ui/controls'
import { MotionPresets } from './MotionPresets'
import { PropLine } from './PropControls'

export function ParamRows({ clip, defs }: { clip: Clip; defs: PropDef[] }) {
  return defs.map((d) => (
    <div key={d.path} className="min-h-[28px]">
      <PropLine clipId={clip.id} path={d.path} variant="inspector" />
    </div>
  ))
}

/** Значение отличается от начального или анимировано: такую группу не сворачивать. */
function isChanged(clip: Clip, d: PropDef) {
  const p = clip.props[d.path]
  return !!p && (isDynamic(p) || JSON.stringify(p.v) !== JSON.stringify(d.def))
}

/** Параметры подряд с одной группой — под одним подзаголовком. */
function groupParams(defs: PropDef[]) {
  const parts: { group?: string; defs: PropDef[] }[] = []
  for (const d of defs) {
    const last = parts[parts.length - 1]
    if (last && last.group === d.group) last.defs.push(d)
    else parts.push({ group: d.group, defs: [d] })
  }
  return parts
}

/** only — одна группа: у собственных карточек остальные параметры свои, а общий «Переход» нет. */
export function EffectParams({ clip, effect, only }: { clip: Clip; effect: Effect; only?: string }) {
  return groupParams(shownFxDefs(clip, effect).filter((d) => !only || d.group === only)).map((part) =>
    part.group ? (
      <Disclosure key={part.group} title={part.group} defaultOpen={!part.defs[0].closed || part.defs.some((d) => isChanged(clip, d))}>
        {part.group === 'Форма виньетки' && <VignetteLink clip={clip} effect={effect} />}
        {part.group === 'Движение' && <MotionPresets clip={clip} effect={effect} />}
        <ParamRows clip={clip} defs={part.defs} />
      </Disclosure>
    ) : <ParamRows key={part.defs[0].path} clip={clip} defs={part.defs} />,
  )
}

export function VignetteLink({ clip, effect }: { clip: Clip; effect: Effect }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const candidates = clip.effects.filter((e) => effectDef(e.type)?.canvas?.vignette)
  if (candidates.length < 2) return null
  return (
    <FieldRow property label="Форма">
        <Select data-vignette-link={effect.id} aria-label="Форма виньетки" value={effect.vignetteFrom ?? ''} disabled={locked} onChange={(e) => setVignetteLink(clip.id, effect.id, e.target.value || null)} className="w-[140px]">
          <option value="">Своя</option>
          {candidates.filter((e) => e.id !== effect.id && !e.vignetteFrom).map((e) => <option key={e.id} value={e.id}>Как у «{effectDef(e.type)?.name}»</option>)}
        </Select>
    </FieldRow>
  )
}
