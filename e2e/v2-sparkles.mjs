// Пылинки: экранное сложение по формуле, силуэт, мелкие точки, движение без симуляции,
// ключи скорости, разрез, настоящий интерфейс, 4K, экспорт, перезагрузка, фото и видео.
import fs from 'node:fs'
import path from 'node:path'
import { exportFrame, exportTo, finish, FIX, hookPng, importFile, ok, open, OUT, psnrOf, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = () => page.waitForTimeout(200)
const reset = (width = 320, height = 180) => ev(({ width, height }) => {
  window.__playback.pause()
  window.__editor.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, range: null, fxEdit: null })
  window.__editor.getState().setProject({ width, height, fps: 30, quality: 1, background: '#000000', motionBlur: false })
  window.__playback.seek(0)
}, { width, height })
const rect = (color = [0.02, 0.3, 0.8, 1], extra = {}, props = {}) => ev(({ color, extra, props }) => {
  const s = window.__editor.getState(), P = s.project
  const c = window.__project.newShapeClip(P, 0, { duration: 3610, ...extra }, { radius: 0, fill: color, size: [P.width, P.height, 0], position: [P.width / 2, P.height / 2, 0], ...props })
  s.addClip(c)
  return c.id
}, { color, extra, props })
const add = (id) => ev((id) => window.__effects.addEffect(id, 'sparkles'), id)
const set = (id, fx, values) => ev(({ id, fx, values }) => {
  const s = window.__editor.getState(), c = s.clips.find((c) => c.id === id), props = { ...c.props }
  for (const k in values) props[`fx:sparkles:${fx}.${k}`] = { v: values[k], keys: [] }
  s.updateClip(id, { props })
}, { id, fx, values })
const snap = (name, n = 0) => ev(async ({ name, n }) => { window.__snaps ??= {}; window.__snaps[name] = await window.__frame.framePixels(n) }, { name, n })
const diff = (a, b) => ev(({ a, b }) => {
  const A = window.__snaps[a].data, B = window.__snaps[b].data
  let max = 0, count = 0, min = 0
  for (let i = 0; i < A.length; i++) { const d = B[i] - A[i]; max = Math.max(max, Math.abs(d)); min = Math.min(min, d); if (d) count++ }
  return { max, min, count }
}, { a, b })
const black = (name) => ev((name) => window.__snaps[name].data.every((x, i) => i % 4 === 3 || x === 0), name)
const pixel = (name, x, y) => ev(({ name, x, y }) => {
  const a = window.__snaps[name], i = ((a.H - 1 - y) * a.W + x) * 4
  return [...a.data.slice(i, i + 4)]
}, { name, x, y })
const png = (name, n = 0) => hookPng(page, n, path.join(OUT, `${name}.png`))
const moments = (name) => ev((name) => {
  const { data, W, H } = window.__snaps[name]
  let sum = 0, sx = 0, sy = 0
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = data[((H - 1 - y) * W + x) * 4]
    sum += v; sx += v * (x + 0.5); sy += v * (y + 0.5)
  }
  return { sum, x: sx / sum, y: sy / sum, W, H }
}, name)
const pcg = (x, y, z) => {
  const m = Math.imul
  x = (m(x, 1664525) + 1013904223) >>> 0; y = (m(y, 1664525) + 1013904223) >>> 0; z = (m(z, 1664525) + 1013904223) >>> 0
  x = (x + m(y, z)) >>> 0; y = (y + m(z, x)) >>> 0; z = (z + m(x, y)) >>> 0
  x = (x ^ (x >>> 16)) >>> 0; y = (y ^ (y >>> 16)) >>> 0; z = (z ^ (z >>> 16)) >>> 0
  x = (x + m(y, z)) >>> 0; y = (y + m(z, x)) >>> 0; z = (z + m(x, y)) >>> 0
  return [x, y, z].map((v) => v / 4294967296)
}

