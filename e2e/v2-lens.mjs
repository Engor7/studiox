// «Lens» (как CC Lens): меню и плитки, нейтральность, сдвиг по формуле профиля попиксельно (качество ×1 и ×2), прозрачно вокруг,
// кромка и объём по формуле, дисперсия, центр и радиус мышью на холсте, ключи и отмена, перезагрузка, превью против экспорта,
// текст за рамкой, корректирующий и «Фону», пресеты глазами.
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
const addFx = (id) => ev((id) => window.__effects.addEffect(id, 'lens'), id)
const setFx = (id, fx, values) => ev(({ id, fx, values }) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), props = { ...c.props }
  for (const k in values) props[`fx:lens:${fx}.${k}`] = { v: values[k], keys: [] }
  S.getState().updateClip(id, { props })
}, { id, fx, values })
const getFx = (id, fx, key) => ev(({ id, fx, key }) => window.__editor.getState().clips.find((c) => c.id === id).props[`fx:lens:${fx}.${key}`]?.v, { id, fx, key })
const presetValues = (name) => ev((name) => {
  const def = window.__fx.EFFECTS.find((e) => e.type === 'lens'), values = {}, preset = def.presets.find((p) => p.id === name)
  for (const p of def.params) if (def.presets.some((s) => p.key in s.values)) values[p.key] = preset.values[p.key] ?? p.def
  return values
}, name)
const snap = (name, n = 0) => ev(async ({ name, n }) => { window.__snaps ??= {}; window.__snaps[name] = await window.__frame.framePixels(n) }, { name, n })
/** Пиксель по координатам сверху вниз, в пикселях кадра */
const pxAt = (name, x, y) => ev(({ name, x, y }) => {
  const { data, W, H } = window.__snaps[name], i = ((H - 1 - y) * W + x) * 4
  return Array.from(data.slice(i, i + 4))
}, { name, x, y })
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

// Тот же профиль, что в шейдере: доля радиуса r → доля радиуса источника
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
function profile(r, v) {
  const k = v.strength, b = k >= 0 ? r + (Math.asin(Math.min(r, 1)) / (Math.PI / 2) - r) * k : r + (Math.sin(r * Math.PI / 2) - r) * -k
  const w = v.soft > 0 ? 1 - smooth(1 - v.soft, 1, r) : 1
  return r + (b / v.zoom - r) * w
}
/** Та же норма, что в шейдере: доля пути от центра до контура. Круг тянется в эллипс, прямоугольник — сквиркл степени 4/скругление, слой — его рамка */
function norm(dx, dy, W, H, v) {
  if (v.form === 2) {
    const cx = W * v.cx, cy = H * v.cy
    return Math.max(dx > 0 ? dx / (W - cx) : -dx / cx, dy > 0 ? dy / (H - cy) : -dy / cy)
  }
  const R = v.size * Math.hypot(W, H) / 2, t = v.rotation * Math.PI / 180
  const qx = Math.abs(Math.cos(t) * dx + Math.sin(t) * dy) / (R * v.width), qy = Math.abs(-Math.sin(t) * dx + Math.cos(t) * dy) / (R * v.height)
  if (v.form !== 1) return Math.hypot(qx, qy)
  const m = Math.max(qx, qy)
  if (v.round <= 0 || m === 0) return m
  const n = 4 / v.round
  return m * ((qx / m) ** n + (qy / m) ** n) ** (1 / n)
}
/** Откуда берётся пиксель (x, y) кадра W×H: координаты середины пикселя, как в шейдере */
function source(x, y, W, H, v) {
  const cx = W * v.cx, cy = H * v.cy
  const dx = x + 0.5 - cx, dy = y + 0.5 - cy, n = norm(dx, dy, W, H, v), r = Math.max(n, 1e-4)
  if (n >= 1) return [x + 0.5, y + 0.5]
  const k = profile(r, v) / r
  return [cx + dx * k, cy + dy * k]
}
const BASE = { form: 0, strength: 0.6, size: 0.5, cx: 0.5, cy: 0.5, width: 1, height: 1, rotation: 0, round: 0.25, zoom: 1, soft: 0, around: 1, disp: 0, rim: 0, shade: 0 }

