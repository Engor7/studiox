// «Глубокое свечение»: нейтральность, свет только прибавляется, хвост за формой, растяжение по оси, 4K как Full HD, пресеты глазами.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { finish, FIX, importFile, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const reset = (size = [1080, 1080], quality = 1) => ev(({ size, quality }) => {
  window.__playback.pause()
  window.__editor.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, fxEdit: null, maskSel: null, range: null, graphOpen: false, graphFocus: null, stageView: { scale: null, ox: 0, oy: 0 } })
  window.__editor.getState().setProject({ width: size[0], height: size[1], fps: 30, quality, background: '#05050a', motionBlur: false })
  window.__playback.seek(0)
}, { size, quality })
const added = (make, values = {}) => ev(({ make, values }) => {
  const S = window.__editor, P = S.getState().project, pj = window.__project
  const c = new Function('pj', 'P', 'values', `return (${make})(pj, P, values)`)(pj, P, values)
  S.getState().addClip(c)
  return c.id
}, { make: make.toString(), values })
const text = (values) => added((pj, P, values) => pj.newTextClip(P, 0, { duration: 2, text: 'GLOW' }, values), values)
const shapeClip = (values) => added((pj, P, values) => pj.newShapeClip(P, 0, { duration: 2 }, values), values)
const addFx = (id) => ev((id) => window.__effects.addEffect(id, 'deepGlow'), id)
const setFx = (id, fx, values) => ev(({ id, fx, values }) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), props = { ...c.props }
  for (const k in values) props[`fx:deepGlow:${fx}.${k}`] = { v: values[k], keys: [] }
  S.getState().updateClip(id, { props })
}, { id, fx, values })
const preset = (id, fx, index) => ev(({ id, fx, index }) => {
  const def = window.__fx.EFFECTS.find((e) => e.type === 'deepGlow')
  const values = {}
  for (const p of def.params) if (def.presets.some((s) => p.key in s.values)) values[p.key] = def.presets[index].values[p.key] ?? p.def
  return values
}, { id, fx, index })
const snap = (name) => ev(async (name) => { window.__snaps ??= {}; window.__snaps[name] = await window.__frame.framePixels(0) }, name)
const px = (name, x, y) => ev(({ name, x, y }) => {
  const { data, W, H } = window.__snaps[name], i = ((H - 1 - Math.round(y * (H - 1))) * W + Math.round(x * (W - 1))) * 4
  return Array.from(data.slice(i, i + 4))
}, { name, x, y })
const diff = (a, b) => ev(({ a, b }) => {
  const A = window.__snaps[a].data, B = window.__snaps[b].data
  let max = 0, count = 0, darker = 0
  for (let i = 0; i < A.length; i++) {
    const d = B[i] - A[i]
    max = Math.max(max, Math.abs(d))
    if (d) count++
    if (d < -1 && i % 4 !== 3) darker++
  }
  return { max, count, darker }
}, { a, b })
const png = async (name) => fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(await ev(() => window.__frame.framePng(0)), 'base64'))

// Ночной город: тёмный фон, цветные огни разного размера, тонкие яркие линии
function night(file, w, h) {
  const raw = Buffer.alloc((w * 4 + 1) * h)
  const lights = Array.from({ length: 70 }, (_, i) => {
    const r = (n) => (Math.sin(i * 12.9898 + n * 78.233) * 43758.5453) % 1
    const a = Math.abs
    return { x: a(r(1)) * w, y: h * 0.35 + a(r(2)) * h * 0.6, s: 1.5 + a(r(3)) * 6, c: [[255, 190, 90], [90, 180, 255], [255, 80, 160], [255, 255, 240]][i % 4] }
  })
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0
    for (let x = 0; x < w; x++) {
      let c = [8 + y * 0.02, 10 + y * 0.025, 22 + y * 0.03]
      for (const l of lights) {
        const d = Math.hypot(x - l.x, y - l.y), k = Math.max(0, Math.min(1, l.s - d))
        c = c.map((v, j) => v + (l.c[j] - v) * k)
      }
      if (Math.abs(y - h * 0.8) < 1.5 && x > w * 0.15 && x < w * 0.85) c = [255, 120, 60]
      raw.set([...c.map((v) => Math.min(255, Math.round(v))), 255], y * (w * 4 + 1) + 1 + x * 4)
    }
  }
  const crc = (buf) => { let c = ~0; for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)) } return ~c >>> 0 }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type), data]), c = Buffer.alloc(4); c.writeUInt32BE(crc(td))
    return Buffer.concat([len, td, c])
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr.set([8, 6, 0, 0, 0], 8)
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]))
}

