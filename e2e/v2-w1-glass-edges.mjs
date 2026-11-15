// W1: запас за кадром у папки, корректирующего и фона; правило «За краем»; стекло у краёв кадра, на весь экран и в своей области корректирующего.
// Старый код для сверки до байта запускается автоматически на закреплённом коммите перед W1; W1_BASE оставлен для ручного сравнения.
import { referenceServer } from './reference-server.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { exportTo, finish, FIX, importFile, ok, open, OUT, section } from './lib.mjs'

let reference = null
const baselineUrl = async () => {
  if (process.env.W1_BASE) return `http://localhost:${process.env.W1_BASE}/`
  reference = await referenceServer('f2ed79634417137927e699fd17f9affcbc5ed12b')
  return reference.url
}
const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 120) => page.waitForTimeout(ms)

// ---------- помощники, общие для этого и старого кода ----------
const helpers = (p) => {
  const e = (fn, arg) => p.evaluate(fn, arg)
  return {
    reset: (size, background = '#000000', extra = {}) => e(({ size, background, extra }) => {
      window.__playback.pause()
      window.__editor.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, fxEdit: null, maskSel: null, range: null, graphOpen: false, graphFocus: null, stageView: { scale: null, ox: 0, oy: 0 } })
      window.__editor.getState().setProject({ width: size[0], height: size[1], fps: 30, quality: 1, background, motionBlur: false, ...extra })
      window.__playback.seek(0)
    }, { size, background, extra }),
    shape: (values = {}, extra = {}) => e(({ values, extra }) => {
      const S = window.__editor, P = S.getState().project
      const c = window.__project.newShapeClip(P, 0, { duration: 4, ...extra }, { radius: 0, size: [320, 200, 0], fill: [1, 1, 1, 1], strokeWidth: 0, ...values })
      S.getState().setSelection([]); S.getState().addClip(c); S.getState().setSelection([])
      return c.id
    }, { values, extra }),
    image: async (file, scale = 1, pos = null) => {
      const count = await e(() => window.__editor.getState().clips.length)
      await importFile(p, file, count + 1)
      return e(({ scale, pos }) => {
        const S = window.__editor, c = S.getState().clips.at(-1), P = S.getState().project
        window.__keys.writeProp(c.id, 'scale', [scale, scale, 1])
        window.__keys.writeProp(c.id, 'position', pos ? [pos[0], pos[1], 0] : [P.width / 2, P.height / 2, 0])
        S.getState().updateClip(c.id, { duration: 4 }); S.getState().setSelection([])
        return c.id
      }, { scale, pos })
    },
    /** Масштаб, при котором пиксель картинки — единица проекта: медиа при scale = 1 вписано в кадр */
    unit: (w, h) => e(({ w, h }) => { const P = window.__editor.getState().project; return 1 / Math.min(P.width / w, P.height / h) }, { w, h }),
    patch: (id, q) => e(({ id, q }) => window.__editor.getState().updateClip(id, q), { id, q }),
    prop: (id, key, v, keys = []) => e(({ id, key, v, keys }) => {
      const S = window.__editor, c = S.getState().clips.find((c) => c.id === id)
      S.getState().updateClip(id, { props: { ...c.props, [key]: { v, keys: keys.map(([f, val], i) => ({ id: `${key}${i}`, f, v: val, ease: { kind: 'linear' } })) } } })
    }, { id, key, v, keys }),
    fx: async (id, type, values = {}) => {
      const fid = await e(({ id, type }) => window.__effects.addEffect(id, type), { id, type })
      await e(({ id, type, fid, values }) => {
        const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), props = { ...c.props }
        for (const [k, v] of Object.entries(values)) props[`fx:${type}:${fid}.${k}`] = { v, keys: [] }
        S.getState().updateClip(id, { props })
      }, { id, type, fid, values })
      return fid
    },
    adjust: () => e(() => {
      const S = window.__editor, c = window.__project.newAdjustClip(S.getState().project, 0, { duration: 4 })
      S.getState().setSelection([]); S.getState().addClip(c); S.getState().setSelection([])
      return c.id
    }),
    mask: (id, kind, w = 400, h = 300) => e(({ id, kind, w, h }) => window.__layerMasks.addMask(id, kind, { w, h }), { id, kind, w, h }),
    group: (ids) => e((ids) => { window.__editor.getState().setSelection(ids); const g = window.__groups.groupSelection(); window.__editor.getState().setSelection([]); return g }, ids),
    /** Проверочный эффект: сдвиг на by пикселей цели влево точной выборкой, запас need. Шейдер работает и при by = 0 */
    shiftFx: () => e(() => {
      if (window.__fx.EFFECTS.some((d) => d.type === 'w1shift')) return
      window.__fx.EFFECTS.push({
        type: 'w1shift', name: 'Сдвиг W1', category: 'Стилизация',
        params: [{ key: 'by', label: 'Сдвиг', type: 'number', def: 0 }, { key: 'need', label: 'Запас', type: 'number', def: 0 }],
        overscan: (v) => v.need,
        render: (ctx, input, v) => ctx.pass(`uniform sampler2D uInput; uniform float uBy;
          void main() { ivec2 p = ivec2(gl_FragCoord.xy) + ivec2(int(uBy), 0); ivec2 s = textureSize(uInput, 0);
            o = p.x < 0 || p.x >= s.x ? vec4(0.0) : texelFetch(uInput, p, 0); }`, { uInput: input, uBy: v.by }),
      })
    }),
    hash: (n = 0) => e(async (n) => {
      const { data } = await window.__frame.framePixels(n)
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).join(',')
    }, n),
  }
}
const H = helpers(page)
const { reset, shape, image, unit, patch, prop, fx, adjust, group, shiftFx, hash } = H
const snap = (name, n = 0) => ev(async ({ name, n }) => { window.__snaps ??= {}; window.__snaps[name] = await window.__frame.framePixels(n) }, { name, n })
/** Пиксель снимка: x, y сверху вниз */
const pixel = (name, x, y) => ev(({ name, x, y }) => {
  const { data, W, H } = window.__snaps[name], i = ((H - 1 - y) * W + x) * 4
  return Array.from(data.slice(i, i + 4))
}, { name, x, y })
const row = (name, y, x0, x1, k = 0) => ev(({ name, y, x0, x1, k }) => {
  const { data, W, H } = window.__snaps[name], out = []
  for (let x = x0; x < x1; x++) out.push(data[((H - 1 - y) * W + x) * 4 + k])
  return out
}, { name, y, x0, x1, k })
const diff = (a, b) => ev(({ a, b }) => {
  const A = window.__snaps[a].data, B = window.__snaps[b].data
  let max = 0, count = 0
  for (let i = 0; i < A.length; i++) { const d = Math.abs(A[i] - B[i]); max = Math.max(max, d); if (d) count++ }
  return { max, count }
}, { a, b })
/** Снимок a против участка снимка b со сдвигом (dx, dy): доля пикселей, отличающихся больше чем на eps, и наибольшая разница */
const crop = (a, b, dx, dy, eps = 1) => ev(({ a, b, dx, dy, eps }) => {
  const A = window.__snaps[a], B = window.__snaps[b]
  let bad = 0, max = 0
  for (let y = 0; y < A.H; y++) for (let x = 0; x < A.W; x++) {
    const i = ((A.H - 1 - y) * A.W + x) * 4, j = ((B.H - 1 - (y + dy)) * B.W + x + dx) * 4
    let d = 0
    for (let k = 0; k < 4; k++) d = Math.max(d, Math.abs(A.data[i + k] - B.data[j + k]))
    max = Math.max(max, d)
    if (d > eps) bad++
  }
  return { bad: bad / (A.W * A.H), max }
}, { a, b, dx, dy, eps })
const views = () => ev(() => [...(window.__frame.frameStats()?.views ?? [])])
const png = async (name, n = 0) => fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(await ev((n) => window.__frame.framePng(n), n), 'base64'))
// Всё выключено: стекло ничего не делает. Проверка включает по одной вещи
const QUIET = { edge: 0, refraction: 0, lens: 0, frost: 0, dispersion: 0, rim: 0, volume: 0, spec: 0, irid: 0, sheen: 0, tintAmount: 0, saturation: 1, brightness: 0, shadow: 0 }

