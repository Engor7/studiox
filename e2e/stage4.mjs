// Этап 4: опорная точка и траектория на холсте.
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { exportFrame, exportTo, finish, fixtures, hookPng, importFile, log, near, ok, open, OUT, psnrOf, section } from './lib.mjs'

const { video, image } = fixtures()
const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const clip = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const settle = () => page.waitForTimeout(340)

const reset = (size = [540, 960]) =>
  ev((size) => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], rowView: {}, selection: [], keySelection: new Set(), graphOpen: false, graphMode: 'value', graphFocus: null, range: null })
    S.getState().setProject({ width: size[0], height: size[1], fps: 30 })
    window.__keys.clearKeyClipboard()
    window.__playback.seek(0)
  }, size)

/** Слой с ключами. values: { path: [[кадр, значение], …] }, statics: значения без ключей. */
const makeClip = async (kind, values = {}, statics = {}, extra = {}) => {
  const id = await ev(({ kind, values, statics, extra }) => {
    const S = window.__editor
    const k = window.__keys
    if (kind === 'text') S.getState().addText({ name: extra.name ?? 'Текст', text: extra.text ?? 'Текст', duration: extra.duration ?? 6 }, { fontSize: 90 })
    else {
      const s = S.getState()
      s.addClip(window.__project.newShapeClip(s.project, extra.start ?? 0))
      S.getState().updateClip(S.getState().selection.at(-1), { duration: extra.duration ?? 6, name: extra.name ?? 'Фигура' })
    }
    const id = S.getState().selection.at(-1)
    for (const path in statics) k.writeProp(id, path, statics[path])
    for (const path in values) {
      let first = true
      for (const [f, v] of values[path]) {
        const c = S.getState().clips.find((x) => x.id === id)
        window.__playback.seek(c.start + f / 30 + 1e-4)
        if (first) k.toggleAnim(id, path)
        k.writeProp(id, path, v)
        first = false
      }
    }
    return id
  }, { kind, values, statics, extra })
  await settle()
  return id
}

const select = (id) => ev((id) => window.__editor.getState().select(id), id)
const seek = async (f) => {
  await ev((f) => window.__playback.seek(f / 30 + 1e-4), f)
  await page.waitForTimeout(80)
}

/** Точка проекта на экране. */
const screen = (x, y) =>
  ev(({ x, y }) => {
    const r = document.querySelector('[data-stage-input]').getBoundingClientRect()
    const p = window.__editor.getState().project
    return { x: r.left + (x / p.width) * r.width, y: r.top + (y / p.height) * r.height, unit: p.width / r.width }
  }, { x, y })

/** Мировое положение точки слоя в момент кадра f: независимый расчёт через матрицу. */
const worldOf = (id, f, lx, ly) =>
  ev(({ id, f, lx, ly }) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === id)
    const m = window.__transform.worldMat4(s.clips, c, f / 30 + 1e-6, 30)
    return window.__transform.applyMat4(m, lx, ly, 0).slice(0, 2)
  }, { id, f, lx, ly })

/** Опорная точка слоя в мире в момент кадра f. */
const pivotOf = (id, f) =>
  ev(({ id, f }) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === id)
    const t = f / 30 + 1e-6
    const a = window.__anim.vecAt(c, 'anchor', t, 30)
    return window.__transform.applyMat4(window.__transform.worldMat4(s.clips, c, t, 30), a[0], a[1], 0).slice(0, 2)
  }, { id, f })

/** Значок опорной точки на экране. */
const anchorIcon = (id) =>
  ev((id) => {
    const g = document.querySelector(`[data-anchor="${id}"] circle`)
    if (!g) return null
    const svg = g.ownerSVGElement.getBoundingClientRect()
    return { x: svg.left + Number(g.getAttribute('cx')), y: svg.top + Number(g.getAttribute('cy')) }
  }, id)

const drag = async (x0, y0, x1, y1, opts = {}) => {
  if (opts.alt) await page.keyboard.down('Alt')
  await page.mouse.move(x0, y0)
  await page.mouse.down()
  await page.mouse.move((x0 + x1) / 2, (y0 + y1) / 2, { steps: 3 })
  if (opts.shiftDuring) await page.keyboard.down('Shift')
  await page.mouse.move(x1, y1, { steps: 3 })
  await page.mouse.up()
  if (opts.shiftDuring) await page.keyboard.up('Shift')
  if (opts.alt) await page.keyboard.up('Alt')
  await page.waitForTimeout(60)
}

/** Снимок кадров рендера и сверка с ним: число отличающихся байт и наибольшее отличие. */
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

const pathOf = (id) =>
  ev((id) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === id)
    const v = window.__comp.view
    const g = window.__path.buildPath(s.clips, c, 30, s.keySelection, { pose: v.pose, project: v.size })
    return g && { dots: g.dots, keys: g.keys.map((k) => ({ id: k.key.id, f: k.key.f, i: k.i, x: k.x, y: k.y, selected: k.selected, shape: k.shape })), handles: g.handles, runs: g.line.length }
  }, id)

