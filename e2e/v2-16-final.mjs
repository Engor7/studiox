// Финал: независимые запуски Chrome, тени на наклонной плоскости и старт без звука.
import fs from 'node:fs'
import path from 'node:path'
import { finish, fixtures, hookPng, importFile, ok, open, OUT, section } from './lib.mjs'

/**
 * Сравнение кадров тени. Допуск ±1 уровень на 8 пикселей: повторная отрисовка того же кадра у края тени
 * меняет 1–3 почти чёрных пикселя на 1 уровень из 255 (0↔1, источник не найден; допуск принят пользователем 2026-11-16).
 * Больше 1 уровня или больше 8 пикселей — провал: так выглядели прежние чёрные точки.
 */
const compare = (a, b) => {
  let off = 0, worst = 0
  for (let i = 0; i < a.length; i += 4) {
    let d = 0
    for (let k = 0; k < 4; k++) d = Math.max(d, Math.abs(a[i + k] - b[i + k]))
    if (d) { off++; worst = Math.max(worst, d) }
  }
  return { off, worst, same: worst <= 1 && off <= 8 }
}

const frames = []
for (let run = 0; run < 2; run++) {
  const app = await open({ viewport: { width: 1512, height: 1100 } })
  const { page } = app
  const ev = (fn, arg) => page.evaluate(fn, arg)
  await ev(() => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], selection: [], range: null })
    S.getState().setProject({ width: 1080, height: 1920, quality: 1, fps: 30, background: '#000000' })
  })
  await importFile(page, fixtures().image, 1)
  await ev(() => {
    const S = window.__editor, P = window.__project, s = S.getState(), c = s.clips[0]
    s.updateClip(c.id, { duration: 1, material: { ...c.material, receivesShadow: true, castsShadow: true } })
    window.__keys.writeProp(c.id, 'position', [324, 576, 100])
    window.__keys.writeProp(c.id, 'rotation', [10, 25, 12])
    s.addClip(P.newLightClip(s.project, 0, 'spot', { duration: 1, castShadow: true }, { position: [216, 192, -900], target: [540, 960, 200], coneAngle: 70, shadowSoft: 8 }))
    s.select(null)
  })
  const pixels = () => ev(async () => {
    const { data } = await window.__frame.framePixels(0)
    let raw = ''
    for (let i = 0; i < data.length; i += 0x8000) raw += String.fromCharCode(...data.subarray(i, i + 0x8000))
    return btoa(raw)
  })
  section(`Тени: отдельный Chrome ${run + 1}`)
  const a = Buffer.from(await pixels(), 'base64')
  let b = a, repeat = { off: 0, worst: 0, same: true }
  for (let i = 0; i < 5; i++) {
    const next = Buffer.from(await pixels(), 'base64'), r = compare(a, next)
    if (r.off >= repeat.off) { repeat = { ...r, same: repeat.same && r.same }; b = next } else repeat.same &&= r.same
  }
  ok(repeat.same, `пять повторов того же кадра совпадают (±1 уровень, не больше 8 пикселей): пикселей ${repeat.off}, наибольшее ${repeat.worst}`)
  fs.writeFileSync(path.join(OUT, `v2-16-shadow-${run}-repeat.rgba`), b)
  let holes = 0
  for (let y = 1; y < 1919; y++) for (let x = 1; x < 1079; x++) {
    const p = (y * 1080 + x) * 4
    if (a[p] + a[p + 1] + a[p + 2]) continue
    if ([-1080, 1080, -1, 1].every(d => { const q = p + d * 4; return a[q] + a[q + 1] + a[q + 2] > 90 })) holes++
  }
  ok(holes === 0, `внутри освещённой поверхности нет отдельных чёрных пикселей: ${holes}`)
  frames.push(a)
  fs.writeFileSync(path.join(OUT, `v2-16-shadow-${run}.rgba`), a)
  await hookPng(page, 0, path.join(OUT, `v2-16-shadow-${run}.png`))
  await app.shot(`v2-16-shadow-ui-${run}`)
  if (!run) {
    section('Старт Play без звука при незагруженных AudioWorklet')
    // Загрузка эффектов ещё не закончилась: фигура без звука не должна её ждать.
    await ev(() => window.__playback.ensureAudio())
    await page.waitForFunction(() => window.__playback.workletsDone)
    await ev(() => {
      const S = window.__editor
      S.setState({ clips: [], selection: [] })
      S.getState().addClip(window.__project.newShapeClip(S.getState().project, 0, { duration: 3 }))
      window.__playback.workletsDone = false
      window.__playback.play()
    })
    await page.waitForTimeout(400)
    const time = await ev(() => { const t = window.__editor.getState().time; window.__playback.pause(); window.__playback.workletsDone = true; return t })
    ok(time > 0.2, `за 400 мс проиграно больше 0,2 с: ${time.toFixed(3)}`)
    await importFile(page, fixtures().video, 2)
    await ev(() => {
      const S = window.__editor, c = S.getState().clips.find(c => c.kind === 'video')
      S.getState().updateClip(c.id, { muted: true, duration: 3 })
      window.__playback.workletsDone = false
      window.__playback.seek(0); window.__playback.play()
    })
    await page.waitForTimeout(400)
    ok(await ev(() => window.__editor.getState().time > .2 && window.__playback.engine.audio.size === 0), 'выключенный звук видео тоже не ждёт AudioWorklet')
    const late = await ev(async () => {
      const S = window.__editor, P = window.__playback, times = []
      const stop = S.subscribe((s, p) => { if (s.playing && s.time !== p.time) times.push(s.time - p.time) })
      P.workletsDone = true
      const c = S.getState().clips.find(c => c.kind === 'video')
      S.getState().updateClip(c.id, { muted: false })
      let peak = 0
      const until = performance.now() + 700
      while (performance.now() < until) { peak = Math.max(peak, ...P.levels()); await new Promise(r => requestAnimationFrame(r)) }
      const audio = P.engine.audio.size, base = P.engine.base
      P.pause(); stop()
      return { peak, audio, base, backward: times.some(d => d < -1e-6) }
    })
    ok(late.audio === 1 && late.base !== null && late.peak > .01 && !late.backward, `звук включается в тихом просмотре, часы не прыгают назад: ${JSON.stringify(late)}`)
  }
  ok(app.errors.length === 0, 'нет ошибок консоли')
  await app.close()
}
let black = 0
for (let i = 0; i < frames[0].length; i += 4) {
  if (frames[0][i] + frames[0][i + 1] + frames[0][i + 2] === 0 && frames[1][i] + frames[1][i + 1] + frames[1][i + 2] > 30) black++
}
const across = compare(frames[0], frames[1])
ok(across.same && black === 0, `между запусками кадр совпадает (±1 уровень, не больше 8 пикселей): пикселей ${across.off}, наибольшее ${across.worst}, чёрных точек ${black}`)
finish()