section('Эффект в меню и карточка, плитки пресетов')
{
  await reset()
  const id = await place(path.join(FIX, 'photo.jpg'))
  await ev((id) => window.__editor.getState().setSelection([id]), id)
  await wait()
  await page.locator('[data-side-tab="effects"]').click(); await page.locator('[data-fx-list-toggle][aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()))
  await wait()
  const menu = page.locator('[data-fx-browser]')
  const text = await menu.textContent()
  ok(text.indexOf('Lens') > text.indexOf('Стилизация'), '«Lens» в разделе «Стилизация»')
  await menu.getByRole('button', { name: 'Lens', exact: true }).click()
  await wait(300)
  const c = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
  ok(c.effects.length === 1 && c.effects[0].type === 'lens', 'эффект добавился')
  const tiles = page.locator('[data-fx-preset-tile]')
  const ids = await ev(() => window.__fx.EFFECTS.find((e) => e.type === 'lens').presets.map((p) => p.id))
  ok(await tiles.count() === ids.length && ids.length === 10, `пресеты плитками: ${await tiles.count()} из ${ids.length}`)
  const broken = await page.evaluate(async () => {
    const imgs = [...document.querySelectorAll('[data-fx-preset-tile] img')]
    await Promise.all(imgs.map((i) => i.decode().catch(() => {})))
    return imgs.filter((i) => !i.naturalWidth).map((i) => i.src)
  })
  ok(broken.length === 0, `все миниатюры загрузились (${broken.join(', ') || 'без пропусков'})`)
  await page.locator('[data-fx-preset-tile=ball]').click()
  await wait(200)
  ok(await getFx(id, c.effects[0].id, 'zoom') === 0.55 && await getFx(id, c.effects[0].id, 'shade') === 0.4, 'клик по плитке ставит «Хрустальный шар»')
  await page.mouse.move(5, 5)
  await wait(200)
  await shot('v2-lens-inspector')
}

section('Нейтральность')
{
  await reset()
  const id = await place(path.join(FIX, 'photo.jpg'))
  await snap('none')
  const f = await addFx(id)
  for (const [label, values] of [
    ['Сила 0, увеличение 100%, картинка вокруг', { strength: 0, zoom: 1, around: 1 }],
    ['Размер 0, картинка вокруг', { size: 0, strength: 0.8, zoom: 2, around: 1, rim: 1, shade: 1 }],
    ['Сила 0 и дисперсия: сдвига нет — и раздвигать нечего', { strength: 0, zoom: 1, around: 1, disp: 1 }],
  ]) {
    await setFx(id, f, { ...BASE, ...values })
    await snap('n')
    ok((await diff('none', 'n')).count === 0, `${label}: кадр до байта`)
  }
  // Чуть выше нуля короткий путь не срабатывает: шейдер идёт, отличие — не больше округления.
  // Сила 0,01% сдвигает выборку не больше чем на 0,2·0,0001·R ≈ 0,008 px; при 0,1% сдвиг 0,08 px на резких краях фото — уже до 7 уровней
  await setFx(id, f, { ...BASE, strength: 0.0001 })
  await snap('tiny')
  const t = await diff('none', 'tiny')
  ok(t.max <= 1, `Сила 0,01%: отличие не больше единицы (${t.max}, пикселей ${t.count})`)
}

section('Сдвиг по профилю, попиксельно')
// Красный — номер столбца, зелёный — номер строки (по 1080 / 255 пикселя на уровень). Выход в (x, y) — источник по профилю, билинейно.
// Допуск 2 уровня: вес билинейной выборки на видеокарте 8 бит (до уровня) и половинные числа цепочки (до уровня)
for (const quality of [1, 2]) {
  await reset([1080, 1080], quality)
  const W = 1080 * quality, H = 1080 * quality
  const file = await drawn(`v2-lens-ramp-${quality}`, [W, H], `const img = g.createImageData(W, H)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; img.data[i] = Math.round(x * 255 / (W - 1)); img.data[i + 1] = Math.round(y * 255 / (H - 1)); img.data[i + 3] = 255 }
    g.putImageData(img, 0, 0)`)
  const id = await place(file)
  await snap('flat')
  const f = await addFx(id)
  const ramp = (p, n) => Math.min(255, Math.max(0, (p - 0.5) * 255 / (n - 1)))
  for (const [label, values] of [
    ['выпуклая 60%', { strength: 0.6 }],
    ['вогнутая −70%', { strength: -0.7 }],
    ['выпуклая 30%, увеличение 150%, мягкость 50%', { strength: 0.3, zoom: 1.5, soft: 0.5 }],
    ['вогнутая −40%, увеличение 70%, центр сбоку', { strength: -0.4, zoom: 0.7, cx: 0.4, cy: 0.55, size: 0.35 }],
    ['эллипс 140×70% с поворотом 25°', { strength: 0.8, width: 1.4, height: 0.7, rotation: 25 }],
    ['прямоугольник без скругления', { form: 1, round: 0, strength: 0.7, size: 0.4 }],
    ['сквиркл 50% с поворотом −10°, вогнутая', { form: 1, round: 0.5, strength: -0.6, size: 0.4, width: 1.2, rotation: -10 }],
    ['по форме слоя, центр сбоку', { form: 2, strength: 0.7, cx: 0.45, cy: 0.55 }],
  ]) {
    const v = { ...BASE, ...values }
    await setFx(id, f, v)
    await snap('lens')
    let worst = 0, where = ''
    for (const [fx, fy] of [[0.55, 0.5], [0.62, 0.47], [0.7, 0.5], [0.45, 0.66], [0.33, 0.4], [0.5, 0.3], [0.58, 0.7]]) {
      const x = Math.round(fx * W), y = Math.round(fy * H)
      const [sx, sy] = source(x, y, W, H, v)
      const p = await pxAt('lens', x, y)
      const e = Math.max(Math.abs(p[0] - ramp(sx, W)), Math.abs(p[1] - ramp(sy, H)))
      if (e > worst) { worst = e; where = `(${x}, ${y}): ${p.slice(0, 2)} против ${ramp(sx, W).toFixed(1)}, ${ramp(sy, H).toFixed(1)}` }
    }
    ok(worst <= 2, `качество ×${quality}, ${label}: расхождение с профилем ${worst.toFixed(2)} уровня ${where}`)
  }
  // За кругом при «Картинке» кадр прежний: угол кадра
  await setFx(id, f, BASE)
  await snap('lens')
  const a = await pxAt('flat', 20, 20), b = await pxAt('lens', 20, 20)
  ok(a.join() === b.join(), `за кругом картинка не тронута: ${a} = ${b}`)
  // «Прозрачно»: за кругом фон проекта, внутри — та же линза
  await setFx(id, f, { ...BASE, strength: 0.6, around: 0 })
  await snap('clear')
  const corner = await pxAt('clear', 20, 20), inner = await pxAt('clear', Math.round(0.62 * W), Math.round(0.47 * H))
  const [sx, sy] = source(Math.round(0.62 * W), Math.round(0.47 * H), W, H, { ...BASE, strength: 0.6 })
  ok(corner.join() === '0,0,0,255', `«Прозрачно»: за кругом фон проекта ${corner}`)
  ok(Math.abs(inner[0] - ramp(sx, W)) <= 2 && Math.abs(inner[1] - ramp(sy, H)) <= 2, `«Прозрачно»: внутри та же линза ${inner.slice(0, 2)}`)
  if (quality === 1) await png('v2-lens-ramp')
}

section('Кромка и объём по формуле')
{
  await reset()
  const file = await drawn('v2-lens-gray', [1080, 1080], `g.fillStyle = 'rgb(128,128,128)'; g.fillRect(0, 0, W, H)`)
  const id = await place(file)
  const f = await addFx(id)
  const R = 0.5 * Math.hypot(1080, 1080) / 2
  // Кромка: c·(1 − g) + белый·g, g = e^(−((R − l)/толщина)²), толщина 3 — пиксели при качестве ×1; за R ± ½ — покрытие
  await setFx(id, f, { ...BASE, strength: 0, rim: 1, rimWidth: 3 })
  await snap('rim')
  let worst = 0, info = ''
  for (let x = Math.floor(540 + R) - 9; x <= Math.floor(540 + R) + 2; x++) {
    const l = Math.hypot(x + 0.5 - 540, 0.5), e = (R - l) / 3, g = Math.exp(-e * e), cover = Math.min(1, Math.max(0, R - l + 0.5))
    const want = 128 + ((128 * (1 - g) + 255 * g) - 128) * cover
    const got = (await pxAt('rim', x, 540))[0]
    if (Math.abs(got - want) > worst) { worst = Math.abs(got - want); info = `x ${x}: ${got} против ${want.toFixed(1)}` }
  }
  ok(worst <= 1.5, `кромка по формуле: расхождение ${worst.toFixed(2)} ${info}`)
  // Объём: c·(1 − (1 − √(1 − r²))), на r = 0,6 — 0,8 от серого
  await setFx(id, f, { ...BASE, strength: 0, shade: 1 })
  await snap('shade')
  const x6 = Math.round(540 + 0.6 * R - 0.5), r6 = Math.hypot(x6 + 0.5 - 540, 0.5) / R
  const s = (await pxAt('shade', x6, 540))[0], want = 128 * Math.sqrt(1 - r6 * r6)
  ok(Math.abs(s - want) <= 1, `объём на r = 0,6: ${s} против ${want.toFixed(1)}`)
  const mid = (await pxAt('shade', 539, 539))[0]
  ok(Math.abs(mid - 128) <= 1, `объём в середине не темнит: ${mid}`)
}

section('Дисперсия')
{
  await reset()
  const file = await drawn('v2-lens-lines', [1080, 1080], `g.fillStyle = '#000'; g.fillRect(0, 0, W, H); g.fillStyle = '#fff'; for (let x = 0; x < W; x += 40) g.fillRect(x, 0, 3, H)`)
  const id = await place(file)
  const f = await addFx(id)
  const spread = async (name) => ev((name) => {
    const { data, W, H } = window.__snaps[name]
    let inside = 0, outside = 0
    for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x++) {
      const i = ((H - 1 - y) * W + x) * 4, d = Math.abs(data[i] - data[i + 2]), r = Math.hypot(x + 0.5 - 540, y + 0.5 - 540) / (0.5 * Math.hypot(1080, 1080) / 2)
      if (r < 0.95) inside = Math.max(inside, d)
      else if (r > 1.05) outside = Math.max(outside, d)
    }
    return { inside, outside }
  }, name)
  await setFx(id, f, { ...BASE, strength: 0.8 })
  await snap('plain')
  const p = await spread('plain')
  await setFx(id, f, { ...BASE, strength: 0.8, disp: 1 })
  await snap('disp')
  const d = await spread('disp')
  ok(p.inside <= 1, `без дисперсии белые линии остаются белыми: |R − B| ≤ ${p.inside}`)
  ok(d.inside >= 60, `с дисперсией линии в линзе расходятся цветом: |R − B| до ${d.inside}`)
  ok(d.outside === 0, `за линзой цвета не расходятся (${d.outside})`)
  await png('v2-lens-disp')
}

