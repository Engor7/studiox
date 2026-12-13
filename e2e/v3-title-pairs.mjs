/// Пара шрифтов в инспекторе и вырез до прозрачности поверх настоящей фотографии.
import { writeStrip } from './strip.mjs'
import { ok, smoke, OUT } from './smoke.mjs'

await smoke(async h => {
  await h.reset([960, 540])
  const photo = await h.photo()
  const id = await h.text('Лето\nв городе', { position: [480, 270, 0], fontSize: 184 })
  await h.select(id)
  const { page } = h
  await page.getByRole('button', { name: 'Пары шрифтов', exact: true }).click()
  const cards = page.locator('[data-title-pair]')
  ok(await cards.count() === 6, 'шесть пар в инспекторе')
  await page.waitForTimeout(350)
  await h.ev(() => window.__history.resetHistory())
  await cards.first().click()
  const c = await h.clip(id)
  ok(c.fontFamily === 'Onest' && c.accent.fontFamily === 'Caveat' && c.accent.fontWeight === 700, 'Дневник — Onest и Caveat')
  ok(c.text === 'Лето\nв городе', 'прописные не попадают в исходный текст')
  await h.ev(() => window.__history.undo())
  ok((await h.clip(id)).accent === null, 'одна отмена возвращает обычную надпись')
  const tiles = []
  for (const card of await cards.all()) {
    await card.click()
    tiles.push({ label: await card.innerText(), png: await h.ev(() => window.__frame.framePng(0)) })
  }
  await writeStrip(page, OUT + '/v3-title-pairs.png', tiles, { cols: 2, width: 480 })
  await cards.first().click()
  await page.locator('[data-disclosure="Пары шрифтов"] [data-prop="accentGap"]').scrollIntoViewIfNeeded()
  await h.shot('v3-title-pairs-panel')
  await h.set(id, 'opacity', 0)
  await h.snap('photo')
  await h.set(id, 'opacity', 1)
  await h.keys(id, 'accentGap', [[0, 0], [30, 0.06]])
  await h.snap('closed')
  await h.snap('open', 30)
  const pixels = await h.ev(() => {
    const { closed, open, photo } = window.__snaps
    let cut = 0, signature = 0
    for (let i = 0; i < closed.data.length; i += 4) {
      const match = (a, b) => [0,1,2].every(k => a.data[i+k] === b.data[i+k])
      if ([0,1,2].every(k => closed.data[i+k] === 255) && !match(closed, photo) && match(open, photo)) cut++
      if ([255,220,99].every((v,k) => open.data[i+k] === v) && match(open, closed)) signature++
    }
    return { cut, signature }
  })
  ok(pixels.cut > 0, 'на месте белых букв исходные пиксели фото до байта — ' + pixels.cut)
  ok(pixels.signature > 0, 'заливка подписи #ffdc63 не меняется вместе с просветом')
  await h.strip('v3-title-gap', [0, 10, 20, 30])
  await h.stable(15)
  await h.reloadKeeps(15)
  await h.set(photo, 'opacity', 0)
  await h.ev(() => window.__editor.getState().setProject({ background: 'transparent' }))
  await h.snap('a', 0)
  await h.snap('b', 30)
  ok(await h.ev(() => {
    const { a, b } = window.__snaps
    return a.data.some((v, i) => i % 4 === 3 && v === 255 && b.data[i] === 0)
  }), 'просвет стирает альфу до нуля')
})
