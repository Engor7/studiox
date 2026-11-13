// E3a: формула маски, единый сдвиг без двоения, общая форма/ключи/монтаж, настоящий Chrome и экспорт.
// STUDIOX_BEFORE_URL=http://localhost:5175/ включает сравнение с отдельным worktree прошлого коммита.
import fs from 'node:fs'
import path from 'node:path'
import { exportFrame, exportTo, finish, hookPng, importFile, ok, open, OUT, psnrOf, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const fp = (type, id, key) => `fx:${type}:${id}.${key}`
const photo = path.resolve('e2e/fixtures/photo.jpg')
const ZERO = { weave: 0, lightFlicker: 0, grain: 0, scratches: 0, dust: 0, fade: 0, warmth: 0, soft: 0, halation: 0, edges: 0, look: 0 }
const reset = (size = [640, 360]) => ev((size) => {
  window.__playback.pause()
  const S = window.__editor
  S.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, fxEdit: null, maskSel: null, graphOpen: false, graphFocus: null, range: null, stageView: { scale: null, ox: 0, oy: 0 } })
  S.getState().setProject({ width: size[0], height: size[1], fps: 30, quality: 1, background: '#000000', motionBlur: false })
  window.__playback.seek(0)
}, size)
const rect = () => ev(() => {
  const S = window.__editor, P = S.getState().project
  const c = window.__project.newShapeClip(P, 0, { duration: 2 }, { radius: 0, size: [P.width, P.height, 0], fill: [0.3, 0.5, 0.7, 1], strokeWidth: 0 })
  S.getState().addClip(c)
  S.getState().setSelection([c.id])
  return c.id
})
const add = (id, type = 'film') => ev(({ id, type }) => window.__effects.addEffect(id, type), { id, type })
const props = (id, fx, values, type = 'film') => ev(({ id, fx, values, type }) => {
  const S = window.__editor, c = S.getState().clips.find(c => c.id === id), p = { ...c.props }
  for (const [key, value] of Object.entries(values)) p[`fx:${type}:${fx}.${key}`] = { v: value, keys: [] }
  S.getState().updateClip(id, { props: p })
}, { id, fx, values, type })
const clip = id => ev(id => window.__editor.getState().clips.find(c => c.id === id), id)
const snap = (name, n = 0) => ev(async ({ name, n }) => {
  window.__snaps ??= {}
  window.__snaps[name] = await window.__frame.framePixels(n)
}, { name, n })
const diff = (a, b) => ev(({ a, b }) => {
  const A = window.__snaps[a].data, B = window.__snaps[b].data
  let max = 0, count = 0
  for (let i = 0; i < A.length; i++) { const d = Math.abs(A[i] - B[i]); max = Math.max(max, d); count += d > 0 }
  return { max, count }
}, { a, b })
const hash = (n = 0, target = page) => target.evaluate(async n => {
  const { data } = await window.__frame.framePixels(n)
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).join(',')
}, n)
const checkpoint = () => ev(() => window.__history.checkpoint())
const link = (id, fx, from) => ev(({ id, fx, from }) => window.__effects.setVignetteLink(id, fx, from), { id, fx, from })
const copyShape = (id, fx, blur) => ev(({ id, fx, blur }) => {
  const S = window.__editor, c = S.getState().clips.find(c => c.id === id), p = { ...c.props }
  for (const [key, value] of Object.entries(p)) if (key.startsWith(`fx:gaussBlur:${blur}.v`) && !key.endsWith('.vignette')) p[key.replace(`fx:gaussBlur:${blur}.`, `fx:film:${fx}.`)] = value
  S.getState().updateClip(id, { props: p })
}, { id, fx, blur })
const image = async file => {
  await importFile(page, file, 1)
  return ev(() => window.__editor.getState().clips[0].id)
}

