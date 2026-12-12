// Дополнение 06f по просьбе пользователя: уголки и стороны фигуры меняют её «Размер», а не масштаб. Противоположный край на месте,
// ⇧ — пропорции, ⌥ — от центра, поворот, 3D, папка с масштабом, ключи, отмена. У картинки уголки — масштаб, стороны и ⇧ — растянуть,
// Ctrl или ⌘ — обрезать, размер в пикселях в инспекторе; слой «Маска» — ручки его маски.
import { OUT, finish, fixtures, importFile, ok, open, section } from './lib.mjs'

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

const matte = (id, src, p = {}) => ev(({ id, src, p }) => {
  const S = window.__editor
  const track = S.getState().clips.find((c) => c.id === src).track
  return window.__layerMasks.setMatte([id], track, p)
}, { id, src, p })
const maskLayer = (values = {}) => ev((values) => {
  const S = window.__editor
  const c = window.__project.newMaskLayerClip(S.getState().project, 0, { duration: 4 }, values)
  S.getState().setSelection([])
  S.getState().addClip(c)
  S.getState().setSelection([])
  return c.id
}, values)
const R = (p) => p[0]

const centerOf = async (sel) => {
  const b = await page.locator(sel).first().boundingBox()
  return [b.x + b.width / 2, b.y + b.height / 2]
}
const stageAt = (x, y) => ev(({ x, y }) => {
  const r = document.querySelector('[data-stage-input]').getBoundingClientRect()
  const P = window.__editor.getState().project
  return [r.left + (x / P.width) * r.width, r.top + (y / P.height) * r.height]
}, { x, y })
const kOf = () => ev(() => document.querySelector('[data-stage-input]').getBoundingClientRect().width / window.__editor.getState().project.width)
const dragBy = async (from, dx, dy, mods = []) => {
  for (const m of mods) await page.keyboard.down(m)
  await page.mouse.move(from[0], from[1])
  await page.mouse.down()
  for (let i = 1; i <= 6; i++) await page.mouse.move(from[0] + (dx * i) / 6, from[1] + (dy * i) / 6)
  await page.mouse.up()
  for (const m of mods) await page.keyboard.up(m)
  await wait(120)
}
const settle = () => ev(() => window.__history.checkpoint())
const v = async (id, p) => (await clipOf(id)).props[p].v
const near2 = (a, b, e = 1) => Math.abs(a[0] - b[0]) <= e && Math.abs(a[1] - b[1]) <= e

