// Эффект «Glass»: преломление, линза, дисперсия, цвет, свет, узор и тень — по формулам; фон и сам слой, текст, 3D, ключи, экспорт, интерфейс.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { exportTo, finish, FIX, fixtures, importFile, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 120) => page.waitForTimeout(ms)

// Серый клин 640×360: значение пикселя x — round(x·255/639). По нему сдвиг луча читается числом
const RAMP = path.join(FIX, 'glass-ramp.png')
if (!fs.existsSync(RAMP)) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', "nullsrc=s=640x360,format=rgb24,geq=r='X*255/639':g='X*255/639':b='X*255/639'", '-frames:v', '1', RAMP])
// ffmpeg отбрасывает дробь: тексель i хранит floor(i·255/639). Отсчёт в точке P (пиксели кадра) — линейная выборка между центрами текселей
const texel = (i) => Math.floor((Math.min(639, Math.max(0, i)) * 255) / 639)
const ramp = (P) => {
  const q = P - 0.5, i = Math.floor(q)
  return texel(i) + (texel(i + 1) - texel(i)) * (q - i)
}
/** Что видно в пикселе x, если луч смещён на shift пикселей. */
const seen = (x, shift = 0) => Array(3).fill(ramp(x + 0.5 + shift))

const reset = (size = [640, 360], background = '#000000') => ev(({ size, background }) => {
  window.__playback.pause()
  window.__editor.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, fxEdit: null, maskSel: null, range: null, graphOpen: false, graphFocus: null, stageView: { scale: null, ox: 0, oy: 0 } })
  window.__editor.getState().setProject({ width: size[0], height: size[1], fps: 30, quality: 1, background, motionBlur: false })
  window.__playback.seek(0)
}, { size, background })
const shape = (values = {}, extra = {}) => ev(({ values, extra }) => {
  const S = window.__editor, P = S.getState().project
  const c = window.__project.newShapeClip(P, 0, { duration: 2, ...extra }, { radius: 0, size: [320, 200, 0], fill: [1, 1, 1, 1], strokeWidth: 0, ...values })
  S.getState().setSelection([]); S.getState().addClip(c); S.getState().setSelection([c.id])
  return c.id
}, { values, extra })
const text = (values = {}, extra = {}) => ev(({ values, extra }) => {
  const S = window.__editor, P = S.getState().project
  const c = window.__project.newTextClip(P, 0, { duration: 2, text: 'СТЕКЛО', ...extra }, { fontSize: 110, position: [320, 180, 0], ...values })
  S.getState().setSelection([]); S.getState().addClip(c); S.getState().setSelection([c.id])
  return c.id
}, { values, extra })
const image = async (file, scale = 1, duration = 2) => {
  const count = await ev(() => window.__editor.getState().clips.length)
  await importFile(page, file, count + 1)
  return ev(({ scale, duration }) => {
    const S = window.__editor, c = S.getState().clips.at(-1), P = S.getState().project
    window.__keys.writeProp(c.id, 'scale', [scale, scale, 1])
    window.__keys.writeProp(c.id, 'position', [P.width / 2, P.height / 2, 0])
    S.getState().updateClip(c.id, { duration }); S.getState().setSelection([])
    return c.id
  }, { scale, duration })
}
const patch = (id, p) => ev(({ id, p }) => window.__editor.getState().updateClip(id, p), { id, p })
const prop = (id, path, v, keys = []) => ev(({ id, path, v, keys }) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id)
  S.getState().updateClip(id, { props: { ...c.props, [path]: { v, keys: keys.map(([f, val], i) => ({ id: `${path}${i}`, f, v: val, ease: { kind: 'linear' } })) } } })
}, { id, path, v, keys })
const clip = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const add = (id, type = 'glass') => ev(({ id, type }) => window.__effects.addEffect(id, type), { id, type })
// Всё выключено: стекло ничего не делает. Проверка включает по одной вещи и сверяет её с формулой
const QUIET = { edge: 0, refraction: 0, lens: 0, frost: 0, dispersion: 0, rim: 0, volume: 0, spec: 0, irid: 0, sheen: 0, tintAmount: 0, saturation: 1, brightness: 0, shadow: 0 }
const set = (id, fx, values) => ev(({ id, fx, values }) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), props = { ...c.props }
  for (const [k, v] of Object.entries(values)) props[`fx:glass:${fx}.${k}`] = { v, keys: [] }
  S.getState().updateClip(id, { props })
}, { id, fx, values })
const glass = async (id, values = {}, quiet = true) => {
  const fx = await add(id)
  await set(id, fx, { ...(quiet ? QUIET : {}), ...values })
  return fx
}
const snap = (name, n = 0) => ev(async ({ name, n }) => {
  await (await import('/src/lib/text.ts')).ensureFonts(window.__editor.getState().clips)
  window.__snaps ??= {}; window.__snaps[name] = await window.__frame.framePixels(n)
}, { name, n })
const pixel = (name, x, y) => ev(({ name, x, y }) => {
  const { data, W, H } = window.__snaps[name], i = ((H - 1 - y) * W + x) * 4
  return Array.from(data.slice(i, i + 4))
}, { name, x, y })
const diff = (a, b) => ev(({ a, b }) => {
  const A = window.__snaps[a].data, B = window.__snaps[b].data
  let max = 0, count = 0
  for (let i = 0; i < A.length; i++) { const d = Math.abs(A[i] - B[i]); max = Math.max(max, d); if (d) count++ }
  return { max, count }
}, { a, b })
const hash = (n = 0) => ev(async (n) => {
  const { data } = await window.__frame.framePixels(n)
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).join(',')
}, n)
const png = async (name, n = 0) => {
  await ev(async () => (await import('/src/lib/text.ts')).ensureFonts(window.__editor.getState().clips))
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(await ev((n) => window.__frame.framePng(n), n), 'base64'))
}
// Допуск ±1 уровень: округление в 8 бит и дизеринг вывода (±0,5 уровня)
const near = (got, want, eps = 1) => want.every((v, i) => Math.abs(got[i] - v) <= eps)
// Отклонение луча, прошедшего поверхность с уклоном s, от прямого взгляда: тот же закон Снеллиуса, что в шейдере
const bend = (s) => {
  const a = Math.atan(s)
  return Math.tan(a - Math.asin(Math.sin(a) / 1.5))
}
const cdf = (z) => {
  let sum = 0
  for (let t = -8; t < z; t += 0.0005) sum += Math.exp(-0.5 * t * t) * 0.0005
  return sum / Math.sqrt(2 * Math.PI)
}
const edgeBlur = (x, sigma) => {
  let sum = 0, total = 0
  for (let i = -Math.ceil(sigma * 6); i <= Math.ceil(sigma * 6); i++) {
    const w = Math.exp(-0.5 * (i / sigma) ** 2)
    total += w; if (x - i < 320) sum += w
  }
  return (255 * sum) / total
}
const names = await ev(() => window.__fx.EFFECTS.find((e) => e.type === 'glass').presets.map((p) => p.label))

