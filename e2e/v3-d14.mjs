// D14: мягкие складки на фотографии, крепление, движение ветра и шесть готовых видов ткани.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  section('Фотография становится полотном')
  await h.reset([1080, 900], 30)
  const id = await h.photo()
  await h.set(id, 'scale', [0.75, 0.75, 1])
  await h.snap('base')
  const fx = await h.fx(id, 'cloth', { amount: 0 })
  await h.snap('zero')
  await h.same('base', 'zero', 'сила 0 сохраняет фотографию до байта')
  await h.fxSet(id, 'cloth', fx, { amount: 1 })
  await h.snap('on', 15)
  await h.differs('base', 'on', 'на фотографии видны складки и матовый свет')
  await h.moves(0, 15)
  await h.stable(40)
  await h.png('v3-d14-cloth', 15)

  section('Верх полотна закреплён')
  await h.fxSet(id, 'cloth', fx, { pins: 1 })
  await h.snap('pinned', 15)
  const strips = await h.ev(() => {
    const { data: base, W, H } = window.__snaps.base, pinned = window.__snaps.pinned.data
    let x0 = W, x1 = 0, y0 = H, y1 = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = ((H - 1 - y) * W + x) * 4
      if (base[i] + base[i + 1] + base[i + 2] <= 12) continue
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
    }
    const rows = Math.max(1, Math.round((y1 - y0 + 1) * 0.02))
    const difference = (start) => {
      let sum = 0
      for (let y = start; y < start + rows; y++) for (let x = x0; x <= x1; x++) {
        const i = ((H - 1 - y) * W + x) * 4
        for (let c = 0; c < 3; c++) sum += Math.abs(base[i + c] - pinned[i + c])
      }
      return sum / (rows * (x1 - x0 + 1) * 3)
    }
    return { top: difference(y0), bottom: difference(y1 - rows + 1) }
  })
  ok(strips.bottom > 0 && strips.top * 3 <= strips.bottom,
    `верхние 2% меняются минимум втрое слабее нижних: ${strips.top.toFixed(3)} / ${strips.bottom.toFixed(3)}`)

  section('Готовые виды и сохранение')
  const def = await h.fxDef('cloth'), different = []
  for (const [i, preset] of def.presets.entries()) {
    await h.fxSet(id, 'cloth', fx, Object.fromEntries(def.params.filter(q => def.presets.some(s => q.key in s.values)).map(q => [q.key, preset.values[q.key] ?? q.def])))
    await h.snap(`preset${i}`, 15)
    if (i) different.push((await h.diff(`preset${i - 1}`, `preset${i}`)).count > 0)
    if (preset.label === 'Флаг') await h.png('v3-d14-flag', 15)
  }
  ok(def.category === 'Стилизация' && def.presets.length === 6 && different.every(Boolean),
    'шесть видов в разделе «Стилизация» рисуются и отличаются от соседнего')
  await h.reloadKeeps(40)
})
