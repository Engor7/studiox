// W3: «Изгиб» — формы Лента и Рыбий глаз/подушка, стеклянные рёбра, направленное размытие, полосы призмы. Геометрия по формулам,
// монотонность на краях диапазона, «Заполнить кадр», рёбра по формуле bend, середина до байта, карусель в папке, стандарт, ручка центра, скорость, вид.
import fs from 'node:fs'
import path from 'node:path'
import { exportFrame, exportTo, finish, FIX, hookPng, importFile, ok, open, OUT, psnrOf, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 120) => page.waitForTimeout(ms)

// ---------- модели: те же формулы, что в шейдере (plan/NOTES.md, «Изгиб»), но обратное считается делением, а не замкнутой формой ----------
// Лента: зритель на расстоянии D длин зоны, вогнутая K = 1 — дуга 90°, выпуклая K = −1 — 30°
const RD = 0.75
const ribbonOf = (K) => {
  const sign = Math.sign(K), theta = Math.abs(K) * (K > 0 ? Math.PI / 2 : Math.PI / 6)
  const k = (RD * Math.sin(theta) + sign * (1 - Math.cos(theta))) / RD
  return { sign, theta, k, aE: theta / k }
}
const ribFwd = (a, m) => { const ph = m.k * a, Z = RD - (m.sign * (1 - Math.cos(ph))) / m.k; return { xi: (RD * Math.sin(ph)) / m.k / Z, h: RD / Z } }
function ribAt(xi, m) {
  if (xi >= 1) {
    const e = 1e-7, s = e / (ribFwd(m.aE, m).xi - ribFwd(m.aE - e, m).xi)
    return { a: m.aE + s * (xi - 1), h: ribFwd(m.aE, m).h }
  }
  let lo = 0, hi = m.aE
  for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (ribFwd(mid, m).xi < xi) lo = mid; else hi = mid }
  return { a: lo, h: ribFwd(lo, m).h }
}
/** Источник вдоль оси для точки x (пиксели от начала рамки) и высота по второй оси */
function ribbon(x, { L, Z, K }) {
  const m = ribbonOf(K), end = x - (L - Z), start = Z - x, d = Math.max(end, start)
  if (d <= 0) return { s: x, h: 1 }
  const { a, h } = ribAt(d / Z, m)
  return { s: end > 0 ? L - Z + a * Z : Z - a * Z, h }
}
// Рыбий глаз на рамке W×H: r_src = r·(1 + k₁r² + k₂r⁴), k₁ = 0,6F, k₂ = 0,6k₁²; за радиусом — касательная; «Заполнить» — дальний угол в угол
function fishModel({ W, H, F, radius = 1, aspect = 1, fill = 1, cx = 0.5, cy = 0.5 }) {
  const hw = W / 2, hh = H / 2, r = Math.max(0.05, radius)
  const N = aspect >= 0.5 ? [1 / (hw * r * Math.SQRT2), 1 / (hh * r * Math.SQRT2)] : [1 / (Math.hypot(hw, hh) * r), 1 / (Math.hypot(hw, hh) * r)]
  const C = [hw + (cx - 0.5) * W, hh + (cy - 0.5) * H]
  const k1 = 0.6 * F, k2 = 0.6 * k1 * k1, f1 = 1 + k1 + k2, d1 = 1 + 3 * k1 + 5 * k2
  const ratio = (q) => (q <= 1 ? 1 + q * q * (k1 + k2 * q * q) : (f1 + d1 * (q - 1)) / q)
  let far = 0
  for (const x of [0, W]) for (const y of [0, H]) far = Math.max(far, Math.hypot((x - C[0]) * N[0], (y - C[1]) * N[1]))
  const zoom = fill >= 0.5 && F > 0 ? 1 / ratio(far) : 1
  const src = (x, y) => { const k = zoom * ratio(Math.hypot((x - C[0]) * N[0], (y - C[1]) * N[1])); return [C[0] + (x - C[0]) * k, C[1] + (y - C[1]) * k] }
  return { src, C, N, zoom, k1, k2 }
}
// Рёбра: уклон ridge(f)·K, луч по Снеллиусу с n = 1,5, сдвиг bend·ширина: плюс увеличивает, как выпуклая линза
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
const ridge = (f, soft) => (2 * f - 1) * smooth(0, soft, f) * smooth(0, soft, 1 - f)
function bendX(s) {
  const n = Math.hypot(s, 1), nx = s / n, nz = 1 / n, eta = 1 / 1.5, k = 1 - eta * eta * (1 - nz * nz)
  const q = eta * nz - Math.sqrt(k)
  return (q * nx) / Math.max(-(-eta + q * nz), 0.2)
}
const fract = (x) => x - Math.floor(x)

