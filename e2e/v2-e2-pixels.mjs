// Этап E2: эффект «Пиксели». Средние по ячейке — по формуле, распад фигуры — числами из плана, фигура не пропадает ни при каком
// размере и сдвиге, центр, запас, зазор и скругление по площади, разброс, мерцание, движение, маска по слою, экспорт.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { exportFrame, exportTo, finish, FIX, hookPng, importFile, ok, open, OUT, psnrOf, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 90) => page.waitForTimeout(ms)
const fxp = (id, key) => `fx:pixels:${id}.${key}`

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

const addFx = (id, type = 'pixels') => ev(({ id, type }) => window.__effects.addEffect(id, type), { id, type })
const setProp = (id, p, v, keys = []) =>
  ev(({ id, p, v, keys }) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    S.getState().updateClip(id, { props: { ...c.props, [p]: { v, keys: keys.map(([f, val], i) => ({ id: `t${i}${p}`, f, v: val, ease: { kind: 'linear' } })) } } })
  }, { id, p, v, keys })
const setFx = async (id, fx, values, type = 'pixels') => {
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

/** Числа кадра: яркие пиксели (красный > порога), их центр масс и рамка. */
const bright = (name, thr = 128) =>
  ev(({ name, thr }) => {
    const { data, W, H } = window.__snaps[name]
    let n = 0, sx = 0, sy = 0, x0 = W, y0 = H, x1 = -1, y1 = -1, mass = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      mass += data[((H - 1 - y) * W + x) * 4] / 255
      if (data[((H - 1 - y) * W + x) * 4] <= thr) continue
      n++; sx += x; sy += y
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y)
    }
    return { n, mass, cx: n ? sx / n : NaN, cy: n ? sy / n : NaN, box: [x0, y0, x1, y1] }
  }, { name, thr })

/** Число горящих ячеек: проверка в центре каждой ячейки сетки от центра кадра (сдвиг off — в единицах). */
const litCells = (name, size, off = [0, 0]) =>
  ev(({ name, size, off }) => {
    const { data, W, H } = window.__snaps[name]
    let n = 0
    for (let j = -40; j <= 40; j++) for (let i = -40; i <= 40; i++) {
      const x = Math.round(W / 2 + off[0] + i * size)
      const y = Math.round(H / 2 + off[1] + j * size)
      if (x < 0 || y < 0 || x >= W || y >= H) continue
      if (data[((H - 1 - y) * W + x) * 4] > 128) n++
    }
    return n
  }, { name, size, off })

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

// ---------------------------------------------------------------------------------------------
section('Нейтрально: сила 0 и почти 0')
{
  await reset()
  const id = await imageLayer(path.join(FIX, 'v2-05-rainbow.png'))
  // Картинка через цепочку эффектов проходит в половинных числах: нейтральное сверяется с нулевым «Затемнить» до байта
  const dim = await addFx(id, 'dim')
  await setFx(id, dim, { amount: 0 }, 'dim')
  const fx = await addFx(id)
  await ev(({ id, fx }) => window.__effects.setEffectEnabled(id, fx, false), { id, fx })
  await snap('off')
  await ev(({ id, fx }) => window.__effects.setEffectEnabled(id, fx, true), { id, fx })
  await setFx(id, fx, { mix: 0 })
  await snap('zero')
  ok((await diff('off', 'zero')).cnt === 0, 'сила 0: кадр прежний до байта')
  for (const extra of [{}, { gap: 0.2, round: 0.5 }, { scatter: 0.5, mFlicker: 0.5 }]) {
    await setFx(id, fx, { mix: 0.0001, ...extra })
    await snap('tiny')
    const d = await diff('off', 'tiny')
    ok(d.max <= 1, `сила 0,01% ${JSON.stringify(extra)}: шейдер работает, отличие не больше уровня: ${d.max}`)
  }
}

