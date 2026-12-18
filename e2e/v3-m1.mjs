/// M1: «Убрать паузы» — разметка на волне, снять паузу, края мышью, «Прослушать», «Применить» со сглаживанием стыков.
/// words-ru.mp4 — синтез с известными границами слов (speech.json), long-ru.mp4 — настоящее чтение с комнатным шумом.
/// Музыка под речью и титр над словом — «Все дорожки». «По громкости» — тон-тишина-тон, собранный ffmpeg.
/// Запуск: node e2e/v3-m1.mjs | tail -40
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { FIX, ok, section, smoke } from './smoke.mjs'
import { TMP } from './lib.mjs'

const truth = JSON.parse(fs.readFileSync(path.join(FIX, 'speech/speech.json'), 'utf8')).ru.words.words
const FPS = 30
const F = 1 / FPS
fs.mkdirSync(TMP, { recursive: true })
/** Тон 1 с · тишина 0,8 · тон 1 · тишина 1,2 · тон 1 */
const TONE = path.join(TMP, 'm1-tone.wav')
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*330*t)*(lt(t,1)+between(t,1.8,2.8)+between(t,4,5))':s=48000:d=5", '-ac', '1', TONE])
const TONE_SIL = [[1, 1.8], [2.8, 4]]
/** «Музыка»: аккорд с медленной пульсацией, 32 с */
const MUSIC = path.join(TMP, 'm1-music.wav')
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='0.12*(sin(2*PI*220*t)+sin(2*PI*277*t)+sin(2*PI*330*t))*(0.6+0.4*sin(2*PI*0.5*t))':s=48000:d=32", '-ac', '2', MUSIC])

const afterCuts = (cuts, t) => cuts.reduce((d, k) => d + (t >= k.b ? k.b - k.a : t > k.a ? t - k.a : 0), 0)
const map = (cuts, t) => t - afterCuts(cuts, t)

