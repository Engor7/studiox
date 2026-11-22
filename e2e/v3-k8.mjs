/// K8: фокус камеры — общая резкость для всего 3D: пипетка, прицел, переводы фокуса, готовые виды.
import { smoke, ok, section } from './smoke.mjs'

await smoke(async h => {
  const page = h.page
  await page.waitForFunction(() => !!window.__cameraFocus && !!window.__carousel)

  const menu = async () => { if (!await page.locator('[data-canvas-menu]').count()) await page.locator('[data-canvas-btn]').click(); await h.wait(150) }
  const closeMenu = async () => { if (await page.locator('[data-canvas-menu]').count()) await page.locator('[data-canvas-btn]').click(); await h.wait(150) }
  const openFocus = async () => {
    await menu()
    const head = page.locator('[data-camera-focus-head]')
    if (await head.getAttribute('aria-expanded') !== 'true') await head.click()
    await h.wait(120)
  }
  const focus = () => h.ev(() => JSON.parse(JSON.stringify(window.__editor.getState().project.focus)))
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
  const ratio = async (a, b, box) => (await sharp(b, box)) / Math.max(1e-6, await sharp(a, box))
  const z = frame => h.ev(n => { const s = window.__editor.getState(); return window.__cameraFocus.focusAt(s.project, s.clips, n / s.project.fps).z }, frame)
  const seek = async frame => { await h.ev(n => window.__playback.seek(n / window.__editor.getState().project.fps), frame); await h.wait(150) }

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

  section('Кино: «Кадр» → «Фокус камеры» → вкл., пипеткой на главную карточку')
  const s = await scene()
  await h.snap('off')
  await openFocus()
  await page.locator('[data-focus-switch]').click(); await h.wait(150)
  ok((await focus()).on, 'главный переключатель включает фокус камеры')
  await page.locator('[data-focus-pick]').click(); await h.wait(100)
  const mainBox = await region(s.ring)
  const pick = await h.at((mainBox[0] + mainBox[2]) / 2, (mainBox[1] + mainBox[3]) / 2)
  await page.mouse.click(pick.x, pick.y); await h.wait(200)
  ok((await focus()).target === s.ring, 'пипетка по карточке ставит фокус на карусель (её главную карточку)')
  await h.shot('v3-k8-panel')
  await closeMenu()
  await h.snap('ring')
  await h.png('v3-k8-ring')
  const rMain = await ratio('off', 'ring', mainBox), rTitle = await ratio('off', 'ring', await region(s.title))
  ok(rMain >= 0.95, `главная карточка резкая: ${(rMain * 100).toFixed(1)}% резкости без фокуса`)
  ok(rTitle <= 0.6, `заголовок на другой глубине размыт: ${(rTitle * 100).toFixed(1)}%`)
  const subBox = await region(s.sub, 0, 1.1)
  const subSame = await h.ev(({ box: [x0, y0, x1, y1] }) => {
    const A = window.__snaps.off, B = window.__snaps.ring
    let diff = 0
    for (let y = Math.round(y0 * A.H); y < Math.round(y1 * A.H); y++) for (let x = Math.round(x0 * A.W); x < Math.round(x1 * A.W); x++) {
      const i = ((A.H - 1 - y) * A.W + x) * 4
      for (let c = 0; c < 4; c++) diff = Math.max(diff, Math.abs(A.data[i + c] - B.data[i + c]))
    }
    return diff
  }, { box: subBox })
  ok(subSame === 0, `плоский титр без 3D не тронут: наибольшая разница ${subSame} уровней`)

  section('Перевод фокуса: на 1 с — «Перевести сюда» на заголовок, переход 0,6 с')
  await seek(30)
  await openFocus()
  await page.locator('select[data-focus-pull-target]').selectOption(s.title); await h.wait(80)
  await page.locator('[data-focus-dur] [data-numfield]').first().click()
  await page.locator('[data-focus-dur] input').fill('0.6'); await page.locator('[data-focus-dur] input').press('Enter'); await h.wait(80)
  const before = await focus()
  await page.locator('[data-focus-pull]').click(); await h.wait(400)
  const pulled = await focus()
  ok(pulled.pulls.length === 1 && pulled.pulls[0].target === s.title && Math.abs(pulled.pulls[0].t - 1) < 1e-6 && Math.abs(pulled.pulls[0].dur - 0.6) < 1e-6,
    `перевод на 1 с к заголовку за ${pulled.pulls[0]?.dur} с`)
  await h.undo(1); await h.wait(100)
  ok(JSON.stringify(await focus()) === JSON.stringify(before), 'перевод отменяется одним шагом')
  await h.ev(() => window.__history.redo()); await h.wait(100)
  await closeMenu()
  const zs = []
  for (let f = 24; f <= 54; f++) zs.push(await z(f))
  const zRing = zs[0], zTitle = zs.at(-1), eps = 1e-3
  const startF = 24 + zs.findIndex(v => Math.abs(v - zRing) > eps), endF = 24 + zs.findIndex(v => Math.abs(v - zTitle) <= eps)
  const mono = zs.every((v, i) => !i || (zTitle < zRing ? v <= zs[i - 1] + eps : v >= zs[i - 1] - eps))
  ok(mono && Math.abs(startF - 31) <= 1 && Math.abs(endF - startF + 1 - 18) <= 1,
    `расстояние фокуса монотонно ${zRing.toFixed(0)} → ${zTitle.toFixed(0)}, меняется с кадра ${startF} по ${endF} (${endF - startF + 1} кадров при 18 ожидаемых)`)
  await h.strip('v3-k8-pull', [24, 27, 30, 33, 36, 39, 42, 45, 48, 51, 54])
  const marks = await page.locator('[data-focus-mark]').count()
  ok(marks === 1, `перевод — отметка на линейке таймлайна (${marks})`)

  section('Прицел: перетащить на фото под наклоном')
  await seek(0)
  await closeMenu()
  const from = await h.ev(() => { const s = window.__editor.getState(), P = s.project; const p = window.__cameraFocus.sightAt(P, s.clips, 0); return [p.x / P.width, p.y / P.height] })
  const tiltBox = await region(s.tilted, 0, 0.3)
  const a = await h.at(...from), b = await h.at((tiltBox[0] + tiltBox[2]) / 2, (tiltBox[1] + tiltBox[3]) / 2)
  await page.mouse.move(a.x, a.y); await page.mouse.down()
  for (let i = 1; i <= 12; i++) await page.mouse.move(a.x + (b.x - a.x) * i / 12, a.y + (b.y - a.y) * i / 12)
  await h.wait(300)
  const peaking = await h.ev(() => window.__editor.getState().focusUi.peak)
  await h.shot('v3-k8-window')
  await page.mouse.up(); await h.wait(300)
  const moved = await focus()
  ok(peaking, 'пока тянут прицел — подсветка резкого включена')
  ok(moved.target === s.tilted, 'прицел перетащен на фото: фокус на нём')
  await h.undo(1); await h.wait(100)
  ok((await focus()).target === s.ring, 'перетаскивание прицела — один шаг отмены')
  await h.ev(() => window.__history.redo()); await h.wait(100)

  section('Макро: эффект миниатюры на наклонённом фото')
  await openFocus()
  await page.locator('[data-focus-look="macro"]').click(); await h.wait(200)
  await closeMenu()
  await h.snap('macro')
  await h.png('v3-k8-macro')
  const T = await region(s.tilted, 0, 1)
  const mid = [T[0], T[1] + (T[3] - T[1]) * 0.42, T[2], T[1] + (T[3] - T[1]) * 0.58]
  const top = [T[0], T[1], T[2], T[1] + (T[3] - T[1]) * 0.12], bottom = [T[0], T[3] - (T[3] - T[1]) * 0.12, T[2], T[3]]
  const rMid = await ratio('off', 'macro', mid), rTop = await ratio('off', 'macro', top), rBottom = await ratio('off', 'macro', bottom)
  ok(rMid >= 0.95 && rTop <= 0.6 && rBottom <= 0.6, `середина фото резкая ${(rMid * 100).toFixed(1)}%, дальний край ${(rTop * 100).toFixed(1)}%, ближний ${(rBottom * 100).toFixed(1)}%`)

  section('Выключенный фокус камеры — прежний кадр')
  await openFocus()
  await page.locator('[data-focus-switch]').click(); await h.wait(150)
  await closeMenu()
  await h.snap('offAgain')
  await h.same('off', 'offAgain', 'выключатель возвращает кадр')
  await openFocus()
  await page.locator('[data-focus-switch]').click(); await h.wait(150)
  await closeMenu()

  section('Повтор и перезагрузка')
  await h.stable(10)
  await h.reloadKeeps(10)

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
  await openFocus()
  await page.locator('[data-focus-switch]').click(); await h.wait(150)
  await closeMenu()
  ok((await focus()).target === car, 'включение без выделения: фокус на самом крупном 3D — карусели')
  const deep = []
  for (let f = 0; f < 20; f++) { await h.snap(`f${f}`, f); deep.push(await ratio(`d${f}`, `f${f}`, await region(car, f))) }
  ok(deep.every(r => r >= 0.95), `главная карточка резкая на 20 кадрах: наименьшая ${(Math.min(...deep) * 100).toFixed(1)}%`)
  await h.strip('v3-k8-deep', [0, 5, 10, 15, 19])

  section('Плоские слои: кадр до байта')
  await h.reset([1080, 1920])
  await h.photo(); await h.text('ТИТР')
  await h.select([]); await h.wait(200)
  await h.snap('flatOff')
  await openFocus()
  await page.locator('[data-focus-switch]').click(); await h.wait(150)
  await h.ev(() => { const s = window.__editor.getState(); s.setProject({ focus: { ...s.project.focus, target: null, distance: 900 } }) }); await h.wait(150)
  await closeMenu()
  await h.snap('flatOn')
  await h.same('flatOff', 'flatOn', 'фото и титр без 3D не размываются')
})
