/// Тема и блоки окна (просьбы 2026-12-07): «Меню → Тема» — тёмная, светлая или как в системе; выбор переживает перезагрузку,
/// «Как в системе» меняет тему сразу вслед за системной (в проверке — emulateMedia у Chrome).
/// Шапка, панели, холст, таймлайн и индикаторы уровня — отдельные блоки; между ними щель 4 px цветом фона окна, у края окна щели
/// нет. Углы блоков прямые везде (просьба 2026-12-08), и у края окна, и между щелями.
/// Цвета читаются пикселями настоящего снимка окна в CSS-пикселях: что видит пользователь, а не что написано в стилях.
import { ok, section, smoke } from './smoke.mjs'

const GAP = 4
const DARK = { bg: [9, 9, 11], panel: [17, 17, 20], stage: [17, 17, 20] }
// Светлая переделана 2026-12-08 («светлее, красивее»): панели почти белые, щель и область холста светлее прежних
const LIGHT = { bg: [228, 228, 229], panel: [252, 252, 252], stage: [241, 241, 242] }
// Сплошная заливка без сглаживания: снимок отдаёт ровно цвет темы, допуск — только округление
const same = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 1)
const lum = (p) => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]
const okL = (p) => { const [r, g, b] = p.map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }); const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), q = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b); return 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * q }
// Chrome отдаёт color-mix как «color(srgb r g b / a)» в долях 0..1, обычные — «rgb(r, g, b)» в 0..255.
const rgb = (s) => { const v = (s.match(/[-\d.e]+/g) ?? []).slice(0, 3).map(Number); return s.startsWith('color(srgb') ? v.map((x) => Math.round(x * 255)) : v }

