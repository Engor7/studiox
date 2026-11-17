// D15: верх фотографии остаётся резким, выбранный край растворяется в тёплом пятне за рамкой.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  section('Световой сгиб на фотографии')
  await h.reset()
  const id = await h.photo()
  await h.set(id, 'scale', [0.6, 0.6, 1])
  const box = await h.ev((id) => {
    const S = window.__editor.getState(), c = S.clips.find(c => c.id === id)
    const { w, h } = window.__project.baseSize(S.assets[c.assetId], S.project)
    return { x: S.project.width / 2, y: S.project.height / 2, w: w * 0.6, h: h * 0.6 }
  }, id)
  const pixel = (name, x, y) => h.px(name, x / 1079, y / 1349)
  const at = (name, x, y) => pixel(name, box.x + (x - 0.5) * box.w, box.y + (y - 0.5) * box.h)
  await h.snap('base')
  const fx = await h.fx(id, 'lumen', { amount: 0 })
  await h.snap('zero')
  await h.same('base', 'zero', 'нулевая сила сохраняет фотографию')
  await h.fxSet(id, 'lumen', fx, { amount: 0.7 })
  await h.snap('on')
  await h.differs('base', 'on', 'сгиб виден')

  const top = await Promise.all([0.25, 0.5, 0.75].map(async x => ({ before: await at('base', x, 0.2), after: await at('on', x, 0.2) })))
  ok(top.every(p => p.before.every((v, i) => v === p.after[i])), `три точки верхней трети прежние до байта: ${JSON.stringify(top)}`)
  const below = await pixel('on', box.x, box.y + box.h / 2 + 60)
  const belowBase = await pixel('base', box.x, box.y + box.h / 2 + 60)
  ok(belowBase.slice(0, 3).every(v => v === 0) && below[0] > 40 && below[0] > below[2] + 10, `в 60 единицах под фото тёплый свет: ${below}`)
  const edge = await pixel('on', box.x, box.y + box.h / 2 - 2)
  const edgeBase = await pixel('base', box.x, box.y + box.h / 2 - 2)
  await h.fxSet(id, 'lumen', fx, { glow: 0 })
  await h.snap('no-light')
  const faded = await pixel('no-light', box.x, box.y + box.h / 2 - 2)
  ok(faded.slice(0, 3).every(v => v <= 2) && edge[0] > edge[2] + 10 && edge.some((v, i) => Math.abs(v - edgeBase[i]) > 20), `у края фото исчезает, остаётся свет: исходный ${edgeBase}, без света ${faded}, со светом ${edge}`)
  await h.fxSet(id, 'lumen', fx, { glow: 1 })
  await h.png('v3-d15-lumen', 10)
  await h.stable(10)

  section('Край, виды и ключи силы')
  const sides = []
  const samples = [[box.x, box.y + box.h / 2 + 60], [box.x, box.y - box.h / 2 - 60], [box.x - box.w / 2 - 60, box.y], [box.x + box.w / 2 + 60, box.y]]
  for (let side = 0; side < 4; side++) {
    await h.fxSet(id, 'lumen', fx, { side })
    await h.snap(`side${side}`)
    sides.push(await pixel(`side${side}`, ...samples[side]))
  }
  ok(sides.every(p => p[0] > 40 && p[0] > p[2] + 10), `пятно следует за каждым из четырёх краёв: ${JSON.stringify(sides)}`)

  const def = await h.fxDef('lumen')
  const defaults = Object.fromEntries(def.params.map(p => [p.key, p.def]))
  const different = []
  for (const [i, p] of def.presets.entries()) {
    await h.fxSet(id, 'lumen', fx, { ...defaults, ...p.values })
    await h.snap(`p${i}`)
    if (i) different.push((await h.diff(`p${i - 1}`, `p${i}`)).count > 0)
  }
  ok(def.category === 'Свет' && def.presets.length === 5 && different.every(Boolean), 'пять разных видов в разделе «Свет»')
  await h.fxSet(id, 'lumen', fx, defaults)
  await h.keys(id, `fx:lumen:${fx}.amount`, [[0, 0], [15, 1.5], [30, 0.7]])
  await h.moves(0, 15, 'ключи силы поднимают сгиб от нуля до перелёта 150%')
  await h.reloadKeeps(20)
})
