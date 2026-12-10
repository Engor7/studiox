/// Шрифты: окно выбора мышью — свои шрифты программы, встроенные, Google Fonts, системные; превью названий,
/// избранное, недавние, категории, кириллица, добавление и удаление файлов; кадр и экспорт тем шрифтом, что выбран.
import fs from 'node:fs'
import path from 'node:path'
import { exportFrame, exportTo, hookPng, OUT, psnrOf } from './lib.mjs'
import { ok, section, smoke } from './smoke.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const GOOGLE = 'Ubuntu Condensed'

await smoke(async (h) => {
  const { page } = h
  await page.context().grantPermissions(['local-fonts'], { origin: 'http://localhost:5174' })
  const requests = []
  page.on('request', (r) => requests.push(new URL(r.url()).pathname))
  const panel = page.locator('[data-font-panel]')
  const openPicker = async () => {
    if (!(await panel.count())) await page.locator('[data-font-trigger]').first().click()
    await panel.waitFor()
  }
  const source = async (s) => { await page.locator(`[data-font-source="${s}"]`).click(); await h.wait(200) }
  const search = async (q) => { await page.locator('[data-font-search]').fill(q); await h.wait(250) }
  const clip = () => h.ev((id) => { const c = window.__editor.getState().clips.find((x) => x.id === id); return { family: c.fontFamily, weight: c.fontWeight, italic: c.italic } }, id)
  // Ширина надписи в кадре — по столбцам с непрозрачными пикселями: кадр 1080 px, слой без масштаба
  const litWidth = () => h.ev(async () => {
    const { data, W, H } = await window.__frame.framePixels(0)
    let lo = W, hi = -1
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (data[(y * W + x) * 4] > 128) { lo = Math.min(lo, x); hi = Math.max(hi, x) }
    return hi - lo + 1
  })
  const measured = (font) => h.ev(async (font) => {
    await document.fonts.load(font, 'ПРИВЕТ МИР')
    const c = document.createElement('canvas').getContext('2d')
    c.font = font
    const m = c.measureText('ПРИВЕТ МИР')
    return m.actualBoundingBoxLeft + m.actualBoundingBoxRight
  }, font)

  await h.reset()
  const id = await h.text('ПРИВЕТ МИР', { fontSize: 120, position: [540, 600, 0] })
  await h.patch(id, { fontFamily: 'Montserrat', fontWeight: 900 })
  await h.select([id])
  await h.wait(400)

  section('Каталоги программы')
  const lib = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/library/fonts.json'), 'utf8'))
  const state = await h.ev(async () => {
    const F = await import('/src/lib/fonts.ts')
    await F.loadFontLibrary()
    const s = F.useFonts.getState()
    return { library: s.library.length, faces: [...document.fonts].filter((f) => f.family !== 'Geist Mono').length, inter: F.fontDef('Inter').weights, builtin: F.FONTS.length }
  })
  ok(state.builtin === 41, `встроенных семейств 41 (14 прежних и 27 новых): ${state.builtin}`)
  // Семейства, совпавшие со встроенными (Inter, Montserrat…), не повторяются: они дописывают встроенным недостающие начертания
  const builtinNames = await h.ev(async () => (await import('/src/lib/fonts.ts')).FONTS.map((f) => f.family.toLowerCase()))
  const own = lib.filter((f) => !builtinNames.includes(f.family.toLowerCase())).length
  ok(state.library === own && own > 1300, `установленных в программу семейств ${state.library}: все ${lib.length} из каталога, кроме совпавших со встроенными`)
  ok(state.inter.join() === '100,200,300,400,500,600,700,800,900', `у встроенного Inter появились 100–300 из файлов пользователя: ${state.inter}`)

  section('Окно: текущий шрифт виден, названия своим шрифтом')
  await openPicker()
  await h.wait(600)
  const current = page.locator('[data-font-row="Montserrat"][aria-selected="true"]').first()
  ok(await current.isVisible(), 'при открытии список стоит на текущем Montserrat')
  const rowFont = (family) => page.locator(`[data-font-row="${family}"] span`).nth(1).evaluate((e) => getComputedStyle(e).fontFamily)
  ok((await rowFont('Montserrat')).startsWith('Montserrat'), 'название Montserrat написано самим Montserrat')
  await panel.screenshot({ path: path.join(OUT, 'v3-fonts-open.png') })
  await page.locator('[data-font-preview]').click()
  ok(!(await rowFont('Montserrat')).startsWith('Montserrat'), 'кнопка «Aa» выключает превью: названия простым текстом')
  await panel.screenshot({ path: path.join(OUT, 'v3-fonts-plain.png') })
  await page.locator('[data-font-preview]').click()
  ok((await rowFont('Montserrat')).startsWith('Montserrat'), 'и включает обратно')

  section('Свой шрифт мышью: поиск, клик, кадр этим шрифтом')
  const before = await litWidth()
  await search('gilr')
  ok(await page.locator('[data-font-key="library:Gilroy"]').count() === 1, 'поиск «gilr» находит Gilroy в «Мои шрифты»')
  await page.locator('[data-font-key="library:Gilroy"]').click()
  await h.wait(300)
  ok(!(await panel.count()), 'клик выбирает и закрывает окно')
  const picked = await clip()
  ok(picked.family === 'Gilroy' && picked.weight === 900, `слой: Gilroy, насыщенность 900 сохранена (есть у Gilroy): ${JSON.stringify(picked)}`)
  await h.ev(() => document.fonts.ready)
  const after = await litWidth()
  const expect = await measured('900 120px "Gilroy"'), mont = await measured('900 120px "Montserrat"')
  // Край сглаживания даёт по пикселю с каждой стороны
  ok(Math.abs(after - expect) <= 3, `ширина надписи в кадре ${after} px = ширине Gilroy 900 по метрикам ${expect.toFixed(1)} px (±3)`)
  ok(Math.abs(before - mont) <= 3 && Math.abs(after - before) > 20, `до выбора — Montserrat ${before} px (${mont.toFixed(1)}): шрифт действительно сменился`)
  const loaded = await h.ev(() => [...document.fonts].some((f) => f.family === 'Gilroy' && f.weight === '900' && f.status === 'loaded'))
  ok(loaded && requests.some((p) => p.startsWith('/library/fonts/gilroy/')), 'начертание Gilroy 900 загружено из папки программы, не запасной шрифт')
  await h.png('v3-fonts-gilroy')
  await page.locator('[aria-label="Начертание"]').selectOption('300')
  await h.wait(300)
  ok((await clip()).weight === 300, 'список насыщенностей — насыщенности Gilroy (300 выбрано)')
  await page.locator('[aria-label="Начертание"]').selectOption('900')

  section('Превью равно экспорту')
  const preview = path.join(OUT, 'v3-fonts-preview.png')
  await hookPng(page, 0, preview)
  const file = await exportTo(page, 'v3-fonts-export')
  const encoded = path.join(OUT, 'v3-fonts-export-frame.png')
  exportFrame(file, 0, encoded)
  const psnr = psnrOf(preview, encoded)
  // Белый текст на чёрном после H.264 4:2:0: края букв теряют до нескольких уровней
  ok(psnr > 35, `кадр экспорта совпадает с превью Gilroy: PSNR ${psnr.toFixed(1)} дБ`)

  section('Недавние, избранное, перезагрузка')
  await openPicker()
  // Окно открывается на текущем шрифте; «Недавние» — в самом верху списка
  await page.locator('[data-font-list]').evaluate((el) => { el.scrollTop = 0 })
  await h.wait(100)
  ok(await page.locator('[data-font-key="recent:Gilroy"]').count() === 1, 'Gilroy в «Недавних»')
  await search('Gilroy')
  await page.locator('[data-font-key="library:Gilroy"]').hover()
  await page.locator('[data-font-key="library:Gilroy"] [data-font-fav]').click()
  await search('')
  await source('fav')
  ok(await page.locator('[data-font-key="fav:Gilroy"]').count() === 1, 'звёздочка добавляет в «★ Избранное»')
  await page.keyboard.press('Escape')
  ok(!(await panel.count()), 'Esc закрывает окно')
  const frame = await litWidth()
  await h.ev(async () => { await window.__persist.flush() })
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__frame)
  await h.select([id])
  await h.wait(500)
  const reloaded = await litWidth()
  ok(reloaded === frame, `после перезагрузки кадр тем же Gilroy: ${reloaded} = ${frame} px (раскладка не застряла на запасном шрифте)`)
  await openPicker()
  await source('fav')
  ok(await page.locator('[data-font-key="fav:Gilroy"]').count() === 1, 'избранное и недавние переживают перезагрузку')
  await page.locator('[data-font-key="fav:Gilroy"] [data-font-fav]').click()
  ok(await page.locator('[data-font-key="fav:Gilroy"]').count() === 0, 'повторный клик убирает из избранного')

  section('Категории и кириллица')
  await source('library')
  await page.locator('[data-font-style]').selectOption('mono')
  await h.wait(200)
  const monoRows = await page.locator('[data-font-row]').evaluateAll((els) => els.map((e) => e.getAttribute('data-font-row')))
  const monoDefs = await h.ev(async (names) => { const F = await import('/src/lib/fonts.ts'); await F.loadFontLibrary(); return names.map((n) => F.fontDef(n).style) }, monoRows)
  const notMono = monoRows.filter((_, i) => monoDefs[i] !== 'mono')
  ok(monoRows.length > 5 && !notMono.length, `«Моноширинные»: только моно (${monoRows.slice(0, 4).join(', ')}…)${notMono.length ? `; не моно: ${notMono.join(', ')}` : ''}`)
  await page.locator('[data-font-style]').selectOption('all')
  await source('google')
  await h.wait(500)
  const head = () => page.locator('[data-font-list] div.uppercase').first().innerText()
  const cyrCount = Number((await head()).match(/\d+/)[0])
  await page.locator('[data-font-cyr]').click()
  await h.wait(200)
  const allCount = Number((await head()).match(/\d+/)[0])
  const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/library/google-fonts.json'), 'utf8'))
  ok(cyrCount === catalog.filter((f) => f.cyr).length && allCount === catalog.length, `Google: с кириллицей ${cyrCount}, без фильтра ${allCount} — как в каталоге`)
  await page.locator('[data-font-cyr]').click()

  section('Google Fonts: образец и установка по клику')
  await search(GOOGLE)
  const row = page.locator(`[data-font-key="google:${GOOGLE}"]`)
  await row.waitFor()
  await page.waitForFunction((f) => [...document.fonts].some((x) => x.family.replace(/"/g, '') === `studiox-preview ${f}` && x.status === 'loaded'), GOOGLE, { timeout: 20000 })
  ok((await rowFont(GOOGLE)).includes(`studiox-preview ${GOOGLE}`), 'образец ещё не скачанного шрифта Google нарисован им самим')
  await panel.screenshot({ path: path.join(OUT, 'v3-fonts-google.png') })
  await row.click()
  await page.waitForFunction((id) => window.__editor.getState().clips.find((c) => c.id === id).fontFamily === 'Ubuntu Condensed', id, { timeout: 30000 })
  const index = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/library/fonts.json'), 'utf8'))
  const installed = index.find((f) => f.family === GOOGLE)
  ok(installed?.from === 'google' && installed.faces.every((f) => fs.existsSync(path.join(ROOT, 'public/library/fonts', f.file))), `«${GOOGLE}» скачан в программу: ${installed?.faces.map((f) => f.file).join(', ')}`)
  await h.ev(() => document.fonts.ready)
  const gw = await litWidth(), gm = await measured(`400 120px "${GOOGLE}"`)
  ok((await clip()).weight === 400 && Math.abs(gw - gm) <= 3, `кадр нарисован скачанным шрифтом: ${gw} px = ${gm.toFixed(1)} px`)

  section('Свои файлы: убрать в корзину и добавить обратно')
  await openPicker()
  await source('library')
  await search(GOOGLE)
  await page.locator(`[data-font-key="library:${GOOGLE}"]`).hover()
  await page.locator(`[data-font-remove="${GOOGLE}"]`).click()
  await page.locator('[data-font-remove-confirm]').click()
  await h.wait(400)
  const trashed = installed.faces.map((f) => path.join(ROOT, 'library-trash/fonts', f.file))
  ok(!JSON.parse(fs.readFileSync(path.join(ROOT, 'public/library/fonts.json'), 'utf8')).some((f) => f.family === GOOGLE) && trashed.every((p) => fs.existsSync(p)), 'двумя кликами семейство убрано: файлы в library-trash/fonts, в каталоге его нет')
  await page.locator('[data-font-panel] input[type=file]').setInputFiles(trashed)
  await page.waitForFunction(() => /Добавлено/.test(document.querySelector('[data-font-message]')?.textContent ?? ''), null, { timeout: 10000 })
  const back = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/library/fonts.json'), 'utf8')).find((f) => f.family === GOOGLE)
  ok(back?.from === 'files' && await page.locator(`[data-font-key="library:${GOOGLE}"]`).count() === 1, '«Добавить файлы»: TTF снова в программе и сразу в списке')
  await page.locator('[data-font-panel] input[type=file]').setInputFiles(trashed)
  await page.waitForFunction(() => /уже есть/.test(document.querySelector('[data-font-message]')?.textContent ?? ''), null, { timeout: 10000 })
  ok(true, 'повторный файл того же начертания не дублируется: «уже есть»')
  await panel.screenshot({ path: path.join(OUT, 'v3-fonts-added.png') })

  section('Системные шрифты')
  await search('')
  await source('system')
  await page.waitForFunction(() => document.querySelectorAll('[data-font-key^="system:"]').length > 0, null, { timeout: 10000 })
  await search('Avenir Next')
  const sys = page.locator('[data-font-key="system:Avenir Next"]')
  ok(await sys.count() === 1, 'после разрешения видны шрифты компьютера (Avenir Next)')
  await panel.screenshot({ path: path.join(OUT, 'v3-fonts-system.png') })
  await sys.click()
  await h.wait(300)
  const sw = await litWidth(), sm = await measured(`${(await clip()).weight} 120px "Avenir Next"`)
  ok((await clip()).family === 'Avenir Next' && Math.abs(sw - sm) <= 3, `системный шрифт в кадре: ${sw} px = ${sm.toFixed(1)} px`)

  section('Встроенные шрифты не тронуты файлами пользователя')
  requests.length = 0
  await h.patch(id, { fontFamily: 'Inter', fontWeight: 700 })
  await h.ev(() => document.fonts.ready)
  await litWidth()
  ok(!requests.some((p) => p.startsWith('/library/fonts/inter')), 'Inter 700 рисуется встроенным файлом, не копией из библиотеки')

  section('Нейросети: поиск и установка шрифта')
  const C = (name, args) => h.ev(async ({ name, args }) => { const { runCommand } = await import('/src/lib/commands.ts'); try { return await runCommand(name, args) } catch (e) { return { error: e.message } } }, { name, args })
  const found = await C('font_search', { query: 'gilroy' })
  ok(found.length === 1 && found[0].source === 'library' && found[0].installed, `font_search находит Gilroy среди установленных: ${JSON.stringify(found[0])}`)
  const g = await C('font_search', { query: 'shantell', source: 'google' })
  ok(g.length === 1 && !g[0].installed, 'font_search source google находит ещё не скачанный Shantell Sans')
  const refuse = await C('clip_set', { id, path: 'fontFamily', value: 'Shantell Sans' })
  ok(/font_install/.test(refuse.error ?? ''), `шрифт Google без установки не ставится, подсказка: ${refuse.error}`)
  const badWeight = await C('clip_set', { id, path: 'fontWeight', value: 650 })
  ok(/одна из/.test(badWeight.error ?? ''), 'насыщенность вне начертаний шрифта отклоняется')
  const viaAgent = await C('clip_set', { id, path: 'fontFamily', value: 'Gilroy' })
  ok(!viaAgent.error && (await clip()).family === 'Gilroy', 'clip_set fontFamily: Gilroy из библиотеки')

  // Уборка: скачанный в проверке шрифт не остаётся в программе пользователя
  await h.ev(async (f) => (await import('/src/lib/fonts.ts')).removeLibraryFont(f), GOOGLE)
  for (const dir of ['google', 'ubuntu-condensed']) fs.rmSync(path.join(ROOT, 'library-trash/fonts', dir), { recursive: true, force: true })
})
