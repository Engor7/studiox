// Этап 15: линия — меню у кнопки «Линия», готовые формы в любом формате, перо и правка точек мышью (и у 3D-слоя),
// штрих от руки со сглаживанием по допуску, стили одной кнопкой (только значения, одна отмена), просмотр при наведении,
// «Сужение к концам» по формуле, перезагрузка и папка, покадровые снимки красивых примеров.
import path from 'node:path'
import { finish, hookPng, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1000 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 120) => page.waitForTimeout(ms)

/** Сцена с текстом на 6 с: плейхед может стоять не в нуле. */
const reset = (size = [1080, 1920], t = 0.5) => ev(({ size, t }) => {
  const S = window.__editor
  S.setState({ clips: [], subjects: [], rowView: {}, sectionOpen: {}, selection: [], keySelection: new Set(), graphOpen: false, range: null, paintEdit: null, animPreview: null, fxPreview: null, lineTool: null, lineEdit: null, space: { ...S.getState().space, mode: 'frame' } })
  S.getState().setProject({ width: size[0], height: size[1], fps: 30, quality: 1, background: '#000000', motionBlur: false })
  const P = S.getState().project
  S.getState().addClip(window.__project.newTextClip(P, 0, { duration: 6 }, { opacity: 0 }))
  S.getState().setSelection([])
  window.__playback.seek(t)
  window.__history.checkpoint()
}, { size, t })

