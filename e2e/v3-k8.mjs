/// K8: фокус камеры — слой «Фокус камеры» поверх всего: пипетка, прицел у выделенного слоя, «На что» и переводы ключами,
/// готовые виды, формы боке.
import { smoke, ok, section } from './smoke.mjs'

await smoke(async h => {
  const page = h.page
  await page.waitForFunction(() => !!window.__cameraFocus && !!window.__carousel)

  const layer = () => h.ev(() => JSON.parse(JSON.stringify(window.__editor.getState().clips.find(c => c.kind === 'focus') ?? null)))
  const target = frame => h.ev(n => { const s = window.__editor.getState(), c = s.clips.find(c => c.kind === 'focus'); return window.__cameraFocus.focusAt(s.project, s.clips, c, n / s.project.fps).target }, frame)
  const z = frame => h.ev(n => { const s = window.__editor.getState(), c = s.clips.find(c => c.kind === 'focus'); return window.__cameraFocus.focusAt(s.project, s.clips, c, n / s.project.fps).z }, frame)
  const seek = async frame => { await h.ev(n => window.__playback.seek(n / window.__editor.getState().project.fps), frame); await h.wait(150) }
  const addFocus = async () => { await page.locator('[data-add-focus]').click(); await h.wait(250); return (await layer()).id }
  /** Резкость: средний модуль лапласиана яркости в прямоугольнике (доли кадра). */
  const sharp = (name, [x0, y0, x1, y1]) => h.ev(({ name, x0, y0, x1, y1 }) => {
    const { data, W, H } = window.__snaps[name]
    const L = (x, y) => { const i = ((H - 1 - y) * W + x) * 4; return data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114 }
    let sum = 0, n = 0
    for (let y = Math.max(1, Math.round(y0 * H)); y < Math.min(H - 1, Math.round(y1 * H)); y++) for (let x = Math.max(1, Math.round(x0 * W)); x < Math.min(W - 1, Math.round(x1 * W)); x++) {
      sum += Math.abs(4 * L(x, y) - L(x - 1, y) - L(x + 1, y) - L(x, y - 1) - L(x, y + 1)); n++
    }
    return sum / Math.max(1, n)
  }, { name, x0, y0, x1, y1 })
  const ratio = async (a, b, box) => (await sharp(b, box)) / Math.max(1e-6, await sharp(a, box))
  /** Рамка на экране в долях кадра: слой — по его рамке, карусель — по главной карточке; inner — доля от середины. */
  const region = (id, frame = 0, inner = 0.6) => h.ev(async ({ id, frame, inner }) => {
    const s = window.__editor.getState(), P = s.project, t = frame / P.fps, C = window.__carousel, T = window.__transform, SP = window.__space
    const pose = SP.framePose(P), scr = w => { const q = SP.toScreen(pose, w, P); return [q.x / P.width, q.y / P.height] }
    const c = s.clips.find(c => c.id === id)
    let pts
    if (c.kind === 'group' && c.carousel) {
      const pl = C.carouselPlaces(s.clips, c, t, P.fps, P), shown = pl.cards.filter(k => k.opacity > 0.01)
      const main = shown.reduce((m, k) => Math.abs(k.d) < Math.abs(m.d) ? k : m, shown[0])
      pts = C.cardOutline(s.clips, main, t, P.fps, P).map(scr)
    } else {
      const { stageBoxes } = await import(performance.getEntriesByType('resource').map(e => e.name).find(n => n.includes('/src/lib/layerOverlay.ts')))
      const b = stageBoxes().find(b => b.id === id), m = T.worldMat4(s.clips, c, t, P.fps, P)
      pts = [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]].map(([x, y]) => scr(T.applyMat4(m, x, y, 0)))
    }
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2
    const w = (Math.max(...xs) - Math.min(...xs)) * inner / 2, hh = (Math.max(...ys) - Math.min(...ys)) * inner / 2
    return [Math.max(0, cx - w), Math.max(0, cy - hh), Math.min(1, cx + w), Math.min(1, cy + hh)]
  }, { id, frame, inner })
  const regionDiff = (a, b, [x0, y0, x1, y1]) => h.ev(({ a, b, x0, y0, x1, y1 }) => {
    const A = window.__snaps[a], B = window.__snaps[b]
    let diff = 0
    for (let y = Math.round(y0 * A.H); y < Math.round(y1 * A.H); y++) for (let x = Math.round(x0 * A.W); x < Math.round(x1 * A.W); x++) {
      const i = ((A.H - 1 - y) * A.W + x) * 4
      for (let c = 0; c < 4; c++) diff = Math.max(diff, Math.abs(A.data[i + c] - B.data[i + c]))
    }
    return diff
  }, { a, b, x0, y0, x1, y1 })

  /** Сцена монтажёра: кольцо из 8 фото, заголовок с «3D» и наклоном X 20°, фото под наклоном, плоский титр. */
  const scene = async () => {
    await h.reset([1080, 1920])
    const cards = []
    for (let i = 0; i < 8; i++) cards.push(await h.photo())
    for (const id of cards) await h.patch(id, { start: 0, duration: 6 })
    await h.select(cards); await h.wait(200)
    await page.locator('[data-carousel-create]').click(); await h.wait(300)
    const ring = await h.ev(() => window.__editor.getState().clips.find(c => c.kind === 'group').id)
    if (!await page.locator('[data-carousel-preset="carousel3d"]').count()) await page.locator('[data-carousel-presets]').click()
    await page.locator('[data-carousel-preset="carousel3d"]').click(); await h.wait(300)
    await h.patch(ring, { duration: 6 })
    const P = await h.ev(() => window.__editor.getState().project)
    const tilted = await h.photo()
    await h.patch(tilted, { start: 0, duration: 6 })
    await h.set(tilted, 'position', [P.width * 0.5, P.height * 0.8, 500])
    await h.set(tilted, 'rotation', [62, 0, 0])
    const title = await h.text('ЗАГОЛОВОК', { fontSize: 120 }, { duration: 6, tool3d: true, fontWeight: 700 })
    await h.set(title, 'position', [P.width / 2, P.height * 0.2, -350])
    await h.set(title, 'rotation', [20, 0, 0])
    const sub = await h.text('титры остаются резкими', { fontSize: 50 }, { duration: 6 })
    await h.set(sub, 'position', [P.width / 2, P.height * 0.93, 0])
    await h.select([]); await h.wait(300)
    return { ring, tilted, title, sub }
  }

  section('Кино: кнопка «Фокус камеры» → слой поверх всего, пипеткой на главную карточку')
  const s = await scene()
  await h.snap('off')
  const fid = await addFocus()
  const info = await h.ev(id => { const S = window.__editor.getState(), c = S.clips.find(c => c.id === id); return { parent: c.parent, end: c.start + c.duration, selected: S.selection.join() === id } }, fid)
  ok(info.parent === null && info.end >= 5.99 && info.selected, `слой «Фокус камеры» на весь ролик (${info.end.toFixed(2)} с), выделен`)
  await h.ev(({ fid, t }) => window.__cameraFocus.setFocusTarget(fid, t), { fid, t: s.title }); await h.wait(100)
  await page.locator('[data-focus-pick]').click(); await h.wait(100)
  const mainBox = await region(s.ring)
  const pick = await h.at((mainBox[0] + mainBox[2]) / 2, (mainBox[1] + mainBox[3]) / 2)
  await page.mouse.click(pick.x, pick.y); await h.wait(250)
  ok(await target(0) === s.ring, 'пипетка по карточке ставит фокус на карусель (её главную карточку)')
  await h.shot('v3-k8-panel')
  await h.snap('ring')
  await h.png('v3-k8-ring')
  const rMain = await ratio('off', 'ring', mainBox), rTitle = await ratio('off', 'ring', await region(s.title))
  ok(rMain >= 0.95, `главная карточка резкая: ${(rMain * 100).toFixed(1)}% резкости без фокуса`)
  ok(rTitle <= 0.6, `заголовок на другой глубине размыт: ${(rTitle * 100).toFixed(1)}%`)
  const subDiff = await regionDiff('off', 'ring', await region(s.sub, 0, 1.1))
  ok(subDiff === 0, `плоский титр без 3D не тронут: наибольшая разница ${subDiff} уровней`)

  section('Прицел: только у выделенного слоя; перетащить на фото под наклоном')
  await h.select([]); await h.wait(150)
  const hiddenSight = await page.locator('[data-focus-sight]').count()
  await h.select(fid); await h.wait(150)
  const shownSight = await page.locator('[data-focus-sight]').count()
  ok(hiddenSight === 0 && shownSight === 1, `прицел виден только у выделенного слоя фокуса (без выделения ${hiddenSight}, с выделением ${shownSight})`)
  const from = await h.ev(() => { const s = window.__editor.getState(), P = s.project, c = s.clips.find(c => c.kind === 'focus'); const p = window.__cameraFocus.focusAt(P, s.clips, c, 0).sight; return [p.x / P.width, p.y / P.height] })
  const tiltBox = await region(s.tilted, 0, 0.3)
  const a = await h.at(...from), b = await h.at((tiltBox[0] + tiltBox[2]) / 2, (tiltBox[1] + tiltBox[3]) / 2)
  await page.mouse.move(a.x, a.y); await page.mouse.down()
  for (let i = 1; i <= 12; i++) await page.mouse.move(a.x + (b.x - a.x) * i / 12, a.y + (b.y - a.y) * i / 12)
  await h.wait(300)
  const peaking = await h.ev(() => window.__editor.getState().focusUi.peak)
  await h.shot('v3-k8-window')
  await page.mouse.up(); await h.wait(300)
  ok(peaking, 'пока тянут прицел — подсветка резкого включена')
  ok(await target(0) === s.tilted, 'прицел перетащен на фото: фокус на нём')
  await h.undo(1); await h.wait(150)
  ok(await target(0) === s.ring, 'перетаскивание прицела — один шаг отмены')

  section('Перевод фокуса: на 1 с — «Перевести сюда» на заголовок, переход 0,6 с')
  await seek(30)
  await page.locator('select[data-focus-pull-target]').selectOption(s.title); await h.wait(80)
  await page.locator('[data-focus-dur] [data-numfield]').first().click()
  await page.locator('[data-focus-dur] input').fill('0.6'); await page.locator('[data-focus-dur] input').press('Enter'); await h.wait(80)
  const before = JSON.stringify((await layer()).props['focus.target'])
  await page.locator('[data-focus-pull]').click(); await h.wait(400)
  const keys = (await layer()).props['focus.target'].keys
  ok(keys.length === 2 && keys[0].f === 30 && keys[1].f === 48, `два ключа «На что»: кадры ${keys.map(k => k.f).join(', ')}`)
  await h.undo(1); await h.wait(120)
  ok(JSON.stringify((await layer()).props['focus.target']) === before, 'перевод отменяется одним шагом')
  await h.ev(() => window.__history.redo()); await h.wait(120)
  const zs = []
  for (let f = 24; f <= 54; f++) zs.push(await z(f))
  const zRing = zs[0], zTitle = zs.at(-1), eps = 1e-3
  const startF = 24 + zs.findIndex(v => Math.abs(v - zRing) > eps), endF = 24 + zs.findIndex(v => Math.abs(v - zTitle) <= eps)
  const mono = zs.every((v, i) => !i || (zTitle < zRing ? v <= zs[i - 1] + eps : v >= zs[i - 1] - eps))
  ok(mono && Math.abs(startF - 31) <= 1 && Math.abs(endF - startF + 1 - 18) <= 1,
    `расстояние фокуса монотонно ${zRing.toFixed(0)} → ${zTitle.toFixed(0)}, меняется с кадра ${startF} по ${endF} (${endF - startF + 1} кадров при 18 ожидаемых)`)
  await h.strip('v3-k8-pull', [24, 27, 30, 33, 36, 39, 42, 45, 48, 51, 54])
  // Ключи «На что» на таймлайне: строка слоя раскрыта
  await page.locator('[title="Показать свойства"]').first().click(); await h.wait(250)
  await h.shot('v3-k8-timeline')

  section('Ключи силы: «Размытие» от 0 до 60% за секунду')
  await h.keys(fid, 'focus.blur', [[0, 0], [30, 0.6]])
  await h.snap('k0', 0); await h.snap('k15', 15); await h.snap('k30', 30)
  const tb = await region(s.tilted, 0)
  const r15 = await ratio('k0', 'k15', tb), r30 = await ratio('k0', 'k30', tb)
  ok(r15 < 0.95 && r30 < r15, `фото мягчеет по ключам размытия: кадр 15 — ${(r15 * 100).toFixed(1)}%, кадр 30 — ${(r30 * 100).toFixed(1)}%`)
  await h.set(fid, 'focus.blur', 0.45)

  section('Макро: эффект миниатюры на наклонённом фото')
  await seek(0)
  await page.locator('[data-focus-look="macro"]').click(); await h.wait(150)
  await page.locator('[data-focus-pick]').click(); await h.wait(100)
  const tc = await region(s.tilted, 0, 0.2), tp = await h.at((tc[0] + tc[2]) / 2, (tc[1] + tc[3]) / 2)
  await page.mouse.click(tp.x, tp.y); await h.wait(250)
  ok(await target(0) === s.tilted, 'пипетка: фокус на фото')
  await h.snap('macro')
  await h.png('v3-k8-macro')
  const T = await region(s.tilted, 0, 1)
  const mid = [T[0], T[1] + (T[3] - T[1]) * 0.42, T[2], T[1] + (T[3] - T[1]) * 0.58]
  const topE = [T[0], T[1], T[2], T[1] + (T[3] - T[1]) * 0.12], bottom = [T[0], T[3] - (T[3] - T[1]) * 0.12, T[2], T[3]]
  const rMid = await ratio('off', 'macro', mid), rTop = await ratio('off', 'macro', topE), rBottom = await ratio('off', 'macro', bottom)
  ok(rMid >= 0.95 && rTop <= 0.6 && rBottom <= 0.6, `середина фото резкая ${(rMid * 100).toFixed(1)}%, дальний край ${(rTop * 100).toFixed(1)}%, ближний ${(rBottom * 100).toFixed(1)}%`)

  section('Скрытый слой фокуса — прежний кадр; повтор и перезагрузка')
  await h.patch(fid, { hidden: true }); await h.wait(150)
  await h.snap('offAgain')
  await h.same('off', 'offAgain', 'без слоя фокуса кадр прежний')
  await h.patch(fid, { hidden: false }); await h.wait(150)
  await h.stable(10)
  await h.reloadKeeps(10)

  section('Формы боке: огни вдали за резким заголовком')
  await h.reset([1080, 1920])
  const P2 = await h.ev(() => window.__editor.getState().project)
  for (const [x, y] of [[0.3, 0.45], [0.7, 0.5], [0.5, 0.62]]) {
    const id = await h.shape([1, 0.9, 0.7, 1], [22, 22])
    await h.patch(id, { geom: { kind: 'ellipse' } })
    await h.set(id, 'position', [P2.width * x, P2.height * y, 1500])
  }
  const near = await h.text('РЕЗКО', { fontSize: 90 }, { tool3d: true })
  await h.set(near, 'position', [P2.width / 2, P2.height * 0.25, 0])
  await h.select([]); await h.wait(150)
  const f2 = await addFocus()
  await h.ev(({ f2, near }) => window.__cameraFocus.setFocusTarget(f2, near), { f2, near }); await h.wait(100)
  await h.set(f2, 'focus.blur', 0.5)
  await h.set(f2, 'focus.bokeh', 0.6)
  const spot = name => h.ev(({ name, x, y }) => {
    // Пятно огня по моментам яркости: ширина и высота (2σ), яркость в середине и на окружности радиуса 0,8σ
    const { data, W, H } = window.__snaps[name], cx = Math.round(x * W), cy = Math.round(y * H), R = 150
    const L = (px, py) => { const i = ((H - 1 - py) * W + px) * 4; return (data[i] + data[i + 1] + data[i + 2]) / 3 }
    let sw = 0, mx = 0, my = 0
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { const v = L(cx + dx, cy + dy); sw += v; mx += v * dx; my += v * dy }
    mx /= sw; my /= sw
    let vx = 0, vy = 0
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { const v = L(cx + dx, cy + dy); vx += v * (dx - mx) ** 2; vy += v * (dy - my) ** 2 }
    const w = 2 * Math.sqrt(vx / sw), hh = 2 * Math.sqrt(vy / sw), ox = Math.round(cx + mx), oy = Math.round(cy + my)
    let rim = 0
    for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2; rim += L(Math.round(ox + Math.cos(a) * w * 0.8), Math.round(oy + Math.sin(a) * hh * 0.8)) / 16 }
    let center = 0
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) center += L(ox + dx, oy + dy) / 25
    return { w: Math.round(w), h: Math.round(hh), center, rim }
  }, { name, x: 0.5, y: 0.62 })
  const shapes = {}
  for (const id of ['soft', 'disc', 'hex', 'oval', 'ring', 'star', 'heart']) {
    await page.locator(`[data-bokeh-shape="${id}"]`).click(); await h.wait(120)
    await h.snap(`b-${id}`)
    await h.png(`v3-k8-bokeh-${id}`)
    shapes[id] = await spot(`b-${id}`)
  }
  const d = shapes.disc, o = shapes.oval, r = shapes.ring
  ok(d.w > 20 && Math.abs(d.h / d.w - 1) < 0.15, `круг: пятно ${d.w}×${d.h} пикс.`)
  ok(o.h / o.w > 1.5, `анаморфот: пятно вытянуто ${o.w}×${o.h} пикс.`)
  ok(r.center < r.rim * 0.5, `кольцо: в середине темнее (${r.center.toFixed(1)}), чем на кольце (${r.rim.toFixed(1)})`)
  const rn = await ratio('b-soft', 'b-disc', await region(near, 0))
  ok(rn >= 0.95, `объект фокуса резкий при любой форме: ${(rn * 100).toFixed(1)}%`)

  section('Карусель едет вглубь: главная карточка резкая на каждом кадре')
  await h.reset([1080, 1920])
  const ids = []
  for (let i = 0; i < 6; i++) ids.push(await h.photo())
  for (const id of ids) await h.patch(id, { start: 0, duration: 4 })
  await h.select(ids); await h.wait(200)
  await page.locator('[data-carousel-create]').click(); await h.wait(300)
  const car = await h.ev(() => window.__editor.getState().clips.find(c => c.kind === 'group').id)
  if (!await page.locator('[data-carousel-preset="carousel3d"]').count()) await page.locator('[data-carousel-presets]').click()
  await page.locator('[data-carousel-preset="carousel3d"]').click(); await h.wait(300)
  const pos = (await h.clip(car)).props.position.v
  await h.keys(car, 'position', [[0, pos], [20, [pos[0], pos[1], pos[2] + 1500]]])
  await h.select([]); await h.wait(200)
  for (let f = 0; f < 20; f++) await h.snap(`d${f}`, f)
  await addFocus()
  ok(await target(0) === car, 'слой фокуса без выделения: фокус на самом крупном 3D — карусели')
  const deep = []
  for (let f = 0; f < 20; f++) { await h.snap(`f${f}`, f); deep.push(await ratio(`d${f}`, `f${f}`, await region(car, f))) }
  ok(deep.every(r => r >= 0.95), `главная карточка резкая на 20 кадрах: наименьшая ${(Math.min(...deep) * 100).toFixed(1)}%`)
  await h.strip('v3-k8-deep', [0, 5, 10, 15, 19])

  section('Плоские слои: кадр до байта')
  await h.reset([1080, 1920])
  await h.photo(); await h.text('ТИТР')
  await h.select([]); await h.wait(200)
  await h.snap('flatOff')
  const f3 = await addFocus()
  await h.ev(f3 => window.__cameraFocus.setFocusTarget(f3, null, 900), f3); await h.wait(150)
  await h.snap('flatOn')
  await h.same('flatOff', 'flatOn', 'фото и титр без 3D не размываются')
})
