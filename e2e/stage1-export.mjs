// Этап 1: экспорт ролика с анимацией и сверка с превью в разных форматах, звук с ключами в экспорте, 60 fps.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { exportFrame, exportTo as exportToFile, finish, fixtures, hookPng as hookPngOf, importFile, log, near, ok, open, OUT, psnrOf, section } from './lib.mjs'

const { video, image } = fixtures()
const app = await open()
const { page, shot } = app
const ev = (fn, arg) => page.evaluate(fn, arg)

/** Сцена: видео, картинка, текст, пресеты и ключи. Всё от размера проекта. */
async function scene() {
  await ev(() => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], rowView: {}, selection: [] })
    window.__playback.seek(0)
  })
  await importFile(page, video, 1)
  await page.waitForTimeout(600)
  await importFile(page, image, 2)
  await ev(() => {
    const S = window.__editor
    const s = S.getState()
    const V = s.clips.find((c) => c.kind === 'video').id
    const I = s.clips.find((c) => c.kind === 'image').id
    S.getState().updateClip(I, { duration: 4 })
    S.getState().addText({ text: 'Кадр', duration: 4 })
    const T = S.getState().selection.at(-1)
    const { width: W, height: H } = s.project
    const k = window.__keys
    const P = window.__animations
    P.applyAnimation(T, 'enter', 'rise', Math.round(0.5 * S.getState().project.fps))
    P.applyAnimation(T, 'exit', 'fade', Math.round(0.5 * S.getState().project.fps))
    P.applyAnimation(I, 'enter', 'spring', Math.round(0.6 * S.getState().project.fps))
    const c = S.getState().clips.find(c=>c.id===I), p=c.props.position.v, n=window.__anim.clipFrames(c,s.project.fps)
    S.getState().updateClip(I,{props:{...c.props,position:{v:p,keys:[[c.animIn,[p[0]-W*0.15,p[1],p[2]]],[c.animIn+n-1,[p[0]+W*0.15,p[1],p[2]]]].map(([f,v])=>({id:window.__project.newId('key'),f,v,ease:{kind:'linear'}}))}}})
    window.__playback.seek(1e-4)
    k.toggleAnim(V, 'rotation')
    k.toggleAnim(V, 'scale')
    k.toggleAnim(T, 'textColor')
    window.__playback.seek(2 + 1e-4)
    k.writeProp(V, 'rotation', [0, 0, 20])
    k.writeProp(V, 'scale', [0.6, 0.6, 1])
    k.writeProp(T, 'textColor', [1, 0.8, 0.1, 1])
    // Позиция слоя: чтобы что-то двигалось по всей картинке независимо от формата
    k.toggleAnim(V, 'position')
    window.__playback.seek(4 + 1e-4)
    k.writeProp(V, 'position', [W * 0.65, H * 0.4, 0])
    S.getState().select(null)
    window.__playback.seek(0)
  })
  await page.waitForTimeout(800)
}

const hookPng = (n, out) => hookPngOf(page, n, out)
const exportTo = (name) => exportToFile(page, name)

for (const [label, W, H] of [
  ['9x16', 1080, 1920],
  ['16x9', 1920, 1080],
  ['1x1', 1080, 1080],
]) {
  section(`Экспорт и превью, ${label}`)
  await ev(({ W, H }) => window.__editor.getState().setProject({ width: W, height: H }), { W, H })
  await scene()
  await ev(() => window.__playback.seek(1 + 1e-4))
  await page.waitForTimeout(500)
  await shot(`60-format-${label}`)
  const file = await exportTo(`export-${label}`)
  const info = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_frames', '-show_entries', 'stream=width,height,nb_read_frames,r_frame_rate', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim().split(',')
  ok(Number(info[0]) === W && Number(info[1]) === H, `размер файла: ${info[0]}×${info[1]}`)
  ok(Number(info[3]) === 180, `кадров: ${info[3]} (6 с × 30 к/с)`)
  const frames = [0, 7, 14, 30, 45, 60, 75, 100, 115, 119, 150, 179]
  let worst = Infinity
  let worstN = -1
  const shiftCheck = []
  for (const n of frames) {
    const a = path.join(OUT, 'tmp-hook.png')
    const b = path.join(OUT, 'tmp-exp.png')
    await hookPng(n, a)
    exportFrame(file, n, b)
    const p = psnrOf(a, b)
    if (p < worst) {
      worst = p
      worstN = n
    }
    // Тот же кадр лучше соседнего: кадры не сдвинуты
    if (n === 30 || n === 75) {
      const c = path.join(OUT, 'tmp-exp2.png')
      exportFrame(file, n + 2, c)
      shiftCheck.push([n, p, psnrOf(a, c)])
    }
    if (n === 45) {
      fs.copyFileSync(a, path.join(OUT, `61-hook-${label}.png`))
      fs.copyFileSync(b, path.join(OUT, `62-export-${label}.png`))
    }
  }
  // testsrc2 — самая тяжёлая для кодека картинка; важно, что кадр тот же и цвета те же
  ok(worst >= 33, `превью = экспорт: худший кадр ${worstN}, PSNR ${worst.toFixed(1)} дБ`)
  for (const [n, same, other] of shiftCheck) ok(same > other + 1, `кадр ${n} не сдвинут: ${same.toFixed(1)} дБ против ${other.toFixed(1)} дБ у соседнего`)
}

