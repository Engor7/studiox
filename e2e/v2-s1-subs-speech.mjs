// S1: субтитры — речь в текст со временем слов. Настоящие модели (GigaAM v3, Parakeet TDT v3 + wav2vec2, Silero VAD)
// в настоящем Chrome на WebGPU, без заглушек. Фикстуры: node e2e/s1-fixtures.py (e2e/fixtures/speech, вне git).
import fs from 'node:fs'
import path from 'node:path'
import { FIX, finish, importFile, ok, open, section } from './lib.mjs'

const DIR = path.join(FIX, 'speech')
const meta = JSON.parse(fs.readFileSync(path.join(DIR, 'speech.json'), 'utf8'))
const app = await open({ viewport: { width: 1512, height: 1000 } })
const { ctx, page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
await page.route('**/__speech/**', (route) => route.fulfill({ path: path.join(DIR, decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop())) }))
const ready = () => page.waitForFunction(() => !!window.__editor && !!window.__speech && !!window.__subEditor && !!window.__cuts && !!window.__persist)
await ready()

const norm = (t) => t.toLowerCase().replaceAll('ё', 'е').replace(/[^\p{L}\p{N}\s']/gu, ' ').split(/\s+/).filter(Boolean)
const dist = (a, b) => {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[b.length]
}
/** Совпавшие по тексту слова по порядку: пары [распознанное, эталон]. */
const pairs = (a, b) => {
  const d = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) d[i][j] = a[i] === b[j] ? d[i + 1][j + 1] + 1 : Math.max(d[i + 1][j], d[i][j + 1])
  const out = []
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) out.push([i++, j++])
    else if (d[i + 1][j] >= d[i][j + 1]) i++
    else j++
  }
  return out
}
const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b)
  const k = p * (s.length - 1)
  return s[Math.floor(k)] + (s[Math.ceil(k)] - s[Math.floor(k)]) * (k - Math.floor(k))
}
const key = (w) => norm(w.text).join(' ')
const recognizeFile = (file, lang) => ev(async ({ file, lang }) => {
  const blob = await (await fetch(`/__speech/${encodeURIComponent(file)}`)).blob()
  const r = await window.__speech.recognize([{ file: new File([blob], file), from: 0, to: blob.size / 32000, offset: 0, speed: 1 }], lang, () => {})
  return r
}, { file, lang })

const st = () => ev(() => {
  const s = window.__editor.getState()
  return { clips: s.clips, fps: s.project.fps, time: s.time, selection: s.selection }
})
const sub = () => ev(() => {
  const s = window.__subEditor.useSubEditor.getState()
  return { open: s.open, doc: s.doc, phase: s.phase, time: s.time, lang: s.lang }
})
const folderOf = (clips) => clips.find((c) => c.kind === 'group' && c.subtitles)
const phrasesOf = (clips, g) => clips.filter((c) => c.parent === g.id && c.kind === 'text' && c.words).sort((a, b) => a.start - b.start)
const docText = (doc, [a, b]) => doc.words.slice(a, b).map((w) => w.text).join(' ')
const rangesOf = (doc) => doc.breaks.map((b, i) => [b, doc.breaks[i + 1] ?? doc.words.length])
const select = (id) => ev((id) => window.__editor.getState().setSelection([id]), id)
/** Фразы стоят по правилам: текст и время слов, пауза > 0,6 с — пусто, короче — держится до следующей. */
const layoutRules = (clips, g) => {
  const ph = phrasesOf(clips, g)
  const r = rangesOf(g.subtitles)
  let good = ph.length === r.length
  let gaps = 0
  let held = 0
  ph.forEach((c, i) => {
    const words = g.subtitles.words.slice(...r[i])
    good &&= c.text.replace(/\n/g, ' ') === words.map((w) => w.text).join(' ') && c.wordIndex === r[i][0]
    good &&= Math.abs(c.start - Math.floor((g.start + words[0].t0) * 30 + 1e-3) / 30) < 1e-9
    good &&= c.words.every((w, k) => Math.abs(c.start + w.t0 - (g.start + words[k].t0)) < 1e-9)
    if (i + 1 < ph.length) {
      if (g.subtitles.words[r[i + 1][0]].t0 - words.at(-1).t1 > 0.6) {
        gaps++
        good &&= c.start + c.duration < ph[i + 1].start - 1e-6
      } else {
        held++
        good &&= Math.abs(c.start + c.duration - ph[i + 1].start) < 1e-9
      }
    }
  })
  return { good, gaps, held }
}
const waitPhrases = () => page.waitForFunction(() => document.querySelectorAll('[data-phrase]').length > 0 && window.__subEditor.useSubEditor.getState().phase === 'idle', null, { timeout: 180000 })

