// Этап 00b: размытие и след. Значения по умолчанию, миграция настроек, форма следа по формуле, остановка, края окна, дуга, непрозрачность, экспорт.
import fs from 'node:fs'
import path from 'node:path'
import { finish, hookPng, near, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const dir = path.join(OUT, 'v2-00b')
fs.mkdirSync(dir, { recursive: true })
const wait = (ms = 90) => page.waitForTimeout(ms)

const reset = (p = {}, size = [1920, 1080], background = '#000000') =>
  ev(({ p, size, background }) => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], rowView: {}, sectionOpen: {}, selection: [], keySelection: new Set(), graphOpen: false, graphFocus: null, range: null })
    S.getState().setProject({ width: size[0], height: size[1], fps: 30, background, motionBlur: true, shutterAngle: 360, trailFrames: 4, trailGain: 1, ...p })
    window.__playback.seek(0)
  }, { p, size, background })
const shape = (name, vals = {}, extra = {}) =>
  ev(({ name, vals, extra }) => {
    const S = window.__editor
    S.getState().addClip(window.__project.newShapeClip(S.getState().project, extra.start ?? 0, { name, duration: 6, motionBlur: true, ...extra }, { radius: 0, fill: [1, 1, 1, 1], ...vals }))
    return S.getState().selection.at(-1)
  }, { name, vals, extra })
const keys = (id, path, list) =>
  ev(({ id, path, list }) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    list.forEach(([f, v], i) => {
      window.__playback.seek(c.start + f / 30 + 1e-4)
      if (i === 0) window.__keys.toggleAnim(id, path)
      window.__keys.writeProp(id, path, v)
    })
    window.__playback.seek(0)
    S.getState().select(null)
  }, { id, path, list })
const holdKey = (id, index) =>
  ev(({ id, index }) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    S.setState({ keySelection: new Set([c.props.position.keys[index].id]) })
    window.__keys.setKeyType('hold')
    S.setState({ keySelection: new Set(), selection: [] })
  }, { id, index })
const project = async (p) => {
  await ev((p) => window.__editor.getState().setProject(p), p)
  await wait(50)
}
const setBlur = (id, on) => ev(({ id, on }) => window.__editor.getState().updateClip(id, { motionBlur: on }), { id, on })
const row = (n, y, rows = 1, ch = 0) =>
  ev(async ({ n, y, rows, ch }) => {
    const { data, W, H } = await window.__frame.framePixels(n)
    const out = new Array(W).fill(0)
    for (let r = 0; r < rows; r++) {
      const base = (H - 1 - (y + r)) * W * 4
      for (let x = 0; x < W; x++) out[x] += data[base + x * 4 + ch] / rows
    }
    return out
  }, { n, y, rows, ch })
const pixels = (n, list) =>
  ev(async ({ n, list }) => {
    const { data, W, H } = await window.__frame.framePixels(n)
    return list.map(([x, y]) => data[((H - 1 - Math.round(y)) * W + Math.round(x)) * 4])
  }, { n, list })
const snap = (name, frames) =>
  ev(async ({ name, frames }) => {
    window.__snaps ??= {}
    const out = {}
    for (const n of frames) out[n] = (await window.__frame.framePixels(n)).data.slice()
    window.__snaps[name] = out
  }, { name, frames })
const diff = (name, frames) =>
  ev(async ({ name, frames }) => {
    let cnt = 0
    let max = 0
    for (const n of frames) {
      const a = window.__snaps[name][n]
      const b = (await window.__frame.framePixels(n)).data
      for (let i = 0; i < a.length; i++) {
        const d = Math.abs(a[i] - b[i])
        if (d) cnt++
        if (d > max) max = d
      }
    }
    return { cnt, max }
  }, { name, frames })
const planAt = (id, t) =>
  ev(({ id, t }) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === id)
    const p = window.__mb.blurPlan({ clips: s.clips, clip: c, project: s.project, W: s.project.width, H: s.project.height, t, rect: { x0: -150, y0: -200, x1: 150, y1: 200 } })
    return p && { keys: p.keys, trailKeys: p.trailKeys, now: p.now, tau: p.tau }
  }, { id, t })
