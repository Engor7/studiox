// Этап 06d: геометрия следа, линейный свет, отсутствие полос, края, холст, монтаж и настоящий экспорт.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { exportFrame, exportTo, finish, hookPng, importFile, ok, open, OUT, psnrOf, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const fp = (fx, key) => `fx:radialBlur:${fx}.${key}`
const reset = (size = [640, 360]) => ev((size) => {
  window.__playback.pause()
  window.__editor.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, fxEdit: null, maskSel: null, range: null, graphOpen: false, graphFocus: null, stageView: { scale: null, ox: 0, oy: 0 } })
  window.__editor.getState().setProject({ width: size[0], height: size[1], fps: 30, quality: 1, background: '#000000', motionBlur: false })
  window.__playback.seek(0)
}, size)
const shape = (values = {}, extra = {}) => ev(({ values, extra }) => {
  const S = window.__editor, P = S.getState().project
  const c = window.__project.newShapeClip(P, 0, { duration: 1, ...extra }, { radius: 0, size: [480, 280, 0], fill: [1, 1, 1, 1], strokeWidth: 0, ...values })
  S.getState().setSelection([]); S.getState().addClip(c); S.getState().setSelection([c.id])
  return c.id
}, { values, extra })
const image = async (file) => {
  const count = await ev(() => window.__editor.getState().clips.length)
  await importFile(page, file, count + 1)
  return ev(() => {
    const S = window.__editor, c = S.getState().clips.at(-1), P = S.getState().project
    window.__keys.writeProp(c.id, 'scale', [1, 1, 1])
    window.__keys.writeProp(c.id, 'position', [P.width / 2, P.height / 2, 0])
    S.getState().updateClip(c.id, { duration: 1 })
    S.getState().setSelection([])
    return c.id
  })
}
const add = (id, type = 'radialBlur') => ev(({ id, type }) => window.__effects.addEffect(id, type), { id, type })
const props = (id, fx, values, type = 'radialBlur') => ev(({ id, fx, values, type }) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), props = { ...c.props }
  for (const k in values) props[`fx:${type}:${fx}.${k}`] = { v: values[k], keys: [] }
  S.getState().updateClip(id, { props })
}, { id, fx, values, type })
const clip = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const snap = (name, n = 0) => ev(async ({ name, n }) => {
  const r = await window.__frame.framePixels(n)
  window.__snaps ??= {}; window.__snaps[name] = r
}, { name, n })
const diff = (a, b) => ev(({ a, b }) => {
  const A = window.__snaps[a].data, B = window.__snaps[b].data
  let max = 0, count = 0
  for (let i = 0; i < A.length; i++) { const d = Math.abs(A[i] - B[i]); max = Math.max(max, d); if (d) count++ }
  return { max, count }
}, { a, b })
const pngFrame = async (name, n = 0) => fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(await ev((n) => window.__frame.framePng(n), n), 'base64'))
const pixel = (name, x, y) => ev(({ name, x, y }) => {
  const { data, W, H } = window.__snaps[name], i = ((H - 1 - y) * W + x) * 4
  return Array.from(data.slice(i, i + 4))
}, { name, x, y })
const hash = (n = 0) => ev(async (n) => {
  const { data } = await window.__frame.framePixels(n)
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).join(',')
}, n)
const toLinear = (x) => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
const toSrgb = (x) => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055) * 255

function png(file, w, h, fn) {
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0
    for (let x = 0; x < w; x++) raw.set(fn(x, y), y * (w * 4 + 1) + 1 + x * 4)
  }
  const crc = (buf) => {
    let c = ~0
    for (const b of buf) {
      c ^= b
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
    }
    return ~c >>> 0
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type), data])
    const c = Buffer.alloc(4)
    c.writeUInt32BE(crc(td))
    return Buffer.concat([len, td, c])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr.set([8, 6, 0, 0, 0], 8)
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]))
  return file
}
const dot = png(path.join(OUT, 'v2-06d-dot.png'), 640, 360, (x, y) => [x === 440 && y === 180 ? 255 : 0, x === 440 && y === 180 ? 255 : 0, x === 440 && y === 180 ? 255 : 0, 255])
const grayDot = png(path.join(OUT, 'v2-06d-gray-dot.png'), 640, 360, (x, y) => Array.from({ length: 4 }, (_, c) => c === 3 ? 255 : x === 440 && y === 180 ? 255 : 64))
const ramp = png(path.join(OUT, 'v2-06d-ramp.png'), 640, 360, (x) => [Math.round(x * 255 / 639), Math.round(x * 255 / 639), Math.round(x * 255 / 639), 255])
const photo = path.resolve('e2e/fixtures/photo.jpg')
const hdDot = png(path.join(OUT, 'v2-06d-hd-dot.png'), 1920, 1080, (x, y) => { const v = x === 1320 && y === 540 ? 255 : 0; return [v, v, v, 255] })
const centered = { cx: 320.5 / 640, cy: 180.5 / 360, repeat: 1 }