const state = () => ev(() => { const s = window.__editor.getState(); return { tool: s.lineTool, edit: s.lineEdit, sel: s.selection, time: s.time, n: s.clips.length } })
const lineOf = (id) => ev((id) => { const c = window.__editor.getState().clips.find((c) => c.id === id); return c && JSON.parse(JSON.stringify(c)) }, id)
const lastLine = () => ev(() => { const c = window.__editor.getState().clips.filter((c) => c.kind === 'line').at(-1); return c && JSON.parse(JSON.stringify(c)) })
const hash = (n) => ev(async (n) => { const { data } = await window.__frame.framePixels(n); let h = 0; for (let i = 0; i < data.length; i++) h = (h * 31 + data[i]) | 0; return h }, n)
/** Кадр n целиком, канал R (белая линия на чёрном): строки сверху вниз. */
const red = (n) => ev(async (n) => {
  const { data, W, H } = await window.__frame.framePixels(n)
  const out = new Array(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[y * W + x] = data[((H - 1 - y) * W + x) * 4]
  return { r: out, W, H }
}, n)
const colSum = (f, x) => { let s = 0; for (let y = 0; y < f.H; y++) s += f.r[y * f.W + x] / 255; return s }
/** Чистые функции геометрии — из модуля самого приложения. */
const geo = (fn, arg) => ev(async ({ fn, arg }) => {
  const url = (name) => performance.getEntriesByType('resource').map((e) => e.name).find((n) => n.includes(`/src/lib/${name}.ts`)) ?? `/src/lib/${name}.ts`
  const m = { ...(await import(url('linePath'))), ...(await import(url('lineShapes'))), ...(await import(url('bezier'))) }
  return new Function('m', 'arg', `return (${fn})(m, arg)`)(m, arg)
}, { fn: fn.toString(), arg })

let R = await page.locator('[data-stage-input]').boundingBox()
const stageBox = async () => (R = await page.locator('[data-stage-input]').boundingBox())
/** Пиксели проекта → экран и обратно (вид «Камера», холст целиком на экране). */
const toClient = (P, x, y) => [R.x + (x / P.width) * R.width, R.y + (y / P.height) * R.height]
const toProj = (P, cx, cy) => [((cx - R.x) / R.width) * P.width, ((cy - R.y) / R.height) * P.height]
const openMenu = async () => { await page.locator('[data-line-button]').click({ button: 'right' }); await page.locator('[data-line-menu]').waitFor() }

section('Меню «Линия»: формы созданы, выделены, с прорисовкой и вписаны в кадр 9:16 и 16:9')
const FORMS = ['straight', 'arc', 'wave', 's', 'loop', 'spiral', 'curl']
for (const size of [[1080, 1920], [1920, 1080]]) {
  await reset(size)
  await stageBox()
  const bad = [], small = [], wrong = []
  for (const id of FORMS) {
    const before = await state()
    await openMenu()
    await page.locator(`[data-line-form="${id}"]`).click()
    await wait(80)
    const s = await state(), c = await lastLine()
    const [x0, y0, x1, y1] = await geo((m, p) => m.pathBounds(p), c.path)
    const [px, py] = c.props.position.v, r = c.props.strokeWidth.v / 2
    if (px + x0 - r < 0 || py + y0 - r < 0 || px + x1 + r > size[0] || py + y1 + r > size[1]) bad.push(id)
    // Форма занимает заметную часть кадра хотя бы по одной стороне
    if ((x1 - x0) / size[0] < 0.4 && (y1 - y0) / size[1] < 0.3) small.push(id)
    if (s.n !== before.n + 1 || s.sel.length !== 1 || s.sel[0] !== c.id || Math.abs(s.time - before.time) > 1e-9 || Math.abs(c.start - 0.5) > 1e-6 || c.enter?.preset !== 'draw' || await page.locator('[data-line-menu]').count()) wrong.push(id)
  }
  ok(!bad.length, `${size.join('×')}: все семь форм с толщиной внутри кадра ${bad.join(' ')}`)
  ok(!small.length, `${size.join('×')}: формы крупные, не теряются в кадре ${small.join(' ')}`)
  ok(!wrong.length, `${size.join('×')}: слой добавлен и выделен, плейхед на месте, начало с плейхеда, прорисовка, меню закрыто ${wrong.join(' ')}`)
}
await ev(() => window.__history.checkpoint())
const n0 = (await state()).n
await openMenu()
await page.locator('[data-line-form="spiral"]').click()
await wait(80)
await ev(() => { window.__history.checkpoint(); window.__history.undo() })
ok((await state()).n === n0, 'отмена убирает новую форму одним шагом')
await ev(() => window.__history.redo())
const spiralId = (await lastLine()).id
// Повтор не возвращает выделение (история хранит слои, а не выделение) — выбираем спираль как пользователь
await ev((id) => window.__editor.getState().setSelection([id]), spiralId)
await wait(150)
ok(await page.locator(`[data-line-guide="${spiralId}"]`).count() === 1, 'выделенная линия показывает свой путь, хотя в начале прорисовки её ещё не видно')
await shot('v2-15-form-spiral')

section('Миниатюры форм: прорисовка при наведении, в проект ничего не пишется')
await openMenu()
const clipsRef = await ev(() => (window.__clipsRef = window.__editor.getState().clips, true))
await page.locator('[data-line-form="loop"]').hover()
await wait(300)
const playing = await ev(() => document.querySelector('[data-line-form="loop"] path[stroke-dasharray]').getAnimations().length)
await shot('v2-15-menu')
await page.locator('[data-line-form="wave"]').hover()
await wait(50)
const stopped = await ev(() => document.querySelector('[data-line-form="loop"] path[stroke-dasharray]').getAnimations().length)
ok(clipsRef && playing === 1 && stopped === 0, `наведение запускает прорисовку миниатюры, уход — останавливает: ${playing}/${stopped}`)
ok(await ev(() => window.__editor.getState().clips === window.__clipsRef), 'наведение не меняет проект')
await page.keyboard.press('Escape')
await wait(80)
ok(await page.locator('[data-line-menu]').count() === 0 && (await state()).n === n0 + 1, 'Esc закрывает меню, слой не удаляется')

section('Перо мышью: точки, ручки, ⌘Z, замыкание — один шаг отмены')
await reset([1080, 1920])
await stageBox()
let P = { width: 1080, height: 1920 }
await openMenu()
await page.locator('[data-line-tool="pen"]').click()
await wait(80)
ok((await state()).tool?.kind === 'pen' && (await state()).sel.length === 0, 'перо включено, выделение снято')
const A = [300, 500], B = [560, 380], C = [800, 1100], D = [400, 1400]
await page.mouse.click(...toClient(P, ...A))
await wait(60)
const pressB = toClient(P, ...B)
await page.mouse.move(...pressB)
await page.mouse.down()
await page.mouse.move(pressB[0] + 50, pressB[1], { steps: 6 })
await page.mouse.up()
await page.mouse.click(...toClient(P, ...C))
await wait(60)
let pen = await lastLine()
const world = (c, i) => [c.props.position.v[0] + c.path.points[i].p[0], c.props.position.v[1] + c.path.points[i].p[1]]
const handle = pen.path.points[1].o, hIn = pen.path.points[1].i, k = P.width / R.width
// Координаты указателя округляются до половины экранного пикселя: допуск — половина пикселя экрана в пикселях проекта
const tolPt = 0.5 * k + 1e-6
ok(pen.path.points.length === 3 && [A, B, C].every((q, i) => Math.hypot(world(pen, i)[0] - q[0], world(pen, i)[1] - q[1]) <= tolPt), `точки там, где клик: ${[0, 1, 2].map((i) => world(pen, i).map((v) => v.toFixed(1)).join(',')).join(' · ')}`)
ok(Math.abs(handle[0] - 50 * k) <= tolPt && Math.abs(handle[1]) <= tolPt && Math.abs(hIn[0] + handle[0]) < 1e-9 && Math.abs(hIn[1] + handle[1]) < 1e-9, `тянешь — ручки на одной прямой: ${handle.map((v) => v.toFixed(1))}`)
ok(await page.locator('[data-selection-handle]').count() === 0 && await page.locator('[data-line-overlay="pen"] [data-path-point]').count() === 3, 'пока рисуешь, рамка и уголки слоя не мешают, точки видны')
await shot('v2-15-pen')
await page.keyboard.press('Meta+KeyZ')
await wait(60)
ok((await lastLine()).path.points.length === 2 && (await state()).tool?.kind === 'pen', '⌘Z убирает последнюю точку, перо остаётся')
await page.mouse.click(...toClient(P, ...C))
await page.mouse.click(...toClient(P, ...D))
await wait(60)
await page.locator('[data-line-overlay="pen"] [data-path-point="0"]').click()
await wait(120)
pen = await lastLine()
const st1 = await state()
ok(pen.path.closed && pen.path.points.length === 4 && !st1.tool && st1.sel[0] === pen.id, `клик по первой точке замыкает и заканчивает: ${pen.path.points.length} точки`)
const [bx0, by0, bx1, by1] = await geo((m, p) => m.pathBounds(p), pen.path)
ok(Math.abs(bx0 + bx1) < 1e-6 && Math.abs(by0 + by1) < 1e-6 && [A, B, C, D].every((q, i) => Math.hypot(world(pen, i)[0] - q[0], world(pen, i)[1] - q[1]) <= tolPt), 'позиция слоя — середина пути, точки остались на месте')
await ev(() => window.__history.undo())
ok(!(await ev(() => window.__editor.getState().clips.some((c) => c.kind === 'line'))), 'одна отмена убирает всю нарисованную линию')
await ev(() => window.__history.redo())
ok((await lastLine())?.path.points.length === 4, 'повтор возвращает её целиком')
await openMenu()
await page.locator('[data-line-tool="pen"]').click()
await page.mouse.click(...toClient(P, 200, 1700))
await wait(60)
await page.keyboard.press('Escape')
await wait(80)
ok((await state()).n === 2 && !(await state()).tool, 'одна точка и Esc — линии нет, перо выключено')

section('Правка точек: двойной клик по линии, тянуть, вставить, удалить')
await openMenu()
await page.locator('[data-line-tool="pen"]').click()
for (const q of [[250, 700], [800, 700], [800, 1300]]) await page.mouse.click(...toClient(P, ...q))
await page.keyboard.press('Enter')
await wait(120)
let ed = await lastLine()
ok(!ed.path.closed && ed.path.points.length === 3 && !(await state()).tool, 'Enter заканчивает открытую линию')
await page.mouse.dblclick(...toClient(P, 525, 700))
await wait(150)
ok((await state()).edit === ed.id && await page.locator('[data-line-overlay="edit"] [data-path-point]').count() === 3 && await page.locator('[data-selection-handle]').count() === 0, 'двойной клик — правка точек, уголки размера спрятаны')
const p1 = await page.locator('[data-line-overlay="edit"] [data-path-point="1"]').boundingBox()
await page.mouse.move(p1.x + p1.width / 2, p1.y + p1.height / 2)
await page.mouse.down()
await page.mouse.move(p1.x + p1.width / 2 + 40, p1.y + p1.height / 2 + 30, { steps: 6 })
await page.mouse.up()
await wait(120)
const ed2 = await lastLine()
ok(Math.abs(world(ed2, 1)[0] - 800 - 40 * k) <= tolPt && Math.abs(world(ed2, 1)[1] - 700 - 30 * k) <= tolPt && Math.hypot(world(ed2, 0)[0] - 250, world(ed2, 0)[1] - 700) <= tolPt, `точка тянется мышью: ${world(ed2, 1).map((v) => v.toFixed(1))}`)
const mid = await geo((m, p) => { const v = m.toFlat(p); return m.cubicAt(m.segment(v, 0), 0.5) }, ed2.path)
await page.mouse.click(...toClient(P, ed2.props.position.v[0] + mid[0], ed2.props.position.v[1] + mid[1]))
await wait(120)
const ed3 = await lastLine()
const onOld = await geo((m, { a, q }) => { const pts = m.polyline(m.toFlat(a), false, 400); return Math.min(...pts.map((p) => Math.hypot(p[0] - q[0], p[1] - q[1]))) }, { a: ed2.path, q: ed3.path.points[1].p })
ok(ed3.path.points.length === 4 && onOld < 0.5, `клик по линии — новая точка на ней, форма та же: ${onOld.toFixed(3)}`)
await page.locator('[data-line-overlay="edit"] [data-path-point="1"]').click()
await page.keyboard.press('Delete')
await wait(100)
ok((await lastLine()).path.points.length === 3 && (await state()).n === 3, 'Delete убирает выбранную точку, а не слой')
await shot('v2-15-edit')
await page.keyboard.press('Escape')
await wait(100)
ok(!(await state()).edit && (await state()).sel[0] === ed.id && await page.locator(`[data-line-guide="${ed.id}"]`).count() === 1, 'Esc — конец правки, линия остаётся выделенной')

section('3D: правка идёт в плоскости слоя — точка под курсором')
const lift = await ev((id) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id)
  S.getState().updateClip(id, { tool3d: true, props: { ...c.props, rotation: { v: [25, 45, 10], keys: [] } } })
  return true
}, ed.id)
await wait(200)
// Двойной клик проверен выше; у повёрнутой линии середина рамки не на самой линии
await ev((id) => window.__editor.setState({ lineEdit: id }), ed.id)
await wait(150)
ok(await page.locator('[data-line-overlay="edit"]').count() === 1 && await page.locator('[data-gizmo], [data-gizmo-axis]').count() === 0, 'правка точек 3D-слоя: инструмент 3D не мешает')
const drag3d = async (label) => {
  const q = await page.locator('[data-line-overlay="edit"] [data-path-point="2"]').boundingBox()
  const c0 = [q.x + q.width / 2, q.y + q.height / 2]
  await page.mouse.move(...c0)
  await page.mouse.down()
  await page.mouse.move(c0[0] - 35, c0[1] + 25, { steps: 6 })
  await page.mouse.up()
  await wait(150)
  const q2 = await page.locator('[data-line-overlay="edit"] [data-path-point="2"]').boundingBox()
  const err = Math.hypot(q2.x + q2.width / 2 - (c0[0] - 35), q2.y + q2.height / 2 - (c0[1] + 25))
  // Точка ложится в плоскость слоя по лучу из камеры: на экране она под курсором, допуск — округление указателя и SVG
  ok(lift && err <= 1, `${label}: точка повёрнутой линии осталась под курсором, ошибка ${err.toFixed(2)} px`)
}
await drag3d('«Камера»')
await ev(() => { const S = window.__editor; S.setState({ space: { ...S.getState().space, mode: 'free', orbit: { ...S.getState().space.orbit, yaw: 0.45, pitch: 0.2 } } }) })
await wait(250)
await ev((id) => window.__editor.setState({ lineEdit: id }), ed.id)
await wait(150)
await drag3d('«Свободный»')
await shot('v2-15-edit-3d')
await ev(() => window.__editor.setState({ lineEdit: null }))
await openMenu()
await page.locator('[data-line-tool="pen"]').click()
const frees = [[700, 380], [900, 520], [760, 640]]
for (const q of frees) await page.mouse.click(...q)
await wait(100)
const marks = await page.locator('[data-line-overlay="pen"] [data-path-point]').evaluateAll((els) => els.map((e) => { const b = e.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2] }))
const offFree = Math.max(...frees.map((q, i) => marks[i] ? Math.hypot(marks[i][0] - q[0], marks[i][1] - q[1]) : 99))
await page.keyboard.press('Enter')
await wait(120)
const freePen = await lastLine()
ok(marks.length === 3 && offFree <= 1 && freePen.path.points.length === 3 && Math.abs(freePen.props.position.v[2]) < 1e-9, `перо в «Свободном»: точки ложатся в плоскость кадра под курсором (${offFree.toFixed(2)} px)`)
await ev(() => { const S = window.__editor; S.setState({ space: { ...S.getState().space, mode: 'frame' }, lineEdit: null }) })

