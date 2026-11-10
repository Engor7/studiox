// Процентные числа: мелкие движения указателя, смена направления, модификаторы, ввод и история.
import fs from 'node:fs'
import nodePath from 'node:path'
import { finish, importFile, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
try {
  const { id, fx } = await ev(() => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], selection: [], fxEdit: null, maskSel: null, rowView: {}, graphOpen: false })
    S.getState().setProject({ width: 640, height: 360, quality: 1, fps: 30, background: '#000000', motionBlur: false })
    const c = window.__project.newShapeClip(S.getState().project, 0, { duration: 2 }, { size: [480, 280, 0], fill: [1, 1, 1, 1], strokeWidth: 0 })
    S.getState().addClip(c); S.getState().setSelection([c.id])
    const fx = window.__effects.addEffect(c.id, 'radialBlur')
    window.__playback.seek(0)
    return { id: c.id, fx }
  })
  const path = (key) => `fx:radialBlur:${fx}.${key}`
  const field = (key) => page.locator(`aside [data-prop="${path(key)}"] [data-numfield]`)
  const set = (key, v) => ev(({ id, path, v }) => window.__keys.writeProp(id, path, v), { id, path: path(key), v })
  const value = (key) => ev(({ id, path }) => window.__editor.getState().clips.find((c) => c.id === id).props[path].v, { id, path: path(key) })
  const start = async (key) => {
    await field(key).scrollIntoViewIfNeeded()
    const b = await field(key).boundingBox(), p = [b.x + b.width / 2, b.y + b.height / 2]
    await page.mouse.move(...p); await page.mouse.down()
    return p
  }
  const drag = async (key, dx, modifiers = []) => {
    for (const mod of modifiers) await page.keyboard.down(mod)
    const p = await start(key)
    await page.mouse.move(p[0] + dx, p[1], { steps: Math.max(1, Math.ceil(Math.abs(dx))) })
    await page.mouse.up()
    for (const mod of modifiers) await page.keyboard.up(mod)
  }
  // До исправления этот же жест воспроизводит скачок 30 → 100%.
  section('Процентные поля: 4 пикселя = 2 процентных пункта')
  await set('zoom', 0.3)
  await drag('zoom', 4)
  ok(Math.abs(await value('zoom') - 0.32) < 1e-9, `Лучи: 30% + 4 px = 32%, получено ${await value('zoom') * 100}%`)
  for (const name of ['Центр', 'Лучи света']) {
    const group = page.locator(`[data-effect="${fx}"] [data-subgroup="${name}"] > button`)
    if (await group.getAttribute('aria-expanded') === 'false') await group.click()
  }
  for (const key of ['cx', 'cy', 'decay', 'clear', 'clearSoft', 'glow', 'thresh', 'chroma']) {
    await set(key, 0.5); await drag(key, 4)
    ok(Math.abs(await value(key) - 0.52) < 1e-9, `${key}: 50% + 4 px = 52%, получено ${await value(key) * 100}%`)
  }

  section('Один жест: мелкие движения в обе стороны и отпускание вне поля')
  await set('zoom', 0.5)
  const p = await start('zoom'), got = []
  for (const dx of [2, 3, 4, 3, 2, 0, -2, -3, -4, -3, 0]) {
    await page.mouse.move(p[0] + dx, p[1]); got.push([dx, await value('zoom')])
  }
  await page.mouse.move(p[0], p[1] - 200); await page.mouse.up()
  ok(got.every(([dx, v]) => Math.abs(v - (0.5 + dx * 0.005)) < 1e-9), `каждый отсчёт равен 50% + dx·0,5%: ${JSON.stringify(got)}`)
  ok(Math.abs(await value('zoom') - 0.5) < 1e-9, 'возврат указателя возвращает 50%, отпускание вне поля сохраняет число')
  await page.mouse.move(p[0] + 50, p[1])
  ok(Math.abs(await value('zoom') - 0.5) < 1e-9, 'после отпускания указателя значение не меняется')

  for (const [mods, delta] of [[['Meta'], 0.002], [['Control'], 0.002], [['Shift'], 0.2], [['Shift', 'Meta'], 0.02]]) {
    await set('zoom', 0.5); await drag('zoom', 4, mods)
    ok(Math.abs(await value('zoom') - (0.5 + delta)) < 1e-9, `${mods.join('+')}: точное значение ${(0.5 + delta) * 100}%`)
  }
  for (const [base, dx, expected] of [[0.99, 8, 1], [0.01, -8, 0]]) {
    await set('zoom', base); await drag('zoom', dx)
    ok(await value('zoom') === expected, `граница ${expected * 100}% соблюдается`)
  }

  section('Ввод, история, ключи и сохранение')
  await field('zoom').click()
  const input = page.locator(`aside [data-prop="${path('zoom')}"] input`)
  await input.fill('42,5'); await page.keyboard.press('Enter')
  ok(Math.abs(await value('zoom') - 0.425) < 1e-9, 'клик и ввод 42,5% с запятой работают')
  await ev(() => window.__history.checkpoint())
  await drag('zoom', 10)
  ok(Math.abs(await value('zoom') - 0.475) < 1e-9, 'перетаскивание после ввода: 47,5%')
  await ev(() => { window.__history.checkpoint(); window.__history.undo() })
  ok(Math.abs(await value('zoom') - 0.425) < 1e-9, 'одна отмена возвращает значение до всего жеста')
  await ev(({ id, path }) => { window.__keys.toggleAnim(id, path); window.__playback.seek(0.5) }, { id, path: path('zoom') })
  await drag('zoom', 6)
  const keys = await ev(({ id, path }) => window.__editor.getState().clips.find((c) => c.id === id).props[path].keys, { id, path: path('zoom') })
  ok(keys.map((k) => k.f).join() === '0,15' && Math.abs(keys[1].v - 0.455) < 1e-9, 'при секундомере жест ставит ключ 45,5% на кадре 15')
  await shot('v2-06d-number-drag')
  await ev(() => window.__persist.flush())
  await page.reload(); await page.waitForFunction(() => !!window.__editor && window.__editor.getState().clips.length > 0)
  const persisted = await ev(({ id, path }) => window.__editor.getState().clips.find((c) => c.id === id).props[path].keys, { id, path: path('zoom') })
  ok(JSON.stringify(persisted) === JSON.stringify(keys), 'перезагрузка сохраняет точные значения ключей')
  section('Пресеты: лучи, по кругу, спираль')
  await ev(({ id, fx }) => {
    const S = window.__editor, c = S.getState().clips.find((c) => c.id === id)
    S.getState().updateClip(id, { props: { ...c.props, [`fx:radialBlur:${fx}.zoom`]: { v: 0.3, keys: [] }, [`fx:radialBlur:${fx}.spin`]: { v: 0, keys: [] } } })
    S.getState().setSelection([id]); window.__playback.seek(0)
  }, { id, fx })
  const preset = page.locator(`[data-fx-preset="${fx}"]`)
  ok(await preset.inputValue() === '0' && (await preset.locator('option').allTextContents()).join() === 'Лучи,По кругу,Спираль', 'вверху карточки три понятных варианта, новый эффект — Лучи')
  await ev(() => window.__history.checkpoint())
  await preset.selectOption('1')
  const spin = await value('spin')
  ok(await value('zoom') === 0 && spin === 60, '«По кругу»: только круговой след 60°, лучей нет')
  await ev(() => { window.__history.checkpoint(); window.__history.undo() })
  ok(await value('zoom') === 0.3 && await value('spin') === 0, 'выбор кругового варианта отменяется одним шагом')
  await preset.selectOption('2')
  ok(await value('zoom') === 0.3 && await value('spin') === 30, '«Спираль»: лучи и круговой след вместе')

  section('Полный оборот 360°: кольцо из точки и запас прозрачного слоя')
  const dot = nodePath.join(OUT, 'v2-06d-circle-dot.png')
  const b64 = await ev(async () => {
    const cv = new OffscreenCanvas(640, 360), g = cv.getContext('2d')
    g.fillStyle = '#000'; g.fillRect(0, 0, 640, 360)
    g.fillStyle = '#fff'; g.fillRect(440, 180, 1, 1)
    const b = new Uint8Array(await (await cv.convertToBlob({ type: 'image/png' })).arrayBuffer())
    let text = ''; for (const v of b) text += String.fromCharCode(v)
    return btoa(text)
  })
  fs.writeFileSync(dot, Buffer.from(b64, 'base64'))
  await ev(() => window.__editor.setState({ clips: [], subjects: [], selection: [], fxEdit: null }))
  await importFile(page, dot, 1)
  const circle = await ev(() => {
    const S = window.__editor, c = S.getState().clips[0]
    S.getState().setSelection([c.id]); window.__keys.writeProp(c.id, 'scale', [1, 1, 1])
    window.__keys.writeProp(c.id, 'position', [320, 180, 0])
    const fx = window.__effects.addEffect(c.id, 'radialBlur')
    window.__effects.applyFxPreset(c.id, fx, 1)
    window.__keys.writeProp(c.id, `fx:radialBlur:${fx}.cx`, 320.5 / 640)
    window.__keys.writeProp(c.id, `fx:radialBlur:${fx}.cy`, 180.5 / 360)
    return { id: c.id, fx }
  })
  const spinInput = page.locator(`aside [data-prop="fx:radialBlur:${circle.fx}.spin"]`)
  await spinInput.locator('[data-numfield]').click()
  await spinInput.locator('input').fill('360'); await page.keyboard.press('Enter')
  const ring = await ev(async ({ id, fx }) => {
    const S = window.__editor, c = S.getState().clips.find((c) => c.id === id)
    const { data, W, H } = await window.__frame.framePixels(0), peaks = []
    for (let i = 0; i < 120; i++) {
      const a = i * Math.PI / 60
      let peak = 0
      for (let r = 118; r <= 122; r += 0.5) {
        const x = Math.round(320 + Math.cos(a) * r), y = Math.round(180 + Math.sin(a) * r)
        peak = Math.max(peak, data[((H - 1 - y) * W + x) * 4])
      }
      peaks.push(peak)
    }
    return { spin: c.props[`fx:radialBlur:${fx}.spin`].v, min: Math.min(...peaks), max: Math.max(...peaks) }
  }, circle)
  // Белая точка распределена по 2π·120 ≈754 px: линейная яркость ≈1/754, в sRGB ≈4 уровня.
  // Покрытие тонкой линии и округление дают не меньше двух уровней в каждом из 120 секторов.
  ok(ring.spin === 360 && ring.min >= 2, `360° через настоящий ввод: полное кольцо без пробелов, 120 секторов ${ring.min}…${ring.max}`)
  await shot('v2-06d-circle-ring')
  const spill = await ev(async () => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], selection: [] })
    const c = window.__project.newShapeClip(S.getState().project, 0, { duration: 2 }, { position: [400, 180, 0], size: [40, 20, 0], fill: [1, 1, 1, 1], strokeWidth: 0 })
    S.getState().addClip(c)
    const fx = window.__effects.addEffect(c.id, 'radialBlur')
    for (const [key, v] of Object.entries({ zoom: 0, spin: 360, cx: 0, repeat: 0 })) window.__keys.writeProp(c.id, `fx:radialBlur:${fx}.${key}`, v)
    const { data, W, H } = await window.__frame.framePixels(0)
    const at = (x) => data[((H - 1 - 180) * W + x) * 4]
    return { outside: at(350), beyond: at(335) }
  })
  ok(spill.outside > 20 && spill.beyond <= 1, `круговой след за краем прозрачного слоя не обрезан: ${JSON.stringify(spill)}`)

  section('Круговой вариант на фотографии')
  await ev(() => window.__editor.setState({ clips: [], subjects: [], selection: [] }))
  await importFile(page, nodePath.resolve('e2e/fixtures/photo.jpg'), 1)
  const photoFx = await ev(() => {
    const S = window.__editor, c = S.getState().clips[0], a = S.getState().assets[c.assetId]
    const scale = Math.max(640 / a.width, 360 / a.height) / Math.min(640 / a.width, 360 / a.height)
    window.__keys.writeProp(c.id, 'scale', [scale, scale, 1]); window.__keys.writeProp(c.id, 'position', [320, 180, 0])
    const fx = window.__effects.addEffect(c.id, 'radialBlur')
    window.__effects.applyFxPreset(c.id, fx, 1)
    S.getState().setSelection([c.id]); window.__effects.setFxEdit(c.id, fx)
    return fx
  })
  fs.writeFileSync(nodePath.join(OUT, 'v2-06d-circle-photo.png'), Buffer.from(await ev(() => window.__frame.framePng(0)), 'base64'))
  await page.locator(`[data-effect="${photoFx}"]`).evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await shot('v2-06d-circle-photo-ui')
  ok(errors.length === 0, `нет ошибок в консоли (${errors.length})`)
} finally { await app.close() }
finish()