// ---------------------------------------------------------------------------------------------
section('Опорная точка: значок, Pan Behind, пиксели кадра не меняются')
{
  await reset()
  const id = await makeClip('shape', {}, { position: [270, 480, 0], rotation: [0, 0, 30], scale: [0.7, 1.3, 1] }, { name: 'Поворот и масштаб' })
  await select(id)
  await seek(10)
  let icon = await anchorIcon(id)
  ok(!!icon, 'у выделенного слоя виден значок опорной точки')
  let at = await screen(270, 480)
  ok(near(icon.x, at.x, 0.6) && near(icon.y, at.y, 0.6), 'по умолчанию — в центре слоя, там где позиция')
  await shot('400-anchor-default')
  await snap('a', [0, 10, 40])
  await drag(icon.x, icon.y, icon.x + 47, icon.y - 31)
  let c = await clip(id)
  const a1 = c.props.anchor.v
  ok(a1[0] !== 0 || a1[1] !== 0, `опорная точка сдвинулась: ${a1[0].toFixed(1)}, ${a1[1].toFixed(1)}`)
  ok(c.props.position.v[0] !== 270, `позиция компенсирована: ${c.props.position.v[0].toFixed(1)}, ${c.props.position.v[1].toFixed(1)}`)
  const d1 = await diff('a', [0, 10, 40])
  ok(d1.cnt === 0, `пиксели кадра не изменились: отличий ${d1.cnt}, наибольшее ${d1.max}`)
  await shot('401-anchor-moved')
  icon = await anchorIcon(id)
  const unit = (await screen(0, 0)).unit
  const piv = await pivotOf(id, 10)
  const pivS = await screen(piv[0], piv[1])
  ok(near(icon.x, pivS.x, 0.6) && near(icon.y, pivS.y, 0.6), 'значок там, где опорная точка на холсте')
  void unit
  // Инспектор показывает то же
  const shown = await page.locator('aside [data-prop="anchor"] [data-numfield]').first().innerText()
  ok(shown.replace(',', '.').startsWith(a1[0].toFixed(1).replace(/\.0$/, '').slice(0, 3)), `значение в инспекторе: ${shown}`)
  // ⌘Z
  await settle()
  await page.keyboard.press('Meta+KeyZ')
  c = await clip(id)
  ok(c.props.anchor.v[0] === 0 && c.props.position.v[0] === 270, '⌘Z возвращает опорную точку и позицию одним шагом')
  await settle()
  // ⌥ — без компенсации: позиция та же, слой едет
  icon = await anchorIcon(id)
  await drag(icon.x, icon.y, icon.x + 40, icon.y, { alt: true })
  c = await clip(id)
  ok(c.props.anchor.v[0] !== 0 && c.props.position.v[0] === 270 && c.props.position.v[1] === 480, `⌥: позиция не меняется, опорная точка ${c.props.anchor.v[0].toFixed(1)}`)
  const d2 = await diff('a', [10])
  ok(d2.cnt > 0, 'и слой сдвинулся на холсте')
  const iconAlt = await anchorIcon(id)
  ok(near(iconAlt.x, icon.x, 0.6) && near(iconAlt.y, icon.y, 0.6), 'значок остаётся там, где позиция')
  await settle()
  await page.keyboard.press('Meta+KeyZ')
  await settle()
  // Прилипание к углу рамки и сброс двойным кликом
  c = await clip(id)
  const box = { x0: -c.props.size.v[0] / 2, y0: -c.props.size.v[1] / 2 }
  const corner = await worldOf(id, 10, box.x0, box.y0)
  const cs = await screen(corner[0], corner[1])
  icon = await anchorIcon(id)
  await drag(icon.x, icon.y, cs.x + 4, cs.y - 3)
  c = await clip(id)
  ok(near(c.props.anchor.v[0], box.x0, 1e-6) && near(c.props.anchor.v[1], box.y0, 1e-6), `прилипание к углу рамки: ${c.props.anchor.v[0]}, ${c.props.anchor.v[1]}`)
  const d3 = await diff('a', [10])
  ok(d3.cnt === 0, 'пиксели те же')
  await shot('402-anchor-corner')
  await settle()
  // Обратно в центр — прилипает к нему
  {
    const ctr = await worldOf(id, 10, 0, 0)
    const cc = await screen(ctr[0], ctr[1])
    icon = await anchorIcon(id)
    await drag(icon.x, icon.y, cc.x + 3, cc.y + 4)
    c = await clip(id)
    ok(near(c.props.anchor.v[0], 0, 1e-6) && near(c.props.anchor.v[1], 0, 1e-6), 'прилипание к центру слоя')
    ok(near(c.props.position.v[0], 270, 1e-6) && near(c.props.position.v[1], 480, 1e-6), 'позиция вернулась')
    ok((await diff('a', [0, 10, 40])).cnt === 0, 'и пиксели те же')
    await settle()
  }
  // Значок не мешает работать с рамкой: клик, ⌘ + клик, двойной клик, Shift, N
  {
    icon = await anchorIcon(id)
    const before = await clip(id)
    await page.mouse.click(icon.x, icon.y)
    await page.waitForTimeout(60)
    const after = await clip(id)
    ok(JSON.stringify(after.props.anchor) === JSON.stringify(before.props.anchor), 'простой клик по значку опорную точку не двигает')
    ok((await ev(() => window.__editor.getState().selection.length)) === 1, 'и выделение остаётся')
    // Рядом со значком слой двигается как обычно
    const px = before.props.position.v[0]
    await drag(icon.x + 20, icon.y, icon.x + 50, icon.y)
    ok((await clip(id)).props.position.v[0] !== px, 'в 20 px от значка слой двигается за рамку')
    await settle()
    await page.keyboard.press('Meta+KeyZ')
    await settle()
    // N выключает прилипание
    await page.keyboard.press('KeyN')
    icon = await anchorIcon(id)
    const ctr = await worldOf(id, 10, 0, 0)
    const cc = await screen(ctr[0], ctr[1])
    await drag(icon.x, icon.y, cc.x + 40, cc.y + 3)
    await page.mouse.move(cc.x + 3, cc.y + 3)
    icon = await anchorIcon(id)
    await drag(icon.x, icon.y, cc.x + 3, cc.y + 3)
    c = await clip(id)
    ok(Math.hypot(c.props.anchor.v[0], c.props.anchor.v[1]) > 1, 'с выключенным прилипанием точка не цепляется за центр')
    await page.keyboard.press('KeyN')
    await settle()
    await page.keyboard.press('Meta+KeyZ')
    await settle()
    // Несколько выделенных — значка нет: слой берут за середину
    const other = await makeClip('shape', {}, { position: [100, 100, 0] }, { name: 'Другой' })
    await ev(({ id, other }) => window.__editor.getState().setSelection([id, other]), { id, other })
    await page.waitForTimeout(80)
    ok((await page.locator('[data-anchor]').count()) === 0, 'при нескольких выделенных значка нет')
    await ev((other) => window.__edit && window.__cuts.deleteClip(other, false), other)
    await select(id)
    await seek(10)
    await settle()
  }
}

