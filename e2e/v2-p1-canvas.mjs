// Этап P1: окно настроек холста в шапке; смена частоты кадров сохраняет время, а не номера кадров:
// ключи, animIn, границы клипов, исходник, след, вырез, отмена, перезагрузка, папка, первый импорт, экспорт.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { exportFrame, exportTo, finish, FIX, fixtures, hookPng, importFile, ok, open, OUT, psnrOf, section } from './lib.mjs'

const { video, image } = fixtures()
const photo = path.join(FIX, 'photo.jpg')
if (!fs.existsSync(photo)) execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', '-Z', '1920', '/System/Library/Wallpapers/.default/DefaultAerial.jpg', '--out', photo])

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 90) => page.waitForTimeout(ms)

const reset = (size = [640, 360], fps = 30, p = {}) =>
  ev(({ size, fps, p }) => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], rowView: {}, sectionOpen: {}, selection: [], keySelection: new Set(), graphOpen: false, graphFocus: null, range: null })
    S.getState().setProject({ width: size[0], height: size[1], fps, fpsAuto: true, background: '#000000', motionBlur: true, shutterAngle: 360, trailFrames: 4, trailGain: 1, ...p })
    window.__playback.seek(0)
  }, { size, fps, p })

const rect = (name, color, o = {}) =>
  ev(({ name, color, o }) => {
    const S = window.__editor
    const P = S.getState().project
    const [x, y, w, h] = o.rect ?? [0, 0, P.width, P.height]
    const fill = [color[0] / 255, color[1] / 255, color[2] / 255, 1]
    const c = window.__project.newShapeClip(P, o.start ?? 0, { name, duration: o.duration ?? 4, motionBlur: !!o.blur }, { radius: 0, fill, size: [w, h, 0], position: [x + w / 2, y + h / 2, 0], scale: [1, 1, 1] })
    S.getState().setSelection([])
    S.getState().addClip(c)
    S.getState().setSelection([])
    return c.id
  }, { name, color, o })

const imageLayer = (assetId, o = {}) =>
  ev(({ assetId, o }) => {
    const S = window.__editor
    const st = S.getState()
    const c = window.__project.newImageClip(st.project, st.assets[assetId], 0, { duration: o.duration ?? 4 }, { scale: [1, 1, 1] })
    st.setSelection([])
    st.addClip(c)
    S.getState().setSelection([])
    return c.id
  }, { assetId, o })

const LINEAR = { kind: 'linear' }
/** Ключи свойства: [кадр, значение, кривая?, ручки?]. id нужны проверке отмены и выделения. */
const setKeys = (id, path, list) =>
  ev(({ id, path, list, LINEAR }) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    const keys = list.map(([f, v, ease, handles], i) => ({ id: `${id}:${path}:${i}`, f, v, ease: ease ?? LINEAR, ...(handles ? { path: handles } : null) }))
    S.getState().updateClip(id, { props: { ...c.props, [path]: { v: list[0][1], keys } } })
  }, { id, path, list, LINEAR })

const clipOf = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const proj = () => ev(() => window.__editor.getState().project)
const setFps = (fps) => ev((fps) => window.__edit.changeFps(fps), fps)
const framesOf = (c, path) => c.props[path].keys.map((k) => k.f)
/** Значение в момент t: то, что идёт в рендер. */
const valueAt = (id, path, t) =>
  ev(({ id, path, t }) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === id)
    return window.__anim.valueAt(c, path, t, s.project.fps)
  }, { id, path, t })
const valuesOn = (id, path, times) =>
  ev(({ id, path, times }) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === id)
    return times.map((t) => window.__anim.valueAt(c, path, t, s.project.fps))
  }, { id, path, times })
const keyMoments = (id, path) =>
  ev(({ id, path }) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === id)
    return c.props[path].keys.map((k) => window.__anim.keyTime(c, k.f, s.project.fps))
  }, { id, path })

const remember = (name, frames) =>
  ev(async ({ name, frames }) => {
    window.__ref ??= {}
    const out = {}
    for (const n of frames) out[n] = (await window.__frame.framePixels(n)).data.slice()
    window.__ref[name] = out
  }, { name, frames })
/** Самое большое расхождение с запомненными кадрами. pairs: [запомненный, текущий]. */
const against = (name, pairs) =>
  ev(async ({ name, pairs }) => {
    let max = 0
    let cnt = 0
    for (const [a, b] of pairs) {
      const { data } = await window.__frame.framePixels(b)
      const r = window.__ref[name][a]
      for (let i = 0; i < data.length; i++) {
        const d = Math.abs(data[i] - r[i])
        if (d) cnt++
        if (d > max) max = d
      }
    }
    return { max, cnt }
  }, { name, pairs })

const undo = async () => {
  await wait(320)
  await page.keyboard.press('Meta+KeyZ')
  await wait(120)
}
const redo = async () => {
  await page.keyboard.press('Meta+Shift+KeyZ')
  await wait(120)
}

const btn = page.locator('[data-canvas-btn]')
const menu = page.locator('[data-canvas-menu]')
const openMenu = async () => {
  if (!(await menu.count())) await btn.click()
  await menu.waitFor()
}
const closeMenu = async () => {
  if (await menu.count()) await page.keyboard.press('Escape')
  await wait(60)
}
const fpsBtn = (f) => page.locator('[data-canvas-fps]').getByRole('button', { name: String(f), exact: true })
const formatBtn = (l) => page.locator('[data-canvas-format]').getByRole('button', { name: l, exact: true })
// Отмеченная кнопка — по aria-pressed, а не по цвету: вид переключателей менялся (2026-12-06)
const active = async (loc) => (await loc.getAttribute('aria-pressed')) === 'true'
const typeInto = async (sel, text) => {
  await page.locator(`${sel} [data-numfield]`).focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
  await wait(60)
}

// ---------------------------------------------------------------------------------------------
section('Кнопка в шапке, окно, раздела «Проект» больше нет')
{
  ok((await btn.innerText()).trim() === '' && await btn.getAttribute('aria-label') === 'Настройки холста' && await btn.locator('svg path').count() === 1, 'настройки холста открываются одной иконкой рамки без размера и частоты в шапке')
  ok(!/\d+,\d с/.test(await page.locator('header').innerText()), 'общая длительность не показывается в шапке')
  ok((await menu.count()) === 0, 'окно закрыто')
  const asideText = await page.locator('aside').innerText()
  ok(!/Проект|Размер холста|Фон холста|Размытие в движении/.test(asideText), 'раздела «Проект» справа нет')
  const inspector = page.locator('aside .scroll-thin')
  ok((await inspector.innerText()).trim() === '', 'без выделения панель пустая')
  ok(!asideText.includes('Горячие клавиши'), 'списка горячих клавиш в правой панели нет: он в окне из «Меню»')
  await shot('v2-p1-empty-panel')

  await btn.click()
  await menu.waitFor()
  const b = await btn.boundingBox()
  const m = await menu.boundingBox()
  ok(Math.abs(m.y - (b.y + b.height + 4)) <= 1 && Math.abs(m.x - b.x) <= 1, `окно под кнопкой: ${m.x},${m.y} при кнопке ${b.x},${b.y + b.height}`)
  await page.locator('[data-canvas-fps]').locator('..').locator('span').first().click()
  ok((await menu.count()) === 1, 'клик внутри окна его не закрывает')
  await page.keyboard.press('Escape')
  await wait(60)
  ok((await menu.count()) === 0, 'Esc закрывает')
  await btn.click()
  await menu.waitFor()
  // Мимо — правее окна: размытие в окне всегда раскрыто, окно высокое
  await page.mouse.click(m.x + m.width + 60, m.y + 200)
  await wait(60)
  ok((await menu.count()) === 0, 'клик мимо закрывает')
  await btn.click()
  await menu.waitFor()
  await btn.click()
  await wait(60)
  ok((await menu.count()) === 0, 'повторный клик по кнопке закрывает, а не открывает снова')

  // Esc закрывает окно, но не снимает выделение: клавиша достаётся окну
  await reset()
  const id = await rect('слой', [255, 0, 0])
  await wait(120)
  ok((await page.locator('header [data-view-btn="free"]').count()) === 1, 'панель вида — в верхней шапке')
  await ev((id) => window.__editor.getState().select(id), id)
  await btn.click()
  await menu.waitFor()
  await page.keyboard.press('Escape')
  await wait(60)
  ok((await ev(() => window.__editor.getState().selection.length)) === 1, 'Esc в окне не снимает выделение со слоя')
  await reset()
}

