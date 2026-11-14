// L2: лесенка ⌥⌘ — числа, направление, порядок, края, предел, подсказка, наезды, отмена, старое поведение.
import { exportFrame, exportTo, finish, fixtures, hookPng, importFile, ok, open, OUT, psnrOf, section } from './lib.mjs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const settle = () => page.waitForTimeout(340)
const fix = fixtures()

const reset = ({ fps = 30, zoom = 30 } = {}) => ev(({ fps, zoom }) => {
  const S = window.__editor
  S.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, graphOpen: false, graphFocus: null, range: null, zoom, snapping: false, renamingId: null })
  S.getState().setProject({ width: 960, height: 540, fps, quality: 1 })
  window.__playback.seek(0)
  window.__history.resetHistory()
  const sc = document.querySelector('[data-timeline-scroll]')
  sc.scrollTop = 0
  sc.scrollLeft = 0
}, { fps, zoom })

const Y = (i) => 60 + i * 95
// n фигур на своих строках, c0 — нижняя. Длинный клип держит длину ролика: масштаб не меняется во время жеста
const scene = async ({ n = 5, starts = 2, dur = 3, fps = 30, zoom = 30, keys = false, long = 40 } = {}) => {
  await reset({ fps, zoom })
  await ev(({ n, starts, dur, keys, long, Ys }) => {
    const S = window.__editor, p = S.getState().project
    const q = (t) => Math.round(t * p.fps) / p.fps
    const all = Array.from({ length: n }, (_, i) => {
      const at = q(Array.isArray(starts) ? starts[i] : starts)
      const c = window.__project.newShapeClip(p, at, { id: `c${i}`, track: `t${i}`, name: `Слой ${i + 1}`, duration: q(dur) }, { position: [150, Ys[i], 0], size: [70, 70, 0], fill: [[0.93, 0.33, 0.47, 1], [0.27, 0.47, 0.93, 1], [0.4, 0.8, 0.53, 1]][i % 3] })
      if (keys) c.props.position = { v: [150, Ys[i], 0], keys: [{ id: `k${i}a`, f: 0, v: [150, Ys[i], 0], ease: { kind: 'linear' } }, { id: `k${i}b`, f: 30, v: [800, Ys[i], 0], ease: { kind: 'linear' } }] }
      return c
    })
    if (long) all.push(window.__project.newShapeClip(p, 0, { id: 'long', track: 'tl', name: 'Длинный', duration: long }, { position: [480, 530, 0], size: [8, 8, 0] }))
    S.setState({ clips: all, selection: [] })
    window.__history.resetHistory()
  }, { n, starts, dur, keys, long, Ys: Array.from({ length: n }, (_, i) => Y(i)) })
  await settle()
}

const clips = () => ev(() => window.__editor.getState().clips)
const byId = async () => Object.fromEntries((await clips()).map((c) => [c.id, c]))
const json = async () => JSON.stringify(await clips())
const pps = () => ev(() => window.__view.view.pps)
const select = (ids) => ev((ids) => window.__editor.setState({ selection: ids, keySelection: new Set() }), ids)
const selection = () => ev(() => window.__editor.getState().selection.join())
const box = async (id) => {
  const b = await page.locator(`[data-clip="${id}"]`).boundingBox()
  if (!b) throw Error(`Не виден ${id}`)
  return b
}
const holdKeys = async () => {
  await page.keyboard.down('Alt')
  await page.keyboard.down('Meta')
}
const freeKeys = async () => {
  await page.keyboard.up('Meta')
  await page.keyboard.up('Alt')
}
const point = async (id, where = 'body') => {
  const b = await box(id)
  const x = where === 'start' ? b.x + 2 : where === 'end' ? b.x + b.width - 2 : b.x + Math.min(b.width / 2, 40)
  return { x, y: b.y + b.height / 2 }
}
/** Потянуть клип с ⌥⌘ (keys: false — без клавиш, 'alt' — только ⌥) за тело или край. held — не отпускать. */
const ladder = async (id, dx, { where = 'body', held = false, keys = true } = {}) => {
  const p = await point(id, where)
  if (keys === true) await holdKeys()
  if (keys === 'alt') await page.keyboard.down('Alt')
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await page.mouse.move(p.x + dx, p.y, { steps: 10 })
  if (held) return p
  await page.mouse.up()
  if (keys === true) await freeKeys()
  if (keys === 'alt') await page.keyboard.up('Alt')
  await settle()
  return p
}
const release = async () => {
  await page.mouse.up()
  await freeKeys()
  await settle()
}
const badges = () => ev(() => Object.fromEntries([...document.querySelectorAll('[data-ladder-step]')].map((e) => [e.closest('[data-clip]').dataset.clip, +e.dataset.ladderStep]).sort(([a], [b]) => (a < b ? -1 : 1))))
const hint = () => page.locator('[data-tl-hint]').textContent({ timeout: 1000 }).catch(() => null)
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
// Без учёта порядка полей: после перезагрузки поля клипа собираются заново в другом порядке
const canon = (x) => JSON.stringify(x, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v))
const starts = (C, ids) => ids.map((id) => +C[id].start.toFixed(6))
const fmt = (C, ids) => ids.map((id) => `${id}:${C[id].start.toFixed(3)}+${C[id].duration.toFixed(3)}`).join(' ')
const validRows = () => ev(() => {
  const all = window.__editor.getState().clips
  return all.every((c) => window.__tracks.fits(all, c.track, c.start, c.start + c.duration, c.id))
})
// Полоса строк кадра (по y сверху) или столбец (по x): хэш, чтобы сравнивать до байта
const regions = (frame, list) => ev(async ({ frame, list }) => {
  const { data, W, H } = await window.__frame.framePixels(frame)
  const out = []
  for (const r of list) {
    const parts = []
    for (let yy = r.y0; yy < r.y1; yy++) {
      const row = (H - 1 - yy) * W * 4
      parts.push(data.subarray(row + r.x0 * 4, row + r.x1 * 4))
    }
    const buf = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
    let o = 0
    for (const p of parts) {
      buf.set(p, o)
      o += p.length
    }
    let lit = 0
    for (let i = 0; i < buf.length; i += 4) if (buf[i] + buf[i + 1] + buf[i + 2] > 60) lit++
    out.push({ hash: Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buf))).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 20), lit })
  }
  return out
}, { frame, list })
const band = (i) => ({ x0: 0, x1: 960, y0: Y(i) - 45, y1: Y(i) + 45 })
const TOP_DOWN = ['c4', 'c3', 'c2', 'c1', 'c0']

