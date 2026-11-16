// D3: мягкая цветная тень внутри фигуры и букв, вращение палитры и пять готовых видов.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  section('Свечение внутри тёмной фигуры')
  await h.reset()
  const id = await h.shape([0.08, 0.08, 0.1, 1], [700, 500], { radius: 80 })
  await h.snap('base')
  const fx = await h.fx(id, 'innerShadow', { amount: 0 })
  await h.snap('zero-amount')
  await h.fxSet(id, 'innerShadow', fx, { amount: 0.9, size: 0 })
  await h.snap('zero-size')
  ok((await h.diff('base', 'zero-amount')).count === 0 && (await h.diff('base', 'zero-size')).count === 0, 'нулевая сила и нулевой размер сохраняют кадр до байта')
  await h.fxSet(id, 'innerShadow', fx, { size: 60 })
  await h.snap('on')
  const centerBase = await h.px('base', 0.5, 0.5), center = await h.px('on', 0.5, 0.5)
  ok(center.every((v, i) => v === centerBase[i]), 'центр фигуры остался своего цвета до байта')
  const edges = await Promise.all([[200, 675], [880, 675], [540, 435], [540, 915]].map(async ([x, y]) => {
    const a = await h.px('base', x / 1080, y / 1350), b = await h.px('on', x / 1080, y / 1350)
    return { a, b }
  }))
  ok(edges.every(({ a, b }) => b.slice(0, 3).reduce((sum, v) => sum + v, 0) > a.slice(0, 3).reduce((sum, v) => sum + v, 0) && Math.max(...b.slice(0, 3)) - Math.min(...b.slice(0, 3)) > 20), `в 10 единицах от четырёх краёв свечение светлее и цветное: ${edges.map(({ b }) => b.slice(0, 3).join('/')).join(', ')}`)
  const outside = await h.px('on', 180 / 1080, 0.5)
  ok(outside.slice(0, 3).every(v => v === 0), 'пиксель снаружи фигуры остался чёрным')
  await h.png('v3-d3-shape')
  await h.stable(10)
  await h.moves(0, 20, 'палитра медленно вращается')

  section('Пять готовых видов')
  const def = await h.fxDef('innerShadow'), different = []
  let shadowDarkens = false
  for (const [i, p] of def.presets.entries()) {
    await h.fxSet(id, 'innerShadow', fx, Object.fromEntries(def.params.filter(q => def.presets.some(s => q.key in s.values)).map(q => [q.key, p.values[q.key] ?? q.def])))
    await h.snap(`p${i}`)
    if (i) different.push((await h.diff(`p${i - 1}`, `p${i}`)).count > 0)
    if (p.label === 'Глубокая тень') {
      const a = await h.px('base', 200 / 1080, 0.5), b = await h.px(`p${i}`, 200 / 1080, 0.5)
      shadowDarkens = b.slice(0, 3).every((v, k) => v < a[k])
    }
  }
  ok(def.presets.length === 5 && different.every(Boolean) && shadowDarkens, 'пять видов отличаются; «Глубокая тень» затемняет край')

  section('Цвет внутри букв и сохранение')
  await h.reset()
  const text = await h.text('ТЕНЬ', { position: [540, 675, 0], fontSize: 240, textColor: [0.08, 0.08, 0.1, 1] })
  // Белая копия показывает силуэт: на тёмной заливке сглаженные пиксели округляются до чёрного.
  await h.set(text, 'textColor', [1, 1, 1, 1])
  await h.snap('text-mask')
  await h.set(text, 'textColor', [0.08, 0.08, 0.1, 1])
  await h.snap('text-base')
  await h.fx(text, 'innerShadow')
  await h.snap('text-on')
  const silhouette = await h.ev(() => {
    const a = window.__snaps['text-base'].data, b = window.__snaps['text-on'].data, mask = window.__snaps['text-mask'].data
    let outside = 0, changed = 0
    for (let i = 0; i < a.length; i += 4) {
      if (mask[i] + mask[i + 1] + mask[i + 2] === 0) outside += b[i] + b[i + 1] + b[i + 2]
      else if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) changed++
    }
    return { outside, changed }
  })
  ok(silhouette.outside === 0 && silhouette.changed > 0, `буквы освещены, все пиксели за силуэтом остались чёрными: ${JSON.stringify(silhouette)}`)
  await h.png('v3-d3-text')
  await h.reloadKeeps(10)
})
