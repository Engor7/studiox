// Термокарта: цвета по формуле, силуэт, полупрозрачность, содержимое и размытие, интерфейс, ключи, 4K и экспорт.
import fs from 'node:fs'
import { writeStrip } from './strip.mjs'
import path from 'node:path'
import { exportTo, finish, FIX, hookPng, importFile, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const reset = (width = 640, height = 360, background = '#000000') => ev(({ width, height, background }) => {
  window.__playback.pause()
  window.__editor.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, range: null, fxEdit: null })
  window.__editor.getState().setProject({ width, height, fps: 30, quality: 1, background, motionBlur: false })
  window.__playback.seek(0)
}, { width, height, background })
const layer = (kind = 'text', props = {}, extra = {}) => ev(({ kind, props, extra }) => {
  const s = window.__editor.getState(), P = s.project
  const c = kind === 'text'
    ? window.__project.newTextClip(P, 0, { text: 'FLOW', duration: 3610, ...extra }, { fontSize: 200, position: [P.width / 2, P.height / 2, 0], ...props })
    : window.__project.newShapeClip(P, 0, { duration: 3610, ...extra }, { radius: 0, fill: [0.2, 0.4, 0.6, 1], size: [P.width, P.height, 0], position: [P.width / 2, P.height / 2, 0], ...props })
  s.addClip(c)
  return c.id
}, { kind, props, extra })
const add = (id) => ev((id) => window.__effects.addEffect(id, 'thermal'), id)
const set = (id, fx, values) => ev(({ id, fx, values }) => {
  const s = window.__editor.getState(), c = s.clips.find((c) => c.id === id), props = { ...c.props }
  for (const k in values) props[`fx:thermal:${fx}.${k}`] = { v: values[k], keys: [] }
  s.updateClip(id, { props })
}, { id, fx, values })
const keys = (id, fx, key, frames) => ev(({ id, fx, key, frames }) => {
  const s = window.__editor.getState(), c = s.clips.find((c) => c.id === id), p = `fx:thermal:${fx}.${key}`
  s.updateClip(id, { props: { ...c.props, [p]: { v: frames[0][1], keys: frames.map(([f, v], i) => ({ id: `thermal-${key}-${i}`, f, v, ease: { kind: 'linear' } })) } } })
}, { id, fx, key, frames })
const snap = (name, n = 0) => ev(async ({ name, n }) => { window.__snaps ??= {}; window.__snaps[name] = await window.__frame.framePixels(n) }, { name, n })
const diff = (a, b) => ev(({ a, b }) => {
  const A = window.__snaps[a].data, B = window.__snaps[b].data
  let max = 0, count = 0
  for (let i = 0; i < A.length; i++) { const d = Math.abs(B[i] - A[i]); max = Math.max(max, d); if (d) count++ }
  return { max, count }
}, { a, b })
const black = (name) => ev((name) => window.__snaps[name].data.every((x, i) => i % 4 === 3 || x === 0), name)
const pixel = (name, x, y) => ev(({ name, x, y }) => {
  const a = window.__snaps[name], i = ((a.H - 1 - y) * a.W + x) * 4
  return [...a.data.slice(i, i + 4)]
}, { name, x, y })
const png = (name, n = 0) => hookPng(page, n, path.join(OUT, `${name}.png`))

try {
section('Меню и нейтральность')
await reset()
let id = await layer()
await snap('plain')
await ev((id) => window.__editor.getState().setSelection([id]), id)
await page.locator('[data-side-tab="effects"]').click(); await page.locator('[data-fx-list-toggle][aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()))
await page.getByRole('button', { name: 'Термокарта', exact: true }).click()
let fx = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).effects[0]?.id, id)
ok(!!fx, '«Термокарта» добавляется настоящей кнопкой')
await set(id, fx, { amount: 0 }); await snap('neutral')
ok((await diff('plain', 'neutral')).max === 0, 'сила 0: исходный кадр до байта')
await set(id, fx, { amount: 0.000001 }); await snap('tiny')
ok((await diff('plain', 'tiny')).max <= 1, 'почти нулевая сила: не больше уровня округления')

