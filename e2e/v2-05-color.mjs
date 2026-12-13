// Этап 05: цветокоррекция, луки, кривые, цвет по диапазонам. Числа сверяются с формулами, карточки проверяются мышью,
// отдельно: альфа, корректирующий слой, разные типы слоёв, отмена, экспорт и перезагрузка.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { finish, FIX, fixtures, importFile, near, ok, open, OUT, section } from './lib.mjs'

const { video } = fixtures()
const ramp = path.join(FIX, 'v2-05-ramp.png')
const rainbow = path.join(FIX, 'v2-05-rainbow.png')
if (!fs.existsSync(ramp)) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x64:d=0.1', '-vf', "format=gbrp,geq=r='X':g='X':b='X'", '-frames:v', '1', ramp])
if (!fs.existsSync(rainbow)) {
  const h = 'mod(X/60\\,6)'
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=360x64:d=0.1', '-vf', `format=gbrp,geq=r='255*clip(abs(${h}-3)-1\\,0\\,1)':g='255*clip(2-abs(${h}-2)\\,0\\,1)':b='255*clip(2-abs(${h}-4)\\,0\\,1)'`, '-frames:v', '1', rainbow])
}

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 90) => page.waitForTimeout(ms)
const fxp = (type, id, key) => `fx:${type}:${id}.${key}`

const lin = (level) => {
  const c = level / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}
const enc = (l) => 255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055)
const lumOf = (p) => 0.2126 * lin(p[0]) + 0.7152 * lin(p[1]) + 0.0722 * lin(p[2])
const chromaOf = (p) => {
  const c = [lin(p[0]), lin(p[1]), lin(p[2])]
  return Math.max(...c) - Math.min(...c)
}

const reset = (size = [640, 360], background = '#000000') =>
  ev(({ size, background }) => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], rowView: {}, sectionOpen: {}, selection: [], keySelection: new Set(), graphOpen: false, graphFocus: null, range: null, fxPreview: null })
    S.getState().setProject({ width: size[0], height: size[1], fps: 30, background, motionBlur: false })
    window.__playback.seek(0)
  }, { size, background })

const added = (make, arg) =>
  ev(({ make, arg }) => {
    const S = window.__editor
    const c = new Function('pj', 'P', 'st', 'arg', `return (${make})(pj, P, st, arg)`)(window.__project, S.getState().project, S.getState(), arg)
    S.getState().setSelection([])
    S.getState().addClip(c)
    S.getState().setSelection([])
    return c.id
  }, { make: make.toString(), arg })

const rect = (name, color, o = {}) =>
  added((pj, P, st, { name, color, o }) => {
    const [x, y, w, h] = o.rect ?? [0, 0, P.width, P.height]
    const fill = [color[0] / 255, color[1] / 255, color[2] / 255, o.alpha ?? 1]
    return pj.newShapeClip(P, 0, { name, duration: 4, motionBlur: false }, { radius: 0, fill, size: [w, h, 0], position: [x + w / 2, y + h / 2, 0], strokeWidth: 0 })
  }, { name, color, o })
const adjust = (name) => added((pj, P, st, name) => pj.newAdjustClip(P, 0, { name, duration: 4 }), name)
const imageLayer = (assetId) => added((pj, P, st, assetId) => pj.newImageClip(P, st.assets[assetId], 0, { duration: 4 }, { scale: [1, 1, 1] }), assetId)

const addFx = (id, type) => ev(({ id, type }) => window.__effects.addEffect(id, type), { id, type })
const clipOf = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const select = (id) => ev((id) => window.__editor.getState().setSelection(id ? [id] : []), id)
const setProp = (id, path, v, keys = []) =>
  ev(({ id, path, v, keys }) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    S.getState().updateClip(id, { props: { ...c.props, [path]: { v, keys: keys.map(([f, val], i) => ({ id: `t${i}${path}`, f, v: val, ease: { kind: 'linear' } })) } } })
  }, { id, path, v, keys })
const setFx = async (id, type, fx, values) => {
  for (const k in values) await setProp(id, fxp(type, fx, k), values[k])
}
const setData = (id, fx, data) => ev(({ id, fx, data }) => window.__effects.setEffectData(id, fx, { rgb: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]], ...data }), { id, fx, data })
const removeFx = (id, fx) => ev(({ id, fx }) => window.__effects.removeEffect(id, fx), { id, fx })

const pixels = (n, pts) =>
  ev(async ({ n, pts }) => {
    const { data, W, H } = await window.__frame.framePixels(n)
    return pts.map(([x, y]) => {
      const i = ((H - 1 - y) * W + x) * 4
      return [data[i], data[i + 1], data[i + 2], data[i + 3]]
    })
  }, { n, pts })
const pixel = async (n, x, y) => (await pixels(n, [[x, y]]))[0]
const row = async (y, n = 0) =>
  ev(async ({ y, n }) => {
    const { data, W, H } = await window.__frame.framePixels(n)
    const out = []
    for (let x = 0; x < W; x++) {
      const i = ((H - 1 - y) * W + x) * 4
      out.push([data[i], data[i + 1], data[i + 2]])
    }
    return out
  }, { y, n })
const snap = (name, n = 0) =>
  ev(async ({ name, n }) => {
    window.__snaps ??= {}
    window.__snaps[name] = (await window.__frame.framePixels(n)).data
  }, { name, n })
const diff = (a, b) =>
  ev(({ a, b }) => {
    const A = window.__snaps[a]
    const B = window.__snaps[b]
    let max = 0
    let cnt = 0
    for (let i = 0; i < A.length; i++) {
      const d = Math.abs(A[i] - B[i])
      if (d) cnt++
      if (d > max) max = d
    }
    return { max, cnt }
  }, { a, b })

/** Заплатки сеткой: по одному цвету на клетку, корректирующий слой сверху. */
const PATCH = { grey: [128, 128, 128], dark: [40, 40, 40], light: [235, 235, 235], red: [200, 60, 50], green: [60, 180, 90], blue: [50, 90, 210], skin: [225, 170, 130], cool: [130, 170, 225], pure: [60, 60, 220], muted: [120, 135, 160], vivid: [40, 70, 220], black: [0, 0, 0] }
const NAMES = Object.keys(PATCH)
const cell = (i) => [(i % 4) * 160, Math.floor(i / 4) * 120, 160, 120]
const centre = (i) => [(i % 4) * 160 + 80, Math.floor(i / 4) * 120 + 60]
const patchScene = async () => {
  await reset([640, 360])
  for (let i = 0; i < NAMES.length; i++) await rect(NAMES[i], PATCH[NAMES[i]], { rect: cell(i) })
}
const readPatches = async () => {
  const ps = await pixels(0, NAMES.map((_, i) => centre(i)))
  return Object.fromEntries(NAMES.map((n, i) => [n, ps[i].slice(0, 3)]))
}

await importFile(page, ramp, 1)
const rampId = await ev(() => Object.keys(window.__editor.getState().assets)[0])
await importFile(page, rainbow, 2)
const rainbowId = await ev((a) => Object.keys(window.__editor.getState().assets).find((k) => k !== a), rampId)
await importFile(page, video, 3)

