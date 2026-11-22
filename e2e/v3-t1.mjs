/// T1: трекинг точки. Подпись за машиной (настоящее видео, мышью), масштаб и поворот по двум рамкам на проверочном видео
/// с известной правдой, правка после закрытия детали, «Стоп», отмена, сдвиг и масштаб видео, перезагрузка.
/// Проверочное видео: node scripts/make-track-fixture.mjs (e2e/fixtures/t1-track*.mp4 и закон движения t1-track.json).
import fs from 'node:fs'
import path from 'node:path'
import { FIX, ok, section, smoke } from './smoke.mjs'

const lawFile = path.join(FIX, 't1-track.json')
if (!fs.existsSync(lawFile)) await import('../scripts/make-track-fixture.mjs')
const law = JSON.parse(fs.readFileSync(lawFile, 'utf8'))
const W = law.width, H = law.height
const truth = (k, j) => law.frames[k].p[j]

await smoke(async (h) => {
  const page = h.page
  const fps = 30
  const trackNull = () => h.ev(() => window.__editor.getState().clips.find((c) => c.kind === 'null' && c.tracker)?.id ?? null)
  const waitRun = (timeout = 30000) => page.waitForFunction(() => !window.__tracking.useTracking.getState().run, null, { timeout })
  /** Места по кадрам файла: { k: [[x, y], …] } в пикселях кадра файла, и состояние кадров */
  const samples = (id, fw, fh, step = 1 / fps) => h.ev(({ id, fw, fh, step }) => {
    const S = window.__editor.getState(), n = S.clips.find((c) => c.id === id), v = S.clips.find((c) => c.id === n.tracker.clipId)
    const a = S.assets[v.assetId]
    const places = {}
    for (const s of n.tracker.samples) if (s.q > 0) places[Math.round(s.t / step)] = s.p.map(([x, y]) => [x * fw, y * fh])
    return { places, status: window.__tracking.trackStatus(n.tracker, a.frameTimes) }
  }, { id, fw, fh, step })
  /** Мировая точка слоя (опорная) на кадре n, пиксели кадра проекта */
  const worldAt = (id, n, local = [0, 0, 0]) => h.ev(({ id, n, local }) => {
    const S = window.__editor.getState(), c = S.clips.find((c) => c.id === id), P = S.project
    const m = window.__transform.worldMat4(S.clips, c, n / P.fps, P.fps, P)
    const [x, y, z] = local
    return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13]]
  }, { id, n, local })
  const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1] }

  section('Подпись за машиной: «Отследить точку», рамку мышью на фару, «Весь слой», «Прикрепить слой» пипеткой')
  await h.reset([1080, 1920])
  const car = await h.media(path.join(FIX, 'c2-car.mp4'))
  await h.select(car)
  await h.wait(300)
  await page.locator('[data-track-point]').first().click()
  await h.wait(300)
  let nid = await trackNull()
  let n = await h.clip(nid)
  ok(!!nid && n.link === car && n.tracker.boxes.length === 1, `Null «${n?.name}» привязан к видео, одна рамка`)
  ok(await page.locator('[data-track-inner="0"]').count() === 1, 'рамка трека на холсте')
  // Видео 854×480 вписано по ширине кадра 1080×1920: фара — 0,715 / 0,30 кадра видео
  const vy0 = (1920 - 1080 * 480 / 854) / 2 / 1920, vh = 1080 * 480 / 854 / 1920
  const light = [0.715, vy0 + 0.30 * vh]
  await h.drag([0.5, 0.5], light)
  await h.wait(200)
  await page.locator('[data-track-run="all"]').click()
  await waitRun()
  await h.wait(200)
  let s = await samples(nid, 854, 480, 0.1)
  ok(s.status.length === 20 && s.status.every((x) => x === 'good'), `все 20 кадров посчитаны: ${s.status.filter((x) => x === 'good').length}`)
  // Подпись над фарой, затем пипетка по ней
  const tid = await h.text('БЫСТРО', { fontSize: 100, position: [light[0] * 1080 - 120, (light[1] + 0.1) * 1920, 0] })
  await h.select(car)
  await h.ev(() => window.__playback.seek(0))
  await h.wait(250)
  await page.locator('[data-track-pick]').click()
  await h.wait(100)
  await h.clickAt(light[0] - 120 / 1080, light[1] + 0.1)
  await h.wait(250)
  let tc = await h.clip(tid)
  ok(tc.link === nid, `«БЫСТРО» прикреплён пипеткой к «Треку»: ${tc.link}`)
  // Подпись держится одного места относительно фары: разница положений постоянна (кадры проекта 0..59, видео 10 к/с)
  const rel = []
  for (const f of [0, 9, 18, 27, 36, 45, 54, 59]) {
    const a = await worldAt(tid, f), b = await worldAt(nid, f)
    rel.push([a[0] - b[0], a[1] - b[1]])
  }
  const spread = Math.max(...rel.map((r) => Math.hypot(r[0] - rel[0][0], r[1] - rel[0][1])))
  ok(spread < 0.01, `подпись не плавает относительно трека: разброс ${spread.toFixed(4)} px`)
  const b0 = await worldAt(nid, 0), b1 = await worldAt(nid, 3)
  ok(Math.hypot(b1[0] - b0[0], b1[1] - b0[1]) > 10, `подпись едет вместе с фарой: за 1 кадр видео на ${Math.hypot(b1[0] - b0[0], b1[1] - b0[1]).toFixed(1)} px`)
  // Значок Null трека на холсте — только у выделенного «Трека»: при подписи и при видео его нет
  const nullMark = () => page.locator(`[data-null="${nid}"]`).count()
  await h.select(tid)
  await h.wait(100)
  const markText = await nullMark()
  await h.select(car)
  await h.wait(100)
  const markVideo = await nullMark()
  await h.select(nid)
  await h.wait(100)
  const markTrack = await nullMark()
  ok(markText === 0 && markVideo === 0 && markTrack === 1, `значок трека: подпись ${markText}, видео ${markVideo}, «Трек» ${markTrack}`)
  // У «Трека» нет «Трансформа» (позицию ведёт расчёт) и «Опоры»
  const panel = await h.ev(() => ['Трекинг', 'Трансформ'].map((t) => !!document.querySelector(`[data-section="${t}"]`))
    .concat([!!document.querySelector('[data-track-pivot]')]))
  ok(panel.join() === 'true,false,false', `у «Трека»: «Трекинг» ${panel[0]}, «Трансформ» ${panel[1]}, «Опора» ${panel[2]}`)
  await h.shot('v3-t1-null-selected')
  await h.select(tid)
  await h.strip('v3-t1-car', [0, 3, 6, 9, 12, 15, 18, 21])

  section('«Сбросить»: посчитанное убрано, рамка на месте, подпись не прыгает; рамку на другую деталь — считается заново')
  await h.ev(() => window.__playback.seek(9 / window.__editor.getState().project.fps))
  await h.select(nid)
  await h.wait(200)
  const lightAt9 = await worldAt(nid, 9), textAt9 = await worldAt(tid, 9)
  await page.locator('[data-track-reset]').click()
  await h.wait(200)
  n = await h.clip(nid)
  const still = [await worldAt(nid, 0), await worldAt(nid, 18)].map((p) => Math.hypot(p[0] - lightAt9[0], p[1] - lightAt9[1]))
  const textJump = (await worldAt(tid, 9)).map((v, i) => Math.abs(v - textAt9[i]))
  // Ключи позиции остаются только на кадрах проекта одного кадра видео (10 к/с в проекте 24 к/с) и все в одной точке
  const keyVals = new Set(n.props.position.keys.map((k) => k.v.map((x) => x.toFixed(3)).join()))
  ok(n.tracker.samples.length === 1 && n.props.position.keys.length <= 3 && keyVals.size <= 1, `после «Сбросить»: отсчётов ${n.tracker.samples.length}, ключей позиции ${n.props.position.keys.length}, разных мест ${keyVals.size}`)
  ok(Math.max(...still) < 0.01, `Null стоит там, где была рамка на кадре 9: кадры 0 и 18 в ${Math.max(...still).toFixed(3)} px`)
  ok(Math.max(...textJump) < 0.01, `подпись на кадре 9 не прыгнула: ${Math.max(...textJump).toFixed(3)} px`)
  ok(await page.locator('[data-track-reset]').count() === 0 && (await page.locator('[data-track-status]').innerText()).includes('Поставь рамку'), 'кнопки «Сбросить» нет, подсказка «Поставь рамку»')
  await h.shot('v3-t1-reset')
  // Рамку — на заднее колесо мышью, «Весь слой»
  const wheel = [lightAt9[0] / 1080 - 0.33, lightAt9[1] / 1920 + 0.035]
  await h.drag([lightAt9[0] / 1080, lightAt9[1] / 1920], wheel)
  await h.wait(200)
  await page.locator('[data-track-run="all"]').click()
  await waitRun()
  await h.wait(200)
  s = await samples(nid, 854, 480, 0.1)
  const wheelAt9 = await worldAt(nid, 9)
  ok(s.status.length === 20 && s.status.filter((x) => x === 'good').length >= 18, `новая точка посчитана: ${s.status.filter((x) => x === 'good').length} из 20`)
  ok(Math.hypot(wheelAt9[0] - wheel[0] * 1080, wheelAt9[1] - wheel[1] * 1920) < 1.5, `трек на кадре 9 там, куда поставили рамку: ${wheelAt9.map((v) => v.toFixed(1))}`)
  await h.strip('v3-t1-reset-wheel', [0, 3, 6, 9, 12, 15, 18, 21])
  await h.undo(3)
  n = await h.clip(nid)
  ok(n.tracker.samples.filter((x) => x.q > 0).length === 20 && Math.hypot(...(await worldAt(nid, 9)).map((v, i) => v - lightAt9[i])) < 0.01, `три отмены (расчёт, рамка, сброс) возвращают трек фары: ${n.tracker.samples.length} отсчётов`)

  section('Масштаб и поворот: переключатель мышью, две рамки на проверочном видео, «Весь слой», ход расчёта, точность по закону движения')
  await h.reset([W, H])
  let vid = await h.media(path.join(FIX, 't1-track.mp4'))
  await h.select(vid)
  await h.wait(300)
  await page.locator('[data-track-point]').first().click()
  await h.wait(300)
  ok(await page.locator('[data-track-similarity]').innerText().then((t) => t.includes('приближается или поворачивается')), 'подсказка у выключенного «Масштаб и поворот»: когда он нужен')
  await page.locator('[data-track-similarity] [role=switch]').click()
  await h.wait(200)
  nid = await trackNull()
  n = await h.clip(nid)
  const p0 = n.tracker.samples[0].p
  ok(n.tracker.boxes.length === 2 && (await page.locator('[data-track-inner="1"]').count()) === 1, 'вторая рамка на холсте')
  const hint2 = await page.locator('[data-track-similarity]').innerText(), status2 = await page.locator('[data-track-status]').innerText()
  ok(hint2.includes('две детали одного объекта') && status2.includes('рамки 1 и 2') && await page.locator('[data-track-pivot]').count() === 0, `с двумя рамками: подсказка «${status2}», «Опоры» нет`)
  await h.shot('v3-t1-two-boxes')
  await h.drag(p0[1], [truth(0, 1)[0] / W, truth(0, 1)[1] / H])
  await h.drag(p0[0], [truth(0, 0)[0] / W, truth(0, 0)[1] / H])
  await h.wait(150)
  const t0 = Date.now()
  await page.locator('[data-track-run="all"]').click()
  await h.wait(450)
  const midRun = await h.ev(() => ({ run: window.__tracking.useTracking.getState().run, time: window.__editor.getState().time, stop: !!document.querySelector('[data-track-stop]'), label: !!document.querySelector('[data-track-run-label]') }))
  await h.shot('v3-t1-running')
  ok(!!midRun.run && midRun.time > 0.1 && midRun.stop && midRun.label, `во время расчёта: «Кадр ${midRun.run?.frame} из ${midRun.run?.total}», «Стоп», плейхед на ${midRun.time.toFixed(2)} с`)
  await waitRun()
  const took = (Date.now() - t0) / 1000
  ok(took < 3, `120 кадров 1280×720 с двумя рамками посчитаны за ${took.toFixed(2)} с`)
  s = await samples(nid, W, H)
  const err = [0, 1].map((j) => Array.from({ length: 120 }, (_, k) => s.places[k] ? Math.hypot(s.places[k][j][0] - truth(k, j)[0], s.places[k][j][1] - truth(k, j)[1]) : Infinity))
  const all = err.flat()
  ok(Object.keys(s.places).length === 120, `посчитаны все 120 кадров: ${Object.keys(s.places).length}`)
  ok(median(all) <= 0.0015 * W && Math.max(...all) <= 0.005 * W, `ошибка места: медиана ${median(all).toFixed(2)} px (≤ ${(0.0015 * W).toFixed(2)}), наибольшая ${Math.max(...all).toFixed(2)} px (≤ ${(0.005 * W).toFixed(1)})`)
  const head = Math.max(...all.filter((_, i) => i % 120 < 10)), tail = Math.max(...all.filter((_, i) => i % 120 >= 110))
  ok(tail <= head + 0.001 * W, `без накопления: последние 10 кадров ${tail.toFixed(2)} px, первые 10 — ${head.toFixed(2)} px`)
  // Масштаб и поворот Null по ключам против закона (относительно кадра 0, где рамки поставлены рукой)
  const sim = await h.ev(() => {
    const S = window.__editor.getState(), n = S.clips.find((c) => c.kind === 'null' && c.tracker), P = S.project, A = window.__anim
    return Array.from({ length: 120 }, (_, k) => {
      const t = k / P.fps
      return [A.vecAt(n, 'scale', t, P.fps)[0], A.vecAt(n, 'rotation', t, P.fps)[2]]
    })
  })
  const sErr = sim.map(([sc], k) => Math.abs(sc / (law.frames[k].s / law.frames[0].s) - 1) * 100)
  const rErr = sim.map(([, r], k) => Math.abs(r - (law.frames[k].r - law.frames[0].r)))
  ok(Math.max(...sErr) <= 1 && Math.max(...rErr) <= 0.5, `масштаб ±${Math.max(...sErr).toFixed(2)}% (≤ 1%), поворот ±${Math.max(...rErr).toFixed(2)}° (≤ 0,5°)`)
  // Масштаб и поворот не дрожат сильнее положения: вторая разность ряда против той же у закона, в пикселях на базе между рамками
  const base = Math.hypot(truth(0, 1)[0] - truth(0, 0)[0], truth(0, 1)[1] - truth(0, 0)[1])
  const jit = (a) => Math.max(...a.slice(2).map((v, i) => Math.abs(v - 2 * a[i + 1] + a[i])))
  const posJit = jit(err[0]), simJit = Math.max(jit(sErr.map((v) => v / 100 * base)), jit(rErr.map((v) => v * Math.PI / 180 * base)))
  ok(simJit <= Math.max(0.6, posJit * 1.5), `дрожь масштаба и поворота ${simJit.toFixed(2)} px на базе ${base.toFixed(0)} px, положения — ${posJit.toFixed(2)} px`)
  // «Сгладить трек» 100%: дрожь Null меньше, а от правды он не отстаёт (сглаживание симметричное). Проба без шага истории
  const [raw, sm] = await h.ev((nid) => {
    const E = window.__editor, S0 = E.getState(), P = S0.project, keep = S0.clips
    const path = () => Array.from({ length: 120 }, (_, k) => {
      const S = E.getState(), m = window.__transform.worldMat4(S.clips, S.clips.find((c) => c.id === nid), k / P.fps, P.fps, P)
      return [m[12], m[13]]
    })
    const raw = path()
    window.__tracking.setTrackOptions(nid, { smooth: 1 })
    const sm = path()
    E.setState({ clips: keep })
    return [raw, sm]
  }, nid)
  const pivotErr = (path) => Math.max(...path.map((p, k) => Math.hypot(p[0] - (truth(k, 0)[0] + truth(k, 1)[0]) / 2, p[1] - (truth(k, 0)[1] + truth(k, 1)[1]) / 2)))
  const jit2 = (path) => median(path.slice(2).map((p, i) => Math.hypot(p[0] - 2 * path[i + 1][0] + path[i][0], p[1] - 2 * path[i + 1][1] + path[i][1])))
  ok(pivotErr(sm) <= 0.005 * W && jit2(sm) < jit2(raw), `сглаживание 100%: от правды до ${pivotErr(sm).toFixed(2)} px (без — ${pivotErr(raw).toFixed(2)}), дрожь ${jit2(raw).toFixed(3)} → ${jit2(sm).toFixed(3)} px`)
  // Рамка-фигура над деталью 1, прикрепляется из списка
  await h.ev(() => window.__playback.seek(0))
  const fid = await h.shape([1, 0.85, 0.2, 0], [150, 150], { strokeWidth: 8, stroke: [1, 0.85, 0.2, 1], position: [truth(0, 0)[0], truth(0, 0)[1], 0], radius: 18 })
  await h.select(vid)
  await h.wait(250)
  await page.locator('select[data-track-attach]').selectOption(fid)
  await h.wait(200)
  ok((await h.clip(fid)).link === nid, '«Прикрепить слой» из списка: фигура едет за треком')
  const pivot = (k) => [(truth(k, 0)[0] + truth(k, 1)[0]) / 2, (truth(k, 0)[1] + truth(k, 1)[1]) / 2]
  // Опора — середина рамок: фигура над деталью 1 там, где её поставили относительно середины, по закону подобия
  const expect = (k) => {
    const sc = law.frames[k].s / law.frames[0].s, a = (law.frames[k].r - law.frames[0].r) * Math.PI / 180
    const d = [truth(0, 0)[0] - pivot(0)[0], truth(0, 0)[1] - pivot(0)[1]]
    return [pivot(k)[0] + sc * (Math.cos(a) * d[0] - Math.sin(a) * d[1]), pivot(k)[1] + sc * (Math.sin(a) * d[0] + Math.cos(a) * d[1])]
  }
  for (const k of [20, 60, 100]) {
    const p = await worldAt(fid, k), e = expect(k), d = Math.hypot(p[0] - e[0], p[1] - e[1]), dd = Math.hypot(p[0] - truth(k, 0)[0], p[1] - truth(k, 0)[1])
    ok(d <= 0.005 * W && dd <= 0.005 * W, `кадр ${k}: фигура над деталью ±${dd.toFixed(2)} px (≤ ${(0.005 * W).toFixed(1)})`)
  }
  await h.select(fid)
  await h.strip('v3-t1-similarity', [0, 17, 34, 51, 68, 85, 102, 119])
  // Видео уменьшено вдвое и сдвинуто: Null в координатах видео, фигура остаётся на детали
  await h.ev(({ vid, W, H }) => {
    const S = window.__editor.getState(), c = S.clips.find((c) => c.id === vid)
    S.updateClip(vid, { props: { ...c.props, scale: { v: [0.5, 0.5, 1], keys: [] }, position: { v: [W * 0.4, H * 0.45, 0], keys: [] } } })
  }, { vid, W, H })
  for (const k of [20, 60, 100]) {
    const e = await worldAt(vid, k, [truth(k, 0)[0] - W / 2, truth(k, 0)[1] - H / 2, 0])
    const e2 = expect(k), off = await worldAt(vid, k, [e2[0] - W / 2, e2[1] - H / 2, 0])
    const p = await worldAt(fid, k), d = Math.hypot(p[0] - off[0], p[1] - off[1]), dd = Math.hypot(p[0] - e[0], p[1] - e[1])
    ok(d <= 0.005 * W && dd <= 0.005 * W, `видео 50% и сдвинуто, кадр ${k}: фигура над деталью ±${dd.toFixed(2)} px`)
  }
  await h.undo()
  ok(!!(await h.clip(nid)) && (await h.clip(fid)).link === nid, 'отмена: видео на месте, привязка осталась')
  await h.undo()
  ok((await h.clip(fid)).link === null && !!(await h.clip(nid)), 'отмена одним шагом снимает привязку фигуры')
  await h.undo()
  ok(!(await h.clip(fid)), 'отмена убирает фигуру')
  const before = (await h.clip(nid)).tracker.samples.length
  await h.undo()
  const after = await h.clip(nid)
  ok(before === 120 && after.tracker.samples.length <= 1 && after.props.position.keys.length <= 1, `отмена одним шагом убирает весь расчёт: отсчётов ${before} → ${after.tracker.samples.length}, ключей позиции ${after.props.position.keys.length}`)

  section('«Стоп» через 0,3 с: расчёт останавливается сразу, ключи — только посчитанные')
  await h.ev(() => window.__playback.seek(0))
  await h.select(vid)
  await h.wait(200)
  // Пересчёт с кадра 0 вперёд
  await page.locator('[data-track-run="fwd"]').click()
  await h.wait(300)
  const stopAt = await h.ev(() => performance.now())
  await page.locator('[data-track-stop]').click()
  const stopped = await h.ev((stopAt) => ({ ms: performance.now() - stopAt, run: window.__tracking.useTracking.getState().run }), stopAt)
  const c1 = await h.clip(nid)
  await h.wait(500)
  const c2 = await h.clip(nid)
  const good = c1.tracker.samples.filter((x) => x.q > 0).length
  ok(!stopped.run && stopped.ms < 200, `остановился через ${stopped.ms.toFixed(0)} мс после «Стоп»`)
  ok(c2.tracker.samples.length === c1.tracker.samples.length && good > 1 && good < 120, `после «Стоп» расчёт не идёт: отсчётов ${c1.tracker.samples.length} → ${c2.tracker.samples.length}, посчитано ${good}`)
  ok(c2.props.position.keys.length > 0 && c2.props.position.keys.length <= good, `ключей позиции ${c2.props.position.keys.length} — не больше посчитанных кадров ${good}`)

  section('Закрытие детали: проход стоит на кадре 50, рамку на кадре 62 мышью, «Вперёд» — трек дальше от исправленного')
  await h.reset([W, H])
  vid = await h.media(path.join(FIX, 't1-track-cover.mp4'))
  await h.select(vid)
  await h.wait(300)
  await page.locator('[data-track-point]').first().click()
  await h.wait(300)
  nid = await trackNull()
  await h.drag([0.5, 0.5], [truth(0, 0)[0] / W, truth(0, 0)[1] / H])
  await page.locator('[data-track-run="fwd"]').click()
  await waitRun()
  s = await samples(nid, W, H)
  const lostAt = s.status.indexOf('lost')
  ok(lostAt === 50 && s.status.slice(0, 50).every((x) => x === 'good'), `проход остановился: потерян кадр ${lostAt}, до него всё посчитано`)
  const end = await h.ev(() => Math.round(window.__editor.getState().time * 30))
  ok(end >= 49 && end <= 50, `плейхед на последнем посчитанном: кадр ${end}`)
  await h.ev(() => window.__playback.seek(62 / 30 + 1e-4))
  await h.wait(250)
  const hold = await h.ev((nid) => {
    const S = window.__editor.getState(), n = S.clips.find((c) => c.id === nid)
    return window.__tracking.boxesAt(n.tracker, 62 / 30)
  }, nid)
  ok(hold.hold, 'на кадре 62 рамка показана на последнем месте (держится)')
  await h.drag(hold.p[0], [truth(62, 0)[0] / W, truth(62, 0)[1] / H])
  await page.locator('[data-track-run="fwd"]').click()
  await waitRun()
  s = await samples(nid, W, H)
  const lostList = s.status.map((x, i) => x === 'lost' ? i : -1).filter((i) => i >= 0)
  ok(lostList.length === 12 && lostList[0] === 50 && lostList.at(-1) === 61, `потеряны кадры ${lostList[0]}–${lostList.at(-1)} (${lostList.length})`)
  const fixErr = Array.from({ length: 58 }, (_, i) => i + 62).map((k) => s.places[k] ? Math.hypot(s.places[k][0][0] - truth(k, 0)[0], s.places[k][0][1] - truth(k, 0)[1]) : Infinity)
  ok(median(fixErr) <= 0.0015 * W && Math.max(...fixErr) <= 0.005 * W, `после правки кадры 62–119: медиана ${median(fixErr).toFixed(2)} px, наибольшая ${Math.max(...fixErr).toFixed(2)} px`)
  // На потерянных кадрах Null держит последнее верное место
  const lastGood = await worldAt(nid, 49)
  const drift = Math.max(...await Promise.all(lostList.map(async (k) => { const p = await worldAt(nid, k); return Math.hypot(p[0] - lastGood[0], p[1] - lastGood[1]) })))
  ok(drift <= 0.02 * W, `на кадрах 50–61 трек не уходит от последнего верного места: до ${drift.toFixed(2)} px (≤ ${(0.02 * W).toFixed(1)})`)
  ok(await page.locator('[data-track-dot="lost"]').count() === 12, `на траектории 12 пустых точек: ${await page.locator('[data-track-dot="lost"]').count()}`)
  await h.ev(() => window.__playback.seek(56 / 30))
  await h.wait(250)
  await h.shot('v3-t1-fix')

  section('Отмена «Отследить точку», перезагрузка')
  await h.select(vid)
  const fid2 = await h.shape([0.2, 0.8, 1, 1], [80, 80])
  await h.ev(({ fid2, nid }) => window.__tracking.attachToTrack(nid, [fid2]), { fid2, nid })
  await h.reloadKeeps(60)
  await h.reset([W, H])
  vid = await h.media(path.join(FIX, 't1-track.mp4'))
  await h.select(vid)
  await h.wait(300)
  await page.locator('[data-track-point]').first().click()
  await h.wait(300)
  ok(!!(await trackNull()), 'Null «Трек» создан')
  await h.undo()
  ok(!(await trackNull()), 'одна отмена убирает Null «Трек»')
})
