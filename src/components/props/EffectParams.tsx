/// Общие строки параметров и связь форм виньеток для стандартных и собственных карточек.
import { isDynamic } from '../../lib/behaviors'
import { ChevronDown } from 'lucide-react'
import { setVignetteLink } from '../../lib/effects'
import { shownFxDefs, type PropDef } from '../../lib/props'
import { useEditor } from '../../store/editor'
import { effectiveLocked } from '../../lib/tree'
import { effectDef } from '../../render/effects'
import type { Clip, Effect } from '../../lib/types'
import { SubGroup } from '../ui/controls'
import { MotionPresets } from './MotionPresets'
import { PropLine } from './PropControls'

export function ParamRows({ clip, defs }: { clip: Clip; defs: PropDef[] }) {
  return defs.map((d) => (
    <div key={d.path} className="h-[28px]">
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
      <SubGroup key={part.group} title={part.group} defaultOpen={!part.defs[0].closed || part.defs.some((d) => isChanged(clip, d))}>
        {part.group === 'Форма виньетки' && <VignetteLink clip={clip} effect={effect} />}
        {part.group === 'Движение' && <MotionPresets clip={clip} effect={effect} />}
        <ParamRows clip={clip} defs={part.defs} />
      </SubGroup>
    ) : <ParamRows key={part.defs[0].path} clip={clip} defs={part.defs} />,
  )
}

export function VignetteLink({ clip, effect }: { clip: Clip; effect: Effect }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const candidates = clip.effects.filter((e) => effectDef(e.type)?.canvas?.vignette)
  if (candidates.length < 2) return null
  return (
    <div className="flex h-[28px] items-center gap-2 pl-[19px] text-[12px]">
      <span className="shrink-0 text-fg/90">Форма</span>
      <div className="relative min-w-0 flex-1">
        <select data-vignette-link={effect.id} aria-label="Форма виньетки" value={effect.vignetteFrom ?? ''} disabled={locked} onChange={(e) => setVignetteLink(clip.id, effect.id, e.target.value || null)} className="h-[22px] w-full appearance-none truncate rounded-md bg-bg pr-5 pl-1.5 text-[11.5px] ring-1 ring-line outline-none focus:ring-accent/60 disabled:opacity-40">
          <option value="">Своя</option>
          {candidates.filter((e) => e.id !== effect.id && !e.vignetteFrom).map((e) => <option key={e.id} value={e.id}>Как у «{effectDef(e.type)?.name}»</option>)}
        </select>
        <ChevronDown size={12} className="pointer-events-none absolute top-1/2 right-1 -translate-y-1/2 text-dim" />
      </div>
    </div>
  )
}