const rampScene = async () => {
  await reset([256, 64])
  return imageLayer(rampId)
}
const rainbowScene = async () => {
  await reset([360, 64])
  return imageLayer(rainbowId)
}

section('Основа: таблицы, меню')
{
  await patchScene()
  const r = await ev(() => {
    const types = window.__fx.EFFECTS.filter((e) => e.category === 'Цвет').map((e) => e.type)
    return { types, look: window.__fx.effectDef('lut').params[0].options.length }
  })
  ok(['colorCorrect', 'lut', 'curves', 'hsl'].every((t) => r.types.includes(t)), `все четыре в разделе «Цвет»: ${r.types}`)
  ok(r.look === 31, `31 LUT: ${r.look}`)
  const baked = await ev(() => {
    const t0 = performance.now()
    const a = window.__looks.bakeLook(0)
    return { ms: performance.now() - t0, n: a.length }
  })
  ok(baked.n === 33 ** 3 * 4, `решётка 33³ RGBA: ${baked.n}`)
  ok(baked.ms < 60, `запекание дешёвое, поэтому просмотр при наведении работает: ${baked.ms.toFixed(1)} мс`)
}

section('Нейтральные значения')
{
  for (const [name, scene] of [['радуга', rainbowScene], ['серая шкала', rampScene]]) {
    const id = await scene()
    await select(null)
    await snap('base')
    for (const type of ['colorCorrect', 'lut', 'curves', 'hsl']) {
      const fx = await addFx(id, type)
      if (type === 'lut') await setFx(id, type, fx, { amount: 0 })
      await snap('n')
      const d = await diff('base', 'n')
      ok(d.max <= 1, `${name}, ${type} по умолчанию: отличие ≤1, ${d.max}`)
      // Мимо короткого пути: шейдер работает, а отличий быть не должно
      if (type === 'colorCorrect') await setFx(id, type, fx, { exposure: 0.0001 })
      if (type === 'lut') await setFx(id, type, fx, { amount: 0.0001 })
      if (type === 'hsl') await setFx(id, type, fx, { h0: 0.0001 })
      if (type === 'curves') await setData(id, fx, { rgb: [[0, 0], [0.5, 0.5], [1, 1]] })
      await snap('m')
      const dm = await diff('base', 'm')
      ok(dm.max <= 1, `${name}, ${type} через шейдер: отличие ≤1, ${dm.max}`)
      await removeFx(id, fx)
    }
  }
  const curveEffect = await ev(() => window.__fx.effectDef('curves').data.init())
  ok(curveEffect.rgb.length === 2 && curveEffect.r[1][0] === 1, 'новые кривые — диагонали')
}

section('Цветокоррекция: тон')
{
  await reset([640, 360])
  const levels = [20, 40, 64, 128, 180]
  for (let i = 0; i < levels.length; i++) await rect(`g${i}`, [levels[i], levels[i], levels[i]], { rect: [i * 128, 0, 128, 360] })
  const a = await adjust('Коррекция')
  const fx = await addFx(a, 'colorCorrect')
  const greys = async () => (await pixels(0, levels.map((_, i) => [i * 128 + 64, 180]))).map((p) => p[0])
  for (const stops of [1, -1, 2.5]) {
    await setFx(a, 'colorCorrect', fx, { exposure: stops })
    const got = await greys()
    const want = levels.map((l) => Math.min(255, enc(lin(l) * 2 ** stops)))
    ok(got.every((g, i) => Math.abs(g - want[i]) <= 1), `экспозиция ${stops}: линейное значение ×${2 ** stops}: ${got} / ${want.map((x) => x.toFixed(1))}`)
  }

  // Шкала серого: кривая тона видна целиком
  const id = await rampScene()
  const f = await addFx(id, 'colorCorrect')
  await select(null)
  const curveOf = async () => (await row(32)).map((p) => p[0])
  const shape = (c, clipped = false) => {
    let drop = 0
    let bend = 0
    for (let x = 0; x < 255; x++) drop = Math.max(drop, c[x] - c[x + 1])
    for (let x = 0; x + 8 < 256; x++) {
      if (clipped && (c[x + 8] >= 254 || c[x] <= 1)) continue
      bend = Math.max(bend, Math.abs(c[x + 8] - 2 * c[x + 4] + c[x]))
    }
    return { drop, bend }
  }
  const base = await curveOf()
  const cases = [
    ['contrast', 1, (c) => c[64] < base[64] - 8 && c[192] > base[192] + 8 && Math.abs(c[128] - base[128]) <= 3 && c[0] <= 1 && c[255] >= 254],
    ['contrast', -1, (c) => c[64] > base[64] + 8 && c[192] < base[192] - 8 && Math.abs(c[128] - base[128]) <= 3],
    ['shadows', 1, (c) => c[64] > base[64] + 30 && c[230] - base[230] < 12 && c[0] <= 1],
    ['shadows', -1, (c) => c[64] < base[64] - 10 && c[230] - base[230] > -8],
    ['highlights', -1, (c) => c[192] < base[192] - 30 && c[40] - base[40] > -8 && c[255] >= 254],
    ['highlights', 1, (c) => c[192] > base[192] + 10 && c[40] - base[40] < 8],
    ['whites', -1, (c) => c[255] < 200 && c[64] - base[64] > -6],
    ['blacks', 1, (c) => c[0] > 50 && c[255] >= 254 && c[192] - base[192] < 6],
    ['blacks', -1, (c) => c[0] === 0 && c[20] === 0 && c[192] - base[192] > -6],
  ]
  for (const [key, value, check] of cases) {
    await setFx(id, 'colorCorrect', f, { [key]: value })
    const c = await curveOf()
    const s = shape(c, true)
    ok(check(c), `${key} ${value}: в нужную сторону: ${[c[0], c[64], c[128], c[192], c[255]]}`)
    ok(s.drop <= 1, `${key} ${value}: шкала не ломается, спад ${s.drop}`)
    ok(s.bend <= 4, `${key} ${value}: без изломов, вторая разность ${s.bend}`)
    await setFx(id, 'colorCorrect', f, { [key]: 0 })
  }
  await setFx(id, 'colorCorrect', f, { contrast: 0.6, shadows: 0.7, highlights: -0.7, whites: 0.3, blacks: -0.3, exposure: 0.4 })
  const mixed = shape(await curveOf(), true)
  ok(mixed.drop <= 1 && mixed.bend <= 6, `всё сразу: спад ${mixed.drop}, вторая разность ${mixed.bend}`)
}

