/// Раскладка окна (просьбы 2026-12-05, 2026-12-06): таймлайн внизу на всю ширину окна; над ним слева панель со вкладками
/// «Эффекты · Анимации · Чат» (терминал — во вкладке «Чат»), холст и правая панель без вкладок. Ширины колонок и высота таймлайна
/// меняются мышью и не меняют ширину таймлайна. Области — отдельные блоки: между ними щель GAP, у края окна щели нет (просьбы 2026-12-07).
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  const page = h.page
  const box = (sel) => page.locator(sel).first().boundingBox()
  const W = page.viewportSize().width
  // Края в CSS-пикселях: допуск 0.5 px — только округление раскладки
  const near = (a, b) => Math.abs(a - b) <= 0.5
  // Щель между блоками (gap-1 в App.tsx); у края окна блоки встык
  const GAP = 4
  const H = page.viewportSize().height

  await h.reset([1080, 1920], 30)

  section('раскладка')
  // Текст «Меню» в шапке и вкладки «Эффекты» под ним — на одной вертикали (просьба 2026-12-07)
  const textX = (sel) => page.locator(sel).first().evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect().x })
  const menuX = await textX('header button:text-is("Меню")')
  const fxX = await textX('[data-side-tab="effects"]')
  ok(near(menuX, fxX), `«Меню» и «Эффекты» на одной линии: ${menuX} и ${fxX}`)
  ok((await page.locator('[data-agent-toggle]').count()) === 0, 'кнопки «Терминал» в шапке нет')
  const tabs = await page.locator('[data-effects-panel] [data-side-tab]').evaluateAll((els) => els.map((e) => e.textContent))
  ok(tabs.join(' ') === 'Эффекты Анимации Чат', `вкладки левой панели по порядку: ${tabs.join(' · ')}`)
  ok((await page.locator('[data-inspector-panel] [data-side-tab]').count()) === 0, 'у правой панели вкладок нет')
  let tl = await box('[data-timeline-panel]')
  ok(near(tl.x, 0) && near(tl.width, W), `таймлайн от левого края на всю ширину окна: x ${tl.x}, ширина ${tl.width} из ${W}`)
  ok(near(tl.y + tl.height, H), `таймлайн до низа окна: ${tl.y + tl.height}`)
  const side = await box('[data-inspector-panel]')
  const left = await box('[data-effects-panel]')
  const main = await box('main')
  ok(near(left.x, 0) && near(left.y + left.height + GAP, tl.y), `левая панель у левого края, до таймлайна через щель: x ${left.x}, низ ${left.y + left.height}`)
  ok(near(main.x, left.x + left.width + GAP) && near(main.x + main.width + GAP, side.x), `холст между левой и правой панелями через щели: ${main.x}…${main.x + main.width}`)
  ok(near(side.x + side.width, W), `правая панель до правого края окна: ${side.x + side.width}`)
  ok(near(side.y + side.height + GAP, tl.y) && near(main.y + main.height + GAP, tl.y), `холст и правая панель кончаются над таймлайном через щель: ${side.y + side.height} / ${tl.y}`)
  await h.shot('v3-layout-layer')

  section('чат во вкладке левой панели — таймлайн тот же')
  await page.locator('[data-side-tab="chat"]').click()
  await page.locator('[data-agent-term]').waitFor()
  await h.wait(300)
  const term = await box('[data-agent-term]')
  ok(near(term.x, left.x) && term.x + term.width <= left.x + left.width + 0.5, `терминал внутри левой панели: ${term.x}…${term.x + term.width}`)
  ok(near(term.y + term.height + GAP, tl.y), `терминал кончается над таймлайном через щель: ${term.y + term.height}`)
  tl = await box('[data-timeline-panel]')
  ok(near(tl.x, 0) && near(tl.width, W), `открытый чат не сужает таймлайн: ${tl.width}`)
  await h.shot('v3-layout-chat')

  section('ширина панели мышью')
  const grip = await box('[data-side-resize]')
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 200)
  await page.mouse.down()
  await page.mouse.move(grip.x + grip.width / 2 - 150, grip.y + 200, { steps: 8 })
  await page.mouse.up()
  const side1 = await box('[data-inspector-panel]')
  ok(near(side1.width - side.width, 150), `потянул левый край на 150 px: панель ${side.width} → ${side1.width}`)
  const main1 = await box('main')
  ok(near(main1.x + main1.width + GAP, side1.x), 'холст сузился ровно до панели')
  tl = await box('[data-timeline-panel]')
  ok(near(tl.width, W), `ширина таймлайна та же: ${tl.width}`)

  section('ширина левой панели мышью')
  const lgrip = await box('[data-fx-column-resize]')
  await page.mouse.move(lgrip.x + lgrip.width / 2, lgrip.y + 200)
  await page.mouse.down()
  await page.mouse.move(lgrip.x + lgrip.width / 2 + 80, lgrip.y + 200, { steps: 8 })
  await page.mouse.up()
  const left1 = await box('[data-effects-panel]')
  ok(near(left1.width - left.width, 80), `потянул правый край на 80 px: панель ${left.width} → ${left1.width}`)
  ok(near((await box('main')).x, left1.x + left1.width + GAP), 'холст начинается сразу за щелью после левой панели')
  ok(near((await box('[data-timeline-panel]')).width, W), 'ширина таймлайна та же')

  section('высота таймлайна мышью')
  const handle = await box('[data-timeline-resize]')
  const y0 = tl.y
  await page.mouse.move(W / 3, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(W / 3, handle.y + handle.height / 2 - 120, { steps: 8 })
  await page.mouse.up()
  tl = await box('[data-timeline-panel]')
  ok(near(y0 - tl.y, 120), `потянул край вверх на 120 px: таймлайн выше на ${(y0 - tl.y).toFixed(1)} px`)
  ok(near(tl.width, W), `ширина таймлайна та же: ${tl.width}`)
  const side2 = await box('[data-inspector-panel]')
  ok(near(side2.y + side2.height + GAP, tl.y) && near((await box('[data-effects-panel]')).y + (await box('[data-effects-panel]')).height + GAP, tl.y), 'обе панели стали ниже вместе с холстом')
  await h.shot('v3-layout-tall')
  await page.locator('[data-timeline-resize]').dblclick()
})
