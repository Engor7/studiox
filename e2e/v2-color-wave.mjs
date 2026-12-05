// «Shockwave»: меню и карточка, «С плейхеда» мышью, нейтральность вне хода до байта, фронт по формуле до пикселя,
// проявление, разрез слоя, повтор и перезагрузка, качество ×2, превью против экспорта, пресеты на фото и тексте глазами.
import fs from 'node:fs'
import path from 'node:path'
import { exportFrame, exportTo, finish, FIX, hookPng, importFile, ok, open, OUT, psnrOf, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 120) => page.waitForTimeout(ms)
const reset = (size = [1080, 1080], quality = 1) => ev(({ size, quality }) => {
  window.__playback.pause()
  window.__editor.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, fxEdit: null, maskSel: null, range: null, graphOpen: false, graphFocus: null, stageView: { scale: null, ox: 0, oy: 0 } })
  window.__editor.getState().setProject({ width: size[0], height: size[1], fps: 30, quality, background: '#000000', motionBlur: false })
  window.__playback.seek(0)
}, { size, quality })
const addFx = (id) => ev((id) => window.__effects.addEffect(id, 'colorWave'), id)
const setFx = (id, fx, values) => ev(({ id, fx, values }) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), props = { ...c.props }
  for (const k in values) props[`fx:colorWave:${fx}.${k}`] = { v: values[k], keys: [] }
  S.getState().updateClip(id, { props })
}, { id, fx, values })
const fxVal = (id, fx, key) => ev(({ id, fx, key }) => window.__editor.getState().clips.find((c) => c.id === id).props[`fx:colorWave:${fx}.${key}`]?.v, { id, fx, key })
const presetValues = (index) => ev((index) => {
  const def = window.__fx.EFFECTS.find((e) => e.type === 'colorWave'), values = {}
  if (typeof index === 'string') index = def.presets.findIndex((p) => p.id === index)
  for (const p of def.params) if (def.presets.some((s) => p.key in s.values)) values[p.key] = def.presets[index].values[p.key] ?? p.def
  return values
}, index)
const snap = (name, n = 0) => ev(async ({ name, n }) => { window.__snaps ??= {}; window.__snaps[name] = await window.__frame.framePixels(n) }, { name, n })
const row = (name, y) => ev(({ name, y }) => {
  const { data, W, H } = window.__snaps[name], out = []
  for (let x = 0; x < W; x++) { const i = ((H - 1 - y) * W + x) * 4; out.push([data[i], data[i + 1], data[i + 2], data[i + 3]]) }
  return out
}, { name, y })
const diff = (a, b) => ev(({ a, b }) => {
  const A = window.__snaps[a].data, B = window.__snaps[b].data
  let max = 0, count = 0
  for (let i = 0; i < A.length; i++) { const d = Math.abs(B[i] - A[i]); max = Math.max(max, d); if (d) count++ }
  return { max, count }
}, { a, b })
const png = async (name, n = 0) => fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(await ev((n) => window.__frame.framePng(n), n), 'base64'))
/** Картинка, нарисованная в Canvas: файл в e2e/out, затем настоящий импорт */
const drawn = async (name, size, draw) => {
  const b64 = await ev(async ({ size, draw }) => {
    const cv = new OffscreenCanvas(size[0], size[1]), g = cv.getContext('2d')
    new Function('g', 'W', 'H', draw)(g, size[0], size[1])
    const buf = new Uint8Array(await (await cv.convertToBlob({ type: 'image/png' })).arrayBuffer())
    let bin = ''
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
    return btoa(bin)
  }, { size, draw })
  const file = path.join(OUT, `${name}.png`)
  fs.writeFileSync(file, Buffer.from(b64, 'base64'))
  return file
}
const place = async (file, duration = 4) => {
  const n = await ev(() => window.__editor.getState().clips.length)
  await importFile(page, file, n + 1)
  return ev((duration) => {
    const S = window.__editor, c = S.getState().clips.at(-1), P = S.getState().project
    window.__keys.writeProp(c.id, 'position', [P.width / 2, P.height / 2, 0])
    S.getState().updateClip(c.id, { duration })
    return c.id
  }, duration)
}
/** Состояние волны из самого модуля: те же числа, что идут в шейдер */
const waveAt = (v, box) => ev(async ({ v, box }) => {
  const { waveAt } = await import('/src/render/effects/colorWave.ts')
  const def = window.__fx.EFFECTS.find((e) => e.type === 'colorWave'), all = {}
  for (const p of def.params) all[p.key] = p.def
  return waveAt({ ...all, ...v }, box)
}, { v, box })