// ---------------------------------------------------------------------------------------------
section('Среднее по ячейке: шахматка, ровная заливка, полупрозрачная фигура')
{
  // Квадраты 20 px двух цветов. Сетка 40 от центра кадра 640×360 — ровно по 2×2 квадрата в ячейке: среднее (A + B)/2
  const A = [200, 40, 40]
  const B = [20, 120, 220]
  const file = png(path.join(OUT, 'v2-e2-checker.png'), 640, 360, (x, y) => [...((Math.floor(x / 20) + Math.floor(y / 20)) % 2 ? A : B), 255])
  await reset()
  const id = await imageLayer(file)
  const fx = await addFx(id)
  await setFx(id, fx, { size: 40 })
  await snap('checker')
  const want = A.map((a, i) => (a + B[i]) / 2)
  let worst = 0
  for (const [x, y] of [[100, 100], [300, 180], [330, 200], [520, 300], [60, 330]]) {
    const p = await px('checker', x, y)
    worst = Math.max(worst, ...p.map((v, i) => Math.abs(v - want[i])))
  }
  ok(worst <= 2, `шахматка на половине ячейки: цвет пикселя — среднее ±2 уровня: отклонение ${worst}`)

  // Сплошная заливка при любом размере: ровно ±1, нет линий сетки
  const flat = async (name) => ev((name) => {
    const { data, W, H } = window.__snaps[name]
    // Наибольший разброс по каналам
    const lo = [255, 255, 255], hi = [0, 0, 0]
    for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) for (let ch = 0; ch < 3; ch++) {
      const v = data[((H - 1 - y) * W + x) * 4 + ch]
      lo[ch] = Math.min(lo[ch], v)
      hi[ch] = Math.max(hi[ch], v)
    }
    return Math.max(...hi.map((h, ch) => h - lo[ch]))
  }, name)
  // Слой больше кадра с центром в центре кадра: в кадре только целые ячейки, без краёв слоя
  await reset()
  const s = await rect([90, 160, 200], { rect: [-700, -700, 2040, 1760] })
  const sfx = await addFx(s)
  const spreads = []
  for (const size of [1, 2.5, 7.3, 13.7, 40, 101, 333]) {
    await setFx(s, sfx, { size })
    await snap('flat')
    spreads.push(await flat('flat'))
  }
  ok(Math.max(...spreads) <= 1, `сплошная заливка при размерах 1…333: разброс по каналам ${spreads} уровня, линий сетки нет`)
  await ev(() => window.__editor.getState().setProject({ quality: 2 }))
  await setFx(s, sfx, { size: 13.7 })
  await snap('flat4k')
  const sp4 = await flat('flat4k')
  ok(sp4 <= 1, `качество ×2: заливка ровная: ${sp4}`)
  await ev(() => window.__editor.getState().setProject({ quality: 1 }))
  // Масштаб холста 37%: превью рисуется мельче, швов нет и там
  await ev(() => {
    const q = window.__editor.getState().project.quality ?? 1
    window.__editor.setState({ stageView: { scale: (0.37 * q) / window.devicePixelRatio, ox: 0, oy: 0 } })
    window.__playback.seek(0.5)
  })
  await wait(400)
  const bb = await page.locator('[data-stage-window]').boundingBox()
  const shotFile = path.join(OUT, 'v2-e2-stage37.png')
  await page.screenshot({ path: shotFile, clip: { x: bb.x + bb.width / 2 - 40, y: bb.y + bb.height / 2 - 20, width: 80, height: 40 } })
  const img = await ev(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
    const cv = new OffscreenCanvas(bmp.width, bmp.height)
    const g = cv.getContext('2d')
    g.drawImage(bmp, 0, 0)
    const d = g.getImageData(0, 0, bmp.width, bmp.height).data
    let lo = 255, hi = 0
    for (let i = 0; i < d.length; i += 4) { lo = Math.min(lo, d[i]); hi = Math.max(hi, d[i]) }
    return { lo, hi }
  }, fs.readFileSync(shotFile).toString('base64'))
  ok(img.hi - img.lo <= 2, `холст 37%: кусок середины ровный: ${img.lo}…${img.hi}`)
  await ev(() => window.__editor.setState({ stageView: { scale: null, ox: 0, oy: 0 } }))

  // Полупрозрачная фигура: у сплошных пикселей истинный цвет без темноты, и на краю тоже
  await reset()
  const t = await rect([200, 100, 50, 0.5], { rect: [150, 100, 250, 130] })
  const tfx = await addFx(t)
  await setFx(t, tfx, { size: 40 })
  await snap('half')
  const inside = await px('half', 320, 180)
  const edge = await px('half', 160, 110)
  ok(Math.max(...inside.map((v, i) => Math.abs(v - [200, 100, 50][i]))) <= 2, `полупрозрачная фигура, «Сплошные»: истинный цвет ${inside}`)
  ok(Math.max(...edge.map((v, i) => Math.abs(v - [200, 100, 50][i]))) <= 2, `и на краю фигуры: ${edge}`)
  await setFx(t, tfx, { solid: 0 })
  await snap('half-soft')
  const soft = await px('half-soft', 320, 180)
  ok(Math.max(...soft.map((v, i) => Math.abs(v - [100, 50, 25][i]))) <= 2, `без «Сплошных» прозрачность — покрытие: ${soft}`)
}

// ---------------------------------------------------------------------------------------------
section('Фигура распадается: числа пикселей при пороге 30%')
{
  const count = async (w, h, size, off = [0, 0]) => {
    await reset()
    const id = await centered(w, h)
    const fx = await addFx(id)
    await setFx(id, fx, { size, mX: off[0], mY: off[1] })
    await snap('split')
    // Центры ячеек: от центра слоя (= центра кадра) со сдвигом
    return litCells('split', size, off)
  }
  for (const [w, h, size, off, want] of [[40, 40, 40, [0, 0], 1], [40, 40, 14, [0, 0], 9], [40, 40, 20, [10, 10], 4], [40, 40, 10, [5, 5], 16], [80, 30, 28, [0, 0], 3]]) {
    const n = await count(w, h, size, off)
    ok(n === want, `шейп ${w}×${h}, размер ${size}, сдвиг ${off}: ${n} пикселей при ${want}`)
  }
}

// ---------------------------------------------------------------------------------------------
section('Фигура не пропадает: любой размер, любой сдвиг, порог до 100%')
{
  await reset()
  const id = await centered(40, 40)
  const fx = await addFx(id)
  // Ключи размера 1 → 1000 за 100 кадров: на каждом кадре что-то горит
  await ev((id) => window.__editor.getState().updateClip(id, { duration: 4 }), id)
  for (const thr of [0.3, 1]) {
    await setFx(id, fx, { threshold: thr })
    await setProp(id, fxp(fx, 'size'), 40, [[0, 1], [99, 1000]])
    let dark = []
    for (let n = 0; n < 100; n++) {
      await snap('sweep', n)
      if ((await bright('sweep', 100)).n === 0) dark.push(n)
    }
    ok(dark.length === 0, `порог ${thr * 100}%: размер 1…1000 на 100 кадрах, пустых кадров нет: ${dark}`)
  }
  // Сдвиг сетки шагом 0,1 ячейки по обеим осям: фигура меньше ячейки на пересечении четырёх ячеек — самый опасный случай
  let dark = []
  for (const thr of [0.3, 1]) for (const size of [41, 57, 100, 333]) for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j += 3) {
    await setProp(id, fxp(fx, 'size'), size)
    await setFx(id, fx, { threshold: thr, mX: (size * i) / 10, mY: (size * j) / 10 })
    await snap('off')
    if ((await bright('off', 100)).n === 0) dark.push([thr, size, i, j])
  }
  ok(dark.length === 0, `сдвиг сетки 0…0,9 ячейки, размеры 41…333, пороги 30% и 100%: пустых нет: ${JSON.stringify(dark.slice(0, 4))}`)
  // Дрейф самой фигуры через сетку
  await setFx(id, fx, { threshold: 0.3, mX: 0, mY: 0 })
  await setProp(id, fxp(fx, 'size'), 100)
  await setProp(id, 'position', [320, 180, 0], [[0, [220, 150, 0]], [90, [420, 210, 0]]])
  dark = []
  for (let n = 0; n <= 90; n += 2) {
    await snap('drift', n)
    if ((await bright('drift', 100)).n === 0) dark.push(n)
  }
  ok(dark.length === 0, `фигура едет через сетку 100: не гаснет ни на одном кадре: ${dark}`)
}