// ---------------------------------------------------------------------------------------------
section('Модель не установлена — строка с установкой, без сбоя')
await importFile(page, path.join(DIR, 'words-ru.mp4'), 1)
await page.waitForTimeout(500)
const video = (await st()).clips.find((c) => c.kind === 'video')
const FULL = video.duration
// Обрезка с начала на 3,2 с и сдвиг: всё дальше в окне — на обрезанном клипе
const CLIP_START = 1.5
await ev(({ id, full }) => window.__editor.getState().updateClip(id, { srcIn: 3.2, start: 1.5, duration: full - 3.2 }), { id: video.id, full: FULL })
await select(video.id)
await page.route('**/api/models/state', async (route) => {
  const res = await route.fetch()
  const body = await res.json()
  body.packs['speech-ru'] = { state: 'missing', loaded: 0, total: 0, error: null }
  await route.fulfill({ response: res, json: body })
})
await page.locator('[data-speech-tool]').click(); await page.locator('[data-make-subtitles]').click()
await page.waitForSelector('[data-subtitles]')
await page.waitForSelector('[data-model-install="speech-ru"]')
ok(await page.locator('[data-model-install="speech-ru"]').isVisible(), 'строка «Модель не установлена» у GigaAM')
ok(await page.locator('[data-sub-run]').locator('xpath=ancestor::button').isDisabled(), '«Распознать» недоступна, пока модели нет')
await shot('v2-s1-missing-model')
await page.unroute('**/api/models/state')
await page.locator('[data-subtitles] [title="Закрыть (Esc)"]').click()
ok(!(await sub()).open, 'окно закрылось без следа')

// ---------------------------------------------------------------------------------------------
section('Окно: распознавание с загрузкой и ходом')
await page.locator('[data-speech-tool]').click(); await page.locator('[data-make-subtitles]').click()
await page.waitForSelector('[data-subtitles]')
await page.waitForTimeout(300)
ok(!(await page.locator('[data-model-install]').count()), 'модели установлены — строки установки нет')
await shot('v2-s1-window-empty')
await page.getByRole('button', { name: 'Русский' }).click()
await page.locator('[data-sub-run]').click()
const sawLoad = await page.waitForSelector('[data-sub-progress="load"]', { timeout: 15000 }).then(() => true, () => false)
if (sawLoad) await shot('v2-s1-window-loading')
ok(sawLoad, 'первый запуск показывает загрузку модели с диска')
const sawRec = await page.waitForSelector('[data-sub-progress="recognize"]', { timeout: 60000 }).then(() => true, () => false)
if (sawRec) await shot('v2-s1-window-progress')
ok(sawRec, 'ход распознавания виден')
await waitPhrases()
await page.waitForTimeout(300)
let draft = (await sub()).doc
ok(draft.lang === 'ru' && draft.model.startsWith('gigaam'), `русский — GigaAM: ${draft.model}`)
await shot('v2-s1-window-text')
ok(await page.locator('.sw-doubt').count() >= 0 && (await page.locator('[data-w]').count()) === draft.words.length, `слово — свой span: ${draft.words.length}`)

section('Обрезка: слова под речью клипа, обрезанного с начала на 3,2 с')
{
  // Эталон — время слов озвучки; клип начинается с 3,2 с исходника и стоит на 1,5 с
  const truth = meta.ru.words.words.filter((w) => w.t0 >= 3.2 + 0.1)
  const pp = pairs(draft.words.map(key), truth.map(key))
  const e = pp.map(([i, j]) => (CLIP_START + draft.words[i].t0) - (truth[j].t0 - 3.2 + CLIP_START))
  ok(pp.length >= truth.length - 2, `совпало слов ${pp.length} из ${truth.length}`)
  ok(pct(e.map(Math.abs), 0.5) <= 0.05, `медиана |ошибки| начала на таймлайне ${(pct(e.map(Math.abs), 0.5) * 1000).toFixed(0)} мс ≤ 50`)
  ok(e.filter((x) => Math.abs(x) > 0.12).length === 0, `ни одно слово не дальше 120 мс (граница замера, 95% GigaAM ≤ 81 мс): ${e.map((x) => (x * 1000).toFixed(0)).join(' ')}`)
  ok(!draft.words.some((w) => w.t0 < -0.05), 'обрезанная речь до 3,2 с в слова не попала')
}