section('От руки: штрих сглажен, точек мало, отклонение в допуске')
const fitted = await geo((m) => {
  // Синусоида с дрожью ±1,2 единицы: допуск 3, точки через 1,5
  const pts = []
  for (let i = 0; i <= 600; i++) { const x = i * 1.5; pts.push([x, 120 * Math.sin(x / 140) + 1.2 * Math.sin(i * 2.7) + 0.8 * Math.cos(i * 5.3)]) }
  const p = m.fitStroke(pts, 3), v = m.toFlat(p)
  const dense = m.polyline(v, false, 300)
  let worst = 0
  for (const q of pts) worst = Math.max(worst, Math.min(...dense.map((d) => Math.hypot(d[0] - q[0], d[1] - q[1]))))
  let smooth = 1
  for (let i = 1; i < p.points.length - 1; i++) { const a = p.points[i].i, b = p.points[i].o; smooth = Math.min(smooth, -(a[0] * b[0] + a[1] * b[1]) / Math.hypot(...a) / Math.hypot(...b)) }
  return { n: p.points.length, worst, smooth, raw: pts.length }
})
ok(fitted.n <= fitted.raw / 20 && fitted.worst <= 3, `сглаживание: ${fitted.raw} точек → ${fitted.n} точек Безье, отклонение ${fitted.worst.toFixed(2)} ≤ 3`)
ok(fitted.smooth > 0.9999, `стыки кривых гладкие: ручки на одной прямой (${fitted.smooth.toFixed(6)})`)
await reset([1080, 1920])
await stageBox()
await openMenu()
await page.locator('[data-line-tool="free"]').click()
await wait(80)
const strokePts = []
const s0 = toClient(P, 200, 1200)
await page.mouse.move(...s0)
await page.mouse.down()
for (let i = 1; i <= 160; i++) {
  const t = i / 160, q = [s0[0] + t * 300 + (i % 2) * 0.5, s0[1] - Math.sin(t * Math.PI * 1.5) * 120 - t * 80 + (i % 3) * 0.5]
  strokePts.push(q)
  await page.mouse.move(...q)
}
await page.mouse.up()
await wait(150)
const free = await lastLine(), stFree = await state()
ok(free && !stFree.tool && stFree.sel[0] === free.id && free.enter?.preset === 'draw', 'отпустил — линия готова, выделена, с прорисовкой; инструмент выключен')
const strokeLen = strokePts.reduce((s, q, i) => i ? s + Math.hypot(q[0] - strokePts[i - 1][0], q[1] - strokePts[i - 1][1]) : 0, 0)
const dev = await geo((m, { path, pts, pos }) => {
  const dense = m.polyline(m.toFlat(path), false, 300)
  return Math.max(...pts.map((q) => Math.min(...dense.map((d) => Math.hypot(d[0] + pos[0] - q[0], d[1] + pos[1] - q[1])))))
}, { path: free.path, pts: strokePts.map((q) => toProj(P, ...q)), pos: free.props.position.v })
// Допуск 3 px экрана; точки ближе 1,5 px к предыдущей не берутся, и указатель округляется до 0,5 px — итого 5 px экрана
ok(free.path.points.length * 10 <= strokeLen && dev <= 5 * k, `${Math.round(strokeLen)} px штриха → ${free.path.points.length} точек Безье, отклонение ${(dev / k).toFixed(2)} px экрана`)
await shot('v2-15-free')
await openMenu()
await page.locator('[data-line-tool="free"]').click()
await page.mouse.click(...toClient(P, 500, 300))
await page.keyboard.press('Escape')
await wait(80)
ok(!(await state()).tool && (await state()).n === 2, 'случайный клик линии не создаёт, Esc выключает')

