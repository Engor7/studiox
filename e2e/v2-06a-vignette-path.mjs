// Произвольная виньетка: вогнутый контур, мягкость по расстоянию, перо, свободный размер, ключи, связь и экспорт.
import path from 'node:path'
import { finish, importFile, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = () => page.waitForTimeout(150)
const fp = (fx, key, type = 'dim') => `fx:${type}:${fx}.${key}`
const polygon = (points) => points.flatMap(([x, y]) => [x, y, 0, 0, 0, 0])
const box = polygon([[-1, -1], [1, -1], [1, 1], [-1, 1]])
const elbow = polygon([[-0.8, -0.7], [0.8, -0.7], [0.8, -0.1], [0.2, -0.1], [0.2, 0.7], [-0.8, 0.7]])
const reset = () => ev(() => {
  window.__playback.pause()
  window.__editor.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, fxEdit: null, maskSel: null, graphOpen: false, graphFocus: null, range: null, stageView: { scale: null, ox: 0, oy: 0 } })
  window.__editor.getState().setProject({ width: 640, height: 360, fps: 30, quality: 1, fpsAuto: false, background: '#000000', motionBlur: false })
  window.__playback.seek(0)
})
const rect = (values = {}) => ev((values) => {
  const S = window.__editor
  const c = window.__project.newShapeClip(S.getState().project, 0, { name: 'Свободный контур', duration: 1 }, { radius: 0, size: [520, 320, 0], fill: [1, 1, 1, 1], ...values })
  S.getState().setSelection([])
  S.getState().addClip(c)
  S.getState().setSelection([c.id])
  return c.id
}, values)
const clipOf = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const addFx = (id, type) => ev(({ id, type }) => window.__effects.addEffect(id, type), { id, type })
const props = (id, fx, values, type = 'dim') => ev(({ id, fx, values, type }) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), next = { ...c.props }
  for (const key in values) next[`fx:${type}:${fx}.${key}`] = { v: values[key], keys: [] }
  S.getState().updateClip(id, { props: next })
}, { id, fx, values, type })
const edit = (id, fx) => ev(({ id, fx }) => { window.__editor.getState().setSelection([id]); window.__effects.setFxEdit(id, fx) }, { id, fx })
const hash = (n = 0) => ev(async (n) => {
  const { data } = await window.__frame.framePixels(n)
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).join(',')
}, n)
const pixels = (points) => ev(async (points) => {
  const { data, W, H } = await window.__frame.framePixels(0)
  return points.map(([x, y]) => data[((H - 1 - y) * W + x) * 4])
}, points)
const settle = () => ev(() => window.__history.checkpoint())
const stageAt = (x, y) => ev(({ x, y }) => {
  const r = document.querySelector('[data-stage-input]').getBoundingClientRect()
  return [r.x + x * r.width / 640, r.y + y * r.width / 640]
}, { x, y })
const centerOf = async (sel) => { const b = await page.locator(sel).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2] }
const dragBy = async (sel, dx, dy, mods = []) => {
  const from = await centerOf(sel), k = await ev(() => document.querySelector('[data-stage-input]').getBoundingClientRect().width / 640)
  for (const m of mods) await page.keyboard.down(m)
  await page.mouse.move(...from)
  await page.mouse.down()
  for (let i = 1; i <= 8; i++) await page.mouse.move(from[0] + dx * k * i / 8, from[1] + dy * k * i / 8)
  await page.mouse.up()
  for (const m of mods) await page.keyboard.up(m)
  await wait()
}
const link = (id, fx, from) => ev(({ id, fx, from }) => window.__effects.setVignetteLink(id, fx, from), { id, fx, from })

