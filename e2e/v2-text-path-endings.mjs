/// Три завершения проезда: остановка, уход в конец линии, вылет по касательной с затуханием.
import { smoke, ok, section } from './smoke.mjs'

await smoke(async h => {
  const { page } = h, root = page.locator('[data-text-path]')
  const open = async title => {
    const button = root.locator(`[data-disclosure="${title}"] > button`)
    if (await button.getAttribute('aria-expanded') === 'false') await button.click()
  }
  const mode = value => page.locator('[data-text-run-end]').selectOption(value)
  const geometry = (id, frame) => h.ev(({ id, frame }) => {
    const s = window.__editor.getState()
    return window.__textPath.geometry(s.clips.find(c => c.id === id), frame / 30, 30)
  }, { id, frame })
  const ink = name => h.ev(name => {
    const { data, W, H } = window.__snaps[name]
    let left = W, right = -1, count = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = ((H - 1 - y) * W + x) * 4, [r, g, b] = data.slice(i, i + 3)
      if (r > 8 && Math.max(r, g, b) - Math.min(r, g, b) <= 1) { left = Math.min(left, x); right = Math.max(right, x); count++ }
    }
    return { left, right, count }
  }, name)

  section('Один список из трёх вариантов; остановка сохраняет всю фразу')
  await h.reset([1000, 700])
  const path = { closed: false, points: [{ p: [-300, 0], i: [0, 0], o: [220 / 3, 0] }, { p: [-80, 0], i: [-220 / 3, 0], o: [0, 0] }] }
  await h.add('Line', { path, name: 'Маршрут', enter: null }, { strokeWidth: 2, stroke: [0.1, 0.5, 0.8, 1] })
  const text = await h.text('ЛИНИЯ', { fontSize: 42 }, { fontFamily: 'Arial', fontWeight: 700 })
  await h.snap('font', 0); await page.locator('[data-text-path-kind]').selectOption('layer')
  await open('Расположение'); await page.locator('[data-text-path-ends]').selectOption('extend')
  await page.locator('[data-text-path-run]').click()
  ok(JSON.stringify(await page.locator('[data-text-run-end] option').allTextContents()) === JSON.stringify(['Остановиться', 'Скрыться в конце', 'Улететь и скрыться']), 'ровно три понятных завершения в одном списке')
  ok(await page.locator('[data-text-path-ends]').count() === 0, 'ручное поведение за концами не спорит с выбранным завершением')
  await h.snap('stop60', 60); await h.snap('stop100', 100)
  await h.same('stop60', 'stop100', 'после двух секунд текст остаётся на месте')
  const stopped = await geometry(text, 100), bounds = await ink('stop60')
  ok(stopped.points.every(p => p.opacity === 1), 'при остановке видны все буквы целиком')
  const front = Math.max(...stopped.points.map(p => p.distance + Math.max(p.advance / 2, p.margin)))
  ok(Math.abs(front - 219) < 1e-6, `габарит букв останавливается с запасом 1 px перед концом длиной 220 px: ${front}`)
  const expectedRight = await h.ev(({ text, x, advance }) => {
    const c = window.__editor.getState().clips.find(c => c.id === text), ctx = new OffscreenCanvas(1, 1).getContext('2d')
    ctx.font = `${c.fontWeight} 42px "${c.fontFamily}", sans-serif`
    return 500 + x - advance / 2 + ctx.measureText('Я').actualBoundingBoxRight
  }, { text, x: stopped.points.at(-1).x, advance: stopped.points.at(-1).advance })
  // Граница Canvas проходит между пикселями; крайний частично покрытый пиксель зависит от округления растра.
  ok(bounds.count > 500 && bounds.right < 420 && Math.abs(bounds.right + 1 - expectedRight) <= 1, `край краски совпадает с метрикой последней буквы: ${bounds.right + 1} против ${expectedRight.toFixed(3)} px`)
  await h.strip('v2-text-end-stop', [0, 20, 40, 60, 80, 100], { width: 400, cols: 3 })

  section('Буквы уходят в конец линии и скрываются там')
  await mode('exit')
  const leaving = await geometry(text, 45)
  ok(leaving.points.some(p => p.opacity === 0) && leaving.points.some(p => p.opacity > 0), 'сначала исчезают передние буквы, оставшиеся продолжают уходить')
  await h.snap('exit45', 45)
  const exiting = await ink('exit45')
  ok(exiting.count > 0 && exiting.right <= 420, `уходящие буквы видны только до конца линии: правый край ${exiting.right} px`)
  await h.snap('exit60', 60)
  ok((await ink('exit60')).count === 0 && (await geometry(text, 60)).points.every(p => p.opacity === 0), 'по окончании проезда все буквы скрыты')
  await h.strip('v2-text-end-exit', [0, 15, 30, 40, 50, 60], { width: 400, cols: 3 })

  section('Вылет за линию по касательной, затем исчезновение')
  await mode('fly')
  let fadeFrame = null
  for (let f = 40; f < 60; f++) {
    const g = await geometry(text, f)
    if (g.points.every(p => p.distance - p.margin > 220 && p.opacity > 0.2 && p.opacity < 0.8)) { fadeFrame = f; break }
  }
  ok(fadeFrame !== null, 'затухание начинается, когда вся фраза уже пролетела за конец линии')
  if (fadeFrame !== null) {
    const flying = await geometry(text, fadeFrame)
    ok(flying.points.every(p => Math.abs(p.pathY) < 1e-9 && Math.abs(p.angle) < 1e-9), 'за горизонтальным концом буквы продолжают прямой полёт по касательной')
    ok(Math.max(...flying.points.map(p => p.opacity)) - Math.min(...flying.points.map(p => p.opacity)) < 1e-9, 'вылетевшая фраза плавно исчезает целиком')
    await h.snap('fly-fade', fadeFrame)
    const outside = await ink('fly-fade')
    ok(outside.count > 100 && outside.left > 420, `настоящие пиксели текста ещё видны за концом линии: X=${outside.left}…${outside.right}`)
  }
  await h.snap('fly60', 60); await h.snap('fly100', 100)
  ok((await ink('fly60')).count === 0, 'к концу длительности вылетевший текст полностью исчезает')
  await h.same('fly60', 'fly100', 'после вылета текст не появляется снова')
  await h.strip('v2-text-end-fly', [0, 20, 40, 50, 55, 60], { width: 400, cols: 3 })
  await h.ev(() => window.__playback.seek(50 / 30)); await h.shot('v2-text-end-panel')
  await h.stable(55); await h.reloadKeeps(55, 'вылет и его затухание сохраняются после перезагрузки')
  ok((await h.clip(text)).pathRunEnd === 'fly', 'третий вариант сохранён в проекте')

  section('Переключение сохраняет ключи, длительность и ручную плавность')
  await h.select(text); await open('Движение')
  await h.ev(id => {
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), p = c.props.tpShift
    s.updateClip(id, { props: { ...c.props, tpShift: { ...p, keys: p.keys.map((k, i) => i ? k : { ...k, ease: { kind: 'bezier', x1: 0.3, y1: 0, x2: 0.7, y2: 1 } }) } } })
  }, text)
  const before = (await h.clip(text)).props.tpShift.keys
  await h.wait(350); await mode('stop')
  const after = (await h.clip(text)).props.tpShift.keys
  ok(after.every((k, i) => k.id === before[i].id && k.f === before[i].f && JSON.stringify(k.ease) === JSON.stringify(before[i].ease)), 'завершение меняет путь, сохраняя время, id и плавность ключей')
  await h.wait(350); await page.keyboard.press('Meta+KeyZ')
  ok((await h.clip(text)).pathRunEnd === 'fly' && JSON.stringify((await h.clip(text)).props.tpShift.keys) === JSON.stringify(before), 'одна отмена возвращает выбранное завершение и все его ключи')
  await page.locator('[data-text-path-run]').click(); await open('Расположение')
  ok(await page.locator('[data-text-path-ends]').inputValue() === 'extend', 'после снятия проезда возвращается ручное поведение за концами')

  section('Своя замкнутая линия проходит один оборот без повторного появления')
  await h.reset([1000, 700])
  const own = await h.text('КРУГ', { fontSize: 36 }, { fontFamily: 'Arial', fontWeight: 700 })
  await page.locator('[data-text-path-kind]').selectOption('own')
  await h.patch(own, { pathClosed: true })
  await h.set(own, 'tpPath', [-150, 0, 0, -80, 0, 80, 0, 150, -80, 0, 80, 0, 150, 0, 0, 80, 0, -80, 0, -150, 80, 0, -80, 0])
  await page.locator('[data-text-path-run]').click()
  await mode('exit')
  ok((await geometry(own, 60)).points.every(p => p.opacity === 0), 'уход в конец замкнутой линии не начинает новый круг')
  await mode('fly')
  await h.snap('closed-end', 60)
  ok((await geometry(own, 60)).points.every(p => p.opacity === 0) && (await ink('closed-end')).count === 0, 'вылет со своей замкнутой линии тоже заканчивается исчезновением')
})
