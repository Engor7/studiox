// Этап E3: «Старая плёнка». Нейтральность каждой настройки, монотонность, дрожание кадра в размахе и без оголённых краёв,
// шаг плёнки по частоте с ключами, царапины и пыль, виды по формулам на сером, без цветных выбросов, детерминизм, экспорт, глазами.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { exportFrame, exportTo, finish, FIX, hookPng, importFile, ok, open, OUT, psnrOf, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 90) => page.waitForTimeout(ms)
const fxp = (id, key) => `fx:film:${id}.${key}`

const reset = (size = [640, 360], p = {}) =>
  ev(({ size, p }) => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], rowView: {}, sectionOpen: {}, selection: [], keySelection: new Set(), graphOpen: false, graphFocus: null, range: null })
    S.getState().setProject({ width: size[0], height: size[1], fps: 30, quality: 1, background: '#000000', motionBlur: true, shutterAngle: 360, trailFrames: 4, trailGain: 1, ...p })
    window.__playback.seek(0)
  }, { size, p })

/** Прямоугольник: цвет в уровнях, четвёртое — непрозрачность заливки. rect — x, y, ширина, высота; по умолчанию весь кадр. */
const rect = (color, o = {}) =>
  ev(({ color, o }) => {
    const S = window.__editor
    const P = S.getState().project
    const [x, y, w, h] = o.rect ?? [0, 0, P.width, P.height]
    const k = o.scale ?? 1
    const fill = [color[0] / 255, color[1] / 255, color[2] / 255, color[3] ?? 1]
    const c = window.__project.newShapeClip(P, 0, { duration: o.duration ?? 4 }, { radius: 0, fill, size: [w, h, 0], position: [x + (w * k) / 2, y + (h * k) / 2, 0], scale: [k, k, 1], strokeWidth: 0 })
    S.getState().setSelection([])
    S.getState().addClip(c)
    S.getState().setSelection([])
    return c.id
  }, { color, o })
/** Квадрат или прямоугольник w×h по центру кадра. */
const centered = (w, h, color = [255, 255, 255], o = {}) =>
  ev(({ w, h }) => [window.__editor.getState().project.width / 2 - w / 2, window.__editor.getState().project.height / 2 - h / 2], { w, h }).then(([x, y]) => rect(color, { ...o, rect: [x, y, w, h] }))

const addFx = (id, type = 'film') => ev(({ id, type }) => window.__effects.addEffect(id, type), { id, type })
const setProp = (id, p, v, keys = []) =>
  ev(({ id, p, v, keys }) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    S.getState().updateClip(id, { props: { ...c.props, [p]: { v, keys: keys.map(([f, val], i) => ({ id: `t${i}${p}`, f, v: val, ease: { kind: 'linear' } })) } } })
  }, { id, p, v, keys })
const setFx = async (id, fx, values, type = 'film') => {
  for (const k in values) await setProp(id, `fx:${type}:${fx}.${k}`, values[k])
}

const snap = (name, n = 0) =>
  ev(async ({ name, n }) => {
    const { data, W, H } = await window.__frame.framePixels(n)
    window.__snaps ??= {}
    window.__snaps[name] = { data, W, H }
  }, { name, n })
const diff = (a, b) =>
  ev(({ a, b }) => {
    const A = window.__snaps[a].data
    const B = window.__snaps[b].data
    let max = 0
    let cnt = 0
    for (let i = 0; i < A.length; i++) {
      const d = Math.abs(A[i] - B[i])
      if (d) cnt++
      if (d > max) max = d
    }
    return { max, cnt }
  }, { a, b })
const px = (name, x, y) => ev(({ name, x, y }) => {
  const { data, W, H } = window.__snaps[name]
  const i = ((H - 1 - y) * W + x) * 4
  return [data[i], data[i + 1], data[i + 2]]
}, { name, x, y })

/** Сколько раз цепочка эффектов считалась заново при рендере кадров подряд. */
const runsOver = (frames) =>
  ev(async (frames) => {
    const proto = Object.getPrototypeOf(window.__comp)
    const orig = proto.render
    let last = null
    proto.render = function (sc) {
      const r = orig.call(this, sc)
      if (this !== window.__comp) last = this.stats.fxRuns
      return r
    }
    const out = []
    try {
      for (const n of frames) {
        await window.__frame.framePixels(n)
        out.push(last)
      }
    } finally {
      proto.render = orig
    }
    return out.map((x) => x - out[0])
  }, frames)

/** PNG из функции цвета: проверочные картинки без внешних файлов. */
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
const imageLayer = async (file) => {
  const before = await ev(() => window.__editor.getState().clips.length)
  await importFile(page, file, before + 1)
  const id = await ev(() => window.__editor.getState().clips.at(-1).id)
  await ev((id) => {
    const S = window.__editor
    const P = S.getState().project
    window.__keys.writeProp(id, 'scale', [1, 1, 1])
    window.__keys.writeProp(id, 'position', [P.width / 2, P.height / 2, 0])
    S.getState().setSelection([])
  }, id)
  return id
}


