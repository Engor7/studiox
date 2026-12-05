// «Желе» и пластичные появления, ряд вариантов движения рисунка: нейтральность до байта, сжатие и изгиб по формуле до пикселя, инерция от ключей
// затухает до байта, повтор кадра и перезагрузка, превью против экспорта, библиотека мышью, раскадровки глазами.
import fs from 'node:fs'
import path from 'node:path'
import { exportFrame, exportTo, finish, FIX, hookPng, importFile, ok, open, OUT, psnrOf, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 150) => page.waitForTimeout(ms)
const reset = (size = [1080, 1080]) => ev((size) => {
  window.__playback.pause()
  window.__editor.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, fxEdit: null, maskSel: null, range: null, graphOpen: false, graphFocus: null, animPreview: null, stageView: { scale: null, ox: 0, oy: 0 } })
  window.__editor.getState().setProject({ width: size[0], height: size[1], fps: 30, quality: 1, background: '#000000', motionBlur: false })
  window.__playback.seek(0)
}, size)
const shape = (values = {}, extra = {}) => ev(({ values, extra }) => {
  const S = window.__editor, P = S.getState().project
  const c = window.__project.newShapeClip(P, 0, { duration: 4, ...extra }, { radius: 0, size: [320, 200, 0], fill: [1, 1, 1, 1], strokeWidth: 0, position: [P.width / 2, P.height / 2, 0], ...values })
  S.getState().setSelection([]); S.getState().addClip(c); S.getState().setSelection([c.id])
  return c.id
}, { values, extra })
const addFx = (id) => ev((id) => window.__effects.addEffect(id, 'jelly'), id)
const setFx = (id, fx, values) => ev(({ id, fx, values }) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), props = { ...c.props }
  for (const k in values) props[`fx:jelly:${fx}.${k}`] = { v: values[k], keys: [] }
  S.getState().updateClip(id, { props })
}, { id, fx, values })
const snap = (name, n = 0) => ev(async ({ name, n }) => { window.__snaps ??= {}; window.__snaps[name] = await window.__frame.framePixels(n) }, { name, n })
const diff = (a, b) => ev(({ a, b }) => {
  const A = window.__snaps[a].data, B = window.__snaps[b].data
  let max = 0, count = 0
  for (let i = 0; i < A.length; i++) { const d = Math.abs(B[i] - A[i]); max = Math.max(max, d); if (d) count++ }
  return { max, count }
}, { a, b })
/** Край белой фигуры: первая и последняя строка/столбец, где красный выше половины, — с долей покрытия соседнего пикселя */
const extent = (name, axis, at) => ev(({ name, axis, at }) => {
  const { data, W, H } = window.__snaps[name]
  const v = (x, y) => data[((H - 1 - y) * W + x) * 4] / 255
  const n = axis === 'col' ? H : W, get = (i) => axis === 'col' ? v(at, i) : v(i, at)
  // Делим на самое яркое: полупрозрачный слой в начале появления меряется так же, как непрозрачный
  let sum = 0, first = -1, weighted = 0, peak = 0
  for (let i = 0; i < n; i++) peak = Math.max(peak, get(i))
  for (let i = 0; i < n; i++) { const c = get(i) / (peak || 1); sum += c; weighted += c * i; if (first < 0 && c > 0.5) first = i }
  return { size: sum, centroid: sum ? weighted / sum : -1, first }
}, { name, axis, at })
/** Центр масс строки: куда сдвинута фигура на этой высоте */
const rowCenter = (name, y) => extent(name, 'row', y).then((r) => r.centroid)
const sheet = async (name, frames, cols) => {
  const b64 = await ev(async ({ frames, cols }) => {
    const shots = []
    for (const n of frames) {
      const s = await window.__frame.framePng(n)
      shots.push(await createImageBitmap(await (await fetch(`data:image/png;base64,${s}`)).blob()))
    }
    const w = 270, h = Math.round(w * shots[0].height / shots[0].width), rows = Math.ceil(shots.length / cols)
    const cv = new OffscreenCanvas(cols * w, rows * h), g = cv.getContext('2d')
    shots.forEach((b, i) => g.drawImage(b, (i % cols) * w, Math.floor(i / cols) * h, w, h))
    g.fillStyle = '#ff0'; g.font = '14px sans-serif'
    frames.forEach((n, i) => g.fillText(String(n), (i % cols) * w + 6, Math.floor(i / cols) * h + 18))
    const buf = new Uint8Array(await (await cv.convertToBlob({ type: 'image/png' })).arrayBuffer())
    let bin = ''
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
    return btoa(bin)
  }, { frames, cols })
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(b64, 'base64'))
}