section('Цветокоррекция: цвет')
{
  await patchScene()
  const a = await adjust('Коррекция')
  const fx = await addFx(a, 'colorCorrect')
  const base = await readPatches()
  const on = async (values) => {
    await setFx(a, 'colorCorrect', fx, values)
    const p = await readPatches()
    await setFx(a, 'colorCorrect', fx, Object.fromEntries(Object.keys(values).map((k) => [k, 0])))
    return p
  }
  let p = await on({ temperature: 1 })
  ok(p.grey[0] > 150 && p.grey[2] < 105, `температура +: серый теплее: ${p.grey}`)
  ok(Math.abs(enc(lumOf(p.grey)) - 128) <= 1.5, `яркость серого на месте: ${enc(lumOf(p.grey)).toFixed(1)}`)
  p = await on({ temperature: -1 })
  ok(p.grey[0] < p.grey[1] && p.grey[1] < p.grey[2], `температура −: холоднее: ${p.grey}`)
  p = await on({ tint: 1 })
  ok(p.grey[1] < p.grey[0] && p.grey[1] < p.grey[2], `оттенок +: в пурпур: ${p.grey}`)
  p = await on({ tint: -1 })
  ok(p.grey[1] > p.grey[0] && p.grey[1] > p.grey[2], `оттенок −: в зелень: ${p.grey}`)

  p = await on({ saturation: -1 })
  ok(NAMES.every((n) => Math.max(...p[n]) - Math.min(...p[n]) <= 1), `насыщенность 0 даёт серый: ${JSON.stringify(p.red)} ${JSON.stringify(p.blue)}`)
  ok(NAMES.every((n) => Math.abs(p[n][0] - enc(lumOf(base[n]))) <= 1.5), `той же яркости: красный ${p.red[0]} против ${enc(lumOf(base.red)).toFixed(1)}`)
  p = await on({ saturation: 1 })
  ok(chromaOf(p.muted) > chromaOf(base.muted) * 1.5 && Math.max(...p.grey) - Math.min(...p.grey) <= 1, `насыщенность +: цвет сильнее, серый остаётся серым: ${p.muted}`)

  p = await on({ vibrance: 1 })
  const gainOf = (n) => chromaOf(p[n]) / chromaOf(base[n])
  ok(gainOf('muted') > gainOf('vivid') * 1.3, `сочность бережёт насыщенное: ${gainOf('muted').toFixed(2)} против ${gainOf('vivid').toFixed(2)}`)
  ok(gainOf('skin') < gainOf('cool') * 0.85, `и кожу: ${gainOf('skin').toFixed(2)} против ${gainOf('cool').toFixed(2)} у той же насыщенности`)
  ok(Math.max(...p.grey) - Math.min(...p.grey) <= 1, `серый остаётся серым: ${p.grey}`)

  // Тонирование: действует в своей части тона, яркость сохраняется
  const pure = [0, 0, 1, 1]
  await setFx(a, 'colorCorrect', fx, { colorShadows: pure, tintShadows: 1 })
  p = await readPatches()
  await setFx(a, 'colorCorrect', fx, { tintShadows: 0 })
  ok(p.dark[2] > p.dark[0] + 20, `тени: тёмное окрашено: ${p.dark}`)
  ok(Math.abs(enc(lumOf(p.dark)) - 40) <= 2, `яркость та же: ${enc(lumOf(p.dark)).toFixed(1)}`)
  ok(p.light.every((x) => Math.abs(x - 235) <= 1), `светлое не тронуто: ${p.light}`)
  await setFx(a, 'colorCorrect', fx, { colorHighs: pure, tintHighs: 1 })
  p = await readPatches()
  await setFx(a, 'colorCorrect', fx, { tintHighs: 0 })
  ok(p.light[2] > p.light[0] + 3, `света: светлое окрашено: ${p.light}`)
  ok(Math.abs(enc(lumOf(p.light)) - 235) <= 2, `чистый синий на светлом: яркость та же: ${enc(lumOf(p.light)).toFixed(1)}`)
  ok(p.dark.every((x) => Math.abs(x - 40) <= 1), `тёмное не тронуто: ${p.dark}`)
  await setFx(a, 'colorCorrect', fx, { colorMids: [1, 0, 0, 1], tintMids: 1 })
  p = await readPatches()
  await setFx(a, 'colorCorrect', fx, { tintMids: 0 })
  ok(p.grey[0] > p.grey[2] + 20 && Math.abs(enc(lumOf(p.grey)) - 128) <= 2, `средние: серый окрашен, яркость та же: ${p.grey}`)
  ok(p.black.every((x) => x === 0), `чёрный остался чёрным: ${p.black}`)
}

section('Лук')
{
  await patchScene()
  const base = await readPatches()
  const a = await adjust('Лук')
  const fx = await addFx(a, 'lut')
  const fnOf = (i, colors) => ev(({ i, colors }) => colors.map((c) => window.__looks.LOOKS[i].fn([c[0] / 255, c[1] / 255, c[2] / 255]).map((x) => Math.min(1, Math.max(0, x)) * 255)), { i, colors })
  const names = await ev(() => window.__looks.LOOKS.map((l) => l.label))
  const seen = []
  for (let i = 0; i < names.length; i++) {
    await setFx(a, 'lut', fx, { look: i, amount: 1 })
    const p = await readPatches()
    const want = await fnOf(i, NAMES.map((n) => base[n]))
    let worst = 0
    NAMES.forEach((n, k) => {
      for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(p[n][c] - want[k][c]))
    })
    ok(worst <= 3, `«${names[i]}»: таблица совпала с функцией, каналы не перепутаны: ${worst.toFixed(1)}`)
    seen.push(p)
    await setFx(a, 'lut', fx, { amount: 0.5 })
    const half = await readPatches()
    ok(NAMES.every((n) => [0, 1, 2].every((c) => Math.abs(half[n][c] - (base[n][c] + p[n][c]) / 2) <= 1.5)), `«${names[i]}»: сила 50% — ровно посередине`)
    await setFx(a, 'lut', fx, { amount: 0 })
    const zero = await readPatches()
    ok(NAMES.every((n) => [0, 1, 2].every((c) => zero[n][c] === base[n][c])), `«${names[i]}»: сила 0 ничего не меняет`)
  }
  ok(NAMES.every((n) => Math.max(...seen[4][n]) === Math.min(...seen[4][n])), `ч/б без цвета: ${seen[4].red}`)
  const far = (A, B) => NAMES.reduce((m, n) => Math.max(m, ...[0, 1, 2].map((c) => Math.abs(A[n][c] - B[n][c]))), 0)
  let least = 255
  for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) least = Math.min(least, far(seen[i], seen[j]))
  ok(least > 15, `луки заметно разные: наименьшее отличие ${least}`)

  // Форма самих луков: шкала не ломается, на радуге нет скачков
  const id = await rampScene()
  const f = await addFx(id, 'lut')
  await select(null)
  for (let i = 0; i < names.length; i++) {
    await setFx(id, 'lut', f, { look: i, amount: 1 })
    const c = (await row(32)).map((p) => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2])
    let drop = 0
    for (let x = 0; x < 255; x++) drop = Math.max(drop, c[x] - c[x + 1])
    ok(drop <= 1.5, `«${names[i]}»: шкала серого идёт вверх, спад ${drop.toFixed(2)}`)
    ok(c[255] - c[0] > 120, `«${names[i]}»: диапазон не схлопнут: ${c[0].toFixed(0)}…${c[255].toFixed(0)}`)
  }
  const rb = await rainbowScene()
  const fr = await addFx(rb, 'lut')
  await select(null)
  for (let i = 0; i < names.length; i++) {
    await setFx(rb, 'lut', fr, { look: i, amount: 1 })
    const c = await row(32)
    let jump = 0
    for (let x = 0; x < 359; x++) for (let k = 0; k < 3; k++) jump = Math.max(jump, Math.abs(c[x][k] - c[x + 1][k]))
    ok(jump <= 12, `«${names[i]}»: на радуге нет скачков: ${jump}`)
  }
}

