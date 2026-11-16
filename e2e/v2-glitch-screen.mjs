// Глитч, CRT и пиксельный экран: формулы, прозрачность, движение, переходы настоящими кнопками,
// копия/папка/3D/разрез, качество, экспорт, перезагрузка и виды на настоящем фото и видео.
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { exportFrame, exportTo, finish, FIX, hookPng, importFile, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = () => page.waitForTimeout(180)
const reset = () => ev(() => {
  window.__playback.pause()
  window.__editor.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, range: null, fxEdit: null })
  window.__editor.getState().setProject({ width: 320, height: 180, fps: 30, quality: 1, background: '#000000', motionBlur: false })
  window.__playback.seek(0)
})
const rect = (color = [0.5, 0.5, 0.5, 1], size = [320, 180, 0], duration = 8) => ev(({ color, size, duration }) => {
  const s = window.__editor.getState()
  const c = window.__project.newShapeClip(s.project, 0, { duration }, { radius: 0, fill: color, size, position: [160, 90, 0] })
  s.addClip(c)
  return c.id
}, { color, size, duration })
const add = (id, type) => ev(({ id, type }) => window.__effects.addEffect(id, type), { id, type })
const set = (id, type, fx, values) => ev(({ id, type, fx, values }) => {
  const s = window.__editor.getState(), c = s.clips.find((c) => c.id === id), props = { ...c.props }
  for (const k in values) props[`fx:${type}:${fx}.${k}`] = { v: values[k], keys: [] }
  s.updateClip(id, { props })
}, { id, type, fx, values })
const snap = (name, n = 0) => ev(async ({ name, n }) => { window.__snaps ??= {}; window.__snaps[name] = await window.__frame.framePixels(n) }, { name, n })
const diff = (a, b) => ev(({ a, b }) => {
  const A = window.__snaps[a].data, B = window.__snaps[b].data
  let max = 0, count = 0
  for (let i = 0; i < A.length; i++) { const d = Math.abs(A[i] - B[i]); max = Math.max(max, d); if (d) count++ }
  return { max, count }
}, { a, b })
const black = (name) => ev((name) => window.__snaps[name].data.every((x, i) => i % 4 === 3 || x === 0), name)
const png = (name, n = 0) => hookPng(page, n, path.join(OUT, `${name}.png`))
const pixel = (name, x, y) => ev(({ name, x, y }) => {
  const a = window.__snaps[name], i = ((a.H - 1 - y) * a.W + x) * 4
  return [...a.data.slice(i, i + 4)]
}, { name, x, y })

section('Нейтральность, остановка, воспроизводимость и разрез')
for (const type of ['glitch', 'crt', 'pixelate']) {
  await reset()
  const id = await rect([0.8, 0.4, 0.2, 1], [180, 100, 0], 3610)
  await snap('base', 30)
  const fx = await add(id, type)
  await set(id, type, fx, { amount: 0 })
  await snap('zero', 30)
  ok((await diff('base', 'zero')).max === 0, `${type}: сила 0 — до байта`)
  await set(id, type, fx, { amount: 0.000001 })
  await snap('tiny', 30)
  // Максимальное изменение смеси <0,001 уровня; один уровень — округление исходной цели с запасом
  ok((await diff('base', 'tiny')).max <= 1, `${type}: почти нулевая сила проходит шейдер без искажения`)
  await set(id, type, fx, { amount: 1, ...(type === 'pixelate' ? { mFlicker: 0.8 } : {}) })
  await snap('a', 31)
  await snap('b', 31)
  await snap('far', 108000)
  await snap('c', 31)
  ok((await diff('a', 'b')).max === 0 && (await diff('a', 'c')).max === 0, `${type}: повтор и прыжок с 3600 с — до байта`)
  await set(id, type, fx, type === 'pixelate' ? { mFlickerRate: 0, mDriftX: 0 } : { speed: 0 })
  await snap('still0', 0)
  await snap('still1', 90)
  ok((await diff('still0', 'still1')).max === 0, `${type}: скорость 0 останавливает рисунок`)
  await set(id, type, fx, type === 'pixelate' ? { mFlickerRate: 4 } : { speed: 8 })
  await snap('beforeCut', 75)
  await ev((id) => window.__cuts.splitClip(id, 1.4), id)
  await snap('afterCut', 75)
  ok((await diff('beforeCut', 'afterCut')).max === 0, `${type}: разрез не двигает рисунок`)
}