// ---------- сцена ----------
const reset = (w = 1280, h = 720, background = '#000000') => ev(({ w, h, background }) => {
  window.__playback.pause()
  window.__editor.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, fxEdit: null, maskSel: null, range: null, graphOpen: false, graphFocus: null, stageView: { scale: null, ox: 0, oy: 0 } })
  window.__editor.getState().setProject({ width: w, height: h, fps: 30, quality: 1, background, motionBlur: false })
  window.__playback.seek(0)
}, { w, h, background })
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
const group = (ids) => ev((ids) => { window.__editor.getState().setSelection(ids); const g = window.__groups.groupSelection(); window.__editor.getState().setSelection([]); return g }, ids)
const patch = (id, q) => ev(({ id, q }) => window.__editor.getState().updateClip(id, q), { id, q })
const clipOf = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const writeProp = (id, key, v) => ev(({ id, key, v }) => window.__keys.writeProp(id, key, v), { id, key, v })
// Всё выключено: «Изгиб» ничего не делает. Проверка включает по одной вещи
const QUIET = { compress: 1, stretch: 1, blur: 0, color: 0, noise: 0, darken: 0, fade: 0, ease: 3, ribs: 0, prism: 0 }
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
// Вход эффекта на слое: проверочный эффект копирует его texelFetch'ем при том же запасе вокруг слоя, что у «Изгиба» (см. v2-w2-warp)
const registerCopy = () => ev(() => {
  if (window.__fx.EFFECTS.some((d) => d.type === 'w3copy')) return
  window.__fx.EFFECTS.push({
    type: 'w3copy', name: 'Копия W3', category: 'Стилизация', params: [],
    pad: (v, box) => window.__fx.EFFECTS.find((d) => d.type === 'warp').pad(window.__w3pad, box),
    render: (ctx, input) => ctx.pass('uniform sampler2D uInput; void main() { o = texelFetch(uInput, ivec2(gl_FragCoord.xy), 0); }', { uInput: input }),
  })
})
const inputFrame = async (id, fx, values, name = 'input') => {
  const full = await ev(({ id, fx }) => {
    const d = window.__fx.EFFECTS.find((d) => d.type === 'warp'), c = window.__editor.getState().clips.find((c) => c.id === id), v = {}
    for (const p of d.params) v[p.key] = c.props[`fx:warp:${fx}.${p.key}`]?.v ?? p.def
    return v
  }, { id, fx })
  await enable(id, fx, false)
  await registerCopy()
  await ev((v) => { window.__w3pad = v }, { ...full, ...values })
  const cid = await ev(({ id }) => window.__effects.addEffect(id, 'w3copy'), { id })
  await snap(name)
  await ev(({ id, cid }) => { const S = window.__editor, c = S.getState().clips.find((c) => c.id === id); S.getState().updateClip(id, { effects: c.effects.filter((e) => e.id !== cid) }) }, { id, cid })
  await enable(id, fx, true)
}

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
  // Шкала столбцов для ленты: кадр — середина картинки 2560. Красный растёт по источнику правой зоны, зелёный падает по источнику левой
  make('ramp', 2560, 720, (x) => { const X = x - 640; return [clamp(((X - 960) / 560) * 255), clamp(((320 - X) / 560) * 255), 0] })
  // Расстояние до середины кадра — для монотонности рыбьего глаза
  make('radial', 1280, 720, (x, y) => { const v = clamp((Math.hypot(x + 0.5 - 640, y + 0.5 - 360) / 734) * 255); return [v, v, v] })
  // Код положения: красный — 4·(x mod 64), зелёный — 12·⌊x/64⌋. Уровень — четверть пикселя: дизеринг вывода (±1 уровень) не больше 0,25 px
  make('code', 1280, 720, (x) => [(x % 64) * 4, Math.floor(x / 64) * 12, 0])
  // Шахматка из четырёх полей: вертикальная граница x = 1200 и горизонтальная y = 360 сходятся в правой зоне
  make('quad', 1280, 720, (x, y) => ((x < 1200) === (y < 360) ? [255, 255, 255] : [0, 0, 0]))
  make('edge', 1280, 720, (x, y) => (y < 360 ? [255, 255, 255] : [0, 0, 0]))
  make('flat', 1280, 720, () => [128, 128, 128])
  make('white', 1280, 720, () => [255, 255, 255])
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
for (const [k, b64] of Object.entries(made)) { IMG[k] = path.join(FIX, `w3-${k}.png`); fs.writeFileSync(IMG[k], Buffer.from(b64, 'base64')) }
const photo = path.join(FIX, 'photo.jpg')
// Карточки карусели — те же, что снимает v2-w2-warp
const CARD = [1, 2, 3, 4, 5].map((i) => path.join(FIX, `w2-card-${i}.jpg`))
ok(CARD.every((f) => fs.existsSync(f)), 'карточки карусели есть (их делает v2-w2-warp)')

/** Где в строке оказалась точка источника X: отображение монотонно, поиск делением */
const invert = (X, f, lo, hi) => { for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (f(m) < X) lo = m; else hi = m } return (lo + hi) / 2 }
/** Центры тёмных линий 16k + 8 вдоль ряда значений: окно ±0,45 шага вокруг предсказанного места */
function lines(values, f, n, keep = () => true) {
  const got = []
  for (let X = 8.5; X < n - 10; X += 16) {
    const u = invert(X, f, -n, 2 * n)
    if (u < 3 || u > n - 3 || !keep(u)) continue
    const c = Math.max(1e-3, f(u + 0.5) - f(u - 0.5)), hw = Math.max(1.2, (0.45 * 16) / c)
    let s = 0, w = 0
    for (let i = Math.floor(u - hw - 1); i <= Math.ceil(u + hw + 1); i++) {
      const d = 255 - values[i], at = i + 0.5
      if (Math.abs(at - u) <= hw && d > 0) { s += at * d; w += d }
    }
    if (w > 0) got.push({ X, u, m: s / w })
  }
  return got
}

// =====================================================================
section('Описание: формы, пресеты, ручки на своих местах')
{
  const info = await ev(() => {
    const d = window.__fx.EFFECTS.find((d) => d.type === 'warp')
    const shown = (v) => d.params.filter((p) => !p.when || p.when({ ...Object.fromEntries(d.params.map((q) => [q.key, q.def])), ...v })).map((p) => p.key)
    return { forms: d.params.find((p) => p.key === 'form').options.map((o) => o.label), presets: d.presets.map((p) => p.label), edges: shown({ form: 0 }), ribbon: shown({ form: 1 }), fish: shown({ form: 2 }), ribs: shown({ ribs: 1 }), canvas: d.canvas }
  })
  ok(info.forms.join() === 'Края,Лента,Рыбий глаз', `форма: ${info.forms.join(', ')}`)
  ok(info.presets.length === 9 && info.presets.slice(3).join() === 'Лента внутрь,Лента наружу,Рыбий глаз,Подушка,Стеклянные края,Стеклянная лента', `пресеты: ${info.presets.join(', ')}`)
  const has = (list, keys) => keys.every((k) => list.includes(k))
  ok(has(info.edges, ['compress', 'stretch', 'zone', 'ease']) && !has(info.edges, ['curve']) && !info.edges.includes('fish'), 'у «Краёв» — сжатие, растяжка, зона, нарастание; кривизны и силы нет')
  ok(has(info.ribbon, ['curve', 'zone', 'center']) && !info.ribbon.includes('compress') && !info.ribbon.includes('ease'), 'у «Ленты» — кривизна, зона, центр; сжатия и нарастания нет')
  ok(has(info.fish, ['fish', 'radius', 'aspect', 'fill', 'cx', 'cy']) && !info.fish.includes('zone') && !info.fish.includes('blurDir'), 'у рыбьего глаза — сила, радиус, пропорции, заполнение, центр; зон нет')
  ok(has(info.ribs, ['ribWidth', 'ribArea']) && !(await ev(() => window.__fx.EFFECTS.find((d) => d.type === 'warp').params.find((p) => p.key === 'ribWidth').when({ ribs: 0 }))), 'ширина и место рёбер — только когда рёбра включены')
  ok(info.canvas.center?.x === 'cx' && info.canvas.zones?.unless?.join() === 'form,2', 'на холсте: линии зон, у рыбьего глаза — центр')
}

