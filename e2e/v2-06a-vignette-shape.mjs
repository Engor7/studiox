// Дополнение 06a: точный прямоугольник, пропорции и поворот виньетки, мышь, связь, старый документ и экспорт.
import path from 'node:path'
import { finish, importFile, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = () => page.waitForTimeout(150)
const fp = (fx, key, type = 'dim') => `fx:${type}:${fx}.${key}`
const reset = () => ev(() => {
  window.__playback.pause()
  window.__editor.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, fxEdit: null, maskSel: null, graphOpen: false, graphFocus: null, range: null, stageView: { scale: null, ox: 0, oy: 0 } })
  window.__editor.getState().setProject({ width: 640, height: 360, fps: 30, quality: 1, fpsAuto: false, background: '#000000', motionBlur: false })
  window.__playback.seek(0)
})
const rect = (values = {}) => ev((values) => {
  const S = window.__editor
  const c = window.__project.newShapeClip(S.getState().project, 0, { name: 'Форма виньетки', duration: 1 }, { radius: 0, size: [520, 320, 0], fill: [1, 1, 1, 1], ...values })
  S.getState().setSelection([])
  S.getState().addClip(c)
  S.getState().setSelection([c.id])
  return c.id
}, values)
const clipOf = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const addFx = (id, type) => ev(({ id, type }) => window.__effects.addEffect(id, type), { id, type })
const props = (id, fx, values, type = 'dim') => ev(({ id, fx, values, type }) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id)
  const next = { ...c.props }
  for (const key in values) next[`fx:${type}:${fx}.${key}`] = { v: values[key], keys: [] }
  S.getState().updateClip(id, { props: next })
}, { id, fx, values, type })
const edit = (id, fx) => ev(({ id, fx }) => { window.__editor.getState().setSelection([id]); window.__effects.setFxEdit(id, fx) }, { id, fx })
const link = (id, fx, from) => ev(({ id, fx, from }) => window.__effects.setVignetteLink(id, fx, from), { id, fx, from })
const hash = (n = 0) => ev(async (n) => {
  const { data } = await window.__frame.framePixels(n)
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).join(',')
}, n)
const settle = () => ev(() => window.__history.checkpoint())
const stageAt = (x, y) => ev(({ x, y }) => {
  const r = document.querySelector('[data-stage-input]').getBoundingClientRect()
  return [r.x + x * r.width / 640, r.y + y * r.width / 640]
}, { x, y })
const centerOf = async (sel) => { const b = await page.locator(sel).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2] }
const dragTo = async (sel, target, mods = []) => {
  const from = await centerOf(sel)
  for (const m of mods) await page.keyboard.down(m)
  await page.mouse.move(...from)
  await page.mouse.down()
  for (let i = 1; i <= 8; i++) await page.mouse.move(from[0] + (target[0] - from[0]) * i / 8, from[1] + (target[1] - from[1]) * i / 8)
  await page.mouse.up()
  for (const m of mods) await page.keyboard.up(m)
  await wait()
}
const turn = async (deg, mods = []) => {
  const c = await stageAt(320, 180), h = await centerOf('[data-fx-handle="rotate"]')
  const a = deg * Math.PI / 180, dx = h[0] - c[0], dy = h[1] - c[1]
  await dragTo('[data-fx-handle="rotate"]', [c[0] + dx * Math.cos(a) - dy * Math.sin(a), c[1] + dx * Math.sin(a) + dy * Math.cos(a)], mods)
  // Один CSS-пиксель ошибки указателя на радиусе ручки, переведённый в градусы
  return Math.atan2(1, Math.hypot(dx, dy)) * 180 / Math.PI
}