section('Эффект в меню и карточка, «С плейхеда» мышью')
{
  await reset()
  const id = await place(path.join(FIX, 'photo.jpg'))
  await ev((id) => window.__editor.getState().setSelection([id]), id)
  await wait()
  await page.locator('[data-side-tab="effects"]').click(); await page.locator('[data-fx-list-toggle][aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()))
  await wait()
  const menu = page.locator('[data-fx-browser]')
  const text = await menu.textContent()
  ok(text.indexOf('Shockwave') > text.indexOf('Стилизация'), '«Shockwave» в разделе «Стилизация»')
  await menu.getByRole('button', { name: 'Shockwave', exact: true }).click()
  await wait(300)
  const c = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
  ok(c.effects.length === 1 && c.effects[0].type === 'colorWave', 'эффект добавился')
  const fx = c.effects[0].id
  ok(await fxVal(id, fx, 'start') === 0 && await fxVal(id, fx, 'end') === 3, 'новая волна: с 0 до 3 с')
  const tiles = page.locator('[data-fx-preset-tile]')
  const ids = await ev(() => window.__fx.EFFECTS.find((e) => e.type === 'colorWave').presets.map((p) => p.id))
  ok(await tiles.count() === ids.length && ids.length >= 10, `пресеты плитками: ${await tiles.count()} из ${ids.length}`)
  const broken = await page.evaluate(async () => {
    const imgs = [...document.querySelectorAll('[data-fx-preset-tile] img')]
    await Promise.all(imgs.map((i) => i.decode().catch(() => {})))
    return imgs.filter((i) => !i.naturalWidth).map((i) => i.src)
  })
  ok(broken.length === 0, `все миниатюры загрузились (${broken.join(', ') || 'без пропусков'})`)
  await page.locator('[data-fx-preset-tile=ocean]').click()
  await wait(200)
  ok(await fxVal(id, fx, 'palette') === 1, 'клик по плитке «Океан» ставит его цвета')
  // У начала и конца нет секундомера: это время самого хода, а не значение для ключей
  const startRow = page.locator(`[data-prop="fx:colorWave:${fx}.start"]`).first()
  ok(await startRow.count() === 1 && await startRow.locator('button[title^="Включить анимацию"]').count() === 0, 'у «Начала» в карточке нет секундомера')
  await ev(() => window.__playback.seek(1.2))
  await wait(200)
  await page.locator('[data-fx-start-here]').click()
  await wait(200)
  const se = [await fxVal(id, fx, 'start'), await fxVal(id, fx, 'end')]
  ok(Math.abs(se[0] - 1.2) < 1e-9 && Math.abs(se[1] - 4.2) < 1e-9, `«С плейхеда»: начало на плейхеде 1,2 с, длина прежняя 3 с → ${se}`)
  await ev(() => window.__history.undo())
  await wait(100)
  ok(await fxVal(id, fx, 'start') === 0 && await fxVal(id, fx, 'end') === 3, 'отмена одним шагом возвращает и начало, и конец')
  // Точка — клик по холсту
  await page.locator('[data-fx-place-button]').click()
  await wait(200)
  const handle = page.locator('[data-fx-handle=center]')
  ok(await handle.count() === 1, 'на холсте маркер точки волны')
  const h0 = await handle.boundingBox()
  await page.mouse.click(h0.x + h0.width / 2 - 150, h0.y + h0.height / 2 + 100)
  await wait(200)
  const cxy = [await fxVal(id, fx, 'cx'), await fxVal(id, fx, 'cy')]
  ok(cxy[0] < 0.5 && cxy[1] > 0.5, `клик по холсту ставит точку левее и ниже середины: ${cxy.map((v) => v.toFixed(3))}`)
  await page.keyboard.press('Escape')
  await ev(() => window.__playback.seek(0.6))
  await wait(400)
  await shot('v2-color-wave-inspector')
}

section('Вне хода кадр до байта прежний, сразу после начала — уже нет')
{
  await reset()
  const id = await place(path.join(FIX, 'photo.jpg'))
  await snap('none0', 15)
  await snap('none1', 105)
  const f = await addFx(id)
  await setFx(id, f, { start: 1, end: 3 })
  await snap('before', 15)
  await snap('after', 105)
  ok((await diff('none0', 'before')).count === 0, 'до начала хода кадр до байта прежний')
  ok((await diff('none1', 'after')).count === 0, 'после конца хода кадр до байта прежний')
  // Чуть выше нуля: через 1/75 с после начала — только начало вдоха, но шейдер уже работает, короткого пути «вернуть вход» нет
  await snap('none2', 31)
  await setFx(id, f, { start: 1.02, end: 3 })
  await snap('first', 31)
  const d = await diff('none2', 'first')
  ok(d.count > 0, `через 1/75 с после начала кадр уже другой: ${d.count} отличий, до ${d.max} уровней`)
}

section('Фронт по формуле: до него кадр нетронут, сразу за — уже свет')
{
  await reset()
  const file = await drawn('v2-color-wave-gray', [1080, 1080], 'g.fillStyle = "#808080"; g.fillRect(0, 0, W, H)')
  const id = await place(file)
  // Только полоса: без линзы, размытия, радуги, края, искр, колыхания и вдоха — граница света ровно R + lead
  const v = { start: 0, end: 3, cx: 0.3, cy: 0.5, strength: 0, lens: 0, blur: 0, chroma: 0, rim: 0, sparks: 0, wobble: 0, bandWidth: 1 }
  const f = await addFx(id)
  await setFx(id, f, v)
  for (const n of [8, 11]) {
    const w = await waveAt({ ...v, t: n / 30 }, { width: 1080, height: 1080 })
    const lead = 80 * w.k
    await snap('band', n)
    const r = await row('band', 540)
    const x0 = Math.round(w.ox)
    let edge = -1
    for (let x = 1079; x > x0; x--) if (r[x][0] !== 128 || r[x][1] !== 128 || r[x][2] !== 128) { edge = x; break }
    const want = w.ox + w.radius + lead
    // За R + lead свет полосы ровно ноль: кадр до байта. Внутри exp(−4,5·x²) у края меньше половины уровня, поэтому граница тронутого
    // лежит между половиной полосы (там свет 0,75·e^(−1,1) ≈ 24%, тронут наверняка) и её краем
    ok(r.slice(Math.floor(want) + 1).every((p) => p[0] === 128 && p[1] === 128 && p[2] === 128), `кадр ${n}: за фронтом + полосой (${want.toFixed(1)}) кадр нетронут до байта`)
    ok(edge >= w.ox + w.radius + lead / 2 && edge <= want, `кадр ${n}: последний тронутый пиксель ${edge} между ${(w.ox + w.radius + lead / 2).toFixed(1)} и ${want.toFixed(1)}`)
    // На самом фронте свет полосы: цвет заметно уходит от серого
    const at = r[Math.round(w.ox + w.radius)]
    // Свет на фронте с непрозрачностью glow · «Полоса», цвет там почти белый (65% к белому у самого фронта): ярчайший канал
    // поднимается хотя бы на ea · (200 − 128), где 200 — нижняя граница этого канала у любой палитры после подмеса белого
    const ea = w.glow * 0.75, rise = Math.max(...at.slice(0, 3)) - 128
    ok(rise >= ea * 72 && rise <= ea * 127 + 1, `кадр ${n}: на фронте свет полосы ${at.slice(0, 3)}, подъём ${rise} при непрозрачности ${ea.toFixed(3)}`)
  }
}

section('Проявление: до хода слоя нет, после — он целиком')
{
  await reset()
  const id = await place(path.join(FIX, 'photo.jpg'))
  await snap('photo', 100)
  const f = await addFx(id)
  await setFx(id, f, { start: 1, end: 3, reveal: 1 })
  await snap('hidden', 10)
  const empty = await ev(() => { const d = window.__snaps.hidden.data; let m = 0; for (let i = 0; i < d.length; i += 4) m = Math.max(m, d[i], d[i + 1], d[i + 2]); return m })
  ok(empty === 0, `«Появление»: до начала слоя нет, кадр — чёрный фон (максимум ${empty})`)
  await snap('shown', 100)
  ok((await diff('photo', 'shown')).count === 0, '«Появление»: после конца слой до байта как без эффекта')
  await png('v2-color-wave-appear', 45)
  await setFx(id, f, { reveal: 2 })
  await snap('gone', 100)
  const gone = await ev(() => { const d = window.__snaps.gone.data; let m = 0; for (let i = 0; i < d.length; i += 4) m = Math.max(m, d[i], d[i + 1], d[i + 2]); return m })
  ok(gone === 0, `«Исчезновение»: после конца слоя нет (максимум ${gone})`)
  await snap('still', 10)
  await snap('photo0', 10)
  await setFx(id, f, { reveal: 0 })
  await snap('photo0', 10)
  ok((await diff('photo0', 'still')).count === 0, '«Исчезновение»: до начала слой до байта как без эффекта')
}

section('Время по шкале слоя: разрез не сдвигает волну, повтор и перезагрузка — до байта')
{
  await reset()
  const id = await place(path.join(FIX, 'photo.jpg'))
  const f = await addFx(id)
  await setFx(id, f, { start: 1, end: 3, stretch: 0.4, cy: 1 })
  await snap('a', 50)
  await snap('b', 50)
  await snap('jump', 7)
  await snap('c', 50)
  ok((await diff('a', 'b')).count === 0 && (await diff('a', 'c')).count === 0, 'кадр 50 дважды и после прыжка — до байта')
  await snap('d', 51)
  ok((await diff('a', 'd')).count > 0, 'волна идёт: кадр 51 другой')
  await ev((id) => window.__cuts.splitClip(id, 1.4), id)
  await wait(100)
  await snap('cut', 50)
  ok((await diff('a', 'cut')).count === 0, 'после разреза на 1,4 с кадр 50 (правая часть) до байта тот же')
  const sum = () => ev(() => { const d = window.__snaps.e.data; let h = 0; for (let i = 0; i < d.length; i++) h = (Math.imul(h, 31) + d[i]) >>> 0; return h })
  await snap('e', 50)
  const before = await sum()
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => window.__editor?.getState().clips.length > 0 && !window.__editor.getState().importing, null, { timeout: 30000 })
  await wait(800)
  await snap('e', 50)
  ok((await sum()) === before, 'после перезагрузки кадр 50 тот же до байта')
}

