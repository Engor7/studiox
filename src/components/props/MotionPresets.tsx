/// Готовые варианты движения рисунка: ряд кнопок над числами группы «Движение». Запись через writeProp: со включённым секундомером
/// встаёт ключ, все значения — один шаг отмены. Подсвечен вариант, с чьими значениями совпадает кадр под плейхедом.
import { writeSelectedProp } from '../../lib/selectionActions'
import { fxPath, shownFxValues } from '../../lib/props'
import { effectiveLocked } from '../../lib/tree'
import type { Clip, Effect } from '../../lib/types'
import { effectDef } from '../../render/effects'
import { MOTION_PARAMS, MOTION_PRESET_KEYS, MOTION_PRESETS } from '../../render/effects/motion'
import { useEditor } from '../../store/editor'
import { cx, SEG_SM, SEG_ON, SEG_OFF } from '../ui/controls'
import { usePropValue } from './PropControls'

const DEFS = Object.fromEntries(MOTION_PARAMS.map((p) => [p.key, p.def as number]))
/** Ряд нужен только эффекту с общим движением рисунка (MOTION_PARAMS). У «Желе», фонов «Глубина» и «Линии», света своя группа «Движение»:
 * там варианты писали бы чужие параметры, ничего не подсвечивалось, а «Нет» обнулял собственную скорость эффекта */
export const hasMotionPresets = (type: string) => !!effectDef(type)?.params.some((p) => p.key === MOTION_PRESET_KEYS[0])
/** Свои скорости эффекта в группе «Движение» (у Nebula — Клубится, Полёт, Вращение): «Нет» останавливает и их, остальные варианты их не трогают */
const ownRates = (type: string) => (effectDef(type)?.params ?? []).filter((p) => p.group === 'Движение' && p.rate && !MOTION_PRESET_KEYS.includes(p.key)).map((p) => p.key)
/** Общие параметры движения, которые есть у этого эффекта: у «Топографии» нет мерцания — сравнивать и писать его нельзя, иначе ничего не подсвечивается */
const sharedKeys = (type: string) => MOTION_PRESET_KEYS.filter((k) => effectDef(type)?.params.some((p) => p.key === k))
const target = (preset: (typeof MOTION_PRESETS)[number], keys: string[], own: string[]) => ({
  ...Object.fromEntries(keys.map((k) => [k, preset.values[k] ?? DEFS[k]])),
  ...(preset === MOTION_PRESETS[0] ? Object.fromEntries(own.map((k) => [k, 0])) : {}),
})

export function MotionPresets({ clip, effect }: { clip: Clip; effect: Effect }) {
  const locked = useEditor((s) => effectiveLocked(s.clips, clip))
  const own = ownRates(effect.type), keys = sharedKeys(effect.type)
  // Вариант, чьё движение у эффекта не выразить (Мерцает без мерцания) или не видно (motionRow.hide), не показывается
  const row = effectDef(effect.type)?.motionRow
  const presets = MOTION_PRESETS.filter((p) => Object.keys(p.values).every((k) => keys.includes(k)) && !row?.hide?.includes(p.label))
  const values: Record<string, number> = {}
  // Число ключей постоянно: хуки в цикле по неизменному для типа эффекта списку
  for (const k of [...keys, ...own]) values[k] = usePropValue(clip, fxPath(effect.type, effect.id, k)) as number
  const current = presets.findIndex((p) => Object.entries(target(p, keys, own)).every(([k, v]) => Math.abs(values[k] - v) < 1e-9))
  const pick = (i: number) => {
    for (const [k, v] of Object.entries(target(presets[i], keys, own))) writeSelectedProp(clip.id, fxPath(effect.type, effect.id, k), v)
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
              'h-[20px] min-w-0 flex-auto truncate rounded px-0.5 text-[10px] transition-colors disabled:opacity-40',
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