section('Числа: рамкой, нижний вправо')
await scene()
let P = await pps()
ok(P === 30, `масштаб постоянный во время жеста: ${P} px/с`)
{
  const b4 = await box('c4'), b0 = await box('c0')
  await page.mouse.move(b4.x - 1.5 * P, b4.y + b4.height / 2)
  await page.mouse.down()
  await page.mouse.move(b0.x + P, b0.y + b0.height / 2, { steps: 8 })
  await page.mouse.up()
  await settle()
}
ok(await selection() === TOP_DOWN.join(), `рамка выделяет сверху вниз по стопке: ${await selection()}`)
let p0 = await ladder('c0', 4 * P, { held: true })
let B = await badges()
const grabbedX = (await box('c0')).x
let H = await hint()
await release()
let C = await byId()
ok(same(starts(C, TOP_DOWN), [2, 3, 4, 5, 6]) && TOP_DOWN.every((id) => C[id].duration === 3), `начала 2, 3, 4, 5, 6 ровно, длины те же: ${fmt(C, TOP_DOWN)}`)
ok(Math.abs(grabbedX - (p0.x - 40 + 4 * P)) <= P / 30 + 0.5, `схваченный клип под мышью: левый край ${grabbedX.toFixed(1)} при ожидаемом ${(p0.x - 40 + 4 * P).toFixed(1)}`)
ok(same(B, { c0: 5, c1: 4, c2: 3, c3: 2, c4: 1 }), `номера ступеней во время жеста: ${JSON.stringify(B)}`)
ok(Object.keys(await badges()).length === 0, 'после отпускания номеров нет')
ok(H === '+1,00 с · 4,00 с · 5L', `подсказка: ${H}`)

const rates = [24, 30, 60, 24000 / 1001]
const multiples = []
for (const fps of rates) {
  await scene({ fps })
  await select(TOP_DOWN)
  await ladder('c0', 137)
  C = await byId()
  const real = await ev(() => window.__editor.getState().project.fps)
  const fr = TOP_DOWN.map((id) => (C[id].start - C.c4.start) * real)
  const step = fr[1]
  multiples.push(`${real.toFixed(3)}: ${fr.map((x) => x.toFixed(4)).join('/')}`)
  ok(Math.abs(real - fps) < 1e-9 && step > 0 && fr.every((x, i) => Math.abs(x - i * Math.round(step)) < 1e-6), `${real.toFixed(3)} к/с: шаг ${step.toFixed(4)} кадра, ступени кратны кадру и равны`)
}

section('Направление')
await scene()
await select(TOP_DOWN)
await ladder('c4', 4 * P)
C = await byId()
ok(same(starts(C, TOP_DOWN), [6, 5, 4, 3, 2]), `схватили верхний: стоит нижний, снизу вверх: ${fmt(C, TOP_DOWN)}`)
await scene()
await select(TOP_DOWN)
await ladder('c2', 2 * P)
C = await byId()
ok(same(starts(C, TOP_DOWN), [2, 3, 4, 5, 6]), `схватили средний: стоит первый в порядке: ${fmt(C, TOP_DOWN)}`)
await scene()
await select(TOP_DOWN)
await ladder('c1', -0.9 * P)
C = await byId()
ok(same(starts(C, TOP_DOWN), [2, 1.7, 1.4, 1.1, 0.8]), `схватили второй снизу: стоит верхний, схваченный на 0,9 с левее, шаг 9 к: ${fmt(C, TOP_DOWN)}`)

