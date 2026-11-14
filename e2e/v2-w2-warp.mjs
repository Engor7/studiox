// W2: эффект «Изгиб», форма «Края». Геометрия по формулам, середина до байта, усреднение при сжатии, размытие уровнями, спектр, шум,
// альфа, карусель в папке (фон не тронут, зоны стоят, фото из-за кадра настоящее), корректирующий, одиночное видео, стандарт, скорость, вид.
import fs from 'node:fs'
import path from 'node:path'
import { exportFrame, exportTo, finish, FIX, fixtures, hookPng, importFile, ok, open, OUT, psnrOf, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 120) => page.waitForTimeout(ms)

// ---------- модель «Краёв»: то же, что в шейдере (plan/NOTES.md, «Изгиб») ----------
// Номера нарастаний — как в проекте: 0 S-образное, 1 S-образное сильнее, 2 Резкое, 3 Плавное (по умолчанию)
const EASE = [(t) => t * t * (3 - 2 * t), (t) => t ** 3 * (t * (t * 6 - 15) + 10), (t) => t ** 3, (t) => t * t]
/** Источник вдоль оси для точки x (пиксели от начала рамки). Текстом: та же функция считается и в странице */
const SRC = `(x, { L, Z, C, e = 0 }) => {
  const SUM = [(t) => t ** 3 * (1 - 0.5 * t), (t) => t ** 4 * (t * (t - 3) + 2.5), (t) => 0.25 * t ** 4, (t) => t ** 3 / 3]
  const end = x - (L - Z), start = Z - x, d = Math.max(end, start)
  if (d <= 0) return x
  const t = d / Z
  const s = (t <= 1 ? t + (C - 1) * SUM[e](t) : 1 + (C - 1) * SUM[e](1) + C * (t - 1)) * Z
  return end > 0 ? L - Z + s : Z - s
}`
const srcX = new Function(`return ${SRC}`)()
/** Где в результате окажется точка источника X: отображение монотонно, поиск делением */
function inv(X, m) {
  let lo = -m.L, hi = 2 * m.L
  for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (srcX(mid, m) < X) lo = mid; else hi = mid }
  return (lo + hi) / 2
}
const tOf = (x, { L, Z }) => Math.max(0, x - (L - Z), Z - x) / Z

// ---------- сцена ----------
const reset = (w = 1280, h = 720, background = '#000000') => ev(({ w, h, background }) => {
  window.__playback.pause()
  window.__editor.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, fxEdit: null, maskSel: null, range: null, graphOpen: false, graphFocus: null, stageView: { scale: null, ox: 0, oy: 0 } })
  window.__editor.getState().setProject({ width: w, height: h, fps: 30, quality: 1, background, motionBlur: false })
  window.__playback.seek(0)
}, { w, h, background })
/** Картинка 1:1 (пиксель картинки — пиксель проекта) с центром в pos; fit — вписать в кадр */
const image = async (file, pos = null, duration = 4, fit = false) => {
  const count = await ev(() => window.__editor.getState().clips.length)
  await importFile(page, file, count + 1)
  return ev(({ pos, duration, fit }) => {
    const S = window.__editor, c = S.getState().clips.at(-1), P = S.getState().project, a = S.getState().assets[c.assetId]
    const k = fit ? 1 : 1 / Math.min(P.width / a.width, P.height / a.height)
    window.__keys.writeProp(c.id, 'scale', [k, k, 1])
    window.__keys.writeProp(c.id, 'position', pos ? [pos[0], pos[1], 0] : [P.width / 2, P.height / 2, 0])
    S.getState().updateClip(c.id, { duration }); S.getState().setSelection([])
    return c.id
  }, { pos, duration, fit })
}
const shape = (values = {}, extra = {}) => ev(({ values, extra }) => {
  const S = window.__editor, P = S.getState().project
  const c = window.__project.newShapeClip(P, 0, { duration: 4, ...extra }, { radius: 0, size: [400, 300, 0], fill: [1, 1, 1, 1], strokeWidth: 0, ...values })
  S.getState().setSelection([]); S.getState().addClip(c); S.getState().setSelection([])
  return c.id
}, { values, extra })
const adjust = () => ev(() => {
  const S = window.__editor, c = window.__project.newAdjustClip(S.getState().project, 0, { duration: 4 })
  S.getState().setSelection([]); S.getState().addClip(c); S.getState().setSelection([])
  return c.id
})
const group = (ids) => ev((ids) => { window.__editor.getState().setSelection(ids); const g = window.__groups.groupSelection(); window.__editor.getState().setSelection([]); return g }, ids)
const patch = (id, q) => ev(({ id, q }) => window.__editor.getState().updateClip(id, q), { id, q })
const clipOf = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const writeProp = (id, key, v) => ev(({ id, key, v }) => window.__keys.writeProp(id, key, v), { id, key, v })
// Всё выключено: «Изгиб» ничего не делает. Проверка включает по одной вещи
// Нарастание в проверках формул задано явно: S-образное, если случай не говорит другого
const QUIET = { compress: 1, stretch: 1, blur: 0, color: 0, noise: 0, darken: 0, fade: 0, ease: 0 }
const add = (id) => ev((id) => window.__effects.addEffect(id, 'warp'), id)
const set = (id, fx, values) => ev(({ id, fx, values }) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), props = { ...c.props }
  for (const [k, v] of Object.entries(values)) props[`fx:warp:${fx}.${k}`] = { v, keys: [] }
  S.getState().updateClip(id, { props })
}, { id, fx, values })
const warp = async (id, values) => { const fx = await add(id); await set(id, fx, { ...QUIET, ...values }); return fx }
const enable = (id, fx, on) => ev(({ id, fx, on }) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id)
  S.getState().updateClip(id, { effects: c.effects.map((e) => (e.id === fx ? { ...e, enabled: on } : e)) })
}, { id, fx, on })

// Снимки кадра в странице: строки сверху вниз
const snap = (name, n = 0) => ev(async ({ name, n }) => { window.__snaps ??= {}; window.__snaps[name] = await window.__frame.framePixels(n) }, { name, n })
const row = (name, y, x0, x1, k = 0) => ev(({ name, y, x0, x1, k }) => {
  const { data, W, H } = window.__snaps[name], out = []
  for (let x = x0; x < x1; x++) out.push(data[((H - 1 - y) * W + x) * 4 + k])
  return out
}, { name, y, x0, x1, k })
const col = (name, x, y0, y1, k = 0) => ev(({ name, x, y0, y1, k }) => {
  const { data, W, H } = window.__snaps[name], out = []
  for (let y = y0; y < y1; y++) out.push(data[((H - 1 - y) * W + x) * 4 + k])
  return out
}, { name, x, y0, y1, k })
/** Сравнение двух снимков по столбцам [x0, x1): число отличающихся байт и наибольшая разница */
const diff = (a, b, x0 = 0, x1 = 1e9) => ev(({ a, b, x0, x1 }) => {
  const A = window.__snaps[a], B = window.__snaps[b]
  let max = 0, count = 0
  for (let y = 0; y < A.H; y++) for (let x = Math.max(0, x0); x < Math.min(A.W, x1); x++) for (let k = 0; k < 4; k++) {
    const i = (y * A.W + x) * 4 + k, d = Math.abs(A.data[i] - B.data[i])
    max = Math.max(max, d); if (d) count++
  }
  return { max, count }
}, { a, b, x0, x1 })
const hash = (n = 0) => ev(async (n) => {
  const { data } = await window.__frame.framePixels(n)
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).join(',')
}, n)
const png = async (name, n = 0) => fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(await ev((n) => window.__frame.framePng(n), n), 'base64'))