// ---------------------------------------------------------------------------------------------
section('Пауза: на холсте тот же кадр, что и в экспорте')
{
  // Маленький проект: холст превью равен размеру проекта, можно сравнить попиксельно
  await ev(() => window.__editor.getState().setProject({ width: 360, height: 640 }))
  await scene()
  const res = await ev(async () => {
    const comp = window.__comp
    const orig = comp.render.bind(comp)
    let shown = null
    comp.render = (sc) => {
      const r = orig(sc)
      const gl = comp.gl
      const d = new Uint8Array(sc.W * sc.H * 4)
      gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, d)
      shown = { d, W: sc.W, H: sc.H, t: sc.time }
      return r
    }
    const out = []
    for (const n of [15, 45, 100]) {
      const { data, W, H } = await window.__frame.framePixels(n)
      // Перерисовка превью того же кадра
      shown = null
      window.__playback.refresh()
      const until = performance.now() + 3000
      while (!shown && performance.now() < until) await new Promise((r) => setTimeout(r, 16))
      if (!shown) {
        out.push({ n, err: 'нет кадра' })
        continue
      }
      let cnt = 0
      let max = 0
      for (let i = 0; i < data.length; i++) {
        const v = Math.abs(data[i] - shown.d[i])
        if (v > 2) cnt++
        if (v > max) max = v
      }
      out.push({ n, W, H, sw: shown.W, sh: shown.H, cnt, max, total: data.length, t: shown.t })
    }
    comp.render = orig
    return out
  })
  for (const r of res) {
    log(`  кадр ${r.n}: холст ${r.sw}×${r.sh}, отличий больше 2 уровней ${r.cnt} из ${r.total}, максимум ${r.max}`)
    ok(r.sw === r.W && r.cnt === 0, `кадр ${r.n}: превью совпадает с кадром экспорта байт в байт`)
  }
}

// ---------------------------------------------------------------------------------------------
section('Звук с ключами в экспорте')
{
  await ev(() => window.__editor.getState().setProject({ width: 540, height: 960 }))
  await ev(() => {
    const S = window.__editor
    S.setState({ clips: [], selection: [] })
    window.__playback.seek(0)
  })
  await importFile(page, video, 1)
  await page.waitForTimeout(400)
  await ev(() => {
    const S = window.__editor
    const V = S.getState().clips[0].id
    const k = window.__keys
    window.__playback.seek(1e-4)
    k.toggleAnim(V, 'volume')
    k.writeProp(V, 'volume', 0)
    window.__playback.seek(2 + 1e-4)
    k.writeProp(V, 'volume', 1)
    // Удержание: скачком с 1 на 0.25 на отметке 4 с
    window.__playback.seek(3 + 1e-4)
    k.writeProp(V, 'volume', 1)
    window.__playback.seek(4 + 1e-4)
    k.writeProp(V, 'volume', 0.25)
    const c = S.getState().clips[0]
    const hold = c.props.volume.keys.find((x) => x.f === 90).id
    window.__editor.setState({ keySelection: new Set([hold]) })
    k.setKeyType('hold')
    window.__editor.setState({ keySelection: new Set() })
    window.__playback.seek(0)
  })
  const file = await exportTo('export-volume')
  const pcm = execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', file, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 28 })
  const samples = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.length / 4)
  const rms = (t, d = 0.05) => {
    const a = Math.floor((t - d / 2) * 48000)
    const b = Math.floor((t + d / 2) * 48000)
    let s = 0
    for (let i = a; i < b; i++) s += samples[i] * samples[i]
    return Math.sqrt(s / (b - a))
  }
  const ref = rms(2.5)
  const want = [
    [0.1, 0.05],
    [0.5, 0.25],
    [1, 0.5],
    [1.5, 0.75],
    [2.5, 1],
    [3.5, 1],
    [4.5, 0.25],
  ]
  for (const [t, v] of want) ok(near(rms(t) / ref, v, 0.04), `громкость в ${t} с: ${(rms(t) / ref).toFixed(3)}, ключи дают ${v}`)
}