section('Линза мышью на холсте: стороны, размер, поворот, сдвиг, отмена')
{
  await reset([1920, 1080])
  const id = await place(path.join(FIX, 'photo.jpg'))
  await ev((id) => window.__editor.getState().setSelection([id]), id)
  const f = await addFx(id)
  await wait(300)
  const button = page.locator('[data-fx-place-button]')
  ok(await page.locator('[data-fx-ring]').count() === 1 && await button.getAttribute('aria-pressed') === 'true', 'добавил линзу — правка на холсте открыта сразу')
  ok((await button.textContent()).includes('На холсте'), 'кнопка в карточке — «На холсте»')
  const box = async (sel) => { const b = await page.locator(sel).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 } }
  const drag = async (from, to, opts = {}) => {
    if (opts.shift) await page.keyboard.down('Shift')
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 })
    await page.mouse.move(to.x, to.y, { steps: 4 })
    const tag = opts.readout ? await page.locator('[data-fx-readout]').textContent().catch(() => '') : ''
    await page.mouse.up()
    if (opts.shift) await page.keyboard.up('Shift')
    // Шаг истории закрывается паузой 280 мс после отпускания мыши: жест — один шаг отмены
    await wait(500)
    return tag
  }
  const val = async (key, def) => (await getFx(id, f, key)) ?? def
  const c0 = await box('[data-fx-handle=center]')
  // Правая сторона: на 60 точек экрана дальше — ширина растёт в той же доле, высота и размер прежние
  const r0 = await box('[data-fx-side=r]')
  const tag = await drag(r0, { x: r0.x + 60, y: r0.y }, { readout: true })
  const width = await val('width', 1)
  const want = (r0.x + 60 - c0.x) / (r0.x - c0.x)
  ok(Math.abs(width - want) < 0.004 && await val('height', 1) === 1 && await val('size', 0.45) === 0.45, `сторона — ширина ${width.toFixed(4)} (по мыши ${want.toFixed(4)}), высота и размер прежние`)
  ok(/Ширина \d+%/.test(tag), `во время жеста рядом значение: «${tag}»`)
  // ⇧ + верхняя сторона: размер целиком, пропорции прежние
  const t0 = await box('[data-fx-side=t]')
  await drag(t0, { x: t0.x, y: t0.y - 40 }, { shift: true })
  const size = await val('size', 0.45), wantSize = 0.45 * (c0.y - t0.y + 40) / (c0.y - t0.y)
  ok(Math.abs(size - wantSize) < 0.003 && Math.abs(await val('width', 1) - width) < 1e-9 && await val('height', 1) === 1, `⇧ + сторона — размер ${size.toFixed(4)} (по мыши ${wantSize.toFixed(4)}), пропорции прежние`)
  // Контур: взял в любом месте и тянешь от центра — размер растёт как расстояние вдоль луча
  const ring = await ev(() => {
    const pg = document.querySelector('[data-fx-ring]'), svg = pg.ownerSVGElement.getBoundingClientRect()
    const pts = pg.getAttribute('points').split(' ').map((p) => p.split(',').map(Number))
    const [x, y] = pts[140]
    return { x: svg.x + x, y: svg.y + y }
  })
  const dir = { x: ring.x - c0.x, y: ring.y - c0.y }, len = Math.hypot(dir.x, dir.y)
  await drag(ring, { x: ring.x + dir.x / len * 50, y: ring.y + dir.y / len * 50 })
  const size2 = await val('size', 0.45)
  ok(Math.abs(size2 - size * (len + 50) / len) < 0.003, `контур — размер ${size.toFixed(4)} → ${size2.toFixed(4)} (по мыши ${(size * (len + 50) / len).toFixed(4)})`)
  // Ручка на ножке: четверть оборота вокруг центра — поворот 90°. Линза меньше — ножка в видимой части холста
  await setFx(id, f, { size: 0.25 })
  await wait(500)
  const k0 = await box('[data-fx-handle=rotate]')
  const arm = Math.hypot(k0.x - c0.x, k0.y - c0.y)
  await drag(k0, { x: c0.x + arm, y: c0.y })
  const turn = await val('rotation', 0)
  ok(Math.abs(turn - 90) < 0.6, `ножка — поворот ${turn.toFixed(2)}°`)
  const side = await box('[data-fx-side=r]')
  ok(Math.abs(side.x - c0.x) < 2 && side.y > c0.y + 20, `после поворота «ширина» смотрит вниз: ${side.x.toFixed(1)}, ${side.y.toFixed(1)}`)
  await shot('v2-lens-canvas')
  // Внутри контура — сдвиг: центр едет вместе с мышью
  await drag({ x: c0.x + 40, y: c0.y - 30 }, { x: c0.x - 60, y: c0.y + 10 })
  const c1 = await box('[data-fx-handle=center]')
  ok(Math.hypot(c1.x - (c0.x - 100), c1.y - (c0.y + 40)) <= 1.5, `тянешь внутри — линза едет: ${c1.x.toFixed(1)}, ${c1.y.toFixed(1)}`)
  // Клик мимо — центр туда
  // Не дальше края холста: справа от него панель (с 2026-12-05 холст между двумя колонками)
  const stageRight = (await page.locator('main').boundingBox()).x + (await page.locator('main').boundingBox()).width
  const target = { x: Math.min(c0.x + 420, stageRight - 40), y: c0.y - 150 }
  await page.mouse.click(target.x, target.y)
  await wait(500)
  const c2 = await box('[data-fx-handle=center]')
  ok(Math.hypot(c2.x - target.x, c2.y - target.y) <= 1.5, `клик ставит центр: ${c2.x.toFixed(1)}, ${c2.y.toFixed(1)} против ${target.x}, ${target.y}`)
  // Отмена — по шагу на жест: клик, затем сдвиг, затем поворот
  await page.mouse.move(5, 500)
  await page.keyboard.press('Meta+KeyZ')
  await wait(150)
  const u1 = await box('[data-fx-handle=center]')
  ok(Math.hypot(u1.x - c1.x, u1.y - c1.y) <= 1.5, 'первая отмена возвращает центр до клика')
  await page.keyboard.press('Meta+KeyZ')
  await wait(150)
  const u2 = await box('[data-fx-handle=center]')
  ok(Math.hypot(u2.x - c0.x, u2.y - c0.y) <= 1.5 && Math.abs(await val('rotation', 0) - turn) < 1e-9, 'вторая — до сдвига, поворот остаётся')
  await page.keyboard.press('Meta+KeyZ')
  await wait(150)
  ok(await val('rotation', 0) === 0, 'третья — поворот 0°')
  // По форме слоя контур — сам слой: на холсте только центр лучей
  await setFx(id, f, { form: 2 })
  await wait(200)
  ok(await page.locator('[data-fx-handle=center]').count() === 1 && await page.locator('[data-fx-ring]').count() === 0 && await page.locator('[data-fx-side]').count() === 0, '«По форме слоя»: только центр, без контура и ручек')
  await page.keyboard.press('Escape')
}

