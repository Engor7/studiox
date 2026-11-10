// Этап 06: маски слоя и эффекта. Прямоугольник, эллипс, линейная, контур пера: пиксели по формулам, растушёвка, сумма масок,
// маска эффекта и корректирующего, контур с ключами (одно число точек), перо мышью, оверлей, монтаж, перезагрузка, экспорт.
import fs from 'node:fs'
import path from 'node:path'
import { exportFrame, exportTo, finish, fixtures, hookPng, importFile, ok, open, OUT, psnrOf, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 90) => page.waitForTimeout(ms)
const mp = (id, key) => `mask:${id}.${key}`

const reset = (size = [640, 360], background = '#000000', p = {}) =>
  ev(({ size, background, p }) => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], rowView: {}, sectionOpen: {}, selection: [], keySelection: new Set(), graphOpen: false, graphFocus: null, range: null, maskSel: null })
    S.getState().setProject({ width: size[0], height: size[1], fps: 30, background, motionBlur: false, ...p })
    window.__playback.seek(0)
  }, { size, background, p })

/** Прямоугольник заданного цвета, цвет — в уровнях 0..255. rect — x, y, ширина, высота; по умолчанию весь кадр. */
const rect = (name, color, o = {}) =>
  ev(({ name, color, o }) => {
    const S = window.__editor
    const P = S.getState().project
    const [x, y, w, h] = o.rect ?? [0, 0, P.width, P.height]
    const fill = [color[0] / 255, color[1] / 255, color[2] / 255, 1]
    const c = window.__project.newShapeClip(P, 0, { name, duration: 4 }, { radius: 0, fill, size: [w, h, 0], position: [x + w / 2, y + h / 2, 0], scale: o.scale ?? [1, 1, 1], rotation: o.rotation ?? [0, 0, 0], strokeWidth: 0 })
    S.getState().setSelection([])
    S.getState().addClip(c)
    S.getState().setSelection([])
    return c.id
  }, { name, color, o })

const adjust = (name) =>
  ev((name) => {
    const S = window.__editor
    const c = window.__project.newAdjustClip(S.getState().project, 0, { name, duration: 4 })
    S.getState().setSelection([])
    S.getState().addClip(c)
    S.getState().setSelection([])
    return c.id
  }, name)

const addFx = (id, type) => ev(({ id, type }) => window.__effects.addEffect(id, type), { id, type })
const clipOf = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const select = (id) => ev((id) => window.__editor.getState().setSelection(id ? [id] : []), id)
const setProp = (id, path, v, keys = [], ease = { kind: 'linear' }) =>
  ev(({ id, path, v, keys, ease }) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    S.getState().updateClip(id, { props: { ...c.props, [path]: { v, keys: keys.map(([f, val], i) => ({ id: `t${i}${path}`, f, v: val, ease })) } } })
  }, { id, path, v, keys, ease })
/** Маска с числами: values по ключам параметров. effect — id эффекта для маски эффекта. */
const addMask = async (id, kind, values = {}, effect = null, size = { w: 640, h: 360 }) => {
  const mid = await ev(({ id, kind, effect, size }) => window.__layerMasks.addMask(id, kind, size, effect), { id, kind, effect, size })
  for (const k in values) await setProp(id, mp(mid, k), values[k])
  return mid
}
const updateMask = (id, mid, p) => ev(({ id, mid, p }) => window.__layerMasks.updateMask(id, mid, p), { id, mid, p })

/** Пиксели кадра n в точках (x, y сверху вниз). */
const pixels = (n, pts) =>
  ev(async ({ n, pts }) => {
    const { data, W, H } = await window.__frame.framePixels(n)
    return pts.map(([x, y]) => {
      const i = ((H - 1 - y) * W + x) * 4
      return [data[i], data[i + 1], data[i + 2], data[i + 3]]
    })
  }, { n, pts })
const pixel = async (n, x, y) => (await pixels(n, [[x, y]]))[0]
/** Строка кадра: красный канал от x0 до x1 на высоте y. */
const rowR = (n, y, x0, x1) =>
  ev(async ({ n, y, x0, x1 }) => {
    const { data, W, H } = await window.__frame.framePixels(n)
    const out = []
    for (let x = x0; x < x1; x++) out.push(data[((H - 1 - y) * W + x) * 4])
    return out
  }, { n, y, x0, x1 })
const colR = (n, x, y0, y1) =>
  ev(async ({ n, x, y0, y1 }) => {
    const { data, W, H } = await window.__frame.framePixels(n)
    const out = []
    for (let y = y0; y < y1; y++) out.push(data[((H - 1 - y) * W + x) * 4])
    return out
  }, { n, x, y0, y1 })
const snap = (name, n = 0) =>
  ev(async ({ name, n }) => {
    const { data } = await window.__frame.framePixels(n)
    window.__snaps ??= {}
    window.__snaps[name] = data
  }, { name, n })
const diff = (a, b) =>
  ev(({ a, b }) => {
    const A = window.__snaps[a]
    const B = window.__snaps[b]
    let max = 0
    let cnt = 0
    for (let i = 0; i < A.length; i++) {
      const d = Math.abs(A[i] - B[i])
      if (d) cnt++
      if (d > max) max = d
    }
    return { max, cnt }
  }, { a, b })

const smooth = (t) => {
  const x = Math.min(1, Math.max(0, t))
  return x * x * (3 - 2 * x)
}
/** Покрытие края по формуле шейдера: d — расстояние со знаком (внутри меньше нуля), f — растушёвка. */
const cover = (d, f) => smooth(-d / Math.max(f, 1) + 0.5)
const lvl = (m) => Math.round(255 * m)
const maxErr = (got, want) => Math.max(...got.map((v, i) => Math.abs(v - want[i])))