section('Вогнутый контур и растушёвка, включая 4K')
await reset()
let id = await rect(), fx = await addFx(id, 'dim')
await props(id, fx, { amount: 1, vignette: 1, vShape: 2, vPath: elbow, vSoft: 0 })
let p = await pixels([[180, 130], [480, 90], [480, 240], [550, 200]])
ok(p.join() === '255,255,0,0', `вогнутый контур: две части видны, выемка и снаружи чёрные (${p})`)
await props(id, fx, { vPath: box, vSize: 0.8, vWidth: 0.9, vHeight: 0.8, vSoft: 0.4 })
for (const quality of [1, 6]) {
  await ev((quality) => window.__editor.getState().setProject({ quality }), quality)
  const got = await ev(async () => {
    const { data, W, H } = await window.__frame.framePixels(0), k = W / 640
    let max = 0
    for (let px = 320 * k; px < 530 * k; px += 3 * k) {
      const q = ((px + 0.5) / k - 320) / (260 * 0.8 * 0.9)
      const t = Math.min(1, Math.max(0, (1 - q) / 0.4)), expected = Math.round(255 * t * t * (3 - 2 * t))
      max = Math.max(max, Math.abs(data[((H - 1 - 180 * k) * W + px) * 4] - expected))
    }
    return { max, W, H }
  })
  ok(got.max <= 1 && got.W === 640 * quality, `${got.W}×${got.H}: мягкость внутрь контура по smoothstep, ошибка ${got.max}`)
}
await ev(() => window.__editor.getState().setProject({ quality: 1 }))
await props(id, fx, { vPath: elbow, vSize: 0.6, vWidth: 1.1, vHeight: 0.7, vRotation: 25, vSoft: 0 })
const pts = [[-0.4, 0.3], [0.6, -0.4], [0.6, 0.3]].map(([x, y]) => {
  const a = 25 * Math.PI / 180, dx = x * 260 * 0.6 * 1.1, dy = y * 160 * 0.6 * 0.7
  return [Math.floor(320 + dx * Math.cos(a) - dy * Math.sin(a)), Math.floor(180 + dx * Math.sin(a) + dy * Math.cos(a))]
})
p = await pixels(pts)
ok(p.join() === '255,255,0', `пропорции и поворот произвольного контура: ${p}`)
ok(await hash() === await hash(), 'повторный кадр произвольного контура совпадает до байта')

for (const mode of ['корректирующий', 'папка']) {
  await reset()
  let owner = await rect({ size: [640, 360, 0] })
  if (mode === 'корректирующий') owner = await ev(() => {
    const S = window.__editor, c = window.__project.newAdjustClip(S.getState().project, 0, { duration: 1 })
    S.getState().setSelection([]); S.getState().addClip(c); return c.id
  })
  else owner = await ev(() => window.__groups.groupSelection())
  const effect = await addFx(owner, 'dim')
  await props(owner, effect, { amount: 1, vignette: 1, vShape: 2, vPath: elbow, vSize: 0.7, vSoft: 0 })
  const p = await pixels([[230, 217], [454, 129], [454, 217]])
  ok(p.join() === '255,255,0', `${mode}: произвольная форма в координатах кадра, ${p}`)
}

