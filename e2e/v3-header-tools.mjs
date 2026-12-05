/// Панель инструментов в шапке (просьба 2026-12-05): слева после названия проекта, первая кнопка — «Вырезать объект»:
/// активна у выделенного видео или фото, без выделения и у слоя без картинки-исходника — нет. Настройки холста — справа
/// шапки. Раздела «Вырезать объект» во вкладке «Слой» нет: «Вырезать объект…», «Изменить вырез…», «Вернуть фон» — в меню клипа.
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
  ok((await tool.locator('[data-glass-icon]').count()) === 1, 'на кнопке стеклянная иконка «человек и объект»')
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
}, { viewport: { width: 1512, height: 945 } })
