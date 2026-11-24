/// Главная карточка и веер: настоящая фотография, действия панели, точные углы и старые кадры.
import fs from 'node:fs'
import path from 'node:path'
import { smoke, ok, section } from './smoke.mjs'
import { TMP } from './lib.mjs'

const baselineFile = path.join(TMP, 'carousel-main-before.json')

await smoke(async h => {
  const page = h.page
  await page.waitForFunction(() => !!window.__carousel)
  await h.reset([960, 720])
  const photo = await h.photo()
  const ids = await h.ev(id => {
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), ids = [id]
    for (let i = 1; i < 7; i++) { const next = window.__project.newImageClip(s.project, s.assets[c.assetId], 0, { duration: 4 }); s.addClip(next); ids.push(next.id) }
    return ids
  }, photo)
  await h.select(ids); await h.wait(); await page.locator('[data-carousel-create]').click(); await h.wait()
  const group = await h.ev(() => window.__editor.getState().selection[0])
  const number = async (prop, value, axis = 0) => {
    const row = page.locator(`aside [data-prop="${prop}"]`).first()
    await row.locator('[data-numfield]').nth(axis).click()
    await row.locator('input').fill(String(value)); await row.locator('input').press('Enter')
  }
  const places = (frame = 0) => h.ev(({ group, frame }) => {
    const s = window.__editor.getState(), P = s.project, g = s.clips.find(c => c.id === group)
    return window.__carousel.carouselPlaces(s.clips, g, frame / P.fps, P.fps, P).cards.map(c => ({ id: c.clip.id, d: c.d, p: c.p, axes: c.axes, scale: c.scale }))
  }, { group, frame })

  section('Нейтральные настройки сохраняют прежние кадры')
  const before = process.env.CAR_MAIN_CAPTURE === '1', baseline = before ? {} : fs.existsSync(baselineFile) ? JSON.parse(fs.readFileSync(baselineFile, 'utf8')) : null
  for (const form of ['stack', 'wave', 'ring']) {
    await page.locator('[data-carousel-forms] select').selectOption(`${form}`); await h.wait()
    for (const [prop, value] of Object.entries({ 'car.mainStraight': 0, 'car.mainRotation': [0, 0, 0], 'car.fanCurve': 0, 'car.fanPivot': [0, 0, 0], scale: [0.85, 0.85, 0.85], position: [480, 360, 0] })) await h.set(group, prop, value)
    if (form === 'ring') await page.locator('[data-carousel-seat]').getByText('Лентой', { exact: true }).click()
    const pixels = await h.ev(async () => { const f = await window.__frame.framePixels(0); return Array.from(f.data) })
    if (before) baseline[form] = Buffer.from(pixels).toString('base64')
    else if (baseline) ok(Buffer.from(pixels).equals(Buffer.from(baseline[form], 'base64')), `${form}: выключенные настройки равны кадру до правки до байта`)
  }
  if (before) {
    fs.writeFileSync(baselineFile, JSON.stringify(baseline))
    await page.locator('[data-carousel-forms] select').selectOption('stack'); await number('car.fan', 12)
    await h.set(group, 'car.mainStraight', 0)
    const front = (await places()).toSorted((a, b) => a.d - b.d)[0], angle = Math.atan2(front.axes[0][1], front.axes[0][0]) * 180 / Math.PI
    ok(Math.abs(angle + 36) < 1e-8, `опасное предположение: у семи карточек передняя наклонена на ${angle.toFixed(3)}°, компенсация +36° выровняет её`)
    await h.png('v2-carousel-main-before')
    return
  }

  section('Передняя карточка ровная, веер начинается от неё')
  await page.locator('[data-carousel-forms] select').selectOption('stack'); await h.wait()
  await page.locator('[data-carousel-main]').getByText('Повернуть главную', { exact: true }).click()
  const straight = () => page.locator('aside [data-prop="car.mainStraight"] [role=switch]').first()
  const angles = list => list.toSorted((a, b) => a.d - b.d).map(c => Math.atan2(c.axes[0][1], c.axes[0][0]) * 180 / Math.PI)
  ok(await straight().getAttribute('aria-checked') === 'true', 'у новой стопки «Главная ровно» включено сразу')
  await number('car.fan', 12)
  let a = angles(await places())
  ok(Math.abs(a[0]) < 1e-8 && Math.abs(a[6] - 72) < 1e-8, 'главная 0°, веер за ней 12° → 72°')
  await number('car.fan', -12)
  a = angles(await places())
  ok(Math.abs(a[0]) < 1e-8 && Math.abs(a[6] + 72) < 1e-8, 'обратный веер сохраняет ровную главную')
  const top = (await places()).toSorted((a, b) => a.d - b.d)[0].id
  await h.patch(top, { hidden: true })
  ok(Math.abs(angles((await places()).filter(c => c.id !== top))[0]) < 1e-8, 'если передняя скрыта глазом, ровной становится следующая видимая')
  await h.patch(top, { hidden: false, duration: 1 })
  ok(Math.abs(angles((await places(60)).filter(c => c.id !== top))[0]) < 1e-8, 'закончившаяся карточка не определяет поворот оставшейся видимой стопки')
  await h.patch(top, { duration: 4 })
  await number('car.mainRotation', 17, 2)
  a = angles(await places())
  ok(Math.abs(a[0] - 17) < 1e-8 && Math.abs(a[6] + 55) < 1e-8, 'свой поворот главной 17° задаёт начало всего веера')
  await h.wait(350); await straight().click(); await h.wait(350)
  a = angles(await places())
  ok(Math.abs(a[0] - 53) < 1e-8, 'выключение возвращает прежний отсчёт веера от середины')
  await page.keyboard.press('Meta+z'); await h.wait()
  ok(Math.abs(angles(await places())[0] - 17) < 1e-8, 'одно переключение выравнивания — один шаг отмены')

  section('Разный изгиб и центр раскрытия')
  await number('car.mainRotation', 0, 2); await number('car.fan', 12)
  await page.locator('[data-carousel-panel]').getByText('Изгиб веера', { exact: true }).click()
  await number('car.fanCurve', 100)
  const late = angles(await places())
  await number('car.fanCurve', -100)
  const early = angles(await places())
  ok(Math.abs(late[3] - 18) < 1e-8 && Math.abs(early[3] - 54) < 1e-8, 'середина веера: изгиб к концу 18°, к началу 54°')
  ok(Math.abs(late[0]) < 1e-8 && Math.abs(early[0]) < 1e-8 && Math.abs(late[6] - early[6]) < 1e-8, 'распределение меняет середину, сохраняя главную и конечный угол')
  await h.png('v2-carousel-main-early')
  await number('car.fanCurve', 100); await number('car.fanPivot', 100, 1)
  // Общий нижний центр проверяется в геометрии, без зависимости от обводки фотографии.
  const pivotError = await h.ev(group => {
    const s = window.__editor.getState(), g = s.clips.find(c => c.id === group), P = s.project, A = window.__anim
    const cards = window.__carousel.carouselPlaces(s.clips, g, 0, P.fps, P).cards.toSorted((a, b) => a.d - b.d), h = A.vecAt(g, 'car.cell', 0, P.fps)[1] / 2
    const off = A.vecAt(g, 'car.offset', 0, P.fps), first = cards[0], target = [first.p[0], first.p[1] + h]
    return Math.max(...cards.map(c => Math.hypot(c.p[0] - off[0] * c.d + c.axes[1][0] * h * c.scale / first.scale - target[0], c.p[1] - off[1] * c.d + c.axes[1][1] * h * c.scale / first.scale - target[1])))
  }, group)
  ok(pivotError < 1e-7, `карточки раскрываются из общего нижнего центра: ошибка ${pivotError.toExponential(2)} единицы`)
  await page.locator('[data-carousel-fit]').click(); await h.wait()
  await h.png('v2-carousel-main-bottom')
  await page.locator('[data-carousel-fan]').evaluate(el => el.scrollIntoView({ block: 'center' })); await h.shot('v2-carousel-main-panel')

  section('Во время прокрутки ровной остаётся текущая передняя карточка')
  await number('car.mainRotation', 17, 2)
  await h.keys(group, 'car.pos', [[0, 0], [60, 2]])
  const frames = [0, 5, 11, 15, 20, 29, 30, 45, 60], error = []
  for (const frame of frames) {
    const front = (await places(frame)).toSorted((a, b) => a.p[2] - b.p[2])[0]
    error.push(Math.abs(Math.atan2(front.axes[0][1], front.axes[0][0]) * 180 / Math.PI - 17))
  }
  ok(Math.max(...error) < 1e-8, `при смене передней карточки её поворот 17°: ошибка ${Math.max(...error).toExponential(2)}°`)
  await h.strip('v2-carousel-main-motion', frames)
  await h.set(group, 'car.pos', 0); await h.ev(() => window.__playback.seek(0)); await h.wait()

  section('Ключи нового поворота и собственные оси X Y Z')
  await number('car.mainRotation', 20, 0); await number('car.mainRotation', 10, 1)
  const expected = await h.ev(() => window.__transform.rotation3(20, 10, 17))
  const front = (await places()).toSorted((a, b) => a.d - b.d)[0]
  ok(front.axes.flat().every((v, i) => Math.abs(v - expected[i]) < 1e-8), 'главная принимает независимый 3D-поворот X=20°, Y=10°, Z=17°')
  await number('car.mainRotation', 0, 0); await number('car.mainRotation', 0, 1)
  const rotation = page.locator('aside [data-prop="car.mainRotation"]').first()
  await rotation.locator('button[title^="Включить анимацию"]').click()
  await h.ev(() => window.__playback.seek(1)); await number('car.mainRotation', -13, 2)
  const keyed = await h.clip(group)
  ok(keyed.props['car.mainRotation'].keys.length === 2 && keyed.props['car.mainRotation'].keys[1].f === 30, 'поворот главной пишет обычные ключи на 0 и 30 кадрах')
  ok(Math.abs(angles(await places(15))[0] - 2) < 1e-8, 'между ключами главная повёрнута на 2°, веер считается от неё')

  section('Выравнивание главной есть у путей: волна и 3D-кольцо')
  await h.ev(() => window.__playback.seek(0)); await h.set(group, 'car.mainRotation', [0, 0, 0])
  await page.locator('[data-carousel-forms] select').selectOption('wave'); await h.wait()
  await page.locator('[data-carousel-main]').count().then(async count => { if (!count) await page.locator('[data-carousel-panel]').getByText('Главная карточка', { exact: true }).click() })
  await h.set(group, 'car.mainStraight', 0)
  const wave = await places(), closest = list => list.toSorted((a, b) => Math.abs(a.d) - Math.abs(b.d))[0]
  const originalAngle = Math.atan2(closest(wave).axes[0][1], closest(wave).axes[0][0]) * 180 / Math.PI
  await straight().click()
  const flat = await places()
  ok(Math.abs(originalAngle) > 5 && Math.abs(Math.atan2(closest(flat).axes[0][1], closest(flat).axes[0][0])) < 1e-8, `на волне главная выровнена с ${originalAngle.toFixed(2)}° до 0°`)
  const far = wave.filter(c => Math.abs(c.d) >= 1)
  ok(far.every(c => flat.find(f => f.id === c.id).axes.flat().every((v, i) => v === c.axes.flat()[i])), 'дальние карточки волны сохраняют ориентацию вдоль пути')
  await number('car.mainRotation', -15, 2)
  ok(Math.abs(Math.atan2(closest(await places()).axes[0][1], closest(await places()).axes[0][0]) * 180 / Math.PI + 15) < 1e-8, 'главной на волне можно задать свой поворот −15°')
  await page.locator('[data-carousel-fit]').click(); await h.png('v2-carousel-main-wave')
  await page.locator('[data-carousel-forms] select').selectOption('ring'); await h.wait()
  await h.set(group, 'car.mainStraight', 1)
  await h.set(group, 'car.mainRotation', [0, 0, 0]); await h.set(group, 'car.pos', 0.35)
  await number('car.tilt', 0)
  const ring = await places(), main = closest(ring)
  ok(main.axes.flat().every((v, i) => Math.abs(v - [1, 0, 0, 0, 1, 0, 0, 0, 1][i]) < 1e-8), 'на кольце текущая главная смотрит прямо, включая дробную позицию 0,35')
  ok(ring.every(c => c.axes.every(a => Math.abs(Math.hypot(...a) - 1) < 1e-8) && Math.abs(c.axes[0].reduce((s, v, i) => s + v * c.axes[1][i], 0)) < 1e-8), 'частичное выравнивание соседей сохраняет ортонормальные оси без растяжения')

  section('Разрез, копия, папка, сохранение и экспорт')
  await page.locator('[data-carousel-forms] select').selectOption('stack'); await h.wait()
  await h.set(group, 'car.fanCurve', 1); await h.set(group, 'car.fanPivot', [0, 1, 0])
  await h.set(group, 'car.pos', 0); await h.set(group, 'car.mainRotation', [0, 0, 10])
  await page.locator('[data-carousel-fit]').click(); await h.wait()
  await h.select(group); await h.wait(350); await page.keyboard.press('Meta+d'); await h.wait(350)
  const copy = await h.ev(() => window.__editor.getState().selection[0]), duplicated = await h.clip(copy), source = await h.clip(group)
  const settings = c => ['car.mainStraight', 'car.mainRotation', 'car.fanCurve', 'car.fanPivot'].map(path => c.props[path])
  ok(copy !== group && JSON.stringify(settings(duplicated)) === JSON.stringify(settings(source)), 'копия карусели сохраняет поворот главной и форму веера')
  await page.keyboard.press('Meta+z'); await h.wait(); await h.select(group)
  const parent = await h.ev(() => window.__groups.groupSelection())
  await h.set(parent, 'rotation', [0, 0, 18])
  const inside = await h.ev(group => {
    const s = window.__editor.getState(), P = s.project, g = s.clips.find(c => c.id === group), C = window.__carousel, T = window.__transform
    const c = C.carouselPlaces(s.clips, g, 0, P.fps, P).cards.toSorted((a, b) => a.d - b.d)[0].clip, m = T.worldMat4(s.clips, c, 0, P.fps, P)
    return Math.atan2(m[1], m[0]) * 180 / Math.PI
  }, group)
  ok(Math.abs(inside - 28) < 1e-8, 'поворот главной 10° складывается с поворотом родительской папки 18°')
  await h.select(parent); await h.ev(() => window.__groups.ungroupSelection()); await h.select(group); await h.wait()
  const saved = await h.ev(async group => {
    const { saveTo, readProject } = await import('/src/lib/persist/folder.ts')
    const root = await navigator.storage.getDirectory(), dir = await root.getDirectoryHandle('carousel-main-check', { create: true })
    await saveTo(dir)
    const { doc } = await readProject(dir), c = doc.clips.find(c => c.id === group)
    return ['car.mainStraight', 'car.mainRotation', 'car.fanCurve', 'car.fanPivot'].map(path => c.props[path].v)
  }, group)
  ok(JSON.stringify(saved) === JSON.stringify([1, [0, 0, 10], 1, [0, 1, 0]]), 'настоящая папка проекта сохраняет выравнивание, свой поворот, изгиб и центр веера')
  const exportResult = await h.ev(async () => {
    const s = window.__editor.getState(), proto = Object.getPrototypeOf(window.__comp), original = proto.render, frames = [0, 30], got = new Map()
    proto.render = function(sc) { const r = original.call(this, sc), f = Math.round(sc.time * sc.project.fps); if (this !== window.__comp && frames.includes(f)) { const gl = this.gl, d = new Uint8Array(sc.W * sc.H * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, d); this.three.resetState(); got.set(f, d) } return r }
    try { await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', onProgress() {} }).promise } finally { proto.render = original }
    let diff = 0
    for (const f of frames) { const a = got.get(f), b = (await window.__frame.framePixels(f)).data; if (!a) return -1; for (let i = 0; i < b.length; i++) if (a[i] !== b[i]) diff++ }
    return diff
  })
  ok(exportResult === 0, `превью равно экспорту до кодирования: отличается ${exportResult} каналов`)
  await h.snap('uncut', 60); await h.ev(() => window.__playback.seek(1)); await h.select(group); await h.wait(); await page.keyboard.press('Meta+b'); await h.wait()
  await h.snap('cut', 60); await h.same('uncut', 'cut', 'разрез не меняет карточки и начало веера')
  await h.stable(10); await h.reloadKeeps(10)
})
