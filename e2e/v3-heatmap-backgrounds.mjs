/// Тепловая волна на фото и силуэте, фоны из шапки и все виды из карточек.
import path from 'node:path'
import { exportFrame, exportTo, psnrOf } from './lib.mjs'
import { ok, OUT, section, smoke } from './smoke.mjs'
import { writeStrip } from './strip.mjs'

await smoke(async h => {
  const { ev, page } = h
  const frames = [0, 15, 30, 45, 60, 75]
  const strip = name => h.strip('v3-' + name, frames, { cols: 3, width: 320 })
  const transparent = () => ev(() => window.__editor.getState().setProject({ background: 'transparent' }))
  const card = fx => page.locator(`[data-effect="${fx}"]`)
  const preset = async (fx, id) => {
    const tile = card(fx).locator(`[data-fx-preset-tile="${id}"]`)
    await tile.click()
    await page.mouse.move(10, 10)
    ok(await tile.getAttribute('aria-pressed') === 'true' && await tile.locator('img').evaluate(i => i.naturalWidth === 112), 'выбран пресет с миниатюрой ' + id)
  }
  section('Heatmap на фото')
  await h.reset([640, 360])
  const photo = await h.photo()
  await h.snap('original')
  await page.locator('[data-side-tab="effects"]').click()
  const toggle = page.locator('[data-fx-list-toggle]')
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
  await page.locator('[data-fx-search]').fill('heatmap')
  await page.locator('[data-fx-add="Тепловая волна"]').click()
  const heat = (await h.clip(photo)).effects[0].id
  const setHeat = values => h.fxSet(photo, 'heatmap', heat, values)
  await preset(heat, 'sepia')
  await preset(heat, 'default')
  await h.shot('v3-heatmap-panel')
  await strip('heatmap-photo')
  await h.snap('top', 0)
  await h.snap('bottom', 30)
  // У тёплой части палитры красный канал 255, у холодной до 50. Оставляем запас на смешение с соседними оттенками.
  const hot = async (frame, y) => (await h.px(frame, .5, y))[0]
  ok(await hot('top', .25) > 200 && await hot('bottom', .25) < 70 && await hot('top', .8) < 70 && await hot('bottom', .8) > 200, 'оранжевый фронт идёт сверху вниз за секунду')
  await h.snap('auto', 15)
  await setHeat({ source: 2 })
  await h.snap('photo', 15)
  await h.same('auto', 'photo', 'авто на фото использует изображение')
  await setHeat({ amount: 0 })
  await h.snap('neutral')
  await h.same('original', 'neutral', 'ноль сохраняет фото')
  await setHeat({ amount: 0.000001 })
  await h.snap('tiny')
  ok((await h.diff('original', 'tiny')).max <= 1, 'почти нулевая сила в пределах округления')
  await setHeat({ amount: 1, speed: 0, count: 1, back: [0, 1, 0, 1], c1: [0, 1, 0, 1] })
  await h.snap('green')
  ok((await h.px('green', .5, .5)).join() === '0,255,0,255', 'один зелёный цвет на такой же подложке')
  await ev(id => window.__effects.resetEffect(id, window.__editor.getState().clips[0].effects[0].id), photo)
  await h.stable(10)
  await h.reloadKeeps(10)

  section('Кромка и ореол')
  await h.reset([640, 360])
  await transparent()
  const square = await h.shape([1, 1, 1, 1], [144, 144], { rotation: [0, 0, 45] })
  const effect = await h.fx(square, 'heatmap', { source: 1 })
  await strip('heatmap-diamond')
  await h.snap('glow')
  ok((await h.px('glow', .68, .5))[3] === 255 && (await h.px('glow', .9, .5))[3] === 0, 'ореол выходит за ромб и гаснет до нуля')
  await h.fxSet(square, 'heatmap', effect, { outerGlow: 0 })
  await h.snap('cut')
  ok((await h.px('cut', .68, .5))[3] === 0 && (await h.px('cut', .5, .5))[3] === 255, 'без внешнего свечения виден только ромб')
  await h.fxSet(square, 'heatmap', effect, { innerGlow: 0, contour: 0 })
  await h.snap('cold')
  ok((await h.px('cold', .5, .5)).join() === '0,0,0,255', 'без нагрева силуэт имеет цвет фона')

  const gallery = [], chaosGallery = []
  for (const [type, presets] of [
    ['bgNeuroNoise', ['default', 'sensation', 'bloodstream', 'ghost', 'aurora', 'storm', 'sparks']],
    ['bgGrainGradient', ['default', 'wave', 'dots', 'truchet', 'ripple', 'blob', 'sphere']],
  ]) {
    const def = await h.fxDef(type)
    section(def.name)
    await h.reset([640, 360])
    await page.locator('[data-add-background]').click()
    await page.getByRole('button', { name: def.name, exact: true }).and(page.locator(':not([data-effects-panel] *)')).click()
    const id = await ev(() => window.__editor.getState().selection[0])
    const c = await h.clip(id), fx = c.effects[0].id
    const defaults = Object.fromEntries(def.params.map(p => [p.key, p.def]))
    const set = values => h.fxSet(id, type, fx, { ...defaults, ...values })
    ok(c.effects[0].type === type && c.props.size.v.join() === '640,360,0', 'фон во весь кадр из шапки')
    await h.shot('v3-' + type + '-panel')
    const row = key => card(fx).locator(`[data-prop="fx:${type}:${fx}.${key}"]`)
    const enter = async (key, value) => {
      await row(key).locator('[data-numfield]').click()
      await row(key).locator('input').fill(String(value))
      await page.keyboard.press('Enter')
    }
    const neuro = type === 'bgNeuroNoise'
    const initialChaos = neuro ? .6 : 0
    ok(c.props[`fx:${type}:${fx}.chaos`].v === initialChaos, 'начальное значение хаоса ' + initialChaos)
    await enter('scale', neuro ? 10 : 55)
    if (neuro) await h.snap('new', 15)
    await enter('chaos', 0)
    await h.snap('regular', 15)
    const capture = async label => chaosGallery.push({ png: await ev(() => window.__frame.framePng(15)), label: def.name + ' · ' + label })
    await capture('0%')
    ok(!await row('variant').count() && !await row('eddySize').count(), 'при нулевом хаосе дополнительные настройки скрыты')
    if (neuro) {
      // Основной период cos в первом шаге равен 2π. На 10% масштаба в кадре около 120 повторов.
      const correlation = name => ev(name => {
        const { W, H, data } = window.__snaps[name]
        const d = Math.round(H * .1 * 2 * Math.PI / 5.2)
        return [[d, 0], [0, d]].map(([dx, dy]) => {
          let n = 0, x = 0, y = 0, xx = 0, yy = 0, xy = 0
          for (let j = 0; j < H - dy; j++) for (let i = 0; i < W - dx; i++) {
            const a = data[(j * W + i) * 4 + 2], b = data[((j + dy) * W + i + dx) * 4 + 2]
            n++
            x += a; y += b; xy += a * b; xx += a * a; yy += b * b
          }
          return (xy - x * y / n) / Math.sqrt((xx - x * x / n) * (yy - y * y / n))
        })
      }, name)
      const before = await correlation('regular'), after = await correlation('new')
      ok(before.every((r, i) => r > .25 && Math.abs(after[i]) < r / 2), 'повтор по обеим осям ослаб минимум вдвое ' + JSON.stringify({ before, after }))
    }
    await enter('chaos', 60)
    await capture('60%')
    await enter('chaos', 80)
    await enter('eddySize', 72)
    await enter('variant', 13)
    await capture('80% · вариант 13')
    await h.shot('v3-' + type + '-chaos-panel')
    await strip(type + '-chaos')
    await h.snap('chaotic', 15)
    await enter('variant', 14)
    await h.snap('other', 15)
    await h.differs('chaotic', 'other', 'новый вариант перестраивает рисунок')
    await enter('variant', 13)
    await h.snap('again', 15)
    await h.same('chaotic', 'again', 'возврат номера восстанавливает рисунок')
    await enter('chaos', 0)
    await h.snap('restored', 15)
    await h.same('regular', 'restored', 'нулевой хаос отключает смещение при любом размере и варианте')
    await set({ speed: 0, chaos: .4, variant: 13, eddySize: .72 })
    await h.keys(id, `fx:${type}:${fx}.chaos`, [[0, 0], [30, .8]])
    await h.snap('keyed', 15)
    // lfAt привязывает ключи к целому кадру, поэтому на 15-м ровно половина.
    await h.fxSet(id, type, fx, { chaos: .4 })
    await h.snap('middle', 15)
    await h.same('keyed', 'middle', 'хаос по ключам проходит середину линейно')
    await set({ chaos: initialChaos })
    for (const [i, name] of presets.entries()) {
      await preset(fx, name)
      const png = await ev(() => window.__frame.framePng(15))
      gallery.push({ png, label: def.presets[i].label })
      if (type === 'bgGrainGradient') {
        const shape = (await h.clip(id)).props[`fx:${type}:${fx}.shape`].v
        ok(shape === [3, 0, 1, 2, 4, 5, 6][i], 'форма ' + name)
      }
    }
    await preset(fx, 'default')
    await strip(type)
    await h.stable(20)
    await set({ speed: 0 })
    await h.snap('a')
    await h.snap('b', 60)
    await h.same('a', 'b', 'скорость 0 останавливает движение')
    await h.keys(id, `fx:${type}:${fx}.speed`, [[0, 0], [30, 2]])
    await h.snap('accelerated', 30)
    // Кадр берётся на микросекунду позже метки. Разгон даёт 1 с плюс эта микросекунда на двойной скорости.
    await set({ speed: 1.000002 / 1.000001 })
    await h.snap('steady', 30)
    await h.same('accelerated', 'steady', 'линейный разгон от 0 до 2 даёт за секунду фазу 1')
    await transparent()
    await set({ amount: 0 })
    await h.snap('clear')
    ok((await h.px('clear', .5, .5))[3] === 0, 'нулевая сила фона прозрачна')
    await set({ amount: .01 })
    await h.snap('weak')
    ok(Math.abs((await h.px('weak', .5, .5))[3] - 2.55) < 1, 'при силе 1% альфа равна 1%')
    if (type === 'bgGrainGradient') {
      await set({ shape: 6, scale: .5, back: [0, 0, 0, 0], count: 1, c1: [1, 1, 1, 1], intensity: 0, noise: 0, speed: 0 })
      await h.snap('sphere')
      ok((await h.px('sphere', .5, .31))[3] === 255 && (await h.px('sphere', .5, .22))[3] === 0, 'сфера радиусом 90 px, снаружи прозрачно')
    } else {
      const red = [1, 0, 0, 1]
      await set({ c1: red, c2: red, c3: red })
      await h.snap('red')
      ok((await h.px('red', .5, .5)).join() === '255,0,0,255', 'все три участка окрашены красным')
    }
    await set({})
    await h.reloadKeeps(20)
    await set({ chaos: .8, eddySize: .72, variant: 13 })
    await h.reloadKeeps(20, 'хаос и номер варианта сохраняются')
  }
  await writeStrip(page, path.join(OUT, 'v3-flow-chaos.png'), chaosGallery, { cols: 3, width: 400 })
  await writeStrip(page, path.join(OUT, 'v3-flow-presets.png'), gallery, { cols: 3, width: 320 })

  section('Вертикальный кадр')
  await h.reset([360, 640])
  const portrait = await h.shape([0, 0, 0, 0], [360, 640])
  const gradient = await h.fx(portrait, 'bgGrainGradient', { intensity: 0, noise: 0 })
  await h.snap('corners')
  const blue = async (x, y) => (await h.px('corners', x, y))[2]
  ok(await blue(.9, .1) === 255 && await blue(.1, .9) === 255 && await blue(.1, .1) === 0 && await blue(.9, .9) === 0, 'два синих угла по диагонали, противоположные чёрные')
  await h.fxSet(portrait, 'bgGrainGradient', gradient, { intensity: .5, noise: .25 })
  await h.png('v3-flow-portrait')
  await h.patch(portrait, { duration: 3602 })
  await h.snap('long', 3600 * 30)
  // Остаток может достигать 20π. За 10 секунд до него можно дойти со скоростью в пределах шкалы.
  await h.fxSet(portrait, 'bgGrainGradient', gradient, { speed: (3600.000001 % (20 * Math.PI)) / 10.000001 })
  await h.snap('short', 300)
  await h.same('long', 'short', 'через час фаза совпадает с остатком по периоду')

  section('Геометрия трёх эффектов в 4K')
  await h.reset([1920, 1080])
  const full = await h.shape([0, 0, 0, 1], [1920, 1080])
  await h.fx(full, 'bgGrainGradient', { shape: 4, noise: 0, intensity: 0, chaos: .75 })
  await h.fx(full, 'bgNeuroNoise', { amount: .55 })
  const logo = await h.shape([1, 1, 1, 1], [480, 480], { rotation: [0, 0, 45] })
  await h.fx(logo, 'heatmap')
  await h.snap('hd', 15)
  await ev(() => window.__editor.getState().setProject({ quality: 2 }))
  await h.snap('uhd', 15)
  const quality = await ev(() => {
    const { hd, uhd } = window.__snaps
    let mse = 0
    for (let y = 0; y < hd.H; y++) for (let x = 0; x < hd.W; x++) for (let c = 0; c < 3; c++) {
      const i = (2 * y * uhd.W + 2 * x) * 4 + c, j = i + uhd.W * 4
      const avg = (uhd.data[i] + uhd.data[i + 4] + uhd.data[j] + uhd.data[j + 4]) / 4
      mse += (avg - hd.data[(y * hd.W + x) * 4 + c]) ** 2
    }
    return { width: uhd.W, height: uhd.H, rms: Math.sqrt(mse / (hd.W * hd.H * 3)) }
  })
  // Разные сетки сглаживания тонких нитей и контура. Как в v2-thermal, предел соответствует PSNR 38 дБ.
  ok(quality.width === 3840 && quality.height === 2160 && quality.rms < 3.2, 'после уменьшения 4K ошибка ' + quality.rms.toFixed(2) + ' уровня')

  section('Экспорт трёх эффектов вместе')
  await h.reset([640, 360])
  const base = await h.shape([0, 0, 0, 1], [640, 360])
  await h.fx(base, 'bgGrainGradient', { noise: 0, intensity: 0, chaos: .6 })
  await h.fx(base, 'bgNeuroNoise', { amount: .5 })
  const text = await h.text('X')
  await h.fx(text, 'heatmap')
  for (const id of [base, text]) await h.patch(id, { duration: 1 })
  const preview = await h.png('v3-flow-preview', 15)
  const video = await exportTo(page, 'v3-flow')
  const output = path.join(OUT, 'v3-flow-export.png')
  exportFrame(video, 15, output)
  const psnr = psnrOf(preview, output)
  ok(psnr >= 34, 'превью и MP4, PSNR ' + psnr.toFixed(2) + ' дБ')
})