section('Выключенная виньетка: прошлый коммит до байта')
if (process.env.STUDIOX_BEFORE_URL) {
  const old = await open({ url: process.env.STUDIOX_BEFORE_URL })
  try {
    for (const kind of ['photo', 'text']) {
      const setup = async p => {
        await p.evaluate(() => {
          const S = window.__editor
          S.setState({ clips: [], subjects: [], selection: [] })
          S.getState().setProject({ width: 640, height: 360, fps: 30, quality: 1, motionBlur: false, background: '#000000' })
        })
        if (kind === 'photo') await importFile(p, photo, 1)
        else {
          await p.evaluate(() => window.__editor.getState().addText({ name: 'Текст', text: 'ПЛЁНКА', duration: 4 }, { position: [320, 180, 0], fontSize: 100, textColor: [1, 1, 1, 1] }))
          await p.evaluate(() => document.fonts.ready)
        }
        await p.evaluate(() => { const id = window.__editor.getState().clips[0].id; window.__baselineFx = window.__effects.addEffect(id, 'film') })
      }
      await setup(old.page)
      await setup(page)
      for (const look of [0, 1, 2, 3]) {
        for (const p of [old.page, page]) await p.evaluate(look => {
          const S = window.__editor, c = S.getState().clips[0], key = `fx:film:${window.__baselineFx}.look`
          S.getState().updateClip(c.id, { props: { ...c.props, [key]: { v: look, keys: [] } } })
        }, look)
        const same = []
        for (const n of [0, 47]) same.push(await hash(n) === await hash(n, old.page))
        ok(same.every(Boolean), `${kind}, вид ${look}: кадры 0 и 47 до байта как a417449`)
      }
    }
    ok(old.errors.length === 0, 'в прошлом коммите нет ошибок консоли')
  } finally { await old.close() }
}

section('Нейтральная форма и smoothstep по пикселям')
await reset()
let id = await rect(), fx = await add(id)
await props(id, fx, { weave: 0 })
await props(id, fx, { mix: 0 })
await snap('input', 7)
await props(id, fx, { mix: 1, vignette: 1, vSoft: 0 })
for (const size of [2, 1.99]) {
  await props(id, fx, { vSize: size })
  await snap('neutral', 7)
  ok((await diff('input', 'neutral')).max <= 1, `размер ${size * 100}%, мягкость 0: исходник ±1, без короткого пути`)
}
await props(id, fx, { ...ZERO, fade: 0.8, grain: 0.7, edges: 0.6, vignette: 0 })
await snap('full', 7)
await props(id, fx, { vignette: 1, vSize: 0.5, vSoft: 0.5, vRound: 1 })
await snap('masked', 7)
const mask = await ev(() => {
  const read = (name, x, y, ch) => { const s = window.__snaps[name]; return s.data[((s.H - 1 - y) * s.W + x) * 4 + ch] }
  const errors = { center: 0, corner: 0, soft: 0 }
  for (const [name, x, y] of [['center', 320, 180], ['corner', 20, 20], ['soft', 440, 180]]) {
    const r = Math.hypot((x + 0.5 - 320) / 320, (y + 0.5 - 180) / 180)
    const t = Math.max(0, Math.min(1, (r - 0.25) / 0.25)), m = t * t * (3 - 2 * t)
    for (let ch = 0; ch < 3; ch++) {
      const a = read('input', x, y, ch), b = read('full', x, y, ch)
      errors[name] = Math.max(errors[name], Math.abs(read('masked', x, y, ch) - (a + (b - a) * m)))
    }
  }
  return errors
})
ok(mask.center <= 1, `центр равен исходнику ±1: ${mask.center}`)
ok(mask.corner <= 1, `угол равен полной плёнке ±1: ${mask.corner}`)
// Два округлённых эталона и зерно в половинной цели дают до двух уровней у промежуточной смеси.
ok(mask.soft <= 2, `мягкая зона = smoothstep ±2: ${mask.soft.toFixed(3)}`)