const ZERO = { weave: 0, lightFlicker: 0, grain: 0, scratches: 0, dust: 0, fade: 0, warmth: 0, soft: 0, halation: 0, edges: 0, look: 0 }
const stat = (name, box = null) => ev(({ name, box }) => {
  const { data, W, H } = window.__snaps[name]
  const [x0, y0, x1, y1] = box ?? [4, 4, W - 4, H - 4]
  const m = [0, 0, 0], q = [0, 0, 0]
  let n = 0
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = ((H - 1 - y) * W + x) * 4
    for (let ch = 0; ch < 3; ch++) { m[ch] += data[i + ch]; q[ch] += data[i + ch] ** 2 }
    n++
  }
  const mean = m.map((s) => s / n)
  return { mean, sd: q.map((s, ch) => Math.sqrt(Math.max(0, s / n - mean[ch] ** 2))) }
}, { name, box })
/** Доля пикселей светлее и темнее серого g больше чем на d уровней. */
const marks = (name, g = 128, d = 12) => ev(({ name, g, d }) => {
  const { data, W, H } = window.__snaps[name]
  let light = 0, dark = 0, n = 0
  for (let y = 4; y < H - 4; y++) for (let x = 4; x < W - 4; x++) {
    const v = data[((H - 1 - y) * W + x) * 4]
    if (v > g + d) light++
    if (v < g - d) dark++
    n++
  }
  return { light: light / n, dark: dark / n }
}, { name, g, d })
/** Случайный узор: по нему видно сдвиг кадра. */
let lcg = 12345
const rnd = () => ((lcg = (Math.imul(lcg, 1103515245) + 12345) >>> 0) / 2 ** 32)
const pattern = png(path.join(OUT, 'v2-e3-pattern.png'), 640, 360, () => { const v = 60 + Math.floor(rnd() * 190); return [v, Math.floor(v * 0.8), 255 - v, 255] })
const shiftOf = (a, b, r = 8, box) => ev(({ a, b, r, box }) => {
  const A = window.__snaps[a], B = window.__snaps[b]
  const W = A.W, H = A.H
  const at = (d, x, y) => d[((H - 1 - y) * W + x) * 4]
  let best = { err: Infinity, dx: 0, dy: 0 }
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    let s = 0
    for (let y = box[1]; y < box[1] + box[3]; y++) for (let x = box[0]; x < box[0] + box[2]; x++) s += Math.abs(at(B.data, x, y) - at(A.data, x - dx, y - dy))
    if (s < best.err) best = { err: s, dx, dy }
  }
  return { dx: best.dx, dy: best.dy, err: best.err / (box[2] * box[3]) }
}, { a, b, r, box })

// ---------------------------------------------------------------------------------------------
section('Нейтрально: сила, каждая настройка при 0 и 0,0001')
{
  await reset()
  const id = await imageLayer(pattern)
  // Картинка через цепочку эффектов идёт в половинных числах: эталон — нулевое «Затемнить»
  const dim = await addFx(id, 'dim')
  await setFx(id, dim, { amount: 0 }, 'dim')
  const fx = await addFx(id)
  await ev(({ id, fx }) => window.__effects.setEffectEnabled(id, fx, false), { id, fx })
  await snap('off', 5)
  await ev(({ id, fx }) => window.__effects.setEffectEnabled(id, fx, true), { id, fx })
  await setFx(id, fx, { mix: 0 })
  await snap('m0', 5)
  ok((await diff('off', 'm0')).cnt === 0, 'сила 0: кадр прежний до байта')
  await setFx(id, fx, { mix: 0.0001 })
  await snap('m1', 5)
  ok((await diff('off', 'm1')).max <= 1, `сила 0,01%: не больше уровня: ${(await diff('off', 'm1')).max}`)
  await setFx(id, fx, { mix: 1, ...ZERO })
  await snap('z', 5)
  ok((await diff('off', 'z')).cnt === 0, 'все настройки 0: кадр прежний до байта')
  for (const key of Object.keys(ZERO).filter((k) => k !== 'look')) {
    await setFx(id, fx, { [key]: 0.0001 })
    await snap('t', 5)
    const d = await diff('off', 't')
    ok(d.max <= 1, `${key} = 0,0001: не больше уровня: ${d.max}`)
    await setFx(id, fx, { [key]: 0 })
  }
}

