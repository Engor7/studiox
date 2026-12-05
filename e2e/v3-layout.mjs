/// Раскладка окна (просьба 2026-12-05): таймлайн внизу на всю ширину окна, терминал слева и правая панель — только
/// по бокам холста над ним. Открытие терминала и смена высоты таймлайна не меняют его ширину; стыки без зазоров.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  const page = h.page
  const box = (sel) => page.locator(sel).first().boundingBox()
  const W = page.viewportSize().width
  // Края в CSS-пикселях: допуск 0.5 px — только округление раскладки
  const near = (a, b) => Math.abs(a - b) <= 0.5

  await h.reset([1080, 1920], 30)
  if (await page.locator('[data-agent-term]').count()) await page.locator('[data-agent-toggle]').click()

  section('терминал закрыт')
  let tl = await box('[data-timeline-panel]')
  ok(near(tl.x, 0) && near(tl.width, W), `таймлайн от левого края на всю ширину: x ${tl.x}, ширина ${tl.width} из ${W}`)
  const side = await box('[data-inspector-panel]')
  ok(near(side.y + side.height, tl.y), `правая панель кончается на верхней границе таймлайна: ${side.y + side.height} / ${tl.y}`)
  const main = await box('main')
  ok(near(main.y + main.height, tl.y), `холст кончается на верхней границе таймлайна: ${main.y + main.height} / ${tl.y}`)
  ok(near(tl.y + tl.height, page.viewportSize().height), `таймлайн до низа окна: ${tl.y + tl.height}`)
  await h.shot('v3-layout-closed')

  section('терминал открыт')
  const width0 = tl.width
  await page.locator('[data-agent-toggle]').click()
  await page.locator('[data-agent-term]').waitFor()
  await h.wait(300)
  tl = await box('[data-timeline-panel]')
  ok(near(tl.x, 0) && near(tl.width, width0), `открытый терминал не сужает таймлайн: x ${tl.x}, ширина ${tl.width}`)
  const term = await box('[data-agent-term]')
  ok(near(term.x, 0) && near(term.y + term.height, tl.y), `терминал слева и кончается на верхней границе таймлайна: ${term.y + term.height} / ${tl.y}`)
  const main1 = await box('main')
  ok(near(main1.x, term.x + term.width) && near(main1.x + main1.width, side.x), `холст между терминалом и правой панелью: ${main1.x}…${main1.x + main1.width}`)
  await h.shot('v3-layout-term')

  section('высота таймлайна мышью')
  const handle = await box('[data-timeline-resize]')
  const y0 = tl.y
  await page.mouse.move(W / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(W / 2, handle.y + handle.height / 2 - 120, { steps: 8 })
  await page.mouse.up()
  tl = await box('[data-timeline-panel]')
  ok(near(y0 - tl.y, 120), `потянул край вверх на 120 px: таймлайн выше на ${(y0 - tl.y).toFixed(1)} px`)
  ok(near(tl.width, width0), `ширина таймлайна та же: ${tl.width}`)
  const term2 = await box('[data-agent-term]')
  const side2 = await box('[data-inspector-panel]')
  ok(near(term2.y + term2.height, tl.y) && near(side2.y + side2.height, tl.y), 'терминал и правая панель стали ниже вместе с холстом')
  await h.shot('v3-layout-tall')
  await page.locator('[data-timeline-resize]').dblclick()
  await page.locator('[data-agent-toggle]').click()
})