// Те же доли слоя при Full HD и 4K; никаких значений в пикселях выходной цели.
await reset([1920, 1080])
id = await rect(); fx = await add(id)
// Чёрный представлен точно и в растре, и в половинной цели; дробный цвет фигуры до эффекта округляется в 8 бит.
await ev(id => window.__keys.writeProp(id, 'fill', [0, 0, 0, 1]), id)
await props(id, fx, { ...ZERO, fade: 1, vignette: 1, vSize: 0.8, vSoft: 0.5 })
const quality = []
for (const q of [1, 2]) {
  await ev(q => window.__editor.getState().setProject({ quality: q }), q)
  quality.push(await ev(async () => {
    const { data, W, H } = await window.__frame.framePixels(0)
    const result = []
    for (const u of [0.5, 0.8, 0.95]) {
      const x = Math.floor(W * u), y = Math.floor(H * 0.5), i = ((H - 1 - y) * W + x) * 4
      const r = Math.hypot((x + 0.5) / W * 2 - 1, (y + 0.5) / H * 2 - 1)
      const t = Math.max(0, Math.min(1, (r - 0.4) / 0.4)), m = t * t * (3 - 2 * t)
      for (let ch = 0; ch < 3; ch++) {
        result.push(Math.abs(data[i + ch] - 255 * 0.11 * m))
      }
    }
    return { W, H, max: Math.max(...result) }
  }))
}
ok(quality[0].W === 1920 && quality[1].W === 3840 && quality.every(q => q.max <= 1), `Full HD и 4K: одна форма и цвет по формуле ±1: ${JSON.stringify(quality)}`)

section('Дрожание: расчёт weaveAt и один перепад резкого края')
const edgeFile = path.join(OUT, 'v2-e3a-edge.png')
fs.writeFileSync(edgeFile, Buffer.from(await ev(async () => {
  const c = new OffscreenCanvas(1920, 1080), g = c.getContext('2d')
  g.fillStyle = '#202020'; g.fillRect(0, 0, 1920, 1080)
  g.fillStyle = '#e0e0e0'; g.fillRect(960, 0, 960, 1080)
  const bytes = new Uint8Array(await (await c.convertToBlob()).arrayBuffer())
  let bin = ''; for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin)
}), 'base64'))
await reset([1920, 1080])
id = await image(edgeFile); fx = await add(id)
await props(id, fx, { ...ZERO, weave: 1, vignette: 1, vSize: 0.7, vSoft: 0.8 })
const weave = await ev(async () => {
  const { pcg, hash01 } = await import('/src/render/effects/noiseGlsl.ts')
  const pair = (a, salt) => hash01(pcg(a >>> 0, 1, salt)[0]) * 2 - 1
  const smooth = t => t * t * (3 - 2 * t)
  // Выбираем реальный кадр с заметным смещением: допуск локализации резкого края — полпикселя.
  let best = { n: 0, dx: 0 }
  for (let n = 0; n < 30; n++) {
    const step = Math.floor(n / 30 * 18 + 1e-6), k = step / 6, a = Math.floor(k)
    const w = 0.6 * pair(step, 0x77ea5e) + 0.4 * (pair(a, 0x0d21f7) + (pair(a + 1, 0x0d21f7) - pair(a, 0x0d21f7)) * smooth(k - a))
    const dx = w * 3.78 * (1 + 2 * 3.78 / 1920)
    if (Math.abs(dx) > Math.abs(best.dx)) best = { n, dx }
  }
  return best
})
await snap('edge', weave.n)
const profiles = await ev(() => {
  const { data, W, H } = window.__snaps.edge, rows = []
  for (const y of [540, 250]) {
    const line = []; for (let x = 947; x < 974; x++) line.push(data[((H - 1 - y) * W + x) * 4])
    const a = line.findIndex(v => v >= 128), f = (128 - line[a - 1]) / (line[a] - line[a - 1])
    const slope = line.slice(1).map((v, i) => v - line[i])
    const runs = slope.filter((v, i) => v > 2 && (i === 0 || slope[i - 1] <= 2)).length
    rows.push({ x: 947 + a - 1 + f + 0.5, runs, line })
  }
  return rows
})
ok(Math.abs(profiles[0].x - (960 + weave.dx)) <= 0.5 && Math.abs(weave.dx) > 2, `центр сдвинут по weaveAt: ${profiles[0].x.toFixed(3)}, ожидание ${(960 + weave.dx).toFixed(3)}`)
ok(profiles.every(p => p.runs === 1) && Math.abs(profiles[0].x - profiles[1].x) <= 0.01, `в центре и мягкой зоне один перепад на одном месте: ${profiles.map(p => `${p.runs}/${p.x.toFixed(3)}`).join(', ')}`)
await hookPng(page, weave.n, path.join(OUT, 'v2-e3a-edge-frame.png'))