// ---------------------------------------------------------------------------------------------
section('Формат: готовые, новые 4:3 и 21:9, свой размер')
{
  await reset([1080, 1920])
  const id = await rect('слой', [255, 0, 0], { rect: [100, 200, 300, 400] })
  await setKeys(id, 'position', [[0, [250, 400, 0]], [30, [500, 800, 0], LINEAR, { in: [10, 20, 0], out: [30, 40, 0] }]])
  await openMenu()
  for (const [label, w, h] of [['4:5', 1080, 1350], ['1:1', 1080, 1080], ['16:9', 1920, 1080], ['4:3', 1440, 1080], ['21:9', 2520, 1080], ['9:16', 1080, 1920]]) {
    const before = await ev(() => { const s = window.__editor.getState(); return { P: s.project, c: s.clips[0].props.position } })
    await formatBtn(label).click()
    await wait(60)
    const after = await ev(() => { const s = window.__editor.getState(); return { P: s.project, c: s.clips[0].props.position } })
    ok(after.P.width === w && after.P.height === h, `${label}: ${after.P.width}×${after.P.height}`)
    ok((await page.locator('[data-canvas-size]').innerText()).trim() === `${w}×${h}`, `${label}: итоговый размер виден под выбором`)
    ok(await active(formatBtn(label)), `${label}: кнопка отмечена`)
    // Формула прежняя (rescalePositions): X и ручки в долях ширины, Y в долях высоты, Z по большей стороне
    const kx = w / before.P.width
    const ky = h / before.P.height
    const kz = Math.max(w, h) / Math.max(before.P.width, before.P.height)
    const k0 = before.c.keys[1]
    const k1 = after.c.keys[1]
    const close = (a, b) => Math.abs(a - b) < 1e-6
    ok(close(k1.v[0], k0.v[0] * kx) && close(k1.v[1], k0.v[1] * ky) && close(k1.v[2], k0.v[2] * kz) && close(k1.path.out[0], k0.path.out[0] * kx) && close(k1.path.out[1], k0.path.out[1] * ky), `${label}: позиция и ручки по прежней формуле`)
  }
  ok((await proj()).width === 1080, 'вернулись к 9:16')

  await formatBtn('Свой').click()
  await wait(60)
  ok(await active(formatBtn('Свой')), '«Свой» отмечен, поля показаны')
  ok((await proj()).width === 1080 && (await proj()).height === 1920, '«Свой» сам размер не меняет')
  await typeInto('[data-canvas-w]', '1081')
  ok((await proj()).width === 1082, `нечётное округляется вверх: ${(await proj()).width}`)
  await typeInto('[data-canvas-h]', '1921')
  ok((await proj()).height === 1922, `и высота: ${(await proj()).height}`)
  await typeInto('[data-canvas-w]', '5000')
  ok((await proj()).width === 4096, `верхняя граница: ${(await proj()).width}`)
  await typeInto('[data-canvas-w]', '4095')
  ok((await proj()).width === 4096, `4095 округляется до 4096: ${(await proj()).width}`)
  await typeInto('[data-canvas-h]', '3')
  ok((await proj()).height === 16, `нижняя граница: ${(await proj()).height}`)
  await typeInto('[data-canvas-h]', '17')
  ok((await proj()).height === 18, `17 округляется до 18: ${(await proj()).height}`)
  await typeInto('[data-canvas-w]', '640')
  await typeInto('[data-canvas-h]', '480')
  await page.locator('[data-canvas-w] [data-numfield]').focus()
  await page.keyboard.type('999')
  await page.keyboard.press('Escape')
  await wait(60)
  ok((await menu.count()) === 1 && (await proj()).width === 640, 'Esc в поле отменяет ввод и окно не закрывает')
  await wait(320)
  const dragBox = await page.locator('[data-canvas-w] [data-numfield]').boundingBox()
  await page.mouse.move(dragBox.x + 6, dragBox.y + 6)
  await page.mouse.down()
  for (let i = 1; i <= 8; i++) await page.mouse.move(dragBox.x + 6 + i * 5, dragBox.y + 6)
  await page.mouse.up()
  await wait(120)
  const dragged = (await proj()).width
  ok(dragged > 640 && dragged % 2 === 0, `тянем поле: ширина растёт и остаётся чётной: ${dragged}`)
  await undo()
  ok((await proj()).width === 640, 'перетаскивание отменяется одним шагом')
  const c = await clipOf(id)
  ok(c.props.position.keys.length === 2, 'ключи позиции на месте')
  await shot('v2-p1-custom')
  await closeMenu()
  await openMenu()
  ok(await active(formatBtn('Свой')), 'размер не из готовых: при открытии отмечен «Свой»')
  await undo()
  ok((await proj()).height !== 480, '⌘Z возвращает размер, пока окно открыто')
  await closeMenu()
}

// ---------------------------------------------------------------------------------------------
section('Фон и размытие в движении в окне')
{
  await reset()
  await openMenu()
  await page.locator('[data-canvas-bg]').getByRole('button', { name: 'Фон #ff4d6d' }).click()
  await wait(60)
  ok((await proj()).background === '#ff4d6d', 'образец меняет фон')
  await undo()
  ok((await proj()).background === '#000000', '⌘Z возвращает фон')
  await page.locator('[data-canvas-bg]').getByRole('button', { name: 'Прозрачный фон' }).click()
  await wait(60)
  ok((await proj()).background === 'transparent', 'прозрачный фон')
  ok((await page.locator('[data-canvas-bg] [data-color-trigger]').count()) === 0, 'у прозрачного нет поля цвета')
  await page.locator('[data-canvas-bg]').getByRole('button', { name: 'Фон #000000' }).click()
  await wait(60)
  const sw = page.locator('[data-canvas-bg] [data-color-trigger]')
  ok((await sw.count()) === 1, 'поле цвета вернулось')
  await sw.click()
  await page.locator('[data-color-input]').fill('#123456')
  await page.locator('[data-color-input]').press('Enter')
  await page.locator('[data-color-popover]').focus()
  await wait(60)
  ok((await proj()).background === '#123456', 'своё значение цвета')
  await undo()
  ok((await proj()).background !== '#123456', '⌘Z работает вне текстового поля окна цвета')

  await page.keyboard.press('Escape')
  // Размытие — отдельная область внизу окна, всегда открыта (просьба 2026-12-06)
  if (!(await menu.count())) await btn.click()
  await menu.waitFor()
  const area = page.locator('[data-canvas-menu] [data-motion-area]')
  ok((await area.count()) === 1 && (await page.locator('[data-canvas-menu] [data-subgroup="Размытие в движении"], [data-canvas-menu] [data-motion-area] button[aria-expanded]').count()) === 0, 'размытие — отдельная область, не выпадающий список')
  ok((await area.locator('[data-motion]').count()) === 3, 'поля размытия видны сразу')
  ok((await page.locator('[data-motion="blur"] [data-numfield]').innerText()) === '100%', 'размытие в процентах')
  ok((await page.locator('[data-motion="trail"] [data-numfield]').innerText()) === '4 к', 'след в кадрах')
  ok((await page.locator('[data-motion="gain"] [data-numfield]').innerText()) === '100%', 'яркость следа')
  await typeInto('[data-motion="trail"]', '6')
  ok((await proj()).trailFrames === 6, 'след записан')
  await shot('v2-p1-blur-open')
  await typeInto('[data-motion="trail"]', '0')
  ok((await page.locator('[data-motion="gain"]').count()) === 0, 'без следа строки яркости нет')
  await closeMenu()
  ok((await page.locator('button[title^="Размытие в движении включено во всём проекте"]').count()) === 1, 'кнопка на панели таймлайна осталась')
}