// ---------------------------------------------------------------------------------------------
section('Монотонно: зерно, выцветание, мерцание света')
{
  await reset([1280, 720])
  const id = await rect([128, 128, 128])
  const fx = await addFx(id)
  await setFx(id, fx, ZERO)
  const sds = []
  for (const g of [0.2, 0.5, 1]) {
    await setFx(id, fx, { grain: g })
    await snap('g', 3)
    sds.push((await stat('g')).sd[0])
  }
  ok(sds[0] > 1 && sds[1] > sds[0] * 1.8 && sds[2] > sds[1] * 1.5, `зерно 20/50/100%: разброс растёт ${sds.map((x) => x.toFixed(2))}`)
  await setFx(id, fx, { grain: 0 })
  // Выцветание на сером: 0,11·f + g·(1 − 0,17·f) — чёрный растёт, контраст падает
  const ramp = png(path.join(OUT, 'v2-e3-ramp.png'), 1280, 720, (x) => { const v = Math.round((x / 1279) * 255); return [v, v, v, 255] })
  await reset([1280, 720])
  const rid = await imageLayer(ramp)
  const rfx = await addFx(rid)
  await setFx(rid, rfx, ZERO)
  let prev = null
  let good = true
  for (const f of [0, 0.3, 0.6, 1]) {
    await setFx(rid, rfx, { fade: f })
    await snap('fade', 0)
    const black = (await px('fade', 2, 300))[0]
    const white = (await px('fade', 1277, 300))[0]
    const want = [0.11 * f * 255, (0.11 * f + 1 - 0.17 * f) * 255]
    good &&= Math.abs(black - want[0]) <= 2 && Math.abs(white - want[1]) <= 2
    if (prev) good &&= black > prev[0] && white - black < prev[1] - prev[0]
    prev = [black, white]
  }
  ok(good, `выцветание 0/30/60/100%: чёрный растёт, контраст падает по формуле; при 100% ${prev}`)
  // Мерцание света: разброс средней яркости по кадрам растёт
  await reset([640, 360])
  const lid = await rect([128, 128, 128])
  const lfx = await addFx(lid)
  await setFx(lid, lfx, ZERO)
  const spread = []
  for (const l of [0.3, 0.9]) {
    await setFx(lid, lfx, { lightFlicker: l })
    const means = []
    for (let n = 0; n < 60; n += 2) {
      await snap('l', n)
      means.push((await stat('l')).mean[0])
    }
    const mu = means.reduce((s, x) => s + x, 0) / means.length
    spread.push(Math.sqrt(means.reduce((s, x) => s + (x - mu) ** 2, 0) / means.length))
    ok(Math.min(...means) > 128 * (1 - 0.14 * l) - 1 && Math.max(...means) < 128 * (1 + 0.14 * l) + 1, `мерцание света ${l * 100}%: яркость в пределах ±${(14 * l).toFixed(1)}%: ${Math.min(...means).toFixed(1)}…${Math.max(...means).toFixed(1)}`)
  }
  ok(spread[1] > spread[0] * 2, `мерцание света 30% и 90%: разброс средней ${spread.map((x) => x.toFixed(2))}`)
}

