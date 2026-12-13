/// Карта глубины видео и фото (просьба 2026-12-13): нейросеть (Depth Anything V2 Small) сама считает глубину, когда на слое
/// эффект раздела «Глубина» или переход по глубине. Сценарий монтажёра мышью: ⌘E → «Размытие по глубине», ход в карточке,
/// фокус кликом по предмету на холсте; все эффекты глубины на фото глазами; нейтральность до байта; переход «Ближнее первым»;
/// маска «Глубина» (любой эффект только на фон, пипетка границы, текст за горами командой depth_mask);
/// видео: «Стоп» и «Досчитать» с верным счётом, перезагрузка берёт карту с диска без пересчёта, экспорт = просмотр; команда depth_info.
import path from 'node:path'
import { exportFrame, exportTo, hookPng, psnrOf } from './lib.mjs'
import { FIX, OUT, ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  const page = h.page
  const ev = h.ev
  const done = (timeout = 240000) => page.waitForFunction(() => window.__depth?.depthReady() && !window.__depth.useDepth.getState().run, null, { timeout })
  /** Средняя разница двух снимков в прямоугольнике кадра (доли, сверху вниз), уровни 0..255 */
  const patch = (a, b, [x0, y0, x1, y1]) => ev(({ a, b, x0, y0, x1, y1 }) => {
    const A = window.__snaps[a], B = window.__snaps[b], W = A.W, H = A.H
    let s = 0, n = 0
    for (let y = Math.round(y0 * H); y < Math.round(y1 * H); y++) for (let x = Math.round(x0 * W); x < Math.round(x1 * W); x++) {
      const i = ((H - 1 - y) * W + x) * 4
      for (let c = 0; c < 3; c++) s += Math.abs(A.data[i + c] - B.data[i + c])
      n += 3
    }
    return s / n
  }, { a, b, x0, y0, x1, y1 })
  const param = (id, type, fx, key) => ev(({ id, path }) => window.__editor.getState().clips.find((c) => c.id === id).props[path]?.v, { id, path: `fx:${type}:${fx}.${key}` })
  const depthAt = (id, x, y) => ev(({ id, x, y }) => window.__depth.depthAt(window.__editor.getState().clips.find((c) => c.id === id), window.__editor.getState().time, x, y), { id, x, y })
  // Камень на переднем плане и опора моста вдали
  const ROCK = [0.53, 0.78, 0.63, 0.94], BRIDGE = [0.72, 0.14, 0.77, 0.5], HILLS = [0.15, 0.43, 0.6, 0.51]
  const mean = (name, [x0, y0, x1, y1]) => ev(({ name, x0, y0, x1, y1 }) => {
    const A = window.__snaps[name], W = A.W, H = A.H
    let s = 0, n = 0
    for (let y = Math.round(y0 * H); y < Math.round(y1 * H); y++) for (let x = Math.round(x0 * W); x < Math.round(x1 * W); x++) {
      const i = ((H - 1 - y) * W + x) * 4
      s += A.data[i] + A.data[i + 1] + A.data[i + 2]
      n += 3
    }
    return s / n
  }, { name, x0, y0, x1, y1 })

  section('Фото: «Размытие по глубине» из окна ⌘E, ход в карточке')
  await h.reset([1920, 1012], 30)
  const photo = await h.photo()
  await h.select(photo)
  await h.snap('photo')
  await page.keyboard.press('Meta+KeyE')
  await page.locator('[data-fx-picker]').waitFor()
  await page.keyboard.type('по глубине')
  const names = await page.locator('[data-fx-pick]').evaluateAll((els) => els.map((e) => e.dataset.fxPick))
  ok(['Размытие по глубине', 'Туман по глубине', 'Свет по глубине', 'Цвет по глубине', 'Волна по глубине'].every((n) => names.includes(n)), `поиск «по глубине»: ${names.join(', ')}`)
  await page.locator('[data-fx-pick="Размытие по глубине"]').click()
  const fx = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).effects.find((e) => e.type === 'depthDof')?.id, photo)
  ok(!!fx, 'эффект на фото')
  const card = page.locator(`[data-effect="${fx}"]`)
  await card.waitFor()
  // Ход виден, пока считается: первый раз — с загрузкой нейросети
  const seen = await page.locator('[data-depth-progress]').waitFor({ timeout: 5000 }).then(() => true, () => false)
  ok(seen, 'в карточке строка хода с «Стоп»')
  if (seen) await h.shot('v3-depth-map-progress')
  await done()
  ok((await page.locator('[data-depth-progress]').count()) === 0, 'посчитано — строки хода нет')
  await h.wait(300)
  await h.snap('dof')
  ok(await patch('photo', 'dof', BRIDGE) > 6, `вдали размыто: ${(await patch('photo', 'dof', BRIDGE)).toFixed(1)}`)

  section('Фокус кликом по предмету на холсте')
  await card.locator(`[data-fx-canvas="${fx}"]`).click()
  await page.locator('[data-depth-pick="focus"]').waitFor()
  const rock = await h.at(0.58, 0.86)
  await page.mouse.move(rock.x, rock.y)
  await h.wait(120)
  const readout = await page.locator('[data-depth-readout]').textContent()
  ok(/Фокус · \d+%/.test(readout), `под курсором глубина: «${readout}»`)
  await h.shot('v3-depth-map-pick')
  await page.mouse.click(rock.x, rock.y)
  await h.wait(200)
  const focusRock = await param(photo, 'depthDof', fx, 'focus'), atRock = await depthAt(photo, 0.58, 0.86)
  ok(Math.abs(focusRock - atRock) < 0.004 && focusRock < 0.3, `клик по камню: фокус ${focusRock} = глубина ${atRock?.toFixed(3)}`)
  await h.snap('rock')
  const sharp = await patch('photo', 'rock', ROCK), soft = await patch('photo', 'rock', BRIDGE)
  ok(sharp < 2.5 && soft > 6, `камень резкий (${sharp.toFixed(2)}), мост размыт (${soft.toFixed(1)})`)
  await h.png('v3-depth-map-focus-rock')
  const far = await h.at(0.4, 0.47)
  await page.mouse.click(far.x, far.y)
  await h.wait(200)
  await h.snap('far')
  const focusFar = await param(photo, 'depthDof', fx, 'focus')
  ok(focusFar > 0.6 && focusFar < 0.99, `клик по горам: фокус вдали ${focusFar}`)
  ok(await patch('photo', 'far', HILLS) < 2.5 && await patch('photo', 'far', ROCK) > 6, `теперь горы резкие (${(await patch('photo', 'far', HILLS)).toFixed(2)}), камень размыт (${(await patch('photo', 'far', ROCK)).toFixed(1)})`)
  await h.png('v3-depth-map-focus-far')
  await h.undo()
  ok(Math.abs(await param(photo, 'depthDof', fx, 'focus') - focusRock) < 1e-9, 'одна отмена возвращает фокус на камень')
  await page.keyboard.press('Escape')
  await h.stable(0, 'кадр с размытием повторяется до байта')

  section('Нейтральные значения — кадр до байта, чуть больше нуля — почти тот же')
  await ev(({ id, fx }) => window.__effects.removeEffect(id, fx), { id: photo, fx })
  const neutral = {
    depthDof: [{ amount: 0 }, { amount: 0.01 }],
    depthFog: [{ amount: 0 }, { amount: 0.001 }],
    depthLight: [{ amount: 0, ambient: 0 }, { amount: 0.001, ambient: 0 }],
    depthColor: [{ nearAmount: 0, farAmount: 0 }, { nearAmount: 0, farAmount: 0.001 }],
    depthScan: [{ band: 0, glow: 0 }, { band: 0.0001, glow: 0 }],
    // Сдвиг в долях кадра: 1e-6 — сотые пикселя
    depthParallax: [{ amount: 0 }, { amount: 0.000001 }],
    depthView: [{ mix: 0 }, { mix: 0.001 }],
  }
  for (const [type, [zero, tiny]] of Object.entries(neutral)) {
    const id = await h.fx(photo, type, zero)
    await done()
    await h.snap('n0')
    await h.same('photo', 'n0', `${type} в нуле`)
    await h.fxSet(photo, type, id, tiny)
    await h.snap('n1')
    const d = await h.diff('photo', 'n1')
    ok(d.max <= 3, `${type} чуть больше нуля: до ${d.max} уровней`)
    await ev(({ photo, id }) => window.__effects.removeEffect(photo, id), { photo, id })
  }

  section('Все эффекты глубины на фото: смотреть глазами')
  const looks = [
    ['depthFog', {}], ['depthLight', { x: 0.45, y: 0.62 }], ['depthColor', {}], ['depthScan', { pattern: 1, progress: 0.5 }],
    ['depthParallax', { motion: 0, shiftX: 0.03 }], ['depthView', { look: 1 }],
  ]
  for (const [type, values] of looks) {
    const id = await h.fx(photo, type, values)
    await done()
    await h.snap('look')
    await h.differs('photo', 'look', `«${(await h.fxDef(type)).name}» меняет кадр`, 10000)
    await h.png(`v3-depth-map-${type}`)
    await ev(({ photo, id }) => window.__effects.removeEffect(photo, id), { photo, id })
  }
  // Объём сам движется: кадры разные, каждый повторяется
  const par = await h.fx(photo, 'depthParallax', { motion: 1, amount: 0.03, period: 4 })
  await h.moves(0, 30, '«Объём»: кадры 0 и 30 разные')
  await h.stable(30, '«Объём»: кадр 30 повторяется')
  await h.strip('v3-depth-map-parallax', [0, 30, 60, 90])
  await ev(({ photo, id }) => window.__effects.removeEffect(photo, id), { photo, id: par })

  section('Переход «Ближнее первым» у обычного эффекта')
  // Появление: ближнее уже проявилось из эффекта, дальнего ещё нет
  const blur = await h.fx(photo, 'gaussBlur', { amount: 30, rvIn: 0.45, rvPattern: 5, rvSoft: 0.1, rvRough: 0 })
  await done()
  await h.snap('near')
  ok(await mean('near', ROCK) > 20 && await mean('near', HILLS) < 1, `появление: камень виден (${(await mean('near', ROCK)).toFixed(0)}), горы ещё пусты (${(await mean('near', HILLS)).toFixed(1)})`)
  await h.png('v3-depth-map-reveal-near')
  await h.fxSet(photo, 'gaussBlur', blur, { rvPattern: 6 })
  await h.snap('farFirst')
  ok(await mean('farFirst', ROCK) < 1 && await mean('farFirst', HILLS) > 20, '«Дальнее первым» — наоборот: горы видны, камня нет')
  // Снятие: эффект сходит с ближнего первым — камень уже резкий, горы ещё размыты
  await h.fxSet(photo, 'gaussBlur', blur, { rvIn: 1, rvOut: 0.45, rvPattern: 5 })
  await h.snap('out')
  ok(await patch('photo', 'out', ROCK) < 0.5 && await patch('photo', 'out', HILLS) > 3, `снятие: камень как был (${(await patch('photo', 'out', ROCK)).toFixed(2)}), горы ещё размыты (${(await patch('photo', 'out', HILLS)).toFixed(1)})`)
  await h.png('v3-depth-map-reveal-out')
  // У текста карты нет: тот же рисунок идёт волной, без сбоев
  const text = await h.text('ГЛУБИНА', { fontSize: 160 })
  await h.fx(text, 'gaussBlur', { amount: 10, rvIn: 0.5, rvPattern: 5 })
  await h.snap('text')
  ok((await h.stats('text')).lit > 0.3, 'текст с переходом по глубине рисуется')
  ok(!(await ev(() => window.__depth.usesDepth(window.__editor.getState().clips.find((c) => c.kind === 'text')))), 'тексту карта не считается')

  section('Маска «Глубина»: обычный эффект только на фон, пипетка границы, текст за предметом')
  await ev(({ photo, text, blur }) => { window.__effects.removeEffect(photo, blur); window.__cuts.deleteClips([text], false) }, { photo, text, blur })
  await h.select(photo)
  // Граница 100% — весь слой. Слой с маской идёт через цепочку эффектов (NOTES, «Маски»): образец — прямоугольник больше слоя
  const rect = await ev((id) => window.__layerMasks.addMask(id, 'rect', { w: 20000, h: 20000 }), photo)
  await h.snap('rectAll')
  await ev(({ id, m }) => window.__layerMasks.removeMask(id, m), { id: photo, m: rect })
  const whole = await ev((id) => window.__commands.runCommand('depth_mask', { clipId: id, split: 1 }), photo)
  await h.snap('whole')
  await h.same('rectAll', 'whole', 'маска «Глубина» с границей 100% — как маска на весь слой, до байта')
  const nearly = await h.diff('photo', 'whole')
  ok(nearly.max <= 1, `и как слой без масок: до ${nearly.max} уровня (пересэмплировка цепочки)`)
  await ev(({ id, m }) => window.__layerMasks.removeMask(id, m), { id: photo, m: whole.maskId })
  const tools = page.locator('[data-mask-tools="layer"] [data-mask-add="depth"]')
  ok(await tools.count() === 1, 'у фото в «Масках» есть «Глубина»')
  // Мышью: «Обесцветить» → «Где действует» → «Глубина» → инверсия: Ч/Б только дальний план
  const gray = await h.fx(photo, 'desaturate', { amount: 1 })
  const gcard = page.locator(`[data-effect="${gray}"]`)
  await gcard.locator('[data-effect-mask-button]').click()
  await gcard.locator('[data-mask-add="depth"]').click()
  await h.wait(200)
  const dm = await ev((id) => { const c = window.__editor.getState().clips.find((c) => c.id === id), m = c.effects.find((e) => e.type === 'desaturate').masks[0]; return { id: m.id, kind: m.kind, split: c.props[`mask:${m.id}.split`].v } }, photo)
  const otsu = await ev((id) => window.__depth.depthSplitAt(window.__editor.getState().clips.find((c) => c.id === id), 0), photo)
  const rockD = await depthAt(photo, 0.58, 0.86), hillsD = await depthAt(photo, 0.4, 0.47)
  ok(dm.kind === 'depth' && dm.split === otsu && dm.split > rockD && dm.split < hillsD, `граница сразу между предметом и фоном: ${dm.split} (камень ${rockD.toFixed(2)}, горы ${hillsD.toFixed(2)})`)
  ok(await gcard.locator('[data-depth-progress], [data-depth-stopped]').count() === 0, 'карта уже есть — строки хода в маске нет')
  await gcard.locator('[data-mask-invert]').click()
  await h.wait(300)
  await h.snap('bgGray')
  ok(await patch('photo', 'bgGray', ROCK) < 0.5 && await patch('photo', 'bgGray', HILLS) > 8, `Ч/Б только фон: камень как был (${(await patch('photo', 'bgGray', ROCK)).toFixed(2)}), горы серые (${(await patch('photo', 'bgGray', HILLS)).toFixed(1)})`)
  await h.png('v3-depth-map-mask-far')
  // Маска выбрана — на холсте пипетка: клик по горам ставит границу сразу за ними
  await page.locator('[data-mask-overlay="depth"][data-depth-pick="split"]').waitFor()
  const hills = await h.at(0.4, 0.47)
  await page.mouse.move(hills.x, hills.y)
  await h.wait(120)
  const hint = await page.locator('[data-depth-readout]').textContent()
  ok(/Граница · \d+%/.test(hint), `под курсором: «${hint}»`)
  await h.shot('v3-depth-map-mask-pick')
  await page.mouse.click(hills.x, hills.y)
  await h.wait(300)
  const picked = await ev(({ id, m }) => window.__editor.getState().clips.find((c) => c.id === id).props[`mask:${m}.split`].v, { id: photo, m: dm.id })
  ok(Math.abs(picked - (hillsD + 0.02)) < 0.004, `клик по горам: граница ${picked} = глубина ${hillsD.toFixed(3)} + запас`)
  await h.snap('skyGray')
  const HILLS_LOW = [0.2, 0.48, 0.6, 0.52], SKY = [0.3, 0.1, 0.5, 0.2]
  ok(await patch('photo', 'skyGray', HILLS_LOW) < 0.5 && await patch('photo', 'skyGray', SKY) > 3, `теперь серое только небо (${(await patch('photo', 'skyGray', SKY)).toFixed(1)}), горы в цвете (${(await patch('photo', 'skyGray', HILLS_LOW)).toFixed(2)})`)
  await h.png('v3-depth-map-mask-sky')
  await ev(({ photo, id }) => window.__effects.removeEffect(photo, id), { photo, id: gray })
  // Нейросеть: заголовок за горами — копия слоя поверх с маской ближнего плана
  const title = await h.text('ГОРЫ', { fontSize: 520, position: [760, 560, 0], fill: [1, 1, 1, 1] })
  await h.snap('titleFront')
  const behind = await ev((id) => window.__commands.runCommand('depth_mask', { clipId: id, copyAbove: true, x: 0.4, y: 0.47 }), photo)
  const order = await ev(() => window.__editor.getState().clips.map((c) => c.id))
  ok(behind.clipId !== photo && Math.abs(behind.split - Math.round((hillsD + 0.02) * 500) / 500) < 0.003, `depth_mask copyAbove: копия ${behind.clipId}, граница ${behind.split}`)
  await h.wait(300)
  await h.snap('titleBehind')
  // В букве «Р»: верх над хребтом — небо, там текст; низ — горы, они перед текстом
  const LETTER_SKY = [0.375, 0.36, 0.41, 0.39], LETTER_HILLS = [0.375, 0.47, 0.41, 0.5]
  ok(await mean('titleFront', LETTER_HILLS) > 250 && await mean('titleBehind', LETTER_SKY) > 250 && await patch('photo', 'titleBehind', LETTER_HILLS) < 0.5,
    `текст за горами: над хребтом белый (${(await mean('titleBehind', LETTER_SKY)).toFixed(0)}), горы перед буквой как на фото (${(await patch('photo', 'titleBehind', LETTER_HILLS)).toFixed(2)})`)
  await h.png('v3-depth-map-title-behind')
  ok(await ev(() => window.__editor.getState().clips.some((c) => c.masks.some((m) => m.kind === 'depth'))) && order.length === 3, 'слои: фото, текст, копия фото с маской')
  await ev((ids) => window.__cuts.deleteClips(ids, false), [title, behind.clipId])
  const shapeMask = await ev(() => { const S = window.__editor.getState(), P = window.__project; const c = P.newShapeClip(S.project, 0, { duration: 2 }, {}); S.addClip(c); return window.__commands.runCommand('depth_mask', { clipId: c.id }).then(() => '', (e) => String(e.message ?? e)) })
  ok(shapeMask.includes('только у видео и фото'), `depth_mask у фигуры объясняет: ${shapeMask}`)

  section('Только видео и фото; команда depth_info')
  const shape = await h.shape()
  ok((await ev((id) => window.__effects.addEffect(id, 'depthFog'), shape)) === null, 'фигуре эффект глубины не добавляется')
  const cmdFail = await ev((id) => window.__commands.runCommand('effect_add', { clipId: id, type: 'depthFog' }).then(() => '', (e) => String(e.message ?? e)), shape)
  ok(cmdFail.includes('только у видео и фото'), `effect_add объясняет: ${cmdFail}`)
  const near = await ev((id) => window.__commands.runCommand('depth_info', { clipId: id, x: 0.58, y: 0.86 }), photo)
  const sky = await ev((id) => window.__commands.runCommand('depth_info', { clipId: id, x: 0.3, y: 0.15 }), photo)
  ok(near.model === 'ok' && near.done === near.total && near.depth < 0.3 && sky.depth > 0.9, `depth_info: модель ${near.model}, камень ${near.depth}, небо ${sky.depth}, кадров ${near.done}/${near.total}`)

  section('Видео: ход по кадрам, «Стоп» и «Досчитать»')
  await h.reset([960, 540], 30)
  const video = await h.media(path.join(FIX, 'a4b-flower.mp4'))
  await h.select(video)
  const fog = await h.fx(video, 'depthView', { look: 1 })
  const frameText = page.locator('[data-depth-frame]')
  await page.waitForFunction(() => /Глубина · [1-9]\d* из \d+/.test(document.querySelector('[data-depth-frame]')?.textContent ?? ''), null, { timeout: 60000 })
  ok(/из 150/.test(await frameText.textContent()), `ход по кадрам: «${await frameText.textContent()}»`)
  await h.shot('v3-depth-map-video-progress')
  await page.locator('[data-depth-stop]').click()
  await h.wait(200)
  const stopped = await ev(() => window.__depth.useDepth.getState())
  ok(!stopped.run && stopped.stopped.length === 1, '«Стоп» прервал расчёт')
  const resume = page.locator('[data-depth-resume]')
  const before = await ev((id) => window.__depth.depthProgress(window.__editor.getState().clips.find((c) => c.id === id).assetId).done, video)
  const line = await page.locator('[data-depth-stopped] span').textContent()
  ok(await resume.isVisible() && line === `Глубина · ${before} из 150` && before >= 1, `вместо хода — «${line}» (готово ${before}) и «Досчитать»`)
  await h.shot('v3-depth-map-video-stopped')
  await h.wait(800)
  ok(await ev((id) => window.__depth.depthProgress(window.__editor.getState().clips.find((c) => c.id === id).assetId).done, video) === before, `после «Стопа» сам не считает: ${before} кадров`)
  await resume.click()
  await done()
  ok((await page.locator('[data-depth-stopped], [data-depth-progress]').count()) === 0, '«Досчитать» довёл до конца')
  await h.strip('v3-depth-map-video', [0, 50, 100, 149])
  await h.moves(0, 120, 'карта едет с кадром')
  await h.fxSet(video, 'depthView', fog, { look: 0, mix: 0 })
  await h.fx(video, 'depthFog', { amount: 0.8 })
  await h.fx(video, 'depthDof', { focus: 0.1, amount: 12 })
  // Маска «Глубина» у обычного эффекта тоже переживает перезагрузку и экспорт: Ч/Б только дальнему плану
  const vGray = await h.fx(video, 'desaturate', { amount: 1 })
  await ev(({ id, fx }) => window.__commands.runCommand('depth_mask', { clipId: id, effectId: fx, side: 'far', split: 0.5 }), { id: video, fx: vGray })

  section('Перезагрузка: карта с диска, без пересчёта')
  await h.snap('v1', 90)
  const pixels = await ev(() => Array.from(window.__snaps.v1.data))
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__frame && !!window.__depth)
  const runs = await ev(async () => {
    const seen = []
    const t0 = performance.now()
    while (performance.now() - t0 < 15000 && !window.__depth.depthReady()) {
      if (window.__depth.useDepth.getState().run) seen.push(window.__depth.useDepth.getState().run.done)
      await new Promise((r) => setTimeout(r, 30))
    }
    return { ready: window.__depth.depthReady(), seen: seen.length, ms: Math.round(performance.now() - t0) }
  })
  ok(runs.ready && runs.seen === 0, `карта загрузилась с диска за ${runs.ms} мс, расчёта не было`)
  await h.wait(500)
  await h.snap('v2', 90)
  const d = await ev((before) => { const B = window.__snaps.v2.data; let n = 0; for (let i = 0; i < B.length; i++) if (B[i] !== before[i]) n++; return n }, pixels)
  ok(d === 0, `кадр после перезагрузки тот же до байта${d ? `: отличается ${d}` : ''}`)

  section('Экспорт = просмотр')
  const file = await exportTo(page, 'v3-depth-map')
  const a = path.join(OUT, 'v3-depth-map-exp.png'), b = path.join(OUT, 'v3-depth-map-view.png')
  exportFrame(file, 90, a)
  await hookPng(page, 90, b)
  const psnr = psnrOf(a, b)
  ok(psnr > 34, `кадр 90 экспорта как в просмотре: PSNR ${psnr.toFixed(1)} дБ`)
})
