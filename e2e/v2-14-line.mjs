// Этап 14: слой «Линия». Геометрия (длина, шаг, волна, обрезка), толщина в начале и конце по пикселям, «Конец 50%»,
// цвет вдоль линии, самопересечение без швов и двойной альфы, тугая спираль без дыр, прорисовка и экспорт,
// пресеты в карточках, рамка и попадание мышью, эффект, маска, подложка, 3D, отмена, перезагрузка, разрез, копия, папка.
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { exportFrame, exportTo, finish, hookPng, ok, open, OUT, psnrOf, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1000 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 120) => page.waitForTimeout(ms)

const STRAIGHT = { points: [{ p: [-400, 0], i: [0, 0], o: [130, 0] }, { p: [400, 0], i: [-130, 0], o: [0, 0] }], closed: false }

const reset = (size = [1000, 400], background = '#000000') => ev(({ size, background }) => {
  const S = window.__editor
  S.setState({ clips: [], subjects: [], rowView: {}, sectionOpen: {}, selection: [], keySelection: new Set(), graphOpen: false, range: null, paintEdit: null, animPreview: null })
  S.getState().setProject({ width: size[0], height: size[1], fps: 30, quality: 1, background, motionBlur: false })
  window.__playback.seek(0)
}, { size, background })

/** Линия без появления: partial — поля слоя, values — свойства. */
const line = (partial = {}, values = {}) => ev(({ partial, values }) => {
  const S = window.__editor, P = S.getState().project
  const c = window.__project.newLineClip(P, 0, { duration: 4, enter: null, ...partial }, { position: [P.width / 2, P.height / 2, 0], ...values })
  S.getState().addClip(c)
  S.getState().setSelection([])
  return c.id
}, { partial, values })

const setProps = (id, values) => ev(({ id, values }) => {
  const S = window.__editor, c = S.getState().clips.find(c => c.id === id)
  const props = { ...c.props }
  for (const [k, v] of Object.entries(values)) props[k] = { v, keys: [] }
  S.getState().updateClip(id, { props })
}, { id, values })

const gradient = (id, mode, a, b) => ev(({ id, mode, a, b }) => {
  const S = window.__editor, c = S.getState().clips.find(c => c.id === id)
  S.getState().updateClip(id, { strokePaint: { on: true, mode, stops: [{ id: 'a' }, { id: 'b' }] }, props: { ...c.props,
    'paint:stroke:a.color': { v: a, keys: [] }, 'paint:stroke:a.pos': { v: 0, keys: [] }, 'paint:stroke:b.color': { v: b, keys: [] }, 'paint:stroke:b.pos': { v: 1, keys: [] },
    'paint:stroke.angle': { v: 0, keys: [] }, 'paint:stroke.center': { v: [0.5, 0.5, 0], keys: [] }, 'paint:stroke.scale': { v: 1, keys: [] } } })
}, { id, mode, a, b })

/** Кадр n: пиксели в точках [x, y] (y сверху). */
const pixels = (n, pts) => ev(async ({ n, pts }) => {
  const { data, W, H } = await window.__frame.framePixels(n)
  return pts.map(([x, y]) => { const i = ((H - 1 - y) * W + x) * 4; return [data[i], data[i + 1], data[i + 2], data[i + 3]] })
}, { n, pts })