// ---------------------------------------------------------------------------------------------
section('Дрожание кадра: размах, вертикаль больше, края не оголяются, прозрачный слой целиком')
{
  await reset([1920, 1080])
  const id = await imageLayer(png(path.join(OUT, 'v2-e3-pattern-hd.png'), 1920, 1080, () => { const v = 60 + Math.floor(rnd() * 190); return [v, Math.floor(v * 0.8), 255 - v, 255] }))
  const fx = await addFx(id)
  await setFx(id, fx, { ...ZERO })
  await snap('w-ref', 0)
  await setFx(id, fx, { weave: 1, rate: 30 })
  // Размах при 100% на кадре Full HD: 3,8 по горизонтали, 7,6 по вертикали; ещё увеличение на размах — у центра это доли пикселя
  const box = [900, 480, 120, 120]
  let mx = 0, my = 0
  for (let n = 0; n < 40; n++) {
    await snap('w', n)
    const s = await shiftOf('w-ref', 'w', 9, box)
    mx = Math.max(mx, Math.abs(s.dx))
    my = Math.max(my, Math.abs(s.dy))
  }
  ok(mx <= 3.78 + 1 && my <= 7.56 + 1 && my > mx && my >= 4, `смещение в размахе: по X до ${mx}, по Y до ${my} (размах 3,8 и 7,6)`)
  // Сплошной слой: 300 кадров, по краям кадра ни одного пустого пикселя
  await reset([640, 360])
  const sid = await imageLayer(pattern)
  const sfx = await addFx(sid)
  await setFx(sid, sfx, { ...ZERO, weave: 1, rate: 30 })
  await ev((id) => window.__editor.getState().updateClip(id, { duration: 11 }), sid)
  let holes = 0
  for (let n = 0; n < 300; n += 1) {
    await snap('edge', n)
    holes += await ev(() => {
      const { data, W, H } = window.__snaps.edge
      let k = 0
      for (let x = 0; x < W; x++) for (const y of [0, 1, H - 2, H - 1]) if (data[((H - 1 - y) * W + x) * 4 + 2] < 2 && data[((H - 1 - y) * W + x) * 4] < 50) k++
      for (let y = 0; y < H; y++) for (const x of [0, 1, W - 2, W - 1]) if (data[((H - 1 - y) * W + x) * 4 + 2] < 2 && data[((H - 1 - y) * W + x) * 4] < 50) k++
      return k
    })
  }
  ok(holes === 0, `сплошной слой: за 300 кадров по краям ни одного оголённого пикселя: ${holes}`)
  // Прозрачный: белый квадрат на чёрном — едет целиком, площадь та же
  await reset([1920, 1080])
  // Размах — от короткой стороны слоя: квадрат 800 гуляет до 0,007·800 = 5,6 px по вертикали
  const tid = await centered(800, 800)
  const tfx = await addFx(tid)
  await setFx(tid, tfx, { ...ZERO })
  const mass = (name) => ev((name) => {
    const { data, W, H } = window.__snaps[name]
    let m = 0, sx = 0, sy = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = data[((H - 1 - y) * W + x) * 4] / 255; m += v; sx += v * x; sy += v * y }
    return { m, cx: sx / m, cy: sy / m }
  }, name)
  await snap('t0', 0)
  const a0 = await mass('t0')
  await setFx(tid, tfx, { weave: 1, rate: 30 })
  let worst = 0, moved = 0
  for (const n of [1, 5, 9, 13, 17]) {
    await snap('tw', n)
    const a = await mass('tw')
    worst = Math.max(worst, Math.abs(a.m / a0.m - 1))
    moved = Math.max(moved, Math.abs(a.cy - a0.cy))
  }
  ok(worst < 0.01 && moved > 1 && moved <= 5.6 + 0.5, `прозрачный слой едет вместе с альфой, не обрезан: площадь ±${(worst * 100).toFixed(2)}%, сдвиг до ${moved.toFixed(2)} px`)
}

// ---------------------------------------------------------------------------------------------
section('Шаг плёнки: частота, ноль, ключи')
{
  await reset([640, 360], { fps: 60 })
  const id = await rect([128, 128, 128])
  const fx = await addFx(id)
  await setFx(id, fx, { ...ZERO, grain: 0.6 })
  let changes = 0
  await snap('a', 0)
  for (let n = 1; n <= 60; n++) {
    await snap('b', n)
    if ((await diff('a', 'b')).cnt) changes++
    await ev(() => (window.__snaps.a = window.__snaps.b))
  }
  ok(Math.abs(changes - 18) <= 1, `18 кадров плёнки в секунду при 60 к/с: смен ${changes}, внутри шага кадры равны`)
  await setFx(id, fx, { rate: 0 })
  const runs = await runsOver([0, 1, 7, 30])
  await snap('r0', 0)
  await snap('r30', 30)
  ok(runs.at(-1) === 0 && (await diff('r0', 'r30')).cnt === 0, `частота 0: кадры до байта равны, кэш не пересчитывается: ${runs}`)
  // Ключи 0 → 30 → 0 за две секунды: путь — площадь треугольника, 30 кадров плёнки, смен за кадр не больше одной
  await setProp(id, fxp(fx, 'rate'), 0, [[0, 0], [60, 30], [120, 0]])
  changes = 0
  await snap('a', 0)
  for (let n = 1; n <= 125; n++) {
    await snap('b', n)
    if ((await diff('a', 'b')).cnt) changes++
    await ev(() => (window.__snaps.a = window.__snaps.b))
  }
  ok(Math.abs(changes - 30) <= 1, `ключи на частоте: ${changes} смен при 30 по интегралу, без скачков`)
}