const neonScene = async () => {
  await reset()
  const t = await text({ textColor: [1, 0.18, 0.62, 1], fontSize: 260, position: [540, 420, 0] })
  const ring = await shapeClip({ size: [520, 140, 0], radius: 70, fill: [0, 0, 0, 0], strokeWidth: 6, stroke: [0.2, 0.85, 1, 1], position: [540, 720, 0] })
  return { t, ring }
}

section('Нейтральность и прибавка света')
{
  const { t, ring } = await neonScene()
  await snap('none')
  const f1 = await addFx(t), f2 = await addFx(ring)
  await setFx(t, f1, { intensity: 0 }); await setFx(ring, f2, { intensity: 0 })
  await snap('zero')
  ok((await diff('none', 'zero')).count === 0, 'Сила 0: кадр до байта')
  await setFx(t, f1, { intensity: 0.0001 }); await setFx(ring, f2, { intensity: 0.0001 })
  await snap('tiny')
  const d = await diff('none', 'tiny')
  ok(d.max <= 1, `Сила 0,0001: отличие не больше единицы (${d.max})`)
  await setFx(t, f1, { intensity: 1 }); await setFx(ring, f2, { intensity: 1 })
  await snap('glow')
  const g = await diff('none', 'glow')
  // Прозрачный слой ложится обычным наложением: под цветным свечением слабый канал фона чуть приглушается, не больше самого фона
  ok(g.max >= 60 && (await ev(() => { const A = window.__snaps.none.data, B = window.__snaps.glow.data; let m = 0; for (let i = 0; i < A.length; i++) if (i % 4 !== 3) m = Math.max(m, A[i] - B[i]); return m })) <= 10, 'на прозрачном слое фон темнеет не больше своей яркости')
  const far = await px('glow', 0.02, 0.02), bg = await px('none', 0.02, 0.02)
  ok(far.slice(0, 3).every((v, i) => Math.abs(v - bg[i]) <= 1), `угол кадра не тронут: ${far} / ${bg}`)
  const near = await px('glow', 0.5, 0.25), base = await px('none', 0.5, 0.25)
  ok(near[0] > base[0] + 8, `над текстом розовое свечение: ${near} / ${base}`)
  ok(near[0] > near[1], 'свечение цвета текста')
  await png('v2-deep-glow-soft')
}

section('Сочность: цвета свечения гуще и ярче')
{
  const { t, ring } = await neonScene()
  const f1 = await addFx(t), f2 = await addFx(ring)
  await snap('v0')
  await setFx(t, f1, { vivid: 0.0001 }); await setFx(ring, f2, { vivid: 0.0001 })
  await snap('vtiny')
  ok((await diff('v0', 'vtiny')).max <= 1, 'Сочность 0,0001: не больше единицы')
  for (const v of [0.5, 1]) {
    await setFx(t, f1, { vivid: v }); await setFx(ring, f2, { vivid: v })
    await snap(`v${v}`)
    await png(`v2-deep-glow-vivid-${v * 100}`)
  }
  // Ореол над текстом: красный ярче, зелёный не растёт — оттенок гуще, свет сильнее
  const a = await px('v0', 0.5, 0.22), b = await px('v1', 0.5, 0.22)
  ok(b[0] > a[0] + 15 && b[1] <= a[1] + 2, `ореол над текстом: ${a} → ${b}`)
  const ca = await px('v0', 0.5, 0.667), cb = await px('v1', 0.5, 0.667)
  // Оттенок свечения прежний: справа от кольца, где только его свет, соотношение зелёного к синему над фоном то же
  const ra = await px('v0', 0.8, 0.667), rb = await px('v1', 0.8, 0.667)
  const hue = (p) => (p[1] - 5) / Math.max(1, p[2] - 10)
  ok(Math.abs(hue(ra) - hue(rb)) < 0.12 && rb[2] > ra[2] + 5, `голубое остаётся голубым, только ярче: ${ra} → ${rb}`)
  ok(cb[2] > ca[2] + 10 && cb[2] - ca[2] > 2 * (cb[0] - ca[0]), `голубое свечение кольца гуще: ${ca} → ${cb}`)
}