section('Нейтральность')
{
  await reset()
  const id = await shape()
  await snap('plain')
  const fx = await addFx(id)
  await snap('neutral')
  let d = await diff('plain', 'neutral')
  ok(d.count === 0, `эффект на неподвижном слое не меняет кадр до байта: ${d.count} байт`)
  await setFx(id, fx, { squash: 0.002 })
  await snap('tiny')
  d = await diff('plain', 'tiny')
  ok(d.count > 0 && d.max <= 255, `сжатие 0,2% уже идёт через шейдер: меняет ${d.count} байт`)
  await setFx(id, fx, { squash: 0, amount: 0, liquid: 0.5 })
  await snap('zero')
  d = await diff('plain', 'zero')
  ok(d.count === 0, `Сила 0 при Волнах — кадр до байта: ${d.count}`)
}

section('Сжатие по формуле: площадь сохраняется, бока выгибаются')
{
  await reset()
  const id = await shape()
  const fx = await addFx(id)
  await setFx(id, fx, { squash: 0.5, anchor: 0 })
  await snap('sq')
  // k = 1 + 0,6·s = 1,3: высота по оси 200·1,3 = 260; в середине ширина 320/1,3 = 246,2
  const col = await extent('sq', 'col', 540), row = await extent('sq', 'row', 540)
  ok(Math.abs(col.size - 260) <= 1.5, `высота в центре 260 px: ${col.size.toFixed(2)}`)
  ok(Math.abs(row.size - 320 / 1.3) <= 1.5, `ширина в середине 246,2 px: ${row.size.toFixed(2)}`)
  // Строка, пришедшая из 0,9 исходной полувысоты: колокол 1 − 0,55·0,9² — бока ближе к исходной ширине, бочка/талия
  const y = Math.round(540 - 0.9 * 130), u = 0.9, across = 1 + (1 / 1.3 - 1) * (1 - 0.55 * u * u)
  const edge = await extent('sq', 'row', y)
  ok(Math.abs(edge.size - 320 * across) <= 2, `у верха ширина ${(320 * across).toFixed(1)} px по колоколу: ${edge.size.toFixed(2)}`)
  await setFx(id, fx, { squash: -0.5 })
  await snap('flat')
  const c2 = await extent('flat', 'col', 540), r2 = await extent('flat', 'row', 540)
  ok(Math.abs(c2.size - 140) <= 1.5 && Math.abs(r2.size - 320 / 0.7) <= 2, `сплющивание: высота 140, ширина 457,1 px: ${c2.size.toFixed(1)} × ${r2.size.toFixed(1)}`)
}

