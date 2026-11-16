// D2: смаз фотографии, чистая часть до старта, три формы и след за краем фигуры.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  section('Смаз на фотографии и чистая часть')
  await h.reset()
  const id = await h.photo()
  await h.snap('base')
  const fx = await h.fx(id, 'smear', { length: 0, start: 0.5 })
  await h.snap('zero')
  await h.same('base', 'zero', 'нулевая длина не меняет фотографию')
  await h.fxSet(id, 'smear', fx, { length: 320, streak: 0.7 })
  await h.snap('on')
  await h.differs('base', 'on', 'правая часть фотографии смазана')
  const clean = await Promise.all([[0.1, 0.4], [0.15, 0.5], [0.2, 0.6]].map(async ([x, y]) => {
    const a = await h.px('base', x, y), b = await h.px('on', x, y)
    return a.slice(0, 3).some(v => v > 0) && a.every((v, i) => v === b[i])
  }))
  const rightBase = await h.px('base', 0.8, 0.5), rightOn = await h.px('on', 0.8, 0.5)
  ok(clean.every(Boolean) && rightBase.some((v, i) => v !== rightOn[i]), 'три пикселя левой четверти совпадают до байта, справа цвет изменился')
  await h.stable(10)

  section('Пять готовых видов')
  const def = await h.fxDef('smear'), different = []
  for (const [i, p] of def.presets.entries()) {
    await h.fxSet(id, 'smear', fx, Object.fromEntries(def.params.filter(q => def.presets.some(s => q.key in s.values)).map(q => [q.key, p.values[q.key] ?? q.def])))
    await h.snap(`p${i}`)
    if (i) different.push((await h.diff(`p${i - 1}`, `p${i}`)).count > 0)
    if (p.label === 'Мазок вправо') await h.png('v3-d2-photo')
  }
  ok(def.presets.length === 5 && different.every(Boolean), 'пять видов рисуются и отличаются от соседнего')

  section('Запас за краем слоя и ключи')
  await h.reset()
  const shape = await h.shape([0.1, 0.35, 0.9, 1], [300, 300])
  await h.snap('shape-base')
  const shapeFx = await h.fx(shape, 'smear', { length: 200, angle: 0, streak: 0, wobble: 0, spread: 0 })
  await h.snap('shape-on')
  const tailBase = await h.px('shape-base', 790 / 1080, 0.5), tail = await h.px('shape-on', 790 / 1080, 0.5)
  ok(tailBase.slice(0, 3).every(v => v === 0) && tail.slice(0, 3).some(v => v > 0), 'след виден на 100 единиц правее края фигуры 300×300')
  await h.keys(shape, `fx:smear:${shapeFx}.length`, [[0, 0], [30, 400]])
  await h.moves(0, 20, 'ключи длины растягивают смаз')
  await h.reloadKeeps(20)
})