// ---------------------------------------------------------------------------------------------
section('Время сохраняется: ключи, значения, кадры')
{
  await reset()
  const id = await rect('a', [255, 255, 255], { duration: 2 })
  await setKeys(id, 'opacity', [[0, 0], [30, 1]])
  ok((await valueAt(id, 'opacity', 0.5)) === 0.5, 'до смены: значение в 0,5 с равно 0,5')
  await openMenu()
  ok(await active(fpsBtn(30)), 'текущая частота отмечена')
  await fpsBtn(60).click()
  await wait(60)
  ok(await active(fpsBtn(60)), 'новая частота отмечена')
  ok((await ev(() => window.__editor.getState().project.fps)) === 60, 'выбор 60 к/с применён к проекту')
  ok(JSON.stringify(framesOf(await clipOf(id), 'opacity')) === '[0,60]', `ключи 0 и 60: ${framesOf(await clipOf(id), 'opacity')}`)
  ok(Math.abs((await valueAt(id, 'opacity', 0.5)) - 0.5) <= 0.001, `значение в 0,5 с то же: ${await valueAt(id, 'opacity', 0.5)}`)
  await closeMenu()

  // setProject по-прежнему меняет только число: это его договор
  await reset()
  const raw = await rect('r', [255, 255, 255], { duration: 2 })
  await setKeys(raw, 'opacity', [[0, 0], [30, 1]])
  await ev(() => window.__editor.getState().setProject({ fps: 60 }))
  ok(JSON.stringify(framesOf(await clipOf(raw), 'opacity')) === '[0,30]', 'setProject ключи не трогает')
  ok((await proj()).fpsAuto === true, 'setProject не считается выбором пользователя')

  // Неудобные кадры: ни один ключ не на кратном месте
  const LIST = [[0, 0], [7, 0.3], [23, 0.9], [30, 1]]
  const slope = Math.max(...LIST.slice(1).map((k, i) => Math.abs(k[1] - LIST[i][1]) / ((k[0] - LIST[i][0]) / 30)))
  const moments = LIST.map((k) => k[0] / 30)
  const times = Array.from({ length: 91 }, (_, i) => (i * 1.5) / 90)
  for (const f of [24, 25, 50, 60, 120]) {
    await reset()
    const k = await rect('k', [255, 255, 255], { duration: 2 })
    await setKeys(k, 'opacity', LIST)
    const before = await valuesOn(k, 'opacity', times)
    await setFps(f)
    const now = await keyMoments(k, 'opacity')
    const worstKey = Math.max(...now.map((t, i) => Math.abs(t - moments[i])))
    ok(worstKey <= 0.5 / f + 1e-9, `${f} к/с: момент ключа не дальше половины кадра: ${(worstKey * f).toFixed(2)} кадра`)
    const after = await valuesOn(k, 'opacity', times)
    const worst = Math.max(...after.map((v, i) => Math.abs(v - before[i])))
    // Ключ сдвинулся не больше чем на полкадра, значит и значение отстаёт не больше чем на полкадра самого крутого участка; с запасом шаг кадра
    ok(worst <= slope / f, `${f} к/с: значения те же с точностью до шага кадра: ${worst.toFixed(4)} при ${(slope / f).toFixed(4)}`)
    const fr = (await clipOf(k)).props.opacity.keys.map((x) => x.f)
    ok(fr.every(Number.isInteger), `${f} к/с: кадры целые: ${fr}`)
  }

  // Настоящие кадры: картинка, фигура, ключи позиции и поворота с ручками и кривыми, параметр эффекта
  await reset()
  await importFile(page, photo, 1)
  await ev(() => window.__editor.setState({ selection: [] }))
  const asset = await ev(() => Object.values(window.__editor.getState().assets).find((a) => a.kind === 'image').id)
  await ev(() => window.__editor.setState({ clips: [] }))
  const pic = await imageLayer(asset, { duration: 3 })
  const shape = await rect('фигура', [40, 200, 90], { rect: [60, 60, 200, 120], duration: 3 })
  await setKeys(pic, 'position', [
    [0, [320, 180, 0], { kind: 'bezier', x1: 0.42, y1: 0, x2: 0.58, y2: 1 }, { in: [0, 0, 0], out: [30, 40, 0] }],
    [37, [420, 200, 0], { kind: 'fn', fn: 'outCubic' }, { in: [-20, 10, 0], out: [10, -30, 0] }],
    [80, [300, 150, 0], LINEAR],
  ])
  await setKeys(pic, 'rotation', [[0, [0, 0, -8], { kind: 'bezier', x1: 0.2, y1: 0.8, x2: 0.4, y2: 1 }], [61, [0, 25, 12]]])
  await setKeys(shape, 'scale', [[3, [0.5, 0.5, 1], { kind: 'fn', fn: 'inOutSine' }], [41, [1.4, 1.1, 1], { kind: 'hold' }], [55, [0.8, 0.8, 1]]])
  await ev((id) => window.__effects.addEffect(id, 'gaussBlur'), pic)
  const fxId = (await clipOf(pic)).effects[0].id
  await setKeys(pic, `fx:gaussBlur:${fxId}.amount`, [[5, 0], [47, 16, { kind: 'bezier', x1: 0.3, y1: 0, x2: 0.7, y2: 1 }], [72, 3]])
  const N = [0, 7, 22, 37, 48, 61, 79]
  await remember('scene', N)
  await shot('v2-p1-scene-30')
  await setFps(60)
  const d60 = await against('scene', N.map((n) => [n, n * 2]))
  ok(d60.max <= 1, `кадры 30 и 60 к/с в те же моменты совпадают ±1 уровень: ${d60.max}, пикселей с разницей ${d60.cnt}`)
  await setFps(120)
  const d120 = await against('scene', N.map((n) => [n, n * 4]))
  ok(d120.max <= 1, `и на 120 к/с: ${d120.max}`)
  await setFps(30)
  const dBack = await against('scene', N.map((n) => [n, n]))
  ok(dBack.max === 0, `обратно на 30 к/с кадры те же до байта: ${dBack.max}`)
}