section('Кривые: математика')
{
  const r = await ev(() => {
    const { splineFn, curvesTable, reviveCurves, initCurves, curvesNeutral } = window.__toneCurve
    let seed = 7
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    let over = 0
    let back = 0
    for (let t = 0; t < 200; t++) {
      const n = 2 + Math.floor(rnd() * 5)
      const xs = Array.from({ length: n }, () => rnd()).sort((a, b) => a - b)
      const ys = Array.from({ length: n }, () => rnd()).sort((a, b) => a - b)
      const pts = xs.map((x, i) => [x + i * 0.02, ys[i]]).map(([x, y]) => [x / (1 + n * 0.02), y])
      const f = splineFn(pts)
      let prev = -1
      for (let i = 0; i <= 500; i++) {
        const v = f(i / 500)
        if (v > ys[n - 1] + 1e-6 || v < ys[0] - 1e-6) over++
        if (v < prev - 1e-6) back++
        prev = v
      }
    }
    const id = curvesTable(initCurves())
    let idErr = 0
    for (let i = 0; i < 256; i++) idErr = Math.max(idErr, Math.abs(id[i * 4] - i / 255), Math.abs(id[i * 4 + 2] - i / 255))
    const bad = reviveCurves({ rgb: [[0.9, 0.9], [0.1, 'x'], [0.2, 2], [0.205, 0.5], null, [-1, 0]], r: 'нет', g: [[0.5, 0.5]] })
    return { over, back, idErr, bad, neutral: curvesNeutral(initCurves()), revivedNull: curvesNeutral(reviveCurves(null)) }
  })
  ok(r.over === 0, `сплайн не выгибается за точки: ${r.over}`)
  ok(r.back === 0, `на растущих точках монотонен: ${r.back}`)
  ok(r.idErr < 1e-6, `диагональ — точная таблица: ${r.idErr}`)
  ok(JSON.stringify(r.bad.rgb) === JSON.stringify([[0, 0], [0.2, 1], [0.9, 0.9]]), `испорченные точки приводятся в порядок: ${JSON.stringify(r.bad.rgb)}`)
  ok(r.bad.r.length === 2 && r.bad.g.length === 2, 'меньше двух точек — диагональ')
  ok(r.neutral && r.revivedNull, 'пустые данные читаются как нейтральные')
}

section('Кривые: картинка')
{
  const id = await rampScene()
  const fx = await addFx(id, 'curves')
  await select(null)
  await setData(id, fx, { rgb: [[0, 0], [0.5, 0.75], [1, 1]] })
  let c = await row(32)
  ok(Math.abs(c[128][0] - 0.75 * 255) <= 2, `точка (0,5; 0,75): 128 → ${c[128][0]}`)
  ok(c[128][0] === c[128][1] && c[128][1] === c[128][2], 'общая кривая действует на все каналы')
  await setData(id, fx, { r: [[0, 0], [0.5, 0.75], [1, 1]] })
  c = await row(32)
  ok(Math.abs(c[128][0] - 191) <= 2 && Math.abs(c[128][1] - 128) <= 1 && Math.abs(c[128][2] - 128) <= 1, `канал R — только красный: ${c[128]}`)
  await setData(id, fx, { g: [[0, 1], [1, 0]] })
  c = await row(32)
  ok(Math.abs(c[0][1] - 255) <= 1 && Math.abs(c[255][1]) <= 1 && Math.abs(c[0][0]) <= 1, `обратная кривая G: ${c[0][1]}, ${c[255][1]}`)
  await setData(id, fx, { rgb: [[0.2, 0], [0.8, 1]] })
  c = await row(32)
  ok(c[40][0] === 0 && c[215][0] === 255 && Math.abs(c[128][0] - 128) <= 2, `чёрная и белая точки: ${c[40][0]}, ${c[128][0]}, ${c[215][0]}`)
  await setData(id, fx, { r: [[0, 0], [0.5, 0.75], [1, 1]], rgb: [[0, 0], [0.75, 0.5], [1, 1]] })
  c = await row(32)
  ok(Math.abs(c[128][0] - 128) <= 2, `канал, потом общая: две кривые дают тождество в этой точке: ${c[128][0]}`)
  await setData(id, fx, { rgb: [[0, 0], [0.5, 1], [1, 1]] })
  await setFx(id, 'curves', fx, { amount: 0.5 })
  c = await row(32)
  ok(Math.abs(c[128][0] - (128 + 255) / 2) <= 2, `сила 50%: ${c[128][0]}`)
}

