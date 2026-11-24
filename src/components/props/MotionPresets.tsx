/// Готовые варианты движения рисунка: ряд кнопок над числами группы «Движение». Запись через writeProp: со включённым секундомером
/// встаёт ключ, все значения — один шаг отмены. Подсвечен вариант, с чьими значениями совпадает кадр под плейхедом.
import { writeSelectedProp } from '../../lib/selectionActions'
import { fxPath } from '../../lib/props'
import { effectiveLocked } from '../../lib/tree'
import type { Clip, Effect } from '../../lib/types'
import { effectDef } from '../../render/effects'
import { MOTION_PARAMS, MOTION_PRESET_KEYS, MOTION_PRESETS } from '../../render/effects/motion'
import { useEditor } from '../../store/editor'
import { cx } from '../ui/controls'
import { usePropValue } from './PropControls'

const DEFS = Object.fromEntries(MOTION_PARAMS.map((p) => [p.key, p.def as number]))
/** Свои скорости эффекта в группе «Движение» (у Nebula — Клубится, Полёт, Вращение): «Нет» останавливает и их, остальные варианты их не трогают */
const ownRates = (type: string) => (effectDef(type)?.params ?? []).filter((p) => p.group === 'Движение' && p.rate && !MOTION_PRESET_KEYS.includes(p.key)).map((p) => p.key)
const target = (i: number, own: string[]) => ({
  ...Object.fromEntries(MOTION_PRESET_KEYS.map((k) => [k, MOTION_PRESETS[i].values[k] ?? DEFS[k]])),
  ...(i === 0 ? Object.fromEntries(own.map((k) => [k, 0])) : {}),
})

export function MotionPresets({ clip, effect }: { clip: Clip; effect: Effect }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const own = ownRates(effect.type)
  const values: Record<string, number> = {}
  // Число ключей постоянно: хуки в цикле по неизменному для типа эффекта списку
  for (const k of [...MOTION_PRESET_KEYS, ...own]) values[k] = usePropValue(clip, fxPath(effect.type, effect.id, k)) as number
  const current = MOTION_PRESETS.findIndex((_, i) => Object.entries(target(i, own)).every(([k, v]) => Math.abs(values[k] - v) < 1e-9))
  const pick = (i: number) => {
    for (const [k, v] of Object.entries(target(i, own))) writeSelectedProp(clip.id, fxPath(effect.type, effect.id, k), v)
  }
  return (
    <div className="mb-1 flex h-[26px] min-w-0 items-center">
      <div className="flex min-w-0 flex-1 rounded-md bg-bg/60 p-0.5 ring-1 ring-line">
        {MOTION_PRESETS.map((p, i) => (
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
              'h-[20px] min-w-0 flex-auto truncate rounded-[5px] px-0.5 text-[10px] transition-colors disabled:opacity-40',
              // Акцентом, как выбранная вкладка библиотеки: серый выбранный вариант терялся на фоне ряда
              current === i ? 'bg-accent/15 text-accent ring-1 ring-accent/40' : 'text-muted hover:text-fg',
            )}
          >
            {p.label}
          </button>
        ))}
      </div>
    </div>
  )
}