section('Нейтральность и безопасный линейный свет на Metal')
await reset()
let id = await image(ramp), fx = await add(id)
await props(id, fx, { zoom: 0, spin: 0 })
await snap('zero')
await ev((id) => window.__editor.getState().updateClip(id, { fxOn: false }), id)
await snap('off')
ok((await diff('zero', 'off')).count === 0, 'нули: кадр до байта прежний')
await ev((id) => window.__editor.getState().updateClip(id, { fxOn: true }), id)
await props(id, fx, { zoom: 0.0001, spin: 0.0001 })
await snap('epsilon')
ok((await diff('zero', 'epsilon')).max <= 1, `0,0001: погрешность не больше уровня: ${JSON.stringify(await diff('zero', 'epsilon'))}`)
let centerError = 0
for (const color of [[0.5, 0.5, 0.5, 1], [1, 0, 0, 1], [0, 1, 0, 1], [0, 0, 1, 1]]) {
  await reset(); id = await shape({ size: [640, 360, 0], fill: color }); fx = await add(id)
  await props(id, fx, { zoom: 0, spin: 0 }); await snap('plain')
  for (const c of [0.5, 320.5 / 640]) {
    await props(id, fx, { zoom: 1, spin: 180, cx: c, cy: c === 0.5 ? 0.5 : 180.5 / 360, repeat: 1 })
    await snap('center')
    const p = await pixel('plain', 320, 180), q = await pixel('center', 320, 180)
    centerError = Math.max(centerError, ...p.map((v, i) => Math.abs(v - q[i])))
  }
}
ok(centerError <= 1, `центр на текселе и между ними, серый и чистые цвета без NaN: ошибка ${centerError}`)

section('Точка: длина, направление и гладкость лучей')
await reset(); id = await image(dot); fx = await add(id)
for (const dir of [0, 1, 2]) {
  await props(id, fx, { ...centered, zoom: 1, spin: 0, dir })
  await snap('ray')
  const r = await ev(() => {
    const { data, W, H } = window.__snaps.ray
    const row = Array.from({ length: W }, (_, x) => data[((H - 1 - 180) * W + x) * 4])
    const on = row.map((v, x) => v > 3 ? x : -1).filter((x) => x >= 0)
    return { min: Math.min(...on), max: Math.max(...on), row }
  })
  const lo = dir === 1 ? 440 : dir === 2 ? 320 : 380, hi = lo + 120
  ok(Math.abs(r.min - lo) <= 2 && Math.abs(r.max - hi) <= 2, `направление ${dir}: след ${r.min}…${r.max}, ожидается ${lo}…${hi} (±2 px, покрытие точки)`)
  const inside = r.row.slice(lo + 8, hi - 8)
  const jump = Math.max(...inside.slice(1).map((x, i) => Math.abs(x - inside[i])))
  // Восемь уровней — максимум производной sRGB при изменении линейного покрытия на 1/512 около чёрного.
  ok(Math.min(...inside) > 3 && jump <= 8, `100% без полос, направление ${dir}: минимум ${Math.min(...inside)}, соседний перепад ${jump} ≤8`)
}

