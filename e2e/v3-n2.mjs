/// N2: анимации счётчика мышью, перспектива по пикселям граней, соседи колеса, реальные секунды таймера.
import { smoke, ok, section } from './smoke.mjs'

await smoke(async h => {
  const { page } = h
  const number = async (selector, value) => {
    const row = page.locator(selector).first()
    await row.locator('[data-numfield]').first().click()
    await row.locator('input').first().fill(String(value))
    await row.locator('input').first().press('Enter')
  }
  const field = (name, value) => number(`[data-counter-${name}]`, value)
  const prop = (name, value) => number(`:is(aside, [data-effects-panel]) [data-prop="${name}"]`, value)
  const seek = async f => { const input = page.locator('input[title^="Перейти к моменту"]'); await input.fill(`${f}к`); await input.press('Enter') }
  const look = async name => {
    await page.locator('[data-counter-looks-open]').click()
    await page.locator('[data-counter-looks-group] button', { hasText: ['flow', 'slide', 'wave', 'cube', 'flip', 'blur', 'pop', 'scramble'].includes(name) ? 'Сразу к цели' : 'Все числа' }).click()
    await page.locator(`[data-counter-look="${name}"]`).click()
  }
  const text = async (size = 130) => {
    const pos = await h.ev(() => { const p = window.__editor.getState().project; return [p.width / 2, p.height / 2, 0] })
    const id = await h.text('Текст', { fontSize: size, position: pos }, { uppercase: false, fontFamily: 'Montserrat', fontWeight: 600, duration: 5 })
    await h.select(id); await (async () => { await page.locator('[data-side-tab="effects"]').click(); await page.locator('[data-fx-list-toggle][aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click())); await page.getByText('Счётчик', { exact: true }).last().click() })()
    return id
  }
  const compare = async (id, f) => {
    const c = await h.clip(id), string = await h.ev(({ id, f }) => window.__counter.counterAt(window.__editor.getState().clips.find(c => c.id === id), f / 30, 30).text, { id, f })
    await h.snap('final', f); await h.patch(id, { counter: null, text: string }); await h.snap('text', f)
    const d = await h.diff('final', 'text'); await h.patch(id, { counter: c.counter, text: c.text })
    return { ...d, string }
  }
  await h.ev(async () => { window.N2 = { ...await import('/src/render/text.ts'), ...await import('/src/render/counter.ts'), ...await import('/src/lib/counterLooks.ts'), ...await import('/src/lib/persist/doc.ts') } })

  section('Замок: вращение всех колонок и остановка слева направо')
  await h.reset([1280, 800])
  let id = await text()
  await look('slot'); await field('to', 2024); await field('duration', 3)
  await h.strip('v3-n2-wheel', [0, 6, 12, 21, 30, 42, 54, 60, 66, 72, 84, 90])
  const stops = await h.ev(id => {
    const c = window.__editor.getState().clips.find(c => c.id === id), T = window.N2, ctx = new OffscreenCanvas(2, 2).getContext('2d')
    const at = f => T.layoutText(ctx, c, T.textParams(c, f / 30, 30), 1, 'char').units.filter(u => u.counter?.digit).map(u => u.counter.velocity)
    return [at(20), at(58), at(70), at(82), at(90)]
  }, id)
  ok(stops[0].every(v => Math.abs(v) > 0.01) && stops[1][0] === 0 && stops[1].slice(1).every(v => Math.abs(v) > 0) && stops[2].slice(0, 2).every(v => v === 0) && stops[3].slice(0, 3).every(v => v === 0), `колонки крутятся и по очереди останавливаются: ${JSON.stringify(stops)}`)
  await seek(90); await h.shot('v3-n2-wheel-panel')
  const wheel = await h.ev(id => {
    const c = window.__editor.getState().clips.find(c => c.id === id), T = window.N2, p = T.textParams(c, 3, 30), ctx = new OffscreenCanvas(2, 2).getContext('2d')
    const u = T.layoutText(ctx, c, p, 1, 'char').units.find(u => u.counter?.digit)
    const cv = new OffscreenCanvas(260, 700), cc = cv.getContext('2d')
    cc.font = ctx.font; cc.textBaseline = 'middle'; cc.fillStyle = '#fff'; cc.translate(130, 350); T.drawCounterUnit(cc, u, p, 1)
    const data = cc.getImageData(0, 0, 260, 700).data, row = Math.ceil(p.px * 1.16), sample = (lo, hi) => {
      let sum = 0, n = 0
      for (let y = Math.ceil(350 + lo * row); y <= 350 + hi * row; y++) for (let x = 0; x < 260; x++) {
        const i = (y * 260 + x) * 4
        if (data[i + 3] > 230) { sum += data[i]; n++ }
      }
      return { mean: sum / Math.max(1, n), n }
    }
    return { top: sample(-1.05, -0.6), center: sample(-0.25, 0.25), bottom: sample(0.6, 1.05) }
  }, id)
  ok(wheel.top.n > 30 && wheel.bottom.n > 30 && wheel.top.mean < wheel.center.mean * 0.7 && wheel.bottom.mean < wheel.center.mean * 0.7, `оба соседа видны и темнее центра минимум на 30%: ${JSON.stringify(wheel)}`)
  await prop('countNeighbors', 0)
  const wheelText = await compare(id, 90)
  ok(wheelText.max <= 1, `колесо без соседей в покое равно тексту «${wheelText.string}»: ${wheelText.max}`)

  section('Кубики: 365 → 366 и настоящая трапеция')
  await h.reset([900, 500]); id = await text(210)
  await look('cube'); await field('from', 365); await field('to', 366); await field('duration', 1)
  await page.locator('[data-counter-ease]').selectOption({ label: 'Ровно' })
  await h.strip('v3-n2-cube', [0, 4, 8, 12, 15, 18, 22, 30])
  await prop('countFaceRadius', 0)
  const cube = await h.ev(id => {
    const c = window.__editor.getState().clips.find(c => c.id === id), T = window.N2, p = T.textParams(c, 0.5, 30), ctx = new OffscreenCanvas(2, 2).getContext('2d')
    const u = T.layoutText(ctx, c, p, 1, 'char').units.filter(u => u.counter?.digit).at(-1)
    const cv = new OffscreenCanvas(400, 600), cc = cv.getContext('2d')
    cc.font = ctx.font; cc.textBaseline = 'middle'; cc.fillStyle = '#fff'; cc.translate(200, 300); T.drawCounterUnit(cc, u, p, 1)
    const data = cc.getImageData(0, 0, 400, 600).data, rows = []
    for (let y = 0; y < 300; y++) {
      let lo = 400, hi = -1
      for (let x = 0; x < 400; x++) if (data[(y * 400 + x) * 4 + 3] > 220) { lo = Math.min(lo, x); hi = Math.max(hi, x) }
      if (hi > lo) rows.push({ y, width: hi - lo + 1 })
    }
    const far = rows[Math.floor(rows.length * 0.1)]?.width ?? 0, near = rows[Math.floor(rows.length * 0.9)]?.width ?? 0
    let holes = 0
    for (let y = rows[0]?.y ?? 300; y <= 300; y++) if (data[(y * 400 + 200) * 4 + 3] < 220) holes++
    return { far, near, ratio: far / near, holes, rows: rows.length }
  }, id)
  ok(cube.ratio < 0.85 && cube.rows > 30, `дальний край уходящей грани уже ближнего на ≥15%: ${JSON.stringify(cube)}`)
  ok(cube.holes === 0, `внутри грани и на стыке полос нет пустых строк: ${cube.holes}`)
  await page.getByRole('switch', { name: 'Плашка', exact: true }).click()
  const cubeText = await compare(id, 60)
  ok(cubeText.max <= 1, `куб без плашки в покое равен тексту «${cubeText.string}»: ${cubeText.max}`)

  section('Время и сокращения; таймер считает секунды ролика')
  const formats = await h.ev(() => {
    const { formatCounter: f, COUNTER_DEFAULTS: d } = window.__counter
    return [f(85, { ...d, format: 'time' }), f(3725, { ...d, format: 'time' }), f(12500, { ...d, format: 'compact' }), f(950, { ...d, format: 'compact' }), f(3200000, { ...d, format: 'compact' }), f(1100000000, { ...d, format: 'compact', compactLocale: 'en' }), f(85.4, { ...d, format: 'time', tenths: true })]
  })
  ok(JSON.stringify(formats) === JSON.stringify(['1:25', '1:02:05', '12,5К', '950', '3,2М', '1,1B', '1:25,4']), `формат: ${JSON.stringify(formats)}`)
  const disclosure = page.locator('[data-counter] [data-disclosure="Формат числа"] > button')
  if (await disclosure.getAttribute('aria-expanded') !== 'true') await disclosure.click()
  await page.locator('[data-counter-format]').selectOption('time'); await field('from', 10)
  await page.locator('[data-counter-countdown]').click()
  await h.strip('v3-n2-timer', [0, 30, 150, 285])
  let times = await h.ev(id => {
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id)
    return [0, 1, 5, 9.5, 10].map(t => window.__counter.counterAt(c, t, 30).text)
  }, id)
  ok(JSON.stringify(times) === JSON.stringify(['0:10', '0:09', '0:05', '0:00', '0:00']), `обратный отсчёт с реальной скоростью: ${JSON.stringify(times)}`)
  await page.locator('[data-counter-timer]').click()
  const timer = await h.ev(id => {
    const c = window.__editor.getState().clips.find(c => c.id === id)
    return { text: window.__counter.counterAt(c, c.start + 7, 30).text, ease: c.props.count.keys.every(k => k.ease.kind === 'linear') }
  }, id)
  ok(timer.text === '0:07' && timer.ease, `через 7 с от начала слоя — ${timer.text}, ключи линейные`)

  section('Отсчёт со сменами: каждая смена перетекает за «Время смены»')
  await h.reset([900, 300]); id = await text(120)
  ok((await page.locator('[data-counter-look-name]').innerText()) === 'Поток' && (await h.clip(id)).counter.counting, 'новый счётчик сразу бежит по всем числам потоком')
  const tick = await h.ev(id => {
    const source = window.__editor.getState().clips.find(c => c.id === id), T = window.N2, ctx = new OffscreenCanvas(2, 2).getContext('2d')
    const lin = { kind: 'linear' }, keyed = (a, b, frames) => ({ ...source, props: { ...source.props, count: { v: a, keys: [{ id: 'a', f: 0, v: a, ease: lin }, { id: 'b', f: frames, v: b, ease: lin }] } } })
    // Одна смена 5 → 6 в момент 5,5 (кадр 15), «Время смены» 0,45 с: середина — по кривой 1 − (1 − u)³.
    const one = keyed(5, 6, 30), at = (c, f) => window.__counter.counterAt(c, f / 30, 30)
    const mid = at(one, 15 + 0.225 * 30).ticks.d0.pos, settle = [at(one, 14).moving, at(one, 28).moving, at(one, 29).moving]
    // 994 → 1 003: ни одна цифра не едет назад, ширина растёт непрерывно через 1 000.
    const run = keyed(994, 1003, 60), rows = [], widths = []
    for (let f = 0; f <= 80; f++) {
      const s = at(run, f), p = T.textParams(run, f / 30, 30)
      rows.push(Object.fromEntries(Object.entries(s.ticks).map(([k, v]) => [k, v.pos])))
      widths.push(T.layoutText(ctx, run, p, 1, 'char').boxW)
    }
    const back = rows.some((r, i) => i && Object.keys(r).some(k => k in rows[i - 1] && r[k] < rows[i - 1][k] - 1e-9))
    const jumps = Math.max(...widths.slice(1).map((w, i) => Math.abs(w - widths[i])))
    return { mid, settle, back, grow: widths.at(-1) - widths[0], jumps, rest: at(run, 80).moving }
  }, id)
  ok(Math.abs(tick.mid - 5.875) < 0.01, `смена 5 → 6 на середине «Времени смены» стоит на 5,875: ${tick.mid}`)
  ok(!tick.settle[0] && tick.settle[1] && !tick.settle[2], `смена начинается в момент перехода числа и заканчивается через 0,45 с: ${JSON.stringify(tick.settle)}`)
  ok(!tick.back && !tick.rest, 'при росте числа ни одна цифра ни на кадр не едет назад; в конце число стоит')
  ok(tick.grow > 20 && tick.jumps < tick.grow / 4, `ширина растёт через 1 000 плавно, без скачка: рост ${tick.grow.toFixed(1)}, наибольший шаг ${tick.jumps.toFixed(1)}`)
  await h.ev(id => { const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), lin = { kind: 'linear' }; s.updateClip(id, { props: { ...c.props, count: { v: 994, keys: [{ id: 'a', f: 0, v: 994, ease: lin }, { id: 'b', f: 60, v: 1003, ease: lin }] } } }) }, id)
  await h.strip('v3-n2-tick', [0, 6, 8, 10, 12, 14, 17, 36, 38, 40, 42, 45, 52, 58, 66, 80])

  section('Живые анимации, примерка и цвета пользователя')
  await h.reset([1280, 800]); id = await text(120)
  await page.locator('[data-counter-looks-open]').click(); await h.wait(850); await h.shot('v3-n2-looks')
  ok(await page.locator('[data-counter-look] canvas').count() === 12, 'во вкладке «Все числа» двенадцать живых миниатюр')
  await page.locator('[data-counter-looks-group] button', { hasText: 'Сразу к цели' }).click()
  ok(await page.locator('[data-counter-look] canvas').count() === 8, 'во вкладке «Сразу к цели» восемь')
  await page.locator('[data-counter-looks-group] button', { hasText: 'Все числа' }).click()
  const tileFps = await h.ev(() => new Promise(res => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 1000) requestAnimationFrame(f); else res(n) }; requestAnimationFrame(f) }))
  ok(tileFps >= 50, `живые миниатюры не тормозят окно: ${tileFps} кадров в секунду`)
  const original = await h.clip(id)
  await page.locator('[data-counter-look="slot"]').hover(); await h.wait(250)
  ok(await h.ev(c => window.__editor.getState().counterPreview?.look === 'slot' && JSON.stringify(window.__editor.getState().clips.find(x => x.id === c.id)) === JSON.stringify(c), original), 'наведение примеряет анимацию без изменения документа')
  await page.keyboard.press('Escape')
  ok(await h.ev(() => window.__editor.getState().counterPreview === null), 'Escape убирает примерку')
  const NAMES = { tick: 'Поток', spring: 'Пружина', fall: 'Падение', 'count-cube': 'Куб', 'count-flip': 'Табло', 'count-blur': 'Проявление', 'count-pop': 'Выскок', 'count-scramble': 'Перебор', plain: 'Просто', drum: 'Барабан', wheel: 'Колесо', slot: 'Слот', flow: 'Поток', slide: 'Сдвиг', wave: 'Волна', cube: 'Куб', flip: 'Табло', blur: 'Проявление', pop: 'Выскок', scramble: 'Перебор' }
  for (const name of ['tick', 'spring', 'fall', 'count-cube', 'count-flip', 'count-blur', 'count-pop', 'count-scramble', 'plain', 'drum', 'wheel', 'slot', 'flow', 'slide', 'wave', 'cube', 'flip', 'blur', 'pop', 'scramble']) {
    await look(name)
    const c = await h.clip(id)
    const shown = await page.locator('[data-counter-look-name]').innerText()
    ok(shown === NAMES[name], `${name}: кнопка называет выбранную анимацию «${shown}»`)
    await h.snap('mid', 25)
    const stats = await h.stats('mid')
    ok(stats.lit > 0.001 && c.fontFamily === original.fontFamily && JSON.stringify(c.props.textColor) === JSON.stringify(original.props.textColor) && c.counter.prefix === original.counter.prefix, `${name}: середина непустая, шрифт, цвет и текст сохранены`)
    // Сравнение покоя — без соседей колеса и без плашки; их вид проверен отдельно выше.
    if (name === 'wheel' || name === 'slot') await prop('countNeighbors', 0)
    if (['cube', 'flip', 'count-cube', 'count-flip'].includes(name)) await page.getByRole('switch', { name: 'Плашка', exact: true }).click()
    const diff = await compare(id, 90)
    ok(diff.max <= 1, `${name}: конечные цифры равны тексту «${diff.string}»: ${diff.max}`)
  }
  await look('cube'); await field('duration', 0.1)
  const beforeLook = await h.clip(id)
  await look('slot'); await h.undo()
  ok(JSON.stringify((await h.clip(id)).counter) === JSON.stringify(beforeLook.counter), 'выбор анимации отменяется одним шагом')
  await h.ev(async id => {
    const { setPaintMode } = await import('/src/lib/paintActions.ts'), { paintPath } = await import('/src/lib/paint.ts')
    setPaintMode(id, 'fill', 'linear')
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), props = { ...c.props }
    for (const [i, stop] of c.fillPaint.stops.entries()) props[paintPath('fill', 'color', stop.id)] = { v: i ? [0.1, 1, 0.2, 1] : [1, 0.1, 0.1, 1], keys: [] }
    s.updateClip(id, { props })
  }, id)
  const painted = await h.ev(async () => {
    const { data } = await window.__frame.framePixels(15)
    let face = 0, colorful = 0
    for (let i = 0; i < data.length; i += 4) {
      if (Math.abs(data[i] - 20) < 3 && Math.abs(data[i + 1] - 26) < 3 && Math.abs(data[i + 2] - 38) < 3) face++
      if ((data[i] > 150 && data[i + 1] < 100 || data[i + 1] > 150 && data[i] < 100) && data[i + 2] < 100) colorful++
    }
    return { face, colorful }
  })
  ok(painted.face > 100 && painted.colorful > 100, `градиент цифр сохраняет отдельный цвет грани: ${JSON.stringify(painted)}`)
  const contaminated = await h.ev(id => {
    const c = window.__editor.getState().clips.find(c => c.id === id), T = window.N2, p = T.textParams(c, 2, 30)
    const r = T.rasterText(c, { ...p, coverage: true, fill: '#ff0000', stroke: '#00ff00' }, 1), a = r.canvas.getContext('2d').getImageData(0, 0, r.canvas.width, r.canvas.height).data
    let n = 0
    for (let i = 0; i < a.length; i += 4) if (a[i] > 250 && a[i + 2] > 10) n++
    return n
  }, id)
  ok(contaminated === 0, `цвет плашки не примешивается к заливке неподвижной цифры: ${contaminated} пикселей`)
  await h.png('v3-n2-gradient', 15)
  await h.stable(15); await h.reloadKeeps(15)
})