section('Прямоугольник и эллипс: внутри и снаружи')
{
  await reset()
  const id = await rect('Белый', [255, 255, 255])
  await snap('plain')
  const m = await addMask(id, 'rect', { size: [200, 100, 0] })
  await updateMask(id, m, { enabled: false })
  await snap('off')
  let d = await diff('plain', 'off')
  ok(d.max === 0, `выключенная маска: кадр до байта (${d.cnt})`)
  await updateMask(id, m, { enabled: true })
  const [inC, outL, outT, eL, eR] = await pixels(0, [[320, 180], [215, 180], [320, 125], [220, 180], [219, 180]])
  ok(inC[0] === 255 && outL[0] === 0 && outT[0] === 0, `внутри 255, снаружи 0: ${inC[0]} ${outL[0]} ${outT[0]}`)
  ok(eL[0] === 255 && eR[0] === 0, `край ровно на x = 220 без растушёвки: ${eL[0]} | ${eR[0]}`)
  // Растушёвка 40: поперёк края по формуле smoothstep, вдоль края постоянно
  await setProp(id, mp(m, 'feather'), 40)
  const row = await rowR(0, 180, 380, 460)
  const want = row.map((_, i) => lvl(cover(380 + i + 0.5 - 320 - 100, 40)))
  ok(maxErr(row, want) <= 1, `растушёвка по формуле вдоль x: ошибка ${maxErr(row, want)}`)
  // Скругление: точка на диагонали угла
  await setProp(id, mp(m, 'feather'), 0)
  await setProp(id, mp(m, 'roundness'), 30)
  const [corner, near] = await pixels(0, [[417, 228], [405, 216]])
  ok(corner[0] === 0 && near[0] === 255, `скругление 30: угол пуст, внутри дуги полно: ${corner[0]} ${near[0]}`)
  // Поворот 90°: ширина и высота меняются местами
  await setProp(id, mp(m, 'roundness'), 0)
  await setProp(id, mp(m, 'rotation'), 90)
  const [r1, r2] = await pixels(0, [[320, 270 - 1], [400, 180]])
  ok(r1[0] === 255 && r2[0] === 0, `поворот 90: ${r1[0]} ${r2[0]}`)
  await setProp(id, mp(m, 'rotation'), 0)
  // Расширение 10: левый край с 220 на 210
  await setProp(id, mp(m, 'expand'), 10)
  const [x1, x2] = await pixels(0, [[209, 180], [210, 180]])
  ok(x1[0] === 0 && x2[0] === 255, `расширение 10 сдвигает край: ${x1[0]} | ${x2[0]}`)
  await setProp(id, mp(m, 'expand'), 0)
  await setProp(id, mp(m, 'opacity'), 0.5)
  const half = (await pixel(0, 320, 180))[0]
  // 127,5 уровня: округление и дизеринг выхода дают 127 или 128
  ok(Math.abs(half - 127.5) <= 1, `непрозрачность маски 50%: ${half}`)

  await reset()
  const e = await rect('Белый', [255, 255, 255])
  const em = await addMask(e, 'ellipse', { size: [200, 200, 0], feather: 60 })
  const er = await rowR(0, 180, 320, 460)
  const ew = er.map((_, i) => lvl(cover(Math.hypot(i + 0.5, 0.5) - 100, 60)))
  ok(maxErr(er, ew) <= 1, `круг с растушёвкой: радиальный переход по формуле, ошибка ${maxErr(er, ew)}`)
  const diag = await pixels(0, [[320 + 50, 180 + 50]])
  ok(Math.abs(diag[0][0] - lvl(cover(Math.hypot(50.5, 50.5) - 100, 60))) <= 1, `по диагонали так же: ${diag[0][0]}`)
  await setProp(e, mp(em, 'feather'), 0)
  await setProp(e, mp(em, 'size'), [400, 100, 0])
  const [a1, a2, a3] = await pixels(0, [[515, 180], [320, 228], [320, 232]])
  ok(a1[0] === 255 && a2[0] === 255 && a3[0] === 0, `эллипс 400×100: ${a1[0]} ${a2[0]} ${a3[0]}`)
  await updateMask(e, em, { invert: true })
  const [i1, i2] = await pixels(0, [[320, 180], [20, 20]])
  ok(i1[0] === 0 && i2[0] === 255, `инверсия: ${i1[0]} ${i2[0]}`)
}

section('Сумма масок: сложить, вычесть, пересечь')
{
  await reset()
  const id = await rect('Белый', [255, 255, 255])
  const a = await addMask(id, 'rect', { size: [200, 200, 0], center: [-60, 0, 0] })
  const b = await addMask(id, 'rect', { size: [200, 200, 0], center: [60, 0, 0] })
  const pts = [[200, 180], [320, 180], [440, 180], [20, 180]]
  let p = (await pixels(0, pts)).map((x) => x[0])
  ok(p.join() === '255,255,255,0', `сложить: ${p}`)
  await updateMask(id, b, { mode: 'subtract' })
  p = (await pixels(0, pts)).map((x) => x[0])
  ok(p.join() === '255,0,0,0', `вычесть: ${p}`)
  await updateMask(id, b, { mode: 'intersect' })
  p = (await pixels(0, pts)).map((x) => x[0])
  ok(p.join() === '0,255,0,0', `пересечь: ${p}`)
  // Первая «Вычесть» действует на целый слой
  await updateMask(id, b, { mode: 'add', enabled: false })
  await updateMask(id, a, { mode: 'subtract' })
  p = (await pixels(0, pts)).map((x) => x[0])
  ok(p.join() === '0,0,255,255', `первая маска «Вычесть»: слой минус маска: ${p}`)
  // Порядок важен: перестановка меняет результат
  await updateMask(id, a, { mode: 'add' })
  await updateMask(id, b, { mode: 'subtract', enabled: true })
  const before = (await pixels(0, pts)).map((x) => x[0]).join()
  await ev(({ id, b }) => window.__layerMasks.moveMask(id, b, 0), { id, b })
  const after = (await pixels(0, pts)).map((x) => x[0]).join()
  ok(before === '255,0,0,0' && after === '255,255,0,255', `порядок масок: ${before} → ${after}`)
}

section('Линейная маска')
{
  await reset()
  const id = await rect('Белый', [255, 255, 255])
  const m = await addMask(id, 'linear', { rotation: 0, feather: 100 })
  const row = await rowR(0, 180, 250, 390)
  const want = row.map((_, i) => lvl(smooth((250 + i + 0.5 - 320) / 100 + 0.5)))
  ok(maxErr(row, want) <= 1, `вдоль направления — smoothstep(−f/2, f/2, d): ошибка ${maxErr(row, want)}`)
  const col = await colR(0, 300, 0, 360)
  // Поперёк значение одно; разброс в уровень даёт только дизеринг выхода в 8 бит
  ok(Math.max(...col) - Math.min(...col) <= 1 && Math.abs(col[0] - lvl(smooth((300.5 - 320) / 100 + 0.5))) <= 1, `поперёк постоянно: ${Math.min(...col)}..${Math.max(...col)}`)
  await setProp(id, mp(m, 'rotation'), 90)
  const c2 = await colR(0, 320, 110, 250)
  const w2 = c2.map((_, i) => lvl(smooth((110 + i + 0.5 - 180) / 100 + 0.5)))
  ok(maxErr(c2, w2) <= 1, `поворот 90: переход по y, ошибка ${maxErr(c2, w2)}`)
  await updateMask(id, m, { invert: true })
  const c3 = await colR(0, 320, 110, 250)
  ok(maxErr(c3, w2.map((v) => 255 - v)) <= 1, 'инверсия: 1 − m')
  await updateMask(id, m, { invert: false })
  await setProp(id, mp(m, 'feather'), 0)
  const c4 = await colR(0, 320, 175, 186)
  ok(c4.join() === '0,0,0,0,0,255,255,255,255,255,255', `f = 0: ступень в пиксель без NaN: ${c4}`)
  await setProp(id, mp(m, 'expand'), 20)
  const c5 = await colR(0, 320, 158, 162)
  ok(c5.join() === '0,0,255,255', `расширение 20 — в невидимую сторону: ${c5}`)
  // Шторка: ключи на центре
  await setProp(id, mp(m, 'expand'), 0)
  await setProp(id, mp(m, 'rotation'), 0)
  await setProp(id, mp(m, 'center'), [0, 0, 0], [[0, [-320, 0, 0]], [30, [320, 0, 0]]])
  const s0 = await pixel(0, 5, 180)
  const s15 = await pixels(15, [[315, 180], [325, 180]])
  ok(s0[0] === 255 && s15[0][0] === 0 && s15[1][0] === 255, `шторка: кадр 0 всё видно, кадр 15 — граница посередине: ${s0[0]} ${s15[0][0]} ${s15[1][0]}`)
}

