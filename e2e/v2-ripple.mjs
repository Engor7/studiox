// «Ripple»: нейтральность, сдвиг всплеска по формуле до пикселя (и при качестве ×2), свет по нормали, проявление,
// ровные и колышущиеся края, повтор кадра и перезагрузка, превью против экспорта, пресеты на фото и тексте глазами.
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
const addFx = (id) => ev((id) => window.__effects.addEffect(id, 'ripple'), id)
const setFx = (id, fx, values) => ev(({ id, fx, values }) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), props = { ...c.props }
  for (const k in values) props[`fx:ripple:${fx}.${k}`] = { v: values[k], keys: [] }
  S.getState().updateClip(id, { props })
}, { id, fx, values })
const presetValues = (index) => ev((index) => {
  const def = window.__fx.EFFECTS.find((e) => e.type === 'ripple'), values = {}
  if (typeof index === 'string') index = def.presets.findIndex((p) => p.id === index)
  for (const p of def.params) if (def.presets.some((s) => p.key in s.values)) values[p.key] = def.presets[index].values[p.key] ?? p.def
  return values
}, index)
const snap = (name, n = 0) => ev(async ({ name, n }) => { window.__snaps ??= {}; window.__snaps[name] = await window.__frame.framePixels(n) }, { name, n })
/** Пиксель по координатам сверху вниз, в пикселях кадра */
const pxAt = (name, x, y) => ev(({ name, x, y }) => {
  const { data, W, H } = window.__snaps[name], i = ((H - 1 - y) * W + x) * 4
  return Array.from(data.slice(i, i + 4))
}, { name, x, y })
const row = (name, y) => ev(({ name, y }) => {
  const { data, W, H } = window.__snaps[name], out = []
  for (let x = 0; x < W; x++) out.push(data[((H - 1 - y) * W + x) * 4])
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
const place = async (file) => {
  const n = await ev(() => window.__editor.getState().clips.length)
  await importFile(page, file, n + 1)
  return ev(() => {
    const S = window.__editor, c = S.getState().clips.at(-1), P = S.getState().project
    window.__keys.writeProp(c.id, 'position', [P.width / 2, P.height / 2, 0])
    S.getState().updateClip(c.id, { duration: 2 })
    return c.id
  })
}

// Та же поверхность всплеска, что в шейдере: окно (1 − u²)³, косинус от гребня, разность на 1/64 длины волны
const TAU = Math.PI * 2
function splashShift(v, X, Y, W, H, px) {
  const size = v.size, far = Math.hypot(W / 2, H / 2) / px, w = v.width, L = v.rings
  const end = Math.min(1, Math.max(0, (v.progress - 0.8) / 0.2))
  const R = -w + v.progress * (far / size + w), fade = (1 - v.decay * v.progress) * (1 - end * end * (3 - 2 * end))
  const s = R + w, p = v.progress, t = Math.min(1, Math.max(0, (p - 0.75) / 0.25))
  const dent = v.depth * (1 - Math.exp(-s / 0.12)) * Math.exp(-s / 0.9) * Math.cos(TAU * 0.45 * s) * (1 - t * t * (3 - 2 * t)), dr = 0.9 * Math.max(0.3, w)
  const c = [W / 2 / px / size, H / 2 / px / size]
  const h = (qx, qy) => {
    const d = Math.hypot(qx - c[0], qy - c[1]), x = Math.sqrt(d * d + 0.0625) - R
    const u = Math.max(-1, Math.min(1, x > 0 ? x / w : x / L)), k = 1 - u * u
    return fade * (k * k * k * Math.cos(TAU * x) / Math.sqrt(1 + 1.5 * Math.max(R, 0)) - dent * Math.exp(-((d / dr) ** 2)))
  }
  const qx = (X + 0.5) / (px * size), qy = (Y + 0.5) / (px * size), e = 1 / 64
  const gx = (h(qx + e, qy) - h(qx - e, qy)) / (2 * e * TAU), gy = (h(qx, qy + e) - h(qx, qy - e)) / (2 * e * TAU)
  return { gx, gy, sx: gx * v.amount * px, sy: gy * v.amount * px }
}

section('Эффект в меню и карточка')
{
  await reset()
  const id = await place(path.join(FIX, 'photo.jpg'))
  await ev((id) => window.__editor.getState().setSelection([id]), id)
  await wait()
  await page.locator('[data-side-tab="effects"]').click(); await page.locator('[data-fx-list-toggle][aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()))
  await wait()
  const menu = page.locator('[data-fx-browser]')
  const text = await menu.textContent()
  ok(text.indexOf('Ripple') > text.indexOf('Стилизация'), '«Ripple» в разделе «Стилизация»')
  await menu.getByRole('button', { name: 'Ripple', exact: true }).click()
  await wait(300)
  const c = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
  ok(c.effects.length === 1 && c.effects[0].type === 'ripple', 'эффект добавился')
  const edges = await ev(({ id, fx }) => window.__editor.getState().clips.find((c) => c.id === id).props[`fx:ripple:${fx}.edges`]?.v, { id, fx: c.effects[0].id })
  ok(edges === 0, `у фото края по умолчанию ровные (${edges})`)
  // Пресеты плитками с миниатюрами: у каждого своя картинка, клик ставит вид
  const tiles = page.locator('[data-fx-preset-tile]')
  const ids = await ev(() => window.__fx.EFFECTS.find((e) => e.type === 'ripple').presets.map((p) => p.id))
  ok(await tiles.count() === ids.length && ids.length >= 12, `пресеты плитками: ${await tiles.count()} из ${ids.length}`)
  const broken = await page.evaluate(async () => {
    const imgs = [...document.querySelectorAll('[data-fx-preset-tile] img')]
    await Promise.all(imgs.map((i) => i.decode().catch(() => {})))
    return imgs.filter((i) => !i.naturalWidth).map((i) => i.src)
  })
  ok(broken.length === 0, `все миниатюры загрузились (${broken.join(', ') || 'без пропусков'})`)
  await page.locator('[data-fx-preset-tile=shock]').hover()
  await wait(200)
  const preview = await ev(() => !!window.__editor.getState().fxPreview)
  ok(preview, 'наведение на плитку — просмотр на холсте')
  await shot('v2-ripple-gallery-hover')
  await page.locator('[data-fx-preset-tile=shock]').click()
  await wait(200)
  ok(await page.locator('[data-fx-preset-tile=shock]').getAttribute('aria-pressed') === 'true', 'клик по плитке ставит «Ударную волну»')
  await page.mouse.move(5, 5)
  await wait(100)
  ok(await ev(() => !window.__editor.getState().fxPreview), 'мышь ушла — просмотра нет')
  await setFx(id, c.effects[0].id, await presetValues(0))
  await wait(200)
  await shot('v2-ripple-inspector')
  // Точка исхода волны: кнопка «Править на холсте», клик по холсту ставит центр туда, где клик
  ok(await page.locator('[data-fx-place-button]').count() === 0, 'у ткани точки нет — и кнопки нет')
  await setFx(id, c.effects[0].id, { form: 2 })
  await wait(200)
  const button = page.locator('[data-fx-place-button]')
  ok(await button.count() === 1, 'у всплеска в карточке кнопка «Указать точку волны на холсте»')
  await button.click()
  await wait(200)
  ok(await button.getAttribute('aria-pressed') === 'true', 'кнопка нажата, правка на холсте включена')
  const handle = page.locator('[data-fx-handle=center]')
  ok(await handle.count() === 1, 'у всплеска на холсте маркер точки')
  const h0 = await handle.boundingBox()
  const target = { x: h0.x + h0.width / 2 - 140, y: h0.y + h0.height / 2 + 90 }
  await page.mouse.click(target.x, target.y)
  await wait(200)
  const h1 = await handle.boundingBox()
  const at = { x: h1.x + h1.width / 2, y: h1.y + h1.height / 2 }
  const cxy = await ev(({ id, fx }) => { const p = window.__editor.getState().clips.find((c) => c.id === id).props; return [p[`fx:ripple:${fx}.cx`]?.v, p[`fx:ripple:${fx}.cy`]?.v] }, { id, fx: c.effects[0].id })
  ok(Math.hypot(at.x - target.x, at.y - target.y) <= 1.5, `клик по холсту ставит точку туда: маркер в ${at.x.toFixed(1)}, ${at.y.toFixed(1)}, клик ${target.x}, ${target.y}`)
  ok(cxy[0] < 0.5 && cxy[1] > 0.5, `центр левее и ниже середины: ${cxy.map((v) => v?.toFixed(3))}`)
  await shot('v2-ripple-place')
  // «Пустить»: ключи хода от плейхеда — 0% сейчас, 100% через 3 с
  await ev(() => window.__playback.seek(0))
  await page.locator('[data-fx-launch]').click()
  await wait(200)
  const keys = await ev(({ id, fx }) => window.__editor.getState().clips.find((c) => c.id === id).props[`fx:ripple:${fx}.progress`].keys.map((k) => [k.f, k.v]), { id, fx: c.effects[0].id })
  ok(keys.length === 2 && keys[0][0] === 0 && keys[0][1] === 0 && keys[1][0] === 90 && keys[1][1] === 1, `«Пустить» ставит ход 0% на плейхеде и 100% через 3 с: ${JSON.stringify(keys)}`)
  await page.keyboard.press('Escape')
}

section('Нейтральность')
{
  await reset()
  const id = await place(path.join(FIX, 'photo.jpg'))
  await snap('none')
  const f = await addFx(id)
  for (const [label, values] of [
    ['Ткань без силы, света и сияния', { amount: 0, light: 0 }],
    ['Всплеск, ход 0%', { form: 2, amount: 60, light: 0.5, chroma: 0.5, progress: 0 }],
    ['Всплеск, ход 100%', { form: 2, amount: 60, light: 0.5, chroma: 0.5, progress: 1 }],
    ['Появление на 100%', { form: 2, amount: 60, progress: 1, reveal: 1 }],
  ]) {
    await setFx(id, f, { form: 0, amount: 24, light: 0.35, chroma: 0, progress: 0.4, reveal: 0, ...values })
    await snap('n')
    ok((await diff('none', 'n')).count === 0, `${label}: кадр до байта`)
  }
  // Чуть выше нуля короткий путь не срабатывает: шейдер идёт, отличие — не больше округления
  await setFx(id, f, { form: 0, amount: 0.001, light: 0, reveal: 0 })
  await snap('tiny')
  const t = await diff('none', 'tiny')
  ok(t.max <= 1, `Сила 0,001: отличие не больше единицы (${t.max})`)
  await setFx(id, f, { form: 2, amount: 60, light: 0.5, progress: 0.0001, reveal: 0, depth: 0 })
  await snap('tiny2')
  const t2 = await diff('none', 'tiny2')
  ok(t2.max <= 1, `Всплеск на ходе 0,01%: без вдавливания волна ещё за окном у центра, отличие не больше единицы (${t2.max})`)
}

section('Всплеск: сдвиг по формуле, попиксельно')
// Вертикальные чёрные полосы шириной 3 через 30 пикселей на белом. Строка через центр: выход в X — источник в X + сдвиг(X), билинейно.
// Допуск 3 уровня: вес билинейной выборки на видеокарте — 8 бит (до уровня), плюс половинные числа цепочки на белом (до уровня)
for (const quality of [1, 2]) {
  await reset([1080, 1080], quality)
  const W = 1080 * quality, H = 1080 * quality
  const file = await drawn(`v2-ripple-lines-${quality}`, [W, H], `g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.fillStyle = '#000'; for (let x = 0; x < W; x += ${30 * quality}) g.fillRect(x, 0, ${3 * quality}, H)`)
  const id = await place(file)
  const f = await addFx(id)
  const v = { form: 2, amount: 20, size: 300, width: 0.5, rings: 3, depth: 0.8, progress: 0.3, decay: 0, light: 0, chroma: 0, edges: 0 }
  await setFx(id, f, v)
  await snap('lines')
  const Y = H / 2
  const got = await row('lines', Y)
  const src = (x) => (((Math.floor(x) % (30 * quality)) + 30 * quality) % (30 * quality) < 3 * quality ? 0 : 255)
  let worst = 0, at = 0, moved = 0
  for (let X = 4 * quality; X < W - 4 * quality; X++) {
    const { sx } = splashShift(v, X, Y, W, H, quality)
    if (Math.abs(sx) > 1) moved++
    const u = X + sx, i = Math.floor(u), fr = u - i
    const want = src(i) * (1 - fr) + src(i + 1) * fr
    const d = Math.abs(got[X] - want)
    if (d > worst) { worst = d; at = X }
  }
  ok(moved > 120 * quality, `качество ×${quality}: волна двигает полосы на ${moved} пикселях строки`)
  ok(worst <= 3, `качество ×${quality}: каждый пиксель строки — по формуле сдвига, худший ${worst.toFixed(2)} уровня в x=${at}`)
  if (quality === 1) await png('v2-ripple-lines')
  if (quality > 1) continue
  // Ход 85%: гребень у края кадра, волна ещё видна — к последнему ключу она уходит за край, а не пропадает на середине
  await setFx(id, f, { progress: 0.85 })
  await snap('late')
  const late = await row('late', Y)
  let lateWorst = 0, edge = 0
  for (let X = 4; X < W - 4; X++) {
    const { sx } = splashShift({ ...v, progress: 0.85 }, X, Y, W, H, 1)
    if (Math.abs(sx) > 1 && (X < W * 0.1 || X > W * 0.9)) edge++
    const u = X + sx, i = Math.floor(u), fr = u - i
    // Выборка за краем картинки — правило «За краем» (отражение), формула полос там не действует
    if (u < 1 || u > W - 2) continue
    lateWorst = Math.max(lateWorst, Math.abs(late[X] - (src(i) * (1 - fr) + src(i + 1) * fr)))
  }
  ok(edge > 20 && lateWorst <= 3, `ход 85%: волна у края кадра (${edge} пикселей сдвинуто в крайних 10%), по формуле ±3, худший ${lateWorst.toFixed(2)}`)
}

section('Свет по нормали')
{
  await reset()
  const file = await drawn('v2-ripple-grey', [1080, 1080], `g.fillStyle = 'rgb(128,128,128)'; g.fillRect(0, 0, W, H)`)
  const id = await place(file)
  const f = await addFx(id)
  const v = { form: 2, amount: 0, size: 300, width: 0.5, rings: 3, depth: 0.8, progress: 0.3, decay: 0, light: 0.6, lightAngle: 0, chroma: 0, edges: 0 }
  await setFx(id, f, v)
  await snap('lit')
  let worst = 0, lit = 0, dark = 0
  for (let X = 20; X < 1060; X += 7) {
    const { gx, gy } = splashShift(v, X, 540, 1080, 1080, 1)
    // Свет справа (угол 0): s = −∇h·L
    const s = -gx
    const want = Math.max(0, 128 * (1 + 0.6 * 0.7 * s))
    const got = (await pxAt('lit', X, 540))[0]
    worst = Math.max(worst, Math.abs(got - want))
    if (want > 140) lit++
    if (want < 116) dark++
  }
  ok(lit > 3 && dark > 3, `склоны к свету светлее, от света темнее (${lit} и ${dark} точек)`)
  ok(worst <= 1.5, `яркость = 128·(1 + 0,7·свет·s) ±1,5 уровня, худший ${worst.toFixed(2)}`)
  // Свет задан в кадре: слой повёрнут на 90°, картинка света та же, повёрнутая вокруг центра — а не повёрнутая со слоем
  await ev((id) => window.__keys.writeProp(id, 'rotation', [0, 0, 90]), id)
  await snap('litTurn')
  const a = (await pxAt('lit', 700, 540))[0], b = (await pxAt('litTurn', 700, 540))[0]
  ok(Math.abs(a - b) <= 1, `на повёрнутом слое свет справа — справа: ${a} и ${b}`)
}

section('Проявление волной')
{
  await reset()
  const id = await place(path.join(FIX, 'photo.jpg'))
  await snap('p0')
  const f = await addFx(id)
  await setFx(id, f, { form: 2, amount: 40, size: 300, width: 0.6, progress: 0, reveal: 1, light: 0.2 })
  await snap('r0')
  const r0 = await ev(() => window.__snaps.r0.data.reduce((s, v, i) => (i % 4 === 3 ? s : s + v), 0))
  ok(r0 === 0, `ход 0%: слоя ещё нет, кадр чёрный (сумма ${r0})`)
  await setFx(id, f, { progress: 0.45 })
  await snap('r1')
  const mid = await pxAt('r1', 540, 540), base = await pxAt('p0', 540, 540), corner = await pxAt('r1', 20, 20)
  ok(mid.slice(0, 3).every((c, i) => Math.abs(c - base[i]) <= 1), `в центре — фото как было: ${mid} / ${base}`)
  ok(corner[0] + corner[1] + corner[2] === 0, `в углу ещё пусто: ${corner}`)
  await png('v2-ripple-reveal-45')
  await setFx(id, f, { reveal: 2 })
  await snap('r2')
  const mid2 = await pxAt('r2', 540, 540), corner2 = await pxAt('r2', 20, 20), cb = await pxAt('p0', 20, 20)
  ok(mid2[0] + mid2[1] + mid2[2] === 0 && Math.abs(corner2[0] - cb[0]) <= 1, `исчезновение — наоборот: центр ${mid2}, угол ${corner2}`)
  // Ход ключами: на середине анимации — то же, что ход 50% числом
  await ev(({ id, fx }) => {
    const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), props = { ...c.props }
    props[`fx:ripple:${fx}.reveal`] = { v: 1, keys: [] }
    props[`fx:ripple:${fx}.progress`] = { v: 0, keys: [{ id: 'ra', f: 0, v: 0, ease: { kind: 'linear' } }, { id: 'rb', f: 60, v: 1, ease: { kind: 'linear' } }] }
    S.getState().updateClip(id, { props })
  }, { id, fx: f })
  await snap('keyed', 30)
  await setFx(id, f, { progress: 0.5 })
  await snap('fixed', 30)
  const k = await diff('keyed', 'fixed')
  ok(k.count === 0, `ход ключами 0→100% за 60 кадров, кадр 30 — то же, что 50% числом (${k.count} отличий)`)
  for (const [n, p] of [[0, 0.2], [1, 0.45], [2, 0.7]]) {
    await setFx(id, f, { progress: p, reveal: 1, glow: 0.3 })
    await png(`v2-ripple-reveal-step${n}`)
  }
}

section('Края: ровные держат рамку, колышущиеся выходят за неё')
{
  await reset()
  await ev(() => window.__editor.getState().setProject({ background: '#ff00ff' }))
  const id = await place(path.join(FIX, 'photo.jpg'))
  await ev((id) => window.__keys.writeProp(id, 'scale', [0.6, 0.6, 1]), id)
  const f = await addFx(id)
  // Отсчёт — тот же эффект без сдвига: слой уже идёт через цель эффектов, кромка пересэмплирована так же
  await setFx(id, f, { form: 0, amount: 0.001, size: 260, light: 0, edges: 0 })
  await snap('e0')
  await setFx(id, f, { amount: 30 })
  await snap('e1')
  // Фон пурпурный: такого цвета на фото нет. Всё, что было фоном, у ровных краёв фоном и осталось
  const isBg = (r, g, b) => r === 255 && g === 0 && b === 255
  const outside = await ev((isBg) => {
    const bg = new Function('r', 'g', 'b', `return (${isBg})(r, g, b)`)
    const A = window.__snaps.e0.data, B = window.__snaps.e1.data
    let n = 0, lit = 0, most = 0
    for (let i = 0; i < A.length; i += 4) if (bg(A[i], A[i + 1], A[i + 2])) {
      n++
      const d = Math.max(Math.abs(B[i] - A[i]), Math.abs(B[i + 1] - A[i + 1]), Math.abs(B[i + 2] - A[i + 2]))
      most = Math.max(most, d)
      if (d > 0) lit++
    }
    return { n, lit, most }
  }, isBg.toString())
  const d01 = await diff('e0', 'e1')
  ok(d01.count > 0 && outside.n > 100000 && outside.lit === 0, `ровные: внутри картинка сдвинута, за рамкой ни пикселя (${outside.lit} из ${outside.n}, до ${outside.most} уровней)`)
  await setFx(id, f, { edges: 1 })
  await snap('e2')
  const out2 = await ev(() => {
    const A = window.__snaps.e0.data, B = window.__snaps.e2.data
    let n = 0
    for (let i = 0; i < A.length; i += 4) if (A[i] === 255 && A[i + 1] === 0 && A[i + 2] === 255 && B[i + 1] > 30) n++
    return n
  })
  ok(out2 > 500, `колышутся: картинка выходит за прежнюю рамку (${out2} пикселей)`)
  await png('v2-ripple-edges-wave')
}

section('Повтор кадра, прыжок и перезагрузка')
{
  await reset()
  const id = await place(path.join(FIX, 'photo.jpg'))
  const f = await addFx(id)
  await setFx(id, f, { form: 0, amount: 30, speed: 0.5, chroma: 0.3, glow: 0.3 })
  await snap('a', 40)
  await snap('b', 40)
  await snap('jump', 7)
  await snap('c', 40)
  ok((await diff('a', 'b')).count === 0 && (await diff('a', 'c')).count === 0, 'кадр 40 дважды и после прыжка — до байта')
  await snap('d', 41)
  ok((await diff('a', 'd')).count > 0, 'ткань движется: кадр 41 другой')
  const sum = () => ev(() => { const d = window.__snaps.e.data; let h = 0; for (let i = 0; i < d.length; i++) h = (Math.imul(h, 31) + d[i]) >>> 0; return h })
  await snap('e', 40)
  const before = await sum()
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => window.__editor?.getState().clips.length > 0 && !window.__editor.getState().importing, null, { timeout: 30000 })
  await wait(800)
  await snap('e', 40)
  ok((await sum()) === before, 'после перезагрузки кадр 40 тот же до байта')
}

section('Превью против экспорта')
{
  await reset([1080, 1080])
  const id = await place(path.join(FIX, 'photo.jpg'))
  const f = await addFx(id)
  await setFx(id, f, await presetValues('glow'))
  await ev(({ id, fx }) => {
    const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), props = { ...c.props }
    props[`fx:ripple:${fx}.progress`] = { v: 0, keys: [{ id: 'pa', f: 0, v: 0.1, ease: { kind: 'linear' } }, { id: 'pb', f: 59, v: 0.9, ease: { kind: 'linear' } }] }
    S.getState().updateClip(id, { props })
  }, { id, fx: f })
  const file = await exportTo(page, 'v2-ripple')
  // Порог 36 дБ — как у остальных сверок «кадр файла против рендера» (потеря H.264 на радужных кольцах с 4:2:0).
  // Плюс время: свой кадр рендера ближе к кадру файла, чем кадр через 4 — волна в файле там же, где в превью
  let worst = Infinity, margin = Infinity
  for (const n of [5, 30, 52]) {
    const a = path.join(OUT, `v2-ripple-hook-${n}.png`), b = path.join(OUT, `v2-ripple-exp-${n}.png`), c = path.join(OUT, `v2-ripple-hook-${n + 4}.png`)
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
  await reset([1080, 1350])
  const id = await place(path.join(FIX, 'photo.jpg'))
  const f = await addFx(id)
  const NAMES = await ev(() => window.__fx.EFFECTS.find((e) => e.type === 'ripple').presets.map((p) => p.id))
  for (const name of NAMES) {
    await setFx(id, f, await presetValues(name))
    await png(`v2-ripple-photo-${name}`, 20)
  }
  // Одна волна по ходу на фото во весь кадр: в центре мягкая вмятина, без острия
  await reset([1920, 1080])
  const wid = await place(path.join(FIX, 'photo.jpg'))
  const wf = await addFx(wid)
  await setFx(wid, wf, await presetValues('one'))
  for (const p of [0.05, 0.12, 0.25, 0.45]) {
    await setFx(wid, wf, { progress: p })
    await png(`v2-ripple-one-${Math.round(p * 100)}`)
  }
  await reset([1080, 1080])
  const tid = await ev(() => {
    const S = window.__editor, P = S.getState().project
    const c = window.__project.newTextClip(P, 0, { duration: 2, text: 'ВОЛНА' }, { fontSize: 220, position: [540, 540, 0] })
    S.getState().addClip(c)
    return c.id
  })
  const tf = await addFx(tid)
  const te = await ev(({ id, fx }) => window.__editor.getState().clips.find((c) => c.id === id).props[`fx:ripple:${fx}.edges`]?.v, { id: tid, fx: tf })
  ok(te === 1, `у текста края по умолчанию колышутся (${te})`)
  await setFx(tid, tf, { amount: 26, size: 300, light: 0.5 })
  await png('v2-ripple-text-fabric', 20)
  await setFx(tid, tf, await presetValues('glow'))
  await png('v2-ripple-text-glow', 20)
}

ok(app.errors.length === 0, 'нет ошибок консоли')
await app.close()
finish()
