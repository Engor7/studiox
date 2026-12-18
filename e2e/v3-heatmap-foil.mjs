/// Плавность тепловой волны и фольга на фото и буквах.
import path from 'node:path'
import { exportFrame, exportTo, psnrOf } from './lib.mjs'
import { ok, OUT, section, smoke } from './smoke.mjs'
import { writeStrip } from './strip.mjs'

await smoke(async h => {
  const { ev, page } = h
  const frames = [0, 15, 30, 45, 60, 75]
  const strip = name => h.strip('v3-' + name, frames, { cols: 3, width: 320 })
  const transparent = () => ev(() => window.__editor.getState().setProject({ background: 'transparent' }))
  const capture = async (label, frame = 15) => ({ label, png: await ev(n => window.__frame.framePng(n), frame) })
  const add = async (id, name) => {
    await h.select(id)
    await page.locator('[data-side-tab="effects"]').click()
    const toggle = page.locator('[data-fx-list-toggle]')
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click()
    await page.locator('[data-fx-search]').fill(name)
    await page.locator(`[data-fx-add="${name}"]`).click()
    return (await h.clip(id)).effects[0].id
  }

  section('Плавность на силуэте')
  await h.reset([720, 640])
  const rect = await h.shape([1, 1, 1, 1], [720, 640])
  const heat = await add(rect, 'Тепловая волна')
  const setHeat = values => h.fxSet(rect, 'heatmap', heat, values)
  const smoothPath = `fx:heatmap:${heat}.smoothness`
  await setHeat({ source: 1, innerGlow: .9, scale: .62, angle: 14, speed: 0.94 })
  const after = await capture('Плавность 100%', 18)
  const field = page.locator(`[data-effect="${heat}"] [data-prop="${smoothPath}"]`)
  await field.locator('[data-numfield]').click()
  await field.locator('input').fill('0')
  await page.keyboard.press('Enter')
  ok((await h.clip(rect)).props[smoothPath].v === 0, 'в карточке включается прежняя палитра')
  const before = await capture('Плавность 0%', 18)
  await h.undo()
  ok((await h.clip(rect)).props[smoothPath].v === 1, 'одна отмена возвращает плавный переход')
  await writeStrip(page, path.join(OUT, 'v3-heat-smooth.png'), [before, after], { cols: 2, width: 540 })
  await h.shot('v3-heat-smooth-panel')

  section('Равномерная шкала серого')
  const gray = v => [v, v, v, 1]
  await setHeat({ source: 2, innerGlow: 0, outerGlow: 0, contour: 0, speed: 0, scale: 1, angle: 0,
    count: 4, back: gray(0), c1: gray(.25), c2: gray(.5), c3: gray(.75), c4: gray(1) })
  await h.keys(rect, smoothPath, [[0, 0], [30, 1]])
  for (const n of [0, 15, 30]) {
    await h.snap('ramp', n)
    // На равномерной палитре сплайн точно воспроизводит линейную функцию яркости.
    const rms = await ev(n => {
      const { W, H, data } = window.__snaps.ramp
      let err = 0
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const phase = ((y + .5) / H - .5) * 3.3 + 1.1 + .28 * Math.sin((x + .5 - W / 2) / H * 2.4 - .55)
        const heat = .19 + .64 * (.5 + .5 * Math.cos(phase)) ** 2
        const f = heat * 4 % 1
        const old = heat + (f * f * (3 - 2 * f) - f) / 4
        const expected = old + (heat - old) * n / 30
        err += (data[((H - y - 1) * W + x) * 4] - expected * 255) ** 2
      }
      return Math.sqrt(err / (W * H))
    }, n)
    ok(rms < 1, `плавность ${n / 30} по ключам, ошибка ${rms.toFixed(2)} уровня`)
  }
  await h.reloadKeeps(15)

  section('Меню фонов')
  await page.locator('[data-add-background]').click()
  const item = name => page.getByRole('button', { name, exact: true }).and(page.locator(':not([data-effects-panel] *)'))
  await item('Нейрошум').waitFor()
  ok(!await item('Северное сияние').count() && !await h.fxDef('bgAurora'), 'удалённого фона нет в меню и реестре')
  await h.shot('v3-background-menu')
  await page.keyboard.press('Escape')

  section('Фольга на фото')
  await h.reset([640, 360])
  await transparent()
  const gallery = []
  const photo = await h.photo()
  await h.snap('original')
  const fx = await add(photo, 'Фольга')
  const set = values => h.fxSet(photo, 'foil', fx, values)
  for (const preset of ['gold', 'chrome', 'pearl', 'default']) {
    const tile = page.locator(`[data-effect="${fx}"] [data-fx-preset-tile="${preset}"]`)
    await tile.click()
    await page.mouse.move(10, 10)
    ok(await tile.getAttribute('aria-pressed') === 'true' && await tile.locator('img').evaluate(i => i.naturalWidth === 112), 'выбран пресет с миниатюрой ' + preset)
    gallery.push(await capture(await tile.innerText()))
  }
  await h.shot('v3-foil-panel')
  await strip('foil')
  await h.stable(15)
  // У фольги за 5π блик проходит три периода, радуга пять.
  const period = 5 * Math.PI
  await h.patch(photo, { duration: 3602 })
  await h.snap('hour', 3600 * 30)
  await set({ speed: (3600.000001 % period) / 10.000001 })
  await h.snap('wrapped', 300)
  await h.same('hour', 'wrapped', 'фаза через час совпадает с остатком по периоду')
  await h.patch(photo, { duration: 4 })
  await set({ speed: 0 })
  await h.snap('stop')
  await h.snap('later', 51)
  await h.same('stop', 'later', 'остановка движения')
  await set({ amount: 0 })
  await h.snap('off')
  await h.same('off', 'original', 'нулевая сила фольги сохраняет фото')
  await set({ amount: .000001 })
  await h.snap('tiny')
  ok((await h.diff('tiny', 'off')).max <= 1, 'малая сила в пределах округления')
  await set({ amount: 1, speed: 1 })
  await h.reloadKeeps(15)
  await writeStrip(page, path.join(OUT, 'v3-foil-presets.png'), gallery, { cols: 2, width: 460 })

  section('Загрузка старого слоя')
  const old = await h.clip(photo)
  const legacy = 'fx:bgAurora:old.speed'
  await h.patch(photo, {
    effects: [{ type: 'bgAurora', id: 'old', enabled: true }, ...old.effects],
    props: { ...old.props, [legacy]: { v: 1, keys: [] } },
  })
  await h.reloadKeeps(15, 'загрузка старого слоя сохраняет кадр с фольгой')
  const restored = await h.clip(photo)
  ok(restored.effects.length === 1 && restored.effects[0].id === fx && !(legacy in restored.props), 'сняты только удалённый эффект и его настройки')

  section('Тиснение на тексте')
  await h.reset([640, 360])
  await transparent()
  const title = await h.text('ПОЛЮС', { fontSize: 136 }, { fontWeight: 900 })
  await h.snap('letters')
  const metal = await h.fx(title, 'foil')
  await h.snap('emboss')
  ok(await ev(() => {
    const { letters, emboss } = window.__snaps
    return letters.data.every((v, i) => i % 4 !== 3 || v === emboss.data[i])
  }), 'альфа каждой буквы сохраняется')
  await h.fxSet(title, 'foil', metal, { relief: 0 })
  await h.snap('flat')
  await h.differs('flat', 'emboss', 'тиснение меняет кромки букв', 1000)
  await h.fxSet(title, 'foil', metal, { relief: .62 })
  await strip('foil-title')

  section('Качество 4K')
  await h.reset([1920, 1080])
  const gradient = await h.shape([0, 0, 0, 0], [1920, 1080])
  await h.fx(gradient, 'bgGrainGradient', { chaos: .35, noise: 0, intensity: 0 })
  const mark = await h.shape([1, 1, 1, 1], [480, 480], { rotation: [0, 0, 45] })
  await h.fx(mark, 'foil')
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
  // Разные сетки сглаживания контура и бликов. Как в v2-thermal, предел соответствует PSNR 38 дБ.
  ok(quality.width === 3840 && quality.height === 2160 && quality.rms < 3.2, 'после уменьшения 4K ошибка ' + quality.rms.toFixed(2) + ' уровня')

  section('Экспорт')
  await h.reset([640, 360])
  const base = await h.shape([0, 0, 0, 0], [640, 360])
  await h.fx(base, 'bgGrainGradient', { noise: 0, intensity: 0 })
  const text = await h.text('ПОЛЮС', { fontSize: 132 }, { fontWeight: 900 })
  await h.fx(text, 'foil')
  for (const id of [base, text]) await h.patch(id, { duration: 1 })
  const preview = await h.png('v3-heatmap-foil-preview', 15)
  const video = await exportTo(page, 'v3-heatmap-foil')
  const output = path.join(OUT, 'v3-heatmap-foil-export.png')
  exportFrame(video, 15, output)
  const psnr = psnrOf(preview, output)
  // При 4:2:0 на контрастных краях глифов теряется цвет. 34 дБ ограничивает RMS пятью уровнями.
  ok(psnr >= 34, 'превью и MP4, PSNR ' + psnr.toFixed(2) + ' дБ')
})
