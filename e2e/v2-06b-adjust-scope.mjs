// Корректирующий: цель-строка, папка, порядок, область-маска, монтаж, мышь, настоящий OPFS и экспорт.
import path from 'node:path'
import { exportFrame, exportTo, finish, hookPng, importFile, ok, open, OUT, psnrOf, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = () => page.waitForTimeout(120)
const reset = () => ev(() => {
  window.__playback.pause()
  window.__editor.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, fxEdit: null, maskSel: null, graphOpen: false, graphFocus: null, range: null, stageView: { scale: null, ox: 0, oy: 0 } })
  window.__editor.getState().setProject({ width: 640, height: 360, fps: 30, quality: 1, fpsAuto: false, background: '#000000', motionBlur: false })
  window.__playback.seek(0)
})
const rect = (name, color, box = [0, 0, 640, 360], values = {}, partial = {}) => ev(({ name, color, box, values, partial }) => {
  const S = window.__editor, P = S.getState().project, [x, y, w, h] = box
  const c = window.__project.newShapeClip(P, 0, { name, duration: 1, ...partial }, { radius: 0, strokeWidth: 0, size: [w, h, 0], position: [x + w / 2, y + h / 2, 0], fill: [...color.map((v) => v / 255), 1], ...values })
  S.getState().setSelection([]); S.getState().addClip(c); S.getState().setSelection([])
  return c.id
}, { name, color, box, values, partial })
const adjust = (name = 'Коррекция', partial = {}) => ev(({ name, partial }) => {
  const S = window.__editor, c = window.__project.newAdjustClip(S.getState().project, 0, { name, duration: 1, ...partial })
  S.getState().setSelection([]); S.getState().addClip(c); S.getState().setSelection([])
  return c.id
}, { name, partial })
const clipOf = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const patch = (id, p) => ev(({ id, p }) => window.__editor.getState().updateClip(id, p), { id, p })
const prop = (id, path, v, keys = []) => ev(({ id, path, v, keys }) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id)
  S.getState().updateClip(id, { props: { ...c.props, [path]: { v, keys: keys.map(([f, v], i) => ({ id: `${id}-${path}-${i}`, f, v, ease: { kind: 'linear' } })) } } })
}, { id, path, v, keys })
const fx = async (id, type, values = {}) => {
  const eid = await ev(({ id, type }) => window.__effects.addEffect(id, type), { id, type })
  for (const [key, v] of Object.entries(values)) await prop(id, `fx:${type}:${eid}.${key}`, v)
  return eid
}
const select = (id) => ev((id) => window.__editor.getState().setSelection([id]), id)
const target = async (id, to) => patch(id, { scope: 'track', scopeTrack: (await clipOf(to)).track })
const group = (ids) => ev((ids) => { window.__editor.getState().setSelection(ids); return window.__groups.groupSelection() }, ids)
const hash = (n = 0) => ev(async (n) => {
  const { data } = await window.__frame.framePixels(n)
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).join(',')
}, n)
const pixels = (pts, n = 0) => ev(async ({ pts, n }) => {
  const { data, W, H } = await window.__frame.framePixels(n)
  return pts.map(([x, y]) => [...data.slice(((H - 1 - y) * W + x) * 4, ((H - 1 - y) * W + x) * 4 + 3)])
}, { pts, n })
const match = (p, expected) => p.every((v, i) => v.every((c, j) => Math.abs(c - expected[i][j]) <= 1)) // Округление RGBA16F и дизеринг выхода
const checkpoint = () => ev(() => window.__history.checkpoint())
const undo = () => ev(() => window.__history.undo())
const areaOn = (id, on = true) => ev(({ id, on }) => window.__layerMasks.setAdjustArea(id, on), { id, on })
const areaOf = async (id) => (await clipOf(id)).masks.find((m) => m.area)
const mp = (m, k) => `mask:${m.id}.${k}`
const stageAt = (x, y) => ev(({ x, y }) => {
  const r = document.querySelector('[data-stage-input]').getBoundingClientRect()
  return [r.x + x * r.width / 640, r.y + y * r.width / 640]
}, { x, y })
const drag = async (selector, dx, dy) => {
  const b = await page.locator(selector).boundingBox(), k = await ev(() => document.querySelector('[data-stage-input]').getBoundingClientRect().width / 640)
  const from = [b.x + b.width / 2, b.y + b.height / 2]
  await page.mouse.move(...from); await page.mouse.down()
  for (let i = 1; i <= 8; i++) await page.mouse.move(from[0] + dx * k * i / 8, from[1] + dy * k * i / 8)
  await page.mouse.up(); await wait()
}
const stageHash = () => ev(() => new Promise((resolve, reject) => {
  const comp = window.__comp
  const timer = setTimeout(() => { delete comp.render; reject(new Error('холст не перерисовался')) }, 4000)
  comp.render = function (sc) {
    const r = Object.getPrototypeOf(comp).render.call(this, sc)
    delete comp.render; clearTimeout(timer)
    const gl = this.gl, data = new Uint8Array(sc.W * sc.H * 4)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, data); this.three.resetState()
    crypto.subtle.digest('SHA-256', data).then((h) => resolve([...new Uint8Array(h)].join(',')))
    return r
  }
  window.__editor.setState((s) => ({ showGuides: !s.showGuides }))
  window.__editor.setState((s) => ({ showGuides: !s.showGuides }))
}))

