/// T1 (переделка 2026-11-23): точки слежения — внутри видео, без слоёв и ключей; слой едет за точкой через
/// «Следовать за». Подпись за машиной (настоящее видео, мышью: и из слоя, и пипеткой из видео), точность места,
/// масштаба и поворота одной рамкой на проверочном видео с известной правдой, подпись повторяет масштаб и поворот,
/// потеря и правка, «Стоп», отвязка и удаление без прыжка, отмена, перезагрузка.
/// Проверочное видео: node scripts/make-track-fixture.mjs (e2e/fixtures/t1-track*.mp4 и закон t1-track.json).
import fs from 'node:fs'
import path from 'node:path'
import { FIX, ok, section, smoke } from './smoke.mjs'

const lawFile = path.join(FIX, 't1-track.json')
if (!fs.existsSync(lawFile)) await import('../scripts/make-track-fixture.mjs')
const law = JSON.parse(fs.readFileSync(lawFile, 'utf8'))
const W = law.width, H = law.height
const truth = (k, j = 0) => law.frames[k].p[j]

await smoke(async (h) => {
  const page = h.page
  const waitRun = (timeout = 30000) => page.waitForFunction(() => !window.__tracking.useTracking.getState().run, null, { timeout })
  const tracksOf = async (vid) => (await h.clip(vid)).tracks
  const status = (vid, i = 0) => h.ev(({ vid, i }) => {
    const S = window.__editor.getState(), v = S.clips.find((c) => c.id === vid)
    return window.__tracking.trackStatus(v.tracks[i], S.assets[v.assetId].frameTimes)
  }, { vid, i })
  /** Место точки по кадрам файла 30 к/с: { k: { x, y, s, r } } в пикселях кадра файла */
  const places = (vid, fw, fh, step = 1 / 30, i = 0) => h.ev(({ vid, fw, fh, step, i }) => {
    const v = window.__editor.getState().clips.find((c) => c.id === vid), out = {}
    for (const s of v.tracks[i].samples) if (s.q > 0) out[Math.round(s.t / step)] = { x: s.x * fw, y: s.y * fh, s: Math.hypot(s.a, s.b), r: Math.atan2(s.b, s.a) * 180 / Math.PI }
    return out
  }, { vid, fw, fh, step, i })
  /** Мировая матрица слоя на кадре n: место опорной точки, масштаб и поворот */
  const worldAt = (id, n) => h.ev(({ id, n }) => {
    const S = window.__editor.getState(), c = S.clips.find((c) => c.id === id), P = S.project
    const m = window.__transform.worldMat4(S.clips, c, n / P.fps + 1e-6, P.fps, P)
    return { x: m[12], y: m[13], s: Math.hypot(m[0], m[1]), r: Math.atan2(m[1], m[0]) * 180 / Math.PI }
  }, { id, n })
  const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1] }
  const layers = () => h.ev(() => window.__editor.getState().clips.length)
  /** «Следовать за» в «Трансформе» выделенного слоя: выбрать пункт мышью */
  const followFromLayer = async (id, label) => {
    await h.select(id)
    await h.wait(200)
    const sel = page.locator('[data-follow-select]')
    const value = await sel.locator('option', { hasText: label }).getAttribute('value')
    await sel.selectOption(value)
    await h.wait(200)
  }

  section('Подпись за машиной: «Отследить точку», рамку на фару, «Весь слой»; подпись — «Следовать за» в её «Трансформе»')
  await h.reset([1080, 1920])
  const car = await h.media(path.join(FIX, 'c2-car.mp4'))
  await h.select(car)
  await h.wait(300)
  const n0 = await layers()
  await page.locator('[data-track-point]').first().click()
  await h.wait(300)
  let tr = await tracksOf(car)
  ok(tr.length === 1 && tr[0].name === 'Точка 1' && (await layers()) === n0, '«Точка 1» — внутри видео: новых слоёв нет')
  ok(await page.locator('[data-track-box]').count() === 1 && await page.locator('[data-track-corner]').count() === 4, 'на холсте одна рамка с четырьмя уголками, области поиска нет')
  ok(await page.locator('[data-anchor]').count() === 0, 'крестик опорной точки видео не мешает рамке')
  await h.shot('v3-t1-new-point')
  // Видео 854×480 вписано по ширине кадра 1080×1920: фара — 0,715 / 0,30 кадра видео
  const vy0 = (1920 - 1080 * 480 / 854) / 2 / 1920, vh = 1080 * 480 / 854 / 1920
  const light = [0.715, vy0 + 0.30 * vh]
  await h.drag([0.5, 0.5], light)
  await h.wait(200)
  await page.locator('[data-track-run="all"]').click()
  await waitRun()
  await h.wait(200)
  let st = await status(car)
  ok(st.length === 20 && st.every((x) => x === 'good'), `все 20 кадров посчитаны: ${st.filter((x) => x === 'good').length}`)
  ok(await page.locator('[data-track-status]').evaluate(e => getComputedStyle(e).color === 'rgb(100, 198, 154)'), 'полностью посчитанный трекинг — мятная отметка успеха')
  const keys = await h.ev(() => window.__editor.getState().clips.reduce((n, c) => n + Object.values(c.props).reduce((m, p) => m + p.keys.length, 0), 0))
  ok(keys === 0, `ключей в проекте нет: ${keys}`)
  ok(await page.locator('[data-track-bars] rect').count() >= 1, 'на блоке видео — полоска «посчитано»')
  const tid = await h.text('БЫСТРО', { fontSize: 100, position: [light[0] * 1080 - 120, (light[1] + 0.1) * 1920, 0] })
  await h.ev(() => window.__playback.seek(0))
  await h.wait(200)
  const before0 = await worldAt(tid, 0)
  await followFromLayer(tid, 'Точка 1 · c2-car')
  let tc = await h.clip(tid)
  ok(tc.follow?.videoId === car && tc.follow.trackId === tr[0].id && !tc.link, '«БЫСТРО» следует за «Точкой 1»: выбрано в его «Трансформе»')
  const after0 = await worldAt(tid, 0)
  ok(Math.hypot(after0.x - before0.x, after0.y - before0.y) < 0.01, 'привязка не сдвинула подпись')
  // Подпись держит одно место относительно фары: разница с точкой постоянна (кадры проекта 0..59, видео 10 к/с)
  const pointAt = (n) => h.ev(({ car, n }) => {
    const S = window.__editor.getState(), v = S.clips.find((c) => c.id === car), P = S.project, t = n / P.fps + 1e-6
    const p = window.__tracking.trackAt(v.tracks[0], v.srcIn + (t - v.start)), m = window.__transform.worldMat4(S.clips, v, t, P.fps, P)
    const [lx, ly] = window.__tracking.trackLocal(v.tracks[0], p.x, p.y, P)
    return [m[0] * lx + m[4] * ly + m[12], m[1] * lx + m[5] * ly + m[13]]
  }, { car, n })
  const rel = []
  for (const f of [0, 9, 18, 27, 36, 45, 54, 59]) {
    const a = await worldAt(tid, f), b = await pointAt(f)
    rel.push([a.x - b[0], a.y - b[1]])
  }
  const spread = Math.max(...rel.map((r) => Math.hypot(r[0] - rel[0][0], r[1] - rel[0][1])))
  const p0 = await pointAt(0), p3 = await pointAt(3)
  ok(spread < 0.01 && Math.hypot(p3[0] - p0[0], p3[1] - p0[1]) > 10, `подпись едет с фарой (за кадр видео ${Math.hypot(p3[0] - p0[0], p3[1] - p0[1]).toFixed(1)} px) и не плавает: разброс ${spread.toFixed(4)} px`)
  // Вторая подпись — из видео пипеткой
  const t2 = await h.text('ФАРА', { fontSize: 70, position: [light[0] * 1080, (light[1] - 0.08) * 1920, 0] })
  await h.select(car)
  await h.wait(250)
  await page.locator('[data-track-pick]').click()
  await h.wait(100)
  await h.clickAt(light[0], light[1] - 0.08)
  await h.wait(250)
  ok((await h.clip(t2)).follow?.trackId === tr[0].id, '«ФАРА» привязана пипеткой из «Трекинга» видео')
  ok(await page.locator('[data-track-follower]').count() === 2, 'в «Трекинге» видео: за точкой едут две подписи')
  await page.locator('[data-track-card]').scrollIntoViewIfNeeded()
  await h.shot('v3-t1-car-panel')
  await h.strip('v3-t1-car', [0, 9, 18, 27, 36, 45, 54, 59], { width: 240, cols: 8 })

  section('Отвязать (×): подпись остаётся, где сейчас; удалить точку — тоже без прыжка')
  await h.ev(() => window.__playback.seek(1.2))
  await h.wait(200)
  // Кадр проекта под плейхедом (частота проекта после этого видео — не 30)
  const f36 = await h.ev(() => { const S = window.__editor.getState(); return Math.floor(S.time * S.project.fps + 1e-3) })
  const was = await worldAt(t2, f36)
  await page.locator(`[data-track-unfollow="${t2}"]`).click()
  await h.wait(200)
  const now = await worldAt(t2, f36)
  ok(!(await h.clip(t2)).follow && Math.hypot(now.x - was.x, now.y - was.y) < 0.01, `«ФАРА» отвязана и стоит на месте (сдвиг ${Math.hypot(now.x - was.x, now.y - was.y).toFixed(4)} px)`)
  await h.undo()
  ok((await h.clip(t2)).follow?.trackId === tr[0].id, 'отвязка отменяется одним шагом')
  const was2 = await worldAt(tid, f36)
  await page.locator('[data-track-remove]').click()
  await h.wait(200)
  const now2 = await worldAt(tid, f36)
  ok((await tracksOf(car)).length === 0 && !(await h.clip(tid)).follow && Math.hypot(now2.x - was2.x, now2.y - was2.y) < 0.01, 'точка удалена: подпись отвязана и стоит на месте')
  await h.undo()
  ok((await tracksOf(car)).length === 1 && (await h.clip(tid)).follow, 'удаление точки отменяется одним шагом')

  section('Масштаб и поворот одной рамкой: проверочное видео с известной правдой, подпись повторяет масштаб и поворот')
  await h.reset([W, H])
  let vid = await h.media(path.join(FIX, 't1-track.mp4'))
  await h.select(vid)
  await h.wait(300)
  await page.locator('[data-track-point]').first().click()
  await h.wait(300)
  await h.drag([0.5, 0.5], [truth(0)[0] / W, truth(0)[1] / H])
  await h.wait(150)
  const t0 = Date.now()
  await page.locator('[data-track-run="all"]').click()
  await h.wait(450)
  const mid = await h.ev(() => ({ run: window.__tracking.useTracking.getState().run, time: window.__editor.getState().time, stop: !!document.querySelector('[data-track-stop]'), fill: getComputedStyle(document.querySelector('[data-track-progress] [data-progress-fill]')).backgroundColor, label: getComputedStyle(document.querySelector('[data-track-frame]')).color }))
  await h.shot('v3-t1-running')
  ok(!!mid.run && mid.stop && mid.time > 0.1, `во время расчёта: «Кадр ${mid.run?.frame} из ${mid.run?.total}», «Стоп», плейхед на ${mid.time.toFixed(2)} с`)
  ok(mid.fill === 'rgb(240, 163, 90)' && mid.label === mid.fill, 'общая полоса прогресса и номер кадра при трекинге — мягкие оранжевые')
  await waitRun()
  const took = (Date.now() - t0) / 1000
  ok(took < 3, `120 кадров 1280×720 посчитаны за ${took.toFixed(2)} с`)
  let pl = await places(vid, W, H)
  const err = Array.from({ length: 120 }, (_, k) => pl[k] ? Math.hypot(pl[k].x - truth(k)[0], pl[k].y - truth(k)[1]) : Infinity)
  ok(Object.keys(pl).length === 120 && median(err) <= 0.0015 * W && Math.max(...err) <= 0.005 * W, `место: медиана ${median(err).toFixed(2)} px, наибольшая ${Math.max(...err).toFixed(2)} px (≤ ${(0.005 * W).toFixed(1)})`)
  const sErr = Array.from({ length: 120 }, (_, k) => Math.abs(pl[k].s / (law.frames[k].s / law.frames[0].s) - 1) * 100)
  const rErr = Array.from({ length: 120 }, (_, k) => Math.abs(pl[k].r - (law.frames[k].r - law.frames[0].r)))
  ok(Math.max(...sErr) <= 1 && Math.max(...rErr) <= 0.5, `одна рамка ловит масштаб (до ${Math.max(...sErr).toFixed(2)}% при росте на ${((law.frames[119].s / law.frames[0].s - 1) * 100).toFixed(0)}%) и поворот (до ${Math.max(...rErr).toFixed(2)}° при ${(law.frames[119].r - law.frames[0].r).toFixed(1)}°)`)
  const sq = await h.add('Shape', {}, { fill: [1, 0.85, 0.2, 1], size: [80, 80, 0], radius: 0, position: [truth(0)[0], truth(0)[1], 0] })
  await h.ev(() => window.__playback.seek(0))
  await h.wait(150)
  await followFromLayer(sq, 'Точка 1')
  ok(await page.locator('[data-follow-toggle]').count() === 2, 'у привязанного слоя — «Повторять: Масштаб · Поворот»')
  /** Масштаб, поворот и место квадрата против закона на кадрах 0..119 */
  const measure = async () => {
    const out = { s: [], r: [], p: [], keep: [] }
    const w0 = await worldAt(sq, 0)
    for (const k of [0, 30, 60, 90, 119]) {
      const w = await worldAt(sq, k)
      out.s.push(Math.abs(w.s / w0.s / (law.frames[k].s / law.frames[0].s) - 1) * 100)
      out.r.push(Math.abs(w.r - w0.r - (law.frames[k].r - law.frames[0].r)))
      out.p.push(Math.hypot(w.x - truth(k)[0], w.y - truth(k)[1]))
      out.keep.push(Math.abs(w.r - w0.r))
    }
    return out
  }
  const mx = (a) => Math.max(...a)
  await page.locator('[data-follow-toggle="scale"]').click()
  await h.wait(200)
  let f1 = (await h.clip(sq)).follow
  let m1 = await measure()
  ok(f1.scale && !f1.rotate && mx(m1.s) <= 1 && mx(m1.keep) < 1e-6 && mx(m1.p) <= 0.005 * W,
    `только «Масштаб»: квадрат растёт с камнем (±${mx(m1.s).toFixed(2)}%), но не поворачивается (${mx(m1.keep).toExponential(1)}°), место ±${mx(m1.p).toFixed(2)} px`)
  await page.locator('[data-follow-toggle="rotate"]').click()
  await h.wait(200)
  f1 = (await h.clip(sq)).follow
  m1 = await measure()
  ok(f1.scale && f1.rotate && mx(m1.s) <= 1 && mx(m1.r) <= 0.5 && mx(m1.p) <= 0.005 * W,
    `«Масштаб» и «Поворот»: масштаб ±${mx(m1.s).toFixed(2)}%, поворот ±${mx(m1.r).toFixed(2)}°, место ±${mx(m1.p).toFixed(2)} px`)
  await page.locator('[data-follow-toggle="scale"]').click()
  await h.wait(200)
  f1 = (await h.clip(sq)).follow
  m1 = await measure()
  const ws = [await worldAt(sq, 0), await worldAt(sq, 119)]
  ok(!f1.scale && f1.rotate && mx(m1.r) <= 0.5 && Math.abs(ws[1].s / ws[0].s - 1) < 1e-6,
    `только «Поворот»: поворачивается с камнем (±${mx(m1.r).toFixed(2)}°), размер не меняется`)
  await page.locator('[data-follow-toggle="scale"]').click()
  await h.wait(200)
  // Сила: масштаб 200% — рост в квадрате, поворот 50% — половина угла; в кадре привязки квадрат прежний
  const base0 = await worldAt(sq, 0)
  await page.locator('[data-follow-amount="scale"] input').fill('2')
  await page.locator('[data-follow-amount="rotate"] input').fill('0.5')
  await h.wait(200)
  f1 = (await h.clip(sq)).follow
  const amtS = [], amtR = []
  const w0a = await worldAt(sq, 0)
  for (const k of [30, 60, 90, 119]) {
    const w = await worldAt(sq, k)
    amtS.push(Math.abs(w.s / w0a.s / (law.frames[k].s / law.frames[0].s) ** 2 - 1) * 100)
    amtR.push(Math.abs(w.r - w0a.r - 0.5 * (law.frames[k].r - law.frames[0].r)))
  }
  ok(f1.scaleAmt === 2 && f1.rotateAmt === 0.5 && mx(amtS) <= 2 && mx(amtR) <= 0.5 && Math.abs(w0a.s / base0.s - 1) < 1e-6 && Math.abs(w0a.r - base0.r) < 1e-6,
    `«Сила масштаба» 200%: рост в квадрате (±${mx(amtS).toFixed(2)}%), «Сила поворота» 50%: половина угла (±${mx(amtR).toFixed(2)}°); в кадре привязки без изменений`)
  // «Отлёт от точки»: квадрат в 150 px справа от камня. 100% — расстояние растёт с камнем, 0% — остаётся 150 px
  await h.ev(() => window.__playback.seek(0)); await h.wait(150)
  const side = await h.add('Shape', {}, { fill: [0.3, 0.8, 1, 1], size: [60, 60, 0], radius: 0, position: [truth(0)[0] + 150, truth(0)[1], 0] })
  await followFromLayer(side, 'Точка 1')
  await page.locator('[data-follow-toggle="scale"]').click()
  await h.wait(200)
  const pointAt1 = (n) => h.ev(({ vid, n }) => {
    const S = window.__editor.getState(), v = S.clips.find((c) => c.id === vid), P = S.project, t = n / P.fps + 1e-6
    const p = window.__tracking.trackAt(v.tracks[0], v.srcIn + (t - v.start)), m = window.__transform.worldMat4(S.clips, v, t, P.fps, P)
    const [lx, ly] = window.__tracking.trackLocal(v.tracks[0], p.x, p.y, P)
    return [m[0] * lx + m[4] * ly + m[12], m[1] * lx + m[5] * ly + m[13]]
  }, { vid, n })
  const gap = async (k) => { const w = await worldAt(side, k), p = await pointAt1(k); return { d: Math.hypot(w.x - p[0], w.y - p[1]), s: w.s } }
  const g0 = await gap(0), g1 = await gap(119), grow = law.frames[119].s / law.frames[0].s
  ok(Math.abs(g1.d / g0.d / grow - 1) < 0.02, `«Отлёт» 100%: расстояние до точки ${g0.d.toFixed(0)} → ${g1.d.toFixed(0)} px — растёт с камнем (×${grow.toFixed(2)})`)
  await page.locator('[data-follow-amount="dist"] input').fill('0')
  await h.wait(200)
  const d0 = await gap(0), d1 = await gap(60), d2 = await gap(119)
  ok(Math.max(Math.abs(d1.d - d0.d), Math.abs(d2.d - d0.d)) < 1 && Math.abs(d2.s / d0.s / grow - 1) < 0.01,
    `«Отлёт» 0%: расстояние ${d0.d.toFixed(1)} / ${d1.d.toFixed(1)} / ${d2.d.toFixed(1)} px — на месте, а сам квадрат растёт ×${(d2.s / d0.s).toFixed(3)}`)
  await h.select(sq); await h.wait(150)
  await page.locator('[data-follow-field]').scrollIntoViewIfNeeded()
  await h.shot('v3-t1-follow-field')
  await h.select(vid)
  await h.ev(() => window.__playback.seek(3))
  await h.wait(250)
  await h.shot('v3-t1-similarity')
  await h.strip('v3-t1-similarity-strip', [0, 20, 40, 60, 80, 100, 119], { width: 300, cols: 7 })

  section('«Стоп»: расчёт останавливается сразу, посчитанное остаётся')
  await page.locator('[data-track-reset]').click()
  await h.wait(150)
  await h.ev(() => window.__playback.seek(0))
  await h.wait(200)
  await page.locator('[data-track-run="fwd"]').click()
  await h.wait(300)
  const ts = Date.now()
  await page.locator('[data-track-stop]').click()
  await waitRun(2000)
  const stopMs = Date.now() - ts
  pl = await places(vid, W, H)
  const got = Object.keys(pl).length
  await h.wait(300)
  ok(stopMs <= 200 && got > 2 && got < 120 && Object.keys(await places(vid, W, H)).length === got, `«Стоп» через ${stopMs} мс: посчитано ${got} кадров, дальше не считается`)
  ok(await page.locator('[data-track-status]').evaluate(e => getComputedStyle(e).color === 'rgb(91, 95, 102)'), 'частично посчитанный трекинг — нейтральный статус, без отметки успеха')

  section('Потеря и правка: проход стоит на кадре 50, рамку на кадре 62 мышью, «Вперёд»')
  await h.reset([W, H])
  vid = await h.media(path.join(FIX, 't1-track-cover.mp4'))
  await h.select(vid)
  await h.wait(300)
  await page.locator('[data-track-point]').first().click()
  await h.wait(300)
  await h.drag([0.5, 0.5], [truth(0)[0] / W, truth(0)[1] / H])
  await page.locator('[data-track-run="fwd"]').click()
  await waitRun()
  st = await status(vid)
  ok(st.indexOf('lost') === 50 && st.slice(0, 50).every((x) => x === 'good'), `проход остановился: потерян кадр ${st.indexOf('lost')}`)
  await h.ev(() => window.__playback.seek(62 / 30 + 1e-4))
  await h.wait(250)
  const hold = await h.ev((vid) => window.__tracking.boxAt(window.__editor.getState().clips.find((c) => c.id === vid).tracks[0], 62 / 30), vid)
  ok(hold.hold && await page.locator('[data-track-hold]').count() === 1, 'на кадре 62 рамка пунктиром держит последнее место')
  await h.drag([hold.x, hold.y], [truth(62)[0] / W, truth(62)[1] / H])
  await page.locator('[data-track-run="fwd"]').click()
  await waitRun()
  st = await status(vid)
  const lostList = st.map((x, i) => x === 'lost' ? i : -1).filter((i) => i >= 0)
  pl = await places(vid, W, H)
  const fixErr = Array.from({ length: 58 }, (_, i) => i + 62).map((k) => pl[k] ? Math.hypot(pl[k].x - truth(k)[0], pl[k].y - truth(k)[1]) : Infinity)
  ok(lostList.length === 12 && lostList[0] === 50 && lostList.at(-1) === 61, `потеряны кадры ${lostList[0]}–${lostList.at(-1)} (${lostList.length})`)
  ok(median(fixErr) <= 0.0015 * W && Math.max(...fixErr) <= 0.005 * W, `после правки 62–119: медиана ${median(fixErr).toFixed(2)} px, наибольшая ${Math.max(...fixErr).toFixed(2)} px`)
  ok(await page.locator('[data-track-gap]').count() === 1, 'на пути один пунктир — там, где точка потеряна')
  await h.ev(() => window.__playback.seek(56 / 30))
  await h.wait(250)
  await h.shot('v3-t1-fix')

  section('Отмена расчёта одним шагом, удаление видео, перезагрузка')
  const nBefore = (await tracksOf(vid))[0].samples.length
  await h.undo()
  const nAfter = (await tracksOf(vid))[0].samples.length
  ok(nAfter < nBefore, `«Вперёд» отменяется одним шагом: отсчётов ${nBefore} → ${nAfter}`)
  await h.reloadKeeps(20)
})