section('Опорная точка на всех типах слоёв')
{
  await reset()
  await importFile(page, video, 1)
  await page.waitForTimeout(400)
  await importFile(page, image, 2)
  const ids = await ev(() => {
    const S = window.__editor
    const c = S.getState().clips
    const V = c.find((x) => x.kind === 'video').id
    const I = c.find((x) => x.kind === 'image').id
    S.getState().updateClip(I, { duration: 6 })
    const k = window.__keys
    k.writeProp(V, 'scale', [0.6, 0.6, 1])
    k.writeProp(V, 'rotation', [0, 0, -12])
    k.writeProp(I, 'scale', [0.5, 0.5, 1])
    k.writeProp(I, 'rotation', [0, 0, 17])
    k.writeProp(I, 'position', [180, 300, 0])
    S.getState().addText({ text: 'Опора', duration: 6 }, { fontSize: 80, rotation: [0, 0, 8], position: [300, 700, 0] })
    return { V, I, T: S.getState().selection.at(-1) }
  })
  await settle()
  await seek(20)
  await page.waitForTimeout(300)
  for (const [label, id] of [['видео', ids.V], ['картинка', ids.I], ['текст', ids.T]]) {
    await select(id)
    await page.waitForTimeout(120)
    await snap('t', [20])
    const icon = await anchorIcon(id)
    await drag(icon.x, icon.y, icon.x - 37, icon.y + 53)
    const c = await clip(id)
    const d = await diff('t', [20])
    ok(c.props.anchor.v[0] !== 0 && d.max <= 1, `${label}: опорная точка сдвинута, кадр тот же: наибольшее отличие ${d.max}, байт ${d.cnt}`)
  }
  await shot('403-anchor-types')
}

section('Опорная точка и анимация')
{
  // Анимированная позиция: вся анимация сохраняется на всех кадрах
  await reset()
  const id = await makeClip('shape', { position: [[0, [120, 200, 0]], [40, [420, 300, 0]], [90, [200, 800, 0]]] }, { rotation: [0, 0, 20], scale: [0.6, 0.6, 1] }, { name: 'Путь' })
  await select(id)
  await seek(25)
  const frames = [0, 13, 25, 40, 66, 90, 120]
  await snap('p', frames)
  let icon = await anchorIcon(id)
  await drag(icon.x, icon.y, icon.x + 30, icon.y + 20)
  let c = await clip(id)
  ok(c.props.position.keys.length === 3, 'ключей позиции столько же, новый не появился')
  ok(c.props.anchor.keys.length === 0, 'опорная точка без ключей')
  const d = await diff('p', frames)
  ok(d.cnt === 0, `анимированная позиция: все кадры те же: отличий ${d.cnt}`)
  await settle()

  // Анимированный поворот: текущий кадр тот же, на остальных слой вращается вокруг новой точки
  await reset()
  const r = await makeClip('shape', { rotation: [[0, [0, 0, 0]], [60, [0, 0, 90]]] }, { position: [270, 480, 0] }, { name: 'Вращение' })
  await select(r)
  await seek(30)
  await snap('r', [30])
  icon = await anchorIcon(r)
  await drag(icon.x, icon.y, icon.x + 45, icon.y + 25)
  ok((await diff('r', [30])).cnt === 0, 'анимированный поворот: текущий кадр тот же')
  const p0 = await pivotOf(r, 0)
  const p1 = await pivotOf(r, 60)
  ok(near(p0[0], p1[0], 1e-6) && near(p0[1], p1[1], 1e-6), `вращение идёт вокруг опорной точки: она неподвижна (${p0[0].toFixed(1)}, ${p0[1].toFixed(1)})`)
  await settle()

  // Анимированная опорная точка: пишется ключ, текущий кадр тот же
  await reset()
  const a = await makeClip('shape', { anchor: [[0, [0, 0, 0]], [60, [40, 0, 0]]] }, { position: [270, 480, 0] }, { name: 'Ключи опоры' })
  await select(a)
  await seek(30)
  await snap('k', [30])
  icon = await anchorIcon(a)
  await drag(icon.x, icon.y, icon.x + 20, icon.y + 40)
  c = await clip(a)
  ok(c.props.anchor.keys.some((k) => k.f === 30), `опорная точка с секундомером: ключ на кадре плейхеда: ${c.props.anchor.keys.map((k) => k.f)}`)
  ok((await diff('k', [30])).cnt === 0, 'текущий кадр тот же')
  await settle()
}

section('Масштаб идёт вокруг опорной точки')
{
  await reset()
  // Уголки фигуры меняют её размер (с этапа 06f), масштаб уголками — у текста, картинки и видео
  const id = await makeClip('text', {}, { position: [270, 480, 0] }, { name: 'Масштаб' })
  await select(id)
  await seek(5)
  const icon = await anchorIcon(id)
  await drag(icon.x, icon.y, icon.x + 60, icon.y - 40)
  await settle()
  const before = await pivotOf(id, 5)
  const handle = await page.locator('[data-selection-handle="2"]').boundingBox()
  await drag(handle.x + 6, handle.y + 6, handle.x + 66, handle.y + 46)
  const c = await clip(id)
  ok(c.props.scale.v[0] > 1.05, `масштаб изменился: ${c.props.scale.v[0].toFixed(3)}`)
  const after = await pivotOf(id, 5)
  ok(near(after[0], before[0], 1e-6) && near(after[1], before[1], 1e-6), 'опорная точка на холсте не сдвинулась')
  await settle()
}