section('Качество ×2: та же картинка, только чётче')
{
  await reset([1080, 1080], 1)
  const id = await place(path.join(FIX, 'photo.jpg'))
  const f = await addFx(id)
  await setFx(id, f, { start: 0, end: 3, sparks: 0 })
  await snap('q1', 14)
  await ev(() => window.__editor.getState().setProject({ quality: 2 }))
  await wait(200)
  await snap('q2', 14)
  const r = await ev(() => {
    const a = window.__snaps.q1, b = window.__snaps.q2
    if (b.W !== a.W * 2) return { psnr: 0, W: b.W }
    let se = 0
    for (let y = 0; y < a.H; y++) for (let x = 0; x < a.W; x++) for (let c = 0; c < 3; c++) {
      const s = (b.data[((2 * y) * b.W + 2 * x) * 4 + c] + b.data[((2 * y) * b.W + 2 * x + 1) * 4 + c] + b.data[((2 * y + 1) * b.W + 2 * x) * 4 + c] + b.data[((2 * y + 1) * b.W + 2 * x + 1) * 4 + c]) / 4
      se += (s - a.data[(y * a.W + x) * 4 + c]) ** 2
    }
    return { psnr: 10 * Math.log10(255 * 255 / (se / (a.W * a.H * 3))), W: b.W }
  })
  // 34 дБ: двойной кадр, уменьшенный средним 2×2, против родного — разница только в резкости фотографии и размытых копий
  ok(r.psnr > 34, `кадр при качестве ×2 (ширина ${r.W}), уменьшенный вдвое, совпадает с обычным: PSNR ${r.psnr.toFixed(1)} дБ`)
}

