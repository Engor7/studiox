// Этап 15c: плавное рисование от руки. Сглаживание штриха убирает дрожь руки — отклонение от чистой кривой меньше дрожи,
// лишних перегибов нет, концы на месте; при 0% — прежняя точность по допуску. Мышью с дрожью: 0% и 100%, сглаженный след,
// ползунок «Плавность от руки» и его запоминание.
import path from 'node:path'
import { finish, hookPng, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1000 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 120) => page.waitForTimeout(ms)
const geo = (fn, arg) => ev(async ({ fn, arg }) => {
  const url = (name) => performance.getEntriesByType('resource').map((e) => e.name).find((n) => n.includes(`/src/lib/${name}.ts`)) ?? `/src/lib/${name}.ts`
  const m = { ...(await import(url('lineShapes'))), ...(await import(url('bezier'))) }
  return new Function('m', 'arg', `return (${fn})(m, arg)`)(m, arg)
}, { fn: fn.toString(), arg })

/** Дрожь руки: детерминированная, ±amp, без общего сдвига. */
const jitter = (i, amp) => amp * Math.sin(i * 12.9898 + Math.sin(i * 78.233) * 43.7)

/** Суммарный поворот ломаной, радианы: дрожь руки добавляет его на каждом шаге, ровная линия — только свой изгиб. */
const turningSrc = (pts) => { let t = 0; for (let i = 2; i < pts.length; i++) { const a = Math.atan2(pts[i - 1][1] - pts[i - 2][1], pts[i - 1][0] - pts[i - 2][0]), b = Math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0]); t += Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a))) } return t }

/** Измерения в странице: поворот против чистой кривой, отклонение от неё, точки, концы, допуск до точек руки. */
const measure = (m, { clean, noisy, amount, turning }) => {
  const turn = new Function(`return (${turning})`)()
  const f = m.freehandParams(amount)
  const path = m.fitStroke(m.smoothStroke(noisy, f.sigma, f.step), f.tol)
  const dense = m.polyline(m.toFlat(path), false, 100)
  const near = (q, line) => Math.min(...line.map((d) => Math.hypot(d[0] - q[0], d[1] - q[1])))
  let sq = 0, worst = 0
  for (const q of dense) { const d = near(q, clean); sq += d * d; worst = Math.max(worst, d) }
  const first = path.points[0].p, last = path.points.at(-1).p
  const ends = Math.max(Math.hypot(first[0] - noisy[0][0], first[1] - noisy[0][1]), Math.hypot(last[0] - noisy.at(-1)[0], last[1] - noisy.at(-1)[1]))
  let dev = 0
  for (const q of noisy) dev = Math.max(dev, near(q, dense))
  return { rms: Math.sqrt(sq / dense.length), worst, turn: turn(dense) / turn(clean), n: path.points.length, ends, dev, tol: f.tol }
}