section('Цель, непрозрачность, время и несколько корректирующих')
await reset()
let A = await rect('Красный A', [255, 0, 0], [20, 40, 200, 240])
let B = await rect('Синий B', [0, 0, 255], [170, 90, 220, 240])
let C = await rect('Зелёный C', [0, 255, 0], [380, 30, 200, 240])
let adj = await adjust(), dim = await fx(adj, 'dim', { amount: 1 })
const pts = [[80, 150], [250, 180], [480, 100]]
await patch(adj, { scope: 'below' })
ok(match(await pixels(pts), [[255, 0, 0], [0, 0, 255], [0, 0, 0]]), '«Слой ниже»: затемнён только C')
await target(adj, A)
ok(match(await pixels(pts), [[0, 0, 0], [0, 0, 255], [0, 255, 0]]), 'цель A: B и C между ним и корректирующим прежние')
await select(adj); await checkpoint()
await page.locator('[data-adjust-scope]').selectOption('below')
ok((await clipOf(adj)).scope === 'below' && match(await pixels(pts), [[255, 0, 0], [0, 0, 255], [0, 0, 0]]), 'выбор цели через список применяет коррекцию к нижней строке')
await undo()
ok((await clipOf(adj)).scopeTrack === (await clipOf(A)).track && match(await pixels(pts), [[0, 0, 0], [0, 0, 255], [0, 255, 0]]), 'одна отмена возвращает выбранную строку и её коррекцию')
await prop(adj, 'opacity', 0.4)
ok(match(await pixels(pts), [[153, 0, 0], [0, 0, 255], [0, 255, 0]]), 'непрозрачность 40%: mix(255, 0, 0.4) = 153')
await patch(adj, { start: 0.5 }); const noAdj = await hash()
await patch(adj, { hidden: true })
ok(await hash() === noAdj, 'вне времени и скрытый корректирующий дают прежний кадр до байта')
await patch(adj, { hidden: false, start: 0 }); await prop(adj, 'opacity', 1)
await patch(A, { hidden: true }); const hidden = await hash()
await patch(adj, { hidden: true })
ok(await hash() === hidden, 'скрытая цель: коррекция не затрагивает остальные слои')
await patch(A, { hidden: false, start: 0.5 }); await patch(adj, { hidden: false }); const empty = await hash()
await patch(adj, { hidden: true })
ok(await hash() === empty, 'пустая строка цели: кадр до байта прежний')
await patch(A, { start: 0 }); await patch(adj, { hidden: false, scope: 'all' })
const allBelow = await hash()
ok(match(await pixels(pts), [[0, 0, 0], [0, 0, 0], [0, 0, 0]]), '«Всё ниже»: затемнены все три слоя')
const legacyStates = [await ev(() => ({ project: window.__editor.getState().project, clips: window.__editor.getState().clips }))]
await patch(adj, { hidden: true })
legacyStates.push(await ev(() => ({ project: window.__editor.getState().project, clips: window.__editor.getState().clips })))