// =====================================================================
section('Лента: источник вдоль оси и высота по формуле, K = ±0,5 и ±1')
// Вдоль оси — по коду положения (высота у ленты меняется вдоль строки, и любая строка сетки где-то попадает на растянутую горизонтальную линию),
// высота — по горизонтальным линиям сетки в столбцах, которые не попадают на вертикальные линии источника
await reset()
const codeLayer = await image(IMG.code)
let fx = await warp(codeLayer, { form: 1, zone: 0.25 })
const L = 1280, Z = 320
/**
 * Источник по коду положения в пикселе x, если по модели его отрезок источника [lo, hi] лежит внутри одной ячейки кода с запасом 1,5 px:
 * при сжатии пиксель усредняет отрезок, и через стык ячейки среднее красного ничего не значит. Ячейку подтверждает зелёный
 */
const decoder = async (name, y = 300) => {
  const R = await row(name, y, 0, L, 0), G = await row(name, y, 0, L, 1)
  return (x, lo, hi) => {
    const cell = Math.floor((lo + hi) / 2 / 64)
    if (lo < cell * 64 + 1.5 || hi > cell * 64 + 62.5 || Math.abs(G[x] / 12 - cell) > 0.25) return null
    return 64 * cell + R[x] / 4 + 0.5
  }
}
for (const K of [0.5, 1, -0.5, -1]) {
  await set(codeLayer, fx, { curve: K })
  await snap('code')
  const at = await decoder('code'), m = { L, Z, K }
  let worst = 0, n = 0
  // Пиксель берёт середину отрезка [s(x), s(x + 1)]; за рамкой у слоя — отражение, туда не смотрим
  for (let x = 0; x < L; x += 3) {
    const a = ribbon(x, m).s, b = ribbon(x + 1, m).s, got = at(x, Math.min(a, b), Math.max(a, b))
    if (got === null || Math.max(x + 0.5 - (L - Z), Z - x - 0.5) / Z <= 0.02 || Math.min(a, b) < 1 || Math.max(a, b) > L - 1) continue
    worst = Math.max(worst, Math.abs(got - (a + b) / 2)); n++
  }
  ok(n >= 20 && worst <= 0.5, `K = ${K}: источник в ${n} точках зон по модели ±0,5 px: ${worst.toFixed(3)}`)
}
await reset()
let id = await image(IMG.grid)
fx = await warp(id, { form: 1, zone: 0.25 })
for (const K of [0.5, 1, -0.5, -1]) {
  await set(id, fx, { curve: K })
  await snap('g')
  const m = { L, Z, K }
  let worst = 0, count = 0
  const cols = []
  for (const x0 of [1100, 1200, 1265, 40, 150]) {
    // Столбец, весь отрезок источника которого (при сжатии до 8 px) далеко от тёмных вертикальных линий 16k + 8
    let x = x0
    const clear = (x) => { const a = ribbon(x, m).s, b = ribbon(x + 1, m).s, c = ((((a + b) / 2) % 16) + 16) % 16; return Math.abs(c - 8.5) >= Math.abs(b - a) / 2 + 2.5 }
    while (!clear(x) && x < x0 + 12) x++
    if (clear(x)) cols.push(x)
  }
  for (const x of cols) {
    const h = ribbon(x + 0.5, m).h, c = await col('g', x, 0, 720)
    // Крайние линии картинки не берутся: у выпуклой ленты над ними пусто, и окно захватило бы пустоту
    for (let Y = 24.5; Y < 700; Y += 16) {
      const v = 360 + (Y - 360) * h
      if (v < 4 || v > 716) continue
      const hw = 0.45 * 16 * h
      let s = 0, w = 0
      for (let i = Math.floor(v - hw - 1); i <= Math.ceil(v + hw + 1); i++) { const d = 255 - c[i]; if (Math.abs(i + 0.5 - v) <= hw && d > 0) { s += (i + 0.5) * d; w += d } }
      if (w) { worst = Math.max(worst, Math.abs(s / w - v)); count++ }
    }
  }
  ok(count >= 20 && worst <= 0.5, `K = ${K}: высота у ${count} линий в столбцах ${cols.join(', ')} по D/Z ±0,5 px: ${worst.toFixed(3)}`)
}
await set(id, fx, { curve: 0.8 })
await png('v2-w3-ribbon-grid')