// ---------------------------------------------------------------------------------------------
section('Царапины и пыль: живут и исчезают, светлые и тёмные, растут с настройкой, видны в превью ¼')
{
  await reset([1280, 720])
  const id = await rect([128, 128, 128])
  const fx = await addFx(id)
  await setFx(id, fx, { ...ZERO, rate: 30 })
  for (const key of ['scratches', 'dust']) {
    const share = []
    let light = 0, dark = 0
    for (const amt of [0.3, 1]) {
      await setFx(id, fx, { [key]: amt })
      let s = 0
      for (let n = 0; n < 20; n++) {
        await snap('s', n)
        const m = await marks('s')
        s += m.light + m.dark
        if (amt === 1) { light = Math.max(light, m.light); dark = Math.max(dark, m.dark) }
      }
      share.push(s / 20)
    }
    ok(share[0] > 0 && share[1] > share[0] * 1.8, `${key}: доля затронутых пикселей растёт с настройкой: ${share.map((x) => (x * 100).toFixed(3) + '%')}`)
    ok(light > 0 && dark > 0, `${key}: на сером есть и светлые, и тёмные: ${(light * 100).toFixed(3)}% / ${(dark * 100).toFixed(3)}%`)
    // Живут и исчезают: рисунок через несколько кадров плёнки другой, внутри шага тот же
    await snap('k0', 0)
    await snap('k12', 12)
    ok((await diff('k0', 'k12')).cnt > 0, `${key}: через 12 кадров плёнки рисунок другой`)
    await setFx(id, fx, { [key]: 0 })
  }
  // Превью ¼: царапина не тоньше пикселя цели
  await setFx(id, fx, { scratches: 1 })
  await ev(() => window.__editor.getState().setProject({ quality: 0.25 }))
  let seen = 0
  for (const n of [0, 5, 10]) {
    await snap('q', n)
    const m = await marks('q', 128, 8)
    seen += m.light + m.dark
  }
  await ev(() => window.__editor.getState().setProject({ quality: 1 }))
  ok(seen > 0.002, `при качестве ¼ царапины видны: ${(seen * 100).toFixed(2)}% пикселей`)
}

// ---------------------------------------------------------------------------------------------
section('Цвет: виды и теплота на сером по формулам, монотонно, альфа цела')
{
  await reset([640, 360])
  const ids = []
  for (const [i, g] of [64, 128, 192].entries()) ids.push([await rect([g, g, g], { rect: [i * 200 + 20, 100, 160, 160] }), g])
  const fxs = []
  for (const [id] of ids) fxs.push(await addFx(id))
  const looks = { 1: [1, 0.86, 0.66], 2: [1, 1, 1], 3: [0.88, 0.97, 1] }
  for (const look of [1, 2, 3]) {
    let worst = 0
    for (const [k, [id, g]] of ids.entries()) {
      await setFx(id, fxs[k], { ...ZERO, look })
    }
    await snap('look', 0)
    for (const [k, [, g]] of ids.entries()) {
      const p = await px('look', k * 200 + 100, 180)
      worst = Math.max(worst, ...p.map((v, ch) => Math.abs(v - g * looks[look][ch])))
    }
    ok(worst <= 2, `вид ${['', 'Сепия', 'Чёрно-белая', 'Холодная'][look]} на сером 64/128/192 по формуле: отклонение ${worst.toFixed(1)}`)
  }
  for (const [k, [id]] of ids.entries()) await setFx(id, fxs[k], { ...ZERO, warmth: 1 })
  await snap('warm', 0)
  let ww = 0
  for (const [k, [, g]] of ids.entries()) {
    const p = await px('warm', k * 200 + 100, 180)
    ww = Math.max(ww, ...p.map((v, ch) => Math.abs(v - Math.min(255, g * [1.07, 1.01, 0.9][ch]))))
  }
  ok(ww <= 2, `теплота 100% на сером по формуле: ${ww.toFixed(1)}`)
  // Монотонность по яркости на шкале серого, все виды с выцветанием, теплотой, краями и ореолом
  await reset([1280, 720])
  const rid = await imageLayer(path.join(OUT, 'v2-e3-ramp.png'))
  const rfx = await addFx(rid)
  let bad = []
  for (const look of [0, 1, 2, 3]) {
    await setFx(rid, rfx, { ...ZERO, look, fade: 0.6, warmth: 0.8, halation: 0.6, soft: 0.3 })
    await snap('mono', 0)
    const r = await ev(() => {
      const { data, W, H } = window.__snaps.mono
      let drops = 0, chroma = 0
      const prev = [0, 0, 0]
      for (let x = 8; x < W - 8; x += 4) {
        const i = ((H - 1 - 360) * W + x) * 4
        for (let ch = 0; ch < 3; ch++) { if (data[i + ch] < prev[ch] - 1) drops++; prev[ch] = data[i + ch] }
        // Насыщенность в тенях (доля цвета от яркости): у сепии по формуле 0,34, неоновая тень — около 1
        const mx = Math.max(data[i], data[i + 1], data[i + 2])
        if (x < W / 4 && mx > 8) chroma = Math.max(chroma, (mx - Math.min(data[i], data[i + 1], data[i + 2])) / mx)
      }
      return { drops, chroma: +chroma.toFixed(3) }
    })
    if (r.drops || r.chroma > 0.45) bad.push([look, r])
  }
  ok(bad.length === 0, `все виды: каналы растут с яркостью, в тенях нет цветных выбросов: ${JSON.stringify(bad)}`)
  // Альфа: полупрозрачная фигура на чёрном и на белом
  await reset([640, 360])
  const aid = await rect([200, 120, 60, 0.5], { rect: [100, 80, 440, 200] })
  const afx = await addFx(aid)
  await setFx(aid, afx, { weave: 0 })
  const alphaAt = async () => {
    await ev(() => window.__editor.getState().setProject({ background: '#000000' }))
    await snap('ab', 3)
    await ev(() => window.__editor.getState().setProject({ background: '#ffffff' }))
    await snap('aw', 3)
    await ev(() => window.__editor.getState().setProject({ background: '#000000' }))
    return ev(() => {
      const B = window.__snaps.ab, Wt = window.__snaps.aw
      const out = []
      for (const [x, y] of [[200, 150], [320, 180], [500, 260]]) {
        const i = ((B.H - 1 - y) * B.W + x) * 4
        out.push(1 - (Wt.data[i + 1] - B.data[i + 1]) / 255)
      }
      return out
    })
  }
  const al = await alphaAt()
  ok(al.every((a) => Math.abs(a - 0.5) < 0.012), `альфа полупрозрачной фигуры цела со всеми настройками по умолчанию: ${al.map((a) => a.toFixed(3))}`)
}