section('Прямоугольник и овал: пиксели по формуле в единицах слоя')
for (const [shape, angle, quality] of [[1, 0, 1], [1, 23, 1], [1, 90, 1], [0, 0.001, 1], [0, 23, 1], [1, 23, 6]]) {
  await reset()
  const id = await rect(), fx = await addFx(id, 'dim')
  await props(id, fx, { vignette: 1, amount: 1, vShape: shape, vSize: 0.62, vWidth: 1.1, vHeight: 0.65, vRotation: angle, vSoft: 0.35, vRound: 0.4 })
  await ev((quality) => window.__editor.getState().setProject({ quality }), quality)
  const d = await ev(async ({ shape, angle }) => {
    const { data, W, H } = await window.__frame.framePixels(0), k = W / 640
    const a = angle * Math.PI / 180, cs = Math.cos(a), sn = Math.sin(a)
    let max = 0, count = 0
    for (let y = 35 * k; y < 325 * k; y += 9 * k) for (let x = 75 * k; x < 565 * k; x += 11 * k) {
      const dx = (x + 0.5) / k - 320, dy = (y + 0.5) / k - 180
      const qx = Math.abs(dx * cs + dy * sn) / (260 * 1.1), qy = Math.abs(-dx * sn + dy * cs) / (160 * 0.65)
      const r = shape ? Math.max(qx, qy) : (qx ** 8 + qy ** 8) ** (1 / 8)
      const t = Math.min(1, Math.max(0, (r - 0.62 * 0.65) / (0.62 * 0.35)))
      const want = Math.round(255 * (1 - t * t * (3 - 2 * t)))
      max = Math.max(max, Math.abs(data[((H - 1 - y) * W + x) * 4] - want))
      count++
    }
    return { max, count, W, H }
  }, { shape, angle })
  ok(d.max <= 1 && d.count > 1000 && (quality !== 6 || d.W === 3840 && d.H === 2160), `${shape ? 'прямоугольник' : 'округлая'}, ${angle}°, ${d.W}×${d.H}: ${d.count} пикселей, ошибка ${d.max}`)
}

section('Границы DOM: 3D, обрезка, корректирующий и папка')
for (const mode of ['3D', 'обрезка', 'корректирующий', 'папка']) {
  await reset()
  let id = await rect(mode === '3D' ? { rotation: [16, 24, 9] } : mode === 'обрезка' ? { cropLeft: 0.1, cropTop: 0.08, rotation: [0, 0, 12] } : {})
  if (mode === 'корректирующий') id = await ev(() => {
    const S = window.__editor, c = window.__project.newAdjustClip(S.getState().project, 0, { duration: 1 })
    S.getState().setSelection([]); S.getState().addClip(c); return c.id
  })
  if (mode === 'папка') id = await ev(() => window.__groups.groupSelection())
  const fx = await addFx(id, 'dim')
  await props(id, fx, { amount: 1, vignette: 1, vShape: 1, vSize: 0.5, vWidth: 1.05, vHeight: 0.65, vRotation: 19, vSoft: 0.35 })
  await edit(id, fx)
  await wait()
  const max = await ev(async () => {
    const svg = document.querySelector('[data-fx-overlay]'), k = document.querySelector('[data-stage-input]').getBoundingClientRect().width / 640
    const c = svg.querySelector('[data-fx-handle="center"]').transform.baseVal.consolidate().matrix
    const { data, W, H } = await window.__frame.framePixels(0)
    let max = 0
    for (const name of ['inner', 'outer']) {
      const points = svg.querySelector(`[data-vignette-contour="${name}"]`).points
      for (let i = 0; i < points.length; i += 6) {
        const p = points.getItem(i), x = p.x / k, y = p.y / k, dx = x - c.e / k, dy = y - c.f / k
        const t = (name === 'inner' ? -2 : 2) / Math.hypot(dx, dy)
        const sx = Math.floor(x + dx * t), sy = Math.floor(y + dy * t)
        max = Math.max(max, Math.abs(data[((H - 1 - sy) * W + sx) * 4] - (name === 'inner' ? 255 : 0)))
      }
    }
    return max
  })
  ok(max <= 1, `${mode}: 32 точки в 2 px от линий повернутого прямоугольника, ошибка ${max}`)
}

