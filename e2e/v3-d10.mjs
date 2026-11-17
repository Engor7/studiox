// D10: огонь прожигает фото до нижнего красного слоя, точные края, шесть видов и сохранение.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  section('Прожжённые дыры, огонь и точные края перехода')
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
  const fx = await h.fx(id, 'burn', { duration: 29 / 30 })
  await h.snap('first', 0)
  await h.same('base', 'first', 'кадр 0 равен фотографии без эффекта')
  await h.snap('last', 29)
  const points = await Promise.all([[0.5, 0.5], [0.05, 0.05], [0.95, 0.05], [0.05, 0.95], [0.95, 0.95]].map(([x, y]) => h.px('last', x, y)))
  ok(points.every(p => p[0] === 255 && p[1] === 0 && p[2] === 0 && p[3] === 255), 'последний кадр: пять точек красные, фото сгорело')
  await h.snap('mid', 15)
  const mid = await h.ev(() => {
    const { data } = window.__snaps.mid, base = window.__snaps.base.data
    let red = 0, fire = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] === 255 && data[i + 1] === 0 && data[i + 2] === 0) red++
      if (data[i] > 220 && data[i + 1] > 120 && data[i + 2] < data[i + 1] * 0.8 && data[i] > base[i] + 15 && data[i + 1] > base[i + 1] + 15) fire++
    }
    return { red: red / (data.length / 4), fire }
  })
  ok(mid.red > 0.15 && mid.red < 0.85, `кадр 15: ${(mid.red * 100).toFixed(1)}% красного, есть дыры и фотография`)
  ok(mid.fire > 0, `край ярче и желтее исходной фотографии: ${mid.fire} пикселей огня`)
  await h.png('v3-d10-mid', 15)
  await h.stable(15)

  section('Ручной ход, мерцание и сборка из огня')
  await h.fxSet(id, 'burn', fx, { auto: 0, p: 0 })
  await h.snap('zero', 15)
  await h.same('base', 'zero', 'ручной ход 0 сохраняет фотографию')
  await h.fxSet(id, 'burn', fx, { p: 0.5 })
  await h.moves(4, 12, 'при неподвижном ходе огонь мерцает')
  await h.fxSet(id, 'burn', fx, { dir: 1, p: 0 })
  await h.snap('appear-start', 15)
  await h.fxSet(id, 'burn', fx, { p: 1 })
  await h.snap('appear-end', 15)
  ok((await h.diff('lower', 'appear-start')).count === 0 && (await h.diff('base', 'appear-end')).count === 0, '«Появляется»: точная пустота при ходе 0 и точная фотография при ходе 1')

  section('Готовые виды и сохранение')
  await h.fxSet(id, 'burn', fx, { auto: 1, dir: 0, p: 0 })
  const def = await h.fxDef('burn'), different = []
  for (const [i, preset] of def.presets.entries()) {
    await h.fxSet(id, 'burn', fx, Object.fromEntries(def.params.filter(q => def.presets.some(s => q.key in s.values)).map(q => [q.key, preset.values[q.key] ?? q.def])))
    await h.snap(`preset${i}`, 15)
    if (i) different.push((await h.diff(`preset${i - 1}`, `preset${i}`)).count > 0)
  }
  ok(def.presets.length === 6 && different.every(Boolean), 'все шесть видов рисуются и отличаются от соседнего')
  await h.reloadKeeps(15)
})