section('Клик по слову: переход и звук')
{
  await ev(() => {
    window.__times = []
    window.__unsub = window.__subEditor.useSubEditor.subscribe((s) => window.__times.push(s.time))
  })
  const k = 5
  const w = draft.words[k]
  await page.locator(`[data-w="${k}"]`).click()
  await page.waitForTimeout(500)
  const r = await ev(() => {
    const v = document.querySelector('[data-sub-frame] video')
    window.__unsub()
    return { first: window.__times[0], paused: v.paused, cur: v.currentTime, on: document.querySelector('[data-on]')?.textContent, playing: window.__subEditor.useSubEditor.getState().playing }
  })
  ok(Math.abs(r.first - w.t0) <= 1 / 30, `переход на начало слова: ${r.first.toFixed(3)} против ${w.t0.toFixed(3)} (±1 кадр)`)
  ok(!r.paused && r.cur > 3.2 + w.t0 + 0.2, `звук играет: currentTime ${r.cur.toFixed(2)}`)
  ok(!!r.on, `звучащее слово подсвечено: «${r.on}»`)
  await shot('v2-s1-window-play')
  await page.waitForFunction(() => !window.__subEditor.useSubEditor.getState().playing, null, { timeout: 15000 })
  const end = await ev(() => window.__subEditor.useSubEditor.getState().time)
  const phraseEnd = (await ev(() => {
    const s = window.__subEditor.useSubEditor.getState()
    return window.__subs.slots(s.doc, 0, 30).find((x) => x.from <= 5 && x.to > 5).end
  }))
  ok(Math.abs(end - phraseEnd) < 0.05, `проигрывание остановилось в конце фразы: ${end.toFixed(2)} ≈ ${phraseEnd.toFixed(2)}`)
}

section('Правка в окне мышью и клавиатурой')
{
  const before = (await sub()).doc
  // Заменить слово: двойной клик выделяет его, ввод заменяет
  const i = before.breaks[1]
  const old = before.words[i]
  await page.locator(`[data-w="${i}"]`).dblclick()
  await page.keyboard.type('КАДР')
  await page.keyboard.press('Escape')
  let d = (await sub()).doc
  ok(d.words[i].text.startsWith('КАДР') && d.words[i].t0 === old.t0 && d.words[i].t1 === old.t1 && d.words[i].id === old.id, `замена: «${old.text}» → «${d.words[i].text}», время прежнее`)
  ok(d.words.length === before.words.length, 'слов столько же')

  // Добавить слово в конец фразы 0: соседнее слово делит своё время
  const [a0, b0] = rangesOf(d)[0]
  const last = d.words[b0 - 1]
  await page.locator('[data-phrase-text="0"]').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' снова')
  await page.keyboard.press('Escape')
  d = (await sub()).doc
  const [, b1] = rangesOf(d)[0]
  const host = d.words[b1 - 2]
  const added = d.words[b1 - 1]
  const share = (x) => Math.max(1, x.replace(/[^\p{L}\p{N}]/gu, '').length)
  const cut = last.t0 + ((last.t1 - last.t0) * share(last.text)) / (share(last.text) + share('снова'))
  ok(b1 - a0 === b0 - a0 + 1 && added.text === 'снова', 'слово добавлено во фразу')
  ok(host.t0 === last.t0 && Math.abs(host.t1 - cut) < 1e-9 && Math.abs(added.t0 - cut) < 1e-9 && added.t1 === last.t1, `время соседа поделено по длине: ${host.t1.toFixed(3)}`)

  // Удалить слово: выделить и стереть
  await page.locator(`[data-w="${b1 - 1}"]`).dblclick()
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Escape')
  d = (await sub()).doc
  ok(rangesOf(d)[0][1] - rangesOf(d)[0][0] === b1 - a0 - 1 && !d.words.some((w) => w.text === 'снова'), 'удалённое слово ушло, фраза короче')

  // Enter в середине фразы делит её, Backspace в начале склеивает
  const n0 = d.breaks.length
  const pi = rangesOf(d).findIndex(([a, b]) => b - a >= 3)
  const [pa, pb] = rangesOf(d)[pi]
  await page.locator(`[data-w="${pa + 2}"]`).dblclick()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Enter')
  d = (await sub()).doc
  ok(d.breaks.length === n0 + 1 && d.breaks[pi + 1] === pa + 2, `Enter разделил фразу ${pi} на «${docText(d, rangesOf(d)[pi])}» | «${docText(d, rangesOf(d)[pi + 1])}»`)
  await page.keyboard.press('Backspace')
  await page.waitForTimeout(100)
  d = (await sub()).doc
  ok(d.breaks.length === n0 && docText(d, rangesOf(d)[pi]) === docText(d, [pa, pb]), 'Backspace в начале склеил обратно')
  await page.keyboard.press('Escape')

  // Найти и заменить по всему тексту
  await page.keyboard.press('Meta+KeyF')
  await page.waitForSelector('[data-sub-findbar]')
  await page.locator('[data-sub-find]').fill('ли')
  const count = (await sub()).doc.words.map((w) => w.text).join(' ').match(/ли/giu)?.length ?? 0
  await page.waitForTimeout(100)
  ok(count >= 2 && (await page.locator('.sw-hit').count()) >= 2, `найдено: ${count}, слова подсвечены`)
  await shot('v2-s1-window-find')
  const times = (await sub()).doc.words.map((w) => [w.t0, w.t1])
  await page.locator('[data-sub-replace]').fill('LI')
  await page.locator('[data-sub-replace-all]').click()
  d = (await sub()).doc
  const text = d.words.map((w) => w.text).join(' ')
  ok(!/ли/iu.test(text) && (text.match(/LI/g) ?? []).length === count, `заменены все ${count}`)
  ok(d.words.every((w, k) => w.t0 === times[k][0] && w.t1 === times[k][1]), 'время слов после замены прежнее')
  await page.locator('[data-sub-find]').fill('LI')
  await page.locator('[data-sub-replace]').fill('ли')
  await page.locator('[data-sub-replace-all]').click()
  await page.keyboard.press('Escape')
}

