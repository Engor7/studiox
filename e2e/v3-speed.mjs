/// Скорость видео и звука: раздел «Скорость», ⌥ + край клипа, меню. Кадр в момент t — кадр файла srcIn + t·скорость,
/// звук под ним — тот же момент и с тем же тоном, экспорт — то же самое; соседи, ключи, отделённый звук, составной клип и субтитры.
/// Файл проверки: серый кадра N — 16 + N, писк 1 кГц в начале каждой секунды. Запуск: node e2e/v3-speed.mjs | tail -80
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { exportTo } from './lib.mjs'
import { FIX, ok, OUT, section, smoke } from './smoke.mjs'

const FILE = path.join(FIX, 'speed-sync.mp4'), TONE = path.join(FIX, 'speed-tone.wav'), FAST = path.join(FIX, 'speed-60.mp4')
const ff = (...a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a])
if (!fs.existsSync(FILE)) ff('-f', 'lavfi', '-i', 'color=black:size=320x180:rate=30:duration=6,format=gray,geq=lum=16+N', '-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*1000*t)*lt(mod(t,1),0.1)*gte(t,1)':s=48000:d=6", '-c:v', 'libx264', '-crf', '4', '-pix_fmt', 'yuv420p', '-color_range', 'pc', '-g', '30', '-c:a', 'aac', '-b:a', '192k', FILE)
if (!fs.existsSync(TONE)) ff('-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=6', '-af', 'volume=4', TONE)
if (!fs.existsSync(FAST)) ff('-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=60:duration=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', FAST)

const FPS = 30
const near = (a, b, eps) => Math.abs(a - b) <= eps
/** Моно 48 кГц из файла экспорта */
const pcm = (file) => {
  const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', file, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 28 })
  return new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4)
}
/** Начала писков, с */
const beeps = (x, hold = 0.16, level = 0.1) => {
  const out = []
  for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > level) { out.push(i / 48000); i += 48000 * hold }
  return out
}
/** Частота на отрезке [a, b) с: переходы через ноль */
const pitch = (x, a, b) => {
  let first = 0, last = 0, n = -1
  for (let i = Math.round(a * 48000) + 1; i < b * 48000; i++) if (x[i - 1] < 0 && x[i] >= 0) { const t = i - x[i] / (x[i] - x[i - 1]); if (n < 0) first = t; last = t; n++ }
  return (n / (last - first)) * 48000
}