section('Рыбий глаз и подушка: линии сетки по радиальной модели, F = ±0,5 и ±1')
for (const F of [0.5, 1, -0.5, -1]) {
  await set(id, fx, { form: 2, fish: F, radius: 1, aspect: 1, fill: 1, cx: 0.5, cy: 0.5 })
  await snap('f')
  const m = fishModel({ W: 1280, H: 720, F })
  const r = await row('f', 364, 0, 1280), c = await col('f', 644, 0, 720)
  const a = lines(r, (x) => m.src(x, 364.5)[0], 1280), b = lines(c, (y) => m.src(644.5, y)[1], 720)
  const err = Math.max(...a.map((p) => Math.abs(p.m - p.u)), ...b.map((p) => Math.abs(p.m - p.u)))
  ok(a.length + b.length >= 20 && err <= 0.5, `F = ${F}: ${a.length} + ${b.length} линий по строке и столбцу, расхождение ≤ 0,5 px: ${err.toFixed(3)}`)
}
// Смещённый центр и круг вместо рамки: та же модель
await set(id, fx, { fish: 0.8, aspect: 0, cx: 0.35, cy: 0.6, fill: 0, outside: 1 })
await snap('f')
{
  const m = fishModel({ W: 1280, H: 720, F: 0.8, aspect: 0, cx: 0.35, cy: 0.6, fill: 0 })
  const a = lines(await row('f', 436, 0, 1280), (x) => m.src(x, 436.5)[0], 1280).filter((p) => p.u > 20 && p.u < 1260)
  const err = Math.max(...a.map((p) => Math.abs(p.m - p.u)))
  ok(a.length >= 20 && err <= 0.5, `центр (35%, 60%), круг, без заполнения: ${a.length} линий, расхождение ≤ 0,5 px: ${err.toFixed(3)}`)
}
await set(id, fx, { fish: 0.8, aspect: 1, cx: 0.5, cy: 0.5, fill: 1, outside: 0 })
await png('v2-w3-fish-grid')

// =====================================================================
section('Монотонность на краях диапазона: лента K = ±1 по шкале столбцов, рыбий глаз F = ±1 по радиусу')
/** Наибольший провал ниже уже достигнутого вдоль ряда */
const drop = (a) => { let top = -Infinity, d = 0; for (const v of a) { top = Math.max(top, v); d = Math.max(d, top - v) } return d }
await reset()
{
  const rampLayer = await image(IMG.ramp)
  const folder = await group([rampLayer])
  fx = await warp(folder, { form: 1, zone: 0.25 })
  for (const K of [1, -1]) {
    await set(folder, fx, { curve: K })
    await snap('ramp')
    const r = await row('ramp', 300, 960, 1280, 0), gch = await row('ramp', 300, 0, 320, 1)
    // Вывод дизерингуется: на пологой шкале (у вогнутой ленты 0,15 уровня на пиксель) соседние пиксели прыгают на уровень.
    // Складка отображения развернула бы шкалу на многие пиксели, поэтому провал ниже уже достигнутого — не больше уровня
    const up = drop(r) <= 1, down = drop(gch.map((v) => -v)) <= 1
    const tail = r.slice(-40), strict = K > 0 || tail.every((v, i) => i < 2 || v > tail[i - 2])
    ok(up && down && strict, `K = ${K}: источник растёт вдоль строки — правая зона ${up}, левая ${down}${K < 0 ? `, у края строго через пиксель ${strict}` : ''}`)
    const expect = ((ribbon(1279.5, { L, Z, K }).s - 960) / 560) * 255
    ok(Math.abs(r.at(-1) - expect) <= 2, `K = ${K}: край берёт из источника ${r.at(-1)} ≈ ${expect.toFixed(1)} (у выпуклой — из-за кадра)`)
  }
}
await reset()
id = await image(IMG.radial)
fx = await warp(id, { form: 2, outside: 1 })
for (const [F, fill] of [[1, 1], [1, 0], [-1, 1]]) {
  await set(id, fx, { fish: F, fill })
  await snap('rad')
  const rays = await ev(() => {
    const { data, W, H } = window.__snaps.rad, at = (x, y) => data[((H - 1 - y) * W + x) * 4]
    const out = []
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      const v = []
      for (let i = 0; ; i++) {
        const x = dx >= 0 ? 640 + dx * i : 639 - i, y = dy >= 0 ? 360 + dy * i : 359 - i
        if (x < 0 || x >= W || y < 0 || y >= H) break
        v.push(at(x, y))
      }
      out.push(v)
    }
    return out
  })
  const bad = rays.map(drop)
  ok(bad.every((n) => n <= 1), `F = ${F}${fill ? '' : ', без заполнения'}: по восьми лучам от центра яркость не убывает с точностью дизеринга (провалы ${bad.join(',')})`)
}

// =====================================================================
section('Заполнить кадр: у бочки F = 1 в углах нет пустоты и отражения')
// Белое над чёрным фоном, «За краем» — прозрачно: любой отсчёт из-за рамки слоя затемнил бы край. Белое 1,0 точно в половинных числах — дизеринг его не трогает
await reset(1280, 720, '#000000')
id = await image(IMG.white)
fx = await warp(id, { form: 2, fish: 1, fill: 1, outside: 2 })
{
  const border = async () => {
    await snap('fill')
    return ev(() => {
      const { data, W, H } = window.__snaps.fill, v = []
      for (let x = 0; x < W; x++) for (const y of [0, H - 1]) v.push(data[((H - 1 - y) * W + x) * 4])
      for (let y = 0; y < H; y++) for (const x of [0, W - 1]) v.push(data[((H - 1 - y) * W + x) * 4])
      return v
    })
  }
  const b1 = await border()
  // Выборка из-за рамки — минимум 1/8 отсчётов пикселя, падение на 32 уровня. 254 у левого края — дизеринг значения 254,6 (линейная выборка у самого края), не пустота
  ok(b1.every((v) => v >= 253), `по всей рамке и в углах — картинка: ${Math.min(...b1)}…${Math.max(...b1)} (≥ 253)`)
  await set(id, fx, { fill: 0 })
  const b0 = await border()
  ok(b0[0] === 0, `без заполнения угол пуст (${b0[0]}): правило «За краем» — прозрачно`)
}
await reset(1920, 1080, '#ffffff')
id = await image(photo, null, 4, true)
fx = await warp(id, { form: 2, fish: 1, fill: 1 })
await png('v2-w3-barrel')
await set(id, fx, { fish: -1 })
await png('v2-w3-pincushion')