// ---------------------------------------------------------------------------------------------
section('Детерминированность, разрез, перезагрузка, экспорт, качество ×2')
{
  await reset([640, 360])
  const id = await imageLayer(pattern)
  const fx = await addFx(id)
  await setFx(id, fx, { scratches: 0.8, dust: 0.8, weave: 0.6 })
  await setProp(id, fxp(fx, 'fade'), 0, [[0, 0], [90, 1]])
  for (const n of [7, 44, 59, 60, 61]) await snap(`d${n}`, n)
  await snap('d44b', 44)
  await snap('far', 100)
  await snap('d44c', 44)
  ok((await diff('d44', 'd44b')).cnt === 0 && (await diff('d44', 'd44c')).cnt === 0, 'кадр дважды и после прыжка: до байта')
  await ev(async () => {
    window.__playback.seek(0)
    window.__playback.play()
    await new Promise((r) => setTimeout(r, 600))
    window.__playback.pause()
  })
  await snap('d44p', 44)
  ok((await diff('d44', 'd44p')).cnt === 0, 'после проигрывания: до байта')
  await setFx(id, fx, { seed: 5 })
  await snap('seed', 44)
  ok((await diff('d44', 'seed')).cnt > 1000, 'другое зерно случайности: другой рисунок')
  await setFx(id, fx, { seed: 1 })
  const before = await ev(async () => Array.from((await window.__frame.framePixels(44)).data))
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__keys && !!window.__frame && !!window.__persist && !!document.querySelector('header'), undefined, { timeout: 30000 })
  await wait(500)
  const back = await ev(async () => Array.from((await window.__frame.framePixels(44)).data))
  let rd = 0
  for (let i = 0; i < before.length; i++) if (before[i] !== back[i]) rd++
  ok(back.length === before.length && rd === 0, `после перезагрузки кадр 44 тот же до байта: ${rd}`)
  for (const n of [44, 59, 60, 61]) await snap(`d${n}`, n)
  await ev((id) => window.__cuts.splitAt(2, id), id)
  let cut = 0
  for (const n of [44, 59, 60, 61]) {
    await snap(`c${n}`, n)
    cut += (await diff(`d${n}`, `c${n}`)).cnt
  }
  ok(cut === 0, `разрез на 2 с: кадры по обе стороны те же до байта: ${cut}`)
  const frames = [3, 30, 44, 70]
  const r = await ev(async (frames) => {
    const proto = Object.getPrototypeOf(window.__comp)
    const orig = proto.render
    const fps = window.__editor.getState().project.fps
    const got = new Map()
    proto.render = function (sc) {
      const res = orig.call(this, sc)
      const f = Math.round(sc.time * fps)
      if (this !== window.__comp && frames.includes(f) && sc.supersample !== undefined) {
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
      await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', supersample: false, onProgress: () => {} }).promise
    } finally {
      proto.render = orig
    }
    const out = []
    for (const f of frames) {
      const a = got.get(f)
      if (!a) { out.push({ f, missing: true }); continue }
      const { data } = await window.__frame.framePixels(f)
      let cnt = 0
      for (let i = 0; i < a.length; i++) if (a[i] !== data[i]) cnt++
      out.push({ f, cnt })
    }
    return out
  }, frames)
  ok(r.every((x) => !x.missing && x.cnt === 0), `экспорт с ключами выцветания совпал с превью до байта: ${JSON.stringify(r)}`)
  // Качество ×2: царапина на том же месте слоя, вдвое дальше в пикселях
  const scratchX = async (quality) => {
    await reset([640, 360], { quality })
    const sid = await rect([128, 128, 128])
    const sfx = await addFx(sid)
    await setFx(sid, sfx, { ...ZERO, scratches: 1, rate: 30 })
    await snap('sx', 4)
    return ev(() => {
      const { data, W, H } = window.__snaps.sx
      const dev = []
      for (let x = 0; x < W; x++) { let s = 0; for (let y = 0; y < H; y++) s += Math.abs(data[((H - 1 - y) * W + x) * 4] - 128); dev.push(s / H) }
      let best = 0
      for (let x = 1; x < W; x++) if (dev[x] > dev[best]) best = x
      return { x: best, W }
    })
  }
  const q1 = await scratchX(1)
  const q2 = await scratchX(2)
  ok(q2.W === 1280 && Math.abs(q2.x - 2 * q1.x) <= 2, `качество ×2: самая заметная царапина на том же месте слоя: ${q1.x} → ${q2.x}`)
}

