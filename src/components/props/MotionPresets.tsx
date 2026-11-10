/// Готовые варианты движения рисунка: ряд кнопок над числами группы «Движение». Запись через writeProp: со включённым секундомером
/// встаёт ключ, все значения — один шаг отмены. Подсвечен вариант, с чьими значениями совпадает кадр под плейхедом.
import { writeProp } from '../../lib/keys'
import { fxPath } from '../../lib/props'
import { effectiveLocked } from '../../lib/tree'
import type { Clip, Effect } from '../../lib/types'
import { MOTION_PARAMS, MOTION_PRESET_KEYS, MOTION_PRESETS } from '../../render/effects/motion'
import { useEditor } from '../../store/editor'
import { cx } from '../ui/controls'
import { usePropValue } from './PropControls'

const DEFS = Object.fromEntries(MOTION_PARAMS.map((p) => [p.key, p.def as number]))
const target = (i: number) => Object.fromEntries(MOTION_PRESET_KEYS.map((k) => [k, MOTION_PRESETS[i].values[k] ?? DEFS[k]]))

export function MotionPresets({ clip, effect }: { clip: Clip; effect: Effect }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const values: Record<string, number> = {}
  // Число ключей постоянно: хуки в цикле по неизменному списку
  for (const k of MOTION_PRESET_KEYS) values[k] = usePropValue(clip, fxPath(effect.type, effect.id, k)) as number
  const current = MOTION_PRESETS.findIndex((_, i) => Object.entries(target(i)).every(([k, v]) => Math.abs(values[k] - v) < 1e-9))
  const pick = (i: number) => {
    for (const [k, v] of Object.entries(target(i))) if (Math.abs(values[k] - v) >= 1e-9) writeProp(clip.id, fxPath(effect.type, effect.id, k), v)
  }
  return (
    <div className="mb-1 flex h-[26px] items-center pl-[19px]">
      <div className="flex min-w-0 flex-1 rounded-md bg-bg/60 p-0.5 ring-1 ring-line">
        {MOTION_PRESETS.map((p, i) => (
          <button
            key={p.label}
            type="button"
            data-motion-preset={p.label}
            aria-pressed={current === i}
            disabled={locked}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(i)}
            className={cx(
              'h-[20px] flex-auto rounded-[5px] px-1 text-[11px] whitespace-nowrap transition-colors disabled:opacity-40',
              current === i ? 'bg-hover text-fg ring-1 ring-line-strong' : 'text-muted hover:text-fg',
            )}
          >
            {p.label}
          </button>
        ))}
      </div>
    </div>
  )
}