/** Прямоугольный контур без ручек: x0, y0, x1, y1 в координатах слоя. */
const box = (x0, y0, x1, y1) => [x0, y0, 0, 0, 0, 0, x1, y0, 0, 0, 0, 0, x1, y1, 0, 0, 0, 0, x0, y1, 0, 0, 0, 0]
/** Первый x слева, где красный ≥ 128, на строке y: край фигуры с точностью до пикселя. */
const edgeX = async (n, y, x0, x1) => {
  const r = await rowR(n, y, x0, x1)
  const i = r.findIndex((v) => v >= 128)
  return i < 0 ? null : x0 + i
}

section('Контур пера: растр, растушёвка, расширение')
{
  await reset()
  const id = await rect('Белый', [255, 255, 255])
  const r = await addMask(id, 'rect', { size: [200, 100, 0] })
  await snap('rectMask')
  await ev(({ id, r }) => window.__layerMasks.removeMask(id, r), { id, r })
  const m = await addMask(id, 'path', { path: box(-100, -50, 100, 50) })
  await snap('open')
  await snap('plain2')
  const openOn = (await pixel(0, 20, 20))[0]
  ok(openOn === 255, `открытый контур не действует, как в AE: ${openOn}`)
  await updateMask(id, m, { closed: true })
  await snap('pathMask')
  const d = await diff('rectMask', 'pathMask')
  ok(d.max <= 1, `замкнутый квадрат пером = прямоугольная маска: отличий ${d.cnt}, до ${d.max}`)
  // Растушёвка — гаусс с σ = f/√20, как у smoothstep той же ширины
  await setProp(id, mp(m, 'feather'), 60)
  const row = await rowR(0, 180, 380, 460)
  const erf = (x) => {
    const t = 1 / (1 + 0.3275911 * Math.abs(x))
    const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x)
    return x >= 0 ? y : -y
  }
  const sigma = 60 / Math.sqrt(20)
  const want = row.map((_, i) => lvl(0.5 * (1 - erf((380 + i + 0.5 - 420) / (sigma * Math.SQRT2)))))
  const mono = row.every((v, i) => !i || v <= row[i - 1] + 1)
  ok(mono && maxErr(row, want) <= 3, `растушёвка контура плавная, по гауссу: ошибка ${maxErr(row, want)}, монотонна ${mono}`)
  await setProp(id, mp(m, 'feather'), 0)
  await setProp(id, mp(m, 'expand'), 12)
  ok((await edgeX(0, 180, 190, 240)) === 208, `расширение 12: край на 208: ${await edgeX(0, 180, 190, 240)}`)
  await setProp(id, mp(m, 'expand'), -12)
  ok((await edgeX(0, 180, 190, 260)) === 232, `сжатие 12: край на 232: ${await edgeX(0, 180, 190, 260)}`)
}

section('Маска эффекта')
{
  await reset()
  const id = await rect('Белый', [255, 255, 255])
  const fx = await addFx(id, 'dim')
  await setProp(id, `fx:dim:${fx}.amount`, 1)
  await addMask(id, 'rect', { size: [200, 100, 0] }, fx)
  const [inside, outside] = await pixels(0, [[320, 180], [40, 40]])
  ok(inside[0] === 0 && outside[0] === 255, `«Затемнить» только внутри маски: ${inside[0]} | ${outside[0]}`)
  const c = await clipOf(id)
  ok(c.masks.length === 0 && c.effects[0].masks.length === 1, 'маска лежит у эффекта, не у слоя')
  await ev(({ id, fx }) => window.__effects.removeEffect(id, fx), { id, fx })
  const c2 = await clipOf(id)
  ok(!Object.keys(c2.props).some((p) => p.startsWith('mask:')), 'удаление эффекта убирает числа его масок')
}

section('Корректирующий слой и группа: маска в координатах кадра')
{
  await reset()
  await rect('Белый', [255, 255, 255])
  await snap('white')
  const a = await adjust('Корр')
  const fx = await addFx(a, 'dim')
  await setProp(a, `fx:dim:${fx}.amount`, 1)
  const m = await addMask(a, 'ellipse', { size: [200, 200, 0], center: [100, 0, 0], feather: 20 })
  const [inside, outside] = await pixels(0, [[420, 180], [40, 40]])
  ok(inside[0] === 0 && outside[0] === 255, `корректирующий с маской: внутри темно, снаружи белый: ${inside[0]} | ${outside[0]}`)
  const r = await rowR(0, 180, 500, 540)
  const want = r.map((_, i) => 255 - lvl(cover(Math.hypot(500 + i + 0.5 - 420, 0.5) - 100, 20)))
  ok(maxErr(r, want) <= 1, `край маски корректирующего по формуле: ${maxErr(r, want)}`)
  await updateMask(a, m, { enabled: false })
  await snap('allDim')
  ok((await pixel(0, 40, 40))[0] === 0, 'маска выключена — действует на весь кадр')
  await updateMask(a, m, { enabled: true, invert: true })
  ok((await pixel(0, 420, 180))[0] === 255 && (await pixel(0, 40, 40))[0] === 0, 'инверсия у корректирующего')
  // Эффект корректирующего с маской эффекта — тоже в координатах кадра
  await updateMask(a, m, { enabled: false, invert: false })
  await addMask(a, 'rect', { size: [100, 100, 0], center: [-200, 0, 0] }, fx)
  const [e1, e2] = await pixels(0, [[120, 180], [320, 180]])
  ok(e1[0] === 0 && e2[0] === 255, `маска эффекта корректирующего: ${e1[0]} | ${e2[0]}`)

  await reset()
  const s1 = await rect('A', [255, 255, 255], { rect: [0, 0, 320, 360] })
  const s2 = await rect('B', [255, 0, 0], { rect: [320, 0, 320, 360] })
  const g = await ev((ids) => { window.__editor.getState().setSelection(ids); return window.__groups.groupSelection() }, [s1, s2])
  const gid = g ?? (await ev(() => window.__editor.getState().clips.find((c) => c.kind === 'group').id))
  await addMask(gid, 'rect', { size: [320, 200, 0] })
  const [g1, g2, g3] = await pixels(0, [[200, 180], [440, 180], [100, 180]])
  ok(g1[0] === 255 && g2[0] === 255 && g2[1] === 0 && g3[0] === 0, `группа с маской: содержимое только внутри: ${g1} ${g2} ${g3}`)
}

/** Экранная точка холста для точки проекта (вид «Камера»). */
const stageAt = (x, y) =>
  ev(({ x, y }) => {
    const r = document.querySelector('[data-stage-input]').getBoundingClientRect()
    const P = window.__editor.getState().project
    return [r.left + (x / P.width) * r.width, r.top + (y / P.height) * r.height]
  }, { x, y })