section('Меню, нейтральность и почти нулевая сила')
await reset()
let id = await rect()
await snap('base')
await ev((id) => window.__editor.getState().setSelection([id]), id)
await page.locator('[data-side-tab="effects"]').click(); await page.locator('[data-fx-list-toggle][aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()))
await page.getByRole('button', { name: 'Пылинки', exact: true }).click()
let fx = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).effects[0]?.id, id)
ok(!!fx, '«Пылинки» добавляются настоящей кнопкой из «Стилизации»')
for (const [values, label] of [[{ amount: 0 }, 'сила 0'], [{ amount: 1, count: 0 }, 'количество 0'], [{ count: 32, color: [1, 1, 1, 0] }, 'прозрачный цвет']]) {
  await set(id, fx, values)
  await snap('neutral')
  ok((await diff('base', 'neutral')).max === 0, `${label}: исходный кадр до байта`)
}
await set(id, fx, { color: [1, 1, 1, 1], amount: 0.000001 })
await snap('tiny')
ok((await diff('base', 'tiny')).max <= 1, 'почти нулевая сила проходит шейдер: не больше уровня округления')

section('Одна точка: цвет по формуле, положение и отсутствие затемнения')
await reset()
id = await rect([64 / 255, 64 / 255, 64 / 255, 1])
await snap('grayBase')
fx = await add(id)
await set(id, fx, { count: 1, size: 16, variety: 0, twinkle: 0, speed: 0, sway: 0, glow: 0, color: [1, 0.5, 0.2, 1] })
await snap('one')
const r = pcg(0, 1, 1987), cx = r[0] * 320, cy = r[1] * 180, opacity = 0.45 + 0.55 * r[2]
const p = await pixel('one', Math.floor(cx), Math.floor(cy))
const expected = [1, 0.5, 0.2].map((c) => 64 + (255 - 64) * (1 - Math.exp(-3 * opacity * c)))
ok(p.slice(0, 3).every((v, i) => Math.abs(v - expected[i]) <= 1), `экранное сложение: ${p.slice(0, 3)} = ${expected.map((x) => x.toFixed(2))} ±1`)
ok((await diff('grayBase', 'one')).min >= -1, 'пылинки осветляют исходник, без затемнения')
await set(id, fx, { count: 2 })
await snap('two')
ok(JSON.stringify(await pixel('two', Math.floor(cx), Math.floor(cy))) === JSON.stringify(p), 'добавление частиц не переставляет и не гасит прежние')

section('Силуэт, прозрачность и частицы меньше пикселя')
await reset()
id = await rect([0, 0, 0, 0.5], {}, { size: [220, 100, 0], radius: 30 }); fx = await add(id)
await set(id, fx, { count: 5000, size: 16, speed: 0, twinkle: 0, glow: 1 })
await snap('alphaBlack')
await ev(() => window.__editor.getState().setProject({ background: '#ffffff' }))
await snap('alphaWhite')
const alpha = await ev(() => {
  const a = window.__snaps.alphaBlack, b = window.__snaps.alphaWhite
  let outside = 0, interiorError = 0
  for (let y = 0; y < 180; y++) for (let x = 0; x < 320; x++) {
    const i = ((179 - y) * 320 + x) * 4
    if (x < 49 || x > 270 || y < 39 || y > 140) outside = Math.max(outside, a.data[i], 255 - b.data[i])
    if (x > 85 && x < 235 && y > 65 && y < 115) interiorError = Math.max(interiorError, Math.abs((b.data[i] - a.data[i]) - 127.5))
  }
  return { outside, interiorError }
})
ok(alpha.outside === 0 && alpha.interiorError <= 1, `силуэт пуст снаружи, альфа 50% сохранена и со свечением (${JSON.stringify(alpha)})`)
await reset()
id = await rect([0, 0, 0, 1]); fx = await add(id)
await set(id, fx, { count: 1, size: 0.5, variety: 0, twinkle: 0, speed: 0, sway: 0, glow: 0 })
await snap('subpixel')
// Круг диаметром 0,5: πd²/4. Интеграл гладкого края с мягкостью s — множитель 1−s+0,3s²
const area = Math.PI * 0.5 ** 2 / 4 * (1 - 0.25 + 0.3 * 0.25 ** 2)
let subError = 0
for (let y = Math.floor(cy) - 1; y <= Math.floor(cy) + 1; y++) for (let x = Math.floor(cx) - 1; x <= Math.floor(cx) + 1; x++) {
  const weight = Math.max(0, 1 - Math.abs(x + 0.5 - cx)) * Math.max(0, 1 - Math.abs(y + 0.5 - cy))
  const expected = 255 * (1 - Math.exp(-3 * opacity * area * weight))
  subError = Math.max(subError, Math.abs((await pixel('subpixel', x, y))[0] - expected))
}
ok(subError <= 1, `точка 0,5 px: площадь круга ${area.toFixed(4)} распределена по пикселям, ошибка ${subError.toFixed(3)} ≤ 1`)