section('Температура: заданные цвета и смешение, сохранение альфы')
await reset(320, 180)
id = await layer('rect'); fx = await add(id)
await set(id, fx, { move: 4, source: 1, palette: 0, grain: 0, tone: 0.35, speed: 0, variation: 0, colorSpeed: 0, blur: 0, halo: 0 })
await snap('core')
let p = await pixel('core', 160, 90)
ok(p.slice(0, 3).every((v, i) => Math.abs(v - [8, 29, 69][i]) <= 1), `цвет полной плотности: #081d45 ±1 (${p})`)
// Полная плотность: t=1−(Нагрев−0,35)·0,8. Нагрев 0,725 даёт t=0,7 — середину цветов 3 и 4
await set(id, fx, { tone: 0.725 }); await snap('middle')
p = await pixel('middle', 160, 90)
ok(p.slice(0, 3).every((v, i) => Math.abs(v - ([53, 207, 255][i] + [18, 62, 161][i]) / 2) <= 1), `середина градиента по формуле ±1 (${p})`)
const custom = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`color${i}`, [0.8, 0.2, 0.4, 0.5]]))
await set(id, fx, { palette: 6, ...custom }); await snap('alphaBlack')
await ev(() => window.__editor.getState().setProject({ background: '#ffffff' })); await snap('alphaWhite')
let a = await pixel('alphaBlack', 160, 90), b = await pixel('alphaWhite', 160, 90)
ok(a.slice(0, 3).every((v, i) => Math.abs(v - [102, 25.5, 51][i]) <= 1) && b.slice(0, 3).every((v, i) => Math.abs(v - a[i] - 127.5) <= 1), 'свои цвета: RGB и прозрачность 50% по формуле, без тёмного ореола')
await reset(320, 180)
id = await layer('rect', { fill: [1, 1, 1, 0.4], size: [200, 100, 0] }); fx = await add(id)
await set(id, fx, { grain: 0, move: 4, source: 1, palette: 0, tone: 0.35, speed: 0, variation: 0, colorSpeed: 0, blur: 0, halo: 0 }); await snap('translucent')
p = await pixel('translucent', 160, 90)
ok(p.slice(0, 3).every((v, i) => Math.abs(v - [8, 29, 69][i] * 0.4) <= 1), 'полупрозрачная фигура сохраняет 40% непрозрачности')
const edgeA = await pixel('translucent', 61, 90), edgeB = await pixel('translucent', 160, 41)
ok(edgeA.slice(0, 3).every((v, i) => Math.abs(v - edgeB[i]) <= 1) && edgeA[0] - p[0] > 10, 'термоцвет следует контуру: на одинаковой глубине двух разных краёв одинаковый цвет, сердцевина другая')
await set(id, fx, { blur: 4 }); await snap('blurBlack')
await ev(() => window.__editor.getState().setProject({ background: '#ffffff' })); await snap('blurWhite')
const ba = await pixel('blurBlack', 56, 90), bw = await pixel('blurWhite', 56, 90)
let weights = 0, tail = 0
for (let i = -16; i <= 16; i++) { const w = Math.exp(-0.5 * (i / 4) ** 2); weights += w; if (i >= 4) tail += w }
const expectedAlpha = 255 * 0.4 * tail / weights, observedAlpha = 255 - (bw[0] - ba[0])
// Восстановление альфы из двух округлённых цветов: суммарное округление не больше уровня
ok(Math.abs(observedAlpha - expectedAlpha) <= 1, `размытие σ=4 реально выходит за край: альфа ${observedAlpha} = ${expectedAlpha.toFixed(2)} ±1`)
await ev(() => window.__editor.getState().setProject({ background: '#000000' }))
const outside = await pixel('translucent', 10, 10)
ok(outside.slice(0, 3).every((x) => x === 0), 'за силуэтом и его ореолом нет цветной рамки')

