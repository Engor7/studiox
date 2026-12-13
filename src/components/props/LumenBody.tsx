/// Карточка «Светового сгиба»: края — один ряд из четырёх кнопок, включаются по отдельности и вместе; остальное — из описания.
import type { ReactNode } from 'react'
import { useEditor } from '../../store/editor'
import { fxPath } from '../../lib/props'
import { effectiveLocked } from '../../lib/tree'
import { writeSelectedProp } from '../../lib/selectionActions'
import { batchHistory } from '../../lib/history'
import { LUMEN_SIDES } from '../../render/effects/lumen'
import { REVEAL_PARAMS } from '../../render/effects/reveal'
import type { Clip, Effect } from '../../lib/types'
import { cx, FieldRow, SEG_SM, SEG_OFF, SEG_ON } from '../ui/controls'
import { EffectParams } from './EffectParams'
import { PropLine, usePropValue } from './PropControls'

// Каждое нажатие — свой шаг отмены, даже быстрые нажатия подряд
/** Рамка слоя, выбранный край — толстой светлой линией */
const EDGE: Record<string, [number, number, number, number]> = { bottom: [2.5, 11.5, 11.5, 11.5], top: [2.5, 2.5, 11.5, 2.5], left: [2.5, 2.5, 2.5, 11.5], right: [11.5, 2.5, 11.5, 11.5] }

function SideButton({ clip, effect, side, label, locked }: { clip: Clip; effect: Effect; side: string; label: string; locked: boolean }) {
  const path = fxPath('lumen', effect.id, side)
  const on = (usePropValue(clip, path) as number) >= 0.5
  const [x1, y1, x2, y2] = EDGE[side]
  return (
    <button type="button" data-lumen-side={side} aria-pressed={on} disabled={locked} title={`${label}: ${on ? 'выключить' : 'включить'}`}
      onMouseDown={(e) => e.preventDefault()} onClick={() => batchHistory(() => writeSelectedProp(clip.id, path, on ? 0 : 1))}
      className={cx('flex h-[20px] w-[30px] items-center justify-center transition-colors', on ? SEG_ON : SEG_OFF)}>
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
        <rect x="2.5" y="2.5" width="9" height="9" rx="1" stroke="currentColor" strokeOpacity="0.4" />
        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
    </button>
  )
}

// Сила и края — сверху своими строками; «Переход» карточка эффекта добавляет сама, после своих строк
const SKIP = ['amount', ...[...LUMEN_SIDES, ...REVEAL_PARAMS].map((p) => p.key)]

export function LumenBody({ clip, effect }: { clip: Clip; effect: Effect; children?: ReactNode }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  return <>
    <div className="min-h-[28px]"><PropLine clipId={clip.id} path={fxPath('lumen', effect.id, 'amount')} variant="inspector" /></div>
    <FieldRow label="Края" property title="Какие края загибаются в свет: можно несколько сразу">
      <div data-lumen-sides="" className={cx('flex gap-0.5', SEG_SM)}>
        {LUMEN_SIDES.map((s) => <SideButton key={s.key} clip={clip} effect={effect} side={s.key} label={s.label} locked={locked} />)}
      </div>
    </FieldRow>
    <EffectParams clip={clip} effect={effect} skip={SKIP} />
  </>
}