section('Дуга и спираль на неквадратном кадре')
await props(id, fx, { zoom: 0, spin: 120, dir: 0 })
await snap('arc')
const arc = await ev(() => {
  const { data, W, H } = window.__snaps.arc, angles = [], radii = []
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = data[((H - 1 - y) * W + x) * 4], r = Math.hypot(x - 320, y - 180)
    if (v > 3) { radii.push(r); if (Math.abs(r - 120) < 0.5) angles.push(Math.atan2(y - 180, x - 320)) }
  }
  return { lo: Math.min(...angles), hi: Math.max(...angles), radius: radii.reduce((a, b) => a + b, 0) / radii.length }
})
ok(Math.abs(arc.radius - 120) < 2 && Math.abs((arc.hi - arc.lo) * 120 - 120 * Math.PI * 2 / 3) <= 2, `дуга: радиус ${arc.radius.toFixed(2)}, длина ${((arc.hi - arc.lo) * 120).toFixed(2)}, формула ${(120 * Math.PI * 2 / 3).toFixed(2)} ±2 px`)
await props(id, fx, { zoom: 0, spin: 180, dir: 0 }); await snap('arcmax')
const smoothArc = await ev(() => {
  const { data, W, H } = window.__snaps.arcmax
  const at = (x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy
    const p = (a, b) => data[((H - 1 - b) * W + a) * 4]
    return (p(ix, iy) * (1 - fx) + p(ix + 1, iy) * fx) * (1 - fy) + (p(ix, iy + 1) * (1 - fx) + p(ix + 1, iy + 1) * fx) * fy
  }
  const line = Array.from({ length: 337 }, (_, i) => {
    const a = -1.4 + i / 120
    return [-2, -1, 0, 1, 2].reduce((s, r) => s + at(320 + (120 + r) * Math.cos(a), 180 + (120 + r) * Math.sin(a)), 0) / 5
  })
  return { min: Math.min(...line), jump: Math.max(...line.slice(1).map((v, i) => Math.abs(v - line[i]))) }
})
ok(smoothArc.min > 1 && smoothArc.jump < 8, `вращение 180° без дыр и полос: минимум ${smoothArc.min.toFixed(2)}, перепад ${smoothArc.jump.toFixed(2)} <8`)
await props(id, fx, { zoom: 1, spin: 120, dir: 1 }); await snap('spiral')
const spiral = await ev(() => {
  const { data, W, H } = window.__snaps.spiral
  let mass = 0, err = 0
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = data[((H - 1 - y) * W + x) * 4], a = Math.atan2(y - 180, x - 320)
    if (v <= 3 || a < 0.1 || a > 1.8) continue
    const expected = 120 * 2 ** (a / (Math.PI * 2 / 3))
    mass += v; err += v * Math.abs(Math.hypot(x - 320, y - 180) - expected)
  }
  return { mass, err: err / mass }
})
ok(spiral.mass > 0 && spiral.err < 2, `спираль: среднее отклонение от кривой ${spiral.err.toFixed(3)} px <2`)

