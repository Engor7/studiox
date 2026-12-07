/// M2: монтаж по тексту — звуки раздумья, дубли, вычеркнуть мышью, вернуть, ⌘Z, «Применить», слова из субтитров.
/// rough-ru.mp4 — синтез по словам с известными границами (e2e/m2-fixtures.py): «ээ», «эм», «мм», «ну» внутри фразы,
/// дубль фразы из шести слов. long-ru.mp4 — настоящее чтение: ложных находок нет.
/// Запуск: node e2e/v3-m2.mjs | tail -40
import fs from 'node:fs'
import path from 'node:path'
import { FIX, ok, section, smoke } from './smoke.mjs'

const truth = JSON.parse(fs.readFileSync(path.join(FIX, 'speech/rough-ru.json'), 'utf8')).words
const FPS = 30
const F = 1 / FPS

await smoke(async (h) => {
  const page = h.page
  const pe = () => h.ev(() => JSON.parse(JSON.stringify(window.__autoEdit.usePauseEditor.getState())))
  const clipsJson = () => h.ev(() => JSON.stringify(window.__editor.getState().clips))
  const openText = async (id) => {
    await h.select(id)
    await h.wait(250)
    await page.locator('[data-speech-tool]').click(); await page.locator('[data-text-edit]').click()
    await page.waitForFunction(() => {
      const s = window.__autoEdit.usePauseEditor.getState()
      return (s.words && s.phase !== 'running') || s.textPhase === 'error'
    }, null, { timeout: 120000 })
    await h.wait(200)
  }
  /** Найденное слово, совпавшее с правдой: середины ближе 80 мс */
  const match = (w, t) => Math.abs((w.t0 + w.t1) / 2 - (t.t0 + t.t1) / 2) < 0.08
  const wordBox = (i) => page.locator(`[data-w="${i}"]`).boundingBox()

  await h.reset([1080, 1920], FPS)

  // ---------------- чистка: синтез с известными словами ----------------
  section('rough-ru: находки')
  const vid = await h.media(path.join(FIX, 'speech/rough-ru.mp4'))
  await openText(vid)
  let s = await pe()
  ok(s.tab === 'text' && s.words?.length > 30, `текст распознан: ${s.words?.length} слов`)
  const tFill = truth.filter((w) => w.kind === 'filler')
  const found = s.marks.fillers.filter((f) => f.kind !== 'link').map((f) => s.words[f.w[0]])
  const missed = tFill.filter((t) => !found.some((w) => match(w, t)))
  ok(!missed.length && found.length === tFill.length, `все «ээ», «эм», «мм»: найдено ${found.length} из ${tFill.length}${missed.length ? `, нет ${missed.map((t) => t.text).join(', ')}` : ''}; границы ±${Math.max(...tFill.map((t) => { const w = found.find((w) => match(w, t)); return w ? Math.max(Math.abs(w.t0 - t.t0), Math.abs(w.t1 - t.t1)) * 1000 : 999 })).toFixed(0)} мс`)
  const nu = truth.find((w) => w.kind === 'link')
  const nuHit = s.marks.fillers.some((f) => f.w.some((i) => match(s.words[i], nu)))
  ok(!nuHit, '«ну» внутри фразы без паузы не найдено (и среди связок)')
  ok(s.marks.retakes.length === 1, `дублей найдено: ${s.marks.retakes.length}`)
  ok(await page.locator('[data-rough-fillers]').innerText() === `Убрать все: э, эм, мм (${tFill.length})`, 'кнопка «Убрать все: э, эм, мм (4)»')

  section('rough-ru: «Убрать все» и «Убрать дубли»')
  await page.locator('[data-rough-fillers]').click()
  await page.locator('[data-rough-retakes]').click()
  s = await pe()
  const take = s.marks.retakes[0]
  const cutTake = s.textCuts.find((k) => k.kind === 'retake')
  const tTake = truth.filter((w) => w.kind === 'retake')
  const tSecond = truth[truth.indexOf(tTake.at(-1)) + 1]
  const want = tSecond.t0 - tTake[0].t0
  ok(cutTake && Math.abs(cutTake.b - cutTake.a - want) <= F + 1e-6, `дубль одним куском: ${cutTake ? (cutTake.b - cutTake.a).toFixed(3) : '—'} с, от начала первого раза до начала второго ${want.toFixed(3)} с (±1 кадр)`)
  ok(cutTake && cutTake.a <= tTake[0].t0 && cutTake.a > tTake[0].t0 - 0.12 && cutTake.b <= tSecond.t0 && cutTake.b > tSecond.t0 - 0.12, `края дубля — в тишине перед словами: ${cutTake?.a.toFixed(3)} (слово ${tTake[0].t0}), ${cutTake?.b.toFixed(3)} (слово ${tSecond.t0})`)
  ok(s.marks.fillers.filter((f) => f.kind !== 'link').every((f) => f.on) && take.on, 'паразиты и дубль вычеркнуты')

  section('rough-ru: вычеркнуть мышью')
  // «очень красивое»: протянуть мышью от первого слова до второго, Delete
  const iA = s.words.findIndex((w) => w.text.startsWith('очень'))
  const iB = iA + 1
  const ba = await wordBox(iA)
  const bb = await wordBox(iB)
  await page.mouse.move(ba.x + 3, ba.y + ba.height / 2)
  await page.mouse.down()
  await page.mouse.move(ba.x + ba.width / 2 + 20, ba.y + ba.height / 2, { steps: 4 })
  await page.mouse.move(bb.x + bb.width - 4, bb.y + bb.height / 2, { steps: 6 })
  await page.mouse.up()
  const selected = await page.locator('[data-rough-text] [data-sel]').count()
  ok(selected === 2, `протянули мышью: выделено слов ${selected}`)
  const plan0 = (await pe()).textCuts
  await page.keyboard.press('Delete')
  s = await pe()
  const manualCut = s.textCuts.find((k) => k.kind === 'manual')
  ok(s.marks.manual.join() === `${iA},${iB}` && manualCut && (await page.locator('[data-word-mark]').count()) === s.textCuts.length, `Delete вычеркнул «${manualCut?.text}», на волне красных вырезов слов: ${s.textCuts.length}`)
  await h.wait(150)
  await page.locator('[data-pauses-panel]').screenshot({ path: path.join(path.dirname(new URL(import.meta.url).pathname), 'out', 'v3-m2-text.png') })
  console.log('  окно: e2e/out/v3-m2-text.png')
  await page.keyboard.press('Delete')
  ok(JSON.stringify((await pe()).textCuts) === JSON.stringify(plan0), 'повторный Delete вернул слова: план тот же, что до вычёркивания')
  await page.keyboard.press('Delete')
  await page.keyboard.press('Meta+z')
  ok(JSON.stringify((await pe()).textCuts) === JSON.stringify(plan0), '⌘Z в тексте вернул слова')
  await page.keyboard.press('Meta+Shift+z')
  s = await pe()
  ok(s.marks.manual.join() === `${iA},${iB}`, '⇧⌘Z — снова вычеркнуты')
  // Клик по слову — плейхед на его начало
  const iC = s.words.findIndex((w) => w.text.startsWith('Оператор'))
  await page.locator(`[data-w="${iC}"]`).click()
  const t = await h.ev(() => window.__editor.getState().time)
  ok(Math.abs(t - s.words[iC].t0) < 0.01, `клик по слову: плейхед ${t.toFixed(3)} на начале «Оператор» ${s.words[iC].t0.toFixed(3)}`)
  ok((await page.locator('[data-rough-text] [data-current]').innerText()).startsWith('Оператор'), 'слово под плейхедом подсвечено')

  section('rough-ru: «Применить»')
  const project0 = await clipsJson()
  const dur0 = await h.ev(() => window.__project.projectDuration(window.__editor.getState().clips))
  const total = await page.locator('[data-pause-total]').getAttribute('data-pause-total')
  const secs = Number(total.split('|')[1])
  await page.locator('[data-pause-apply]').click()
  await h.wait(300)
  const pieces = await h.ev(() => window.__editor.getState().clips.filter((c) => c.kind === 'video').map((c) => ({ a: c.srcIn, b: c.srcIn + c.duration })))
  const dur1 = await h.ev(() => window.__project.projectDuration(window.__editor.getState().clips))
  ok(Math.abs(dur0 - dur1 - secs) < 1e-3, `ролик короче на обещанное: ${(dur0 - dur1).toFixed(3)} с (обещано ${secs.toFixed(3)})`)
  const kept = (w) => Math.max(0, ...pieces.map((p) => Math.min(p.b, w.t1) - Math.max(p.a, w.t0)))
  const gone = [...tFill, ...tTake, truth.find((w) => w.text === 'очень'), truth.find((w) => w.text === 'красивое')]
  const left = gone.map((w) => kept(w))
  ok(left.every((v) => v <= 0.01), `вырезанного не осталось: худшее ${(Math.max(...left) * 1000).toFixed(0)} мс из ${gone.length} слов`)
  const stay = truth.filter((w) => !gone.includes(w))
  const lost = stay.map((w) => w.t1 - w.t0 - kept(w))
  const worst = stay[lost.indexOf(Math.max(...lost))]
  ok(Math.max(...lost) <= 0.01, `соседние слова целы: ${stay.length} слов, худшее «${worst.text}» потеряло ${(Math.max(...lost) * 1000).toFixed(0)} мс`)
  ok(!(await page.locator('[data-pauses-panel]').count()), 'окно закрылось')
  await h.shot('v3-m2-done')
  await h.undo(1)
  await h.wait(200)
  ok((await clipsJson()) === project0, 'одна отмена возвращает исходное')

  // ---------------- слова из субтитров ----------------
  section('rough-ru: слова из папки субтитров')
  await h.ev(async (id) => {
    const se = window.__subEditor
    se.openSubtitles([id])
    await se.runRecognition('ru')
    se.applySubtitles()
  }, vid)
  await h.wait(300)
  await h.ev(() => { window.__speech.speechStats.runs = 0 })
  await openText(vid)
  s = await pe()
  const runs = await h.ev(() => window.__speech.speechStats.runs)
  ok(runs === 0 && s.wordsFrom === 'subtitles' && s.words.length > 30 && (await page.locator('[data-rough-from]').count()) === 1, `текст из субтитров: ${s.words.length} слов, распознаваний ${runs}`)
  ok(s.marks.fillers.filter((f) => f.kind === 'sound').length === tFill.length && s.marks.retakes.length === 1, 'и находки те же')
  await page.locator('[data-pauses-close]').click()

  // ---------------- настоящая речь ----------------
  section('long-ru: настоящая речь')
  await h.reset([1080, 1920], FPS)
  const real = await h.media(path.join(FIX, 'speech/long-ru.mp4'))
  await openText(real)
  s = await pe()
  const minutes = (s.words.at(-1).t1 - s.words[0].t0) / 60
  const finds = [...s.marks.fillers.map((f) => f.w), ...s.marks.retakes.map((r) => [r.w0])]
  ok(finds.length <= 2 * Math.max(1, minutes), `паразитов, связок и дублей: ${finds.length} на ${minutes.toFixed(1)} мин речи${finds.length ? ` (${finds.map((w) => s.words.slice(w[0], w.at(-1) + 1).map((x) => x.text).join(' ')).join('; ')})` : ''}`)
  const glued = finds.filter((w) => {
    const i = w[0]
    const j = w.at(-1)
    const before = i > 0 ? s.words[i].t0 - s.words[i - 1].t1 : 1
    const after = j + 1 < s.words.length ? s.words[j + 1].t0 - s.words[j].t1 : 1
    return before < 0.1 && after < 0.1
  })
  ok(!glued.length, 'ни одна находка не стоит внутри фразы без паузы вокруг')
  const paras = await page.locator('[data-rough-text] p').count()
  ok(paras >= 4, `расшифровка абзацами: ${paras}`)
  await h.wait(150)
  await page.locator('[data-pauses-panel]').screenshot({ path: path.join(path.dirname(new URL(import.meta.url).pathname), 'out', 'v3-m2-long.png') })
  console.log('  окно: e2e/out/v3-m2-long.png')
})