section('Ключи, повтор кадра и перезагрузка')
{
  await reset()
  const id = await place(path.join(FIX, 'photo.jpg'))
  const f = await addFx(id)
  await setFx(id, f, await presetValues('ball'))
  await ev(({ id, fx }) => {
    const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), props = { ...c.props }
    props[`fx:lens:${fx}.size`] = { v: 0, keys: [{ id: 'sa', f: 0, v: 0.2, ease: { kind: 'linear' } }, { id: 'sb', f: 40, v: 0.6, ease: { kind: 'linear' } }] }
    S.getState().updateClip(id, { props })
  }, { id, fx: f })
  await snap('k', 20)
  await snap('k2', 20)
  await snap('jump', 3)
  await snap('k3', 20)
  ok((await diff('k', 'k2')).count === 0 && (await diff('k', 'k3')).count === 0, 'кадр 20 дважды и после прыжка — до байта')
  // Кадр 20 по ключам — размер 40%: тот же кадр, что без ключей с 40%
  await ev(({ id, fx }) => {
    const S = window.__editor, c = S.getState().clips.find((c) => c.id === id)
    window.__keysBackup = c.props[`fx:lens:${fx}.size`]
  }, { id, fx: f })
  await setFx(id, f, { size: 0.4 })
  await snap('static', 20)
  ok((await diff('k', 'static')).count === 0, 'ключи размера: на кадре 20 ровно 40%')
  await ev(({ id, fx }) => {
    const S = window.__editor, c = S.getState().clips.find((c) => c.id === id)
    S.getState().updateClip(id, { props: { ...c.props, [`fx:lens:${fx}.size`]: window.__keysBackup } })
  }, { id, fx: f })
  const sum = () => ev(() => { const d = window.__snaps.e.data; let h = 0; for (let i = 0; i < d.length; i++) h = (Math.imul(h, 31) + d[i]) >>> 0; return h })
  await snap('e', 20)
  const before = await sum()
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => window.__editor?.getState().clips.length > 0 && !window.__editor.getState().importing, null, { timeout: 30000 })
  await wait(800)
  await snap('e', 20)
  ok((await sum()) === before, 'после перезагрузки кадр 20 тот же до байта')
}

