/// Фокус камеры закреплён сверху своего уровня (просьба 2026-12-06): строка фокуса только для фокусов, всегда над остальными
/// строками уровня — в корне над всеми, в папке над её содержимым. Фокусов на строке может быть несколько, друг за другом:
/// кнопка добавляет новый с плейхеда до следующего, ⌘D ставит копию на ту же строку после оригинала, ⌘V — на строку фокуса.
/// Строку нельзя опустить, другие слои не встают над ней и не ложатся на неё; в папку её кладут как обычно.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  const page = h.page
  const settle = () => h.wait(340)
  const seek = (t) => h.ev((t) => window.__playback.seek(t), t)
  /** Строки уровня снизу вверх: id строки и виды клипов на ней. parent — id папки, null — корень. */
  const rows = (parent = null) => h.ev((parent) => {
    const all = window.__editor.getState().clips, idx = window.__tracks.trackIndex(all)
    const list = parent ? idx.rows.get(all.find((c) => c.id === parent).track).children : idx.roots
    return list.map((r) => ({ id: r.id, kinds: [...new Set(r.clips.map((c) => c.kind))].join(), clips: r.clips.map((c) => c.id) }))
  }, parent)
  const focuses = () => h.ev(() => window.__editor.getState().clips.filter((c) => c.kind === 'focus').map((c) => ({ id: c.id, track: c.track, parent: c.parent, start: +c.start.toFixed(3), end: +(c.start + c.duration).toFixed(3) })))
  const valid = () => h.ev(() => {
    const all = window.__editor.getState().clips
    return all.every((c) => window.__tracks.fits(all, c.track, c.start, c.start + c.duration, c.id))
  })
  const topIsFocus = (list) => list.at(-1)?.kinds === 'focus' && list.slice(0, -1).every((r) => !r.kinds.split(',').includes('focus'))
  const label = (id) => page.locator(`[data-layer-name="${id}"]`)
  const block = (id) => page.locator(`[data-clip="${id}"]`)
  const mid = async (loc, fy = 0.5) => {
    const b = await loc.boundingBox()
    if (!b) throw Error('элемент не виден')
    return { x: b.x + Math.min(b.width / 2, 65), y: b.y + b.height * fy }
  }
  const drag = async (from, to) => {
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 14 })
    await page.mouse.up()
    await settle()
  }
  const addFocus = async () => { await page.locator('[data-add-focus]').click(); await settle() }

  await h.reset([1080, 1920], 30)
  const a = await h.shape([0.9, 0.2, 0.2, 1], [400, 400])
  const b = await h.shape([0.2, 0.9, 0.2, 1], [300, 300])
  const c = await h.shape([0.2, 0.2, 0.9, 1], [200, 200])
  await h.select([]); await seek(0); await settle()

  section('Кнопка: первый фокус на весь ролик на верхней строке, повтор под плейхедом выделяет его')
  await addFocus()
  let f = await focuses()
  ok(f.length === 1 && f[0].start === 0 && f[0].end === 4 && f[0].parent === null, `один фокус 0–4 с в корне: ${JSON.stringify(f)}`)
  ok(topIsFocus(await rows()), 'строка фокуса — верхняя в корне')
  const f1 = f[0].id
  await h.select([a]); await addFocus()
  f = await focuses()
  ok(f.length === 1 && (await h.ev(() => window.__editor.getState().selection.join())) === f1, 'под плейхедом уже фокус — второй не добавлен, выделен существующий')
  await h.patch(f1, { duration: 2 }); await seek(2.5); await settle()
  await addFocus()
  f = await focuses()
  const f2 = f.find((x) => x.id !== f1)
  ok(f.length === 2 && f2 && f2.track === f[0].track && f2.start === 2.5 && f2.end === 4, `второй фокус на той же строке с плейхеда до конца ролика: ${JSON.stringify(f2)}`)
  ok(topIsFocus(await rows()) && (await rows()).length === 4, 'строк четыре: три фигуры и одна строка фокуса сверху')
  await h.shot('v3-focus-pin-button')

  section('⌘D: копия на той же строке, в первом свободном месте после оригинала')
  await h.select([f1]); await settle()
  await page.keyboard.press('Meta+KeyD'); await settle()
  f = await focuses()
  const f3 = f.find((x) => x.id !== f1 && x.id !== f2.id)
  ok(f.length === 3 && f3 && f3.track === f2.track && f3.start === 4 && f3.end === 6, `копия 0–2 с не влезла в 2–2,5 с и встала после второго фокуса, 4–6 с: ${JSON.stringify(f3)}`)
  ok(topIsFocus(await rows()) && await valid(), 'строка фокуса по-прежнему одна и сверху, наездов нет')
  await page.keyboard.press('Meta+KeyZ'); await settle()
  ok((await focuses()).length === 2, 'копия отменяется одним шагом')
  await page.keyboard.press('Meta+Shift+KeyZ'); await settle()
  ok((await focuses()).length === 3, 'и возвращается повтором')

  section('Перестановка за название: фигура не встаёт над фокусом, фокус не опускается')
  await seek(0); await settle()
  const before = await rows()
  await drag(await mid(label(a)), await mid(label(f1), 0.1))
  let r = await rows()
  ok(topIsFocus(r) && r.at(-2).clips.includes(a), `фигуру несли на самый верх — она встала сразу под фокусом: ${r.map((x) => x.kinds).join(' | ')}`)
  await drag(await mid(label(f1)), await mid(label(b), 0.9))
  r = await rows()
  ok(topIsFocus(r) && r.at(-1).clips.length === 3, 'строку фокуса тянули вниз — она осталась сверху со всеми тремя фокусами')
  ok(before.length === r.length && await valid(), 'число строк прежнее, наездов нет')
  await h.shot('v3-focus-pin-reorder')

  section('Перенос за блок на строку фокуса: строку не делит, ложится под ней')
  await h.select([]); await settle()
  const fb = await mid(block(f1))
  const from = await mid(block(c))
  await drag(from, { x: from.x, y: fb.y })
  r = await rows()
  ok(topIsFocus(r) && r.at(-1).clips.length === 3 && !r.at(-1).clips.includes(c), `фигура не легла на строку фокуса: ${r.map((x) => x.kinds).join(' | ')}`)
  ok(r.at(-2).clips.includes(c) && await valid(), 'фигура на новой строке прямо под фокусом')
  const sb = await mid(block(b))
  const fFrom = await mid(block(f1))
  await drag(fFrom, { x: fFrom.x, y: sb.y })
  r = await rows()
  ok(topIsFocus(r) && r.at(-1).clips.includes(f1), `фокус, перенесённый на строку фигуры, остался на строке фокуса сверху: ${r.map((x) => x.kinds).join(' | ')}`)
  ok(r.every((x) => x.kinds === 'focus' || !x.kinds.includes('focus')), 'ни одна строка не смешивает фокус с другими слоями')

  section('В папку: фокус сверху её содержимого')
  await h.select([a, b]); await settle()
  const g = await h.ev(() => window.__groups.groupSelection())
  await h.ev((g) => window.__editor.setState((s) => ({ rowView: { ...s.rowView, [s.clips.find((c) => c.id === g).track]: { mode: 'all' } } })), g)
  await h.select([]); await settle()
  await drag(await mid(label(f1)), await mid(label(g)))
  f = await focuses()
  const inner = await rows(g)
  ok(f.every((x) => x.parent === g), `все фокусы строки ушли в папку: ${JSON.stringify(f.map((x) => x.parent))}`)
  ok(topIsFocus(inner), `в папке строка фокуса сверху: ${inner.map((x) => x.kinds).join(' | ')}`)
  ok(!(await rows()).some((x) => x.kinds.includes('focus')), 'в корне фокусов не осталось')
  await h.shot('v3-focus-pin-folder')
  const kid = inner[0].clips[0]
  await drag(await mid(label(kid)), await mid(label(f1), 0.1))
  const inner2 = await rows(g)
  ok(topIsFocus(inner2) && inner2.at(-2).clips.includes(kid), 'ребёнка папки несли выше фокуса — он встал под фокусом, фокус сверху папки')

  section('Кнопка при фокусе в папке добавляет новый фокус в корень, наверх')
  await seek(5); await h.select([]); await settle()
  await addFocus()
  f = await focuses()
  const rootF = f.filter((x) => x.parent === null)
  ok(rootF.length === 1 && rootF[0].start === 0 && rootF[0].end === 6 && topIsFocus(await rows()), `в корне фокуса не было — новый на весь ролик на верхней строке: ${JSON.stringify(rootF)}`)

  section('⌘C ⌘V при выделенной фигуре: фокус ложится на строку фокуса её уровня')
  await h.patch(f3.id, { duration: 0.5 })
  await h.select([f2.id]); await settle()
  await page.keyboard.press('Meta+KeyC'); await settle()
  await h.select([kid]); await seek(4.5); await settle()
  await page.keyboard.press('Meta+KeyV'); await settle()
  f = await focuses()
  const pasted = f.find((x) => x.start === 4.5)
  const inner3 = await rows(g)
  ok(pasted && pasted.parent === g && pasted.end === 6 && inner3.at(-1).clips.includes(pasted.id) && topIsFocus(inner3), `копия 1,5 с в свободное место 4,5–6 с — на строку фокуса папки: ${JSON.stringify(pasted)}`)
  ok(!inner3.some((x) => x.clips.includes(kid) && x.kinds.includes('focus')), 'строка фигуры без фокуса')
  await page.keyboard.press('Meta+KeyV'); await settle()
  const inner4 = await rows(g)
  ok(inner4.length === inner3.length + 1 && inner4.at(-1).kinds === 'focus' && inner4.at(-2).kinds === 'focus' && inner4.slice(0, -2).every((x) => !x.kinds.includes('focus')), `вставка поверх занятого места — вторая строка фокуса, обе над содержимым папки: ${inner4.map((x) => x.kinds).join(' | ')}`)
  await page.keyboard.press('Meta+KeyZ'); await settle()
  ok(JSON.stringify(await rows(g)) === JSON.stringify(inner3), 'отмена убирает вторую строку')
  ok(await valid(), 'наездов нет')
  await seek(0); await settle()
  await h.shot('v3-focus-pin-paste')

  section('Перезагрузка и проект, где фокус лежал под слоями')
  const keep = JSON.stringify(await rows()) + JSON.stringify(await rows(g))
  await h.ev(() => window.__persist.flush())
  await page.reload(); await page.waitForFunction(() => !!window.__editor && !!window.__tracks); await settle()
  ok(JSON.stringify(await rows()) + JSON.stringify(await rows(g)) === keep, 'после перезагрузки строки те же')
  // Старый проект: фокус на нижней строке корня, без нормализации
  await h.ev(() => {
    const S = window.__editor, s = S.getState(), foc = s.clips.filter((c) => c.kind === 'focus' && c.parent === null)
    S.setState({ clips: [...foc, ...s.clips.filter((c) => !foc.includes(c))] })
  })
  const low = await rows()
  ok(low[0].kinds === 'focus', 'подготовка: фокус в самом низу корня')
  await h.ev(() => window.__persist.flush())
  await page.reload(); await page.waitForFunction(() => !!window.__editor && !!window.__tracks); await settle()
  ok(topIsFocus(await rows()), 'после открытия фокус снова сверху корня')
})