await smoke(async (h) => {
  const page = h.page
  const pe = () => h.ev(() => JSON.parse(JSON.stringify(window.__autoEdit.usePauseEditor.getState())))
  const clipsJson = () => h.ev(() => JSON.stringify(window.__editor.getState().clips))
  const analysed = () => page.waitForFunction(() => {
    const s = window.__autoEdit.usePauseEditor.getState()
    return s.clipId && s.phase !== 'running'
  }, null, { timeout: 90000 })
  /** Ползунок окна клавишами: Home — к минимуму, стрелки — по шагу */
  const slider = async (name, keys) => {
    await page.locator(`[data-pause-${name}] input[type=range]`).focus()
    for (const k of keys) await page.keyboard.press(k)
    await page.locator(`[data-pause-${name}] input[type=range]`).blur()
    await h.wait(80)
  }
  const openPauses = async (id) => {
    await h.select(id)
    await h.wait(250)
    await page.locator('[data-speech-tool]').click(); await page.locator('[data-auto-pauses]').click()
    await analysed()
  }
  const zoom = (pps) => h.ev((pps) => window.__editor.setState({ zoom: pps }), pps)
  /** Звук ролика тем же кодом, что экспорт: окно [a, b] с, моно (первый канал) */
  const mix = () => h.ev(async () => {
    const s = window.__editor.getState()
    const dur = window.__project.projectDuration(s.clips)
    const b = await window.__exporter.mixAudio(s.clips, s.assets, dur, s.project.fps, 0, () => false)
    window.__mixed = { rate: b.sampleRate, x: b.getChannelData(0) }
    return b.sampleRate
  })
  /** Наибольший скачок соседних отсчётов на [a, b] с */
  const jump = (a, b) => h.ev(({ a, b }) => {
    const { rate, x } = window.__mixed
    let m = 0
    for (let i = Math.max(1, Math.floor(a * rate)); i < Math.min(x.length, Math.ceil(b * rate)); i++) m = Math.max(m, Math.abs(x[i] - x[i - 1]))
    return m
  }, { a, b })
  /** Самые громкие 50 мс в [a, b] с — «речь рядом» */
  const loudest = (a, b) => h.ev(({ a, b }) => {
    const { rate, x } = window.__mixed
    const w = Math.round(0.05 * rate)
    let best = a, top = -1
    for (let s = Math.max(0, Math.floor(a * rate)); s + w < Math.min(x.length, b * rate); s += Math.round(0.005 * rate)) {
      let e = 0
      for (let i = s; i < s + w; i += 4) e += x[i] * x[i]
      if (e > top) [top, best] = [e, s / rate]
    }
    return best
  }, { a, b })

  await h.reset([1080, 1920], FPS)

  // ---------------- говорящая голова: синтез с известными словами ----------------
  section('words-ru: разметка')
  const vid = await h.media(path.join(FIX, 'speech/words-ru.mp4'))
  await openPauses(vid)
  let s = await pe()
  ok(s.phase === 'idle' && s.cuts.length > 0, `анализ закончен, по умолчанию пауз: ${s.cuts.length}`)
  // «Пауза длиннее» 0,25 с: пять шагов по 0,05 вниз
  await slider('min', ['ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft'])
  s = await pe()
  ok(Math.abs(s.opts.min - 0.25) < 1e-6, `«Пауза длиннее» ${s.opts.min} с`)
  const over = Math.max(...s.cuts.flatMap((k) => truth.map((w) => Math.min(k.b, w.t1) - Math.max(k.a, w.t0))))
  ok(over <= 0.01, `ни один вырез не заходит на слово дальше 10 мс: худший ${(over * 1000).toFixed(0)} мс (отрицательное — до слова)`)
  const gaps = truth.slice(1).map((w, i) => ({ a: truth[i].t1, b: w.t0, i })).filter((g) => g.b - g.a > s.opts.min)
  const missed = gaps.filter((g) => !s.cuts.some((k) => k.a >= g.a - 0.01 && k.b <= g.b + 0.01))
  ok(gaps.length > 5 && !missed.length, `все паузы длиннее 0,25 с размечены: ${gaps.length - missed.length} из ${gaps.length}${missed.length ? ` — нет ${missed.map((g) => g.a.toFixed(2)).join(', ')}` : ''}`)
  const extra = s.cuts.filter((k) => k.a > 0.01 && k.b < truth.at(-1).t1 && !gaps.some((g) => k.a >= g.a - 0.01 && k.b <= g.b + 0.01))
  const clipEndT = (await h.clip(vid)).duration
  const tailCut = s.cuts.find((k) => k.a > truth.at(-1).t1)
  ok(tailCut && Math.abs(tailCut.b - clipEndT) < 1e-6 && tailCut.a - truth.at(-1).t1 >= 0.075 - 1e-6 && tailCut.a - truth.at(-1).t1 <= 0.075 + F, `тишина в конце размечена до конца слоя: ${tailCut ? `${tailCut.a.toFixed(3)}–${tailCut.b.toFixed(3)}, после слова ${(tailCut.a - truth.at(-1).t1).toFixed(3)} с` : 'нет'}`)
  ok(!extra.length, `лишних вырезов нет${extra.length ? `: ${extra.map((k) => k.a.toFixed(2)).join(', ')}` : ''}`)
  const onFrames = s.cuts.every((k) => Math.abs(k.a * FPS - Math.round(k.a * FPS)) < 1e-6 && Math.abs(k.b * FPS - Math.round(k.b * FPS)) < 1e-6)
  ok(onFrames, 'края вырезов — по кадрам')

  section('words-ru: снять паузу, край мышью')
  await zoom(140)
  await h.wait(300)
  const before = s.cuts.filter((k) => k.on)
  // Снимаем вырез в паузе «к | морю» (3,94–4,21)
  const iOff = s.cuts.findIndex((k) => k.a > 3.9 && k.b < 4.25)
  await page.locator(`[data-pause-mark="${iOff}"]`).click()
  await h.wait(100)
  s = await pe()
  const total = await page.locator('[data-pause-total]').getAttribute('data-pause-total')
  const [cnt, secs] = total.split('|').map(Number)
  const want = before.reduce((a, k) => a + k.b - k.a, 0) - (s.cuts[iOff].b - s.cuts[iOff].a)
  ok(!s.cuts[iOff].on && cnt === before.length - 1 && Math.abs(secs - want) < 1e-3, `клик по полосе снял паузу: итог ${cnt} пауз, ${secs.toFixed(3)} с (ждали ${before.length - 1}, ${want.toFixed(3)})`)
  // Край полосы в паузе «утром | мы» тянем влево на 10 px: вырез начинается раньше на 2 кадра (140 px/с)
  const iEdge = s.cuts.findIndex((k) => k.a > 1.7 && k.b < 2.1)
  const box = await page.locator(`[data-pause-mark="${iEdge}"]`).boundingBox()
  const a0 = s.cuts[iEdge].a
  await page.mouse.move(box.x + 1, box.y + box.height - 6)
  await page.mouse.down()
  await page.mouse.move(box.x - 4, box.y + box.height - 6, { steps: 4 })
  await page.mouse.move(box.x - 9, box.y + box.height - 6, { steps: 4 })
  await page.mouse.up()
  s = await pe()
  ok(Math.abs((a0 - s.cuts[iEdge].a) - 2 * F) < 1e-6 && s.cuts[iEdge].on, `край потянут мышью: начало ${a0.toFixed(3)} → ${s.cuts[iEdge].a.toFixed(3)} с (на 2 кадра)`)
  await h.shot('v3-m1-marks')

  section('words-ru: «Прослушать»')
  const project0 = await clipsJson()
  const on = s.cuts.filter((k) => k.on)
  await h.ev(() => {
    window.__times = []
    window.__unsubTimes = window.__editor.subscribe((s) => window.__times.push(s.time))
    window.__playback.seek(3)
  })
  await page.locator('[data-pause-listen]').click()
  await page.waitForFunction(() => window.__editor.getState().time > 13, null, { timeout: 20000 })
  await page.keyboard.press('Space')
  await h.wait(200)
  const times = await h.ev(() => { window.__unsubTimes(); return window.__times })
  const passed = on.filter((k) => k.a > 3 && k.b < 13)
  const inside = times.filter((t) => passed.some((k) => t > k.a + 0.02 && t < k.b - 0.02))
  const jumped = passed.filter((k) => times.some((t, i) => i && times[i - 1] <= k.a + 0.02 && t >= k.b - 0.02))
  ok(passed.length >= 3 && !inside.length && jumped.length === passed.length, `плейхед перескакивает через каждый вырез: ${jumped.length} из ${passed.length}, внутри вырезов ${inside.length} отметок`)
  const offK = s.cuts[iOff]
  ok(times.some((t) => t > offK.a + 0.01 && t < offK.b - 0.01), 'снятая пауза звучит')
  ok(!(await h.ev(() => window.__editor.getState().playing)), 'Пробел остановил прослушивание')
  ok((await clipsJson()) === project0, 'проект не изменён')

  section('words-ru: «Применить»')
  const dur0 = await h.ev(() => window.__project.projectDuration(window.__editor.getState().clips))
  await page.locator('[data-pause-apply]').click()
  await h.wait(300)
  const after = await h.ev(() => JSON.parse(JSON.stringify(window.__editor.getState().clips)))
  const dur1 = await h.ev(() => window.__project.projectDuration(window.__editor.getState().clips))
  const removed = on.reduce((a, k) => a + k.b - k.a, 0)
  ok(Math.abs(dur0 - dur1 - removed) <= F + 1e-6, `ролик короче на сумму размеченного: ${(dur0 - dur1).toFixed(3)} с при ${removed.toFixed(3)} с`)
  ok(!(await pe()).clipId, 'окно закрылось, разметки нет')
  const pieces = after.filter((c) => c.kind === 'video').sort((a, b) => a.start - b.start)
  const interior = on.filter((k) => k.a > 0.01 && k.b < dur0 - 0.01).length
  ok(pieces.length === interior + 1, `видео разрезано на ${pieces.length} частей (вырезов внутри ${interior})`)
  const contiguous = pieces.every((p, i) => !i || Math.abs(pieces[i - 1].start + pieces[i - 1].duration - p.start) < 1e-6)
  ok(contiguous, 'части сомкнуты встык')
  const fades = pieces.slice(1).every((p, i) => Math.abs(p.fadeIn - 0.01) < 1e-9 && Math.abs(pieces[i].fadeOut - 0.01) < 1e-9)
  ok(fades, 'на каждом стыке звука — сглаживание 10 мс')
  // Каждая укороченная пауза — 0,15 с ±1 кадр; снятая — как была
  const short = truth.slice(1).map((w, i) => {
    const g = { a: truth[i].t1, b: w.t0 }
    const cut = on.find((k) => k.a >= g.a - 0.01 && k.b <= g.b + 0.01)
    return { g, cut, len: map(on, g.b) - map(on, g.a) }
  })
  const shortened = short.filter((x) => x.cut && x.cut !== on.find((k) => k.a === s.cuts[iEdge].a))
  const bad = shortened.filter((x) => Math.abs(x.len - 0.15) > F + 1e-6)
  ok(shortened.length > 5 && !bad.length, `укороченные паузы — 0,15 с ±1 кадр: ${shortened.length - bad.length} из ${shortened.length}${bad.length ? `, не так: ${bad.map((x) => x.len.toFixed(3)).join(', ')}` : ''}; от ${Math.min(...shortened.map((x) => x.len)).toFixed(3)} до ${Math.max(...shortened.map((x) => x.len)).toFixed(3)}`)
  const kept = short.find((x) => Math.abs(x.g.a - offK.a) < 0.3 && x.g.a < offK.a && x.g.b > offK.b)
  ok(kept && Math.abs(kept.len - (kept.g.b - kept.g.a)) < 1e-6, `снятая пауза осталась целиком: ${kept?.len.toFixed(3)} с`)
  // Щелчки: скачок на стыке не больше, чем в начале следующего слова (50 мс)
  await mix()
  let worst = 0
  for (const k of on.filter((k) => k.a > 0.01 && k.b < truth.at(-1).t1)) {
    const J = map(on, k.a)
    const w = truth.find((w) => w.t0 >= k.b)
    const near = await jump(map(on, w.t0), map(on, w.t0) + 0.05)
    const at = await jump(J - 0.003, J + 0.003)
    worst = Math.max(worst, at / near)
  }
  ok(worst <= 1, `щелчков нет: скачок на стыке / наибольший в речи рядом ≤ ${worst.toFixed(3)}`)
  await h.shot('v3-m1-done')
  await h.undo(1)
  await h.wait(200)
  ok((await clipsJson()) === project0, 'одна отмена возвращает исходное')

  // ---------------- настоящая речь ----------------
  section('long-ru: настоящая речь')
  await h.reset([1080, 1920], FPS)
  const real = await h.media(path.join(FIX, 'speech/long-ru.mp4'))
  /** Текст того, что слышно в ролике: сведение экспорта → WAV → распознавание */
  const hearMix = () => h.ev(async () => {
    const s = window.__editor.getState()
    const dur = window.__project.projectDuration(s.clips)
    const b = await window.__exporter.mixAudio(s.clips, s.assets, dur, s.project.fps, 0, () => false)
    const x = b.getChannelData(0), n = x.length
    const buf = new DataView(new ArrayBuffer(44 + n * 2))
    const str = (o, t) => [...t].forEach((ch, i) => buf.setUint8(o + i, ch.charCodeAt(0)))
    str(0, 'RIFF'); buf.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); buf.setUint32(16, 16, true); buf.setUint16(20, 1, true); buf.setUint16(22, 1, true)
    buf.setUint32(24, b.sampleRate, true); buf.setUint32(28, b.sampleRate * 2, true); buf.setUint16(32, 2, true); buf.setUint16(34, 16, true); str(36, 'data'); buf.setUint32(40, n * 2, true)
    for (let i = 0; i < n; i++) buf.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x[i])) * 32767, true)
    const file = new File([buf.buffer], 'mix.wav', { type: 'audio/wav' })
    const r = await (await import('/src/lib/speech.ts')).recognize([{ file, from: 0, to: dur, offset: 0, speed: 1 }], 'ru', () => {})
    return r.words.map((w) => ({ text: w.text.toLowerCase().replace(/[^а-яё]/g, ''), t0: w.t0, t1: w.t1 })).filter((w) => w.text)
  })
  const textBefore = await hearMix()
  await openPauses(real)
  s = await pe()
  const realOn = s.cuts.filter((k) => k.on)
  ok(realOn.length >= 5, `на настоящей речи пауз: ${realOn.length}, ${realOn.reduce((a, k) => a + k.b - k.a, 0).toFixed(1)} с`)
  ok(realOn.some((k) => k.a <= 30.2 && k.b >= 31.9), 'тишина 30,15–32,15 размечена')
  await zoom(60)
  await h.wait(300)
  await h.shot('v3-m1-marks-real')
  await page.locator('[data-pause-apply]').click()
  await h.wait(300)
  await mix()
  let worstReal = 0
  for (const k of realOn.filter((k) => k.a > 0.01)) {
    const J = map(realOn, k.a)
    const sp = await loudest(J - 0.5, J + 0.5)
    worstReal = Math.max(worstReal, (await jump(J - 0.003, J + 0.003)) / (await jump(sp, sp + 0.05)))
  }
  ok(worstReal <= 1, `щелчков нет на настоящей речи: скачок на стыке / в речи рядом ≤ ${worstReal.toFixed(3)}`)
  const textAfter = await hearMix()
  // Слово, которое распознано иначе, должно лежать далеко от стыков: иначе его задел вырез
  const joints = realOn.map((k) => map(realOn, k.a))
  const changed = textBefore.map((w, i) => ({ w, a: textAfter[i] })).filter((x) => x.a?.text !== x.w.text)
  const nearJoint = changed.filter((x) => !x.a || joints.some((J) => J > x.a.t0 - 0.1 && J < x.a.t1 + 0.1))
  ok(textAfter.length === textBefore.length && !nearJoint.length, `ни одно слово не съедено: распознано ${textAfter.length} слов из ${textBefore.length}, иначе записано ${changed.length} (${changed.map((x) => `«${x.w.text}» → «${x.a?.text}», до стыка ${x.a ? Math.min(...joints.map((J) => Math.max(x.a.t0 - J, J - x.a.t1))).toFixed(2) : '?'} с`).join('; ')}), у стыков — ${nearJoint.length}`)
  await h.shot('v3-m1-done-real')

  // ---------------- музыка под речью и титр ----------------
  section('Все дорожки: музыка и титр не разъезжаются с речью')
  await h.reset([1080, 1920], FPS)
  const speech = await h.media(path.join(FIX, 'speech/words-ru.mp4'))
  const music = await h.media(MUSIC)
  const word = truth.find((w) => w.text === 'маяке.')
  const title = await h.text('МАЯК')
  await h.patch(title, { start: word.t0, duration: word.t1 - word.t0 })
  await openPauses(speech)
  await slider('min', ['ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft'])
  s = await pe()
  ok(s.allTracks, '«Все дорожки» включено по умолчанию')
  const mOn = s.cuts.filter((k) => k.on)
  await h.shot('v3-m1-music-before')
  await page.locator('[data-pause-apply]').click()
  await h.wait(300)
  const res = await h.ev(() => JSON.parse(JSON.stringify(window.__editor.getState().clips)))
  const t = res.find((c) => c.id === title)
  ok(Math.abs(t.start - map(mOn, word.t0)) <= F / 2 + 1e-6, `титр над тем же словом: ${t.start.toFixed(3)} с при слове на ${map(mOn, word.t0).toFixed(3)} с`)
  const speechParts = res.filter((c) => c.kind === 'video')
  const musicParts = res.filter((c) => c.kind === 'audio')
  const offsetAt = (parts, T) => { const p = parts.find((p) => T >= p.start - 1e-6 && T < p.start + p.duration - 1e-6); return p ? p.srcIn - p.start : null }
  const probes = Array.from({ length: 40 }, (_, i) => (i + 0.5) * (speechParts.reduce((m, p) => Math.max(m, p.start + p.duration), 0) / 40))
  const drift = probes.map((T) => Math.abs(offsetAt(speechParts, T) - offsetAt(musicParts, T)))
  ok(musicParts.length > 5 && Math.max(...drift) < 1e-6, `музыка разрезана вместе с речью (${musicParts.length} частей): расхождение исходников ${Math.max(...drift).toExponential(1)} с`)
  await h.shot('v3-m1-music-after')
  await h.undo(1)
  await h.wait(200)
  // Только этот клип: музыка и титр на месте
  await openPauses(speech)
  await slider('min', ['ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft'])
  await page.locator('[data-pause-all] [role=switch]').click()
  await page.locator('[data-pause-apply]').click()
  await h.wait(300)
  const solo = await h.ev(() => JSON.parse(JSON.stringify(window.__editor.getState().clips)))
  ok(solo.filter((c) => c.kind === 'audio').length === 1 && Math.abs(solo.find((c) => c.id === title).start - word.t0) < 1e-6, '«Все дорожки» выключено — музыка и титр не тронуты')
  ok(solo.filter((c) => c.kind === 'video').length > 5, 'речь разрезана')

  // ---------------- по громкости ----------------
  section('По громкости: тон-тишина-тон')
  await h.reset([1080, 1920], FPS)
  const tone = await h.media(TONE)
  await openPauses(tone)
  await page.locator('[data-pause-mode] button', { hasText: 'По громкости' }).click()
  await h.wait(100)
  await slider('keep', ['Home'])
  await slider('pad', ['Home'])
  await slider('min', ['Home'])
  s = await pe()
  ok(s.opts.mode === 'loud' && s.opts.keep === 0 && s.opts.pad === 0, 'режим «По громкости», без запаса')
  const toneOk = TONE_SIL.every(([a, b]) => s.cuts.some((k) => Math.abs(k.a - a) <= F + 1e-6 && Math.abs(k.b - b) <= F + 1e-6))
  ok(s.cuts.length === 2 && toneOk, `вырезы совпадают с тишиной ±1 кадр: ${s.cuts.map((k) => `${k.a.toFixed(3)}–${k.b.toFixed(3)}`).join(', ')}`)
  await page.locator('[data-pauses-close]').click()

  // ---------------- ручное удаление куска — как прежде ----------------
  section('removeRange как прежде')
  const box2 = await h.shape()
  await h.patch(box2, { start: 0, duration: 4 })
  await h.ev(() => { window.__cuts.setRange(1, 2); window.__editor.getState().setSelection([]) })
  await page.keyboard.press('Shift+Delete')
  await h.wait(150)
  const rr = await h.ev(() => window.__editor.getState().clips.filter((c) => c.kind === 'shape').map((c) => [c.start, c.duration]).sort((a, b) => a[0] - b[0]))
  ok(rr.length === 2 && Math.abs(rr[0][1] - 1) < 1e-6 && Math.abs(rr[1][0] - 1) < 1e-6 && Math.abs(rr[1][1] - 2) < 1e-6, `⇧Del удаляет кусок и смыкает: ${JSON.stringify(rr)}`)
})