section('Контур, пропорции и ручка поворота настоящей мышью')
await reset()
const id = await rect(), fx = await addFx(id, 'dim')
await props(id, fx, { amount: 1, vignette: 1, vSize: 0.6, vHeight: 0.7 })
await edit(id, fx)
await page.locator(`aside [data-prop="${fp(fx, 'vShape')}"] select`).selectOption('1')
await wait()
ok((await clipOf(id)).props[fp(fx, 'vShape')].v === 1 && await page.locator('[data-fx-handle="round"]').count() === 0, 'список включает прямоугольник, ромб округлости скрыт')
await page.locator(`aside [data-prop="${fp(fx, 'vWidth')}"] [data-numfield]`).click()
await page.locator(`aside [data-prop="${fp(fx, 'vWidth')}"] input`).fill('120')
await page.locator(`aside [data-prop="${fp(fx, 'vWidth')}"] input`).press('Enter')
let c = await clipOf(id)
ok(c.props[fp(fx, 'vWidth')].v === 1.2 && c.props[fp(fx, 'vHeight')].v === 0.7 && c.props[fp(fx, 'vSize')].v === 0.6, 'ввод ширины 120% меняет только пропорцию по X')
await dragTo('[data-fx-handle="size:0"]', await stageAt(320 + 260 * 0.6 * 0.9, 180), ['Alt'])
c = await clipOf(id)
ok(Math.abs(c.props[fp(fx, 'vWidth')].v - 0.9) < 0.004 && c.props[fp(fx, 'vHeight')].v === 0.7 && c.props[fp(fx, 'vSize')].v === 0.6, '⌥ + боковая ручка: ширина 90%, размер и высота прежние')
await dragTo('[data-fx-handle="size:1"]', await stageAt(320, 180 + 160 * 0.6 * 0.9), ['Alt'])
ok(Math.abs((await clipOf(id)).props[fp(fx, 'vHeight')].v - 0.9) < 0.004, '⌥ + нижняя ручка: высота 90%')
await settle()
const beforeTurn = (await clipOf(id)).props
const tol = await turn(30)
c = await clipOf(id)
ok(Math.abs(c.props[fp(fx, 'vRotation')].v - 30) <= tol && c.props[fp(fx, 'vWidth')].v === beforeTurn[fp(fx, 'vWidth')].v && c.props[fp(fx, 'vHeight')].v === beforeTurn[fp(fx, 'vHeight')].v, 'ручка вращает на 30° без изменения пропорций')
await ev(() => window.__history.undo())
ok(JSON.stringify((await clipOf(id)).props) === JSON.stringify(beforeTurn), 'весь поворот отменяется одним шагом')
await wait()
await turn(46, ['Shift'])
ok((await clipOf(id)).props[fp(fx, 'vRotation')].v === 45, '⇧ вращает шагами по 15°')
await page.locator(`aside [data-prop="${fp(fx, 'vRotation')}"] button[title^="Включить анимацию"]`).click()
await ev(() => window.__playback.seek(0.5))
await wait()
await turn(15, ['Shift'])
const rk = (await clipOf(id)).props[fp(fx, 'vRotation')].keys
ok(rk.length === 2 && rk[0].f === 0 && rk[0].v === 45 && rk[1].f === 15 && rk[1].v === 60, 'с секундомером поворот ставит ключ 60° на кадре 15')
await page.locator(`aside [data-prop="${fp(fx, 'vShape')}"] select`).selectOption('0')
ok(await page.locator('[data-fx-handle="round"]').count() === 1 && (await clipOf(id)).props[fp(fx, 'vHeight')].v === beforeTurn[fp(fx, 'vHeight')].v, 'округлая форма возвращает округлость, пропорции сохраняются')

section('Связь переносит контур, пропорции, поворот и их ключи')
await reset()
const lid = await rect(), source = await addFx(lid, 'gaussBlur'), dest = await addFx(lid, 'dim')
const shape = { vShape: 1, vWidth: 1.1, vHeight: 0.65, vRotation: 22, vSize: 0.6, vSoft: 0.35, vRound: 1, vX: 0.5, vY: 0.5 }
await props(lid, source, { ...shape, amount: 0, vignette: 1 }, 'gaussBlur')
await props(lid, dest, { amount: 1, vignette: 1, vShape: 0, vWidth: 0.8, vHeight: 1.1, vRotation: -17 })
const own = (await clipOf(lid)).props
await link(lid, dest, source)
const linked = await hash()
await link(lid, dest, null)
ok(JSON.stringify((await clipOf(lid)).props) === JSON.stringify(own), 'снятие связи возвращает прежний контур и собственные пропорции с поворотом')
await props(lid, dest, shape)
ok(await hash() === linked, 'связанная прямоугольная форма равна тем же своим числам до байта')
await link(lid, dest, source)
await ev(({ lid, source }) => {
  for (const [key, start, end] of [['vRotation', 22, 52], ['vWidth', 1.1, 0.8]]) {
    const path = `fx:gaussBlur:${source}.${key}`
    window.__playback.seek(0)
    window.__keys.writeProp(lid, path, start)
    window.__keys.toggleAnim(lid, path)
    window.__playback.seek(0.5)
    window.__keys.writeProp(lid, path, end)
  }
}, { lid, source })
const animated = await hash(8)
await settle()
await ev(({ lid, source }) => window.__effects.removeEffect(lid, source), { lid, source })
c = await clipOf(lid)
ok(await hash(8) === animated && !c.effects[0].vignetteFrom && c.props[fp(dest, 'vRotation')].keys.length === 2 && c.props[fp(dest, 'vWidth')].keys.length === 2 && c.props[fp(dest, 'vShape')].v === 1, 'удаление источника запекает новый контур и анимацию, кадр до байта')
await ev(() => window.__history.undo())
ok(await hash(8) === animated && (await clipOf(lid)).effects.find((e) => e.id === dest).vignetteFrom === source, 'одна отмена возвращает источник и все новые параметры связи')
const copy = await ev((id) => window.__edit.duplicateClip(id, false), lid)
ok((await clipOf(copy)).effects.find((e) => e.id === dest).vignetteFrom === source && (await clipOf(copy)).props[fp(source, 'vRotation', 'gaussBlur')].keys.length === 2, 'копия сохраняет связь и ключи поворота')
await ev((copy) => window.__editor.setState((s) => ({ clips: s.clips.filter((c) => c.id !== copy) })), copy)
const at20 = await hash(20), right = await ev((id) => window.__cuts.splitClip(id, 0.5), lid)
const afterCut = await hash(20)
const joined = await ev(({ a, b }) => window.__cuts.joinPair(a, b), { a: lid, b: right })
ok(afterCut === at20 && joined && await hash(20) === at20, 'разрез и склейка анимированного поворота сохраняют кадр до байта')