section('Связь: интерфейс, три ключевых кадра, удаление и отмена')
await reset()
id = await rect()
const blur = await add(id, 'gaussBlur')
await props(id, blur, { amount: 0, vignette: 1 }, 'gaussBlur')
fx = await add(id)
await props(id, fx, { ...ZERO, fade: 1, vignette: 1, vSize: 0.6 })
await ev(({ id, blur }) => {
  const S = window.__editor, c = S.getState().clips.find(c => c.id === id)
  const defs = { vSize: [0.5, 0.9, 0.7], vX: [0.4, 0.6, 0.5], vSoft: [0.2, 0.65, 0.4] }
  const p = { ...c.props }
  for (const [key, values] of Object.entries(defs)) p[`fx:gaussBlur:${blur}.${key}`] = { v: values[0], keys: values.map((v, i) => ({ id: `${key}-${i}`, f: i * 15, v, ease: { kind: 'linear' } })) }
  S.getState().updateClip(id, { props: p })
}, { id, blur })
const select = page.locator(`[data-vignette-link="${fx}"]`)
await select.selectOption(blur)
ok((await clip(id)).effects.find(e => e.id === fx).vignetteFrom === blur, 'настоящий список «Как у „Размытие по Гауссу“» связывает плёнку')
ok(await page.locator(`aside [data-prop="${fp('film', fx, 'vSize')}"]`).count() === 0, 'собственные числа связанной формы скрыты')
const expected = []
for (const n of [0, 15, 30]) expected.push(await hash(n))
await checkpoint()
await ev(({ id, blur }) => window.__effects.removeEffect(id, blur), { id, blur })
const baked = await clip(id)
ok(!baked.effects.find(e => e.id === fx).vignetteFrom && baked.props[fp('film', fx, 'vSize')].keys.length === 3, 'удаление источника запекает форму и три ключа')
const actual = []
for (const n of [0, 15, 30]) actual.push(await hash(n))
ok(JSON.stringify(expected) === JSON.stringify(actual) && new Set(expected).size === 3, 'на трёх кадрах форма следует ключам источника, запекание сохраняет каждый кадр до байта')
await checkpoint()
await ev(() => window.__history.undo())
ok((await clip(id)).effects.find(e => e.id === fx).vignetteFrom === blur && await hash(15) === expected[1], 'удаление и запекание отменяются одним шагом')
// Эталон независим от связи: копируем числа и ключи источника в собственную форму, сохраняя эффект размытия.
await copyShape(id, fx, blur)
await link(id, fx, null)
const own = []
for (const n of [0, 15, 30]) own.push(await hash(n))
ok(JSON.stringify(expected) === JSON.stringify(own), 'связанная форма равна независимому эталону с теми же ключами на трёх кадрах')
await link(id, fx, blur)