section('Движение, ключи скорости и разрез')
await reset()
id = await layer()
await snap('shapeBlack')
await ev(() => window.__editor.getState().setProject({ background: '#ffffff' })); await snap('shapeWhite')
await ev(() => window.__editor.getState().setProject({ background: '#000000' }))
fx = await add(id)
await set(id, fx, { speed: 0, colorSpeed: 0, blur: 0, halo: 0 }); await snap('still0'); await snap('still90', 90)
ok((await diff('still0', 'still90')).max === 0, 'скорость 0 останавливает весь рисунок до байта')
await set(id, fx, { speed: 0.25 })
await snap('first'); await snap('hour', 108000)
ok((await diff('first', 'hour')).max === 0, 'на 3600 с фаза возвращается без потери точности, до байта')
await snap('motion', 30); await snap('repeat', 30); await snap('jump', 7); await snap('back', 30)
ok((await diff('motion', 'repeat')).max === 0 && (await diff('motion', 'back')).max === 0, 'повтор и прыжок детерминированы до байта')
for (let n = 0; n <= 30; n++) await ev((n) => window.__playback.seek(n / 30), n)
await snap('played', 30)
ok((await diff('motion', 'played')).max === 0, 'последовательное проигрывание даёт тот же кадр до байта')
for (let move = 0; move < 5; move++) {
  await set(id, fx, { move }); await snap(`mode${move}`, 30); await snap(`mode${move}later`, 60)
  ok((await diff(`mode${move}`, `mode${move}later`)).count > 1000, `вид движения ${move}: меняется не менее 1000 значений пикселей`)
  await png(`v2-thermal-motion-${move}`, 30)
  await ev(() => window.__editor.getState().setProject({ background: '#ffffff' })); await snap(`shapeMode${move}`, 30)
  await ev(() => window.__editor.getState().setProject({ background: '#000000' }))
}
const shapeError = await ev(() => {
  const a = window.__snaps.shapeBlack.data, b = window.__snaps.shapeWhite.data
  let max = 0
  for (let mode = 0; mode < 5; mode++) {
    const c = window.__snaps[`mode${mode}`].data, d = window.__snaps[`shapeMode${mode}`].data
    for (let i = 0; i < a.length; i += 4) max = Math.max(max, Math.abs((b[i] - a[i]) - (d[i] - c[i])))
  }
  return max
})
// Альфа восстановлена из четырёх независимо округлённых 8-битных отсчётов: их суммарная погрешность не больше 2 уровней
ok(shapeError <= 2, `все пять переливов сохраняют исходный силуэт: ошибка альфы ${shapeError} ≤ 2, деформаций нет`)
const uniqueModes = await ev(() => new Set(Array.from({ length: 5 }, (_, i) => {
  let h = 0; for (const x of window.__snaps[`mode${i}`].data) h = (h * 31 + x) >>> 0; return h
})).size)
ok(uniqueModes === 5, 'пять движений дают пять разных рисунков')
await set(id, fx, { speed: 0.25, move: 1 }); await snap('constant', 30)
await keys(id, fx, 'speed', [[0, 0], [60, 0.25]]); await snap('integrated', 60)
ok((await diff('constant', 'integrated')).max === 0, 'интеграл скорости 0→0,25 за 2 с равен секунде скорости 0,25, до байта')
await snap('cutBefore', 75)
await ev((id) => window.__cuts.splitClip(id, 1.4), id)
await snap('cutAfter', 75)
ok((await diff('cutBefore', 'cutAfter')).max === 0, 'разрез сохраняет переливание до байта')