// =====================================================================
section('Рёбра: период равен ширине, сдвиг по формуле bend, в зонах середина до байта')
await reset()
id = await image(IMG.code)
const W40 = 40
for (const K of [1, -1.5]) {
  fx = await warp(id, { form: 0, zone: 0, ribs: K, ribWidth: W40, ribArea: 1 })
  await snap('rib')
  const at = await decoder('rib')
  const soft = Math.min(0.5, Math.max(0.02, 1.5 / W40))
  const model = (u) => bendX(ridge(fract((u - L / 2 + W40 / 2) / W40), soft) * K) * W40
  // Сдвиг в пикселе: середина отрезка [M(x), M(x + 1)], M(u) = u + сдвиг(u)
  const got = Array.from({ length: L }, (_, x) => { const a = x + model(x), b = x + 1 + model(x + 1), v = at(x, Math.min(a, b), Math.max(a, b)); return v === null ? null : v - (x + 0.5) })
  let worst = 0, n = 0
  for (let x = 0; x < L; x++) {
    const f = fract((x + 0.5 - L / 2 + W40 / 2) / W40)
    if (got[x] === null || f < 0.1 || f > 0.9) continue
    worst = Math.max(worst, Math.abs(got[x] - (model(x) + model(x + 1)) / 2)); n++
  }
  ok(n > 500 && worst <= 0.5, `K = ${K}: сдвиг на склонах ребра по bend ±0,5 px: ${n} точек, расхождение ${worst.toFixed(3)}`)
  // Период: середины рёбер — где сдвиг проходит через ноль на склоне (не у стыка). Все они — на одной сетке с шагом ширины ±1 px
  const zeros = []
  for (let x = 1; x < L; x++) {
    const a = got[x - 1], b = got[x]
    if (a === null || b === null || Math.abs(b - a) > 3) continue
    if (K > 0 ? a > 0 && b <= 0 : a < 0 && b >= 0) zeros.push(x - 0.5 + a / (a - b))
  }
  const off = zeros.map((z) => { const q = (z - zeros[0]) / W40; return Math.abs(q - Math.round(q)) * W40 })
  const span = (zeros.at(-1) - zeros[0]) / W40
  ok(zeros.length >= 20 && Math.max(...off) <= 1 && Math.abs(span - Math.round(span)) * W40 <= 1, `K = ${K}: ${zeros.length} середин рёбер на сетке с шагом ${W40} px: отклонение ≤ 1 px (${Math.max(...off).toFixed(2)})`)
  await ev(({ id }) => { const S = window.__editor, c = S.getState().clips.find((c) => c.id === id); S.getState().updateClip(id, { effects: [] }) }, { id })
}
await reset()
id = await image(photo, null, 4, true)
fx = await warp(id, { form: 0, zone: 0.2, ribs: 2, ribWidth: 30, ribArea: 0 })
await snap('ribZones')
await inputFrame(id, fx, {})
{
  const m = await diff('ribZones', 'input', 257, 1023), z = await diff('ribZones', 'input', 0, 256)
  ok(m.count === 0 && z.count > 5000, `«Только в зонах»: середина до байта (${m.count}), в зонах изменено ${z.count}`)
}
for (const form of [1, 2]) {
  await set(id, fx, { form, curve: 0, fish: 0, ribs: 1.2, ribArea: 0 })
  await snap('ribOnly')
  await inputFrame(id, fx, {})
  const all = await diff('ribOnly', 'input')
  ok(all.count > 1000, `рёбра поверх ${form === 1 ? 'ленты' : 'рыбьего глаза'} без изгиба работают сами: изменено ${all.count}`)
}
await set(id, fx, { form: 0, ribs: 2, ribWidth: 30, ribArea: 0 })
await png('v2-w3-ribs')

// =====================================================================
section('Направленное размытие «Вдоль растяжки»: горизонтальная граница размыта, вертикальная — нет')
await reset()
id = await image(IMG.quad)
fx = await warp(id, { form: 0, zone: 0.15, blur: 6, blurStart: 0, blurDir: 1 })
await snap('dir')
{
  const Zq = 0.15 * 1280
  const across = await row('dir', 200, 1185, 1215)
  const soft = across.filter((v) => v > 3 && v < 252).length
  ok(soft <= 1, `вертикальная граница x = 1200 в зоне резкая: промежуточных пикселей ${soft} (≤ 1)`)
  // Горизонтальная граница y = 360 у столбца 1270: смесь уровней 2σ/3 и σ с той же дисперсией, что у нужного σ (как в W2)
  const x = 1270, t = (x + 0.5 - (L - Zq)) / Zq, g = t * t, sigma = 6 * g, f = 3 * g, l = Math.min(Math.floor(f), 2)
  const w = (f * f - l * l) / (2 * l + 1), s1 = (6 * l) / 3, s2 = (6 * (l + 1)) / 3
  const erf = (z) => { const s = Math.sign(z), a = Math.abs(z), q = 1 / (1 + 0.3275911 * a); return s * (1 - ((((1.061405429 * q - 1.453152027) * q + 1.421413741) * q - 0.284496736) * q + 0.254829592) * q * Math.exp(-a * a)) }
  const step = (s, y) => (s <= 0 ? (y < 360 ? 1 : 0) : 0.5 * (1 + erf((360 - y) / (s * Math.SQRT2))))
  const c = await col('dir', x, 340, 380)
  let worst = 0
  // Справа от x = 1200 сверху чёрное, снизу белое
  c.forEach((v, i) => { const y = 340 + i + 0.5, e = 255 * (1 - ((1 - w) * step(s1, y) + w * step(s2, y))); worst = Math.max(worst, Math.abs(v - e)) })
  // Допуск 3 уровня: дискретные отсчёты гауссианы с шагом около пикселя и половинные числа цели
  ok(sigma > 5 && worst <= 3, `горизонтальная граница размыта по σ = ${sigma.toFixed(2)} px: отклонение от гауссианы ≤ 3 уровня (${worst.toFixed(2)})`)
  await set(id, fx, { blurDir: 0 })
  await snap('dir2')
  const both = (await row('dir2', 200, 1185, 1215)).filter((v) => v > 3 && v < 252).length
  ok(both >= 6, `для сравнения, «Во все стороны»: та же вертикальная граница размыта на ${both} px`)
}