section('Фигура: уголки и стороны — размер')
{
  await reset([1280, 720])
  const id = await rect('Фигура', [255, 255, 255], { rect: [440, 210, 400, 300] })
  await ev((id) => { const S = window.__editor; const c = S.getState().clips.find((x) => x.id === id); S.getState().updateClip(id, { props: { ...c.props, radius: { v: 30, keys: [] }, strokeWidth: { v: 6, keys: [] } } }) }, id)
  await select(id)
  await wait(200)
  ok((await page.locator('[data-size-handle]').count()) === 8 && (await page.locator('[data-selection-handle]').count()) === 4, 'у фигуры восемь ручек: углы и стороны')
  const frame = page.locator('[data-selection-frame]')
  const marks = page.locator('[data-size-handle] g rect')
  const blue = 'rgb(61, 139, 255)', white = 'rgb(255, 255, 255)'
  ok(await frame.evaluate((el, blue) => {
    const s = getComputedStyle(el)
    return s.stroke === blue && s.strokeWidth === '1px' && s.filter === 'none'
  }, blue), 'тонкая синяя рамка без тени')
  ok(await marks.evaluateAll((els, [blue, white]) => els.length === 8 && els.every(el => {
    const s = getComputedStyle(el)
    return s.fill === white && s.stroke === blue && s.filter === 'none'
  }), [blue, white]), 'все восемь ручек белые с синей обводкой без тени')
  await shot('v2-06f-size-handles')
  await page.locator('[data-size-handle="1,0"]').hover()
  ok(await marks.evaluateAll((els, [blue, white]) => els.every(el => {
    const active = el.closest('[data-size-handle]').dataset.sizeHandle === '1,0'
    return getComputedStyle(el).fill === (active ? blue : white)
  }), [blue, white]), 'при наведении синим заполняется только правая ручка')
  const stage = page.locator('[data-stage-window]')
  await stage.screenshot({ path: `${OUT}/v2-06f-hover.png`, scale: 'css' })
  await ev(() => { document.documentElement.dataset.theme = 'light' })
  ok(await frame.evaluate(el => getComputedStyle(el).stroke === 'rgb(47, 116, 232)'), 'в светлой теме рамка использует более тёмный синий')
  await stage.screenshot({ path: `${OUT}/v2-06f-light.png`, scale: 'css' })
  await ev(() => { delete document.documentElement.dataset.theme })
  const k = await kOf()
  await settle()
  await dragBy(await centerOf('[data-size-handle="1,1"]'), 40 * k, 20 * k)
  let c = await clipOf(id)
  ok(near2(c.props.size.v, [440, 320]) && near2(c.props.position.v, [660, 370]) && c.props.scale.v.join() === '1,1,1', `правый нижний угол: размер ${c.props.size.v.slice(0, 2)}, левый верхний на месте, масштаб 100%`)
  ok(c.props.radius.v === 30 && c.props.strokeWidth.v === 6, 'скругление и обводка не растянуты')
  // Старый правый край — 840, новый — 880 (обводка 6 чёрная): белое за старым краем, пусто за новым
  const [inEdge, outEdge, below] = await pixels(0, [[860, 360], [890, 360], [640, 515]])
  ok(R(inEdge) === 255 && R(outEdge) === 0 && R(below) === 255, `в кадре край на новом месте: ${R(inEdge)} | ${R(outEdge)} | ${R(below)}`)
  await settle()
  await ev(() => window.__history.undo())
  ok(near2(await v(id, 'size'), [400, 300]) && near2(await v(id, 'position'), [640, 360]), 'отмена одним шагом возвращает и размер, и положение')
  // Верхняя сторона: только высота, нижний край на месте
  await dragBy(await centerOf('[data-size-handle="0,-1"]'), 15 * k, -30 * k)
  c = await clipOf(id)
  ok(near2(c.props.size.v, [400, 330]) && near2(c.props.position.v, [640, 345]), `верхняя сторона: ${c.props.size.v.slice(0, 2)}, позиция ${c.props.position.v.slice(0, 2)}`)
  // ⇧ — пропорции
  await dragBy(await centerOf('[data-size-handle="1,1"]'), 80 * k, 0, ['Shift'])
  c = await clipOf(id)
  ok(Math.abs(c.props.size.v[0] / c.props.size.v[1] - 400 / 330) < 0.01, `⇧: пропорции ${(c.props.size.v[0] / c.props.size.v[1]).toFixed(3)} при ${(400 / 330).toFixed(3)}`)
  // ⌥ — от центра: центр на месте, размер растёт вдвое быстрее
  const p0 = await v(id, 'position')
  const s0 = await v(id, 'size')
  await dragBy(await centerOf('[data-size-handle="1,0"]'), 20 * k, 0, ['Alt'])
  c = await clipOf(id)
  ok(near2(c.props.position.v, p0, 0.01) && Math.abs(c.props.size.v[0] - s0[0] - 40) <= 1, `⌥ от центра: ширина +${(c.props.size.v[0] - s0[0]).toFixed(1)}, центр на месте`)
  // Секундомер на размере: ключ на кадре
  await ev((id) => { window.__playback.seek(1); window.__keys.toggleAnim(id, 'size') }, id)
  await dragBy(await centerOf('[data-size-handle="1,1"]'), 10 * k, 10 * k)
  c = await clipOf(id)
  ok(c.props.size.keys.length === 1 && c.props.size.keys[0].f === 30, 'с секундомером размер ставит ключ на кадре')
}