section('Изгиб с опорой снизу: низ на месте, верх уходит на 0,45·высоты·изгиб')
{
  await reset()
  const id = await shape()
  const fx = await addFx(id)
  await setFx(id, fx, { sway: 0.5, anchor: 1 })
  await snap('sway')
  const bottom = await rowCenter('sway', 638), top = await rowCenter('sway', 442)
  // u = 196/200 у верхней строки: сдвиг 0,45·200·0,5·u² = 43,2
  const expect = 0.45 * 200 * 0.5 * (196 / 200) ** 2
  ok(Math.abs(bottom - 539.5) <= 0.6, `низ на месте: ${bottom.toFixed(2)}`)
  ok(Math.abs(top - 539.5 - expect) <= 1, `верх сдвинут на ${expect.toFixed(1)} px: ${(top - 539.5).toFixed(2)}`)
  await setFx(id, fx, { sway: 0, twist: 90, anchor: 0 })
  await snap('twist')
  // Поворот сохраняет расстояние до центра: круг радиусом полувысоты целиком внутри фигуры и остаётся белым; рисунок симметричен
  const c = await extent('twist', 'row', 540)
  const sym = await ev(() => {
    const { data, W, H } = window.__snaps.twist
    let max = 0
    for (let y = 300; y < 780; y++) for (let x = 300; x < 780; x++) max = Math.max(max, Math.abs(data[(y * W + x) * 4] - data[((H - 1 - y) * W + (W - 1 - x)) * 4]))
    return max
  })
  ok(c.size >= 199 && (await diff('plain', 'twist')).count > 0, `закрутка: середина цела (${c.size.toFixed(1)} px ≥ 200), края повёрнуты`)
  // Два уровня: на резком белом крае (255 уровней на пиксель) расхождение sin/cos в float ~0,005 px
  ok(sym <= 2, `закрутка центрально симметрична: ${sym}`)
}

section('Инерция: тело отстаёт от движения по ключам и успокаивается до байта')
{
  await reset()
  const id = await shape({}, { duration: 5 })
  await ev((id) => {
    const S = window.__editor, c = S.getState().clips.find((c) => c.id === id)
    S.getState().updateClip(id, { props: { ...c.props, position: { v: [300, 540, 0], keys: [{ id: 'a', f: 0, v: [300, 540, 0], ease: { kind: 'fn', fn: 'inOutCubic' } }, { id: 'b', f: 15, v: [780, 540, 0], ease: { kind: 'linear' } }] } } })
  }, id)
  for (const n of [18, 90]) await snap(`ref-${n}`, n)
  await addFx(id)
  for (const n of [8, 18, 26, 90]) await snap(`in-${n}`, n)
  // Опора снизу: сдвиг верхней строки относительно нижней по формуле шейдера — изгиб = soft(1,5·отставание/высоту), сдвиг 0,45·200·изгиб·u²
  const lag = await ev(async () => {
    const m = await import('/src/lib/jelly.ts'), S = window.__editor.getState(), c = S.clips[0]
    return Array.from({ length: 61 }, (_, n) => m.jellyMotion(c, n / 30, 30, S.project, 2.5, 0.22).x)
  })
  const shift = (x) => { const g = 1.5 * x / 200; return 0.45 * 200 * (g / Math.sqrt(1 + g * g)) * (196 / 200) ** 2 - 0.45 * 200 * (g / Math.sqrt(1 + g * g)) * (2 / 200) ** 2 }
  for (const n of [8, 18, 26]) {
    const dx = (await rowCenter(`in-${n}`, 442)) - (await rowCenter(`in-${n}`, 638))
    ok(Math.abs(dx - shift(lag[n])) <= 1, `кадр ${n}: верх сдвинут на ${shift(lag[n]).toFixed(1)} px по отставанию: ${dx.toFixed(1)}`)
  }
  ok(lag[8] < -5, `в разгоне вправо тело отстаёт влево: ${lag[8].toFixed(1)} ед.`)
  const turns = lag.slice(15).reduce((a, v, i, l) => a + (i && Math.sign(v) !== Math.sign(l[i - 1]) ? 1 : 0), 0)
  ok(turns >= 3, `после остановки тело качается туда-сюда: смен стороны ${turns}`)
  const amp = (from, to) => Math.max(...lag.slice(from, to).map(Math.abs))
  ok(amp(30, 45) < amp(15, 30) * 0.6, `и затухает: размах ${amp(15, 30).toFixed(1)} → ${amp(30, 45).toFixed(1)}`)
  let d = await diff('ref-90', 'in-90')
  ok(d.count === 0, `через 2,5 с после остановки — кадр без эффекта до байта: ${d.count}`)
  await snap('again-18', 18)
  d = await diff('in-18', 'again-18')
  ok(d.count === 0, `тот же кадр повторно — до байта: ${d.count}`)
  const digest = (name) => ev(async (name) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', window.__snaps[name].data))).join(), name)
  const before = await digest('in-18')
  await sheet('v3-jelly-inertia', [0, 4, 8, 12, 15, 18, 21, 24, 28, 34, 42, 60], 6)
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => window.__editor?.getState().clips.length > 0)
  await wait(800)
  await snap('reload-18', 18)
  ok((await ev(() => window.__editor.getState().clips[0].effects.map((e) => e.type).join())) === 'jelly', 'эффект на месте после перезагрузки')
  ok((await digest('reload-18')) === before, 'кадр после перезагрузки — до байта')
}