section('Внутри группы: опорная точка и путь там, где объект виден')
{
  await reset()
  const a = await makeClip('shape', { position: [[0, [60, 120, 0]], [30, [300, 200, 0]], [60, [150, 500, 0]]] }, { scale: [0.4, 0.4, 1] }, { name: 'Внутри', duration: 4 })
  const b = await makeClip('text', {}, { position: [100, 800, 0] }, { name: 'Рядом', duration: 4 })
  await ev(({ a, b }) => window.__editor.getState().setSelection([a, b]), { a, b })
  await page.keyboard.press('Meta+KeyG')
  await page.waitForTimeout(80)
  const g = await ev(() => window.__editor.getState().selection.at(-1))
  // Группа движется, повёрнута и уменьшена
  await ev((g) => {
    const k = window.__keys
    window.__playback.seek(1e-4)
    k.writeProp(g, 'rotation', [0, 0, 25])
    k.writeProp(g, 'scale', [0.8, 0.8, 1])
    k.toggleAnim(g, 'position')
    window.__playback.seek(60 / 30 + 1e-4)
    const p = window.__editor.getState().clips.find((c) => c.id === g).props.position
    k.writeProp(g, 'position', [p.v[0] + 150, p.v[1] + 90, 0])
  }, g)
  await settle()
  await select(g)
  await seek(20)
  await snap('g', [20])
  // Опорная точка самой группы
  let icon = await anchorIcon(g)
  const gw = await pivotOf(g, 20)
  let s = await screen(gw[0], gw[1])
  ok(near(icon.x, s.x, 0.6) && near(icon.y, s.y, 0.6), 'значок группы — там, где её опорная точка')
  await shot('410-group-anchor')
  await drag(icon.x, icon.y, icon.x + 50, icon.y + 30)
  ok((await diff('g', [20])).cnt === 0, 'опорная точка группы: кадр тот же')
  await settle()
  // Объект внутри
  await select(a)
  await page.waitForTimeout(100)
  icon = await anchorIcon(a)
  const aw = await pivotOf(a, 20)
  s = await screen(aw[0], aw[1])
  ok(near(icon.x, s.x, 0.6) && near(icon.y, s.y, 0.6), 'значок объекта в группе — там, где он виден')
  await snap('g2', [20])
  await drag(icon.x, icon.y, icon.x - 25, icon.y + 15)
  ok((await diff('g2', [20])).cnt === 0, 'опорная точка объекта в группе: кадр тот же')
  await settle()
  // Точки пути считаются в мире на своём времени: движение группы тоже в пути
  const data = await pathOf(a)
  let bad = 0
  for (const dot of data.dots) {
    const c = await pivotOf(a, dot.f)
    if (Math.abs(c[0] - dot.x) > 1e-6 || Math.abs(c[1] - dot.y) > 1e-6) bad++
  }
  ok(bad === 0 && data.dots.length === 120, `точка на каждом кадре в мировых координатах: ${data.dots.length} точек, расхождений ${bad}`)
  await shot('411-group-path')
  // Ключ пути тянется на холсте: на экране он там, где мышь
  const key = data.keys[1]
  const ks = await screen(key.x, key.y)
  await drag(ks.x, ks.y, ks.x + 40, ks.y - 30)
  const after = await pathOf(a)
  const k2 = after.keys[1]
  const want = await ev(({ key }) => {
    const r = document.querySelector('[data-stage-input]').getBoundingClientRect()
    const p = window.__editor.getState().project
    return { dx: (40 / r.width) * p.width, dy: (-30 / r.height) * p.height }
  }, { key })
  ok(near(k2.x, key.x + want.dx, 1) && near(k2.y, key.y + want.dy, 1), `правка переводится в координаты родителя: ключ на холсте сместился на ${(k2.x - key.x).toFixed(2)}, ${(k2.y - key.y).toFixed(2)}`)
  await settle()
  await page.keyboard.press('Meta+KeyZ')
  const undone = await pathOf(a)
  ok(near(undone.keys[1].x, key.x, 1e-6), '⌘Z')
  await settle()
}