section('Линейный свет, затухание, чистая зона, свечение и цвет')
await reset(); id = await image(grayDot); fx = await add(id)
await props(id, fx, { ...centered, zoom: 1, dir: 1 }); await snap('linear')
const actual = (await pixel('linear', 500, 180))[0]
// Однопиксельная точка на расстоянии 120: доля белого = 1/(120·ln2), плотность логарифмического пути.
const fraction = 1 / (120 * Math.log(2))
const expected = toSrgb(toLinear(64 / 255) * (1 - fraction) + fraction)
const srgbAverage = 64 + (255 - 64) * fraction
ok(Math.abs(actual - expected) <= 1 && actual > srgbAverage + 3, `линейный свет: ${actual}, формула ${expected.toFixed(2)} ±1; sRGB дал бы ${srgbAverage.toFixed(2)}`)
await props(id, fx, { decay: 1 }); await snap('decay')
const tail = []
for (const x of [455, 470, 485, 500, 515, 530, 545]) tail.push((await pixel('decay', x, 180))[0])
ok(tail.every((v, i) => i === 0 || v <= tail[i - 1] + 1) && tail[0] > tail.at(-1) + 4, `затухание монотонно, округление ±1: ${tail}`)
await reset(); id = await image(ramp); fx = await add(id)
await props(id, fx, { zoom: 0 }); await snap('sharp')
await props(id, fx, { zoom: 1, clear: 0.35 }); await snap('clear')
const clear = await ev(() => {
  const A = window.__snaps.sharp, B = window.__snaps.clear
  let inside = 0, outside = 0, jump = 0
  for (let y = 0; y < A.H; y++) for (let x = 0; x < A.W; x++) {
    const r = Math.hypot(x + 0.5 - 320, y + 0.5 - 180), i = ((A.H - 1 - y) * A.W + x) * 4
    if (r < Math.hypot(640, 360) / 2 * 0.35 && A.data[i] !== B.data[i]) inside++
    if (r > 200 && A.data[i] !== B.data[i]) outside++
    if (x > 0 && y === 180) jump = Math.max(jump, Math.abs(B.data[i] - B.data[i - 4]))
  }
  return { inside, outside, jump }
})
ok(clear.inside === 0 && clear.outside > 100 && clear.jump <= 2, `чистый центр до байта, плавный переход: ${JSON.stringify(clear)}`)
await props(id, fx, { clear: 0, glow: 0 }); await snap('base')
await props(id, fx, { glow: 1, thresh: 0.3 }); await snap('glow')
const glow = await ev(() => {
  const A = window.__snaps.base.data, B = window.__snaps.glow.data
  let min = 0, max = 0, alpha = 255
  for (let i = 0; i < A.length; i += 4) { for (let c = 0; c < 3; c++) { min = Math.min(min, B[i + c] - A[i + c]); max = Math.max(max, B[i + c] - A[i + c]) } alpha = Math.min(alpha, B[i + 3]) }
  return { min, max, alpha }
})
ok(glow.min >= 0 && glow.max > 10 && glow.alpha === 255, `свечение только добавляет, альфа 255: ${JSON.stringify(glow)}`)
await props(id, fx, { glow: 0, chroma: 1 }); await snap('chroma')
const edgeColor = await pixel('chroma', 580, 180), midColor = await pixel('chroma', 320, 180)
ok(Math.abs(edgeColor[0] - edgeColor[2]) > 4 && Math.abs(midColor[0] - midColor[2]) <= 1, `цветные края ${edgeColor}, нейтральный центр ${midColor}`)

section('Прозрачность, запас, повторение краёв, корректирующий и обрезка')
await reset(); id = await shape({ size: [100, 60, 0], position: [320, 180, 0] }); fx = await add(id)
await props(id, fx, { zoom: 1, dir: 1, cx: 0, cy: 0.5, repeat: 0 }); await snap('pad')
const outside = (await pixel('pad', 435, 180))[0], past = (await pixel('pad', 475, 180))[0]
ok(outside > 10 && past <= 1, `прозрачный след за слоем: x435=${outside}, за концом x475=${past}`)
await ev((id) => window.__keys.writeProp(id, 'fill', [1, 0, 0, 0.5]), id)
await snap('alpha-black')
await ev(() => window.__editor.getState().setProject({ background: '#ffffff' })); await snap('alpha-white')
const transparentBlack = await pixel('alpha-black', 435, 180), transparentWhite = await pixel('alpha-white', 435, 180)
ok(Math.abs(transparentBlack[0] + transparentWhite[1] - 255) <= 1 && transparentBlack[1] === 0 && transparentWhite[0] >= 254, `прозрачный красный без чёрной каймы: ${transparentBlack} / ${transparentWhite}`)
await reset(); id = await shape({ size: [640, 360, 0] }); fx = await add(id)
await props(id, fx, { zoom: 1, spin: 180, repeat: 1 }); await snap('repeat')
const corners = await Promise.all([[0, 0], [639, 0], [0, 359], [639, 359]].map(([x, y]) => pixel('repeat', x, y)))
ok(corners.every((p) => p[0] >= 254 && p[3] === 255), `повторение: края не темнеют ${JSON.stringify(corners)}`)
await reset(); id = await image(ramp)
const adjust = await ev(() => { const S = window.__editor, c = window.__project.newAdjustClip(S.getState().project, 0, { duration: 1 }); S.getState().setSelection([]); S.getState().addClip(c); return c.id })
fx = await add(adjust); await props(adjust, fx, { zoom: 0.4, spin: 30, repeat: 1 }); await snap('adjust')
const pAdjust = await pixel('adjust', 500, 180)
await ev((id) => window.__editor.getState().updateClip(id, { fxOn: false }), adjust)
const imageFx = await add(id); await props(id, imageFx, { zoom: 0.4, spin: 30, repeat: 1 }); await snap('image')
// Корректирующий и слой имеют независимые RGBA16F-округления, итоговый sRGB ±1 уровень.
ok(Math.abs(pAdjust[0] - (await pixel('image', 500, 180))[0]) <= 1, 'корректирующий: та же формула, что у картинки, ±1 уровень')
await props(id, imageFx, { zoom: 0, spin: 0 })
await ev((id) => { window.__keys.writeProp(id, 'cropLeft', 0.25); window.__keys.writeProp(id, 'cropRight', 0.25) }, id)
await snap('cropped')
await props(id, imageFx, { zoom: 0.4, spin: 30, repeat: 1 }); await snap('cropblur')
ok((await pixel('cropblur', 120, 180))[0] === 0 && (await pixel('cropblur', 520, 180))[0] === 0 && (await pixel('cropblur', 320, 180))[0] > 100, 'повторение держит обрезанную альфу и её центр')