try {
section('Описание и добавление')
const def = await ev(() => {
  const d = window.__fx.EFFECTS.find((e) => e.type === 'glass')
  return { name: d.name, category: d.category, groups: [...new Set(d.params.map((p) => p.group).filter(Boolean))], first: Object.keys(d.presets[0].values).length }
})
ok(def.name === 'Glass' && def.category === 'Стилизация' && def.first === 0, `эффект «Glass» в разделе «Стилизация», первый пресет — значения по умолчанию`)
ok(['Искажение', 'Свет', 'Цвет', 'Поверхность', 'Тень', 'Движение', 'Переход'].every((g) => def.groups.includes(g)), `группы настроек: ${def.groups.join(', ')}`)

await reset()
let id = await shape({ fill: [0.2, 0.5, 1, 1] })
await ev(() => window.__history.checkpoint())
const before = JSON.stringify(await clip(id))
let fx = await add(id)
let c = await clip(id)
ok(c.fxTarget === 'back' && c.props.fill.v[3] === 0 && c.props.fill.v[0] === 0.2 && c.effects.length === 1, 'стекло на фигуре: сразу на фон, заливка прозрачная, цвет заливки сохранён')
ok(await ev(({ id, fx }) => { const c = window.__editor.getState().clips.find((c) => c.id === id); return window.__effects.fxPresetIndex(c, c.effects.find((e) => e.id === fx)) }, { id, fx }) === 0, 'новый эффект — пресет «Жидкое стекло»')
await ev(() => { window.__history.checkpoint(); window.__history.undo() })
ok(JSON.stringify(await clip(id)) === before, 'добавление отменяется одним шагом: заливка и цель прежние')

id = await text()
await add(id)
c = await clip(id)
ok(c.fxTarget === 'back' && c.props.textColor.v[3] === 0, 'стекло на тексте: на фон, цвет букв прозрачный')
id = await shape()
await add(id, 'gaussBlur'); await add(id)
c = await clip(id)
ok(c.fxTarget === 'self' && c.props.fill.v[3] === 1, 'у слоя уже есть эффект: цель и заливка не трогаются')
await reset()
const img0 = await image(fixtures().image, 0.5)
await add(img0)
ok((await clip(img0)).fxTarget === 'self', 'стекло на картинке остаётся на самом слое')

section('Нейтральное и область')
await reset(); await image(RAMP); await snap('base')
const base = [await pixel('base', 100, 180), await pixel('base', 320, 180), await pixel('base', 500, 180)]
ok(near(base[0], seen(100), 0) && near(base[1], seen(320), 0) && near(base[2], seen(500), 0), `клин лёг пиксель в пиксель: ${base.map((p) => p[0])} (ждём ${[100, 320, 500].map(texel)})`)
id = await shape({}, {})
fx = await glass(id)
await snap('quiet')
ok((await diff('base', 'quiet')).count === 0, 'всё по нулям: кадр до байта прежний')
await set(id, fx, { brightness: 0.0001 })
await snap('tiny')
let d = await diff('base', 'tiny')
ok(d.max <= 1 && (await clip(id)).effects.length === 1, `чуть выше нуля шейдер исполняется, кадр в пределах уровня: ${d.max}`)
await set(id, fx, { brightness: 0, edge: 18, refraction: 44, lens: 0.35, frost: 1.5, dispersion: 0.45, rim: 0.55, volume: 0.12, tintAmount: 0.05, saturation: 1.1 })
await prop(id, 'radius', 40)
await snap('default')
const outside = await ev(() => {
  const A = window.__snaps.base, B = window.__snaps.default
  let changed = 0, inside = 0
  for (let y = 0; y < A.H; y++) for (let x = 0; x < A.W; x++) {
    const qx = Math.abs(x + 0.5 - 320) - 120, qy = Math.abs(y + 0.5 - 180) - 60
    const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - 40
    const i = ((A.H - 1 - y) * A.W + x) * 4
    const differs = A.data[i] !== B.data[i] || A.data[i + 1] !== B.data[i + 1] || A.data[i + 2] !== B.data[i + 2]
    if (d > 1 && differs) changed++
    if (d < -1 && differs) inside++
  }
  return { changed, inside }
})
ok(outside.changed === 0 && outside.inside > 20000, `без тени кадр за силуэтом до байта прежний, внутри изменён: снаружи ${outside.changed}, внутри ${outside.inside}`)

section('Преломление края по закону Снеллиуса')
// Фаска: высота растёт линейно, уклон в середине края ровно 1 (45°). Луч уходит внутрь на глубину · tg(45° − arcsin(sin 45° / 1,5))
await reset(); await image(RAMP)
id = await shape()
fx = await glass(id, { profile: 3, edge: 60, refraction: 300 })
await snap('bevel')
const by = 300 * bend(1)
let got = [await pixel('bevel', 190, 180), await pixel('bevel', 449, 180), await pixel('bevel', 320, 180)]
ok(near(got[0], seen(190, by)) && near(got[1], seen(449, -by)), `край гнёт внутрь на ${by.toFixed(2)} px: слева ${got[0][0]} (ждём ${seen(190, by)[0].toFixed(1)}), справа ${got[1][0]} (ждём ${seen(449, -by)[0].toFixed(1)})`)
ok(near(got[2], seen(320), 0), `плоская середина не смещена: ${got[2][0]}`)
await set(id, fx, { refraction: -300 })
await snap('concave')
got = await pixel('concave', 190, 180)
ok(near(got, seen(190, -by)), `отрицательное преломление тянет наружу: ${got[0]} (ждём ${seen(190, -by)[0].toFixed(1)})`)
await set(id, fx, { refraction: 300, bulge: 0.5 })
await snap('flatter')
got = await pixel('flatter', 190, 180)
ok(near(got, seen(190, 300 * bend(0.5))), `выпуклость 50% — уклон вдвое меньше: ${got[0]} (ждём ${seen(190, 300 * bend(0.5))[0].toFixed(1)})`)
await set(id, fx, { bulge: 1 })
await prop(id, `fx:glass:${fx}.refraction`, 0, [[0, 0], [30, 300]])
await snap('keyed', 15)
got = await pixel('keyed', 190, 180)
ok(near(got, seen(190, 150 * bend(1))), `ключи на преломлении, кадр 15 — половина пути: ${got[0]} (ждём ${seen(190, 150 * bend(1))[0].toFixed(1)})`)

section('Дисперсия')
// Семь отсчётов спектра, сдвиг каждого — ×(1 + (s − ½)·0,7). Красный берёт начало спектра, синий — конец, зелёный — середину
await set(id, fx, { refraction: 300, dispersion: 1 })
await snap('rainbow')
got = await pixel('rainbow', 190, 180)
const spectrum = [0, 1, 2].map((ch) => {
  let sum = 0, total = 0
  for (let i = 0; i < 7; i++) {
    const t = i / 6, w = [Math.max(0, 1 - 2 * t), 1 - Math.abs(2 * t - 1), Math.max(0, 2 * t - 1)][ch]
    sum += w * ramp(190.5 + by * (1 + (t - 0.5) * 0.7)); total += w
  }
  return sum / total
})
ok(near(got, spectrum) && spectrum[2] - spectrum[0] > 15, `каналы расходятся по формуле: ${got.slice(0, 3)} (ждём ${spectrum.map((v) => v.toFixed(1))})`)

section('Линза, увеличение, смещение')
await reset(); await image(RAMP)
id = await shape()
fx = await glass(id, { lens: 1, lensSize: 30 })
await snap('lens')
// Уклон размытого по Гауссу края на расстоянии d: разность через 0,35σ в обе стороны, как в шейдере
const z = 15.5 / 30
const dome = (cdf(z + 0.35) - cdf(z - 0.35)) / 0.7
got = [await pixel('lens', 175, 180), await pixel('lens', 464, 180)]
ok(near(got[0], seen(175, dome * 75)) && near(got[1], seen(464, -dome * 75)), `линза тянет к середине формы на ${(dome * 75).toFixed(1)} px: ${got[0][0]} и ${got[1][0]} (ждём ${seen(175, dome * 75)[0].toFixed(1)} и ${seen(464, -dome * 75)[0].toFixed(1)})`)
await set(id, fx, { lens: 0, offsetX: 40 })
await snap('offset')
got = await pixel('offset', 320, 180)
ok(near(got, seen(320, -40), 0), `смещение X 40: в стекле видно то, что левее на 40: ${got[0]}`)
await set(id, fx, { offsetX: 0, zoom: 2 })
await snap('zoom')
got = await pixel('zoom', 400, 180)
ok(near(got, seen(400, -40.25)), `увеличение 200% от середины слоя: ${got[0]} (ждём ${seen(400, -40.25)[0].toFixed(1)})`)
await prop(id, 'position', [360, 180, 0])
await snap('zoomMoved')
got = await pixel('zoomMoved', 440, 180)
ok(near(got, seen(440, -40.25)), `слой сдвинут: середина увеличения едет с ним: ${got[0]} (ждём ${seen(440, -40.25)[0].toFixed(1)})`)
await prop(id, 'rotation', [0, 0, 25])
await snap('zoomTurned')
got = await pixel('zoomTurned', 440, 180)
ok(near(got, seen(440, -40.25)), `повёрнутый слой: середина та же: ${got[0]}`)

section('Матовость и цвет')
await reset()
await shape({ size: [320, 360, 0], position: [160, 180, 0], fill: [1, 0, 0, 1] })
await shape({ size: [320, 360, 0], position: [480, 180, 0], fill: [0, 0, 1, 1] })
id = await shape()
fx = await glass(id, { frost: 12 })
await snap('frost')
got = [await pixel('frost', 308, 180), await pixel('frost', 320, 180), await pixel('frost', 334, 180)]
ok([308, 320, 334].every((x, i) => Math.abs(got[i][0] - edgeBlur(x, 12)) <= 1 && Math.abs(got[i][2] - (255 - edgeBlur(x, 12))) <= 1), `матовость — размытие по Гауссу с σ 12: красный ${got.map((p) => p[0])} (ждём ${[308, 320, 334].map((x) => edgeBlur(x, 12).toFixed(1))})`)

await reset([640, 360], '#336699')
id = await shape()
fx = await glass(id, { tint: [1, 0.5, 0, 1], tintAmount: 0.5 })
await snap('tint')
// Оттенок: 65% умножением, 35% сплошным цветом; сила 50%
const want = [0.2, 0.4, 0.6].map((v, i) => { const t = [1, 0.5, 0][i]; return 255 * (v + (t * (0.35 + 0.65 * v) - v) * 0.5) })
got = await pixel('tint', 320, 180)
ok(near(got, want), `оттенок по формуле: ${got.slice(0, 3)} (ждём ${want.map((v) => v.toFixed(1))})`)
await set(id, fx, { tintAmount: 0, saturation: 0 })
await snap('gray')
got = await pixel('gray', 320, 180)
const luma = 255 * (0.299 * 0.2 + 0.587 * 0.4 + 0.114 * 0.6)
ok(near(got, [luma, luma, luma]), `насыщенность 0 — яркость пикселя: ${got.slice(0, 3)} (ждём ${luma.toFixed(1)})`)
await set(id, fx, { saturation: 1, brightness: 0.5 })
await snap('bright')
got = await pixel('bright', 320, 180)
ok(near(got, [76.5, 153, 229.5]), `яркость +50%: ${got.slice(0, 3)}`)

section('Свет')
await reset([640, 360], '#404040')
id = await shape()
fx = await glass(id, { edge: 20, rim: 0.5, rimWidth: 3, rimBack: 0, angle: 0 })
await snap('rim')
// Первый ряд внутри силуэта: до края полпикселя. Полоса каймы 1 − smoothstep(0, 3, 0,5), в квадрате
const band = (1 - (1 / 6) ** 2 * (3 - 2 / 6)) ** 2
got = [await pixel('rim', 320, 80), await pixel('rim', 160, 180), await pixel('rim', 320, 279), await pixel('rim', 320, 180)]
ok(near(got[0], Array(3).fill(64 + 255 * band * 1.12 * 0.5)) && near(got[1], Array(3).fill(64 + 255 * band * 0.12 * 0.5)), `кайма: сторона к свету ${got[0][0]} (ждём ${(64 + 255 * band * 0.56).toFixed(1)}), боковая ${got[1][0]} (ждём ${(64 + 255 * band * 0.06).toFixed(1)})`)
ok(near(got[2], got[1]) && near(got[3], [64, 64, 64], 0), `обратная кайма 0 — дальняя сторона как боковая (${got[2][0]}), середина не тронута (${got[3][0]})`)
await set(id, fx, { rimBack: 1 })
await snap('rimBack')
got = await pixel('rimBack', 320, 279)
ok(near(got, Array(3).fill(64 + 255 * band * 1.12 * 0.5)), `обратная кайма 100% — дальняя сторона как ближняя: ${got[0]}`)
await set(id, fx, { rim: 0, spec: 1, shine: 0.3 })
await snap('spec')
got = [await pixel('spec', 320, 84), await pixel('spec', 320, 275), await pixel('spec', 320, 180)]
ok(got[0][0] > got[1][0] + 20 && near(got[2], [64, 64, 64], 0), `блик только на склоне к свету: ${got[0][0]} против ${got[1][0]}, плоская середина ${got[2][0]}`)
await set(id, fx, { spec: 0, sheen: 0.5, sheenPos: 0, sheenWidth: 0.2 })
await snap('sheen')
got = [await pixel('sheen', 320, 180), await pixel('sheen', 320, 120)]
ok(near(got[0], Array(3).fill(64 + 127.5)) && got[1][0] < got[0][0] - 60, `полоса блика по середине слоя: ${got[0][0]} (ждём 191,5), в стороне ${got[1][0]}`)

section('Тень')
await reset([640, 360], '#ffffff')
id = await shape()
fx = await glass(id, { shadow: 0.5, shadowSoft: 0, shadowDistance: 40, angle: 0 })
await snap('shadow')
got = [await pixel('shadow', 320, 300), await pixel('shadow', 320, 340), await pixel('shadow', 320, 180), await pixel('shadow', 320, 60)]
ok(near(got[0], [127.5, 127.5, 127.5]) && near(got[1], [255, 255, 255], 0), `тень падает от света: под слоем ${got[0][0]} (ждём 127,5), дальше расстояния ${got[1][0]}`)
ok(near(got[2], [255, 255, 255], 0) && near(got[3], [255, 255, 255], 0), `внутри стекла и со стороны света тени нет: ${got[2][0]}, ${got[3][0]}`)
await prop(id, 'opacity', 0.5)
await snap('shadowHalf')
got = await pixel('shadowHalf', 320, 300)
ok(near(got, [191.25, 191.25, 191.25]), `непрозрачность слоя 50% — тень вдвое слабее: ${got[0]}`)
await prop(id, 'opacity', 1)
await set(id, fx, { shadow: 0 })
await snap('shadowOff')
got = await pixel('shadowOff', 320, 300)
ok(near(got, [255, 255, 255], 0), 'тень выключается: кадр за силуэтом прежний')

section('Узор поверхности')
await reset(); await image(RAMP, 1, 3700)
id = await shape({}, { duration: 3700 })
fx = await glass(id, { pattern: 1, patAmount: 1, patSize: 80 })
await snap('ribs')
// Ребро — цилиндрическая линза: поперёк ячейки сдвиг идёт от −½ до +½ её ширины
got = [await pixel('ribs', 340, 180), await pixel('ribs', 380, 180)]
ok(near(got[0], seen(340, -19.5)) && near(got[1], seen(380, 20.5)), `рифление по формуле: ${got[0][0]} и ${got[1][0]} (ждём ${seen(340, -19.5)[0].toFixed(1)} и ${seen(380, 20.5)[0].toFixed(1)})`)
await set(id, fx, { mX: 14 })
await snap('ribsShift')
await set(id, fx, { mX: 0, mDriftX: 7 })
await snap('ribsDrift', 60)
d = await diff('ribsShift', 'ribsDrift')
ok(d.max <= 1 && (await diff('ribs', 'ribsDrift')).count > 1000, `«Плывёт» 7/с за 2 с — тот же кадр, что сдвиг 14: расхождение ${d.max}`)
await set(id, fx, { mDriftX: 10, patSize: 48 })
await snap('hour0', 0)
await snap('hour', 108000)
d = await diff('hour0', 'hour')
ok(d.max <= 1, `кадр на 3600 с: 750 целых периодов узора, рисунок тот же: расхождение ${d.max}`)
await set(id, fx, { mDriftX: 0, patSize: 80, pattern: 3, patAmount: 0.6, seed: 5 })
await snap('ripple')
await snap('rippleAgain')
ok((await diff('ripple', 'rippleAgain')).count === 0 && (await diff('ribs', 'ripple')).count > 1000, 'рябь детерминирована: один кадр дважды до байта')
await set(id, fx, { mFlicker: 1, mFlickerRate: 2, mSoft: 1 })
const h5 = await hash(5), h40 = await hash(40)
ok(h5 !== h40 && (await hash(5)) === h5 && (await hash(40)) === h40, 'живая рябь: кадры разные, после прыжка назад и вперёд те же до байта')

// Узор держится за слой: тот же ряд пикселей уезжает вместе с ним
await reset([640, 360], '#808080')
id = await shape({ position: [300, 180, 0] })
fx = await glass(id, { pattern: 1, patAmount: 1, patSize: 40, volume: 0.6, angle: -90 })
await snap('stuck')
await prop(id, 'position', [337, 180, 0])
await snap('stuckMoved')
const moved = await ev(() => {
  const A = window.__snaps.stuck, B = window.__snaps.stuckMoved
  let max = 0, range = [255, 0]
  for (let x = 160; x < 440; x++) {
    const a = A.data[((A.H - 1 - 180) * A.W + x) * 4], b = B.data[((B.H - 1 - 180) * B.W + x + 37) * 4]
    max = Math.max(max, Math.abs(a - b)); range = [Math.min(range[0], a), Math.max(range[1], a)]
  }
  return { max, range }
})
ok(moved.max <= 1 && moved.range[1] - moved.range[0] > 30, `слой сдвинут на 37 px — рисунок рёбер сдвинут так же: расхождение ${moved.max}, размах света ${moved.range}`)

section('Текст, сам слой, корректирующий')
await reset()
const plain = await text()
await snap('plainText')
await patch(plain, { hidden: true })
id = await text()
fx = await glass(id, { tint: [1, 1, 1, 1], tintAmount: 1 })
await snap('glassText')
// Оттенок над чёрным — 35% своего цвета (остальное идёт умножением). Значит, стекло в буквах — 0,35 от того же белого текста, пиксель в пиксель
const letters = await ev(() => {
  const A = window.__snaps.plainText.data, B = window.__snaps.glassText.data
  let max = 0, lit = 0
  for (let i = 0; i < A.length; i += 4) { max = Math.max(max, Math.abs(B[i] - 0.35 * A[i])); if (A[i] > 200) lit++ }
  return { max, lit }
})
c = await clip(id)
ok(c.props.textColor.v[3] === 0 && letters.max <= 1 && letters.lit > 3000, `буквы с цветом 0% остаются силуэтом: стекло повторяет покрытие белого текста, расхождение ${letters.max.toFixed(2)}, пикселей букв ${letters.lit}`)

await reset([640, 360], '#ffffff')
const pic = await image(RAMP, 0.5)
await snap('pic')
fx = await glass(pic, { offsetX: 20 })
await snap('picGlass')
// Длины — в единицах слоя: при масштабе 50% смещение 20 — это 10 пикселей кадра, расстояние тени 30 — 15 пикселей
got = [await pixel('picGlass', 320, 180), await pixel('pic', 310, 180), await pixel('pic', 320, 180), await pixel('picGlass', 100, 180)]
ok((await clip(pic)).fxTarget === 'self' && near(got[0], got[1]) && got[2][0] - got[0][0] >= 6 && near(got[3], [255, 255, 255], 0), `на самом слое гнётся его же картинка: ${got[0][0]} = ${got[1][0]}, без стекла там ${got[2][0]}, вокруг кадр прежний`)
await set(pic, fx, { offsetX: 0, shadow: 0.5, shadowSoft: 0, shadowDistance: 30, angle: 0 })
await snap('picShadow')
got = [await pixel('picShadow', 320, 277), await pixel('picShadow', 320, 292)]
ok(near(got[0], [127.5, 127.5, 127.5]) && near(got[1], [255, 255, 255], 0), `тень слоя помещается в запас вокруг него: ${got[0][0]} и ${got[1][0]}`)

await reset(); await image(RAMP)
id = await ev(() => {
  const S = window.__editor, c = window.__project.newAdjustClip(S.getState().project, 0, { duration: 2 })
  S.getState().addClip(c)
  return c.id
})
fx = await glass(id, { pattern: 1, patAmount: 1, patSize: 80, edge: 20, rim: 1 })
await snap('adjust')
got = [await pixel('adjust', 340, 180), await pixel('adjust', 380, 0), await pixel('adjust', 380, 359)]
ok(near(got[0], seen(340, -19.5)) && near(got[1], seen(380, 20.5)) && near(got[2], seen(380, 20.5)), `корректирующий слой: узор на весь кадр от его середины, края и каймы у кадра нет: ${got[0][0]}, верхний и нижний ряд ${got[1][0]} и ${got[2][0]}`)

section('3D, папка, копия, перезагрузка, экспорт')
await reset(); await image(RAMP)
id = await shape({ rotation: [0, 40, 0] })
fx = await glass(id, {}, false)
await snap('tilted')
const tilted = await ev(() => {
  const A = window.__snaps.base, B = window.__snaps.tilted
  let far = 0, inside = 0
  for (let y = 0; y < A.H; y++) for (let x = 0; x < A.W; x++) {
    const i = ((A.H - 1 - y) * A.W + x) * 4
    if (A.data[i] === B.data[i]) continue
    if (x < 150 || x > 490 || y < 50 || y > 310) far++
    else inside++
  }
  return { far, inside }
})
ok(tilted.far === 0 && tilted.inside > 5000, `повёрнутый в 3D слой: стекло только в его проекции: вне ${tilted.far}, внутри ${tilted.inside}`)
await prop(id, 'rotation', [0, 0, 0])
await prop(id, `fx:glass:${fx}.refraction`, 0, [[0, 20], [30, 120]])
await set(id, fx, { pattern: 3, patAmount: 0.4, patSize: 60, mDriftY: 30 })
const h8 = await hash(8), h20 = await hash(20)
ok(h8 !== h20 && (await hash(8)) === h8, 'ключи и движение: кадры разные, повтор до байта')
await ev((id) => { window.__editor.getState().setSelection([id]); window.__groups.groupSelection() }, id)
ok((await hash(8)) === h8, 'в папке кадр до байта тот же')
const copy = await ev((id) => window.__edit.duplicateClip(id, false), id)
await patch(id, { hidden: true })
ok(copy && (await clip(copy)).fxTarget === 'back' && (await hash(8)) === h8, 'копия слоя даёт тот же кадр до байта')
await ev(() => window.__persist.flush()); await page.reload()
await page.waitForFunction(() => !!window.__frame && !!window.__editor && window.__editor.getState().clips.length > 0)
ok((await hash(8)) === h8 && (await hash(20)) === h20, 'перезагрузка: оба кадра до байта')
await ev(() => {
  const proto = Object.getPrototypeOf(window.__comp), original = proto.render
  window.__glassExport = []
  proto.render = function (sc) {
    const out = original.call(this, sc)
    if (this !== window.__comp) {
      const gl = this.gl, data = new Uint8Array(sc.W * sc.H * 4)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, data)
      this.three.resetState(); window.__glassExport.push({ n: Math.floor(sc.time * 30), data })
    }
    return out
  }
  window.__restoreGlass = () => { proto.render = original }
})
try { await exportTo(page, 'v2-glass') } finally { await ev(() => window.__restoreGlass()) }
const exported = await ev(async () => {
  const out = []
  for (const n of [0, 8, 20]) {
    const { data } = await window.__frame.framePixels(n), e = window.__glassExport.find((f) => f.n === n)?.data
    out.push(!!e && data.every((v, i) => v === e[i]))
  }
  return out
})
ok(exported.every(Boolean), `настоящий экспорт: кадры 0, 8, 20 до кодирования равны превью до байта: ${exported}`)

