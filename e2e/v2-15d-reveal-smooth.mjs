// Этап 15d: наконечники «в конце прорисовки» — до конца появления их нет, кадр как без наконечников; дорисовали — как обычно;
// выскок с перелётом; при стирании уходят первыми; просмотр знает остаток; превью равно экспорту. Плавность готовой линии от руки:
// исходный штрих у слоя, ползунок в инспекторе пересчитывает путь, одна отмена, та же плавность — тот же путь, правка точек
// отбрасывает штрих, перезагрузка, старый проект.
import path from 'node:path'
import { exportFrame, exportTo, finish, hookPng, ok, open, OUT, psnrOf, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1000 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 120) => page.waitForTimeout(ms)
const appUrl = (name) => ev((name) => performance.getEntriesByType('resource').map((e) => e.name).find((n) => n.includes(`/src/lib/${name}.ts`)) ?? `/src/lib/${name}.ts`, name)

const reset = (size = [1000, 400]) => ev((size) => {
  const S = window.__editor
  S.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), range: null, animPreview: null, fxPreview: null, lineTool: null, lineEdit: null })
  S.getState().setProject({ width: size[0], height: size[1], fps: 30, quality: 1, background: '#000000', motionBlur: false })
  window.__playback.seek(0)
  window.__history.checkpoint()
}, size)
const STRAIGHT = { points: [{ p: [-400, 0], i: [0, 0], o: [130, 0] }, { p: [400, 0], i: [-130, 0], o: [0, 0] }], closed: false }
const patch = (id, fields) => ev(({ id, fields }) => window.__editor.getState().updateClip(id, fields), { id, fields })
const clipOf = (id) => ev((id) => JSON.parse(JSON.stringify(window.__editor.getState().clips.find((c) => c.id === id))), id)
const hash = (n) => ev(async (n) => { const { data } = await window.__frame.framePixels(n); let h = 0; for (let i = 0; i < data.length; i++) h = (h * 31 + data[i]) | 0; return h }, n)
const red = (n) => ev(async (n) => {
  const { data, W, H } = await window.__frame.framePixels(n)
  const out = new Array(W * H)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[y * W + x] = data[((H - 1 - y) * W + x) * 4]
  return { r: out, W, H }
}, n)
const colSum = (f, x) => { let s = 0; for (let y = 0; y < f.H; y++) s += f.r[y * f.W + x] / 255; return s }
const maxCol = (f, x0, x1) => Math.max(...Array.from({ length: x1 - x0 }, (_, i) => colSum(f, x0 + i)))