section('Холст: настоящая мышь, 3D, радиус, подсказка, ⇧, ключи, отмена')
await reset(); id = await shape(); fx = await add(id)
await props(id, fx, { clear: 0.2 })
await ev(({ id, fx }) => window.__effects.setFxEdit(id, fx), { id, fx })
await page.waitForTimeout(200)
const stageAt = (x, y) => ev(({ x, y }) => { const b = document.querySelector('[data-stage-input]').getBoundingClientRect(); return [b.x + x * b.width / 640, b.y + y * b.width / 640] }, { x, y })
const dragTo = async (selector, target, mods = [], screenshot) => {
  const b = await page.locator(selector).boundingBox(), from = [b.x + b.width / 2, b.y + b.height / 2]
  for (const m of mods) await page.keyboard.down(m)
  await page.mouse.move(...from); await page.mouse.down()
  for (let i = 1; i <= 8; i++) await page.mouse.move(from[0] + (target[0] - from[0]) * i / 8, from[1] + (target[1] - from[1]) * i / 8)
  if (screenshot) { ok(await page.locator('[data-fx-direction]').count() === 8, 'при перетаскивании восемь штрихов направления'); await shot(screenshot) }
  await page.mouse.up()
  for (const m of mods) await page.keyboard.up(m)
  await page.waitForTimeout(100)
}
await ev(() => window.__history.checkpoint())
const before = (await clip(id)).props
await dragTo('[data-fx-handle="center"]', await stageAt(344, 194), [], 'v2-06d-drag')
let c = await clip(id)
ok(Math.abs(c.props[fp(fx, 'cx')].v - 0.55) < 0.002 && Math.abs(c.props[fp(fx, 'cy')].v - 0.55) < 0.002, 'центр мышью +24/480, +14/280')
await ev(() => { window.__history.checkpoint(); window.__history.undo() })
ok(JSON.stringify((await clip(id)).props) === JSON.stringify(before), 'жест центра отменяется одним шагом')
await page.waitForTimeout(120)
await dragTo('[data-fx-handle="radius"]', await stageAt(320 + Math.hypot(480, 280) / 2 * 0.4, 180))
ok(Math.abs((await clip(id)).props[fp(fx, 'clear')].v - 0.4) < 0.004, 'радиус мышью = 40% половины диагонали')
await props(id, fx, { cx: 0.52, cy: 0.52 })
await dragTo('[data-fx-handle="center"]', await stageAt(321, 181), ['Shift'])
c = await clip(id)
ok(c.props[fp(fx, 'cx')].v === 0.5 && c.props[fp(fx, 'cy')].v === 0.5, '⇧ прилипает к 50%')
await ev((id) => window.__keys.writeProp(id, 'rotation', [18, 28, 12]), id)
await page.waitForTimeout(150)
const centerBox = await page.locator('[data-fx-handle="center"]').boundingBox()
await dragTo('[data-fx-handle="center"]', [centerBox.x + centerBox.width / 2 + 35, centerBox.y + centerBox.height / 2 + 18])
c = await clip(id)
// Проверяется обратная проекция: сдвиг центра DOM должен следовать указателю с точностью округления CSS-пикселя.
const movedBox = await page.locator('[data-fx-handle="center"]').boundingBox()
ok(Math.abs(movedBox.x - centerBox.x - 35) < 1 && Math.abs(movedBox.y - centerBox.y - 18) < 1, 'центр на 3D-слое под указателем, ±1 CSS px')
await shot('v2-06d-3d')
await ev(({ id, fx }) => { window.__keys.toggleAnim(id, `fx:radialBlur:${fx}.cx`); window.__playback.seek(0.5) }, { id, fx })
await page.waitForTimeout(150)
const keyBox = await page.locator('[data-fx-handle="center"]').boundingBox()
await dragTo('[data-fx-handle="center"]', [keyBox.x + keyBox.width / 2 + 20, keyBox.y + keyBox.height / 2])
ok((await clip(id)).props[fp(fx, 'cx')].keys.map((k) => k.f).join() === '0,15', 'ручка ставит ключ центра на кадре 15')
await page.keyboard.press('Escape')
ok(await page.locator('[data-fx-overlay]').count() === 0, 'Esc закрывает правку')