section('Кривые: редактор')
{
  await reset([640, 360])
  const id = await rect('Серый', [128, 128, 128])
  const fx = await addFx(id, 'curves')
  await select(id)
  await wait(200)
  const area = page.locator('[data-curve-area]')
  await area.scrollIntoViewIfNeeded()
  await shot('v2-05-curves-empty')
  const box = await area.boundingBox()
  const at = (x, y) => [box.x + box.width * x, box.y + box.height * (1 - y)]
  const dataNow = async () => (await clipOf(id)).effects.find((e) => e.id === fx).data
  ok(await page.locator('[data-curve-point]').count() === 2, 'две крайние точки')

  await page.mouse.move(...at(0.5, 0.7))
  await page.mouse.down()
  await page.mouse.up()
  await wait(350)
  let d = await dataNow()
  ok(d.rgb.length === 3 && near(d.rgb[1][0], 0.5, 0.02) && near(d.rgb[1][1], 0.7, 0.02), `клик — новая точка: ${JSON.stringify(d.rgb[1])}`)
  const p1 = await pixel(0, 320, 180)
  ok(Math.abs(p1[0] - 0.7 * 255) <= 4, `картинка следует за точкой: ${p1[0]}`)

  await page.mouse.move(...at(0.5, 0.7))
  await page.mouse.down()
  await page.mouse.move(...at(0.4, 0.55), { steps: 5 })
  await page.mouse.up()
  await wait(350)
  d = await dataNow()
  ok(d.rgb.length === 3 && near(d.rgb[1][0], 0.4, 0.02) && near(d.rgb[1][1], 0.55, 0.02), `тянуть — двигать: ${JSON.stringify(d.rgb[1])}`)
  await shot('v2-05-curves-point')

  // Нельзя перетащить через соседнюю
  await page.mouse.move(...at(0.4, 0.55))
  await page.mouse.down()
  await page.mouse.move(...at(1.03, 0.6), { steps: 5 })
  d = await dataNow()
  ok(d.rgb.length === 3 && d.rgb[1][0] < d.rgb[2][0], `за соседнюю не заходит: ${JSON.stringify(d.rgb[1])}`)

  // Вынести за край — удалить; вернуть — вернулась
  await page.mouse.move(box.x + box.width / 2, box.y - 40, { steps: 4 })
  d = await dataNow()
  ok(d.rgb.length === 2, 'вынесена за край — убрана')
  await page.mouse.move(...at(0.6, 0.6), { steps: 4 })
  d = await dataNow()
  ok(d.rgb.length === 3, 'вернули обратно в том же жесте — на месте')
  await page.mouse.move(box.x + box.width / 2, box.y - 40, { steps: 4 })
  await page.mouse.up()
  await wait(350)
  d = await dataNow()
  ok(d.rgb.length === 2 && d.rgb[0][0] === 0 && d.rgb[1][0] === 1, 'отпустили снаружи — удалена, крайние на месте')

  // Крайнюю не удалить
  await page.mouse.move(...at(1, 1))
  await page.mouse.down()
  await page.mouse.move(box.x + box.width + 60, box.y - 60, { steps: 4 })
  await page.mouse.up()
  await wait(350)
  d = await dataNow()
  ok(d.rgb.length === 2 && near(d.rgb[1][0], 1) && near(d.rgb[1][1], 1), 'крайняя точка за краем не удаляется')

  // Двойной клик по точке убирает её
  await page.mouse.move(...at(0.3, 0.6))
  await page.mouse.down()
  await page.mouse.up()
  await wait(350)
  ok((await dataNow()).rgb.length === 3, 'поставили точку')
  await page.mouse.dblclick(...at(0.3, 0.6))
  await wait(350)
  ok((await dataNow()).rgb.length === 2, 'двойной клик по ней — убрана')

  // Каналы
  await page.locator('[data-curve-tab="r"]').click()
  await wait(60)
  await page.mouse.move(...at(0.5, 0.8))
  await page.mouse.down()
  await page.mouse.up()
  await wait(350)
  d = await dataNow()
  ok(d.r.length === 3 && d.rgb.length === 2 && d.g.length === 2, 'вкладка R правит только красный')
  const p2 = await pixel(0, 320, 180)
  ok(p2[0] > p2[1] + 30 && Math.abs(p2[1] - 128) <= 1, `красный канал виден на холсте: ${p2}`)
  await shot('v2-05-curves-red')

  // Отмена — один шаг на жест
  const undoBefore = (await dataNow()).r.length
  await page.mouse.move(...at(0.5, 0.8))
  await page.mouse.down()
  await page.mouse.move(...at(0.55, 0.6), { steps: 6 })
  await page.mouse.up()
  await wait(350)
  const moved = await dataNow()
  await page.keyboard.press('Meta+z')
  await wait(120)
  const undone = await dataNow()
  ok(undone.r.length === undoBefore && !near(undone.r[1][1], moved.r[1][1], 0.05) && near(undone.r[1][1], 0.8, 0.02), `⌘Z отменяет весь жест: ${JSON.stringify(undone.r[1])}`)

  // Двойной клик по вкладке и сброс карточки
  await page.locator('[data-curve-tab="r"]').dblclick()
  await wait(350)
  ok((await dataNow()).r.length === 2, 'двойной клик по вкладке сбрасывает канал')
  await ev(({ id, fx }) => window.__effects.setEffectData(id, fx, { ...window.__editor.getState().clips.find((c) => c.id === id).effects[0].data, g: [[0, 0], [0.5, 0.2], [1, 1]] }), { id, fx })
  await setFx(id, 'curves', fx, { amount: 0.3 })
  await wait(100)
  await page.locator(`[data-effect="${fx}"] button[title="Сбросить параметры"]`).click()
  await wait(120)
  const cl = await clipOf(id)
  ok(cl.effects[0].data.g.length === 2 && cl.props[fxp('curves', fx, 'amount')].v === 1, 'сброс карточки возвращает точки и силу')

  // Заблокированный слой
  await ev((id) => window.__editor.getState().updateClip(id, { locked: true }), id)
  await wait(100)
  await page.mouse.move(...at(0.5, 0.3))
  await page.mouse.down()
  await page.mouse.up()
  await wait(120)
  ok((await dataNow()).rgb.length === 2, 'заблокированный слой не правится')
}

section('Цвет по диапазонам')
{
  await patchScene()
  const a = await adjust('Диапазоны')
  const fx = await addFx(a, 'hsl')
  const base = await readPatches()
  const on = async (values) => {
    await setFx(a, 'hsl', fx, values)
    const p = await readPatches()
    await setFx(a, 'hsl', fx, Object.fromEntries(Object.keys(values).map((k) => [k, 0])))
    return p
  }
  let p = await on({ h0: 1 })
  ok(p.red[1] > base.red[1] + 40, `красный сдвинут к оранжевому: ${base.red} → ${p.red}`)
  ok(p.blue.every((x, i) => Math.abs(x - base.blue[i]) <= 1), `синий не тронут: ${p.blue}`)
  ok(p.grey.every((x) => Math.abs(x - 128) <= 1), `серый не тронут: ${p.grey}`)
  p = await on({ s5: -1 })
  ok(Math.max(...p.pure) - Math.min(...p.pure) <= 2, `насыщенность синего −100%: цвет в середине сектора стал серым: ${p.pure}`)
  ok(chromaOf(p.blue) < chromaOf(base.blue) * 0.3, `и соседний оттенок почти тоже: мягкий переход: ${p.blue}`)
  ok(p.red.every((x, i) => Math.abs(x - base.red[i]) <= 1), `красный не тронут: ${p.red}`)
  p = await on({ l3: 1 })
  ok(p.green[1] > base.green[1] && p.green[0] > base.green[0] + 30, `яркость зелёного вверх: ${p.green}`)
  p = await on({ l3: -1 })
  ok(p.green[1] < base.green[1] - 30, `яркость зелёного вниз: ${p.green}`)
  ok(p.grey.every((x) => Math.abs(x - 128) <= 1) && p.dark.every((x) => Math.abs(x - 40) <= 1), 'серое не тронуто')

  // Плавно по всему кругу
  const rb = await rainbowScene()
  const f = await addFx(rb, 'hsl')
  await select(null)
  const jumps = async () => {
    const c = await row(32)
    let jump = 0
    for (let x = 0; x < 359; x++) for (let k = 0; k < 3; k++) jump = Math.max(jump, Math.abs(c[x][k] - c[x + 1][k]))
    return { jump, c }
  }
  const j0 = (await jumps()).jump
  for (const [key, val] of [['s3', -1], ['h3', 1], ['l3', 1], ['l5', -1], ['h0', -1], ['s0', 1]]) {
    await setFx(rb, 'hsl', f, { [key]: val })
    const { jump } = await jumps()
    ok(jump <= j0 + 12, `${key} ${val}: на радуге нет ступеней: ${jump} (без эффекта ${j0})`)
    await setFx(rb, 'hsl', f, { [key]: 0 })
  }
  // Все сектора вместе закрывают круг без щелей
  await setFx(rb, 'hsl', f, Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`s${i}`, -1])))
  const { c } = await jumps()
  ok(c.every((x) => Math.max(...x) - Math.min(...x) <= 2), 'все сектора −100%: весь круг серый, щелей нет')
  await setFx(rb, 'hsl', f, Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`s${i}`, 0])))

  // Карточка
  await patchScene()
  const id = await rect('Цвет', [200, 60, 50], { rect: [160, 90, 320, 180] })
  const h = await addFx(id, 'hsl')
  await select(id)
  await wait(200)
  const card = page.locator(`[data-effect="${h}"]`)
  ok((await card.locator('[data-hsl-sector]').count()) === 8, 'восемь кружков')
  ok((await card.locator('[data-prop]').count()) === 3, 'три строки значений')
  const texts = async () => card.locator('[data-prop] > span[title="Двойной клик — сбросить"]').allTextContents()
  ok(JSON.stringify(await texts()) === JSON.stringify(['Оттенок', 'Насыщенность', 'Яркость']), `подписи короткие: ${await texts()}`)
  ok((await card.locator('[data-prop]').first().getAttribute('data-prop')) === fxp('hsl', h, 'h0'), 'сначала красный')
  await card.locator('[data-hsl-sector="5"]').click()
  await wait(60)
  ok((await card.locator('[data-prop]').first().getAttribute('data-prop')) === fxp('hsl', h, 'h5'), 'клик по кружку показывает его сектор')
  ok((await card.locator('[data-hsl-changed]').count()) === 0, 'отметок нет')
  await setFx(id, 'hsl', h, { s5: -0.5 })
  await wait(60)
  ok((await card.locator('[data-hsl-sector="5"] [data-hsl-changed]').count()) === 1, 'изменённый сектор отмечен')
  await shot('v2-05-hsl-card')
  await card.locator(`[data-prop="${fxp('hsl', h, 's5')}"] > span[title="Двойной клик — сбросить"]`).dblclick()
  await wait(100)
  ok((await clipOf(id)).props[fxp('hsl', h, 's5')].v === 0, 'двойной клик по подписи сбрасывает значение')

  // На таймлайне только то, что анимировано
  const defs = await ev(() => window.__fx.effectDef('hsl').params.length)
  // 24 у секторов, 5 у пипетки и 6 общего «Перехода» (reveal.ts), он есть у каждого эффекта
  ok(defs === 24 + 5 + 6, `параметров 24 + 5 + 6: ${defs}`)
  await card.locator(`[data-prop="${fxp('hsl', h, 'h5')}"] button[title^="Включить анимацию"]`).click()
  await wait(100)
  ok((await clipOf(id)).props[fxp('hsl', h, 'h5')].keys.length === 1, 'секундомер ставит ключ')
}

