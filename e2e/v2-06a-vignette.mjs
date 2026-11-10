// Этап 06a: границы по пикселям, ручки настоящей мышью, связь формы и ключей, монтаж, сохранение и экспорт.
import path from 'node:path'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { exportFrame, exportTo, finish, hookPng, importFile, ok, open, OUT, psnrOf, section } from './lib.mjs'

const photoFile = path.resolve('e2e/fixtures/photo.jpg')
if (!fs.existsSync(photoFile)) execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', '-Z', '1920', '/System/Library/Wallpapers/.default/DefaultAerial.jpg', '--out', photoFile])

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = () => page.waitForTimeout(150)
const shapeKeys = ['vSize', 'vSoft', 'vRound', 'vX', 'vY']
let baselineErrors = []
const fp = (type, id, key) => `fx:${type}:${id}.${key}`
const reset = () => ev(() => {
  window.__playback.pause()
  window.__editor.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, fxEdit: null, maskSel: null, graphOpen: false, graphFocus: null, range: null, stageView: { scale: null, ox: 0, oy: 0 } })
  window.__editor.getState().setProject({ width: 640, height: 360, fps: 30, quality: 1, background: '#000000', motionBlur: false })
  window.__playback.seek(0)
})
const rect = (o = {}) => ev((o) => {
  const S = window.__editor, P = S.getState().project
  const c = window.__project.newShapeClip(P, 0, { name: 'Белый слой', duration: 1 }, { radius: 0, size: [480, 280, 0], fill: [1, 1, 1, 1], ...o })
  S.getState().setSelection([])
  S.getState().addClip(c)
  S.getState().setSelection([c.id])
  return c.id
}, o)
const clipOf = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const addFx = (id, type) => ev(({ id, type }) => window.__effects.addEffect(id, type), { id, type })
const props = (id, type, fx, values) => ev(({ id, type, fx, values }) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id)
  const next = { ...c.props }
  for (const key in values) next[`fx:${type}:${fx}.${key}`] = { v: values[key], keys: [] }
  S.getState().updateClip(id, { props: next })
}, { id, type, fx, values })
const edit = (id, fx) => ev(({ id, fx }) => { window.__editor.getState().setSelection([id]); window.__effects.setFxEdit(id, fx) }, { id, fx })
const link = (id, fx, from) => ev(({ id, fx, from }) => window.__effects.setVignetteLink(id, fx, from), { id, fx, from })
const hash = (n = 0) => ev(async (n) => {
  const { data } = await window.__frame.framePixels(n)
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).join(',')
}, n)
const settle = () => ev(() => window.__history.checkpoint())
const seek = (n) => ev((n) => window.__playback.seek(n / 30), n)
const centerOf = async (sel) => { const b = await page.locator(sel).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2] }
const stageAt = (x, y) => ev(({ x, y }) => {
  const r = document.querySelector('[data-stage-input]').getBoundingClientRect()
  return [r.x + x * r.width / 640, r.y + y * r.width / 640]
}, { x, y })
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
const value = async (id, fx, key) => (await clipOf(id)).props[fp('dim', fx, key)].v