section('Папка проекта, старый документ, перезагрузка и экспорт')
const beforeSave = await hash(8)
const saved = await ev(async () => {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('v2-06a-shape', { create: true })
  await window.__folder.saveTo(dir)
  await window.__folder.openFrom(dir)
  return window.__editor.getState().clips.some((c) => c.effects.some((e) => e.vignetteFrom))
})
ok(saved && await hash(8) === beforeSave, 'настоящий OPFS сохраняет новые параметры, ключи и связь до байта')
await ev(() => window.__persist.flush())
await page.reload()
await page.waitForFunction(() => !!window.__effects && window.__editor.getState().clips.length > 0)
ok(await hash(8) === beforeSave, 'перезагрузка сохраняет кадр до байта')
const oldDoc = await ev(async () => {
  const { reviveClip } = await import('/src/lib/persist/doc.ts')
  const s = window.__editor.getState(), c = structuredClone(s.clips[0])
  for (const key of Object.keys(c.props)) if (/\.v(Shape|Width|Height|Rotation)$/.test(key)) delete c.props[key]
  const revived = reviveClip(c, s.project)
  return revived.effects.every((e) => revived.props[`fx:${e.type}:${e.id}.vShape`].v === 0 && revived.props[`fx:${e.type}:${e.id}.vWidth`].v === 1 && revived.props[`fx:${e.type}:${e.id}.vHeight`].v === 1 && revived.props[`fx:${e.type}:${e.id}.vRotation`].v === 0)
})
ok(oldDoc, 'старый документ получает округлую форму, ширину/высоту 100% и поворот 0°')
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
ok(ex.count === 3 && ex.max === 0, 'три кадра экспорта с новым контуром и анимацией совпадают с превью до байта')

section('Фотография и карточка формы')
await reset()
await importFile(page, path.resolve('e2e/fixtures/photo.jpg'), 1)
const photo = await ev(() => window.__editor.getState().clips[0].id)
await ev((id) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), a = S.getState().assets[c.assetId]
  const size = window.__project.baseSize(a, S.getState().project)
  S.getState().updateClip(id, { duration: 1, props: { ...c.props, position: { v: [320, 180, 0], keys: [] }, scale: { v: [640 / size.w, 640 / size.w, 1], keys: [] } } })
  S.getState().setSelection([id])
}, photo)
const blur = await addFx(photo, 'gaussBlur'), dim = await addFx(photo, 'dim')
await props(photo, blur, { amount: 35, vignette: 1, vShape: 1, vSize: 0.76, vWidth: 0.85, vHeight: 0.7, vRotation: -14, vSoft: 0.35 }, 'gaussBlur')
await props(photo, dim, { amount: 0.8, vignette: 1 })
await link(photo, dim, blur)
await edit(photo, blur)
await page.locator('aside button').filter({ hasText: /^Трансформ$/ }).click()
await shot('v2-06a-rectangle-photo')
await page.locator('[data-fx-overlay]').screenshot({ path: path.join(OUT, 'v2-06a-rectangle-detail.png') })
await props(photo, blur, { vShape: 0, vRound: 1 }, 'gaussBlur')
await shot('v2-06a-ellipse-rotated')
await page.setViewportSize({ width: 1280, height: 850 })
await props(photo, blur, { vShape: 1 }, 'gaussBlur')
await shot('v2-06a-rectangle-1280')
ok(errors.length === 0, `нет ошибок в консоли${errors.length ? ': ' + errors.join(' | ') : ''}`)
await app.close()
finish()