section('Альфа')
{
  // Полупрозрачный слой: альфу видно по разнице на чёрном и белом фоне
  const measure = async (type, apply) => {
    const prep = async (bg) => {
      await reset([640, 360], bg)
      const id = await rect('Полупрозрачный', [180, 90, 60], { rect: [160, 90, 320, 180], alpha: 0.5 })
      if (type) await apply(id, await addFx(id, type))
      await select(null)
    }
    await prep('#000000')
    const b = await pixel(0, 320, 180)
    await prep('#ffffff')
    const w = await pixel(0, 320, 180)
    return { b, w, a: [0, 1, 2].map((k) => 1 - (w[k] - b[k]) / 255) }
  }
  const base = await measure(null)
  ok(base.a.every((x) => near(x, 0.5, 0.01)), `без эффекта альфа 0,5: ${base.a.map((x) => x.toFixed(3))}`)
  const cases = [
    ['colorCorrect', (id, fx) => setFx(id, 'colorCorrect', fx, { exposure: 1, contrast: 0.5, saturation: -0.3, shadows: 0.5 })],
    ['lut', (id, fx) => setFx(id, 'lut', fx, { look: 2 })],
    ['curves', (id, fx) => setData(id, fx, { rgb: [[0, 0], [0.5, 0.9], [1, 1]] })],
    ['hsl', (id, fx) => setFx(id, 'hsl', fx, { h1: 1, s1: 0.5, l1: 0.4 })],
  ]
  for (const [type, apply] of cases) {
    const r = await measure(type, apply)
    ok(r.a.every((x) => near(x, 0.5, 0.008)), `${type}: альфа та же: ${r.a.map((x) => x.toFixed(3))}`)
    ok(r.b.some((x, k) => Math.abs(x - base.b[k]) > 5), `${type}: цвет при этом поменялся: ${base.b} → ${r.b}`)
  }
  // Цвет считается без премультипликации: результат не зависит от прозрачности
  const r = await measure('colorCorrect', (id, fx) => setFx(id, 'colorCorrect', fx, { exposure: 1 }))
  const want = enc(lin(180) * 2)
  ok(Math.abs(r.b[0] / 0.5 - want) <= 3, `экспозиция считает цвет, а не цвет × альфа: ${(r.b[0] / 0.5).toFixed(0)} против ${want.toFixed(0)}`)
}

section('Корректирующий слой, типы слоёв')
{
  await reset([640, 360])
  const low = await rect('Снизу', [128, 128, 128])
  const a = await adjust('Коррекция')
  const fx = await addFx(a, 'colorCorrect')
  await setFx(a, 'colorCorrect', fx, { exposure: 1 })
  await rect('Сверху', [128, 128, 128], { rect: [0, 0, 320, 360] })
  await select(null)
  let p = await pixels(0, [[480, 180], [160, 180]])
  ok(Math.abs(p[0][0] - enc(lin(128) * 2)) <= 1, `слой ниже корректирующего осветлён: ${p[0][0]}`)
  ok(p[1][0] === 128, `слой выше не тронут: ${p[1][0]}`)
  await setProp(a, 'opacity', 0.5)
  p = await pixels(0, [[480, 180]])
  ok(Math.abs(p[0][0] - (128 + enc(lin(128) * 2)) / 2) <= 1.5, `непрозрачность корректирующего — сила эффекта: ${p[0][0]}`)
  await setProp(a, 'opacity', 1)
  ok(!!low, 'нижний слой на месте')

  for (const [type, set] of [['lut', (id, f) => setFx(id, 'lut', f, { look: 4 })], ['curves', (id, f) => setData(id, f, { r: [[0, 0], [0.5, 0.9], [1, 1]] })], ['hsl', (id, f) => setFx(id, 'hsl', f, { s0: -1 })]]) {
    await reset([640, 360])
    await rect('Цвет', [200, 60, 50])
    const adj = await adjust('К')
    const f = await addFx(adj, type)
    await set(adj, f)
    await select(null)
    const q = await pixel(0, 320, 180)
    ok(q[0] !== 200 || q[1] !== 60, `${type} на корректирующем: ${q}`)
  }

  // Группа, текст, видео
  await reset([640, 360])
  const s = await rect('В группе', [128, 128, 128], { rect: [160, 90, 320, 180] })
  const g = await added((pj, P) => pj.newGroupClip(P, 0, { name: 'Группа', duration: 4 }))
  await ev(({ s, g }) => window.__groups.moveIntoGroup([s], g), { s, g })
  const gf = await addFx(g, 'colorCorrect')
  await setFx(g, 'colorCorrect', gf, { exposure: 1 })
  await select(null)
  p = await pixels(0, [[320, 180], [20, 20]])
  ok(Math.abs(p[0][0] - enc(lin(128) * 2)) <= 1 && p[1][0] === 0, `группа: ${p[0][0]}, фон ${p[1][0]}`)

  await reset([640, 360])
  const t = await added((pj, P) => pj.newTextClip(P, 0, { duration: 4 }))
  await select(null)
  await snap('text')
  const tf = await addFx(t, 'lut')
  await setFx(t, 'lut', tf, { look: 2 })
  await snap('text-fx')
  ok((await diff('text', 'text-fx')).max > 10, 'текст')

  await reset([540, 960])
  const v = await ev(() => {
    const S = window.__editor.getState()
    const a = Object.values(S.assets).find((x) => x.kind === 'video')
    const c = window.__project.newVideoClip(S.project, a, 0, { duration: 2 }, { scale: [1, 1, 1] })
    S.setSelection([])
    S.addClip(c)
    window.__editor.getState().setSelection([])
    return c.id
  })
  await wait(300)
  await snap('video')
  const vc = await addFx(v, 'colorCorrect')
  await setFx(v, 'colorCorrect', vc, { saturation: -1 })
  const vs = await pixels(0, [[270, 200], [100, 700], [400, 480]])
  ok(vs.every((x) => Math.max(x[0], x[1], x[2]) - Math.min(x[0], x[1], x[2]) <= 1), `видео без цвета: ${JSON.stringify(vs)}`)
  await setFx(v, 'colorCorrect', vc, { saturation: 0 })
  const vl = await addFx(v, 'lut')
  await select(v)
  await wait(200)
  await shot('v2-05-video')
  await setFx(v, 'lut', vl, { look: 0 })
  await snap('video-look')
  ok((await diff('video', 'video-look')).max > 10, 'видео с луком')
}