section('Превью против экспорта')
{
  await reset([1080, 1080])
  const id = await place(path.join(FIX, 'photo.jpg'), 2)
  const f = await addFx(id)
  await setFx(id, f, { start: 0.1, end: 1.9, sparks: 120 })
  const file = await exportTo(page, 'v2-color-wave')
  // Порог 36 дБ — как у остальных сверок «кадр файла против рендера»; по времени свой кадр ближе соседнего через 4
  let worst = Infinity, margin = Infinity
  for (const n of [6, 12, 18]) {
    const a = path.join(OUT, `v2-color-wave-hook-${n}.png`), b = path.join(OUT, `v2-color-wave-exp-${n}.png`), c = path.join(OUT, `v2-color-wave-hook-${n + 4}.png`)
    await hookPng(page, n, a)
    await hookPng(page, n + 4, c)
    exportFrame(file, n, b)
    const own = psnrOf(a, b)
    worst = Math.min(worst, own)
    margin = Math.min(margin, own - psnrOf(c, b))
  }
  ok(worst > 36, `кадры экспорта совпадают с рендером: PSNR не ниже ${worst.toFixed(1)} дБ`)
  ok(margin > 3, `и по времени: свой кадр ближе соседнего через 4 на ${margin.toFixed(1)} дБ и больше`)
}

section('Пресеты глазами: фото и текст')
{
  await reset([1920, 1080])
  const id = await place(path.join(FIX, 'photo.jpg'))
  const f = await addFx(id)
  for (const p of ['aurora', 'electric', 'up', 'appear']) {
    await setFx(id, f, await presetValues(p))
    for (const n of [12, 24]) await png(`v2-color-wave-${p}-${n}`, n)
  }
  await reset([1080, 1080])
  const tid = await ev(() => {
    const S = window.__editor, P = S.getState().project
    const c = window.__project.newTextClip(P, 0, { duration: 4, text: 'ВОЛНА' }, { fontSize: 220, position: [540, 540, 0] })
    S.getState().addClip(c)
    return c.id
  })
  const tf = await addFx(tid)
  await setFx(tid, tf, { cx: 0.1 })
  await png('v2-color-wave-text', 11)
}

ok(app.errors.length === 0, 'нет ошибок консоли')
await app.close()
finish()