// ---------------------------------------------------------------------------------------------
section('Видео, текст, папка, корректирующий, 3D, маска эффекта')
{
  await reset([640, 360])
  await importFile(page, path.join(FIX, 'test.mp4'), 1)
  const vid = await ev(() => window.__editor.getState().clips.find((c) => c.kind === 'video').id)
  await addFx(vid)
  await snap('video', 10)
  ok((await stat('video')).sd[0] > 5, 'видео со «Старой плёнкой» рисуется')
  await reset([640, 360])
  await ev(() => {
    const S = window.__editor
    S.getState().addText({ name: 'Текст', text: 'ПЛЁНКА', duration: 4 }, { position: [320, 180, 0], fontSize: 100, textColor: [1, 1, 1, 1] })
    S.getState().setSelection([])
  })
  await wait(300)
  await ev(() => document.fonts.ready)
  const tid = await ev(() => window.__editor.getState().clips.at(-1).id)
  await addFx(tid)
  await snap('text', 6)
  const tx = await stat('text')
  ok(tx.mean[0] > 3 && tx.mean[0] < 120, `текст с плёнкой: буквы на месте, фон пустой (средняя ${tx.mean[0].toFixed(1)})`)
  await reset([640, 360])
  const gid = await imageLayer(pattern)
  const gfx = await addFx(gid)
  await setFx(gid, gfx, { scratches: 0.7 })
  await snap('solo', 9)
  await ev((id) => window.__editor.getState().setSelection([id]), gid)
  await ev(() => window.__groups.groupSelection())
  await snap('grouped', 9)
  ok((await diff('solo', 'grouped')).cnt === 0, 'слой с плёнкой в папке: кадр тот же до байта')
  await reset([640, 360])
  const rid = await imageLayer(pattern)
  await ev((id) => window.__keys.writeProp(id, 'rotation', [25, 30, 0]), rid)
  await addFx(rid)
  await snap('rot', 5)
  ok((await stat('rot')).sd[0] > 10, 'повёрнутый в 3D слой с плёнкой рисуется')
  await reset([640, 360])
  await rect([128, 128, 128])
  await snap('under', 5)
  const adj = await ev(() => {
    const S = window.__editor
    const c = window.__project.newAdjustClip(S.getState().project, 0, { duration: 4 })
    S.getState().addClip(c)
    S.getState().setSelection([])
    return c.id
  })
  const afx = await addFx(adj)
  await setFx(adj, afx, { ...ZERO, grain: 0.6 })
  await snap('adj', 5)
  ok((await stat('adj')).sd[0] > 2, `корректирующий слой: зерно на всём кадре, разброс ${(await stat('adj')).sd[0].toFixed(2)}`)
  const maskId = await ev(({ adj, fx }) => window.__layerMasks.addMask(adj, 'rect', { w: 640, h: 360 }, fx), { adj, fx: afx })
  await setProp(adj, `mask:${maskId}.size`, [300, 200, 0])
  await snap('masked', 5)
  const inside = await stat('masked', [250, 150, 390, 210])
  const outside = await stat('masked', [4, 4, 120, 80])
  const ref = await stat('under', [4, 4, 120, 80])
  ok(inside.sd[0] > 2 && outside.sd[0] <= ref.sd[0] + 0.3 && Math.abs(outside.mean[0] - ref.mean[0]) < 0.5, `маска эффекта: внутри зерно (${inside.sd[0].toFixed(2)}), снаружи кадр как без эффекта (${outside.sd[0].toFixed(2)})`)
}

