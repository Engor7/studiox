/// Готовые варианты движения рисунка: ряд кнопок над числами группы «Движение». Запись через writeProp: со включённым секундомером
/// встаёт ключ, все значения — один шаг отмены. Подсвечен вариант, с чьими значениями совпадает кадр под плейхедом.
import { writeSelectedProp } from '../../lib/selectionActions'
import { fxPath, shownFxValues } from '../../lib/props'
import { effectiveLocked } from '../../lib/tree'
import type { Clip, Effect } from '../../lib/types'
import { effectMotionPresets } from '../../lib/effectMotion'
import { useEditor } from '../../store/editor'
import { cx, SEG_SM, SEG_ON, SEG_OFF } from '../ui/controls'
import { usePropValue } from './PropControls'

export { hasMotionPresets } from '../../lib/effectMotion'

export function MotionPresets({ clip, effect }: { clip: Clip; effect: Effect }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const { keys, presets, row } = effectMotionPresets(effect.type)
  const values: Record<string, number> = {}
  // Число ключей постоянно: хуки в цикле по неизменному для типа эффекта списку
  for (const k of keys) values[k] = usePropValue(clip, fxPath(effect.type, effect.id, k)) as number
  const current = presets.findIndex((p) => Object.entries(p.values).every(([k, v]) => Math.abs(values[k] - v) < 1e-9))
  const pick = (i: number) => {
    for (const [k, v] of Object.entries(presets[i].values)) writeSelectedProp(clip.id, fxPath(effect.type, effect.id, k), v)
  }
  if (row?.when && !row.when(shownFxValues(clip, effect))) return null
  return (
    <div className="mb-1 flex h-[26px] min-w-0 items-center">
      <div className={cx('flex min-w-0 flex-1 gap-0.5', SEG_SM)}>
        {presets.map((p, i) => (
          <button
            key={p.label}
            title={p.label}
            type="button"
            data-motion-preset={p.label}
            aria-pressed={current === i}
            disabled={locked}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(i)}
            className={cx(
              'h-[20px] min-w-0 flex-auto truncate px-0.5 text-[10px] transition-colors disabled:opacity-40',
              current === i ? SEG_ON : SEG_OFF,
            )}
          >
            {p.label}
          </button>
        ))}
      </div>
    </div>
  )
}
