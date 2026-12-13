/// Эффекты по глубине (просьба 2026-12-13): к «Переходу по глубине» прикрепляется любой эффект слоя и действует в своей зоне глубины
/// «от — до» с мягким краем, всегда или с фронтом перехода (до прохода, полосой на фронте, после). Сценарий мышью: «Что делает» —
/// «Проходит», «+ Эффект» в карточке → окно ⌘E → «Обесцветить», планы кадра, полоса зоны (тянуть край, отмена одним шагом),
/// пипетка по камню на холсте. Числами по фото: вне зоны и вне хода — фото до байта, внутри после прохода — как у обычного эффекта
/// до байта; дальний план — небо серое, камень цветной; полоса на фронте — сначала в дали, потом у камней; переход выключен —
/// эффект как обычный, удалён — связь снята; разрез не сдвигает ход; повтор, перезагрузка, экспорт; команды effect_add front
/// и effect_front; раскадровки волны термокарты и связки с «Фокусом» глазами.
import path from 'node:path'
import { exportFrame, exportTo, hookPng, psnrOf } from './lib.mjs'
import { OUT, ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  const { page, ev } = h
  const done = (timeout = 240000) => page.waitForFunction(() => window.__depth?.depthReady() && !window.__depth.useDepth.getState().run, null, { timeout })
  /** Средняя разница снимков в прямоугольнике кадра (доли, сверху вниз), уровни 0..255 */
  const patch = (a, b, [x0, y0, x1, y1]) => ev(({ a, b, x0, y0, x1, y1 }) => {
    const A = window.__snaps[a], B = window.__snaps[b], W = A.W, H = A.H
    let s = 0, n = 0
    for (let y = Math.round(y0 * H); y < Math.round(y1 * H); y++) for (let x = Math.round(x0 * W); x < Math.round(x1 * W); x++) {
      const i = ((H - 1 - y) * W + x) * 4
      s += (Math.abs(A.data[i] - B.data[i]) + Math.abs(A.data[i + 1] - B.data[i + 1]) + Math.abs(A.data[i + 2] - B.data[i + 2])) / 3
      n++
    }
    return s / n
  }, { a, b, x0, y0, x1, y1 })
  const SKY = [0.05, 0.05, 0.3, 0.2], ROCK = [0.53, 0.78, 0.63, 0.94]
  const clip = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
  const effectsOf = async (id) => (await clip(id)).effects
  const front = async (id, fx) => (await effectsOf(id)).find((e) => e.id === fx)?.front ?? null
  const run = (name, args) => ev(({ name, args }) => window.__commands.runCommand(name, args).then((r) => r, (e) => ({ error: String(e.message ?? e) })), { name, args })

  section('Переход «Проходит»: свой вид и пресеты прячутся')
  await h.reset([1920, 1012], 30)
  const photo = await h.photo()
  await h.snap('photo')
  await h.select(photo)
  const pass = await h.fx(photo, 'depthPass')
  await done()
  const card = page.locator(`[data-effect="${pass}"]`)
  const row = (k) => card.locator(`[data-prop="fx:depthPass:${pass}.${k}"]`)
  await row('dir').locator('select').selectOption('2')
  await h.wait(200)
  ok(await row('style').count() === 0 && await row('blur').count() === 0 && await row('color').count() === 0 && await row('start').count() === 1 && await card.locator(`[data-fx-preset="${pass}"]`).count() === 0,
    '«Проходит»: без вида, света и пресетов, есть «Начало»')
  await h.snap('still', 20)
  await h.same('photo', 'still', 'сам слой «Проходит» не меняет')
  ok(await card.locator('[data-front-list]').count() === 1 && /Любой эффект/.test(await card.locator('[data-front-list]').textContent()), 'в карточке — «Эффекты по глубине» с подсказкой')

  section('«+ Эффект» → окно ⌘E → «Обесцветить» по глубине')
  await card.locator(`[data-front-add="${pass}"]`).click()
  await page.locator('[data-fx-picker]').waitFor()
  const placeholder = await page.locator('[data-fx-picker-search]').getAttribute('placeholder')
  const groups = await page.locator('[data-fx-group]').evaluateAll((els) => els.map((e) => e.dataset.fxGroup))
  ok(placeholder === 'Эффект по глубине' && !groups.includes('Маски') && !groups.includes('Недавние'), `окно для перехода: «${placeholder}», разделы ${groups.slice(0, 4).join(', ')}…`)
  await page.keyboard.type('обесц')
  await page.locator('[data-fx-pick="Обесцветить"]').click()
  await h.wait(200)
  const list = await effectsOf(photo)
  const gray = list.find((e) => e.type === 'desaturate')?.id
  const f0 = await front(photo, gray)
  ok(!!gray && f0?.pass === pass && f0.when === 'always' && f0.near === 0 && f0.far === 1 && list.findIndex((e) => e.id === gray) === list.findIndex((e) => e.id === pass) + 1,
    `эффект встал сразу за переходом, всегда, вся сцена: ${JSON.stringify(f0)}`)
  const rider = card.locator(`[data-front-rider="${gray}"]`)
  ok(await rider.count() === 1 && await page.locator(`[data-effect-front="${gray}"]`).count() === 1, 'в карточке перехода — строка эффекта, у его карточки — «по глубине»')
  await h.snap('all', 20)
  await ev(({ c, e }) => window.__effects.setEffectFront(c, e, null), { c: photo, e: gray })
  await h.snap('plain', 20)
  await h.undo()
  await h.same('plain', 'all', '«Всегда» во всю сцену — кадр как у обычного эффекта')
  ok((await h.diff('photo', 'plain')).count > 0, 'и он виден: кадр серый')

  section('Планы: дальний — небо серое, камень цветной')
  await rider.locator('[data-front-zones] button[data-value="far"]').click()
  await h.wait(150)
  const fFar = await front(photo, gray)
  ok(fFar.near === 0.65 && fFar.far === 1, `«Дальний» — 65–100%: ${fFar.near}–${fFar.far}`)
  await h.snap('far', 20)
  ok(await patch('photo', 'far', ROCK) === 0 && await patch('plain', 'far', SKY) === 0, `камень как на фото, небо как у обычного эффекта — до байта`)
  await h.png('v3-depth-front-far', 20)
  await rider.locator('[data-front-zones] button[data-value="near"]').click()
  await h.snap('near', 20)
  ok(await patch('photo', 'near', SKY) === 0 && await patch('photo', 'near', ROCK) > 3, `«Ближний»: небо нетронуто, камень серый (${(await patch('photo', 'near', ROCK)).toFixed(1)})`)
  await rider.locator('[data-front-zones] button[data-value="far"]').click()

  section('Полоса зоны: тянуть край, отмена одним шагом, двойной клик — вся сцена')
  const bar = rider.locator('[data-front-zone]')
  const box = await bar.boundingBox()
  const x = (d) => box.x + d * box.width, y = box.y + box.height / 2
  await page.mouse.move(x(0.65), y)
  await page.mouse.down()
  for (const d of [0.6, 0.5, 0.45, 0.4]) await page.mouse.move(x(d), y)
  await page.mouse.up()
  const dragged = await front(photo, gray)
  ok(Math.abs(dragged.near - 0.4) < 0.011 && dragged.far === 1, `ближний край тянется: ${dragged.near}–${dragged.far}`)
  // Середину зоны — вправо: она упирается в даль карты и не едет
  await page.mouse.move(x(0.7), y)
  await page.mouse.down()
  for (const d of [0.75, 0.8, 0.85]) await page.mouse.move(x(d), y)
  await page.mouse.up()
  const stuck = await front(photo, gray)
  ok(Math.abs(stuck.near - 0.4) < 0.011 && stuck.far === 1, `зона у края карты дальше не едет: ${stuck.near}–${stuck.far}`)
  // Влево — едет целиком, ширина та же
  await page.mouse.move(x(0.7), y)
  await page.mouse.down()
  for (const d of [0.65, 0.6, 0.55]) await page.mouse.move(x(d), y)
  await page.mouse.up()
  const moved = await front(photo, gray)
  ok(Math.abs(moved.near - 0.25) < 0.011 && Math.abs(moved.far - 0.85) < 0.011, `середину тянешь — зона едет целиком: ${moved.near}–${moved.far}`)
  await h.undo()
  const undone = await front(photo, gray)
  ok(Math.abs(undone.near - 0.4) < 0.011 && undone.far === 1, `одна отмена — одна протяжка: ${undone.near}–${undone.far}`)
  await h.undo()
  ok((await front(photo, gray)).near === 0.65, 'ещё отмена — край на месте «Дальнего»: протяжка без изменений шага не дала')
  await bar.dblclick()
  const whole = await front(photo, gray)
  ok(whole.near === 0 && whole.far === 1, 'двойной клик — вся сцена')
  await rider.locator('[data-front-zones] button[data-value="far"]').click()
  await h.shot('v3-depth-front-panel')

  section('Пипетка: клик по камню — зона на его глубине')
  await rider.locator(`[data-front-pick="${gray}"]`).click()
  await page.locator('[data-depth-pick="zone"]').waitFor()
  const rock = await h.at(0.58, 0.86)
  await page.mouse.move(rock.x, rock.y)
  await h.wait(120)
  const readout = await page.locator('[data-depth-readout]').textContent()
  ok(/Зона · \d+%/.test(readout), `под курсором: «${readout}»`)
  await page.mouse.click(rock.x, rock.y)
  await h.wait(150)
  const picked = await front(photo, gray)
  const atRock = await ev(({ id }) => window.__depth.depthAt(window.__editor.getState().clips.find((c) => c.id === id), window.__editor.getState().time, 0.58, 0.86), { id: photo })
  ok(picked.near <= atRock && atRock <= picked.far && Math.abs(picked.far - picked.near - 0.35) < 0.002, `зона ${picked.near}–${picked.far} вокруг камня (${atRock.toFixed(3)}), ширина прежняя`)
  await h.snap('picked', 20)
  ok(await patch('photo', 'picked', SKY) === 0 && await patch('photo', 'picked', ROCK) > 3, 'серый камень, небо нетронуто')
  await page.keyboard.press('Escape')
  await rider.locator('[data-front-zones] button[data-value="all"]').click()

  section('С фронтом: «Во время прохода» — полоса сначала в дали, потом у камней')
  await rider.locator(`[data-front-when="${gray}"]`).selectOption('during')
  await h.snap('d0', 0)
  await h.snap('d9', 9)
  await h.snap('d33', 33)
  await h.snap('d45', 45)
  await h.same('photo', 'd0', 'кадр 0: фронт не тронулся — фото')
  await h.same('photo', 'd45', 'через 1,5 с фронт прошёл — фото')
  ok(await patch('photo', 'd9', SKY) > 3 && await patch('photo', 'd9', ROCK) === 0, `кадр 9: полоса в дали (небо ${(await patch('photo', 'd9', SKY)).toFixed(1)}), камень цел`)
  ok(await patch('photo', 'd33', ROCK) > 3 && await patch('photo', 'd33', SKY) === 0, `кадр 33: полоса у камней (${(await patch('photo', 'd33', ROCK)).toFixed(1)}), небо уже прошла`)

  section('«После прохода» и «До прохода»')
  await rider.locator(`[data-front-when="${gray}"]`).selectOption('after')
  await h.snap('a9', 9)
  await h.snap('a36', 36)
  await h.snap('a45', 45)
  ok(await patch('photo', 'a9', ROCK) === 0 && await patch('plain', 'a36', SKY) === 0, 'после прохода: камень ещё цветной (кадр 9), небо уже серое до байта (кадр 36)')
  await h.same('plain', 'a45', 'кадр 45: фронт прошёл — как обычный эффект')
  await rider.locator(`[data-front-when="${gray}"]`).selectOption('before')
  await h.snap('b0', 0)
  await h.snap('b45', 45)
  await h.same('plain', 'b0', 'до прохода: кадр 0 — эффект всюду')
  await h.same('photo', 'b45', 'кадр 45 — эффекта уже нет')

  section('Переход выключен — эффект как обычный; разрез; удалён — связь снята')
  await rider.locator(`[data-front-when="${gray}"]`).selectOption('during')
  await card.locator('button[title="Выключить эффект"]').first().click()
  await h.snap('off', 9)
  await h.same('plain', 'off', 'переход выключен — эффект на всю сцену')
  await card.locator('button[title="Включить эффект"]').first().click()
  await h.snap('cutBefore', 36)
  await ev((id) => window.__cuts.splitClip(id, 0.5), photo)
  await h.snap('cutAfter', 36)
  await h.same('cutBefore', 'cutAfter', 'кадр 36 после разреза на 0,5 с тот же: ход по шкале слоя')
  await ev(() => { window.__history.checkpoint(); window.__history.undo() })
  await h.select(photo)
  await ev(({ c, e }) => window.__effects.removeEffect(c, e), { c: photo, e: pass })
  ok(await front(photo, gray) === null && (await effectsOf(photo)).some((e) => e.id === gray), 'переход удалён — эффект остался без связи')
  await h.undo()
  ok((await front(photo, gray))?.pass === pass, 'отмена возвращает и связь')

  section('Команды: effect_add с front, effect_front')
  const th = await run('effect_add', { clipId: photo, type: 'thermal', front: { pass, when: 'during', near: 0, far: 1 } })
  const order = (await effectsOf(photo)).map((e) => e.id)
  ok(!th.error && order.indexOf(th.effectId) === order.indexOf(gray) + 1, `effect_add thermal с front — за переходом и его эффектами: ${th.error ?? order.join(', ')}`)
  const changed = await run('effect_front', { clipId: photo, effectId: th.effectId, when: 'after', near: 0.3 })
  ok(changed.front?.when === 'after' && changed.front.near === 0.3 && changed.front.far === 1 && changed.front.pass === pass, `effect_front меняет только названное: ${JSON.stringify(changed.front)}`)
  const bad = await run('effect_front', { clipId: photo, effectId: th.effectId, near: 0.8, far: 0.2 })
  const noPass = await run('effect_front', { clipId: photo, effectId: th.effectId, pass: 'nope' })
  ok(/ближе/.test(bad.error ?? '') && /Перехода по глубине/.test(noPass.error ?? ''), `ошибки понятные: «${bad.error}», «${noPass.error}»`)
  const info = await run('clip_get', { id: photo })
  ok(info.effects?.find((e) => e.id === th.effectId)?.front?.when === 'after', 'clip_get показывает зону эффекта')
  await run('effect_front', { clipId: photo, effectId: gray, unlink: true })
  await ev(({ c, e }) => window.__effects.setEffectEnabled(c, e, false), { c: photo, e: gray })
  await h.strip('v3-depth-front-after', [0, 9, 18, 27, 36, 45])
  await run('effect_front', { clipId: photo, effectId: th.effectId, when: 'during', near: 0 })
  await h.strip('v3-depth-front-wave', [0, 6, 12, 18, 24, 30, 36, 45])

  section('С «Фокусом»: слой появляется, по фронту идёт термокарта')
  await h.fxSet(photo, 'depthPass', pass, { dir: 0 })
  await h.strip('v3-depth-front-focus', [0, 6, 12, 18, 24, 30, 36, 45])
  await h.snap('fx45', 45)
  await h.same('photo', 'fx45', 'через 1,5 с — фото до байта: переход и полоса прошли')

  section('Повтор, перезагрузка, экспорт')
  await h.stable(15)
  await h.reloadKeeps(15)
  await done()
  const file = await exportTo(page, 'v3-depth-front')
  const a = path.join(OUT, 'v3-depth-front-exp.png'), b = path.join(OUT, 'v3-depth-front-view.png')
  exportFrame(file, 15, a)
  await hookPng(page, 15, b)
  const psnr = psnrOf(a, b)
  ok(psnr > 34, `кадр 15 экспорта как в просмотре: PSNR ${psnr.toFixed(1)} дБ`)
})