section('Движение: направление, часовой таймлайн, ключи скорости, разрез')
await set(id, fx, { size: 10, speed: 1 })
await snap('move0', 0)
await snap('move30', 30)
let a = await moments('move0'), b = await moments('move30')
ok(Math.abs(b.x - a.x) < 0.05 && Math.abs(b.y - a.y + 16) < 0.05, `первая частица за секунду плывёт вверх на 16 px (${(b.y - a.y).toFixed(3)})`)
await set(id, fx, { twinkle: 0.85, sway: 8 })
await snap('first', 0)
await snap('hour', 108000)
ok((await diff('first', 'hour')).max === 0, 'на 3600 с та же фаза: 180 px высоты и 16 с периода, до байта')
await snap('direct', 60)
await snap('repeat', 60)
await snap('jump', 15)
await snap('back', 60)
ok((await diff('direct', 'repeat')).max === 0 && (await diff('direct', 'back')).max === 0, 'повтор и прыжок возвращают тот же кадр до байта')
for (let n = 30; n <= 60; n++) await ev((n) => window.__playback.seek(n / 30), n)
await snap('sequential', 60)
ok((await diff('direct', 'sequential')).max === 0, 'после последовательного проигрывания кадр тот же до байта')
await set(id, fx, { speed: 0 })
await snap('frozen0', 0); await snap('frozen90', 90)
ok((await diff('frozen0', 'frozen90')).max === 0, 'скорость 0 останавливает и движение, и мерцание')
await set(id, fx, { speed: 2, seed: 7 })
await snap('constant', 30)
await ev(({ id, fx }) => {
  const s = window.__editor.getState(), c = s.clips.find((c) => c.id === id), key = `fx:sparkles:${fx}.speed`
  s.updateClip(id, { props: { ...c.props, [key]: { v: 0, keys: [{ id: 's0', f: 0, v: 0, ease: { kind: 'linear' } }, { id: 's1', f: 60, v: 2, ease: { kind: 'linear' } }] } } })
}, { id, fx })
await snap('integrated', 60)
ok((await diff('constant', 'integrated')).max === 0, 'ключи скорости 0→2: интеграл за 2 с равен 2 с при скорости 1, без скачка от time×speed')
await snap('beforeCut', 75)
await ev((id) => window.__cuts.splitClip(id, 1.4), id)
await snap('afterCut', 75)
ok((await diff('beforeCut', 'afterCut')).max === 0, 'разрез сохраняет частицы и их фазу до байта')

