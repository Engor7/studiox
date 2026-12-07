// Индикаторы уровня у таймлайна и общая громкость ролика. Настоящий стерео wav (левый канал громче правого),
// кнопка, регулятор и сброс пика — мышью. Числа: пик на выходе в дБ по формуле, высота столбиков на холсте по шкале,
// громкость экспорта в настоящем файле (ffmpeg), перегруз по каналам, отмена одним шагом, перезагрузка.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { exportTo, finish, FIX, importFile, ok, open, OUT, section } from './lib.mjs'

const RATE = 48000
function wav(file, seconds, fn) {
  const n = Math.round(seconds * RATE), bytes = Buffer.alloc(44 + n * 4)
  bytes.write('RIFF', 0); bytes.writeUInt32LE(36 + n * 4, 4); bytes.write('WAVE', 8); bytes.write('fmt ', 12)
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(2, 22); bytes.writeUInt32LE(RATE, 24)
  bytes.writeUInt32LE(RATE * 4, 28); bytes.writeUInt16LE(4, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(n * 4, 40)
  for (let i = 0; i < n; i++) for (let c = 0; c < 2; c++) bytes.writeInt16LE(Math.round(fn(i / RATE, c) * 32767), 44 + (i * 2 + c) * 2)
  fs.writeFileSync(file, bytes)
}
// Левый 0,6 (−4,44 дБ), правый 0,25 (−12,04 дБ): 1 кГц, 3 с
const AMP = [0.6, 0.25]
const DB = AMP.map((a) => 20 * Math.log10(a))
const file = path.join(FIX, 'meters-tone.wav')
wav(file, 3, (t, c) => AMP[c] * Math.sin(2 * Math.PI * 1000 * t))

const app = await open({ viewport: { width: 1512, height: 1000 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms) => page.waitForTimeout(ms)
const master = () => ev(() => window.__editor.getState().project.masterVolume)
const peakDb = () => page.locator('[data-meter-peak]').getAttribute('data-peak').then(Number)
const clipLeds = () => page.locator('[data-meter-peak]').getAttribute('data-clip')
const play = async (ms) => {
  await ev(() => window.__playback.seek(0))
  await page.locator('[data-play]').click()
  await wait(ms)
}
const stop = async () => {
  if (await ev(() => window.__editor.getState().playing)) await page.locator('[data-play]').click()
}

await importFile(page, file, 1)
await ev(() => localStorage.removeItem('studiox.meters'))

section('Кнопка рядом с редактором кривых открывает колонку справа от всего таймлайна')
ok((await page.locator('[data-audio-meters]').count()) === 0, 'по умолчанию колонки нет')
const scrollW0 = await page.locator('[data-timeline-scroll]').evaluate((e) => e.clientWidth)
await page.locator('[data-meters-button]').click()
await wait(150)
ok((await page.locator('[data-meters-button]').getAttribute('aria-pressed')) === 'true', 'кнопка нажата')
const box = await page.locator('[data-audio-meters]').boundingBox()
const tl = await page.locator('[data-timeline-panel]').boundingBox()
ok(box && Math.abs(box.x + box.width - (tl.x + tl.width)) <= 1, `колонка у правого края таймлайна: ${box && Math.round(box.x + box.width)} / ${Math.round(tl.x + tl.width)}`)
// Отдельный блок справа от всего таймлайна: на всю высоту, рядом с панелью кнопок, а не под ней; линия под полосой — продолжение линии панели
const tbar = await page.locator('[data-timeline-transport]').evaluate((e) => e.parentElement.getBoundingClientRect().toJSON())
ok(Math.abs(box.y - tl.y) <= 2 && Math.abs(box.y + box.height - (tl.y + tl.height)) <= 1, `колонка на всю высоту таймлайна: ${Math.round(box.y)}…${Math.round(box.y + box.height)} / ${Math.round(tl.y)}…${Math.round(tl.y + tl.height)}`)
// Между таймлайном и колонкой щель блоков, 4 px (просьба 2026-12-07, gap-1 в Timeline.tsx)
ok(Math.abs(tbar.right + 4 - box.x) <= 1, `панель кнопок кончается у колонки, через щель 4 px: ${Math.round(tbar.right)} / ${Math.round(box.x)}`)
const headBottom = await page.locator('[data-audio-meters] > div').first().evaluate((e) => e.getBoundingClientRect().bottom)
ok(Math.abs(headBottom - tbar.bottom) <= 0.5, `линия под полосой вровень с линией панели: ${headBottom} / ${tbar.bottom}`)
const scrollW1 = await page.locator('[data-timeline-scroll]').evaluate((e) => e.clientWidth)
ok(Math.abs(scrollW0 - scrollW1 - box.width - 4) <= 1, `дорожки сузились ровно на колонку и щель: ${scrollW0} → ${scrollW1}, колонка ${box.width}`)
ok((await page.locator('[data-meter-peak]').textContent()) === '−∞', 'в тишине пик «−∞»')
ok((await page.locator('[data-master-db]').textContent()) === '0,0', 'общая громкость 0,0 дБ')
await page.locator('[data-timeline-panel]').screenshot({ path: path.join(OUT, 'v3-meters-quiet.png') })
// Столбики от верха до низа шкалы (отступы 20 и 14 px), крайние риски — в их пределах, полоска регулятора — одна линия
const span = await page.locator('[data-meter-canvas]').evaluate((cv) => {
  const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data, dpr = cv.width / cv.clientWidth, x = Math.round(5 * dpr)
  let first = null, last = null
  for (let y = Math.round(16 * dpr); y < cv.height; y++) if (d[(y * cv.width + x) * 4 + 3] > 0) { first ??= y; last = y }
  const r = cv.getBoundingClientRect()
  return { top: r.top + first / dpr, bottom: r.top + (last + 1) / dpr, H: cv.clientHeight, ctop: r.top }
})
ok(span.top - span.ctop === 20 && span.ctop + span.H - span.bottom === 14, `деления столбиков ровно по шкале: сверху ${span.top - span.ctop}, снизу ${span.ctop + span.H - span.bottom} px`)
// Дорожка регулятора — риски, прижатые к правому краю: длинные на делениях шкалы вровень с рисками у столбиков (просьба 2026-12-07)
const rungs = await page.locator('[data-fader-rung]').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { right: r.right, top: r.top, bottom: r.bottom, major: e.dataset.faderRung === 'major' } }))
// Линейка регулятора и цифры — внутри столбиков на 3 px сверху и снизу (просьба 2026-12-07)
const rungTop = Math.min(...rungs.map((r) => r.top)), rungBottom = Math.max(...rungs.map((r) => r.bottom))
ok(Math.abs(rungTop - span.top - 3) <= 0.01 && Math.abs(span.bottom - rungBottom - 3.5) <= 0.01, `линейка регулятора внутри столбиков: сверху ${rungTop - span.top}, снизу ${span.bottom - rungBottom} px (риска 0,5 px)`)
ok((await page.locator('[data-audio-meters] [data-tick]').count()) === 0, 'у цифр шкалы рисок нет')
const rights = new Set(rungs.map((r) => r.right))
ok(rungs.length >= 10 && rights.size === 1, `дорожка регулятора из ${rungs.length} рисок, правые края вровень: ${[...rights].join(', ')}`)
const majorTops = rungs.filter((r) => r.major).map((r) => r.top).sort((a, b) => a - b)
// Цифры — по начертанию (метрики шрифта), а не по строке: у строки сверху и снизу пустые поля
const ink = await page.locator('[data-audio-meters] [data-mark]').evaluateAll((els) => els.map((e) => {
  const cs = getComputedStyle(e), g = document.createElement('canvas').getContext('2d')
  g.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
  const m = g.measureText(e.textContent), r = e.getBoundingClientRect()
  const base = r.top + (r.height - m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2 + m.fontBoundingBoxAscent
  return { text: e.textContent, top: base - m.actualBoundingBoxAscent, bottom: base + m.actualBoundingBoxDescent }
}))
ink.sort((a, b) => a.top - b.top)
ok(Math.abs(ink[0].top - span.top - 3) <= 0.3 && Math.abs(span.bottom - ink.at(-1).bottom - 3) <= 0.3, `крайние цифры внутри столбиков на 3 px: «${ink[0].text}» сверху ${(ink[0].top - span.top).toFixed(2)}, «${ink.at(-1).text}» снизу ${(span.bottom - ink.at(-1).bottom).toFixed(2)} px`)
// Средние цифры — напротив длинных рисок регулятора (крайние прижаты к краям столбиков и могут быть сдвинуты)
const inner = ink.slice(1, -1).map((m) => (m.top + m.bottom) / 2)
ok(majorTops.length === ink.length && inner.every((y, i) => Math.abs(majorTops[i + 1] + 0.5 - y) <= 1), `длинные риски регулятора напротив цифр шкалы: ${majorTops.length}`)
// Подписи шкалы справа от столбиков; ручка однотонная, без полоски внутри
const canvasR = (await page.locator('[data-meter-canvas]').boundingBox()), labelL = Math.min(...(await page.locator('[data-audio-meters] [data-mark]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().left))))
const gapR = labelL - (canvasR.x + canvasR.width)
ok(gapR >= 6, `цифры шкалы справа от столбиков с отступом: ${gapR} px`)
// Поля по краям колонки одинаковые: слева до ручки и справа после самой длинной подписи; ручка не выглядывает за риски (просьба 2026-12-07)
const colBox = await page.locator('[data-audio-meters]').boundingBox(), knobBox = await page.locator('[data-master-thumb]').boundingBox()
const labelR = Math.max(...(await page.locator('[data-audio-meters] [data-mark]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().right))))
const padL = knobBox.x - colBox.x, padR = colBox.x + colBox.width - labelR
ok(Math.abs(padL - padR) <= 0.5, `поля колонки одинаковые: слева ${padL.toFixed(2)}, справа ${padR.toFixed(2)} px`)
const gapL = canvasR.x - [...rights][0]
ok(Math.abs(gapL - gapR) <= 0.01, `зазор до столбиков одинаковый: слева от рисок ${gapL}, справа до цифр ${gapR} px`)
const over = knobBox.x + knobBox.width - [...rights][0]
ok(over === 3 && knobBox.height === 7, `ручка 7 px высотой и заходит за риски на ${over} px`)
const knobStyle = await page.locator('[data-master-thumb]').evaluate((e) => ({ kids: e.children.length, img: getComputedStyle(e).backgroundImage }))
ok(knobStyle.kids === 0 && knobStyle.img === 'none', `ручка одного цвета: без полоски (${knobStyle.kids}) и градиента (${knobStyle.img})`)

section('Воспроизведение: пик в дБ и высота столбиков по шкале')
await play(900)
const p1 = await peakDb()
// Пик синуса по отсчётам 44,1 кГц ниже амплитуды не больше чем на cos(π·1000/44100) → 0,02 дБ, плюс 16 бит: допуск 0,1 дБ
ok(Math.abs(p1 - DB[0]) <= 0.1, `пик = громкий канал ${DB[0].toFixed(2)} дБ: ${p1}`)
const bars = await page.locator('[data-meter-canvas]').evaluate((cv) => {
  const g = cv.getContext('2d'), { width: w, height: h } = cv
  const d = g.getImageData(0, 0, w, h).data
  const dpr = w / cv.clientWidth
  // Верх освещённой части: первая сверху строка столбика ярче неосвещённых делений (альфа > 0,5) ниже лампочки
  const topLit = (x) => {
    for (let y = Math.round(20 * dpr); y < h; y++) if (d[(y * w + x) * 4 + 3] > 128) return y / dpr
    return null
  }
  return { L: topLit(Math.round(5 * dpr)), R: topLit(Math.round(19 * dpr)), h: h / dpr }
})
const yOf = (db, h) => 20 + (1 - (db + 60) / (20 * Math.log10(2) + 60)) * (h - 34)
// Столбик идёт делениями по 3 px, отметка пика 2 px над ними: верх — не дальше одного деления от уровня
for (const [i, k] of [[0, 'L'], [1, 'R']]) ok(Math.abs(bars[k] - yOf(DB[i], bars.h)) <= 3, `столбик ${k} на ${DB[i].toFixed(1)} дБ: верх ${bars[k]?.toFixed(1)} px, шкала ${yOf(DB[i], bars.h).toFixed(1)}`)
ok(bars.R - bars.L > 15, `правый ниже левого на ${(bars.R - bars.L).toFixed(1)} px (разница 7,6 дБ)`)
ok((await clipLeds()) === '00', 'перегруза нет')
await page.locator('[data-timeline-panel]').screenshot({ path: path.join(OUT, 'v3-meters-play.png') })
await page.locator('[data-audio-meters]').screenshot({ path: path.join(OUT, 'v3-meters-play-zoom.png') })
await stop()
// После остановки столбики плавно опускаются: через 0,3 с ещё видны. Отметка пика держится 1,5 с и спадает 26 дБ/с:
// от −4,4 дБ до −60 — ещё 2,1 с, всего 3,6 с — через 4,3 с погасло всё
await wait(300)
const falling = await page.locator('[data-meter-canvas]').evaluate((cv) => {
  const g = cv.getContext('2d'), d = g.getImageData(0, 0, cv.width, cv.height).data
  let n = 0
  for (let i = 3; i < d.length; i += 4) n += d[i] > 128 ? 1 : 0
  return n
})
ok(falling > 0, `через 0,3 с после остановки столбики ещё опускаются: ${falling} ярких точек`)
await wait(4000)
const gone = await page.locator('[data-meter-canvas]').evaluate((cv) => {
  const g = cv.getContext('2d'), w = cv.width, d = g.getImageData(0, 0, w, cv.height).data
  const dpr = w / cv.clientWidth
  let n = 0
  for (let y = Math.round(20 * dpr); y < cv.height; y++) for (let x = 0; x < w; x++) n += d[(y * w + x) * 4 + 3] > 128 ? 1 : 0
  return n
})
ok(gone === 0, `через 4,3 с столбики и отметки пика погасли: ${gone} ярких точек`)
ok(Math.abs((await peakDb()) - DB[0]) <= 0.1, 'пик за проигрывание остаётся после остановки')

section('Регулятор общей громкости мышью: −6 дБ, одна отмена')
const track = await page.locator('[data-master-fader]').boundingBox()
const thumb = await page.locator('[data-master-thumb]').boundingBox()
const scaleH = (await page.locator('[data-fader-track]').boundingBox()).height
const pxPerDb = scaleH / (20 * Math.log10(2) + 60)
const cx = thumb.x + thumb.width / 2, cy = thumb.y + thumb.height / 2
await page.mouse.move(cx, cy)
await page.mouse.down()
await page.mouse.move(cx, cy + 3 * pxPerDb, { steps: 3 })
await page.mouse.move(cx, cy + 6 * pxPerDb, { steps: 4 })
await page.mouse.up()
const m1 = await master()
const db1 = 20 * Math.log10(m1)
// Мышь двигается по целым пикселям: допуск — один пиксель шкалы в дБ
ok(Math.abs(db1 + 6) <= 1 / pxPerDb + 0.01, `регулятор на −6 дБ: ${db1.toFixed(2)} (пиксель = ${(1 / pxPerDb).toFixed(2)} дБ)`)
ok((await page.locator('[data-master-db]').textContent()) === `−${Math.abs(Math.round(db1 * 10) / 10).toFixed(1).replace('.', ',')}`, `подпись: ${await page.locator('[data-master-db]').textContent()}`)
const thumbY = (await page.locator('[data-master-thumb]').boundingBox()).y - thumb.y
ok(Math.abs(thumbY - 6 * pxPerDb) <= 1.5, `ручка опустилась на 6 дБ шкалы: ${thumbY.toFixed(1)} px из ${(6 * pxPerDb).toFixed(1)}`)
await play(900)
const p2 = await peakDb()
ok(Math.abs(p2 - (DB[0] + db1)) <= 0.1, `пик на выходе с общей громкостью: ${p2} = ${(DB[0] + db1).toFixed(2)}`)
await stop()
await page.keyboard.press('Meta+z')
await wait(100)
ok((await master()) === 1, `⌘Z одним шагом вернул 0 дБ: ${await master()}`)
await page.keyboard.press('Meta+Shift+z')
await wait(100)
ok((await master()) === m1, '⌘⇧Z вернул регулятор')
await page.locator('[data-master-fader]').dblclick({ position: { x: 12, y: track.height - 4 } })
await wait(100)
ok((await master()) === 1, 'двойной клик — 0 дБ')

section('Экспорт: общая громкость в настоящем файле')
const volume = (f) => {
  const out = execFileSync('sh', ['-c', `ffmpeg -hide_banner -i "${f}" -af volumedetect -f null - 2>&1 | grep -E 'mean_volume|max_volume'`], { encoding: 'utf8' })
  return { mean: Number(out.match(/mean_volume: (-?[\d.]+)/)[1]), max: Number(out.match(/max_volume: (-?[\d.]+)/)[1]) }
}
const full = volume(await exportTo(page, 'v3-meters-0db'))
await ev(() => window.__editor.getState().setProject({ masterVolume: 0.5 }))
const half = volume(await exportTo(page, 'v3-meters-6db'))
// AAC сохраняет громкость синуса с точностью до сотых дБ; volumedetect округляет до 0,1
ok(Math.abs(half.mean - full.mean + 6.02) <= 0.15, `средняя громкость файла тише на 6,02 дБ: ${full.mean} → ${half.mean}`)
const neutral = await ev(async () => {
  const s = window.__editor.getState()
  const a = await window.__exporter.mixAudio(s.clips, s.assets, 1, s.project.fps, 0, () => false)
  const b = await window.__exporter.mixAudio(s.clips, s.assets, 1, s.project.fps, 0, () => false, 1)
  const c = await window.__exporter.mixAudio(s.clips, s.assets, 1, s.project.fps, 0, () => false, 0.5)
  let same = 0, ratio = 0
  for (let ch = 0; ch < 2; ch++) {
    const x = a.getChannelData(ch), y = b.getChannelData(ch), z = c.getChannelData(ch)
    for (let i = 0; i < x.length; i++) {
      same = Math.max(same, Math.abs(x[i] - y[i]))
      ratio = Math.max(ratio, Math.abs(z[i] - x[i] * 0.5))
    }
  }
  return { same, ratio }
})
ok(neutral.same === 0, `0 дБ — сведение до бита как без регулятора: ${neutral.same}`)
ok(neutral.ratio < 1e-7, `0,5 — каждый отсчёт ровно вдвое тише: ${neutral.ratio}`)

section('Перегруз по каналу: лампочка, сброс кликом')
// Выше верха шкалы (отступ 20 px) — упор: ровно +6 дБ
await page.locator('[data-master-fader]').click({ position: { x: 12, y: 8 } })
await wait(100)
ok((await master()) === 2, `клик по верху шкалы — +6 дБ: ${await master()}`)
await play(900)
ok((await clipLeds()) === '10', `перегруз только в левом (0,6 × 2 > 1), правый 0,5 — нет: ${await clipLeds()}`)
ok((await page.locator('[data-meter-peak]').evaluate((e) => e.classList.contains('text-red-400'))), 'пик красный')
await page.locator('[data-audio-meters]').screenshot({ path: path.join(OUT, 'v3-meters-clip-zoom.png') })
await stop()
await wait(200)
await page.locator('[data-meter-peak]').click()
ok((await clipLeds()) === '00' && (await page.locator('[data-meter-peak]').textContent()) === '−∞', 'клик по пику погасил лампочки и сбросил пик')

section('Перезагрузка, закрытие, высота таймлайна')
await ev(() => window.__editor.getState().setProject({ masterVolume: 0.25 }))
await ev(() => window.__persist.flush())
await page.reload()
await page.waitForFunction(() => window.__editor?.getState().clips.length > 0)
await wait(300)
ok((await master()) === 0.25, `общая громкость пережила перезагрузку: ${await master()}`)
ok((await page.locator('[data-audio-meters]').count()) === 1, 'колонка открыта после перезагрузки')
ok((await page.locator('[data-master-db]').textContent()) === '−12,0', `подпись −12,0: ${await page.locator('[data-master-db]').textContent()}`)
// Низкий таймлайн: деления реже, но 0 на месте
await page.locator('[data-timeline-resize]').dblclick()
await page.locator('[data-timeline-resize]').hover()
const rb = await page.locator('[data-timeline-resize]').boundingBox()
await page.mouse.move(rb.x + 200, rb.y + rb.height / 2)
await page.mouse.down()
await page.mouse.move(rb.x + 200, rb.y + 160, { steps: 5 })
await page.mouse.up()
await wait(200)
const marks = await page.locator('[data-audio-meters] [data-mark]').allTextContents()
ok(marks.includes('0'), `в низком таймлайне деления ${marks.join(' ')} — есть 0`)
await page.locator('[data-timeline-panel]').screenshot({ path: path.join(OUT, 'v3-meters-low.png') })
await page.locator('[data-meters-button]').click()
await wait(100)
ok((await page.locator('[data-audio-meters]').count()) === 0, 'кнопка закрывает колонку')
await ev(() => window.__editor.getState().setProject({ masterVolume: 1 }))
await ev(() => localStorage.removeItem('studiox.meters'))

ok(errors.length === 0, `нет ошибок в консоли${errors.length ? ': ' + errors.join(' | ') : ''}`)
await app.close()
finish()