section('Качество кадра и пресеты на фотографии')
const photo = path.join(FIX, 'photo.jpg')
const scene = async (quality) => {
  await reset([1280, 720])
  await ev((quality) => window.__editor.getState().setProject({ quality }), quality)
  const bg = await image(photo, 1.2, 4)
  const card = await shape({ size: [520, 300, 0], radius: 60, position: [380, 400, 0] }, { duration: 4 })
  const fxCard = await glass(card, {}, false)
  const word = await text({ position: [850, 250, 0], fontSize: 190 }, { text: 'Glass', duration: 4 })
  const fxWord = await glass(word, {}, false)
  return { bg, card, fxCard, word, fxWord }
}
const sharpness = () => ev(() => {
  const A = window.__snaps.hd, B = window.__snaps.uhd
  let sum = 0
  for (let y = 0; y < A.H; y++) for (let x = 0; x < A.W; x++) for (let k = 0; k < 3; k++) {
    const i = (y * A.W + x) * 4 + k, j = (y * 2 * B.W + x * 2) * 4 + k
    sum += Math.abs(A.data[i] - (B.data[j] + B.data[j + 4] + B.data[j + B.W * 4] + B.data[j + B.W * 4 + 4]) / 4)
  }
  return { mean: sum / (A.W * A.H * 3), size: [B.W, B.H] }
})
// Мера: то же фото без стекла. Сама фотография при удвоенном кадре чётче, это не относится к эффекту
let s = await scene(1)
await patch(s.card, { hidden: true }); await patch(s.word, { hidden: true })
await snap('hd')
s = await scene(2)
await patch(s.card, { hidden: true }); await patch(s.word, { hidden: true })
await snap('uhd')
const plainSharp = await sharpness()
s = await scene(1)
await snap('hd')
const t0 = Date.now()
for (let n = 1; n <= 10; n++) await ev((n) => window.__frame.framePixels(n), n)
const perFrame = (Date.now() - t0) / 10
await png('v2-glass-default')
s = await scene(2)
await snap('uhd')
const sharp = await sharpness()
// Вдвое больший кадр, усреднённый 2×2, — тот же кадр. Стекло добавляет к разнице самого фото меньше четверти уровня: тонкая линия края
ok(sharp.size[0] === 2560 && sharp.mean < plainSharp.mean + 0.25, `качество 200% — тот же кадр, только чётче: средняя разница ${sharp.mean.toFixed(2)} уровня, у фото без стекла ${plainSharp.mean.toFixed(2)}`)
console.log(`  кадр 1280×720 со стеклянной плашкой и текстом: ${perFrame.toFixed(0)} мс вместе с чтением пикселей`)
s = await scene(1)
const applied = []
for (let i = 0; i < names.length; i++) {
  applied.push(await ev(({ s, i }) => {
    const S = window.__editor
    window.__effects.applyFxPreset(s.card, s.fxCard, i); window.__effects.applyFxPreset(s.word, s.fxWord, i)
    const c = S.getState().clips.find((c) => c.id === s.card)
    return window.__effects.fxPresetIndex(c, c.effects[0])
  }, { s, i }))
  await png(`v2-glass-preset-${String(i).padStart(2, '0')}`, 12)
}
ok(applied.every((v, i) => v === i) && names.length >= 12, `пресеты ставятся и узнаются: ${names.join(', ')}`)