/** Кадр n целиком, канал R: для замеров покрытия на чёрном фоне белой линией. */
const red = (n) => ev(async (n) => {
  const { data, W, H } = await window.__frame.framePixels(n)
  const out = new Array(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[y * W + x] = data[((H - 1 - y) * W + x) * 4]
  return { r: out, W, H }
}, n)
const hash = (n) => ev(async (n) => { const { data } = await window.__frame.framePixels(n); let h = 0; for (let i = 0; i < data.length; i++) h = (h * 31 + data[i]) | 0; return h }, n)
const colSum = (f, x, y0 = 0, y1 = f.H) => { let s = 0; for (let y = y0; y < y1; y++) s += f.r[y * f.W + x] / 255; return s }
const lastX = (f, y, th = 127) => { let x = -1; for (let i = 0; i < f.W; i++) if (f.r[y * f.W + i] > th) x = i; return x }
const firstX = (f, y, th = 127) => { for (let i = 0; i < f.W; i++) if (f.r[y * f.W + i] > th) return i; return -1 }
const geo = (fn, arg) => ev(async ({ fn, arg }) => { const m = await import('/src/lib/linePath.ts'); return new Function('m', 'arg', `return (${fn})(m, arg)`)(m, arg) }, { fn: fn.toString(), arg })

section('Кнопка «Линия»: слой с прорисовкой, сразу выделен')
await reset([1080, 1920])
await ev(() => { const S = window.__editor; S.getState().addClip(window.__project.newTextClip(S.getState().project, 0, { duration: 5 })); window.__playback.seek(0.5) })
await wait(200)
const before = await ev(() => ({ n: window.__editor.getState().clips.length, t: window.__editor.getState().time }))
await page.locator('button[title^="Линия"]').click()
await wait(250)
const made = await ev(() => { const s = window.__editor.getState(), c = s.clips.at(-1) ?? s.clips[0], l = s.clips.find(c => c.kind === 'line'); return { n: s.clips.length, t: s.time, sel: s.selection, id: l?.id, kind: l?.kind, enter: l?.enter, start: l?.start, pts: l?.path.points.map(q => q.p), w: l?.props.strokeWidth.v } })
ok(made.n === before.n + 1 && made.kind === 'line', `слой «Линия» добавлен: ${made.n}`)
ok(made.sel.length === 1 && made.sel[0] === made.id && Math.abs(made.t - before.t) < 1e-9 && Math.abs(made.start - 0.5) < 1e-9, `выделен, плейхед на месте, начало с плейхеда: ${made.start}`)
ok(made.enter?.preset === 'draw' && made.enter.frames === 30, `появление — прорисовка за секунду: ${made.enter?.preset} ${made.enter?.frames}`)
ok(made.pts.every(([x, y]) => Math.abs(x) < 540 && Math.abs(y) < 960) && made.w > 0, `кривая в кадре 9:16: ${JSON.stringify(made.pts)}`)
ok(await page.locator('[data-line-fields] [data-prop="strokeWidth"]').count() === 1 && await page.locator('[data-line-fields] [data-paint-row="stroke"]').count() === 1 && await page.locator('[data-line-cap]').count() === 1, 'раздел «Линия»: толщина, цвет, концы')
await shot('v2-14-ui')
await ev(() => window.__history.undo())
ok(await ev(() => !window.__editor.getState().clips.some(c => c.kind === 'line')), 'отмена убирает линию одним шагом')

section('Геометрия: длина, шаг, волна, обрезка')
const g1 = await geo((m, p) => { const s = m.lineShape(p, { width: 40, widthStart: 1, widthEnd: 1, amp: 0, waveLength: 100, phase: 0, ease: 0.25 }, 2); let gap = 0; for (let i = 1; i < s.n; i++) gap = Math.max(gap, Math.hypot(s.pts[i * 4] - s.pts[i * 4 - 4], s.pts[i * 4 + 1] - s.pts[i * 4 - 3])); return { L: s.length, n: s.n, gap, bbox: s.bbox } }, STRAIGHT)
ok(Math.abs(g1.L - 800) < 0.01, `длина прямой 800: ${g1.L.toFixed(4)}`)
// Точка по длине берётся из таблицы с шагом в четверть: расхождение хорды и длины — сотые доли процента
ok(g1.gap <= 2.001 && g1.n === 401, `точки через 2 px: ${g1.n} точек, наибольший шаг ${g1.gap.toFixed(4)}`)
ok(g1.bbox.every((v, i) => Math.abs(v - [-420, -20, 420, 20][i]) < 1e-3), `рамка точек с толщиной: ${g1.bbox.map(v => v.toFixed(2))}`)
const g2 = await geo((m, p) => {
  const s = m.lineShape(p, { width: 10, widthStart: 1, widthEnd: 1, amp: 30, waveLength: 100, phase: 0.25, ease: 0.25 }, 2)
  let max = 0, gap = 0, mid = null
  for (let i = 0; i < s.n; i++) { max = Math.max(max, Math.abs(s.pts[i * 4 + 1])); if (i) gap = Math.max(gap, Math.hypot(s.pts[i * 4] - s.pts[i * 4 - 4], s.pts[i * 4 + 1] - s.pts[i * 4 - 3])); if (Math.abs(s.pts[i * 4 + 3] - 0.5) < 1e-6) mid = s.pts[i * 4 + 1] }
  return { max, gap, y0: s.pts[1], y1: s.pts[(s.n - 1) * 4 + 1], x0: s.pts[0], x1: s.pts[(s.n - 1) * 4], mid }
}, STRAIGHT)
ok(g2.max <= 30 + 1e-6 && g2.max > 29.9, `волна в пределах размаха 30: ${g2.max.toFixed(4)}`)
ok(Math.abs(g2.y0) < 1e-9 && Math.abs(g2.y1) < 1e-9 && Math.abs(g2.x0 + 400) < 1e-9 && Math.abs(g2.x1 - 400) < 1e-6, `у концов совпадает с путём: ${g2.y0}, ${g2.y1}`)
ok(g2.mid !== null && Math.abs(g2.mid + 30) < 1e-3, `середина: 30·sin(2π(400/100 − 0,25)) по нормали = −30: ${g2.mid}`)
ok(g2.gap <= 2.2, `с волной точки не реже: наибольший шаг ${g2.gap.toFixed(3)}`)
const spans = await geo((m) => [m.lineSpans(0, 0.5, 0, false), m.lineSpans(0.2, 0.6, 0.6, false), m.lineSpans(0.2, 0.6, 0.6, true), m.lineSpans(0.5, 0.5, 0, false), m.lineSpans(0, 1, 0.3, false)])
ok(JSON.stringify(spans.map(s => s.map(v => v.map(x => +x.toFixed(6))))) === JSON.stringify([[[0, 0.5]], [[0.8, 1], [0, 0.2]], [[0.8, 1.2]], [], [[0, 1]]]), `обрезка как Trim Paths: ${JSON.stringify(spans)}`)

section('Толщина в начале и в конце')
await reset()
const st = await line({ path: STRAIGHT }, { strokeWidth: 40, widthStart: 0.25, widthEnd: 1 })
let f = await red(5)
// Покрытие по столбцу — толщина в этом месте; край сглажен, площадь сохраняется
for (const x of [150, 500, 850]) {
  const u = (x + 0.5 - 100) / 800, want = 40 * (0.25 + 0.75 * u), got = colSum(f, x)
  ok(Math.abs(got - want) < 0.15, `x=${x}: толщина ${got.toFixed(3)} при ожидаемой ${want.toFixed(3)}`)
}
await shot('v2-14-taper')

section('Конец 50%: половина, концы скруглённые и плоские')
await setProps(st, { widthStart: 1, strokeEnd: 0.5 })
f = await red(5)
ok(Math.abs(lastX(f, 200) - 519) <= 1 && firstX(f, 200) === 80, `скруглённый конец на 500 + 20: ${firstX(f, 200)}…${lastX(f, 200)}`)
ok(Math.abs(colSum(f, 300) - 40) < 0.15 && colSum(f, 600) < 0.01, `рисуется только половина: ${colSum(f, 300).toFixed(2)} и ${colSum(f, 600).toFixed(2)}`)
await ev((id) => window.__editor.getState().updateClip(id, { cap: 'flat' }), st)
f = await red(5)
ok(Math.abs(lastX(f, 200) - 499) <= 1 && Math.abs(lastX(f, 186) - 499) <= 1 && Math.abs(firstX(f, 200) - 100) <= 1, `плоский конец ровно на 500, срез вертикальный: ${lastX(f, 200)}, ${lastX(f, 186)}, начало ${firstX(f, 200)}`)
await setProps(st, { strokeStart: 0.25, strokeEnd: 0.75, strokeOffset: 0.5 })
f = await red(5)
ok(colSum(f, 200) > 39.8 && colSum(f, 500) < 0.01 && colSum(f, 800) > 39.8, `сдвиг 50% у открытой линии — два куска по краям: ${[200, 500, 800].map(x => colSum(f, x).toFixed(1))}`)
await ev((id) => window.__editor.getState().updateClip(id, { cap: 'round' }), st)
await setProps(st, { strokeStart: 0, strokeEnd: 1, strokeOffset: 0 })

section('Цвет вдоль линии')
await gradient(st, 'along', [1, 0, 0, 1], [0, 0, 1, 1])
let px = await pixels(5, [150, 300, 500, 700, 850].map(x => [x, 200]))
ok(px.every(([r, , b], i) => { const u = ([150, 300, 500, 700, 850][i] + 0.5 - 100) / 800; return Math.abs(r - 255 * (1 - u)) <= 2 && Math.abs(b - 255 * u) <= 2 }), `цвет по доле длины: ${JSON.stringify(px.map(p => p.slice(0, 3)))}`)
await gradient(st, 'linear', [1, 0, 0, 1], [0, 0, 1, 1])
px = await pixels(5, [[500, 200], [200, 200]])
// Линейный — в долях рамки 840 × 40, как у фигуры
ok(Math.abs(px[0][0] - 127.5) <= 2 && Math.abs(px[1][0] - 255 * (1 - (200.5 - 80) / 840)) <= 2, `линейный градиент по рамке линии: ${JSON.stringify(px.map(p => p.slice(0, 3)))}`)

section('Самопересечение: ни швов, ни двойной альфы')
await reset()
const X = { points: [{ p: [-300, -120], i: [0, 0], o: [200, 80] }, { p: [300, 120], i: [-200, -80], o: [160, 0] }, { p: [300, -120], i: [160, 0], o: [-200, 80] }, { p: [-300, 120], i: [200, -80], o: [0, 0] }], closed: false }
const cross = await line({ path: X }, { strokeWidth: 40, stroke: [1, 1, 1, 0.5] })
px = await pixels(5, [[500, 200], [380, 152], [620, 152], [380, 248]])
ok(Math.abs(px[0][0] - 128) <= 1 && px.every(p => Math.abs(p[0] - px[1][0]) <= 1), `в пересечении та же альфа, что на линии (двойная дала бы 191): ${px.map(p => p[0])}`)
f = await red(5)
// Прямое плечо от (200, 80) к (800, 320): средняя линия вне пересечения и вне скруглённых концов
const along = Array.from({ length: 100 }, (_, i) => 230 + i * 5).filter(x => Math.abs(x - 500) > 40 && x < 740).map(x => f.r[Math.floor(200 + (x + 0.5 - 500) * 0.4) * f.W + x])
ok(Math.max(...along) - Math.min(...along) <= 2, `вдоль линии без бусин на стыках отрезков: ${Math.min(...along)}…${Math.max(...along)}`)
await setProps(cross, { stroke: [1, 1, 1, 1] })
f = await red(5)
let darkest = 255
for (let y = 190; y <= 210; y++) for (let x = 490; x <= 510; x++) darkest = Math.min(darkest, f.r[y * f.W + x])
ok(darkest >= 254, `сплошная линия в пересечении без тёмного шва: наименьшее ${darkest}`)
await gradient(cross, 'along', [1, 0, 0, 1], [0, 0, 1, 1])
const later = await geo((m, p) => { const s = m.lineShape(p, { width: 40, widthStart: 1, widthEnd: 1, amp: 0, waveLength: 100, phase: 0, ease: 0 }, 2); let best = [1e9, 0]; for (let i = 0; i < s.n; i++) { const u = s.pts[i * 4 + 3], d = Math.hypot(s.pts[i * 4], s.pts[i * 4 + 1]); if (u > 0.5 && d < best[0]) best = [d, u] } return best[1] }, X)
px = await pixels(5, [[500, 200]])
ok(Math.abs(px[0][2] - 255 * later) <= 3 && Math.abs(px[0][0] - 255 * (1 - later)) <= 3, `сверху — более поздний участок пути (доля ${later.toFixed(3)}): ${px[0].slice(0, 3)}`)
await shot('v2-14-cross')

section('Тугие закрутки')
await reset([600, 600])
const spiralPath = (r0, dr, turns) => {
  const pts = []
  for (let k = 0; k <= turns * 4; k++) {
    const a = k * Math.PI / 2, r = r0 + dr * k / 4, h = r * 0.5523
    const p = [Math.cos(a) * r, Math.sin(a) * r], t = [-Math.sin(a), Math.cos(a)]
    pts.push({ p, i: [-t[0] * h, -t[1] * h], o: [t[0] * h, t[1] * h] })
  }
  return { points: pts, closed: false }
}
const tight = await line({ path: spiralPath(3, 9, 6) }, { strokeWidth: 24 })
f = await red(5)
let hole = 0
for (let y = 0; y < 600; y++) for (let x = 0; x < 600; x++) if (Math.hypot(x + 0.5 - 300, y + 0.5 - 300) < 48 && f.r[y * 600 + x] < 254) hole++
ok(hole === 0, `витки толще шага слились в сплошной круг без дыр: недокрытых ${hole}`)
await ev((id) => window.__editor.setState(s => ({ clips: s.clips.filter(c => c.id !== id) })), tight)
const loose = spiralPath(6, 26, 4)
await line({ path: loose }, { strokeWidth: 8 })
f = await red(5)
const missed = await geo((m, p) => { const s = m.lineShape(p, { width: 8, widthStart: 1, widthEnd: 1, amp: 0, waveLength: 100, phase: 0, ease: 0 }, 2); const out = []; for (let i = 0; i < s.n; i += 2) out.push([Math.floor(s.pts[i * 4] + 300), Math.floor(s.pts[i * 4 + 1] + 300)]); return out }, loose)
const gaps = missed.filter(([x, y]) => f.r[y * 600 + x] < 250).length
ok(gaps === 0, `вдоль тонкой спирали вся средняя линия закрыта: пропусков ${gaps} из ${missed.length}`)
await shot('v2-14-spiral')

section('Волна в кадре')
await reset()
const wv = await line({ path: STRAIGHT }, { strokeWidth: 10, waveAmp: 50, waveLength: 100 })
f = await red(5)
let top = 400, bottom = 0
for (let y = 0; y < 400; y++) for (let x = 0; x < 1000; x++) if (f.r[y * 1000 + x] > 127) { top = Math.min(top, y); bottom = Math.max(bottom, y) }
ok(200 - top <= 56 && 200 - top >= 52 && bottom - 199 <= 56 && bottom - 199 >= 52, `размах 50 + полтолщины 5: ${top}…${bottom}`)
let cy = 0, cs = 0
for (let y = 150; y < 250; y++) { cy += (y + 0.5) * f.r[y * 1000 + 101]; cs += f.r[y * 1000 + 101] }
ok(Math.abs(cy / cs - 200) < 0.5, `у начала линия на самом пути: центр столбца ${(cy / cs).toFixed(2)}`)
const h0 = await hash(5)
await setProps(wv, { waveSpeed: 2 })
const h1 = await hash(5), h1b = await hash(5)
ok(h1 !== h0 && h1 === h1b, 'бегущая волна меняет кадр, один кадр дважды одинаков')
await ev(() => window.__frame.framePixels(20))
const jump = await hash(37)
for (const n of [21, 25, 30, 36]) await hash(n)
ok(jump === await hash(37), 'кадр после прыжка равен кадру после проигрывания подряд')
await setProps(wv, { waveAmp: 0 })
const flat0 = await hash(5)
await setProps(wv, { waveSpeed: 0 })
ok(flat0 === await hash(5), 'размах 0: скорость волны кадр не меняет до байта')
await setProps(wv, { waveAmp: 0.3 })
ok(await hash(5) !== flat0, 'размах 0,3 уже меняет кадр')
await shot('v2-14-wave')

section('Прорисовка, стирание и экспорт')
await reset()
const dr = await ev(() => {
  const S = window.__editor, P = S.getState().project
  const c = window.__project.newLineClip(P, 0, { duration: 3, path: { points: [{ p: [-400, 0], i: [0, 0], o: [130, 0] }, { p: [400, 0], i: [-130, 0], o: [0, 0] }], closed: false } }, { position: [500, 200, 0], strokeWidth: 40 })
  S.getState().addClip(c)
  return c.id
})
f = await red(0)
ok(colSum(f, 100) < 0.01 && colSum(f, 500) < 0.01, 'кадр 0 появления — пусто')
f = await red(15)
ok(Math.abs(lastX(f, 200) - 519) <= 1, `кадр 15 из 30 — нарисована половина (inOutCubic(0,5) = 0,5): край ${lastX(f, 200)}`)
const file = await exportTo(page, 'v2-14-line')
for (const n of [6, 15, 24]) {
  const a = path.join(OUT, `v2-14-export-${n}.png`), b = path.join(OUT, `v2-14-frame-${n}.png`)
  exportFrame(file, n, a)
  await hookPng(page, n, b)
  const db = psnrOf(a, b)
  ok(db > 40, `прорисовка, кадр ${n}: экспорт против рендера ${db.toFixed(1)} дБ`)
}
await ev(async (id) => { const { applyAnimation } = await import('/src/lib/animationActions.ts'); applyAnimation(id, 'enter', 'draw-center', 30); applyAnimation(id, 'exit', 'erase', 30) }, dr)
f = await red(15)
ok(colSum(f, 500) > 39.8 && colSum(f, 150) < 0.01 && colSum(f, 850) < 0.01 && Math.abs(firstX(f, 200) - 280) <= 1 && Math.abs(lastX(f, 200) - 719) <= 1, `из центра: на середине видна [25%, 75%]: ${firstX(f, 200)}…${lastX(f, 200)}`)
f = await red(74)
ok(colSum(f, 300) < 0.01 && colSum(f, 850) > 39.8 && Math.abs(firstX(f, 200) - 480) <= 1, `стирание идёт от начала: в середине исчезновения край ${firstX(f, 200)}`)
const drawSel = await ev(async (id) => {
  const S = window.__editor, P = S.getState().project, sh = window.__project.newShapeClip(P, 0, { duration: 3 })
  S.getState().addClip(sh)
  S.getState().setSelection([id, sh.id])
  const { applySelectedAnimation } = await import('/src/lib/animationActions.ts')
  applySelectedAnimation(id, 'enter', 'draw')
  const s = S.getState()
  return { line: s.clips.find(c => c.id === id).enter?.preset, shape: s.clips.find(c => c.id === sh.id).enter }
}, dr)
ok(drawSel.line === 'draw' && drawSel.shape === null, `прорисовка при общем выделении — только линии: ${JSON.stringify(drawSel)}`)

section('Карточки появления у линии')
await ev((id) => { const S = window.__editor; S.setState(s => ({ clips: s.clips.filter(c => c.kind === 'line') })); S.getState().setSelection([id]); window.__playback.seek(1.5) }, dr)
await wait(300)
await page.locator('[data-side-tab="anim"]').click()
const firstEnter = await page.locator('[data-animation="enter"] [data-anim-preset]').first().getAttribute('data-anim-preset')
const firstExit = await page.locator('[data-animation="exit"] [data-anim-preset]').first().getAttribute('data-anim-preset')
ok(firstEnter === 'draw' && firstExit === 'erase', `первыми — прорисовка и стирание: ${firstEnter}, ${firstExit}`)
const thumb = await page.locator('[data-animation="enter"] [data-anim-preset="draw"] svg path[pathLength]').evaluate(e => e.style.strokeDasharray)
ok(await page.locator('[data-animation="enter"] [data-anim-preset="draw"] svg path').count() === 2 && parseFloat(thumb) > 0.5, `миниатюра прорисовки — штрих по бледному следу, в покое больше половины: ${thumb}`)
await page.locator('[data-animation="enter"] [data-anim-preset="draw"]').click()
await wait(150)
ok(await ev((id) => window.__editor.getState().clips.find(c => c.id === id).enter.preset, dr) === 'draw', 'клик по карточке ставит прорисовку')
await page.locator('[data-animation="enter"]').scrollIntoViewIfNeeded()
await shot('v2-14-anim-cards')
const rows = async () => ev(() => [...document.querySelectorAll('[data-tl-row^="p:"]')].map(e => e.getAttribute('data-tl-row').split(':').slice(2).join(':')))
await ev((id) => { const S = window.__editor, c = S.getState().clips.find(c => c.id === id); S.setState({ rowView: { [c.track]: { mode: 'all' } } }) }, dr)
await wait(200)
const main = await rows()
ok(['strokeWidth', 'stroke', 'strokeStart', 'strokeEnd'].every(p => main.includes(p)) && !main.includes('waveAmp') && !main.includes('widthStart'), `на таймлайне главные строки линии, редкие спрятаны: ${main.filter(p => !/^(anchor|position|scale|rotation|opacity)$/.test(p)).join(', ')}`)
await ev((id) => { const S = window.__editor, c = S.getState().clips.find(c => c.id === id); S.getState().updateClip(id, { props: { ...c.props, waveAmp: { v: 0, keys: [{ id: 'w1', f: 0, v: 0, ease: { kind: 'linear' } }, { id: 'w2', f: 30, v: 40, ease: { kind: 'linear' } }] } } }) }, dr)
await wait(200)
ok((await rows()).includes('waveAmp'), 'размах волны с ключами появляется строкой')
await shot('v2-14-timeline')

section('Рамка и попадание по самой линии')
await reset()
const ARC = { points: [{ p: [-300, 120], i: [0, 0], o: [0, -220] }, { p: [300, 120], i: [0, -220], o: [0, 0] }], closed: false }
const arc = await line({ path: ARC }, { strokeWidth: 30 })
await ev(() => window.__playback.seek(0.2))
await wait(300)
// Тот же экземпляр модуля, что у холста: после правок dev-сервер отдаёт его с меткой ?t=
const size = await ev(async (id) => { const url = performance.getEntriesByType('resource').map(e => e.name).find(n => n.includes('/src/lib/layerOverlay.ts')) ?? '/src/lib/layerOverlay.ts'; const { layerSize } = await import(url); const s = window.__editor.getState(); return layerSize(s.clips.find(c => c.id === id), s.project) }, arc)
const real = await geo((m, p) => m.lineShape(p, { width: 30, widthStart: 1, widthEnd: 1, amp: 0, waveLength: 100, phase: 0, ease: 0 }, 2).bbox, ARC)
ok(Math.abs(size.w - (real[2] - real[0])) < 0.5 && Math.abs(size.h - (real[3] - real[1])) < 0.5 && Math.abs(size.w - 630) < 1, `рамка по точкам линии: ${size.w.toFixed(1)} × ${size.h.toFixed(1)}`)
const stagePoint = (x, y) => ev(({ x, y }) => { const r = document.querySelector('[data-stage-input]').getBoundingClientRect(), p = window.__editor.getState().project; return [r.left + (x / p.width) * r.width, r.top + (y / p.height) * r.height] }, { x, y })
await page.mouse.click(...await stagePoint(500, 290))
await wait(150)
ok(await ev(() => window.__editor.getState().selection.length) === 0, 'клик внутри рамки, но мимо линии — не выделяет')
await page.mouse.click(...await stagePoint(200, 320))
await wait(150)
ok(await ev((id) => window.__editor.getState().selection[0] === id, arc), 'клик по самой линии выделяет её')
await shot('v2-14-select')

section('Эффект, маска, подложка, 3D')
await reset()
const fx = await line({ path: STRAIGHT }, { strokeWidth: 20 })
px = await pixels(5, [[500, 180]])
ok(px[0][0] === 0, 'без эффекта над линией пусто')
const blurId = await ev((id) => window.__effects.addEffect(id, 'gaussBlur', { amount: 20 }), fx)
px = await pixels(5, [[500, 180], [500, 200]])
ok(px[0][0] > 10 && px[1][0] < 250, `размытие растекается за линию: ${px.map(p => p[0])}`)
await ev(({ id, blurId }) => { const S = window.__editor, c = S.getState().clips.find(c => c.id === id); S.getState().updateClip(id, { effects: c.effects.filter(e => e.id !== blurId) }) }, { id: fx, blurId })
await ev(async (id) => { const { addMask } = await import('/src/lib/maskEdit.ts'); addMask(id, 'ellipse', { w: 300, h: 200 }) }, fx)
px = await pixels(5, [[150, 200], [500, 200]])
ok(px[0][0] === 0 && px[1][0] > 250, `маска оставляет линию только внутри: ${px.map(p => p[0])}`)
await reset()
await ev(() => { const S = window.__editor, P = S.getState().project; for (const [x, fill] of [[250, [1, 0, 0, 1]], [750, [0, 0, 1, 1]]]) S.getState().addClip(window.__project.newShapeClip(P, 0, { duration: 4 }, { size: [500, 400, 0], position: [x, 200, 0], radius: 0, fill })) })
const back = await line({ path: STRAIGHT }, { strokeWidth: 60 })
await ev(async (id) => { window.__effects.addEffect(id, 'gaussBlur', { amount: 40 }); const { setFxTarget } = await import('/src/lib/effects.ts'); setFxTarget(id, 'back') }, back)
px = await pixels(5, [[500, 200], [490, 120], [510, 120]])
ok(px[0][0] > 60 && px[0][2] > 60 && px[1][0] === 255 && px[1][2] === 0 && px[2][2] === 255, `подложка размывает фон внутри линии, снаружи фон как был: ${JSON.stringify(px.map(p => p.slice(0, 3)))}`)
await reset()
const tilt = await line({ path: STRAIGHT }, { strokeWidth: 20 })
await setProps(tilt, { rotation: [0, 60, 0] })
f = await red(5)
const wide = lastX(f, 200) - firstX(f, 200)
ok(wide > 360 && wide < 480, `поворот по Y на 60°: ширина ${wide} около 820·cos 60°`)
await ev(async (id) => { window.__editor.getState().setSelection([id]); const { toggleTool3d } = await import('/src/lib/edit.ts'); toggleTool3d([id]) }, tilt)
ok(await ev((id) => window.__editor.getState().clips.find(c => c.id === id).tool3d, tilt), 'кнопка 3D включается у линии')

section('Отмена, перезагрузка, разрез, копия, папка')
await reset()
const keep = await line({ path: X }, { strokeWidth: 30, waveAmp: 12, waveLength: 80, widthStart: 0.3 })
await gradient(keep, 'along', [1, 0.6, 0, 1], [0.2, 0.4, 1, 1])
await ev(() => window.__history.checkpoint())
await ev((id) => { window.__editor.getState().setSelection([id]) }, keep)
await wait(200)
await page.locator('select[data-line-cap]').selectOption('flat')
await wait(100)
ok(await ev((id) => window.__editor.getState().clips.find(c => c.id === id).cap, keep) === 'flat', 'список «Концы» ставит плоские')
await ev(() => window.__history.undo())
ok(await ev((id) => window.__editor.getState().clips.find(c => c.id === id).cap, keep) === 'round', 'отмена возвращает скруглённые одним шагом')
await ev((id) => window.__editor.getState().setSelection([]), keep)
const ref = await hash(10)
await ev(() => window.__persist.flush())
await page.reload()
await page.waitForFunction(() => !!window.__frame && !window.__editor.getState().opening)
await wait(300)
const back2 = await ev((id) => { const c = window.__editor.getState().clips.find(c => c.id === id); return { mode: c?.strokePaint.mode, pts: c?.path.points.length, cap: c?.cap } }, keep)
ok(back2.mode === 'along' && back2.pts === 4 && back2.cap === 'round', `после перезагрузки: ${JSON.stringify(back2)}`)
ok(await hash(10) === ref, 'кадр после перезагрузки тот же до байта')
const cut = await ev((id) => window.__cuts.splitClip(id, 2), keep)
ok(!!cut && await hash(70) !== 0 && await hash(10) === ref, 'разрез: левая часть прежняя, правая рисуется')
const copy = await ev(async (id) => { const { duplicateClip } = await import('/src/lib/edit.ts'); const n = duplicateClip(id, false); const s = window.__editor.getState(); return { same: JSON.stringify(s.clips.find(c => c.id === n).path) === JSON.stringify(s.clips.find(c => c.id === id).path), n } }, keep)
ok(copy.same, 'копия — с тем же путём')
await ev((n) => window.__editor.setState(s => ({ clips: s.clips.filter(c => c.id !== n), selection: [] })), copy.n)
await ev((id) => { window.__editor.getState().setSelection([id]); window.__groups.groupSelection(); window.__editor.getState().setSelection([]) }, keep)
ok(await ev(() => window.__editor.getState().clips.some(c => c.kind === 'group')) && await hash(10) === ref, 'в папке кадр тот же до байта')
await ev(() => window.__project && window.__editor.getState().setProject({ quality: 2 }))
const q2 = await ev(async () => { const { data, W } = await window.__frame.framePixels(10); let s = 0; for (let i = 0; i < data.length; i += 4) s += data[i]; return { W, s } })
await ev(() => window.__editor.getState().setProject({ quality: 1 }))
const q1 = await ev(async () => { const { data, W } = await window.__frame.framePixels(10); let s = 0; for (let i = 0; i < data.length; i += 4) s += data[i]; return { W, s } })
ok(q2.W === 2 * q1.W && Math.abs(q2.s / 4 / q1.s - 1) < 0.01, `качество ×2: та же линия, только чётче — площадь ${(q2.s / 4 / q1.s).toFixed(4)}`)

section('Крупно')
await reset([1080, 1080], '#14141c')
const showcase = await line({ path: X }, { strokeWidth: 46, widthStart: 0.15, position: [540, 330, 0] })
await gradient(showcase, 'along', [1, 0.25, 0.3, 1], [0.25, 0.5, 1, 1])
await line({ path: spiralPath(10, 22, 5) }, { strokeWidth: 16, widthStart: 0.2, position: [300, 800, 0] })
await line({ path: { points: [{ p: [-200, 0], i: [0, 0], o: [130, 0] }, { p: [200, 0], i: [-130, 0], o: [0, 0] }], closed: false } }, { strokeWidth: 14, widthStart: 0, waveAmp: 60, waveLength: 90, position: [800, 800, 0] })
await hookPng(page, 5, path.join(OUT, 'v2-14-showcase.png'))
// Края крупно, по 8 пикселей экрана на пиксель кадра: пересечение, тонкое начало волны, конец спирали
for (const [name, crop] of [['cross', '120:90:470:280'], ['wave-start', '100:70:585:765'], ['spiral-end', '90:90:370:740']])
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', path.join(OUT, 'v2-14-showcase.png'), '-vf', `crop=${crop},scale=iw*8:ih*8:flags=neighbor`, path.join(OUT, `v2-14-edge-${name}.png`)])
await ev(() => window.__editor.getState().setSelection([]))
await shot('v2-14-showcase-ui')

ok(errors.length === 0, `нет ошибок в консоли${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`)
await app.close()
finish()