const field = (k) => page.locator(`[data-motion="${k}"] [data-numfield]`)
const type = async (k, text) => {
  await field(k).focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
  await wait(60)
}

/** Вес следа по возрасту, как в шейдере. */
const FALL = 2.5
const END = Math.exp(-FALL)
const fade = (age) => (Math.exp(-FALL * age) - END) / (1 - END)
/** Прямоугольник шириной W и центром center(s) на кадре s: что должно быть в столбце x. Размытие и след отдельно, итог — объект поверх следа. */
const idealRow = ({ x, center, W, A, T, gain = 1 }) => {
  const px = x + 0.5
  const inside = (s) => Math.abs(px - center(s)) <= W / 2
  const N = 1600
  let cover = 0
  for (let i = 0; i < N; i++) if (inside(-A / 2 + (A * (i + 0.5)) / N)) cover++
  cover /= N
  let tail = 0
  for (let i = 0; i < N; i++) {
    const age = (i + 0.5) / N
    if (inside(-A / 2 - age * T)) tail += fade(age) / N
  }
  const density = (gain * T) / Math.max(A, 1)
  return 255 * (cover + (1 - Math.exp(-tail * density)) * (1 - cover))
}
const worstAgainst = (r, from, to, f) => {
  let worst = 0
  let at = -1
  for (let x = from; x < to; x++) {
    const e = Math.abs(r[x] - f(x))
    if (e > worst) {
      worst = e
      at = x
    }
  }
  return { worst, at }
}

// ---------------------------------------------------------------------------------------------
section('Значения по умолчанию и поля в инспекторе')
{
  const d = await ev(() => window.__editor.getState().project)
  ok(d.shutterAngle === 360 && d.trailFrames === 4 && d.trailGain === 1, `по умолчанию: размытие ${d.shutterAngle}°, след ${d.trailFrames} к, яркость ${d.trailGain}`)
  ok(!('shutterPhase' in d), 'фазы в проекте нет')
  await ev(() => window.__editor.getState().select(null))
  await page.locator('[data-section="Размытие в движении"] button').first().click()
  await wait(120)
  ok((await field('blur').innerText()) === '100%', 'размытие в процентах: 100%')
  ok((await field('trail').innerText()) === '4 к', 'след в кадрах: 4 к')
  ok((await field('gain').innerText()) === '100%', 'яркость следа: 100%')
  ok((await page.locator('[data-shutter]').count()) === 0, 'полей угла и фазы больше нет')
  await shot('v2-00b-panel')
  await type('blur', '150')
  ok(near((await ev(() => window.__editor.getState().project.shutterAngle)), 540, 1e-6), 'ввод 150% — полтора кадра')
  await type('blur', '999')
  ok((await ev(() => window.__editor.getState().project.shutterAngle)) === 1440, 'предел размытия 400%')
  await type('trail', '99')
  ok((await ev(() => window.__editor.getState().project.trailFrames)) === 12, 'предел следа 12 кадров')
  await type('trail', '2.6')
  ok((await ev(() => window.__editor.getState().project.trailFrames)) === 3, 'след — целое число кадров')
  await type('gain', '150')
  ok(near((await ev(() => window.__editor.getState().project.trailGain)), 1.5, 1e-6), 'яркость 150%')
  await type('trail', '0')
  ok((await page.locator('[data-motion="gain"]').count()) === 0, 'без следа строки яркости нет')
  await shot('v2-00b-panel-no-trail')
  await type('trail', '4')
  await type('gain', '100')
  await type('blur', '100')
  await page.keyboard.press('Escape')
}