section('Стек: порядок, выключение, ключи')
{
  await reset([640, 360])
  const id = await rect('Серый', [128, 128, 128])
  const e = await addFx(id, 'colorCorrect')
  const c = await addFx(id, 'curves')
  await setFx(id, 'colorCorrect', e, { exposure: 1 })
  await setData(id, c, { rgb: [[0, 0], [0.5, 0.3], [1, 1]] })
  await select(null)
  const a = await pixel(0, 320, 180)
  await ev(({ id, c }) => window.__effects.moveEffect(id, c, 0), { id, c })
  const b = await pixel(0, 320, 180)
  ok(a[0] !== b[0], `порядок влияет: ${a[0]} и ${b[0]}`)
  await ev(({ id, c, e }) => {
    window.__effects.setEffectEnabled(id, c, false)
    window.__effects.setEffectEnabled(id, e, false)
  }, { id, c, e })
  const off = await pixel(0, 320, 180)
  ok(off[0] === 128, `выключенные эффекты — исходная картинка, сравнение до и после: ${off[0]}`)
  await ev(({ id, c, e }) => {
    window.__effects.setEffectEnabled(id, c, true)
    window.__effects.setEffectEnabled(id, e, true)
    window.__effects.removeEffect(id, c)
  }, { id, c, e })
  await setProp(id, fxp('colorCorrect', e, 'exposure'), 0, [[0, 0], [30, 1]])
  const k = await pixels(0, [[320, 180]])
  const k15 = await pixels(15, [[320, 180]])
  const k30 = await pixels(30, [[320, 180]])
  ok(k[0][0] === 128 && Math.abs(k30[0][0] - enc(lin(128) * 2)) <= 1, `значения идут по ключам: ${k[0][0]} → ${k30[0][0]}`)
  ok(Math.abs(k15[0][0] - enc(lin(128) * 2 ** 0.5)) <= 1.5, `посередине пол-стопа: ${k15[0][0]}`)
  const joined = await ev(({ id, e }) => {
    const c = window.__editor.getState().clips.find((x) => x.id === id)
    const end = c.start + c.duration
    const other = { ...c, id: 'other', start: end }
    return { same: window.__cuts.canJoin(c, other), curves: window.__cuts.canJoin({ ...c, effects: [{ id: 'q', type: 'curves', enabled: true, data: { a: 1 } }] }, { ...other, effects: [{ id: 'q', type: 'curves', enabled: true, data: { a: 2 } }] }) }
  }, { id, e })
  ok(joined.same && !joined.curves, 'части с разными точками кривых не склеиваются')
}