const centerOf = async (sel) => {
  const b = await page.locator(sel).first().boundingBox()
  return [b.x + b.width / 2, b.y + b.height / 2]
}
const dragBy = async (from, dx, dy, mods = []) => {
  for (const m of mods) await page.keyboard.down(m)
  await page.mouse.move(from[0], from[1])
  await page.mouse.down()
  for (let i = 1; i <= 6; i++) await page.mouse.move(from[0] + (dx * i) / 6, from[1] + (dy * i) / 6)
  await page.mouse.up()
  for (const m of mods) await page.keyboard.up(m)
  await wait(120)
}
const valueOf = (id, path) => ev(({ id, path }) => window.__editor.getState().clips.find((c) => c.id === id).props[path], { id, path })
const settle = () => ev(() => window.__history.checkpoint())

section('Интерфейс: кнопки, ручки на холсте, отмена')
{
  await reset([1280, 720])
  const id = await rect('Фигура', [255, 255, 255], { rect: [240, 110, 800, 500] })
  await select(id)
  await wait(250)
  await settle()
  await page.locator('[data-mask-tools="layer"] [data-mask-add="rect"]').click()
  await wait(200)
  let c = await clipOf(id)
  const m = c.masks[0]?.id
  ok(c.masks.length === 1 && c.masks[0].kind === 'rect', 'кнопка ▭ добавляет прямоугольную маску')
  const size0 = (await valueOf(id, mp(m, 'size'))).v
  ok(size0[0] === 400 && size0[1] === 250, `новая маска — половина слоя по центру: ${size0}`)
  ok(await page.locator('[data-mask-overlay="rect"]').count() === 1, 'маска сразу выбрана, видна на холсте')
  await shot('v2-06-rect-overlay')
  // Тянуть внутри — двигать: 1 экранный пиксель = W/ширина холста
  const k = await ev(() => document.querySelector('[data-stage-input]').getBoundingClientRect().width / 1280)
  const body = await stageAt(640, 360)
  await dragBy(body, 60 * k, 30 * k)
  const cen = (await valueOf(id, mp(m, 'center'))).v
  ok(Math.abs(cen[0] - 60) <= 1 && Math.abs(cen[1] - 30) <= 1, `перетаскивание внутри: центр ${cen.map((v) => v.toFixed(1))}`)
  await settle()
  await ev(() => window.__history.undo())
  await wait(80)
  const back = (await valueOf(id, mp(m, 'center'))).v
  ok(back[0] === 0 && back[1] === 0, 'перетаскивание отменяется одним шагом')
  // Правый нижний угол: левый верхний стоит на месте
  const corner = await centerOf('[data-mask-handle="1,1"]')
  await dragBy(corner, 40 * k, 20 * k)
  const s1 = (await valueOf(id, mp(m, 'size'))).v
  const c1 = (await valueOf(id, mp(m, 'center'))).v
  ok(Math.abs(s1[0] - 440) <= 1 && Math.abs(s1[1] - 270) <= 1 && Math.abs(c1[0] - 20) <= 1 && Math.abs(c1[1] - 10) <= 1, `угол: размер ${s1.map(Math.round)}, центр ${c1.map(Math.round)}, противоположный угол на месте`)
  // ⇧ — пропорции
  const corner2 = await centerOf('[data-mask-handle="1,1"]')
  await dragBy(corner2, 44 * k, 0, ['Shift'])
  const s2 = (await valueOf(id, mp(m, 'size'))).v
  ok(Math.abs(s2[0] / s2[1] - 440 / 270) < 0.01, `⇧ сохраняет пропорции: ${s2.map(Math.round)}`)
  // Сторона меняет одну ось
  const side = await centerOf('[data-mask-handle="0,-1"]')
  const before = (await valueOf(id, mp(m, 'size'))).v
  await dragBy(side, 0, -30 * k)
  const s3 = (await valueOf(id, mp(m, 'size'))).v
  ok(Math.abs(s3[0] - before[0]) < 0.01 && Math.abs(s3[1] - before[1] - 30) <= 1, `верхняя сторона: только высота ${Math.round(before[1])} → ${Math.round(s3[1])}`)
  // Ручка растушёвки: на сколько вынесли за край, столько половина растушёвки
  const fh = await centerOf('[data-mask-feather]')
  await dragBy(fh, 25 * k, 0)
  const fv = (await valueOf(id, mp(m, 'feather'))).v
  ok(Math.abs(fv - 50) <= 2, `ручка растушёвки: ${fv}`)
  await shot('v2-06-rect-feather')
  // Esc — правка маски закончилась, слой остаётся выделенным
  await page.keyboard.press('Escape')
  await wait(100)
  const st = await ev(() => ({ sel: window.__editor.getState().selection, m: window.__editor.getState().maskSel }))
  ok(st.m === null && st.sel.length === 1, 'Esc снимает выбор маски, а не слоя')
  // Delete при выбранной маске удаляет маску, а не слой
  await page.locator(`[data-mask="${m}"] [data-mask-name]`).click()
  await wait(100)
  await page.keyboard.press('Delete')
  await wait(150)
  c = await clipOf(id)
  ok(!!c && c.masks.length === 0 && !Object.keys(c.props).some((p) => p.startsWith('mask:')), 'Delete удаляет выбранную маску и её числа, слой цел')
  // Глаз, режим, инверсия — из строки
  await page.locator('[data-mask-tools="layer"] [data-mask-add="ellipse"]').click()
  await wait(150)
  c = await clipOf(id)
  const e = c.masks[0].id
  await page.locator(`[data-mask="${e}"] [data-mask-invert]`).click()
  await page.locator(`[data-mask="${e}"] [data-mask-mode]`).selectOption('subtract')
  await page.locator(`[data-mask="${e}"] [data-mask-eye]`).click()
  await wait(100)
  c = await clipOf(id)
  ok(c.masks[0].invert && c.masks[0].mode === 'subtract' && !c.masks[0].enabled, 'инверсия, режим и глаз из строки маски')
  await shot('v2-06-inspector-masks')
}

section('Линейная маска мышью')
{
  await reset([1280, 720])
  const id = await rect('Фигура', [255, 255, 255], { rect: [240, 110, 800, 500] })
  await select(id)
  await wait(250)
  await page.locator('[data-mask-tools="layer"] [data-mask-add="linear"]').click()
  await wait(200)
  const m = (await clipOf(id)).masks[0].id
  const k = await ev(() => document.querySelector('[data-stage-input]').getBoundingClientRect().width / 1280)
  ok((await valueOf(id, mp(m, 'rotation'))).v === 90 && (await valueOf(id, mp(m, 'feather'))).v > 0, 'новая линейная: видно снизу, мягкий переход')
  await shot('v2-06-linear-overlay')
  // Линию тянуть — сдвиг поперёк неё
  const on = await stageAt(500, 360)
  await dragBy(on, 15 * k, 40 * k)
  const c1 = (await valueOf(id, mp(m, 'center'))).v
  ok(Math.abs(c1[0]) < 0.01 && Math.abs(c1[1] - 40) <= 1, `сдвиг линии только поперёк: ${c1.map((v) => v.toFixed(1))}`)
  // Ручка поворота: повернуть на 90° вокруг точки границы
  const knob = await centerOf('[data-mask-rotate]')
  const b = await stageAt(640, 400)
  const r0 = Math.hypot(knob[0] - b[0], knob[1] - b[1])
  await dragBy(knob, b[0] - knob[0], b[1] - r0 - knob[1])
  const rot = (await valueOf(id, mp(m, 'rotation'))).v
  ok(Math.abs(((rot % 360) + 360) % 360 - 180) <= 1, `ручка поворота: ${rot}`)
  // Пунктир — ширина растушёвки
  await ev(({ id, m }) => window.__keys.writeProp(id, `mask:${m}.rotation`, 90), { id, m })
  await wait(120)
  const band = await centerOf('[data-mask-band="0"]')
  const f0 = (await valueOf(id, mp(m, 'feather'))).v
  await dragBy(band, 0, 20 * k)
  const f1 = (await valueOf(id, mp(m, 'feather'))).v
  ok(Math.abs(f1 - f0 - 40) <= 2, `пунктир растушёвки: ${f0} → ${f1}`)
}