section('Полосы призмы: по формуле, только на изображении, по умолчанию выключены')
await reset()
id = await image(IMG.flat)
fx = await warp(id, { form: 0, zone: 0.2, prism: 1 })
await snap('prism')
{
  const Zp = 256
  let worst = 0, n = 0
  const ch = await Promise.all([0, 1, 2].map((k) => row('prism', 300, 1024, 1280, k)))
  for (let i = 0; i < 256; i += 8) {
    const t = (1024 + i + 0.5 - (L - Zp)) / Zp, g = t * t
    for (const k of [0, 1, 2]) {
      const hue = 0.5 + 0.5 * Math.cos(2 * Math.PI * (1.5 * t + k / 3)), e = Math.min(255, 128 * (1 + g * (2 * hue - 1)))
      worst = Math.max(worst, Math.abs(ch[k][i] - e)); n++
    }
  }
  ok(n >= 90 && worst <= 1.5, `цвет в зоне — 128·(1 + g·(2·радуга − 1)): ${n} значений, отклонение ≤ 1,5 уровня (${worst.toFixed(2)})`)
}
await reset()
id = await image(IMG.edge)
fx = await warp(id, { form: 0, zone: 0.25, prism: 1 })
await snap('prismBW')
{
  const bottom = await row('prismBW', 600, 0, 1280)
  ok(bottom.every((v) => v === 0), 'на чистом чёрном полос нет')
}
ok(await ev(() => window.__fx.EFFECTS.find((d) => d.type === 'warp').params.find((p) => p.key === 'prism').def === 0), 'полосы призмы по умолчанию 0')

// =====================================================================
section('Вместе: «Края» + рёбра на карусели в папке — фон до байта, зоны на месте')
await reset(1920, 1080, '#000000')
{
  const bg = await image(photo)
  const ids = []
  for (let i = 0; i < 5; i++) ids.push(await image(CARD[i], [960 + (i - 2) * 460, 540]))
  const folder = await group(ids)
  await ev((g) => {
    const S = window.__editor, c = S.getState().clips.find((c) => c.id === g)
    S.getState().updateClip(g, { props: { ...c.props, position: { v: [960, 540, 0], keys: [{ id: 'p0', f: 0, v: [1290, 540, 0], ease: { kind: 'linear' } }, { id: 'p1', f: 60, v: [600, 540, 0], ease: { kind: 'linear' } }] } } })
  }, folder)
  const ffx = await add(folder)
  await set(folder, ffx, { zone: 0.06, compress: 1.5, stretch: 1.1, blur: 4, blurStart: 0.2, blurDir: 1, color: 3, noise: 0, ribs: 2, ribWidth: 48 })
  const Zc = 0.06 * 1920
  let bad = 0, rimMax = 0, gap = 0, outside = 0, inside = 0
  for (const n of [0, 30, 60]) {
    await snap('all', n)
    await patch(folder, { hidden: true }); await snap('bgOnly', n); await patch(folder, { hidden: false })
    await patch(bg, { hidden: true })
    await snap('fBlack', n)
    await ev(() => window.__editor.getState().setProject({ background: '#ffffff' })); await snap('fWhite', n)
    await ev(() => window.__editor.getState().setProject({ background: '#000000' }))
    await enable(folder, ffx, false); await snap('plain', n); await enable(folder, ffx, true)
    await patch(bg, { hidden: false })
    const r = await ev(({ Zc }) => {
      const A = window.__snaps.all.data, G = window.__snaps.bgOnly.data, K = window.__snaps.fBlack.data, Wh = window.__snaps.fWhite.data, P = window.__snaps.plain.data, { W: w, H: h } = window.__snaps.all
      const full = new Int32Array((w + 1) * (h + 1))
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, filled = K[i] || K[i + 1] || K[i + 2] || Wh[i] !== 255 || Wh[i + 1] !== 255 || Wh[i + 2] !== 255 ? 1 : 0
        full[(y + 1) * (w + 1) + x + 1] = filled + full[y * (w + 1) + x + 1] + full[(y + 1) * (w + 1) + x] - full[y * (w + 1) + x]
      }
      const near = (x, y, r) => { const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r), x1 = Math.min(w, x + r + 1), y1 = Math.min(h, y + r + 1); return full[y1 * (w + 1) + x1] - full[y0 * (w + 1) + x1] - full[y1 * (w + 1) + x0] + full[y0 * (w + 1) + x0] }
      let gap = 0, bad = 0, rim = 0, outside = 0, inside = 0
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4
        // Изменения от эффекта — только в зонах: где бы ни была папка, середина как без него
        const changed = K[i] !== P[i] || K[i + 1] !== P[i + 1] || K[i + 2] !== P[i + 2]
        if (changed) { if (x >= Zc + 1 && x < w - Zc - 1) outside++; else inside++ }
        if (near(x, y, 0)) continue
        const d = Math.max(Math.abs(A[i] - G[i]), Math.abs(A[i + 1] - G[i + 1]), Math.abs(A[i + 2] - G[i + 2]))
        if (near(x, y, 6)) { rim = Math.max(rim, d); continue }
        if (x < Zc || x >= w - Zc) gap++
        if (d) bad++
      }
      return { gap, bad, rim, outside, inside }
    }, { Zc })
    bad += r.bad; gap += r.gap; rimMax = Math.max(rimMax, r.rim); outside += r.outside; inside += r.inside
  }
  ok(bad === 0 && gap > 10000 && rimMax <= 1, `фон до байта в кадрах 0, 30, 60 там, где папка пуста: ${bad} отличий, ${gap} пикселей промежутков в зонах, у края размытия ≤ 1 (${rimMax})`)
  ok(outside === 0 && inside > 20000, `папка едет, а эффект меняет только зоны у краёв кадра: вне зон ${outside}, в зонах ${inside}`)
  await png('v2-w3-glass-edges', 30)
}