section('Перо: точки, кривые, топология ключей и отмена')
await reset()
id = await rect()
fx = await addFx(id, 'dim')
await props(id, fx, { amount: 1, vignette: 1, vShape: 1, vSize: 0.55, vSoft: 0.15 })
await edit(id, fx)
await page.locator(`aside [data-prop="${fp(fx, 'vShape')}"] select`).selectOption('2')
await wait()
ok(await page.locator('[data-path-point]').count() === 4 && await page.locator('[data-fx-resize]').count() === 8, 'произвольная форма сразу открывает четыре точки пера и восемь ручек размера')
await settle()
let before = (await clipOf(id)).props
await dragBy('[data-path-point="0"]', 30, 20)
let v = (await clipOf(id)).props[fp(fx, 'vPath')].v
ok(Math.abs(v[0] - (-1 + 30 / (260 * 0.55))) < 0.006 && Math.abs(v[1] - (-1 + 20 / (160 * 0.55))) < 0.008 && v.slice(6).join() === box.slice(6).join(), 'точка меняется независимо: +30 px, +20 px; остальные точки стоят')
await ev(() => window.__history.undo())
ok(JSON.stringify((await clipOf(id)).props) === JSON.stringify(before), 'правка точки отменяется одним шагом')
await wait()
await dragBy('[data-path-point="1"]', 0, 30, ['Alt'])
v = (await clipOf(id)).props[fp(fx, 'vPath')].v
ok(Math.abs(v[11] - 30 / (160 * 0.55)) < 0.008 && Math.abs(v[9] + v[11]) < 1e-6 && await page.locator('[data-path-handle]').count() === 2, '⌥ вытягивает ручки Безье в обе стороны, форма становится кривой')
const beforeInsert = await hash()
await page.mouse.click(...await stageAt(320, 180 + 160 * 0.55))
await wait()
ok((await clipOf(id)).props[fp(fx, 'vPath')].v.length === 30 && await hash() === beforeInsert, 'клик по прямому краю добавляет точку, кадр до байта')
await page.locator(`aside [data-prop="${fp(fx, 'vPath')}"] button[title^="Включить анимацию"]`).click()
await ev(() => window.__playback.seek(0.5))
await wait()
await dragBy('[data-path-point="0"]', 25, 0)
let prop = (await clipOf(id)).props[fp(fx, 'vPath')]
ok(prop.keys.length === 2 && prop.keys[0].f === 0 && prop.keys[1].f === 15 && prop.keys.every((k) => k.v.length === prop.v.length), 'перо со секундомером ставит ключ на кадре 15 с тем же числом точек')
await page.mouse.click(...await stageAt(380, 180 + 160 * 0.55))
await wait()
prop = (await clipOf(id)).props[fp(fx, 'vPath')]
ok(prop.v.length === 36 && prop.keys.every((k) => k.v.length === 36), 'новая точка добавляется одновременно в значение и все ключи')
await page.keyboard.press('Backspace')
prop = (await clipOf(id)).props[fp(fx, 'vPath')]
ok(prop.v.length === 30 && prop.keys.every((k) => k.v.length === 30) && (await clipOf(id)).kind === 'shape', 'Delete убирает выбранную точку из всех ключей, слой сохраняется')