section('Линии из DOM совпадают с границами эффекта')
for (const [name, rotation, crop, values] of [
  ['плоский', [0, 0, 0], false, [0.62, 0.38, 1, 0.5, 0.5]],
  ['3D', [18, 28, 12], false, [0.58, 0.35, 0.4, 0.47, 0.53]],
  ['обрезанный', [0, 0, 17], true, [0.65, 0.42, 0.7, 0.44, 0.55]],
  ['корректирующий', [0, 0, 0], false, [0.6, 0.45, 0.2, 0.55, 0.48]],
  ['папка', [0, 0, 0], false, [0.64, 0.4, 0.6, 0.48, 0.52]],
]) {
  await reset()
  let id = await rect({ size: name === 'корректирующий' ? [640, 360, 0] : [480, 280, 0], rotation, ...(crop ? { cropLeft: 0.15, cropRight: 0.08, cropTop: 0.1 } : {}) })
  if (name === 'корректирующий') id = await ev(() => {
    const S = window.__editor, c = window.__project.newAdjustClip(S.getState().project, 0, { duration: 1 })
    S.getState().setSelection([]); S.getState().addClip(c); return c.id
  })
  if (name === 'папка') id = await ev(() => window.__groups.groupSelection())
  const fx = await addFx(id, 'dim')
  await props(id, 'dim', fx, { amount: 1, vignette: 1, ...Object.fromEntries(shapeKeys.map((k, i) => [k, values[i]])) })
  await edit(id, fx)
  await wait()
  const d = await ev(async () => {
    const svg = document.querySelector('[data-fx-overlay]'), box = svg.getBoundingClientRect()
    const k = document.querySelector('[data-stage-input]').getBoundingClientRect().width / 640
    const c = svg.querySelector('[data-fx-handle="center"]').transform.baseVal.consolidate().matrix
    const center = [c.e / k, c.f / k]
    const { data, W, H } = await window.__frame.framePixels(0)
    const got = []
    for (const name of ['inner', 'outer']) {
      const points = svg.querySelector(`[data-vignette-contour="${name}"]`).points
      for (let i = 0; i < points.length; i += 6) {
        const p = points.getItem(i), x = p.x / k, y = p.y / k
        const len = Math.hypot(x - center[0], y - center[1]), sign = name === 'inner' ? -1 : 1
        const sx = Math.floor(x + sign * 2 * (x - center[0]) / len), sy = Math.floor(y + sign * 2 * (y - center[1]) / len)
        const v = data[((H - 1 - sy) * W + sx) * 4]
        got.push(Math.abs(v - (name === 'inner' ? 255 : 0)))
      }
    }
    return { max: Math.max(...got), points: got.length, width: box.width }
  })
  // ±1 уровень — округление 8 бит и пересэмплирование 3D-слоя; точки отстоят от границы на 2 пикселя кадра
  ok(d.max <= 1 && d.points === 32, `${name}: 32 точки в 2 px от линий, ошибка ${d.max}`)
  if (name === '3D') await shot('v2-06a-3d')
}