section('Правка мышью, копия, разрез, папка, перезагрузка и 3D')
await ev(({ id, fx }) => { window.__editor.getState().setSelection([id]); window.__effects.setFxEdit(id, fx) }, { id, fx })
const handle = page.locator('[data-fx-handle="center"]')
await handle.waitFor({ state: 'visible' })
const beforeDrag = await clip(id)
const box = await handle.boundingBox()
const stage = await page.locator('[data-stage-input]').boundingBox()
await checkpoint()
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
await page.mouse.down()
await page.mouse.move(box.x + box.width / 2 + stage.width * 0.05, box.y + box.height / 2, { steps: 8 })
await page.mouse.up()
const afterDrag = await clip(id)
ok(JSON.stringify(afterDrag.props[fp('gaussBlur', blur, 'vX')]) !== JSON.stringify(beforeDrag.props[fp('gaussBlur', blur, 'vX')]), 'ручка связанной плёнки правит ключ центра источника настоящей мышью')
await checkpoint(); await ev(() => window.__history.undo())
ok(JSON.stringify((await clip(id)).props) === JSON.stringify(beforeDrag.props), 'весь жест формы отменяется одним шагом')
await link(id, fx, null)
await props(id, fx, { vX: 0.5, vY: 0.5 })
await ev(({ id, fx }) => window.__effects.setFxEdit(id, fx), { id, fx })
const ownBox = await handle.boundingBox()
await page.mouse.move(ownBox.x + ownBox.width / 2, ownBox.y + ownBox.height / 2)
await page.mouse.down(); await page.mouse.move(ownBox.x + ownBox.width / 2 + stage.width * 0.1, ownBox.y + ownBox.height / 2, { steps: 8 }); await page.mouse.up()
ok(Math.abs((await clip(id)).props[fp('film', fx, 'vX')].v - 0.6) < 0.002, 'своя форма: ручка плёнки меняет центр на 60%')
await link(id, fx, blur)
const original = await hash(24)
const copy = await ev(id => window.__edit.duplicateClip(id, false), id)
ok((await clip(copy)).effects.find(e => e.id === fx).vignetteFrom === blur, 'копия сохраняет связь виньетки плёнки')
await ev(copy => window.__editor.setState(s => ({ clips: s.clips.filter(c => c.id !== copy) })), copy)
const right = await ev(id => window.__cuts.splitClip(id, 0.5), id)
ok((await clip(right)).effects.find(e => e.id === fx).vignetteFrom === blur && await hash(24) === original, 'разрез сохраняет связь и кадр до байта')
await ev(({ id, right }) => window.__cuts.joinPair(id, right), { id, right })
await ev(id => window.__editor.getState().setSelection([id]), id)
await ev(() => window.__groups.groupSelection())
ok(await hash(24) === original, 'слой с виньеткой плёнки в группе: кадр до байта')
const folder = await ev(async () => {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('v2-e3a-project', { create: true })
  await window.__folder.saveTo(dir)
  const { doc } = await window.__folder.readProject(dir)
  await window.__folder.openFrom(dir)
  return doc.clips.some(c => c.effects.some(e => e.vignetteFrom))
})
ok(folder && await hash(24) === original, 'настоящая папка OPFS сохраняет связь и кадр до байта')
await ev(() => window.__persist.flush()); await page.reload()
await page.waitForFunction(() => !!window.__effects && window.__editor.getState().clips.length > 0)
ok(await hash(24) === original && (await clip(id)).effects.find(e => e.id === fx).vignetteFrom === blur, 'перезагрузка сохраняет связь и кадр до байта')
await ev(id => window.__keys.writeProp(id, 'rotation', [20, 25, 12]), id)
const rotated = await hash(24)
await copyShape(id, fx, blur)
await link(id, fx, null)
ok(await hash(24) === rotated && rotated !== original, '3D: связанная форма равна своей с теми же ключами')
await link(id, fx, blur)

section('Детерминизм и настоящий экспорт')
await reset()
id = await image(photo); fx = await add(id)
await props(id, fx, { vignette: 1, vSize: 0.75, vSoft: 0.55, weave: 1, scratches: 0.7, dust: 0.6 })
await ev(id => window.__editor.getState().updateClip(id, { duration: 0.6 }), id)
const jumped = await hash(12)
for (let n = 0; n <= 12; n++) await hash(n)
ok(await hash(12) === jumped && await hash(12) === jumped, 'прыжок, последовательный ход и повтор кадра равны до байта')
await ev(() => window.__persist.flush()); await page.reload()
await page.waitForFunction(() => !!window.__effects && window.__editor.getState().clips.length > 0)
ok(await hash(12) === jumped, 'случайная плёнка с виньеткой после перезагрузки равна до байта')
await ev(() => window.__playback.seek(0))
await ev(() => window.__playback.play())
await page.waitForFunction(() => window.__editor.getState().time >= 0.4)
await ev(() => window.__playback.pause())
ok(await hash(12) === jumped, 'после настоящего проигрывания кадр равен прыжку до байта')
const ex = await ev(async () => {
  const proto = Object.getPrototypeOf(window.__comp), orig = proto.render, got = new Map(), frames = [0, 7, 12]
  proto.render = function(sc) {
    const r = orig.call(this, sc), f = Math.round(sc.time * 30)
    if (this !== window.__comp && frames.includes(f) && sc.supersample !== undefined) {
      const gl = this.gl, data = new Uint8Array(sc.W * sc.H * 4)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, data); this.three.resetState(); got.set(f, data)
    }
    return r
  }
  const s = window.__editor.getState()
  try { await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', supersample: false, onProgress: () => {} }).promise }
  finally { proto.render = orig }
  let max = 0
  for (const f of frames) {
    const b = (await window.__frame.framePixels(f)).data, a = got.get(f)
    if (!a) return { max: Infinity, count: got.size }
    for (let i = 0; i < b.length; i++) max = Math.max(max, Math.abs(a[i] - b[i]))
  }
  return { max, count: got.size }
})
ok(ex.count === 3 && ex.max === 0, `три кадра экспорта до кодирования равны превью до байта: ${JSON.stringify(ex)}`)
const file = await exportTo(page, 'v2-e3a-film-vignette')
const exported = path.join(OUT, 'v2-e3a-export-12.png'), preview = path.join(OUT, 'v2-e3a-preview-12.png')
exportFrame(file, 12, exported); await hookPng(page, 12, preview)
const db = psnrOf(exported, preview)
// Потери MP4 виднее всего на зерне: тот же порог 28 дБ, что в E3; исходные кадры выше сверены до байта.
ok(db > 28, `настоящий MP4: PSNR ${db.toFixed(1)} дБ`)

