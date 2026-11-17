// D7: исчезающие клетки над красным слоем, точные края хода, девять видов и сохранение.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  section('Фотография открывает нижний красный слой')
  await h.reset([1080, 720], 30)
  await h.shape([1, 0, 0, 1], [1080, 720])
  await h.snap('lower')
  const id = await h.photo()
  await h.patch(id, { duration: 1 })
  await h.ev((id) => {
    const S = window.__editor.getState(), c = S.clips.find(c => c.id === id)
    const a = S.assets[c.assetId], P = S.project
    const scale = Math.max(P.width / a.width, P.height / a.height) / Math.min(P.width / a.width, P.height / a.height)
    window.__keys.writeProp(id, 'scale', [scale, scale, 1])
  }, id)
  await h.snap('base')
  const fx = await h.fx(id, 'cells', { duration: 29 / 30 })
  await h.snap('first', 0)
  await h.same('base', 'first', 'первый кадр автоматического перехода равен исходному')
  await h.snap('last', 29)
  const points = await Promise.all([[0.5, 0.5], [0.05, 0.05], [0.95, 0.05], [0.05, 0.95], [0.95, 0.95]].map(([x, y]) => h.px('last', x, y)))
  ok(points.every(p => p[0] === 255 && p[1] === 0 && p[2] === 0 && p[3] === 255), 'кадр 29: центр и четыре угла красные, фотография исчезла')
  await h.snap('mid', 15)
  const red = await h.ev(() => {
    const { data } = window.__snaps.mid
    let n = 0
    for (let i = 0; i < data.length; i += 4) if (data[i] === 255 && data[i + 1] === 0 && data[i + 2] === 0) n++
    return n / (data.length / 4)
  })
  ok(red > 0.25 && red < 0.75, `кадр 15: ${(red * 100).toFixed(1)}% красных пикселей, от 25% до 75%`)
  await h.png('v3-d7-mid', 15)
  await h.stable(15)

  section('Ручной ход и обратное направление')
  await h.fxSet(id, 'cells', fx, { auto: 0, p: 0 })
  await h.snap('manual', 15)
  await h.same('base', 'manual', 'ручной ход 0 сохраняет фотографию')
  await h.fxSet(id, 'cells', fx, { dir: 1 })
  await h.snap('appear-start', 15)
  await h.fxSet(id, 'cells', fx, { p: 1 })
  await h.snap('appear-end', 15)
  ok((await h.diff('lower', 'appear-start')).count === 0 && (await h.diff('base', 'appear-end')).count === 0, '«Появляется»: точная пустота при ходе 0, точная фотография при ходе 1')

  section('Девять видов и тонкая сетка')
  await h.fxSet(id, 'cells', fx, { auto: 1, p: 0, dir: 0 })
  const def = await h.fxDef('cells'), different = []
  for (const [i, preset] of def.presets.entries()) {
    await h.fxSet(id, 'cells', fx, Object.fromEntries(def.params.filter(q => def.presets.some(s => q.key in s.values)).map(q => [q.key, preset.values[q.key] ?? q.def])))
    await h.snap(`preset${i}`, 12)
    if (i) different.push((await h.diff(`preset${i - 1}`, `preset${i}`)).count > 0)
    if (preset.label === 'С сеткой') {
      await h.png('v3-d7-grid', 12)
      await h.fxSet(id, 'cells', fx, { lines: 0 })
      await h.snap('no-grid', 12)
      await h.differs(`preset${i}`, 'no-grid', 'сетка видна поверх оставшихся клеток')
    }
  }
  ok(def.presets.length === 9 && different.every(Boolean), 'все девять видов рисуются и отличаются от соседнего')
  await h.reloadKeeps(15)
})
