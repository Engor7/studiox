// D4: светлая кромка внутри силуэта, бегущий свет, свечение и пять готовых видов.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  section('Кромка скруглённой карточки')
  await h.reset()
  const id = await h.shape([0.07, 0.08, 0.1, 1], [700, 460], { radius: 60 })
  await h.snap('base')
  const fx = await h.fx(id, 'rim', { amount: 0 })
  await h.snap('zero-amount')
  await h.fxSet(id, 'rim', fx, { amount: 1, width: 0 })
  await h.snap('zero-width')
  const zeroAmount = await h.diff('base', 'zero-amount'), zeroWidth = await h.diff('base', 'zero-width')
  ok(zeroAmount.count === 0 && zeroWidth.count === 0, `нулевая сила и нулевая толщина сохраняют кадр до байта: ${JSON.stringify({ zeroAmount, zeroWidth })}`)
  await h.fxSet(id, 'rim', fx, { width: 2 })
  await h.snap('on')
  const centerBase = await h.px('base', 0.5, 0.5), center = await h.px('on', 0.5, 0.5)
  ok(center.every((v, i) => v === centerBase[i]), 'центр карточки остался своего цвета до байта')
  const line = await h.px('on', (190 + 6 + 2 / 2) / 1080, 0.5)
  ok(Math.min(...line.slice(0, 3)) > 80, `линия в 7 единицах от левого края светлая: ${line}`)
  const outside = await h.px('on', 185 / 1080, 0.5)
  ok(outside.slice(0, 3).some(v => v > 0), `свечение выходит за край карточки: ${outside}`)
  await h.png('v3-d4-shape', 10)
  await h.stable(10)
  await h.moves(0, 20, 'бегущий свет движется вдоль кромки')

  section('Пять готовых видов')
  const def = await h.fxDef('rim'), different = []
  let doubleLine = false, doublePixels
  for (const [i, p] of def.presets.entries()) {
    await h.fxSet(id, 'rim', fx, Object.fromEntries(def.params.filter(q => def.presets.some(s => q.key in s.values)).map(q => [q.key, p.values[q.key] ?? q.def])))
    await h.snap(`p${i}`)
    if (i) different.push((await h.diff(`p${i - 1}`, `p${i}`)).count > 0)
    if (p.label === 'Двойная рамка') {
      const a = await h.px(`p${i}`, 197 / 1080, 0.5), b = await h.px(`p${i}`, 206 / 1080, 0.5), gap = await h.px(`p${i}`, 201 / 1080, 0.5), out = await h.px(`p${i}`, 185 / 1080, 0.5)
      doublePixels = { a, b, gap, out }
      doubleLine = Math.min(...a.slice(0, 3)) > 80 && Math.min(...b.slice(0, 3)) > 80 && gap.slice(0, 3).every((v, k) => v < a[k] && v < b[k]) && out.slice(0, 3).every(v => v === 0)
    }
  }
  ok(def.presets.length === 5 && different.every(Boolean) && doubleLine, `пять видов отличаются; двойная рамка даёт две линии с тёмным промежутком и без свечения снаружи: ${JSON.stringify({ different, doublePixels })}`)

  section('Кромка букв и сохранение')
  await h.reset()
  const text = await h.text('КРОМКА', { fontSize: 200, textColor: [0.07, 0.08, 0.1, 1] })
  await h.snap('text-base')
  await h.fx(text, 'rim')
  await h.snap('text-on')
  await h.differs('text-base', 'text-on', 'кромка видна на тексте')
  await h.png('v3-d4-text', 10)
  await h.reloadKeeps(10)
})
