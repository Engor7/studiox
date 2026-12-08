/// Прямые углы и переключатели (просьба 2026-12-08): в интерфейсе нет скруглений — кнопки, блоки, содержимое окон. Круглыми
/// остаются только точки-метки и ручки до 12 px (точка несохранённого, цвет дорожки, ручка появления). Исключения просьбы
/// 2026-12-09: всплывающие и модальные окна (pop, modal) и подсказки скруглены ровно на 3 px, пункты меню на 2 px, тоглы
/// вкл/выкл (role=switch) и их ручки — круглые до конца.
/// Переключатели («Камера / Свободный» в шапке, «Кадр · Выделение · Папка» в панели, ряды окна холста): выбранное — сплошная
/// светлая плашка (цвет fg) с тёмным текстом, невыбранное — без плашки. Строки ключей на таймлайне: окно клипа заливкой тона вида
/// (альфа 0,14), края окна — чертой цветом фона окна, без цветной полосы.
/// Радиусы — вычисленные стили всех видимых элементов; переключатели — пиксели снимка; окна строк ключей — пиксели их холста.
import { ok, section, smoke } from './smoke.mjs'

const FG = [244, 245, 247]
const BG = [8, 8, 8]
// Сплошная заливка без сглаживания: снимок отдаёт ровно цвет темы, допуск — только округление
const same = (a, b, d = 1) => a.every((v, i) => Math.abs(v - b[i]) <= d)

