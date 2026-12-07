/// Раскладка «Холст справа» (просьба 2026-12-07, для рилсов и предпросмотров): «Меню → Раскладка». Холст у правого края окна
/// от шапки до самого низа, правая панель (слой) переезжает влево — между левой панелью и холстом, таймлайн укорачивается
/// и стоит под панелями. Ширина холста — по формату кадра во всю высоту, тянется мышью за левый край, двойной клик — снова
/// по формату. Панели делят место долями, по умолчанию поровну; край между ними тянется, двойной клик — снова поровну.
/// «Инструменты колонкой»: кнопки шапки столбцом справа от панели слоя, в два ряда, когда по высоте не помещаются; окна
/// инструментов открываются сбоку от кнопки. Выбор переживает перезагрузку, «Обычная» и «Инструменты в шапке» возвращают
/// прежнюю раскладку до пикселя.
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

  await h.ev(() => ['studiox.layout', 'studiox.stageWidth', 'studiox.theme', 'studiox.tallSplit', 'studiox.tools'].forEach((k) => localStorage.removeItem(k)))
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
  ok(near(b.left.width, b.side.width, 1) && b.left.width > 400, `панели поровну: ${b.left.width} и ${b.side.width}`)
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
  ok(near(d.left.width, b.left.width - 60, 1) && near(d.side.width, b.side.width - 60, 1) && near(d.tl.width, b.tl.width - 120, 1), `панели уже поровну на 60 px, таймлайн на 120: ${d.left.width} / ${d.side.width}`)
  ok((await h.ev(() => Number(localStorage.getItem('studiox.stageWidth')))) === Math.round(d.main.width), 'ширина запомнена')
  // Шире, чем оставляют минимумы панелей (260 и 300 px), холст не растёт
  await page.mouse.move(handle.x - 120 + handle.width / 2, b.main.y + 300)
  await page.mouse.down()
  await page.mouse.move(40, b.main.y + 300, { steps: 6 })
  await page.mouse.up()
  await h.wait(300)
  d = await boxes()
  ok(near(d.left.width, 260, 1) && near(d.side.width, 300, 1), `панели не уже своих минимумов: ${d.left.width} / ${d.side.width}`)
  const hd = await box('[data-stage-resize]')
  await page.mouse.dblclick(hd.x + hd.width / 2, b.main.y + 300)
  await h.wait(300)
  d = await boxes()
  ok(near(d.main.width, auto, 1), `двойной клик — снова по формату кадра: ${d.main.width}`)
  ok((await h.ev(() => localStorage.getItem('studiox.stageWidth'))) === '', 'своя ширина забыта')

  section('панели долями: край между ними мышью, двойной клик — поровну')
  const split = await box('[data-fx-column-resize]')
  const sx = split.x + split.width / 2
  ok(near(sx, b.left.x + b.left.width + GAP / 2, 1), 'ручка в щели между панелями')
  await page.mouse.move(sx, b.main.y + 300)
  await page.mouse.down()
  await page.mouse.move(sx + 60, b.main.y + 300, { steps: 4 })
  await page.mouse.move(sx + 120, b.main.y + 300, { steps: 4 })
  await page.mouse.up()
  await h.wait(300)
  d = await boxes()
  ok(near(d.left.width, b.left.width + 120, 1) && near(d.side.width, b.side.width - 120, 1), `левая шире на 120 px, панель слоя уже: ${d.left.width} / ${d.side.width}`)
  ok(near(d.main.width, b.main.width) && near(d.tl.width, b.tl.width), 'холст и таймлайн не изменились')
  ok(near(await h.ev(() => Number(localStorage.getItem('studiox.tallSplit'))), d.left.width / (d.left.width + d.side.width), 0.005), 'доля запомнена')
  // До упора: панель слоя остаётся не уже 300 px, а левая занимает остальное — обычного предела 640 px здесь нет
  let sh = await box('[data-fx-column-resize]')
  await page.mouse.move(sh.x + sh.width / 2, b.main.y + 300)
  await page.mouse.down()
  await page.mouse.move(b.main.x - 20, b.main.y + 300, { steps: 6 })
  await page.mouse.up()
  await h.wait(300)
  d = await boxes()
  ok(near(d.side.width, 300, 1) && near(d.left.width, b.left.width + b.side.width - 300, 1), `до упора: ${d.left.width} / ${d.side.width}`)
  ok(near(await h.ev(() => Number(localStorage.getItem('studiox.tallSplit'))), d.left.width / (d.left.width + d.side.width), 0.005), 'запомненная доля равна видимой')
  sh = await box('[data-fx-column-resize]')
  await page.mouse.dblclick(sh.x + sh.width / 2, b.main.y + 300)
  await h.wait(300)
  d = await boxes()
  ok(near(d.left.width, d.side.width, 1) && near(d.left.width, b.left.width, 1), `двойной клик — снова поровну: ${d.left.width} / ${d.side.width}`)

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

  section('16:9 — холст по формату оставляет панелям их обычную ширину вместе')
  await h.ev(() => window.__editor.getState().setProject({ width: 1920, height: 1080 }))
  await h.wait(400)
  d = await boxes()
  // Обычные ширины: левая 320, панель слоя 360 — вместе 680, поровну по 340
  ok(near(d.left.width + d.side.width, 680, 1) && near(d.left.width, d.side.width, 1) && near(d.main.x + d.main.width, W), `горизонтальный кадр: холст ${d.main.width}, панели ${d.left.width} + ${d.side.width}`)
  await h.shot('v3-tall-layout-16x9')
  await h.ev(() => window.__editor.getState().setProject({ width: 1080, height: 1920 }))
  await h.wait(300)

  section('Обычная — прежняя раскладка до пикселя')
  await pickLayout('Обычная')
  const after = await boxes()
  for (const k of ['head', 'left', 'main', 'side', 'tl', 'frame']) {
    ok(['x', 'y', 'width', 'height'].every((p) => near(after[k][p], before[k][p])), `${k}: ${JSON.stringify(after[k])} как было`)
  }

  const tools = async () => page.locator('[data-tool-rail] [data-header-tools] button').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()))
  const allInside = (list, r) => list.every((t) => t.x >= r.x - 0.5 && t.y >= r.y - 0.5 && t.x + t.width <= r.x + r.width + 0.5 && t.y + t.height <= r.y + r.height + 0.5)
  const railScroll = () => page.locator('[data-tool-rail]').evaluate((e) => e.scrollHeight - e.clientHeight)

  section('Холст справа + инструменты колонкой')
  await pickLayout('Холст справа')
  await page.getByRole('button', { name: 'Меню' }).click()
  await page.getByText('Раскладка', { exact: true }).hover()
  await page.getByText('Инструменты в шапке', { exact: true }).waitFor()
  const marks2 = await page.locator('button').filter({ hasText: /^Инструменты (в шапке|колонкой)$/ }).evaluateAll((els) => els.map((e) => [e.textContent, !!e.querySelector('svg')]))
  ok(JSON.stringify(marks2) === JSON.stringify([['Инструменты в шапке', true], ['Инструменты колонкой', false]]), `галочка у «Инструменты в шапке»: ${JSON.stringify(marks2)}`)
  await page.keyboard.press('Escape')
  await h.wait(150)
  await pickLayout('Инструменты колонкой')
  ok((await h.ev(() => localStorage.getItem('studiox.tools'))) === 'rail', 'выбор запомнен')
  ok((await page.locator('header [data-header-tools]').count()) === 0, 'в шапке инструментов больше нет')
  b = await boxes()
  let rail = await box('[data-tool-rail]')
  ok(near(rail.x, b.side.x + b.side.width + GAP) && near(b.main.x, rail.x + rail.width + GAP), 'колонка между панелью слоя и холстом, через щели')
  ok(near(rail.y, b.main.y) && near(rail.y + rail.height, b.tl.y - GAP), 'колонка от шапки до таймлайна')
  ok(near(b.main.x + b.main.width, W) && near(b.main.y + b.main.height, H), 'холст по-прежнему у правого края во всю высоту')
  ok(near(b.left.width, b.side.width, 1), `панели поровну: ${b.left.width} / ${b.side.width}`)
  let list = await tools()
  ok((await page.locator('[data-tool-rail]').getAttribute('data-rail-cols')) === '1' && near(rail.width, 44), `места хватает — один ряд, ширина ${rail.width}`)
  ok(list.length === 12 && allInside(list, rail) && new Set(list.map((t) => t.x)).size === 1, `все ${list.length} кнопок в колонке одним рядом`)
  const [railCorner] = await pixels([[rail.x + rail.width - 0.5, rail.y + rail.height - 0.5]])
  ok(same(railCorner, DARK.bg), `у колонки между щелями углы скруглены: ${railCorner}`)
  await h.shot('v3-tall-layout-rail')

  section('окна инструментов — сбоку от кнопки')
  const shapeBtn = await box('[data-tool-rail] [data-shapes-button]')
  await page.locator('[data-tool-rail] [data-shapes-button]').click({ button: 'right' })
  await page.locator('[data-shapes-menu]').waitFor()
  await h.wait(200)
  const shapes = await box('[data-shapes-menu]')
  ok((await page.locator('[data-shapes-menu]').getAttribute('data-shape-side')) === 'beside', 'фигуры: сбоку')
  ok(near(shapes.x, shapeBtn.x + shapeBtn.width + 6, 1) && shapes.x >= rail.x + rail.width - 0.5 && near(shapes.y, shapeBtn.y, 1), `фигуры справа от кнопки на её высоте, не на колонке: ${shapes.x}, ${shapes.y}`)
  await h.shot('v3-tall-layout-rail-shapes')
  await page.keyboard.press('Escape')
  await h.wait(150)
  const lightBtn = await box('[data-tool-rail] [data-light-tool]')
  await page.locator('[data-tool-rail] [data-light-tool]').click()
  const spot = await box('text=Прожектор')
  ok(spot.x > rail.x + rail.width && Math.abs(spot.y - lightBtn.y) < 40, `меню света сбоку от кнопки: ${spot.x}, ${spot.y}`)
  await page.keyboard.press('Escape')
  await h.wait(150)
  const soundsBtn = await box('[data-tool-rail] [data-sounds-button]')
  await page.locator('[data-tool-rail] [data-sounds-button]').click()
  await page.locator('[data-sounds-menu]').waitFor()
  await h.wait(200)
  const sounds = await box('[data-sounds-menu]')
  ok(near(sounds.x, soundsBtn.x + soundsBtn.width + 6, 1), `звуки справа от кнопки: ${sounds.x}`)
  ok(sounds.y >= 8 && sounds.y <= soundsBtn.y + 0.5 && sounds.y + sounds.height <= H - 7.5, 'звуки в пределах окна')
  await page.keyboard.press('Escape')
  await h.wait(150)

  section('мало места по высоте — два ряда')
  const tlTop = await box('[data-timeline-resize]')
  await page.mouse.move(b.tl.x + 200, tlTop.y + tlTop.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.tl.x + 200, tlTop.y + tlTop.height / 2 - 450, { steps: 8 })
  await page.mouse.up()
  await h.wait(400)
  rail = await box('[data-tool-rail]')
  list = await tools()
  ok((await page.locator('[data-tool-rail]').getAttribute('data-rail-cols')) === '2' && near(rail.width, 80), `колонка ${rail.height} px — два ряда, ширина ${rail.width}`)
  ok(allInside(list, rail) && (await railScroll()) <= 0 && new Set(list.map((t) => t.x)).size === 2, 'все кнопки видны, без прокрутки, в два ряда')
  d = await boxes()
  ok(near(d.main.x, rail.x + rail.width + GAP) && near(d.left.width, d.side.width, 1), 'холст и панели подвинулись, панели поровну')
  await h.shot('v3-tall-layout-rail-2cols')
  await page.mouse.dblclick(b.tl.x + 200, (await box('[data-timeline-resize]')).y + 6)
  await h.wait(400)
  ok((await page.locator('[data-tool-rail]').getAttribute('data-rail-cols')) === '1', 'таймлайн снова ниже — снова один ряд')

  section('обычная раскладка + колонка: справа у края окна, окна открываются влево')
  await pickLayout('Обычная')
  d = await boxes()
  rail = await box('[data-tool-rail]')
  ok(near(rail.x + rail.width, W) && near(rail.x, d.side.x + d.side.width + GAP) && near(rail.y + rail.height, d.tl.y - GAP), 'колонка справа от панели слоя у края окна, над таймлайном')
  ok(near(d.main.x, d.left.x + d.left.width + GAP) && near(d.side.x, d.main.x + d.main.width + GAP) && near(d.tl.width, W), 'холст между панелями, таймлайн на всю ширину')
  ok(allInside(await tools(), rail), 'все кнопки видны')
  const [sideTR, railTR] = await pixels([[d.side.x + d.side.width - 0.5, d.side.y + 0.5], [W - 0.5, rail.y + 0.5]])
  ok(same(sideTR, DARK.bg) && same(railTR, DARK.panel), `у панели слоя справа щель — угол скруглён, у колонки край окна — прямой: ${sideTR} / ${railTR}`)
  await page.locator('[data-tool-rail] [data-shapes-button]').click({ button: 'right' })
  await page.locator('[data-shapes-menu]').waitFor()
  await h.wait(200)
  const shapesL = await box('[data-shapes-menu]')
  const shapeBtnL = await box('[data-tool-rail] [data-shapes-button]')
  ok(near(shapesL.x + shapesL.width, shapeBtnL.x - 6, 1) && shapesL.x + shapesL.width <= rail.x + 0.5, `у края окна фигуры открываются слева от кнопки, не на колонке: ${shapesL.x + shapesL.width}`)
  await page.keyboard.press('Escape')
  await h.wait(150)
  await h.shot('v3-tall-layout-rail-normal')

  section('перезагрузка оставляет колонку; «Инструменты в шапке» — всё как было')
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__project)
  await h.wait(600)
  ok((await page.locator('[data-tool-rail]').count()) === 1, 'после перезагрузки — колонка')
  await pickLayout('Инструменты в шапке')
  ok((await page.locator('[data-tool-rail]').count()) === 0 && (await page.locator('header [data-header-tools] button').count()) === 12, 'инструменты снова в шапке')
  const back = await boxes()
  for (const k of ['left', 'main', 'side', 'tl', 'frame']) {
    ok(['x', 'y', 'width', 'height'].every((p) => near(back[k][p], before[k][p])), `${k}: как было`)
  }
  await h.ev(() => ['studiox.layout', 'studiox.stageWidth', 'studiox.tallSplit', 'studiox.tools'].forEach((k) => localStorage.removeItem(k)))
})