section('Порядок кликов')
await scene()
{
  const click = async (id, shift) => {
    const p = await point(id)
    if (shift) await page.keyboard.down('Shift')
    await page.mouse.click(p.x, p.y)
    if (shift) await page.keyboard.up('Shift')
  }
  await click('c2')
  await click('c0', true)
  await click('c3', true)
}
ok(await selection() === 'c2,c0,c3', `⇧-клики в порядке c, a, d: ${await selection()}`)
await ladder('c3', 2 * P, { held: true })
B = await badges()
await release()
C = await byId()
ok(same(starts(C, ['c2', 'c0', 'c3']), [2, 3, 4]) && C.c1.start === 2 && C.c4.start === 2, `начала идут в порядке кликов: ${fmt(C, ['c2', 'c0', 'c3', 'c1', 'c4'])}`)
ok(same(B, { c0: 2, c2: 1, c3: 3 }), `номера по порядку кликов: ${JSON.stringify(B)}`)

section('Левый край: ключи едут с началом')
await scene({ keys: true })
const baseBands = await regions(75, [0, 1, 2, 3, 4].map(band))
ok(baseBands.every((b) => b.lit > 1500), `фигуры видны в своих полосах: ${baseBands.map((b) => b.lit).join(', ')}`)
await select(TOP_DOWN)
await ladder('c0', 2 * P, { where: 'start' })
C = await byId()
ok(same(starts(C, TOP_DOWN), [2, 2.5, 3, 3.5, 4]) && TOP_DOWN.every((id) => Math.abs(C[id].start + C[id].duration - 5) < 1e-9 && C[id].animIn === 0), `начала лесенкой, концы на 5 с, animIn тот же: ${fmt(C, TOP_DOWN)}`)
{
  let good = 0
  const detail = []
  for (const [j, id] of [0, 1, 2, 3, 4].map((j) => [j, `c${j}`])) {
    const [b] = await regions(Math.round(C[id].start * 30) + 15, [band(j)])
    if (b.hash === baseBands[j].hash) good++
    detail.push(b.lit)
  }
  ok(good === 5, `кадр на start_i + 15 к равен кадру исходного клипа на 2 с + 15 к до байта: ${good}/5`)
  const [late] = await regions(75, [band(0)])
  ok(late.hash !== baseBands[0].hash, 'проверка с зубами: на 2,5 с нижний клип ещё не начался, полоса другая')
}

section('Правый край: начала стоят, ключи на месте')
await scene({ keys: true })
await select(TOP_DOWN)
await ladder('c0', 2 * P, { where: 'end' })
C = await byId()
ok(TOP_DOWN.every((id) => C[id].start === 2) && same(TOP_DOWN.map((id) => +(C[id].start + C[id].duration).toFixed(6)), [5, 5.5, 6, 6.5, 7]), `концы лесенкой: ${fmt(C, TOP_DOWN)}`)
ok(same((await regions(75, [0, 1, 2, 3, 4].map(band))).map((b) => b.hash), baseBands.map((b) => b.hash)), 'кадр с ключами не изменился до байта')

section('Видео: левый край, тот же первый кадр; правый край до конца исходника')
await reset()
await importFile(page, fix.video, 1)
await ev(() => (window.__l2video = window.__editor.getState().clips.find((c) => c.kind === 'video')))
const videoScene = async (extra = {}) => {
  await ev((extra) => {
    const S = window.__editor, s = S.getState()
    const v = window.__l2video
    const all = [0, 1, 2].map((i) => ({ ...v, id: `v${i}`, track: `tv${i}`, name: `Видео ${i + 1}`, start: 2, srcIn: 1, duration: 2, muted: true, props: { ...v.props, position: { v: [160 + 320 * i, 270, 0], keys: [] } }, ...(extra[i] ?? {}) }))
    all.push(window.__project.newShapeClip(s.project, 0, { id: 'long', track: 'tl', duration: 40 }, { position: [480, 530, 0], size: [8, 8, 0] }))
    S.setState({ clips: all, selection: ['v2', 'v1', 'v0'], subjects: [] })
    window.__history.resetHistory()
  }, extra)
  await settle()
}
await videoScene()
const col = (i) => ({ x0: 160 + 320 * i - 150, x1: 160 + 320 * i + 150, y0: 0, y1: 540 })
const firstFrames = await regions(60, [0, 1, 2].map(col))
ok(firstFrames.every((b) => b.lit > 20000), `три видео рядом видны: ${firstFrames.map((b) => b.lit).join(', ')}`)
await ladder('v0', P, { where: 'start' })
C = await byId()
ok(same(starts(C, ['v2', 'v1', 'v0']), [2, 2.5, 3]) && ['v0', 'v1', 'v2'].every((id) => C[id].srcIn === 1 && Math.abs(C[id].start + C[id].duration - 4) < 1e-9), `видео: начала 2/2,5/3, srcIn 1, концы на 4 с: ${fmt(C, ['v2', 'v1', 'v0'])}`)
{
  let good = 0
  for (const i of [0, 1, 2]) {
    const [b] = await regions(Math.round(C[`v${i}`].start * 30), [col(i)])
    if (b.hash === firstFrames[i].hash) good++
  }
  ok(good === 3, `первый кадр каждого видео тот же до байта: ${good}/3`)
}
await videoScene()
const asset = await ev(() => {
  const s = window.__editor.getState(), c = s.clips.find((x) => x.id === 'v0'), a = s.assets[c.assetId]
  const [start, end] = window.__project.clipFrameRange(c, a)
  window.__editor.setState({ subjects: [{ id: 'subject', clipId: 'v0', assetId: c.assetId, name: 'Объект', kind: 'tracked', color: '#ff5577', start, end, keyframes: [], anchor: -1, detail: false, edge: 0, enabled: true }] })
  window.__history.resetHistory()
  return { duration: a.duration, start, end }
})
await ladder('v0', 400, { where: 'end', held: true })
H = await hint()
await release()
C = await byId()
const range = await ev(() => {
  const s = window.__editor.getState(), c = s.clips.find((x) => x.id === 'v0')
  return { subject: [s.subjects[0].start, s.subjects[0].end], want: window.__project.clipFrameRange(c, s.assets[c.assetId]) }
})
ok(Math.abs(C.v0.duration - 5) < 1e-9 && Math.abs(C.v1.duration - 3.5) < 1e-9 && C.v2.duration === 2 && C.v0.srcIn + C.v0.duration <= asset.duration + 1e-6, `правый край упёрся в конец исходника (${asset.duration.toFixed(3)} с): ${fmt(C, ['v2', 'v1', 'v0'])}`)
ok(H === '+1,50 с · 3,00 с · 3L · предел', `подсказка о пределе: ${H}`)
ok(same(range.subject, range.want) && range.subject[1] > asset.end, `отрезок объекта выреза обновился: ${range.subject} (было ${asset.start},${asset.end})`)

