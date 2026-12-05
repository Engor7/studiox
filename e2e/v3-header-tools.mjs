/// Панель инструментов в шапке (просьба 2026-12-05): слева после названия проекта, последняя кнопка — «Вырезать объект»:
/// активна у выделенного видео или фото, без выделения и у слоя без картинки-исходника — нет. Настройки холста — справа
/// шапки. Раздела «Вырезать объект» во вкладке «Слой» нет: «Вырезать объект…», «Изменить вырез…», «Вернуть фон» — в меню клипа.
/// Перед ней «Текст» (нажатие — текстовый слой) и «Фигура»: нажатие добавляет прямоугольник, зажатие (и правый клик) открывает окно фигур под кнопкой;
/// на таймлайне ни кнопок текста и фигуры, ни стрелки нет.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  const page = h.page
  const tool = page.locator('[data-cut-tool]')
  const cutOpen = () => h.ev(() => window.__editor.getState().cut.clipId)
  const closeCut = async () => {
    await page.getByRole('button', { name: 'Отмена', exact: true }).last().click()
    await page.waitForFunction(() => !window.__editor.getState().cut.clipId)
  }

  await h.reset([1080, 1920], 30)

  section('место в шапке')
  const header = page.locator('header')
  const title = await page.locator('[data-project-name]').boundingBox()
  const tools = await page.locator('[data-header-tools]').boundingBox()
  const canvas = await page.locator('[data-canvas-btn]').boundingBox()
  const width = page.viewportSize().width
  ok(tools.x > title.x + title.width, `инструменты правее названия проекта: ${tools.x.toFixed(0)} > ${(title.x + title.width).toFixed(0)}`)
  ok(tools.x < width / 2, 'инструменты в левой половине шапки')
  ok(canvas.x > width / 2, `настройки холста справа шапки: x ${canvas.x.toFixed(0)} из ${width}`)
  ok((await header.locator('[data-header-tools] [data-canvas-btn]').count()) === 0, 'кнопка холста не среди инструментов')

  section('кнопка «Вырезать объект»')
  ok(await tool.isDisabled(), 'ничего не выделено — неактивна')
  ok(/выдели видео или фото/.test(await tool.getAttribute('title')), 'подсказка говорит, что выделить')
  const shape = await h.shape()
  await h.select(shape)
  ok(await tool.isDisabled() && /только из видео или фото/.test(await tool.getAttribute('title')), 'у фигуры — неактивна, причина в подсказке')
  const photo = await h.photo()
  await h.select(photo)
  ok(await tool.isEnabled(), 'у фото — активна')
  ok((await tool.locator('[data-glass-icon]').count()) === 1, 'на кнопке стеклянная иконка «ножницы»')
  await h.shot('v3-header-tools')
  await tool.click()
  await page.waitForFunction(() => !!window.__editor.getState().cut.clipId)
  ok((await cutOpen()) === photo, 'нажатие открывает окно выреза этого слоя')
  await closeCut()

  section('раздела выреза во вкладке «Слой» нет')
  const aside = page.locator('aside')
  ok((await aside.getByText('Людей, предметы, животных', { exact: false }).count()) === 0 && (await aside.getByRole('button', { name: /Вырезать объект|Изменить вырез|Вернуть фон/ }).count()) === 0, 'во вкладке «Слой» ни кнопки, ни пояснения выреза')

  section('меню клипа: начатый вырез')
  // Окно уже открывали: объект создан — пункт «Продолжить вырезание…» и «Удалить начатый вырез»
  await page.locator(`[data-clip="${photo}"]`).click({ button: 'right' })
  ok((await page.getByRole('button', { name: /^Продолжить вырезание…/ }).count()) === 1 && (await page.getByRole('button', { name: /^Удалить начатый вырез/ }).count()) === 1, 'после открытия окна — «Продолжить вырезание…» и «Удалить начатый вырез»')
  await h.shot('v3-header-tools-menu')
  await page.getByRole('button', { name: /^Удалить начатый вырез/ }).click()
  ok((await h.ev(() => window.__editor.getState().subjects.length)) === 0, '«Удалить начатый вырез» убирает объекты')
  await page.locator(`[data-clip="${photo}"]`).click({ button: 'right' })
  ok((await page.getByRole('button', { name: /^Вырезать объект…/ }).count()) === 1, 'чистое фото — «Вырезать объект…»')
  await page.getByRole('button', { name: /^Вырезать объект…/ }).click()
  await page.waitForFunction(() => !!window.__editor.getState().cut.clipId)
  ok((await cutOpen()) === photo, 'пункт меню открывает окно выреза')
  await closeCut()
  await page.locator(`[data-clip="${shape}"]`).click({ button: 'right' })
  ok((await page.getByRole('button', { name: /^(Вырезать объект…|Продолжить вырезание…|Изменить вырез…|Вернуть фон)/ }).count()) === 0, 'у фигуры пунктов выреза нет')
  await page.keyboard.press('Escape')

  section('кнопка «Фигура»: нажатие — прямоугольник, зажатие — окно')
  const shapeTool = page.locator('[data-header-tools] [data-shapes-button]')
  const shapes = () => h.ev(() => window.__editor.getState().clips.filter((c) => c.kind === 'shape').map((c) => c.id))
  const menu = page.locator('[data-shapes-menu]')
  ok((await shapeTool.count()) === 1 && (await shapeTool.locator('[data-glass-icon]').count()) === 1, 'в шапке стеклянная кнопка «Фигура»')
  const cutBox = await tool.boundingBox(), shapeBox = await shapeTool.boundingBox()
  ok(shapeBox.x < cutBox.x && Math.abs(shapeBox.y - cutBox.y) < 1 && Math.abs(shapeBox.height - cutBox.height) < 1, 'стоит левее ножниц, той же высоты')
  ok(await page.locator('[data-header-tools] > button').last().getAttribute('data-cut-tool') === '', 'ножницы — последняя кнопка панели инструментов')
  ok((await page.locator('[data-shape-tools]').count()) === 0 && (await page.locator('[data-shapes-button]').count()) === 1, 'на таймлайне ни кнопки фигуры, ни стрелки')
  const before = await shapes()
  await shapeTool.click()
  const added = (await shapes()).filter((id) => !before.includes(id))
  const rect = await h.ev((id) => window.__editor.getState().clips.find((c) => c.id === id)?.geom?.kind, added[0])
  ok(added.length === 1 && rect === 'rect' && (await menu.count()) === 0, `нажатие добавляет один прямоугольник, окно не открывается: ${rect}`)
  ok(JSON.stringify(await h.ev(() => window.__editor.getState().selection)) === JSON.stringify(added), 'новый прямоугольник выделен')
  // Короткое нажатие с задержкой меньше порога — ещё не зажатие
  const centre = { x: shapeBox.x + shapeBox.width / 2, y: shapeBox.y + shapeBox.height / 2 }
  await page.mouse.move(centre.x, centre.y)
  await page.mouse.down(); await page.waitForTimeout(150); await page.mouse.up()
  ok((await shapes()).length === before.length + 2 && (await menu.count()) === 0, 'нажатие 150 мс — тоже прямоугольник')
  const n = (await shapes()).length
  await page.mouse.down(); await page.waitForTimeout(500)
  ok((await menu.count()) === 1, 'зажатие 0,5 с открывает окно, пока кнопка ещё нажата')
  await page.mouse.up()
  const menuBox = await menu.boundingBox()
  ok((await shapes()).length === n && (await menu.count()) === 1, 'отпускание после зажатия ничего не добавляет, окно остаётся')
  ok(menuBox.y >= shapeBox.y + shapeBox.height + 4 && Math.abs(menuBox.x - shapeBox.x) < 1, `окно под кнопкой от её левого края: x ${menuBox.x.toFixed(0)} / ${shapeBox.x.toFixed(0)}`)
  await h.shot('v3-header-tools-shapes')
  await page.keyboard.press('Escape')
  ok((await menu.count()) === 0, 'Esc закрывает окно')
  await shapeTool.click({ button: 'right' })
  ok((await menu.count()) === 1 && (await shapes()).length === n, 'правый клик тоже открывает окно, без прямоугольника')
  await page.keyboard.press('Escape')

  section('кнопка «Текст»')
  const textTool = page.locator('[data-header-tools] [data-text-tool]')
  ok((await textTool.count()) === 1 && (await textTool.locator('[data-glass-icon]').count()) === 1, 'в шапке стеклянная кнопка «Текст»')
  const textBox = await textTool.boundingBox()
  ok(textBox.x > shapeBox.x && textBox.x < cutBox.x && Math.abs(textBox.height - cutBox.height) < 1, 'между «Фигурой» и ножницами, той же высоты')
  ok((await page.locator('[data-timeline-panel]').getByRole('button', { name: 'Текст', exact: true }).count()) === 0 && (await page.getByTitle('Текст — новым слоем над выбранным', { exact: true }).count()) === 1, 'над таймлайном кнопки «Текст» нет, в окне она одна')
  const texts = () => h.ev(() => window.__editor.getState().clips.filter((c) => c.kind === 'text').map((c) => c.id))
  const t0 = await texts()
  await textTool.click()
  const newText = (await texts()).filter((id) => !t0.includes(id))
  ok(newText.length === 1 && JSON.stringify(await h.ev(() => window.__editor.getState().selection)) === JSON.stringify(newText), 'нажатие добавляет один текстовый слой, он выделен')
  await textTool.hover()
  await page.waitForTimeout(200)
  await h.shot('v3-header-tools-text')
}, { viewport: { width: 1512, height: 945 } })