section('Сглаживание: дрожь уходит, форма и концы остаются')
// Чистая кривая — полторы волны косинуса, размах 120 на 600 (концы — на гребнях); дрожь руки ±3 через каждые 1,5
const clean = Array.from({ length: 401 }, (_, i) => [i * 1.5, 120 * Math.cos((i * 1.5 / 600) * 3 * Math.PI)])
const noisy = clean.map(([x, y], i) => [x + jitter(i, 1.5), y + jitter(i + 999, 3)])
const jRms = Math.sqrt(noisy.reduce((s, q, i) => s + (q[0] - clean[i][0]) ** 2 + (q[1] - clean[i][1]) ** 2, 0) / noisy.length)
const T = turningSrc.toString()
const m0 = await geo(measure, { clean, noisy, amount: 0, turning: T }), m5 = await geo(measure, { clean, noisy, amount: 0.5, turning: T }), m1 = await geo(measure, { clean, noisy, amount: 1, turning: T })
ok(m0.dev <= m0.tol + 1e-6 && m0.turn > 5, `0% — как раньше: каждая точка руки не дальше ${m0.tol} (${m0.dev.toFixed(2)}), дрожь остаётся — поворот ×${m0.turn.toFixed(1)} от чистой кривой`)
// Поворот ±10%: остаток дрожи и перевод в кривые с допуском чуть меняют изгиб, лишних волн нет
ok(Math.abs(m5.turn - 1) <= 0.1 && Math.abs(m1.turn - 1) <= 0.1, `50% и 100%: изгиба столько же, сколько у чистой волны — ×${m5.turn.toFixed(3)}, ×${m1.turn.toFixed(3)}`)
ok(m5.rms < jRms && m5.worst <= m5.tol + 1, `50%: форма та же — от чистой кривой в среднем ${m5.rms.toFixed(2)} (дрожь ${jRms.toFixed(2)}), наибольшее ${m5.worst.toFixed(2)} при допуске ${m5.tol}`)
ok(m5.n < m0.n && m1.n <= m5.n, `точек Безье меньше с плавностью: ${m0.n} → ${m5.n} → ${m1.n}`)
ok(m0.ends < 1e-9 && m5.ends < 1e-9 && m1.ends < 1e-9, 'концы штриха — точно на месте при любой плавности')
// Тугая дуга радиуса 40 с дрожью: обычный Гаусс сжал бы её на σ²/2R (до 7 при 100%), удвоение — нет
const circle = await geo((m) => {
  const pts = Array.from({ length: 300 }, (_, i) => { const a = (i / 300) * 2 * Math.PI * 0.9, j = 2.5 * Math.sin(i * 7.31 + Math.sin(i * 3.1) * 9); return [(40 + j) * Math.cos(a), (40 + j) * Math.sin(a)] })
  const out = {}
  for (const amount of [0.5, 1]) {
    const f = m.freehandParams(amount), path = m.fitStroke(m.smoothStroke(pts, f.sigma, f.step), f.tol)
    const r = m.polyline(m.toFlat(path), false, 100).map((q) => Math.hypot(q[0], q[1]))
    const mid = r.slice(Math.floor(r.length * 0.15), Math.floor(r.length * 0.85))
    out[amount] = { mean: mid.reduce((s, v) => s + v, 0) / mid.length, spread: Math.max(...mid) - Math.min(...mid) }
  }
  return out
})
ok(Math.abs(circle[0.5].mean - 40) < 1 && Math.abs(circle[1].mean - 40) < 1.5 && circle[0.5].spread < 4, `тугая дуга не сжимается: радиус ${circle[0.5].mean.toFixed(2)} / ${circle[1].mean.toFixed(2)} из 40, разброс ${circle[0.5].spread.toFixed(2)}`)
// На прямой сглаживание её не меняет (отражение за концом продолжает прямую), видно только равный шаг по длине
const step = await geo((m) => { const p = m.smoothStroke([[0, 0], [10, 0], [10.5, 0], [40, 0]], 1, 2); let worst = 0; for (let i = 1; i < p.length; i++) worst = Math.max(worst, Math.abs(Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]) - 2)); return { n: p.length, worst, last: p.at(-1) } })
ok(step.n === 21 && step.worst < 1e-9 && Math.abs(step.last[0] - 40) < 1e-9, `точки через равный шаг по длине: ${step.n} точек, отклонение шага ${step.worst}`)

section('Ползунок «Плавность от руки» в меню')
await ev(() => {
  const S = window.__editor
  S.setState({ clips: [], selection: [], lineTool: null, lineEdit: null })
  S.getState().setProject({ width: 1080, height: 1920, fps: 30, quality: 1, background: '#000000' })
  window.__playback.seek(0)
})
await wait(200)
await page.locator('[data-line-button]').click({ button: 'right' })
ok(await ev(() => window.__editor.getState().freehandSmooth) === 0.5 && await page.locator('[data-freehand-smooth] input').inputValue() === '0.5', 'по умолчанию 50%')
await page.locator('[data-freehand-smooth] input').fill('0')
await page.mouse.move(700, 300)
ok(await ev(() => window.__editor.getState().freehandSmooth) === 0 && (await page.locator('[data-freehand-smooth]').textContent()).includes('0%'), 'ползунок ставит 0%')
await shot('v2-15c-menu')