section('«Готово»: папка над клипом, одна строка фраз')
draft = (await sub()).doc
await page.locator('[data-sub-done]').click()
await page.waitForTimeout(400)
let s0 = await st()
let g = folderOf(s0.clips)
let ph = phrasesOf(s0.clips, g)
{
  const order = await ev(() => window.__tracks.tracksOf(window.__editor.getState().clips).map((r) => r.id))
  ok(order.indexOf(g.track) === order.indexOf(video.track) + 1, 'папка — строка прямо над исходным клипом')
  ok(g.start === CLIP_START && Math.abs(g.duration - (FULL - 3.2)) < 1e-6 && g.name === 'Субтитры · words-ru', `папка начинается с клипом и во всю его длину: ${g.name}`)
  ok(new Set(ph.map((c) => c.track)).size === 1 && ph.length === draft.breaks.length, `одна строка, ${ph.length} фраз`)
  const L = layoutRules(s0.clips, g)
  ok(L.good, 'каждая фраза — текстовый клип с текстом и временем своих слов')
  ok(L.held > 0, `пауза короче 0,6 с — фраза держится до следующей (${L.held}); пустые места — на длинной речи ниже`)
  ok(ph.every((c) => c.fontFamily === 'Montserrat' && c.fontWeight === 800 && c.props.strokeWidth.v > 0), 'вид по умолчанию: Montserrat 800 с обводкой')
  await shot('v2-s1-timeline', true)
}
await ev(() => window.__history.checkpoint())
await ev(() => window.__history.undo())
ok(!folderOf((await st()).clips), '«Готово» отменяется одним шагом')
await ev(() => window.__history.redo())
s0 = await st()
g = folderOf(s0.clips)
ok(!!g && phrasesOf(s0.clips, g).length === ph.length, 'и возвращается')