section('Перо мышью: точки, замкнуть, сдвинуть, вставить, удалить')
{
  await reset([1280, 720])
  const id = await rect('Фигура', [255, 255, 255], { rect: [240, 110, 800, 500] })
  await select(id)
  await wait(250)
  await page.locator('[data-mask-tools="layer"] [data-mask-add="path"]').click()
  await wait(200)
  const m = (await clipOf(id)).masks[0].id
  ok(await page.locator('[data-path-overlay="drawing"]').count() === 1, 'кнопка ✎ включает перо')
  // Четыре угла квадрата 300×300 вокруг центра кадра
  const corners = [[490, 210], [790, 210], [790, 510], [490, 510]]
  for (const [x, y] of corners) {
    const [sx, sy] = await stageAt(x, y)
    await page.mouse.click(sx, sy)
    await wait(60)
  }
  let v = (await valueOf(id, mp(m, 'path'))).v
  ok(v.length === 24, `четыре клика — четыре точки: ${v.length / 6}`)
  const pts = []
  for (let i = 0; i < 4; i++) pts.push([v[i * 6] + 640, v[i * 6 + 1] + 360])
  ok(pts.every(([x, y], i) => Math.abs(x - corners[i][0]) <= 1 && Math.abs(y - corners[i][1]) <= 1), `точки там, где клик: ${pts.map((p) => p.map(Math.round).join(',')).join(' ')}`)
  ok((await pixel(0, 300, 150))[0] === 255, 'пока не замкнут — маска не действует')
  await shot('v2-06-pen-drawing')
  await page.mouse.click(...(await centerOf('[data-path-point="0"]')))
  await wait(150)
  const cl = await clipOf(id)
  ok(cl.masks[0].closed === true, 'клик по первой точке замыкает')
  const [inside, outside] = await pixels(0, [[640, 360], [400, 360]])
  ok(inside[0] === 255 && outside[0] === 0, `замкнутый контур режет слой: ${inside[0]} | ${outside[0]}`)
  ok((await edgeX(0, 360, 470, 520)) === 490, `край там, где кликнули: ${await edgeX(0, 360, 470, 520)}`)
  // Сдвинуть точку мышью
  await settle()
  const p1 = await centerOf('[data-path-point="1"]')
  const k = await ev(() => document.querySelector('[data-stage-input]').getBoundingClientRect().width / 1280)
  await dragBy(p1, 50 * k, -20 * k)
  v = (await valueOf(id, mp(m, 'path'))).v
  ok(Math.abs(v[6] + 640 - 840) <= 1 && Math.abs(v[7] + 360 - 190) <= 1, `точка сдвинута: ${Math.round(v[6] + 640)},${Math.round(v[7] + 360)}`)
  await settle()
  await ev(() => window.__history.undo())
  await wait(80)
  v = (await valueOf(id, mp(m, 'path'))).v
  ok(Math.abs(v[6] + 640 - 790) <= 1, 'сдвиг точки отменяется одним шагом')
  // ⇧ — две точки вместе
  await page.mouse.click(...(await centerOf('[data-path-point="2"]')))
  await page.keyboard.down('Shift')
  await page.mouse.click(...(await centerOf('[data-path-point="3"]')))
  await page.keyboard.up('Shift')
  await dragBy(await centerOf('[data-path-point="3"]'), 0, 30 * k)
  v = (await valueOf(id, mp(m, 'path'))).v
  ok(Math.abs(v[13] + 360 - 540) <= 1 && Math.abs(v[19] + 360 - 540) <= 1, `⇧: две точки тянутся вместе: ${Math.round(v[13] + 360)} ${Math.round(v[19] + 360)}`)
  // Клик по линии — новая точка, форма та же
  await snap('beforeInsert')
  const mid = await stageAt(640, 210)
  await page.mouse.click(mid[0], mid[1])
  await wait(120)
  v = (await valueOf(id, mp(m, 'path'))).v
  await snap('afterInsert')
  const d = await diff('beforeInsert', 'afterInsert')
  ok(v.length === 30 && d.max === 0, `клик по линии: пятая точка, кадр до байта тот же (${d.cnt})`)
  // Delete — убрать выбранную
  await page.keyboard.press('Delete')
  await wait(120)
  v = (await valueOf(id, mp(m, 'path'))).v
  ok(v.length === 24 && !!(await clipOf(id)), 'Delete убирает точку, а не слой')
  // ⌥ + тянуть точку — ручки
  await dragBy(await centerOf('[data-path-point="0"]'), 40 * k, 0, ['Alt'])
  v = (await valueOf(id, mp(m, 'path'))).v
  ok(Math.abs(v[4] - 40) <= 1 && Math.abs(v[2] + 40) <= 1, `⌥ вытягивает ручки: out ${v[4].toFixed(1)}, in ${v[2].toFixed(1)}`)
  ok((await page.locator('[data-path-handle]').count()) === 2, 'ручки выбранной точки видны')
  // Ручку с ⌥ — отдельно от второй
  await dragBy(await centerOf('[data-path-handle="0o"]'), 0, 30 * k, ['Alt'])
  v = (await valueOf(id, mp(m, 'path'))).v
  ok(Math.abs(v[2] + 40) <= 1 && Math.abs(v[3]) <= 1 && Math.abs(v[5] - 30) <= 1, `⌥ на ручке: вторая на месте (${v[2].toFixed(1)}, ${v[3].toFixed(1)})`)
  await shot('v2-06-pen-edit')
  // Перо с двумя точками и Enter — такой маски нет
  await page.locator('[data-mask-tools="layer"] [data-mask-add="path"]').click()
  await wait(150)
  for (const [x, y] of [[300, 300], [400, 300]]) {
    const [sx, sy] = await stageAt(x, y)
    await page.mouse.click(sx, sy)
  }
  await page.keyboard.press('Enter')
  await wait(120)
  ok((await clipOf(id)).masks.length === 1, 'Enter на двух точках убирает недорисованную маску')
}