await reset()
A = await rect('Тон', [204, 102, 51])
adj = await adjust('Затемнение'); await target(adj, A); await fx(adj, 'dim', { amount: 0.5 })
const color = await adjust('Чёрная точка'); await target(color, A); await fx(color, 'colorCorrect', { blacks: 0.5 })
const enc = (x) => x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055
const lin = (x) => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
const black = (rgb) => {
  const L = enc(lin(rgb[0]) * 0.2126 + lin(rgb[1]) * 0.7152 + lin(rgb[2]) * 0.0722)
  return rgb.map((x) => Math.min(1, x + 0.5 * 0.25 * (1 - L) ** 4))
}
const base = [0.8, 0.4, 0.2], first = black(base.map((x) => x / 2)).map((x) => x * 255)
ok(match(await pixels([[200, 150]]), [first]), 'два корректирующих снизу вверх: затемнение, потом чёрная точка по формуле')
// Перестановка строк тем же действием, что кнопки инспектора
await select(color)
await page.getByTitle('Ниже на один слой (⌘[)', { exact: true }).click()
const reverse = black(base).map((x) => x * 0.5 * 255)
ok(match(await pixels([[200, 150]]), [reverse]) && Math.round(first[0]) !== Math.round(reverse[0]), 'перестановка корректирующих меняет порядок по формуле')

section('Папка и режим наложения цели')
await reset()
A = await rect('Красный', [255, 0, 0], [30, 40, 250, 220]); B = await rect('Синий', [0, 0, 255], [300, 60, 220, 220])
const G = await group([A, B]); C = await rect('Зелёный вне папки', [0, 255, 0], [530, 20, 80, 280])
adj = await adjust(); await target(adj, G); await fx(adj, 'dim', { amount: 0.5 })
ok(match(await pixels([[120, 140], [410, 140], [560, 100]]), [[128, 0, 0], [0, 0, 128], [0, 255, 0]]), 'неизолированная папка собирается целиком, соседний слой прежний')
await prop(G, 'opacity', 0.5); await fx(G, 'dim', { amount: 0.5 })
ok(match(await pixels([[120, 140], [410, 140]]), [[32, 0, 0], [0, 0, 32]]), 'собственные эффекты и непрозрачность папки применены до коррекции')
await patch(adj, { scope: 'all' })
legacyStates.push(await ev(() => ({ project: window.__editor.getState().project, clips: window.__editor.getState().clips })))
await reset()
await rect('Фон', [128, 128, 128]); A = await rect('Умножение', [204, 102, 51], [50, 50, 500, 250], {}, { blend: 'multiply' })
adj = await adjust(); await target(adj, A); await fx(adj, 'dim', { amount: 0.5 })
ok(match(await pixels([[200, 150]]), [[204, 102, 51].map((x) => x * 0.5 * 128 / 255)]), 'сначала коррекция цели, затем её «Умножение» по формуле')
await patch(adj, { scope: 'all' })
legacyStates.push(await ev(() => ({ project: window.__editor.getState().project, clips: window.__editor.getState().clips })))