section('Повёрнутая, в 3D и в папке с масштабом')
{
  await reset([1280, 720])
  const id = await rect('Фигура', [255, 255, 255], { rect: [440, 210, 400, 300], rotation: [0, 0, 30] })
  await select(id)
  await wait(200)
  await shot('v2-06f-size-rotated')
  const opp0 = await centerOf('[data-size-handle="-1,-1"]')
  await dragBy(await centerOf('[data-size-handle="1,1"]'), 30, 40)
  const opp1 = await centerOf('[data-size-handle="-1,-1"]')
  ok(Math.hypot(opp1[0] - opp0[0], opp1[1] - opp0[1]) < 1 && (await v(id, 'rotation'))[2] === 30, `поворот 30°: противоположный угол на месте (${Math.hypot(opp1[0] - opp0[0], opp1[1] - opp0[1]).toFixed(2)} px)`)
  const id3 = await rect('3D', [255, 255, 255], { rect: [100, 100, 300, 200], rotation: [25, 40, 0] })
  await select(id3)
  await wait(200)
  const o0 = await centerOf('[data-size-handle="1,-1"]')
  await dragBy(await centerOf('[data-size-handle="-1,1"]'), -30, 25)
  const o1 = await centerOf('[data-size-handle="1,-1"]')
  ok(Math.hypot(o1[0] - o0[0], o1[1] - o0[1]) < 1 && (await v(id3, 'size'))[0] > 300, `3D: размер ${(await v(id3, 'size')).slice(0, 2).map((x) => x.toFixed(1))}, противоположный угол на месте в перспективе`)
  // Папка с масштабом 200%: размер растёт на половину сдвига, угол на месте
  await reset([1280, 720])
  const inner = await rect('Внутри', [255, 255, 255], { rect: [540, 310, 200, 100] })
  const g = await ev((ids) => { window.__editor.getState().setSelection(ids); return window.__groups.groupSelection() }, [inner])
  await ev((g) => window.__keys.writeProp(g, 'scale', [2, 2, 1]), g)
  await select(inner)
  await wait(200)
  const k = await kOf()
  const q0 = await centerOf('[data-size-handle="-1,-1"]')
  await dragBy(await centerOf('[data-size-handle="1,1"]'), 40 * k, 20 * k)
  const q1 = await centerOf('[data-size-handle="-1,-1"]')
  ok(near2(await v(inner, 'size'), [220, 110]) && Math.hypot(q1[0] - q0[0], q1[1] - q0[1]) < 1, `в папке 200%: размер ${(await v(inner, 'size')).slice(0, 2)}, угол на месте`)
}

section('Картинка — масштаб, слой «Маска» — ручки маски')
{
  await reset([1280, 720])
  await importFile(page, fixtures().image, 1)
  const img = await ev(() => window.__editor.getState().clips.find((c) => c.kind === 'image').id)
  await select(img)
  await wait(200)
  ok((await page.locator('[data-selection-handle]').count()) === 4, 'у картинки четыре уголка масштаба (и стороны — растянуть)')
  const s0 = await v(img, 'scale')
  await dragBy(await centerOf('[data-selection-handle="2"]'), 30, 30)
  ok((await v(img, 'scale'))[0] > s0[0], 'уголок картинки меняет масштаб, как раньше')
  await select(null)
  await page.locator('button[title^="Маска —"]').click()
  await wait(150)
  const ml = await ev(() => window.__editor.getState().clips.find((c) => c.kind === 'mask').id)
  await select(null)
  await ev(() => window.__editor.setState({ maskSel: null }))
  await wait(100)
  await select(ml)
  await wait(200)
  ok((await ev(() => window.__editor.getState().maskSel?.clipId)) === ml && (await page.locator('[data-mask-overlay="ellipse"]').count()) === 1 && (await page.locator('[data-selection-handle]').count()) === 0, 'слой «Маска» выбран — сразу ручки его маски, без уголков масштаба')
  const m = (await clipOf(ml)).masks[0].id
  const sz0 = await v(ml, mp(m, 'size'))
  await dragBy(await centerOf('[data-mask-handle="1,1"]'), 30, 20)
  ok((await v(ml, mp(m, 'size')))[0] > sz0[0] && (await v(ml, 'scale')).join() === '1,1,1', 'уголок меняет размер маски, масштаб слоя не тронут')
}

