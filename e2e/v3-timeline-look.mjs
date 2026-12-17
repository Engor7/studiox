/// Вид таймлайна и окон (просьбы 2026-12-08): тёмная тема #111114 и синий акцент вместо розового; клип — однотонная
/// заливка цветом вида слоя, углы скруглены на 3 px, тонкие тёмные черты цветом фона слева и справа (видны стыки), сверху и снизу их нет, без боковой полосы, без длительности
/// и цветного квадратика; наведение — светлее заливка без рамки, выделение — ещё светлее и рамка светлым тоном цвета вида. Без кадров на клипах видео ниже. Открытая папка —
/// подложка под содержимым и линия дерева, на клипе папки — дорожки содержимого. Меню и окна — единый вид pop.
/// Цвета читаются из настоящего снимка окна и из вычисленных стилей.
import { fixtures } from './lib.mjs'
import { ok, section, smoke } from './smoke.mjs'

// Chrome отдаёт color-mix как «color(srgb r g b)» в долях 0..1, обычные цвета — «rgb(r, g, b)» в 0..255
const rgb = (s) => { const v = (s.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number); return s.startsWith('color(srgb') ? v.map((x) => Math.round(x * 255)) : v }
const lum = (p) => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]

await smoke(async (h) => {
  const page = h.page
  const box = (sel) => page.locator(sel).first().boundingBox()
  const style = (sel, prop, pseudo = null) => page.locator(sel).first().evaluate((e, [p, ps]) => getComputedStyle(e, ps).getPropertyValue(p), [prop, pseudo])
  /** Пиксели настоящего снимка окна в CSS-пикселях. */
  const pixels = async (points) => {
    const png = await page.screenshot({ scale: 'css' })
    return page.evaluate(async ({ b64, points }) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
      const g = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d')
      g.drawImage(bmp, 0, 0)
      return points.map(([x, y]) => [...g.getImageData(Math.floor(x), Math.floor(y), 1, 1).data.slice(0, 3)])
    }, { b64: png.toString('base64'), points })
  }

  section('тема: графитовые панели, синий акцент')
  ok(JSON.stringify(rgb(await style('body', 'background-color'))) === '[9,9,11]', `фон окна #09090b: ${await style('body', 'background-color')}`)
  const accent = rgb(await page.evaluate(() => { const d = document.createElement('div'); d.style.color = 'var(--color-accent)'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c }))
  ok(accent[2] > accent[0] + 100 && accent[2] > accent[1], `акцент синий, а не розовый: ${accent}`)
  const panel = rgb(await style('[data-effects-panel] > .bg-panel', 'background-color'))
  ok(panel.join() === '17,17,20', `фон панели #111114: ${panel}`)

  section('сцена: видео со звуком, текст, папка из двух фигур')
  await h.reset([1080, 1920], 30)
  const video = await h.media(fixtures().video)
  const text = await h.text('Заголовок')
  const a = await h.shape(), b = await h.shape()
  await h.patch(text, { start: 0.5, duration: 3 })
  await h.patch(b, { start: 1, duration: 2 })
  await h.select([a, b])
  await page.keyboard.press('Meta+g')
  await h.wait(300)
  const folder = await h.ev(() => window.__editor.getState().clips.find((c) => c.kind === 'group').id)
  await h.select([])
  await page.mouse.move(5, 5)
  await h.wait(300)

  section('клип: углы скруглены на 3 px, черты цветом фона по бокам, без полосы, времени и квадратика')
  const tbox = await box(`[data-clip="${text}"]`)
  ok((await style(`[data-clip="${text}"]`, 'border-radius')) === '3px', 'радиус углов клипа 3 px')
  // Черта — первый пиксель у левого и правого края; сразу за ней цвет как внутри: боковой полосы нет. Верхний и нижний пиксели —
  // заливка, а не тёмная черта (просьба 2026-12-08).
  const midY = tbox.y + tbox.height / 2
  const [outline, outlineR, edge, inner, corner, top, bottom] = await pixels([[tbox.x + 0.5, midY], [tbox.x + tbox.width - 0.5, midY], [tbox.x + 2.5, midY], [tbox.x + 30, midY], [tbox.x + 0.5, tbox.y + 0.5], [tbox.x + 30, tbox.y + 0.5], [tbox.x + 30, tbox.y + tbox.height - 0.5]])
  ok(JSON.stringify(outline) === '[9,9,11]' && JSON.stringify(outlineR) === '[9,9,11]', `слева и справа тёмная черта цветом фона: ${outline} / ${outlineR}`)
  ok(top.every((v, i) => Math.abs(v - inner[i]) <= 2), `сверху тёмной черты нет — цвет как внутри: ${top} / ${inner}`)
  ok(bottom.every((v, i) => Math.abs(v - inner[i]) <= 2), `снизу тёмной черты нет — цвет как внутри: ${bottom} / ${inner}`)
  ok(edge.every((v, i) => Math.abs(v - inner[i]) <= 2), `за обводкой цвет как внутри — боковой полосы нет: ${edge} / ${inner}`)
  // При масштабе ×2 центры всех четырёх точек углового пикселя лежат за дугой радиусом 3 px.
  ok(corner.every((v, i) => Math.abs(v - panel[i]) <= 1), `за скруглением видна дорожка: ${corner}`)
  const texts = await page.locator('[data-clip]').evaluateAll((els) => els.map((e) => e.textContent))
  ok(texts.every((t) => !/\d:\d\d/.test(t)), `внутри клипов нет длительности: ${JSON.stringify(texts)}`)
  ok(/0:03:00/.test((await page.locator(`[data-clip="${text}"]`).getAttribute('title')) ?? ''), 'длительность — в подсказке при наведении')
  const squares = await page.locator('[data-clip] span, [data-tl-row] span').evaluateAll((els) => els.filter((e) => e.style.background && e.getBoundingClientRect().width <= 10 && e.getBoundingClientRect().width > 0).length)
  ok(squares === 0, `цветных квадратиков у названий и в клипах нет: ${squares}`)
  ok(/^rgb\(9, 9, 11\) 1px 0px 0px 0px inset, rgb\(9, 9, 11\) -1px 0px 0px 0px inset$/.test(await style(`[data-clip="${text}"]`, 'box-shadow', '::after')), 'у обычного клипа только тёмные черты в 1 px по бокам')

  section('цвет по виду слоя')
  const fill = async (id) => rgb(await style(`[data-clip="${id}"]`, 'background-color'))
  const vFill = await fill(video), tFill = await fill(text), fFill = await fill(folder)
  ok(JSON.stringify(vFill) === '[83,125,204]', `видео синее #537dcc: ${vFill}`)
  ok(JSON.stringify(tFill) === '[198,100,143]', `текст розовый #c6648f: ${tFill}`)
  // Заливки близкой яркости (OKLCH L 0,59–0,64): ни один вид не тусклее видео и звука, белый значок читается
  const Ls = await h.ev(() => [...document.querySelectorAll('[data-clip]')].map((e) => getComputedStyle(e).getPropertyValue('--clip').trim()))
  const okL = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }); const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), q = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b); return 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * q }
  ok(Ls.every((c) => okL(c) >= 0.585 && okL(c) <= 0.645), `заливки близкой яркости L 0,59–0,64: ${Ls.map((c) => okL(c).toFixed(3))}`)
  // Ни одной жёлто-коричневой заливки (просьба 2026-12-08): тон OKLCH цветных заливок вне 60–120° (охра, горчица, олива);
  // коричневых при такой яркости не бывает. Оранжевый (около 50°) и розовый есть
  const hue = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }); const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), q = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b); const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * q, B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * q; return { C: Math.hypot(A, B), h: (Math.atan2(B, A) * 180 / Math.PI + 360) % 360 } }
  const fills = await h.ev(() => [...document.querySelectorAll('[data-clip]')].map((e) => getComputedStyle(e).getPropertyValue('--clip').trim()))
  ok(fills.every((c) => { const { C, h } = hue(c); return C < 0.06 || h < 60 || h > 120 }), `без жёлтых и коричневых заливок: ${fills}`)
  ok(JSON.stringify(fFill) === '[116,129,146]', `папка серо-голубая #748192: ${fFill}`)

  section('наведение — светлее заливка без рамки; выделение — рамка светлым тоном цвета вида')
  const idle = lum(tFill)
  await page.mouse.move(tbox.x + 40, tbox.y + tbox.height / 2)
  await h.wait(250)
  const hover = lum(await fill(text))
  ok(hover > idle + 3, `под мышью светлее: ${idle.toFixed(1)} → ${hover.toFixed(1)}`)
  ok(/^rgb\(9, 9, 11\)/.test(await style(`[data-clip="${text}"]`, 'box-shadow', '::after')), 'при наведении светлой рамки нет')
  await page.mouse.click(tbox.x + 40, tbox.y + tbox.height / 2)
  await page.mouse.move(5, 5)
  await h.wait(250)
  const sel = lum(await fill(text))
  const ring = await style(`[data-clip="${text}"]`, 'box-shadow', '::after')
  ok((await style(`[data-clip="${text}"]`, 'border-radius', '::after')) === '3px', 'рамка выделения повторяет скругление клипа')
  ok(sel > hover + 3, `выделенный ещё светлее: ${sel.toFixed(1)}`)
  // Текст — розовый, его светлый тон #fec5db (KIND_COLOR): рамка видна на снимке со всех четырёх сторон
  ok(/^rgb\(254, 197, 219\) 0px 0px 0px 2px inset$/.test(ring), `у выделенного рамка 2 px светлым тоном своего цвета: ${ring}`)
  const sb = await box(`[data-clip="${text}"]`), sy = sb.y + sb.height / 2
  const sides = await pixels([[sb.x + 40, sb.y + 0.5], [sb.x + 40, sb.y + sb.height - 0.5], [sb.x + 0.5, sy], [sb.x + sb.width - 0.5, sy]])
  // Край рамки в 2 px на снимке в CSS-пикселях — первый пиксель целиком цвета рамки, ±2 уровня на сжатие снимка
  ok(sides.every((p) => Math.abs(p[0] - 254) <= 2 && Math.abs(p[1] - 197) <= 2 && Math.abs(p[2] - 219) <= 2), `рамка видна сверху, снизу, слева и справа: ${JSON.stringify(sides)}`)
  const label = await page.locator(`[data-layer-name="${text}"]`).evaluate((e) => getComputedStyle(e.closest('[data-tl-row] > div')).backgroundColor)
  // Подсветка строки — 7 % цвета текста поверх #111114, без примеси цвета клипа.
  ok(rgb(label).join() === '33,33,36', `строка выделенного слоя подсвечена графитовым: ${label}`)
  await h.shot('v3-timeline-look')

  section('без кадров на клипах видео ниже')
  const tall = (await box(`[data-clip="${video}"]`)).height
  await page.locator('[data-filmstrip-button]').click()
  await h.wait(300)
  const low = (await box(`[data-clip="${video}"]`)).height
  ok(tall === 58 && low === 37, `видео со звуком: ${tall} → ${low} px (кадры 38 → полоса 17, волна 20)`)
  await h.shot('v3-timeline-look-nofilm')
  await page.locator('[data-filmstrip-button]').click()
  await h.wait(300)
  ok((await box(`[data-clip="${video}"]`)).height === 58, 'кадры включены — прежняя высота')

  section('папка: дорожки содержимого, подложка и линия дерева')
  const lanes = await page.locator(`[data-folder-lanes="${folder}"] rect`).count()
  ok(lanes === 2, `на клипе папки по дорожке на каждую фигуру: ${lanes}`)
  // Значок папки — справа по центру высоты клипа (просьба 2026-12-09: сверху у него почти не было места); дорожки кончаются до значка
  const fClip = await box(`[data-clip="${folder}"]`)
  const fIcon = await box(`[data-clip="${folder}"] [data-layer-icon]`)
  const laneRight = await page.locator(`[data-folder-lanes="${folder}"] rect`).evaluateAll((els) => Math.max(...els.map((e) => e.getBoundingClientRect().right)))
  ok(Math.abs(fIcon.y + fIcon.height / 2 - (fClip.y + fClip.height / 2)) <= 0.5, `значок папки по центру высоты: отступ сверху ${(fIcon.y - fClip.y).toFixed(1)}, снизу ${(fClip.y + fClip.height - fIcon.y - fIcon.height).toFixed(1)}`)
  ok(laneRight <= fIcon.x - 2, `дорожки содержимого кончаются до значка: ${laneRight.toFixed(1)} < ${fIcon.x.toFixed(1)}`)
  ok((await page.locator('[data-folder-band]').count()) === 0, 'закрытая папка — подложки нет')
  const fRow = await h.ev((id) => window.__editor.getState().clips.find((c) => c.id === id).track, folder)
  await page.locator(`[data-tl-row="t:${fRow}"] button[title="Показать свойства"]`).click()
  await h.wait(400)
  const bands = await page.locator('[data-folder-band]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()))
  const fbox = await box(`[data-clip="${folder}"]`)
  ok(bands.length === 2, `подложка на двух строках содержимого: ${bands.length}`)
  ok(bands.every((r) => Math.abs(r.left - fbox.x) <= 0.5 && Math.abs(r.width - fbox.width) <= 0.5), 'подложка — ровно во время папки')
  ok(Math.abs(bands[1].top - (bands[0].top + bands[0].height)) <= 0.5, 'подложки строк смыкаются без щели')
  ok((await page.locator('[data-folder-guide]').count()) === 1, 'в колонке названий линия дерева')
  await h.shot('v3-timeline-look-folder')

  section('меню и окна — единый вид')
  await page.locator(`[data-clip="${text}"]`).click({ button: 'right', position: { x: 30, y: 8 } })
  const menu = page.locator('.pop').filter({ hasText: 'Удалить' }).first()
  await menu.waitFor()
  ok((await menu.evaluate((e) => getComputedStyle(e).borderRadius)) === '8px', 'меню клипа скруглено на 8 px')
  const del = menu.getByRole('button', { name: /^Удалить\s*Del$/ })
  await del.hover()
  await h.wait(200)
  const red = rgb(await del.evaluate((e) => getComputedStyle(e).color))
  ok(red[0] > red[2] + 80, `«Удалить» под мышью красный: ${red}`)
  await h.shot('v3-timeline-look-menu')
  await page.keyboard.press('Escape')
  await page.locator('[data-canvas-btn]').click()
  await h.wait(200)
  ok((await page.locator('.pop').count()) >= 1, 'окно холста — тот же вид')
  await page.keyboard.press('Escape')

  section('один ключ — не трижды: у заголовков разделов ключей нет')
  // Просьба 2026-12-09: ключ прозрачности виден на строке слоя и у свойства, а у заголовка «Трансформ» — нет
  await h.keys(text, 'opacity', [[0, 1]])
  await h.select([text])
  await page.locator('[data-tl-row]', { hasText: 'Заголовок' }).first().locator('button').first().click()
  await h.wait(300)
  const track = await h.ev((id) => window.__editor.getState().clips.find((c) => c.id === id).track, text)
  await h.ev((k) => window.__editor.setState({ sectionOpen: { ...window.__editor.getState().sectionOpen, [k]: true } }), `${track}:Трансформ`)
  await h.wait(300)
  // Строка с тем же data-tl-row есть и в колонке названий; значки — у строки в колонке дорожек (data-key-marks)
  const marks = async (key) => {
    const row = page.locator(`[data-tl-row="${key}"][data-key-marks]`).first()
    await row.scrollIntoViewIfNeeded()
    return Number(await row.getAttribute('data-key-marks'))
  }
  ok((await marks(`s:${track}:Трансформ`)) === 0, `у «Трансформ» значков ключей нет: ${await marks(`s:${track}:Трансформ`)}`)
  ok((await marks(`p:${track}:opacity`)) === 1, `у «Непрозрачности» ключ на месте: ${await marks(`p:${track}:opacity`)}`)
  await h.shot('v3-timeline-look-section-keys')
})