// ---------------------------------------------------------------------------------------------
section('Центр: рисунок от центра слоя, масштаб, 3D, качество')
{
  await reset()
  const id = await centered(60, 60)
  const fx = await addFx(id)
  await setProp(id, fxp(fx, 'size'), 10, [[0, 10], [60, 90]])
  let worst = 0
  for (const n of [0, 13, 27, 41, 60]) {
    await snap('center', n)
    const b = await bright('center')
    worst = Math.max(worst, Math.abs(b.cx - 319.5), Math.abs(b.cy - 179.5))
  }
  ok(worst <= 0.5, `ключи размера 10 → 90: центр рисунка на центре слоя, отклонение ${worst.toFixed(2)} px`)
  const place = async (scale, quality = 1, rot = [0, 0, 0]) => {
    await reset([640, 360], { quality })
    const id = await rect([255, 255, 255], { rect: [320 - 30 * scale, 180 - 30 * scale, 60, 60], scale })
    await ev(({ id, rot }) => window.__keys.writeProp(id, 'rotation', rot), { id, rot })
    const fx = await addFx(id)
    await setFx(id, fx, { size: 25 })
    await snap('placed')
    return bright('placed')
  }
  const s1 = await place(1)
  const s2 = await place(2)
  const s5 = await place(0.5)
  // 60×60 при пикселе 25: ячейки по 25 от центра — по 3 на ось, рисунок 75 единиц
  // Сторона по площади: сумма яркости белого квадрата — точная площадь, краевые полупиксели учтены
  const side = (b) => Math.sqrt(b.mass)
  ok(Math.abs(side(s1) - 75) <= 0.5 && Math.abs(side(s2) - 150) <= 0.5 && Math.abs(side(s5) - 37.5) <= 0.5, `слой 100%, 200%, 50%: рисунок 75 единиц слоя — ${side(s1).toFixed(2)}, ${side(s2).toFixed(2)}, ${side(s5).toFixed(2)} px`)
  ok([s1, s2, s5].every((b) => Math.abs(b.cx - 319.5) <= 0.5 && Math.abs(b.cy - 179.5) <= 0.5), 'и центр на месте при любом масштабе')
  const q2 = await place(1, 2)
  ok(Math.abs(side(q2) - 150) <= 0.5 && Math.abs(q2.cx - 639.5) <= 0.5, `качество ×2: рисунок вдвое больше в пикселях цели, центр в центре: ${side(q2).toFixed(2)}`)
  const rz = await place(1, 1, [30, 0, 0])
  // Наклон по X: по горизонтали середина та же, по вертикали рисунок короче примерно в cos 30°
  const tall = rz.box[3] - rz.box[1] + 1
  ok(Math.abs(rz.cx - 319.5) <= 0.6 && Math.abs(tall - 75 * Math.cos(Math.PI / 6)) <= 3, `наклон в 3D: рисунок наклонён вместе со слоем: центр ${rz.cx.toFixed(2)}, высота ${tall} при ${(75 * Math.cos(Math.PI / 6)).toFixed(1)}`)
}

// ---------------------------------------------------------------------------------------------
section('За краем слоя: пиксель шире фигуры и разлёт не обрезаны')
{
  await reset()
  const id = await centered(40, 40)
  const fx = await addFx(id)
  await setFx(id, fx, { size: 200 })
  await snap('wide')
  const w = await bright('wide')
  ok(w.n === 200 * 200 && w.box.join() === '220,80,419,279', `шейп 40×40 при пикселе 200: один пиксель 200×200 целиком: ${w.n}, ${w.box}`)
  // Разлёт 200%: каждый квадрат целый. Срезанный краем цели был бы прямоугольником с разными сторонами
  await reset()
  const big = await centered(120, 120)
  const bfx = await addFx(big)
  await setFx(big, bfx, { size: 30, gap: 0.5, scatter: 2 })
  await snap('scatter')
  const comps = await ev(() => {
    const { data, W, H } = window.__snaps.scatter
    const on = (x, y) => data[((H - 1 - y) * W + x) * 4] > 128
    const seen = new Uint8Array(W * H)
    const out = []
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (seen[y * W + x] || !on(x, y)) continue
      let n = 0, x0 = x, x1 = x, y0 = y, y1 = y
      const st = [[x, y]]
      seen[y * W + x] = 1
      while (st.length) {
        const [a, b] = st.pop()
        n++
        x0 = Math.min(x0, a); x1 = Math.max(x1, a); y0 = Math.min(y0, b); y1 = Math.max(y1, b)
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const u = a + dx, v = b + dy
          if (u < 0 || v < 0 || u >= W || v >= H || seen[v * W + u] || !on(u, v)) continue
          seen[v * W + u] = 1
          st.push([u, v])
        }
      }
      out.push({ n, w: x1 - x0 + 1, h: y1 - y0 + 1 })
    }
    return out
  })
  // Квадрат 15×15 (зазор 50% от 30); слившиеся квадраты неровны (площадь меньше рамки), срезанный — ровный прямоугольник
  const cut = comps.filter((c) => c.n >= c.w * c.h - 2 * (c.w + c.h) && Math.abs(c.w - c.h) > 1)
  ok(comps.length >= 10 && cut.length === 0, `разлёт 200%: ${comps.length} квадратов, срезанных краем нет: ${JSON.stringify(cut.slice(0, 3))}`)
}