const R = await page.locator('[data-stage-input]').boundingBox()
const toClient = (x, y) => [R.x + (x / 1080) * R.width, R.y + (y / 1920) * R.height]
/** Штрих мышью: полторы волны с дрожью руки ±3 экранных пикселя. */
const drawStroke = async (y0, probe) => {
  await page.locator('[data-line-tool="free"]').click()
  await wait(60)
  const s0 = toClient(160, y0), pts = []
  await page.mouse.move(...s0)
  await page.mouse.down()
  for (let i = 1; i <= 220; i++) {
    const t = i / 220, q = [s0[0] + t * 320 + jitter(i, 1.5), s0[1] - Math.sin(t * 3 * Math.PI) * 60 + jitter(i + 500, 3)]
    pts.push(q)
    await page.mouse.move(...q)
  }
  const trail = probe ? await page.locator('[data-line-trail]').getAttribute('points') : null
  await page.mouse.up()
  await wait(150)
  const c = await ev(() => JSON.parse(JSON.stringify(window.__editor.getState().clips.filter((c) => c.kind === 'line').at(-1))))
  return { c, pts, trail }
}
/** Поворот готовой линии против задуманной волны (в единицах слоя: волна сдвинута, но поворот от сдвига не зависит). */
const turnOf = (path, want) => geo((m, { path, want, T }) => { const turn = new Function(`return (${T})`)(); return turn(m.polyline(m.toFlat(path), false, 100)) / turn(want) }, { path, want, T })
const wave = Array.from({ length: 221 }, (_, i) => { const t = i / 220; return [t * 320, -Math.sin(t * 3 * Math.PI) * 60] })

section('Мышью с дрожью руки: 0% и 100%')
const rough = await drawStroke(700, false)
await page.locator('[data-line-button]').click({ button: 'right' })
await page.locator('[data-freehand-smooth] input').fill('1')
const fine = await drawStroke(1300, true)
const [tRough, tFine] = [await turnOf(rough.c.path, wave), await turnOf(fine.c.path, wave)]
ok(tRough > 3 && Math.abs(tFine - 1) <= 0.15, `0%: дрожь руки — поворот ×${tRough.toFixed(1)} от задуманной волны, 100%: ровная волна ×${tFine.toFixed(2)}`)
ok(fine.c.path.points.length < rough.c.path.points.length, `точек меньше: ${rough.c.path.points.length} → ${fine.c.path.points.length}`)
// След во время рисования уже сглажен: поворот как у ровной волны, а не как у дрожащего штриха (конец ещё подтягивается)
const trailTurn = await geo((m, { pts, want, T }) => { const turn = new Function(`return (${T})`)(); return turn(pts) / turn(want) }, { pts: fine.trail.split(' ').map((p) => p.split(',').map(Number)), want: wave, T })
ok(trailTurn < 1.5 && tRough > 3, `след во время рисования уже ровный: поворот ×${trailTurn.toFixed(2)}`)
await ev(() => window.__editor.getState().setSelection([]))
await wait(150)
await hookPng(page, 45, path.join(OUT, 'v2-15c-strokes.png'))

section('Запоминается между запусками')
await page.reload()
await page.waitForFunction(() => !!window.__editor)
ok(await ev(() => window.__editor.getState().freehandSmooth) === 1, 'после перезагрузки — 100%')
await ev(() => window.__editor.setState({ freehandSmooth: 0.5 }))

ok(errors.length === 0, `нет ошибок в консоли ${errors.join(' | ')}`)
await app.close()
finish()
