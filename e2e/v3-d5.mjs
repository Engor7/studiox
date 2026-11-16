// D5: ручная камера и тряска, отражённые края фотографии и свободный выход текста за рамку.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  section('Ручная камера, нейтральность и повтор кадра')
  await h.reset()
  const id = await h.photo()
  await h.snap('base')
  const corners = await h.ev(() => {
    const { data, W, H } = window.__snaps.base
    let x0 = W, y0 = H, x1 = 0, y1 = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4
      if (data[i] + data[i + 1] + data[i + 2] === 0) continue
      x0 = Math.min(x0, x); x1 = Math.max(x1, x)
      y0 = Math.min(y0, y); y1 = Math.max(y1, y)
    }
    return [[x0 + 1, y0 + 1], [x1 - 1, y0 + 1], [x0 + 1, y1 - 1], [x1 - 1, y1 - 1]]
      .map(([x, y]) => [x / (W - 1), 1 - y / (H - 1)])
  })
  const fx = await h.fx(id, 'shake', { amount: 0 })
  await h.snap('zero')
  await h.same('base', 'zero', 'сила 0 не меняет фотографию')
  await h.fxSet(id, 'shake', fx, { amount: 1 })
  await h.snap('on')
  await h.differs('base', 'on', 'ручная камера сдвигает фотографию')
  await h.stable(10)
  await h.moves(0, 7)

  section('Шесть видов, смаз и закрытые края')
  const def = await h.fxDef('shake'), different = []
  for (const [i, p] of def.presets.entries()) {
    await h.fxSet(id, 'shake', fx, Object.fromEntries(def.params.filter(q => def.presets.some(s => q.key in s.values)).map(q => [q.key, p.values[q.key] ?? q.def])))
    await h.snap(`p${i}`, 12)
    if (i) different.push((await h.diff(`p${i - 1}`, `p${i}`)).count > 0)
  }
  ok(def.presets.length === 6 && different.every(Boolean), 'шесть готовых видов рисуются и отличаются от соседнего')
  await h.fxSet(id, 'shake', fx, Object.fromEntries(def.params.map(q => [q.key, def.presets[2].values[q.key] ?? q.def])))
  await h.snap('shake', 12)
  await h.png('v3-d5-photo', 12)
  const edgePixels = await Promise.all(corners.map(([x, y]) => h.px('shake', x, y)))
  ok(edgePixels.every(p => p[3] === 255 && p.slice(0, 3).some(v => v > 0)), `четыре угла фотографии непрозрачны и не чёрные: ${JSON.stringify(edgePixels)}`)
  await h.fxSet(id, 'shake', fx, { blur: 0 })
  await h.snap('sharp', 12)
  await h.differs('shake', 'sharp', 'смаз меняет кадр при тряске')

  section('Текст за исходной рамкой и сохранение')
  await h.reset()
  const text = await h.text('ТРЯСКА', { fontSize: 160 })
  const box = await h.ev(async (id) => {
    const { measureText, textParams } = await import('/src/render/text.ts')
    const { clips, project } = window.__editor.getState(), c = clips.find(c => c.id === id)
    const { w, h } = measureText(c, textParams(c, 0, project.fps))
    const [x, y] = c.props.position.v
    return [x - w / 2, y - h / 2, x + w / 2, y + h / 2]
  }, text)
  await h.fx(text, 'shake', { freq: 9, shift: 22, rot: 1.2, rough: 0.6, blur: 0.8 })
  let outside = 0
  for (let frame = 0; frame <= 20 && outside === 0; frame++) {
    await h.snap('text', frame)
    outside = await h.ev((box) => {
      const { data, W, H } = window.__snaps.text
      let count = 0
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (x >= box[0] - 1 && x <= box[2] + 1 && H - 1 - y >= box[1] - 1 && H - 1 - y <= box[3] + 1) continue
        const i = (y * W + x) * 4
        if (data[i] + data[i + 1] + data[i + 2] > 12) count++
      }
      return count
    }, box)
  }
  ok(outside > 0, `буквы выходят за прежнюю рамку текста в кадрах 0–20: ${outside} пикселей`)
  await h.reloadKeeps(12)
})