section('Обратная запись: инспектор и таймлайн')
{
  const p1 = phrasesOf(s0.clips, g).find((c) => c.words[0].text.replace(/[^\p{L}]/gu, "").length >= 5)
  await select(p1.id)
  await page.waitForTimeout(200)
  const area = page.locator('textarea[placeholder="Текст"]')
  const was = g.subtitles.words[p1.wordIndex]
  // Первое слово фразы: двойной клик выделяет его в поле, ввод заменяет
  const box = await area.boundingBox()
  await page.mouse.dblclick(box.x + 14, box.y + 16)
  await page.keyboard.type('Ура')
  await page.waitForTimeout(400)
  let s = await st()
  let gg = folderOf(s.clips)
  const now = gg.subtitles.words.find((w) => w.id === was.id)
  ok(now && now.text === 'Ура' && now.t0 === was.t0 && now.t1 === was.t1, `правка текста фразы в инспекторе пишется в документ: «${was.text}» → «${now?.text}», время прежнее`)
  await page.keyboard.press('Escape')

  // Сдвиг последней фразы на 0,5 с: её слова сдвигаются, остальные — нет
  const list = phrasesOf(s.clips, gg)
  const lastP = list.at(-1)
  const words0 = gg.subtitles.words.map((w) => ({ ...w }))
  await ev(({ id, t }) => window.__cuts.moveClipTime(id, t), { id: lastP.id, t: lastP.start + 0.5 })
  await page.waitForTimeout(200)
  s = await st()
  gg = folderOf(s.clips)
  const from = lastP.wordIndex
  ok(gg.subtitles.words.every((w, k) => Math.abs(w.t0 - words0[k].t0 - (k >= from ? 0.5 : 0)) < 1e-9), 'сдвиг фразы на 0,5 с сдвигает её слова на 0,5 с, остальные на месте')
  const moved = phrasesOf(s.clips, gg).at(-1)
  ok(Math.abs(moved.start - (lastP.start + 0.5)) < 1e-9 && moved.id === lastP.id, 'фраза осталась той же и стоит, куда сдвинули')

  // Растяжение фразы: слова растягиваются вместе с ней
  const words1 = gg.subtitles.words.map((w) => ({ ...w }))
  await ev(({ id, d }) => window.__editor.getState().updateClip(id, { duration: d }), { id: moved.id, d: moved.duration * 2 })
  await page.waitForTimeout(200)
  s = await st()
  gg = folderOf(s.clips)
  const rel = moved.start - gg.start
  ok(gg.subtitles.words.slice(from).every((w, k) => Math.abs(w.t0 - (rel + (words1[from + k].t0 - rel) * 2)) < 1e-6), 'растяжение фразы вдвое растягивает время её слов')

  // Сдвиг всей папки: документ тот же, всё едет вместе
  const doc1 = JSON.stringify(gg.subtitles)
  const starts = phrasesOf(s.clips, gg).map((c) => c.start)
  await ev(({ id, t }) => window.__cuts.moveClipTime(id, t), { id: gg.id, t: gg.start + 1 })
  await page.waitForTimeout(200)
  s = await st()
  gg = folderOf(s.clips)
  ok(JSON.stringify(gg.subtitles) === doc1 && phrasesOf(s.clips, gg).every((c, k) => Math.abs(c.start - starts[k] - 1) < 1e-9), 'сдвиг папки двигает все фразы, слова от начала папки те же')
  await ev(({ id, t }) => window.__cuts.moveClipTime(id, t), { id: gg.id, t: gg.start - 1 })

  // Удаление фразы уносит её слова
  s = await st()
  gg = folderOf(s.clips)
  const p0 = phrasesOf(s.clips, gg)[0]
  const n = gg.subtitles.words.length
  const len = p0.words.length
  await ev((id) => window.__cuts.deleteClip(id, false), p0.id)
  await page.waitForTimeout(200)
  s = await st()
  gg = folderOf(s.clips)
  ok(gg.subtitles.words.length === n - len && phrasesOf(s.clips, gg).length === list.length - 1, 'удалённая фраза уносит свои слова')
  await ev(() => window.__history.checkpoint())
  await ev(() => window.__history.undo())
  s = await st()
  ok(folderOf(s.clips).subtitles.words.length === n && phrasesOf(s.clips, folderOf(s.clips)).length === list.length, 'отмена возвращает фразу и слова')

  // Двойной клик по фразе на таймлайне открывает окно с текстом папки
  await select(phrasesOf(s.clips, folderOf(s.clips))[0].id)
  await ev(() => window.__subEditor.openFolder(window.__editor.getState().clips.find((c) => c.kind === 'group' && c.subtitles).id))
  await page.waitForSelector('[data-subtitles]')
  ok(JSON.stringify((await sub()).doc) === JSON.stringify(folderOf(s.clips).subtitles), '«Изменить текст» открывает черновик — копию документа папки')
  await page.keyboard.press('Escape')
}