// =====================================================================
section('По стандарту: нейтральное, чуть выше нуля, ключи, отмена, копия, папка, разрез, перезагрузка, экспорт')
await reset(1280, 720, '#000000')
id = await image(photo, null, 4, true)
await snap('none')
fx = await warp(id, { form: 1, curve: 0, zone: 0.2 })
await snap('neutral')
ok((await diff('neutral', 'none')).count === 0, 'лента без кривизны и отделки: кадр до байта как без эффекта')
await set(id, fx, { form: 2, fish: 0 })
await snap('neutral')
ok((await diff('neutral', 'none')).count === 0, 'рыбий глаз без силы: кадр до байта')
await set(id, fx, { form: 0, ribs: 0, ribArea: 1, prism: 0 })
await snap('neutral')
ok((await diff('neutral', 'none')).count === 0, '«Края» без сил, рёбра 0: кадр до байта')
for (const [label, values, middle] of [['кривизна 0,01', { form: 1, curve: 0.01 }, true], ['полосы призмы 0,01', { form: 1, curve: 0, prism: 0.01 }, true], ['сила рыбьего глаза 0,01', { form: 2, fish: 0.01 }, false], ['рёбра 0,01 по всей цели', { form: 0, ribs: 0.01, ribWidth: 20, ribArea: 1 }, false]]) {
  await set(id, fx, { ...QUIET, form: 0, curve: 0, fish: 0, ribArea: 0, ...values })
  await snap('one')
  await inputFrame(id, fx, {})
  if (middle) {
    const m = await diff('one', 'input', 257, 1023), z = await diff('one', 'input', 0, 256)
    ok(m.count === 0 && z.count > 0, `только ${label}: середина до байта, в зонах изменено ${z.count}`)
  } else ok((await diff('one', 'input')).count > 0, `только ${label}: кадр изменён`)
}
await set(id, fx, { ...QUIET, form: 1, zone: 0.25, noise: 0.1, ribs: 0.6, ribWidth: 30 })
await ev(({ id, fx }) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), props = { ...c.props }
  props[`fx:warp:${fx}.curve`] = { v: 0, keys: [{ id: 'k0', f: 0, v: -1, ease: { kind: 'linear' } }, { id: 'k1', f: 29, v: 1, ease: { kind: 'linear' } }] }
  S.getState().updateClip(id, { props })
}, { id, fx })
const h8 = await hash(8), h20 = await hash(20)
ok(h8 !== h20, 'кривизна с ключами меняет кадр')
ok((await hash(8)) === h8, 'кадр дважды — до байта')
{
  await ev(() => window.__history.checkpoint())
  const before = JSON.stringify((await clipOf(id)).props)
  await ev(({ id, fx }) => window.__keys.writeProp(id, `fx:warp:${fx}.form`, 2), { id, fx })
  await ev(() => { window.__history.checkpoint(); window.__history.undo() })
  ok(JSON.stringify((await clipOf(id)).props) === before && (await hash(8)) === h8, 'смена формы отменяется одним шагом, кадр прежний')
}
const copy = await ev((id) => window.__edit.duplicateClip(id, false), id)
await patch(id, { hidden: true })
ok((await clipOf(copy)).effects[0].type === 'warp' && (await hash(8)) === h8, 'копия: эффект и кадр до байта')
await patch(id, { hidden: false })
await ev((c) => window.__editor.setState((s) => ({ clips: s.clips.filter((x) => x.id !== c) })), copy)
await group([id])
ok((await hash(8)) === h8 && (await hash(20)) === h20, 'слой в папке: кадры до байта')
await ev(({ id }) => { window.__editor.getState().setSelection([id]); window.__playback.seek(0.5); window.__cuts.splitAtPlayhead() }, { id })
ok((await hash(8)) === h8 && (await hash(20)) === h20, 'разрез: кадры до байта')
await ev(() => window.__persist.flush())
await page.reload(); await page.waitForFunction(() => !!window.__frame && !!window.__editor && window.__editor.getState().clips.length > 0); await wait(300)
ok((await hash(8)) === h8 && (await hash(20)) === h20, 'перезагрузка: кадры до байта')
await hookPng(page, 20, path.join(OUT, 'v2-w3-preview.png'))
await ev(() => {
  const proto = Object.getPrototypeOf(window.__comp), original = proto.render
  window.__w3Export = []
  proto.render = function (sc) {
    const out = original.call(this, sc)
    if (this !== window.__comp) {
      const gl = this.gl, data = new Uint8Array(sc.W * sc.H * 4)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, data)
      this.three.resetState()
      window.__w3Export.push({ n: Math.round(sc.time * 30), data })
    }
    return out
  }
  window.__w3Restore = () => { proto.render = original }
})
const exported = await exportTo(page, 'v2-w3-warp')
await ev(() => window.__w3Restore())
const exportEqual = await ev(async () => {
  const got = []
  for (const n of [0, 8, 20]) {
    const { data } = await window.__frame.framePixels(n), E = window.__w3Export.find((f) => f.n === n)?.data
    got.push(!!E && data.length === E.length && data.every((v, i) => v === E[i]))
  }
  return got
})
ok(exportEqual.every(Boolean), `экспорт до кодирования равен превью до байта: ${exportEqual}`)
exportFrame(exported, 20, path.join(OUT, 'v2-w3-export.png'))
const psnr = psnrOf(path.join(OUT, 'v2-w3-preview.png'), path.join(OUT, 'v2-w3-export.png'))
ok(psnr > 38, `H.264 против превью: ${psnr.toFixed(2)} дБ`)