section('Пресеты и переходы настоящими кнопками')
await reset(788, 208)
id = await rect([0.02, 0.35, 0.95, 1], { duration: 6 }, { radius: 32 }); fx = await add(id)
await ev((id) => window.__editor.getState().setSelection([id]), id)
await wait()
await ev(() => window.__history.checkpoint())
await page.locator(`[data-fx-preset="${fx}"]`).selectOption('3')
const preset = await ev(({ id, fx }) => {
  const c = window.__editor.getState().clips.find((c) => c.id === id)
  return [c.props[`fx:sparkles:${fx}.shape`].v, c.props[`fx:sparkles:${fx}.count`].v]
}, { id, fx })
ok(JSON.stringify(preset) === '[1,64]', 'пресет «Звёздочки» задаёт форму и 64 частицы одним выбором')
await wait()
await ev(() => window.__history.undo())
const undone = await ev(({ id, fx }) => window.__editor.getState().clips.find((c) => c.id === id)?.props[`fx:sparkles:${fx}.shape`]?.v, { id, fx })
ok(undone === 0, 'одна отмена возвращает исходный вид частиц')
// После отмены создания и пресета не должны сливаться в один шаг истории
await set(id, fx, { count: 32 })
await png('v2-sparkles-reference', 30)
for (let i = 0; i < 5; i++) {
  await page.locator(`[data-fx-preset="${fx}"]`).selectOption(String(i))
  await png(`v2-sparkles-preset-${i}`, 30)
}
await page.locator(`[data-fx-preset="${fx}"]`).selectOption('0')
await set(id, fx, { amount: 0 })
await snap('plain')
await set(id, fx, { amount: 1 })
await ev(() => window.__playback.seek(0))
const transition = page.getByRole('button', { name: 'Переход', exact: true })
await transition.click()
await wait()
await page.locator(`[data-fx-sweep-in="${fx}"]`).click()
await snap('appear0', 0); await snap('appearDone', 46)
ok(await black('appear0') && (await diff('plain', 'appearDone')).max === 0, 'кнопка «Появление»: из пустоты в исходный слой через пылинки')
await png('v2-sparkles-appear', 14)
await ev(() => { window.__history.checkpoint(); window.__playback.seek(3) })
await wait()
await page.locator(`[data-fx-sweep-out="${fx}"]`).click()
await snap('vanishDone', 136)
ok(await black('vanishDone'), 'кнопка «Исчезновение»: слой уходит вместе с пылинками')
await page.locator(`[data-effect="${fx}"]`).scrollIntoViewIfNeeded()
await shot('v2-sparkles-card-empty')
await set(id, fx, { rvIn: 1, rvOut: 0 })
await ev(() => window.__playback.seek(1))
await shot('v2-sparkles-card')

section('Full HD / 4K: тот же размер и положение частиц')
await reset(1920, 1080)
id = await rect([0, 0, 0, 1]); fx = await add(id)
await set(id, fx, { count: 1, size: 16, variety: 0, speed: 0, sway: 0, twinkle: 0, glow: 0 })
await snap('hd'); a = await moments('hd')
await ev(() => window.__editor.getState().setProject({ quality: 2 }))
await snap('uhd'); b = await moments('uhd')
ok(b.W === 3840 && b.H === 2160 && Math.abs(a.x - b.x / 2) < 0.5 && Math.abs(a.y - b.y / 2) < 0.5, '4K: положение совпадает в единицах слоя с точностью полпикселя Full HD')
ok(Math.abs(b.sum / 4 / a.sum - 1) < 0.02, `4K: площадь и яркость после уменьшения те же, разница ${(100 * (b.sum / 4 / a.sum - 1)).toFixed(2)}% (край сглаживается по площади)`)

section('Ключи силы и сохранение в настоящую папку браузера')
await ev(() => window.__editor.getState().setProject({ quality: 1 }))
const amountKeys = () => ev(({ id, fx }) => {
  const s = window.__editor.getState(), c = s.clips.find((c) => c.id === id), path = `fx:sparkles:${fx}.amount`
  s.updateClip(id, { props: { ...c.props, [path]: { v: 0.25, keys: [{ id: 'a0', f: 0, v: 0.25, ease: { kind: 'linear' } }, { id: 'a1', f: 30, v: 1, ease: { kind: 'linear' } }] } } })
}, { id, fx })
await amountKeys(); await snap('keyAmount', 15)
await set(id, fx, { amount: 0.625 }); await snap('staticAmount', 15)
ok((await diff('keyAmount', 'staticAmount')).max === 0, 'сила с линейными ключами 25→100%: кадр 15 равен 62,5% до байта')
await amountKeys()
const folder = await ev(async () => {
  const before = await window.__frame.framePng(15)
  // Настоящий FileSystemDirectoryHandle OPFS изолированного профиля; файлы пользователя не затрагиваются
  const root = await navigator.storage.getDirectory(), dir = await root.getDirectoryHandle('sparkles-roundtrip', { create: true })
  await window.__folder.saveTo(dir)
  await window.__folder.openFrom(dir)
  const s = window.__editor.getState(), c = s.clips[0], fx = c.effects[0]
  return before === await window.__frame.framePng(15) && fx.type === 'sparkles' && c.props[`fx:sparkles:${fx.id}.amount`].keys.length === 2
})
ok(folder, 'сохранение и открытие папки OPFS сохраняют пылинки, ключи и кадр до байта')