section('Свободный размер: стороны отдельно, углы, ⇧ и ⌥')
await reset()
id = await rect()
fx = await addFx(id, 'dim')
await props(id, fx, { amount: 1, vignette: 1, vShape: 2, vPath: box, vSize: 0.5, vSoft: 0.2 })
await edit(id, fx)
await wait()
const left = await centerOf('[data-fx-resize="-1,0"]')
await settle()
before = (await clipOf(id)).props
await dragBy('[data-fx-resize="1,0"]', 52, 0)
let c = await clipOf(id), leftAfter = await centerOf('[data-fx-resize="-1,0"]')
ok(Math.abs(c.props[fp(fx, 'vWidth')].v - 1.2) < 0.004 && c.props[fp(fx, 'vHeight')].v === 1 && Math.abs(c.props[fp(fx, 'vX')].v - 0.55) < 0.002 && Math.hypot(leftAfter[0] - left[0], leftAfter[1] - left[1]) < 0.75, 'сторона без клавиш меняет только ширину до 120%, противоположный край стоит')
await ev(() => window.__history.undo())
ok(JSON.stringify((await clipOf(id)).props) === JSON.stringify(before), 'ширина и сдвиг центра вместе отменяются одним шагом')
await wait()
await dragBy('[data-fx-resize="1,1"]', 40, 32)
c = await clipOf(id)
ok(Math.abs(c.props[fp(fx, 'vWidth')].v - (1 + 40 / 260)) < 0.004 && Math.abs(c.props[fp(fx, 'vHeight')].v - 1.2) < 0.004, 'угол без клавиш меняет ширину и высоту независимо')
await props(id, fx, { vWidth: 1, vHeight: 1, vX: 0.5, vY: 0.5 })
await wait()
await dragBy('[data-fx-resize="1,1"]', 52, 0, ['Shift'])
c = await clipOf(id)
const ratio = 1 + 52 * 260 / (260 ** 2 + 160 ** 2)
ok(Math.abs(c.props[fp(fx, 'vWidth')].v - ratio) < 0.004 && c.props[fp(fx, 'vWidth')].v === c.props[fp(fx, 'vHeight')].v, '⇧ у угла сохраняет пропорции по проекции на диагональ')
await props(id, fx, { vWidth: 1, vHeight: 1, vX: 0.5, vY: 0.5 })
await wait()
await dragBy('[data-fx-resize="1,0"]', 52, 0, ['Alt'])
c = await clipOf(id)
ok(Math.abs(c.props[fp(fx, 'vWidth')].v - 1.4) < 0.004 && c.props[fp(fx, 'vX')].v === 0.5 && c.props[fp(fx, 'vY')].v === 0.5, '⌥ меняет размер от центра: ширина 140%, центр прежний')
await props(id, fx, { vShape: 1, vWidth: 1, vHeight: 1, vX: 0.5, vY: 0.5 })
await wait()
await dragBy('[data-fx-handle="size:0"]', 26, 0)
c = await clipOf(id)
ok(Math.abs(c.props[fp(fx, 'vWidth')].v - 1.2) < 0.004 && c.props[fp(fx, 'vHeight')].v === 1 && c.props[fp(fx, 'vSize')].v === 0.5, 'у обычной прямоугольной виньетки сторона тоже меняет только ширину без модификатора')

section('Связь, ключи контура, запекание, монтаж и сохранение')
await reset()
id = await rect()
const source = await addFx(id, 'gaussBlur'), dest = await addFx(id, 'dim')
await props(id, source, { amount: 0, vignette: 1, vShape: 2, vPath: elbow, vSize: 0.7, vSoft: 0.2 }, 'gaussBlur')
await props(id, dest, { amount: 1, vignette: 1, vShape: 2, vPath: box })
const own = (await clipOf(id)).props
await link(id, dest, source)
await link(id, dest, null)
ok(JSON.stringify((await clipOf(id)).props) === JSON.stringify(own), 'снятие связи возвращает свой контур без изменения точек и ключей')
await link(id, dest, source)
await ev(({ id, source, elbow }) => {
  const path = `fx:gaussBlur:${source}.vPath`
  window.__keys.toggleAnim(id, path)
  window.__playback.seek(0.5)
  window.__keys.writeProp(id, path, elbow.map((v, i) => i === 0 ? v + 0.2 : v))
  window.__playback.seek(8 / 30)
}, { id, source, elbow })
await edit(id, dest)
await wait()
await dragBy('[data-path-point="0"]', 10, 0)
c = await clipOf(id)
ok(c.props[fp(source, 'vPath', 'gaussBlur')].keys.map((k) => k.f).join() === '0,8,15' && c.props[fp(dest, 'vPath')].v.join() === box.join(), 'перо связанного эффекта правит источник на кадре 8, свой контур не тронут')
const animated = await hash(8)
await settle()
await ev(({ id, source }) => window.__effects.removeEffect(id, source), { id, source })
c = await clipOf(id)
ok(await hash(8) === animated && !c.effects[0].vignetteFrom && c.props[fp(dest, 'vPath')].keys.length === 3, 'удаление источника запекает контур и три ключа, кадр до байта')
await ev(() => window.__history.undo())
ok(await hash(8) === animated && (await clipOf(id)).effects.length === 2, 'отмена возвращает источник и произвольную форму до байта')
const original = await hash(20), copy = await ev((id) => window.__edit.duplicateClip(id, false), id)
const copied = await clipOf(copy)
ok(copied.effects.find((e) => e.id === dest).vignetteFrom === source && copied.props[fp(source, 'vPath', 'gaussBlur')].keys.length === 3, 'копия сохраняет контур, анимацию и связь')
await ev((copy) => window.__editor.setState((s) => ({ clips: s.clips.filter((c) => c.id !== copy) })), copy)
const right = await ev((id) => window.__cuts.splitClip(id, 0.5), id)
const cutHash = await hash(20)
const joined = await ev(({ a, b }) => window.__cuts.joinPair(a, b), { a: id, b: right })
ok(cutHash === original && joined && await hash(20) === original, 'разрез и склейка контура с ключами сохраняют кадр до байта')
await ev(async () => {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('v2-06a-path', { create: true })
  await window.__folder.saveTo(dir)
  await window.__folder.openFrom(dir)
})
ok(await hash(8) === animated, 'открытие настоящей папки OPFS не показывает старый кэш контура, кадр до байта')
await ev(() => window.__persist.flush())
await page.reload()
await page.waitForFunction(() => !!window.__effects && window.__editor.getState().clips.length > 0)
ok(await hash(8) === animated, 'перезагрузка сохраняет точки и ключи до байта')
const badPath = await ev(async () => {
  const { reviveClip } = await import('/src/lib/persist/doc.ts')
  const s = window.__editor.getState(), c = structuredClone(s.clips[0])
  const e = c.effects.find((e) => !e.vignetteFrom), path = `fx:${e.type}:${e.id}.vPath`
  c.props[path] = { v: [NaN, 0], keys: [{ f: 0, v: [1, 2, 3] }] }
  const p = reviveClip(c, s.project).props[path]
  return p.v.length === 0 && p.keys.length === 0
})
ok(badPath, 'повреждённый массив точек не попадает в рендер: значение и ключи проверяются при чтении')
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
ok(ex.count === 3 && ex.max === 0, 'три кадра анимированного контура в экспорте совпадают с превью до байта')