// =====================================================================
section('Холст: у ленты — линии зон, у рыбьего глаза — ручка центра и радиус, настоящая мышь')
await reset(1280, 720, '#000000')
id = await image(photo, null, 4, true)
fx = await warp(id, { form: 1, zone: 0.2 })
await ev((id) => window.__editor.getState().setSelection([id]), id)
await wait(300)
await page.locator(`[data-fx-canvas="${fx}"]`).click()
await wait(200)
ok(await page.locator('[data-fx-zone]').count() === 2 && await page.locator('[data-fx-handle="center"]').count() === 0, 'лента: две линии зон, ручки центра нет')
await set(id, fx, { form: 2, fish: 0.6 })
await wait(200)
ok(await page.locator('[data-fx-zone]').count() === 0 && await page.locator('[data-fx-handle="center"]').count() === 1 && await page.locator('[data-fx-handle="radius"]').count() === 1, 'рыбий глаз: ручка центра и радиуса, линий зон нет')
await shot('v2-w3-center')
{
  const stage = await ev(() => { const b = document.querySelector('[data-stage-input]').getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height } })
  const hb = await page.locator('[data-fx-handle="center"]').boundingBox()
  const from = [hb.x + hb.width / 2, hb.y + hb.height / 2]
  ok(Math.abs(from[0] - (stage.x + stage.w / 2)) <= 1.5 && Math.abs(from[1] - (stage.y + stage.h / 2)) <= 1.5, 'ручка центра — в середине рамки')
  await ev(() => window.__history.checkpoint())
  await page.mouse.move(...from); await page.mouse.down()
  for (let i = 1; i <= 8; i++) await page.mouse.move(from[0] + (stage.w * 0.2 * i) / 8, from[1] - (stage.h * 0.1 * i) / 8)
  await page.mouse.up(); await wait(150)
  const p = (await clipOf(id)).props
  const cx = p[`fx:warp:${fx}.cx`].v, cy = p[`fx:warp:${fx}.cy`].v
  ok(Math.abs(cx - 0.7) <= 0.01 && Math.abs(cy - 0.4) <= 0.01, `тянешь центр на 20% вправо и 10% вверх: (${cx.toFixed(3)}, ${cy.toFixed(3)})`)
  await snap('moved')
  await set(id, fx, { cx: 0.5, cy: 0.5 })
  await snap('back')
  ok((await diff('moved', 'back')).count > 1000, 'центр рыбьего глаза меняет кадр')
  await shot('v2-w3-center-drag')
  await ev(() => { window.__history.checkpoint(); window.__history.undo() })
  await page.keyboard.press('Escape')
}

// =====================================================================
section('Скорость: 1920×1080, любая форма + рёбра + всё включено — до 10 мс')
{
  await reset(1920, 1080, '#000000')
  const ph = await image(photo)
  const g = await group([ph])
  const all = { zone: 0.25, blur: 30, color: 30, noise: 0.2, darken: 0.2, fade: 0.1, prism: 0.5, ribs: 1.5, ribWidth: 40, ribArea: 1, compress: 6, stretch: 1.4 }
  const wfx = await warp(g, all)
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
  const report = []
  for (const [label, v] of [['Края', { form: 0 }], ['Лента', { form: 1, curve: -1 }], ['Рыбий глаз', { form: 2, fish: 1, fill: 0 }], ['Лента, вдоль растяжки', { form: 1, curve: 1, blurDir: 1 }]]) {
    await set(g, wfx, v)
    const on = await time(20)
    await enable(g, wfx, false); const off = await time(20); await enable(g, wfx, true)
    report.push({ label, fx: on - off, on })
  }
  ok(report.every((r) => r.fx <= 10), `«Изгиб» поверх кадра без него: ${report.map((r) => `${r.label} ${r.fx.toFixed(1)} мс (кадр ${r.on.toFixed(1)})`).join(', ')}`)
}

// =====================================================================
section('Вид: пресеты на фото и на карусели, лента рядом с curveflow, стеклянные края рядом с endless')
await reset(1920, 1080, '#ffffff')
{
  const ph = await image(photo, null, 4, true)
  const pfx = await add(ph)
  const presets = await ev(() => window.__fx.EFFECTS.find((d) => d.type === 'warp').presets.map((p) => p.label))
  await ev((id) => window.__editor.getState().setSelection([id]), ph)
  await wait(300)
  const picked = []
  for (let i = 3; i < presets.length; i++) {
    await page.locator(`[data-fx-preset="${pfx}"]`).selectOption(String(i))
    await wait(150)
    picked.push(await ev(({ ph, pfx }) => { const c = window.__editor.getState().clips.find((c) => c.id === ph); return window.__effects.fxPresetIndex(c, c.effects.find((e) => e.id === pfx)) }, { ph, pfx }))
    await png(`v2-w3-preset-${i}`)
  }
  ok(picked.join() === '3,4,5,6,7,8', `пресеты W3 выбираются списком карточки и узнаются: ${picked}`)
  await page.locator(`[data-effect="${pfx}"]`).screenshot({ path: path.join(OUT, 'v2-w3-card.png') })
}
await reset(1920, 1080, '#ececec')
{
  const ids = []
  // Карточки 420×560 в 0,7 натурального размера, с промежутками — ряд шире кадра, как у образцов
  for (let i = 0; i < 7; i++) ids.push(await image(CARD[i % 5], [960 + (i - 3) * 330, 540]))
  for (const c of ids) { const k = (await clipOf(c)).props.scale.v[0] * 0.7; await writeProp(c, 'scale', [k, k, 1]) }
  const g = await group(ids)
  const gfx = await add(g)
  for (let i = 3; i < 9; i++) {
    await ev(({ g, gfx, i }) => {
      const d = window.__fx.EFFECTS.find((d) => d.type === 'warp'), p = d.presets[i], S = window.__editor, c = S.getState().clips.find((c) => c.id === g), props = { ...c.props }
      for (const q of d.params) props[`fx:warp:${gfx}.${q.key}`] = { v: p.values[q.key] ?? q.def, keys: [] }
      S.getState().updateClip(g, { props })
    }, { g, gfx, i })
    await png(`v2-w3-carousel-${i}`)
  }
}

ok(errors.length === 0, `нет ошибок в консоли: ${errors.slice(0, 2).join(' | ')}`)
await app.close()
finish()