section('Стили: только значения, одна отмена, подсветка, все выделенные линии')
await reset([1080, 1920], 2)
await ev(() => { const S = window.__editor, P = S.getState().project; S.getState().addClip(window.__project.newLineClip(P, 0, { duration: 6 })) })
await wait(150)
const sty = (await lastLine()).id
const EXPECT = {
  plain: { widthStart: 1, widthEnd: 1, widthTaper: 0, waveAmp: 0 },
  wavy: { widthStart: 1, widthEnd: 1, widthTaper: 0, waveAmp: Math.round(1080 * 0.02), waveLength: Math.round(1080 * 0.1) },
  taper: { widthStart: 1, widthEnd: 0, widthTaper: 0, waveAmp: 0 },
  widen: { widthStart: 0, widthEnd: 1, widthTaper: 0, waveAmp: 0 },
  calligraphy: { widthStart: 1, widthEnd: 1, widthTaper: 1, waveAmp: 0 },
}
const fixed = (c) => JSON.stringify({ path: c.path, cap: c.cap, enter: c.enter, exit: c.exit, start: c.start, duration: c.duration, w: c.props.strokeWidth, pos: c.props.position })
ok(await page.locator('[data-line-style="plain"][aria-pressed="true"]').count() === 1 && await page.locator('[data-line-style][aria-pressed="true"]').count() === 1, 'новая линия — «Обычная»')
for (const [style, values] of Object.entries(EXPECT)) {
  await ev(() => window.__history.checkpoint())
  const before = await lineOf(sty)
  await page.locator(`[data-line-style="${style}"]`).click()
  await wait(100)
  const after = await lineOf(sty)
  const okValues = Object.entries(values).every(([p, v]) => Math.abs(after.props[p].v - v) < 1e-9)
  const pressed = await ev(() => [...document.querySelectorAll('[data-line-style][aria-pressed="true"]')].map((b) => b.dataset.lineStyle))
  ok(okValues && fixed(after) === fixed(before) && pressed.includes(style), `«${style}»: значения ${Object.entries(values).map(([p]) => `${p}=${after.props[p].v}`).join(' ')}, путь и анимация прежние, подсвечен`)
  if (style !== 'plain') {
    await ev(() => window.__history.undo())
    ok(JSON.stringify(await lineOf(sty)) === JSON.stringify(before), `«${style}»: одна отмена возвращает всё`)
    await ev(() => window.__history.redo())
  }
}
await ev(() => window.__history.checkpoint())
const preGrad = await lineOf(sty)
await page.locator('[data-line-style="gradient"]').click()
await wait(100)
const grad = await lineOf(sty)
const stops = grad.strokePaint.stops.map((s) => grad.props[`paint:stroke:${s.id}.color`].v)
ok(grad.strokePaint.mode === 'along' && stops.length === 2 && stops[0][2] > stops[0][0] && stops[1][0] > stops[1][2] && grad.props.widthTaper.v === 1, `«Градиент» у белой линии: вдоль линии, синий → розовый, сужение не тронуто`)
const pressedG = await ev(() => [...document.querySelectorAll('[data-line-style][aria-pressed="true"]')].map((b) => b.dataset.lineStyle).sort().join(','))
ok(pressedG === 'calligraphy,gradient', `подсвечены форма и цвет: ${pressedG}`)
await ev(() => window.__history.undo())
ok(JSON.stringify(await lineOf(sty)) === JSON.stringify(preGrad), '«Градиент»: одна отмена')
await ev(() => window.__history.redo())
await page.locator('[data-line-style="plain"]').click()
await wait(100)
const plain = await lineOf(sty)
ok(plain.strokePaint.mode === 'solid' && plain.props.widthTaper.v === 0 && JSON.stringify(plain.props.stroke) === JSON.stringify(preGrad.props.stroke), '«Обычная» возвращает один прежний цвет и ровную толщину')
// Ключи на свойстве: стиль ставит ключ в текущем кадре, а не стирает анимацию
await ev((id) => { const S = window.__editor, c = S.getState().clips.find((c) => c.id === id); S.getState().updateClip(id, { props: { ...c.props, widthEnd: { v: 1, keys: [{ id: 'k0', f: 0, v: 1, ease: { kind: 'linear' } }, { id: 'k1', f: 90, v: 1, ease: { kind: 'linear' } }] } } }) }, sty)
await wait(80)
await page.locator('[data-line-style="taper"]').click()
await wait(100)
const keyed = (await lineOf(sty)).props.widthEnd
ok(keyed.keys.length === 3 && keyed.keys.some((q) => q.f === 60 && q.v === 0), `свойство с ключами получает ключ на плейхеде: ${keyed.keys.map((q) => `${q.f}:${q.v}`).join(' ')}`)
// Все выделенные линии
const second = await ev(() => { const S = window.__editor, P = S.getState().project; const c = window.__project.newLineClip(P, 0, { duration: 6 }); S.getState().addClip(c); return c.id })
await ev(({ a, b }) => { window.__history.checkpoint(); window.__editor.getState().setSelection([a, b]) }, { a: second, b: sty })
await wait(150)
await page.locator('[data-line-style="wavy"]').click()
await wait(100)
const both = [await lineOf(sty), await lineOf(second)].map((c) => c.props.waveAmp.v)
await ev(() => window.__history.undo())
const undone = [await lineOf(sty), await lineOf(second)].map((c) => c.props.waveAmp.v)
ok(both.every((v) => v === EXPECT.wavy.waveAmp) && undone.every((v) => v === 0), `стиль у всех выделенных, одна отмена: ${both} → ${undone}`)
await ev((id) => window.__editor.getState().setSelection([id]), sty)
await wait(100)