// ---------------------------------------------------------------------------------------------
section('Сохранённые настройки: прежние угол и фаза не перебивают новые значения')
{
  // Настройки прошлых версий читаются, только пока нет автосохранения
  await ev(() => window.__persist.wipe())
  await ev(() => {
    localStorage.setItem('studiox-settings', JSON.stringify({ version: 4, state: { project: { width: 720, height: 1280, fps: 25, background: '#112233', motionBlur: false, shutterAngle: 180, shutterPhase: -90 }, labelWidth: 210 } }))
  })
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__frame)
  await wait(300)
  const p = await ev(() => window.__editor.getState().project)
  ok(p.shutterAngle === 360 && p.trailFrames === 4 && p.trailGain === 1, `размытие и след сброшены: ${p.shutterAngle}°, ${p.trailFrames} к`)
  ok(!('shutterPhase' in p), 'фаза убрана')
  ok(p.width === 720 && p.height === 1280 && p.fps === 25 && p.background === '#112233' && p.motionBlur === false, 'остальные настройки проекта на месте')
  await reset()
  await wait(120)
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__frame)
  await wait(300)
  const q = await ev(() => window.__editor.getState().project)
  ok(q.width === 1920 && q.shutterAngle === 360 && q.motionBlur === true, 'дальше проект живёт в автосохранении и читается как есть')
}

// ---------------------------------------------------------------------------------------------
section('След 0: прежняя физика')
{
  await reset({ trailFrames: 0 })
  // 30 пикселей за кадр. Прямоугольник 300 шириной, на кадре 15 центр в 960
  const id = await shape('Едет', { size: [300, 400, 0], position: [960, 540, 0] })
  await keys(id, 'position', [[0, [510, 540, 0]], [30, [1410, 540, 0]]])
  await wait()
  const center = (s) => 960 + 30 * s
  for (const [angle, A] of [[180, 0.5], [360, 1], [1440, 4]]) {
    await project({ shutterAngle: angle })
    const r = await row(15, 400, 120)
    const w = worstAgainst(r, 600, 1300, (x) => idealRow({ x, center, W: 300, A, T: 0 }))
    ok(w.worst < 6, `${angle}°: профиль как у честной выдержки: отличие ${w.worst.toFixed(1)} уровня на ${w.at}`)
  }
  await project({ shutterAngle: 360 })
  const p0 = await planAt(id, 0.5)
  ok(p0.trailKeys === 0 && p0.keys === 2 && p0.now === 1, `прямая без следа: ключи ${p0.keys}, как раньше`)
  await snap('t0', [15])
  await project({ trailFrames: 4, trailGain: 0 })
  ok((await diff('t0', [15])).cnt === 0, 'яркость 0: как без следа, до байта')
}