section('Прибавка и ровная лесенка')
await scene({ starts: [1, 2.5, 2, 4, 3] })
await select(TOP_DOWN)
let before = await clips()
{
  const p = await point('c0')
  await holdKeys()
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await page.mouse.move(p.x + 2, p.y)
  const still = same(await clips(), before)
  await page.mouse.move(p.x + 4 * P, p.y, { steps: 10 })
  H = await hint()
  await release()
  ok(still, 'при нажатии и малом движении никто не прыгнул')
}
C = await byId()
ok(same(starts(C, TOP_DOWN), [3, 5, 4, 5.5, 5]), `вразброс: к каждому прибавлено номер × шаг: ${fmt(C, TOP_DOWN)}`)
ok(H === '+1,00 с · 4,00 с · 5L', `вразброс подсказка показывает прибавку: ${H}`)
await scene({ starts: [6, 5, 4, 3, 2] })
await select(TOP_DOWN)
await ladder('c0', 2 * P, { held: true })
H = await hint()
await release()
C = await byId()
ok(same(starts(C, TOP_DOWN), [2, 3.5, 5, 6.5, 8]), `готовая лесенка стала шире: ${fmt(C, TOP_DOWN)}`)
ok(H === '+1,50 с · 6,00 с · 5L', `готовая лесенка: итоговый шаг: ${H}`)
await scene({ starts: [1, 2.5, 2, 4, 3] })
await select(TOP_DOWN)
before = await json()
{
  const p = await point('c0')
  await holdKeys()
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await page.mouse.move(p.x + 5 * P, p.y, { steps: 8 })
  const moved = (await json()) !== before
  await page.mouse.move(p.x, p.y, { steps: 8 })
  await release()
  ok(moved && (await json()) === before && !(await ev(() => window.__editor.getState().canUndo)), 'туда и обратно к нулю: клипы как были до байта, шага отмены нет')
}

section('Предел')
await scene()
await select(TOP_DOWN)
await ladder('c0', -400, { held: true })
H = await hint()
await release()
C = await byId()
ok(same(starts(C, TOP_DOWN), [2, 1.5, 1, 0.5, 0]), `влево от начала ролика: шаг остановился, ступени ровные: ${fmt(C, TOP_DOWN)}`)
ok(H === '−0,50 с · 2,00 с · 5L · предел', `подсказка: ${H}`)
await scene({ dur: 1 })
await select(TOP_DOWN)
await ladder('c0', 400, { where: 'start', held: true })
H = await hint()
await release()
C = await byId()
ok(same(TOP_DOWN.map((id) => Math.round(C[id].duration * 30)), [30, 23, 16, 9, 2]) && TOP_DOWN.every((id) => Math.abs(C[id].start + C[id].duration - 3) < 1e-9), `левый край до кадра: шаг 7 к, длины ${TOP_DOWN.map((id) => Math.round(C[id].duration * 30)).join('/')} к`)
ok(H?.endsWith(' · предел'), `подсказка: ${H}`)
// Папка 0–4,5 с, за ней на её строке сосед с 6 с: дети едут, папка растёт до соседа и не дальше
const folderScene = async ({ gDur = 4.5, neighbor = true, kids = 3 } = {}) => {
  await reset()
  await ev(({ gDur, neighbor, kids }) => {
    const S = window.__editor, p = S.getState().project
    const g = window.__project.newGroupClip(p, 0, { id: 'g', track: 'tg', name: 'Папка', duration: gDur })
    const ks = Array.from({ length: kids }, (_, i) => window.__project.newShapeClip(p, 2, { id: `k${i}`, track: `tk${i}`, parent: 'g', name: `Ребёнок ${i + 1}`, duration: 2 }, { position: [150, 60 + i * 95, 0], size: [70, 70, 0] }))
    const all = [...ks, g]
    if (neighbor) all.push(window.__project.newShapeClip(p, 6, { id: 'n', track: 'tg', name: 'Сосед', duration: 2 }, {}))
    all.push(window.__project.newShapeClip(p, 0, { id: 'long', track: 'tl', duration: 40 }, { position: [480, 530, 0], size: [8, 8, 0] }))
    S.setState({ clips: window.__tracks.normalize(all), rowView: { tg: { mode: 'all' } }, selection: ks.map((k) => k.id) })
    window.__history.resetHistory()
  }, { gDur, neighbor, kids })
  await settle()
}
await folderScene()
await ladder('k2', 600, { held: true })
H = await hint()
await release()
C = await byId()
ok(same(starts(C, ['k0', 'k1', 'k2']), [2, 3, 4]) && Math.abs(C.g.duration - 6) < 1e-9 && C.g.start === 0 && C.n.start === 6 && await validRows(), `ребёнок у края папки: шаг 1 с, папка выросла до соседа: ${fmt(C, ['k0', 'k1', 'k2', 'g', 'n'])}`)
ok(H?.endsWith(' · предел'), `подсказка: ${H}`)

