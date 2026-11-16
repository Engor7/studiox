// D4 после уточнения: один или два затухающих блика огибают силуэт снаружи, заливка остаётся нетронутой.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  const pixel = (name, x, y) => h.px(name, x / 1079, y / 1349)
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 1)
  section('Свет проходит снаружи края')
  await h.reset()
  const id = await h.shape([0.07, 0.08, 0.1, 1], [700, 460], { radius: 60 })
  await h.snap('base')
  const fx = await h.fx(id, 'rim', { amount: 0 })
  await h.snap('zero-amount')
  await h.fxSet(id, 'rim', fx, { amount: 1, width: 0 })
  await h.snap('zero-width')
  await h.fxSet(id, 'rim', fx, { amount: 1e-8, width: 2 })
  await h.snap('tiny')
  const neutral = await Promise.all(['zero-amount', 'zero-width', 'tiny'].map(name => h.diff('base', name)))
  ok(neutral.every(d => d.count === 0), `нулевая сила/толщина и сила 1e-8 сохраняют кадр до байта: ${JSON.stringify(neutral)}`)
  await h.fxSet(id, 'rim', fx, { amount: 1, lines: 1, runSize: 0.2, angle: 0, speed: 0, glow: 0 })
  await h.snap('one')
  const right = await pixel('one', 891, 675), left = await pixel('one', 188, 675), top = await pixel('one', 540, 443), far = await pixel('one', 894, 675)
  const inner = await pixel('one', 883, 675), innerBase = await pixel('base', 883, 675), center = await pixel('one', 540, 675), centerBase = await pixel('base', 540, 675)
  ok(near(right, [255, 255, 255, 255]) && [...left.slice(0, 3), ...top.slice(0, 3), ...far.slice(0, 3)].every(v => v === 0) && inner.every((v, i) => v === innerBase[i]) && center.every((v, i) => v === centerBase[i]), `блик вплотную снаружи справа, внутри исходный цвет, на других сторонах и в 4 единицах от края темно: ${JSON.stringify({ right, left, top, far, inner, center })}`)
  await h.fxSet(id, 'rim', fx, { lines: 2, c2: [0.15, 0.6, 1, 1], strength2: 1, angle2: 180 })
  await h.snap('two')
  const second = await pixel('two', 188, 675), between = await pixel('two', 540, 443), noParallel = await pixel('two', 185, 675)
  ok(near(second, [38, 153, 255, 255]) && near(await pixel('two', 891, 675), right) && [...between.slice(0, 3), ...noParallel.slice(0, 3)].every(v => v === 0), `второй блик с противоположной стороны своего цвета; нет замкнутой и параллельной линий: ${JSON.stringify({ second, between, noParallel })}`)

  const def = await h.fxDef('rim')
  const defaults = Object.fromEntries(def.params.map(p => [p.key, p.def]))
  await h.fxSet(id, 'rim', fx, defaults)
  await h.snap('glow')
  const halo = await pixel('glow', 180, 500)
  ok(halo.slice(0, 3).some(v => v > 0) && (await pixel('glow', 540, 675)).every((v, i) => v === centerBase[i]), `мягкое сияние выходит за силуэт, центр до байта нетронут: ${halo}`)
  await h.png('v3-d4-shape', 10)
  await h.stable(10)
  await h.moves(0, 20, 'блики проходят по внешнему краю')

  section('Пять видов')
  const different = []
  for (const [i, p] of def.presets.entries()) {
    await h.fxSet(id, 'rim', fx, { ...defaults, ...p.values })
    await h.snap(`p${i}`)
    if (i) different.push((await h.diff(`p${i - 1}`, `p${i}`)).count > 0)
  }
  ok(def.presets.length === 5 && different.every(Boolean), 'пять видов отличаются; вместо двойной рамки — блики с двух углов')

  section('Внешние блики на буквах и сохранение')
  await h.reset()
  const text = await h.text('КРОМКА', { position: [540, 675, 0], fontSize: 200, textColor: [0.07, 0.08, 0.1, 1] })
  await h.snap('text-base')
  await h.fx(text, 'rim')
  await h.snap('text-on')
  const silhouette = await h.ev(() => {
    const a = window.__snaps['text-base'].data, b = window.__snaps['text-on'].data
    let insideChanged = 0, outsideLit = 0
    for (let i = 0; i < a.length; i += 4) {
      if (a[i] === 18 && a[i + 1] === 20 && a[i + 2] === 26 && (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2])) insideChanged++
      if (a[i] + a[i + 1] + a[i + 2] === 0 && b[i] + b[i + 1] + b[i + 2] > 0) outsideLit++
    }
    return { insideChanged, outsideLit }
  })
  ok(silhouette.insideChanged === 0 && silhouette.outsideLit > 1000, `заливка букв до байта прежняя, свет снаружи: ${JSON.stringify(silhouette)}`)
  await h.png('v3-d4-text', 10)
  await h.reloadKeeps(10)
})