// ---------------------------------------------------------------------------------------------
section('След: форма, позади и впереди, объект не тускнеет')
{
  await reset()
  const id = await shape('Едет', { size: [300, 400, 0], position: [960, 540, 0] })
  await keys(id, 'position', [[0, [510, 540, 0]], [30, [1410, 540, 0]]])
  await wait()
  const center = (s) => 960 + 30 * s
  // Объект на кадре 15: 810..1110, размытие на ±15, след ещё 120 назад
  const r = await row(15, 400, 120)
  const w = worstAgainst(r, 600, 1300, (x) => idealRow({ x, center, W: 300, A: 1, T: 4 }))
  ok(w.worst < 6, `весь профиль по формуле: отличие ${w.worst.toFixed(1)} уровня на ${w.at}`)
  ok(r[780] > 100, `позади объекта не пусто: ${r[780].toFixed(0)}`)
  ok(r[700] > 1 && r[700] < r[740] && r[740] < r[780], `затухает назад: ${r[780].toFixed(0)}, ${r[740].toFixed(0)}, ${r[700].toFixed(0)}`)
  let rises = 0
  for (let x = 676; x < 800; x++) if (r[x] + 1 < r[x - 1]) rises++
  ok(rises === 0, `без ступеней и провалов: нарушений монотонности ${rises}`)
  ok(r[660] === 0, `за длиной следа пусто: ${r[660]}`)
  ok(r[1130] === 0 && r[1300] === 0, 'впереди объекта пусто')
  ok(Math.min(...r.slice(830, 1090)) >= 254.5, `середина объекта непрозрачна: ${Math.min(...r.slice(830, 1090)).toFixed(1)}`)
  await project({ trailFrames: 0 })
  const r0 = await row(15, 400, 120)
  let front = 0
  for (let x = 830; x < 1140; x++) front = Math.max(front, Math.abs(r[x] - r0[x]))
  ok(front <= 1, `перед и середина объекта со следом и без него те же: ${front.toFixed(1)} уровня`)
  let lost = 0
  for (let x = 600; x < 830; x++) if (r[x] + 1 < r0[x]) lost++
  ok(lost === 0, `след только добавляет: столбцов темнее ${lost}`)
  // Яркость
  await project({ trailFrames: 4, trailGain: 2 })
  const r2 = await row(15, 400, 120)
  const w2 = worstAgainst(r2, 600, 1300, (x) => idealRow({ x, center, W: 300, A: 1, T: 4, gain: 2 }))
  ok(w2.worst < 6, `яркость 200% по формуле: ${w2.worst.toFixed(1)}`)
  ok(r2[780] > r[780] && r2[780] < 255, `ярче, но альфа не выходит за единицу: ${r[780].toFixed(0)} → ${r2[780].toFixed(0)}`)
  // Размытие 0: объект резкий, след остаётся
  await project({ trailGain: 1, shutterAngle: 0 })
  const r3 = await row(15, 400, 120)
  // Пиксель самого края сглажен, с идеальной ступенькой его не сравнить
  const w3 = [worstAgainst(r3, 600, 808, (x) => idealRow({ x, center, W: 300, A: 0, T: 4 })), worstAgainst(r3, 812, 1108, (x) => idealRow({ x, center, W: 300, A: 0, T: 4 }))]
  ok(w3[0].worst < 6 && w3[1].worst < 6, `размытие 0: резкий объект и след: ${w3[0].worst.toFixed(1)} и ${w3[1].worst.toFixed(1)} уровня`)
  ok(r3[1108] === 255 && r3[1112] === 0, `передний край резкий: ${r3[1108]}, ${r3[1112]}`)
  ok(r3[790] > 60, `след при этом есть: ${r3[790].toFixed(0)}`)
  // Большое размытие: след не плотнее самого смаза
  await project({ shutterAngle: 1440 })
  const r4 = await row(15, 400, 120)
  const w4 = worstAgainst(r4, 500, 1300, (x) => idealRow({ x, center, W: 300, A: 4, T: 4 }))
  ok(w4.worst < 6, `размытие 400% и след по формуле: ${w4.worst.toFixed(1)}`)
  await project({ shutterAngle: 360 })
  // Прозрачный фон: цвет премультиплирован, альфа в пределах
  await project({ background: 'transparent', trailGain: 2, trailFrames: 12 })
  await wait()
  const [cr, ca] = await Promise.all([row(15, 400, 1, 0), row(15, 400, 1, 3)])
  let over = 0
  for (let x = 0; x < cr.length; x++) if (cr[x] > ca[x] + 1) over++
  ok(over === 0, `на прозрачном фоне цвет не больше альфы: нарушений ${over}`)
  ok(ca[600] > 0 && ca[600] < 255, `альфа следа: ${ca[600]}`)
}

// ---------------------------------------------------------------------------------------------
section('Объект остановился: след догоняет его за длину следа')
{
  await reset()
  const id = await shape('Стоп', { size: [300, 400, 0] })
  await keys(id, 'position', [[0, [510, 540, 0]], [30, [1410, 540, 0]]])
  await wait()
  /** Докуда назад тянется след: крайний столбец левее покоящегося объекта с заметной яркостью. */
  const reach = (r) => {
    for (let x = 0; x < 1260; x++) if (r[x] > 2) return x
    return 1260
  }
  const reaches = []
  for (const f of [31, 32, 33, 34, 35]) reaches.push(reach(await row(f, 400, 60)))
  ok(reaches[0] < reaches[1] && reaches[1] < reaches[2] && reaches[2] < reaches[3], `хвост сокращается покадрово: ${reaches.join(', ')}`)
  ok(reaches[4] === 1260, `на кадре 35 следа нет: ${reaches[4]}`)
  ok((await planAt(id, 34 / 30)) !== null && (await planAt(id, 35 / 30 + 0.001)) === null, 'план смаза есть, пока хвост в пути, потом нет')
  await snap('stopped', [35, 40])
  await setBlur(id, false)
  await wait()
  const d = await diff('stopped', [35, 40])
  ok(d.cnt === 0, `после этого кадр как без размытия, до байта: отличий ${d.cnt}`)
}