section('Ручки мышью: формулы, ключи и одна отмена')
await reset()
const id = await rect()
const fx = await addFx(id, 'dim')
await props(id, 'dim', fx, { amount: 1, vSize: 0.7, vSoft: 0.4, vRound: 0.5 })
await page.locator(`aside [data-prop="${fp('dim', fx, 'vignette')}"] [role="switch"]`).click()
await wait()
ok(await page.locator('[data-fx-overlay]').count() === 1 && await page.locator('[data-selection-handle],[data-anchor]').count() === 0, 'тумблер сразу показывает форму, прячет уголки и опорную точку слоя')
const before = await clipOf(id)
await settle()
await dragTo('[data-fx-handle="center"]', await stageAt(344, 194))
let c = await clipOf(id)
ok(Math.abs(await value(id, fx, 'vX') - 0.55) < 0.002 && Math.abs(await value(id, fx, 'vY') - 0.55) < 0.002 && await value(id, fx, 'vSize') === 0.7, 'центр: +24/480, +14/280, размер прежний')
await settle()
await ev(() => window.__history.undo())
ok(JSON.stringify((await clipOf(id)).props) === JSON.stringify(before.props), 'весь жест центра отменяется одним шагом')
await wait()
await dragTo('[data-fx-handle="size:0"]', await stageAt(320 + 240 * 0.8, 180), ['Shift'])
ok(Math.abs(await value(id, fx, 'vSize') - 0.8) < 0.003 && await value(id, fx, 'vSoft') === 0.4 && await value(id, fx, 'vRound') === 0.5, 'размер: степенная норма = 0,8, другие числа прежние')
await dragTo('[data-fx-handle="soft:0"]', await stageAt(320 + 240 * 0.4, 180))
ok(Math.abs(await value(id, fx, 'vSoft') - 0.5) < 0.004 && Math.abs(await value(id, fx, 'vSize') - 0.8) < 0.003, 'мягкость: 1 − 0,4/0,8 = 0,5')
const a = 0.8 * 2 ** (-1 / 4)
await dragTo('[data-fx-handle="round"]', await stageAt(320 + 240 * a, 180 + 140 * a))
ok(Math.abs(await value(id, fx, 'vRound') - 0.8) < 0.02, 'ромб: n = 4, округлость = 0,8 (допуск от округления мыши до CSS-пикселя)')
await props(id, 'dim', fx, { vX: 0.52, vY: 0.52 })
await wait()
await dragTo('[data-fx-handle="center"]', await stageAt(321, 181), ['Shift'])
ok(await value(id, fx, 'vX') === 0.5 && await value(id, fx, 'vY') === 0.5, '⇧ прилипает к 50% в обеих осях')
await page.locator(`aside [data-prop="${fp('dim', fx, 'vSize')}"] button[title^="Включить анимацию"]`).click()
await seek(15)
await wait()
await dragTo('[data-fx-handle="size:0"]', await stageAt(320 + 240 * 0.9, 180), ['Shift'])
c = await clipOf(id)
ok(c.props[fp('dim', fx, 'vSize')].keys.map((k) => k.f).join() === '0,15' && Math.abs(c.props[fp('dim', fx, 'vSize')].keys[1].v - 0.9) < 0.003, 'с секундомером ручка ставит ключ 0,9 на кадре 15')
await page.locator(`[data-fx-canvas="${fx}"]`).click()
const hidden = await page.locator('[data-fx-overlay]').count() === 0
await page.locator(`[data-fx-canvas="${fx}"]`).click()
const shown = await page.locator('[data-fx-overlay]').count() === 1
await page.locator(`aside [data-prop="${fp('dim', fx, 'vignette')}"] [role="switch"]`).click()
const disabled = await page.locator('[data-fx-overlay]').count() === 0 && await page.locator('[data-selection-handle]').count() === 4
await page.locator(`aside [data-prop="${fp('dim', fx, 'vignette')}"] [role="switch"]`).click()
ok(hidden && shown && disabled, 'кнопка прячет и показывает; выключение виньетки возвращает уголки слоя')
await ev(() => window.__playback.play())
await wait()
const playHidden = await page.locator('[data-fx-overlay]').count() === 0
await ev(() => window.__playback.pause())
await seek(0)
await page.locator('[data-view-btn="free"]').click()
await wait()
const freeHidden = await page.locator('[data-fx-overlay]').count() === 0 && await page.locator('[data-anchor]').count() === 1
await page.locator('[data-view-btn="frame"]').click()
await ev(() => window.__editor.getState().setSelection([]))
ok(playHidden && freeHidden && await page.locator('[data-fx-overlay]').count() === 0, 'при воспроизведении, в свободном виде и без выделения правка скрыта')
await edit(id, fx)
await page.keyboard.press('Escape')
ok(await page.locator('[data-fx-overlay]').count() === 0, 'Esc заканчивает правку')

