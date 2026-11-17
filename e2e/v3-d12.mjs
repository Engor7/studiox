// D12: цветные частицы за рамкой фото, точные края, обратная сборка и живые точки.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  section('Фото рассыпается по ветру')
  await h.reset([1080, 900], 30)
  const id = await h.photo()
  await h.patch(id, { duration: 1 })
  await h.set(id, 'scale', [0.6, 0.6, 1])
  await h.snap('base')
  const fx = await h.fx(id, 'shatter', { duration: 29 / 30, angle: -135 })
  await h.snap('first', 0)
  await h.same('base', 'first', 'кадр 0 равен фотографии без эффекта')
  await h.snap('last', 29)
  ok((await h.stats('last')).mean.every(v => v === 0), 'последний кадр пустой до байта')
  await h.snap('mid', 15)
  const regions = await h.ev(() => {
    const { data: base, W, H } = window.__snaps.base, mid = window.__snaps.mid.data
    const lit = (data, x, y) => {
      const i = ((H - 1 - y) * W + x) * 4
      return data[i] + data[i + 1] + data[i + 2] > 12
    }
    let x0 = W, y0 = H, x1 = 0, y1 = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (lit(base, x, y)) {
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y)
    }
    const count = ([a, b, c, d]) => {
      let n = 0
      for (let y = Math.max(0, Math.ceil(b)); y < Math.min(H, d); y++)
        for (let x = Math.max(0, Math.ceil(a)); x < Math.min(W, c); x++) if (lit(mid, x, y)) n++
      return n
    }
    return {
      wind: [[x0 - 180, y0, x0 - 8, y1], [x0, y0 - 180, x1, y0 - 8], [x0 - 180, y0 - 180, x0 - 8, y0 - 8]].map(count),
      opposite: [[x1 + 60, y0, W, H], [x0, y1 + 60, W, H]].map(count),
    }
  })
  ok(regions.wind.every(n => n > 20) && regions.opposite.every(n => n === 0), `частицы за рамкой в трёх областях по ветру: ${regions.wind}; с обратной стороны: ${regions.opposite}`)
  await h.png('v3-d12-mid', 15)
  await h.stable(15)

  section('Сборка, длительность и готовые виды')
  await h.fxSet(id, 'shatter', fx, { auto: 0, dir: 1, p: 0 })
  await h.snap('appear-start', 15)
  await h.fxSet(id, 'shatter', fx, { p: 1 })
  await h.snap('appear-end', 15)
  await h.patch(id, { duration: 4 })
  await h.fxSet(id, 'shatter', fx, { auto: 1, dir: 0, duration: 0.5 })
  await h.snap('before-window', 90)
  await h.fxSet(id, 'shatter', fx, { dir: 1 })
  await h.snap('after-window', 30)
  ok((await h.stats('appear-start')).mean.every(v => v === 0) && (await h.diff('base', 'appear-end')).count === 0 &&
    (await h.diff('base', 'before-window')).count === 0 && (await h.diff('base', 'after-window')).count === 0,
  '«Появляется»: точные края; длительность 0,5 с у начала и конца четырёхсекундного слоя')
  await h.patch(id, { duration: 1 })
  await h.fxSet(id, 'shatter', fx, { auto: 1, dir: 0, duration: 29 / 30, angle: -60 })
  const def = await h.fxDef('shatter'), different = []
  for (const [i, preset] of def.presets.entries()) {
    await h.fxSet(id, 'shatter', fx, Object.fromEntries(def.params.filter(q => def.presets.some(s => q.key in s.values)).map(q => [q.key, preset.values[q.key] ?? q.def])))
    await h.snap(`preset${i}`, 15)
    if (i) different.push((await h.diff(`preset${i - 1}`, `preset${i}`)).count > 0)
  }
  ok(def.category === 'Частицы' && def.presets.length === 6 && different.every(Boolean), 'шесть видов в разделе «Частицы» рисуются и отличаются от соседнего')

  section('Живые точки воспроизводят цвет фотографии')
  const source = (await h.stats('base')).mean, dots = (await h.stats('preset5')).mean
  const relative = dots.map((v, i) => Math.abs(v - source[i]) / source[i])
  ok(relative.every(v => v <= 0.25), `средний цвет точек близок к исходнику: отклонения ${relative.map(v => `${(v * 100).toFixed(1)}%`).join(', ')}`)
  await h.png('v3-d12-dots', 15)
  await h.moves(0, 20, 'живые точки дрожат при неподвижном ходе 0')
  await h.fxSet(id, 'shatter', fx, { jitterRate: 0 })
  await h.snap('still0', 0)
  await h.snap('still20', 20)
  await h.same('still0', 'still20', 'частота 0 останавливает дрожание')
  await h.reloadKeeps(15)
})