section('Подсказка')
await scene()
await select(TOP_DOWN)
p0 = await ladder('c0', 20 * P, { held: true })
H = await hint()
{
  const hb = await page.locator('[data-tl-hint]').boundingBox()
  ok(H === '+5,00 с · 20,00 с · 5L', `образец по просьбе: ${H}`)
  ok(Math.abs(hb.x + hb.width / 2 - (p0.x + 20 * P)) <= 1 && Math.abs(hb.y - (p0.y - 38)) <= 1, `у мыши: центр ${(hb.x + hb.width / 2).toFixed(1)} при мыши ${(p0.x + 20 * P).toFixed(1)}`)
}
{
  // Подсказка выходит за таймлайн вправо: снимок шире его
  const t = await page.locator('[data-timeline-scroll]').boundingBox()
  await page.screenshot({ path: path.join(OUT, 'v2-l2-hint.png'), clip: { x: t.x, y: t.y - 50, width: 1512 - t.x, height: t.height + 50 } })
}
await release()
await scene({ n: 3 })
await select(['c2', 'c1', 'c0'])
await ladder('c0', -2 * P, { held: true })
H = await hint()
await release()
ok(H === '−1,00 с · 2,00 с · 3L', `три слоя влево: ${H}`)
ok(H && (await hint()) === null, 'после отпускания подсказки нет')

section('Наезды, группа, замок, дети')
await reset()
await ev(() => {
  const S = window.__editor, p = S.getState().project
  const row = ['a', 'b', 'c'].map((id, i) => window.__project.newShapeClip(p, i * 2, { id, track: 't0', name: id.toUpperCase(), duration: 2 }, {}))
  row.push(window.__project.newShapeClip(p, 0, { id: 'long', track: 'tl', duration: 40 }, { size: [8, 8, 0] }))
  S.setState({ clips: window.__tracks.normalize(row), selection: ['a', 'b', 'c'] })
  window.__history.resetHistory()
})
await settle()
const beforeOverlap = await json()
await ladder('c', -3 * P)
C = await byId()
const rowsAfter = new Set(['a', 'b', 'c'].map((id) => C[id].track))
ok(same(starts(C, ['a', 'b', 'c']), [0, 0.5, 1]) && ['a', 'b', 'c'].every((id) => C[id].duration === 2) && await validRows(), `три клипа на одной строке: ничего не потеряно, строки без наезда: ${fmt(C, ['a', 'b', 'c'])}`)
ok(C.a.track === 't0' && rowsAfter.size === 3, `стоящий остался на своей строке, наехавшие ушли на новые: ${[...rowsAfter].join(', ')}`)
await page.keyboard.press('Meta+KeyZ')
await settle()
ok((await json()) === beforeOverlap, 'один ⌘Z возвращает всё до байта, включая строки')

await folderScene({ gDur: 3, neighbor: false, kids: 2 })
await ev(() => {
  const S = window.__editor, p = S.getState().project
  S.setState({ clips: [...S.getState().clips, window.__project.newShapeClip(p, 0, { id: 's', track: 'ts', name: 'Фигура', duration: 3 }, {})], selection: ['s', 'g'] })
  window.__history.resetHistory()
})
await settle()
await ladder('g', P)
C = await byId()
ok(C.g.start === 1 && C.k0.start === 3 && C.k1.start === 3 && C.s.start === 0 && C.g.duration === 3, `папка едет с содержимым: ${fmt(C, ['s', 'g', 'k0', 'k1'])}`)

await scene({ n: 4 })
await ev(() => window.__editor.setState((s) => ({ clips: s.clips.map((c) => (c.id === 'c1' ? { ...c, locked: true } : c)), selection: ['c3', 'c2', 'c1', 'c0'] })))
await ladder('c0', 2 * P, { held: true })
B = await badges()
await release()
C = await byId()
ok(same(starts(C, ['c3', 'c2', 'c1', 'c0']), [2, 3, 2, 4]), `замок на месте, остальные лесенкой без него: ${fmt(C, ['c3', 'c2', 'c1', 'c0'])}`)
ok(same(B, { c0: 3, c2: 2, c3: 1 }), `замок без номера: ${JSON.stringify(B)}`)

