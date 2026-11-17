// D8: рывок над стыком, точные края, сильный смаз без пустых углов, три режима и шесть видов.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  section('Фотография и цветной кадр встык, рывок на корректирующем')
  await h.reset([1080, 720], 30)
  const photo = await h.photo()
  await h.patch(photo, { start: 0, duration: 1 })
  await h.ev((id) => {
    const S = window.__editor.getState(), c = S.clips.find(c => c.id === id)
    const a = S.assets[c.assetId], P = S.project
    const scale = Math.max(P.width / a.width, P.height / a.height) / Math.min(P.width / a.width, P.height / a.height)
    window.__keys.writeProp(id, 'scale', [scale, scale, 1])
  }, photo)
  await h.add('Shape', { start: 1, duration: 1 }, { fill: [0.15, 0.55, 0.95, 1], size: [1080, 720, 0], radius: 0 })
  await h.snap('base-first', 21)
  await h.snap('base-mid', 29)
  await h.snap('base-last', 38)
  const id = await h.add('Adjust', { start: 0.7, duration: 0.6 })
  const fx = await h.fx(id, 'whip', { auto: 0, p: 0, duration: 17 / 30 })
  await h.snap('zero', 29)
  await h.same('base-mid', 'zero', 'ручной ход 0 не меняет кадр')
  await h.fxSet(id, 'whip', fx, { auto: 1 })
  await h.snap('first', 21)
  await h.same('base-first', 'first', 'первый кадр корректирующего равен исходному')
  await h.snap('last', 38)
  await h.same('base-last', 'last', 'последний кадр корректирующего равен исходному')
  await h.snap('mid', 29)
  await h.differs('base-mid', 'mid', 'рывок со смазом виден в середине')
  const sharpness = await h.ev(() => {
    const sharp = ({ data, W, H }) => {
      let sum = 0
      for (let y = 0; y < H; y++) for (let x = 1; x < W; x++) {
        const i = (y * W + x) * 4
        for (let c = 0; c < 3; c++) sum += Math.abs(data[i + c] - data[i - 4 + c])
      }
      return sum / (H * (W - 1) * 3)
    }
    return { base: sharp(window.__snaps['base-mid']), mid: sharp(window.__snaps.mid) }
  })
  ok(sharpness.base >= sharpness.mid * 3, `средняя разность соседей по горизонтали ${sharpness.base.toFixed(3)} → ${sharpness.mid.toFixed(3)}: смаз снижает резкость минимум втрое`)
  const corners = await Promise.all([[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => h.px('mid', x, y)))
  ok(corners.every(p => p[3] === 255 && p[0] + p[1] + p[2] > 0), 'в середине четыре угла непрозрачны и не чёрные')
  await h.png('v3-d8-mid', 29)
  await h.stable(29)

  section('Уход, приход и шесть видов')
  await h.fxSet(id, 'whip', fx, { auto: 0, mode: 1, p: 0 })
  await h.snap('out-zero', 29)
  await h.fxSet(id, 'whip', fx, { p: 1 })
  await h.snap('out-one', 29)
  await h.fxSet(id, 'whip', fx, { mode: 2, p: 0 })
  await h.snap('in-zero', 29)
  await h.fxSet(id, 'whip', fx, { p: 1 })
  await h.snap('in-one', 29)
  ok((await h.diff('base-mid', 'out-zero')).count === 0 && (await h.diff('base-mid', 'in-one')).count === 0
    && (await h.diff('base-mid', 'out-one')).count > 0 && (await h.diff('base-mid', 'in-zero')).count > 0,
  '«Уход» начинается точно, «Приход» заканчивается точно, противоположные края смазаны')
  await h.fxSet(id, 'whip', fx, { auto: 1, mode: 0, p: 0 })
  const def = await h.fxDef('whip'), different = []
  for (const [i, preset] of def.presets.entries()) {
    await h.fxSet(id, 'whip', fx, Object.fromEntries(def.params.filter(q => def.presets.some(s => q.key in s.values)).map(q => [q.key, preset.values[q.key] ?? q.def])))
    await h.snap(`preset${i}`, 29)
    if (i) different.push((await h.diff(`preset${i - 1}`, `preset${i}`)).count > 0)
  }
  ok(def.presets.length === 6 && different.every(Boolean), 'все шесть видов рисуются и отличаются от соседнего')
  await h.reloadKeeps(29)
})