section('Независимый перелив цветов при нулевой силе нагрева')
await reset()
id = await layer(); fx = await add(id)
await set(id, fx, { variation: 0, colorSpeed: 0, blur: 0, halo: 0 })
await snap('noHeat0'); await snap('noHeat90', 90)
ok((await diff('noHeat0', 'noHeat90')).max === 0, 'сила переливания 0 и скорость цветов 0: рисунок полностью неподвижен')
await set(id, fx, { colorSpeed: 0.25 })
await snap('color0'); await snap('color30', 30); await snap('colorHour', 108000); await snap('colorHourAgain', 108000)
ok((await diff('color0', 'color30')).count > 1000 && (await diff('colorHour', 'colorHourAgain')).max === 0, 'при силе нагрева 0 цвета отдельно переливаются, на 3600 с повтор до байта')
await set(id, fx, { colorSpeed: 0.5 }); await snap('colorConstant', 30)
await keys(id, fx, 'colorSpeed', [[0, 0], [60, 0.5]]); await snap('colorIntegrated', 60)
ok((await diff('colorConstant', 'colorIntegrated')).max === 0, 'ключи скорости цветов 0→0,5 за 2 с: накоплена половина пути цветового потока, без скачка time×speed')

// В сплошном силуэте цветовой профиль переносится на scale·speed, без изменения набора цветов
await reset(640, 240)
id = await layer('rect'); fx = await add(id)
await set(id, fx, { source: 1, variation: 0, colorSpeed: 0.25, colorScale: 256, angle: 0, grain: 0, blur: 0, halo: 0 })
await snap('transport0'); await snap('transport30', 30); await snap('transportHour', 108000); await snap('transportHourNext', 108030)
const transport = await ev(() => {
  const a = window.__snaps.transport0, b = window.__snaps.transport30
  let max = 0, hourMax = 0, contrast = 0, across = 0
  const h = window.__snaps.transportHour, hn = window.__snaps.transportHourNext
  for (let x = 160; x < 440; x++) for (let c = 0; c < 3; c++) {
    const i = ((a.H - 1 - 120) * a.W + x) * 4 + c, j = i + 64 * 4
    max = Math.max(max, Math.abs(a.data[i] - b.data[j])); hourMax = Math.max(hourMax, Math.abs(h.data[i] - hn.data[j]))
    for (let y = 60; y < 180; y++) across = Math.max(across, Math.abs(a.data[i] - a.data[((a.H - 1 - y) * a.W + x) * 4 + c]))
    contrast = Math.max(contrast, Math.abs(a.data[i] - b.data[i]))
  }
  return { max, hourMax, contrast, across }
})
ok(transport.max <= 1 && transport.hourMax <= 1 && transport.contrast > 30 && transport.across > 30, `двумерные области цвета перемещаются на 256×0,25=64 px/с и после 3600 с: тот же профиль ±1, поперечный рисунок не плоский (${JSON.stringify(transport)})`)