// ---------------------------------------------------------------------------------------------
section('Края окна: первый кадр и ключ удержания без хвоста')
{
  await reset()
  const id = await shape('С начала', { size: [300, 400, 0] }, { start: 1 })
  await keys(id, 'position', [[0, [510, 540, 0]], [30, [1410, 540, 0]]])
  await wait()
  await snap('with', [30, 32])
  await project({ trailFrames: 0 })
  const d0 = await diff('with', [30])
  ok(d0.cnt === 0, `первый кадр клипа: следа нет, отличий от кадра без следа ${d0.cnt}`)
  const dNext = await diff('with', [32])
  ok(dNext.cnt > 0, 'а на следующих он появляется')
  await project({ trailFrames: 4 })
  // Кадр 32 клипа — второй от начала: хвост не длиннее пройденного. Левый край слоя в начале — 360
  const r = await row(32, 400, 60)
  ok(Math.max(...r.slice(0, 356)) === 0, 'хвост не тянется раньше начала клипа')
  ok(r[370] > 0, `и доходит до начальной точки: ${r[370].toFixed(0)}`)
  // Форма хвоста не плывёт от обрезки: у стыка значение то же, что и при полном окне
  const near2 = r[410]
  const full = (await row(37, 400, 60))[410 + 150]
  ok(near2 <= full + 1, `обрезанный хвост слабее полного, форма та же: ${near2.toFixed(0)} и ${full.toFixed(0)}`)
  // Скачок
  await reset()
  const h = await shape('Скачок', { size: [300, 200, 0] })
  await keys(h, 'position', [[0, [400, 540, 0]], [15, [1400, 540, 0]]])
  await holdKey(h, 0)
  await wait()
  await snap('hold', [14, 15, 16, 18])
  await setBlur(h, false)
  await wait()
  const dh = await diff('hold', [14, 15, 16, 18])
  ok(dh.cnt === 0, `Hold: через скачок следа нет: отличий ${dh.cnt}`)
  // Движение, потом скачок: после него хвоста нет, до него есть
  await reset()
  const hh = await shape('До и после', { size: [300, 200, 0] })
  await keys(hh, 'position', [[0, [300, 540, 0]], [20, [900, 540, 0]], [21, [1500, 540, 0]], [40, [1600, 540, 0]]])
  await holdKey(hh, 1)
  await wait()
  const before = await row(19, 500, 40)
  ok(before[640] > 0, `перед скачком хвост есть: ${before[640].toFixed(0)}`)
  const after = await row(22, 500, 40)
  ok(Math.max(...after.slice(0, 1340)) === 0, 'после скачка хвоста через него нет')
}

