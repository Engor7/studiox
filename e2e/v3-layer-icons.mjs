/// Значки слоёв (2026-12-07): рисунки пользователя в строке слоя и в правом верхнем углу клипа, «fx» у клипа с эффектами.
import { FIX, OUT, ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  const { page } = h
  const rowIcon = (id) => page.locator(`[data-layer-name="${id}"]`).locator('xpath=..').locator('[data-layer-icon]').getAttribute('data-layer-icon')
  const clipIcon = (id) => page.locator(`[data-clip="${id}"] [data-layer-icon]`).getAttribute('data-layer-icon')

  section('Вид слоя — свой значок в строке и в клипе')
  await h.reset([1080, 1350])
  const ids = {
    square: await h.shape(),
    circle: await h.add('Shape', { geom: { kind: 'ellipse' } }, { size: [400, 400, 0] }),
    oval: await h.add('Shape', { geom: { kind: 'ellipse' } }, { size: [600, 300, 0] }),
    triangle: await h.add('Shape', { geom: { kind: 'path', id: 'tri', d: 'M0 -100 L100 100 L-100 100 Z', vb: [-100, -100, 200, 200] } }),
    shape: await h.add('Shape', { geom: { kind: 'path', id: 'star5', d: 'M0 -100 L22 -30 L95 -30 L36 12 L59 81 L0 38 L-59 81 L-36 12 L-95 -30 L-22 -30 Z', vb: [-100, -100, 200, 200] } }),
    text: await h.text('Привет'),
    counter: await h.text('0'),
    line: await h.add('Line'),
    folder: await h.add('Group'),
    subtitles: await h.add('Group', { subtitles: { lang: 'ru', model: 'test', words: [], breaks: [0], source: { clipIds: [], tracks: [] } } }),
    carousel: null,
    null: await h.add('Null'),
    adjust: await h.add('Adjust'),
    mask: await h.add('MaskLayer'),
    focus: await h.add('Focus'),
    light: await h.ev(() => { const S = window.__editor.getState(), c = window.__project.newLightClip(S.project, 0, 'point', { duration: 4 }); S.addClip(c); return c.id }),
  }
  await h.ev(async (id) => (await import('/src/lib/counterActions.ts')).enableCounter(id, true), ids.counter)
  ids.image = await h.photo()
  ids.video = await h.media(`${FIX}/c2-car.mp4`)
  ids.audio = await h.media(`${FIX}/16-music.wav`)
  const a = await h.text('А'), b = await h.text('Б')
  ids.carousel = await h.ev(async (ids) => (await window.__commands.runCommand('carousel_create', { ids })).id, [a, b])
  await h.select([])
  ids.missing = await h.media(`${FIX}/image.png`)
  await h.ev((id) => {
    const S = window.__editor.getState(), c = S.clips.find((c) => c.id === id), asset = S.assets[c.assetId]
    window.__editor.setState({ assets: { ...S.assets, [asset.id]: { kind: 'missing', id: asset.id, name: 'image.png', width: asset.width, height: asset.height, meta: asset } } })
  }, ids.missing)
  await h.select([])
  await h.wait(300)
  for (const [want, id] of Object.entries(ids)) {
    const row = await rowIcon(id)
    ok(row === want, `строка «${want}»: значок ${row}`)
    const clip = await clipIcon(id)
    ok(clip === want, `клип «${want}» справа сверху: значок ${clip}`)
  }
  // Крупно: таймлайн выше, видны все строки — значки в строках и в клипах
  const grip = await page.locator('[data-timeline-resize]').boundingBox()
  await page.mouse.move(grip.x + 600, grip.y + grip.height / 2)
  await page.mouse.down(); await page.mouse.move(grip.x + 600, grip.y - 600, { steps: 8 }); await page.mouse.up()
  await h.wait(300)
  await page.locator('[data-timeline-panel]').screenshot({ path: `${OUT}/v3-layer-icons-rows.png` })
  console.log('  крупно: e2e/out/v3-layer-icons-rows.png')
  // Рисунок, а не только атрибут: картинка стала «файл не найден» после первого показа
  const drawn = await page.locator(`[data-clip="${ids.missing}"] [data-layer-icon] path`).first().getAttribute('d')
  const drawnRow = await page.locator(`[data-layer-name="${ids.missing}"]`).locator('xpath=..').locator('[data-layer-icon] path').first().getAttribute('d')
  ok(drawn === 'M14 3v4a1 1 0 0 0 1 1h4' && drawnRow === drawn, `«файл не найден» нарисован файлом с вопросом, а не картинкой: ${drawn}`)
  const model = await h.ev(async () => (await import('/src/components/ui/LayerIcons.tsx')).layerIconName({ kind: 'model' }))
  ok(model === 'model', `3D-модель — куб: ${model}`)

  section('Значок клипа — в правом верхнем углу')
  for (const k of ['video', 'text', 'square']) {
    const box = await page.locator(`[data-clip="${ids[k]}"]`).boundingBox()
    const icon = await page.locator(`[data-clip="${ids[k]}"] [data-layer-icon]`).boundingBox()
    const right = box.x + box.width - (icon.x + icon.width), top = icon.y - box.y
    ok(right > 0 && right < 80 && top >= 0 && icon.y + icon.height <= box.y + Math.min(box.height, 24), `${k}: значок у правого края (${right.toFixed(0)} px) в верхней строке (${top.toFixed(0)} px)`)
  }

  section('«fx» появляется, когда к слою применили эффект мышью')
  ok(await page.locator(`[data-clip-fx="${ids.image}"]`).count() === 0, 'без эффектов «fx» нет')
  await h.select(ids.image)
  if (await page.locator('[data-fx-add]').count() === 0) await page.locator('[data-fx-list-toggle]').click()
  await page.locator('[data-fx-search]').fill('Размытие')
  await page.locator('[data-fx-add]:enabled').first().click()
  await h.wait(200)
  ok((await h.clip(ids.image)).effects.length === 1, 'эффект добавлен')
  const fx = page.locator(`[data-clip-fx="${ids.image}"]`)
  ok(await fx.count() === 1, '«fx» у клипа с эффектом')
  const fxBox = await fx.boundingBox(), kindBox = await page.locator(`[data-clip="${ids.image}"] [data-layer-icon]`).boundingBox()
  ok(fxBox.x > kindBox.x && Math.abs(fxBox.y - kindBox.y) < 2, '«fx» справа от значка вида, в том же ряду')
  ok(await page.locator('[data-row-switch="effects"] svg').count() >= 1, 'выключатель эффектов строки — тот же значок «fx»')
  const opacity = () => fx.evaluate((e) => getComputedStyle(e).opacity)
  ok(await opacity() === '1', 'включённые эффекты — «fx» яркий')
  await page.locator(`[data-layer-name="${ids.image}"]`).locator('xpath=..').locator('[data-row-switch="effects"]').click()
  ok(!(await h.clip(ids.image)).fxOn && Number(await opacity()) < 0.5, 'эффекты выключены — «fx» приглушён')
  await page.mouse.move(10, 10)
  await h.shot('v3-layer-icons')

  section('Глаз, замок и звук строки: рисунки пользователя, клик мышью меняет рисунок')
  const vrow = page.locator(`[data-layer-name="${ids.audio}"]`).locator('xpath=..')
  const look = async () => Object.fromEntries(await Promise.all(['visibility', 'lock', 'mute'].map(async (k) => [k, await vrow.locator(`[data-row-switch="${k}"] path`).last().getAttribute('d')])))
  const before = await look()
  ok(before.visibility.startsWith('M21 12q') && before.lock.startsWith('M10.6667 14.6667V8') && before.mute.startsWith('M15 8a5'), 'сначала: открытый глаз, открытый замок, динамик с волнами')
  await page.mouse.move(10, 10)
  await vrow.screenshot({ path: `${OUT}/v3-layer-icons-row-on.png` })
  for (const k of ['mute', 'visibility', 'lock']) await vrow.locator(`[data-row-switch="${k}"]`).click()
  await h.wait(150)
  const after = await look(), v = await h.clip(ids.audio)
  ok(v.hidden && v.locked && v.muted, 'клики мышью скрыли, заперли и заглушили звук')
  ok(after.visibility.startsWith('M21 9q') && after.lock.startsWith('M10.6667 14.6667V9.3') && after.mute.includes('m10-5l4 4'), 'после: закрытый глаз с ресницами, закрытый замок, динамик с крестиком')
  ok(await page.locator(`[data-clip="${ids.audio}"] svg path[d^="M10.6667 14.6667V9.3"]`).count() === 1, 'в клипе — тот же закрытый замок')
  await page.mouse.move(10, 10)
  await vrow.screenshot({ path: `${OUT}/v3-layer-icons-row-off.png` })
  ok(await page.locator(`[data-link="${ids.image}"] path`).getAttribute('d') === 'm9 15l6-6m-4-3l.463-.536a5 5 0 0 1 7.071 7.072L18 13m-5 5l-.397.534a5.07 5.07 0 0 1-7.127 0a4.97 4.97 0 0 1 0-7.071L6 11', 'привязка — цепь пользователя')
  for (const k of ['lock', 'visibility', 'mute']) await vrow.locator(`[data-row-switch="${k}"]`).click()

  section('Меню слоя видео: «Удалить звук» — динамик пользователя с крестиком')
  ids.speech = await h.media(`${FIX}/s2-speech-video.mp4`)
  await h.wait(300)
  await page.locator(`[data-clip="${ids.speech}"]`).click({ button: 'right' })
  const removeItem = page.getByRole('button', { name: 'Удалить звук' }).first()
  ok(((await removeItem.locator('path').getAttribute('d')) ?? '').endsWith('zm10-5l4 4m0-4l-4 4'), 'в меню слоя — тот же динамик с крестиком')
  await h.shot('v3-layer-icons-menu')
  await page.keyboard.press('Escape')

  section('Выключатели строки на глаз одного размера: масса рисунка и толщина линии')
  const sizes = Object.fromEntries(await page.locator(`[data-layer-name="${ids.speech}"]`).locator('xpath=..').evaluate((el) => [...el.querySelectorAll('[data-row-switch], [data-link]')].map((b) => {
    const svg = b.querySelector('svg'), bb = svg.getBBox(), k = svg.getBoundingClientRect().width / svg.viewBox.baseVal.width
    return [b.dataset.rowSwitch ?? 'link', { gm: Math.sqrt(bb.width * bb.height) * k, stroke: parseFloat(getComputedStyle(svg.querySelector('path')).strokeWidth) * k }]
  })))
  const list = Object.entries(sizes).map(([k, s]) => `${k} ${s.gm.toFixed(2)}/${s.stroke.toFixed(2)}`).join(', ')
  // Размеры заданы с шагом 0,1 px, отсюда ±0,1 px вокруг 9,2; замок намеренно меньше (сплошное тело выглядит крупнее)
  ok(['link', 'tool3d', 'motionBlur', 'mute', 'visibility'].every((k) => Math.abs(sizes[k].gm - 9.2) <= 0.1) && Math.abs(sizes.lock.gm - 8.56) <= 0.1, `масса рисунка (√(ш·в), px) ровная: ${list}`)
  ok(Object.values(sizes).every((s) => Math.abs(s.stroke - 1.1) <= 0.01), 'линия у всех 1,1 px на экране')

  section('Секундомер свойства: рисунок пользователя, клик мышью включает анимацию')
  await h.select(ids.image)
  await h.wait(200)
  const watch = page.locator('[data-prop="opacity"] button[title^="Включить анимацию"]').first()
  ok((await watch.locator('path').getAttribute('d')) === 'M5 13a7 7 0 1 0 14 0a7 7 0 1 0-14 0M12 10v3h2M7 4L4.25 6M17 4l2.75 2', 'секундомер — будильник пользователя')
  await watch.click()
  await h.wait(150)
  ok((await h.clip(ids.image)).props.opacity?.keys.length === 1, 'клик по секундомеру поставил ключ непрозрачности')
  await page.mouse.move(10, 10)
  await page.locator('[data-prop="opacity"]').first().screenshot({ path: `${OUT}/v3-layer-icons-stopwatch.png` })
  await page.locator('[data-prop="opacity"] button[title^="Выключить анимацию"]').first().click()

  section('Узкий клип: значки не налезают на название')
  await h.patch(ids.text, { duration: 0.4 })
  await h.wait(200)
  const w = (await page.locator(`[data-clip="${ids.text}"]`).boundingBox()).width
  ok(w < 40 ? await page.locator(`[data-clip="${ids.text}"] [data-layer-icon]`).count() === 0 : true, `клип ${w.toFixed(0)} px: значка нет`)
})