section('Пластичные появления: скрытый шаг «Желе» по позе появления')
{
  await reset()
  const id = await shape()
  await snap('still', 45)
  await ev(async (id) => { const m = await import('/src/lib/enterExit.ts'); window.__editor.getState().updateClip(id, { enter: m.makeAnim('jelly', 30) }) }, id)
  const poses = await ev(async () => {
    const m = await import('/src/lib/enterExit.ts'), c = window.__editor.getState().clips[0]
    return [3, 6, 11, 16].map((n) => { const v = m.animAt(c, n / 30, 30); return { n, squash: v.squash, scale: v.scale } })
  })
  for (const p of poses) {
    await snap(`pose-${p.n}`, p.n)
    const k = Math.max(0.3, 1 + 0.6 * p.squash), col = await extent(`pose-${p.n}`, 'col', 540)
    ok(Math.abs(col.size - 200 * p.scale * k) <= 2, `кадр ${p.n}: высота ${(200 * p.scale * k).toFixed(1)} px по позе (сжатие ${p.squash.toFixed(3)}): ${col.size.toFixed(1)}`)
  }
  await snap('after', 45)
  const d = await diff('still', 'after')
  ok(d.count === 0, `после появления — кадр без анимации до байта: ${d.count}`)
  await sheet('v3-jelly-enter', [0, 2, 4, 6, 8, 10, 12, 14, 17, 20, 24, 30], 6)
}

section('Экспорт совпадает с превью')
{
  await reset()
  const id = await shape({}, { duration: 2 })
  await ev(async (id) => {
    const m = await import('/src/lib/enterExit.ts'), S = window.__editor, c = S.getState().clips.find((c) => c.id === id)
    S.getState().updateClip(id, { enter: m.makeAnim('blob', 24), props: { ...c.props, position: { v: [300, 540, 0], keys: [{ id: 'a', f: 20, v: [300, 540, 0], ease: { kind: 'fn', fn: 'inOutCubic' } }, { id: 'b', f: 34, v: [780, 540, 0], ease: { kind: 'linear' } }] } } })
  }, id)
  await addFx(id)
  const file = await exportTo(page, 'v3-jelly')
  let worst = Infinity
  for (const n of [8, 16, 38]) {
    const a = path.join(OUT, `v3-jelly-hook-${n}.png`), b = path.join(OUT, `v3-jelly-exp-${n}.png`)
    await hookPng(page, n, a)
    exportFrame(file, n, b)
    worst = Math.min(worst, psnrOf(a, b))
  }
  // 36 дБ — общий порог «кадр файла против рендера» (потеря H.264 4:2:0 на резком белом крае)
  ok(worst > 36, `кадры экспорта совпадают с рендером: PSNR не ниже ${worst.toFixed(1)} дБ`)
}

