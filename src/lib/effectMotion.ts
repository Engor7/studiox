/// Кнопки движения эффекта и их точные значения для панели и команд монтажа.
import { effectDef } from '../render/effects'
import { MOTION_PARAMS, MOTION_PRESET_KEYS, MOTION_PRESETS } from '../render/effects/motion'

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

export function effectMotionPresets(type: string) {
  const keys = sharedKeys(type), own = ownRates(type), row = effectDef(type)?.motionRow
  // Эффекты со своей группой «Движение» и без общих параметров не должны получать даже вариант «Нет».
  const presets = hasMotionPresets(type) ? MOTION_PRESETS
    .filter(p => Object.keys(p.values).every(k => keys.includes(k)) && !row?.hide?.includes(p.label))
    .map(p => ({ label: p.label, values: target(p, keys, own) })) : []
  return { presets, keys: [...keys, ...own], row }
}