section('Живёт как проект: перезагрузка, папка проекта, частота, разрез')
{
  let s = await st()
  const before = JSON.stringify(folderOf(s.clips).subtitles)
  const texts = phrasesOf(s.clips, folderOf(s.clips)).map((c) => [c.text, c.start, c.duration])
  await ev(() => window.__persist.flush())
  await page.reload()
  await ready()
  await page.waitForTimeout(500)
  s = await st()
  ok(JSON.stringify(folderOf(s.clips).subtitles) === before && JSON.stringify(phrasesOf(s.clips, folderOf(s.clips)).map((c) => [c.text, c.start, c.duration])) === JSON.stringify(texts), 'перезагрузка: документ и фразы до байта')
  const reopened = await ev(async () => {
    const root = await navigator.storage.getDirectory()
    const dir = await root.getDirectoryHandle('e2e-s1', { create: true })
    await window.__folder.saveTo(dir)
    await window.__folder.openFrom(dir)
    return JSON.stringify(window.__editor.getState().clips.find((c) => c.kind === 'group' && c.subtitles)?.subtitles)
  })
  await page.waitForTimeout(500)
  ok(reopened === before, 'сохранение в папку и открытие: документ тот же')

  s = await st()
  let gg = folderOf(s.clips)
  const abs = gg.subtitles.words.map((w) => gg.start + w.t0)
  const count = phrasesOf(s.clips, gg).length
  await ev(() => window.__edit.changeFps(25))
  await page.waitForTimeout(300)
  s = await st()
  gg = folderOf(s.clips)
  const ph25 = phrasesOf(s.clips, gg)
  ok(gg.subtitles.words.every((w, k) => Math.abs(gg.start + w.t0 - abs[k]) < 1e-9), 'смена частоты 30 → 25: время слов в ролике то же')
  ok(ph25.length === count && ph25.every((c) => Math.abs(c.start * 25 - Math.round(c.start * 25)) < 1e-6 && Math.abs((c.start + c.duration) * 25 - Math.round((c.start + c.duration) * 25)) < 1e-6), 'начала и концы фраз на сетке 25 к/с, фраз столько же')
  ok(ph25.every((c, k) => Math.abs(c.start - Math.floor(abs[c.wordIndex] * 25 + 1e-3) / 25) < 1e-9 && c.words.every((w, j) => Math.abs(c.start + w.t0 - abs[c.wordIndex + j]) < 1e-9)), 'фраза начинается в кадре своего первого слова, слова фразы — от её начала')
  await ev(() => window.__edit.changeFps(30))
  await page.waitForTimeout(300)

  // Копия папки: свой документ, свои фразы, правка копии не трогает исходник
  s = await st()
  gg = folderOf(s.clips)
  const copyId = await ev((id) => window.__edit.duplicateClip(id), gg.id)
  await page.waitForTimeout(300)
  s = await st()
  const C = s.clips.find((c) => c.id === copyId)
  const cp = phrasesOf(s.clips, C)
  ok(!!C && JSON.stringify(C.subtitles) === JSON.stringify(gg.subtitles) && cp.length === phrasesOf(s.clips, gg).length && cp.every((c) => !phrasesOf(s.clips, gg).some((x) => x.id === c.id)), `копия папки: тот же документ, ${cp.length} своих фраз`)
  await ev(({ id, t }) => window.__cuts.moveClipTime(id, t), { id: cp[0].id, t: cp[0].start + 0.2 })
  await page.waitForTimeout(200)
  s = await st()
  ok(JSON.stringify(s.clips.find((c) => c.id === gg.id).subtitles) === JSON.stringify(gg.subtitles) && s.clips.find((c) => c.id === copyId).subtitles.words[0].t0 > gg.subtitles.words[0].t0 + 0.1, 'сдвиг фразы копии меняет только документ копии')
  await ev(() => window.__history.checkpoint())
  await ev(() => window.__history.undo())
  await ev(() => window.__history.undo())
  s = await st()
  ok(s.clips.filter((c) => c.kind === 'group' && c.subtitles).length === 1, 'копия отменена')

  // Разрез папки посередине: слова расходятся по частям, ни одно не теряется
  s = await st()
  gg = folderOf(s.clips)
  const total = gg.subtitles.words.length
  const allAbs = gg.subtitles.words.map((w) => [w.text, gg.start + w.t0])
  const t = Math.round((gg.start + gg.duration / 2) * 30) / 30
  const right = await ev(({ id, t }) => window.__cuts.splitClip(id, t), { id: gg.id, t })
  await page.waitForTimeout(300)
  s = await st()
  const L = s.clips.find((c) => c.id === gg.id)
  const R = s.clips.find((c) => c.id === right)
  ok(!!R && L.subtitles.words.length + R.subtitles.words.length === total, `разрез: ${L.subtitles.words.length} + ${R.subtitles.words.length} = ${total} слов`)
  ok(L.subtitles.words.every((w) => L.start + w.t0 < t) && R.subtitles.words.every((w) => R.start + w.t0 >= t - 1e-6), 'слова до разреза — левой части, после — правой')
  const joined = [...L.subtitles.words.map((w) => [w.text, L.start + w.t0]), ...R.subtitles.words.map((w) => [w.text, R.start + w.t0])]
  ok(joined.every(([x, a], k) => x === allAbs[k][0] && Math.abs(a - allAbs[k][1]) < 1e-9), 'время слов в ролике не изменилось')
  ok(phrasesOf(s.clips, L).every((c) => c.start < t) && phrasesOf(s.clips, R).every((c) => c.start >= t - 1e-6) && phrasesOf(s.clips, R).length > 0, 'фразы разошлись по частям')
  await ev(() => window.__history.checkpoint())
  await ev(() => window.__history.undo())
  s = await st()
  ok(s.clips.filter((c) => c.kind === 'group' && c.subtitles).length === 1 && folderOf(s.clips).subtitles.words.length === total, 'разрез отменяется одним шагом')
}