// ---------------------------------------------------------------------------------------------
section('Зазор и скругление: доля по формуле, между пикселями пусто')
{
  await reset()
  const id = await rect([255, 255, 255])
  const fx = await addFx(id)
  const share = (name) => ev((name) => {
    const { data, W, H } = window.__snaps[name]
    // Целые ячейки в середине кадра: от 20 до 620 по x, 0…360 по y — сетка 40 от центра (320, 180), края ячеек на 20 + 40k и 40k
    let s = 0, n = 0
    for (let y = 0; y < 360; y++) for (let x = 20; x < 620; x++) { s += data[((H - 1 - y) * W + x) * 4] / 255; n++ }
    return s / n
  }, name)
  await setFx(id, fx, { size: 40, gap: 0.25 })
  await snap('gap')
  const g = await share('gap')
  ok(Math.abs(g - 0.5625) < 0.005, `зазор 25%: заполнено ${(g * 100).toFixed(2)}% при 56,25%`)
  const between = await px('gap', 340, 160)
  ok(between[0] === 0, `между пикселями пусто: ${between}`)
  await setFx(id, fx, { round: 1 })
  await snap('round')
  const r = await share('round')
  const circle = (Math.PI / 4) * 0.75 * 0.75
  ok(Math.abs(r / circle - 1) < 0.03, `скругление 100%: круг, площадь ${(r * 100).toFixed(2)}% при ${(circle * 100).toFixed(2)}%`)
  await setFx(id, fx, { gap: 0, round: 0.5 })
  await snap('round0')
  const corner = await px('round0', 20, 0 + 40 * 4)
  ok(corner[0] < 30, `скругление без зазора: на стыке четырёх пикселей пусто: ${corner}`)
  const seam = await px('round0', 40, 180)
  ok(seam[0] >= 254, `а на прямом стыке двух соседних шва нет: ${seam}`)
}

// ---------------------------------------------------------------------------------------------
section('Разброс: пропуски, оттенок, яркость, прозрачность')
{
  await reset()
  const id = await rect([160, 60, 60])
  const fx = await addFx(id)
  const cellsOf = (name, size = 20) => ev(({ name, size }) => {
    const { data, W, H } = window.__snaps[name]
    const out = []
    // Центры ячеек: ячейка 0 — на центре кадра (320, 180). Крайние ячейки наполовину за кадром не берутся
    for (let y = 180 % size + size; y < H - size; y += size) for (let x = 320 % size + size; x < W - size; x += size) {
      const i = ((H - 1 - Math.round(y)) * W + Math.round(x)) * 4
      out.push([data[i], data[i + 1], data[i + 2]])
    }
    return out
  }, { name, size })
  await setFx(id, fx, { size: 20, dropout: 0.25 })
  await snap('drop')
  const drop = await cellsOf('drop')
  const empty = drop.filter((c) => c[0] === 0).length / drop.length
  ok(Math.abs(empty - 0.25) < 0.05, `пропуски 25%: пустых ${(empty * 100).toFixed(1)}% из ${drop.length}`)
  await setFx(id, fx, { dropout: 0, lumVar: 0.5 })
  await snap('lum')
  const lum = (await cellsOf('lum')).map((c) => c[0] / 160)
  ok(Math.min(...lum) >= 0.5 - 0.02 && Math.max(...lum) <= 1.5 + 0.02 && Math.min(...lum) < 0.6 && Math.max(...lum) > 1.4, `разная яркость 50%: множитель ${Math.min(...lum).toFixed(2)}…${Math.max(...lum).toFixed(2)} в пределах 0,5…1,5`)
  await setFx(id, fx, { lumVar: 0, alphaVar: 0.6 })
  await snap('alpha')
  const al = (await cellsOf('alpha')).map((c) => c[0] / 160)
  ok(Math.min(...al) >= 0.4 - 0.02 && Math.min(...al) < 0.45 && Math.max(...al) > 0.95, `разная прозрачность 60%: альфа ${Math.min(...al).toFixed(2)}…${Math.max(...al).toFixed(2)} в пределах 0,4…1`)
  await setFx(id, fx, { alphaVar: 0, hueVar: 0.3 })
  await snap('hue')
  const hue = (await cellsOf('hue')).map(([r, g, b]) => {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b)
    const h = mx === mn ? 0 : mx === r ? ((g - b) / (mx - mn)) * 60 : mx === g ? (2 + (b - r) / (mx - mn)) * 60 : (4 + (r - g) / (mx - mn)) * 60
    return ((h + 540) % 360) - 180
  })
  ok(Math.max(...hue.map(Math.abs)) <= 54 + 4 && Math.max(...hue.map(Math.abs)) > 35, `разный оттенок 30%: поворот до ±54°: наибольший ${Math.max(...hue.map(Math.abs)).toFixed(1)}°`)
  await snap('hue5', 5)
  ok((await diff('hue', 'hue5')).cnt === 0, 'без мерцания разброс не меняется от кадра к кадру: до байта')
  const still = await runsOver([0, 1, 5, 20])
  ok(still.at(-1) === 0, `без мерцания кэш не пересчитывается: ${still}`)
}