section('Карточки в инспекторе')
{
  await reset([640, 360])
  await rect('Фон', [200, 120, 80])
  const id = await rect('Цвет', [80, 160, 220], { rect: [160, 90, 320, 180] })
  await select(id)
  await wait(200)
  await page.locator('[data-side-tab="effects"]').click(); await page.locator('[data-fx-list-toggle][aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()))
  await wait()
  const menu = page.locator('[data-fx-browser]')
  const text = await menu.textContent()
  ok(text.includes('Цветокоррекция') && text.includes('Lut') && text.includes('Кривые') && text.includes('Цвет по диапазонам'), `в меню: ${text}`)
  await shot('v2-05-menu')
  await menu.getByRole('button', { name: 'Цветокоррекция' }).click()
  await wait(150)
  const fx = (await clipOf(id)).effects[0].id
  const card = page.locator(`[data-effect="${fx}"]`)
  const titles = await card.locator('[data-subgroup]').evaluateAll((els) => els.map((e) => e.getAttribute('data-subgroup')))
  ok(JSON.stringify(titles) === JSON.stringify(['Тон', 'Цвет', 'Тонирование', 'LUT', 'Переход']), `группы: ${titles}`)
  ok((await card.locator(`[data-prop="${fxp('colorCorrect', fx, 'tintShadows')}"]`).count()) === 0, 'тонирование свёрнуто')
  ok((await card.locator(`[data-prop="${fxp('colorCorrect', fx, 'exposure')}"]`).count()) === 1, 'тон открыт')
  await card.scrollIntoViewIfNeeded()
  await shot('v2-05-correct-card')

  // Значения
  await setFx(id, 'colorCorrect', fx, { exposure: 0.5, contrast: 0.25 })
  await wait(100)
  const txt = await card.locator(`[data-prop="${fxp('colorCorrect', fx, 'exposure')}"] [data-numfield]`).textContent()
  ok(txt === '0,5', `экспозиция в стопах: ${txt}`)
  const pct = await card.locator(`[data-prop="${fxp('colorCorrect', fx, 'contrast')}"] [data-numfield]`).textContent()
  ok(pct === '25%', `контраст в процентах: ${pct}`)
  await card.locator(`[data-prop="${fxp('colorCorrect', fx, 'contrast')}"] > span[title="Двойной клик — сбросить"]`).dblclick()
  await wait(100)
  ok((await clipOf(id)).props[fxp('colorCorrect', fx, 'contrast')].v === 0, 'двойной клик по названию сбрасывает')

  // Группа с изменёнными значениями открыта сама
  await setFx(id, 'colorCorrect', fx, { tintMids: 0.4 })
  await select(null)
  await wait(80)
  await select(id)
  await wait(200)
  ok((await card.locator(`[data-prop="${fxp('colorCorrect', fx, 'tintMids')}"]`).count()) === 1, 'тонирование с изменёнными значениями не свёрнуто')
  await card.scrollIntoViewIfNeeded()
  await shot('v2-05-correct-tint')

  // Таймлайн не раздувается: только анимированные строки
  await ev((id) => {
    const S = window.__editor.getState()
    const c = S.clips.find((x) => x.id === id)
    S.setRowView(c.track, 'all')
  }, id).catch(() => {})
  const rows = await ev((id) => {
    const c = window.__editor.getState().clips.find((x) => x.id === id)
    return Object.keys(c.props).filter((p) => p.startsWith('fx:')).length
  }, id)
  // 19 своих и 6 общего «Перехода»
  ok(rows === 19 + 6, `у эффекта 19 + 6 параметров: ${rows}`)

  // Лук: просмотр при наведении
  await ev(({ id, fx }) => window.__effects.removeEffect(id, fx), { id, fx })
  const lf = await addFx(id, 'lut')
  await wait(150)
  const canvasBox = await page.locator('canvas').first().boundingBox()
  const stage = async () => (await page.screenshot({ clip: canvasBox })).toString('base64')
  const lookPath = fxp('lut', lf, 'look')
  const s0 = await stage()
  const open = page.locator(`[data-effect="${lf}"] [data-look-open]`)
  await open.scrollIntoViewIfNeeded()
  await open.click()
  await wait(120)
  const list = page.locator('div.fixed.z-\\[60\\]')
  ok((await list.locator('button').count()) === 31, 'в списке 31 LUT')
  await shot('v2-05-look-menu')
  const canUndo0 = await ev(() => window.__history?.undoDepth?.() ?? null)
  await list.getByRole('button', { name: 'Контрастный ч/б' }).hover()
  await wait(250)
  const prev = await ev(() => window.__editor.getState().fxPreview)
  ok(prev && prev.values[lookPath] === 4 && Object.keys(prev.values).length === 1, `наведение включает просмотр: ${JSON.stringify(prev)}`)
  ok((await clipOf(id)).props[lookPath].v === 0, 'проект при этом не меняется')
  const s1 = await stage()
  ok(s1 !== s0, 'холст показывает лук под указателем')
  await shot('v2-05-look-hover')
  const exported = await pixel(0, 320, 180)
  ok(Math.max(...exported.slice(0, 3)) - Math.min(...exported.slice(0, 3)) > 5, `отладочный рендер и экспорт просмотра не видят: ${exported}`)
  await page.keyboard.press('Escape')
  await wait(200)
  ok((await ev(() => window.__editor.getState().fxPreview)) === null, 'Esc закрывает список и снимает просмотр')
  ok((await stage()) === s0, 'холст вернулся')
  ok((await clipOf(id)).props[lookPath].v === 0, 'значение прежнее')
  void canUndo0

  await open.click()
  await wait(120)
  await list.getByRole('button', { name: 'Холодный нуар' }).click()
  await wait(350)
  ok((await clipOf(id)).props[lookPath].v === 2 && (await ev(() => window.__editor.getState().fxPreview)) === null, 'клик выбирает лук')
  ok((await open.textContent()).includes('Холодный нуар'), 'в кнопке новое название')
  await page.keyboard.press('Meta+z')
  await wait(150)
  ok((await clipOf(id)).props[lookPath].v === 0, '⌘Z возвращает прежний лук')
  await wait(100)
  await shot('v2-05-look-card')
}

section('Экспорт и перезагрузка')
{
  await reset([640, 360])
  const img = await imageLayer(rainbowId)
  await setProp(img, 'scale', [1.7, 5, 1])
  const cc = await addFx(img, 'colorCorrect')
  await setFx(img, 'colorCorrect', cc, { contrast: 0.3, temperature: 0.4, tintHighs: 0.3 })
  await setProp(img, fxp('colorCorrect', cc, 'exposure'), 0, [[0, -0.5], [40, 0.8]])
  const hs = await addFx(img, 'hsl')
  await setFx(img, 'hsl', hs, { h3: 0.6, s5: -0.5 })
  const adj = await adjust('Лук')
  const lk = await addFx(adj, 'lut')
  await setFx(adj, 'lut', lk, { look: 3 })
  await setProp(adj, fxp('lut', lk, 'amount'), 0, [[0, 1], [50, 0.2]])
  const cv = await addFx(adj, 'curves')
  await setData(adj, cv, { rgb: [[0, 0.05], [0.4, 0.3], [1, 0.95]], b: [[0, 0.1], [1, 1]] })
  await select(null)
  await wait(200)
  const frames = [0, 13, 33, 59]
  const r = await ev(async (frames) => {
    const proto = Object.getPrototypeOf(window.__comp)
    const orig = proto.render
    const fps = window.__editor.getState().project.fps
    const got = new Map()
    proto.render = function (sc) {
      const res = orig.call(this, sc)
      const f = Math.round(sc.time * fps - 0.5)
      if (this !== window.__comp && frames.includes(f)) {
        const gl = this.gl
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        const d = new Uint8Array(sc.W * sc.H * 4)
        gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, d)
        this.three.resetState()
        got.set(f, d)
      }
      return res
    }
    const s = window.__editor.getState()
    try {
      await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', onProgress: () => {} }).promise
    } finally {
      proto.render = orig
    }
    const out = []
    for (const f of frames) {
      const a = got.get(f)
      if (!a) {
        out.push({ f, missing: true })
        continue
      }
      const b = (await window.__frame.framePixels(f)).data
      let cnt = 0
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) cnt++
      out.push({ f, cnt })
    }
    return out
  }, frames)
  ok(r.every((x) => !x.missing), `кадры экспорта перехвачены: ${r.filter((x) => !x.missing).length} из ${frames.length}`)
  ok(r.every((x) => x.cnt === 0), `экспорт совпал с паузой до байта: ${JSON.stringify(r.filter((x) => x.cnt))}`)

  await snap('before-reload', 33)
  const a33 = await ev(() => Array.from(window.__snaps['before-reload']))
  const before = await ev(() => window.__editor.getState().clips.map((c) => [c.id, c.props, c.effects]))
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__keys && !!window.__frame && !!window.__persist && !!document.querySelector('header'), undefined, { timeout: 30000 })
  await wait(500)
  const after = await ev(() => window.__editor.getState().clips.map((c) => [c.id, c.props, c.effects]))
  ok(JSON.stringify(before) === JSON.stringify(after), 'после перезагрузки параметры и точки кривых те же')
  const b33 = await ev(async () => Array.from((await window.__frame.framePixels(33)).data))
  let cnt = 0
  for (let i = 0; i < a33.length; i++) if (a33[i] !== b33[i]) cnt++
  ok(cnt === 0, `и кадр тот же до байта: ${cnt}`)
  await select(img)
  await wait(250)
  await shot('v2-05-scene')
}

ok(errors.length === 0, `ошибок в консоли нет: ${errors.length}`)
void OUT
await app.close()
finish()