// ---------------------------------------------------------------------------------------------
section('Туда и обратно, понижение частоты')
{
  await reset()
  const id = await rect('a', [255, 255, 255], { start: 7 / 30, duration: 2 })
  await setKeys(id, 'opacity', [[0, 0, { kind: 'bezier', x1: 0.1, y1: 0.2, x2: 0.3, y2: 0.9, smooth: true }], [7, 0.4, { kind: 'fn', fn: 'outBack', a: 0.2, b: 0.8 }], [11, 0.5, { kind: 'hold' }], [40, 1]])
  await setKeys(id, 'position', [[1, [10, 20, 30], LINEAR, { in: [1, 2, 3], out: [4, 5, 6] }], [50, [40, 50, 60], LINEAR, { in: [7, 8, 9], out: [0, 1, 2] }]])
  await ev((id) => window.__editor.getState().updateClip(id, { animIn: 3 }), id)
  const c0 = await clipOf(id)
  await setFps(60)
  ok(JSON.stringify(framesOf(await clipOf(id), 'opacity')) === JSON.stringify(c0.props.opacity.keys.map((k) => k.f * 2)), 'на 60 к/с кадры вдвое больше')
  ok((await clipOf(id)).animIn === 6, 'animIn вдвое больше')
  await setFps(30)
  const c1 = await clipOf(id)
  ok(JSON.stringify(c1.props) === JSON.stringify(c0.props), '30→60→30: ключи те же до значения: кадр, значение, кривая, ручки, id')
  ok(c1.animIn === c0.animIn, 'animIn тот же')
  ok(Math.abs(c1.start - c0.start) < 1e-9 && Math.abs(c1.duration - c0.duration) < 1e-9, 'границы те же')

  // Кривые нормированы: пересчёт их не меняет ни на одном ключе
  await setFps(25)
  const c2 = await clipOf(id)
  const eases = (c) => c.props.position.keys.map((k) => JSON.stringify([k.ease, k.path, k.v]))
  ok(JSON.stringify(eases(c2)) === JSON.stringify(eases(c0)), 'на 25 к/с кривые, ручки и значения те же')

  // 60→24: ключи схлопываются
  await reset([640, 360], 60)
  const d = await rect('d', [255, 255, 255], { duration: 2 })
  const L = [[0, 0], [1, 0.1], [2, 0.2], [3, 0.3], [4, 0.4], [5, 0.5], [10, 0.6], [30, 0.7], [60, 1]]
  await setKeys(d, 'opacity', L)
  const ids = (await clipOf(d)).props.opacity.keys.map((k) => k.id)
  await ev((ids) => window.__editor.setState({ keySelection: new Set(ids) }), ids)
  // Создание сцены и смена частоты быстрее 280 мс склеились бы в один шаг истории
  await wait(320)
  await setFps(24)
  const down = (await clipOf(d)).props.opacity.keys
  ok(down.every((k, i) => !i || k.f > down[i - 1].f), `нет двух ключей на кадре, порядок верный: ${down.map((k) => k.f)}`)
  // 0,4 → 0; 0,8 → 1; 1,2 → 1; 1,6 → 2; 2 → 2: на каждом кадре остаётся последний
  ok(JSON.stringify(down.map((k) => [k.f, k.v])) === JSON.stringify([[0, 0.1], [1, 0.3], [2, 0.5], [4, 0.6], [12, 0.7], [24, 1]]), `остался последний с его значением: ${JSON.stringify(down.map((k) => [k.f, k.v]))}`)
  const sel = await ev(() => [...window.__editor.getState().keySelection])
  ok(sel.length === down.length && down.every((k) => sel.includes(k.id)), `выделение ключей почищено от удалённых: ${sel.length}`)
  await undo()
  ok((await proj()).fps === 60 && (await clipOf(d)).props.opacity.keys.length === L.length, '⌘Z вернул все ключи и частоту')

  // Последний видимый ключ не уходит за конец клипа при понижении
  await reset([640, 360], 60)
  const e = await rect('e', [255, 255, 255], { duration: 3 / 60 })
  await setKeys(e, 'opacity', [[0, 0], [2, 1]])
  await setFps(24)
  const ec = await clipOf(e)
  const win = await ev(({ c }) => window.__anim.keyWindow(c, 24), { c: ec })
  ok(ec.props.opacity.keys.every((k) => k.f >= win[0] && k.f <= win[1]), `ключи не выпали из окна клипа: ${framesOf(ec, 'opacity')} в ${win}`)
}