section('Яркость: ореол светит дальше, ядро не выгорает, оттенок тот же')
{
  const { t, ring } = await neonScene()
  const f1 = await addFx(t), f2 = await addFx(ring)
  await snap('b0')
  await setFx(t, f1, { bright: 0.0001 }); await setFx(ring, f2, { bright: 0.0001 })
  await snap('btiny')
  ok((await diff('b0', 'btiny')).max <= 1, 'Яркость 0,0001: не больше единицы')
  for (const v of [0.5, 1]) {
    await setFx(t, f1, { bright: v }); await setFx(ring, f2, { bright: v })
    await snap(`b${v}`)
    await png(`v2-deep-glow-bright-${v * 100}`)
  }
  const a = await px('b0', 0.5, 0.12), b = await px('b1', 0.5, 0.12)
  ok(b[0] > a[0] + 20, `ореол над текстом ярче: ${a} → ${b}`)
  // Ядро не белеет: внутри штриха «L» зелёный (слабый канал розового) с «Яркостью» намного ниже, чем от прибавки «Силой»
  await setFx(t, f1, { bright: 0, intensity: 5 }); await setFx(ring, f2, { bright: 0, intensity: 5 })
  await snap('sila')
  const byBright = await px('b1', 0.318, 0.371), byForce = await px('sila', 0.318, 0.371)
  ok(byBright[1] + 40 < byForce[1], `внутри буквы: «Яркость» ${byBright}, «Сила» 500% ${byForce} — от силы белеет`)
  await setFx(t, f1, { intensity: 1 }); await setFx(ring, f2, { intensity: 1 })
  await ev((id) => window.__editor.getState().updateClip(id, { hidden: true }), ring)
  // Оттенок — в линейном свете на чёрном фоне, где пиксель и есть свет: соотношение каналов прежнее
  await ev(() => window.__editor.getState().setProject({ ...window.__editor.getState().project, background: '#000000' }))
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
  const ratio = (p) => lin(p[2]) / lin(p[0])
  const hueAt = async (bright) => {
    await setFx(t, f1, { bright }); await setFx(ring, f2, { bright })
    await snap('bh')
    return ratio(await px('bh', 0.5, 0.2))
  }
  const h0 = await hueAt(0), h1 = await hueAt(1)
  await ev((id) => window.__editor.getState().updateClip(id, { hidden: false }), ring)
  ok(Math.abs(h1 / h0 - 1) < 0.04, `оттенок ореола тот же: синий/красный ${h0.toFixed(3)} → ${h1.toFixed(3)}`)
  // Самый тяжёлый случай для запаса: широкий ореол и полная яркость — хвост не обрезан краем цели
  await setFx(t, f1, { bright: 1, halo: 1, radius: 300 }); await setFx(ring, f2, { bright: 1, halo: 1, radius: 300 })
  await snap('bwide')
  await png('v2-deep-glow-bright-wide')
  // Вертикаль левее всех фигур: там только хвост, ступенька на нём — обрезанный запас
  const row = await ev(() => { const { data, W, H } = window.__snaps.bwide; const out = []; for (let y = 0; y < H; y += 4) { const i = ((H - 1 - y) * W + 40) * 4; out.push(data[i], data[i + 2]) } return out })
  let jump = 0
  for (let i = 2; i < row.length; i++) jump = Math.max(jump, Math.abs(row[i] - row[i - 2]))
  ok(jump <= 3, `хвост слева гладкий, без обрыва (наибольший шаг ${jump} за 4 px)`)
}

section('Пресеты')
const NAMES = ['soft', 'neon', 'haze', 'anamorph', 'prism', 'sun']
{
  const { t, ring } = await neonScene()
  const f1 = await addFx(t), f2 = await addFx(ring)
  for (let i = 0; i < NAMES.length; i++) {
    const v = await preset(t, f1, i)
    await setFx(t, f1, v); await setFx(ring, f2, v)
    await png(`v2-deep-glow-${NAMES[i]}`)
  }
}

