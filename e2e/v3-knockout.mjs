/// Два самостоятельных текста и численная проверка радиуса на фигурах.
import { ok, smoke, OUT } from './smoke.mjs'
import { exportFrame, exportTo, hookPng, psnrOf } from './lib.mjs'

await smoke(async h => {
  const { page } = h
  const picker = page.locator('[data-outline-target]')
  const add = async id => {
    await h.select(id)
    await page.keyboard.press('Meta+KeyE')
    await page.locator('[data-fx-picker-search]').fill('Прозрачная обводка')
    await page.locator('[data-fx-pick="Прозрачная обводка"]').first().click()
    await picker.waitFor()
    return 'fx:knockout:' + (await h.clip(id)).effects.find(e => e.type === 'knockout').id + '.width'
  }
  await h.reset([960, 540])
  await h.photo()
  await h.snap('photo')
  const title = await h.text('ЛЕТО', { position: [480, 210, 0], fontSize: 220 }, { fontFamily: 'Onest', fontWeight: 900 })
  const id = await h.text('в городе', { position: [480, 312, 0], fontSize: 178, textColor: [1,220/255,99/255,1] }, { fontFamily: 'Caveat', fontWeight: 700 })
  await h.snap('closed')
  const path = await add(id)
  ok(await page.locator('[data-disclosure="Пары шрифтов"]').count() === 0, 'у обычного текста нет пар')
  const track = (await h.clip(title)).track
  ok(await picker.inputValue() === '', 'изначально все слои ниже')
  await h.wait(350)
  await picker.selectOption(track)
  ok((await h.clip(id)).effects[0].data === track, 'выбран отдельный текстовый слой')
  await h.shot('v3-knockout-panel')
  await h.snap('open')
  await h.ev(() => window.__history.undo())
  ok(await picker.inputValue() === '', 'выбор цели отменяется одним шагом')
  await h.ev(() => window.__history.redo())
  await h.keys(id, path, [[0, 0], [30, 12]])
  await h.snap('zero')
  await h.same('zero', 'closed', 'нулевая толщина до байта равна сцене без эффекта')
  const pixels = await h.ev(() => {
    const { closed, open, photo } = window.__snaps
    let cut = 0, signature = 0
    for (let i = 0; i < closed.data.length; i += 4) {
      const match = (a, b) => [0,1,2].every(k => a.data[i+k] === b.data[i+k])
      if ([0,1,2].every(k => closed.data[i+k] === 255) && !match(closed, photo) && match(open, photo)) cut++
      if ([255,220,99].every((v,k) => open.data[i+k] === v) && match(open, closed)) signature++
    }
    return { cut, signature }
  })
  ok(pixels.cut > 0, 'на месте белых букв исходные пиксели фото до байта — ' + pixels.cut)
  ok(pixels.signature > 0, 'заливка подписи #ffdc63 не меняется вместе с просветом')
  await h.strip('v3-knockout', [0, 10, 20, 30])
  await h.stable(15)
  await h.reloadKeeps(15)
  const ref = OUT + '/v3-knockout-reference.png', mp4 = OUT + '/v3-knockout-export.png'
  await hookPng(page, 30, ref)
  exportFrame(await exportTo(page, 'v3-knockout'), 30, mp4)
  // Потери H.264 и субдискретизация 4:2:0 на контрастных цветных границах.
  ok(psnrOf(ref, mp4) > 32, 'кадр экспорта совпадает с превью после кодирования')
  await h.reset([400, 240])
  await h.ev(() => window.__editor.getState().setProject({ background: 'transparent' }))
  await h.shape([1,0,0,1], [400,240])
  const middle = await h.shape([0,1,0,1], [300,180])
  const front = await h.shape([0,0,1,1], [100,100])
  const width = await add(front)
  const pixel = (x, y = 120) => h.px('a', x/399, y/239)
  await h.snap('a')
  ok((await pixel(249)).join() === '0,0,255,255', 'сам верхний слой видим')
  ok((await pixel(250))[3] === 0 && (await pixel(257))[3] === 0, 'первые и последние пиксели обводки прозрачны')
  ok((await pixel(258)).join() === '0,255,0,255', 'за 8 пикселями слой цел')
  await picker.selectOption((await h.clip(middle)).track)
  await h.snap('a')
  ok((await pixel(254)).join() === '255,0,0,255', 'вырезана только зелёная фигура, видна красная')
  await h.set(front, width, 16)
  await h.snap('a')
  ok((await pixel(265)).join() === '255,0,0,255' && (await pixel(266)).join() === '0,255,0,255', 'радиус 16 в координатах проекта')
  await h.set(front, width.replace('.width', '.amount'), 0.5)
  await h.snap('a')
  const mid = await pixel(255)
  ok(mid.every((v,i) => Math.abs(v - [127.5,127.5,0,255][i]) <= 1), 'половина силы даёт смесь 50/50 с округлением')
  await h.set(front, width.replace('.width', '.amount'), 1)
  await h.set(front, 'opacity', 0.25)
  await h.snap('a')
  ok((await pixel(255)).every((v,i) => Math.abs(v - [63.75,191.25,0,255][i]) <= 1), 'затухание слоя до 25% ослабляет контур до 25%')
  await h.set(front, 'opacity', 1)
  await h.patch(front, { hidden: true })
  await h.snap('a')
  ok((await pixel(255)).join() === '0,255,0,255', 'скрытый источник не режет')
  await h.patch(front, { hidden: false })
  const copies = await h.ev(ids => window.__edit.duplicateClips(ids), [middle, front])
  ok((await h.clip(copies[1])).effects[0].data === (await h.clip(copies[0])).track, 'оба слоя скопированы со связью между копиями')
  await h.ev(ids => window.__editor.setState(s => ({ clips: s.clips.filter(c => !ids.includes(c.id)) })), copies)
  await h.ev(id => window.__cuts.splitClip(id, 2), middle)
  await h.snap('a', 65)
  ok((await pixel(255)).join() === '255,0,0,255', 'после разреза вторая часть остаётся целью')
  await h.select([middle, front])
  const group = await h.ev(() => window.__groups.groupSelection())
  ok(!!group && (await h.clip(front)).effects[0].data === (await h.clip(middle)).track, 'совместный перенос в папку следует за новой строкой')
  await h.snap('a')
  ok((await pixel(255)).join() === '255,0,0,255', 'контур внутри папки открывает фон')
})