section('Библиотека мышью: вкладка «Пластичные», просмотр и выбор')
{
  await reset([1080, 1350])
  const id = await shape({ size: [520, 360, 0], fill: [0.36, 0.55, 1, 1], radius: 40 })
  await page.locator('[data-side-tab="anim"]').click()
  await page.locator('[data-animation=enter]').scrollIntoViewIfNeeded()
  await wait(200)
  await page.locator('[data-animation="enter"] [data-anim-library-open]').click()
  await wait(250)
  await page.locator('[data-anim-category="jelly"]').click()
  await wait(250)
  const ids = await page.locator('[data-anim-library] [data-anim-preset]').evaluateAll((els) => els.map((e) => e.dataset.animPreset))
  ok(['jelly', 'drop', 'zero-g', 'blob', 'taffy', 'wobble'].every((p) => ids.includes(p)) && ids.length === 27, `вкладка показывает пластичные: ${ids.length}`)
  const thumb = page.locator('[data-anim-preset="zero-g"]').first()
  const box = await thumb.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.move(box.x + box.width / 2 + 2, box.y + box.height / 2)
  await wait(500)
  ok((await ev(() => window.__editor.getState().animPreview?.animation.preset)) === 'zero-g', 'наведение показывает пресет на холсте')
  await shot('v3-jelly-library')
  await page.locator('[data-anim-preset="jelly"]').first().click()
  await wait(200)
  ok((await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).enter?.preset, id)) === 'jelly', 'клик ставит «Желе»')
  await page.keyboard.press('Escape')
  await wait(200)
  await shot('v3-jelly-card')
  await page.locator('[data-side-tab="effects"]').click()
}

section('Ряд «Нет / Дышит / Мерцает» только там, где он работает, и выбор подсвечивается')
for (const [type, expect] of [['jelly', 0], ['bgTopo', 4], ['noise', 0], ['bgDots', 5]]) {
  await reset()
  await shape()
  const fx = await ev((type) => window.__effects.addEffect(window.__editor.getState().clips[0].id, type), type)
  await wait(400)
  const group = page.locator(`[data-effect="${fx}"] [data-subgroup="Движение"]`)
  await group.scrollIntoViewIfNeeded()
  if (!(await group.locator('[data-motion-preset]').count()) && !(await group.locator('[data-param]').count())) await group.locator('button').first().click()
  await wait(200)
  const labels = await group.locator('[data-motion-preset]').evaluateAll((els) => els.map((e) => e.dataset.motionPreset))
  ok(labels.length === expect, `${type}: вариантов в ряду ${expect}: ${labels.join(', ') || 'нет'}`)
  const wrong = []
  for (const label of [...labels.slice(1), labels[0]].filter(Boolean)) {
    const b = await group.locator(`[data-motion-preset="${label}"]`).boundingBox()
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
    await wait(200)
    const on = await group.locator('[data-motion-preset][aria-pressed="true"]').evaluateAll((els) => els.map((e) => e.dataset.motionPreset).join())
    if (on !== label) wrong.push(`${label}→${on || '—'}`)
  }
  if (expect) ok(wrong.length === 0, `${type}: клик подсвечивает нажатый вариант${wrong.length ? ': ' + wrong.join(', ') : ''}`)
}

{
  // Рёбра стекла меняются только поперёк: «Плывёт» вниз у вертикальных рёбер раньше давал тот же кадр до байта
  await reset()
  const id = await shape({ size: [600, 400, 0], fill: [0.2, 0.5, 0.9, 1] })
  const fx = await ev((id) => window.__effects.addEffect(id, 'glass'), id)
  await ev(({ id, fx }) => {
    const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), props = { ...c.props }
    for (const [k, v] of Object.entries({ pattern: 1, patAmount: 1, mDriftY: -40 })) props[`fx:glass:${fx}.${k}`] = { v, keys: [] }
    S.getState().updateClip(id, { props })
  }, { id, fx })
  await snap('ribs-30', 30)
  await snap('ribs-34', 34)
  const d = await diff('ribs-30', 'ribs-34')
  ok(d.count > 1000, `рифлёное стекло: «Плывёт» вниз двигает рёбра — за 4 кадра меняется ${d.count} байт`)
}