section('Монтаж, папка, автосохранение, OPFS и экспорт с ключами')
await reset(); id = await image(ramp); fx = await add(id)
await ev(({ id, fx }) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), props = { ...c.props }
  for (const [key, a, b] of [['cx', 0.3, 0.7], ['zoom', 0.1, 0.8]]) props[`fx:radialBlur:${fx}.${key}`] = { v: a, keys: [{ id: `${key}a`, f: 0, v: a, ease: { kind: 'linear' } }, { id: `${key}b`, f: 29, v: b, ease: { kind: 'linear' } }] }
  S.getState().updateClip(id, { props })
}, { id, fx })
const h8 = await hash(8), h20 = await hash(20)
ok(h8 !== h20, 'центр и лучи с ключами меняют кадр')
const copy = await ev((id) => window.__edit.duplicateClip(id, false), id)
await ev((id) => window.__editor.getState().updateClip(id, { hidden: true }), id)
const copyState = await clip(copy)
ok(copyState.effects[0].type === 'radialBlur' && copyState.props[fp(fx, 'zoom')].keys.length === 2 && await hash(8) === h8, 'копия: параметры, ключи и кадр до байта')
await ev(({ id, copy }) => { window.__editor.getState().updateClip(id, { hidden: false }); window.__editor.setState((s) => ({ clips: s.clips.filter((c) => c.id !== copy) })) }, { id, copy })
await ev((id) => { window.__editor.getState().setSelection([id]); window.__groups.groupSelection() }, id)
ok(await hash(8) === h8, 'слой в папке: кадр до байта')
await ev((id) => { window.__editor.getState().setSelection([id]); window.__playback.seek(0.5); window.__cuts.splitAtPlayhead() }, id)
ok(await hash(20) === h20, 'разрез с ключами: кадр до байта')
await ev(() => window.__persist.flush())
await page.reload(); await page.waitForFunction(() => !!window.__frame && !!window.__editor && window.__editor.getState().clips.length > 0)
ok(await hash(8) === h8 && await hash(20) === h20, 'перезагрузка: оба кадра до байта')
const saved = await ev(async () => {
  const root = await navigator.storage.getDirectory(), dir = await root.getDirectoryHandle('radial-stage', { create: true })
  await window.__folder.saveTo(dir)
  const { doc } = await window.__folder.readProject(dir)
  await window.__folder.openFrom(dir)
  return JSON.stringify(doc).includes('radialBlur')
})
ok(saved && await hash(8) === h8, 'папка проекта в настоящем OPFS сохраняет эффект и кадр')
await hookPng(page, 8, path.join(OUT, 'radial-preview.png'))
await ev(() => {
  const proto = Object.getPrototypeOf(window.__comp), original = proto.render
  window.__radialExport = []
  proto.render = function (sc) {
    const out = original.call(this, sc)
    if (this !== window.__comp) {
      const gl = this.gl, data = new Uint8Array(sc.W * sc.H * 4)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, data)
      this.three.resetState()
      window.__radialExport.push({ n: Math.floor(sc.time * 30), data })
    }
    return out
  }
  window.__radialRestore = () => { proto.render = original }
})
const exported = await exportTo(page, 'v2-06d-radial')
await ev(() => window.__radialRestore())
const exportEqual = await ev(async () => {
  const got = []
  for (const n of [0, 8, 20]) {
    const { data } = await window.__frame.framePixels(n), E = window.__radialExport.find((f) => f.n === n)?.data
    got.push(!!E && data.length === E.length && data.every((v, i) => v === E[i]))
  }
  return got
})
ok(exportEqual.every(Boolean), `экспорт до кодирования равен превью: ${exportEqual}`)
exportFrame(exported, 8, path.join(OUT, 'v2-06d-export.png'))
const psnr = psnrOf(path.join(OUT, 'radial-preview.png'), path.join(OUT, 'v2-06d-export.png'))
ok(psnr > 40, `H.264 против превью: ${psnr.toFixed(2)} дБ >40`)