section('Пресеты, появление, исчезновение, отмена настоящей мышью')
await reset(960, 540, '#ffffff')
id = await layer('text', { fontSize: 150 }, { text: 'ПЛАВНО', duration: 6 }); fx = await add(id)
await ev((id) => window.__editor.getState().setSelection([id]), id)
for (let i = 0; i < 8; i++) {
  await page.locator(`[data-fx-preset="${fx}"]`).selectOption(String(i))
  await png(`v2-thermal-preset-${i}`, 15)
}
await page.locator(`[data-fx-preset="${fx}"]`).selectOption('0')
await page.getByRole('button', { name: 'Движение термокарты', exact: true }).click()
await page.locator(`[data-prop="fx:thermal:${fx}.move"] select`).selectOption('3')
const mode = await ev(({ id, fx }) => window.__editor.getState().clips.find((c) => c.id === id).props[`fx:thermal:${fx}.move`].v, { id, fx })
ok(mode === 3, '«Блики» выбираются настоящей мышью')
await set(id, fx, { amount: 0 }); await snap('source')
await set(id, fx, { amount: 1 }); await snap('styled')
await ev(() => window.__editor.getState().setProject({ background: '#000000' }))
await page.getByRole('button', { name: 'Переход', exact: true }).click()
await page.locator(`[data-fx-sweep-in="${fx}"]`).click()
await snap('enter0'); await snap('enterDone', 46)
// Исходник снят на белом фоне, здесь нужна та же сцена с чёрным фоном
await set(id, fx, { amount: 0, rvIn: 1, rvOut: 0 }); await snap('sourceBlack')
await set(id, fx, { amount: 1 })
ok(await black('enter0') && (await diff('sourceBlack', 'enterDone')).max === 0, 'кнопка появления: от пустоты до исходного текста, до байта')
// Восстанавливаем ход для визуальной проверки плавления
await ev(() => window.__playback.seek(0))
await page.locator(`[data-fx-sweep-in="${fx}"]`).click()
await png('v2-thermal-appear', 12)
await ev(() => { window.__history.checkpoint(); window.__playback.seek(3) })
await page.waitForTimeout(350)
await page.locator(`[data-fx-sweep-out="${fx}"]`).click()
await snap('exitDone', 136)
ok(await black('exitDone'), 'кнопка исчезновения: текст уходит цветным фронтом до пустоты')
await png('v2-thermal-disappear', 120)
await ev(() => window.__history.undo())
await snap('undoExit', 136)
ok((await diff('sourceBlack', 'undoExit')).max === 0, 'исчезновение отменяется одним шагом')
await page.locator(`[data-effect="${fx}"]`).scrollIntoViewIfNeeded()
await set(id, fx, { rvIn: 1, rvOut: 0 })
await ev(() => window.__playback.seek(1))
await shot('v2-thermal-ui')
await page.locator(`[data-prop="fx:thermal:${fx}.palette"] select`).selectOption('6')
await shot('v2-thermal-custom-ui')
await page.setViewportSize({ width: 1260, height: 820 })
await shot('v2-thermal-compact-ui')
await page.setViewportSize({ width: 1512, height: 1100 })

section('Ключи, папка проекта, 4K')
await reset(960, 540)
id = await layer('text', { fontSize: 220 }, { duration: 1 }); fx = await add(id)
await keys(id, fx, 'tone', [[0, 0.2], [30, 0.8]]); await snap('toneKey', 15)
await set(id, fx, { tone: 0.5 }); await snap('toneStatic', 15)
ok((await diff('toneKey', 'toneStatic')).max === 0, 'ключи нагрева 20→80%: середина равна 50% до байта')
await keys(id, fx, 'tone', [[0, 0.2], [30, 0.8]])
const saved = await ev(async () => {
  const before = await window.__frame.framePng(15)
  const root = await navigator.storage.getDirectory(), dir = await root.getDirectoryHandle('thermal-test', { create: true })
  await window.__folder.saveTo(dir); await window.__folder.openFrom(dir)
  return before === await window.__frame.framePng(15)
})
ok(saved, 'папка проекта сохраняет эффект, ключи и кадр до байта')
await ev(() => window.__editor.getState().setProject({ width: 1920, height: 1080, quality: 1 }))
await ev((id) => { const s = window.__editor.getState(), c = s.clips.find((c) => c.id === id); s.updateClip(id, { props: { ...c.props, position: { v: [960, 540, 0], keys: [] }, fontSize: { v: 420, keys: [] } } }) }, id)
await set(id, fx, { grain: 0 })
await snap('hd', 15)
await ev(() => window.__editor.getState().setProject({ quality: 2 }))
await snap('uhd', 15)
const quality = await ev(() => {
  const a = window.__snaps.hd, b = window.__snaps.uhd
  let mse = 0
  for (let y = 0; y < a.H; y++) for (let x = 0; x < a.W; x++) for (let c = 0; c < 3; c++) {
    const v = (b.data[((y * 2) * b.W + x * 2) * 4 + c] + b.data[((y * 2) * b.W + x * 2 + 1) * 4 + c] + b.data[((y * 2 + 1) * b.W + x * 2) * 4 + c] + b.data[((y * 2 + 1) * b.W + x * 2 + 1) * 4 + c]) / 4
    mse += (a.data[(y * a.W + x) * 4 + c] - v) ** 2
  }
  return { W: b.W, H: b.H, psnr: 10 * Math.log10(255 ** 2 / (mse / (a.W * a.H * 3))) }
})
// При удвоении качества края глифов растеризуются заново: PSNR 38 дБ ограничивает среднюю ошибку 3,2 уровня на кадр
ok(quality.W === 3840 && quality.H === 2160 && quality.psnr > 38, `настоящий 4K: та же геометрия и ширина контура, PSNR ${quality.psnr.toFixed(1)} дБ`)
await png('v2-thermal-4k', 15)