// ---------------------------------------------------------------------------------------------
section('Поворот: хвост идёт дугой')
{
  await reset()
  // Орбита вокруг (960, 540) радиусом 300: 24° за кадр, на кадре 15 объект слева от центра. Назад по времени — вниз по дуге
  const id = await shape('Орбита', { size: [60, 60, 0], radius: 30, position: [960, 540, 0], anchor: [300, 0, 0] })
  await keys(id, 'rotation', [[0, [0, 0, 0]], [30, [0, 0, 720]]])
  await wait()
  const onArc = (deg) => [960 - 300 * Math.cos((deg * Math.PI) / 180), 540 + 300 * Math.sin((deg * Math.PI) / 180)]
  const [a0, a1, a2, a3] = await pixels(15, [onArc(0), onArc(30), onArc(60), onArc(90)])
  // Объект 60 пикселей проходит за кадр 125: в своём пикселе он бывает меньше половины выдержки
  ok(near(a0, (255 * 60) / ((24 * Math.PI * 300) / 180), 6), `объект на месте, плотность как у размытия: ${a0}`)
  ok(a0 > a1, `хвост не ярче объекта: ${a0} и ${a1}`)
  ok(a1 > a2 && a2 > a3 && a3 > 0, `вдоль дуги хвост затухает: ${a1}, ${a2}, ${a3}`)
  const [chord] = await pixels(15, [[(onArc(12)[0] + onArc(108)[0]) / 2, (onArc(12)[1] + onArc(108)[1]) / 2]])
  ok(chord === 0, `на хорде пусто: ${chord}`)
  const [ahead] = await pixels(15, [onArc(-40)])
  ok(ahead === 0, `впереди по дуге пусто: ${ahead}`)
  const plan = await planAt(id, 0.5)
  ok(plan.trailKeys >= 8, `кривому пути хватает ключей: ${plan.trailKeys}`)
  const arc = await ev(async () => {
    const { data, W, H } = await window.__frame.framePixels(15)
    const out = []
    for (let a = 16; a < 112; a += 0.25) {
      const x = Math.round(960 - 300 * Math.cos((a * Math.PI) / 180))
      const y = Math.round(540 + 300 * Math.sin((a * Math.PI) / 180))
      out.push(data[((H - 1 - y) * W + x) * 4])
    }
    return out
  })
  let jump = 0
  for (let i = 1; i < arc.length; i++) jump = Math.max(jump, Math.abs(arc[i] - arc[i - 1]))
  ok(jump <= 6, `по дуге без рёбер от ключей: наибольший скачок ${jump} уровней`)
  await shot('v2-00b-orbit')
  // Очень быстро и длинно: не хватает сэмплов, но и пропусков нет
  await reset({ trailFrames: 12 })
  const top = await shape('Волчок', { size: [800, 60, 0], position: [960, 540, 0] })
  await keys(top, 'rotation', [[0, [0, 0, 0]], [30, [0, 0, 1800]]])
  await wait()
  const plan2 = await planAt(top, 0.5)
  ok(plan2.keys === 49 && plan2.trailKeys === 32, `самый кривой путь занимает все ключи: ${plan2.keys}`)
  const [p1, p2] = await pixels(15, [[960, 540 - 340], [960, 540 + 340]])
  ok(p1 > 0 && p2 > 0, `720° дуги закрашены: ${p1}, ${p2}`)
}

// ---------------------------------------------------------------------------------------------
section('Гребёнки и шума нет')
{
  await reset()
  await ev(() => window.__editor.getState().addText({ text: 'IIIIIIIIIIII', duration: 6, motionBlur: true }, { fontSize: 200, position: [960, 540, 0] }))
  const t = await ev(() => window.__editor.getState().selection.at(-1))
  await keys(t, 'position', [[0, [260, 540, 0]], [30, [1660, 540, 0]]])
  await wait(150)
  const lines = await row(15, 500, 80)
  let comb = 0
  for (let i = 2; i < lines.length; i++) comb = Math.max(comb, Math.abs(lines[i] - 2 * lines[i - 1] + lines[i - 2]))
  ok(comb < 24, `тонкие штрихи: вторая разность ${comb.toFixed(1)}`)
  // Путь длиннее запаса сэмплов: 180 пикселей за кадр, следа на 2160
  await reset({ trailFrames: 12 })
  const far = await shape('Очень быстро', { size: [300, 300, 0], fill: [1, 1, 1, 1] })
  await keys(far, 'position', [[0, [-1500, 540, 0]], [30, [3900, 540, 0]]])
  await wait()
  const a = await row(12, 500, 1)
  const b = await row(12, 501, 1)
  let across = 0
  for (let x = 0; x < a.length; x++) across = Math.max(across, Math.abs(a[x] - b[x]))
  ok(across <= 40, `хвост длиннее запаса сэмплов: шум между строками ${across} уровней`)
  const avg = await row(12, 480, 60)
  let bumps = 0
  for (let x = 20; x < 180; x++) if (avg[x] + 2 < avg[x - 1]) bumps++
  ok(bumps === 0, `в среднем монотонно: нарушений ${bumps}`)
  await snap('rep', [12])
  ok((await diff('rep', [12])).cnt === 0, 'кадр повторяется до байта')
}