// ---------------------------------------------------------------------------------------------
section('Мерцание: прозрачность, яркость, оттенок, вразнобой')
{
  await reset([640, 360], { background: '#000000' })
  const id = await rect([200, 200, 200])
  const fx = await addFx(id)
  await setFx(id, fx, { size: 20, mFlicker: 1, mFlickerRate: 6, mSoft: 0, fkAlpha: 1, fkLum: 0 })
  const series = []
  for (let n = 0; n < 40; n++) {
    await snap('fa', n)
    series.push(await ev(() => {
      const { data, W, H } = window.__snaps.fa
      const out = []
      for (let y = 20; y < H; y += 20) for (let x = 20; x < W; x += 20) out.push(data[((H - 1 - y) * W + x) * 4] / 200)
      return out
    }))
  }
  const perCell = series[0].map((_, i) => series.map((f) => f[i]))
  const lo = Math.min(...perCell.map((s) => Math.min(...s)))
  const hi = Math.max(...perCell.map((s) => Math.max(...s)))
  ok(lo < 0.03 && hi > 0.97, `«Мерцает прозрачность» 100%: альфа ячеек ходит в полном диапазоне ${lo.toFixed(2)}…${hi.toFixed(2)}`)
  const means = series.map((f) => f.reduce((s, x) => s + x, 0) / f.length)
  ok(Math.max(...means) - Math.min(...means) < 0.05, `средняя по кадру устойчива: ${Math.min(...means).toFixed(3)}…${Math.max(...means).toFixed(3)}`)
  const changed = series.slice(1).map((f, n) => f.filter((v, i) => Math.abs(v - series[n][i]) > 0.01).length / f.length)
  const share = changed.reduce((s, x) => s + x, 0) / changed.length
  ok(Math.abs(share - 0.2) < 0.04 && Math.max(...changed) < 0.32, `вразнобой: за кадр меняется ${(share * 100).toFixed(1)}% ячеек при 20%, не разом`)

  // Яркость: альфа неизменна. Альфа считается по двум фонам: 1 − (белый − чёрный)/255
  await setFx(id, fx, { fkAlpha: 0, fkLum: 1, mFlicker: 0.6 })
  let alphaOff = 0
  let lumLo = 9, lumHi = 0
  for (const n of [0, 7, 13, 22]) {
    await ev(() => window.__editor.getState().setProject({ background: '#000000' }))
    await snap('lb', n)
    await ev(() => window.__editor.getState().setProject({ background: '#ffffff' }))
    await snap('lw', n)
    const r = await ev(() => {
      const B = window.__snaps.lb, Wt = window.__snaps.lw
      let off = 0, lo = 9, hi = 0
      for (let y = 20; y < B.H; y += 20) for (let x = 20; x < B.W; x += 20) {
        const i = ((B.H - 1 - y) * B.W + x) * 4
        off = Math.max(off, Math.abs(Wt.data[i] - B.data[i]))
        lo = Math.min(lo, B.data[i] / 200); hi = Math.max(hi, B.data[i] / 200)
      }
      return { off, lo, hi }
    })
    alphaOff = Math.max(alphaOff, r.off)
    lumLo = Math.min(lumLo, r.lo)
    lumHi = Math.max(lumHi, r.hi)
  }
  ok(alphaOff <= 1, `«Мерцает яркость»: альфа неизменна (кадр на чёрном и на белом одинаков до ${alphaOff})`)
  ok(lumLo < 0.55 && lumLo >= 0.38 && lumHi > 1.15, `яркость ходит: ${lumLo.toFixed(2)}…${lumHi.toFixed(2)} при пределах 0,4…1,6 (и не выше белого)`)
  await ev(() => window.__editor.getState().setProject({ background: '#000000' }))

  // Два цвета: цвет на отрезке между ними
  const c1 = [1, 0.6, 0.1, 1]
  const c2 = [0.1, 0.3, 0.9, 1]
  await setFx(id, fx, { color: 2, c1, c2, fkLum: 0, fkHue: 1, mFlicker: 1 })
  let off = 0
  for (const n of [0, 5, 11]) {
    await snap('duo', n)
    off = Math.max(off, await ev(({ c1, c2 }) => {
      const { data, W, H } = window.__snaps.duo
      const A = c1.map((v) => v * 255), B = c2.map((v) => v * 255)
      let worst = 0
      for (let y = 20; y < H; y += 20) for (let x = 20; x < W; x += 20) {
        const i = ((H - 1 - y) * W + x) * 4
        const p = [data[i], data[i + 1], data[i + 2]]
        // Расстояние до отрезка AB
        const ab = [0, 1, 2].map((k) => B[k] - A[k])
        const t = Math.min(1, Math.max(0, [0, 1, 2].reduce((s, k) => s + (p[k] - A[k]) * ab[k], 0) / [0, 1, 2].reduce((s, k) => s + ab[k] * ab[k], 0)))
        worst = Math.max(worst, Math.hypot(...[0, 1, 2].map((k) => p[k] - (A[k] + t * ab[k]))))
      }
      return worst
    }, { c1, c2 }))
  }
  ok(off <= 2, `два цвета с «Мерцает оттенок»: цвета на отрезке между ними, отклонение ${off.toFixed(2)}`)
  await setFx(id, fx, { mFlicker: 0 })
  const calm = await runsOver([0, 1, 7, 20])
  await snap('calm0', 0)
  await snap('calm9', 9)
  ok(calm.at(-1) === 0 && (await diff('calm0', 'calm9')).cnt === 0, `мерцание 0: кадры до байта одинаковы, кэш не пересчитывается: ${calm}`)
}

// ---------------------------------------------------------------------------------------------
section('Движение: сдвиг и дрейф сетки, плавно на краю ячейки')
{
  // Горизонтальный градиент: граница ячейки видна как ступень яркости
  const file = png(path.join(OUT, 'v2-e2-ramp.png'), 640, 360, (x) => [Math.round((x / 639) * 255), 0, 0, 255])
  await reset()
  const id = await imageLayer(file)
  const fx = await addFx(id)
  const edgeAt = (name) => ev((name) => {
    const { data, W, H } = window.__snaps[name]
    const r = (x) => data[((H - 1 - 100) * W + x) * 4]
    // Ступени: сетка 40 от центра, ячейка 0 — от 300 до 340. Ищем полууровень между ячейками, первый правее 290
    let best = null
    for (let x = 290; x < 380; x++) {
      const a = r(x - 3), b = r(x + 3)
      if (b - a > 8) {
        const mid = (a + b) / 2
        for (let k = x - 3; k < x + 3; k++) if (r(k) <= mid && r(k + 1) > mid) best = k + (mid - r(k)) / (r(k + 1) - r(k)) + 0.5
        break
      }
    }
    return best
  }, name)
  await setFx(id, fx, { size: 40 })
  await snap('e0')
  const e0 = await edgeAt('e0')
  ok(Math.abs(e0 - 300) <= 0.5, `край ячейки без сдвига на x = 300 (ячейка 0 — на центре слоя): ${e0?.toFixed(2)}`)
  await setFx(id, fx, { mX: 7 })
  await snap('e7')
  const e7 = await edgeAt('e7')
  ok(Math.abs(e7 - 307) <= 0.5, `сдвиг 7: край на 307: ${e7?.toFixed(2)}`)
  await setFx(id, fx, { mX: 0, mDriftX: 3 })
  // 3 ед./с при 30 к/с — 0,1 px за кадр: пиксель на краю меняет яркость понемногу, без скачка на целый пиксель
  const vals = []
  for (let n = 0; n <= 30; n++) {
    await snap('slow', n)
    vals.push((await px('slow', 300, 100))[0])
  }
  const steps = vals.slice(1).map((v, i) => Math.abs(v - vals[i]))
  const left = (await px('e0', 290, 100))[0]
  const right = (await px('e0', 310, 100))[0]
  const jump = Math.abs(right - left)
  ok(Math.max(...steps) <= jump * 0.2 + 1 && vals[0] !== vals[30], `медленный дрейф: пиксель на краю ${vals[0]} → ${vals[30]} шагами до ${Math.max(...steps)} уровней при ступени ${jump}`)
  await snap('d30', 30)
  const e30 = await edgeAt('d30')
  ok(Math.abs(e30 - 303) <= 0.5, `дрейф 3 ед./с за секунду — край на 303: ${e30?.toFixed(2)}`)
}

