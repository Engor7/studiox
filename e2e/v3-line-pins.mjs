/// Линия без анимации и точка линии за точкой слежения (2026-11-23).
/// Прорисовка: выключатель в меню линии (для новых, запоминается) и у готовой линии (один шаг отмены), кадр без
/// анимации одинаков до байта. Привязка: конец линии на фаре машины (настоящее видео, мышью) — едет за точкой без
/// прыжка, второй конец стоит; рендер рисует линию там, где точка; правка мышью сдвигает отступ от объекта;
/// отвязка и удаление точки слежения — без прыжка; вставка точки, отмена, перезагрузка.
/// Запуск: node e2e/v3-line-pins.mjs | tail -40
import path from 'node:path'
import { FIX, ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  const page = h.page
  const lines = () => h.ev(() => window.__editor.getState().clips.filter((c) => c.kind === 'line').map((c) => c.id))
  const lit = async (name, n) => { await h.snap(name, n); return (await h.stats(name)).lit }

  section('Прорисовка: в меню линии для новых и у готовой линии')
  await h.reset([1080, 1080])
  await page.locator('[data-line-menu-button]').click(); await h.wait(150)
  const menuSwitch = page.locator('[data-line-draw-default] [role=switch]')
  ok(await menuSwitch.getAttribute('aria-checked') === 'true', 'по умолчанию новая линия появляется прорисовкой, как раньше')
  await h.shot('v3-line-pins-menu')
  await page.keyboard.press('Escape'); await h.wait(100)
  await page.locator('[data-line-tools] button', { hasText: 'Линия' }).click(); await h.wait(200)
  const [drawn] = await lines()
  let c = await h.clip(drawn)
  ok(!!c.enter && c.enter.preset === 'draw' && c.enter.from.drawEnd === 0, 'кнопка «Линия»: появление — прорисовка')
  ok(await lit('d0', 0) === 0 && await lit('d60', 60) > 0.005, 'на кадре 0 линии ещё нет, к 2 с она нарисована')
  // Снимок кадра двигает плейхед, а новая линия начинается с плейхеда
  await h.ev(() => window.__playback.seek(0))

  await page.locator('[data-line-menu-button]').click(); await h.wait(150)
  await menuSwitch.click(); await h.wait(100)
  ok(await menuSwitch.getAttribute('aria-checked') === 'false' && await h.ev(() => window.__editor.getState().lineDrawIn) === false, 'выключатель в меню выключил прорисовку новых линий')
  await page.locator('[data-line-form]').first().click(); await h.wait(200)
  const formId = (await lines()).at(-1)
  ok(formId !== drawn && (await h.clip(formId)).enter === null, 'готовая форма из меню — без появления')
  await h.ev((id) => window.__editor.getState().removeClips?.([id]) ?? window.__editor.setState((s) => ({ clips: s.clips.filter((c) => c.id !== id) })), formId)
  await page.locator('[data-line-tools] button', { hasText: 'Линия' }).click(); await h.wait(200)
  const plain = (await lines()).at(-1)
  ok(plain !== drawn && (await h.clip(plain)).enter === null, 'кнопка «Линия» после выключения — просто линия, без анимации')
  await page.locator('[data-line-menu-button]').click(); await h.wait(150)
  ok(await menuSwitch.getAttribute('aria-checked') === 'false', 'меню помнит выбор')
  await page.keyboard.press('Escape'); await h.wait(100)
  // Две линии лежат одна на другой: прорисованную прячем, смотрим только простую
  await h.patch(drawn, { hidden: true })
  await h.snap('p0', 0); await h.snap('p60', 60)
  ok((await h.stats('p0')).lit > 0.005, 'простая линия видна целиком уже на кадре 0')
  await h.same('p0', 'p60', 'простая линия: кадр 0 и кадр 60')
  await h.patch(drawn, { hidden: false }); await h.patch(plain, { hidden: true })

  await h.select(drawn); await h.wait(250)
  const rowSwitch = page.locator('[data-line-draw-in] [role=switch]')
  ok(await rowSwitch.getAttribute('aria-checked') === 'true', 'у прорисованной линии в свойствах включено «Прорисовка при появлении»')
  await h.shot('v3-line-pins-draw-row')
  await rowSwitch.click(); await h.wait(150)
  ok((await h.clip(drawn)).enter === null && await rowSwitch.getAttribute('aria-checked') === 'false', 'один клик — анимации появления нет')
  await h.snap('o0', 0); await h.snap('o60', 60)
  ok((await h.stats('o0')).lit > 0.005, 'линия видна сразу')
  await h.same('o0', 'o60', 'без прорисовки: кадр 0 и кадр 60')
  await h.undo()
  c = await h.clip(drawn)
  ok(!!c.enter && c.enter.preset === 'draw', 'отмена одним шагом возвращает прорисовку')
  await h.select(plain); await h.wait(200)
  await rowSwitch.click(); await h.wait(150)
  c = await h.clip(plain)
  ok(!!c.enter && c.enter.preset === 'draw' && c.enter.frames === 30, 'включение у простой линии — прорисовка за секунду (30 кадров)')
  await h.ev(() => window.__editor.setState({ lineDrawIn: true }))

  section('Конец линии на фаре машины: «Следовать за» у точки линии')
  await h.reset([1080, 1920])
  const car = await h.media(path.join(FIX, 'c2-car.mp4'))
  await h.select(car); await h.wait(300)
  await page.locator('[data-track-point]').first().click(); await h.wait(300)
  // Видео 854×480 вписано по ширине кадра 1080×1920: фара — 0,715 / 0,30 кадра видео
  const vy0 = (1920 - 1080 * 480 / 854) / 2 / 1920, vh = 1080 * 480 / 854 / 1920
  const lamp = [0.715 * 1080, (vy0 + 0.30 * vh) * 1920]
  await h.drag([0.5, 0.5], [0.715, vy0 + 0.30 * vh]); await h.wait(200)
  await page.locator('[data-track-run="all"]').click()
  await page.waitForFunction(() => !window.__tracking.useTracking.getState().run, null, { timeout: 30000 })
  // Частота проекта после импорта — от видео (здесь 24 к/с)
  const fps = await h.ev(() => window.__editor.getState().project.fps)
  const n = await h.ev((car) => { const S = window.__editor.getState(); return Math.round(S.clips.find((c) => c.id === car).duration * S.project.fps) }, car)
  // Линия от верхнего левого угла к фаре: середина — позиция слоя, точки вокруг неё
  const A = [220, 520], mid = [(A[0] + lamp[0]) / 2, (A[1] + lamp[1]) / 2]
  const lineId = await h.add('Line', { enter: null, duration: n / fps, path: { points: [{ p: [A[0] - mid[0], A[1] - mid[1]], i: [0, 0], o: [0, 0] }, { p: [lamp[0] - mid[0], lamp[1] - mid[1]], i: [0, 0], o: [0, 0] }], closed: false } },
    { position: [mid[0], mid[1], 0], strokeWidth: 14, stroke: [0, 1, 0, 1] })

  /** Точки линии в мире на кадре k (как показаны) и место точки слежения в мире — независимо от кода привязки */
  const world = (k) => h.ev(async ({ lineId, car, k }) => {
    const { pinnedPathAt } = await import('/src/lib/linePins.ts')
    const { trackAt, trackLocal } = await import('/src/lib/trackData.ts')
    const S = window.__editor.getState(), P = S.project, t = k / P.fps + 1e-6
    const line = S.clips.find((c) => c.id === lineId), v = S.clips.find((c) => c.id === car)
    const m = window.__transform.worldMat4(S.clips, line, t, P.fps, P), path = pinnedPathAt(S.clips, line, t, P.fps, P)
    const pts = path.points.map((q) => [m[0] * q.p[0] + m[4] * q.p[1] + m[12], m[1] * q.p[0] + m[5] * q.p[1] + m[13]])
    const tr = v.tracks[0]
    if (!tr) return { pts, track: null }
    const vm = window.__transform.worldMat4(S.clips, v, t, P.fps, P), s = trackAt(tr, v.srcIn + (t - v.start)), [lx, ly] = trackLocal(tr, s.x, s.y, P)
    return { pts, track: [vm[0] * lx + vm[4] * ly + vm[12], vm[1] * lx + vm[5] * ly + vm[13]] }
  }, { lineId, car, k })
  const near = (a, b, e) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= e
  const fmt = (p) => `(${p[0].toFixed(1)}, ${p[1].toFixed(1)})`

  await h.ev(() => window.__playback.seek(0))
  await h.select(lineId); await h.wait(250)
  await page.locator('aside [data-disclosure="Контур"] > button').click()
  await page.locator('[data-line-edit]').click(); await h.wait(150)
  ok((await page.locator('[data-line-points-hint]').textContent()).includes('точке слежения'), 'подсказка без выбранной точки говорит о привязке')
  const p1 = await page.locator('[data-path-point="1"]').boundingBox()
  await page.mouse.click(p1.x + p1.width / 2, p1.y + p1.height / 2); await h.wait(150)
  ok(await page.locator('[data-line-points]').getAttribute('data-line-points') === '1', 'клик выбрал конец линии')
  const select = page.locator('[data-line-pin-select]')
  ok(await select.count() === 1, 'у выбранной точки строка «Следовать за»')
  const before0 = await world(0)
  await select.selectOption(await select.locator('option', { hasText: 'Точка 1' }).getAttribute('value')); await h.wait(200)
  c = await h.clip(lineId)
  ok(c.pins.length === 1 && c.pins[0].point === 1 && c.pins[0].trackId === (await h.clip(car)).tracks[0].id, 'конец линии привязан к «Точке 1» видео, новых слоёв нет')
  ok(await page.locator('[data-line-pin="1"]').count() === 1, 'привязанная точка на холсте в кольце цвета точки слежения')
  await h.shot('v3-line-pins-edit')
  const w0 = await world(0)
  ok(near(w0.pts[1], before0.pts[1], 1e-6) && near(w0.pts[0], before0.pts[0], 1e-6), `привязка без прыжка: конец ${fmt(w0.pts[1])}`)
  const off = [w0.pts[1][0] - w0.track[0], w0.pts[1][1] - w0.track[1]]
  let worst = 0, still = 0, travel = 0, far = 0
  for (let k = 0; k < n; k += 3) {
    const w = await world(k)
    worst = Math.max(worst, Math.hypot(w.pts[1][0] - (w.track[0] + off[0]), w.pts[1][1] - (w.track[1] + off[1])))
    still = Math.max(still, Math.hypot(w.pts[0][0] - A[0], w.pts[0][1] - A[1]))
    const dd = Math.hypot(w.pts[1][0] - w0.pts[1][0], w.pts[1][1] - w0.pts[1][1])
    if (dd > travel) { travel = dd; far = k }
  }
  // Машина в ролике проезжает немного: 20 px — вчетверо больше толщины ошибки, которую видно глазом
  ok(travel > 20, `фара действительно едет: конец уходит до ${travel.toFixed(0)} px`)
  ok(worst < 1e-6, `конец линии на каждом кадре — точка слежения + отступ кадра привязки: ошибка ${worst.toExponential(1)} px`)
  ok(still < 1e-6, `второй конец стоит: ${still.toExponential(1)} px`)

  // Рендер: зелёная линия там, где показан конец; на прежнем месте конца — нет, если линия ушла от него
  const green = (p) => p[1] > 180 && p[0] < 90 && p[2] < 90
  const segDist = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], u = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy))); return Math.hypot(p[0] - a[0] - u * dx, p[1] - a[1] - u * dy) }
  const checks = []
  for (const k of [0, Math.round(n / 3), Math.round(2 * n / 3), n - 1]) {
    const w = await world(k)
    await h.snap('pin', k)
    // Чуть назад от конца по линии: внутри полосы толщиной 14 при любом округлении растра
    const e = w.pts[1], d = Math.hypot(e[0] - A[0], e[1] - A[1]), inside = [e[0] + (A[0] - e[0]) * 4 / d, e[1] + (A[1] - e[1]) * 4 / d]
    const at = await h.px('pin', inside[0] / 1080, inside[1] / 1920)
    const gone = segDist(w0.pts[1], A, e) > 20 ? await h.px('pin', w0.pts[1][0] / 1080, w0.pts[1][1] / 1920) : null
    checks.push([k, green(at), gone ? !green(gone) : true])
  }
  ok(checks.every(([, a, b]) => a && b), `кадр рисует линию до точки слежения, на прежнем месте конца её нет: ${JSON.stringify(checks)}`)
  await h.strip('v3-line-pins-car', Array.from({ length: 6 }, (_, i) => Math.round(i * (n - 1) / 5)), { width: 270, cols: 6 })

  section('Правка привязанной точки мышью, отвязка, вставка, удаление точки слежения')
  const k1 = Math.round(n / 2)
  await h.ev((t) => window.__playback.seek(t), k1 / fps); await h.wait(250)
  const unit = await h.ev(() => { const s = window.__editor.getState(), w = document.querySelector('[data-stage-window]').getBoundingClientRect(); return s.project.width / window.__stageView.frameBox(w, s.project, s.stageView).w })
  const a1 = await world(k1)
  const b1 = await page.locator('[data-path-point="1"]').boundingBox()
  const s1 = [b1.x + b1.width / 2, b1.y + b1.height / 2]
  await page.mouse.move(...s1); await page.mouse.down()
  await page.mouse.move(s1[0] + 40, s1[1] - 30, { steps: 8 }); await page.mouse.up(); await h.wait(200)
  const m1 = await world(k1), d1 = [m1.pts[1][0] - a1.pts[1][0], m1.pts[1][1] - a1.pts[1][1]]
  ok(Math.abs(d1[0] - 40 * unit) < unit && Math.abs(d1[1] + 30 * unit) < unit, `перетащили конец: он ушёл за мышью на ${fmt(d1)} ≈ (${(40 * unit).toFixed(1)}, ${(-30 * unit).toFixed(1)})`)
  const z0 = await world(0)
  ok(near([z0.pts[1][0] - w0.pts[1][0], z0.pts[1][1] - w0.pts[1][1]], d1, 1e-6), 'и на кадре 0 конец сдвинут на столько же: правка меняет отступ от объекта, привязка осталась')
  ok((await h.clip(lineId)).pins.length === 1, 'привязка после перетаскивания на месте')
  await h.undo()
  ok(near((await world(k1)).pts[1], a1.pts[1], 1e-6), 'перетаскивание — один шаг отмены')

  // Клик по середине показанной линии вставляет точку: привязка переезжает на номер конца
  const mid1 = await h.at((a1.pts[0][0] + a1.pts[1][0]) / 2 / 1080, (a1.pts[0][1] + a1.pts[1][1]) / 2 / 1920)
  await page.mouse.click(mid1.x, mid1.y); await h.wait(200)
  c = await h.clip(lineId)
  ok(c.path.points.length === 3 && c.pins.length === 1 && c.pins[0].point === 2, 'вставили точку между концами: привязан по-прежнему конец (номер 2)')
  const ins = await world(k1)
  ok(near(ins.pts[2], a1.pts[1], 1e-6), 'вставка не сдвинула привязанный конец')
  ok(segDist(ins.pts[1], ins.pts[0], ins.pts[2]) < 1e-6, 'новая точка легла на показанную линию, а не на линию без сдвига')
  await h.undo()

  await h.ev(() => window.__persist.flush())
  await h.reloadKeeps(k1, 'перезагрузка: линия к фаре на том же месте')
  c = await h.clip(lineId)
  ok(c.pins.length === 1 && c.pins[0].point === 1, 'после перезагрузки привязка на месте')

  await h.select(lineId); await h.wait(250)
  await h.ev(({ id }) => window.__editor.setState({ lineEdit: id, linePoints: [1] }), { id: lineId }); await h.wait(200)
  // Кадр, где фара дальше всего от места привязки: отвязка там заметна
  const k2 = far
  await h.ev((t) => window.__playback.seek(t), k2 / fps); await h.wait(250)
  const a2 = await world(k2)
  await page.locator('[data-line-pin-select]').selectOption(''); await h.wait(200)
  ok((await h.clip(lineId)).pins.length === 0, '«Нет» — точка отвязана')
  const u0 = await world(0), u2 = await world(k2)
  ok(near(u2.pts[1], a2.pts[1], 1e-6), `отвязка без прыжка: конец остался на ${fmt(u2.pts[1])}`)
  ok(near(u0.pts[1], a2.pts[1], 1e-6) && !near(u0.pts[1], w0.pts[1], 20), `дальше конец стоит на месте во всём слое: на кадре 0 тоже ${fmt(u0.pts[1])}, а не на прежнем ${fmt(w0.pts[1])}`)
  await h.undo()
  ok((await h.clip(lineId)).pins.length === 1, 'отвязка — один шаг отмены')

  const a3 = await world(k2)
  await h.select(car); await h.wait(250)
  await page.locator('[data-track-remove]').click(); await h.wait(200)
  ok((await h.clip(car)).tracks.length === 0 && (await h.clip(lineId)).pins.length === 0, 'удалили точку слежения — привязки к ней нет')
  ok(near((await world(k2)).pts[1], a3.pts[1], 1e-6), 'конец линии остался там, где был под плейхедом')
})