section('CRT: развёртка по формуле с площадью пикселя')
await reset()
let id = await rect([128 / 255, 128 / 255, 128 / 255, 1]), fx = await add(id, 'crt')
await set(id, 'crt', fx, { scan: 0.6, lineSize: 8, mask: 0, curve: 0, chroma: 0, glow: 0, noise: 0, roll: 0 })
await snap('scan')
let max = 0
for (let y = 60; y < 68; y++) {
  const expected = 128 * (1 - 0.3 * (1 - Math.cos(2 * Math.PI * (y + 0.5) / 8) * Math.sin(Math.PI / 8) / (Math.PI / 8)))
  max = Math.max(max, Math.abs((await pixel('scan', 100, y))[0] - expected))
}
ok(max <= 1, `развёртка: 128 · (1 − 0,3 · (1 − cos · sinc)), ошибка ${max.toFixed(3)} ≤ 1`)

section('Пиксели: площадь фигур и средний цвет')
await reset()
id = await rect([1, 1, 1, 1]); fx = await add(id, 'pixelate')
await set(id, 'pixelate', fx, { size: 40 })
for (const [shape, area] of [[0, 1], [1, Math.PI / 4], [2, 0.5], [3, 0.4816], [4, 0.4816]]) {
  await set(id, 'pixelate', fx, { shape })
  await snap('shape')
  const measured = await ev(() => {
    const a = window.__snaps.shape
    let sum = 0
    for (let y = 70; y < 110; y++) for (let x = 140; x < 180; x++) sum += a.data[((a.H - 1 - y) * a.W + x) * 4] / 255
    return sum / 1600
  })
  // Граница клетки 40×40 содержит до 160 пикселей AA, каждый с ошибкой площади до половины пикселя: 80/1600
  // Оба креста: 2 · 1 · 0,28 − 0,28² = 0,4816. После поворота габарит (1 + 0,28)/√2 < 1: обрезки нет
  ok(Math.abs(measured - area) < 0.05, `форма ${shape}: площадь ${measured.toFixed(4)}, геометрия ${area.toFixed(4)}`)
}
await set(id, 'pixelate', fx, { shape: 0, size: 16, gap: 0 })
await ev((id) => {
  const s = window.__editor.getState(), c = s.clips.find((c) => c.id === id)
  s.updateClip(id, { props: { ...c.props, fill: { v: [0.5, 0.5, 0.5, 1], keys: [] } } })
}, id)
await snap('gray')
await set(id, 'pixelate', fx, { palette: 1, dither: 1 })
await snap('dither')
const dither = await ev(() => {
  const a = window.__snaps.dither
  let white = 0, other = 0
  for (let y = 34; y < 98; y++) for (let x = 128; x < 192; x++) {
    const v = a.data[((a.H - 1 - y) * a.W + x) * 4]
    if (v >= 254) white++; else if (v > 1) other++
  }
  return { white, other }
})
ok(dither.white === 2048 && dither.other === 0, `Байер 4×4 на 50% сером: ровно половина белых, остальные чёрные (${JSON.stringify(dither)})`)

section('Глитч: сдвиг полосы по целочисленному хэшу')
await reset()
await ev(() => {
  const s = window.__editor.getState()
  for (let x = 0; x < 320; x += 20) {
    const c = window.__project.newShapeClip(s.project, 0, { duration: 8 }, { radius: 0, size: [20, 180, 0], position: [x + 10, 90, 0], fill: [x / 320, 0.4, 0.7, 1] })
    s.addClip(c)
  }
  const c = window.__project.newAdjustClip(s.project, 0, { duration: 8 })
  s.addClip(c)
})
id = await ev(() => window.__editor.getState().clips.at(-1).id)
await snap('stripes')
fx = await add(id, 'glitch')
await set(id, 'glitch', fx, { edges: 0, shift: 20, density: 1, chroma: 0, blocks: 0, noise: 0, wave: 0, speed: 0, seed: 1, size: 12 })
await snap('shift')
const shifted = await ev(() => {
  let x = 0, y = 5, z = (2891336453 + 17) >>> 0
  const m = Math.imul
  x = (m(x, 1664525) + 1013904223) >>> 0; y = (m(y, 1664525) + 1013904223) >>> 0; z = (m(z, 1664525) + 1013904223) >>> 0
  x = (x + m(y, z)) >>> 0; y = (y + m(z, x)) >>> 0; z = (z + m(x, y)) >>> 0
  x = (x ^ (x >>> 16)) >>> 0; y = (y ^ (y >>> 16)) >>> 0; z = (z ^ (z >>> 16)) >>> 0
  x = (x + m(y, z)) >>> 0; y = (y + m(z, x)) >>> 0
  const dx = (2 * y / 4294967296 - 1) * 20
  const src = window.__snaps.stripes, dst = window.__snaps.shift
  let max = 0
  for (let xx = 40; xx < 280; xx++) {
    const at = xx + dx, left = Math.floor(at), f = at - left, row = (179 - 65) * 320
    const expected = src.data[(row + left) * 4] * (1 - f) + src.data[(row + left + 1) * 4] * f
    max = Math.max(max, Math.abs(dst.data[(row + xx) * 4] - expected))
  }
  return { dx, max }
})
ok(shifted.max <= 1, `полоса сдвинута на ${shifted.dx.toFixed(3)} px по PCG, ошибка ${shifted.max.toFixed(3)} ≤ 1`)