// У корректирующего слоя и света нет position: лесенка их только сдвигает
await scene({ n: 1 })
await ev(() => {
  const S = window.__editor, p = S.getState().project
  const adj = window.__project.newAdjustClip(p, 2, { id: 'adj', track: 'tadj', duration: 3 })
  const light = window.__project.newLightClip(p, 2, 'point', { id: 'light', track: 'tlight', duration: 3 })
  S.setState({ clips: window.__tracks.normalize([...S.getState().clips, adj, light]), selection: ['light', 'adj', 'c0'] })
  window.__history.resetHistory()
})
await settle()
await ladder('c0', 2 * P)
C = await byId()
const undoneAdjust = await ev(async () => {
  window.__history.undo()
  return window.__editor.getState().clips.filter((c) => c.id !== 'long').map((c) => c.start).join()
})
ok(same(starts(C, ['light', 'adj', 'c0']), [2, 3, 4]) && undoneAdjust === '2,2,2', `корректирующий слой и свет в лесенке и отмене: ${fmt(C, ['light', 'adj', 'c0'])}, после отмены ${undoneAdjust}`)

await folderScene({ gDur: 3, neighbor: false, kids: 2 })
await ladder('k1', 2 * P)
C = await byId()
ok(C.k0.start === 2 && C.k1.start === 4 && C.g.start === 0 && Math.abs(C.g.duration - 6) < 1e-9, `выделены только дети: папка выросла до 6 с: ${fmt(C, ['g', 'k0', 'k1'])}`)

section('Перезагрузка, экспорт, звук')
// Без длинного клипа: экспорт всего ролика короткий. Концы стоят, длина ролика и масштаб не меняются
await scene({ keys: true, long: 0 })
await select(TOP_DOWN)
P = await pps()
await ladder('c0', 2 * P, { where: 'start' })
ok(same(starts(await byId(), TOP_DOWN), [2, 2.5, 3, 3.5, 4]), 'лесенка для перезагрузки и экспорта: шаг 0,5 с')
const savedClips = canon(await clips())
await ev(async () => {
  await window.__frame.framePixels(105)
  await window.__persist.flush()
})
const savedBands = await regions(105, [0, 1, 2, 3, 4].map(band))
await hookPng(page, 105, path.join(OUT, 'v2-l2-preview.png'))
await page.reload()
await page.waitForFunction(() => !!window.__editor && !!window.__frame)
await page.waitForTimeout(500)
ok(canon(await clips()) === savedClips && same(await regions(105, [0, 1, 2, 3, 4].map(band)), savedBands), 'перезагрузка хранит лесенку и кадр до байта')
const sameExport = await ev(async () => {
  const s = window.__editor.getState(), N = 105
  const proto = Object.getPrototypeOf(window.__comp), render = proto.render
  let data
  proto.render = function (sc) {
    const result = render.call(this, sc)
    if (this !== window.__comp && Math.round(sc.time * s.project.fps) === N) {
      const gl = this.gl
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      data = new Uint8Array(sc.W * sc.H * 4)
      gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, data)
      this.three.resetState()
    }
    return result
  }
  try {
    await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', range: { a: N / s.project.fps, b: (N + 1) / s.project.fps }, onProgress: () => {} }).promise
  } finally {
    proto.render = render
  }
  const reference = (await window.__frame.framePixels(N)).data
  return !!data && data.length === reference.length && data.every((v, i) => v === reference[i])
})
ok(sameExport, 'кадр экспорта до кодирования совпадает с превью до байта')
{
  const file = await exportTo(page, 'v2-l2-export')
  const png = path.join(OUT, 'v2-l2-export-frame.png')
  exportFrame(file, 105, png)
  const psnr = psnrOf(path.join(OUT, 'v2-l2-preview.png'), png)
  ok(psnr > 35, `настоящий H.264 с лесенкой: PSNR ${psnr.toFixed(2)} дБ (кодирование с потерями)`)
}
// Звук: у второго видео звук включён, лесенка сдвигает его на 1 с; начало звука ищется в настоящем файле экспорта
await reset()
await importFile(page, fix.video, 1)
const onsetOf = async (name) => {
  const b64 = await ev(async () => {
    const s = window.__editor.getState()
    const { blob } = await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', range: { a: 0, b: 4 }, onProgress: () => {} }).promise
    const buf = new Uint8Array(await blob.arrayBuffer())
    let bin = ''
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
    return btoa(bin)
  })
  const file = path.join(OUT, `${name}.mp4`)
  ;(await import('node:fs')).writeFileSync(file, Buffer.from(b64, 'base64'))
  const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 64 << 20 })
  const pcm = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4)
  const i = pcm.findIndex((v) => Math.abs(v) > 0.06)
  return i < 0 ? null : i / 48000
}
await ev(() => {
  const S = window.__editor, s = S.getState()
  const v = s.clips.find((c) => c.kind === 'video')
  const all = [0, 1].map((i) => ({ ...v, id: `a${i}`, track: `ta${i}`, start: 1, srcIn: 0, duration: 2, muted: i === 0 }))
  S.setState({ clips: all, selection: ['a0', 'a1'], zoom: 100 })
  window.__history.resetHistory()
})
await settle()
const onset0 = await onsetOf('v2-l2-sound-before')
// При воспроизведении поток звука заводится за 1,2 с до начала клипа: у клипа с 1 с — сразу, с 2 с — только с 0,8 с
const streams = () => ev(async () => {
  const pb = window.__playback
  pb.seek(0)
  pb.play()
  const out = []
  const until = performance.now() + 2600
  while (performance.now() < until) {
    const a = pb.engine?.audio.get('a1')
    out.push([window.__editor.getState().time, a ? a.clip.start : null])
    await new Promise((r) => setTimeout(r, 50))
  }
  pb.pause()
  return out
})
const seen0 = await streams()
P = await pps()
await ladder('a1', P)
C = await byId()
const onset1 = await onsetOf('v2-l2-sound-after')
// Шаг блока AAC 1024 отсчёта не совпадает со сдвигом 48000: начало синуса может отличаться на пару отсчётов
ok(C.a1.start === 2 && onset0 !== null && onset1 !== null && Math.abs(onset1 - onset0 - 1) < 0.003, `звук в экспорте сдвинулся на 1 с: ${onset0?.toFixed(4)} → ${onset1?.toFixed(4)} с`)
{
  const seen = await streams()
  const early0 = seen0.filter(([t]) => t > 0.05 && t < 0.7)
  const early = seen.filter(([t]) => t > 0.05 && t < 0.7)
  const late = seen.filter(([t]) => t > 0.9 && t < 2.4)
  ok(early0.length > 3 && early0.every(([, s]) => s === 1), `воспроизведение до лесенки: поток клипа с 1 с заведён сразу (${early0.length} замеров)`)
  ok(early.length > 3 && late.length > 3 && early.every(([, s]) => s === null) && late.every(([, s]) => s === 2), `после лесенки: до 0,7 с потока нет (${early.length} замеров), с 0,9 с поток с началом 2 с (${late.length} замеров)`)
}