section('Превью против экспорта')
{
  await reset([1080, 1080])
  const id = await place(path.join(FIX, 'photo.jpg'))
  const f = await addFx(id)
  await setFx(id, f, await presetValues('loupe'))
  await ev(({ id, fx }) => {
    const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), props = { ...c.props }
    props[`fx:lens:${fx}.cx`] = { v: 0, keys: [{ id: 'xa', f: 0, v: 0.25, ease: { kind: 'linear' } }, { id: 'xb', f: 59, v: 0.75, ease: { kind: 'linear' } }] }
    S.getState().updateClip(id, { props })
  }, { id, fx: f })
  const file = await exportTo(page, 'v2-lens')
  // Порог 36 дБ, как у остальных сверок кадра файла с рендером (потеря H.264). Плюс время: свой кадр ближе, чем через 4
  let worst = Infinity, margin = Infinity
  for (const n of [5, 30, 52]) {
    const a = path.join(OUT, `v2-lens-hook-${n}.png`), b = path.join(OUT, `v2-lens-exp-${n}.png`), c = path.join(OUT, `v2-lens-hook-${n + 4}.png`)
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

section('Текст, корректирующий, «Фону»')
{
  await reset([1080, 1080])
  const tid = await ev(() => {
    const S = window.__editor, P = S.getState().project
    const c = window.__project.newTextClip(P, 0, { duration: 2, text: 'ЛИНЗА' }, { fontSize: 140, position: [540, 540, 0], fill: [1, 1, 1, 1] })
    S.getState().addClip(c)
    return c.id
  })
  const bbox = (name) => ev((name) => {
    const { data, W, H } = window.__snaps[name]
    let y0 = H, y1 = -1
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (data[((H - 1 - y) * W + x) * 4] > 40) { y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
    return [y0, y1]
  }, name)
  await snap('text')
  const tf = await addFx(tid)
  // Круг выше рамки текста: увеличенная середина выносит буквы за рамку по высоте, слой не обрезан ею
  await setFx(tid, tf, { ...BASE, strength: 0.4, zoom: 1.6, size: 0.75 })
  await snap('textLens')
  const [a, b] = [await bbox('text'), await bbox('textLens')]
  ok(b[0] < a[0] - 20 && b[1] > a[1] + 20, `буквы под линзой выходят за прежнюю рамку по высоте: ${a} → ${b}`)
  await png('v2-lens-text')

  await reset([1920, 1080])
  const pid = await place(path.join(FIX, 'photo.jpg'))
  await snap('photo')
  const aid = await ev(() => {
    const S = window.__editor, c = window.__project.newAdjustClip(S.getState().project, 0, { duration: 2 })
    S.getState().addClip(c)
    return c.id
  })
  const af = await addFx(aid)
  await setFx(aid, af, { ...BASE, strength: 0.8, size: 0.3, cx: 0.3, cy: 0.5 })
  await snap('adjust')
  const out = await pxAt('photo', 1700, 540), out2 = await pxAt('adjust', 1700, 540)
  ok(Math.max(...out.map((v, i) => Math.abs(v - out2[i]))) <= 1, `корректирующий: за линзой кадр прежний ${out} ≈ ${out2}`)
  ok((await diff('photo', 'adjust')).count > 10000, 'корректирующий: под линзой кадр изменён')
  await png('v2-lens-adjust')
  void pid

  // Круг с «Фону»: линза в силуэте круга гнёт то, что под ним. Радиус круга — половина стороны: размер 1/√2 половины диагонали
  const sid = await ev(() => {
    const S = window.__editor, P = S.getState().project
    const c = window.__project.newShapeClip(P, 0, { duration: 2, fxTarget: 'back' }, { size: [460, 460, 0], radius: 230, fill: [1, 1, 1, 0.08], position: [1300, 560, 0] })
    S.getState().addClip(c)
    return c.id
  })
  await ev((aid) => window.__editor.setState({ clips: window.__editor.getState().clips.filter((c) => c.id !== aid) }), aid)
  const sf = await addFx(sid)
  await setFx(sid, sf, { ...BASE, strength: 0.9, size: Math.SQRT1_2, around: 1, rim: 0.5, disp: 0.3 })
  await snap('back')
  const far = await pxAt('back', 300, 540), far0 = await pxAt('photo', 300, 540)
  ok(Math.max(...far.map((v, i) => Math.abs(v - far0[i]))) <= 1, `«Фону»: вдали от круга кадр прежний ${far} ≈ ${far0}`)
  await png('v2-lens-back')
  // Линза «Фону» привязана к рамке фигуры: ручки на холсте там же, где у линзы «Слою», а не в плоскости кадра
  await setFx(sid, sf, { cx: 0.3, cy: 0.6, size: 0.4, rotation: 0 })
  await ev(({ sid, sf }) => window.__editor.setState({ selection: [sid], fxEdit: { clipId: sid, effectId: sf } }), { sid, sf })
  await wait(300)
  const handles = () => ev(() => ['center', 'rotate'].map((k) => { const b = document.querySelector(`[data-fx-handle=${k}]`).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2] }))
  const onBack = await handles()
  await ev((sid) => window.__editor.getState().updateClip(sid, { fxTarget: 'self' }), sid)
  await wait(300)
  const onSelf = await handles()
  const shift = Math.max(...onBack.flatMap((p, i) => p.map((v, j) => Math.abs(v - onSelf[i][j]))))
  ok(shift <= 0.5, `«Фону» и «Слою»: центр и ножка на холсте на одном месте (расхождение ${shift.toFixed(2)} точки)`)
  await ev((sid) => window.__editor.getState().updateClip(sid, { fxTarget: 'back' }), sid)
  await shot('v2-lens-back-canvas')
}

section('Пресеты глазами')
{
  await reset([1920, 1080])
  const id = await place(path.join(FIX, 'photo.jpg'))
  const f = await addFx(id)
  const NAMES = await ev(() => window.__fx.EFFECTS.find((e) => e.type === 'lens').presets.map((p) => p.id))
  for (const name of NAMES) {
    await setFx(id, f, await presetValues(name))
    await png(`v2-lens-photo-${name}`)
  }
}

ok(app.errors.length === 0, `нет ошибок консоли ${app.errors.join(' | ')}`)
await app.close()
finish()