// ---------------------------------------------------------------------------------------------
section('Текст: WER на FLEURS и выдумки в паузах')
{
  // Пороги — замер S1 в Chrome (журнал): GigaAM 4,77, Parakeet+wav2vec2 4,48 на 40 фразах; допуск +1 пункт по плану
  const LIMIT = { ru: 4.77 + 1, en: 4.48 + 1 }
  for (const lang of ['ru', 'en']) {
    let errs = 0
    let total = 0
    for (const item of meta[lang].fleurs) {
      const r = await recognizeFile(item.file, lang)
      const ref = norm(item.text)
      errs += dist(norm(r.words.map((w) => w.text).join(' ')), ref)
      total += ref.length
    }
    const wer = (100 * errs) / total
    ok(wer <= LIMIT[lang], `${lang}: WER ${wer.toFixed(2)}% ≤ ${LIMIT[lang].toFixed(2)}%`)
    for (const k of ['file', 'music']) {
      const r = await recognizeFile(meta[lang].long[k], lang)
      const inGaps = r.words.filter((w) => meta[lang].long.gaps.some((g) => w.t0 > g.t0 + 0.15 && w.t0 < g.t1 - 0.15))
      ok(!inGaps.length && r.words.length > 150, `${lang}${k === 'music' ? ' под музыкой' : ''}: ${r.words.length} слов длинной речи, в тишине и музыке без речи — ни одного`)
    }
  }
}

section('Время слов на озвучке по словам')
for (const lang of ['ru', 'en']) {
  for (const fx of ['words', 'tight']) {
    const r = await recognizeFile(meta[lang][fx].file, lang)
    const truth = meta[lang][fx].words
    const pp = pairs(r.words.map(key), truth.map(key))
    const e = pp.map(([i, j]) => Math.abs(r.words[i].t0 - truth[j].t0) * 1000)
    ok(pp.length >= truth.length * 0.9 && pct(e, 0.5) <= 40 && pct(e, 0.95) <= 120, `${lang} ${fx === 'words' ? 'с паузами' : 'почти слитно'}: медиана ${pct(e, 0.5).toFixed(0)} мс ≤ 40, 95% ${pct(e, 0.95).toFixed(0)} мс ≤ 120, совпало ${pp.length}/${truth.length}`)
  }
}

// ---------------------------------------------------------------------------------------------
section('Язык «Авто» и несколько клипов в одну папку')
{
  await ev(() => window.__editor.setState({ clips: [], selection: [] }))
  await importFile(page, path.join(DIR, 'words-en.mp4'), 1)
  await page.waitForTimeout(400)
  const en = (await st()).clips.find((c) => c.kind === 'video')
  await select(en.id)
  await page.locator('[data-speech-tool]').click(); await page.locator('[data-make-subtitles]').click()
  await page.waitForSelector('[data-subtitles]')
  await page.locator('[data-sub-run]').click()
  await waitPhrases()
  const d = (await sub()).doc
  ok(d.lang === 'en' && d.model.startsWith('parakeet') && norm(d.words.map((w) => w.text).join(' ')).length >= 35, `«Авто» узнал английский: ${d.model}, ${d.words.length} слов`)
  await page.locator('[data-subtitles] [title="Закрыть (Esc)"]').click()

  // Два куска одного ролика подряд: одна папка, слова обоих
  await ev(({ id }) => {
    const S = window.__editor.getState()
    window.__cuts.splitClip(id, 14)
    const parts = S.clips.filter((c) => c.kind === 'video')
    window.__editor.getState().setSelection(window.__editor.getState().clips.filter((c) => c.kind === 'video').map((c) => c.id))
    void parts
  }, { id: en.id })
  await page.waitForTimeout(200)
  await page.locator('[data-speech-tool]').click(); await page.locator('[data-make-subtitles]').click()
  await page.waitForSelector('[data-subtitles]')
  await page.getByRole('button', { name: 'English' }).click()
  await page.locator('[data-sub-run]').click()
  await waitPhrases()
  const both = (await sub()).doc
  ok(both.source.clipIds.length === 2 && both.words.some((w) => w.t0 < 13) && both.words.some((w) => w.t0 > 15), `оба куска в одном документе: ${both.words.length} слов`)
  await page.locator('[data-sub-done]').click()
  await page.waitForTimeout(300)
  ok((await st()).clips.filter((c) => c.kind === 'group' && c.subtitles).length === 1, 'одна папка на оба клипа')
}