section('Корректирующий слой: переход не делает дыр в кадре')
await reset()
await rect()
id = await ev(() => {
  const s = window.__editor.getState(), c = window.__project.newAdjustClip(s.project, 0, { duration: 4 })
  s.addClip(c)
  return c.id
})
fx = await add(id)
await set(id, fx, { rvOut: 1 }); await snap('adjustSource')
await set(id, fx, { rvIn: 0, rvOut: 0 }); await snap('adjustHidden')
ok((await diff('adjustSource', 'adjustHidden')).max === 0, 'Появление 0% под корректирующим оставляет кадр без пылинок до байта')

section('Фото, экспорт до кодирования, H.264 и перезагрузка')
await reset(960, 540)
await importFile(page, path.join(FIX, 'photo.jpg'), 1)
id = await ev(() => window.__editor.getState().clips[0].id)
await ev((id) => window.__editor.getState().updateClip(id, { duration: 1 }), id)
fx = await add(id)
await set(id, fx, { count: 180, size: 4, color: [1, 0.7, 0.2, 1] })
await png('v2-sparkles-photo', 15)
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
ok(exact.max === 0 && exact.frames === 3, `превью и три кадра экспорта до кодирования совпадают до байта (${JSON.stringify(exact)})`)
const file = await exportTo(page, 'v2-sparkles')
const before = path.join(OUT, 'v2-sparkles-before.png'), encoded = path.join(OUT, 'v2-sparkles-encoded.png')
await hookPng(page, 15, before); exportFrame(file, 15, encoded)
const psnr = psnrOf(before, encoded)
ok(psnr > 36, `после H.264 кадр соответствует превью: PSNR ${psnr.toFixed(1)} дБ`)
await ev(() => window.__persist.flush())
await page.reload()
await page.waitForFunction(() => !!window.__editor && !!window.__frame)
await png('v2-sparkles-reload', 15)
ok(fs.readFileSync(before).equals(fs.readFileSync(path.join(OUT, 'v2-sparkles-reload.png'))), 'перезагрузка сохраняет эффект и кадр до байта')

section('Настоящее видео, копия, папка и поворот в 3D')
await reset(960, 540)
await importFile(page, path.join(FIX, 'a4b-flower.mp4'), 1)
id = await ev(() => window.__editor.getState().clips[0].id); fx = await add(id)
await set(id, fx, { count: 180, size: 4 })
await png('v2-sparkles-video', 20)
const lifecycle = await ev(async (id) => {
  const S = window.__editor
  S.getState().setSelection([id]); window.__groups.groupSelection()
  const c = S.getState().clips.find((c) => c.id === id)
  S.getState().updateClip(id, { props: { ...c.props, rotation: { v: [15, 20, 10], keys: [] } } })
  window.__edit.duplicateClip(id)
  const { data } = await window.__frame.framePixels(20), copies = S.getState().clips.filter((c) => c.kind === 'video')
  return copies.length === 2 && copies.every((c) => c.parent && c.effects[0]?.type === 'sparkles' && c.props[`fx:sparkles:${c.effects[0].id}.count`].v === 180) && data.some((v, i) => i % 4 < 3 && v > 30)
}, id)
ok(lifecycle, 'видео: эффект и его значения остаются у копии в папке с поворотом 3D, кадр виден')
ok(errors.length === 0, `нет ошибок Chrome/WebGL${errors.length ? `: ${errors[0]}` : ''}`)
await app.close()
finish()