await smoke(async (h) => {
  const page = h.page
  const box = (sel) => page.locator(sel).first().boundingBox()

  /** Пиксели снимка окна по точкам в CSS-пикселях. */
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

  const pickTheme = async (label) => {
    await page.getByRole('button', { name: 'Меню' }).click()
    await page.getByText('Тема', { exact: true }).hover()
    const item = page.getByText(label, { exact: true })
    await item.waitFor()
    await h.wait(150)
    await item.click()
    await h.wait(200)
  }

  /** Точки: щели между блоками, пустое место левой панели, угол области холста, край окна (шапка сверху, панель слева,
      таймлайн в левом нижнем углу окна), нижние углы левой панели — у края окна и у щели. */
  const probe = async () => {
    const left = await box('[data-effects-panel]')
    const side = await box('[data-inspector-panel]')
    const main = await box('main')
    const tl = await box('[data-timeline-panel]')
    const W = page.viewportSize().width, H = page.viewportSize().height
    const [gapV, gapH, panel, inspector, stage, edgeLeft, edgeTop, edgeBottom, cornerEdge, cornerGap] = await pixels([
      [left.x + left.width + GAP / 2, left.y + 200],
      [main.x + main.width / 2, tl.y - GAP / 2],
      [left.x + left.width / 2, left.y + left.height - 30],
      [side.x + 12, side.y + side.height - 30],
      [main.x + 14, main.y + 14],
      [0.5, left.y + left.height - 30],
      [W / 2, 0.5],
      [0.5, H - 0.5],
      [left.x + 0.5, left.y + left.height - 0.5],
      [left.x + left.width - 0.5, left.y + left.height - 0.5],
    ])
    return { gapV, gapH, panel, inspector, stage, edgeLeft, edgeTop, edgeBottom, cornerEdge, cornerGap }
  }

  /** Вид клипа фигуры: заливка, цвет значка в строке слоя и значка внутри клипа (вычисленные стили). */
  const clipLook = () => page.evaluate(() => {
    const clip = document.querySelector('[data-clip]')
    const icon = document.querySelector('[data-track-kind]')
    const inClip = clip.querySelector('[data-layer-icon]')?.closest('span')
    return { fill: getComputedStyle(clip).backgroundColor, icon: getComputedStyle(icon).color, clipIcon: inClip ? getComputedStyle(inClip).color : '' }
  }).then((v) => ({ fill: rgb(v.fill), icon: rgb(v.icon), clipIcon: v.clipIcon }))

  const check = (p, want, name) => {
    ok(same(p.gapV, want.bg), `${name}: щель между левой панелью и холстом — цвет фона окна ${p.gapV}`)
    ok(same(p.gapH, want.bg), `${name}: щель между холстом и таймлайном — цвет фона окна ${p.gapH}`)
    ok(same(p.edgeLeft, want.panel) && same(p.edgeTop, want.panel) && same(p.edgeBottom, want.panel), `${name}: у края окна щели нет — слева панель, сверху шапка, в нижнем углу таймлайн: ${p.edgeLeft} / ${p.edgeTop} / ${p.edgeBottom}`)
    ok(p.inspector.every((v, i) => v === p.panel[i] && v === want.panel[i]), `${name}: обе панели точно одного цвета, слева ${p.panel}, справа ${p.inspector}`)
    ok(same(p.panel, want.panel), `${name}: панель ${p.panel}, ждём ${want.panel}`)
    ok(same(p.stage, want.stage), `${name}: вокруг холста ${p.stage}, ждём ${want.stage}`)
    ok(same(p.cornerEdge, want.panel), `${name}: угол панели у края окна прямой ${p.cornerEdge}`)
    ok(same(p.cornerGap, want.panel), `${name}: угол панели между щелями тоже прямой — скруглений нет нигде (просьба 2026-12-08): ${p.cornerGap}`)
  }

  await h.ev(() => localStorage.removeItem('studiox.theme'))
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__project)
  await h.reset([1080, 1920], 30)
  await h.shape()
  await h.ev(() => window.__editor.getState().setSelection([]))
  await h.wait(400)

  section('по умолчанию тёмная, блоки через щели')
  ok((await h.ev(() => document.documentElement.dataset.theme ?? 'dark')) === 'dark', 'без выбора — тёмная')
  const left = await box('[data-effects-panel]')
  const main = await box('main')
  const side = await box('[data-inspector-panel]')
  const tl = await box('[data-timeline-panel]')
  const head = await box('header')
  ok(Math.abs(main.x - (left.x + left.width) - GAP) <= 0.5 && Math.abs(side.x - (main.x + main.width) - GAP) <= 0.5, `между панелями и холстом по ${GAP} px: ${main.x - left.x - left.width} / ${side.x - main.x - main.width}`)
  ok(head.y === 0 && left.x === 0 && Math.abs(side.x + side.width - page.viewportSize().width) <= 0.5 && Math.abs(tl.y + tl.height - page.viewportSize().height) <= 0.5, 'блоки у края окна встык: шапка сверху, панели по бокам, таймлайн снизу')
  ok(Math.abs(left.y - (head.y + head.height) - GAP) <= 0.5 && Math.abs(tl.y - (main.y + main.height) - GAP) <= 0.5, `под шапкой и над таймлайном по ${GAP} px`)
  check(await probe(), DARK, 'тёмная')
  await h.shot('v3-theme-dark')

  section('Меню → Тема → Светлая')
  await page.getByRole('button', { name: 'Меню' }).click()
  await page.getByText('Тема', { exact: true }).hover()
  await page.getByText('Тёмная', { exact: true }).waitFor()
  const marks = await page.locator('[role="menuitem"], button').filter({ hasText: /^(Тёмная|Светлая|Как в системе)$/ }).evaluateAll((els) => els.map((e) => [e.textContent, !!e.querySelector('svg')]))
  ok(JSON.stringify(marks) === JSON.stringify([['Тёмная', true], ['Светлая', false], ['Как в системе', false]]), `галочка у выбранной: ${JSON.stringify(marks)}`)
  await h.shot('v3-theme-menu')
  await page.keyboard.press('Escape')
  await h.wait(150)
  const darkShape = await clipLook()
  await pickTheme('Светлая')
  ok((await h.ev(() => document.documentElement.dataset.theme)) === 'light', 'включилась светлая')
  ok((await h.ev(() => localStorage.getItem('studiox.theme'))) === 'light', 'выбор запомнен')
  check(await probe(), LIGHT, 'светлая')
  await page.locator('[data-meters-button]').click()
  await h.wait(300)
  const meters = await box('[data-audio-meters]')
  const tlCol = await page.locator('[data-timeline-transport]').evaluate((e) => e.parentElement.getBoundingClientRect().toJSON())
  const [between] = await pixels([[tlCol.right + GAP / 2, meters.y + 100]])
  ok(same(between, LIGHT.bg), `между таймлайном и индикаторами щель цвета фона: ${between}`)
  // Ручка общей громкости без тени; в светлой теме тёмная — иначе сливается с панелью (просьба 2026-12-07); панель берётся слева от ручки — под ней риски
  const knob = await box('[data-master-thumb]')
  ok((await page.locator('[data-master-thumb]').evaluate((e) => getComputedStyle(e).boxShadow)) === 'none', 'у ручки регулятора нет тени')
  const [knobPx, besideKnob] = await pixels([[knob.x + 2, knob.y + 2], [knob.x - 4, knob.y + knob.height / 2]])
  ok(lum(besideKnob) - lum(knobPx) >= 100, `светлая: ручка тёмная на светлой панели, яркость ${lum(knobPx).toFixed(0)} против ${lum(besideKnob).toFixed(0)}`)
  await page.screenshot({ path: 'e2e/out/v3-theme-fader-light.png', clip: { x: meters.x, y: meters.y + 40, width: meters.width, height: 120 } })
  // Линейки направляющих у края холста — светлые, цветом панели (просьбы 2026-12-07, 2026-12-09: цветом области холста левая
  // линейка сливалась со щелью между блоками и выглядела ошибкой); отрезок напротив кадра — нейтрально темнее (4,5 % цвета текста), не голубой
  await page.locator('[data-overlay-button]').click({ button: 'right' })
  await page.locator('[data-overlay-section="guides"] [role="switch"]').click()
  await page.keyboard.press('Escape')
  await h.wait(250)
  const rTop = await box('[data-frame-ruler="top"]'), rLeft = await box('[data-frame-ruler="left"]')
  // Точки в стороне от рисок и подписей: вне кадра — цвет панели; напротив кадра — панель с 4,5 % цвета текста #121316, без синевы;
  // щель слева от линейки — своего цвета, заметно темнее линейки
  const frame = await box('[data-stage-window] canvas')
  const [outside, inside, gapLeft] = await pixels([[rTop.x + 30, rTop.y + 16], [rLeft.x + 2, frame.y + frame.height / 2], [rLeft.x - GAP / 2, frame.y + frame.height / 2]])
  const tinted = LIGHT.panel.map((v, i) => v * 0.955 + [18, 19, 22][i] * 0.045)
  ok(same(outside, LIGHT.panel), `светлая: линейка направляющих вне кадра цветом панели: ${outside}`)
  ok(same(inside, tinted), `светлая: напротив кадра линейка чуть темнее и без синевы, ${inside} против ${tinted.map(Math.round)}`)
  ok(same(gapLeft, LIGHT.bg) && lum(outside) - lum(gapLeft) >= 20, `левая линейка не сливается со щелью: щель ${gapLeft}, линейка ${outside}`)
  // Направляющие выключить обратно: дальше точка «вокруг холста» у его угла, где теперь лежала бы линейка
  await page.locator('[data-overlay-button]').click({ button: 'right' })
  await page.locator('[data-overlay-section="guides"] [role="switch"]').click()
  await page.keyboard.press('Escape')
  await h.wait(250)
  await h.shot('v3-theme-light')

  section('светлая: яркие цвета слоёв, светлые поля')
  // Заливка клипа того же тона, что в тёмной, но светлее и нежнее (просьба 2026-12-14: «сильно тёмные»), до предела, при котором
  // белый значок в клипе ещё держит 3:1;
  // значок в строке — тёмный тон того же цвета, читается на белом. Перекраска сразу, без перезагрузки
  const lightShape = await clipLook()
  ok(JSON.stringify(darkShape.fill) === '[200,115,64]' && JSON.stringify(lightShape.fill) === '[205,129,86]', `заливка фигуры оранжевая: тёмная #c87340 ${darkShape.fill}, светлая #cd8156 ${lightShape.fill}`)
  ok(okL(lightShape.fill) > okL(darkShape.fill) + 0.03, `светлая заливка светлее тёмной: L ${okL(darkShape.fill).toFixed(3)} → ${okL(lightShape.fill).toFixed(3)}`)
  ok(JSON.stringify(lightShape.icon) === '[135,61,2]' && lum(LIGHT.panel) - lum(lightShape.icon) >= 150, `значок в строке тёмным тоном #873d02: ${lightShape.icon}`)
  ok(lightShape.clipIcon === 'rgb(255, 255, 255)', `значок в клипе непрозрачный белый: ${lightShape.clipIcon}`)
  // Поля ввода — свой светлый цвет чуть темнее панели, а не серый цвет щели (раньше поиск и списки были «грязными» #d9d9d9)
  await h.select([await h.ev(() => window.__editor.getState().clips[0].id)])
  await h.wait(300)
  const field = await page.locator('[data-inspector-panel] select').first().evaluate((e) => getComputedStyle(e).backgroundColor)
  ok(field === 'rgb(243, 243, 244)', `список в панели слоя светлый #f3f3f4, а не цвет щели: ${field}`)
  // Выбранная кнопка переключателя в светлой — белая плашка с тёмным текстом, не чёрная (просьба 2026-12-09); ключи почти чёрные без обводки
  const segOn = await page.locator('header .bg-seg-on').first().evaluate((e) => [getComputedStyle(e).backgroundColor, getComputedStyle(e).color])
  ok(segOn[0] === 'rgb(255, 255, 255)' && lum(rgb(segOn[1])) < 40, `выбранная кнопка в шапке — белая плашка, тёмный значок: ${segOn}`)
  const [key, keyLine] = await h.ev(() => ['--color-key', '--color-key-line'].map((v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim()))
  ok(keyLine === 'transparent', `у ключей в светлой нет обводки: ${keyLine}`)
  ok(key === '#2b2e34', `ключи на таймлайне сплошные почти чёрные #2b2e34: ${key}`)
  await h.ev(() => window.__editor.getState().setSelection([]))

  section('перезагрузка оставляет светлую')
  await h.ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__project)
  await h.wait(600)
  ok((await h.ev(() => document.documentElement.dataset.theme)) === 'light', 'после перезагрузки — светлая')
  check(await probe(), LIGHT, 'светлая после перезагрузки')

  section('обратно тёмная')
  await pickTheme('Тёмная')
  ok((await h.ev(() => document.documentElement.dataset.theme ?? 'dark')) === 'dark', 'вернулась тёмная')
  check(await probe(), DARK, 'снова тёмная')
  const knobD = await box('[data-master-thumb]')
  const [knobDPx, besideD] = await pixels([[knobD.x + 2, knobD.y + 2], [knobD.x - 4, knobD.y + knobD.height / 2]])
  ok(lum(knobDPx) - lum(besideD) >= 100, `тёмная: ручка светлая на тёмной панели, яркость ${lum(knobDPx).toFixed(0)} против ${lum(besideD).toFixed(0)}`)
  const metersD = await box('[data-audio-meters]')
  await page.screenshot({ path: 'e2e/out/v3-theme-fader-dark.png', clip: { x: metersD.x, y: metersD.y + 40, width: metersD.width, height: 120 } })
  await page.locator('[data-meters-button]').click()

  section('как в системе')
  await page.emulateMedia({ colorScheme: 'dark' })
  await pickTheme('Как в системе')
  ok((await h.ev(() => localStorage.getItem('studiox.theme'))) === 'system', 'выбор «Как в системе» запомнен')
  ok((await h.ev(() => document.documentElement.dataset.theme ?? 'dark')) === 'dark', 'система тёмная — тёмная')
  await page.emulateMedia({ colorScheme: 'light' })
  await h.wait(200)
  ok((await h.ev(() => document.documentElement.dataset.theme)) === 'light', 'система стала светлой — сразу светлая, без перезагрузки')
  check(await probe(), LIGHT, 'как в системе, светлая')
  await page.getByRole('button', { name: 'Меню' }).click()
  await page.getByText('Тема', { exact: true }).hover()
  await page.getByText('Как в системе', { exact: true }).waitFor()
  const marksSys = await page.locator('button').filter({ hasText: /^(Тёмная|Светлая|Как в системе)$/ }).evaluateAll((els) => els.map((e) => [e.textContent, !!e.querySelector('svg')]))
  ok(JSON.stringify(marksSys) === JSON.stringify([['Тёмная', false], ['Светлая', false], ['Как в системе', true]]), `галочка у «Как в системе», а не у светлой на экране: ${JSON.stringify(marksSys)}`)
  await h.shot('v3-theme-system-menu')
  await page.keyboard.press('Escape')
  await page.emulateMedia({ colorScheme: 'dark' })
  await h.wait(200)
  ok((await h.ev(() => document.documentElement.dataset.theme ?? 'dark')) === 'dark', 'система снова тёмная — тёмная')
  await page.emulateMedia({ colorScheme: 'light' })
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__project)
  await h.wait(400)
  ok((await h.ev(() => document.documentElement.dataset.theme)) === 'light', 'после перезагрузки при светлой системе — светлая')
  await pickTheme('Тёмная')
  await page.emulateMedia({ colorScheme: 'light' })
  await h.wait(200)
  ok((await h.ev(() => document.documentElement.dataset.theme ?? 'dark')) === 'dark', 'выбрана тёмная — светлая система её не меняет')
  await page.emulateMedia({ colorScheme: null })

  section('акценты: ожидание и работа — оранжевые, успех — мятный, ошибки — красные')
  // Только цвет интерфейса: состояния задачи подготовлены через стор. Настоящий экспорт и отмена — v2-p3-export.
  const originalExport = await h.ev(() => window.__editor.getState().exportState)
  const css = (sel, prop) => page.locator(sel).first().evaluate((e, prop) => getComputedStyle(e)[prop], prop)
  const relativeLum = p => p.map(v => v / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
  const contrast = (a, b) => (Math.max(relativeLum(a), relativeLum(b)) + 0.05) / (Math.min(relativeLum(a), relativeLum(b)) + 0.05)
  for (const [label, name, pending, success, accent, danger] of [
    ['Тёмная', 'dark', [240, 163, 90], [100, 198, 154], [61, 139, 255], [255, 92, 92]],
    ['Светлая', 'light', [162, 90, 34], [36, 121, 83], [47, 116, 232], [224, 59, 59]],
  ]) {
    await pickTheme(label)
    // Несохранённое — тихая точка цвета приглушённого текста, не оранжевая (просьба 2026-12-14)
    ok(same(rgb(await css('[data-unsaved-dot]', 'backgroundColor')), name === 'dark' ? [138, 143, 152] : [104, 108, 116]), `${label}: несохранённые изменения — нейтральная точка`)
    const clipBefore = await css('[data-clip]', 'backgroundColor')
    await page.locator('header').screenshot({ path: `e2e/out/v3-theme-accents-${name}-header.png` })
    await page.getByRole('button', { name: 'Меню', exact: true }).click()
    await page.getByText('Рендер…', { exact: true }).click()
    ok(same(rgb(await css('[data-export-preset][aria-pressed="true"] svg', 'color')), accent), `${label}: выбранный пресет остаётся синим`)
    await h.ev(() => window.__editor.setState({ exportState: {
      ...window.__editor.getState().exportState, status: 'running', progress: 0.37,
      detail: { phase: 'frames', frame: 37, frames: 100, fps: 30, elapsed: 5, eta: 9, bytes: 1000000 },
    } }))
    await h.wait(250)
    const fill = await box('[data-export-progress-fill]')
    const [barPixel] = await pixels([[fill.x + fill.width / 2, fill.y + fill.height / 2]])
    ok(same(barPixel, pending), `${label}: полоса хода экспорта на снимке оранжевая: ${barPixel}`)
    ok(same(rgb(await css('[data-export-phase="frames"]', 'color')), pending) && same(rgb(await css('[data-export-phase="prepare"]', 'color')), success), `${label}: текущий этап оранжевый, завершённый мятный`)
    await h.shot(`v3-theme-accents-${name}-progress`)
    await h.ev(() => window.__editor.setState({ exportState: {
      ...window.__editor.getState().exportState, status: 'done', progress: 1, fileName: 'Проверка.mp4', inMemory: false,
      result: { width: 1080, height: 1920, bytes: 1000000, codec: 'avc', bitrate: 8000000, elapsed: 5, frames: 100 },
    } }))
    ok(same(rgb(await css('[data-export-success]', 'color')), success), `${label}: отметка успешного экспорта мятная`)
    await h.shot(`v3-theme-accents-${name}-done`)
    await page.getByRole('button', { name: 'Ещё рендер', exact: true }).click()
    await h.ev(() => window.__editor.setState({ exportState: { ...window.__editor.getState().exportState, status: 'error', error: 'Не удалось записать файл' } }))
    ok(same(rgb(await css('[data-export-error]', 'color')), danger), `${label}: ошибка красная`)
    await page.getByRole('button', { name: 'Закрыть рендер', exact: true }).click()
    await h.ev(originalExport => window.__editor.setState({ exportState: originalExport }), originalExport)
    ok(await css('[data-clip]', 'backgroundColor') === clipBefore && await css('[data-clip]', 'borderRadius') === '3px', `${label}: заливка и скругление клипов 3 px сохранены`)
    const background = name === 'light' ? [241, 241, 242] : [27, 27, 32]
    ok([pending, success].every(color => contrast(color, background) >= 4.5), `${label}: контраст мелких цветных надписей на поднятой панели не ниже 4,5:1`)
  }
  await h.ev(() => localStorage.removeItem('studiox.theme'))
})