section('Окно поведений у кнопки ∿: у нижнего края и после добавления поведения')
{
  await reset()
  const id = await shape()
  const fx = await addFx(id)
  const path = `fx:jelly:${fx}.squash`
  await ev(({ id, path }) => {
    const S = window.__editor, c = S.getState().clips.find((c) => c.id === id)
    S.getState().updateClip(id, { props: { ...c.props, [path]: { v: 0, keys: [{ id: 'k1', f: 0, v: -0.4, ease: { kind: 'fn', fn: 'inOutSine' } }, { id: 'k2', f: 20, v: 0.4, ease: { kind: 'fn', fn: 'inOutSine' } }] } } })
  }, { id, path })
  await wait(400)
  const form = page.locator(`[data-effect="${fx}"] [data-subgroup="Форма"]`)
  if (!(await form.locator('[data-behavior-button]').count())) { await form.scrollIntoViewIfNeeded(); await form.locator('button').first().click(); await wait(250) }
  const btn = page.locator(`[data-effect="${fx}"] [data-behavior-button="${path}"]`)
  // Кнопка у нижнего края окна: раньше окно по прикидке высоты закрывало её, а с поведением отрывалось вверх
  await btn.evaluate((el) => { const sc = el.closest('.overflow-y-auto'); if (sc) sc.scrollTop -= (innerHeight - 160) - el.getBoundingClientRect().top })
  await wait(200)
  const gap = () => ev((path) => {
    const p = document.querySelector(`[data-behavior-panel="${path}"]`).getBoundingClientRect(), b = document.querySelector(`[data-behavior-button="${path}"][aria-expanded="true"]`).getBoundingClientRect()
    return p.top >= b.bottom ? p.top - b.bottom : b.top - p.bottom
  }, path)
  await btn.click()
  await wait(300)
  const g1 = await gap()
  await page.locator(`[data-behavior-panel="${path}"] [data-behavior-add="Повтор ключей"]`).click()
  await wait(400)
  const g2 = await gap()
  // 6 px — заданный зазор; ±1,5 — округление рамки и дробных координат
  ok(Math.abs(g1 - 6) <= 1.5 && Math.abs(g2 - 6) <= 1.5, `окно вплотную к кнопке: зазор ${g1.toFixed(1)} px, с повтором ключей ${g2.toFixed(1)} px`)
  await page.keyboard.press('Escape')
}

section('Раскадровки пресетов на фото и тексте')
{
  await reset([1080, 1350])
  const photo = path.join(FIX, 'photo.jpg')
  if (fs.existsSync(photo)) {
    await importFile(page, photo, 1)
    await ev(() => { const S = window.__editor, c = S.getState().clips.at(-1); window.__keys.writeProp(c.id, 'scale', [0.42, 0.42, 1]); S.getState().updateClip(c.id, { duration: 3 }) })
  }
  await ev(() => {
    const S = window.__editor, P = S.getState().project
    const c = window.__project.newTextClip(P, 0, { duration: 3, text: 'ЖЕЛЕ' }, { fontSize: 200, position: [540, 1080, 0] })
    S.getState().addClip(c)
  })
  for (const preset of ['jelly', 'zero-g', 'taffy', 'whirlpool', 'drop', 'portal', 'jelly-flip', 'flag-3d', 'boing', 'slime', 'wring', 'shiver', 'ball-3d', 'liquid-tunnel']) {
    await ev(async (preset) => {
      const m = await import('/src/lib/enterExit.ts'), S = window.__editor
      for (const c of S.getState().clips) S.getState().updateClip(c.id, { enter: m.makeAnim(preset, 30) })
    }, preset)
    await sheet(`v3-jelly-sheet-${preset}`, [1, 3, 5, 7, 9, 12, 15, 18, 22, 26], 5)
  }
}

ok(errors.length === 0, `нет ошибок в консоли${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`)
await app.close()
finish()