// ---------------------------------------------------------------------------------------------
section('Детерминированность, разрез, перезагрузка, экспорт, варианты')
{
  await reset()
  const id = await centered(80, 80)
  const fx = await addFx(id)
  await setFx(id, fx, { size: 14, gap: 0.12, round: 0.15, scatter: 0.4, dropout: 0.25, mFlicker: 0.8, mFlickerRate: 5, hueVar: 0.2, mDriftX: 6 })
  await setProp(id, fxp(fx, 'size'), 14, [[0, 10], [80, 24]])
  await setProp(id, fxp(fx, 'c1'), [1, 1, 1, 1], [[0, [1, 0.5, 0.2, 1]], [80, [0.2, 0.6, 1, 1]]])
  await setFx(id, fx, { color: 1 })
  for (const n of [12, 44, 59, 60, 61]) await snap(`d${n}`, n)
  await snap('d44b', 44)
  await snap('far', 100)
  await snap('d44c', 44)
  ok((await diff('d44', 'd44b')).cnt === 0 && (await diff('d44', 'd44c')).cnt === 0, 'кадр дважды и после прыжка: до байта')
  const before = await ev(async () => Array.from((await window.__frame.framePixels(44)).data))
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__keys && !!window.__frame && !!window.__persist && !!document.querySelector('header'), undefined, { timeout: 30000 })
  await wait(500)
  const back = await ev(async () => Array.from((await window.__frame.framePixels(44)).data))
  let rd = 0
  for (let i = 0; i < before.length; i++) if (before[i] !== back[i]) rd++
  ok(back.length === before.length && rd === 0, `после перезагрузки кадр 44 тот же до байта: ${rd}`)

  // Перезагрузка стёрла снимки страницы: кадры целого клипа заново
  for (const n of [44, 59, 60, 61]) await snap(`d${n}`, n)
  await ev((id) => window.__cuts.splitAt(2, id), id)
  let cut = 0
  for (const n of [44, 59, 60, 61]) {
    await snap(`c${n}`, n)
    cut += (await diff(`d${n}`, `c${n}`)).cnt
  }
  ok(cut === 0, `разрез на 2 с: кадры по обе стороны те же до байта: ${cut}`)
  // Экспорт: кадры до кодирования против превью, с ключами на размере и цвете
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
  ok(r.every((x) => !x.missing && x.cnt === 0), `экспорт с ключами размера и цвета совпал с превью до байта: ${JSON.stringify(r)}`)

  // Готовые варианты в списке «Пресет», одним шагом отмены
  await reset()
  const cid = await centered(80, 80)
  await wait(320)
  await ev((id) => window.__editor.getState().setSelection([id]), cid)
  const pfx = await addFx(cid)
  await wait(400)
  const sel = page.locator(`[data-fx-preset="${pfx}"]`)
  const labels = await sel.locator('option').allTextContents()
  ok(['Мозаика', 'Подложка', 'Декор', 'Экран'].every((l) => labels.includes(l)), `варианты: ${labels}`)
  await sel.selectOption({ label: 'Мозаика' })
  await wait(400)
  await sel.selectOption({ label: 'Экран' })
  await wait(400)
  const v = await ev(({ id, fx }) => Object.fromEntries(['size', 'gap', 'round', 'scatter'].map((k) => [k, window.__editor.getState().clips.find((c) => c.id === id).props[`fx:pixels:${fx}.${k}`].v])), { id: cid, fx: pfx })
  ok(v.size === 8 && v.gap === 0.25 && v.round === 1 && v.scatter === 0, `«Экран» ставит значения: ${JSON.stringify(v)}`)
  await page.keyboard.press('Meta+KeyZ')
  await wait(300)
  const u = await ev(({ id, fx }) => Object.fromEntries(['size', 'gap', 'round'].map((k) => [k, window.__editor.getState().clips.find((c) => c.id === id).props[`fx:pixels:${fx}.${k}`].v])), { id: cid, fx: pfx })
  ok(u.size === 40 && u.gap === 0 && u.round === 0, `один ⌘Z возвращает «Мозаику»: ${JSON.stringify(u)}`)
}