// ---------- картинки для проверки ----------
// Сетка 32 px поверх фото: ядро 1280×720, вокруг — его зеркало по центрам крайних пикселей до 2560×1504.
// Ядро — кадр A (1280×720), вся картинка — кадр B: в B за краем A настоящая картинка совпадает с правилом «Отразить» в A.
// Стороны B кратны 32: размытие пирамидой в самом B без сдвига на долю текселя, иначе опорный кадр сам неточен
const GRID_H = 1504
const GRID = path.join(FIX, 'w1-grid-1504.png')
const RAMP2 = path.join(FIX, 'w1-ramp.png')
const photo = path.join(FIX, 'photo.jpg')
if (!fs.existsSync(GRID) || !fs.existsSync(RAMP2)) {
  const made = await ev(async (jpg) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${jpg}`)).blob())
    const core = new OffscreenCanvas(1280, 720), g = core.getContext('2d')
    g.drawImage(bmp, 0, 0, 1280, 720)
    g.fillStyle = 'rgba(255,255,255,0.85)'
    for (let x = 16; x < 1280; x += 32) g.fillRect(x, 0, 1, 720)
    for (let y = 16; y < 720; y += 32) g.fillRect(0, y, 1280, 1)
    const src = g.getImageData(0, 0, 1280, 720).data
    const W = 2560, Hh = 1504, out = new ImageData(W, Hh)
    const fold = (a, n) => (a < 0 ? -a : a >= n ? 2 * (n - 1) - a : a)
    for (let Y = 0; Y < Hh; Y++) for (let X = 0; X < W; X++) {
      const i = (fold(Y - 384, 720) * 1280 + fold(X - 640, 1280)) * 4, j = (Y * W + X) * 4
      out.data.set(src.subarray(i, i + 4), j)
      out.data[j + 3] = 255
    }
    const big = new OffscreenCanvas(W, Hh)
    big.getContext('2d').putImageData(out, 0, 0)
    // Клин: пиксель x — min(255, 2x), все соседние столбцы у края разные
    const r = new OffscreenCanvas(640, 360), rg = r.getContext('2d'), rd = rg.createImageData(640, 360)
    for (let y = 0; y < 360; y++) for (let x = 0; x < 640; x++) { const v = Math.min(255, 2 * x), i = (y * 640 + x) * 4; rd.data[i] = rd.data[i + 1] = rd.data[i + 2] = v; rd.data[i + 3] = 255 }
    rg.putImageData(rd, 0, 0)
    const b64 = async (c) => { const buf = await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer(); let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s) }
    return [await b64(big), await b64(r)]
  }, fs.readFileSync(photo).toString('base64'))
  fs.writeFileSync(GRID, Buffer.from(made[0], 'base64'))
  fs.writeFileSync(RAMP2, Buffer.from(made[1], 'base64'))
}

let baseApp = null
try {
section('Запас за кадром у папки: кадр прежний, видно содержимое за кадром')
await shiftFx()
// Папка: фото шире кадра, повёрнутая в 3D фигура с маской, фигура со смазом; у папки своя маска
const folderScene = async (h, need, by = 0) => {
  await h.reset([1280, 720], '#000000', { motionBlur: true, shutterAngle: 180 })
  await h.shiftFx()
  const bg = await h.image(photo, 1.2)
  const card = await h.shape({ size: [300, 200, 0], radius: 30, fill: [0.9, 0.3, 0.2, 1], position: [1180, 200, 0], rotation: [0, 38, 12] })
  const mover = await h.shape({ size: [160, 160, 0], radius: 80, fill: [0.2, 0.6, 1, 1], position: [200, 520, 0] }, { motionBlur: true })
  await h.prop(mover, 'position', [200, 520, 0], [[0, [100, 520, 0]], [30, [500, 560, 0]]])
  await h.mask(card, 'ellipse', 300, 200)
  const g = await h.group([bg, card, mover])
  await h.mask(g, 'rect', 1280, 720)
  await h.fx(g, 'w1shift', { by, need })
  return { g, bg, card, mover }
}
await folderScene(H, 0)
const plain = await hash(6)
const noViews = await views()
await folderScene(H, 200)
const wide = await hash(6)
const wideViews = await views()
ok(noViews.length === 0 && wideViews.length === 1, `запас 200 px даёт окно шире кадра: ${wideViews.join(' ')}, без запаса окна нет`)
ok(wide === plain, 'папка с фото, 3D-фигурой с маской, смазом и маской папки: нейтральный эффект с запасом 200 px — кадр до байта как без запаса')
// Фото 1,2 от вписанного: за кадром (1,2·вписанный − кадр)/2 с каждой стороны, плюс пара пикселей и до кратного 32
const over = await ev(() => { const S = window.__editor.getState(), c = S.clips.find((c) => c.kind === 'image'), a = S.assets[c.assetId], k = Math.min(1280 / a.width, 720 / a.height); return [(a.width * k * 1.2 - 1280) / 2, (a.height * k * 1.2 - 720) / 2] })
const want = over.map((o) => Math.ceil(Math.min(200, o + 2) / 32) * 32)
ok(wideViews[0] === `${1280 + 2 * want[0]}x${720 + 2 * want[1]}+${want[0]}+${want[1]}`, `запас не дальше содержимого (фото за кадром на ${over.map((o) => o.toFixed(0)).join('×')} px), кратен 32: ${wideViews[0]}`)
await png('w1-folder-scene', 6)

// Старый код: та же папка без запаса
baseApp = await open({ viewport: { width: 1512, height: 1100 }, url: await baselineUrl() })
const B = helpers(baseApp.page)
await folderScene(B, 0)
ok((await B.hash(6)) === plain, 'та же папка без запаса — до байта как в коде до этапа')

// Картинка в папке наполовину за правым краем; эффект сдвигает всё на 100 px влево: видна её настоящая часть из-за кадра
const shifted = async (x, by, need) => {
  await reset([1280, 720])
  await shiftFx()
  const pic = await image(photo, 0.5, [x, 360])
  const g = await group([pic])
  await fx(g, 'w1shift', { by, need })
}
await shifted(1180, 100, 100)
await snap('seen')
await shifted(1080, 0, 0)
await snap('moved')
let d = await diff('seen', 'moved')
ok(d.max <= 1, `сдвиг на 100 px показывает картинку из-за кадра: против той же картинки, сдвинутой вручную, наибольшая разница ${d.max} (±1 уровень)`)
await shifted(1180, 100, 0)
await snap('clipped')
const edgeCol = await row('clipped', 300, 1185, 1280)
ok(edgeCol.every((v) => v === 0), 'без запаса справа пусто: за кадром эффекту нечего показать')

section('Независимость стекла от края кадра')
// A: кадр 1280×720. B: кадр 2560×1504, кадр A в нём со сдвигом (640, 384), вокруг — зеркало, то есть ровно правило «Отразить» A
const sceneA = async (h, values, glassValues = {}, quiet = false) => {
  await h.reset([1280, 720])
  await h.image(GRID, await h.unit(2560, GRID_H), [640, 368])
  const id = await h.shape(values)
  await h.fx(id, 'glass', { ...(quiet ? QUIET : {}), ...glassValues })
  return id
}
const sceneB = async (h, values, glassValues = {}, quiet = false) => {
  await h.reset([2560, GRID_H])
  await h.image(GRID, 1, [1280, GRID_H / 2])
  const id = await h.shape({ ...values, position: [values.position[0] + 640, values.position[1] + 384, 0] })
  await h.fx(id, 'glass', { ...(quiet ? QUIET : {}), ...glassValues })
  return id
}
const independent = async (label, values, glassValues = {}, quiet = false) => {
  await sceneA(H, values, glassValues, quiet)
  await snap('A')
  const v = await views()
  await sceneB(H, values, glassValues, quiet)
  await snap('B')
  const c = await crop('A', 'B', 640, 384)
  ok(c.bad <= 0.001, `${label}: видимая часть равна участку большого кадра — ±1 уровень на ${((1 - c.bad) * 100).toFixed(3)}% пикселей, наибольшая разница ${c.max}; окно ${v.join(' ')}`)
  return c
}
const circleHalf = { size: [400, 400, 0], radius: 200, position: [0, 360, 0] }
await independent('круг 400 px наполовину за левым краем', circleHalf)
await independent('скруглённый прямоугольник за углом кадра', { size: [400, 260, 0], radius: 60, position: [50, 40, 0] })
// В старом коде то же сравнение расходится: форма обрезана краем кадра
await sceneA(B, circleHalf)
const oldA = await baseApp.page.evaluate(async () => { window.__snaps ??= {}; window.__snaps.A = await window.__frame.framePixels(0) })
await sceneB(B, circleHalf)
await baseApp.page.evaluate(async () => { window.__snaps.B = await window.__frame.framePixels(0) })
const oldCrop = await baseApp.page.evaluate(() => {
  const A = window.__snaps.A, Bs = window.__snaps.B
  let bad = 0
  for (let y = 0; y < A.H; y++) for (let x = 0; x < A.W; x++) {
    const i = ((A.H - 1 - y) * A.W + x) * 4, j = ((Bs.H - 1 - (y + 384)) * Bs.W + x + 640) * 4
    let dd = 0
    for (let k = 0; k < 4; k++) dd = Math.max(dd, Math.abs(A.data[i + k] - Bs.data[j + k]))
    if (dd > 1) bad++
  }
  return bad / (A.W * A.H)
})
void oldA
console.log(`  для сравнения, код до этапа: круг за краем расходится с большим кадром на ${(oldCrop * 100).toFixed(2)}% пикселей`)

section('Фигура на весь экран')
const full = { size: [1360, 800, 0], radius: 0, position: [640, 360, 0] }
await independent('прямоугольник шире кадра на 40 px с каждой стороны, край 30', full, { edge: 30 })
await sceneA(H, full, { edge: 30 })
await snap('fullGlass')
await reset([1280, 720])
await image(GRID, await unit(2560, GRID_H), [640, 368])
await snap('fullPlain')
const edgeShift = await ev(() => {
  const A = window.__snaps.fullGlass, P = window.__snaps.fullPlain
  let max = 0
  for (let y = 100; y < 620; y++) for (const x of [1, 3, 6, 1273, 1276, 1278]) {
    const i = ((A.H - 1 - y) * A.W + x) * 4
    max = Math.max(max, Math.abs(A.data[i] - P.data[i]))
  }
  return max
})
ok(edgeShift >= 20, `у краёв кадра стекло гнёт картинку: разница с кадром без стекла до ${edgeShift} уровней`)
const before = path.join(OUT, 'w1-before-full.png')
// Клин 640×360 из v2-glass: тексель i хранит floor(i·255/639). Отсчёт в точке P — линейная выборка между центрами текселей
const RAMP = path.join(FIX, 'glass-ramp.png')
if (!fs.existsSync(RAMP)) (await import('node:child_process')).execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', "nullsrc=s=640x360,format=rgb24,geq=r='X*255/639':g='X*255/639':b='X*255/639'", '-frames:v', '1', RAMP])
const texel = (i) => Math.floor((Math.min(639, Math.max(0, i)) * 255) / 639)
const ramp = (P) => { const q = P - 0.5, i = Math.floor(q); return texel(i) + (texel(i + 1) - texel(i)) * (q - i) }
await reset([640, 360])
await image(RAMP, 1)
await shape({ size: [4640, 4360, 0], position: [320, 180, 0] }).then((id) => fx(id, 'glass', { ...QUIET, edge: 30, refraction: 44, zoom: 2 }))
await snap('zoom')
const zr = await row('zoom', 180, 0, 640)
const zoomOff = []
for (let x = 0; x < 640; x += 37) {
  const want = ramp(320 + (x + 0.5 - 320) / 2)
  zoomOff.push(Math.abs(zr[x] - want))
}
// 0,5 px клина — 0,2 уровня: допуск ±1 уровень — округление и дизеринг выхода
ok(Math.max(...zoomOff) <= 1, `прямоугольник шире кадра на 2000 px: края нет, увеличение 200% по формуле, отклонение до ${Math.max(...zoomOff).toFixed(2)} уровня`)

section('За краем')
const beyond = async (mode) => {
  await reset([640, 360])
  await image(RAMP2, 1)
  const id = await shape({ size: [4640, 4360, 0], position: [320, 180, 0] })
  await fx(id, 'glass', { ...QUIET, offsetX: 50, outside: mode })
  await snap(`out${mode}`)
  return id
}
await beyond(0)
let r = await row('out0', 180, 0, 64)
// Смещение 50: пиксель x смотрит в x − 50. Отражение по центру крайнего пикселя: x − 50 → 50 − x, клин 2x
const mirrorErr = Math.max(...r.slice(0, 50).map((v, x) => Math.abs(v - 2 * (50 - x))))
ok(mirrorErr <= 1, `Отразить: луч за краем видит зеркальную точку, отклонение до ${mirrorErr} уровня`)
const steps = r.slice(30, 64).map((v, i, a) => (i ? Math.abs(v - a[i - 1]) : 1))
ok(steps.every((s) => s >= 1), `Отразить: у края нет повторяющихся столбцов (соседние столбцы 30–63 все разные), шва нет`)
await beyond(1)
r = await row('out1', 180, 0, 64)
ok(r.slice(0, 50).every((v) => v <= 1) && Math.abs(r[55] - 10) <= 1, `Продлить край: за краем крайний пиксель (${r[0]}, ${r[25]}, ${r[49]}), дальше картинка прежняя (${r[55]})`)
await beyond(2)
const alpha = await row('out2', 180, 0, 64, 3)
ok(alpha.slice(0, 49).every((v) => v === 0) && alpha[55] === 255, `Прозрачно: за краем альфа 0 (${alpha[0]}, ${alpha[48]}), внутри 255`)

section('Корректирующий: своя область')
const regionScene = async (h, on, values = {}) => {
  await h.reset([1280, 720])
  await h.image(photo, 1.2)
  const a = await h.adjust()
  await h.fx(a, 'glass', values)
  if (!on) return a
  await (h === H ? page : baseApp.page).evaluate((a) => window.__layerMasks.setAdjustArea(a, true), a)
  const m = (await (h === H ? page : baseApp.page).evaluate((a) => window.__editor.getState().clips.find((c) => c.id === a).masks.find((m) => m.area), a))
  await h.prop(a, `mask:${m.id}.size`, [600, 300, 0])
  await h.prop(a, `mask:${m.id}.roundness`, 40)
  await h.prop(a, `mask:${m.id}.rotation`, 10)
  await h.prop(a, `mask:${m.id}.center`, [60, 20, 0])
  return a
}
await regionScene(H, false)
const flatHash = await hash()
await regionScene(B, false)
ok((await B.hash()) === flatHash, 'корректирующий со стеклом без своей области — до байта как до этапа')
await regionScene(H, true)
await snap('region')
await png('w1-region')
await regionScene(H, true, { ...QUIET, rim: 1 })
await snap('regionRim')
await reset([1280, 720])
await image(photo, 1.2)
await snap('noAdjust')
const reg = await ev(() => {
  const A = window.__snaps.region, R = window.__snaps.regionRim, P = window.__snaps.noAdjust
  const cx = 640 + 60, cy = 360 + 20, c = Math.cos(10 * Math.PI / 180), s = Math.sin(10 * Math.PI / 180)
  const local = (x, y) => { const px = x + 0.5 - cx, py = y + 0.5 - cy; return [c * px + s * py, -s * px + c * py] }
  const sdf = (x, y) => {
    const [lx, ly] = local(x, y), qx = Math.abs(lx) - 300 + 40, qy = Math.abs(ly) - 150 + 40
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - 40
  }
  let outside = 0, rim = 0, rimN = 0, inner = 0, innerN = 0
  for (let y = 0; y < A.H; y++) for (let x = 0; x < A.W; x++) {
    const i = ((A.H - 1 - y) * A.W + x) * 4, d = sdf(x, y)
    let dd = 0
    for (let k = 0; k < 4; k++) dd = Math.max(dd, Math.abs(A.data[i + k] - P.data[i + k]))
    if (d > 2) outside = Math.max(outside, dd)
    // Кайма ярче на стороне к свету: свет сверху слева, верхняя прямая сторона
    else if (d > -2.5 && d < -0.5 && local(x, y)[1] < 0 && Math.abs(local(x, y)[0]) < 240) { rim += R.data[i] + R.data[i + 1] + R.data[i + 2] - P.data[i] - P.data[i + 1] - P.data[i + 2]; rimN++ }
    else if (d > -25 && d < -6) { inner += dd; innerN++ }
  }
  return { outside, rim: rim / rimN / 3, inner: inner / innerN }
})
ok(reg.outside === 0, 'снаружи своей области кадр до байта прежний')
ok(reg.rim >= 8 && reg.inner >= 3, `стекло по контуру области: кайма на освещённой стороне светлее на ${reg.rim.toFixed(1)} уровня, преломление у края меняет картинку в среднем на ${reg.inner.toFixed(1)}`)

section('Старое до байта: стекло в середине кадра')
const middle = async (h, preset, self = false) => {
  await h.reset([1280, 720])
  const bg = await h.image(photo, 1.2)
  const card = await h.shape({ size: [520, 300, 0], radius: 60, position: [380, 400, 0] })
  const f = await h.fx(card, 'glass')
  await (h === H ? page : baseApp.page).evaluate(({ card, f, preset }) => window.__effects.applyFxPreset(card, f, preset), { card, f, preset })
  if (self) {
    const g = await h.fx(bg, 'glass', { edge: 20, refraction: 40, offsetX: 30 })
    void g
  }
}
const names = await ev(() => window.__fx.EFFECTS.find((e) => e.type === 'glass').presets.map((p) => p.label))
const picks = [0, 3, 5, 7, 12, 13]
const same = []
for (const i of picks) {
  await middle(H, i, i === 12)
  await middle(B, i, i === 12)
  same.push((await hash(4)) === (await B.hash(4)))
}
ok(same.every(Boolean), `шесть сцен (${picks.map((i) => names[i]).join(', ')}; в «${names[12]}» ещё и стекло на самом фото) — до байта как до этапа: ${same}`)
await baseApp.close()
baseApp = null

section('Ключи, экспорт, свойство')
await reset([1280, 720])
await image(GRID, await unit(2560, GRID_H), [640, 368])
const mover = await shape({ size: [400, 400, 0], radius: 200, position: [-150, 360, 0] })
await prop(mover, 'position', [-150, 360, 0], [[0, [-150, 360, 0]], [30, [150, 360, 0]]])
const gfx = await fx(mover, 'glass')
const rims = []
for (const f of [0, 6, 12, 18, 24]) {
  await snap(`k${f}`, f)
  const line = await row(`k${f}`, 360, 0, 600)
  const xc = -150 + 10 * f, from = Math.max(0, Math.round(xc + 185)), to = Math.round(xc + 210)
  let at = from
  for (let x = from; x < to; x++) if (line[x] > line[at]) at = x
  rims.push(at - xc)
}
const spread = Math.max(...rims) - Math.min(...rims)
ok(spread <= 1, `круг ключами въезжает из-за края: кайма на одном месте относительно круга во всех пяти кадрах (${rims.join(', ')})`)
const k12 = await hash(12)
await snap('k12b', 12)
ok((await hash(12)) === k12 && (await diff('k12', 'k12b')).max === 0, 'кадр после прыжка и повтор — до байта')
await ev(() => {
  const proto = Object.getPrototypeOf(window.__comp), original = proto.render
  window.__w1Export = []
  proto.render = function (sc) {
    const out = original.call(this, sc)
    if (this !== window.__comp) {
      const gl = this.gl, data = new Uint8Array(sc.W * sc.H * 4)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, data)
      this.three.resetState(); window.__w1Export.push({ n: Math.floor(sc.time * 30), data })
    }
    return out
  }
  window.__w1Restore = () => { proto.render = original }
})
await ev(() => window.__editor.getState().updateClip(window.__editor.getState().clips[0].id, { duration: 1 }))
await ev((id) => window.__editor.getState().updateClip(id, { duration: 1 }), mover)
try { await exportTo(page, 'v2-w1') } finally { await ev(() => window.__w1Restore()) }
const exported = await ev(async () => {
  const out = []
  for (const n of [0, 12, 24]) {
    const { data } = await window.__frame.framePixels(n), e = window.__w1Export.find((f) => f.n === n)?.data
    out.push(!!e && data.every((v, i) => v === e[i]))
  }
  return out
})
ok(exported.every(Boolean), `настоящий экспорт: кадры 0, 12, 24 до кодирования равны превью до байта: ${exported}`)

// «За краем» — свойство: отмена одним шагом, перезагрузка, копия
const outsideKey = `fx:glass:${gfx}.outside`
await ev(() => window.__history.checkpoint())
const h0 = await hash(0)
await ev(({ id, key }) => { window.__keys.writeProp(id, key, 2); window.__history.checkpoint() }, { id: mover, key: outsideKey })
const h2 = await hash(0)
ok(h2 !== h0, '«Прозрачно» меняет кадр круга за краем')
await ev(() => window.__history.undo())
ok((await hash(0)) === h0 && (await ev(({ id, key }) => window.__editor.getState().clips.find((c) => c.id === id).props[key]?.v ?? 0, { id: mover, key: outsideKey })) === 0, 'отмена одним шагом')
await ev(() => window.__history.redo())
await ev(() => window.__persist.flush()); await page.reload()
await page.waitForFunction(() => !!window.__frame && !!window.__editor && window.__editor.getState().clips.length > 1)
ok((await hash(0)) === h2, 'перезагрузка: кадр с «Прозрачно» до байта')
const copy = await ev((id) => window.__edit.duplicateClip(id, false), mover)
await patch(mover, { hidden: true })
ok(copy && (await hash(0)) === h2, 'копия слоя даёт тот же кадр до байта')

section('Интерфейс')
const fresh = await shape({ size: [300, 200, 0], position: [900, 360, 0] })
await fx(fresh, 'glass')
await ev((id) => window.__editor.getState().setSelection([id]), fresh)
await wait(400)
const fxId = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).effects[0].id, fresh)
const card = page.locator(`[data-effect="${fxId}"]`)
const closedText = await card.locator('[data-disclosure="Искажение"]').textContent()
await card.locator('[data-disclosure="Искажение"] > button').click()
await wait(200)
await card.locator('[data-disclosure="Искажение"]').scrollIntoViewIfNeeded()
const openText = await card.locator('[data-disclosure="Искажение"]').textContent()
ok(!closedText.includes('За краем') && openText.includes('За краем') && openText.includes('Прозрачно'), '«За краем» — в свёрнутой группе «Искажение», список: Отразить, Продлить край, Прозрачно')
await app.shot('w1-inspector')
await ev(() => window.__editor.getState().setSelection([]))

section('Скорость')
// Кадр с чтением пикселей, десять подряд в одном вызове: между отдельными вызовами страница успевает перерисовать превью и таймлайн,
// и мерилась бы вся программа, а не кадр. Так же получены «нынешние» 30 и 63 мс плана (код до этапа: 29 и 65 мс)
await ev(() => { window.__snaps = {} })
const tenFrames = (from) => ev(async (from) => {
  const t0 = performance.now()
  for (let n = from; n < from + 10; n++) await window.__frame.framePixels(n)
  return (performance.now() - t0) / 10
}, from)
const timing = async (q) => {
  await reset([1920, 1080])
  await ev((q) => window.__editor.getState().setProject({ quality: q }), q)
  await image(photo, 1.2)
  await shape({ size: [700, 420, 0], radius: 60, position: [560, 600, 0] }).then((id) => fx(id, 'glass'))
  await shape({ size: [600, 600, 0], radius: 300, position: [1500, 400, 0] }).then((id) => fx(id, 'glass'))
  for (let n = 1; n <= 3; n++) await ev((n) => window.__frame.framePixels(n), n)
  return tenFrames(4)
}
const t1080 = await timing(1)
const t2160 = await timing(2)
// Те же два стекла, но круг наполовину за правым краем и плашка на весь экран: силуэт в окне с запасом
await reset([1920, 1080])
await image(photo, 1.2)
await shape({ size: [2000, 1160, 0], radius: 60, position: [960, 540, 0] }).then((id) => fx(id, 'glass'))
await shape({ size: [600, 600, 0], radius: 300, position: [1920, 400, 0] }).then((id) => fx(id, 'glass'))
for (let n = 1; n <= 3; n++) await ev((n) => window.__frame.framePixels(n), n)
const tEdge = await tenFrames(4)
const edgeViews = (await views()).join(' ')
ok(t1080 <= 30 * 1.3 && t2160 <= 63 * 1.3, `два стекла: 1920×1080 — ${t1080.toFixed(0)} мс (предел 39), 3840×2160 — ${t2160.toFixed(0)} мс (предел 82), с чтением пикселей`)
console.log(`  два стекла 1920×1080 у края кадра (окна ${edgeViews}): ${tEdge.toFixed(0)} мс`)
await reset([1920, 1080])
await shiftFx()
const pic = await image(photo, 1.6)
const gp = await group([pic])
await fx(gp, 'w1shift', { need: 480 })
for (let n = 1; n <= 3; n++) await ev((n) => window.__frame.framePixels(n), n)
const tPad = await tenFrames(4)
const padView = (await views()).join(' ')
await prop(gp, `fx:w1shift:${(await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).effects[0].id, gp))}.need`, 0)
const tNo = await tenFrames(14)
console.log(`  папка 1920×1080 с запасом 0,25W (480 px, окно ${padView}): ${tPad.toFixed(0)} мс на кадр, без запаса ${tNo.toFixed(0)} мс`)

section('Глазами: фото у края кадра')
const eyes = { edge: { size: [400, 400, 0], radius: 200, position: [215, 360, 0] }, half: circleHalf, full: { size: [1360, 800, 0], radius: 0, position: [640, 360, 0] }, corner: { size: [480, 300, 0], radius: 60, position: [60, 50, 0] } }
for (const [name, v] of Object.entries(eyes)) {
  await reset([1280, 720])
  await image(photo, 1.2)
  await shape(v).then((id) => fx(id, 'glass'))
  await png(`w1-after-${name}`)
}
await regionScene(H, true)
await ev(() => {
  const S = window.__editor.getState(), a = S.clips.find((c) => c.kind === 'adjust'), m = a.masks.find((m) => m.area)
  S.updateClip(a.id, { props: { ...a.props, [`mask:${m.id}.center`]: { v: [-560, -260, 0], keys: [] } } })
})
await png('w1-region-corner')
void before
} finally {
  await baseApp?.close()
  await reference?.close()
  ok(errors.length === 0, `нет ошибок в консоли: ${errors.slice(0, 3).join(' | ')}`)
  await app.close()
  finish()
}
