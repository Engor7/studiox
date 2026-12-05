/// Окно «Время» у слоя (просьба 2026-12-05): раздела «Время» во вкладке «Слой» нет; пункт «Время…» меню клипа открывает
/// окошко рядом с местом вызова — начало, конец, длина (у видео ещё «Из исходника с»). Ввод с клавиатуры, Enter и
/// клик мимо применяют, Esc закрывает, правка — одна отмена. «Начало на плейхед» — в меню.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ok, section, smoke } from './smoke.mjs'

const FIX = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures')

await smoke(async (h) => {
  const page = h.page
  const pop = page.locator('[data-time-popover]')
  const field = (i) => pop.locator('input').nth(i)
  const type = async (i, text, key = 'Enter') => {
    await field(i).click()
    await field(i).fill(text)
    if (key) await field(i).press(key)
    // История делит правки паузой (SETTLE_MS в lib/history.ts): человек между полями тратит больше
    await h.wait(500)
  }
  const openAt = async (id, dx = 0.3) => {
    const b = await page.locator(`[data-clip="${id}"]`).boundingBox()
    const at = { x: b.x + b.width * dx, y: b.y + b.height / 2 }
    await page.mouse.click(at.x, at.y, { button: 'right' })
    await page.getByRole('button', { name: 'Время…', exact: true }).click()
    await pop.waitFor()
    return at
  }
  // Время сравнивается с точностью до кадра: 30 к/с — 1/30 с, допуск — половина кадра
  const near = (a, b) => Math.abs(a - b) < 1 / 60

  await h.reset([1080, 1920], 30)
  const id = await h.shape([0.9, 0.3, 0.2, 1], [400, 400])
  await h.patch(id, { start: 0, duration: 4 })
  await h.select(id)

  section('раздела «Время» во вкладке «Слой» нет')
  ok((await page.locator('[data-section="Время"]').count()) === 0, 'раздела «Время» нет')

  section('окно у места вызова')
  const at = await openAt(id)
  const box = await pop.boundingBox()
  // Ниже точки не помещается — окно встаёт над ней: низ окна у места клика
  ok(Math.abs(box.x - at.x) <= 1 && (Math.abs(box.y - at.y) <= 1 || Math.abs(box.y + box.height - at.y) <= 1), `окно открылось у места клика: ${box.x.toFixed(0)},${box.y.toFixed(0)}…${(box.y + box.height).toFixed(0)} при клике ${at.x.toFixed(0)},${at.y.toFixed(0)}`)
  ok(box.y + box.height <= page.viewportSize().height && box.x + box.width <= page.viewportSize().width, 'окно целиком в окне браузера')
  const text = await pop.innerText()
  ok(/Начало/.test(text) && /Конец/.test(text) && /Длина/.test(text) && !/Из исходника/.test(text), 'у фигуры — начало, конец и длина')
  ok((await page.getByRole('dialog', { name: 'Время слоя' }).count()) === 1, 'окно — диалог «Время слоя»')
  await h.shot('v3-time-popover')

  section('ввод значений')
  await type(2, '2')
  let c = await h.clip(id)
  ok(near(c.duration, 2), `длина 2 с: ${c.duration}`)
  ok((await pop.count()) === 1, 'после Enter окно остаётся: можно поправить ещё')
  await type(0, '1')
  c = await h.clip(id)
  ok(near(c.start, 1) && near(c.duration, 2), `начало 1 с, клип сдвинулся целиком: ${c.start} + ${c.duration}`)
  await type(1, '3.5')
  c = await h.clip(id)
  ok(near(c.start + c.duration, 3.5 + 1 / 30), `конец — последний кадр на 3,5 с: ${(c.start + c.duration).toFixed(4)}`)
  await h.undo()
  c = await h.clip(id)
  ok(near(c.start + c.duration, 3), `одна отмена — прежний конец: ${c.start} + ${c.duration}`)

  section('клик мимо применяет введённое, Esc закрывает')
  await type(2, '1', null)
  await page.mouse.click(30, 300)
  await h.wait(100)
  c = await h.clip(id)
  ok((await pop.count()) === 0 && near(c.duration, 1), `клик мимо закрыл окно и применил длину 1 с: ${c.duration}`)
  await openAt(id)
  await page.keyboard.press('Escape')
  ok((await pop.count()) === 0, 'Esc закрывает окно')

  section('«Начало на плейхед» — в меню клипа')
  await h.ev(() => window.__playback.seek(2))
  const b = await page.locator(`[data-clip="${id}"]`).boundingBox()
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2, { button: 'right' })
  // В названии пункта — и подсказка клавиши «[»
  await page.getByRole('button', { name: /^Начало на плейхед/ }).click()
  c = await h.clip(id)
  const ph = await h.ev(() => window.__editor.getState().time)
  // Плейхед стоит на кадре: начало — начало этого кадра
  ok(near(c.start, Math.floor(ph * 30 + 1e-6) / 30), `начало на плейхеде: ${c.start.toFixed(4)} при плейхеде ${ph.toFixed(4)}`)

  section('видео: «Из исходника с», у края окна — над точкой')
  const video = await h.media(path.join(FIX, 'a4b-flower.mp4'))
  await h.select(video)
  await page.locator('[data-timeline-resize]').dblclick()
  const vb = await page.locator(`[data-clip="${video}"]`).boundingBox()
  // Клик у нижнего правого края: окно уходит влево и вверх, но остаётся у точки
  const vat = { x: Math.min(vb.x + vb.width - 4, page.viewportSize().width - 20), y: vb.y + vb.height / 2 }
  await page.mouse.click(vat.x, vat.y, { button: 'right' })
  await page.getByRole('button', { name: 'Время…', exact: true }).click()
  await pop.waitFor()
  const vbox = await pop.boundingBox()
  ok(/Из исходника/.test(await pop.innerText()), 'у видео есть «Из исходника с»')
  ok(vbox.x + vbox.width <= page.viewportSize().width - 7 && vbox.y >= 7 && vbox.y + vbox.height <= page.viewportSize().height, `окно целиком в окне браузера: ${vbox.x.toFixed(0)},${vbox.y.toFixed(0)} ${vbox.width}×${vbox.height.toFixed(0)}`)
  ok(vbox.y + vbox.height <= vat.y + 1 || vbox.y >= vat.y - 1, 'окно над точкой или под ней, а не поверх')
  await h.shot('v3-time-popover-video')
  // Клип во всё видео сдвигать внутри исходника некуда: сначала короче
  await type(2, '1')
  await type(3, '0.5')
  ok(near((await h.clip(video)).srcIn, 0.5), `«Из исходника с» 0,5 с: ${(await h.clip(video)).srcIn}`)
  await page.keyboard.press('Escape')
}, { viewport: { width: 1512, height: 945 } })
