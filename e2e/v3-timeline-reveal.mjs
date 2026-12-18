/// Двойной клик на холсте находит клип среди строк и по времени, даже внутри закрытых папок.
import path from 'node:path'
import { ok, OUT, section, smoke } from './smoke.mjs'
import { writeStrip } from './strip.mjs'

await smoke(async h => {
  const { page, ev } = h
  const scroll = page.locator('[data-timeline-scroll]')
  const selected = () => ev(() => window.__editor.getState().selection.join())
  const double = async (x, y) => {
    const p = await h.at(x, y)
    await page.mouse.dblclick(p.x, p.y, { delay: 45 })
  }
  const position = () => scroll.evaluate(el => [el.scrollLeft, el.scrollTop])
  const origin = async () => {
    await scroll.evaluate(el => el.scrollTo(0, 0))
    await h.wait()
  }
  const bounds = () => scroll.evaluate(el => {
    const rect = el.getBoundingClientRect()
    const left = rect.left + window.__editor.getState().labelWidth, right = rect.left + el.clientWidth
    const top = el.querySelector('[data-timeline-ruler]').getBoundingClientRect().bottom
    const bottom = document.querySelector('[data-timeline-thumb]')?.parentElement.parentElement.getBoundingClientRect().top ?? rect.bottom
    const block = el.querySelector('[data-clip][data-selected]').getBoundingClientRect()
    const head = el.querySelector('[data-playhead]').getBoundingClientRect()
    return {
      dx: (block.left + block.right - left - right) / 2,
      dy: (block.top + block.bottom - top - bottom) / 2,
      head: (head.left + head.right - left - right) / 2,
      visible: block.top >= top && block.bottom <= bottom && block.left < right && block.right > left,
    }
  })

  section('Две закрытые папки, часть строки за пределами видимого времени')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await h.reset([1000, 1000])
  await ev(() => {
    const S = window.__editor, p = S.getState().project, F = window.__project
    const group = (id, name, parent = null) => F.newGroupClip(p, 0, { id, name, parent, track: id, duration: 30 }, { position: [0, 0, 0] })
    const rows = Array.from({ length: 24 }, (_, i) => F.newShapeClip(p, i % 4, {
      track: 't' + i, name: 'Штрих ' + (i + 1), duration: 14 + i % 5,
    }, { position: [95 + i * 35, 850, 0], size: [18, 30 + (i % 6) * 13, 0] }))
    const clips = [
      ...rows.slice(0, 8),
      F.newShapeClip(p, 0, { id: 'early', track: 'shapes', parent: 'inner', duration: 4 }),
      F.newShapeClip(p, 12, { id: 'card', name: 'Карточка', track: 'shapes', parent: 'inner', duration: 2 },
        { position: [550, 580, 0], size: [420, 270, 0], fill: [0.2, 0.6, 1, 1] }),
      group('inner', 'Оформление', 'outer'), group('outer', 'Заставка'), group('other', 'Фон'),
      ...rows.slice(8),
      F.newShapeClip(p, 0, { id: 'long', track: 'long', duration: 30, name: 'Акцент' },
        { position: [220, 220, 0], size: [200, 200, 0], fill: [1, 0.6, 0.2, 1] }),
    ]
    S.setState({ clips, zoom: 160, rowView: { outer: { mode: 'list', paths: ['opacity'] } } })
    window.__playback.seek(13)
    window.__history.resetHistory()
  })
  await h.wait(350)
  await origin()
  await h.clickAt(.62, .55)
  ok(await selected() === 'outer' && !(await page.locator('[data-clip="card"]').count()), 'одиночный клик выбирает папку и не раскрывает её')
  ok((await position()).join() === '0,0', 'обычное выделение не двигает таймлайн')
  await h.clickAt(.9, .1)
  const clip = await page.locator('[data-timeline-panel]').boundingBox()
  const frames = []
  const capture = async label => {
    const png = await page.screenshot({ clip, scale: 'css', caret: 'initial' })
    frames.push({ png: png.toString('base64'), label })
  }
  await capture('До двойного клика')
  await scroll.evaluate(el => {
    window.moves = []
    el.addEventListener('scroll', () => window.moves.push([el.scrollLeft, el.scrollTop]))
    el.addEventListener('scrollend', () => { window.arrived = true }, { once: true })
  })
  await double(.62, .55)
  for (let i = 0; i < 6 && !await ev(() => window.arrived); i++) {
    await capture('Прокрутка ' + (i + 1))
    await h.wait(45)
  }
  await page.waitForFunction(() => window.arrived, null, { timeout: 4000 })
  await capture('Выделенный клип')
  await writeStrip(page, path.join(OUT, 'v3-timeline-reveal-strip.png'), frames, { cols: 2, width: 740 })
  await h.shot('v3-timeline-reveal-panel')
  const moves = await ev(() => window.moves)
  for (const [axis, name] of ['горизонтали', 'вертикали'].entries()) {
    const steps = moves.map(v => v[axis])
    ok(new Set(steps).size >= 3 && steps.every((p, i) => !i || p >= steps[i - 1]), 'плавно по ' + name + ' без обратного скачка, позиций ' + new Set(steps).size)
  }
  ok(await selected() === 'card' && await page.locator('[data-clip="card"][data-selected]').count() === 1, 'выбран именно второй клип общей строки')
  ok(await page.locator('[data-layer-name="card"]').isVisible(), 'в колонке названий показана карточка')
  const state = await ev(() => {
    const { rowView, zoom, time, canUndo } = window.__editor.getState()
    return { rowView, zoom, time, canUndo }
  })
  ok(state.rowView.outer.open && state.rowView.outer.paths.join() === 'opacity' && state.rowView.inner.mode === 'all' && !state.rowView.other, 'раскрыт только путь к слою, сохранён показ непрозрачности')
  ok(state.time === 13 && state.zoom === 160 && !state.canUndo, 'время, масштаб и история не изменились')
  const b = await bounds()
  // Прокрутка округляется до пикселя экрана, центр области бывает между пикселями.
  ok(b.visible && Math.abs(b.dx) <= 1 && Math.abs(b.dy) <= 1, 'клип в центре дорожек с учётом линейки, названий и полосы прокрутки ' + JSON.stringify(b))

  section('Повторный поиск, длинный клип и возврат из графика')
  const here = await position()
  await double(.62, .55)
  await h.wait()
  ok((await position()).join() === here.join(), 'уже видимый клип остаётся на месте')
  await origin()
  await double(.55, .58)
  await page.waitForFunction(xy => {
    const el = document.querySelector('[data-timeline-scroll]')
    return el.scrollLeft === xy[0] && el.scrollTop === xy[1]
  }, here, { timeout: 4000 })
  ok(await selected() === 'card', 'двойной клик по опорной точке вновь показывает уже выделенный слой')
  await page.locator('[title^="Редактор кривых"]').click()
  ok(await page.locator('[data-graph]').isVisible(), 'вместо дорожек открыты кривые')
  await scroll.evaluate(el => { el.scrollLeft = 0 })
  await double(.25, .24)
  await h.wait(1000)
  const long = await bounds()
  ok(await selected() === 'long' && !await page.locator('[data-graph]').count() && long.visible, 'вернулись дорожки, видна самая верхняя строка')
  ok(Math.abs(long.head) <= 1 && (await position())[1] === 0, 'у большого клипа по центру текущий кадр, прокрутка вверх до края')

  section('Текст и служебные слои')
  await h.reset([1000, 1000])
  const text = await h.text('Титр', { position: [500, 500, 0], fontSize: 140 })
  await h.select([])
  await h.wait()
  await double(.54, .5)
  await page.waitForFunction(() => document.activeElement instanceof HTMLTextAreaElement, null, { timeout: 2000 })
  ok(await selected() === text && await ev(() => {
    const f = document.activeElement
    return f instanceof HTMLTextAreaElement && f.selectionStart === 0 && f.selectionEnd === 'Титр'.length
  }), 'двойной клик по тексту по-прежнему выделяет текст для ввода')
  await h.reset([1000, 1000])
  await ev(() => {
    const p = window.__editor.getState().project
    const folder = window.__project.newGroupClip(p, 0, { track: 'folder' })
    const child = window.__project.newNullClip(p, 0, { id: 'handle', track: 'null', parent: folder.id }, { position: [0, 0, 0] })
    window.__editor.setState({ clips: [child, folder], zoom: null })
  })
  await page.locator('[data-null="handle"]').dblclick()
  ok(await page.locator('[data-clip="handle"][data-selected]').isVisible(), 'двойной клик по значку Null раскрывает его папку')
}, { viewport: { width: 1360, height: 900 } })