// ---------------------------------------------------------------------------------------------
section('Обрезанный, встык, разрезанный, группы')
{
  // Обрезанный клип: animIn
  await reset()
  const id = await rect('a', [255, 255, 255], { duration: 3 })
  await setKeys(id, 'opacity', [[0, 0], [20, 0.2], [70, 1]])
  await ev(() => window.__playback.seek(0.5 + 1e-4))
  await ev((id) => { window.__editor.getState().setSelection([id]); window.__cuts.trimToPlayhead('start') }, id)
  const t0 = await clipOf(id)
  // Q смыкает: клип остаётся на месте, начало срезано
  ok(t0.animIn === 15 && t0.start === 0, `обрезан: animIn ${t0.animIn}, начало ${t0.start}`)
  const times = [0, 0.2, 0.4, 0.6, 1, 1.5, 1.8, 2.4]
  const before = await valuesOn(id, 'opacity', times)
  await setFps(60)
  const t1 = await clipOf(id)
  ok(t1.animIn === 30 && t1.start === 0, `на 60 к/с animIn ${t1.animIn}`)
  const after60 = await valuesOn(id, 'opacity', times)
  ok(Math.max(...after60.map((v, i) => Math.abs(v - before[i]))) <= 1e-9, 'значения на месте до значения')
  await setFps(25)
  const after25 = await valuesOn(id, 'opacity', times)
  const worst = Math.max(...after25.map((v, i) => Math.abs(v - before[i])))
  ok(worst <= (0.8 / (50 / 30)) / 25, `на 25 к/с значения в пределах шага кадра: ${worst.toFixed(4)}`)
  const c25 = await clipOf(id)
  const vis = await ev(({ c }) => window.__anim.keyWindow(c, 25), { c: c25 })
  ok(c25.props.opacity.keys[0].f < vis[0], `ключ до начала остался в запасе: ${c25.props.opacity.keys[0].f} < ${vis[0]}`)

  // Встык и разрезанный
  for (const f of [24, 25, 50, 60, 120]) {
    await reset()
    const c = await rect('цепь', [255, 255, 255], { duration: 3 })
    await setKeys(c, 'opacity', [[0, 0], [13, 0.5], [47, 0.25], [89, 1]])
    const whole = await valuesOn(c, 'opacity', [0.1, 0.5, 1.2, 2.7])
    await ev((c) => {
      window.__cuts.splitAt(7 / 30, c)
      const right = window.__editor.getState().clips.filter((x) => x.track === window.__editor.getState().clips.find((y) => y.id === c).track).sort((a, b) => a.start - b.start)[1]
      window.__cuts.splitAt(23 / 30, right.id)
    }, c)
    await setFps(f)
    const parts = await ev(() => window.__editor.getState().clips.slice().sort((a, b) => a.start - b.start))
    ok(parts.length === 3, `${f} к/с: три части`)
    // Сумма дробей двойной точности расходится на единицы 1e-16: это не щель, в редакторе стык считается с EPS = 1e-4
    const joined = parts.every((p, i) => !i || Math.abs(parts[i - 1].start + parts[i - 1].duration - p.start) < 1e-12)
    ok(joined, `${f} к/с: части стоят встык без щели и наезда`)
    const grid = parts.every((p) => Math.abs(p.start * f - Math.round(p.start * f)) < 1e-6)
    ok(grid, `${f} к/с: начала на сетке кадра`)
    const moment = (p, k) => p.start + (k - p.animIn) / f
    const same = parts.every((p) => p.props.opacity.keys.every((k, i) => Math.abs(moment(p, k.f) - moment(parts[0], parts[0].props.opacity.keys[i].f)) < 1e-9))
    ok(same, `${f} к/с: у всех частей ключи в те же моменты`)
    // Значение в момент t берётся из той части, что на экране
    const vals = await ev((ts) => {
      const s = window.__editor.getState()
      return ts.map((t) => {
        const p = s.clips.find((x) => t >= x.start && t < x.start + x.duration)
        return window.__anim.valueAt(p, 'opacity', t, s.project.fps)
      })
    }, [0.1, 0.5, 1.2, 2.7])
    const w = Math.max(...vals.map((v, i) => Math.abs(v - whole[i])))
    ok(w <= (0.5 / (13 / 30)) / f, `${f} к/с: значения как у целого клипа: ${w.toFixed(4)}`)
  }

  // Клип короче нового кадра не исчезает и не наезжает на соседа
  await reset([640, 360], 120)
  const a = await rect('a', [255, 0, 0], { duration: 1 / 120 })
  const track = (await clipOf(a)).track
  const b = await ev((track) => {
    const S = window.__editor
    const P = S.getState().project
    const c = window.__project.newShapeClip(P, 1 / 120, { name: 'b', duration: 1 / 120 })
    S.getState().addClip(c, { track })
    return c.id
  }, track)
  await setFps(24)
  const [ca, cb] = [await clipOf(a), await clipOf(b)]
  ok(Math.abs(ca.duration - 1 / 24) < 1e-9 && Math.abs(cb.duration - 1 / 24) < 1e-9, 'короткие клипы занимают по кадру')
  ok(Math.abs(cb.start - (ca.start + ca.duration)) < 1e-9, 'и стоят друг за другом, не наезжая')

  // Вложенная группа: кадры совпадают, окна содержимого внутри окон группы
  await reset()
  const g1 = await rect('g1', [255, 80, 80], { rect: [50, 50, 120, 120], start: 7 / 30, duration: 2 })
  const g2 = await rect('g2', [80, 255, 80], { rect: [200, 100, 120, 120], start: 4 / 30, duration: 1.5 })
  const g3 = await rect('g3', [80, 80, 255], { rect: [350, 150, 120, 120], start: 11 / 30, duration: 1 })
  await ev((ids) => { window.__editor.getState().setSelection(ids); window.__groups.groupSelection() }, [g1, g2])
  const inner = await ev(() => window.__editor.getState().selection[0])
  await ev(([x, y]) => { window.__editor.getState().setSelection([x, y]); window.__groups.groupSelection() }, [inner, g3])
  const outer = await ev(() => window.__editor.getState().selection[0])
  await setKeys(g1, 'position', [[0, [100, 100, 0]], [25, [160, 120, 0], { kind: 'bezier', x1: 0.3, y1: 0, x2: 0.7, y2: 1 }], [50, [130, 200, 0]]])
  await setKeys(inner, 'rotation', [[10, [0, 0, 0]], [44, [0, 0, 40]]])
  await setKeys(outer, 'position', [[8, [320, 180, 0]], [39, [370, 210, 0]]])
  // Содержимое вышло за группу: группа выросла влево, шкала её ключей получила отрицательный animIn
  await ev((g2) => window.__cuts.moveClipTime(g2, 1 / 30), g2)
  await wait(60)
  const grown = await clipOf(outer)
  ok(grown.start < 4 / 30 && grown.animIn < 0, `группа выросла: начало ${grown.start.toFixed(3)}, animIn ${grown.animIn}`)
  const N = [2, 4, 9, 14, 21, 33, 44]
  await remember('tree', N)
  const tree0 = await ev(() => window.__editor.getState().clips)
  await setFps(60)
  const dg = await against('tree', N.map((n) => [n, n * 2]))
  ok(dg.max <= 1, `вложенная группа: кадры 30 и 60 к/с совпадают: ${dg.max}`)
  ok((await clipOf(outer)).animIn === grown.animIn * 2, `отрицательный animIn вдвое больше: ${(await clipOf(outer)).animIn}`)
  await setFps(30)
  const tree1 = await ev(() => window.__editor.getState().clips)
  ok(tree1.every((c, i) => JSON.stringify(c.props) === JSON.stringify(tree0[i].props) && c.animIn === tree0[i].animIn), 'дерево 30→60→30: ключи и animIn те же')
  const db = await against('tree', N.map((n) => [n, n]))
  ok(db.max === 0, `и кадры те же до байта: ${db.max}`)
  await setFps(25)
  const ok25 = await ev(() => {
    const s = window.__editor.getState()
    return s.clips.every((c) => {
      const ups = window.__tree.ancestors(s.clips, c)
      return ups.every((p) => c.start >= p.start - 1e-9)
    })
  })
  ok(ok25, 'на 25 к/с начала содержимого не раньше начала своих групп')
}