section('Геометрия и гладкость Full HD / 4K')
await reset([1920, 1080]); id = await image(hdDot); fx = await add(id)
await props(id, fx, { zoom: 1, dir: 1, cx: 960.5 / 1920, cy: 540.5 / 1080 })
for (const quality of [1, 2]) {
  await ev((quality) => window.__editor.getState().setProject({ quality }), quality)
  await snap('hd')
  const r = await ev((q) => {
    const { data, W, H } = window.__snaps.hd
    const y = Math.floor(540.5 * q)
    const row = Array.from({ length: W }, (_, x) => data[((H - 1 - y) * W + x) * 4])
    const on = row.map((v, x) => v > 3 ? x / q : -1).filter((x) => x >= 0)
    const inside = row.slice(1340 * q, 1660 * q)
    return { W, lo: Math.min(...on), hi: Math.max(...on), min: Math.min(...inside), jump: Math.max(...inside.slice(1).map((v, i) => Math.abs(v - inside[i]))) }
  }, quality)
  // SOURCE увеличивает исходный PNG линейной выборкой в sRGB. На 4K центр точки лежит между
  // двумя строками, значения ряда: 0,1875 / 0,5625 / 0,5625 / 0,1875. После декодирования
  // площадь линейного сигнала = сумма / 2. Это свойство исходной интерполяции, а не провал следа.
  const signal = quality === 1 ? 1 : toLinear(0.75 * 0.25) + toLinear(0.75 * 0.75)
  const level = toSrgb(signal / (360 * Math.log(2)))
  ok(r.W === 1920 * quality && Math.abs(r.lo - 1320) <= 2 && Math.abs(r.hi - 1680) <= 2 && r.min >= Math.floor(level) - 1 && r.jump <= 8, `${quality === 1 ? 'Full HD' : '4K'}: след ${r.lo}…${r.hi} при 1320…1680 ±2 ед., минимум ${r.min} ≥${Math.floor(level) - 1} по площади сигнала, перепад ${r.jump} ≤8`)

}

await reset(); id = await image(ramp); fx = await add(id)
await props(id, fx, { zoom: 1, dir: 2 })
await snap('inward1')
await ev(() => window.__editor.getState().setProject({ quality: 2 })); await snap('inward2')
const inwardQuality = await ev(() => {
  const A = window.__snaps.inward1, B = window.__snaps.inward2
  let max = 0
  for (let x = 60; x < 600; x += 20) {
    const a = A.data[((A.H - 1 - 180) * A.W + x) * 4]
    let b = 0
    for (const dx of [0, 1]) for (const dy of [0, 1]) b += B.data[((B.H - 1 - (360 + dy)) * B.W + x * 2 + dx) * 4] / 4
    max = Math.max(max, Math.abs(a - b))
  }
  return max
})
// Середина четырёх текселей 4K совпадает с центром текселя Full HD; ±1 — округление в RGBA16F и 8 бит.
ok(inwardQuality <= 1, `предельное сжатие при качестве ×2 сохраняет путь и яркость: ${inwardQuality} ≤1 уровень`)