section('Связь, скрытые свои ключи, запекание, перенос зависимых')
await reset()
const linkedId = await rect()
const blur = await addFx(linkedId, 'gaussBlur'), dim = await addFx(linkedId, 'dim')
await props(linkedId, 'gaussBlur', blur, { amount: 0, vignette: 1, vSize: 0.7, vSoft: 0.5, vRound: 0.3, vX: 0.45, vY: 0.53 })
await props(linkedId, 'dim', dim, { amount: 1, vignette: 1, vSize: 0.8, vSoft: 0.25, vRound: 1, vX: 0.5, vY: 0.5 })
await ev(({ linkedId, dim }) => { window.__keys.toggleAnim(linkedId, `fx:dim:${dim}.vSize`) }, { linkedId, dim })
const own = (await clipOf(linkedId)).props
await page.locator(`[data-vignette-link="${dim}"]`).selectOption(blur)
await wait()
const linked = await hash()
ok(await page.locator(`[data-prop="${fp('dim', dim, 'vSize')}"]`).count() === 0 && await page.locator(`[data-vignette-link="${dim}"]`).inputValue() === blur, 'связанная форма скрывает свои числа и строки таймлайна даже с ключами')
await ev(({ linkedId, dim }) => { window.__keys.writeProp(linkedId, `fx:dim:${dim}.vSize`, 0.2); window.__keys.toggleAnim(linkedId, `fx:dim:${dim}.vSize`) }, { linkedId, dim })
ok(JSON.stringify((await clipOf(linkedId)).props) === JSON.stringify(own), 'скрытые значения и ключи не правятся при включённой связи')
await link(linkedId, dim, null)
ok(JSON.stringify((await clipOf(linkedId)).props) === JSON.stringify(own), 'снять связь: все собственные значения и ключи прежние')
await props(linkedId, 'dim', dim, { vSize: 0.7, vSoft: 0.5, vRound: 0.3, vX: 0.45, vY: 0.53 })
ok(await hash() === linked, 'связанная форма и те же числа вручную дают кадр до байта')
await link(linkedId, dim, blur)
await ev(({ linkedId, blur }) => {
  window.__keys.toggleAnim(linkedId, `fx:gaussBlur:${blur}.vSize`)
  window.__playback.seek(0.5)
  window.__keys.writeProp(linkedId, `fx:gaussBlur:${blur}.vSize`, 0.9)
}, { linkedId, blur })
await edit(linkedId, dim)
await wait()
await dragTo('[data-fx-handle="size:0"]', await stageAt(320 - 24 + 240 * 0.8, 180 + 8.4), ['Shift'])
c = await clipOf(linkedId)
ok(Math.abs(c.props[fp('gaussBlur', blur, 'vSize')].keys[1].v - 0.8) < 0.004 && c.props[fp('dim', dim, 'vSize')].v === 0.7, 'ручка связанного эффекта правит ключ источника, свои числа не тронуты')
await seek(8)
const animated = await hash(8)
const keyedProps = (await clipOf(linkedId)).props
const at8 = await ev(({ linkedId, blur }) => window.__anim.valueAt(window.__editor.getState().clips.find((c) => c.id === linkedId), `fx:gaussBlur:${blur}.vSize`, 8 / 30 + 1e-6, 30), { linkedId, blur })
await link(linkedId, dim, null)
await props(linkedId, 'dim', dim, { vSize: at8 })
const animationMatches = await hash(8) === animated
await ev(({ linkedId, keyedProps }) => window.__editor.getState().updateClip(linkedId, { props: keyedProps }), { linkedId, keyedProps })
await link(linkedId, dim, blur)
await ev(({ linkedId, blur }) => window.__effects.setEffectEnabled(linkedId, blur, false), { linkedId, blur })
ok(animationMatches && await hash(8) === animated, 'анимация источника равна своему числу на кадре 8; выключенный глаз не выключает связь')
await settle()
const beforeDelete = await clipOf(linkedId)
await ev(({ linkedId, blur }) => window.__effects.removeEffect(linkedId, blur), { linkedId, blur })
c = await clipOf(linkedId)
ok(await hash(8) === animated && !c.effects[0].vignetteFrom && c.props[fp('dim', dim, 'vSize')].keys.length === 2 && c.props[fp('dim', dim, 'vSize')].keys[0].id !== beforeDelete.props[fp('gaussBlur', blur, 'vSize')].keys[0].id, 'удаление источника: кадр до байта, форма и ключи запеклись с новыми id')
await ev(() => window.__history.undo())
ok(JSON.stringify((await clipOf(linkedId)).effects) === JSON.stringify(beforeDelete.effects) && await hash(8) === animated, 'одна отмена возвращает источник и связь')
const third = await addFx(linkedId, 'gaussBlur')
await props(linkedId, 'gaussBlur', third, { amount: 0, vignette: 1 })
await link(linkedId, blur, third)
c = await clipOf(linkedId)
ok(c.effects.find((e) => e.id === blur).vignetteFrom === third && c.effects.find((e) => e.id === dim).vignetteFrom === third, 'при привязке источника его зависимые переходят к третьему без цепочек')
await link(linkedId, third, dim)
ok(!(await clipOf(linkedId)).effects.find((e) => e.id === third).vignetteFrom, 'связанный эффект не может стать источником: цикл отклонён')
await ev(({ linkedId, blur }) => window.__effects.resetEffect(linkedId, blur), { linkedId, blur })
ok(!(await clipOf(linkedId)).effects.find((e) => e.id === blur).vignetteFrom, 'сброс эффекта снимает его связь')

