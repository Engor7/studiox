/// Технический просмотр поверх настоящего холста. Для раскадровки берём окно Chrome,
/// отдельно сравниваем чистые кадры проекта, на которых разметки быть не должно.
import { ok, OUT, section, smoke } from './smoke.mjs'
import { writeStrip } from './strip.mjs'

await smoke(async h => {
  const { page, ev } = h
  const toggle = page.locator('[data-technical-view-button]')
  const overlay = page.locator('[data-technical-view]')
  const seek = async f => {
    await ev(f => window.__playback.seek(f / 30 + 1e-5), f)
    await h.wait(130)
  }
  const enabled = async () => await toggle.getAttribute('aria-pressed') === 'true'
  const shot = () => page.locator('[data-stage-input]').screenshot({ caret: 'initial' })
  const stage = name => page.locator('[data-stage-input]').screenshot({ path: OUT + '/v3-technical-view-' + name + '.png', caret: 'initial' })
  // Частый getImageData на рабочем canvas переключает в Chrome сглаживание с GPU на CPU.
  // Читаем копию, чтобы сама проверка не меняла результат следующего кадра.
  const capture = () => overlay.evaluate(canvas => {
    const cv = new OffscreenCanvas(canvas.width, canvas.height)
    const g = cv.getContext('2d', { willReadFrequently: true })
    g.drawImage(canvas, 0, 0)
    window.readout = g
  })
  const pixels = async points => {
    await capture()
    return ev(points => {
      const { width } = window.__editor.getState().project
      const g = window.readout, scale = g.canvas.width / width
      return points.map(([x, y, radius = 3]) => {
        const r = Math.round(radius * scale)
        const data = g.getImageData(Math.round(x * scale) - r, Math.round(y * scale) - r, 2 * r + 1, 2 * r + 1).data
        let peak = 0
        for (let i = 3; i < data.length; i += 4) peak = Math.max(peak, data[i])
        return peak
      })
    }, points)
  }
  section('Разные слои, ключи, появление из точки по дуге, вращение на месте')
  await h.reset([1200, 720])
  ok(!await enabled() && !await overlay.count(), 'режим выключен, второго canvas нет')
  await toggle.click()
  ok(await enabled() && !await overlay.count(), 'на пустом холсте буфер не создаётся')
  await toggle.click()
  const photo = await h.photo()
  await h.set(photo, 'opacity', .4)
  const title = await h.text('ORBIT', { position: [455, 150, 0], fontSize: 84 }, { fontWeight: 800 })
  await ev(id => window.__commands.runCommand('clip_animate', { id, edge: 'enter', preset: 'fade', duration: 1,
    origin: { x: 170, y: 390 }, bend: .25, ease: 'linear' }), title)
  const orb = await h.add('Shape', { geom: { kind: 'ellipse' }, name: 'Спутник' }, { size: [116, 116, 0], fill: [.87, .92, 1, 1] })
  await h.keys(orb, 'position', [[0, [220, 520, 0]], [60, [940, 520, 0]]])
  const card = await h.shape([.18, .4, .94, 1], [260, 140], { radius: 24, position: [900, 220, 0] })
  await h.keys(card, 'rotation', [[0, [0, 0, 0]], [30, [0, 0, 90]]])
  await h.add('Shape', { name: 'Метка', start: 1, duration: .5 }, { size: [80, 60, 0], position: [920, 600, 0] })
  await h.add('Shape', { hidden: true }, { size: [80, 80, 0], position: [600, 340, 0] })
  await h.select([])
  await seek(15)
  await h.snap('clean', 15)
  await h.wait(250)
  await ev(() => window.__history.resetHistory())
  const before = await shot()
  await toggle.click()
  await page.mouse.move(2, 2)
  await h.wait(200)
  ok(await enabled() && await overlay.isVisible(), 'один клик показывает разметку без выделения')
  ok(await ev(() => !window.__editor.getState().canUndo && !window.__editor.getState().selection.length), 'выделение и история не изменились')
  const [pivot, circle, corner, from, to, mid, start, end, hidden, early] = await pixels([
    [400, 520], [400, 462], [342, 462], [220, 520], [688, 520],
    // В середине дуги к середине хорды прибавляется 1/4 её нормали.
    [312.5 - 240 / 4, 270 - 285 / 4], [170, 390], [455, 150], [560, 300], [880, 570],
  ])
  ok(pivot === 255 && circle > 220 && corner === 255, 'опора на ключевой прямой, обводка по окружности и точный угол рамки')
  ok(from > 150 && to > 180, 'видны начало следа и конец пунктира через 24 кадра')
  ok(mid > 150 && start > 100 && end > 150, 'текст идёт по заданной дуге с отметками старта и цели')
  ok(hidden === 0 && early === 0, 'скрытый слой и будущий клип не обведены')
  const [gap, label] = await pixels([[366, 462, 4], [400, 430]])
  ok(gap === 0, 'между уголком и окружностью нет второй пунктирной рамки')
  ok(label >= 230, 'над движущимся кругом видна плашка координат')
  const s = Math.SQRT1_2
  const rotation = await pixels([[900 - 60 * s, 220 - 200 * s], [770, 150], [970, 90]])
  ok(rotation[0] === 255 && rotation.slice(1).every(a => a > 130), 'угол на 45° и дуга от 0° до 90°')
  const colors = await ev(() => {
    const g = window.readout, k = g.canvas.width / 1200
    return [[342, 462], [900 - 60 * Math.SQRT1_2, 220 - 200 * Math.SQRT1_2]].map(([x, y]) => {
      const d = g.getImageData(Math.round(x * k) - 4, Math.round(y * k) - 4, 9, 9).data
      const set = new Set()
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] === 255) set.add('#' + Array.from(d.slice(i, i + 3), v => v.toString(16).padStart(2, '0')).join(''))
      return [...set]
    })
  })
  const a = (await h.clip(orb)).color, b = (await h.clip(card)).color
  ok(a !== b && colors[0].includes(a) && colors[1].includes(b), 'цвет каждого уголка совпадает с цветом своего слоя')
  const bytes = () => ev(() => {
    const g = window.readout
    const data = g.getImageData(0, 0, g.canvas.width, g.canvas.height).data
    if (!window.at15) { window.at15 = data; return }
    return data.length === window.at15.length && data.every((v, i) => v === window.at15[i])
  })
  await bytes()
  await h.shot('v3-technical-view-panel')
  await stage('motion')
  await h.snap('marked', 15)
  await h.same('clean', 'marked', 'чистый кадр при включённом режиме')
  const tiles = []
  for (const f of [0, 5, 10, 15, 20, 25, 30, 45]) {
    await seek(f)
    const [center, late] = await pixels([[220 + 12 * f, 520], [880, 570]])
    ok(center === 255 && (f === 30 ? late === 255 : late === 0), 'опора и видимость по времени на кадре ' + f)
    tiles.push({ png: (await shot()).toString('base64'), label: 'Кадр ' + f })
  }
  await writeStrip(page, OUT + '/v3-technical-view-strip.png', tiles, { cols: 2, width: 540 })
  await seek(15)
  await capture()
  ok(await bytes(), 'после перемотки разметка повторяется до байта')
  await toggle.click()
  await page.mouse.move(2, 2)
  await h.wait(180)
  ok(!await overlay.count() && (await shot()).equals(before), 'выключение возвращает исходный вид окна до байта')
  await toggle.click()
  await h.clickAt(400 / 1200, 520 / 720)
  ok(await ev(id => window.__editor.getState().selection.join() === id, orb), 'разметка пропускает выбор слоя мышью')
  await page.locator('[data-play]').click()
  await page.waitForFunction(() => window.__editor.getState().time > .85)
  ok(await overlay.isVisible() && !await page.locator('[data-stage-editing-overlays]').isVisible(), 'при проигрывании видна разметка без наложения ручек выделения')
  await page.locator('[data-play]').click()
  await h.wait(150)
  ok(await page.locator('[data-selection-frame]').isVisible(), 'на паузе доступны ручки выделения')
  const editPath = page.locator(`[data-path="${orb}"] path`)
  ok(await editPath.count() === 2 && await page.locator('[data-path-key]').count() === 2, 'у выбранного слоя остались путь и два ключа без дублирующих рядов точек')
  await toggle.click()
  ok(await editPath.count() === 4, 'в обычном просмотре снова видны все покадровые точки пути')
  await toggle.click()
  await h.strip('v3-technical-view-clean', [0, 15, 30, 45])

  section('Родители, удержание, текст по словам и масштаб холста')
  await h.reset([1200, 720])
  await ev(() => {
    const s = window.__editor, p = s.getState().project, f = window.__project
    const shape = (id, x, y, parent = null) => f.newShapeClip(p, 0, { id, track: id, parent },
      { position: [x, y, 0], size: [80, 60, 0], radius: 0 })
    s.setState({ clips: [shape('child', 500, 360, 'folder'), f.newGroupClip(p, 0, { id: 'folder', track: 'group' },
      { position: [0, 0, 0] }), shape('jump', 320, 570)] })
  })
  await h.keys('folder', 'position', [[0, [0, 0, 0]], [30, [200, 0, 0]]])
  await h.keys('jump', 'position', [[0, [320, 570, 0]], [20, [880, 570, 0]]])
  const props = (await h.clip('jump')).props
  props.position.keys[0].ease = { kind: 'hold' }
  await h.patch('jump', { props })
  const word = await h.text('ПУСК', { position: [300, 180, 0], fontSize: 64 })
  await ev(id => window.__commands.runCommand('clip_animate', { id, edge: 'enter', preset: 'text-rise', duration: 1,
    ease: 'linear', from: { y: .25 } }), word)
  await h.select([])
  await seek(15)
  const [child, fromGroup, toGroup, jump, unit] = await pixels([[600, 360], [500, 360], [700, 360], [600, 570, 30], [300, 270]])
  ok(child === 255 && fromGroup > 150 && toGroup > 180, 'слой повторяет перемещение родителя на 200 пикселей')
  ok(jump === 0, 'удержание не рисует выдуманную линию между крайними позициями')
  ok(unit > 180, 'на половине появления слово проходит половину сдвига 180 пикселей')
  await page.locator('[data-stage-input]').screenshot({ path: OUT + '/v3-technical-view-group.png', scale: 'css' })
  await ev(() => window.__editor.setState({ stageView: { scale: 4, ox: -100, oy: 25 } }))
  await h.wait(200)
  ok(await overlay.evaluate(el => {
    const r = document.querySelector('[data-stage-window]').getBoundingClientRect()
    return el.width <= Math.ceil(r.width * devicePixelRatio) && el.height <= Math.ceil(r.height * devicePixelRatio)
  }), 'буфер разметки при увеличении ограничен размером окна')
  ok(await overlay.evaluate(el => {
    const x = el.width / 2 - 100 * devicePixelRatio, y = el.height / 2 + 25 * devicePixelRatio
    const data = el.getContext('2d').getImageData(x - 1, y - 1, 2, 2).data
    return data[3] === 255 && data[15] === 255
  }), 'при увеличении и сдвиге прицел остался на опоре')
  await h.shot('v3-technical-view-zoom')
  await toggle.click()

  section('Вертикальный кадр, пересекающиеся пути и фокус по выделению')
  await h.reset([720, 1280])
  const coast = await h.photo()
  await h.set(coast, 'scale', [3.2, 3.2, 1])
  await h.set(coast, 'position', [-30, 640, 0])
  await h.set(coast, 'opacity', .75)
  await h.text('NORTH', { position: [360, 208, 0], fontSize: 122 }, { fontWeight: 800 })
  await h.text('37° 49′   /   122° 28′', { position: [360, 309, 0], fontSize: 30 })
  const ids = []
  for (let i = 0; i < 9; i++) {
    const row = Math.floor(i / 3), col = i % 3
    const x = 150 + 210 * col, y = 520 + 238 * row
    const dx = i % 2 ? 270 : -270, dy = (col - 1) * 150
    const id = await h.add('Shape', { geom: { kind: 'ellipse' } }, {
      size: i === 4 ? [180, 180, 0] : [124, 124, 0], fill: i === 4 ? [1, .45, .2, 1] : [.88, .94, 1, .85],
    })
    await h.keys(id, 'position', [[0, [x - dx, y - dy, 0]], [60, [x + dx, y + dy, 0]]])
    ids.push(id)
  }
  await h.select([])
  await seek(30)
  await toggle.click()
  await page.mouse.move(2, 2)
  await h.wait(150)
  await stage('dense')
  // Вершина круга, его опора, угол описанного квадрата и верх подписи. Под ним при
  // y = 520 + 210 × 150 / 270 пересекаются два следа, включая тёмную кромку.
  const probes = [[360, 458], [360, 520], [298, 458], [360, 620]]
  const dense = await pixels(probes)
  ok(dense[0] > 170 && dense[1] > 200 && dense[2] === 0 && dense[3] === 0, 'в плотной сцене есть цветные силуэты и опоры без лишних рамок и плашек ' + dense)
  ok((await pixels([[360, 520 + 210 * 150 / 270]]))[0] > 120, 'на пересечении видны следы движения')
  await h.clickAt(.5, 758 / 1280)
  await page.mouse.move(2, 2)
  await h.wait(150)
  ok(await ev(id => window.__editor.getState().selection.join() === id, ids[4]), 'выбрана центральная фигура на пересечении путей')
  await stage('focus')
  const focused = await pixels([...probes, [360, 668]])
  ok(focused[0] > 0 && focused[0] < dense[0] / 2 && focused[4] > 230, 'соседний контур приглушён больше чем вдвое, выбранный яркий')
  ok(focused[3] > 230, 'даже в плотном кадре у выделенной фигуры есть координаты')
  await page.locator('[data-play]').click()
  await page.waitForFunction(() => window.__editor.getState().time > 1.12)
  await stage('playing')
  await page.locator('[data-play]').click()
  await seek(30)
  await h.shape([1, 1, 1, 1], [34, 34], { position: [435, 630, 0] })
  await h.select(ids[4])
  await h.wait(120)
  const [clear, crossing] = await pixels([probes[3], [360, 520 + 210 * 150 / 270]])
  ok(clear === 0 && crossing > 0, `координаты уступают место объекту у края подписи, траектории остаются (${clear}, ${crossing})`)
  await toggle.click()

  section('Узкий таймлайн с трёхзначным номером кадра и двузначными минутами')
  await h.reset([960, 540], 120)
  await h.add('Shape', { duration: 601 })
  await page.locator('[data-timeline-panel]').evaluate(panel => { panel.style.width = '500px' })
  await h.wait(200)
  await toggle.click()
  ok(await enabled() && await ev(() => {
    const rect = sel => [...document.querySelectorAll(sel)].at(-1).getBoundingClientRect()
    const left = rect('[data-timeline-edit-tools] button'), time = rect('[data-timeline-transport]')
    const tools = rect('[data-timeline-tools]'), zoom = rect('[aria-label="Масштаб таймлайна"]')
    return left.right < time.left && time.right < tools.left && tools.right < zoom.left && zoom.width > 0 &&
      zoom.right <= rect('[data-timeline-panel]').right
  }), 'при ширине 500 px все кнопки доступны и не перекрывают таймкод и масштаб')
  await page.locator('[data-timeline-transport]').locator('..').screenshot({ path: OUT + '/v3-technical-view-narrow.png', scale: 'css' })
})