// ---------------------------------------------------------------------------------------------
section('Непрозрачность')
{
  await reset()
  const id = await shape('Половина', { size: [300, 400, 0], opacity: 0.5, position: [960, 540, 0] })
  await keys(id, 'position', [[0, [510, 540, 0]], [30, [1410, 540, 0]]])
  await wait()
  const r = await row(15, 400, 60)
  const m = Math.max(...r.slice(830, 1090))
  ok(near(m, 127.5, 2), `след не проступает сквозь полупрозрачный объект: ${m.toFixed(1)}`)
  ok(r[770] > 0 && r[770] < m, `позади хвост слабее объекта: ${r[770].toFixed(0)}`)
  // Стоит и гаснет: следа нет, альфа как задана
  await reset()
  const f = await shape('Гаснет', { size: [300, 400, 0], position: [960, 540, 0] })
  await keys(f, 'opacity', [[0, 1], [30, 0]])
  await wait()
  const [v] = await pixels(15, [[960, 540]])
  ok(near(v, 127.5, 3), `стоит и гаснет: ни следа, ни лишней плотности: ${v}`)
}

// ---------------------------------------------------------------------------------------------
section('Группа, свет, экспорт')
{
  await reset()
  const id = await shape('В группе', { size: [200, 200, 0], position: [960, 540, 0] })
  const g = await ev((id) => {
    const S = window.__editor
    S.getState().setSelection([id])
    return window.__groups.groupSelection()
  }, id)
  await keys(g, 'position', [[0, [510, 540, 0]], [30, [1410, 540, 0]]])
  await wait()
  const rg = await row(15, 500, 40)
  const lit = rg.findIndex((v) => v > 250)
  ok(lit > 0 && rg[lit - 40] > 0, `движение группы оставляет след у содержимого: ${rg[lit - 40].toFixed(0)}`)
  // Свет: след — той же краски, что и освещённый объект
  await reset({}, [1920, 1080], '#000000')
  const l = await shape('Под светом', { size: [300, 400, 0], fill: [1, 0.5, 0.25, 1], position: [960, 540, 0] })
  await keys(l, 'position', [[0, [510, 540, 0]], [30, [1410, 540, 0]]])
  await ev(() => {
    const S = window.__editor
    S.getState().addClip(window.__project.newLightClip(S.getState().project, 0, 'ambient', { duration: 6 }, { intensity: 0.5 }))
    S.getState().select(null)
  })
  await wait(120)
  const [lr, lg] = await Promise.all([row(15, 400, 40, 0), row(15, 400, 40, 1)])
  ok(lr[780] > 0 && near(lg[780] / lr[780], lg[950] / lr[950], 0.06), `освещённый след того же цвета: ${(lg[780] / lr[780]).toFixed(2)} и ${(lg[950] / lr[950]).toFixed(2)}`)
  ok(lr[950] < 200, `свет действует: ${lr[950].toFixed(0)}`)
  // Экспорт
  await reset({}, [1280, 720], '#20242c')
  await ev(() => {
    const S = window.__editor
    const P = window.__project
    const k = window.__keys
    S.getState().addClip(P.newShapeClip(S.getState().project, 0, { duration: 3, motionBlur: true }, { size: [260, 160, 0], fill: [1, 0.4, 0.3, 1], radius: 24, position: [640, 200, 0] }))
    const a = S.getState().selection.at(-1)
    window.__playback.seek(1e-4)
    k.toggleAnim(a, 'position')
    k.writeProp(a, 'position', [100, 200, 0])
    k.toggleAnim(a, 'rotation')
    window.__playback.seek(2.9)
    k.writeProp(a, 'position', [1200, 300, 0])
    k.writeProp(a, 'rotation', [0, 0, 720])
    window.__playback.seek(0)
    S.getState().addText({ text: 'ПОЛЁТ', duration: 3, motionBlur: true }, { fontSize: 120, position: [640, 540, 0] })
    const t = S.getState().selection.at(-1)
    window.__playback.seek(1e-4)
    k.toggleAnim(t, 'position')
    k.writeProp(t, 'position', [300, 540, 0])
    window.__playback.seek(2.9)
    k.writeProp(t, 'position', [1000, 560, 0])
    window.__playback.seek(0)
    S.getState().select(null)
  })
  await wait(200)
  const frames = [5, 30, 60, 80]
  const res = await ev(async (frames) => {
    const proto = Object.getPrototypeOf(window.__comp)
    const orig = proto.render
    const fps = window.__editor.getState().project.fps
    const got = new Map()
    proto.render = function (sc) {
      const r = orig.call(this, sc)
      const f = Math.round(sc.time * fps)
      if (this !== window.__comp && frames.includes(f)) {
        const gl = this.gl
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        const d = new Uint8Array(sc.W * sc.H * 4)
        gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, d)
        this.three.resetState()
        got.set(f, d)
      }
      return r
    }
    const s = window.__editor.getState()
    try {
      await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', onProgress: () => {} }).promise
    } finally {
      proto.render = orig
    }
    let cnt = 0
    let max = 0
    for (const f of frames) {
      const a = got.get(f)
      const b = (await window.__frame.framePixels(f)).data
      for (let i = 0; i < a.length; i++) {
        if (i % 4 === 3) continue
        const d = Math.abs(a[i] - b[i])
        if (d) cnt++
        if (d > max) max = d
      }
    }
    return { cnt, max, got: got.size }
  }, frames)
  ok(res.got === frames.length, `кадры экспорта получены: ${res.got}`)
  ok(res.cnt === 0, `экспорт совпадает с паузой до кодирования: отличий ${res.cnt}, наибольшее ${res.max}`)
}

