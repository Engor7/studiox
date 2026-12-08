/// Инструменты на составном клипе (2026-12-08, жалоба пользователя): паузы убраны, части соединены ⌘J — и «Речь»
/// (субтитры, монтаж по тексту, паузы), «Вырезать объект» и «Трекинг» работают с ним как с одним видео.
/// Запуск: node e2e/compound-tools.mjs
import path from 'node:path'
import { FIX, ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  const page = h.page
  const clips = () => h.ev(() => JSON.parse(JSON.stringify(window.__editor.getState().clips)))
  const pe = () => h.ev(() => JSON.parse(JSON.stringify(window.__autoEdit.usePauseEditor.getState())))
  const videos = (list) => list.filter((c) => c.kind === 'video').sort((a, b) => a.start - b.start)

  // ---------------- машина: вырез и трекинг ----------------
  await h.reset([1080, 1920], 30)
  const car = await h.media(path.join(FIX, 'c2-car.mp4'))
  // Два куска вырезаны (как паузы), части — ⌘J
  await h.ev((id) => {
    // Края — по кадрам проекта (после импорта видео частота бывает не 30), как округляют команды
    const fps = window.__editor.getState().project.fps, q = (t) => Math.round(t * fps) / fps
    window.__autoEdit.applyEditPlan({ clipId: id, cuts: [[0.5, 0.8], [1.2, 1.4]].map(([a, b]) => ({ a: q(a), b: q(b), kind: 'manual', on: true })) }, { allTracks: true })
  }, car)
  await h.wait(200)
  const cparts = videos(await clips())
  await h.ev((ids) => window.__editor.getState().setSelection(ids), cparts.map((c) => c.id))
  await page.keyboard.press('Meta+J')
  await h.wait(300)
  const cg = (await clips()).find((c) => c.compound)
  ok(!!cg && cparts.length === 3, `машина: составной клип из ${cparts.length} частей`)

  section('«Вырезать объект» у составного клипа')
  await h.ev(() => window.__playback.seek(1.0))
  await h.wait(150)
  ok(await page.locator('[data-cut-tool]').isEnabled(), 'кнопка «Вырезать объект» активна')
  await page.locator('[data-cut-tool]').click()
  await page.waitForFunction(() => !!window.__editor.getState().cut.subjectId)
  ok(await page.locator('[data-cut-gap]').count() === 2, 'на шкале окна притушены два вырезанных куска')
  const r = await page.locator('[data-cut-preview]').boundingBox()
  await page.mouse.click(r.x + r.width * 0.5, r.y + r.height * 0.55)
  await page.waitForFunction(() => { const s = window.__editor.getState(); return s.subjects.find((x) => x.id === s.cut.subjectId)?.keyframes[0]?.result }, null, { timeout: 120000 })
  const sub = await h.ev(() => { const s = window.__editor.getState(); return s.subjects.find((x) => x.id === s.cut.subjectId) })
  ok(sub.start === 0 && sub.end === 19, `объект на всех кадрах клипа: ${sub.start}–${sub.end}`)
  await page.locator('[data-cut-run] button').last().click()
  await page.waitForFunction((id) => window.__editor.getState().runtime[id]?.phase === 'idle' && window.__masks.count(id, 'coarse') >= 20, sub.id, { timeout: 180000 })
  await page.locator('[data-cut-modal]').screenshot({ path: path.join(path.dirname(new URL(import.meta.url).pathname), 'out', 'compound-tools-cut.png') })
  await page.getByRole('button', { name: 'Убрать фон', exact: true }).click()
  await h.wait(500)
  const cut = await h.ev(() => { const s = window.__editor.getState(); return s.clips.filter((c) => c.kind === 'video').map((c) => ({ applied: !!c.cutout?.applied, subs: s.subjects.filter((x) => x.clipId === c.id).map((x) => window.__masks.count(x.id, 'coarse')) })) })
  ok(cut.length === 3 && cut.every((c) => c.applied && c.subs.length === 1 && c.subs[0] >= 4), `фон убран у всех частей, маски у каждой: ${cut.map((c) => c.subs.join()).join(' / ')}`)
  await h.strip('compound-tools-cut-frames', [3, 14, 24, 33], { width: 240, cols: 4 })
  await h.undo(1)
  await h.wait(300)
  ok((await clips()).filter((c) => c.kind === 'video').every((c) => !c.cutout?.applied), 'одна отмена возвращает фон всем частям')

  section('«Трекинг» у составного клипа')
  await h.ev(() => window.__playback.seek(0))
  await h.select(cg.id)
  await h.wait(250)
  ok(await page.locator('[data-track-point]').isEnabled(), 'кнопка «Трекинг» активна')
  await page.locator('[data-track-point]').click()
  await h.wait(300)
  let tracks = (await clips()).filter((c) => c.kind === 'video').map((c) => c.tracks)
  ok(tracks.every((t) => t.length === 1 && t[0].id === tracks[0][0].id), 'одна точка — общая у всех частей')
  ok(await page.locator('[data-track-box]').count() === 1 && await page.locator('[data-inspector-panel] [data-section="Трекинг"]').count() === 1, 'рамка на холсте и раздел «Трекинг» в панели составного клипа')
  // Видео 854×480 вписано по ширине кадра 1080×1920: фара — 0,715 / 0,30 кадра видео
  const vy0 = (1920 - 1080 * 480 / 854) / 2 / 1920, vh = 1080 * 480 / 854 / 1920
  const light = [0.715, vy0 + 0.30 * vh]
  await h.drag([0.5, 0.5], light)
  await h.wait(200)
  await page.locator('[data-track-run="all"]').click()
  await page.waitForFunction(() => !window.__tracking.useTracking.getState().run, null, { timeout: 60000 })
  await h.wait(200)
  const good = await h.ev(() => { const v = window.__editor.getState().clips.find((c) => c.kind === 'video'); return v.tracks[0].samples.filter((s) => s.q > 0).length })
  ok(good === 20, `«Весь слой» посчитал все кадры клипа: ${good}`)
  const tid = await h.text('БЫСТРО', { fontSize: 100, position: [light[0] * 1080 - 120, (light[1] + 0.1) * 1920, 0] })
  await h.select(tid)
  await h.wait(200)
  const sel = page.locator('[data-follow-select]')
  ok(await sel.locator('option').count() === 2, 'в «Следовать за» точка один раз, а не по части')
  await sel.selectOption(await sel.locator('option', { hasText: 'Точка 1' }).getAttribute('value'))
  await h.wait(200)
  const tc = (await clips()).find((c) => c.id === tid)
  ok(tc.follow?.videoId === cg.id, 'подпись едет за точкой составного клипа')
  // Подпись держит одно место у фары во всех частях: точка — по части, что в кадре
  const rel = await h.ev(({ tid }) => {
    const S = window.__editor.getState(), P = S.project, out = []
    const c = S.clips.find((x) => x.id === tid)
    const parts = S.clips.filter((x) => x.kind === 'video').sort((a, b) => a.start - b.start)
    for (const n of [0, 6, 12, 18, 24, 30, 35]) {
      const t = n / P.fps + 1e-6, v = parts.find((p) => t >= p.start && t < p.start + p.duration)
      if (!v) throw new Error(`кадр ${n} вне частей`)
      const p = window.__tracking.trackAt(v.tracks[0], v.srcIn + (t - v.start)), m = window.__transform.worldMat4(S.clips, v, t, P.fps, P)
      const [lx, ly] = window.__tracking.trackLocal(v.tracks[0], p.x, p.y, P)
      const w = window.__transform.worldMat4(S.clips, c, t, P.fps, P)
      out.push([w[12] - (m[0] * lx + m[4] * ly + m[12]), w[13] - (m[1] * lx + m[5] * ly + m[13])])
    }
    return out
  }, { tid })
  const spread = Math.max(...rel.map((q) => Math.hypot(q[0] - rel[0][0], q[1] - rel[0][1])))
  ok(spread < 0.01, `подпись едет с фарой через стыки частей: разброс ${spread.toFixed(4)} px`)
  await h.shot('compound-tools-track')
  await h.strip('compound-tools-track-frames', [0, 6, 12, 18, 24, 30, 35], { width: 240, cols: 6 })

  // ---------------- речь ----------------
  await h.reset([1080, 1920], 30)
  const vid = await h.media(path.join(FIX, 'speech/rough-ru.mp4'))
  // Подготовка: паузы убраны, как делал пользователь
  await h.ev(async (id) => {
    const plan = await window.__autoEdit.planPauses(id, { min: 0.5, keep: 0.3, mode: 'loud' })
    window.__autoEdit.applyEditPlan(plan, { allTracks: true })
  }, vid)
  await h.wait(300)
  const parts0 = videos(await clips())
  ok(parts0.length >= 3, `паузы убраны: частей ${parts0.length}`)

  section('⌘J — составной клип')
  await h.ev((ids) => window.__editor.getState().setSelection(ids), parts0.map((c) => c.id))
  await page.keyboard.press('Meta+J')
  await h.wait(300)
  let all = await clips()
  const g = all.find((c) => c.kind === 'group' && c.compound)
  ok(!!g && videos(all).every((c) => c.parent === g.id), `составной клип из ${parts0.length} частей`)
  ok(await h.ev(() => window.__editor.getState().selection.join()) === g.id, 'выделен составной клип')

  section('«Речь» → «Субтитры»')
  ok(await page.locator('[data-speech-tool]').isEnabled(), 'кнопка «Речь» активна')
  await page.locator('[data-speech-tool]').click()
  await page.locator('[data-make-subtitles]').click()
  await h.wait(200)
  const sources = await h.ev(() => window.__subEditor.useSubEditor.getState().sources)
  ok(sources.length === parts0.length && sources.every((id) => parts0.some((p) => p.id === id)), `окно субтитров по частям: ${sources.length}`)
  await page.locator('[data-sub-run]').click()
  await page.waitForFunction(() => { const s = window.__subEditor.useSubEditor.getState(); return s.doc && s.phase !== 'running' }, null, { timeout: 180000 })
  const nWords = await h.ev(() => window.__subEditor.useSubEditor.getState().doc.words.length)
  ok(nWords > 30, `распознано слов: ${nWords}`)
  await page.locator('[data-sub-done]').click()
  await h.wait(300)
  all = await clips()
  const subs = all.find((c) => c.kind === 'group' && c.subtitles)
  ok(!!subs && !subs.parent && Math.abs(subs.start - g.start) < 0.05, 'папка субтитров над составным клипом, а не внутри')
  await h.shot('compound-tools-subs')

  section('«Речь» → «Монтаж по тексту»')
  await h.ev((id) => window.__editor.getState().setSelection([id]), g.id)
  await h.wait(150)
  await page.locator('[data-speech-tool]').click()
  await page.locator('[data-text-edit]').click()
  await page.waitForFunction(() => { const s = window.__autoEdit.usePauseEditor.getState(); return (s.words && s.phase !== 'running') || s.textPhase === 'error' }, null, { timeout: 120000 })
  let s = await pe()
  ok(s.clipId === g.id && s.words?.length > 30 && s.wordsFrom === 'subtitles', `слова составного клипа из субтитров: ${s.words?.length}`)
  ok(s.marks.fillers.length >= 2, `найдены звуки раздумья: ${s.marks.fillers.length}`)
  await page.locator('[data-rough-fillers]').click()
  s = await pe()
  ok(s.textCuts.length >= 2 && s.textCuts.every((k) => k.a >= g.start - 1e-6 && k.b <= g.start + g.duration + 1e-6), `вырезы внутри клипа: ${s.textCuts.length}`)
  ok((await page.locator(`[data-clip="${g.id}"] [data-word-mark]`).count()) === s.textCuts.length, 'отметки вырезов — на блоке составного клипа')
  await page.locator('[data-pauses-panel]').screenshot({ path: path.join(path.dirname(new URL(import.meta.url).pathname), 'out', 'compound-tools-text.png') })
  const total = Number((await page.locator('[data-pause-total]').getAttribute('data-pause-total')).split('|')[1])
  const dur0 = (await clips()).find((c) => c.id === g.id).duration
  await page.locator('[data-pause-apply]').click()
  await h.wait(300)
  all = await clips()
  const groups = all.filter((c) => c.kind === 'group' && c.compound)
  const g1 = groups[0]
  ok(groups.length === 1 && g1.id === g.id, `составной клип остался одним блоком (${groups.length})`)
  ok(Math.abs(dur0 - g1.duration - total) < 1e-3, `короче на обещанное: ${(dur0 - g1.duration).toFixed(3)} с (${total.toFixed(3)})`)
  ok(videos(all).every((c) => c.parent === g.id) && videos(all).length > parts0.length, `части внутри: ${videos(all).length}`)
  await h.shot('compound-tools-text-done')

  section('«Речь» → «Убрать паузы»')
  await page.locator('[data-speech-tool]').click()
  await page.locator('[data-auto-pauses]').click()
  await page.waitForFunction(() => { const s = window.__autoEdit.usePauseEditor.getState(); return s.clipId && s.phase !== 'running' }, null, { timeout: 120000 })
  s = await pe()
  ok(s.clipId === g.id && s.phase === 'idle', `анализ пауз составного клипа: ${s.phase}, пауз ${s.cuts.length}`)
  await page.locator('[data-pauses-close]').click()
})