/** Кадры экспорта до кодирования против кадров рендера на паузе. */
const exportVsPause = (frames) =>
  ev(async (frames) => {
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
const pathAt = (id, m, t) => ev(({ id, m, t }) => {
  const s = window.__editor.getState()
  return window.__anim.valueAt(s.clips.find((c) => c.id === id), `mask:${m}.path`, t + 1e-6, s.project.fps)
}, { id, m, t })

section('Контур с ключами: одно число точек, темп, удержание, правка во всех ключах')
{
  await reset()
  const id = await rect('Белый', [255, 255, 255])
  const m = await addMask(id, 'path')
  await updateMask(id, m, { closed: true })
  const A = box(-100, -50, 100, 50)
  const B = box(-40, -50, 160, 50)
  await setProp(id, mp(m, 'path'), A, [[0, A], [30, B]])
  const round = await ev((v) => {
    const b = window.__layerMasks.bezier
    return JSON.stringify(b.toFlat(b.fromFlat(v, true))) === JSON.stringify(v) && b.fromFlat(v, true).points.length === 4
  }, A)
  ok(round, 'плоский массив ↔ BezierPath без потерь')
  const mid = await pathAt(id, m, 0.5)
  ok(mid[0] === -70 && mid[6] === 130, `в середине точка ровно посередине: ${mid[0]}, ${mid[6]}`)
  ok((await edgeX(15, 180, 200, 300)) === 250, `край на кадре 15 посередине: ${await edgeX(15, 180, 200, 300)}`)
  await setProp(id, mp(m, 'path'), A, [[0, A], [30, B]], { kind: 'hold' })
  ok((await edgeX(15, 180, 200, 300)) === 220, `удержание: на кадре 15 первый ключ: ${await edgeX(15, 180, 200, 300)}`)
  await setProp(id, mp(m, 'path'), A, [[0, A], [30, B]], { kind: 'fn', fn: 'inQuad' })
  const q = await pathAt(id, m, 0.5)
  ok(Math.abs(q[0] + 85) < 1e-6 && (await edgeX(15, 180, 200, 300)) === 235, `темп inQuad: четверть пути: ${q[0]}`)
  await setProp(id, mp(m, 'path'), A, [[0, A], [30, B]])
  // Новая точка — во все ключи, форма на ключах не меняется
  await snap('k0', 0)
  await snap('k30', 30)
  await ev(({ id, m }) => window.__layerMasks.insertPathPoint(id, m, 1, 0.3), { id, m })
  let p = await valueOf(id, mp(m, 'path'))
  ok(p.v.length === 30 && p.keys.every((k) => k.v.length === 30), `новая точка во всех ключах: ${p.keys.map((k) => k.v.length / 6)}`)
  await snap('k0b', 0)
  await snap('k30b', 30)
  const d0 = await diff('k0', 'k0b')
  const d30 = await diff('k30', 'k30b')
  ok(d0.max === 0 && d30.max === 0, `форма на ключах до байта та же: ${d0.cnt} ${d30.cnt}`)
  await ev(({ id, m }) => window.__layerMasks.removePathPoints(id, m, [2]), { id, m })
  p = await valueOf(id, mp(m, 'path'))
  ok(p.v.length === 24 && p.keys.every((k) => k.v.length === 24) && JSON.stringify(p.keys[1].v) === JSON.stringify(B), 'удаление точки — из всех ключей')
  // Сдвиг точки на кадре 10 при включённом секундомере — новый ключ с тем же числом точек
  await ev(() => window.__playback.seek(10 / 30))
  const at10 = await pathAt(id, m, 10 / 30)
  await ev(({ id, m, v }) => window.__keys.writeProp(id, `mask:${m}.path`, v.map((x, i) => (i === 0 ? x - 30 : x))), { id, m, v: at10 })
  p = await valueOf(id, mp(m, 'path'))
  ok(p.keys.length === 3 && p.keys[1].f === 10 && p.keys.every((k) => k.v.length === 24), `правка на кадре: ключ на 10 (${p.keys.map((k) => k.f)})`)
  // Значение точное значением не вводится
  await ev(({ id, m, k }) => window.__keys.setKeyValue(id, `mask:${m}.path`, k, [1, 2, 3]), { id, m, k: p.keys[0].id })
  ok((await valueOf(id, mp(m, 'path'))).keys[0].v.length === 24, 'ввод значения ключа контура не ломает его')
  // Секундомер выключили — остаётся контур текущего кадра
  await ev(() => window.__playback.seek(15 / 30))
  const at15 = await pathAt(id, m, 0.5)
  await ev(({ id, m }) => window.__keys.toggleAnim(id, `mask:${m}.path`), { id, m })
  p = await valueOf(id, mp(m, 'path'))
  ok(!p.keys.length && JSON.stringify(p.v) === JSON.stringify(at15), 'секундомер выключен: контур текущего кадра')
  // В графике и полях ввода контура нет
  await setProp(id, mp(m, 'path'), A, [[0, A], [30, B]])
  await setProp(id, mp(m, 'feather'), 0, [[0, 0], [30, 20]])
  await select(id)
  await ev((id) => window.__editor.setState({ rowView: { [window.__editor.getState().clips.find((c) => c.id === id).track]: { mode: 'all' } } }), id)
  await wait(200)
  const graph = await ev(() => window.__graph.graphData(window.__editor.getState()).props.map((p) => p.path))
  ok(graph.includes(mp(m, 'feather')) && !graph.some((x) => x.endsWith('.path')), `в графике растушёвка есть, контура нет: ${graph}`)
  const row = page.locator(`[data-prop="${mp(m, 'path')}"]`)
  ok((await row.count()) >= 1 && !(await row.first().textContent()).match(/\d/), 'строка контура на таймлайне: секундомер и ключи без чисел')
  await row.first().scrollIntoViewIfNeeded()
  await wait(150)
  await shot('v2-06-timeline-path')
}

section('Монтаж, частота, перезагрузка, папка, экспорт')
{
  await reset()
  const id = await rect('Белый', [255, 255, 255])
  const m = await addMask(id, 'path')
  await updateMask(id, m, { closed: true })
  const A = box(-100, -50, 100, 50)
  const B = box(-40, -50, 160, 50)
  await setProp(id, mp(m, 'path'), A, [[0, A], [30, B]])
  const lin = await addMask(id, 'linear', { rotation: 0 })
  await updateMask(id, lin, { mode: 'intersect' })
  await setProp(id, mp(lin, 'feather'), 0, [[0, 0], [30, 200]])
  await setProp(id, mp(lin, 'center'), [0, 0, 0], [[0, [-150, 0, 0]], [30, [0, 0, 0]]])
  await snap('m20', 20)
  // Разрез: правая часть с теми же ключами на тех же секундах
  const right = await ev((id) => window.__cuts.splitClip(id, 0.5), id)
  const parts = await ev(() => window.__editor.getState().clips.map((c) => ({ id: c.id, masks: c.masks.length })))
  await snap('m20cut', 20)
  const dc = await diff('m20', 'm20cut')
  ok(!!right && parts.length === 2 && parts.every((c) => c.masks === 2) && dc.max === 0, `разрез: у обеих частей маски, кадр 20 до байта (${dc.cnt})`)
  const joined = await ev(({ a, b }) => window.__cuts.joinPair(a, b), { a: id, b: right })
  ok(joined === true, 'склейка частей с одинаковыми масками')
  // Копия: маски и ключи вместе с ней
  const copy = await ev((id) => window.__edit.duplicateClip(id, false), id)
  const cc = await clipOf(copy)
  ok(!!cc && cc.masks.length === 2 && cc.props[mp(m, 'path')].keys.length === 2, 'копия слоя несёт маски и ключи контура')
  await ev((copy) => window.__editor.setState((s) => ({ clips: s.clips.filter((c) => c.id !== copy) })), copy)
  // Частота 30 → 60: ключи на тех же секундах
  await ev(() => window.__edit.changeFps(60))
  const k60 = (await valueOf(id, mp(m, 'path'))).keys.map((k) => k.f)
  await snap('m40at60', 40)
  const d60 = await diff('m20', 'm40at60')
  ok(k60.join() === '0,60' && d60.max === 0, `смена частоты: ключи ${k60}, кадр 40 при 60 к/с = кадр 20 при 30 (${d60.cnt})`)
  await ev(() => window.__edit.changeFps(30))
  // Ключи растушёвки и центра действуют: кадры 0 и 29 разные, а дальше экспорт сверяется с превью
  const [f0, f29] = [await pixel(0, 300, 180), await pixel(29, 300, 180)]
  ok(f0[0] !== f29[0], `ключи линейной маски меняют кадр: ${f0[0]} → ${f29[0]}`)
  // Экспорт равен превью
  const ex = await exportVsPause([0, 15, 29])
  ok(ex.got === 3 && ex.max === 0, `экспорт до кодирования равен превью: ${ex.cnt} отличий, до ${ex.max}`)
  const file = await exportTo(page, 'v2-06-masks')
  exportFrame(file, 15, path.join(OUT, 'v2-06-export.png'))
  await hookPng(page, 15, path.join(OUT, 'v2-06-preview.png'))
  const psnr = psnrOf(path.join(OUT, 'v2-06-preview.png'), path.join(OUT, 'v2-06-export.png'))
  ok(psnr > 40, `настоящий H.264 близок к превью: PSNR ${psnr.toFixed(2)} дБ`)
  // Папка: настоящий каталог OPFS
  await snap('beforeSave', 15)
  const saved = await ev(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('v2-06-project', { create: true })
    await window.__folder.saveTo(dir)
    const { doc } = await window.__folder.readProject(dir)
    await window.__folder.openFrom(dir)
    const c = doc.clips[0]
    return { masks: c.masks.length, keys: Object.keys(c.props).filter((p) => p.startsWith('mask:') && c.props[p].keys.length).length }
  })
  await wait(300)
  await snap('afterOpen', 15)
  const dOpen = await diff('beforeSave', 'afterOpen')
  ok(saved.masks === 2 && saved.keys === 3 && dOpen.max === 0, `папка: маски и ключи в документе, кадр после открытия до байта (${dOpen.cnt})`)
  // Перезагрузка
  const before = await ev(() => JSON.stringify(window.__editor.getState().clips.map((c) => [c.masks, Object.entries(c.props).filter(([p]) => p.startsWith('mask:'))])))
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__layerMasks && window.__editor.getState().clips.length > 0)
  await wait(400)
  const after = await ev(() => JSON.stringify(window.__editor.getState().clips.map((c) => [c.masks, Object.entries(c.props).filter(([p]) => p.startsWith('mask:'))])))
  ok(before === after, 'перезагрузка: маски и их ключи те же')
  const pxReload = await pixels(15, [[240, 180], [330, 180]])
  ok(pxReload[0][0] === 0 && pxReload[1][0] === 255, `после перезагрузки маски действуют: ${pxReload.map((x) => x[0])}`)
  // Битый документ: ключи контура разной длины, неизвестный вид маски
  const broken = await ev(async () => {
    const { fromDoc } = await import('/src/lib/persist/doc.ts')
    const s = window.__editor.getState()
    const c = structuredClone(s.clips[0])
    const pathKey = Object.keys(c.props).find((p) => p.endsWith('.path'))
    c.props[pathKey].keys[1].v = c.props[pathKey].keys[1].v.slice(0, 18)
    c.masks.push({ id: 'zz', kind: 'star', mode: 'add', invert: false, enabled: true })
    c.effects.push({ id: 'fx1', type: 'dim', enabled: true, masks: [{ id: 'q', kind: 'rect', mode: 'nope' }] })
    const out = fromDoc({ version: 1, seq: 1, project: s.project, clips: [c] }, s)
    const r = out.clips[0]
    window.__editor.setState({ clips: out.clips })
    await window.__frame.framePixels(0)
    return { keys: r.props[pathKey].keys.length, v: r.props[pathKey].v.length, masks: r.masks.map((x) => x.kind), fx: r.effects[0].masks, size: !!r.props['mask:q.size'] }
  })
  ok(broken.keys === 0 && broken.v === 24 && broken.masks.join() === 'path,linear' && broken.fx[0].mode === 'add' && broken.size, `битый документ открывается: ключи сняты, значение цело, непонятная маска пропущена (${JSON.stringify(broken)})`)
}