section('Наведение на стиль: прорисовка этого стиля на холсте, проект не меняется')
await ev(() => (window.__clipsRef = window.__editor.getState().clips, true))
await page.locator('[data-line-style="calligraphy"]').hover()
await wait(400)
const pv1 = await ev(() => { const s = window.__editor.getState(); return { fx: s.fxPreview?.values.widthTaper, clip: s.fxPreview?.clipId, edge: s.animPreview?.edge, preset: s.animPreview?.animation.preset, p: s.animPreview?.progress } })
await wait(300)
const p2 = await ev(() => window.__editor.getState().animPreview?.progress)
await shot('v2-15-style-hover')
ok(pv1.fx === 1 && pv1.clip === sty && pv1.edge === 'enter' && pv1.preset === 'draw' && p2 !== pv1.p, `просмотр: сужение к концам и прорисовка идёт (${pv1.p?.toFixed(2)} → ${p2?.toFixed(2)})`)
ok(await ev(() => window.__editor.getState().clips === window.__clipsRef), 'проект не тронут: просмотр только на холсте')
await page.mouse.move(5, 500)
await wait(100)
ok(await ev(() => { const s = window.__editor.getState(); return !s.fxPreview && !s.animPreview }), 'ушёл — просмотр снят')

section('Сужение к концам: толщина по формуле, ноль — кадр прежний')
await reset([1000, 400], 0)
const STRAIGHT = { points: [{ p: [-400, 0], i: [0, 0], o: [130, 0] }, { p: [400, 0], i: [-130, 0], o: [0, 0] }], closed: false }
const tid = await ev((path) => {
  const S = window.__editor, P = S.getState().project
  const c = window.__project.newLineClip(P, 0, { duration: 4, enter: null, path, cap: 'flat' }, { position: [500, 200, 0], strokeWidth: 40 })
  S.getState().addClip(c)
  S.getState().setSelection([])
  return c.id
}, STRAIGHT)
const setTaper = (v) => ev(({ id, v }) => { const S = window.__editor, c = S.getState().clips.find((c) => c.id === id); S.getState().updateClip(id, { props: { ...c.props, widthTaper: { v, keys: [] } } }) }, { id: tid, v })
await wait(100)
const h0 = await hash(5)
const withoutProp = await ev(async (id) => { const S = window.__editor, c = S.getState().clips.find((c) => c.id === id); const props = { ...c.props }; delete props.widthTaper; S.getState().updateClip(id, { props }); return true }, tid)
await wait(80)
ok(withoutProp && await hash(5) === h0, 'сужение 0 — кадр тот же до байта, что без свойства (старый проект)')
await setTaper(0.02)
await wait(80)
const f2 = await red(5)
await setTaper(0)
await wait(80)
const f0 = await red(5)
// Кончик при 2% — 8 px, короче радиуса 20 px: его почти закрывают круглые стыки соседних точек, тоньше лишь самый край
ok(Math.abs(colSum(f2, 500) - colSum(f0, 500)) < 0.01 && colSum(f2, 101) < colSum(f0, 101) - 1, `сужение 2%: середина прежняя (${colSum(f2, 500).toFixed(2)}), у конца тоньше (${colSum(f2, 101).toFixed(2)} < ${colSum(f0, 101).toFixed(2)})`)
const expectW = (u, taper) => 40 * Math.sin((Math.PI / 2) * Math.min(1, Math.min(u, 1 - u) / (taper / 2)))
for (const taper of [1, 0.5]) {
  await setTaper(taper)
  await wait(80)
  const f = await red(5)
  // Столбец пикселя x покрывает отрезок [x, x+1): ширина берётся в его середине. Допуск 1 — сглаженный край в 1 px с двух сторон
  const errs = [0.1, 0.25, 0.5, 0.8].map((u) => Math.abs(colSum(f, Math.round(100 + 800 * u - 0.5)) - expectW(u, taper)))
  ok(Math.max(...errs) <= 1, `сужение ${taper * 100}%: толщина по формуле в долях 0,1 0,25 0,5 0,8 — ошибки ${errs.map((e) => e.toFixed(2)).join(' ')}`)
}
await shot('v2-15-taper')
await ev((id) => { const S = window.__editor, c = S.getState().clips.find((c) => c.id === id); S.getState().updateClip(id, { path: { points: [{ p: [-150, 0], i: [0, 82.8], o: [0, -82.8] }, { p: [0, -150], i: [-82.8, 0], o: [82.8, 0] }, { p: [150, 0], i: [0, -82.8], o: [0, 82.8] }, { p: [0, 150], i: [82.8, 0], o: [-82.8, 0] }], closed: true } }) }, tid)
await setTaper(1)
await wait(80)
const closedT = await hash(5)
await setTaper(0)
await wait(80)
ok(closedT === await hash(5), 'у замкнутой линии концов нет: сужение кадр не меняет')