section('Отмена распознавания посреди')
{
  await ev(() => window.__editor.setState({ clips: [], selection: [] }))
  await importFile(page, path.join(DIR, 'long-ru.mp4'), 1)
  await page.waitForTimeout(400)
  const v = (await st()).clips.find((c) => c.kind === 'video')
  await select(v.id)
  await page.locator('[data-speech-tool]').click(); await page.locator('[data-make-subtitles]').click()
  await page.waitForSelector('[data-subtitles]')
  await page.getByRole('button', { name: 'Русский' }).click()
  await page.locator('[data-sub-run]').click()
  await page.waitForSelector('[data-sub-progress]')
  await page.getByRole('button', { name: 'Остановить' }).click()
  await page.waitForTimeout(1500)
  const r = await sub()
  ok(r.phase === 'idle' && !r.doc && !(await page.locator('[data-phrase]').count()), 'остановлено: ни текста, ни хода')
  ok(!folderOf((await st()).clips), 'в проекте ничего не появилось')

  // Снова — до конца, и это настоящее видео с речью: кадр с субтитром
  await page.locator('[data-sub-run]').click()
  await waitPhrases()
  await shot('v2-s1-real-window')
  await page.locator('[data-sub-done]').click()
  await page.waitForTimeout(400)
  const s = await st()
  const gg = folderOf(s.clips)
  const L = layoutRules(s.clips, gg)
  ok(L.good && L.gaps > 0 && L.held > 0, `длинная речь: пауза > 0,6 с — пустое место (${L.gaps}), короче — фраза держится (${L.held})`)
  await shot('v2-s1-real-timeline', true)
  const p = phrasesOf(s.clips, gg)[2]
  const mid = p.start + p.duration / 2
  const gap = gg.subtitles.words.length ? (() => {
    const list = phrasesOf(s.clips, gg)
    for (let k = 0; k + 1 < list.length; k++) if (list[k + 1].start - (list[k].start + list[k].duration) > 0.5) return list[k].start + list[k].duration + 0.2
    return null
  })() : null
  const white = (t) => ev(async (t) => {
    const { data, W, H } = await window.__frame.framePixels(Math.round(t * 30))
    let n = 0
    // Строки снизу вверх; полоса над безопасной зоной Reels (низ текста на 65% сверху): белые буквы фразы
    for (let y = Math.round(H * 0.3); y < Math.round(H * 0.48); y++) for (let x = 0; x < W; x += 2) {
      const i = (y * W + x) * 4
      if (data[i] > 240 && data[i + 1] > 240 && data[i + 2] > 240) n++
    }
    return n
  }, t)
  const on = await white(mid)
  const off = gap === null ? 0 : await white(gap)
  ok(on > 200 && off < on / 4, `кадр с фразой: белого текста ${on} точек, в паузе ${off}`)
  await ev((t) => window.__playback.seek(t), mid)
  await page.waitForTimeout(400)
  await shot('v2-s1-real-frame')
}

section('Без интернета: модели только из папки программы')
{
  await ev(async () => { for (const k of await caches.keys()) await caches.delete(k) })
  const outside = []
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url())
    if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') return route.fallback()
    outside.push(u.href)
    return route.abort()
  })
  // Новый воркер — модели читаются заново
  await page.reload()
  await ready()
  await page.waitForTimeout(500)
  const r = await recognizeFile('words-ru.wav', 'ru')
  ok(r.words.length >= 35, `распознано без интернета: ${r.words.length} слов`)
  ok(outside.length === 0, `запросов к чужим адресам: ${outside.length}`)
  await ctx.unroute('**/*')
}

ok(errors.length === 0, `нет ошибок в консоли (${errors.length})`)
await app.close()
finish()