section('Растяжение по оси')
{
  await reset()
  const dot = await shapeClip({ size: [24, 24, 0], radius: 12, fill: [1, 1, 1, 1], position: [540, 540, 0] })
  const f = await addFx(dot)
  await setFx(dot, f, { radius: 300, stretch: 0.8, angle: 0, intensity: 2 })
  await snap('h')
  const hx = await px('h', 0.5 + 200 / 1080, 0.5), hy = await px('h', 0.5, 0.5 + 200 / 1080)
  ok(hx[0] > hy[0] + 10, `горизонтальная полоса: вбок ${hx[0]}, вверх ${hy[0]}`)
  await setFx(dot, f, { angle: 90 })
  await snap('v')
  const vx = await px('v', 0.5 + 200 / 1080, 0.5), vy = await px('v', 0.5, 0.5 + 200 / 1080)
  ok(vy[0] > vx[0] + 10, `угол 90°: полоса вертикальная (${vy[0]} / ${vx[0]})`)
  await png('v2-deep-glow-streak-90')
  // Направление в кадре: повёрнутый слой не крутит полосу
  await setFx(dot, f, { angle: 0 })
  await ev((id) => window.__keys.writeProp(id, 'rotation', [0, 0, 45]), dot)
  await snap('rot')
  const rx = await px('rot', 0.5 + 200 / 1080, 0.5), ry = await px('rot', 0.5, 0.5 + 200 / 1080)
  ok(rx[0] > ry[0] + 10, `слой повёрнут на 45°, полоса по-прежнему горизонтальна (${rx[0]} / ${ry[0]})`)
}

section('4K как Full HD')
{
  const at = async (q) => {
    await reset([1080, 1080], q)
    const t = await text({ textColor: [1, 0.18, 0.62, 1], fontSize: 260, position: [540, 540, 0] })
    await setFx(t, await addFx(t), { radius: 150 })
    await snap(`q${q}`)
    return Promise.all([0.5, 0.36, 0.3, 0.2, 0.1].map((y) => px(`q${q}`, 0.5, y)))
  }
  const a = await at(1), b = await at(2)
  ok(a.every((p, i) => Math.abs(p[0] - b[i][0]) <= 4 && Math.abs(p[2] - b[i][2]) <= 4), `профиль свечения совпадает: ${a.map((p) => p[0])} / ${b.map((p) => p[0])}`)
}

section('Ночное фото: светится яркое')
{
  const file = path.join(FIX, 'night.png')
  if (!fs.existsSync(file)) night(file, 1080, 1080)
  await reset()
  await importFile(page, file, 1)
  const id = await ev(() => {
    const S = window.__editor, c = S.getState().clips.at(-1), P = S.getState().project
    window.__keys.writeProp(c.id, 'position', [P.width / 2, P.height / 2, 0])
    S.getState().updateClip(c.id, { duration: 2 })
    return c.id
  })
  await snap('night')
  const f = await addFx(id)
  const thresh = await ev(({ id, f }) => window.__editor.getState().clips.find((c) => c.id === id).props[`fx:deepGlow:${f}.thresh`]?.v, { id, f })
  ok(thresh > 0.3, `на фото порог по умолчанию: ${thresh}`)
  await setFx(id, f, {})
  await snap('night-glow')
  const sky = await px('night', 0.5, 0.1), sky2 = await px('night-glow', 0.5, 0.1)
  ok(Math.abs(sky[2] - sky2[2]) <= 3, `тёмное небо почти не светлеет: ${sky} → ${sky2}`)
  const n = await diff('night', 'night-glow')
  ok(n.darker === 0 && n.max > 40, `на фото свет только прибавляется (темнее: ${n.darker}, сильнее всего +${n.max})`)
  await png('v2-deep-glow-night')
  for (const i of [3, 5]) {
    await setFx(id, f, { ...(await preset(id, f, i)), thresh: 0.6, intensity: (await preset(id, f, i)).intensity * 1.6 })
    await png(`v2-deep-glow-night-${NAMES[i]}`)
  }
}