await smoke(async (h) => {
  const page = h.page
  /** Видимые элементы со скруглением, кроме мелких точек и ручек (обе стороны ≤ 12 px). */
  const rounded = () => page.evaluate(() => [...document.querySelectorAll('body *')].flatMap((e) => {
    const r = e.getBoundingClientRect()
    if (!r.width || !r.height || (r.width <= 12 && r.height <= 12)) return []
    const s = getComputedStyle(e)
    if (s.visibility === 'hidden' || s.display === 'none') return []
    const radius = [s.borderTopLeftRadius, s.borderTopRightRadius, s.borderBottomLeftRadius, s.borderBottomRightRadius].map(parseFloat)
    // Разрешённые скругления — точным значением: иное скругление тех же элементов тоже провал
    const exact = (v) => radius.every((x) => x === v)
    if ((e.matches('.pop, .modal') || e.matches('[data-tl-hint]')) && exact(3)) return []
    if (e.matches('.pop button') && exact(2)) return []
    const toggle = e.matches('[role="switch"]') ? e : e.parentElement?.matches('[role="switch"]') ? e : null
    if (toggle && radius.every((x) => x >= Math.min(r.width, r.height) / 2)) return []
    return radius.some((v) => v > 0) ? [`${e.tagName.toLowerCase()}${[...e.attributes].filter((a) => a.name.startsWith('data-')).map((a) => `[${a.name}]`).join('')} ${Math.round(r.width)}×${Math.round(r.height)} ${s.borderRadius}`] : []
  }))
  /** Пиксели снимка окна в CSS-пикселях. */
  const pixels = async (points) => {
    const png = await page.screenshot({ scale: 'css' })
    return page.evaluate(async ({ b64, points }) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
      const g = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d')
      g.drawImage(bmp, 0, 0)
      return points.map(([x, y]) => [...g.getImageData(Math.floor(x), Math.floor(y), 1, 1).data.slice(0, 3)])
    }, { b64: png.toString('base64'), points })
  }
  const center = (b) => [b.x + b.width / 2, b.y + b.height / 2]

  section('сцена: текст и фигура с ключами позиции, фигура выделена')
  await h.reset()
  await h.text('Привет')
  const id = await h.shape()
  await h.keys(id, 'position', [[30, [300, 400, 0]], [60, [700, 600, 0]]])
  await h.select([id])
  await h.wait(300)

  section('нет скруглений: окно, панель слоя, анимации')
  ok((await rounded()).length === 0, `в окне со слоем скруглений нет: ${JSON.stringify((await rounded()).slice(0, 6))}`)
  await page.locator('[data-side-tab="anim"]').click()
  await h.wait(200)
  ok((await rounded()).length === 0, `вкладка «Анимации» без скруглений: ${JSON.stringify((await rounded()).slice(0, 6))}`)
  await page.locator('[data-side-tab]').first().click()

  section('нет скруглений: окно холста, меню, горячие клавиши, меню клипа')
  await page.locator('[data-canvas-btn]').click()
  await h.wait(250)
  ok((await rounded()).length === 0, `окно холста без скруглений: ${JSON.stringify((await rounded()).slice(0, 6))}`)
  await h.shot('v3-square-ui-canvas')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Меню' }).click()
  await h.wait(200)
  ok((await rounded()).length === 0, `«Меню» без скруглений: ${JSON.stringify((await rounded()).slice(0, 6))}`)
  ok(await page.locator('.pop').first().evaluate((e) => getComputedStyle(e).borderRadius === '3px'), '«Меню» скруглено на 3 px (просьба 2026-12-09)')
  await page.getByText('Горячие клавиши', { exact: false }).first().click()
  await h.wait(300)
  ok((await rounded()).length === 0, `окно горячих клавиш без скруглений: ${JSON.stringify((await rounded()).slice(0, 6))}`)
  await page.keyboard.press('Escape')
  await h.wait(150)
  await page.locator(`[data-clip="${id}"]`).click({ button: 'right', position: { x: 30, y: 8 } })
  await h.wait(200)
  ok((await rounded()).length === 0, `меню клипа без скруглений: ${JSON.stringify((await rounded()).slice(0, 6))}`)
  await page.keyboard.press('Escape')
  await h.wait(150)

  section('переключатели: выбранное — светлая плашка, видно сразу')
  const frame = page.locator('[data-inspector-panel] button[data-value="frame"]')
  const selBtn = page.locator('[data-inspector-panel] button[data-value="selection"]')
  const [on, off] = await pixels([center(await frame.boundingBox()), [(await selBtn.boundingBox()).x + 3, (await selBtn.boundingBox()).y + 3]])
  ok(same(on, FG), `«Кадр» выбран — плашка цвета текста ${on}`)
  ok(!same(off, FG, 60) && Math.max(...off) < 40, `невыбранное без плашки — подложка ряда тёмная: ${off}`)
  ok(same((await frame.evaluate((e) => getComputedStyle(e).color)).match(/\d+/g).map(Number), BG), 'текст выбранного — тёмный, цвета фона')
  const views = await page.locator('button[aria-pressed]').evaluateAll((els) => els.filter((e) => /^(Свобод|Камер)/.test(e.title)).map((e) => e.title))
  ok(views.length === 2, `в шапке два вида: ${views}`)
  const freeBtn = page.locator('button[aria-pressed]').and(page.locator('[title^="Свобод"]'))
  const camBtn = page.locator('button[aria-pressed]').and(page.locator('[title^="Камер"]'))
  const [camOn] = await pixels([[(await camBtn.boundingBox()).x + 3, (await camBtn.boundingBox()).y + 3]])
  ok(same(camOn, FG), `«Камера» выбрана — светлая плашка ${camOn}`)
  await freeBtn.click()
  await h.wait(250)
  const [freeOn, camOff] = await pixels([[(await freeBtn.boundingBox()).x + 3, (await freeBtn.boundingBox()).y + 3], [(await camBtn.boundingBox()).x + 3, (await camBtn.boundingBox()).y + 3]])
  ok(same(freeOn, FG) && Math.max(...camOff) < 40, `кликом «Свободный» плашка переехала: ${freeOn} / ${camOff}`)
  await h.shot('v3-square-ui-free')
  await camBtn.click()
  await h.wait(250)

  section('строки ключей: окно клипа заливкой тона вида, края — цветом фона')
  const row = page.locator('[data-tl-row]').filter({ hasText: 'Фигура' }).first()
  await row.locator('button').first().click()
  await h.wait(400)
  const canvas = page.locator('[data-tl-row$=":position"] canvas').first()
  const clipBox = await page.locator(`[data-clip="${id}"]`).boundingBox()
  const band = await canvas.evaluate((cv, { x0, x1 }) => {
    const r = cv.getBoundingClientRect(), k = cv.width / r.width
    const g = cv.getContext('2d'), y = Math.round(cv.height / 2)
    const px = (x) => [...g.getImageData(Math.round(x), y, 1, 1).data]
    const near = (x) => [-2, -1, 0, 1, 2].map((d) => px((x - r.left) * k + d))
    return { inner: px((x0 + (x1 - x0) * 0.8 - r.left) * k), right: near(x1 - 0.5), left: near(x0 + 0.5) }
  }, { x0: clipBox.x, x1: clipBox.x + clipBox.width })
  // Заливка — светлый тон вида фигуры (#fcb2e8) с альфой 0,14 · 255 ≈ 36. Холст хранит цвет умноженным на альфу и делит при
  // чтении: при альфе 36 шаг цвета 255 / 36 ≈ 7 уровней — это и допуск
  ok(Math.abs(band.inner[3] - 36) <= 1 && same(band.inner.slice(0, 3), [252, 178, 232], 7), `окно заливкой тона вида с альфой 0,14: ${band.inner}`)
  const isEdge = (p) => p[3] === 255 && same(p.slice(0, 3), BG)
  ok(band.right.some(isEdge) && band.left.some(isEdge), `края окна — черта цветом фона: ${JSON.stringify(band.left)} / ${JSON.stringify(band.right)}`)
  // Сглаженный край: пиксель либо почти прозрачный (заливка окна или пусто), либо тёмный — смесь черты цвета фона и заливки
  ok([...band.left, ...band.right].every((p) => p[3] < 60 || Math.max(...p.slice(0, 3)) <= 40), `у краёв нет цветной полосы: ${JSON.stringify(band.left)} / ${JSON.stringify(band.right)}`)
  await h.shot('v3-square-ui-keys')

  section('подсветка строки под мышью: у строк свойств и разделов — в обеих колонках')
  const hoverBtn = page.locator('[data-row-hover-button]')
  if ((await hoverBtn.getAttribute('aria-pressed')) !== 'true') await hoverBtn.click()
  await page.mouse.move(5, 5)
  await h.wait(250)
  const labels = await page.locator('.sticky.left-0').first().boundingBox()
  for (const key of [':position', ':opacity']) {
    const rows = page.locator(`[data-tl-row$="${key}"]`)
    await rows.last().scrollIntoViewIfNeeded()
    await page.mouse.move(5, 5)
    await h.wait(300)
    const lr = await rows.first().boundingBox(), tr = await rows.last().boundingBox()
    const y = lr.y + lr.height / 2
    // Слева — пустое место у правого края колонки подписей, справа — дорожка за концом клипа (без окна клипа и ключей)
    const pts = [[labels.x + labels.width - 6, y], [tr.x + tr.width - 20, y]]
    const before = await pixels(pts)
    await page.mouse.move(tr.x + tr.width - 40, y)
    await h.wait(300)
    const after = await pixels(pts)
    // Подсветка — 2,5 % цвета текста поверх панели: (244 − 16) · 0,025 ≈ 5,7 уровня; плавное появление 140 мс уже прошло
    ok(after.every((p, i) => p[0] - before[i][0] >= 4 && p[0] - before[i][0] <= 8), `строка «${key.slice(1)}» под мышью подсвечена слева и справа: ${JSON.stringify(before)} → ${JSON.stringify(after)}`)
  }
  const sec = page.locator('[data-tl-row^="s:"]')
  const sr = await sec.last().boundingBox()
  const sy = sr.y + sr.height / 2
  const sPts = [[labels.x + labels.width - 6, sy]]
  await page.mouse.move(5, 5)
  await h.wait(300)
  const sBefore = await pixels(sPts)
  await page.mouse.move(sr.x + sr.width - 40, sy)
  await h.wait(300)
  const sAfter = await pixels(sPts)
  ok(sAfter[0][0] - sBefore[0][0] >= 4, `раздел под мышью подсвечен и слева: ${sBefore} → ${sAfter}`)
  await h.shot('v3-square-ui-hover')
})