section('3D, смаз, нейтральность и монтаж')
for (const moving of [false, true]) {
  await reset()
  A = await rect('Объём и смаз', [220, 130, 70], [150, 90, 280, 180], { rotation: [15, 25, 10] }, { motionBlur: moving })
  if (moving) {
    await ev(() => window.__editor.getState().setProject({ motionBlur: true, shutterAngle: 360, trailFrames: 0, trailGain: 0 }))
    await prop(A, 'position', [290, 180, 0], [[0, [250, 180, 0]], [29, [500, 220, 0]]])
  }
  adj = await adjust(); await target(adj, A); dim = await fx(adj, 'dim', { amount: 0.4 })
  const data = await ev(async () => [...(await window.__frame.framePixels(10)).data])
  await patch(adj, { hidden: true }); await fx(A, 'dim', { amount: 0.4 })
  const max = await ev(async (a) => {
    const b = (await window.__frame.framePixels(10)).data
    return b.reduce((m, v, i) => Math.max(m, Math.abs(v - a[i])), 0)
  }, data)
  ok(max <= 2, `${moving ? 'смаз с 3D' : '3D'}: коррекция в кадре совпадает с затемнением на слое, максимум ${max} (два пересэмплирования края)`)
}
await reset()
A = await rect('Нейтральный', [255, 0, 0]); adj = await adjust(); await target(adj, A)
const neutral = await hash(); dim = await fx(adj, 'dim', { amount: 0 })
ok(await hash() === neutral, 'нулевая сила корректирующего до байта нейтральна')
await prop(adj, `fx:dim:${dim}.amount`, 0.00001)
ok(await hash() === neutral, 'шейдер при почти нулевой силе нейтрален до байта')
await prop(adj, `fx:dim:${dim}.amount`, 0.5)
const montage = await hash(20)
const right = await ev((id) => window.__cuts.splitClip(id, 0.5), A)
const aright = await ev((id) => window.__cuts.splitClip(id, 0.5), adj)
ok(await hash(20) === montage && (await clipOf(aright)).scopeTrack === (await clipOf(right)).track, 'разрез цели и корректирующего сохраняет связь и кадр до байта')
await ev(async (id) => {
  const { moveTrack } = await import('/src/lib/tracks.ts'), s = window.__editor.getState()
  window.__editor.setState({ clips: moveTrack(s.clips, s.clips.find((c) => c.id === id).track, Infinity) })
}, right)
ok(await hash(20) === montage, 'перестановка строки цели сохраняет действие корректирующего, даже когда он ниже цели')
const copy = await ev((id) => window.__edit.duplicateClip(id, false), aright)
ok((await clipOf(copy)).scopeTrack === (await clipOf(right)).track, 'копия одного корректирующего сохраняет строку цели')
await ev((id) => window.__editor.setState((s) => ({ clips: s.clips.filter((c) => c.id !== id) })), copy)
await select(aright); await patch(aright, { scope: 'below' })
const diffScope = await ev(({ a, b }) => window.__cuts.canJoin(window.__editor.getState().clips.find((c) => c.id === a), window.__editor.getState().clips.find((c) => c.id === b)), { a: adj, b: aright })
ok(!diffScope, 'разные цели не склеиваются в одну коррекцию')

await reset()
A = await rect('Цель группировки', [255, 0, 0], [60, 60, 250, 200]); adj = await adjust(); await target(adj, A); await fx(adj, 'dim', { amount: 0.5 })
const groupedFrame = await hash(), folder = await group([A])
ok((await clipOf(adj)).scopeTrack === (await clipOf(folder)).track && await hash() === groupedFrame, 'внешняя коррекция следует за целиком сгруппированной строкой к папке')
await reset()
A = await rect('Внутренняя цель', [255, 0, 0]); adj = await adjust(); await target(adj, A); await fx(adj, 'dim', { amount: 0.5 })
const targetPart = await ev((id) => window.__cuts.splitClip(id, 0.5), A)
const internal = await group([targetPart, adj])
ok((await clipOf(adj)).scopeTrack === (await clipOf(targetPart)).track && (await clipOf(A)).track !== (await clipOf(targetPart)).track, 'часть строки и коррекция внутри папки получают обновлённую связь')
const copiedFolder = await ev((id) => window.__edit.duplicateClip(id, false), internal)
const copiedPair = await ev((id) => window.__editor.getState().clips.filter((c) => c.parent === id), copiedFolder)
ok(copiedPair.find((c) => c.kind === 'adjust').scopeTrack === copiedPair.find((c) => c.kind === 'shape').track, 'копия папки связывает коррекцию с копией цели')
const copies = await ev((ids) => window.__edit.duplicateClips(ids), [targetPart, adj])
const copiedRows = await ev((ids) => window.__editor.getState().clips.filter((c) => ids.includes(c.id)), copies)
ok(copiedRows.find((c) => c.kind === 'adjust').scopeTrack === copiedRows.find((c) => c.kind === 'shape').track && copiedRows.find((c) => c.kind === 'shape').track !== (await clipOf(targetPart)).track, 'совместная копия отдельных строк связывает новую коррекцию с новой целью')
await select(adj); await ev((id) => window.__editor.setState((s) => ({ clips: s.clips.filter((c) => c.id !== id) })), targetPart)
await wait()
ok(await page.locator('[data-adjust-scope] option:checked').textContent() === 'Слой удалён', 'удаление строки показывает «Слой удалён», без перехода на другую цель')