section('Старое не сломано')
await scene({ n: 3, keys: true })
P = await pps()
await select(['c2', 'c1', 'c0'])
before = await clips()
await ladder('c0', 2 * P, { keys: 'alt' })
let after = await clips()
ok(after.length === before.length + 1 && before.every((c) => same(c, after.find((x) => x.id === c.id))), '⌥ без ⌘: копия, исходные на месте')
await scene({ n: 3, keys: true })
await select(['c2', 'c1', 'c0'])
before = await clips()
await ladder('c0', P, { where: 'start', keys: false })
C = await byId()
// Просьба 2026-11-14: обычный край правит всё выделение одинаково, ⌥⌘ по-прежнему делает лесенку.
ok(await selection() === 'c2,c1,c0' && ['c2', 'c1', 'c0'].every(id => C[id].start === 3 && C[id].duration === 2 && C[id].animIn === 30 && same(C[id].props, before.find(c => c.id === id).props)) && same(C.long, before.find(c => c.id === 'long')), 'край без клавиш: общая обрезка трёх, ключи на месте; невыделенный слой прежний')
await scene({ n: 3 })
await select(['c0'])
before = await clips()
await ladder('c0', P)
after = await clips()
ok(after.length === before.length + 1, `один выделенный с ⌥⌘: обычное поведение (⌥ — копия): ${before.length} → ${after.length}`)
await scene({ n: 3 })
await select(['c0'])
await ladder('c0', P, { where: 'end' })
C = await byId()
ok(C.c0.start === 2 && C.c0.duration === 4 && (await clips()).length === 4, `один выделенный с ⌥⌘ за край: обычная обрезка (${C.c0.duration} с)`)

section('Курсор и ⌘A')
await scene()
await select(['c1', 'c0'])
{
  const p = await point('c0')
  await page.mouse.move(p.x, p.y)
  const cursor = (id) => ev((id) => getComputedStyle(document.querySelector(`[data-clip="${id}"]`)).cursor, id)
  const plain = await cursor('c0')
  await holdKeys()
  await page.waitForTimeout(50)
  const held = [await cursor('c0'), await cursor('c2')]
  await freeKeys()
  await page.waitForTimeout(50)
  ok(plain === 'grab' && held[0] === 'ew-resize' && held[1] === 'grab' && (await cursor('c0')) === 'grab', `⌥⌘ над выделенным — курсор лесенки: ${plain} → ${held.join('/')} → ${await cursor('c0')}`)
}
await ev(() => window.__editor.setState((s) => ({ clips: s.clips.map((c) => (c.id === 'c2' ? { ...c, locked: true } : c)), selection: [] })))
await ev(() => document.activeElement?.blur())
await page.keyboard.press('Meta+KeyA')
ok(await selection() === 'long,c4,c3,c1,c0', `⌘A: все незаблокированные сверху вниз: ${await selection()}`)