section('Произвольная кривая на фотографии')
await reset()
await importFile(page, path.resolve('e2e/fixtures/photo.jpg'), 1)
const photo = await ev(() => window.__editor.getState().clips[0].id)
await ev((id) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), a = S.getState().assets[c.assetId], b = window.__project.baseSize(a, S.getState().project)
  S.getState().updateClip(id, { duration: 1, props: { ...c.props, position: { v: [320, 180, 0], keys: [] }, scale: { v: [640 / b.w, 640 / b.w, 1], keys: [] } } })
  S.getState().setSelection([id])
}, photo)
fx = await addFx(photo, 'dim')
const curve = [-0.95, -0.5, 0, 0.5, 0.1, -0.5, 0.4, -0.8, -0.7, 0, 0.5, 0.1, 0.9, 0.35, 0.1, -0.5, -0.2, 0.5, -0.3, 0.85, 0.5, 0, -0.5, -0.1]
await props(photo, fx, { amount: 0.9, vignette: 1, vShape: 2, vPath: curve, vSize: 0.9, vSoft: 0.3, vWidth: 1, vHeight: 0.85, vRotation: -8 })
await edit(photo, fx)
await page.locator('aside button').filter({ hasText: /^Трансформ$/ }).click()
await page.locator('[data-path-point="1"]').click()
await shot('v2-06a-free-path-photo')
await page.locator('[data-fx-overlay]').screenshot({ path: path.join(OUT, 'v2-06a-free-path-detail.png') })
await ev((id) => window.__keys.writeProp(id, 'rotation', [15, 22, 8]), photo)
await shot('v2-06a-free-path-3d')
await ev((id) => window.__keys.writeProp(id, 'rotation', [0, 0, 0]), photo)
await page.setViewportSize({ width: 1280, height: 850 })
await shot('v2-06a-free-path-1280')

ok(errors.length === 0, `нет ошибок в консоли${errors.length ? ': ' + errors.join(' | ') : ''}`)
await app.close()
finish()