section('Интерфейс')
await reset([1280, 720])
await image(photo, 1.2, 4)
id = await shape({ size: [520, 300, 0], radius: 60, position: [640, 360, 0] }, { duration: 4 })
await ev(() => window.__history.checkpoint())
await wait(300)
await page.locator('[data-side-tab="effects"]').click(); await page.locator('[data-fx-list-toggle][aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()))
await wait()
const menu = page.locator('[data-fx-browser]')
await menu.getByRole('button', { name: 'Glass', exact: true }).click()
await wait(200)
c = await clip(id)
ok(c.effects[0]?.type === 'glass' && c.fxTarget === 'back' && c.props.fill.v[3] === 0, 'меню «Добавить эффект → Стекло» настоящей мышью: фигура стала стеклом')
const card = page.locator(`[data-effect="${c.effects[0].id}"]`)
const cardText = await card.textContent()
ok(['Край', 'Преломление', 'Линза', 'Матовость', 'Дисперсия', 'Кайма', 'Угол света', 'Искажение', 'Свет', 'Цвет', 'Поверхность', 'Тень'].every((t) => cardText.includes(t)) && !cardText.includes('Движение'), 'карточка: главные числа сверху, остальное в свёрнутых группах, «Движение» без узора не показано')
await card.scrollIntoViewIfNeeded()
await shot('v2-glass-panel')
for (const group of ['Искажение', 'Свет']) await card.locator(`[data-disclosure="${group}"] > button`).click()
await wait(150)
await card.locator('[data-disclosure="Свет"]').scrollIntoViewIfNeeded()
await shot('v2-glass-panel-open')
ok((await card.locator('[data-disclosure="Искажение"]').textContent()).includes('Закрутка') && (await card.locator('[data-disclosure="Свет"]').textContent()).includes('Объём'), 'группы раскрываются на месте: искажение и свет')
const select = page.locator(`[data-fx-preset="${c.effects[0].id}"]`)
ok((await select.locator('option').count()) === names.length, `список «Пресет»: ${names.length} видов`)
await ev(() => window.__history.checkpoint())
await select.selectOption({ label: 'Матовое' })
await wait(200)
c = await clip(id)
ok(c.props[`fx:glass:${c.effects[0].id}.frost`].v === 22 && (await select.inputValue()) === String(names.indexOf('Матовое')), 'пресет «Матовое» ставит матовость 22 и остаётся выбранным')
await ev(() => { window.__history.checkpoint(); window.__history.undo() })
c = await clip(id)
ok(c.props[`fx:glass:${c.effects[0].id}.frost`].v === 1.5, 'пресет отменяется одним шагом')
await select.selectOption({ label: 'Рифлёное' })
await wait(200)
ok((await card.textContent()).includes('Движение'), 'с узором появляется группа «Движение»')
await card.locator('[data-disclosure="Движение"]').scrollIntoViewIfNeeded()
await shot('v2-glass-panel-pattern')
await page.locator('[data-view-btn="free"]').click()
await wait(400)
await shot('v2-glass-free')
ok(errors.length === 0, 'нет ошибок в консоли')
} catch (e) {
  console.log(e)
  ok(false, `проверка прервана: ${e.message}`)
}
await app.close()
finish()