section('Своя область: формула покрытия, поворот, маски и мышь')
await reset()
A = await rect('Белый', [255, 255, 255]); adj = await adjust(); await fx(adj, 'dim', { amount: 1 }); await target(adj, A)
await select(adj); await page.locator('[data-adjust-area] [role=switch]').click()
let area = await areaOf(adj)
ok((await clipOf(adj)).props[mp(area, 'size')].v.join() === '384,216,0' && await page.locator(`[data-mask="${area.id}"]`).count() === 0, 'тумблер создаёт область 60% кадра, в списке обычных масок её нет')
await prop(adj, mp(area, 'size'), [320, 180, 0]); await prop(adj, mp(area, 'feather'), 40)
const coverage = await ev(async () => {
  const { data, W, H } = await window.__frame.framePixels(0)
  let max = 0
  for (let x = 125; x < 195; x++) {
    // signed distance прямоугольника, переход ±feather/2 через smoothstep
    const d = Math.abs(x + 0.5 - 320) - 160, t = Math.min(1, Math.max(0, (d + 20) / 40))
    max = Math.max(max, Math.abs(data[((H - 1 - 180) * W + x) * 4] - Math.round(255 * t * t * (3 - 2 * t))))
  }
  return max
})
ok(coverage <= 1 && match(await pixels([[320, 180], [50, 50]]), [[0, 0, 0], [255, 255, 255]]), `внутри эффект, снаружи прежний белый, растушёвка по smoothstep ±1, ошибка ${coverage}`)
await patch(adj, { scope: 'all' })
await ev(async (id) => {
  const s = window.__editor.getState(), clips = s.clips
  window.__editor.setState({ clips: clips.map((c) => c.id === id ? { ...c, hidden: true } : c) })
  window.__areaBase = (await window.__frame.framePixels(0)).data.slice()
  window.__editor.setState({ clips })
}, adj)
const allOutside = await ev(async () => {
  const { data, W, H } = await window.__frame.framePixels(0), base = window.__areaBase
  let max = 0
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (x >= 140 && x < 500 && y >= 70 && y < 290) continue
    for (let ch = 0; ch < 4; ch++) {
      const i = ((H - 1 - y) * W + x) * 4 + ch
      max = Math.max(max, Math.abs(data[i] - base[i]))
    }
  }
  delete window.__areaBase
  return max
})
ok(allOutside === 0 && match(await pixels([[320, 180]]), [[0, 0, 0]]), '«Всё ниже» с областью: внутри затемнение, снаружи кадр до байта прежний')
await target(adj, A)
await prop(adj, mp(area, 'rotation'), 23)
for (const quality of [1, 6]) {
  await ev((quality) => window.__editor.getState().setProject({ quality }), quality)
  const result = await ev(async () => {
    const { data, W, H } = await window.__frame.framePixels(0), k = W / 640, a = 23 * Math.PI / 180
    let max = 0, count = 0
    for (let y = Math.round(30 * k); y < 330 * k; y += Math.round(7 * k)) for (let x = Math.round(60 * k); x < 580 * k; x += Math.round(7 * k)) {
      const dx = (x + 0.5) / k - 320, dy = (y + 0.5) / k - 180
      const qx = Math.abs(dx * Math.cos(a) + dy * Math.sin(a)) - 160, qy = Math.abs(-dx * Math.sin(a) + dy * Math.cos(a)) - 90
      const d = Math.hypot(Math.max(0, qx), Math.max(0, qy)) + Math.min(0, Math.max(qx, qy)), t = Math.min(1, Math.max(0, (d + 20) / 40))
      max = Math.max(max, Math.abs(data[((H - 1 - y) * W + x) * 4] - Math.round(255 * t * t * (3 - 2 * t))))
      count++
    }
    return { max, count, W, H }
  })
  ok(result.max <= 1 && result.count > 1000 && result.W === 640 * quality && result.H === 360 * quality, `${result.W}×${result.H}: поворот и мягкость области по независимой формуле, ${result.count} пикселей, ошибка ${result.max}`)
}
await wait()
const handles = () => page.locator('[data-area-overlay] [data-mask-handle]').evaluateAll((nodes) => nodes.map((el) => { const r = el.getBoundingClientRect(); return [r.x, r.y] }))
const fullHandles = await handles()
// Превью ограничено ещё и экранным размером холста, высота округляется независимо от ширины
const expectedPreviewW = await ev(() => Math.max(1, Math.round(Math.min(3840, Math.round(document.querySelector('[data-stage-input]').getBoundingClientRect().width * Math.min(devicePixelRatio, 2))) * 0.25)))
await ev(() => window.__editor.setState({ previewQuality: 0.25 }))
await page.waitForFunction((W) => window.__comp.canvas.width === W, expectedPreviewW)
const preview = await ev(() => new Promise((resolve, reject) => {
  const comp = window.__comp, orig = Object.getPrototypeOf(comp).render
  const timer = setTimeout(() => { delete comp.render; reject(new Error('нет кадра превью')) }, 4000)
  comp.render = function (sc) {
    const r = orig.call(this, sc), gl = this.gl, data = new Uint8Array(sc.W * sc.H * 4)
    delete comp.render; clearTimeout(timer)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, data); this.three.resetState()
    const k = sc.W / 640, ky = sc.H / 360, a = 23 * Math.PI / 180
    let max = 0, count = 0
    for (let y = 30; y < 330; y += 7) for (let x = 60; x < 580; x += 7) {
      const px = Math.round(x * k), py = Math.round(y * ky), dx = (px + 0.5) / k - 320, dy = (py + 0.5) / ky - 180
      const qx = Math.abs(dx * Math.cos(a) + dy * Math.sin(a)) - 160, qy = Math.abs(-dx * Math.sin(a) + dy * Math.cos(a)) - 90
      const d = Math.hypot(Math.max(0, qx), Math.max(0, qy)) + Math.min(0, Math.max(qx, qy)), t = Math.min(1, Math.max(0, (d + 20) / 40))
      max = Math.max(max, Math.abs(data[((sc.H - 1 - py) * sc.W + px) * 4] - Math.round(255 * t * t * (3 - 2 * t))))
      count++
    }
    resolve({ max, count, W: sc.W, H: sc.H })
    return r
  }
  window.__editor.setState((s) => ({ showGuides: !s.showGuides }))
  window.__editor.setState((s) => ({ showGuides: !s.showGuides }))
}))
const quarterHandles = await handles()
ok(preview.max <= 1 && preview.W === expectedPreviewW && preview.H === Math.round(expectedPreviewW * 360 / 640) && JSON.stringify(quarterHandles) === JSON.stringify(fullHandles), `настоящее превью ¼ (${preview.W}×${preview.H}): область по формуле ±1 (${preview.max}), ручки не сместились`)
await ev(() => { window.__editor.setState({ previewQuality: 1 }); window.__editor.getState().setProject({ quality: 1 }) })
await prop(adj, mp(area, 'feather'), 0); await prop(adj, mp(area, 'rotation'), 90)
ok(match(await pixels([[320, 40], [190, 180]]), [[0, 0, 0], [255, 255, 255]]), 'поворот 90° меняет оси области в координатах кадра')
await prop(adj, mp(area, 'rotation'), 0)
const mask = await ev((id) => window.__layerMasks.addMask(id, 'ellipse', { w: 2000, h: 2000 }), adj)
ok(match(await pixels([[320, 180], [50, 180]]), [[0, 0, 0], [255, 255, 255]]), 'обычная маска, добавленная после области, не расширяет её')
await ev(({ id, mask }) => window.__layerMasks.removeMask(id, mask), { id: adj, mask })
await prop(adj, mp(area, 'roundness'), 25)
const beforeToggle = JSON.stringify((await clipOf(adj)).props)
await page.locator('[data-adjust-area] [role=switch]').click()
ok(await page.locator('[data-area-overlay]').count() === 0 && match(await pixels([[50, 50]]), [[0, 0, 0]]), 'выключение области убирает рамку, коррекция снова на всей цели')
await page.locator('[data-adjust-area] [role=switch]').click()
ok(JSON.stringify((await clipOf(adj)).props) === beforeToggle, 'повторное включение возвращает размер, центр, скругление и поворот')
await ev((id) => window.__editor.setState({ maskSel: null, selection: [id] }), adj)
await checkpoint(); await wait()
const center0 = (await clipOf(adj)).props[mp(area, 'center')].v
await page.mouse.move(...await stageAt(320, 180)); await page.mouse.down()
const moved = await stageAt(350, 195); await page.mouse.move(...moved, { steps: 8 }); await page.mouse.up(); await wait()
let after = (await clipOf(adj)).props[mp(area, 'center')].v
ok(Math.abs(after[0] - center0[0] - 30) < 1 && Math.abs(after[1] - center0[1] - 15) < 1, 'внутренность рамки двигает область на 30×15 пикселей')
await undo()
ok((await clipOf(adj)).props[mp(area, 'center')].v.join() === center0.join(), 'одно действие отмены возвращает центр')
await checkpoint(); await drag('[data-area-overlay] [data-mask-handle="1,1"]', 40, 20)
const resized = (await clipOf(adj)).props[mp(area, 'size')].v
ok(Math.abs(resized[0] - 360) < 1 && Math.abs(resized[1] - 200) < 1, 'уголок области меняет размер 320×180 → 360×200')
await undo()
ok((await clipOf(adj)).props[mp(area, 'size')].v.join() === '320,180,0', 'одно действие отмены возвращает размер и центр')
await select(A); await wait(); await page.mouse.click(...await stageAt(320, 180))
ok(await ev((id) => window.__editor.getState().selection.at(-1) === id, A), 'невыбранный корректирующий не перехватывает попадание на холсте')
await select(adj); await page.locator('[data-subgroup="Параметры области"] button').click()
ok(await page.locator(`[data-prop="${mp(area, 'size')}"]`).count() > 0, 'параметры области раскрывают обычные свойства с секундомерами')
await shot('v2-06b-area')
await page.locator('[data-adjust-fields]').screenshot({ path: path.join(OUT, 'v2-06b-inspector.png') })