section('Траектория: линия, точки на кадрах, ключи, скорость')
{
  await reset()
  const id = await makeClip('shape', { position: [[0, [80, 100, 0]], [60, [460, 100, 0]], [120, [460, 800, 0]]] }, { scale: [0.4, 0.4, 1] }, { name: 'Траектория' })
  await select(id)
  await seek(0)
  await page.waitForTimeout(100)
  let g = await pathOf(id)
  ok(g.dots.length === 180, `точка на каждом кадре окна: ${g.dots.length}`)
  ok(g.keys.length === 3, 'ключи на пути')
  ok((await page.locator(`[data-path="${id}"]`).count()) === 1, 'путь нарисован')
  await shot('420-path-linear')
  // Линейная: шаг точек постоянный; Easy Ease: у ключей часто, в середине редко
  const steps = (dots, a, b) => dots.slice(a, b).map((d, i, all) => (i ? Math.hypot(d.x - all[i - 1].x, d.y - all[i - 1].y) : null)).filter((x) => x !== null)
  const lin = steps(g.dots, 0, 61)
  ok(Math.max(...lin) - Math.min(...lin) < 1e-6, `линейная: шаг точек постоянный (${lin[0].toFixed(2)} пкс)`)
  await ev((id) => {
    const c = window.__editor.getState().clips.find((x) => x.id === id)
    window.__editor.setState({ keySelection: new Set(c.props.position.keys.map((k) => k.id)) })
    window.__keys.setKeyType('easy')
    window.__editor.setState({ keySelection: new Set() })
  }, id)
  await page.waitForTimeout(100)
  g = await pathOf(id)
  const eased = steps(g.dots, 0, 61)
  ok(eased[30] > eased[1] * 5, `Easy Ease: по плотности видна скорость: у ключа ${eased[1].toFixed(2)}, в середине ${eased[30].toFixed(2)} пкс на кадр`)
  await shot('421-path-eased')
  await ev((id) => {
    const c = window.__editor.getState().clips.find((x) => x.id === id)
    window.__editor.setState({ keySelection: new Set(c.props.position.keys.map((k) => k.id)) })
    window.__keys.setKeyType('linear')
    window.__editor.setState({ keySelection: new Set() })
  }, id)
  await settle()

  // Клик по ключу выделяет его; ручки появляются там, где не меняют прямую
  g = await pathOf(id)
  const k1 = g.keys[1]
  let s = await screen(k1.x, k1.y)
  await page.mouse.click(s.x, s.y)
  await page.waitForTimeout(80)
  ok((await ev(() => [...window.__editor.getState().keySelection])).join() === k1.id, 'клик по ключу на пути выделяет его')
  ok((await ev(() => window.__editor.getState().selection.length)) === 1, 'объект остаётся выделенным')
  g = await pathOf(id)
  ok(g.handles.length === 2 && g.handles.every((h) => h.ghost), `ручки выделенного ключа, пока только показаны: ${g.handles.length}`)
  ok((await page.locator('[data-path-handle][data-ghost]').count()) === 2, 'видны на холсте')
  await shot('422-path-ghost-handles')
  // Двигаем ключ на холсте
  const before = (await clip(id)).props.position.keys[1].v
  await drag(s.x, s.y, s.x + 25, s.y + 50)
  let c = await clip(id)
  const unit = (await screen(0, 0)).unit
  // Экранные координаты указателя округляются до половины пикселя: допуск в пиксель экрана
  ok(near(c.props.position.keys[1].v[0], before[0] + 25 * unit, unit) && near(c.props.position.keys[1].v[1], before[1] + 50 * unit, unit), `ключ на холсте: ${c.props.position.keys[1].v.slice(0, 2).map((x) => x.toFixed(1))}`)
  ok(c.props.position.keys.length === 3, 'новых ключей нет')
  await settle()
  await page.keyboard.press('Meta+KeyZ')
  await settle()
  // Shift — по оси
  g = await pathOf(id)
  s = await screen(g.keys[1].x, g.keys[1].y)
  await drag(s.x, s.y, s.x + 60, s.y + 4, { shiftDuring: true })
  c = await clip(id)
  ok(near(c.props.position.keys[1].v[1], before[1], 1e-9), `Shift: только по горизонтали: y ${c.props.position.keys[1].v[1]}`)
  await settle()
  await page.keyboard.press('Meta+KeyZ')
  await settle()

  // Ручка: путь изгибается, скорость та же
  g = await pathOf(id)
  const out = g.handles.find((h) => h.side === 'out')
  s = await screen(out.x, out.y)
  await drag(s.x, s.y, s.x - 80, s.y + 60)
  c = await clip(id)
  let k = c.props.position.keys[1]
  ok(!!k.path && (k.path.out[0] !== 0 || k.path.out[1] !== 0), `ручка появилась: ${k.path.out.slice(0, 2).map((x) => x.toFixed(1))}`)
  const cross = k.path.in[0] * k.path.out[1] - k.path.in[1] * k.path.out[0]
  const dot = k.path.in[0] * k.path.out[0] + k.path.in[1] * k.path.out[1]
  ok(Math.abs(cross) < 1e-6 * Math.abs(dot) && dot < 0, 'вторая ручка — на той же прямой, напротив: путь гладкий')
  const ghostLen = Math.hypot(k.path.in[0], k.path.in[1])
  ok(near(ghostLen, 380 / 3, 0.01), `длина второй ручки та же, что была: ${ghostLen.toFixed(1)}`)
  g = await pathOf(id)
  ok(g.handles.every((h) => !h.ghost), 'ручки настоящие')
  await shot('423-path-curved')
  // Линейная кривая времени по изогнутому пути: шаг точек постоянный
  const curvedSteps = steps(g.dots, 0, 61)
  const mean = curvedSteps.reduce((a, b) => a + b, 0) / curvedSteps.length
  const spread = Math.max(...curvedSteps.map((x) => Math.abs(x - mean))) / mean
  ok(spread < 0.01, `доля идёт по длине пути: шаг точек ${mean.toFixed(2)} ± ${(spread * 100).toFixed(2)}%`)
  // Длина пути: сумма шагов = длина кривой из таблицы
  const len = await ev((id) => {
    const c = window.__editor.getState().clips.find((x) => x.id === id)
    return window.__anim.segmentLength(c.props.position.keys[0], c.props.position.keys[1], 2)
  }, id)
  ok(near(curvedSteps.reduce((a, b) => a + b, 0), len, len * 0.002), `сумма шагов равна длине кривой: ${len.toFixed(1)}`)
  // Спр. Безье: точка на пути совпадает с формулой кубической кривой
  {
    const a = c.props.position.keys[0]
    const b = c.props.position.keys[1]
    const P = [a.v, [a.v[0] + (a.path?.out?.[0] ?? 0), a.v[1] + (a.path?.out?.[1] ?? 0)], [b.v[0] + b.path.in[0], b.v[1] + b.path.in[1]], b.v]
    const bez = (u, i) => (1 - u) ** 3 * P[0][i] + 3 * (1 - u) ** 2 * u * P[1][i] + 3 * (1 - u) * u * u * P[2][i] + u ** 3 * P[3][i]
    let worst = 0
    for (const d of g.dots.slice(1, 60)) {
      let best = Infinity
      for (let u = 0; u <= 1; u += 1 / 800) best = Math.min(best, Math.hypot(bez(u, 0) - d.x, bez(u, 1) - d.y))
      worst = Math.max(worst, best)
    }
    ok(worst < 0.5, `точки лежат на кубической кривой из ручек: наибольшее отклонение ${worst.toFixed(3)} пкс`)
  }
  await settle()
  await page.keyboard.press('Meta+KeyZ')
  c = await clip(id)
  ok(!c.props.position.keys[1].path, '⌘Z убирает ручки')
  await page.keyboard.press('Meta+Shift+KeyZ')
  await settle()
  // ⌥ — только эта ручка; разорванные ручки независимы
  g = await pathOf(id)
  let h = g.handles.find((x) => x.side === 'out')
  const inWas = (await clip(id)).props.position.keys[1].path.in
  s = await screen(h.x, h.y)
  await drag(s.x, s.y, s.x + 30, s.y + 30, { alt: true })
  c = await clip(id)
  k = c.props.position.keys[1]
  ok(k.path.in[0] === inWas[0] && k.path.in[1] === inWas[1], '⌥: вторая ручка на месте')
  await settle()
  g = await pathOf(id)
  h = g.handles.find((x) => x.side === 'in')
  const outWas = (await clip(id)).props.position.keys[1].path.out
  s = await screen(h.x, h.y)
  await drag(s.x, s.y, s.x - 20, s.y - 10)
  k = (await clip(id)).props.position.keys[1]
  ok(k.path.out[0] === outWas[0] && k.path.out[1] === outWas[1], 'разорванные ручки независимы и без ⌥')
  await shot('424-path-broken')
  await settle()
  // Правый клик по ключу: прямая траектория
  g = await pathOf(id)
  s = await screen(g.keys[1].x, g.keys[1].y)
  await page.mouse.click(s.x, s.y, { button: 'right' })
  await page.waitForTimeout(80)
  await shot('425-path-menu')
  await page.getByRole('button', { name: 'Прямая траектория' }).click()
  c = await clip(id)
  ok(!c.props.position.keys[1].path, 'меню: прямая траектория убирает ручки')
  const straight = await pathOf(id)
  const st2 = steps(straight.dots, 0, 61)
  ok(Math.max(...st2) - Math.min(...st2) < 1e-6, 'путь снова прямой')
  await settle()
  // Двойной клик — точное значение
  s = await screen(straight.keys[1].x, straight.keys[1].y)
  await page.mouse.dblclick(s.x, s.y)
  await page.waitForTimeout(100)
  ok((await page.locator('.fixed input').count()) === 1, 'двойной клик по ключу пути — ввод значения')
  await page.keyboard.type('333')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(80)
  ok((await clip(id)).props.position.keys[1].v[0] === 333, 'точное значение')
  await settle()
}