section('Копия, разрез, склейка, папка, перезагрузка и экспорт')
await link(linkedId, dim, blur)
await props(linkedId, 'gaussBlur', blur, { amount: 0, vignette: 1 })
const original = await hash(20)
const copy = await ev((id) => window.__edit.duplicateClip(id, false), linkedId)
const cc = await clipOf(copy)
ok(cc.effects.find((e) => e.id === dim).vignetteFrom === blur && cc.effects.some((e) => e.id === blur), 'копия слоя сохраняет внутреннюю связь')
await ev((copy) => window.__editor.setState((s) => ({ clips: s.clips.filter((c) => c.id !== copy) })), copy)
const right = await ev((id) => window.__cuts.splitClip(id, 0.5), linkedId)
ok(await hash(20) === original && (await clipOf(right)).effects.find((e) => e.id === dim).vignetteFrom === blur, 'разрез сохраняет связь, анимацию и кадр до байта')
await link(right, dim, null)
ok(await ev(({ a, b }) => window.__cuts.canJoin(window.__editor.getState().clips.find((c) => c.id === a), window.__editor.getState().clips.find((c) => c.id === b)), { a: linkedId, b: right }) === false, 'части с разными связями нельзя склеить')
await link(right, dim, blur)
ok(await ev(({ a, b }) => window.__cuts.joinPair(a, b), { a: linkedId, b: right }) === true && await hash(20) === original, 'одинаковые связи склеиваются, кадр до байта')
const beforeFolder = await hash(8)
const saved = await ev(async () => {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('v2-06a-project', { create: true })
  await window.__folder.saveTo(dir)
  const { doc } = await window.__folder.readProject(dir)
  await window.__folder.openFrom(dir)
  return doc.clips[0].effects.some((e) => e.vignetteFrom)
})
ok(saved && await hash(8) === beforeFolder && await ev(() => window.__editor.getState().fxEdit) === null, 'настоящий OPFS: связь в документе, кадр до байта, правка сброшена')
await ev(() => window.__persist.flush())
await page.reload()
await page.waitForFunction(() => !!window.__effects && window.__editor.getState().clips.length > 0)
ok(await hash(8) === beforeFolder, 'после перезагрузки кадр со связью до байта')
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
ok(ex.count === 3 && ex.max === 0, 'экспорт до кодирования: три кадра со связью равны превью до байта')

