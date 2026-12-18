/// Лучи из меню «Фон», настройка на холсте, цвет и прозрачность, движение и рендер.
import path from 'node:path'
import { exportFrame, exportTo, psnrOf } from './lib.mjs'
import { ok, OUT, section, smoke } from './smoke.mjs'
import { writeStrip } from './strip.mjs'

await smoke(async h => {
  const { ev, page } = h
  await h.reset([640, 400])
  const type = 'bgSunburst'
  section('Добавление и настройка на холсте')
  await page.locator('[data-add-background]').click()
  await page.getByRole('button', { name: 'Лучи · Sunburst', exact: true }).and(page.locator(':not([data-effects-panel] *)')).click()
  const id = await ev(() => window.__editor.getState().selection[0])
  const clip = await h.clip(id)
  const fx = clip.effects[0].id
  const card = page.locator(`[data-effect="${fx}"]`)
  const prop = key => `fx:${type}:${fx}.${key}`
  const val = async key => (await h.clip(id)).props[prop(key)].v
  const def = await h.fxDef(type)
  const defaults = Object.fromEntries(def.params.map(p => [p.key, p.def]))
  const set = values => h.fxSet(id, type, fx, { ...defaults, ...values })
  ok(clip.effects[0].type === type && clip.props.size.v.join() === '640,400,0', 'из шапки добавились лучи на весь кадр')
  await card.locator(`[data-fx-canvas="${fx}"]`).click()
  await h.clickAt(.3, .4)
  const cx = await val('cx'), cy = await val('cy')
  ok(Math.abs(cx - .3) * 640 < 1 && Math.abs(cy - .4) * 400 < 1, `центр лучей поставлен мышью (${cx}, ${cy})`)
  await page.keyboard.press('Escape')
  const back = card.locator(`[data-prop="${prop('back')}"] [role=switch]`)
  await back.click()
  ok(await val('back') === 0 && !await card.locator(`[data-prop="${prop('c1')}"]`).count(), 'подложка отключается вместе с её настройками')
  await back.click()
  await card.locator('[data-color-dice="palette"]').click()
  ok((await val('c1')).join() !== defaults.c1.join() && (await val('c3')).join() !== defaults.c3.join(), 'палитра меняет цвета фона и лучей')
  const tiles = card.locator('[data-fx-preset-tile]')
  const choose = async tile => {
    await tile.click()
    await page.mouse.move(20, 20)
  }
  const gallery = []
  for (const [i, preset] of def.presets.entries()) {
    await choose(tiles.nth(i))
    const png = await ev(() => window.__frame.framePng(0))
    gallery.push({ png, label: preset.label })
    ok(await val('count') === (preset.values.count ?? defaults.count) && await tiles.nth(i).getAttribute('aria-pressed') === 'true', 'пресет «' + preset.label + '»')
  }
  await writeStrip(page, path.join(OUT, 'v3-sunburst-presets.png'), gallery, { cols: 4, width: 300 })
  await choose(card.locator('[data-fx-preset-tile="electric"]'))
  await h.wait(200)
  await h.shot('v3-sunburst-panel')
  await h.strip('v3-sunburst-motion', [0, 5, 10, 15, 20, 25, 30, 35], { cols: 4, width: 300 })

  section('Геометрия, цвета и альфа')
  await ev(() => window.__editor.getState().setProject({ background: 'transparent' }))
  const plain = { count: 8, width: .5, spin: 0, back: 0, grain: 0, mode: 0, c3: [1, 0, 0, 1] }
  const pixel = (frame, degrees, radius = 150) => {
    const a = degrees * Math.PI / 180
    return h.px(frame, .5 + Math.cos(a) * radius / 640, .5 + Math.sin(a) * radius / 400)
  }
  await set(plain)
  await h.snap('rays')
  const ring = await ev(() => {
    const { data, W, H } = window.__snaps.rays
    return Array.from({ length: 360 }, (_, deg) => {
      const a = deg * Math.PI / 180
      const x = Math.floor(W / 2 + 150 * Math.cos(a)), y = Math.floor(H / 2 + 150 * Math.sin(a))
      return data[(y * W + x) * 4 + 3] > 127
    })
  })
  ok(ring.filter((on, i) => on && !ring[(i + 359) % 360]).length === 8 && Math.abs(ring.filter(Boolean).length - 180) <= 4, '8 лучей занимают половину окружности с точностью до 4°')
  ok((await pixel('rays', 180)).join() === '255,0,0,255' && (await pixel('rays', 22.5))[3] === 0, 'на стыке углов красный луч, в просвете нулевая альфа')
  const blue = [0, 0, 1, 1]
  await set({ ...plain, back: 1, c1: blue, c2: blue, mode: 2, c4: [0, 1, 0, 1], hole: .1 })
  await h.snap('alternate')
  ok((await pixel('alternate', 0)).join() === '255,0,0,255' && (await pixel('alternate', 45)).join() === '0,255,0,255', 'соседние лучи красный и зелёный')
  ok((await pixel('alternate', 22.5)).join() === '0,0,255,255' && (await pixel('alternate', 0, 0)).join() === '0,0,255,255', 'сквозь щели и центр видна синяя подложка')
  await set({ ...plain, rotation: 12, width: .2 })
  await h.snap('clockwise')
  ok((await pixel('clockwise', 12))[3] === 255 && (await pixel('clockwise', -12))[3] === 0, 'положительный угол поворачивает по часовой стрелке')
  await h.patch(id, { fxOn: false })
  await h.snap('disabled')
  await h.patch(id, { fxOn: true })
  await set({ ...plain, amount: 0 })
  await h.snap('neutral')
  await h.same('disabled', 'neutral', 'нулевая сила нейтральна')
  await set({ ...plain, amount: .01 })
  await h.snap('weak')
  ok(Math.abs((await pixel('weak', 0))[3] - 2.55) < 1 && (await pixel('weak', 22.5))[3] === 0, 'при силе 1% альфа луча равна 1%, просвет пуст')

  section('Анимация, сохранение, экспорт')
  await set(plain)
  await h.keys(id, prop('spin'), [[0, 0], [30, 45]])
  await h.snap('keyed', 30)
  // framePixels берёт кадр чуть правее его начала. За эту долю секунды скорость уже постоянна.
  const sampleTime = await ev(async () => (await import('/src/lib/timecode.ts')).renderTime(1, 30))
  await set({ ...plain, rotation: 22.5 + 45 * (sampleTime - 1) })
  await h.snap('turned', 30)
  await h.same('keyed', 'turned', 'разгон от 0 до 45°/с за секунду даёт поворот на 22,5°')
  await set({ ...plain, spin: -90 })
  await h.patch(id, { duration: 3602 })
  await h.snap('first')
  await h.snap('hour', 3600 * 30)
  await h.same('first', 'hour', 'точный оборот и через час')
  await h.patch(id, { duration: 5 })
  for (const param of ['pulse', 'glow', 'wave', 'cycle']) {
    await set({ spin: 0, mode: 3, [param]: .5 })
    await h.moves(0, 15, 'анимация без вращения — ' + param)
  }
  await ev(() => window.__editor.getState().setProject({ background: '#000000' }))
  await choose(card.locator('[data-fx-preset-tile="dawn"]'))
  await h.stable(15)
  await h.reloadKeeps(15)
  await h.patch(id, { duration: 1 })
  const preview = await h.png('v3-sunburst-preview', 15)
  const video = await exportTo(page, 'v3-sunburst')
  const output = path.join(OUT, 'v3-sunburst-export.png')
  exportFrame(video, 15, output)
  const psnr = psnrOf(preview, output)
  ok(psnr >= 34, `превью и кадр MP4 «Рассвет», PSNR ${psnr.toFixed(2)} дБ`)
})
