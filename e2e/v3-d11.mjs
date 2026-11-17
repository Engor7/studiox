// D11: мягкое растворение фото в воде, течение, точные края перехода, готовые виды и сохранение.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  section('Фотография растворяется над красным слоем')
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
  const fx = await h.fx(id, 'ink', { duration: 29 / 30 })
  await h.snap('first', 0)
  await h.same('base', 'first', 'кадр 0 равен фотографии без эффекта')
  await h.snap('last', 29)
  const points = await Promise.all([[0.5, 0.5], [0.05, 0.05], [0.95, 0.05], [0.05, 0.95], [0.95, 0.95]].map(([x, y]) => h.px('last', x, y)))
  ok(points.every(p => p[0] === 255 && p[1] === 0 && p[2] === 0 && p[3] === 255), 'последний кадр: пять точек красные, фото исчезло')
  await h.snap('mid', 15)
  const sharp = await h.ev(() => {
    const { data, W, H } = window.__snaps.mid, base = window.__snaps.base.data
    const lum = (a, i) => a[i] * 0.2126 + a[i + 1] * 0.7152 + a[i + 2] * 0.0722
    let source = 0, water = 0, count = 0
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const i = (y * W + x) * 4, neighbors = [i - 4, i + 4, i - W * 4, i + W * 4]
      if ([i, ...neighbors].some(j => data[j + 1] + data[j + 2] < 20)) continue
      source += Math.abs(neighbors.reduce((s, j) => s + lum(base, j), 0) - 4 * lum(base, i))
      water += Math.abs(neighbors.reduce((s, j) => s + lum(data, j), 0) - 4 * lum(data, i))
      count++
    }
    return { source: source / count, water: water / count, count }
  })
  ok(sharp.count > 10000 && sharp.water < sharp.source, `на кадре 15 оставшееся фото мягче исходного: ${sharp.water.toFixed(2)} < ${sharp.source.toFixed(2)}, ${sharp.count} точек`)
  await h.png('v3-d11-mid', 15)
  await h.stable(15)

  section('Ручной ход, течение и появление')
  await h.fxSet(id, 'ink', fx, { auto: 0, p: 0 })
  await h.snap('zero', 15)
  await h.same('base', 'zero', 'ручной ход 0 сохраняет фотографию')
  await h.fxSet(id, 'ink', fx, { p: 0.5 })
  await h.moves(0, 20, 'при неподвижном ходе разводы перетекают')
  await h.fxSet(id, 'ink', fx, { swirl: 0 })
  await h.snap('still0', 0)
  await h.snap('still20', 20)
  await h.same('still0', 'still20', 'течение 0 останавливает воду')
  await h.fxSet(id, 'ink', fx, { dir: 1, p: 0 })
  await h.snap('appear-start', 15)
  await h.fxSet(id, 'ink', fx, { p: 1 })
  await h.snap('appear-end', 15)
  ok((await h.diff('lower', 'appear-start')).count === 0 && (await h.diff('base', 'appear-end')).count === 0, '«Появляется»: точная пустота при ходе 0 и точная фотография при ходе 1')

  section('Готовые виды и сохранение')
  await h.fxSet(id, 'ink', fx, { auto: 1, dir: 0, p: 0, swirl: 0.15 })
  const def = await h.fxDef('ink'), different = []
  for (const [i, preset] of def.presets.entries()) {
    await h.fxSet(id, 'ink', fx, Object.fromEntries(def.params.filter(q => def.presets.some(s => q.key in s.values)).map(q => [q.key, preset.values[q.key] ?? q.def])))
    await h.snap(`preset${i}`, 15)
    if (i) different.push((await h.diff(`preset${i - 1}`, `preset${i}`)).count > 0)
  }
  ok(def.presets.length === 13 && different.every(Boolean), 'все тринадцать видов рисуются и отличаются от соседнего')
  await h.reloadKeeps(15)
})