// ---------------------------------------------------------------------------------------------
section('Текст с «Пикселями» как маска по слою')
{
  await reset()
  const file = png(path.join(OUT, 'v2-e2-ramp2.png'), 640, 360, (x, y) => [Math.round((x / 639) * 255), Math.round((y / 359) * 255), 120, 255])
  const bg = await imageLayer(file)
  const txt = await ev(() => {
    const S = window.__editor
    S.getState().addText({ name: 'Текст', text: 'ПИКСЕЛИ', duration: 4 }, { position: [320, 180, 0], fontSize: 120, textColor: [1, 1, 1, 1] })
    const c = S.getState().clips.at(-1)
    S.getState().setSelection([])
    return c.id
  })
  // Отладочный рендер кадров кэширует растр текста и не ждёт шрифт: первый кадр до загрузки остался бы запасным шрифтом
  await wait(300)
  await ev(() => document.fonts.ready)
  const fx = await addFx(txt)
  // Мерцает только прозрачность: тогда яркость белых букв на чёрном — ровно альфа маски
  await setFx(txt, fx, { size: 12, mFlicker: 0.7, mFlickerRate: 4, gap: 0.1, fkLum: 0 })
  // Сама маска: текст с эффектом на чёрном. Фон без текста
  await ev((bg) => window.__editor.getState().updateClip(bg, { hidden: true }), bg)
  await snap('matte-src', 8)
  await ev(({ bg, txt }) => {
    window.__editor.getState().updateClip(bg, { hidden: false })
    window.__editor.getState().updateClip(txt, { hidden: true })
  }, { bg, txt })
  await snap('plain', 8)
  await ev((txt) => window.__editor.getState().updateClip(txt, { hidden: false }), txt)
  await ev(({ bg, txt }) => {
    const S = window.__editor
    const track = S.getState().clips.find((c) => c.id === txt).track
    return window.__layerMasks.setMatte([bg], track, {})
  }, { bg, txt })
  await snap('matted', 8)
  const err = await ev(() => {
    const M = window.__snaps['matte-src'], P = window.__snaps.plain, R = window.__snaps.matted
    let worst = 0, lit = 0
    for (let i = 0; i < M.data.length; i += 4) {
      const a = M.data[i] / 255
      if (a > 0.5) lit++
      for (let ch = 0; ch < 3; ch++) worst = Math.max(worst, Math.abs(R.data[i + ch] - P.data[i + ch] * a))
    }
    return { worst, lit }
  })
  ok(err.lit > 2000 && err.worst <= 3, `видео видно сквозь мерцающие пиксели букв: кадр = фон · альфа маски, отклонение ${err.worst} (${err.lit} пикселей)`)
  const file2 = await exportTo(page, 'v2-e2-matte')
  const a = path.join(OUT, 'v2-e2-matte-8.png')
  const b = path.join(OUT, 'v2-e2-matte-frame-8.png')
  exportFrame(file2, 8, a)
  await hookPng(page, 8, b)
  const db = psnrOf(a, b)
  ok(db > 34, `экспорт маски по слою равен превью: PSNR ${db.toFixed(1)} дБ`)
}

// ---------------------------------------------------------------------------------------------
section('Видео, группа, корректирующий, виньетка, маска эффекта, превью ¼')
{
  await reset([640, 360])
  await importFile(page, path.join(FIX, 'test.mp4'), 1)
  const vid = await ev(() => window.__editor.getState().clips.find((c) => c.kind === 'video').id)
  const fx = await addFx(vid)
  await setFx(vid, fx, { size: 16 })
  await snap('video', 10)
  const vs = await ev(() => {
    const { data } = window.__snaps.video
    let s = 0
    for (let i = 0; i < data.length; i += 4) s += data[i] + data[i + 1] + data[i + 2]
    return s
  })
  ok(vs > 0, 'видео с пикселями рисуется')
  await ev(() => window.__editor.getState().setSelection([]))

  await reset()
  await rect([128, 128, 128])
  const r2 = await rect([30, 200, 90], { rect: [100, 60, 200, 120] })
  await snap('under')
  const adj = await ev(() => {
    const S = window.__editor
    const c = window.__project.newAdjustClip(S.getState().project, 0, { duration: 4 })
    S.getState().addClip(c)
    S.getState().setSelection([])
    return c.id
  })
  const afx = await addFx(adj)
  await setFx(adj, afx, { size: 40 })
  await snap('adj')
  // Корректирующий: сетка от центра кадра. Ячейка (−5..−4 по x от центра) целиком в зелёном прямоугольнике — его цвет
  const g = await px('adj', 140, 100)
  ok(Math.abs(g[1] - 200) <= 2 && Math.abs(g[0] - 30) <= 2, `корректирующий слой: ячейка внутри прямоугольника — его цвет ${g}`)
  // Ячейка 140…180 × 160…200 наполовину в прямоугольнике (низ на 180): среднее зелёного и серого
  const edge = await px('adj', 150, 185)
  ok(Math.max(...edge.map((v, i) => Math.abs(v - ([30, 200, 90][i] + 128) / 2))) <= 2, `ячейка на краю прямоугольника — среднее: ${edge}`)

  // Виньетка: в середине действует, у края — нет. Маска эффекта: снаружи кадр до байта
  await setFx(adj, afx, { vignette: 1 })
  await snap('vig')
  const mid = await px('vig', 330, 190)
  const midAdj = await px('adj', 330, 190)
  ok(Math.max(...mid.map((v, i) => Math.abs(v - midAdj[i]))) <= 30, `виньетка: в середине эффект почти целиком ${mid} ~ ${midAdj}`)
  await setFx(adj, afx, { vignette: 0 })
  const maskId = await ev(({ adj, fx }) => window.__layerMasks.addMask(adj, 'rect', { w: 640, h: 360 }, fx), { adj, fx: afx })
  await setProp(adj, `mask:${maskId}.size`, [300, 200, 0])
  await snap('masked')
  const outside = await ev(() => {
    const M = window.__snaps.masked, U = window.__snaps.under, A = window.__snaps.adj
    // Пиксели, где кадр с маской отличается и от «без эффекта», и от «с эффектом», — переход маски; снаружи должно быть до байта как без эффекта
    let same = 0, asFx = 0
    for (let i = 0; i < M.data.length; i += 4) {
      if (M.data[i] === U.data[i] && M.data[i + 1] === U.data[i + 1]) same++
      else if (M.data[i] === A.data[i] && M.data[i + 1] === A.data[i + 1]) asFx++
    }
    return { same, asFx, total: M.data.length / 4 }
  })
  ok(outside.same > outside.total * 0.2 && outside.asFx > outside.total * 0.05, `маска эффекта: снаружи кадр без эффекта до байта (${outside.same}), внутри — эффект (${outside.asFx})`)

  // Группа
  await reset()
  const gid = await centered(80, 80, [255, 200, 40])
  const gfx = await addFx(gid)
  await setFx(gid, gfx, { size: 20 })
  await snap('solo')
  await ev((id) => window.__editor.getState().setSelection([id]), gid)
  await ev(() => window.__groups.groupSelection())
  await snap('grouped')
  ok((await diff('solo', 'grouped')).cnt === 0, 'слой с пикселями в папке: кадр тот же до байта')

  // Превью ¼: средняя яркость близка к полной
  await reset([1280, 720])
  const big = await rect([255, 255, 255], { rect: [240, 160, 800, 400] })
  const bfx = await addFx(big)
  await setFx(big, bfx, { size: 3, gap: 0.3 })
  const meanOf = (scale) => ev(async (scale) => {
    const S = window.__editor
    const P = S.getState().project
    const comp = window.__comp
    const W = Math.round(P.width * scale), H = Math.round(P.height * scale)
    const { data } = await (async () => {
      S.getState().setProject({ quality: scale })
      const r = await window.__frame.framePixels(0)
      S.getState().setProject({ quality: 1 })
      return r
    })()
    let s = 0
    for (let i = 0; i < data.length; i += 4) s += data[i]
    return s / (data.length / 4)
  }, scale)
  const full = await meanOf(1)
  const quarter = await meanOf(0.25)
  ok(Math.abs(quarter / full - 1) < 0.04, `качество ¼: средняя яркость ${quarter.toFixed(2)} при полной ${full.toFixed(2)}`)
}