section('Ключ на изогнутом пути, удержание, редактор кривых')
{
  await reset()
  const id = await makeClip('shape', { position: [[0, [80, 100, 0]], [60, [460, 200, 0]], [120, [100, 800, 0]]] }, { scale: [0.4, 0.4, 1] }, { name: 'Кривой путь' })
  await ev((id) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    const p = c.props.position
    const keys = p.keys.map((k, i) => (i === 0 ? { ...k, path: { in: [0, 0, 0], out: [120, -200, 0] } } : i === 1 ? { ...k, path: { in: [90, -150, 0], out: [-90, 150, 0] } } : { ...k, path: { in: [-100, -300, 0], out: [0, 0, 0] } }))
    S.getState().updateClip(id, { props: { ...c.props, position: { ...p, keys } } })
    S.setState({ keySelection: new Set(keys.map((k) => k.id)) })
    window.__keys.setKeyType('easy')
    S.setState({ keySelection: new Set() })
  }, id)
  await settle()
  await select(id)
  await seek(0)
  const vals = () => ev((id) => {
    const c = window.__editor.getState().clips.find((x) => x.id === id)
    const out = []
    for (let f = 0; f <= 120; f++) out.push(window.__anim.evalProp(c.props.position, f).slice(0, 2))
    return out
  }, id)
  const worst = (a, b) => a.reduce((m, v, i) => Math.max(m, Math.hypot(v[0] - b[i][0], v[1] - b[i][1])), 0)
  const v0 = await vals()
  // ◆ на изогнутом отрезке: путь и скорость те же
  await ev((id) => {
    window.__playback.seek(23 / 30 + 1e-4)
    window.__keys.toggleKey(id, 'position')
  }, id)
  const v1 = await vals()
  ok(worst(v0, v1) < 0.15, `новый ключ на изогнутом пути: отличие ${worst(v0, v1).toFixed(4)} пкс`)
  // ⌘ + клик по пути на холсте
  const g0 = await pathOf(id)
  const dot = g0.dots[90]
  const sc = await screen(dot.x, dot.y)
  await page.keyboard.down('Meta')
  await page.mouse.click(sc.x, sc.y)
  await page.keyboard.up('Meta')
  await page.waitForTimeout(80)
  const c = await clip(id)
  ok(c.props.position.keys.some((k) => k.f === 90), `⌘ + клик по пути — ключ на этом кадре: ${c.props.position.keys.map((k) => k.f)}`)
  const v2 = await vals()
  ok(worst(v0, v2) < 0.3, `анимация та же: отличие ${worst(v0, v2).toFixed(4)} пкс`)
  ok((await ev(() => window.__editor.getState().selection.length)) === 1, 'выделение объекта не перебирается')
  await shot('430-path-keys-on-curve')
  // Скорость в редакторе кривых — по длине пути
  await reset()
  const s1 = await makeClip('shape', { position: [[0, [100, 100, 0]], [60, [500, 100, 0]]] }, {}, { name: 'Скорость по пути' })
  await ev((id) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    const p = c.props.position
    S.getState().updateClip(id, { props: { ...c.props, position: { ...p, keys: [{ ...p.keys[0], path: { in: [0, 0, 0], out: [0, 300, 0] } }, { ...p.keys[1], path: { in: [0, 300, 0], out: [0, 0, 0] } }] } } })
    window.__keys.toggleGraph()
    S.setState({ graphMode: 'speed' })
  }, s1)
  await page.waitForTimeout(150)
  const sp = await ev((id) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === id)
    const k = c.props.position.keys
    const len = window.__anim.segmentLength(k[0], k[1], 2)
    return { len, speed: window.__graph.keySpeeds(c, 'position', k, 0, 30).out }
  }, s1)
  ok(sp.len > 600 && near(sp.speed, sp.len / 2, 0.01), `скорость по длине пути: длина ${sp.len.toFixed(1)}, скорость ${sp.speed.toFixed(1)} пкс/с`)
  await shot('431-graph-curved-speed')
  await ev(() => window.__editor.setState({ graphMode: 'value' }))
  await page.waitForTimeout(150)
  await shot('432-graph-curved-value')
  await ev(() => window.__keys.toggleGraph())
  // Удержание: линия не соединяет ключи
  await reset()
  const hold = await makeClip('shape', { position: [[0, [100, 100, 0]], [30, [400, 100, 0]], [60, [400, 700, 0]]] }, {}, { name: 'Удержание' })
  await ev((id) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    S.setState({ keySelection: new Set([c.props.position.keys[0].id]) })
    window.__keys.setKeyType('hold')
    S.setState({ keySelection: new Set() })
  }, hold)
  await page.waitForTimeout(80)
  const gh = await pathOf(hold)
  ok(gh.runs === 2, `удержание разрывает линию пути: кусков ${gh.runs}`)
  await select(hold)
  await seek(0)
  await shot('433-path-hold')
}