// ---------------------------------------------------------------------------------------------
section('Быстродействие и глазами: фото и видео — по умолчанию, едва заметно, хроника')
{
  await reset([1920, 1080], { quality: 2 })
  await importFile(page, path.join(FIX, 'photo.jpg'), 1)
  const pid = await ev(() => window.__editor.getState().clips[0].id)
  const pfx = await addFx(pid)
  const ms = await ev(async () => {
    const S = window.__editor.getState()
    const proto = Object.getPrototypeOf(window.__comp)
    let comp = null
    const orig = proto.render
    proto.render = function (sc) {
      if (this !== window.__comp) comp = this
      return orig.call(this, sc)
    }
    await window.__frame.framePixels(0)
    proto.render = orig
    const gl = comp.gl
    const px = new Uint8Array(4)
    const one = (n) => {
      comp.render({ project: S.project, clips: S.clips, assets: S.assets, subjects: S.subjects, time: n / 30 + 1e-6, W: 3840, H: 2160, video: () => null })
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
      comp.three.resetState()
    }
    one(0)
    const r0 = comp.stats.fxRuns
    const t0 = performance.now()
    for (let n = 1; n <= 20; n++) one(n)
    return { ms: (performance.now() - t0) / 20, runs: comp.stats.fxRuns - r0 }
  })
  ok(ms.runs === 20, `кадр 4K с плёнкой по умолчанию: ${ms.ms.toFixed(1)} мс (${(1000 / ms.ms).toFixed(0)} к/с)`)
  await ev(() => window.__editor.getState().setProject({ quality: 1 }))
  const strip = async (name) => {
    const b64 = await ev(async () => {
      const w = 480, h = 270
      const cv = new OffscreenCanvas(w * 4, h * 3)
      const g = cv.getContext('2d')
      for (let k = 0; k < 12; k++) {
        const { data, W, H } = await window.__frame.framePixels(k)
        const img = new ImageData(w, h)
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const i = ((H - 1 - (380 + y)) * W + 300 + x) * 4
          img.data.set(data.subarray(i, i + 4), (y * w + x) * 4)
        }
        g.putImageData(img, (k % 4) * w, Math.floor(k / 4) * h)
      }
      const blob = await cv.convertToBlob({ type: 'image/png' })
      const buf = new Uint8Array(await blob.arrayBuffer())
      let bin = ''
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
      return btoa(bin)
    })
    fs.writeFileSync(path.join(OUT, `v2-e3-${name}.png`), Buffer.from(b64, 'base64'))
  }
  await hookPng(page, 6, path.join(OUT, 'v2-e3-photo-default.png'))
  await strip('strip-default')
  await setFx(pid, pfx, { grain: 0.15, scratches: 0.08, dust: 0.1, weave: 0.1, lightFlicker: 0.1, fade: 0.15, halation: 0.1, edges: 0.15 })
  await hookPng(page, 6, path.join(OUT, 'v2-e3-photo-subtle.png'))
  await setFx(pid, pfx, { look: 2, grain: 0.85, grainSize: 1.8, scratches: 1, dust: 1, weave: 0.9, lightFlicker: 0.9, fade: 0.8, halation: 0.5, edges: 0.8, soft: 0.5, rate: 16 })
  await hookPng(page, 6, path.join(OUT, 'v2-e3-photo-heavy.png'))
  await strip('strip-heavy')
  await ev((id) => window.__editor.getState().updateClip(id, { duration: 1 }), pid)
  const file = await exportTo(page, 'v2-e3-export')
  const a = path.join(OUT, 'v2-e3-export-12.png')
  const b = path.join(OUT, 'v2-e3-frame-12.png')
  exportFrame(file, 12, a)
  await hookPng(page, 12, b)
  const db = psnrOf(a, b)
  // Зерно и царапины кодек сглаживает: файл сверяется мягче, сам кадр сверен до байта выше
  ok(db > 28, `кадр 12 файла против рендера: PSNR ${db.toFixed(1)} дБ`)
  await reset([1280, 720])
  await importFile(page, path.join(FIX, 'test.mp4'), 1)
  const vid = await ev(() => window.__editor.getState().clips.find((c) => c.kind === 'video').id)
  await ev((id) => window.__keys.writeProp(id, 'scale', [2, 2, 1]), vid)
  await addFx(vid)
  await hookPng(page, 15, path.join(OUT, 'v2-e3-video.png'))
  await ev((id) => window.__editor.getState().setSelection([id]), vid)
  await wait(400)
  await shot('v2-e3-editor')
  const fxId = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).effects[0].id, vid)
  const card = page.locator(`[data-effect="${fxId}"]`)
  await card.scrollIntoViewIfNeeded()
  await card.screenshot({ path: path.join(OUT, 'v2-e3-card.png') })
  const text = await card.textContent()
  ok(['Старая плёнка', 'Сила', 'Вид', 'Частота смены', 'Дрожание кадра', 'Мерцание света', 'Зерно', 'Царапины', 'Пыль и волоски', 'Цвет'].every((t) => text.includes(t)) && !text.includes('Выцветание'), `карточка: основные строки, «Цвет» свёрнут`)
}

ok(errors.length === 0, `ошибок в консоли нет: ${errors.length} ${errors.slice(0, 3).join(' | ')}`)
await app.close()
finish()