section('Наконечники «в конце прорисовки»')
await reset()
const id = await ev((path) => {
  const S = window.__editor, P = S.getState().project
  const c = window.__project.newLineClip(P, 0, { duration: 4, enter: null, path }, { position: [500, 200, 0], strokeWidth: 20 })
  S.getState().addClip(c)
  S.getState().setSelection([])
  return c.id
}, STRAIGHT)
await ev(async (id) => { const { applyAnimation } = await import(performance.getEntriesByType('resource').map((e) => e.name).find((n) => n.includes('/src/lib/animationActions.ts')) ?? '/src/lib/animationActions.ts'); applyAnimation(id, 'enter', 'draw', 30); applyAnimation(id, 'exit', 'erase', 30) }, id)
await wait(80)
const none15 = await hash(15)
const noneEnd = await (async () => { const f = await red(15); let x = -1; for (let i = 0; i < f.W; i++) if (f.r[200 * f.W + i] > 3) x = i; return x })()
await patch(id, { heads: { start: 'dot', end: 'arrow' } })
await wait(60)
const ride31 = await hash(31), ride15 = await hash(15), ride89 = await hash(89)
await patch(id, { headsReveal: 'end' })
await wait(60)
// Рамка слоя включает наконечники, растр ложится со сдвигом в долю пикселя — сравниваем по сути: у кончика только линия, край там же
const lastX = (f, y) => { let x = -1; for (let i = 0; i < f.W; i++) if (f.r[y * f.W + i] > 3) x = i; return x }
const e15 = await red(15)
ok(ride15 !== none15 && maxCol(e15, 440, 540) < 20.5 && Math.abs(lastX(e15, 200) - noneEnd) <= 1, `середина прорисовки: наконечников нет, линия не укорочена — у кончика ${maxCol(e15, 440, 540).toFixed(1)}, край ${lastX(e15, 200)} / ${noneEnd}`)
ok(await hash(31) === ride31 && await hash(89) === ride89, 'дорисовали — кадр как у «Вместе с линией» до байта')
let peak = 0, peakAt = 0
for (let n = 18; n <= 30; n++) { const w = maxCol(await red(n), 820, 900); if (w > peak) { peak = w; peakAt = n } }
const end30 = maxCol(await red(30), 820, 900)
// Полный рост — 2·W = 64; перелёт easeOutBack — до ~10% больше
ok(peak > 66 && peak < 72 && Math.abs(end30 - 64) <= 1, `стрелка выскакивает с перелётом: на кадре ${peakAt} ширина ${peak.toFixed(1)}, к концу ${end30.toFixed(1)} = 64`)
const dotAt = async (n) => (await red(n)).r[200 * 1000 + 75]
ok(await dotAt(15) < 3 && await dotAt(31) > 250, 'точка в начале тоже ждёт конца прорисовки')
// Стирание: выскок наоборот — чуть набухает и исчезает, пока стёрта лишь десятая часть линии
const erase = []
for (const n of [90, 96, 102]) { const f = await red(n); erase.push([maxCol(f, 820, 900), colSum(f, 600)]) }
ok(Math.abs(erase[0][0] - 64) <= 1 && erase[2][0] < 20.5 && erase[2][1] > 19.5, `при стирании наконечники уходят первыми: ${erase.map(([w]) => w.toFixed(0)).join(' → ')}, линия ещё видна (${erase[2][1].toFixed(1)})`)
const file = await exportTo(page, 'v2-15d-reveal')
for (const n of [24, 27]) {
  const a = path.join(OUT, `v2-15d-export-${n}.png`), b = path.join(OUT, `v2-15d-frame-${n}.png`)
  exportFrame(file, n, a)
  await hookPng(page, n, b)
  ok(psnrOf(a, b) > 40, `выскок, кадр ${n}: экспорт против рендера ${psnrOf(a, b).toFixed(1)} дБ`)
}
const pv = await ev(async ({ id, urls }) => {
  const { previewAnimation } = await import(urls.preview), { headPreview } = await import(urls.heads), { makeAnim } = await import(urls.enter)
  const s = window.__editor.getState()
  const out = previewAnimation(s.clips, { clipId: id, edge: 'enter', animation: makeAnim('draw', 30), progress: 0.5 }, 0, s.project)
  const pen = previewAnimation(s.clips.map(c => c.id === id ? { ...c, heads: { start: 'none', end: 'pen' } } : c),
    { clipId: id, edge: 'enter', animation: makeAnim('draw', 30), progress: 0.7 }, 0, s.project)
  return { remaining: headPreview.get(out.find(c => c.id === id)).remaining, pen: headPreview.get(pen.find(c => c.id === id)) }
}, { id, urls: { preview: await appUrl('animationPreview'), heads: await appUrl('lineHeads'), enter: await appUrl('enterExit') } })
ok(Math.abs(pv.remaining - 0.5) < 1e-9, `просмотр анимации передаёт, сколько осталось дорисовать: ${pv.remaining}`)
ok(pv.pen.remaining === 0 && Math.abs(pv.pen.progress - 0.4) < 1e-9, 'просмотр на 70% — линия готова, прорисовано 40% пера')

section('Выбор «Появление» в инспекторе')
await ev((id) => window.__editor.getState().setSelection([id]), id)
await wait(150)
ok(await page.locator('select[data-line-heads-reveal]').inputValue() === 'end', 'строка «Появление» показывает «В конце прорисовки»')
await ev(() => window.__history.checkpoint())
await page.locator('select[data-line-heads-reveal]').selectOption('ride')
await wait(80)
ok((await clipOf(id)).headsReveal === 'ride', 'список ставит «Вместе с линией»')
await ev(() => window.__history.undo())
ok((await clipOf(id)).headsReveal === 'end', 'одна отмена')
await shot('v2-15d-reveal-ui')
await patch(id, { heads: { start: 'none', end: 'none' } })
await wait(100)
ok(await page.locator('select[data-line-heads-reveal]').count() === 0, 'без наконечников строки нет')