section('Ключи, папка проекта, перезагрузка и экспорт')
await prop(adj, mp(area, 'size'), [320, 180, 0], [[0, [160, 100, 0]], [29, [500, 300, 0]]])
await prop(adj, mp(area, 'rotation'), 15, [[0, 0], [29, 35]])
const animated = await hash(8)
await ev(async () => {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('v2-06b', { create: true })
  await window.__folder.saveTo(dir); await window.__folder.openFrom(dir)
})
ok(await hash(8) === animated && (await clipOf(adj)).scopeTrack === (await clipOf(A)).track && (await areaOf(adj)).area, 'настоящая папка OPFS сохраняет цель, область, ключи и кадр до байта')
await ev(() => window.__persist.flush()); await page.reload()
await page.waitForFunction(() => !!window.__effects && window.__editor.getState().clips.length > 0)
ok(await hash(8) === animated && (await areaOf(adj)).area, 'перезагрузка восстанавливает цель и область до байта')
const ex = await ev(async () => {
  const proto = Object.getPrototypeOf(window.__comp), orig = proto.render, got = new Map(), frames = [0, 8, 20]
  proto.render = function (sc) {
    const r = orig.call(this, sc), f = Math.round(sc.time * 30)
    if (this !== window.__comp && frames.includes(f)) {
      const gl = this.gl, data = new Uint8Array(sc.W * sc.H * 4)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, data); this.three.resetState(); got.set(f, data)
    }
    return r
  }
  const s = window.__editor.getState()
  try { await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', onProgress: () => {} }).promise }
  finally { proto.render = orig }
  let max = 0
  for (const f of frames) {
    const b = (await window.__frame.framePixels(f)).data, a = got.get(f)
    if (!a) return { max: Infinity, count: got.size }
    for (let i = 0; i < b.length; i++) max = Math.max(max, Math.abs(a[i] - b[i]))
  }
  return { max, count: got.size }
})
ok(ex.count === 3 && ex.max === 0, 'три кадра экспорта с ключами размера и поворота области равны превью до байта')
await select(adj); await page.locator('[data-view-btn="free"]').click(); await wait()
const freeBefore = await stageHash()
await patch(adj, { hidden: true }); await wait()
const freeAfter = await stageHash()
ok(freeBefore && freeBefore === freeAfter && await page.locator('[data-area-overlay]').count() === 0, 'в свободном виде коррекция и область не применяются')
await page.locator('[data-view-btn="frame"]').click()
const revived = await ev(async () => {
  const { reviveClip } = await import('/src/lib/persist/doc.ts'), s = window.__editor.getState(), raw = structuredClone(s.clips.find((c) => c.kind === 'adjust'))
  delete raw.scope; delete raw.scopeTrack; delete raw.area; raw.masks = []
  const c = reviveClip(raw, s.project)
  return [c.scope, c.scopeTrack, c.area]
})
ok(JSON.stringify(revived) === '["all",null,false]', 'старый проект открывается с прежним действием на всё ниже')