// ---------------------------------------------------------------------------------------------
section('Быстродействие: 4K, размер 2')
{
  await reset([1920, 1080], { quality: 2 })
  await rect([120, 140, 200])
  const id = await rect([255, 220, 120], { rect: [300, 200, 1300, 700] })
  const fx = await addFx(id)
  await setFx(id, fx, { size: 2, mFlicker: 0.5, mFlickerRate: 8 })
  // Кадр 4K подряд с разным временем: мерцание пересчитывает цепочку на каждом. Чтение одного пикселя ждёт конца работы видеокарты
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
    const runs0 = comp.stats.fxRuns
    const t0 = performance.now()
    const N = 30
    for (let n = 1; n <= N; n++) one(n)
    return { ms: (performance.now() - t0) / N, runs: comp.stats.fxRuns - runs0 }
  })
  ok(ms.runs === 30, `кадр 4K с «Пикселями» размера 2 и мерцанием: ${ms.ms.toFixed(1)} мс (${(1000 / ms.ms).toFixed(0)} к/с), цепочка считалась ${ms.runs} раз`)
}

// ---------------------------------------------------------------------------------------------
section('Глазами: декор, подложка, мозаика, экран')
{
  const strip = async (name, x0, y0, w, h, frames) => {
    const b64 = await ev(async ({ x0, y0, w, h, frames }) => {
      const cv = new OffscreenCanvas(w * 4, h * Math.ceil(frames.length / 4))
      const g = cv.getContext('2d')
      for (let k = 0; k < frames.length; k++) {
        const { data, W, H } = await window.__frame.framePixels(frames[k])
        const img = new ImageData(w, h)
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const i = ((H - 1 - (y0 + y)) * W + x0 + x) * 4
          img.data.set(data.subarray(i, i + 4), (y * w + x) * 4)
        }
        g.putImageData(img, (k % 4) * w, Math.floor(k / 4) * h)
      }
      const blob = await cv.convertToBlob({ type: 'image/png' })
      const buf = new Uint8Array(await blob.arrayBuffer())
      let bin = ''
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
      return btoa(bin)
    }, { x0, y0, w, h, frames })
    fs.writeFileSync(path.join(OUT, `v2-e2-${name}.png`), Buffer.from(b64, 'base64'))
  }
  // 1. Маленький шейп 40×40, «Декор», большой размер
  await reset([1080, 1080], { background: '#0b0d14' })
  const id = await centered(40, 40, [255, 120, 60])
  const fx = await addFx(id)
  await ev(({ id, fx }) => window.__effects.applyFxPreset(id, fx, 2), { id, fx })
  await setFx(id, fx, { size: 14, color: 0 })
  await strip('decor', 440, 440, 200, 200, [...Array(12).keys()])
  await setFx(id, fx, { size: 9, scatter: 1.2, dropout: 0.15, hueVar: 0.15, lumVar: 0.3, mDriftY: -6 })
  await strip('decor-wide', 390, 390, 300, 300, [...Array(12).keys()].map((n) => n * 2))
  const file = await exportTo(page, 'v2-e2-decor')
  ok(fs.statSync(file).size > 5000, 'экспорт декора записан')
  // 2. Подложка: фото с эффектом, сверху белый текст
  await reset([1920, 1080])
  await importFile(page, path.join(FIX, 'photo.jpg'), 1)
  const ph = await ev(() => window.__editor.getState().clips[0].id)
  const pfx = await addFx(ph)
  await ev(({ id, fx }) => window.__effects.applyFxPreset(id, fx, 1), { id: ph, fx: pfx })
  await ev(() => {
    const S = window.__editor
    S.getState().addText({ name: 'Текст', text: 'Подложка', duration: 4 }, { position: [960, 540, 0], fontSize: 180, textColor: [1, 1, 1, 1] })
    S.getState().setSelection([])
  })
  await hookPng(page, 6, path.join(OUT, 'v2-e2-backing.png'))
  // 3. Мозаика 12, 40, 120
  await ev(() => {
    const S = window.__editor
    S.getState().updateClip(S.getState().clips.at(-1).id, { hidden: true })
  })
  await ev(({ id, fx }) => window.__effects.applyFxPreset(id, fx, 0), { id: ph, fx: pfx })
  for (const size of [12, 40, 120]) {
    await setProp(ph, fxp(pfx, 'size'), size)
    await hookPng(page, 0, path.join(OUT, `v2-e2-mosaic-${size}.png`))
  }
  // 4. Экран
  await ev(({ id, fx }) => window.__effects.applyFxPreset(id, fx, 3), { id: ph, fx: pfx })
  await hookPng(page, 0, path.join(OUT, 'v2-e2-screen.png'))
  await ev((id) => window.__editor.getState().setSelection([id]), ph)
  await wait(400)
  await shot('v2-e2-editor')
  const card = page.locator(`[data-effect="${pfx}"]`)
  await card.scrollIntoViewIfNeeded()
  await card.screenshot({ path: path.join(OUT, 'v2-e2-card.png') })
}

ok(errors.length === 0, `ошибок в консоли нет: ${errors.length} ${errors.slice(0, 3).join(' | ')}`)
await app.close()
finish()