section('Фото: размытие и затемнение с общей формой')
await reset()
await importFile(page, photoFile, 1)
const photo = await ev(() => window.__editor.getState().clips[0].id)
await ev((id) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id), a = S.getState().assets[c.assetId]
  const size = window.__project.baseSize(a, S.getState().project)
  S.getState().updateClip(id, { duration: 1, props: { ...c.props, position: { v: [320, 180, 0], keys: [] }, scale: { v: [640 / size.w, 640 / size.w, 1], keys: [] } } })
  S.getState().setSelection([id])
}, photo)
const pb = await addFx(photo, 'gaussBlur'), pd = await addFx(photo, 'dim')
await props(photo, 'gaussBlur', pb, { amount: 45, vignette: 1, vSize: 0.82, vSoft: 0.5, vRound: 0.65, vX: 0.48, vY: 0.5 })
await props(photo, 'dim', pd, { amount: 0.8, vignette: 1 })
await link(photo, pd, pb)
await edit(photo, pd)
await page.locator('aside button').filter({ hasText: /^Трансформ$/ }).click()
await shot('v2-06a-photo-link')
await page.locator('[data-fx-overlay]').screenshot({ path: path.join(OUT, 'v2-06a-overlay-detail.png') })
await page.setViewportSize({ width: 1280, height: 850 })
await shot('v2-06a-photo-1280')
await page.setViewportSize({ width: 1512, height: 1100 })
await ev((id) => window.__keys.writeProp(id, 'rotation', [15, 25, 8]), photo)
await shot('v2-06a-photo-3d')
await ev((id) => window.__keys.writeProp(id, 'rotation', [0, 0, 0]), photo)
await page.locator(`[data-vignette-link="${pd}"]`).selectOption('')
await shot('v2-06a-form-select')
await link(photo, pd, pb)
const file = await exportTo(page, 'v2-06a-vignette')
exportFrame(file, 0, path.join(OUT, 'v2-06a-export.png'))
await hookPng(page, 0, path.join(OUT, 'v2-06a-preview.png'))
const psnr = psnrOf(path.join(OUT, 'v2-06a-preview.png'), path.join(OUT, 'v2-06a-export.png'))
ok(psnr > 40, `фото в настоящем H.264: PSNR ${psnr.toFixed(2)} дБ`)

if (process.env.VIGNETTE_BEFORE_URL) {
  section('Старые сцены против предыдущего коммита')
  const old = await open({ url: process.env.VIGNETTE_BEFORE_URL })
  for (const mode of ['plain', 'effects', 'adjust', 'group']) {
    const scene = async (p) => p.evaluate(async (mode) => {
      const S = window.__editor, P = { ...S.getState().project, width: 640, height: 360, fps: 30, quality: 1, background: '#000000', motionBlur: false }
      S.setState({ clips: [], subjects: [], selection: [], project: P })
      window.__playback.pause(); window.__playback.seek(0)
      const c = window.__project.newShapeClip(P, 0, { duration: 1 }, { size: [400, 260, 0], fill: [0.8, 0.4, 0.2, 1], radius: 25, rotation: [12, 20, 8], cropLeft: 0.13 })
      S.getState().addClip(c)
      let id = c.id
      if (mode === 'adjust') { S.getState().setSelection([]); const a = window.__project.newAdjustClip(P, 0, { duration: 1 }); S.getState().addClip(a); id = a.id }
      if (mode === 'group') { window.__groups.groupSelection(); id = S.getState().selection[0] }
      if (mode !== 'plain') {
        const b = window.__effects.addEffect(id, 'gaussBlur'), d = window.__effects.addEffect(id, 'dim')
        for (const [type, fx, vals] of [['gaussBlur', b, { amount: 12, vignette: 1, vSize: 0.8, vRound: 0.4 }], ['dim', d, { amount: 0.7, vignette: 1, vX: 0.4, vSoft: 0.6 }]]) {
          for (const key in vals) window.__keys.writeProp(id, `fx:${type}:${fx}.${key}`, vals[key])
        }
      }
      S.setState({ fxEdit: null })
      const { data } = await window.__frame.framePixels(0)
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).join(',')
    }, mode)
    const a = await scene(page), b = await scene(old.page)
    ok(a === b, `${mode}: старый кадр совпадает до байта`)
  }
  baselineErrors = old.errors
  await old.close()
}

const allErrors = [...errors, ...baselineErrors]
ok(allErrors.length === 0, `нет ошибок в консоли${allErrors.length ? ': ' + allErrors.join(' | ') : ''}`)
await app.close()
finish()