section('Фотография, сильный смаз и карточка')
await reset([1280, 720]); id = await image(photo); fx = await add(id)
await ev((id) => { const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), a = S.getState().assets[c.assetId]; const fit = Math.max(1280 / a.width, 720 / a.height) / Math.min(1280 / a.width, 720 / a.height); window.__keys.writeProp(id, 'scale', [fit, fit, 1]) }, id)
for (const [name, values] of [
  ['rays40', { zoom: 0.4, spin: 0 }], ['rays100', { zoom: 1, spin: 0 }],
  ['spin30', { zoom: 0, spin: 30 }], ['spin120', { zoom: 0, spin: 120 }],
  ['spiral', { zoom: 0.65, spin: 65 }], ['glow', { zoom: 0.65, spin: 65, glow: 0.8, thresh: 0.3 }],
  ['clear', { zoom: 0.65, spin: 65, clear: 0.3 }],
]) {
  await props(id, fx, { zoom: 0, spin: 0, clear: 0, glow: 0, chroma: 0, ...values })
  await pngFrame(`v2-06d-photo-${name}`)
}
await props(id, fx, { zoom: 1, spin: 30, clear: 0.25, glow: 0.4, chroma: 0.4 })
await ev(({ id, fx }) => { window.__editor.getState().setSelection([id]); window.__effects.setFxEdit(id, fx) }, { id, fx })
await shot('v2-06d-photo-ui')
await page.locator(`[data-effect="${fx}"]`).evaluate((el) => el.scrollIntoView({ block: 'start' }))
await shot('v2-06d-card')
await page.setViewportSize({ width: 1024, height: 850 }); await shot('v2-06d-ui-small')
await page.setViewportSize({ width: 1512, height: 1100 })
await ev((id) => { window.__editor.getState().setProject({ width: 1920, height: 1080, quality: 2 }); window.__keys.writeProp(id, 'position', [960, 540, 0]); const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), a = S.getState().assets[c.assetId], cover = Math.max(1920 / a.width, 1080 / a.height) / Math.min(1920 / a.width, 1080 / a.height); window.__keys.writeProp(id, 'scale', [cover, cover, 1]) }, id)
await pngFrame('v2-06d-photo-4k')
ok(await ev(async () => (await window.__frame.framePixels(0)).W) === 3840, 'эффект работает на цели 4K')
await ev(() => window.__editor.setState({ previewQuality: 0.25 }))
await shot('v2-06d-preview-quarter')
await ev(() => { window.__editor.setState({ previewQuality: 1 }); window.__editor.getState().setProject({ quality: 1 }) })

if (process.env.RADIAL_BEFORE_URL) {
  section('Гаусс до и после выделения общих краёв: старый коммит')
  const old = await open({ url: process.env.RADIAL_BEFORE_URL })
  try {
    const scene = async (p, repeat, amount) => p.evaluate(async ({ repeat, amount }) => {
      const S = window.__editor
      S.setState({ clips: [], subjects: [], selection: [] }); S.getState().setProject({ width: 640, height: 360, quality: 1, background: '#293849', motionBlur: false })
      const c = window.__project.newShapeClip(S.getState().project, 0, { duration: 1 }, { size: [330, 210, 0], radius: 18, fill: [0.9, 0.3, 0.2, 0.7], rotation: [12, 23, 17], strokeWidth: 0 })
      S.getState().addClip(c)
      const fx = window.__effects.addEffect(c.id, 'gaussBlur')
      const current = S.getState().clips.find((x) => x.id === c.id)
      S.getState().updateClip(c.id, { props: { ...current.props, [`fx:gaussBlur:${fx}.repeat`]: { v: repeat, keys: [] }, [`fx:gaussBlur:${fx}.amount`]: { v: amount, keys: [] } } })
      const { data } = await window.__frame.framePixels(0)
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).join(',')
    }, { repeat, amount })
    for (const [repeat, amount] of [[0, 0], [0, 22], [1, 22], [1, 130]]) ok(await scene(page, repeat, amount) === await scene(old.page, repeat, amount), `Гаусс repeat=${repeat}, σ=${amount}: до байта`)
    ok(old.errors.length === 0, 'в старой копии нет ошибок консоли')
  } finally { await old.close() }
}
ok(errors.length === 0, `нет ошибок консоли (${errors.length})`)
await app.close()
finish()