section('Маска эффекта из карточки, 3D-слой, качество 4K')
{
  await reset([1280, 720])
  const id = await rect('Фигура', [255, 255, 255], { rect: [240, 110, 800, 500] })
  await select(id)
  await wait(200)
  const fx = await addFx(id, 'dim')
  await setProp(id, `fx:dim:${fx}.amount`, 1)
  await wait(120)
  ok((await page.locator(`[data-effect="${fx}"] [data-effect-mask-dot]`).count()) === 0, 'без масок точки на значке нет')
  await page.locator(`[data-effect="${fx}"] [data-effect-masks] button`).click()
  await page.locator(`[data-effect="${fx}"] [data-mask-tools="${fx}"] [data-mask-add="ellipse"]`).click()
  await wait(150)
  const c = await clipOf(id)
  ok(c.masks.length === 0 && c.effects[0].masks?.length === 1, 'кнопка в карточке добавляет маску эффекту')
  ok((await page.locator(`[data-effect="${fx}"] [data-effect-mask-dot]`).count()) === 1, 'точка на значке: у эффекта есть маска')
  const [inE, outE] = await pixels(0, [[640, 360], [300, 360]])
  ok(inE[0] === 0 && outE[0] === 255, `затемнение только в эллипсе: ${inE[0]} | ${outE[0]}`)
  ok((await page.locator('[data-mask-overlay="ellipse"]').count()) === 1, 'маска эффекта правится на холсте так же')
  await shot('v2-06-effect-mask')

  // Слой, повёрнутый в 3D: ручки и рендер на одной плоскости
  await reset([1280, 720])
  const t = await rect('3D', [255, 255, 255], { rect: [240, 110, 800, 500], rotation: [20, 35, 0] })
  await select(t)
  await wait(200)
  const tm = await addMask(t, 'rect', { size: [300, 200, 0] }, null, { w: 800, h: 500 })
  await ev(({ t, tm }) => window.__layerMasks.selectMask(t, tm), { t, tm })
  await wait(200)
  const proj = await ev(() => {
    const s = window.__editor.getState()
    const c = window.__comp
    const b = c.render({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, time: 0.0167, W: c.W, H: c.H, video: () => null })[0]
    const pose = window.__space.framePose(s.project)
    const at = (x, y) => window.__space.toScreen(pose, window.__transform.applyMat4(b.m4, x, y, 0), s.project)
    return { corner: at(150, 100), inside: at(140, 90), outside: at(160, 0), edgeIn: at(145, 0) }
  })
  const h = await centerOf('[data-mask-handle="1,1"]')
  const sc = await stageAt(proj.corner.x, proj.corner.y)
  ok(Math.hypot(h[0] - sc[0], h[1] - sc[1]) < 1, `ручка угла в перспективе там же, где угол маски: ${Math.hypot(h[0] - sc[0], h[1] - sc[1]).toFixed(2)} px`)
  const [pi, po, pe] = await pixels(0, [[Math.round(proj.inside.x), Math.round(proj.inside.y)], [Math.round(proj.outside.x), Math.round(proj.outside.y)], [Math.round(proj.edgeIn.x), Math.round(proj.edgeIn.y)]])
  ok(pi[0] > 200 && po[0] === 0 && pe[0] > 200, `рендер на той же плоскости: внутри ${pi[0]}, снаружи ${po[0]}`)
  await shot('v2-06-3d-overlay')

  // Качество 4K: те же края, только чётче
  await reset([640, 360])
  const q = await rect('Белый', [255, 255, 255])
  await addMask(q, 'ellipse', { size: [300, 200, 0], center: [40, 0, 0], feather: 30 })
  const full = await rowR(0, 180, 300, 560)
  await ev(() => window.__editor.getState().setProject({ quality: 2 }))
  const W2 = await ev(async () => (await window.__frame.framePixels(0)).W)
  const dbl = await rowR(0, 361, 600, 1120)
  await ev(() => window.__editor.getState().setProject({ quality: 1 }))
  const avg = full.map((_, i) => (dbl[2 * i] + dbl[2 * i + 1]) / 2)
  ok(W2 === 1280 && maxErr(full, avg) <= 2, `качество ×2: те же края в долях кадра, ошибка ${maxErr(full, avg).toFixed(1)} (ширина ${W2})`)
}