section('Плавность готовой линии от руки')
await reset([1080, 1920])
await ev(() => window.__editor.setState({ freehandSmooth: 0 }))
const R = await page.locator('[data-stage-input]').boundingBox()
const toClient = (x, y) => [R.x + (x / 1080) * R.width, R.y + (y / 1920) * R.height]
const jitter = (i, amp) => amp * Math.sin(i * 12.9898 + Math.sin(i * 78.233) * 43.7)
await page.locator('[data-line-button]').click({ button: 'right' })
await page.locator('[data-line-tool="free"]').click()
const s0 = toClient(160, 900)
await page.mouse.move(...s0)
await page.mouse.down()
for (let i = 1; i <= 200; i++) { const t = i / 200; await page.mouse.move(s0[0] + t * 320 + jitter(i, 1.5), s0[1] - Math.sin(t * 3 * Math.PI) * 60 + jitter(i + 500, 3)) }
await page.mouse.up()
await wait(200)
const rough = await ev(() => JSON.parse(JSON.stringify(window.__editor.getState().clips.filter((c) => c.kind === 'line').at(-1))))
ok(rough.stroke && rough.stroke.smooth === 0 && rough.stroke.pts.length >= 200 && rough.stroke.unit > 0, `у линии от руки сохранён штрих: ${rough.stroke?.pts.length / 2} точек, плавность ${rough.stroke?.smooth}`)
ok(await page.locator('[data-line-smooth] input').count() === 1 && await page.locator('[data-line-smooth] input').inputValue() === '0', 'в инспекторе строка «Плавность» — 0%')
await shot('v2-15d-rough')
await ev(() => window.__history.checkpoint())
await page.locator('[data-line-smooth] input').fill('1')
await wait(150)
const fine = await clipOf(rough.id)
const T = await ev(async ({ a, b, url }) => {
  const m = await import(url)
  const turn = (pts) => { let t = 0; for (let i = 2; i < pts.length; i++) { const x = Math.atan2(pts[i - 1][1] - pts[i - 2][1], pts[i - 1][0] - pts[i - 2][0]), y = Math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0]); t += Math.abs(Math.atan2(Math.sin(y - x), Math.cos(y - x))) } return t }
  return [turn(m.polyline(m.toFlat(a), false, 100)), turn(m.polyline(m.toFlat(b), false, 100))]
}, { a: rough.path, b: fine.path, url: await appUrl('bezier') })
ok(fine.stroke.smooth === 1 && fine.path.points.length < rough.path.points.length && T[1] < T[0] / 3, `100%: линия ровная — поворот ${T[0].toFixed(1)} → ${T[1].toFixed(1)}, точек ${rough.path.points.length} → ${fine.path.points.length}`)
ok(JSON.stringify(fine.props.position) === JSON.stringify(rough.props.position) && fine.enter?.preset === 'draw', 'позиция и прорисовка прежние')
await ev(() => window.__history.undo())
ok(JSON.stringify(await clipOf(rough.id)) === JSON.stringify(rough), 'одна отмена возвращает прежнюю линию до последнего знака')
await page.locator('[data-line-smooth] input').fill('0.5')
await page.locator('[data-line-smooth] input').fill('0')
await wait(120)
ok(JSON.stringify((await clipOf(rough.id)).path) === JSON.stringify(rough.path), 'вернул 0% — путь тот же до последнего знака: он строится из сохранённого штриха')
await page.locator('[data-line-smooth] input').fill('0.75')
await wait(120)
await shot('v2-15d-smooth')
const mid = await clipOf(rough.id)
await ev(() => window.__persist.flush())
await page.reload()
await page.waitForFunction(() => !!window.__frame && !window.__editor.getState().opening && window.__editor.getState().clips.some((c) => c.kind === 'line'))
await wait(300)
const back = await ev(() => JSON.parse(JSON.stringify(window.__editor.getState().clips.find((c) => c.kind === 'line'))))
ok(JSON.stringify(back.stroke) === JSON.stringify(mid.stroke) && JSON.stringify(back.path) === JSON.stringify(mid.path), 'перезагрузка: штрих и плавность на месте')
const old = await ev(async (url) => {
  const { reviveClip } = await import(url)
  const s = window.__editor.getState(), c = structuredClone(s.clips.find((c) => c.kind === 'line'))
  const a = reviveClip({ ...structuredClone(c), stroke: undefined, headsReveal: undefined }, s.project)
  const b = reviveClip({ ...structuredClone(c), stroke: { pts: [1, 2, 3], smooth: 2, unit: 1 } }, s.project)
  return { a: [a.stroke, a.headsReveal], b: b.stroke }
}, (await appUrl('persist/doc')))
ok(old.a[0] === null && old.a[1] === 'ride' && old.b === null, `старый проект — без штриха, наконечники с линией; битый штрих отброшен: ${JSON.stringify(old)}`)
await ev((id) => { window.__editor.getState().setSelection([id]); window.__editor.setState({ lineEdit: id }) }, back.id)
await wait(200)
const p1 = await page.locator('[data-line-overlay="edit"] [data-path-point="1"]').boundingBox()
await page.mouse.move(p1.x + p1.width / 2, p1.y + p1.height / 2)
await page.mouse.down()
await page.mouse.move(p1.x + p1.width / 2 + 20, p1.y + p1.height / 2 + 10, { steps: 4 })
await page.mouse.up()
await wait(150)
ok((await clipOf(back.id)).stroke === null && await page.locator('[data-line-smooth]').count() === 0, 'правка точек отбрасывает штрих — строки «Плавность» больше нет')
await page.keyboard.press('Escape')
const form = await ev(() => { const S = window.__editor, P = S.getState().project, c = window.__project.newLineClip(P, 0); S.getState().addClip(c); return c.id })
await wait(150)
ok((await clipOf(form)).stroke === null && await page.locator('[data-line-smooth]').count() === 0, 'у формы и пера плавности нет: штриха нет')
await ev(() => window.__editor.setState({ freehandSmooth: 0.5 }))

ok(errors.length === 0, `нет ошибок в консоли ${errors.join(' | ')}`)
await app.close()
finish()