section('[ и ]: начало и конец на плейхед (просьба 2026-11-09)')
await scene({ n: 4, starts: [1, 2, 3.5, 3], dur: 1 })
await ev(() => {
  const S = window.__editor
  // c3 на одной строке с c0: после [ они сойдутся, наехавший уйдёт на новую строку
  S.setState((s) => ({ clips: window.__tracks.normalize(s.clips.map((c) => (c.id === 'c3' ? { ...c, track: 't0' } : c.id === 'c2' ? { ...c, locked: true } : c))), selection: ['c0', 'c1', 'c2', 'c3'] }))
  window.__history.resetHistory()
  window.__playback.seek(2.51)
})
await settle()
before = await json()
await ev(() => document.activeElement?.blur())
await page.keyboard.press('BracketLeft')
await settle()
C = await byId()
ok(C.c0.start === 2.5 && C.c1.start === 2.5 && C.c3.start === 2.5 && C.c2.start === 3.5 && TOP_DOWN.slice(1).every((id) => C[id].duration === 1) && await validRows(), `[: начала всех выделенных на кадре плейхеда 2,50 с, замок на месте: ${fmt(C, ['c0', 'c1', 'c2', 'c3'])}`)
ok(C.c0.track !== C.c3.track, `сошедшиеся на одной строке разошлись по строкам: ${C.c0.track} / ${C.c3.track}`)
await page.keyboard.press('Meta+KeyZ')
await settle()
ok((await json()) === before, '[ отменяется одним ⌘Z до байта')
await page.keyboard.press('BracketRight')
await settle()
C = await byId()
ok(['c0', 'c1', 'c3'].every((id) => Math.abs(C[id].start + C[id].duration - (2.5 + 1 / 30)) < 1e-9) && C.c2.start === 3.5 && await validRows(), `]: кадр плейхеда — последний кадр каждого: концы ${['c0', 'c1', 'c3'].map((id) => (C[id].start + C[id].duration).toFixed(4)).join(', ')}`)
await ev(() => window.__editor.setState({ selection: [] }))
await page.keyboard.press('BracketLeft')
ok(await ev(() => window.__editor.getState().notice?.text) === 'Выдели слои, которые поставить на плейхед', 'без выделения — подсказка')

section('Глазами')
// Панель таймлайна выше: все 8 строк видны, нижний клип можно схватить
await ev(() => localStorage.setItem('studiox-timeline-h', '560'))
await page.reload()
await page.waitForFunction(() => !!window.__editor && !!window.__frame)
await page.waitForTimeout(500)
await reset({ zoom: 60 })
await ev(() => {
  const S = window.__editor, p = S.getState().project
  const all = Array.from({ length: 8 }, (_, i) => window.__project.newShapeClip(p, 1, { id: `s${i}`, track: `ts${i}`, name: `Строка ${8 - i}`, duration: 4 }, {}))
  S.setState({ clips: all, selection: all.map((c) => c.id).reverse() })
})
await settle()
P = await pps()
await ladder('s0', 7 * 0.4 * P, { where: 'start', held: true })
B = await badges()
H = await hint()
ok(Object.keys(B).length === 8 && B.s0 === 8 && B.s7 === 1 && H === '+0,40 с · 2,80 с · 8L', `8 слоёв: номера ${Object.values(B).join('')}, ${H}`)
await shot('v2-l2-eight', true)
{
  const b = await box('s0')
  const t = await page.locator('[data-timeline-scroll]').boundingBox()
  await page.screenshot({ path: path.join(OUT, 'v2-l2-closeup.png'), clip: { x: t.x + 300, y: b.y - 260, width: 460, height: 300 } })
}
await release()
// Каскад: 6 строк текста, у каждой ключи появления; левый край лесенкой
await reset()
await ev(() => {
  const S = window.__editor, p = S.getState().project
  const words = ['Монтаж', 'по', 'кадрам', 'лесенкой', 'одним', 'движением']
  // Первое слово — верхняя строка таймлайна и верх кадра: каскад сверху вниз
  const all = words.map((w, i) => {
    const c = window.__project.newTextClip(p, 0.5, { id: `w${i}`, track: `tw${i}`, name: w, text: w, duration: 3 }, { fontSize: 60 })
    c.props.opacity = { v: 1, keys: [{ id: `o${i}a`, f: 0, v: 0, ease: { kind: 'linear' } }, { id: `o${i}b`, f: 12, v: 1, ease: { kind: 'linear' } }] }
    c.props.position = { v: [480, 60 + i * 84, 0], keys: [{ id: `p${i}a`, f: 0, v: [400, 60 + i * 84, 0], ease: { kind: 'fn', fn: 'outCubic' } }, { id: `p${i}b`, f: 12, v: [480, 60 + i * 84, 0], ease: { kind: 'linear' } }] }
    return c
  })
  S.setState({ clips: window.__tracks.normalize([...all].reverse()), selection: all.map((c) => c.id), zoom: 120 })
})
await settle()
P = await pps()
await ladder('w5', 5 * 0.2 * P, { where: 'start' })
C = await byId()
ok(same(['w0', 'w1', 'w2', 'w3', 'w4', 'w5'].map((id) => +C[id].start.toFixed(6)), [0.5, 0.7, 0.9, 1.1, 1.3, 1.5]), `каскад: шаг 0,2 с сверху вниз: ${fmt(C, ['w0', 'w1', 'w2', 'w3', 'w4', 'w5'])}`)
await shot('v2-l2-cascade-tl', true)
for (const f of [22, 32, 42, 60]) await hookPng(page, f, path.join(OUT, `v2-l2-cascade-${f}.png`))
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...[22, 32, 42, 60].flatMap((f) => ['-i', path.join(OUT, `v2-l2-cascade-${f}.png`)]), '-filter_complex', 'hstack=inputs=4,scale=1920:-1', path.join(OUT, 'v2-l2-cascade.png')])

ok(errors.length === 0, 'нет ошибок консоли')
await app.close()
finish()
