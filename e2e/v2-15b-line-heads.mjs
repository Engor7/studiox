// Этап 15b: наконечники линии — у начала и у конца свои. Остриё точно в конце пути, размеры по формулам вида,
// кольцо и зазор «точки в кольце» по пикселям, стык без двойной прозрачности, цвет градиента на наконечнике,
// наконечник едет за прорисовкой и вырастает, превью равно экспорту, выбор мышью, обмен, отмена, перезагрузка и папка.
import path from 'node:path'
import { exportFrame, exportTo, finish, hookPng, ok, open, OUT, psnrOf, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1000 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 120) => page.waitForTimeout(ms)

const reset = (size = [1000, 400], t = 0) => ev(({ size, t }) => {
  const S = window.__editor
  S.setState({ clips: [], subjects: [], rowView: {}, sectionOpen: {}, selection: [], keySelection: new Set(), graphOpen: false, range: null, paintEdit: null, animPreview: null, fxPreview: null, lineTool: null, lineEdit: null })
  S.getState().setProject({ width: size[0], height: size[1], fps: 30, quality: 1, background: '#000000', motionBlur: false })
  window.__playback.seek(t)
  window.__history.checkpoint()
}, { size, t })

const STRAIGHT = { points: [{ p: [-400, 0], i: [0, 0], o: [130, 0] }, { p: [400, 0], i: [-130, 0], o: [0, 0] }], closed: false }
/** Белая линия от x = 100 до 900 по y = 200, толщина 20, без появления. */
const line = (partial = {}, values = {}) => ev(({ partial, values, path }) => {
  const S = window.__editor, P = S.getState().project
  const c = window.__project.newLineClip(P, 0, { duration: 4, enter: null, path, ...partial }, { position: [500, 200, 0], strokeWidth: 20, ...values })
  S.getState().addClip(c)
  S.getState().setSelection([])
  return c.id
}, { partial, values, path: STRAIGHT })
const patch = (id, fields) => ev(({ id, fields }) => window.__editor.getState().updateClip(id, fields), { id, fields })
const setProps = (id, values) => ev(({ id, values }) => {
  const S = window.__editor, c = S.getState().clips.find((c) => c.id === id)
  const props = { ...c.props }
  for (const [k, v] of Object.entries(values)) props[k] = { v, keys: [] }
  S.getState().updateClip(id, { props })
}, { id, values })
const clipOf = (id) => ev((id) => JSON.parse(JSON.stringify(window.__editor.getState().clips.find((c) => c.id === id))), id)
const hash = (n) => ev(async (n) => { const { data } = await window.__frame.framePixels(n); let h = 0; for (let i = 0; i < data.length; i++) h = (h * 31 + data[i]) | 0; return h }, n)
const red = (n) => ev(async (n) => {
  const { data, W, H } = await window.__frame.framePixels(n)
  const out = new Array(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[y * W + x] = data[((H - 1 - y) * W + x) * 4]
  return { r: out, W, H }
}, n)
const pixels = (n, pts) => ev(async ({ n, pts }) => {
  const { data, W, H } = await window.__frame.framePixels(n)
  return pts.map(([x, y]) => { const i = ((H - 1 - y) * W + x) * 4; return [data[i], data[i + 1], data[i + 2], data[i + 3]] })
}, { n, pts })
const colSum = (f, x) => { let s = 0; for (let y = 0; y < f.H; y++) s += f.r[y * f.W + x] / 255; return s }
const at = (f, x, y) => f.r[y * f.W + x]
/** Последний и первый столбец, где в строке y есть хоть что-то (порог 3 уровня — край сглаживания). */
const lastX = (f, y, th = 3) => { let x = -1; for (let i = 0; i < f.W; i++) if (f.r[y * f.W + i] > th) x = i; return x }
const firstX = (f, y, th = 3) => { for (let i = 0; i < f.W; i++) if (f.r[y * f.W + i] > th) return i; return -1 }

section('Без наконечников кадр прежний')
await reset()
const id = await line()
const plain = await hash(0)
await setProps(id, { headStartSize: 4, headEndSize: 0.3 })
await wait(60)
ok(await hash(0) === plain, 'размеры без наконечников кадр не меняют')
await setProps(id, { headStartSize: 1, headEndSize: 1 })

section('Стрелка: остриё в конце пути, ширина по формуле, линия под ней не торчит')
await patch(id, { heads: { start: 'none', end: 'arrow' } })
await wait(60)
let f = await red(0)
// U = 20, B = 20: H = 56, W = 32, скругление k = 2. Скруглённый треугольник — сдвиг внутреннего на k, ширина по формуле
const H = 56, W = 32, k = 2, slope = (W - k) / (H - 2 * k), half = (t) => slope * (t - k) + k * Math.hypot(1, slope)
ok(Math.abs(lastX(f, 200) - 899) <= 1, `остриё в конце пути (x = 900): последний столбец ${lastX(f, 200)}`)
const widths = [14, 28, 44].map((t) => [colSum(f, 900 - t), 2 * half(t - 0.5)])
// Столбец x покрывает [x, x+1): от острия (900) до его середины t − 0,5. Допуск 1 — сглаженный край с двух сторон
ok(widths.every(([a, b]) => Math.abs(a - b) <= 1), `ширина стрелки по формуле: ${widths.map(([a, b]) => `${a.toFixed(1)}/${b.toFixed(1)}`).join(' ')}`)
// Край ищется по порогу 3 уровня: растр линии ложится в кадр со сдвигом в долю пикселя, отсюда ±1 столбец
ok(colSum(f, 600) > 19.5 && colSum(f, 600) < 20.5 && Math.abs(firstX(f, 200) - 90) <= 1, `линия до стрелки прежняя: толщина ${colSum(f, 600).toFixed(2)}, начало ${firstX(f, 200)}`)
await setProps(id, { stroke: [1, 1, 1, 0.5] })
await wait(60)
const [joint, tip, shaft] = await pixels(0, [[880, 200], [893, 200], [600, 200]])
ok(Math.abs(joint[0] - tip[0]) <= 1 && Math.abs(joint[0] - shaft[0]) <= 1, `стык полупрозрачной линии и стрелки без двойной альфы: ${shaft[0]} / ${joint[0]} / ${tip[0]}`)
await setProps(id, { stroke: [1, 1, 1, 1] })
await patch(id, { heads: { start: 'arrow', end: 'none' } })
await wait(60)
f = await red(0)
ok(Math.abs(firstX(f, 200) - 100) <= 1 && Math.abs(lastX(f, 200) - 909) <= 1, `стрелка в начале смотрит назад: ${firstX(f, 200)}, у конца — круглый конец ${lastX(f, 200)}`)

section('Остальные виды по пикселям')
await patch(id, { heads: { start: 'none', end: 'open' } })
await wait(60)
f = await red(0)
// Открытая: H = 44, W = 40, плечи толщиной линии. Вершина круглая: край на 10 дальше конца
ok(Math.abs(lastX(f, 200) - 909) <= 1 && at(f, 860, 216) < 3 && at(f, 860, 236) > 250, `открытая: вершина ${lastX(f, 200)}, между линией и плечом пусто ${at(f, 860, 216)}, плечо ${at(f, 860, 236)}`)
await patch(id, { heads: { start: 'none', end: 'dot' } })
await wait(60)
f = await red(0)
ok(Math.abs(colSum(f, 900) - 60) <= 1 && Math.abs(lastX(f, 200) - 929) <= 1, `точка: диаметр ${colSum(f, 900).toFixed(1)} = 60, центр в конце пути`)
await patch(id, { heads: { start: 'none', end: 'ring' } })
await wait(60)
f = await red(0)
// Кольцо: радиус 32 по средней линии, толщина 16, центр впереди конца на 32 — конец пути на кольце
ok(at(f, 932, 200) < 3 && at(f, 932, 168) > 250 && at(f, 932, 232) > 250 && Math.abs(lastX(f, 200) - 971) <= 1 && at(f, 897, 200) > 250, `кольцо: пусто внутри, кольцо сверху и снизу, край ${lastX(f, 200)}, линия касается`)
await patch(id, { heads: { start: 'none', end: 'target' } })
await wait(60)
f = await red(0)
// Точка в кольце: R = 40, кольцо толщиной 12, точка радиуса 23, зазор 11
const tgt = [950, 968, 980].map((x) => at(f, x, 200))
ok(tgt[0] > 250 && tgt[1] < 3 && tgt[2] > 250 && Math.abs(lastX(f, 200) - 985) <= 1, `точка в кольце: точка ${tgt[0]}, зазор ${tgt[1]}, кольцо ${tgt[2]}, край ${lastX(f, 200)}`)
await patch(id, { heads: { start: 'none', end: 'bar' } })
await wait(60)
f = await red(0)
ok(Math.abs(colSum(f, 900) - 100) <= 1, `черта: длина 80 и круглые концы радиусом 10 — ${colSum(f, 900).toFixed(1)}`)
// Острая: остриё в конце, H = 68, W = 35 — в 39,5 от острия ширина 2·35·39,5/68. Ромб и квадрат стоят серединой на конце:
// ромб 50 × 33 со скруглением 1,6 — в 7,5 от середины 2·(31,4·(1 − 7,5/48,4) + 1,6·√(1 + (31,4/48,4)²)); квадрат — 60
const diamond = 2 * (31.4 * (1 - 7.5 / 48.4) + 1.6 * Math.hypot(1, 31.4 / 48.4))
for (const [kind, t, want] of [['sharp', 40, 2 * 35 * 39.5 / 68], ['diamond', 8, diamond], ['square', 8, 60]]) {
  await patch(id, { heads: { start: kind, end: kind } })
  await wait(60)
  f = await red(0)
  const got = [colSum(f, 100 + t - 1), colSum(f, 900 - t)]
  ok(colSum(f, 600) > 19.5 && colSum(f, 600) < 20.5 && got.every((v) => Math.abs(v - want) <= 1), `«${kind}» на обоих концах: ширина ${got.map((v) => v.toFixed(1))} ≈ ${want.toFixed(1)}, середина прежняя`)
}
await patch(id, { heads: { start: 'none', end: 'dot' } })
await setProps(id, { headEndSize: 2 })
await wait(60)
f = await red(0)
ok(Math.abs(colSum(f, 900) - 120) <= 1, `размер 200% — точка вдвое больше: ${colSum(f, 900).toFixed(1)}`)
await setProps(id, { headEndSize: 1 })
await shot('v2-15b-pixels')

section('Цвет: наконечник — цвет линии на своём конце')
await patch(id, { heads: { start: 'dot', end: 'arrow' }, strokePaint: { on: true, mode: 'along', stops: [{ id: 'a' }, { id: 'b' }] } })
await setProps(id, { 'paint:stroke:a.color': [0.3, 0.55, 1, 1], 'paint:stroke:a.pos': 0, 'paint:stroke:b.color': [1, 0.31, 0.62, 1], 'paint:stroke:b.pos': 1, 'paint:stroke.angle': 0, 'paint:stroke.center': [0.5, 0.5, 0], 'paint:stroke.scale': 1 })
await wait(80)
const [dotC, tipC] = await pixels(0, [[88, 200], [890, 200]])
// Цвет вдоль линии — по уровням: начало 0,3·255 0,55·255 255, конец 255 0,31·255 0,62·255; ±2 — округление и дизеринг
const near = (p, c) => p.slice(0, 3).every((v, i) => Math.abs(v - 255 * c[i]) <= 2)
ok(near(tipC, [1, 0.31, 0.62]) && near(dotC, [0.3, 0.55, 1]), `стрелка — цвет конца, точка — цвет начала: ${tipC.slice(0, 3)} / ${dotC.slice(0, 3)}`)
await patch(id, { strokePaint: { on: true, mode: 'solid', stops: [] } })

section('Наконечник едет за прорисовкой и вырастает с нуля')
await reset()
const dr = await line()
await ev((id) => import('/src/lib/animationActions.ts').then(({ applyAnimation }) => applyAnimation(id, 'enter', 'draw', 30)), dr)
await wait(80)
const ends = {}
for (const n of [3, 15, 24]) ends[n] = lastX(await red(n), 200)
await patch(dr, { heads: { start: 'none', end: 'arrow' } })
await wait(60)
const rides = []
for (const n of [15, 24]) rides.push([n, ends[n] - 10, lastX(await red(n), 200)])
// Без наконечника край — конец пути плюс радиус 10; с наконечником — сам конец пути, где остриё
ok(rides.every(([, want, got]) => Math.abs(got - want) <= 1), `остриё на конце прорисовки: ${rides.map(([n, w, g]) => `кадр ${n}: ${g}/${w}`).join(' · ')}`)
const small = await red(3), big = await red(24)
const maxCol = (f, x0, x1) => Math.max(...Array.from({ length: x1 - x0 }, (_, i) => colSum(f, x0 + i)))
const s3 = maxCol(small, 90, ends[3] + 2), s24 = maxCol(big, 100, 900)
// Самая широкая часть скруглённой стрелки — у центров скруглений основания: 2·W = 64
ok(s3 < s24 - 10 && s3 > 0 && Math.abs(s24 - 2 * W) <= 1, `в начале прорисовки стрелка меньше (${s3.toFixed(1)}), дальше — в полный рост (${s24.toFixed(1)})`)
ok(await hash(0) === await hash(0) && (await red(0)).r.every((v) => v === 0), 'кадр 0 прорисовки пуст и одинаков дважды')
const file = await exportTo(page, 'v2-15b-heads')
for (const n of [6, 15, 24]) {
  const a = path.join(OUT, `v2-15b-export-${n}.png`), b = path.join(OUT, `v2-15b-frame-${n}.png`)
  exportFrame(file, n, a)
  await hookPng(page, n, b)
  ok(psnrOf(a, b) > 40, `кадр ${n}: экспорт против рендера ${psnrOf(a, b).toFixed(1)} дБ`)
}

section('Замкнутая линия: наконечники только у незамкнутой части')
await reset()
const ring = await ev(() => {
  const S = window.__editor, P = S.getState().project
  const path = { points: [{ p: [-150, 0], i: [0, 82.8], o: [0, -82.8] }, { p: [0, -150], i: [-82.8, 0], o: [82.8, 0] }, { p: [150, 0], i: [0, -82.8], o: [0, 82.8] }, { p: [0, 150], i: [82.8, 0], o: [-82.8, 0] }], closed: true }
  const c = window.__project.newLineClip(P, 0, { duration: 4, enter: null, path }, { position: [500, 200, 0], strokeWidth: 14 })
  S.getState().addClip(c)
  S.getState().setSelection([])
  return c.id
})
const fullLoop = await hash(0)
await patch(ring, { heads: { start: 'dot', end: 'arrow' } })
await wait(60)
ok(await hash(0) === fullLoop, 'полный круг — концов нет, кадр тот же')
await setProps(ring, { strokeEnd: 0.8 })
await wait(60)
const cut = await hash(0)
await patch(ring, { heads: { start: 'none', end: 'none' } })
await wait(60)
ok(cut !== await hash(0), 'круг на 80% — наконечники на концах появились')

section('Выбор мышью, просмотр, обмен, отмена, все выделенные')
await reset([1080, 1920], 0.5)
const a = await ev(() => { const S = window.__editor, P = S.getState().project; const c = window.__project.newLineClip(P, 0, { duration: 4 }); S.getState().addClip(c); return c.id })
await wait(200)
ok(await page.locator('[data-line-head="start"][data-head="none"]').count() === 1 && await page.locator('[data-line-head="end"][data-head="none"]').count() === 1 && await page.locator('[data-prop="headEndSize"]').count() === 0, 'новая линия без наконечников, строк размера нет')
await page.locator('[data-line-head="end"]').click()
await wait(100)
ok(await page.locator('[data-line-head-menu="end"] [data-line-head-option]').count() === 19, 'в выборе девятнадцать вариантов')
await ev(() => (window.__clipsRef = window.__editor.getState().clips, true))
await page.locator('[data-line-head-option="target"]').hover()
await wait(400)
const pv = await ev(() => { const s = window.__editor.getState(); return { heads: s.fxPreview?.patch?.heads, anim: !!s.animPreview, same: s.clips === window.__clipsRef, name: document.querySelector('[data-line-head-name]')?.textContent } })
ok(pv.heads?.end === 'target' && pv.heads?.start === 'none' && pv.anim && pv.same && pv.name === 'Точка в кольце', `наведение показывает вариант прорисовкой на холсте, проект не тронут: ${JSON.stringify(pv)}`)
await shot('v2-15b-menu')
await ev(() => window.__history.checkpoint())
await page.locator('[data-line-head-option="arrow"]').click()
await wait(120)
let c1 = await clipOf(a)
ok(c1.heads.end === 'arrow' && c1.heads.start === 'none' && await page.locator('[data-line-head-menu]').count() === 0 && await ev(() => !window.__editor.getState().fxPreview && !window.__editor.getState().animPreview), 'клик ставит стрелку в конце, меню и просмотр закрыты')
ok(await page.locator('[data-prop="headEndSize"]').count() === 1 && await page.locator('[data-prop="headStartSize"]').count() === 0, 'появилась строка размера только у конца')
await page.locator('[data-line-head="start"]').click()
await page.locator('[data-line-head-option="ring"]').click()
await wait(100)
await setProps(a, { headEndSize: 1.6 })
await wait(80)
await ev(() => window.__history.checkpoint())
await page.locator('[data-line-heads-swap]').click()
await wait(100)
c1 = await clipOf(a)
ok(c1.heads.start === 'arrow' && c1.heads.end === 'ring' && c1.props.headStartSize.v === 1.6 && c1.props.headEndSize.v === 1, `обмен: наконечники и размеры местами — ${JSON.stringify(c1.heads)} ${c1.props.headStartSize.v}/${c1.props.headEndSize.v}`)
await ev(() => window.__history.undo())
c1 = await clipOf(a)
ok(c1.heads.start === 'ring' && c1.heads.end === 'arrow' && c1.props.headEndSize.v === 1.6, 'одна отмена возвращает обмен')
await page.locator('[data-line-head="end"]').click()
await page.keyboard.press('Escape')
await wait(80)
ok(await page.locator('[data-line-head-menu]').count() === 0 && (await clipOf(a)).heads.end === 'arrow', 'Esc закрывает выбор, ничего не меняя')
const b2 = await ev(() => { const S = window.__editor, P = S.getState().project; const c = window.__project.newLineClip(P, 0, { duration: 4 }); S.getState().addClip(c); return c.id })
await ev(({ a, b }) => { window.__history.checkpoint(); window.__editor.getState().setSelection([b, a]) }, { a, b: b2 })
await wait(150)
await page.locator('[data-line-head="end"]').click()
await page.locator('[data-line-head-option="sharp"]').click()
await wait(100)
const both = [(await clipOf(a)).heads.end, (await clipOf(b2)).heads.end]
await ev(() => window.__history.undo())
const back = [(await clipOf(a)).heads.end, (await clipOf(b2)).heads.end]
ok(both.join() === 'sharp,sharp' && back.join() === 'arrow,none', `все выделенные линии, одна отмена: ${both} → ${back}`)
await ev((a) => window.__editor.getState().setSelection([a]), a)
await wait(100)
await shot('v2-15b-ui')

section('Перезагрузка, папка, старый проект, склейка частей')
await ev((b) => window.__editor.setState((s) => ({ clips: s.clips.filter((c) => c.id !== b), selection: [] })), b2)
await wait(100)
const h60 = await hash(45)
const saved = await ev(async () => {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('v2-15b-heads', { create: true })
  await window.__folder.saveTo(dir)
  await window.__folder.openFrom(dir)
  const c = window.__editor.getState().clips.find((c) => c.kind === 'line')
  return JSON.stringify([c.heads, c.props.headStartSize.v, c.props.headEndSize.v])
})
await wait(150)
ok(saved === JSON.stringify([{ start: 'ring', end: 'arrow' }, 1, 1.6]) && await hash(45) === h60, `папка (настоящий OPFS): ${saved}, кадр до байта`)
await ev(() => window.__persist.flush())
await page.reload()
await page.waitForFunction(() => !!window.__frame && !window.__editor.getState().opening && window.__editor.getState().clips.some((c) => c.kind === 'line'))
await wait(300)
ok(await hash(45) === h60 && await ev(() => window.__editor.getState().clips.find((c) => c.kind === 'line').heads.start === 'ring'), 'перезагрузка: наконечники на месте, кадр до байта')
const old = await ev(async () => {
  const { reviveClip } = await import(performance.getEntriesByType('resource').map((e) => e.name).find((n) => n.includes('/src/lib/persist/doc.ts')) ?? '/src/lib/persist/doc.ts')
  const s = window.__editor.getState(), c = structuredClone(s.clips.find((c) => c.kind === 'line'))
  delete c.heads; delete c.props.headStartSize; delete c.props.headEndSize
  const r = reviveClip(c, s.project)
  const bad = reviveClip({ ...structuredClone(s.clips.find((c) => c.kind === 'line')), heads: { start: 'rocket', end: 7 } }, s.project)
  const retired = reviveClip({ ...structuredClone(c), heads: { start: 'sketch', end: 'double' } }, s.project)
  return { heads: r.heads, size: r.props.headEndSize.v, bad: bad.heads, retired: retired.heads }
})
ok(old.retired.start === 'flick' && old.retired.end === 'flick', 'убранные стрелки в старом проекте заменяются Росчерком')
ok(old.heads.start === 'none' && old.heads.end === 'none' && old.size === 1 && old.bad.start === 'none' && old.bad.end === 'none', `старый проект и неизвестные значения — без наконечников: ${JSON.stringify(old)}`)
const lid = await ev(() => window.__editor.getState().clips.find((c) => c.kind === 'line').id)
const right = await ev((id) => window.__cuts.splitClip(id, 2), lid)
const joined = await ev(({ a, b }) => window.__cuts.joinPair(a, b), { a: lid, b: right })
ok(!!right && joined && await hash(45) === h60, 'разрез и склейка с наконечниками — кадр тот же')

section('Стрелки от руки')
await reset([1000, 720], 1.5)
const ink = ['flick', 'brush', 'loop', 'pen']
for (const [i, end] of ink.entries()) {
  const y = 90 + 180 * i
  const key = await ev(({ y, path }) => {
    const s = window.__editor.getState()
    const c = window.__project.newLineClip(s.project, 0, { path, cap: 'flat' }, { position: [500, y, 0], widthStart: y === 630 ? 1 : 0.12, strokeWidth: y === 630 ? 4 : 20 })
    s.addClip(c)
    return c.id
  }, { y, path: STRAIGHT })
  await page.locator('[data-line-head="end"]').click()
  await page.locator('[data-line-head-option="' + end + '"]').click()
  ok((await clipOf(key)).heads.end === end, 'выбор мышью — ' + end)
  if (end === 'pen') {
    // Масштаб образца 200/103. Концы крыльев, сгиб, остриё, стык и просвет внутри пера.
    const pts = [[701, 562], [701, 695], [841, 625], [900, 608], [830, 630], [830, 605]]
    const values = (await pixels(45, pts)).map(p => p[0])
    ok(values.slice(0, 5).every(v => v >= 240) && values[5] === 0, 'Перо — опорные точки SVG с учётом сглаживания ' + values)
    continue
  }
  // Центры опорных точек пера при толщине 20 и центр стыка с плоским концом.
  const [dx, dy] = [[-3,-1.85], [-2,-1.48], [-3.95,2.38]][i]
  const samples = await pixels(45, [[900 + Math.round(20 * dx), y + Math.round(20 * dy)], [901, y]])
  ok(samples.every(p => p[0] === 255), end + ' — штрих и стык полностью покрыты ' + JSON.stringify(samples))
  if (!i) {
    await ev(id => window.__commands.runCommand('line_heads', { id, start: 'brush' }), key)
    const { heads } = await clipOf(key)
    ok(heads.start === 'brush' && heads.end === end, 'команда меняет только начало')
  }
}
await ev(() => window.__editor.getState().setSelection([]))
for (const n of [5, 15, 45]) await hookPng(page, n, path.join(OUT, 'v2-15b-ink-' + n + '.png'))
ok(await hash(5) !== await hash(45), 'рукописные стрелки едут с прорисовкой')

const inkFile = await exportTo(page, 'v2-15b-ink')
const inkPng = path.join(OUT, 'v2-15b-ink-export.png')
exportFrame(inkFile, 15, inkPng)
const quality = psnrOf(inkPng, path.join(OUT, 'v2-15b-ink-15.png'))
ok(quality > 40, 'стрелки от руки в экспорте и на холсте — ' + quality.toFixed(1) + ' дБ')

section('В конце прорисовки перо проходит по контуру')
const penId = await ev(() => window.__editor.getState().clips.find(c => c.heads.end === 'pen').id)
await ev(id => window.__editor.getState().setSelection([id]), penId)
const complete = await hash(45)
await page.locator('select[data-line-heads-reveal]').selectOption('end')
await wait()
ok((await clipOf(penId)).headsReveal === 'end', 'выбрана прорисовка наконечника в конце')
const penPoints = [[820, 630], [841, 625], [701, 562], [900, 608], [701, 695]]
for (const n of [15, 19, 21, 24, 27, 30]) {
  const values = (await pixels(n, penPoints)).map(p => p[0])
  const expected = [19, 19, 21, 24, 30].map(frame => frame <= n ? 255 : 0)
  ok(values.every((v, i) => Math.abs(v - expected[i]) <= 15), 'кадр ' + n + ' — ход пера, сглаживание края как у готовой стрелки ' + values)
  await hookPng(page, n, path.join(OUT, 'v2-15b-pen-' + n + '.png'))
}
ok(await hash(30) === complete, 'после прорисовки тот же кадр до байта')

const drawnFile = await exportTo(page, 'v2-15b-drawn')
const drawnPng = path.join(OUT, 'v2-15b-drawn-export.png')
exportFrame(drawnFile, 21, drawnPng)
const drawnQuality = psnrOf(drawnPng, path.join(OUT, 'v2-15b-pen-21.png'))
ok(drawnQuality > 40, 'промежуточный штрих пера в экспорте и на холсте — ' + drawnQuality.toFixed(1) + ' дБ')

section('Стрелки пером по образцам')
await reset([1000, 1200], 1.5)
// Ордината, длина образца и две точки крыльев относительно конца пути.
for (const [end, y, length, upper, lower] of [
  ['pen', 100, 412, [-102.25, -35.06], [-102.08, 33.65]],
  ['needle', 260, 380, [-55.805, -14.022], [-64.218, 16.266]],
  ['wing', 420, 623, [-108.102, -34.775], [-87.91, 44.872]],
  ['dart', 600, 404, [-142.684, -18.372], [-158.891, 21.777]],
  ['bow', 770, 368, [-42.683, -16.266], [-47.731, 20.192]],
  ['sweep', 1010, 366, [-181.467, -57.446], [-134.894, 68.429]],
]) {
  const key = await ev(({ y, path }) => {
    const s = window.__editor.getState()
    const c = window.__project.newLineClip(s.project, 0, { path }, { position: [500, y, 0], strokeWidth: 5 })
    s.addClip(c)
    return c.id
  }, { y, path: STRAIGHT })
  await page.locator('[data-line-head="end"]').click()
  await page.locator('[data-line-head-option="' + end + '"]').click()
  await ev(id => window.__commands.runCommand('line_heads', { id, reveal: 'end' }), key)
  const c = await clipOf(key)
  ok(c.heads.end === end && c.headsReveal === 'end', end + ' — выбор в меню и прорисовка командой')
  const pts = [upper, lower].map(([x, dy]) => [Math.floor(900 + x * 800 / length), Math.floor(y + dy * 800 / length)])
  const full = await pixels(30, pts), partial = await pixels(24, pts)
  ok(full.every(p => p[0] === 255) && partial[0][0] === 255 && partial[1][0] === 0, end + ' — сначала верхнее крыло, затем нижнее в точках образца ' + JSON.stringify([partial, full]))
}
await ev(() => window.__editor.getState().setSelection([]))
for (const n of [19, 24, 30]) await hookPng(page, n, path.join(OUT, 'v2-15b-pens-' + n + '.png'))
await exportTo(page, 'v2-15b-pens')

section('Красивые примеры')
await reset([1080, 1350], 0)
await ev(() => {
  const S = window.__editor, P = S.getState().project, pr = window.__project
  const url = performance.getEntriesByType('resource').map((e) => e.name).find((n) => n.includes('/src/lib/lineShapes.ts')) ?? '/src/lib/lineShapes.ts'
  return import(url).then((m) => {
    const along = (c, a, b) => ({ ...c, strokePaint: { on: true, mode: 'along', stops: [{ id: 'a' }, { id: 'b' }] }, props: { ...c.props,
      'paint:stroke:a.color': { v: a, keys: [] }, 'paint:stroke:a.pos': { v: 0, keys: [] }, 'paint:stroke:b.color': { v: b, keys: [] }, 'paint:stroke:b.pos': { v: 1, keys: [] },
      'paint:stroke.angle': { v: 0, keys: [] }, 'paint:stroke.center': { v: [0.5, 0.5, 0], keys: [] }, 'paint:stroke.scale': { v: 1, keys: [] } } })
    const add = (c) => S.getState().addClip(c)
    add(along(pr.newLineClip(P, 0, { duration: 4, path: m.lineForm('s', 1080, 500), heads: { start: 'target', end: 'arrow' } }, { position: [540, 230, 0], strokeWidth: 12 }), [0.3, 0.55, 1, 1], [1, 0.31, 0.62, 1]))
    add(pr.newLineClip(P, 0.15, { duration: 4, path: m.lineForm('arc', 1080, 600), heads: { start: 'dot', end: 'open' } }, { position: [540, 560, 0], strokeWidth: 10 }))
    add(along(pr.newLineClip(P, 0.3, { duration: 4, path: m.lineForm('curl', 900, 520), heads: { start: 'ring', end: 'sharp' } }, { position: [540, 900, 0], strokeWidth: 12, widthStart: 0.5 }), [1, 0.8, 0.3, 1], [1, 0.35, 0.3, 1]))
    add(pr.newLineClip(P, 0.45, { duration: 4, path: m.lineForm('wave', 1080, 300), heads: { start: 'bar', end: 'diamond' } }, { position: [540, 1200, 0], strokeWidth: 8 }))
    S.getState().setSelection([])
  })
})
await wait(300)
for (const n of [12, 24, 40, 70]) await hookPng(page, n, path.join(OUT, `v2-15b-showcase-${n}.png`))
ok(await hash(70) !== await hash(12), 'наконечники рисуются вместе с линиями')

ok(errors.length === 0, `нет ошибок в консоли ${errors.join(' | ')}`)
await app.close()
finish()