section('Перезагрузка и папка проекта')
await reset([1080, 1920], 0)
await stageBox()
await openMenu()
await page.locator('[data-line-form="spiral"]').click()
await wait(100)
await page.locator('[data-line-style="calligraphy"]').click()
await wait(100)
await page.locator('[data-line-style="gradient"]').click()
await wait(100)
await openMenu()
await page.locator('[data-line-tool="pen"]').click()
for (const q of [[150, 300], [540, 200], [930, 300]]) await page.mouse.click(...toClient(P, ...q))
await page.keyboard.press('Enter')
await openMenu()
await page.locator('[data-line-tool="free"]').click()
const f0c = toClient(P, 150, 1600)
await page.mouse.move(...f0c)
await page.mouse.down()
for (let i = 1; i <= 60; i++) await page.mouse.move(f0c[0] + i * 4, f0c[1] - Math.sin(i / 9) * 40)
await page.mouse.up()
await wait(200)
await ev(() => window.__editor.getState().setSelection([]))
await wait(100)
const snap = await ev(() => JSON.stringify(window.__editor.getState().clips.filter((c) => c.kind === 'line').map((c) => [c.path.points, c.path.closed, c.props.widthTaper, c.strokePaint.mode, c.props.position])))
const at40 = await hash(40)
const folder = await ev(async () => {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('v2-15-line-tools', { create: true })
  await window.__folder.saveTo(dir)
  await window.__folder.openFrom(dir)
  return JSON.stringify(window.__editor.getState().clips.filter((c) => c.kind === 'line').map((c) => [c.path.points, c.path.closed, c.props.widthTaper, c.strokePaint.mode, c.props.position]))
})
await wait(200)
const atFolder = await hash(40)
ok(folder === snap && atFolder === at40, 'папка проекта (настоящий OPFS): пути, сужение, градиент и кадр до байта')
await ev(() => window.__persist.flush())
await page.reload()
await page.waitForFunction(() => !!window.__frame && !window.__editor.getState().opening && window.__editor.getState().clips.length > 2)
await wait(300)
const back = await ev(() => JSON.stringify(window.__editor.getState().clips.filter((c) => c.kind === 'line').map((c) => [c.path.points, c.path.closed, c.props.widthTaper, c.strokePaint.mode, c.props.position])))
ok(back === snap && await hash(40) === at40, 'перезагрузка: всё на месте, кадр до байта')
ok(await ev(() => { const s = window.__editor.getState(); return !s.lineTool && !s.lineEdit }), 'после перезагрузки инструмент и правка выключены')