section('Корректирующий слой над фото')
{
  const adj = await added((pj, P) => pj.newAdjustClip(P, 0, { duration: 2 }))
  const f = await addFx(adj)
  await snap('adj')
  const d = await diff('night', 'adj')
  ok(d.darker === 0 && d.max > 40, `корректирующий: свет только прибавляется (+${d.max})`)
  await setFx(adj, f, { only: 1 })
  await snap('adj-only')
  // Как в AE: выход корректирующего заменяет то, что под ним, остаётся один свет. Смешивать его — наложением слоя
  const sky = await px('adj-only', 0.5, 0.1)
  const peak = await ev(() => { const A = window.__snaps['adj-only'].data; let m = 0; for (let i = 0; i < A.length; i += 4) m = Math.max(m, A[i + 2]); return m })
  ok(sky[2] <= 3 && peak > 60, `только свечение: небо пустое (${sky}), огни светятся (${peak})`)
  await png('v2-deep-glow-adjust')
}

section('Смаз со следом: полупрозрачное не ложится само на себя')
{
  // Просьба 2026-11-15: квадрат с «Спираль 3D», свечение или тень. Под смазом со следом ореол был ярче на 22% и обрывался в конце появления
  const run = (type, values) => ev(async ({ type, values }) => {
    const S = window.__editor
    window.__playback.pause()
    S.setState({ clips: [], selection: [] })
    S.getState().setProject({ width: 1080, height: 1080, fps: 30, quality: 1, background: '#202028', motionBlur: true, shutterAngle: 360, trailFrames: 4, trailGain: 1 })
    const c = window.__project.newShapeClip(S.getState().project, 0, { duration: 3, motionBlur: false }, { radius: 0, size: [300, 300, 0], fill: [1, 0.3, 0.6, 1] })
    S.getState().addClip(c)
    window.__animations.applyAnimation(c.id, 'enter', 'spiral-3d', 30)
    if (type) {
      const fx = window.__effects.addEffect(c.id, type)
      const props = { ...S.getState().clips[0].props }
      for (const k in values) props[`fx:${type}:${fx}.${k}`] = { v: values[k], keys: [] }
      S.getState().updateClip(c.id, { props })
    }
    const energy = async (n) => {
      const { data } = await window.__frame.framePixels(n)
      let e = 0
      for (let i = 0; i < data.length; i += 4) e += Math.abs(data[i] - 32) + Math.abs(data[i + 1] - 32) + Math.abs(data[i + 2] - 40)
      return e
    }
    const out = {}
    for (const n of [10, 20, 29, 31]) {
      S.getState().updateClip(c.id, { motionBlur: false })
      const off = await energy(n)
      S.getState().updateClip(c.id, { motionBlur: true })
      out[n] = (await energy(n)) / off
    }
    return out
  }, { type, values })
  const plain = await run(null, {})
  for (const [type, values, name] of [['deepGlow', {}, 'свечение'], ['dropShadow', { distance: 60, softness: 60 }, 'тень']]) {
    const r = await run(type, values)
    const f = (x) => `${((x - 1) * 100).toFixed(1)}%`
    ok(Math.abs(r[29] - 1) < 0.01 && Math.abs(r[31] - 1) < 0.01, `${name}: в конце появления со смазом как без него (${f(r[29])}, ${f(r[31])})`)
    // Пока движется, след прибавляет столько же, сколько у квадрата без эффекта, а не вдвое больше
    ok(r[20] - 1 < (plain[20] - 1) * 1.6 + 0.01, `${name}: в движении след не плотнее обычного (${f(r[20])} при ${f(plain[20])} без эффекта)`)
  }
}

section('Карточка в инспекторе')
{
  const { t } = await neonScene()
  await addFx(t)
  await ev((id) => window.__editor.getState().setSelection([id]), t)
  await page.waitForTimeout(400)
  await page.getByText('Глубокое свечение').first().scrollIntoViewIfNeeded()
  await page.waitForTimeout(200)
  await shot('v2-deep-glow-card')
  ok(await page.getByText('Глубокое свечение').first().isVisible(), 'карточка эффекта видна')
}

ok(errors.length === 0, `нет ошибок в консоли ${errors.slice(0, 3).join(' | ')}`)
await app.close()
finish()