section('Монтаж, группа и смена формата не ломают путь')
{
  await reset()
  const id = await makeClip('shape', { position: [[0, [80, 100, 0]], [50, [460, 200, 0]], [110, [100, 800, 0]]] }, { scale: [0.3, 0.3, 1], rotation: [0, 0, 15] }, { name: 'Монтаж', duration: 4 })
  await ev((id) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    const p = c.props.position
    const keys = p.keys.map((k, i) => (i === 0 ? { ...k, path: { in: [0, 0, 0], out: [150, -200, 0] } } : i === 1 ? { ...k, path: { in: [90, -150, 0], out: [-90, 150, 0] } } : { ...k, path: { in: [-100, -300, 0], out: [0, 0, 0] } }))
    S.getState().updateClip(id, { props: { ...c.props, position: { ...p, keys } } })
    S.setState({ keySelection: new Set(keys.map((k) => k.id)) })
    window.__keys.applyEaseToKeys({ kind: 'fn', fn: 'inOutCubic' })
    S.setState({ keySelection: new Set() })
  }, id)
  await settle()
  const frames = [0, 13, 31, 50, 72, 90, 110]
  await snap('m', frames)
  await ev((id) => {
    window.__editor.getState().select(id)
    window.__playback.seek(1.2 + 1e-4)
    window.__cuts.splitAtPlayhead()
  }, id)
  await page.waitForTimeout(60)
  ok((await diff('m', frames)).cnt === 0, 'разрез посреди изогнутого пути: кадры те же')
  await ev(() => {
    const s = window.__editor.getState()
    window.__cuts.joinPair(s.clips[0].id, s.clips[1].id)
  })
  await page.waitForTimeout(60)
  ok((await diff('m', frames)).cnt === 0, 'склейка: кадры те же')
  ok((await clip(id)).props.position.keys[1].path, 'ручки на месте')
  await settle()
  // ⌘G и ⇧⌘G: на холсте всё там же
  await select(id)
  await page.keyboard.press('Meta+KeyG')
  await page.waitForTimeout(80)
  ok((await diff('m', frames)).cnt === 0, '⌘G: кадры те же')
  await page.keyboard.press('Meta+Shift+KeyG')
  await page.waitForTimeout(80)
  ok((await diff('m', frames)).cnt === 0, '⇧⌘G: кадры те же')
  await settle()
  // Повёрнутая группа: положить в неё и вынуть — кадры те же, ручки повернулись вместе с позицией
  {
    await ev(() => {
      const s = window.__editor.getState()
      s.addClip(window.__project.newGroupClip(s.project, 0, { duration: 4 }))
    })
    const grp = await ev(() => window.__editor.getState().selection.at(-1))
    await ev((grp) => {
      const k = window.__keys
      k.writeProp(grp, 'rotation', [0, 0, 33])
      k.writeProp(grp, 'scale', [0.7, 0.7, 1])
      k.writeProp(grp, 'position', [320, 500, 0])
    }, grp)
    await page.waitForTimeout(60)
    const outside = await pathOf(id)
    await ev(({ id, grp }) => window.__groups.moveIntoGroup([id], grp), { id, grp })
    await page.waitForTimeout(80)
    const inside = await pathOf(id)
    const moved = inside.dots.reduce((m, d, i) => Math.max(m, Math.hypot(d.x - outside.dots[i].x, d.y - outside.dots[i].y)), 0)
    ok(moved < 1e-6, `объект с изогнутым путём в повёрнутой группе: путь на холсте тот же, отличие ${moved.toExponential(1)} пкс`)
    await ev(({ id }) => window.__groups.takeOutOfGroup([id]), { id })
    await page.waitForTimeout(80)
    const d = await diff('m', [0, 50, 110])
    log(`  после группы: отличий ${d.cnt}, наибольшее ${d.max}`)
    ok(d.max <= 2, `в группу и обратно: кадры те же (наибольшее отличие ${d.max})`)
  }
  await settle()
  // Смена формата: путь масштабируется вместе с позицией
  await reset()
  const f1 = await makeClip('shape', { position: [[0, [80, 100, 0]], [60, [460, 300, 0]]] }, {}, { name: 'Формат' })
  await ev((id) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    const p = c.props.position
    S.getState().updateClip(id, { props: { ...c.props, position: { ...p, keys: [{ ...p.keys[0], path: { in: [0, 0, 0], out: [100, -80, 0] } }, { ...p.keys[1], path: { in: [40, 90, 0], out: [0, 0, 0] } }] } } })
  }, f1)
  await settle()
  const g0 = await pathOf(f1)
  await ev(() => window.__editor.getState().setProject({ width: 1080, height: 960 }))
  const g1 = await pathOf(f1)
  const key2 = (await clip(f1)).props.position.keys
  ok(near(key2[0].path.out[0], 200, 1e-9) && near(key2[0].path.out[1], -80, 1e-9), `смена формата: ручки масштабируются: ${key2[0].path.out.slice(0, 2)}`)
  ok(near(g1.keys[1].x, g0.keys[1].x * 2, 1e-6), 'ключи пути тоже')
  await settle()
  await page.keyboard.press('Meta+KeyZ')
  ok(near((await clip(f1)).props.position.keys[0].path.out[0], 100, 1e-9), '⌘Z: формат и ручки обратно')
  // Копия: ручки копируются, ключи — свои
  await settle()
  await ev((id) => {
    const c = window.__editor.getState().clips.find((x) => x.id === id)
    window.__editor.setState({ keySelection: new Set(c.props.position.keys.map((k) => k.id)) })
    window.__keys.copySelectedKeys()
  }, f1)
  const f2 = await makeClip('shape', {}, {}, { name: 'Копия' })
  await ev((id) => {
    window.__editor.getState().select(id)
    window.__playback.seek(1e-4)
    window.__keys.pasteKeys()
    window.__keys.clearKeyClipboard()
  }, f2)
  const pasted = (await clip(f2)).props.position.keys
  ok(pasted.length === 2 && near(pasted[0].path.out[0], 100, 1e-9), 'вставка ключей сохраняет ручки пути')
}