section('Видео и картинка: растянуть, обрезать, размер в пикселях')
{
  // Картинка 640×640 в кадре 1280×720 вписана как 720×720 по центру, масштаб 100%
  await reset([1280, 720])
  await importFile(page, fixtures().image, 1)
  const img = await ev(() => window.__editor.getState().clips.find((c) => c.kind === 'image').id)
  await select(img)
  await wait(200)
  ok((await page.locator('[data-size-handle]').count()) === 8 && (await page.locator('[data-selection-handle]').count()) === 4, 'у картинки уголки и стороны')
  const k = await kOf()
  ok((await page.locator('[data-pixel-size]').count()) === 1 && (await page.locator('[data-pixel-size]').textContent()).replace(/\s/g, '').includes('720720'), `в инспекторе размер в пикселях: ${(await page.locator('[data-pixel-size]').textContent()).trim()}`)
  // Сторона — растянуть по одной оси вокруг опорной точки
  await settle()
  await dragBy(await centerOf('[data-size-handle="1,0"]'), 72 * k, 0)
  let sc = await v(img, 'scale')
  ok(Math.abs(sc[0] - 1.2) < 0.01 && sc[1] === 1, `правая сторона растягивает по X: ${sc.slice(0, 2).map((x) => x.toFixed(3))}`)
  ok((await page.locator('[data-pixel-size]').textContent()).replace(/\s/g, '').includes('864720'), 'размер в пикселях следует: 864 × 720')
  await settle()
  await ev(() => window.__history.undo())
  ok((await v(img, 'scale')).join() === '1,1,1', 'растяжение отменяется одним шагом')
  // ⇧ + уголок — без пропорций
  await dragBy(await centerOf('[data-size-handle="1,1"]'), 36 * k, 72 * k, ['Shift'])
  sc = await v(img, 'scale')
  ok(Math.abs(sc[0] - 1.1) < 0.01 && Math.abs(sc[1] - 1.2) < 0.01, `⇧ + уголок: ${sc.slice(0, 2).map((x) => x.toFixed(3))}`)
  // Уголок без клавиш — как раньше, пропорционально
  await ev((img) => window.__keys.writeProp(img, 'scale', [1, 1, 1]), img)
  await wait(120)
  await dragBy(await centerOf('[data-size-handle="1,1"]'), 36 * k, 10 * k)
  sc = await v(img, 'scale')
  ok(sc[0] > 1 && Math.abs(sc[0] - sc[1]) < 1e-9, `уголок без клавиш — пропорциональный масштаб: ${sc[0].toFixed(3)}`)
  await ev((img) => window.__keys.writeProp(img, 'scale', [1, 1, 1]), img)
  await wait(120)
  // Ctrl + сторона — обрезка: край срезается, картинка на месте
  const keep0 = await pixel(0, 500, 300)
  await settle()
  await dragBy(await centerOf('[data-size-handle="1,0"]'), -72 * k, 0, ['Control'])
  let c = await clipOf(img)
  ok(Math.abs(c.props.cropRight.v - 0.1) < 0.002 && c.props.scale.v.join() === '1,1,1', `Ctrl + правая сторона: обрезка справа ${(c.props.cropRight.v * 100).toFixed(1)}%, масштаб не тронут`)
  const [cut, keep1] = await pixels(0, [[990, 300], [500, 300]])
  ok(R(cut) === 0 && keep1.join() === keep0.join(), `срезанный край пуст, остальное на месте: ${R(cut)}, ${keep1}`)
  await settle()
  await ev(() => window.__history.undo())
  ok((await v(img, 'cropRight')) === 0, 'обрезка отменяется одним шагом')
  // ⌘ + уголок — две стороны сразу
  await dragBy(await centerOf('[data-size-handle="-1,-1"]'), 72 * k, 36 * k, ['Meta'])
  c = await clipOf(img)
  ok(Math.abs(c.props.cropLeft.v - 0.1) < 0.002 && Math.abs(c.props.cropTop.v - 0.05) < 0.002, `⌘ + уголок: слева ${(c.props.cropLeft.v * 100).toFixed(1)}%, сверху ${(c.props.cropTop.v * 100).toFixed(1)}%`)
  ok((await page.locator('[data-pixel-size]').textContent()).replace(/\s/g, '').includes('648684'), `размер в пикселях с обрезкой: ${(await page.locator('[data-pixel-size]').textContent()).trim()}`)
  // Повёрнутая картинка: обрезка не двигает содержимое
  await ev((img) => { window.__keys.writeProp(img, 'rotation', [0, 0, 20]); window.__keys.writeProp(img, 'cropLeft', 0); window.__keys.writeProp(img, 'cropTop', 0) }, img)
  await wait(150)
  const r0 = await pixel(0, 640, 360)
  await dragBy(await centerOf('[data-size-handle="0,1"]'), 0, -60 * k, ['Control'])
  const r1 = await pixel(0, 640, 360)
  ok((await v(img, 'cropBottom')) > 0.03 && r1.join() === r0.join(), `повёрнутая: обрезка снизу ${((await v(img, 'cropBottom')) * 100).toFixed(1)}%, центр картинки не сдвинулся`)
  // Ввод размера в пикселях меняет масштаб
  await ev((img) => { window.__keys.writeProp(img, 'rotation', [0, 0, 0]); window.__keys.writeProp(img, 'cropBottom', 0) }, img)
  await ev((img) => window.__editor.getState().updateClip(img, { scaleLock: false }), img)
  await wait(150)
  const field = page.locator('[data-pixel-size] [title^="Ширина"]')
  await field.click()
  await page.keyboard.press('Meta+A')
  await page.keyboard.type('1080')
  await page.keyboard.press('Enter')
  await wait(120)
  sc = await v(img, 'scale')
  ok(Math.abs(sc[0] - 1.5) < 1e-6 && sc[1] === 1, `ширина 1080 пикс без замка: масштаб ${sc.slice(0, 2)}`)
  await shot('v2-06f-media-handles')
}

ok(errors.length === 0, `нет ошибок в консоли${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}`)
await app.close()
finish()
