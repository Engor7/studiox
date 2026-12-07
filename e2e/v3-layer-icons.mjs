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

  section('Узкий клип: значки не налезают на название')
  await h.patch(ids.text, { duration: 0.4 })
  await h.wait(200)
  const w = (await page.locator(`[data-clip="${ids.text}"]`).boundingBox()).width
  ok(w < 40 ? await page.locator(`[data-clip="${ids.text}"] [data-layer-icon]`).count() === 0 : true, `клип ${w.toFixed(0)} px: значка нет`)
})