// ---------- тестовые картинки: пиксели заданы точно, без сглаживания ----------
const made = await ev(async () => {
  const out = {}
  const make = (name, w, h, f) => {
    const img = new ImageData(w, h)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = f(x, y); img.data.set([r, g, b, 255], (y * w + x) * 4) }
    const c = new OffscreenCanvas(w, h)
    c.getContext('2d').putImageData(img, 0, 0)
    out[name] = c
  }
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)))
  make('grid', 1280, 720, (x, y) => (x % 16 === 8 || y % 16 === 8 ? [0, 0, 0] : [255, 255, 255]))
  make('stripes', 1280, 720, (x) => (x % 2 ? [255, 255, 255] : [0, 0, 0]))
  // Шкала столбцов: красный растёт по источнику правой зоны, зелёный падает по источнику левой. Кадр — середина картинки 2560
  make('ramp', 2560, 720, (x) => { const X = x - 640; return [clamp(((X - 1216) / 288) * 255), clamp(((64 - X) / 288) * 255), 0] })
  make('edge', 1280, 720, (x, y) => (y < 360 ? [255, 255, 255] : [0, 0, 0]))
  make('line', 1280, 720, (x) => (x >= 1183 && x <= 1185 ? [255, 255, 255] : [0, 0, 0]))
  make('flat', 1280, 720, () => [128, 128, 128])
  // Мелкий текст: сжатие и растяжка не должны рвать буквы
  const t = new OffscreenCanvas(1280, 720), g = t.getContext('2d')
  g.fillStyle = '#f4f1ea'; g.fillRect(0, 0, 1280, 720); g.fillStyle = '#111'; g.font = '15px Inter, sans-serif'
  const line = 'Изгиб краёв — сжатие, растяжка, размытие, цвет, шум 0123456789 Lorem ipsum dolor sit amet consectetur · '
  for (let y = 20; y < 720; y += 22) for (let x = 6 - (y % 44 ? 0 : 30); x < 1280; x += g.measureText(line).width) g.fillText(line, x, y)
  out.text = t
  const res = {}
  for (const [k, c] of Object.entries(out)) {
    const b = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer())
    let s = ''
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
    res[k] = btoa(s)
  }
  return res
})
const IMG = {}
for (const [k, b64] of Object.entries(made)) { IMG[k] = path.join(FIX, `w2-${k}.png`); fs.writeFileSync(IMG[k], Buffer.from(b64, 'base64')) }
const photo = path.join(FIX, 'photo.jpg')
const { video } = fixtures()
// Фото-карточки для карусели: участки двух настоящих фотографий
const cards = await ev(async (b64) => {
  const big = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${b64}`)).blob())
  const spots = [[80, 100], [560, 40], [760, 300], [1100, 80], [1380, 200]], out = []
  for (const [i, [x, y]] of spots.entries()) {
    const c = new OffscreenCanvas(420, 560), g = c.getContext('2d')
    g.drawImage(big, x, y, 420, 560, 0, 0, 420, 560)
    // Вторая и четвёртая — в другой гамме, чтобы карточки различались
    if (i % 2) { g.globalCompositeOperation = 'hue'; g.fillStyle = i === 1 ? '#3a6bff' : '#ff3aa0'; g.fillRect(0, 0, 420, 560) }
    const b = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.92 })).arrayBuffer())
    let s = ''
    for (let j = 0; j < b.length; j += 0x8000) s += String.fromCharCode(...b.subarray(j, j + 0x8000))
    out.push(btoa(s))
  }
  return out
}, fs.readFileSync(photo).toString('base64'))
const CARD = cards.map((b64, i) => { const f = path.join(FIX, `w2-card-${i + 1}.jpg`); fs.writeFileSync(f, Buffer.from(b64, 'base64')); return f })

// =====================================================================
section('Геометрия: положение линий сетки по s(u) и растяжка, четыре нарастания и C < 1')
await reset()
let id = await image(IMG.grid)
let fx = await warp(id, { zone: 0.15 })
const L = 1280, Z = 0.15 * 1280
/** Центры линий сетки 16k + 8 в строке y: тёмное — 255 − R, окно ±0,45 шага вокруг предсказанного места */
async function linesAt(name, m) {
  const r = await row(name, 16 * 20, 0, L)
  const got = []
  for (let X = 8.5; X < 1270; X += 16) {
    const u = inv(X, m)
    if (tOf(u, m) <= 0.02 || u < 3 || u > L - 3) continue
    const c = Math.max(1e-3, (srcX(u + 0.5, m) - srcX(u - 0.5, m)))
    const hw = Math.max(1.2, (0.45 * 16) / c)
    let s = 0, w = 0
    for (let i = Math.floor(u - hw - 1); i <= Math.ceil(u + hw + 1); i++) {
      const d = 255 - r[i], at = i + 0.5
      if (Math.abs(at - u) <= hw && d > 0) { s += at * d; w += d }
    }
    if (w > 0) got.push({ X, u, m: s / w })
  }
  return got
}
const geometry = {}
for (const [label, e, C] of [['плавное C=3', 3, 3], ['S-образное C=3', 0, 3], ['S-образное сильнее C=3', 1, 3], ['резкое C=3', 2, 3], ['S-образное C=0,5', 0, 0.5], ['плавное C=0,5', 3, 0.5]]) {
  await set(id, fx, { ease: e, compress: C })
  await snap('g')
  const pts = await linesAt('g', { L, Z, C, e })
  const err = Math.max(...pts.map((p) => Math.abs(p.m - p.u)))
  geometry[label] = pts
  ok(pts.length >= 18 && err <= 0.5, `${label}: ${pts.length} линий, расхождение с s(u) ≤ 0,5 px: ${err.toFixed(3)}`)
}
// Гладкость через границу зоны: вторая разность положений линий у границы не больше, чем внутри зоны
{
  await set(id, fx, { ease: 0, compress: 3 })
  await snap('g')
  const m = { L, Z, C: 3, e: 0 }
  const r = await row('g', 320, 0, L)
  const pos = []
  for (let X = 8.5; X < 1270; X += 16) {
    if (X < L - Z - 64) continue
    const u = inv(X, m), hw = Math.max(1.2, (0.45 * 16) / (srcX(u + 0.5, m) - srcX(u - 0.5, m)))
    let s = 0, w = 0
    for (let i = Math.floor(u - hw - 1); i <= Math.ceil(u + hw + 1); i++) { const d = 255 - r[i]; if (Math.abs(i + 0.5 - u) <= hw && d > 0) { s += (i + 0.5) * d; w += d } }
    if (w && u < L - 3) pos.push(s / w)
  }
  const d2 = pos.slice(2).map((p, i) => ({ at: pos[i], to: p, v: Math.abs(p - 2 * pos[i + 1] + pos[i]) }))
  const across = d2.filter((q) => q.at < L - Z && q.to > L - Z).map((q) => q.v), inside = d2.filter((q) => q.at >= L - Z).map((q) => q.v)
  ok(across.length >= 1 && inside.length >= 4 && Math.max(...across) <= Math.max(...inside), `излома нет: вторая разность у границы ${Math.max(...across).toFixed(3)} ≤ внутри ${Math.max(...inside).toFixed(3)}`)
}
// Растяжка: горизонтальные линии в столбце зоны — y = y0 + (Y − y0)·(1 + (S − 1)·g(t))
{
  await set(id, fx, { compress: 1, stretch: 1.5, center: 0.5, ease: 0 })
  await snap('g')
  let worst = 0, count = 0
  for (const x of [1136, 1232, 48]) {
    const t = tOf(x + 0.5, { L, Z }), k = 1 + 0.5 * EASE[0](t)
    const c = await col('g', x, 0, 720)
    for (let Y = 8.5; Y < 720; Y += 16) {
      const v = 360 + (Y - 360) * k
      if (v < 4 || v > 716) continue
      const hw = 0.45 * 16 * k
      let s = 0, w = 0
      for (let i = Math.floor(v - hw - 1); i <= Math.ceil(v + hw + 1); i++) { const d = 255 - c[i]; if (Math.abs(i + 0.5 - v) <= hw && d > 0) { s += (i + 0.5) * d; w += d } }
      if (w) { worst = Math.max(worst, Math.abs(s / w - v)); count++ }
    }
  }
  ok(count >= 20 && worst <= 0.5, `растяжка 150%: ${count} линий в трёх столбцах, расхождение ≤ 0,5 px: ${worst.toFixed(3)}`)
}
await png('v2-w2-grid')

section('Форма края: «Плавное» — дуга круче к краю, без полки (просьба пользователя)')
{
  const edgeOf = async (ease) => {
    await reset()
    const bar = await shape({ size: [1280, 300, 0], fill: [0.2, 0.45, 0.8, 1] })
    const f = await group([bar])
    await warp(f, { zone: 0.3, stretch: 1.8, ...(ease === undefined ? {} : { ease }) })
    if (ease === undefined) await ev(({ f }) => { const S = window.__editor, c = S.getState().clips.find((c) => c.id === f); const k = Object.keys(c.props).find((k) => k.endsWith('.ease')); const p = { ...c.props }; delete p[k]; S.getState().updateClip(f, { props: p }) }, { f })
    await snap('edge')
    // Верхний край полосы в каждом столбце левой зоны: дробная строка по яркости синего
    const tops = []
    for (let x = 0; x < 384; x += 8) {
      const c = await col('edge', x, 0, 360, 2)
      let y = 0
      while (y < 359 && c[y + 1] < 102) y++
      tops.push(y + (102 - c[y]) / Math.max(1, c[y + 1] - c[y]))
    }
    return tops
  }
  const smooth = await edgeOf(undefined), sShape = await edgeOf(0)
  // Наклон края по столбцам от края кадра к середине: у «Плавного» он наибольший у самого края и плавно убывает
  const slopes = (a) => a.slice(1).map((v, i) => v - a[i])
  const ss = slopes(smooth), so = slopes(sShape)
  // Список идёт от края кадра внутрь: наклон убывает (с точностью до доли пикселя на строку)
  const mono = ss.every((v, i) => !i || v <= ss[i - 1] + 0.35)
  const t = (x) => (384 - x) / 384
  ok((await ev(() => window.__fx.EFFECTS.find((d) => d.type === 'warp').params.find((p) => p.key === 'ease').def)) === 3, 'по умолчанию — «Плавное»')
  ok(mono && ss[0] >= Math.max(...ss) - 0.35 && ss[0] > 1.6 * ss[Math.round(ss.length / 2)], `«Плавное»: наклон края растёт к краю кадра без полки (у края ${ss[0].toFixed(2)}, в середине зоны ${ss[Math.round(ss.length / 2)].toFixed(2)} px на 8 px)`)
  // Высота по формуле: край на y = 360 − 150·(1 + 0,8·t²) в каждом столбце
  const err = Math.max(...smooth.map((y, i) => { const x = i * 8 + 0.5; return Math.abs(y - (360 - 150 * (1 + 0.8 * EASE[3](t(x))))) }))
  ok(err <= 0.75, `«Плавное»: край по формуле растяжки ±0,75 px: ${err.toFixed(2)}`)
  ok(so[0] < 0.25 * Math.max(...so), `«S-образное» осталось вариантом: у самого края полка (наклон ${so[0].toFixed(2)} против ${Math.max(...so).toFixed(2)})`)
  await ev(() => window.__editor.getState().setProject({ background: '#000000' }))
}

section('Середина до байта, нейтральное, каждая ручка отдельно')
// Фото 1920×1012 вписано в кадр 1280×720: слой 1280×675 по центру, зоны — от его рамки
await reset()
id = await image(photo, null, 4, true)
await snap('none')
// Вход эффекта: на слое любой шаг перекладывает картинку в свою цель (06d), поэтому середина сверяется не с кадром без эффектов,
// а с проверочным эффектом, который копирует вход texelFetch'ем при том же запасе вокруг слоя
// Регистрация заново после перезагрузки страницы: проверочный эффект живёт только в памяти
const registerCopy = () => ev(() => {
  if (window.__fx.EFFECTS.some((d) => d.type === 'w2copy')) return
  window.__fx.EFFECTS.push({
    type: 'w2copy', name: 'Копия W2', category: 'Стилизация', params: [],
    pad: (v, box) => window.__fx.EFFECTS.find((d) => d.type === 'warp').pad(window.__w2pad, box),
    render: (ctx, input) => ctx.pass('uniform sampler2D uInput; void main() { o = texelFetch(uInput, ivec2(gl_FragCoord.xy), 0); }', { uInput: input }),
  })
})
const inputFrame = async (values) => {
  await registerCopy()
  await ev((v) => { window.__w2pad = v }, values)
  const cid = await ev(({ id }) => window.__effects.addEffect(id, 'w2copy'), { id })
  await snap('input')
  await ev(({ id, cid }) => { const S = window.__editor, c = S.getState().clips.find((c) => c.id === id); S.getState().updateClip(id, { effects: c.effects.filter((e) => e.id !== cid) }) }, { id, cid })
}
fx = await warp(id, { zone: 0.2, compress: 1 })
ok((await hash()) === (await ev(async () => {
  const { data } = await window.__frame.framePixels(0)
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).join(',')
})), 'кадр повторяется до байта')
await snap('neutral')
ok((await diff('neutral', 'none')).count === 0, 'все силы нулевые: кадр до байта как без эффекта')
const MAX = { zone: 0.3, compress: 8, stretch: 3, blur: 200, color: 200, noise: 1, darken: 1, fade: 1, ease: 2 }
await set(id, fx, MAX)
await snap('max')
await enable(id, fx, false); await inputFrame({ ...MAX, center: 0.5, axis: 0 }); await enable(id, fx, true)
const mid = [Math.ceil(0.3 * 1280) + 1, Math.floor(0.7 * 1280) - 1]
const dmax = await diff('max', 'input', ...mid), dzone = await diff('max', 'input', 0, mid[0])
ok(dmax.count === 0 && dzone.count > 10000, `все ручки на максимуме: середина до байта (${dmax.count}), зоны изменены (${dzone.count})`)
for (const [k, v] of [['compress', 1.05], ['stretch', 1.02], ['blur', 2], ['color', 0.5], ['noise', 0.02], ['darken', 0.02], ['fade', 0.02]]) {
  const values = { ...QUIET, zone: 0.2, ease: 0, [k]: v }
  await set(id, fx, values)
  await snap('one')
  await enable(id, fx, false); await inputFrame({ ...values, center: 0.5, axis: 0 }); await enable(id, fx, true)
  const m = await diff('one', 'input', 257, 1023), z = await diff('one', 'input', 0, 256)
  ok(m.count === 0 && z.count > 0, `только «${k}» = ${v}: середина до байта, в зонах изменено ${z.count}`)
}

section('Монотонность и усреднение при сжатии')
await reset()
const rampLayer = await image(IMG.ramp)
const rampFolder = await group([rampLayer])
fx = await warp(rampFolder, { zone: 0.05, compress: 8 })
await snap('ramp')
{
  const r = await row('ramp', 300, 1216, 1280, 0), gch = await row('ramp', 300, 0, 64, 1)
  const up = r.every((v, i) => !i || v >= r[i - 1]), down = gch.every((v, i) => !i || v <= gch[i - 1])
  const far = r.slice(32).every((v, i) => i < 2 || v > r.slice(32)[i - 2])
  // Последний пиксель — s(1) = a + z·4,5: шкала доходит до своего конца, а не обрывается отражением
  const top = r.at(-1), expect = ((srcX(1279.5, { L, Z: 64, C: 8 }) - 1216) / 288) * 255
  ok(up && down && far, `источник растёт вдоль строки при C = 800%: правая зона ${up}, левая ${down}, строго через пиксель во второй половине ${far}`)
  ok(Math.abs(top - Math.min(255, expect)) <= 2, `край правой зоны берёт картинку из-за кадра: ${top} ≈ ${Math.min(255, expect).toFixed(1)}`)
}
await reset()
id = await image(IMG.stripes)
fx = await warp(id, { zone: 0.15, compress: 8 })
await snap('stripes')
{
  const m = { L, Z, C: 8, e: 0 }
  const r = await row('stripes', 300, 0, L)
  // Честное уменьшение: среднее источника по отрезку [s(x − ½), s(x + ½)]; за краем — отражение по центрам крайних пикселей
  const fold = (X) => (X > 1279.5 ? 2 * 1279.5 - X : X)
  const at = (X) => (Math.floor(fold(X) + 0.5 - 0.5) % 2 ? 255 : 0)
  const honest = (i) => { const a = srcX(i, m), b = srcX(i + 1, m); let s = 0; const n = 400; for (let j = 0; j < n; j++) s += at(a + ((j + 0.5) / n) * (b - a)); return s / n }
  const xs = [], A = [], E = []
  for (let i = 0; i < L; i++) { const t = tOf(i + 0.5, m); if (t >= 0.3 && t <= 0.95 && i > L / 2) { xs.push(i); A.push(r[i]); E.push(honest(i)) } }
  const sd = (a) => { const mu = a.reduce((s, v) => s + v, 0) / a.length; return Math.sqrt(a.reduce((s, v) => s + (v - mu) ** 2, 0) / a.length) }
  ok(sd(A) <= sd(E) + 3, `сетка 2 px при C = 800%: разброс в зоне ${sd(A).toFixed(2)} ≤ честное уменьшение ${sd(E).toFixed(2)} + 3`)
  const mean0 = A.reduce((s, v) => s + v, 0) / A.length
  await writeProp(id, 'position', [640.25, 360, 0])
  await snap('stripes2')
  const r2 = await row('stripes2', 300, 0, L), mean1 = xs.reduce((s, x) => s + r2[x], 0) / xs.length
  ok(Math.abs(mean1 - mean0) < 2, `сдвиг на 0,25 px: средняя яркость зоны ${mean0.toFixed(2)} → ${mean1.toFixed(2)}, разница < 2`)
}
await reset()
id = await image(IMG.text)
fx = await warp(id, { zone: 0.22, compress: 4, stretch: 1.3 })
await png('v2-w2-text')

section('Размытие уровнями: ширина перехода по σ(t), середина резкая, без ореола')
await reset()
id = await image(IMG.edge)
fx = await warp(id, { zone: 0.25, blur: 24, blurStart: 0.3 })
await snap('blur')
{
  const m = { L, Z: 320 }
  let worst = 0, mono = true, sharp = 0
  const report = []
  for (const x of [1000, 1100, 1180, 1250, 1279, 30, 200]) {
    const t = tOf(x + 0.5, m), sigma = 24 * EASE[0](Math.max(0, (t - 0.3) / 0.7))
    const raw = await col('blur', x, 260, 460), c = raw.map((v) => v / 255)
    // Вывод в 8 бит с дизерингом ±0,5 уровня по месту пикселя (06c): подъём на один уровень — округление, ореол был бы больше
    const rise = Math.max(0, ...raw.map((v, i) => (i ? v - raw[i - 1] : 0)))
    if (rise > 1) { mono = false; report.push(`подъём ${x}:${rise}`) }
    // σ перехода — по второму моменту производной: смесь уровней с той же дисперсией даёт ровно σ(t)
    let s = 0, w = 0, s2 = 0
    for (let i = 1; i < c.length; i++) { const d = c[i - 1] - c[i]; w += d; s += i * d }
    const mu = s / w
    for (let i = 1; i < c.length; i++) { const d = c[i - 1] - c[i]; s2 += (i - mu) ** 2 * d }
    const got = Math.sqrt(Math.max(0, s2 / w - 1 / 12))
    report.push(`${x}:${got.toFixed(2)}/${sigma.toFixed(2)}`)
    if (sigma < 0.01) sharp = Math.max(sharp, got)
    else if (sigma > 3) worst = Math.max(worst, Math.abs(got - sigma) / sigma)
  }
  ok(worst <= 0.15, `ширина перехода по σ(t) ±15%: ${report.join(' ')}`)
  ok(sharp < 0.6, `до начала размытия переход резкий: σ ${sharp.toFixed(2)}`)
  ok(mono, 'яркость поперёк границы монотонна с точностью дизеринга: ореола нет')
}

section('Цвет: спектр вдоль оси, красный к краю, R−B = D·g(t)')
await reset()
id = await image(IMG.line)
fx = await warp(id, { zone: 0.25, color: 20 })
await snap('color')
{
  const y = 300, ch = await Promise.all([0, 1, 2].map((k) => row('color', y, 1120, 1260, k)))
  const centroid = (a) => { let s = 0, w = 0; a.forEach((v, i) => { s += (1120 + i + 0.5) * v; w += v }); return s / w }
  const [r, g, b] = ch.map(centroid)
  const X = 1184.5, gt = EASE[0](tOf(X, { L, Z: 320 }))
  ok(r > g && g > b, `порядок по оси: синий ${b.toFixed(2)} < зелёный ${g.toFixed(2)} < красный ${r.toFixed(2)}`)
  ok(Math.abs(r - b - 20 * gt) <= 1, `R − B = ${(r - b).toFixed(2)} ≈ D·g(t) = ${(20 * gt).toFixed(2)} ±1`)
  // Тонкая линия растягивается на D·g: между красным и синим есть жёлто-зелёные (R и G без B) и голубые (G и B без R) оттенки
  const has = (f) => ch[0].some((_, i) => f(ch[0][i], ch[1][i], ch[2][i]))
  const mixed = has((r, g, b) => r > 20 && g > 20 && b < 5) && has((r, g, b) => b > 20 && g > 20 && r < 5) && has((r, g, b) => g > r + 15 && g > b + 15)
  ok(mixed, 'промежуточные оттенки есть: жёлтый, зелёный, голубой между красным и синим — сплошная радуга, а не копии')
}
await set(id, fx, { color: 40, compress: 2, stretch: 1.2 })
await png('v2-w2-color')

section('Шум: только в зонах, растёт к краю, детерминирован, не на пустоте')
await reset()
id = await image(IMG.flat)
fx = await warp(id, { zone: 0.25, noise: 0.5 })
await writeProp(id, 'position', [640, 360, 0])
await snap('noise', 3)
{
  const r = await row('noise', 200, 0, L)
  const sd = (a) => { const mu = a.reduce((s, v) => s + v, 0) / a.length; return Math.sqrt(a.reduce((s, v) => s + (v - mu) ** 2, 0) / a.length) }
  const band = (t0, t1) => r.filter((_, i) => { const t = tOf(i + 0.5, { L, Z: 320 }); return t > t0 && t <= t1 && i > 640 })
  const s0 = sd(r.slice(330, 950)), s1 = sd(band(0.2, 0.4)), s2 = sd(band(0.55, 0.75)), s3 = sd(band(0.9, 1))
  // Ожидаемый разброс: N·g·255/√12 у середины полосы
  const exp3 = (0.5 * EASE[0](0.95) * 255) / Math.sqrt(12)
  ok(s0 === 0 && s1 < s2 && s2 < s3, `разброс: середина ${s0}, зона ${s1.toFixed(1)} < ${s2.toFixed(1)} < ${s3.toFixed(1)}`)
  ok(Math.abs(s3 - exp3) / exp3 < 0.2, `сила у края ${s3.toFixed(1)} ≈ N·g·255/√12 = ${exp3.toFixed(1)} ±20%`)
}
const n3 = await hash(3), n4 = await hash(4)
ok(n3 !== n4, 'шум меняется от кадра к кадру')
ok((await hash(3)) === n3, 'кадр дважды — до байта')
await ev(() => window.__playback.seek(2)); await wait(150); await ev(() => window.__playback.seek(0.1)); await wait(150)
ok((await hash(3)) === n3, 'после прыжка — до байта')
await ev(() => window.__persist.flush())
await page.reload(); await page.waitForFunction(() => !!window.__frame && !!window.__editor && window.__editor.getState().clips.length > 0); await wait(300)
ok((await hash(3)) === n3, 'после перезагрузки — до байта')
await reset()
{
  const top = await shape({ size: [1280, 360, 0], fill: [0.5, 0.5, 0.5, 1] })
  await writeProp(top, 'position', [640, 180, 0])
  const folder = await group([top])
  await warp(folder, { zone: 0.25, noise: 1 })
  await snap('empty', 5)
  const below = await row('empty', 600, 0, L, 0), above = await row('empty', 100, 1100, L, 0)
  ok(below.every((v) => v === 0) && above.some((v) => v !== 128), 'над пустотой шума нет (кадр чёрный до байта), над слоем есть')
}

await reset()
{
  // Зерно «Перекрытием»: на чистом чёрном и белом изображения его нет (просьба пользователя: шум был виден на чёрном)
  const bw = await image(IMG.edge)
  await warp(bw, { zone: 0.25, noise: 1, ease: 3 })
  await snap('bw', 3)
  const top = await row('bw', 100, 0, 320), bottom = await row('bw', 600, 0, 320)
  ok(top.every((v) => v === 255) && bottom.every((v) => v === 0), `шум на чистом белом и чёрном не виден: белое ${Math.min(...top)}…${Math.max(...top)}, чёрное ${Math.min(...bottom)}…${Math.max(...bottom)}`)
}

section('Альфа: край фото над прозрачностью после размытия без ореола')
{
  const scene = async (bg) => {
    await reset(1280, 720, bg)
    const card = await shape({ size: [420, 300, 0], fill: [200 / 255, 200 / 255, 200 / 255, 1] })
    await writeProp(card, 'position', [1130, 360, 0])
    const folder = await group([card])
    await warp(folder, { zone: 0.25, compress: 2, stretch: 1.2, blur: 30, blurStart: 0 })
  }
  await scene('#000000'); await snap('onBlack')
  await scene('#ffffff'); await snap('onWhite')
  const res = await ev(() => {
    const B = window.__snaps.onBlack, W = window.__snaps.onWhite
    let worst = 0, n = 0
    for (let y = 0; y < B.H; y += 3) for (let x = 960; x < B.W; x++) {
      const i = ((B.H - 1 - y) * B.W + x) * 4, a = 1 - (W.data[i] - B.data[i]) / 255
      if (a < 0.25) continue
      const c = B.data[i] / a
      worst = Math.max(worst, 200 - c); n++
    }
    return { worst, n }
  })
  ok(res.n > 2000 && res.worst <= 2 + 255 / 0.25 / 255, `цвет без премультипликации у края не темнеет: ${res.n} точек, падение ≤ ${res.worst.toFixed(2)} уровня (квант 8 бит при a ≥ 0,25 — до 4)`)
}

section('Карусель в папке: фон не тронут, зоны на месте, фото из-за кадра настоящее')
await reset(1920, 1080, '#000000')
const bg = await image(photo)
const cardIds = []
for (let i = 0; i < 5; i++) cardIds.push(await image(CARD[i], [960 + (i - 2) * 460, 540]))
const folder = await group(cardIds)
// Папка едет справа налево: 0 → 60 кадр, на 690 px
await ev((g) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === g)
  S.getState().updateClip(g, { props: { ...c.props, position: { v: [960, 540, 0], keys: [{ id: 'p0', f: 0, v: [1290, 540, 0], ease: { kind: 'linear' } }, { id: 'p1', f: 60, v: [600, 540, 0], ease: { kind: 'linear' } }] } } })
}, folder)
const W = 1920, Zc = 0.08 * 1920
const ffx = await add(folder)
const CAROUSEL = { zone: 0.08, compress: 3.5, stretch: 1.2, blur: 12, blurStart: 0.35, color: 4, noise: 0.06, ease: 3 }
await set(folder, ffx, CAROUSEL)
{
  // Пиксели, где папка после изгиба пуста: она одинакова над чёрным и белым. Там кадр со всем должен быть фоном до байта
  let zoneGap = 0, bad = 0, rimMax = 0
  for (const n of [0, 30, 60]) {
    await snap('all', n)
    await patch(folder, { hidden: true }); await snap('bgOnly', n); await patch(folder, { hidden: false })
    await patch(bg, { hidden: true })
    await snap('fBlack', n)
    await ev(() => window.__editor.getState().setProject({ background: '#ffffff' })); await snap('fWhite', n)
    await ev(() => window.__editor.getState().setProject({ background: '#000000' })); await patch(bg, { hidden: false })
    const r = await ev(({ Zc }) => {
      const A = window.__snaps.all.data, G = window.__snaps.bgOnly.data, K = window.__snaps.fBlack.data, Wh = window.__snaps.fWhite.data, { W: w, H: h } = window.__snaps.all
      // Пустая — одинакова над чёрным и белым. У самого края размытия альфа меньше кванта и там допускается уровень округления,
      // дальше 6 px от непустого — кадр строго фон
      const full = new Int32Array((w + 1) * (h + 1))
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, filled = K[i] || K[i + 1] || K[i + 2] || Wh[i] !== 255 || Wh[i + 1] !== 255 || Wh[i + 2] !== 255 ? 1 : 0
        full[(y + 1) * (w + 1) + x + 1] = filled + full[y * (w + 1) + x + 1] + full[(y + 1) * (w + 1) + x] - full[y * (w + 1) + x]
      }
      const near = (x, y, r) => { const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r), x1 = Math.min(w, x + r + 1), y1 = Math.min(h, y + r + 1); return full[y1 * (w + 1) + x1] - full[y0 * (w + 1) + x1] - full[y1 * (w + 1) + x0] + full[y0 * (w + 1) + x0] }
      let gap = 0, bad = 0, rim = 0
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (near(x, y, 0)) continue
        const i = (y * w + x) * 4, d = Math.max(Math.abs(A[i] - G[i]), Math.abs(A[i + 1] - G[i + 1]), Math.abs(A[i + 2] - G[i + 2]))
        if (near(x, y, 6)) { rim = Math.max(rim, d); continue }
        if (x < Zc || x >= w - Zc) gap++
        if (d) bad++
      }
      return { gap, bad, rim }
    }, { Zc })
    rimMax = Math.max(rimMax, r.rim)
    zoneGap += r.gap; bad += r.bad
  }
  ok(bad === 0 && zoneGap > 20000 && rimMax <= 1, `фон до байта во всех кадрах там, где папка пуста: ${bad} отличий, ${zoneGap} пикселей промежутков в зонах; у края размытия ≤ 1 уровня (${rimMax})`)
}
// Граница зоны в кадрах 0, 30, 60 — подгонкой модели к кадру без эффекта (только сжатие, фон скрыт)
await set(folder, ffx, { ...QUIET, zone: 0.08, compress: 2 })
await patch(bg, { hidden: true })
const fitShift = async (n, name, m, shiftOf = () => 0, region = (x) => true) => {
  await snap('W', n)
  await enable(name, ffxOf[name], false); await snap('N', n); await enable(name, ffxOf[name], true)
  return ev(({ m, region, shiftOf }) => {
    const { srcX } = new Function(`return { srcX: ${m.src} }`)()
    const reg = new Function(`return ${region}`)(), off = new Function(`return ${shiftOf}`)()
    const A = window.__snaps.W, N = window.__snaps.N, w = A.W, h = A.H
    const at = (x, y) => { const i0 = Math.max(0, Math.min(w - 1, Math.floor(x))), i1 = Math.min(w - 1, i0 + 1), f = x - Math.floor(x); const r = (yy, i) => N.data[((h - 1 - yy) * w + i) * 4]; return r(y, i0) * (1 - f) + r(y, i1) * f }
    let best = null
    for (let d = -2; d <= 2.0001; d += 0.125) {
      let err = 0, cnt = 0
      for (let y = 40; y < h - 40; y += 4) for (let x = 0; x < w; x++) {
        const lx = x + 0.5 - off - d
        if (!reg(lx)) continue
        const s0 = srcX(lx - 0.5, m), s1 = srcX(lx + 0.5, m), mid = (s0 + s1) / 2, ex = Math.max(0, s1 - s0 - 1)
        const e = (at(mid - ex / 4 + off + d - 0.5, y) + at(mid + ex / 4 + off + d - 0.5, y)) / 2
        err += Math.abs(A.data[((h - 1 - y) * w + x) * 4] - e); cnt++
      }
      if (cnt && (!best || err / cnt < best.err)) best = { d, err: err / cnt }
    }
    return best
  }, { m: { ...m, src: SRC }, region: region.toString(), shiftOf: String(shiftOf(n)) })
}
const ffxOf = { [folder]: ffx }
{
  const m = { L: W, Z: Zc, C: 2 }
  const fits = []
  // Обе зоны: фото в кадре 60 уже ушли из правой, но есть в левой. Только та часть, где источник ещё в кадре (t < 0,75)
  for (const n of [0, 30, 60]) fits.push(await fitShift(n, folder, m, () => 0, (lx) => (lx > 1920 - 153.6 && (lx - (1920 - 153.6)) / 153.6 < 0.75) || (lx < 153.6 && (153.6 - lx) / 153.6 < 0.75)))
  ok(fits.every((f) => Math.abs(f.d) <= 0.5 && f.err < 3), `зона на одном месте в кадрах 0, 30, 60: сдвиг ${fits.map((f) => f.d).join(', ')} px, ошибка ${fits.map((f) => f.err.toFixed(2)).join(', ')}`)
}
// Фото наполовину за кадром: зона берёт его настоящие пиксели из запаса — те же, что в кадре со сдвигом папки на 400 px
{
  const n = 20
  await snap('W', n)
  await enable(folder, ffx, false)
  const pos = await ev(({ g, n }) => window.__anim?.valueAt?.(window.__editor.getState().clips.find((c) => c.id === g), 'position', n / 30, 30) ?? null, { g: folder, n })
  await ev((g) => {
    const S = window.__editor, c = S.getState().clips.find((c) => c.id === g)
    S.getState().updateClip(g, { props: { ...c.props, position: { ...c.props.position, keys: c.props.position.keys.map((k) => ({ ...k, v: [k.v[0] - 400, k.v[1], 0] })) } } })
  }, folder)
  await snap('shifted', n)
  await ev((g) => {
    const S = window.__editor, c = S.getState().clips.find((c) => c.id === g)
    S.getState().updateClip(g, { props: { ...c.props, position: { ...c.props.position, keys: c.props.position.keys.map((k) => ({ ...k, v: [k.v[0] + 400, k.v[1], 0] })) } } })
  }, folder)
  await snap('N', n)
  await enable(folder, ffx, true)
  const r = await ev(({ m, src }) => {
    const srcX = new Function(`return ${src}`)()
    const A = window.__snaps.W, S = window.__snaps.shifted, N = window.__snaps.N, w = A.W, h = A.H
    const lin = (D, x, y) => { const i0 = Math.max(0, Math.min(w - 1, Math.floor(x))), i1 = Math.min(w - 1, i0 + 1), f = x - Math.floor(x); const r = (i) => D.data[((h - 1 - y) * w + i) * 4]; return r(i0) * (1 - f) + r(i1) * f }
    let real = 0, mirror = 0, cnt = 0, content = 0
    for (let y = 300; y < 780; y += 2) for (let x = 0; x < w; x++) {
      const lx = x + 0.5, s0 = srcX(lx - 0.5, m), s1 = srcX(lx + 0.5, m), mid = (s0 + s1) / 2
      if (mid < w + 4 || mid > w + 380) continue
      const ex = Math.max(0, s1 - s0 - 1), taps = [mid - ex / 4, mid + ex / 4]
      const e = taps.reduce((s, X) => s + lin(S, X - 400 - 0.5, y), 0) / 2
      const mir = taps.reduce((s, X) => s + lin(N, 2 * (w - 0.5) - X - 0.5 + 0.5, y), 0) / 2
      const got = A.data[((h - 1 - y) * w + x) * 4]
      real += Math.abs(got - e); mirror += Math.abs(got - mir); cnt++; if (e > 8) content++
    }
    return { real: real / cnt, mirror: mirror / cnt, cnt, content }
  }, { m: { L: W, Z: Zc, C: 2 }, src: SRC })
  ok(r.cnt > 5000 && r.content > 2000 && r.real < 2 && r.mirror > 4 * r.real, `за кадром — настоящее фото: ошибка ${r.real.toFixed(2)} уровня против отражения ${r.mirror.toFixed(2)} (${r.cnt} точек, ${r.content} над фото)`)
  void pos
}
await patch(bg, { hidden: false })
await set(folder, ffx, CAROUSEL)
const viaFolder = []
for (const n of [0, 30, 60]) { await snap(`fold${n}`, n); viaFolder.push(n) }
// Тот же «Изгиб» корректирующим «Действует на → папка»
{
  await enable(folder, ffx, false)
  const adj = await adjust()
  const afx = await add(adj)
  await set(adj, afx, CAROUSEL)
  const track = (await clipOf(folder)).track
  await patch(adj, { scope: 'track', scopeTrack: track })
  let worst = 0
  for (const n of viaFolder) { await snap('adj', n); worst = Math.max(worst, (await diff('adj', `fold${n}`)).max) }
  ok(worst <= 1, `корректирующий на папку = эффект на папке ±1 уровень: наибольшая разница ${worst}`)
  await png('v2-w2-carousel-adjust', 30)
  // «Всё ниже»: гнётся и фон
  await patch(adj, { scope: 'all' })
  await snap('below', 30)
  // Цепочка «Всё ниже» сама сдвигает дизеринг на уровень с любым шагом (06c): середина сверяется с нулевым «Затемнить» вместо «Изгиба»
  await enable(adj, afx, false)
  const dimId = await ev((a) => window.__effects.addEffect(a, 'dim'), adj)
  await ev(({ a, d }) => { const S = window.__editor, c = S.getState().clips.find((c) => c.id === a); S.getState().updateClip(a, { props: { ...c.props, [`fx:dim:${d}.amount`]: { v: 0, keys: [] } } }) }, { a: adj, d: dimId })
  await snap('plain', 30)
  await ev(({ a, d }) => { const S = window.__editor, c = S.getState().clips.find((c) => c.id === a); S.getState().updateClip(a, { effects: c.effects.filter((e) => e.id !== d) }) }, { a: adj, d: dimId })
  await enable(adj, afx, true)
  const dz = await diff('below', 'plain', 0, 150), dm = await diff('below', 'plain', 200, 1720)
  ok(dz.count > 50000 && dm.count === 0, `«Всё ниже» гнёт и фон: в зоне ${dz.count} отличий, середина до байта`)
  await png('v2-w2-carousel-below', 30)
  await ev((a) => window.__editor.setState((s) => ({ clips: s.clips.filter((c) => c.id !== a) })), adj)
  await enable(folder, ffx, true)
}
for (const n of [0, 30, 60]) await png(`v2-w2-carousel-${n}`, n)

section('Одиночный слой: видео едет — зоны едут вместе с рамкой')
await reset(1280, 720, '#000000')
{
  const vid = await image(video)
  // 1:1: видео 540×960 по высоте выше кадра, геометрия вдоль оси от этого не зависит
  await ev((id) => {
    const S = window.__editor, c = S.getState().clips.find((c) => c.id === id)
    S.getState().updateClip(id, { props: { ...c.props, scale: { v: [1, 1, 1], keys: [] }, position: { v: [500, 360, 0], keys: [{ id: 'a', f: 0, v: [420, 360, 0], ease: { kind: 'linear' } }, { id: 'b', f: 30, v: [720, 360, 0], ease: { kind: 'linear' } }] } } })
  }, vid)
  const k = await ev((id) => window.__editor.getState().clips.find((c) => c.id === id).props.scale.v[0], vid)
  const vfx = await warp(vid, { zone: 0.2, compress: 2 })
  ffxOf[vid] = vfx
  const vw = await ev(({ id }) => { const S = window.__editor.getState(), c = S.clips.find((c) => c.id === id), a = S.assets[c.assetId], P = S.project; return a.width * Math.min(P.width / a.width, P.height / a.height) }, { id: vid })
  const m = { L: vw * k, Z: 0.2 * vw * k, C: 2 }
  const fits = []
  for (const n of [0, 20]) {
    const left = 420 + (300 * n) / 30 - m.L / 2
    const region = new Function(`return (lx) => lx > ${m.L - m.Z} && (lx - ${m.L - m.Z}) / ${m.Z} < 0.75`)()
    fits.push(await fitShift(n, vid, m, () => left, region))
  }
  ok(fits.every((f) => Math.abs(f.d) <= 0.5 && f.err < 4), `зоны от рамки видео в кадрах 0 и 20: сдвиг ${fits.map((f) => f.d).join(', ')} px, ошибка ${fits.map((f) => f.err.toFixed(2)).join(', ')}`)
  await set(vid, vfx, { ...CAROUSEL, zone: 0.12, stretch: 1.4, compress: 1, color: 0, noise: 0 })
  for (const n of [0, 10, 20]) await png(`v2-w2-video-${n}`, n)
}

section('По стандарту: ключи, отмена, копия, папка, папка в папке, маска, разрез, перезагрузка, экспорт')
await reset(1280, 720, '#000000')
id = await image(photo, null, 4, true)
fx = await add(id)
await ev(({ id, fx }) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), props = { ...c.props }
  props[`fx:warp:${fx}.compress`] = { v: 1, keys: [{ id: 'c0', f: 0, v: 1, ease: { kind: 'linear' } }, { id: 'c1', f: 29, v: 5, ease: { kind: 'linear' } }] }
  props[`fx:warp:${fx}.noise`] = { v: 0.1, keys: [] }
  S.getState().updateClip(id, { props })
}, { id, fx })
const h8 = await hash(8), h20 = await hash(20)
ok(h8 !== h20, 'сжатие с ключами меняет кадр')
{
  await ev(() => window.__history.checkpoint())
  const before = JSON.stringify((await clipOf(id)).props)
  await ev(({ id, fx }) => window.__keys.writeProp(id, `fx:warp:${fx}.zone`, 0.3), { id, fx })
  await ev(() => { window.__history.checkpoint(); window.__history.undo() })
  ok(JSON.stringify((await clipOf(id)).props) === before && (await hash(8)) === h8, 'правка отменяется одним шагом, кадр прежний')
}
const copy = await ev((id) => window.__edit.duplicateClip(id, false), id)
await patch(id, { hidden: true })
ok((await clipOf(copy)).effects[0].type === 'warp' && (await hash(8)) === h8, 'копия: эффект и кадр до байта')
await patch(id, { hidden: false })
await ev((c) => window.__editor.setState((s) => ({ clips: s.clips.filter((x) => x.id !== c) })), copy)
const inner = await group([id])
ok((await hash(8)) === h8, 'слой в папке: кадр до байта')
await group([inner])
ok((await hash(8)) === h8 && (await hash(20)) === h20, 'папка в папке: кадры до байта')
await ev(({ id, fx }) => { window.__editor.getState().setSelection([id]); window.__playback.seek(0.5); window.__cuts.splitAtPlayhead() }, { id, fx })
ok((await hash(8)) === h8 && (await hash(20)) === h20, 'разрез: кадры до байта')
await ev(() => window.__persist.flush())
await page.reload(); await page.waitForFunction(() => !!window.__frame && !!window.__editor && window.__editor.getState().clips.length > 0); await wait(300)
ok((await hash(8)) === h8 && (await hash(20)) === h20, 'перезагрузка: кадры до байта')
await hookPng(page, 20, path.join(OUT, 'v2-w2-preview.png'))
await ev(() => {
  const proto = Object.getPrototypeOf(window.__comp), original = proto.render
  window.__w2Export = []
  proto.render = function (sc) {
    const out = original.call(this, sc)
    if (this !== window.__comp) {
      const gl = this.gl, data = new Uint8Array(sc.W * sc.H * 4)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, data)
      this.three.resetState()
      window.__w2Export.push({ n: Math.round(sc.time * 30), data })
    }
    return out
  }
  window.__w2Restore = () => { proto.render = original }
})
const exported = await exportTo(page, 'v2-w2-warp')
await ev(() => window.__w2Restore())
const exportEqual = await ev(async () => {
  const got = []
  for (const n of [0, 8, 20]) {
    const { data } = await window.__frame.framePixels(n), E = window.__w2Export.find((f) => f.n === n)?.data
    got.push(!!E && data.length === E.length && data.every((v, i) => v === E[i]))
  }
  return got
})
ok(exportEqual.every(Boolean), `экспорт до кодирования равен превью до байта: ${exportEqual}`)
exportFrame(exported, 20, path.join(OUT, 'v2-w2-export.png'))
const psnr = psnrOf(path.join(OUT, 'v2-w2-preview.png'), path.join(OUT, 'v2-w2-export.png'))
ok(psnr > 38, `H.264 против превью: ${psnr.toFixed(2)} дБ`)
// Маска эффекта: «Изгиб» только в полосе посередине
await reset(1280, 720, '#000000')
id = await image(photo, null, 4, true)
await snap('plain')
fx = await warp(id, { zone: 0.2, compress: 3, blur: 10 })
await snap('full')
await enable(id, fx, false); await inputFrame({ ...QUIET, zone: 0.2, compress: 3, blur: 10, center: 0.5, axis: 0 }); await enable(id, fx, true)
// Маска в единицах слоя: широкая полоса посередине, проверяются строки с запасом по обе стороны её края
await ev(({ id, fx }) => window.__layerMasks.addMask(id, 'rect', { w: 10000, h: 360 }, fx), { id, fx })
await snap('masked')
{
  const inBand = await ev(() => { const A = window.__snaps.masked, F = window.__snaps.full; let d = 0; for (let y = 330; y < 390; y++) for (let x = 1100; x < 1280; x++) { const i = ((A.H - 1 - y) * A.W + x) * 4; d = Math.max(d, Math.abs(A.data[i] - F.data[i])) } return d })
  const outside = await ev(() => { const A = window.__snaps.masked, P = window.__snaps.input; let d = 0; for (let y = 0; y < 100; y++) for (let x = 0; x < 1280; x++) { const i = ((A.H - 1 - y) * A.W + x) * 4; d = Math.max(d, Math.abs(A.data[i] - P.data[i])) } return d })
  ok(inBand <= 1 && outside === 0, `маска эффекта: внутри как без маски (${inBand}), снаружи как вход эффекта (${outside})`)
}

section('Скорость: 1920×1080 и 3840×2160, всё включено')
{
  await reset(1920, 1080, '#000000')
  const ph = await image(photo)
  const many = { zone: 0.15, compress: 6, stretch: 1.4, blur: 30, color: 30, noise: 0.2, darken: 0.2, fade: 0.1, ease: 1 }
  const g = await group([ph])
  const wfx = await warp(g, many)
  // Время эффекта — разница с тем же кадром без него: чтение кадра, папка и запас окна вычитаются. Медиана из пяти серий
  const time = (n) => ev(async (n) => {
    for (let i = 0; i < 3; i++) await window.__frame.framePixels(i)
    const runs = []
    for (let r = 0; r < 5; r++) {
      const t0 = performance.now()
      for (let i = 0; i < n; i++) await window.__frame.framePixels(i % 60)
      runs.push((performance.now() - t0) / n)
    }
    return runs.sort((a, b) => a - b)[2]
  }, n)
  const cost = async (n) => {
    const on = await time(n)
    await enable(g, wfx, false); const off = await time(n); await enable(g, wfx, true)
    return { on, off, fx: on - off }
  }
  const hd = await cost(20)
  await ev(() => window.__editor.getState().setProject({ quality: 2 }))
  const uhd = await cost(8)
  ok(hd.fx <= 8, `1920×1080, всё включено: «Изгиб» ${hd.fx.toFixed(1)} мс ≤ 8 (кадр с папкой ${hd.on.toFixed(1)} мс, без эффекта ${hd.off.toFixed(1)})`)
  ok(uhd.fx <= 25, `3840×2160: «Изгиб» ${uhd.fx.toFixed(1)} мс ≤ 25 (кадр ${uhd.on.toFixed(1)} мс, без эффекта ${uhd.off.toFixed(1)})`)
}

section('Вид: пресеты на фото, карусель рядом с образцами, линии зон на холсте')
await reset(1920, 1080, '#ffffff')
{
  const ids = []
  for (let i = 0; i < 5; i++) ids.push(await image(CARD[i], [960 + (i - 2) * 460, 540]))
  const g = await group(ids)
  await writeProp(g, 'position', [960 - 230, 540, 0])
  const pfx = await add(g)
  const presets = await ev(() => window.__fx.EFFECTS.find((d) => d.type === 'warp').presets.map((p) => p.label))
  await ev(({ g }) => window.__editor.getState().setSelection([g]), { g })
  await wait(300)
  const picked = []
  // Пресеты — списком в карточке, как у стекла: выбор настоящим списком, узнаётся по значениям
  for (const [i] of presets.entries()) {
    await page.locator(`[data-fx-preset="${pfx}"]`).selectOption(String(i))
    await wait(150)
    picked.push(await ev(({ g, pfx }) => { const c = window.__editor.getState().clips.find((c) => c.id === g); return window.__effects.fxPresetIndex(c, c.effects.find((e) => e.id === pfx)) }, { g, pfx }))
    await png(`v2-w2-preset-${i}`)
  }
  // W3 дописал свои пресеты после трёх этих: первые три на своих местах, каждый узнаётся по значениям
  ok(presets.slice(0, 3).join() === 'Сжатие краёв,Призма по краям,Растяжка вверх-вниз' && picked.join() === presets.map((_, i) => i).join(), `пресеты из списка карточки: ${presets.join(', ')} → ${picked}`)
  // Линии зон: кнопка «Править форму на холсте», настоящая мышь. Вид «Сжатие краёв»
  await page.locator(`[data-fx-preset="${pfx}"]`).selectOption('0')
  await wait(150)
  await page.locator(`[data-fx-canvas="${pfx}"]`).click()
  await wait(200)
  ok(await page.locator('[data-fx-zone]').count() === 2, 'на холсте две линии начала зон')
  const z0 = (await clipOf(g)).props[`fx:warp:${pfx}.zone`]?.v ?? 0.08
  const line = await page.locator('[data-fx-zone="end"] polyline').nth(2).boundingBox()
  const stage = await ev(() => { const b = document.querySelector('[data-stage-input]').getBoundingClientRect(); return { x: b.x, w: b.width } })
  const expectX = stage.x + (1 - z0) * stage.w
  ok(Math.abs(line.x + line.width / 2 - expectX) <= 1.5, `линия правой зоны на (1 − z)·ширины: ${(line.x + line.width / 2).toFixed(1)} ≈ ${expectX.toFixed(1)}`)
  await shot('v2-w2-zones')
  await ev(() => window.__history.checkpoint())
  const from = [line.x + line.width / 2, line.y + line.height / 2]
  await page.mouse.move(...from); await page.mouse.down()
  for (let i = 1; i <= 8; i++) await page.mouse.move(from[0] - (stage.w * 0.1 * i) / 8, from[1])
  await page.mouse.up(); await wait(150)
  const z1 = (await clipOf(g)).props[`fx:warp:${pfx}.zone`].v
  ok(Math.abs(z1 - (z0 + 0.1)) <= 0.003, `тянешь правую линию на 10% ширины влево — зона ${z0} → ${z1}`)
  await shot('v2-w2-zones-drag')
  await ev(() => { window.__history.checkpoint(); window.__history.undo() })
  ok(Math.abs(((await clipOf(g)).props[`fx:warp:${pfx}.zone`]?.v ?? 0.08) - z0) < 1e-9, 'жест отменяется одним шагом')
  await page.keyboard.press('Escape')
  await page.locator(`[data-effect="${pfx}"]`).screenshot({ path: path.join(OUT, 'v2-w2-card.png') })
}

ok(errors.length === 0, `нет ошибок в консоли: ${errors.slice(0, 2).join(' | ')}`)
await app.close()
finish()
