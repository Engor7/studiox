/// «Переход по глубине» (просьба 2026-12-13): видео или фото появляется и исчезает сквозь сцену по карте глубины — сзади вперёд
/// или спереди назад, видами «Фокус», «Слои», «Точки», «Скан». Сценарий мышью: ⌘E → «Переход по глубине», вид, направление
/// и готовый вид в карточке; раскадровки всех видов на фото глазами. Числами: первый кадр пуст, через «Длительность» кадр
/// до байта как без эффекта; дальнее первым — по камню и небу; севшие пластины до байта как фото, тень темнит севшее;
/// «Фокус» размыт, «Точки» с просветами, «Скан» в цвете света; исчезновение к концу клипа; разрез не перезапускает;
/// повтор кадра, перезагрузка, экспорт = просмотр; видео; команда effect_add.
import path from 'node:path'
import { exportFrame, exportTo, hookPng, psnrOf } from './lib.mjs'
import { FIX, OUT, ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  const { page, ev } = h
  const done = (timeout = 240000) => page.waitForFunction(() => window.__depth?.depthReady() && !window.__depth.useDepth.getState().run, null, { timeout })
  /** Средняя яркость и средняя разница снимков в прямоугольнике кадра (доли, сверху вниз), уровни 0..255 */
  const region = (fn) => (a, b, [x0, y0, x1, y1]) => ev(({ a, b, x0, y0, x1, y1, fn }) => {
    const A = window.__snaps[a], B = b && window.__snaps[b], W = A.W, H = A.H, f = new Function('A', 'B', 'i', fn)
    let s = 0, n = 0
    for (let y = Math.round(y0 * H); y < Math.round(y1 * H); y++) for (let x = Math.round(x0 * W); x < Math.round(x1 * W); x++) {
      s += f(A.data, B?.data, ((H - 1 - y) * W + x) * 4)
      n++
    }
    return s / n
  }, { a, b, x0, y0, x1, y1, fn })
  const mean = (a, r) => region('return (A[i] + A[i + 1] + A[i + 2]) / 3')(a, null, r)
  const patch = (a, b, r) => region('return (Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2])) / 3')(a, b, r)
  /** Доля почти чёрных пикселей: просветы облака точек */
  const gaps = (a, r) => region('return A[i] + A[i + 1] + A[i + 2] < 24 ? 1 : 0')(a, null, r)
  /** Доля пикселей в голубом свете «Скана»: синий заметно выше красного */
  const cyan = (a, r) => region('return A[i + 2] - A[i] > 70 && A[i + 1] - A[i] > 50 ? 1 : 0')(a, null, r)
  /** Резкость: средний модуль разности соседей по горизонтали и средняя яркость, уровни 0..255 */
  const sharp = (a, r) => ev(({ a, r: [x0, y0, x1, y1] }) => {
    const A = window.__snaps[a], W = A.W, H = A.H
    let s = 0, l = 0, n = 0
    for (let y = Math.round(y0 * H); y < Math.round(y1 * H); y++) for (let x = Math.round(x0 * W); x < Math.round(x1 * W) - 1; x++) {
      const i = ((H - 1 - y) * W + x) * 4
      for (let c = 0; c < 3; c++) { s += Math.abs(A.data[i + c] - A.data[i + 4 + c]); l += A.data[i + c] }
      n += 3
    }
    return [s / n, l / n]
  }, { a, r })
  // Камень на переднем плане, небо, горы и полоса неба над ними
  const ROCK = [0.53, 0.78, 0.63, 0.94], SKY = [0.05, 0.05, 0.3, 0.2], HILLS = [0.15, 0.43, 0.6, 0.51], ABOVE = [0.1, 0.36, 0.55, 0.42], NEAR = [0, 0.6, 1, 0.95]
  const FULL = [0, 0, 1, 1]

  section('Фото: ⌘E → «Переход по глубине»')
  await h.reset([1920, 1012], 30)
  const photo = await h.photo()
  await h.snap('photo')
  await h.select(photo)
  await page.keyboard.press('Meta+KeyE')
  await page.locator('[data-fx-picker]').waitFor()
  await page.keyboard.type('по глубине')
  const names = await page.locator('[data-fx-pick]').evaluateAll((els) => els.map((e) => e.dataset.fxPick))
  ok(names.includes('Переход по глубине'), `поиск «по глубине» находит переход: ${names.join(', ')}`)
  await page.locator('[data-fx-pick="Переход по глубине"]').click()
  const fx = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).effects.find((e) => e.type === 'depthPass')?.id, photo)
  ok(!!fx, 'эффект на фото')
  await page.locator(`[data-effect="${fx}"]`).waitFor()
  await done()
  await h.wait(300)
  const key = (k) => `fx:depthPass:${fx}.${k}`
  const row = (k) => page.locator(`[data-effects-panel] [data-prop="${key(k)}"]`)
  const param = (k) => ev(({ id, path }) => window.__editor.getState().clips.find((c) => c.id === id).props[path]?.v, { id: photo, path: key(k) })
  ok(await row('duration').count() === 1 && await row('p').count() === 0 && await row('blur').count() === 1 && await row('count').count() === 0,
    'карточка: длительность, у «Фокуса» — размытие, без чужих настроек')
  await ev(() => window.__playback.seek(0.4))
  await h.shot('v3-depth-pass-panel')

  section('Появление сзади вперёд: пусто → дальнее → ближнее → до байта как фото')
  await h.snap('f0', 0)
  ok(await mean('f0', FULL) === 0, `кадр 0 пуст: ${(await mean('f0', FULL)).toFixed(3)}`)
  await h.snap('f15', 15)
  const sky15 = await patch('photo', 'f15', SKY), rock15 = await mean('f15', ROCK)
  // Треть хода: небо (дальнее) почти пришло — остаток размытия и вспышки; камень (ближнее) ещё не начался — ровно пусто
  ok(sky15 < 6 && rock15 === 0, `кадр 15: небо уже как на фото (разница ${sky15.toFixed(2)}), камня ещё нет (${rock15.toFixed(2)})`)
  await h.snap('f44', 44)
  await h.snap('f45', 45)
  ok((await h.diff('photo', 'f44')).count > 0, 'кадр 44 — ход ещё идёт')
  await h.same('photo', 'f45', 'через 1,5 с (кадр 45) — кадр как без эффекта до байта')
  await h.strip('v3-depth-pass-focus', [0, 6, 12, 18, 24, 30, 36, 42, 45])

  section('Спереди назад — из карточки')
  await row('from').locator('select').selectOption('1')
  ok(await param('from') === 1, 'направление записано')
  await h.snap('r15', 15)
  const skyR = await mean('r15', SKY), rockR = await mean('r15', ROCK), rockPhoto = await mean('photo', ROCK)
  // Камень (глубина 0,08–0,37) на трети хода ещё в пути, но уже виден; небо (глубина 1) не начиналось — ровно пусто
  ok(skyR === 0 && rockR > rockPhoto * 0.5, `кадр 15: камень уже проявляется (${rockR.toFixed(1)} из ${rockPhoto.toFixed(1)}), неба ещё нет (${skyR.toFixed(2)})`)
  await row('from').locator('select').selectOption('0')

  section('«Фокус» размывает приходящее')
  // Башня моста на кадре 12 уже видна (яркость не ниже фото), но её тросы и фермы ещё в размытии
  const TOWER = [0.72, 0.14, 0.77, 0.5]
  await h.snap('f12', 12)
  const [edgePhoto, litPhoto] = await sharp('photo', TOWER), [edge12, lit12] = await sharp('f12', TOWER)
  ok(lit12 > litPhoto * 0.8 && edge12 < edgePhoto * 0.4, `кадр 12: башня видна (яркость ${lit12.toFixed(0)} из ${litPhoto.toFixed(0)}), но мягкая (перепад ${edge12.toFixed(2)} против ${edgePhoto.toFixed(2)})`)

  section('«Слои»: пластины, севшее до байта, тень')
  await row('style').locator('select').selectOption('1')
  ok(await row('count').count() === 1 && await row('shadow').count() === 1 && await row('blur').count() === 0, 'у «Слоёв» — пластины, тень, вылет')
  await h.snap('s24', 24)
  const settled = await patch('photo', 's24', SKY)
  ok(settled === 0, `кадр 24: севшее небо до байта как фото (${settled})`)
  await h.snap('s18', 18)
  await h.fxSet(photo, 'depthPass', fx, { shadow: 0 })
  await h.snap('s18flat', 18)
  await h.fxSet(photo, 'depthPass', fx, { shadow: 0.6 })
  const shaded = await mean('s18', ABOVE), flat = await mean('s18flat', ABOVE)
  ok(shaded < flat - 2, `кадр 18: тень прилетающих гор темнит небо над ними (${shaded.toFixed(1)} < ${flat.toFixed(1)})`)
  await h.strip('v3-depth-pass-slices', [0, 6, 12, 18, 24, 30, 36, 42, 45])

  section('«Точки»: облако с просветами')
  await row('style').locator('select').selectOption('2')
  await h.snap('p12', 12)
  const holes = await gaps('p12', HILLS), photoHoles = await gaps('photo', HILLS)
  ok(holes > 0.05 && holes < 0.9 && photoHoles === 0, `кадр 12: горы — облако точек, просветов ${(holes * 100).toFixed(0)}%`)
  await h.strip('v3-depth-pass-points', [0, 6, 12, 18, 24, 30, 36, 42, 45])

  section('«Скан» из списка «Пресет»: голубые линии глубины')
  await page.locator(`[data-fx-preset="${fx}"]`).selectOption({ label: 'Скан' })
  ok(await param('style') === 3 && Math.abs((await param('color'))[2] - 1) < 1e-6, 'пресет «Скан» поставил вид и цвет')
  await h.snap('c24', 24)
  const lit = await cyan('c24', NEAR), photoLit = await cyan('photo', NEAR)
  ok(lit > 0.02 && photoLit < 0.002, `кадр 24: ближний план в линиях цвета света (${(lit * 100).toFixed(1)}% против ${(photoLit * 100).toFixed(2)}% у фото)`)
  await h.strip('v3-depth-pass-scan', [0, 6, 12, 18, 24, 30, 36, 42, 45])
  await h.png('v3-depth-pass-scan-24', 24)
  await h.same('photo', 'f45', 'и у «Скана» через 1,5 с — фото до байта')

  section('Исчезновение — к концу клипа')
  await row('dir').locator('select').selectOption('1')
  await h.snap('o74', 74)
  await h.snap('o119', 119)
  await h.same('photo', 'o74', 'до последних 1,5 с — фото до байта')
  ok(await mean('o119', FULL) === 0, 'последний кадр пуст')
  await h.strip('v3-depth-pass-out', [74, 80, 86, 92, 98, 104, 110, 116, 119])
  await row('dir').locator('select').selectOption('0')

  section('Разрез не перезапускает появление')
  await h.snap('cutBefore', 30)
  await ev((id) => window.__cuts.splitClip(id, 0.5), photo)
  await h.snap('cutAfter', 30)
  await h.same('cutBefore', 'cutAfter', 'кадр 30 после разреза на 0,5 с тот же')
  await ev(() => { window.__history.checkpoint(); window.__history.undo() })

  section('Повтор, перезагрузка, экспорт')
  await h.stable(20)
  await h.reloadKeeps(20)
  await done()
  const file = await exportTo(page, 'v3-depth-pass')
  const a = path.join(OUT, 'v3-depth-pass-exp.png'), b = path.join(OUT, 'v3-depth-pass-view.png')
  exportFrame(file, 20, a)
  await hookPng(page, 20, b)
  const psnr = psnrOf(a, b)
  ok(psnr > 34, `кадр 20 экспорта как в просмотре: PSNR ${psnr.toFixed(1)} дБ`)

  section('Видео и команда effect_add')
  await h.reset([960, 540], 30)
  const video = await h.media(path.join(FIX, 'a4b-flower.mp4'))
  const added = await ev((id) => window.__commands.runCommand('effect_add', { clipId: id, type: 'depthPass', values: { style: 1, duration: 2, count: 8 } }), video)
  const vfx = added.effectId
  ok(!!vfx && await ev(({ id, fx }) => window.__editor.getState().clips.find((c) => c.id === id).props[`fx:depthPass:${fx}.count`]?.v, { id: video, fx: vfx }) === 8, 'effect_add: «Слои», 8 пластин, 2 с')
  await done()
  await h.wait(300)
  await h.snap('v0', 0)
  ok(await mean('v0', FULL) === 0, 'видео: кадр 0 пуст')
  await h.strip('v3-depth-pass-video', [0, 10, 20, 30, 40, 50, 60])
  const shape = await h.shape()
  const fail = await ev((id) => window.__commands.runCommand('effect_add', { clipId: id, type: 'depthPass' }).then(() => '', (e) => String(e.message ?? e)), shape)
  ok(fail.includes('только у видео и фото'), `у фигуры объясняет: ${fail}`)
})