// ---------------------------------------------------------------------------------------------
section('Видео со звуком и вырез')
{
  await reset([540, 960])
  await importFile(page, video, 1)
  const v = await ev(() => window.__editor.getState().clips.find((c) => c.kind === 'video').id)
  await ev((v) => window.__editor.getState().updateClip(v, { start: 7 / 30, srcIn: 0.5, duration: 3 }), v)
  await ev((v) => { window.__editor.getState().setSelection([v]); window.__audio.detachAudio(v) }, v)
  await wait(120)
  const pair = () => ev(() => { const s = window.__editor.getState(); return { v: s.clips.find((c) => c.kind === 'video'), a: s.clips.find((c) => c.kind === 'audio') } })
  const b = await pair()
  ok(b.a && b.a.start === b.v.start && b.a.srcIn === b.v.srcIn, 'звук отделён с тем же временем')
  const src = (c, t) => c.srcIn + (t - c.start)
  await setFps(24)
  const n = await pair()
  // 7/30 · 24 = 5,6 → кадр 6, начало 0,25: сдвиг +1/60
  ok(Math.abs(n.v.start - 0.25) < 1e-9, `начало на сетке 24 к/с: ${n.v.start}`)
  ok(Math.abs(n.v.srcIn - (0.5 + (0.25 - 7 / 30))) < 2e-6, `srcIn сдвинут на столько же: ${n.v.srcIn}`)
  // Точность: шум округления (1e-6 секунды) много меньше кадра
  ok(Math.abs(src(n.v, 1) - src(b.v, 1)) < 2e-6, 'момент файла в любой момент ролика тот же')
  ok(Math.abs(n.a.start - n.v.start) < 1e-12 && Math.abs(n.a.srcIn - n.v.srcIn) < 1e-12 && Math.abs(n.a.duration - n.v.duration) < 1e-12, 'картинка и отделённый звук не разъехались')
  await setFps(30)
  const back = await pair()
  ok(Math.abs(src(back.v, 1) - src(b.v, 1)) < 3e-6, `после 24→30 файл идёт так же: ${(src(back.v, 1) - src(b.v, 1)).toExponential(1)}`)

  // Начало файла: сдвиг назад не уводит srcIn в минус
  await ev((v) => window.__editor.getState().updateClip(v, { start: 0.1, srcIn: 0, duration: 2 }), v)
  await setFps(24)
  const z = await clipOf(v)
  ok(Math.abs(z.start - 2 / 24) < 1e-9 && z.srcIn === 0, `srcIn не отрицательный: начало ${z.start.toFixed(4)}, srcIn ${z.srcIn}`)

  // Конец файла: округление границы вверх не выводит клип за файл
  await setFps(30)
  const dur = await ev((v) => { const s = window.__editor.getState(); const c = s.clips.find((x) => x.id === v); return s.assets[c.assetId].duration }, v)
  await ev(({ v, dur }) => window.__editor.getState().updateClip(v, { start: 0, srcIn: 1 / 30, duration: dur - 1 / 30 }), { v, dur })
  await setFps(25)
  const e = await clipOf(v)
  ok(e.srcIn + e.duration <= dur + 1e-6, `клип не длиннее файла: ${(e.srcIn + e.duration).toFixed(4)} из ${dur}`)

  // Кадр видео: тот же момент файла при 30 и 60
  await reset([540, 960])
  await importFile(page, video, 1)
  const vv = await ev(() => window.__editor.getState().clips.find((c) => c.kind === 'video').id)
  await ev((v) => window.__editor.getState().updateClip(v, { start: 10 / 30, srcIn: 1, duration: 3 }), vv)
  await ev(() => window.__playback.syncClips())
  await remember('video', [15, 40, 70])
  await setFps(60)
  const dv = await against('video', [[15, 30], [40, 80], [70, 140]])
  ok(dv.max <= 1, `настоящее видео: кадры 30 и 60 к/с совпадают: ${dv.max}`)

  // Скорость воспроизведения та же: настоящее время, а не номера кадров
  const speed = await ev(async () => {
    const p = window.__playback
    p.seek(0.5)
    p.play()
    // Запуск ждёт готовности видео: меряем уже на ходу
    const moving = performance.now() + 4000
    while (window.__editor.getState().time <= 0.6 && performance.now() < moving) await new Promise((r) => setTimeout(r, 20))
    const a = window.__editor.getState().time
    const t0 = performance.now()
    await new Promise((r) => setTimeout(r, 1000))
    const dt = (performance.now() - t0) / 1000
    const b = window.__editor.getState().time
    p.pause()
    return (b - a) / dt
  })
  // Время читается раз в кадр экрана: погрешность двух отсчётов до 2/60 с на секунду измерения
  ok(Math.abs(speed - 1) < 0.05, `на 60 к/с ролик играет с той же скоростью: ×${speed.toFixed(3)}`)

  // Вырез: маски в кадрах файла, а не проекта
  await reset([540, 960])
  await importFile(page, video, 1)
  await ev(async () => {
    const S = window.__editor
    const pack = (fill, a) => {
      const px = new Uint8Array(a.maskW * a.maskH)
      for (let y = 0; y < a.maskH; y++) for (let x = 0; x < a.maskW; x++) px[y * a.maskW + x] = Math.hypot(x - a.maskW / 2, y - a.maskH / 2) < a.maskH * fill ? 255 : 0
      return new Response(new Blob([px]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()
    }
    const c = S.getState().clips.find((x) => x.kind === 'video')
    const a = S.getState().assets[c.assetId]
    const r = window.__project.clipFrameRange(c, a)
    window.__masks.register('sub', a.maskW, a.maskH)
    const m = await pack(0.3, a)
    for (let f = r[0]; f <= r[1]; f++) window.__masks.set('sub', f, 'coarse', m)
    const subject = { id: 'sub', clipId: c.id, assetId: c.assetId, name: 'sub', color: '#fff', kind: 'tracked', start: r[0], end: r[1], keyframes: [{ frame: r[0], clicks: [] }], anchor: r[0], detail: false }
    S.setState((s) => ({ subjects: [subject], runtime: { ...s.runtime, sub: window.__editor.getState().runtime.sub ?? { phase: 'idle', dirtyFwd: null, dirtyBwd: null, done: 0, total: 0, error: null } } }))
    S.getState().updateClip(c.id, { cutout: { ...window.__project.newCutout(), applied: true } })
    window.__masks.touch()
    S.setState((s) => ({ maskVersion: s.maskVersion + 1 }))
  })
  await remember('cut', [10, 60, 120])
  const sub0 = await ev(() => { const s = window.__editor.getState().subjects[0]; return { s, n: window.__masks.count('sub', 'coarse') } })
  await setFps(60)
  await wait(200)
  const sub1 = await ev(() => { const st = window.__editor.getState(); const s = st.subjects[0]; return { s, n: window.__masks.count('sub', 'coarse'), phase: st.runtime.sub?.phase } })
  ok(JSON.stringify(sub1.s) === JSON.stringify(sub0.s), `объект выреза не изменился: кадры ${sub1.s.start}..${sub1.s.end} файла`)
  ok(sub1.n === sub0.n, `маски на месте: ${sub1.n}`)
  ok(sub1.phase !== 'running' && sub1.phase !== 'tracking', `расчёт не запускался: ${sub1.phase}`)
  const dc = await against('cut', [[10, 20], [60, 120], [120, 240]])
  ok(dc.max <= 1, `вырез на том же месте файла: кадры 30 и 60 к/с совпадают: ${dc.max}`)
  await setFps(25)
  await wait(200)
  const sub2 = await ev(() => { const st = window.__editor.getState(); const s = st.subjects[0]; return { s, n: window.__masks.count('sub', 'coarse') } })
  ok(sub2.n === sub0.n, `на 25 к/с маски те же: ${sub2.n}`)
}

// ---------------------------------------------------------------------------------------------
section('Слои без позиции: корректирующий и свет')
{
  await reset()
  const ids = await ev(() => {
    const S = window.__editor
    const P = S.getState().project
    const adj = window.__project.newAdjustClip(P, 7 / 30, { duration: 2 })
    const light = window.__project.newLightClip(P, 11 / 30, 'ambient', { duration: 2 })
    S.getState().addClip(adj)
    S.getState().setSelection([])
    S.getState().addClip(light)
    S.getState().setSelection([])
    return { adj: adj.id, light: light.id }
  })
  await setKeys(ids.adj, 'opacity', [[0, 0], [30, 1]])
  await setKeys(ids.light, 'intensity', [[0, 0], [30, 1]])
  await ev((ids) => window.__editor.getState().setSelection([ids.adj, ids.light]), ids)
  await wait(320)
  await setFps(60)
  ok(JSON.stringify(framesOf(await clipOf(ids.adj), 'opacity')) === '[0,60]' && JSON.stringify(framesOf(await clipOf(ids.light), 'intensity')) === '[0,60]', 'у корректирующего и света ключи пересчитаны')
  // Две смены быстрее 280 мс склеились бы в один шаг истории
  await wait(320)
  await setFps(25)
  const [a, l] = [await clipOf(ids.adj), await clipOf(ids.light)]
  ok(Math.abs(a.start - 6 / 25) < 1e-9 && Math.abs(l.start - 9 / 25) < 1e-9, `и границы на сетке 25 к/с: ${a.start}, ${l.start}`)
  await undo()
  ok((await proj()).fps === 60, 'отмена на них не падает')
  await ev(() => window.__editor.getState().setSelection([]))
}

// ---------------------------------------------------------------------------------------------
section('След и размытие')
{
  await reset([1600, 800], 30, { trailFrames: 4 })
  await setFps(60)
  ok((await proj()).trailFrames === 8, `30→60: след 4 → ${(await proj()).trailFrames} кадров, в секундах тот же`)
  ok((await proj()).shutterAngle === 360, 'угол не тронут')
  await setFps(120)
  ok((await proj()).trailFrames === 12, `60→120: предел MAX_TRAIL_FRAMES: ${(await proj()).trailFrames}`)
  await reset([1600, 800], 30, { trailFrames: 4 })
  await setFps(24)
  ok((await proj()).trailFrames === 3, `30→24: ${(await proj()).trailFrames}`)
  await reset([1600, 800], 30, { trailFrames: 0 })
  await setFps(60)
  ok((await proj()).trailFrames === 0, 'след 0 остаётся 0')
  await reset([1600, 800], 60, { trailFrames: 1 })
  await setFps(24)
  ok((await proj()).trailFrames === 1, 'включённый след не исчезает при понижении')

  // Смаз по формуле на 60 к/с: прямоугольник 300 px, 12 px за кадр
  const FALL = 2.5
  const END = Math.exp(-FALL)
  const fade = (age) => (Math.exp(-FALL * age) - END) / (1 - END)
  const idealRow = ({ x, center, W, A, T }) => {
    const px = x + 0.5
    const inside = (s) => Math.abs(px - center(s)) <= W / 2
    const M = 1600
    let cover = 0
    for (let i = 0; i < M; i++) if (inside(-A / 2 + (A * (i + 0.5)) / M)) cover++
    cover /= M
    let tail = 0
    for (let i = 0; i < M; i++) {
      const age = (i + 0.5) / M
      if (inside(-A / 2 - age * T)) tail += fade(age) / M
    }
    return 255 * (cover + (1 - Math.exp((-tail * T) / Math.max(A, 1))) * (1 - cover))
  }
  const rowOf = (n, y) =>
    ev(async ({ n, y }) => {
      const { data, W, H } = await window.__frame.framePixels(n)
      const out = new Array(W)
      const base = (H - 1 - y) * W * 4
      for (let x = 0; x < W; x++) out[x] = data[base + x * 4]
      return out
    }, { n, y })
  await reset([1600, 800], 30, { trailFrames: 0 })
  const m = await rect('m', [255, 255, 255], { rect: [0, 200, 300, 400], duration: 4, blur: true })
  await setKeys(m, 'position', [[0, [200, 400, 0]], [30, [560, 400, 0]]])
  await setFps(60)
  const k = (await clipOf(m)).props.position.keys
  ok(k[1].f === 60, `ключ движения на кадре 60: ${k[1].f}`)
  const center = (n) => (s) => 200 + 6 * (n + s)
  // Весь объект со следом: центр 380, края 230 и 530, след 48 px за задним краем
  const worst = (r, f) => {
    let w = 0
    for (let x = 100; x < 700; x++) w = Math.max(w, Math.abs(r[x] - f(x)))
    return w
  }
  const r0 = await rowOf(30, 400)
  const w0 = worst(r0, (x) => idealRow({ x, center: center(30), W: 300, A: 1, T: 0 }))
  ok(w0 <= 1, `выдержка на 60 к/с: смаз длиной 6 px по формуле: ${w0.toFixed(1)}`)
  const edge = r0.findIndex((v) => v > 127)
  ok(Math.abs(edge - (200 + 6 * 30 - 150)) <= 1, `край на своём месте: ${edge}`)
  await ev(() => window.__editor.getState().setProject({ trailFrames: 8 }))
  const r8 = await rowOf(30, 400)
  const w8 = worst(r8, (x) => idealRow({ x, center: center(30), W: 300, A: 1, T: 8 }))
  ok(w8 <= 1, `след 8 кадров на 60 к/с по формуле: ${w8.toFixed(1)}`)
  // Тот же след во времени: 4 кадра по 12 px и 8 кадров по 6 px. Выдержка на 30 к/с длиннее на 6 px, её половина выдвигает след на 3 px назад
  const tailStart = (r) => r.findIndex((v) => v > 0)
  const t60 = tailStart(r8)
  await setFps(30)
  ok((await proj()).trailFrames === 4, 'обратно 4 кадра')
  const r4 = await rowOf(15, 400)
  const t30 = tailStart(r4)
  // Дальний конец гаснет в ноль плавно, первый ненулевой столбец зависит от плотности: допуск 3 px
  ok(Math.abs(t60 - t30 - 3) <= 3, `след той же длины во времени: начинается на ${t60} и ${t30} px`)
}

// ---------------------------------------------------------------------------------------------
section('Отмена, плейхед, отрезок, буфер')
{
  await reset()
  const id = await rect('a', [255, 255, 255], { duration: 3 })
  await setKeys(id, 'opacity', [[0, 0], [30, 1]])
  await ev(() => { window.__playback.seek(0.5); window.__editor.setState({ range: { a: 7 / 30, b: 23 / 30 } }) })
  await openMenu()
  await wait(320)
  await fpsBtn(25).click()
  await wait(60)
  const a = await ev(() => { const s = window.__editor.getState(); return { t: s.time, r: s.range } })
  ok(Math.abs(a.t * 25 - Math.round(a.t * 25)) < 1e-6, `плейхед на сетке 25 к/с: ${a.t}`)
  ok(Math.abs(a.r.a * 25 - Math.round(a.r.a * 25)) < 1e-6 && Math.abs(a.r.b * 25 - Math.round(a.r.b * 25)) < 1e-6, `отрезок на сетке: ${a.r.a}..${a.r.b}`)
  ok(Math.abs(a.r.a - 7 / 30) <= 0.5 / 25 + 1e-9, 'отрезок на том же месте с точностью до полкадра')
  await wait(320)
  await page.keyboard.press('Meta+KeyZ')
  await wait(120)
  const u = await ev((id) => { const s = window.__editor.getState(); return { fps: s.project.fps, auto: s.project.fpsAuto, f: s.clips.find((c) => c.id === id).props.opacity.keys.map((k) => k.f), t: s.time } }, id)
  ok(u.fps === 30 && JSON.stringify(u.f) === '[0,30]', `отмена одним шагом вернула и частоту, и ключи: ${u.fps}, ${u.f}`)
  ok(u.auto === true, 'и «частоту ещё не выбирали»')
  ok(Math.abs(u.t * 30 - Math.round(u.t * 30)) < 1e-6, 'плейхед на прежней сетке')
  ok(await active(fpsBtn(30)), 'окно показывает вернувшуюся частоту')
  await redo()
  ok((await proj()).fps === 25 && JSON.stringify(framesOf(await clipOf(id), 'opacity')) === '[0,25]', '⇧⌘Z вернул 25 к/с')
  await closeMenu()

  // Копия живёт в кадрах той частоты, на которой скопирована
  await reset()
  const c = await rect('c', [255, 255, 255], { duration: 2 })
  await setKeys(c, 'opacity', [[0, 0], [30, 1]])
  await ev((c) => { window.__editor.getState().setSelection([c]); window.__cuts.copyClips([c]) }, c)
  await setFps(60)
  await ev(() => { window.__playback.seek(3); window.__cuts.paste() })
  await wait(60)
  const pasted = await ev(() => { const s = window.__editor.getState(); return s.clips.find((x) => x.id === s.selection[0]) })
  ok(JSON.stringify(framesOf(pasted, 'opacity')) === '[0,60]', `вставка копии клипа после смены частоты: ключи ${framesOf(pasted, 'opacity')}`)
  ok(Math.abs(pasted.duration - 2) < 1e-9, 'та же длина')

  await reset()
  const s = await rect('s', [255, 255, 255], { duration: 2 })
  await setKeys(s, 'opacity', [[0, 0], [30, 1]])
  const kids = (await clipOf(s)).props.opacity.keys.map((k) => k.id)
  await ev((kids) => { window.__editor.setState({ keySelection: new Set(kids) }); window.__keys.copySelectedKeys() }, kids)
  await setFps(60)
  const s2 = await rect('s2', [255, 255, 255], { duration: 2 })
  await ev((s2) => { window.__editor.setState({ keySelection: new Set() }); window.__editor.getState().setSelection([s2]); window.__playback.seek(0); window.__keys.pasteKeys() }, s2)
  await wait(60)
  ok(JSON.stringify(framesOf(await clipOf(s2), 'opacity')) === '[0,60]', `вставка ключей после смены частоты: ${framesOf(await clipOf(s2), 'opacity')}`)
}

// ---------------------------------------------------------------------------------------------
section('Перезагрузка, папка, старый проект')
{
  await reset()
  const id = await rect('a', [255, 255, 255], { duration: 3, start: 1 / 30 })
  await setKeys(id, 'opacity', [[0, 0], [31, 1]])
  await openMenu()
  await fpsBtn(60).click()
  await closeMenu()
  const b = await clipOf(id)
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__keys && !!window.__frame)
  await wait(400)
  const p = await proj()
  ok(p.fps === 60 && p.fpsAuto === false && p.trailFrames === 8, `перезагрузка хранит частоту и выбор: ${p.fps}, auto ${p.fpsAuto}, след ${p.trailFrames}`)
  const a = await clipOf(id)
  ok(JSON.stringify(a.props.opacity) === JSON.stringify(b.props.opacity), `и ключи: ${framesOf(a, 'opacity')}`)
  ok(a.animIn === b.animIn && Math.abs(a.start - b.start) < 1e-9, 'и границы')

  const saved = await ev(async () => {
    const root = await navigator.storage.getDirectory()
    const d = await root.getDirectoryHandle('e2e-p1', { create: true })
    await window.__folder.saveTo(d)
    const { doc } = await window.__folder.readProject(d)
    return { project: doc.project, keys: doc.clips[0].props.opacity.keys.map((k) => k.f) }
  })
  ok(saved.project.fps === 60 && saved.project.fpsAuto === false, 'папка хранит частоту и выбор')
  ok(JSON.stringify(saved.keys) === JSON.stringify(framesOf(a, 'opacity')), `папка хранит ключи: ${saved.keys}`)

  // Старый проект без поля: частота не выбиралась
  const old = await ev(async () => {
    const root = await navigator.storage.getDirectory()
    const d = await root.getDirectoryHandle('e2e-p1')
    const fh = await d.getFileHandle('project.studiox')
    const raw = JSON.parse(await (await fh.getFile()).text())
    delete raw.project.fpsAuto
    const w = await fh.createWritable()
    await w.write(JSON.stringify(raw))
    await w.close()
    const { doc } = await window.__folder.readProject(d)
    await root.removeEntry('e2e-p1', { recursive: true })
    return doc.project
  })
  ok(old.fpsAuto === true && old.fps === 60, `старый проект открывается, поле по умолчанию: auto ${old.fpsAuto}`)
}

// ---------------------------------------------------------------------------------------------
section('Первый импорт')
{
  await reset([1080, 1920], 24)
  ok((await proj()).fpsAuto === true, 'по умолчанию частота автоматическая')
  await importFile(page, video, 1)
  ok((await proj()).fps === 30, `первое видео задало частоту: ${(await proj()).fps}`)

  await reset([1080, 1920], 30)
  await openMenu()
  await fpsBtn(60).click()
  await closeMenu()
  ok((await proj()).fpsAuto === false, 'выбор пользователя снимает автоматику')
  await importFile(page, video, 1)
  ok((await proj()).fps === 60, `импорт видео 30 к/с частоту не меняет: ${(await proj()).fps}`)

  await reset([1080, 1920], 30)
  await openMenu()
  await fpsBtn(30).click()
  await closeMenu()
  ok((await proj()).fpsAuto === false, 'явный выбор той же частоты тоже считается выбором')
}

// ---------------------------------------------------------------------------------------------
section('Экспорт на 60 и 120 к/с')
{
  const probe = (file) =>
    execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames,r_frame_rate,duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim().split(',')
  await reset([640, 360])
  const id = await rect('фон', [30, 60, 120], { duration: 2 })
  const m = await rect('движение', [255, 200, 40], { rect: [50, 100, 120, 120], duration: 2 })
  await setKeys(m, 'position', [[0, [110, 160, 0], { kind: 'bezier', x1: 0.3, y1: 0, x2: 0.7, y2: 1 }], [40, [500, 220, 0]], [60, [300, 120, 0]]])
  await setKeys(m, 'rotation', [[0, [0, 0, 0]], [60, [0, 0, 90]]])
  await setKeys(id, 'opacity', [[0, 0.5], [60, 1]])
  const f30 = await exportTo(page, 'v2-p1-30')
  const i30 = probe(f30)
  ok(i30[0] === '30/1' && Number(i30[2]) === 60, `30 к/с: ${i30.join(' · ')}`)
  await setFps(60)
  const f60 = await exportTo(page, 'v2-p1-60')
  const i60 = probe(f60)
  ok(i60[0] === '60/1' && Number(i60[2]) === 120, `60 к/с: кадров вдвое больше: ${i60.join(' · ')}`)
  ok(Math.abs(Number(i60[1]) - Number(i30[1])) < 0.02, `длительность та же: ${i30[1]} и ${i60[1]}`)
  let worst = Infinity
  for (const n of [0, 37, 74, 110]) {
    const a = path.join(OUT, `v2-p1-60-exp-${n}.png`)
    const b = path.join(OUT, `v2-p1-60-pre-${n}.png`)
    exportFrame(f60, n, a)
    await hookPng(page, n, b)
    worst = Math.min(worst, psnrOf(a, b))
  }
  // H.264 с потерями: сверка по PSNR, как в прошлых этапах
  ok(worst > 38, `кадры экспорта совпадают с превью: PSNR ${worst.toFixed(1)} дБ`)
  await setFps(120)
  const f120 = await exportTo(page, 'v2-p1-120')
  const i120 = probe(f120)
  ok(i120[0] === '120/1' && Number(i120[2]) === 240, `120 к/с: ${i120.join(' · ')}`)
}

// ---------------------------------------------------------------------------------------------
section('Снимки окна')
{
  await reset([1080, 1920])
  await ev(() => window.__editor.setState({ projectName: 'Рилс про осень, финальная версия' }))
  await rect('a', [255, 0, 0])
  await wait(350)
  await openMenu()
  await shot('v2-p1-menu')
  const m = await menu.boundingBox()
  const b = await btn.boundingBox()
  await page.screenshot({ path: path.join(OUT, 'v2-p1-menu-zoom.png'), clip: { x: Math.max(0, b.x - 340), y: 0, width: m.width + 380, height: m.y + m.height + 12 } })
  await formatBtn('Свой').click()
  await wait(80)
  await page.screenshot({ path: path.join(OUT, 'v2-p1-menu-full.png'), clip: { x: Math.max(0, b.x - 340), y: 0, width: m.width + 380, height: m.y + m.height + 120 } })

  await page.locator('[data-canvas-bg]').getByRole('button', { name: 'Прозрачный фон' }).click()
  await fpsBtn(120).click()
  await wait(80)
  await page.screenshot({ path: path.join(OUT, 'v2-p1-menu-transparent.png'), clip: { x: Math.max(0, b.x - 340), y: 0, width: m.width + 380, height: m.y + m.height + 120 } })
  await page.locator('[data-canvas-bg]').getByRole('button', { name: 'Фон #000000' }).click()
  await fpsBtn(30).click()
  await wait(80)

  // Узкое и низкое окно браузера: всё в экране
  await page.setViewportSize({ width: 560, height: 420 })
  await wait(200)
  const small = await menu.boundingBox()
  ok(small.x >= 0 && small.x + small.width <= 560, `по ширине в экране: ${small.x}..${small.x + small.width}`)
  ok(small.y + small.height <= 420, `по высоте в экране: ${small.y}..${small.y + small.height}`)
  const over = await menu.evaluate((el) => el.scrollWidth - el.clientWidth)
  ok(over <= 0, `внутри нет прокрутки вбок: ${over}`)
  await shot('v2-p1-menu-narrow')
  await page.setViewportSize({ width: 1512, height: 1100 })
  await wait(100)
  await closeMenu()

  // Таймлайн на 120 к/с: номера кадров трёхзначные
  await reset([1080, 1920])
  const k = await rect('ключи', [255, 0, 0], { duration: 2 })
  await setKeys(k, 'opacity', [[0, 0], [15, 1], [45, 0.5]])
  await setFps(120)
  await ev((k) => { window.__editor.getState().setSelection([k]); window.__playback.seek(1 + 119 / 120 + 1e-4); window.__keys.revealAnimated() }, k)
  await wait(150)
  await shot('v2-p1-timeline-120', true)
  const tc = await page.locator('input[title^="Перейти к моменту"]').inputValue()
  ok(tc === '0:01:119', `таймкод показывает кадр 119: ${tc}`)
}

ok(errors.length === 0, `нет ошибок в консоли: ${errors.length}`)
await app.close()
finish()
