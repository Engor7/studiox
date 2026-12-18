/// Рамка слоя после вырезания, обрезка мышью и Enter, обрезка видео с ключами.
import path from 'node:path'
import { exportFrame, exportTo, fixtures, psnrOf } from './lib.mjs'
import { FIX, OUT, ok, section, smoke } from './smoke.mjs'

await smoke(async h => {
  const { page } = h
  const enter = () => page.keyboard.press('Enter')
  const button = page.locator('[data-layer-crop-button]')
  const drag = async (side, dx, dy) => {
    const box = await page.locator(`[data-crop-handle="${side}"]`).boundingBox()
    const a = await h.at(0, 0), b = await h.at(dx, dy)
    const x = box.x + box.width / 2, y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + b.x - a.x, y + b.y - a.y, { steps: 8 })
    await page.mouse.up()
  }
  const margins = async id => {
    const { props } = await h.clip(id)
    return ['cropLeft', 'cropTop', 'cropRight', 'cropBottom'].map(k => props[k].v)
  }
  // Координаты мыши и геометрия SVG округляются до экранного пикселя на каждом конце жеста.
  const close = (values, target, span) => values.every((v, i) => Math.abs(v - target[i]) * span <= 2)

  section('Небольшой объект в стороне от центра на прозрачном фоне')
  await h.reset([640, 360])
  const png = await h.ev(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 360
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#ff9922'
    ctx.fillRect(438, 98, 48, 36)
    return canvas.toDataURL().split(',')[1]
  })
  const sprite = await h.media({ name: 'Значок.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
  await h.wait(350)
  await h.snap('icon')
  await enter()
  await h.drag([0.67, 0.25], [0.78, 0.4])
  await enter()
  await h.snap('trimmed')
  await h.same('icon', 'trimmed', 'обрезка прозрачных полей оставляет маленький объект на месте')
  const icon = await margins(sprite)
  ok(close(icon, [0.67, 0.25, 0.22, 0.6], (await h.at(0, 1)).y - (await h.at(0, 0)).y), 'рамка уменьшилась до 11% ширины и 15% высоты')
  await page.keyboard.press('F2')
  const name = page.locator('[data-tl-row] input').filter({ visible: true }).first()
  await name.fill('Маркер')
  await name.press('Enter')
  ok((await h.clip(sprite)).name === 'Маркер' && !await page.locator('[data-layer-crop]').count(), 'F2 переименовывает картинку, Enter в поле подтверждает имя')

  section('Фото с настоящим вырезом на новом слое')
  await h.reset([512, 640])
  const source = await h.media(path.join(FIX, 'm2-portrait.jpg'))
  await page.locator('[data-cut-tool]').click()
  await page.getByTitle('Автоматически вырезать главный объект', { exact: true }).click()
  await page.waitForFunction(() => {
    const s = window.__editor.getState(), sub = s.subjects.find(x => x.kind === 'auto')
    if (s.runtime[sub?.id]?.phase === 'error') throw new Error(s.runtime[sub.id].error)
    return sub && s.runtime[sub.id]?.phase === 'idle' && window.__masks.count(sub.id, 'fine') === 1
  }, null, { timeout: 240000 })
  await page.getByRole('button', { name: 'На новый слой', exact: true }).click()
  const id = await h.ev(() => window.__editor.getState().clips.find(c => c.cutout?.applied).id)
  await h.patch(source, { hidden: true })
  await h.select(id)
  await h.wait(350)
  const initial = await h.clip(id)
  const span = (await h.at(1, 0)).x - (await h.at(0, 0)).x
  const frame = page.locator(`[data-selection-frame="${id}"]`)
  // boundingBox в Playwright захватывает ещё обводку. Рамку измеряем по вершинам самого полигона.
  const bounds = () => frame.evaluate(el => {
    const { x, width } = el.getBBox()
    return { x, width }
  })
  const before = await bounds()
  ok(Math.abs(before.width - span * (3276 / 4096) / 0.8) < 0.1 && (await margins(id)).every(v => v === 0), 'сам вырез сохраняет исходную рамку фото')
  await h.snap('cut')
  await button.click()
  ok(await page.locator('[data-crop-handle]').count() === 8 && await button.getAttribute('aria-pressed') === 'true', 'кнопка включает восемь ручек кадрирования')
  await h.shot('v3-layer-crop-start')
  await h.drag([0.16, 0.12], [0.8, 0.78])
  await drag('1,1', 0.04, 0.02)
  await drag('-1,0', 0.02, 0)
  await h.drag([0.5, 0.5], [0.52, 0.52])
  await h.shot('v3-layer-crop-draft')
  ok((await margins(id)).every(v => v === 0), 'до подтверждения проект не меняется')
  await enter()
  await h.wait()
  const after = await bounds()
  const crop = await margins(id), final = await h.clip(id)
  ok(close(crop, [0.20, 0.14, 0.14, 0.18], span), 'обводка, угол, сторона и сдвиг окна дают ожидаемые края ' + crop)
  ok(Math.abs(after.width - before.width * (1 - crop[0] - crop[2])) < 0.1 && Math.abs(after.x - before.x - crop[0] * before.width) < 0.1, 'рамка выделения совпадает с заданной областью')
  ok(['position', 'scale', 'anchor', 'rotation'].every(k => JSON.stringify(final.props[k]) === JSON.stringify(initial.props[k])) && JSON.stringify(final.cutout) === JSON.stringify(initial.cutout), 'положение, масштаб, опора, поворот и вырез не изменились')
  ok((await margins(source)).every(v => !v), 'исходное фото не затронуто')
  await h.snap('cropped')
  const pixels = await h.ev(() => {
    const { W, H, data } = window.__snaps.cut, out = window.__snaps.cropped.data
    let visible = 0, removed = 0, delta = 0, leak = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = ((H - y - 1) * W + x) * 4
      for (let j = i; j < i + 3; j++) {
        if (x > W * 0.22 && x < W * 0.84 && y > H * 0.16 && y < H * 0.80) {
          if (data[j] > 80) visible++
          delta = Math.max(delta, Math.abs(data[j] - out[j]))
        }
        if (x < W * 0.18 || y > H * 0.84) {
          if (data[j] > 80) removed++
          leak = Math.max(leak, out[j])
        }
      }
    }
    return { visible, removed, delta, leak }
  })
  // Полупиксельное поле по ширине исходного портрета и ещё один проход RGBA16F округляются на один уровень.
  ok(pixels.visible > 1000 && pixels.removed > 1000 && pixels.delta <= 1 && pixels.leak === 0, 'пиксели внутри стоят на месте, снаружи чёрный фон ' + JSON.stringify(pixels))
  await h.shot('v3-layer-crop-panel')
  await h.undo()
  ok((await margins(id)).every(v => v === 0), 'вся правка за один шаг отмены')
  await h.snap('undo')
  await h.same('cut', 'undo', 'отмена возвращает вырез')
  await h.ev(() => window.__history.redo())
  await enter()
  await page.locator('[data-crop-reset]').click()
  await page.keyboard.press('Escape')
  ok(String(await margins(id)) === String(crop) && await button.getAttribute('aria-pressed') === 'false', 'Esc отменяет черновик сброса')
  await h.reloadKeeps(0, 'кадрирование вырезанного слоя переживает перезагрузку')
  await h.select(id)
  await enter()
  await page.locator('[data-crop-reset]').click()
  await page.locator('[data-crop-apply]').click()
  ok((await margins(id)).every(v => v === 0), 'сброс и «Готово» возвращают полную область')
  await h.patch(id, { locked: true })
  await enter()
  ok(await button.isDisabled() && !await page.locator('[data-layer-crop]').count(), 'замок блокирует кнопку и Enter')

  section('Видео в папке, поворот, ключ под плейхедом и экспорт')
  await h.reset([360, 640])
  const video = await h.media(fixtures().video)
  await h.patch(video, { duration: 1 })
  await h.set(video, 'rotation', [0, 24, 0])
  await h.keys(video, 'cropRight', [[0, 0], [24, 0.1]])
  await page.keyboard.press('Meta+g')
  await h.select(video)
  await h.ev(() => window.__playback.seek(12 / 30))
  await h.wait(350)
  const left = await page.locator('[data-size-handle="-1,0"]').boundingBox()
  const right = await page.locator('[data-size-handle="1,0"]').boundingBox()
  await enter()
  const x = right.x + right.width / 2, y = right.y + right.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  // Проекция по X при повороте Y. Четверть ширины в плоскости слоя отличается от четверти на экране.
  const theta = 24 * Math.PI / 180, zoom = 640 * 50 / 36
  const screen = x => 0.5 + x * Math.cos(theta) * zoom / (zoom - x * 360 * Math.sin(theta))
  const target = await h.at(screen(0.5 - 0.2875), 0.5)
  await page.mouse.move(target.x, target.y, { steps: 8 })
  await page.mouse.up()
  await h.shot('v3-layer-crop-video')
  await button.click()
  const c = await h.clip(video), keys = c.props.cropRight.keys
  ok(c.parent && keys.length === 3 && keys[1].f === 12 && Math.abs(keys[1].v - 0.2875) * (right.x - left.x) <= 1 && keys[0].v === 0 && keys[2].v === 0.1, 'у повёрнутого слоя в папке отрезана четверть оставшейся ширины на кадре 12 ' + JSON.stringify(keys))
  await h.strip('v3-layer-crop-strip', [0, 4, 8, 12, 16, 20, 24, 28], { cols: 4, width: 140 })
  const mp4 = await exportTo(page, 'v3-layer-crop')
  const output = path.join(OUT, 'v3-layer-crop-export.png')
  exportFrame(mp4, 12, output)
  const psnr = psnrOf(await h.png('v3-layer-crop-preview', 12), output)
  ok(psnr > 30, 'кадр 12 в MP4 совпадает с превью с учётом сжатия H.264 и цветовой субдискретизации 4:2:0, PSNR ' + psnr)
})