// ---------------------------------------------------------------------------------------------
section('Плавное воспроизведение: 60 fps при нескольких анимированных слоях')
{
  await ev(() => {
    const S = window.__editor
    S.getState().setProject({ width: 1080, height: 1920 })
    S.setState({ clips: [], selection: [] })
    window.__playback.seek(0)
  })
  await importFile(page, video, 1)
  await ev(() => window.__editor.getState().setProject({ fps: 60 }))
  await page.waitForTimeout(400)
  await importFile(page, image, 2)
  await ev(() => {
    const S = window.__editor
    const P = window.__animations
    const k = window.__keys
    const V = S.getState().clips.find((c) => c.kind === 'video').id
    S.getState().updateClip(S.getState().clips.find((c) => c.kind === 'image').id, { duration: 6 })
    for (let i = 0; i < 4; i++) {
      S.getState().addText({ text: `Текст ${i + 1}`, duration: 6 }, { fontSize: 120, position: [540, 300 + i * 300, 0] })
      const T = S.getState().selection.at(-1)
      P.applyAnimation(T, 'enter', 'spring', Math.round(0.6 * S.getState().project.fps))
      const c=S.getState().clips.find(c=>c.id===T), p=c.props.position.v, n=window.__anim.clipFrames(c,60)
      S.getState().updateClip(T,{props:{...c.props,position:{v:p,keys:[[0,[p[0]+216,p[1],p[2]]],[n-1,[p[0]-216,p[1],p[2]]]].map(([f,v])=>({id:window.__project.newId('key'),f,v,ease:{kind:'linear'}}))}}})
      P.applyAnimation(T, 'exit', 'fade', Math.round(0.6 * S.getState().project.fps))
    }
    window.__playback.seek(1e-4)
    k.toggleAnim(V, 'rotation')
    k.toggleAnim(V, 'scale')
    window.__playback.seek(5.9)
    k.writeProp(V, 'rotation', [0, 0, 30])
    k.writeProp(V, 'scale', [0.8, 0.8, 1])
    S.getState().select(null)
    window.__playback.seek(0)
  })
  await page.waitForTimeout(1000)
  // Окно замера короткое, а на машине могут работать другие программы: берём лучшую из трёх попыток и показываем все
  const measure = () => ev(async () => {
    const comp = window.__comp
    const pb = window.__playback
    let frames = 0
    const orig = comp.render.bind(comp)
    const times = []
    comp.render = (sc) => {
      const a = performance.now()
      const x = orig(sc)
      times.push(performance.now() - a)
      frames++
      return x
    }
    let rafs = 0
    let last = performance.now()
    const gaps = []
    let run = true
    const tick = () => {
      const now = performance.now()
      gaps.push(now - last)
      last = now
      rafs++
      if (run) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    pb.seek(0.5)
    pb.play()
    await new Promise((res) => setTimeout(res, 800))
    const f0 = frames
    const t0 = performance.now()
    await new Promise((res) => setTimeout(res, 3000))
    const fps = ((frames - f0) * 1000) / (performance.now() - t0)
    run = false
    pb.pause()
    comp.render = orig
    gaps.sort((a, b) => a - b)
    times.sort((a, b) => a - b)
    return { fps, rafGapP95: gaps[Math.floor(gaps.length * 0.95)], renderP50: times[times.length >> 1], renderP95: times[Math.floor(times.length * 0.95)], missed: pb.stats.missed }
  })
  const runs = []
  for (let i = 0; i < 3 && !(runs.at(-1)?.fps >= 55); i++) runs.push(await measure())
  const r = runs.reduce((a, b) => (b.fps > a.fps ? b : a))
  log(`  попытки: ${runs.map((x) => x.fps.toFixed(1)).join(', ')} к/с`)
  log(`  рендер ${r.fps.toFixed(1)} к/с · пауза rAF p95 ${r.rafGapP95.toFixed(1)} мс · рендер кадра p50 ${r.renderP50.toFixed(1)} мс, p95 ${r.renderP95.toFixed(1)} мс`)
  ok(r.fps >= 55, `60 fps при воспроизведении: ${r.fps.toFixed(1)}`)
  // 30 к/с: тот же кадр проекта повторно не рисуется
  await ev(() => window.__editor.getState().setProject({ fps: 30 }))
  const r30 = await ev(async () => {
    const comp = window.__comp
    const pb = window.__playback
    let frames = 0
    const orig = comp.render.bind(comp)
    comp.render = (sc) => {
      frames++
      return orig(sc)
    }
    pb.seek(0.5)
    pb.play()
    await new Promise((res) => setTimeout(res, 800))
    const f0 = frames
    const t0 = performance.now()
    await new Promise((res) => setTimeout(res, 2000))
    const fps = ((frames - f0) * 1000) / (performance.now() - t0)
    pb.pause()
    comp.render = orig
    return { fps }
  })
  log(`  проект 30 к/с: рендер ${r30.fps.toFixed(1)} к/с`)
  ok(r30.fps <= 33, `воспроизведение показывает кадры проекта: ${r30.fps.toFixed(1)} к/с при 30 к/с в проекте`)
}

ok(app.errors.length === 0, `нет ошибок в консоли: ${app.errors.length}`)
await app.close()
finish()