section('Почти нейтральная маска, папка, корректирующий в монтаже, порядок мышью')
{
  await reset()
  await rect('Фон', [40, 90, 200])
  const id = await rect('Фигура', [230, 120, 40], { rect: [100, 60, 400, 220], rotation: [0, 0, 12] })
  await snap('noMask')
  // Слой с маской идёт через цепочку эффектов: её же проходит слой с нейтральным эффектом. С ним кадр до байта
  const nfx = await addFx(id, 'dim')
  await setProp(id, `fx:dim:${nfx}.amount`, 0)
  await snap('neutralFx')
  await ev(({ id, nfx }) => window.__effects.removeEffect(id, nfx), { id, nfx })
  const m = await addMask(id, 'rect', { size: [2000, 2000, 0] })
  await snap('bigMask')
  let d = await diff('neutralFx', 'bigMask')
  ok(d.max === 0, `маска шире слоя = нейтральный эффект, до байта (${d.cnt})`)
  // Против слоя без цепочки — только пересэмплированный край повёрнутого слоя, как у любого эффекта
  d = await diff('noMask', 'bigMask')
  ok(d.max <= 1, `и против слоя без цепочки не больше уровня на краю (${d.cnt}, ${d.max})`)
  await setProp(id, mp(m, 'opacity'), 0.9999)
  await snap('almost')
  d = await diff('noMask', 'almost')
  ok(d.max <= 1, `непрозрачность маски 99,99%: не больше уровня (${d.cnt}, ${d.max})`)
  await setProp(id, mp(m, 'opacity'), 1)
  // Слой в папке: та же маска, тот же кадр
  await setProp(id, mp(m, 'size'), [200, 120, 0])
  await snap('loose')
  await ev((id) => { window.__editor.getState().setSelection([id]); window.__groups.groupSelection() }, id)
  await wait(100)
  await snap('inFolder')
  d = await diff('loose', 'inFolder')
  ok(d.max === 0, `слой с маской в папке: кадр тот же (${d.cnt})`)
  // Выбор маски — не шаг истории
  await settle()
  const can0 = await ev(() => window.__editor.getState().canUndo)
  await ev(({ id, m }) => window.__layerMasks.selectMask(id, m), { id, m })
  await settle()
  const st = await ev(() => ({ can: window.__editor.getState().canUndo, sel: window.__editor.getState().maskSel }))
  await ev(() => window.__history.undo())
  const stillSel = await ev(() => window.__editor.getState().maskSel)
  ok(st.sel?.maskId === m && !!stillSel && can0 === st.can, 'выбор маски в историю не попадает')

  // Корректирующий слой с маской: разрез, отмена, перезагрузку проверяют общие разделы
  await reset()
  await rect('Белый', [255, 255, 255])
  const a = await adjust('Корр')
  const fx = await addFx(a, 'dim')
  await setProp(a, `fx:dim:${fx}.amount`, 1)
  await addMask(a, 'rect', { size: [100, 100, 0] })
  await addMask(a, 'ellipse', { size: [100, 100, 0], center: [150, 0, 0] }, fx)
  const right = await ev((a) => window.__cuts.splitClip(a, 1), a)
  const parts = await ev(() => window.__editor.getState().clips.filter((c) => c.kind === 'adjust').map((c) => [c.masks.length, c.effects[0].masks.length]))
  ok(!!right && parts.length === 2 && parts.every(([x, y]) => x === 1 && y === 1), `разрез корректирующего: маски у обеих частей ${JSON.stringify(parts)}`)

  // Порядок масок перетаскиванием за ручку строки
  await reset([1280, 720])
  const s = await rect('Фигура', [255, 255, 255], { rect: [240, 110, 800, 500] })
  await select(s)
  await wait(200)
  const m1 = await addMask(s, 'rect', {}, null, { w: 800, h: 500 })
  const m2 = await addMask(s, 'ellipse', {}, null, { w: 800, h: 500 })
  await wait(150)
  await page.locator(`[data-mask="${m2}"]`).scrollIntoViewIfNeeded()
  await wait(100)
  const grip = await centerOf(`[data-mask="${m2}"] [data-mask-grip]`)
  const top = await page.locator(`[data-mask="${m1}"]`).boundingBox()
  await page.mouse.move(grip[0], grip[1])
  await page.mouse.down()
  for (let i = 1; i <= 8; i++) await page.mouse.move(grip[0], grip[1] + ((top.y + 4 - grip[1]) * i) / 8)
  await page.mouse.up()
  await wait(120)
  const order = (await clipOf(s)).masks.map((x) => x.id)
  ok(order[0] === m2 && order[1] === m1, 'ручка строки меняет порядок масок')
}

ok(errors.length === 0, `нет ошибок в консоли${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`)
await app.close()
finish()