await smoke(async (h) => {
  const { page, ev } = h
  const clips = () => ev(() => JSON.parse(JSON.stringify(window.__editor.getState().clips)))
  const json = () => ev(() => JSON.stringify(window.__editor.getState().clips))
  const frames = async (id) => { const c = await h.clip(id); return { start: Math.round(c.start * FPS), n: Math.round(c.duration * FPS), end: Math.round((c.start + c.duration) * FPS), speed: c.speed ?? 1 } }
  /** Кадр файла, который виден в кадре проекта n */
  const shown = async (n) => { await h.snap('_v', n); return (await h.px('_v', 0.5, 0.5))[0] - 16 }
  const panel = page.locator('[data-speed]')
  const preset = async (v) => { await page.locator(`section:has([data-speed]) [data-value="${v}"]`).click(); await h.wait() }
  const edge = async (id, side, dx, mods = ['Alt'], shot = null) => {
    const b = await page.locator(`[data-clip="${id}"]`).boundingBox()
    const x = side === 'end' ? b.x + b.width - 3 : b.x + 3, y = b.y + b.height / 2
    for (const m of mods) await page.keyboard.down(m)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y, { steps: 10 })
    if (shot) await h.shot(shot)
    await page.mouse.up()
    for (const m of mods) await page.keyboard.up(m)
    await h.wait()
  }
  const fresh = async (file = FILE) => { await h.reset([320, 180], FPS); const id = await h.media(file); await ev((fps) => window.__editor.getState().setProject({ fps }), FPS); await h.select(id); await h.wait(); return id }

  section('Панель: кадры идут по формуле')
  let id = await fresh()
  const base = await json()
  ok(await panel.isVisible() && await shown(40) === 40, 'раздел «Скорость» у видео, файл читается: в кадре 40 — кадр 40')
  await preset(2)
  let f = await frames(id)
  ok(f.n === 90 && f.speed === 2, `2×: ${f.n} кадров вместо 180`)
  let got = []
  for (const n of [0, 1, 10, 45, 89]) got.push(await shown(n))
  ok(got.every((v, i) => near(v, [0, 2, 20, 90, 178][i], 1)), `2×: кадры файла ${got.join(', ')} — ждали 0, 2, 20, 90, 178`)
  await h.shot('v3-speed-2x')
  await h.undo()
  ok(await json() === base, 'отмена — один шаг, клип как был')
  await h.select(id)
  await preset(0.5)
  f = await frames(id)
  got = []
  for (const n of [0, 1, 2, 11, 181, 359]) got.push(await shown(n))
  ok(f.n === 360 && got.every((v, i) => near(v, [0, 0, 1, 5, 90, 179][i], 1)), `0,5×: ${f.n} кадров, кадры файла ${got.join(', ')} — ждали 0, 0, 1, 5, 90, 179`)
  ok((await page.locator('[data-speed-hint]').innerText()).includes('30 к/с'), 'у файла 30 к/с подсказка: кадры повторяются')
  await h.shot('v3-speed-05x')
  await preset(1)
  ok(await json() === base, 'назад на 1× — клип в точности прежний')

  section('Панель: ползунок, число, длина')
  const box = await panel.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  for (const k of [0.6, 0.7, 0.9, 0.3, 0.72]) await page.mouse.move(box.x + box.width * k, box.y + box.height / 2, { steps: 4 })
  await page.mouse.up()
  await h.wait()
  f = await frames(id)
  ok(f.speed > 2.4 && f.speed < 3.2 && f.n === Math.floor(180 / f.speed + 1e-4), `ползунок: ${f.speed}×, ${f.n} кадров`)
  await h.undo()
  ok(await json() === base, 'весь жест ползунка — один шаг отмены')
  await h.select(id)
  await page.locator('[data-speed-value] [data-numfield]').click()
  await page.keyboard.type('1,25')
  await page.keyboard.press('Enter')
  await h.wait()
  f = await frames(id)
  ok(f.speed === 1.25 && f.n === 144, `число 1,25: ${f.speed}×, ${f.n} кадров`)
  await page.locator('[data-speed-length] input').fill('0:04:00')
  await page.keyboard.press('Enter')
  await h.wait()
  f = await frames(id)
  ok(f.n === 120 && near(f.speed, 1.5, 1e-6), `длина 4 с: скорость ${f.speed}×, ${f.n} кадров`)

  section('Экспорт: звук и картинка вместе')
  await preset(2)
  await ev(() => window.__editor.getState().setProject({ quality: 1 }))
  let out = await exportTo(page, 'v3-speed-2x')
  let x = pcm(out), at = beeps(x)
  ok(at.length === 5 && at.every((t, i) => near(t, (i + 1) / 2, 0.03)), `2×: писки на ${at.map((t) => t.toFixed(3)).join(', ')} с — ждали 0,5…2,5`)
  ok(near(pitch(x, at[1] + 0.005, at[1] + 0.04), 1000, 15), `2× с тоном: писк ${pitch(x, at[1] + 0.005, at[1] + 0.04).toFixed(0)} Гц`)
  const grey = (file, n) => { const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', file, '-vf', `select=eq(n\\,${n}),scale=1:1,format=rgb24`, '-frames:v', '1', '-f', 'rawvideo', '-']); return raw[0] - 16 }
  got = [0, 20, 60, 89].map((n) => grey(out, n))
  ok(got.every((v, i) => near(v, [0, 40, 120, 178][i], 2)), `2×: в файле экспорта кадры ${got.join(', ')} — ждали 0, 40, 120, 178`)
  await page.locator('[data-keep-pitch]').click()
  await h.wait()
  ok((await h.clip(id)).keepPitch === false, '«Сохранять тон» выключается')
  x = pcm(await exportTo(page, 'v3-speed-2x-tape'))
  at = beeps(x)
  ok(at.length === 5 && at.every((t, i) => near(t, (i + 1) / 2, 0.012)) && near(pitch(x, at[1] + 0.005, at[1] + 0.04), 2000, 30), `без тона: писк ${pitch(x, at[1] + 0.005, at[1] + 0.04).toFixed(0)} Гц, места ${at.map((t) => t.toFixed(3)).join(', ')}`)
  await preset(0.5)
  await page.locator('[data-keep-pitch]').click()
  x = pcm(await exportTo(page, 'v3-speed-05x'))
  at = beeps(x, 0.4)
  ok(at.length === 5 && at.every((t, i) => near(t, (i + 1) * 2, 0.04)) && near(pitch(x, at[1] + 0.02, at[1] + 0.12), 1000, 15), `0,5×: писк ${pitch(x, at[1] + 0.02, at[1] + 0.12).toFixed(0)} Гц на ${at.map((t) => t.toFixed(3)).join(', ')} с`)

  section('Звуковой слой: ровный тон без щелчков')
  id = await fresh(TONE)
  for (const v of [1.5, 0.5, 4]) {
    await preset(v)
    const n = (await frames(id)).n
    x = pcm(await exportTo(page, 'v3-speed-tone'))
    const a = x.subarray(4800, Math.floor((n / FPS) * 48000) - 4800)
    let step = 0, peak = 0, quiet = 1
    for (let i = 1; i < a.length; i++) { step = Math.max(step, Math.abs(a[i] - a[i - 1])); peak = Math.max(peak, Math.abs(a[i])) }
    for (let i = 0; i + 480 < a.length; i += 480) { let m = 0; for (let j = 0; j < 480; j++) m = Math.max(m, Math.abs(a[i + j])); quiet = Math.min(quiet, m) }
    const hz = pitch(a, 0, a.length / 48000), natural = (peak * 2 * Math.PI * 440) / 48000
    ok(near(hz, 440, 1) && step < natural * 1.15 && quiet > peak * 0.9, `${v}×: ${hz.toFixed(1)} Гц, громкость ровная ${(quiet / peak).toFixed(2)}, самый крутой шаг ${(step / natural).toFixed(2)} от обычного`)
  }

  section('Воспроизведение')
  id = await fresh()
  await preset(2)
  const play = await ev(async () => {
    const P = window.__playback, S = window.__editor, rise = []
    P.seek(0)
    await new Promise((r) => setTimeout(r, 400))
    const before = { ...P.stats }
    let loud = false
    await P.play()
    await new Promise((done) => {
      const tick = () => {
        const s = S.getState(), on = Math.max(...P.levels()) > 0.12
        if (on && !loud) rise.push(s.time)
        loud = on
        if (s.time > 2.8 || !s.playing) return done()
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    P.pause()
    return { rise, frames: P.stats.streamFrames - before.streamFrames, missed: P.stats.missed - before.missed }
  })
  ok(play.rise.length === 5 && play.rise.every((t, i) => near(t, (i + 1) / 2, 0.07)), `2×: звук при воспроизведении на ${play.rise.map((t) => t.toFixed(2)).join(', ')} с`)
  ok(play.frames > 70 && play.missed < 6, `кадры из потока ${play.frames}, пропущено ${play.missed}`)

  section('Соседи')
  id = await fresh()
  // Три куска: 0–2, 2–4 встык и 5–7 после пустоты
  const [a, b, c] = await ev(async (id) => {
    const C = window.__cuts, S = window.__editor
    const b = C.splitClip(id, 2), c = C.splitClip(b, 4)
    S.setState((s) => ({ clips: s.clips.map((x) => (x.id === c ? { ...x, start: 5 } : x)), selection: [id] }))
    return [id, b, c]
  }, id)
  const row = async () => (await Promise.all([a, b, c].map(frames))).map((v) => `${v.start}–${v.end}`).join(' ')
  await h.wait(500)
  const placed = await json()
  await preset(2)
  ok(await row() === '0–30 30–90 150–210', `2× у первого: второй подъехал встык, третий за пустотой стоит: ${await row()}`)
  await preset(0.5)
  ok(await row() === '0–120 120–180 180–240', `0,5×: второй отъехал, пустота съедена, третий сдвинут лишь на остаток: ${await row()}`)
  await preset(1)
  ok(await json() === placed, '1×: все трое на прежних местах')
  await edge(a, 'end', 4000)
  ok(await row() === '0–60 60–120 150–210', `⌥ + край упирается в соседа: ${await row()}`)
  await h.select(b)
  await edge(b, 'end', 4000)
  let vb = await frames(b)
  ok(vb.start === 60 && vb.end === 150 && near(vb.speed, 60 / 90, 1e-6), `⌥ + край второго — до третьего: ${vb.start}–${vb.end}, ${vb.speed.toFixed(3)}×`)
  ok(near(await shown(60), 60, 1) && near(await shown(149), 119, 1), 'кусок файла тот же: первый и последний кадры на месте')
  await h.undo()
  ok(await json() === placed, 'жест за край — один шаг отмены')

  section('⌥ + край: начало и подсказка')
  id = await fresh()
  const width = (await page.locator(`[data-clip="${id}"]`).boundingBox()).width
  await edge(id, 'start', width / 2, ['Alt'], 'v3-speed-edge')
  f = await frames(id)
  ok(f.end === 180 && near(f.n, 90, 4) && near(f.speed, 180 / f.n, 1e-6), `начало потянули к середине: ${f.start}–${f.end}, ${f.speed.toFixed(2)}×`)
  ok(near(await shown(f.start), 0, 1) && near(await shown(179), 180 - f.speed, 1.5), 'первый и последний кадры файла на краях клипа')
  ok(await page.locator(`[data-clip="${id}"] [data-clip-speed]`).isVisible(), 'на клипе метка скорости')
  // Обычная обрезка ускоренного клипа: край файла честный
  await preset(2)
  const w2 = (await page.locator(`[data-clip="${id}"]`).boundingBox()).width
  await edge(id, 'start', w2 / 3, [])
  f = await frames(id)
  const cutIn = Math.round((await h.clip(id)).srcIn * FPS)
  ok(f.speed === 2 && near(await shown(f.start), cutIn, 1) && near(cutIn, (90 - f.n) * 2, 1), `обрезка начала на 2×: ${f.n} кадров, файл с кадра ${cutIn}`)
  await edge(id, 'start', -4000, [])
  f = await frames(id)
  ok(f.n === 90 && near((await h.clip(id)).srcIn, 0, 1e-6), `назад до начала файла: ${f.n} кадров`)

  section('Ключи, разрез и склейка')
  id = await fresh()
  await h.keys(id, 'opacity', [[0, 0], [60, 1], [61, 0.5], [179, 0]])
  await h.select(id)
  await preset(4)
  let keys = (await h.clip(id)).props.opacity.keys.map((k) => k.f)
  ok(keys.length === 4 && keys[0] === 0 && keys[1] === 15 && keys[2] === 16 && keys[3] === 44, `4×: ключи на своих кадрах видео и не слиплись: ${keys.join(', ')}`)
  await preset(0.5)
  keys = (await h.clip(id)).props.opacity.keys.map((k) => k.f)
  ok(keys.join() === '0,120,122,358', `0,5×: ${keys.join(', ')}`)
  await preset(2)
  await h.set(id, 'opacity', 1)
  const whole = await frames(id)
  const right = await ev((id) => window.__cuts.splitClip(id, 1), id)
  ok(near((await h.clip(right)).srcIn, 2, 1e-6) && near(await shown(29), 58, 1) && near(await shown(30), 60, 1), 'разрез на 2×: кадры по обе стороны те же')
  ok(await ev(([a, b]) => { window.__cuts.joinPair(a, b); return window.__editor.getState().clips.length }, [id, right]) === 1 && (await frames(id)).n === whole.n, 'склейка возвращает один клип той же длины')

  section('Отделённый звук')
  id = await fresh()
  await ev((id) => window.__audio.detachAudio(id), id)
  await h.select(id)
  await h.wait()
  await preset(2)
  let all = await clips(), snd = all.find((c) => c.kind === 'audio')
  ok(snd.speed === 2 && snd.start === 0 && near(snd.duration, 3, 1e-6) && near(snd.srcIn, 0, 1e-6), `видео 2× — его звук тоже: ${snd.speed}×, ${snd.duration} с`)
  ok(await page.locator('[data-keep-pitch]').isVisible(), '«Сохранять тон» есть и у видео с отделённым звуком')
  at = beeps(pcm(await exportTo(page, 'v3-speed-detached')))
  ok(at.length === 5 && at.every((t, i) => near(t, (i + 1) / 2, 0.03)), 'отделённый звук синхронен с картинкой')
  await ev((id) => window.__audio.joinAudio(id), snd.id)
  all = await clips()
  ok(all.length === 1 && !all[0].noAudio && all[0].speed === 2, 'звук возвращается в видео')

  // Три куска видео со своими кусками звука: замедлили первый — остальные едут парами
  const pairs = await ev((id) => {
    const C = window.__cuts, S = window.__editor, b = C.splitClip(id, 1)
    C.splitClip(b, 2)
    for (const c of S.getState().clips.filter((c) => c.kind === 'video')) window.__audio.detachAudio(c.id)
    S.setState({ selection: [id] })
    return S.getState().clips.length
  }, id)
  await h.wait(400)
  const together = async () => {
    const list = await clips(), vs = list.filter((c) => c.kind === 'video').sort((a, b) => a.start - b.start), as = list.filter((c) => c.kind === 'audio').sort((a, b) => a.start - b.start)
    return { ok: vs.length === 3 && as.length === 3 && vs.every((v, i) => near(v.start, as[i].start, 1e-6) && near(v.duration, as[i].duration, 1e-6) && near(v.srcIn, as[i].srcIn, 1e-6) && v.speed === as[i].speed), text: vs.map((v) => `${Math.round(v.start * FPS)}–${Math.round((v.start + v.duration) * FPS)}`).join(' ') }
  }
  const t0 = await together()
  await preset(0.5)
  const t1 = await together()
  ok(pairs === 6 && t0.ok && t1.ok && t1.text !== t0.text, `куски с отделённым звуком: ${t0.text} → ${t1.text}, каждый звук под своим видео`)

  section('Составной клип')
  id = await fresh()
  await ev((id) => {
    const C = window.__cuts, S = window.__editor
    const b = C.splitClip(id, 1.5), c = C.splitClip(b, 2.5)
    // Выброшена середина: 0–1,5 и 2,5–6
    C.deleteClips([b], true)
    S.setState({ selection: [id, c] })
  }, id)
  await page.keyboard.press('Meta+j')
  await h.wait()
  const group = (await clips()).find((c) => c.kind === 'group')
  ok(!!group?.compound, 'составной клип из двух частей')
  await h.select(group.id)
  await h.wait()
  await preset(2)
  all = await clips()
  const parts = all.filter((c) => c.parent === group.id).sort((a, b) => a.start - b.start), G = all.find((c) => c.id === group.id)
  const fr = (t) => Math.round(t * FPS)
  ok(parts.length === 2 && parts.every((p) => p.speed === 2) && fr(parts[1].start) === fr(parts[0].start + parts[0].duration) && fr(G.duration) === fr(parts[1].start + parts[1].duration), `части 2× и встык: ${parts.map((p) => `${fr(p.start)}–${fr(p.start + p.duration)}`).join(' ')}, клип ${fr(G.duration)}`)
  const seam = fr(parts[1].start)
  got = [await shown(seam - 1), await shown(seam), await shown(fr(G.duration) - 1)]
  ok(got[0] < 45 && near(got[1], 75, 1) && got[2] >= 176, `на стыке кадры ${got[0]} → ${got[1]}, вырезанное не мелькает, последний ${got[2]}`)
  ok(await page.locator(`[data-clip="${group.id}"] [data-clip-speed]`).isVisible(), 'метка скорости на составном клипе')
  await h.shot('v3-speed-compound')
  const gw = (await page.locator(`[data-clip="${group.id}"]`).boundingBox()).width
  await h.wait(400)
  const before2 = await json()
  await edge(group.id, 'end', -gw / 2)
  all = await clips()
  const P2 = all.filter((c) => c.parent === group.id).sort((a, b) => a.start - b.start), G2 = all.find((c) => c.id === group.id)
  ok(P2[0].speed > 3.4 && P2[0].speed === P2[1].speed && fr(P2[1].start) === fr(P2[0].start + P2[0].duration) && fr(P2[1].start + P2[1].duration) === fr(G2.start + G2.duration), `⌥ + край составного: ${P2[0].speed.toFixed(2)}×, части ${P2.map((p) => `${fr(p.start)}–${fr(p.start + p.duration)}`).join(' ')}, клип до ${fr(G2.start + G2.duration)}`)
  await h.undo()
  ok(await json() === before2, 'и это один шаг отмены')
  await h.reloadKeeps(20, 'после перезагрузки скорость на месте')

  section('Субтитры едут за речью')
  id = await fresh()
  const sub = await ev((id) => {
    const S = window.__editor, { project, clips } = S.getState(), v = clips.find((c) => c.id === id)
    const words = [1, 2, 3, 4, 5].map((t) => ({ id: `w${t}`, text: `слово${t}`, t0: t, t1: t + 0.4, conf: 1 }))
    const out = window.__subs.addSubtitleFolder(clips, { words, breaks: [1, 2, 3, 4], lang: 'ru', model: 'gigaam', source: { clipIds: [id], tracks: [v.track] } }, [v], project)
    S.setState({ clips: out.clips, selection: [id] })
    return out.id
  }, id)
  await h.wait(500)
  const phrases = async () => (await clips()).filter((c) => c.parent === sub).map((c) => +c.start.toFixed(2)).sort((a, b) => a - b)
  const was = await phrases(), json1 = await json()
  await preset(2)
  const now = await phrases()
  ok(now.length === was.length && now.every((t, i) => near(t, was[i] / 2, 0.035)), `фразы ${was.join(', ')} → ${now.join(', ')}`)
  const folder = await h.clip(sub)
  ok(near(folder.duration, 3, 0.035), `папка субтитров ${folder.duration.toFixed(2)} с — как видео`)
  await h.undo()
  ok(await json() === json1, 'отмена возвращает и видео, и субтитры')

  section('Меню, старый проект, 60 к/с')
  id = await fresh(FAST)
  await page.locator(`[data-clip="${id}"]`).click({ button: 'right', position: { x: 60, y: 10 } })
  await page.getByText('Скорость', { exact: true }).last().hover()
  await h.wait(250)
  await h.shot('v3-speed-menu')
  await page.locator('[data-speed-0\\.25]').click()
  await h.wait()
  ok((await frames(id)).speed === 0.25, 'меню клипа: 0,25×')
  ok((await page.locator('[data-speed-hint]').innerText()).includes('0,5×'), 'у файла 60 к/с подсказка: плавно до 0,5×')
  await preset(0.5)
  ok(!(await page.locator('[data-speed-hint]').count()), 'на 0,5× у 60 к/с кадров хватает — подсказки нет')
  const old = await ev((id) => {
    const { speed, keepPitch, srcOut, ...raw } = JSON.parse(JSON.stringify(window.__editor.getState().clips.find((c) => c.id === id)))
    const c = window.__persist.reviveClip(raw), bad = window.__persist.reviveClip({ ...raw, speed: 'x', keepPitch: 1, srcOut: null })
    return [c.speed, c.keepPitch, c.srcOut, bad.speed]
  }, id)
  ok(old.join() === '1,true,,1', `старый клип без скорости читается как 1×: ${old.join()}`)
})
