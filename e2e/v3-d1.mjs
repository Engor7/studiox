// D1: блик на фотографии и внутри букв, автоматический проход, ключи и готовые виды.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  section('Мягкий свет на фотографии')
  await h.reset()
  const id = await h.photo()
  await h.snap('base')
  const fx = await h.fx(id, 'sweep')
  await h.snap('on')
  await h.differs('base', 'on', 'блик виден на фотографии сразу после добавления')
  await h.fxSet(id, 'sweep', fx, { amount: 0 })
  await h.snap('zero')
  await h.same('base', 'zero', 'сила 0 не меняет фотографию')
  await h.fxSet(id, 'sweep', fx, { amount: 0.8 })
  const base = await h.px('base', 0.5, 0.5), lit = await h.px('on', 0.5, 0.5)
  const corners = await Promise.all([[0.05, 0.35], [0.95, 0.35], [0.05, 0.65], [0.95, 0.65]].map(async ([x, y]) => {
    const a = await h.px('base', x, y), b = await h.px('on', x, y)
    return a[0] + a[1] + a[2] > 0 && a.every((v, i) => v === b[i])
  }))
  ok(lit.slice(0, 3).reduce((a, b) => a + b) > base.slice(0, 3).reduce((a, b) => a + b) && corners.every(Boolean), 'центр фотографии светлее, четыре угла не изменились')
  await h.png('v3-d1-photo')

  section('Автоматический проход и пять видов')
  await h.fxSet(id, 'sweep', fx, { speed: 0.5 })
  await h.stable(10)
  await h.moves(0, 15)
  const def = await h.fxDef('sweep'), different = []
  for (const [i, p] of def.presets.entries()) {
    await h.fxSet(id, 'sweep', fx, Object.fromEntries(def.params.filter(q => def.presets.some(s => q.key in s.values)).map(q => [q.key, p.values[q.key] ?? q.def])))
    await h.snap(`p${i}-15`, 15)
    await h.snap(`p${i}-60`, 60)
    if (i) different.push((await h.diff(`p${i - 1}-15`, `p${i}-15`)).count + (await h.diff(`p${i - 1}-60`, `p${i}-60`)).count > 0)
  }
  ok(def.presets.length === 5 && different.every(Boolean), 'все пять видов рисуются и отличаются от соседнего')

  section('Свет внутри букв и управление ключами')
  await h.reset()
  const text = await h.text('БЛИК', { position: [540, 675, 0], fontSize: 220, textColor: [0.18, 0.32, 0.6, 1] })
  await h.snap('text-base')
  const textFx = await h.fx(text, 'sweep')
  await h.snap('text-on')
  const silhouette = await h.ev(() => {
    const a = window.__snaps['text-base'].data, b = window.__snaps['text-on'].data
    let outside = 0, changed = 0
    for (let i = 0; i < a.length; i += 4) {
      if (a[i] + a[i + 1] + a[i + 2] === 0) outside += b[i] + b[i + 1] + b[i + 2]
      else if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) changed++
    }
    return { outside, changed }
  })
  ok(silhouette.outside === 0 && silhouette.changed > 0, 'буквы освещены, за их пределами все пиксели остались чёрными')
  await h.png('v3-d1-text')
  await h.keys(text, `fx:sweep:${textFx}.pos`, [[0, -0.5], [30, 1.5]])
  await h.moves(0, 15, 'ключи положения двигают блик при нулевой скорости')
  await h.reloadKeeps(15)
})
