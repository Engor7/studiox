/// Раскладка «Холст справа» (просьба 2026-12-07, для рилсов и предпросмотров): «Меню → Раскладка». Холст у правого края окна
/// от шапки до самого низа, правая панель (слой) переезжает влево — между левой панелью и холстом, таймлайн укорачивается
/// и стоит под панелями. Ширина холста — по формату кадра во всю высоту, тянется мышью за левый край, двойной клик — снова
/// по формату. Выбор переживает перезагрузку, «Обычная» возвращает прежнюю раскладку до пикселя.
/// Положения — по прямоугольникам элементов, углы и щели — пикселями настоящего снимка (что видит пользователь).
import { ok, section, smoke } from './smoke.mjs'

const GAP = 4
const DARK = { bg: [9, 9, 12], panel: [17, 17, 22], stage: [23, 23, 29] }
const same = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 1)
// Прямоугольники элементов в CSS-пикселях дробные лишь от округления раскладки: допуск полпикселя
const near = (a, b, d = 0.5) => Math.abs(a - b) <= d

await smoke(async (h) => {
  const page = h.page
  const box = (sel) => page.locator(sel).first().boundingBox()
  const W = page.viewportSize().width, H = page.viewportSize().height
  const boxes = async () => ({
    head: await box('header'),
    left: await box('[data-effects-panel]'),
    main: await box('main'),
    side: await box('[data-inspector-panel]'),
    tl: await box('[data-timeline-panel]'),
    frame: await box('[data-stage-window] canvas'),
  })
  const pixels = async (points) => {
    const png = await page.screenshot({ scale: 'css' })
    return page.evaluate(async ({ b64, points }) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
      const cv = new OffscreenCanvas(bmp.width, bmp.height)
      const g = cv.getContext('2d')
      g.drawImage(bmp, 0, 0)
      return points.map(([x, y]) => [...g.getImageData(Math.floor(x), Math.floor(y), 1, 1).data.slice(0, 3)])
    }, { b64: png.toString('base64'), points })
  }
  const pickLayout = async (label) => {
    await page.getByRole('button', { name: 'Меню' }).click()
    await page.getByText('Раскладка', { exact: true }).hover()
    const item = page.getByText(label, { exact: true })
    await item.waitFor()
    await h.wait(150)
    await item.click()
    await h.wait(400)
  }
  const marks = () => page.locator('button').filter({ hasText: /^(Обычная|Холст справа)$/ }).evaluateAll((els) => els.map((e) => [e.textContent, !!e.querySelector('svg')]))

  await h.ev(() => ['studiox.layout', 'studiox.stageWidth', 'studiox.theme'].forEach((k) => localStorage.removeItem(k)))
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__project)
  await h.reset([1080, 1920], 30)
  await h.shape()
  await h.ev(() => window.__editor.getState().setSelection([]))
  await h.wait(500)

  section('по умолчанию обычная раскладка')
  ok((await page.locator('[data-layout]').getAttribute('data-layout')) === 'normal', 'без выбора — обычная')
  const before = await boxes()
  ok(near(before.main.x, before.left.x + before.left.width + GAP) && near(before.side.x, before.main.x + before.main.width + GAP) && near(before.side.x + before.side.width, W), 'холст между панелями, правая панель у края окна')
  ok(near(before.tl.x, 0) && near(before.tl.width, W) && near(before.tl.y, before.main.y + before.main.height + GAP), 'таймлайн под ними на всю ширину окна')

  section('Меню → Раскладка → Холст справа')
  await page.getByRole('button', { name: 'Меню' }).click()
  await page.getByText('Раскладка', { exact: true }).hover()
  await page.getByText('Обычная', { exact: true }).waitFor()
  ok(JSON.stringify(await marks()) === JSON.stringify([['Обычная', true], ['Холст справа', false]]), 'галочка у обычной')
  await h.shot('v3-tall-layout-menu')
  await page.keyboard.press('Escape')
  await h.wait(150)
  await pickLayout('Холст справа')
  ok((await page.locator('[data-layout]').getAttribute('data-layout')) === 'tall', 'включилась «Холст справа»')
  ok((await h.ev(() => localStorage.getItem('studiox.layout'))) === 'tall', 'выбор запомнен')
  let b = await boxes()
  ok(near(b.main.x + b.main.width, W) && near(b.main.y, b.head.y + b.head.height + GAP) && near(b.main.y + b.main.height, H), `холст у правого края от шапки до низа окна: ${b.main.x}…${b.main.x + b.main.width} × ${b.main.y}…${b.main.y + b.main.height}`)
  ok(near(b.left.x, 0) && near(b.side.x, b.left.x + b.left.width + GAP) && near(b.main.x, b.side.x + b.side.width + GAP), 'слева направо: левая панель, панель слоя, холст — через щели')
  ok(near(b.left.y, b.main.y) && near(b.side.y, b.main.y) && near(b.side.height, b.left.height), 'панели от шапки, одной высоты')
  ok(near(b.tl.x, 0) && near(b.tl.x + b.tl.width, b.main.x - GAP) && near(b.tl.y, b.left.y + b.left.height + GAP) && near(b.tl.y + b.tl.height, H), 'таймлайн под панелями до холста, у низа окна')
  ok(near(b.tl.height, before.tl.height), `высота таймлайна прежняя: ${b.tl.height}`)
  // Вписанный кадр 9:16: поля 14 px сверху и снизу, 16 px по бокам (PAD_Y, PAD_X в stageView). Ширина кадра округляется вниз
  // до целого пикселя, высота идёт за ней: теряется меньше 16/9 px
  ok(b.frame.height <= b.main.height - 28 && b.frame.height > b.main.height - 28 - 16 / 9 && near(b.frame.width, b.frame.height * 9 / 16, 1), `кадр во всю высоту: ${b.frame.width}×${b.frame.height} в области ${b.main.width}×${b.main.height}`)
  ok(near(b.main.width, b.frame.width + 32, 1.5), `ширина холста по формату кадра: ${b.main.width} = ${b.frame.width} + 32`)
  // Угол холста скруглён только у щели сверху-слева; справа и снизу край окна — прямые. У таймлайна теперь справа щель
  const [tlCorner, trCorner, blCorner, tlTopRight, sideBR, gapStage] = await pixels([
    [b.main.x + 0.5, b.main.y + 0.5],
    [W - 0.5, b.main.y + 0.5],
    [b.main.x + 0.5, H - 0.5],
    [b.tl.x + b.tl.width - 0.5, b.tl.y + 0.5],
    [b.side.x + b.side.width - 0.5, b.side.y + b.side.height - 0.5],
    [b.main.x - GAP / 2, b.main.y + b.main.height / 2],
  ])
  ok(same(tlCorner, DARK.bg), `левый верхний угол холста скруглён: ${tlCorner}`)
  ok(same(trCorner, DARK.stage) && same(blCorner, DARK.stage), `углы холста у края окна прямые: ${trCorner} / ${blCorner}`)
  ok(same(tlTopRight, DARK.bg), `правый верхний угол таймлайна у щели скруглён: ${tlTopRight}`)
  ok(same(sideBR, DARK.bg), `у панели слоя между щелями скруглены все углы: ${sideBR}`)
  ok(same(gapStage, DARK.bg), `между холстом и таймлайном щель цвета фона: ${gapStage}`)
  await h.ev(() => window.__editor.getState().setSelection([window.__editor.getState().clips[0].id]))
  await h.wait(400)
  ok(await page.locator('[data-inspector-panel] [data-prop="position"]').first().isVisible(), 'выделенный слой: настройки в панели между левой и холстом')
  // Панель таймлайна стала уже: кнопки справа в одну строку, ползунок масштаба внутри панели, а не под линейкой
  const bar = await page.locator('[data-timeline-transport]').evaluate((e) => e.parentElement.getBoundingClientRect().toJSON())
  const slider = await box('input[aria-label="Масштаб таймлайна"]')
  const meterBtn = await box('[data-meters-button]')
  ok(slider.y >= bar.y && slider.y + slider.height <= bar.y + bar.height && near(slider.y + slider.height / 2, meterBtn.y + meterBtn.height / 2, 2), `ползунок масштаба в одной строке с кнопками: ${slider.y.toFixed(1)} в панели ${bar.y}…${bar.y + bar.height}`)
  ok(slider.x + slider.width <= b.tl.x + b.tl.width, 'ползунок не выходит за таймлайн')
  await h.shot('v3-tall-layout')

  section('ширина холста мышью, двойной клик — по формату')
  const handle = await box('[data-stage-resize]')
  ok(near(handle.x + handle.width / 2, b.main.x - GAP / 2, 1), 'ручка ширины в щели слева от холста')
  const auto = b.main.width
  await page.mouse.move(handle.x + handle.width / 2, b.main.y + 300)
  await page.mouse.down()
  await page.mouse.move(handle.x + handle.width / 2 - 60, b.main.y + 300, { steps: 4 })
  await page.mouse.move(handle.x + handle.width / 2 - 120, b.main.y + 300, { steps: 4 })
  await page.mouse.up()
  await h.wait(300)
  let d = await boxes()
  ok(near(d.main.width, auto + 120, 1) && near(d.main.x + d.main.width, W), `холст шире на 120 px и у правого края: ${d.main.width}`)
  ok(near(d.side.width, b.side.width - 120, 1) && near(d.tl.width, b.tl.width - 120, 1), 'панель слоя и таймлайн уже на столько же')
  ok((await h.ev(() => Number(localStorage.getItem('studiox.stageWidth')))) === Math.round(d.main.width), 'ширина запомнена')
  // Шире, чем оставляет минимум панели слоя (300 px), холст не растёт
  await page.mouse.move(handle.x - 120 + handle.width / 2, b.main.y + 300)
  await page.mouse.down()
  await page.mouse.move(40, b.main.y + 300, { steps: 6 })
  await page.mouse.up()
  await h.wait(300)
  d = await boxes()
  ok(near(d.side.width, 300, 1), `панель слоя не уже 300 px: ${d.side.width}`)
  const hd = await box('[data-stage-resize]')
  await page.mouse.dblclick(hd.x + hd.width / 2, b.main.y + 300)
  await h.wait(300)
  d = await boxes()
  ok(near(d.main.width, auto, 1), `двойной клик — снова по формату кадра: ${d.main.width}`)
  ok((await h.ev(() => localStorage.getItem('studiox.stageWidth'))) === '', 'своя ширина забыта')

  section('высота таймлайна: холст остаётся во всю высоту')
  const top = await box('[data-timeline-resize]')
  await page.mouse.move(b.tl.x + 200, top.y + top.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.tl.x + 200, top.y + top.height / 2 - 80, { steps: 5 })
  await page.mouse.up()
  await h.wait(300)
  d = await boxes()
  ok(near(d.tl.height, b.tl.height + 80, 1) && near(d.left.height, b.left.height - 80, 1), `таймлайн выше на 80 px, панели ниже: ${d.tl.height}`)
  ok(near(d.main.y, b.main.y) && near(d.main.height, b.main.height), 'холст не изменился')
  await page.mouse.dblclick(b.tl.x + 200, (await box('[data-timeline-resize]')).y + 6)
  await h.wait(200)

  section('открытые индикаторы уровня: угол у щели к холсту скруглён')
  await page.locator('[data-meters-button]').click()
  await h.wait(300)
  const meters = await box('[data-audio-meters]')
  ok(near(meters.x + meters.width, b.main.x - GAP), 'индикаторы справа от таймлайна, до щели у холста')
  const [mCorner] = await pixels([[meters.x + meters.width - 0.5, meters.y + 0.5]])
  ok(same(mCorner, DARK.bg), `правый верхний угол индикаторов скруглён: ${mCorner}`)
  await page.locator('[data-meters-button]').click()

  section('перезагрузка оставляет раскладку')
  await h.ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__project)
  await h.wait(600)
  d = await boxes()
  ok(near(d.main.x + d.main.width, W) && near(d.main.y + d.main.height, H) && near(d.main.width, auto, 1), 'после перезагрузки — холст справа во всю высоту')

  section('16:9 — холст по формату оставляет панели слою её обычную ширину')
  await h.ev(() => window.__editor.getState().setProject({ width: 1920, height: 1080 }))
  await h.wait(400)
  d = await boxes()
  ok(near(d.side.width, 360, 1) && near(d.main.x + d.main.width, W), `горизонтальный кадр: холст ${d.main.width}, панель слоя ${d.side.width} (обычная ширина 360)`)
  await h.shot('v3-tall-layout-16x9')
  await h.ev(() => window.__editor.getState().setProject({ width: 1080, height: 1920 }))
  await h.wait(300)

  section('Обычная — прежняя раскладка до пикселя')
  await pickLayout('Обычная')
  const after = await boxes()
  for (const k of ['head', 'left', 'main', 'side', 'tl', 'frame']) {
    ok(['x', 'y', 'width', 'height'].every((p) => near(after[k][p], before[k][p])), `${k}: ${JSON.stringify(after[k])} как было`)
  }
  await h.ev(() => ['studiox.layout', 'studiox.stageWidth'].forEach((k) => localStorage.removeItem(k)))
})