section('Экспорт с изогнутым путём: 9:16, 16:9, 1:1')
for (const [label, W, H] of [['9x16', 1080, 1920], ['16x9', 1920, 1080], ['1x1', 1080, 1080]]) {
  await reset([W, H])
  await importFile(page, video, 1)
  await page.waitForTimeout(400)
  await importFile(page, image, 2)
  await ev(({ W, H }) => {
    const S = window.__editor
    const s = S.getState()
    const I = s.clips.find((c) => c.kind === 'image').id
    S.getState().updateClip(I, { duration: 5 })
    S.getState().addText({ text: 'Путь', duration: 5 })
    const T = S.getState().selection.at(-1)
    const k = window.__keys
    const at = (t) => window.__playback.seek(t + 1e-4)
    at(0)
    k.writeProp(I, 'scale', [0.4, 0.4, 1])
    k.writeProp(I, 'anchor', [-120, -120, 0])
    k.toggleAnim(I, 'position')
    k.toggleAnim(I, 'rotation')
    k.toggleAnim(T, 'position')
    k.writeProp(I, 'position', [W * 0.15, H * 0.15, 0])
    k.writeProp(T, 'position', [W * 0.2, H * 0.8, 0])
    at(2.5)
    k.writeProp(I, 'position', [W * 0.85, H * 0.5, 0])
    k.writeProp(T, 'position', [W * 0.8, H * 0.8, 0])
    at(4.5)
    k.writeProp(I, 'position', [W * 0.2, H * 0.8, 0])
    k.writeProp(I, 'rotation', [0, 0, 200])
    k.writeProp(T, 'position', [W * 0.5, H * 0.2, 0])
    const patch = (id, fn) => {
      const c = S.getState().clips.find((x) => x.id === id)
      const p = c.props.position
      S.getState().updateClip(id, { props: { ...c.props, position: { ...p, keys: p.keys.map(fn) } } })
    }
    patch(I, (x, i) => (i === 0 ? { ...x, path: { in: [0, 0, 0], out: [W * 0.3, -H * 0.2, 0] } } : i === 1 ? { ...x, path: { in: [W * 0.2, -H * 0.3, 0], out: [-W * 0.2, H * 0.3, 0] } } : { ...x, path: { in: [W * 0.3, H * 0.1, 0], out: [0, 0, 0] } }))
    patch(T, (x, i) => (i === 1 ? { ...x, path: { in: [-W * 0.1, H * 0.1, 0], out: [W * 0.1, -H * 0.1, 0] } } : x))
    const c = S.getState().clips.find((x) => x.id === I)
    S.setState({ keySelection: new Set(c.props.position.keys.map((x) => x.id)) })
    k.setKeyType('smooth')
    S.setState({ keySelection: new Set(), selection: [I] })
    at(1)
  }, { W, H })
  await page.waitForTimeout(600)
  await shot(`440-format-${label}`)
  await ev(() => window.__editor.getState().select(null))
  const file = await exportTo(page, `stage4-${label}`)
  const info = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_frames', '-show_entries', 'stream=width,height,nb_read_frames', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim().split(',')
  ok(Number(info[0]) === W && Number(info[1]) === H, `размер файла: ${info[0]}×${info[1]}`)
  let worst = Infinity
  let at = -1
  const shift = []
  for (const n of [0, 11, 30, 47, 75, 100, 133]) {
    const a = path.join(OUT, 'tmp-hook.png')
    const b = path.join(OUT, 'tmp-exp.png')
    await hookPng(page, n, a)
    exportFrame(file, n, b)
    const p = psnrOf(a, b)
    if (p < worst) {
      worst = p
      at = n
    }
    if (n === 47) {
      const c = path.join(OUT, 'tmp-exp2.png')
      exportFrame(file, n + 2, c)
      shift.push([n, p, psnrOf(a, c)])
    }
  }
  ok(worst >= 33, `превью = экспорт: худший кадр ${at}, PSNR ${worst.toFixed(1)} дБ`)
  for (const [n, same, other] of shift) ok(same > other + 1, `кадр ${n} не сдвинут: ${same.toFixed(1)} против ${other.toFixed(1)} дБ у соседнего`)
}

section('Плавное воспроизведение: 60 fps, путь на холсте')
{
  await reset([1080, 1920])
  await importFile(page, video, 1)
  await ev(() => window.__editor.getState().setProject({ fps: 60 }))
  await page.waitForTimeout(400)
  await importFile(page, image, 2)
  await ev(() => {
    const S = window.__editor
    const k = window.__keys
    S.getState().updateClip(S.getState().clips.find((c) => c.kind === 'image').id, { duration: 6 })
    const at = (t) => window.__playback.seek(t + 1e-4)
    const ids = []
    for (let i = 0; i < 6; i++) {
      at(0)
      S.getState().addText({ text: `Строка ${i + 1}`, duration: 6 }, { fontSize: 110, position: [540, 240 + i * 240, 0] })
      const T = S.getState().selection.at(-1)
      ids.push(T)
      at(0.1)
      k.toggleAnim(T, 'position')
      at(2.5)
      k.writeProp(T, 'position', [200 + 90 * i, 300 + i * 200, 0])
      at(5.5)
      k.writeProp(T, 'position', [800, 200 + i * 240, 0])
      const c = S.getState().clips.find((x) => x.id === T)
      const p = c.props.position
      S.getState().updateClip(T, { props: { ...c.props, position: { ...p, keys: p.keys.map((x, j) => (j === 1 ? { ...x, path: { in: [-100, -200, 0], out: [100, 200, 0] } } : x)) } } })
    }
    S.getState().setSelection(ids)
    window.__playback.seek(0)
  })
  await page.waitForTimeout(800)
  await shot('450-many-paths')
  const measure = () => ev(async () => {
    const comp = window.__comp
    const pb = window.__playback
    let frames = 0
    const orig = comp.render.bind(comp)
    comp.render = (sc) => {
      frames++
      return orig(sc)
    }
    pb.seek(0.3)
    pb.play()
    await new Promise((res) => setTimeout(res, 700))
    const f0 = frames
    const t0 = performance.now()
    await new Promise((res) => setTimeout(res, 2500))
    const fps = ((frames - f0) * 1000) / (performance.now() - t0)
    pb.pause()
    comp.render = orig
    return fps
  })
  const runs = []
  for (let i = 0; i < 3 && !(runs.at(-1) >= 55); i++) runs.push(await measure())
  log(`  попытки: ${runs.map((x) => x.toFixed(1)).join(', ')} к/с`)
  ok(Math.max(...runs) >= 55, '60 fps с траекториями на шести выделенных слоях и видео')
  await ev(() => window.__editor.getState().setProject({ fps: 30 }))
}

ok(app.errors.length === 0, `нет ошибок в консоли: ${app.errors.length}`)
await app.close()
finish()