// ---------------------------------------------------------------------------------------------
section('Снимки трёх случаев')
{
  await reset({}, [1920, 1080], '#101014')
  const big = await shape('Крупная', { size: [300, 300, 0], radius: 40, fill: [0.95, 0.3, 0.35, 1] })
  await keys(big, 'position', [[0, [300, 540, 0]], [30, [1620, 540, 0]]])
  await wait()
  await hookPng(page, 15, path.join(dir, 'big.png'))
  await reset({}, [1920, 1080], '#101014')
  await ev(() => window.__editor.getState().addText({ text: 'Мелкий текст', duration: 6, motionBlur: true }, { fontSize: 72, position: [960, 540, 0] }))
  const t2 = await ev(() => window.__editor.getState().selection.at(-1))
  await keys(t2, 'position', [[0, [800, 540, 0]], [30, [1120, 540, 0]]])
  await wait(120)
  await hookPng(page, 15, path.join(dir, 'text.png'))
  await reset({}, [1920, 1080], '#101014')
  const bar = await shape('Палка', { size: [700, 70, 0], fill: [0.3, 0.75, 1, 1], position: [960, 540, 0] })
  await keys(bar, 'rotation', [[0, [0, 0, 0]], [30, [0, 0, 720]]])
  await wait()
  await hookPng(page, 15, path.join(dir, 'spin.png'))
  await reset({}, [1920, 1080], '#101014')
  const dot = await shape('Точка', { size: [36, 36, 0], radius: 18 })
  await keys(dot, 'position', [[0, [100, 300, 0]], [15, [1000, 800, 0]], [30, [1800, 300, 0]]])
  await wait()
  await hookPng(page, 12, path.join(dir, 'dot.png'))
}

ok(app.errors.length === 0, `нет ошибок в консоли: ${app.errors.length}`)
await app.close()
finish()