section('Красивые примеры по кадрам')
await reset([1080, 1920], 0)
await ev(() => {
  const S = window.__editor, P = S.getState().project, pr = window.__project
  const add = (c) => S.getState().addClip(c)
  const along = (c, a, b) => {
    const props = { ...c.props, 'paint:stroke:a.color': { v: a, keys: [] }, 'paint:stroke:a.pos': { v: 0, keys: [] }, 'paint:stroke:b.color': { v: b, keys: [] }, 'paint:stroke:b.pos': { v: 1, keys: [] },
      'paint:stroke.angle': { v: 0, keys: [] }, 'paint:stroke.center': { v: [0.5, 0.5, 0], keys: [] }, 'paint:stroke.scale': { v: 1, keys: [] } }
    return { ...c, strokePaint: { on: true, mode: 'along', stops: [{ id: 'a' }, { id: 'b' }] }, props }
  }
  return import(performance.getEntriesByType('resource').map((e) => e.name).find((n) => n.includes('/src/lib/lineShapes.ts')) ?? '/src/lib/lineShapes.ts').then((m) => {
    const sp = pr.newLineClip(P, 0, { duration: 4, path: m.lineForm('spiral', 800, 800), enter: { ...pr.newLineClip(P, 0).enter, frames: 45 } }, { position: [540, 940, 0], strokeWidth: 26, widthTaper: 1 })
    add(along(sp, [0.3, 0.55, 1, 1], [1, 0.31, 0.62, 1]))
    const lp = pr.newLineClip(P, 0.2, { duration: 4, path: m.lineForm('loop', 900, 560) }, { position: [540, 360, 0], strokeWidth: 22, widthStart: 0.15, widthEnd: 1 })
    add(along(lp, [1, 0.8, 0.3, 1], [1, 0.35, 0.3, 1]))
    add(pr.newLineClip(P, 0.1, { duration: 4, path: m.lineForm('straight', 1080, 400) }, { position: [540, 1370, 0], strokeWidth: 12, widthTaper: 1, waveAmp: 22, waveLength: 108, waveSpeed: 1 }))
    add(pr.newLineClip(P, 0.4, { duration: 4, path: m.lineForm('curl', 800, 480) }, { position: [540, 1660, 0], strokeWidth: 24, widthTaper: 0.6 }))
    S.getState().setSelection([])
  })
})
await wait(300)
for (const n of [8, 20, 34, 60]) await hookPng(page, n, path.join(OUT, `v2-15-showcase-${n}.png`))
ok(await hash(60) !== await hash(8), 'кадры прорисовки разные: линии рисуются')

ok(errors.length === 0, `нет ошибок в консоли ${errors.join(' | ')}`)
await app.close()
finish()