section('Переходы мышью, отмена, качество ×2')
for (const type of ['glitch', 'crt', 'pixelate']) {
  await reset()
  id = await rect([0.8, 0.4, 0.2, 1]); fx = await add(id, type)
  if (type === 'glitch') await set(id, type, fx, { edges: 0 })
  await set(id, type, fx, { rvIn: 0, rvOut: 1 })
  await snap('bothHidden')
  ok(await black('bothHidden'), `${type}: Появление 0% скрывает и снятый эффект`)
  await set(id, type, fx, { rvIn: 1, rvOut: 1 })
  await snap('plain')
  await ev((id) => { window.__editor.getState().setSelection([id]); window.__playback.seek(0) }, id)
  await wait()
  const transition = page.getByRole('button', { name: 'Переход', exact: true })
  if (await transition.getAttribute('aria-expanded') !== 'true') await transition.click()
  await wait()
  await page.locator(`[data-fx-sweep-in="${fx}"]`).click()
  await snap('empty', 0)
  await snap('complete', 46)
  const starts = await black('empty'), complete = (await diff('plain', 'complete')).max
  await png(`v2-glitch-screen-${type}-appear`, 14)
  await ev(() => { window.__history.checkpoint(); window.__playback.seek(3) })
  await wait()
  await page.locator(`[data-fx-sweep-out="${fx}"]`).click()
  await snap('gone', 136)
  await png(`v2-glitch-screen-${type}-vanish`, 118)
  ok(starts && complete === 0 && await black('gone'), `${type}: кнопки создают появление из пустоты и исчезновение; между ними исходный слой до байта`)
  await ev(() => window.__history.undo())
  await snap('undo', 136)
  ok((await diff('plain', 'undo')).max === 0, `${type}: одна отмена целиком убирает исчезновение`)
  await set(id, type, fx, { rvIn: 1, rvOut: 0, ...(type === 'glitch' ? { speed: 0 } : type === 'crt' ? { speed: 0, lineSize: 8, chroma: 0, curve: 0, glow: 0 } : { size: 20 }) })
  await snap('q1', 20)
  await ev(() => window.__editor.getState().setProject({ quality: 2 }))
  await snap('q2', 20)
  const quality = await ev(() => {
    const a = window.__snaps.q1, b = window.__snaps.q2
    let err = 0
    for (let y = 4; y < a.H - 4; y++) for (let x = 4; x < a.W - 4; x++) for (let c = 0; c < 3; c++) {
      let s = 0
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) s += b.data[((2 * y + dy) * b.W + 2 * x + dx) * 4 + c] / 4
      err += (s - a.data[(y * a.W + x) * 4 + c]) ** 2
    }
    return 10 * Math.log10(255 ** 2 / (err / ((a.W - 8) * (a.H - 8) * 3)))
  })
  // Порог 36 дБ — RMS <4 уровней: при уменьшении меняется фильтрация границ блоков и шума, геометрия обязана совпасть
  ok(quality > 36, `${type}: качество ×2 сохраняет рисунок, PSNR ${quality.toFixed(1)} дБ`)
}