section('Старые кадры до байта')
if (process.env.ADJUST_BEFORE_URL) {
  const old = await open({ url: process.env.ADJUST_BEFORE_URL })
  for (let i = 0; i < legacyStates.length; i++) {
    const state = legacyStates[i]
    const current = await ev(async (s) => {
      window.__editor.setState({ clips: s.clips, selection: [], subjects: [] }); window.__editor.getState().setProject(s.project)
      const { data } = await window.__frame.framePixels(0)
      return [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].join(',')
    }, state)
    const before = await old.page.evaluate(async (s) => {
      window.__editor.setState({ clips: s.clips, selection: [], subjects: [] }); window.__editor.getState().setProject(s.project)
      const { data } = await window.__frame.framePixels(0)
      return [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].join(',')
    }, state)
    ok(current === before, `сцена ${i + 1}: прежний рендер 6f5a403 совпадает до байта${i === 0 ? ' (корректирующий, как в v2-03-blend)' : ''}`)
  }
  await old.close()
}

section('Фотография, прозрачная цель, узкое окно')
await reset()
await importFile(page, path.join(process.cwd(), 'e2e/fixtures/photo.jpg'), 1)
A = await ev(() => window.__editor.getState().clips[0].id)
await ev((id) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), a = S.getState().assets[c.assetId], size = window.__project.baseSize(a, S.getState().project)
  S.getState().updateClip(id, { name: 'Закат у берега', duration: 1, props: { ...c.props, position: { v: [320, 180, 0], keys: [] }, scale: { v: [640 / size.w, 640 / size.w, 1], keys: [] } } })
}, A)
adj = await adjust('Локальная цветокоррекция'); await target(adj, A); await fx(adj, 'colorCorrect', { temperature: 0.5, exposure: -0.6 })
await areaOn(adj); area = await areaOf(adj)
await prop(adj, mp(area, 'rotation'), -15); await prop(adj, mp(area, 'feather'), 45); await prop(adj, mp(area, 'roundness'), 25)
await select(adj); await shot('v2-06b-photo')
await page.locator('[data-adjust-scope]').click(); await shot('v2-06b-target-list'); await page.keyboard.press('Escape')
await page.setViewportSize({ width: 1280, height: 850 }); await shot('v2-06b-photo-1280'); await page.setViewportSize({ width: 1512, height: 1100 })
const file = await exportTo(page, 'v2-06b-photo')
exportFrame(file, 0, path.join(OUT, 'v2-06b-export.png')); await hookPng(page, 0, path.join(OUT, 'v2-06b-preview.png'))
const psnr = psnrOf(path.join(OUT, 'v2-06b-preview.png'), path.join(OUT, 'v2-06b-export.png'))
ok(psnr > 35, `фото в H.264 сохраняет цвет и мягкую область, PSNR ${psnr.toFixed(2)} дБ`)
await reset()
A = await rect('Полупрозрачная цель', [255, 180, 80], [150, 80, 320, 200], { opacity: 0.65 })
adj = await adjust('Размытие цели'); await target(adj, A); const blur = await fx(adj, 'gaussBlur', { amount: 20 })
await select(adj); await shot('v2-06b-blur-repeat')
await prop(adj, `fx:gaussBlur:${blur}.repeat`, 0); await shot('v2-06b-blur-fading')
ok(errors.length === 0, `нет ошибок консоли (${errors.length})`)
await app.close()
finish()