section('Фото: края, внутри прямоугольника, перо, общая форма и сильное дрожание')
await reset([1280, 720])
id = await image(photo); fx = await add(id)
await props(id, fx, { vignette: 1, vSize: 0.8, vSoft: 0.45, weave: 0, look: 1, fade: 0.65, grain: 0.6 })
await ev(({ id, fx }) => { window.__editor.getState().setSelection([id]); window.__effects.setFxEdit(id, fx) }, { id, fx })
await page.locator(`aside [data-prop="${fp('film', fx, 'vignette')}"]`).scrollIntoViewIfNeeded()
await shot('v2-e3a-photo-edges')
await hookPng(page, 7, path.join(OUT, 'v2-e3a-photo-edges-frame.png'))
await props(id, fx, { vShape: 1, vSize: 0.7, vWidth: 0.9, vHeight: 0.7, vRotation: 15 })
await shot('v2-e3a-photo-rectangle')
// Виньетка, как у остальных эффектов, действует снаружи. Для действия внутри окна есть маска эффекта.
await props(id, fx, { vSize: 0 })
const insideMask = await ev(({ id, fx }) => {
  const mask = window.__layerMasks.addMask(id, 'rect', { w: 1280, h: 675 }, fx)
  window.__keys.writeProp(id, `mask:${mask}.size`, [680, 330, 0])
  window.__keys.writeProp(id, `mask:${mask}.feather`, 30)
  return mask
}, { id, fx })
await shot('v2-e3a-photo-inside-rectangle')
await ev(({ id, insideMask, fx }) => { window.__layerMasks.removeMask(id, insideMask); window.__effects.setFxEdit(id, fx) }, { id, insideMask, fx })
await props(id, fx, { vShape: 2, vPath: [-0.9, -0.4, 0, 0, 0.4, -0.4, 0.5, -0.9, -0.4, 0, 0.4, 0.3, 0.9, 0.7, 0, -0.5, -0.4, 0.2, -0.5, 0.8, 0.5, 0, -0.3, -0.3], vSize: 1.2, vWidth: 1, vHeight: 1, vRotation: 0 })
await shot('v2-e3a-photo-path')
const photoBlur = await add(id, 'gaussBlur')
await props(id, photoBlur, { amount: 12, vignette: 1, vSize: 0.75, vSoft: 0.6, vX: 0.55 }, 'gaussBlur')
await link(id, fx, photoBlur)
await page.locator(`[data-vignette-link="${fx}"]`).scrollIntoViewIfNeeded()
await shot('v2-e3a-photo-linked')
await props(id, photoBlur, { amount: 0 }, 'gaussBlur')
await props(id, fx, { weave: 1, look: 0 })
await hookPng(page, weave.n, path.join(OUT, 'v2-e3a-photo-weave.png'))
await shot('v2-e3a-photo-weave-ui')
const softBox = await page.locator('[data-stage-input]').boundingBox()
await page.screenshot({ path: path.join(OUT, 'v2-e3a-photo-weave-detail.png'), clip: { x: softBox.x + softBox.width * 0.65, y: softBox.y + softBox.height * 0.25, width: 260, height: 260 } })
ok(errors.length === 0, 'нет ошибок в консоли Chrome / Metal')
await app.close()
finish()