section('Фото, настоящее видео, копия, папка, 3D, экспорт и перезагрузка')
await reset(640, 360)
await importFile(page, path.join(FIX, 'photo.jpg'), 1)
id = await ev(() => window.__editor.getState().clips[0].id); fx = await add(id)
const tiles = []
for (const n of [0, 10, 20, 30, 40, 50]) tiles.push({ png: await ev(n => window.__frame.framePng(n), n), label: `Кадр ${n}` })
await writeStrip(page, path.join(OUT, 'v2-thermal-strip.png'), tiles, { cols: 3 })
await snap('photoAuto', 15)
await set(id, fx, { source: 2 }); await snap('photoImage', 15)
ok((await diff('photoAuto', 'photoImage')).max === 0, 'фото автоматически использует яркость и детали изображения, до байта равно явному режиму')
await set(id, fx, { source: 2, radius: 8 }); await png('v2-thermal-photo', 15)
section('Вырез с фактурой и разной экспозицией')
// На одном силуэте три тона и тонкая линия. Смещение экспозиции сохраняет интервалы между тонами.
for (const base of [24, 152]) {
  await reset(640, 360)
  const pngData = await ev(base => {
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 360
    const ctx = canvas.getContext('2d')
    for (const [x, w, offset] of [[80, 160, 0], [240, 160, 40], [400, 160, 80], [330, 2, 80]]) {
      const v = base + offset
      ctx.fillStyle = `rgb(${v},${v},${v})`
      ctx.fillRect(x, 60, w, 240)
    }
    return canvas.toDataURL().split(',')[1]
  }, base)
  await importFile(page, { name: `cut-${base}.png`, mimeType: 'image/png', buffer: Buffer.from(pngData, 'base64') }, 1)
  id = await ev(() => window.__editor.getState().clips[0].id)
  fx = await add(id)
  await snap('cutAuto', 15)
  await set(id, fx, { source: 2 }); await snap('cutImage', 15)
  ok((await diff('cutAuto', 'cutImage')).max === 0, `PNG ${base}: автоматика сохраняет рисунок выреза до байта`)
  // Линейная шкала измеряет непосредственно координату в палитре.
  const ramp = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`color${i}`, [i / 5, i / 5, i / 5, 1]]))
  await set(id, fx, { source: 0, palette: 6, ...ramp, soft: 0, grain: 0, variation: 0, colorSpeed: 0 })
  await snap('ramp')
  const [dark, mid, light, line] = await Promise.all([160, 310, 480, 330].map(async x => (await pixel('ramp', x, 180))[0]))
  // По трети площади на тон. Допуск 2 учитывает линию (1/240 площади) и округление пирамиды RGBA16F.
  const level = (40 + 0.15 * (base + 40 - 127.5)) / (255 * 0.13 + 40 * Math.sqrt(2 / 3))
  const expected = 255 * (0.53 - 0.47 * level / Math.hypot(1, level))
  ok(Math.abs(light - expected) <= 2 && dark > mid && mid > light, `PNG ${base}: светлый тон ${light} по контрасту объекта, ожидается ${expected.toFixed(1)} ±2`)
  // При σ=0,65 на двух пикселях остаётся около 80% перепада, вклад деталей 0,68 × 40 × 0,8.
  ok(mid - line >= 20, `PNG ${base}: линия 2 px сохраняет минимум половину контраста (${mid - line}/40)`)
}
await reset(640, 360)
await importFile(page, path.join(FIX, 'test.mp4'), 1)
id = await ev(() => window.__editor.getState().clips[0].id); fx = await add(id)
await set(id, fx, { source: 2, radius: 8 }); await png('v2-thermal-video', 15)
const lifecycle = await ev(async (id) => {
  const S = window.__editor
  S.getState().setSelection([id]); window.__groups.groupSelection()
  const c = S.getState().clips.find((c) => c.id === id)
  S.getState().updateClip(id, { props: { ...c.props, rotation: { v: [15, 20, 10], keys: [] } } })
  window.__edit.duplicateClip(id)
  const copies = S.getState().clips.filter((c) => c.kind === 'video')
  await window.__frame.framePixels(15)
  return copies.length === 2 && copies.every((c) => c.parent && c.effects[0]?.type === 'thermal' && c.props[`fx:thermal:${c.effects[0].id}.source`].v === 2)
}, id)
ok(lifecycle, 'эффект живёт у копии настоящего видео, в папке и с поворотом 3D')
await reset(320, 180)
await layer('rect')
id = await ev(() => {
  const s = window.__editor.getState(), c = window.__project.newAdjustClip(s.project, 0, { duration: 4 })
  s.addClip(c)
  return c.id
})
fx = await add(id)
await set(id, fx, { rvOut: 1 }); await snap('adjustSource')
await set(id, fx, { rvIn: 0, rvOut: 0 }); await snap('adjustHidden')
ok((await diff('adjustSource', 'adjustHidden')).max === 0, 'корректирующий слой: появление 0% сохраняет кадр под ним до байта')
await reset(640, 360)
id = await layer('text', { fontSize: 200 }, { duration: 1 }); fx = await add(id)
await set(id, fx, { palette: 1, move: 3, seed: 7 })
const exact = await ev(async () => {
  const proto = Object.getPrototypeOf(window.__comp), render = proto.render, frames = [5, 15, 25], got = new Map()
  proto.render = function (sc) {
    const result = render.call(this, sc), f = Math.round(sc.time * sc.project.fps)
    if (this !== window.__comp && frames.includes(f)) {
      const gl = this.gl, data = new Uint8Array(sc.W * sc.H * 4)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, data); this.three.resetState()
      got.set(f, data)
    }
    return result
  }
  const s = window.__editor.getState()
  try { await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', onProgress: () => {} }).promise }
  finally { proto.render = render }
  let max = 0
  for (const f of frames) {
    const a = got.get(f), b = (await window.__frame.framePixels(f)).data
    if (!a) return { max: Infinity, frames: got.size }
    for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs(a[i] - b[i]))
  }
  return { max, frames: got.size }
})
ok(exact.max === 0 && exact.frames === 3, `три кадра экспорта совпадают с превью до кодирования, до байта (${JSON.stringify(exact)})`)
await exportTo(page, 'v2-thermal')
await png('v2-thermal-before-reload', 15)
await ev(() => window.__persist.flush()); await page.reload()
await page.waitForFunction(() => !!window.__editor && !!window.__frame)
await png('v2-thermal-after-reload', 15)
ok(fs.readFileSync(path.join(OUT, 'v2-thermal-before-reload.png')).equals(fs.readFileSync(path.join(OUT, 'v2-thermal-after-reload.png'))), 'перезагрузка сохраняет эффект, цвета, движение и кадр до байта')
ok(errors.length === 0, `нет ошибок Chrome/WebGL${errors.length ? `: ${errors[0]}` : ''}`)
} finally { await app.close() }
finish()
