// Общее у проверок фонов C2–C5: слой во весь кадр, ноль, повтор кадра, все виды различаются.
import { ok } from './smoke.mjs'

/** Фон type на фигуре во весь кадр цвета fill. Возвращает { id, fx, def, show(значения) }. */
export async function background(h, type, fill) {
  const id = await h.shape(fill, [1080, 1350])
  await h.snap(`${type}-base`)
  const fx = await h.fx(id, type, { amount: 0 })
  await h.snap(`${type}-zero`)
  await h.same(`${type}-base`, `${type}-zero`, `${type}: сила 0 не меняет кадр`)
  const def = await h.fxDef(type)
  const defaults = Object.fromEntries(def.params.map((p) => [p.key, p.def]))
  const show = (values = {}) => h.fxSet(id, type, fx, { ...defaults, ...values })
  await show()
  return { id, fx, def, show, preset: (label) => show(def.presets.find((p) => p.label === label).values) }
}

/** Каждый вид рисуется и отличается от соседнего: одно условие на все виды. */
export async function presetsDiffer(h, bg, n = 0) {
  const names = []
  for (const [i, p] of bg.def.presets.entries()) {
    await bg.show(p.values)
    await h.snap(`pr${i}`, n)
    if (i && !(await h.diff(`pr${i - 1}`, `pr${i}`)).count) names.push(p.label)
  }
  ok(!names.length, `${bg.def.name}: все ${bg.def.presets.length} видов отличаются от соседнего${names.length ? ` — нет: ${names}` : ''}`)
  await bg.show()
}