section('Настоящие фото и видео, комбинация эффектов, экспорт и перезагрузка')
await reset()
await ev(() => window.__editor.getState().setProject({ width: 960, height: 540 }))
await importFile(page, path.join(FIX, 'photo.jpg'), 1)
id = await ev(() => window.__editor.getState().clips[0].id)
await ev((id) => window.__editor.getState().updateClip(id, { duration: 1 }), id)
const added = []
for (const type of ['pixelate', 'glitch', 'crt']) added.push([type, await add(id, type)])
for (const [type, fx] of added) await set(id, type, fx, type === 'pixelate' ? { size: 7 } : type === 'glitch' ? { shift: 25, density: 0.18 } : {})
const exact = await ev(async () => {
  const proto = Object.getPrototypeOf(window.__comp), render = proto.render, frames = [5, 15, 25], got = new Map()
  proto.render = function (sc) {
    const result = render.call(this, sc), f = Math.round(sc.time * sc.project.fps)
    if (this !== window.__comp && frames.includes(f)) {
      const gl = this.gl, data = new Uint8Array(sc.W * sc.H * 4)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, data)
      this.three.resetState()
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
    if (!a) return { max: Infinity, got: got.size }
    for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs(a[i] - b[i]))
  }
  return { max, got: got.size }
})
ok(exact.got === 3 && exact.max === 0, `до кодирования три эффекта вместе: экспорт и превью до байта (${JSON.stringify(exact)})`)
const file = await exportTo(page, 'v2-glitch-screen')
let worst = Infinity
for (const n of [5, 15, 25]) {
  const a = path.join(OUT, `v2-glitch-screen-hook-${n}.png`), b = path.join(OUT, `v2-glitch-screen-export-${n}.png`)
  await hookPng(page, n, a); exportFrame(file, n, b)
  // AVC хранит цвет как 4:2:0: тонкая сетка RGB теряет цветовую детализацию. Яркость проверяем отдельно,
  // а совпадение всех каналов до кодирования выше обязано быть точным, без допуска
  const stats = spawnSync('ffmpeg', ['-hide_banner', '-i', a, '-i', b, '-filter_complex', '[0:v]format=gray[a];[1:v]format=gray[b];[a][b]psnr', '-f', 'null', '-'], { encoding: 'utf8' })
  if (stats.status !== 0) throw new Error(stats.stderr)
  worst = Math.min(worst, Number(stats.stderr.match(/average:([\d.]+)/)?.[1]))
}
ok(worst > 36, `H.264 после кодирования: PSNR яркости ${worst.toFixed(1)} дБ`)
await snap('persist', 15)
await ev(() => window.__persist.flush())
await page.reload()
await page.waitForFunction(() => !!window.__editor && !!window.__frame)
await wait()
// Снимки страницы перезагрузку не переживают, сохраняем PNG вне страницы
const before = fs.readFileSync(path.join(OUT, 'v2-glitch-screen-hook-15.png'))
await png('v2-glitch-screen-reloaded', 15)
ok(before.equals(fs.readFileSync(path.join(OUT, 'v2-glitch-screen-reloaded.png'))), 'перезагрузка сохраняет все эффекты и кадр до байта')

await ev((id) => { window.__editor.getState().setSelection([id]); window.__playback.seek(0.5) }, id)
await wait()
await shot('v2-glitch-screen-combined')
for (const [type, fx] of added) {
  await ev(({ id, fx }) => {
    const s = window.__editor.getState(), c = s.clips.find((c) => c.id === id)
    s.updateClip(id, { effects: c.effects.map((e) => ({ ...e, enabled: e.id === fx })) })
  }, { id, fx })
  const presets = await ev((type) => window.__fx.EFFECTS.find((e) => e.type === type).presets.length, type)
  for (let i = 0; i < presets; i++) {
    await page.locator(`[data-fx-preset="${fx}"]`).selectOption(String(i))
    await png(`v2-glitch-screen-${type}-${i}`, 15)
  }
  await page.locator(`[data-effect="${fx}"]`).scrollIntoViewIfNeeded()
  await shot(`v2-glitch-screen-${type}-card`)
}

await reset()
await ev(() => window.__editor.getState().setProject({ width: 960, height: 540 }))
await importFile(page, path.join(FIX, 'a4b-flower.mp4'), 1)
id = await ev(() => window.__editor.getState().clips[0].id)
for (const type of ['pixelate', 'glitch', 'crt']) await add(id, type)
await png('v2-glitch-screen-real-video', 20)
await ev((id) => {
  window.__editor.getState().setSelection([id])
  window.__groups.groupSelection()
}, id)
await snap('group', 20)
await ev((id) => {
  const s = window.__editor.getState(), c = s.clips.find((c) => c.id === id)
  s.updateClip(id, { props: { ...c.props, rotation: { v: [15, 20, 10], keys: [] } } })
  window.__edit.duplicateClip(id)
}, id)
const lifecycle = await ev(async () => {
  const s = window.__editor.getState(), videos = s.clips.filter((c) => c.kind === 'video')
  const { data } = await window.__frame.framePixels(20)
  return videos.length === 2 && videos.every((c) => c.effects.length === 3 && Object.values(c.props).every((p) => p && Array.isArray(p.keys))) && data.some((x, i) => i % 4 < 3 && x > 30)
})
ok(lifecycle, 'настоящее видео: эффекты сохранены у копии, внутри папки и с поворотом 3D; кадр виден')
ok(errors.length === 0, `нет ошибок Chrome/WebGL${errors.length ? `: ${errors[0]}` : ''}`)
await app.close()
finish()
