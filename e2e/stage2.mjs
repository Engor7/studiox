// Этап 2: новый рендер, мультивыделение, фигура, группы. Настоящий Chrome.
import fs from 'node:fs'
import path from 'node:path'
import { finish, fixtures, importFile, log, near, ok, open, OUT, section } from './lib.mjs'

const { video, image } = fixtures()
const app = await open()
const { page, shot } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const META = 'Meta'
const press = async (code, mods = []) => {
  for (const m of mods) await page.keyboard.down(m)
  await page.keyboard.press(code)
  for (const m of mods) await page.keyboard.up(m)
}
const settle = () => page.waitForTimeout(350)
const state = () => ev(() => {
  const s = window.__editor.getState()
  return { clips: s.clips, selection: [...s.selection], keys: [...s.keySelection], rowView: s.rowView, time: s.time }
})
const clip = async (id) => (await state()).clips.find((c) => c.id === id)
const byName = async (name) => (await state()).clips.find((c) => c.name === name)
const reset = () =>
  ev(() => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], rowView: {}, sectionOpen: {}, selection: [], keySelection: new Set(), range: null })
    S.getState().setProject({ width: 1080, height: 1920, background: '#000000', fps: 30 })
    window.__playback.seek(0)
  })
const seekFrame = (n) => ev((n) => window.__playback.seek(n / window.__editor.getState().project.fps + 1e-4), n)
/** Эталон: запомнить кадры. */
const remember = (frames, slot = 'base') =>
  ev(async ({ frames, slot }) => {
    window[slot] = {}
    for (const n of frames) window[slot][n] = (await window.__frame.framePixels(n)).data.slice()
  }, { frames, slot })
/** Сверка с эталоном: [кадр: байт, макс]. */
const compare = (frames, slot = 'base', shift = 0) =>
  ev(async ({ frames, slot, shift }) => {
    const out = []
    for (const n of frames) {
      const { data } = await window.__frame.framePixels(n + shift)
      const base = window[slot][n]
      let cnt = 0
      let max = 0
      for (let i = 0; i < data.length; i++) {
        const d = Math.abs(data[i] - base[i])
        if (d) {
          cnt++
          if (d > max) max = d
        }
      }
      if (cnt) out.push(`${n}: ${cnt} байт, до ${max}`)
    }
    return out
  }, { frames, slot, shift })
/** Пиксель кадра (x, y от верхнего левого угла проекта). */
const pixel = (n, x, y) =>
  ev(async ({ n, x, y }) => {
    const { data, W, H } = await window.__frame.framePixels(n)
    const i = (H - 1 - y) * W * 4 + x * 4
    return [data[i], data[i + 1], data[i + 2], data[i + 3]]
  }, { n, x, y })
/** Точка времени и строки на экране. */
const trackPoint = (track, t, part = 0.5) =>
  ev(({ track, t, part }) => {
    const area = document.querySelector('[data-timeline-scroll] .relative.touch-none.select-none')
    const el = area.querySelector(`[data-tl-row="t:${track}"]`)
    const a = area.getBoundingClientRect()
    const r = el.getBoundingClientRect()
    return { x: a.left + 10 + t * window.__view.view.pps, y: r.top + r.height * part }
  }, { track, t, part })
/** Экранная точка холста по пикселям проекта. */
const stagePoint = (x, y) =>
  ev(({ x, y }) => {
    const r = document.querySelector('[data-stage-input]').getBoundingClientRect()
    const p = window.__editor.getState().project
    return { x: r.left + (x / p.width) * r.width, y: r.top + (y / p.height) * r.height }
  }, { x, y })
const addShape = (name, values, partial = {}) =>
  ev(({ name, values, partial }) => {
    const S = window.__editor
    const s = S.getState()
    const c = window.__project.newShapeClip(s.project, partial.start ?? 0, { name, duration: partial.duration ?? 4 }, values)
    S.getState().select(null)
    S.getState().addClip(c)
    return S.getState().selection.at(-1)
  }, { name, values, partial })

// ---------------------------------------------------------------------------------------------
section('Цепочка проходов не переворачивает и не меняет картинку')
await importFile(page, image, 1)
await ev(() => {
  const S = window.__editor
  const c = S.getState().clips[0]
  S.getState().updateClip(c.id, { duration: 2 })
  window.__keys.writeProp(c.id, 'scale', [0.5, 0.7, 1])
  S.getState().addText({ text: 'Верх', duration: 2 }, { position: [300, 200, 0], fontSize: 120 })
  S.getState().select(null)
})
await page.waitForTimeout(300)
await remember([0], 'chain')
const chained = await ev(() => {
  // Группа в группе в группе: каждая с анимированной непрозрачностью (все значения 100%), то есть своя цель на уровень
  const S = window.__editor
  for (let i = 0; i < 6; i++) {
    S.getState().setSelection(S.getState().clips.filter((c) => !c.parent).map((c) => c.id))
    const id = window.__groups.groupSelection()
    window.__playback.seek(0)
    window.__keys.toggleAnim(id, 'opacity')
  }
  const s = S.getState()
  return { depth: s.clips.length, roots: s.clips.filter((c) => !c.parent).length }
})
ok(chained.roots === 1, `шесть вложенных групп: всего слоёв ${chained.depth}`)
{
  const diff = await compare([0], 'chain')
  ok(!diff.length, `шесть вложенных проходов дают ту же картинку${diff.length ? ` (${diff})` : ''}`)
}
await reset()

// ---------------------------------------------------------------------------------------------
section('Фигура: прямоугольник, скругление, заливка, обводка, ключи')
const redId = await addShape('Плашка', { size: [600, 300, 0], radius: 60, fill: [1, 0.2, 0.2, 1], strokeWidth: 20, stroke: [0.1, 0.1, 0.9, 1], position: [540, 960, 0] })
await page.waitForTimeout(150)
{
  const center = await pixel(0, 540, 960)
  ok(center[0] > 250 && center[1] < 60, `заливка: ${center}`)
  const edge = await pixel(0, 540, 960 - 150)
  ok(edge[2] > 200 && edge[0] < 60, `обводка по краю: ${edge}`)
  const corner = await pixel(0, 540 - 300 + 4, 960 - 150 + 4)
  ok(corner[3] === 255 ? corner[0] === 0 && corner[1] === 0 && corner[2] === 0 : true, `угол скруглён: ${corner}`)
  await shot('20-shape')
  await ev((id) => {
    const k = window.__keys
    window.__playback.seek(1e-4)
    k.toggleAnim(id, 'size')
    k.toggleAnim(id, 'radius')
    k.toggleAnim(id, 'fill')
    window.__playback.seek(1 + 1e-4)
    k.writeProp(id, 'size', [200, 800, 0])
    k.writeProp(id, 'radius', 100)
    k.writeProp(id, 'fill', [0.2, 1, 0.3, 1])
  }, redId)
  await settle()
  const mid = await pixel(15, 540, 960)
  ok(mid[0] > 100 && mid[0] < 180 && mid[1] > 100 && mid[1] < 180, `цвет между ключами: ${mid}`)
  const end = await pixel(30, 540, 960)
  ok(end[1] > 240, `цвет на ключе: ${end}`)
  const outside = await pixel(30, 540 - 200, 960)
  ok(outside[3] === 255 && outside[0] === 0 && outside[1] === 0, `размер анимируется: снаружи пусто ${outside}`)
  const inside = await pixel(30, 540, 960 - 380)
  ok(inside[1] > 240, `размер анимируется: сверху новая высота ${inside}`)
  const s = await ev(() => window.__comp.stats)
  log(`  растр фигур: ${s.shapeRasters}`)
}
await reset()

// ---------------------------------------------------------------------------------------------
section('Мультивыделение: таймлайн и холст')
const A = await addShape('A', { size: [200, 200, 0], position: [200, 400, 0], fill: [1, 0, 0, 1] })
const B = await addShape('B', { size: [200, 200, 0], position: [600, 400, 0], fill: [0, 1, 0, 1] }, { start: 1, duration: 2 })
const C = await addShape('C', { size: [200, 200, 0], position: [400, 1000, 0], fill: [0, 0, 1, 1] })
await page.waitForTimeout(200)
{
  let s = await state()
  const trA = s.clips.find((c) => c.id === A).track
  const trB = s.clips.find((c) => c.id === B).track
  let p = await trackPoint(trA, 1)
  await page.mouse.click(p.x, p.y)
  await page.waitForTimeout(50)
  ok((await state()).selection.join() === A, 'клик — один объект')
  p = await trackPoint(trB, 1.5)
  await page.keyboard.down('Shift')
  await page.mouse.click(p.x, p.y)
  await page.keyboard.up('Shift')
  await page.waitForTimeout(50)
  s = await state()
  ok(s.selection.join() === `${A},${B}`, 'Shift + клик на таймлайне добавляет')
  await shot('21-multi', true)
  // Перетаскивание одного из выделенных двигает оба
  const st0 = [s.clips.find((c) => c.id === A).start, s.clips.find((c) => c.id === B).start]
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  const pps = await ev(() => window.__view.view.pps)
  await page.mouse.move(p.x + pps * 0.5, p.y, { steps: 5 })
  await page.mouse.up()
  await settle()
  s = await state()
  const st1 = [s.clips.find((c) => c.id === A).start, s.clips.find((c) => c.id === B).start]
  ok(near(st1[0] - st0[0], 0.5, 0.04) && near(st1[1] - st0[1], 0.5, 0.04), `перетаскивание двигает всё выделенное: ${st0} → ${st1}`)
  ok(s.selection.length === 2, 'выделение осталось')
  await press('KeyZ', [META])
  await settle()
  // Клик по одному из выделенных без движения — только он
  p = await trackPoint(trB, 1.5)
  await page.mouse.click(p.x, p.y)
  await page.waitForTimeout(50)
  ok((await state()).selection.join() === B, 'клик без движения по одному из выделенных оставляет только его')
  // Рамка на таймлайне по клипам без ключей выделяет объекты
  const below = await trackPoint(trA, 0.3, 1.6)
  const top = await ev(() => document.querySelector('[data-timeline-scroll] .relative.touch-none.select-none').getBoundingClientRect().top + 30)
  await page.mouse.move(below.x, below.y)
  await page.mouse.down()
  await page.mouse.move(below.x + pps * 2, top, { steps: 5 })
  await page.mouse.up()
  await page.waitForTimeout(50)
  s = await state()
  log('  рамка на таймлайне:', s.selection.length)
  ok(s.selection.length >= 2, `рамка на таймлайне выделяет объекты: ${s.selection.length}`)
  // Холст: Shift + клик, рамка
  await ev(() => window.__editor.getState().select(null))
  await seekFrame(45)
  await page.waitForTimeout(200)
  let q = await stagePoint(200, 400)
  await page.mouse.click(q.x, q.y)
  await page.waitForTimeout(50)
  ok((await state()).selection.join() === A, 'клик на холсте')
  q = await stagePoint(600, 400)
  await page.keyboard.down('Shift')
  await page.mouse.click(q.x, q.y)
  await page.keyboard.up('Shift')
  await page.waitForTimeout(100)
  ok((await state()).selection.join() === `${A},${B}`, 'Shift + клик на холсте добавляет')
  await shot('22-multi-stage')
  // Перетаскивание на холсте двигает всё выделенное
  q = await stagePoint(200, 400)
  await page.mouse.move(q.x, q.y)
  await page.mouse.down()
  const q2 = await stagePoint(300, 500)
  await page.mouse.move(q2.x, q2.y, { steps: 5 })
  await page.mouse.up()
  await settle()
  s = await state()
  const pa = s.clips.find((c) => c.id === A).props.position.v
  const pb = s.clips.find((c) => c.id === B).props.position.v
  ok(near(pa[0], 300, 3) && near(pb[0], 700, 3) && near(pa[1], 500, 3), `перетаскивание на холсте двигает всё выделенное: ${pa} / ${pb}`)
  await press('KeyZ', [META])
  await settle()
  // Рамка на холсте с пустого места
  await ev(() => window.__editor.getState().select(null))
  await page.waitForTimeout(50)
  q = await stagePoint(20, 1600)
  await page.mouse.move(q.x, q.y)
  await page.mouse.down()
  const q3 = await stagePoint(1060, 800)
  await page.mouse.move(q3.x, q3.y, { steps: 5 })
  await shot('23-band-stage')
  await page.mouse.up()
  await page.waitForTimeout(50)
  ok((await state()).selection.join() === C, `рамка на холсте выделяет то, что задела: ${(await state()).selection.length}`)
  // Копирование нескольких, удаление нескольких
  await ev(({ A, B }) => window.__editor.getState().setSelection([A, B]), { A, B })
  await press('KeyC', [META])
  await seekFrame(120)
  await press('KeyV', [META])
  await settle()
  s = await state()
  ok(s.clips.length === 5 && s.selection.length === 2 && !s.selection.includes(A), `копирование нескольких: всего ${s.clips.length}`)
  const copies = s.selection.map((id) => s.clips.find((c) => c.id === id))
  ok(near(copies[1].start - copies[0].start, 1, 1e-6) || near(copies[0].start - copies[1].start, 1, 1e-6), 'расстояние по времени сохранилось')
  await press('Delete')
  await settle()
  ok((await state()).clips.length === 3, 'Del удаляет всё выделенное')
}
await reset()

// ---------------------------------------------------------------------------------------------
section('Группы: ⌘G, ⇧⌘G, картинка на месте, наследование трансформа')
{
  const a = await addShape('Низ', { size: [400, 400, 0], position: [400, 700, 0], fill: [1, 0, 0, 1] })
  const b = await addShape('Верх', { size: [400, 400, 0], position: [600, 900, 0], fill: [0, 0, 1, 1] }, { start: 0.5, duration: 3 })
  const t = await ev(() => {
    const S = window.__editor
    S.getState().addText({ text: 'Текст', duration: 2, start: 1, name: 'Текст' }, { position: [540, 1300, 0], fontSize: 150 })
    return S.getState().selection.at(-1)
  })
  await settle()
  const FR = [0, 20, 40, 60, 100]
  await remember(FR)
  await ev(({ a, b }) => window.__editor.getState().setSelection([a, b]), { a, b })
  await press('KeyG', [META])
  await settle()
  let s = await state()
  const g = s.clips.find((c) => c.kind === 'group')
  ok(!!g && s.selection.join() === g.id, '⌘G: группа создана и выделена')
  ok(near(g.props.position.v[0], 500, 0.01) && near(g.props.position.v[1], 800, 0.01), `позиция группы — центр рамки содержимого: ${g.props.position.v}`)
  ok(near(g.props.scale.v[0], 1) && g.props.rotation.v[2] === 0, 'поворот 0, масштаб 100%')
  ok(near(g.start, 0) && near(g.duration, 4), `время группы охватывает содержимое: ${g.start}–${g.start + g.duration}`)
  const ka = s.clips.find((c) => c.id === a)
  ok(ka.parent === g.id && near(ka.props.position.v[0], -100, 0.01), `позиция ребёнка — относительно группы: ${ka.props.position.v}`)
  let diff = await compare(FR)
  ok(!diff.length, `⌘G: кадры те же${diff.length ? ` (${diff.join('; ')})` : ''}`)
  // Порядок в стопке: содержимое подряд, внутренний порядок сохранён
  const order = (await state()).clips.map((c) => c.name)
  ok(order.indexOf('Низ') < order.indexOf('Верх') && order.indexOf('Верх') < order.indexOf('Папка'), `порядок: ${order}`)
  await shot('24-group-collapsed', true)

  // Анимируем группу: дети следуют, их анимация работает относительно группы
  await ev(({ id, a }) => {
    const k = window.__keys
    window.__playback.seek(1e-4)
    k.toggleAnim(id, 'position')
    k.toggleAnim(id, 'rotation')
    k.toggleAnim(a, 'position')
    window.__playback.seek(2 + 1e-4)
    k.writeProp(id, 'position', [500, 1000, 0])
    k.writeProp(id, 'rotation', [0, 0, 90])
    k.writeProp(a, 'position', [-200, -100, 0])
  }, { id: g.id, a })
  await settle()
  const boxes = await ev(async ({ a }) => {
    window.__playback.seek(2 + 1e-4)
    await new Promise((r) => setTimeout(r, 200))
    const S = window.__editor.getState()
    const c = S.clips.find((x) => x.id === a)
    const m = window.__transform.worldMat4(S.clips, c, 2, 30)
    return m
  }, { a })
  // Группа в (500,1000), поворот 90°: ребёнок (−200,−100) → (500+100, 1000−200)
  ok(near(boxes[12], 600, 0.01) && near(boxes[13], 800, 0.01), `трансформ наследуется: ребёнок в ${boxes[12].toFixed(1)},${boxes[13].toFixed(1)}`)
  const px = await pixel(60, 600, 800)
  ok(px[0] > 240, `на картинке объект там же: ${px}`)
  await shot('25-group-animated')

  // ⇧⌘G: содержимое остаётся на месте на текущем кадре
  await remember([60], 'before')
  await ev((id) => window.__editor.getState().select(id), g.id)
  await seekFrame(60)
  await page.waitForTimeout(100)
  await press('KeyG', ['Shift', META])
  await settle()
  s = await state()
  ok(!s.clips.some((c) => c.kind === 'group') && s.clips.every((c) => !c.parent), '⇧⌘G: группы больше нет')
  diff = await compare([60], 'before')
  ok(diff.length === 0 || parseInt(diff[0].split(' ')[1]) < 3000, `на текущем кадре всё на месте${diff.length ? ` (${diff[0]})` : ''}`)
  await press('KeyZ', [META])
  await settle()
  s = await state()
  ok(s.clips.some((c) => c.kind === 'group'), '⌘Z вернул группу')
  void t
}
await reset()

// ---------------------------------------------------------------------------------------------
section('Группа с непрозрачностью: как единая картинка')
{
  const a = await addShape('Н', { size: [500, 500, 0], position: [400, 800, 0], fill: [1, 0, 0, 1], radius: 0 })
  const b = await addShape('В', { size: [500, 500, 0], position: [600, 1000, 0], fill: [0, 1, 0, 1], radius: 0 })
  await ev(({ a, b }) => window.__editor.getState().setSelection([a, b]), { a, b })
  await press('KeyG', [META])
  await settle()
  const g = (await state()).clips.find((c) => c.kind === 'group')
  await ev((id) => window.__keys.writeProp(id, 'opacity', 0.5), g.id)
  await settle()
  const overlap = await pixel(0, 500, 900)
  const onlyTop = await pixel(0, 800, 1200)
  ok(Math.abs(overlap[0] - onlyTop[0]) <= 1 && Math.abs(overlap[1] - onlyTop[1]) <= 1, `пересечение как верхний объект: не просвечивают ${overlap} / ${onlyTop}`)
  ok(overlap[0] < 5 && near(overlap[1], 127, 3), `пересечение — только верхний цвет ×0,5: ${overlap}`)
  await shot('26-group-opacity')
}
await reset()

// ---------------------------------------------------------------------------------------------
section('Строки: раскрытие, содержимое с отступом, сводка, горячие клавиши в свёрнутой группе')
let G
{
  const a = await addShape('Плашка', { size: [500, 200, 0], position: [540, 900, 0], fill: [0.2, 0.2, 0.3, 1] })
  const t = await ev(() => {
    const S = window.__editor
    S.getState().select(null)
    S.getState().addText({ text: 'Подпись', duration: 4, name: 'Подпись' }, { position: [540, 900, 0], fontSize: 90 })
    return S.getState().selection.at(-1)
  })
  await ev(({ a, t }) => {
    const k = window.__keys
    window.__playback.seek(0.5)
    k.toggleAnim(a, 'scale')
    k.toggleAnim(t, 'opacity')
    window.__playback.seek(2)
    k.writeProp(a, 'scale', [1.2, 1.2, 1])
    k.writeProp(t, 'opacity', 0.4)
    window.__editor.getState().setSelection([a, t])
  }, { a, t })
  await press('KeyG', [META])
  await settle()
  let s = await state()
  G = s.clips.find((c) => c.kind === 'group')
  // Порядок на экране: строки стоят абсолютно, порядок в DOM постоянный ради анимации
  const rows = () => ev(() => [...document.querySelector('[data-timeline-scroll]').querySelector('.sticky.left-0').querySelectorAll('[data-tl-row]')].map((e) => [e.dataset.tlRow, e.getBoundingClientRect().top]).sort((a, b) => a[1] - b[1]).map((x) => x[0]))
  let r = await rows()
  ok(r.filter((k) => k.startsWith('t:')).length === 1, `свёрнутая группа — одна строка: ${r}`)
  // Сводка: на строке группы значки всех объектов
  await ev(() => window.__editor.getState().select(null))
  await page.waitForTimeout(100)
  await shot('30-summary-all', true)
  await page.locator(`[data-tl-row="t:${G.track}"] button[title="Показать свойства"]`).first().click()
  await page.waitForTimeout(100)
  r = await rows()
  ok(r.includes(`s:${G.track}:Трансформ`) && r.filter((k) => k.startsWith('t:')).length === 3, `раскрыта: свойства группы и строки содержимого, ${r.filter((k) => k.startsWith('t:')).length} строки`)
  const indent = await ev((track) => {
    const q = (k) => document.querySelector(`[data-timeline-scroll] .sticky.left-0 [data-tl-row="${k}"] > div`)
    const inner = [...document.querySelectorAll('[data-timeline-scroll] .sticky.left-0 [data-tl-row^="t:"]')].find((e) => !e.dataset.tlRow.endsWith(track))
    return [getComputedStyle(q(`t:${track}`)).paddingLeft, getComputedStyle(inner.firstChild).paddingLeft]
  }, G.track)
  ok(parseFloat(indent[1]) > parseFloat(indent[0]), `содержимое с отступом: ${indent}`)
  await shot('31-group-expanded', true)
  // Свернуть обратно; горячая клавиша для объекта внутри свёрнутой папки открывает папку
  const toggleFolder = async (title) => {
    await page.locator(`[data-tl-row="t:${G.track}"] button[title="${title}"]`).first().click()
    await page.waitForTimeout(100)
    return rows()
  }
  const tTrack = (await state()).clips.find((c) => c.id === t).track
  r = await toggleFolder('Свернуть свойства')
  ok(r.filter((k) => k.startsWith('t:')).length === 1, `папка снова свёрнута: ${r}`)
  await ev((t) => window.__editor.getState().select(t), t)
  await press('KeyT')
  await page.waitForTimeout(100)
  r = await rows()
  let props = r.filter((k) => k.startsWith('p:'))
  ok(r.includes(`t:${tTrack}`) && props.length === 1 && props[0] === `p:${tTrack}:opacity` && r.indexOf(props[0]) === r.indexOf(`t:${tTrack}`) + 1, `T на объекте в свёрнутой папке: папка открылась, свойство под строкой объекта: ${r}`)
  await shot('32-hotkey-inside', true)
  // Просьба 2026-11-12: свёрнутая папка прячет и свойства содержимого, убрать их можно было бы только изнутри
  await ev(() => window.__editor.getState().select(null))
  r = await toggleFolder('Свернуть свойства')
  ok(r.length === 1 && r[0] === `t:${G.track}`, `свёрнутая папка: ни строк, ни свойств содержимого: ${r}`)
  await shot('32b-folder-hides-props', true)
  // Раскрытие строки внутри не теряется: папку открыли — свойство на месте
  r = await toggleFolder('Показать свойства')
  ok(r.includes(`p:${tTrack}:opacity`), `папка открыта снова: свойство объекта на его строке: ${r.filter((k) => k.startsWith('p:'))}`)
  // Повторное T на видимой строке убирает свойство, как раньше
  await ev((t) => window.__editor.getState().select(t), t)
  await press('KeyT')
  await page.waitForTimeout(100)
  r = await rows()
  ok(!r.some((k) => k.startsWith('p:')), `повторное T убрало свойство: ${r}`)
  // Спрятанное раскрытие: T показывает, а не убирает невидимое
  await ev((t) => window.__editor.getState().select(t), t)
  await press('KeyT')
  await ev(() => window.__editor.getState().select(null))
  await toggleFolder('Свернуть свойства')
  await ev((t) => window.__editor.getState().select(t), t)
  await press('KeyT')
  await page.waitForTimeout(100)
  r = await rows()
  ok(r.includes(`p:${tTrack}:opacity`), `T на спрятанной строке показывает свойство: ${r}`)
  await press('KeyT')
  r = await toggleFolder('Свернуть свойства')
  ok(r.length === 1, `папка свёрнута: ${r}`)
  // Просьба 2026-11-12: U на папке — только её собственные свойства, как у прекомпозиции в After Effects
  await ev((id) => window.__editor.getState().select(id), G.id)
  await press('KeyU')
  await page.waitForTimeout(100)
  r = await rows()
  const notice = await ev(() => window.__editor.getState().notice?.text ?? '')
  ok(r.length === 1 && notice === 'Анимированных свойств нет', `U на папке без своей анимации: содержимое не показано, «${notice}»: ${r}`)
  // Своя анимация папки: два ключа поворота с тем же значением, кадр не меняется
  await ev((id) => {
    const k = window.__keys
    window.__playback.seek(0.5)
    k.toggleAnim(id, 'rotation')
    window.__playback.seek(2)
    k.toggleKey(id, 'rotation')
  }, G.id)
  await press('KeyU')
  await page.waitForTimeout(100)
  r = await rows()
  props = r.filter((k) => k.startsWith('p:'))
  ok(props.length === 1 && props[0] === `p:${G.track}:rotation` && r.filter((k) => k.startsWith('t:')).length === 1, `U на папке: только её поворот, без scale и opacity содержимого: ${r}`)
  const lbl = await page.locator(`[data-tl-row="${props[0]}"] [data-prop="rotation"]`).first().textContent()
  ok(!lbl.includes('Подпись') && !lbl.includes('Плашка') && !lbl.includes(' · '), `строка без имени чужого объекта: ${JSON.stringify(lbl)}`)
  await shot('33-u-group', true)
  await press('KeyU')
  r = await rows()
  ok(r.length === 1, `повторное U на папке убирает: ${r}`)
  // Содержимое — на своих строках, если открыть папку
  await toggleFolder('Показать свойства')
  await ev(() => window.__editor.getState().select(null))
  await press('KeyU')
  await page.waitForTimeout(100)
  r = await rows()
  const aTrack = (await state()).clips.find((c) => c.id === a).track
  ok(r.includes(`p:${G.track}:rotation`) && r.includes(`p:${tTrack}:opacity`) && r.includes(`p:${aTrack}:scale`) && r.indexOf(`p:${tTrack}:opacity`) === r.indexOf(`t:${tTrack}`) + 1, `открытая папка, U без выделения: у каждого своё на своей строке: ${r}`)
  await shot('33b-u-open-folder', true)
  await press('KeyU')
  await page.waitForTimeout(100)
  r = await rows()
  ok(r.includes(`t:${tTrack}`) && r.includes(`t:${aTrack}`) && r.includes(`s:${G.track}:Трансформ`) && !r.some((k) => k.startsWith('p:')), `повторное U: папка открыта, как до U: ${r}`)
  r = await toggleFolder('Свернуть свойства')
  ok(r.length === 1, `стрелка закрывает папку: ${r}`)
  await ev((id) => window.__keys.toggleAnim(id, 'rotation'), G.id)
  // Выделен объект внутри: в сводке только его ключи
  s = await state()
  const marks = (sel) =>
    ev(({ track, sel }) => {
      window.__editor.getState().setSelection(sel)
      const st = window.__editor.getState()
      const row = window.__tracks.trackIndex(st.clips).rows.get(track)
      return row.clips.flatMap((c) => window.__tree.withDescendants(st.clips, c)).filter((c) => !sel.length || sel.includes(c.id)).length
    }, { track: G.track, sel })
  ok((await marks([])) === 3, 'ничего не выделено — ключи всех')
  ok((await marks([t])) === 1, 'выделен объект — только его ключи')
  await page.waitForTimeout(80)
  await shot('34-summary-selected', true)
}

// ---------------------------------------------------------------------------------------------
section('Глаз, динамик и замок группы действуют на всё содержимое')
{
  let s = await state()
  const inner = s.clips.find((c) => c.parent === G.id)
  await ev(() => window.__editor.getState().select(null))
  await page.locator(`[data-tl-row="t:${G.track}"]`).first().hover()
  const before = await pixel(30, 540, 900)
  await page.locator(`[data-tl-row="t:${G.track}"] button[title^="Скрыть"]`).first().click()
  const hidden = await pixel(30, 540, 900)
  ok(before[0] + before[1] + before[2] > 0 && hidden[0] + hidden[1] + hidden[2] === 0, `глаз группы скрывает содержимое: ${before} → ${hidden}`)
  await page.locator(`[data-tl-row="t:${G.track}"] button[title^="Показать на холсте"]`).first().click()
  await page.locator(`[data-tl-row="t:${G.track}"]`).first().hover()
  await page.locator(`[data-tl-row="t:${G.track}"] button[title^="Замок"]`).first().click()
  await ev((id) => window.__editor.getState().select(id), inner.id)
  s = await state()
  ok(!s.selection.includes(inner.id), 'замок группы: содержимое нельзя выделить')
  await ev(({ id }) => window.__keys.writeProp(id, 'rotation', [0, 0, 33]), { id: inner.id })
  ok((await clip(inner.id)).props.rotation.v[2] !== 33, 'и нельзя изменить')
  await page.locator(`[data-tl-row="t:${G.track}"] button[title="Снять замок"]`).first().click()
}

// ---------------------------------------------------------------------------------------------
section('На холсте: клик — группа, двойной клик — внутрь, ⌘ + клик — перебор')
{
  await seekFrame(30)
  await page.waitForTimeout(200)
  await ev(() => window.__editor.getState().select(null))
  const q = await stagePoint(540, 900)
  const s0 = await state()
  const leafs = s0.clips.filter((c) => c.parent === G.id).map((c) => c.id)
  await page.mouse.click(q.x, q.y)
  await page.waitForTimeout(80)
  ok((await state()).selection.join() === G.id, 'клик — группа')
  await page.mouse.dblclick(q.x, q.y)
  await page.waitForTimeout(80)
  let sel = (await state()).selection.join()
  ok(leafs.includes(sel), `двойной клик — объект внутри: ${(await clip(sel))?.name}`)
  await shot('35-inside-selected')
  // ⌘ + клик перебирает объекты под курсором, внутри групп тоже
  await ev(() => window.__editor.getState().select(null))
  await page.waitForTimeout(80)
  const seen = new Set()
  for (let i = 0; i < 3; i++) {
    await page.keyboard.down(META)
    await page.mouse.click(q.x, q.y)
    await page.keyboard.up(META)
    await page.waitForTimeout(60)
    seen.add((await state()).selection.join())
  }
  ok(seen.size >= 2 && [...seen].every((id) => leafs.includes(id)), `⌘ + клик перебирает объекты внутри группы: ${[...seen].length}`)
  // Клик мимо — снова уровень группы
  await ev((id) => window.__editor.getState().select(id), leafs[0])
  await page.waitForTimeout(60)
  const away = await stagePoint(100, 100)
  await page.mouse.click(away.x, away.y)
  await page.waitForTimeout(60)
  await page.mouse.click(q.x, q.y)
  await page.waitForTimeout(60)
  ok((await state()).selection.join() === G.id, 'клик мимо вышел из группы: снова группа')
  // Группа повёрнута: перетаскивание объекта внутри — на холсте он там, где указатель
  await ev((id) => window.__keys.writeProp(id, 'rotation', [0, 0, 90]), G.id)
  await settle()
  await ev((id) => window.__editor.getState().select(id), leafs[0])
  await page.waitForTimeout(150)
  const wBefore = await ev((id) => {
    const S = window.__editor.getState()
    return window.__transform.worldMat4(S.clips, S.clips.find((c) => c.id === id), S.time, 30)
  }, leafs[0])
  const fr = await page.locator(`[data-selection-frame="${leafs[0]}"]`).boundingBox()
  const k = await ev(() => document.querySelector('[data-stage-input]').getBoundingClientRect().width / window.__editor.getState().project.width)
  // Не за центр: там значок опорной точки
  await page.mouse.move(fr.x + fr.width / 2 + 16, fr.y + fr.height / 2)
  await page.mouse.down()
  await page.mouse.move(fr.x + fr.width / 2 + 16 + 200 * k, fr.y + fr.height / 2, { steps: 5 })
  await page.mouse.up()
  await settle()
  const wAfter = await ev((id) => {
    const S = window.__editor.getState()
    return window.__transform.worldMat4(S.clips, S.clips.find((c) => c.id === id), S.time, 30)
  }, leafs[0])
  ok(near(wAfter[12] - wBefore[12], 200, 2) && near(wAfter[13] - wBefore[13], 0, 2), `в повёрнутой группе объект идёт за указателем: сдвиг ${(wAfter[12] - wBefore[12]).toFixed(1)}, ${(wAfter[13] - wBefore[13]).toFixed(1)}`)
  await shot('36-inside-rotated')
}

// ---------------------------------------------------------------------------------------------
section('Монтаж вложенной группы: разрез, склейка, копия — кадры те же')
await reset()
{
  await importFile(page, video, 1)
  await page.waitForTimeout(800)
  const v = (await state()).clips[0].id
  const a = await addShape('Ф1', { size: [300, 300, 0], position: [300, 500, 0], fill: [1, 0.5, 0, 1] }, { start: 0.5, duration: 4 })
  const t = await ev(() => {
    const S = window.__editor
    S.getState().select(null)
    S.getState().addText({ text: 'Вложено', duration: 5, start: 0, name: 'Вложено' }, { position: [540, 1100, 0], fontSize: 110 })
    return S.getState().selection.at(-1)
  })
  // Внутренняя группа с анимацией и внешняя группа с непрозрачностью вокруг
  await ev(({ a, t }) => window.__editor.getState().setSelection([a, t]), { a, t })
  await press('KeyG', [META])
  await settle()
  const inner = (await state()).selection[0]
  await ev(({ inner, v }) => window.__editor.getState().setSelection([inner, v]), { inner, v })
  await press('KeyG', [META])
  await settle()
  const outer = (await state()).selection[0]
  await ev(({ inner, outer, a }) => {
    const k = window.__keys
    window.__playback.seek(1e-4)
    k.toggleAnim(inner, 'rotation')
    k.toggleAnim(outer, 'opacity')
    k.toggleAnim(a, 'scale')
    window.__playback.seek(3 + 1e-4)
    k.writeProp(inner, 'rotation', [0, 0, 20])
    k.writeProp(outer, 'opacity', 0.6)
    k.writeProp(a, 'scale', [1.5, 1.5, 1])
    window.__editor.getState().select(null)
  }, { inner, outer, a })
  await settle()
  await page.waitForTimeout(500)
  const FR = [0, 20, 44, 45, 46, 75, 100, 130]
  await remember(FR)
  const snapshot = async () => (await state()).clips.length
  const n0 = await snapshot()
  // Разрез внешней группы рекурсивен
  await ev((outer) => window.__cuts.splitClip(outer, 1.5), outer)
  await settle()
  await page.waitForTimeout(600)
  let s = await state()
  ok(s.clips.length === n0 * 2 - 0 || s.clips.length > n0, `разрез рекурсивный: было ${n0}, стало ${s.clips.length}`)
  ok(s.clips.filter((c) => c.kind === 'group').length === 4, `групп вдвое больше: ${s.clips.filter((c) => c.kind === 'group').length}`)
  // Части делят одни дочерние строки
  const outerParts = s.clips.filter((c) => c.track === s.clips.find((x) => x.id === outer).track)
  const tracksOf = (g) => new Set(s.clips.filter((c) => c.parent === g.id).map((c) => c.track))
  const shared = [...tracksOf(outerParts[0])].every((tr) => tracksOf(outerParts[1]).has(tr))
  ok(outerParts.length === 2 && shared, 'части группы делят одни дочерние строки')
  ok(s.clips.every((c) => !c.parent || s.clips.some((p) => p.id === c.parent)), 'родители на месте')
  let diff = await compare(FR)
  ok(!diff.length, `разрез вложенной группы: кадры те же${diff.length ? ` (${diff.join('; ')})` : ''}`)
  // Склейка
  await ev(({ a, b }) => window.__cuts.joinPair(a, b), { a: outerParts[0].id, b: outerParts[1].id })
  await settle()
  await page.waitForTimeout(600)
  s = await state()
  ok(s.clips.length === n0, `склейка рекурсивная: снова ${s.clips.length}`)
  diff = await compare(FR)
  ok(!diff.length, `склейка вложенной группы: кадры те же${diff.length ? ` (${diff.join('; ')})` : ''}`)
  // Сдвиг группы двигает детей
  const childBefore = s.clips.find((c) => c.id === t).start
  await ev((outer) => window.__cuts.moveClipTime(outer, 2), outer)
  await settle()
  s = await state()
  ok(near(s.clips.find((c) => c.id === t).start - childBefore, 2, 1e-6), 'сдвиг группы двигает содержимое')
  // Сдвинутый кадр = исходный кадр + 60
  diff = await compare([20, 45, 75], 'base', 60)
  ok(!diff.length, `кадры едут вместе с группой${diff.length ? ` (${diff.join('; ')})` : ''}`)
  await press('KeyZ', [META])
  await settle()
  // Обрезка группы детей не трогает; край возвращается
  const o0 = await clip(outer)
  const kids0 = (await state()).clips.filter((c) => c.parent === outer).map((c) => [c.id, c.start, c.duration])
  await ev(({ id, o }) => window.__editor.getState().updateClip(id, { start: o.start + 1, duration: o.duration - 1, animIn: o.animIn + 30 }), { id: outer, o: o0 })
  await settle()
  const kids1 = (await state()).clips.filter((c) => c.parent === outer).map((c) => [c.id, c.start, c.duration])
  ok(JSON.stringify(kids0) === JSON.stringify(kids1), 'обрезка группы детей не трогает')
  diff = await compare([45, 75, 100])
  ok(!diff.length, `обрезка: в окне кадры те же${diff.length ? ` (${diff.join('; ')})` : ''}`)
  const hidden = await pixel(10, 300, 500)
  ok(hidden[0] + hidden[1] + hidden[2] === 0, `вне окна группы ничего не видно: ${hidden}`)
  await press('KeyZ', [META])
  await settle()
  // Копия вложенной группы: новые id, новые строки, новые цвета; те же кадры на новом месте
  await ev((outer) => window.__editor.getState().select(outer), outer)
  await press('KeyD', [META])
  await settle()
  s = await state()
  const copyId = s.selection[0]
  const allIds = s.clips.map((c) => c.id)
  ok(new Set(allIds).size === allIds.length && s.clips.length === n0 * 2, `копия всего дерева: ${s.clips.length}`)
  const origKids = s.clips.filter((c) => c.parent === outer)
  const newKids = s.clips.filter((c) => c.parent === copyId)
  ok(newKids.length === origKids.length && newKids.every((c) => !origKids.some((o) => o.track === c.track)), 'новые строки содержимого')
  ok(newKids.every((c) => !origKids.some((o) => o.color === c.color)), 'новые цвета')
  const idsOf = (list) => new Set(list.flatMap((c) => Object.values(c.props).flatMap((p) => p.keys.map((k) => k.id))))
  const a1 = idsOf(s.clips.filter((c) => c.id === outer || c.parent === outer))
  const a2 = idsOf(s.clips.filter((c) => c.id === copyId || c.parent === copyId))
  ok(a2.size > 0 && [...a2].every((k) => !a1.has(k)), 'новые id ключей')
  await ev((id) => window.__cuts.deleteClip(id, false), copyId)
  await settle()
  ok((await state()).clips.length === n0, 'удаление группы удаляет всё содержимое')
  diff = await compare([45, 100])
  ok(!diff.length, `после копии и удаления кадры те же${diff.length ? ` (${diff.join('; ')})` : ''}`)
  // Копирование буфером и вставка
  await ev((outer) => {
    window.__editor.getState().select(outer)
    window.__cuts.copyClips([outer])
    window.__cuts.paste(false, { t: 10, track: 'нет такой' })
  }, outer)
  await settle()
  s = await state()
  const pasted = s.selection[0]
  ok(s.clips.length === n0 * 2 && s.clips.find((c) => c.id === pasted).kind === 'group', `вставка группы: ${s.clips.length} слоёв`)
  await ev((id) => window.__cuts.deleteClip(id, false), pasted)
  await settle()
}

// ---------------------------------------------------------------------------------------------
section('Пустой слой: перетащить объекты внутрь и вынуть; группа растёт, упирается')
await reset()
{
  const a = await addShape('Объект', { size: [300, 300, 0], position: [700, 700, 0], fill: [0.9, 0.2, 0.6, 1] }, { start: 0, duration: 2 })
  const e = await ev(() => window.__groups.addEmptyLayer())
  await settle()
  let s = await state()
  const empty = s.clips.find((c) => c.id === e)
  ok(empty.kind === 'group' && near(empty.duration, 5) && near(empty.props.position.v[0], 540), 'пустой слой — группа без содержимого')
  await shot('40-empty-layer', true)
  const FR = [0, 30]
  await remember(FR)
  // Перетаскиваем клип на строку группы
  const ca = s.clips.find((c) => c.id === a)
  const from = await trackPoint(ca.track, 1)
  const to = await trackPoint(empty.track, 1)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 6 })
  await shot('41-drop-into', true)
  await page.mouse.up()
  await settle()
  s = await state()
  const placed = s.clips.find((c) => c.id === a)
  ok(placed.parent === empty.id, 'клип лёг в группу')
  ok(near(placed.props.position.v[0], 700 - 540, 0.01), `значения компенсированы: ${placed.props.position.v}`)
  let diff = await compare(FR)
  ok(!diff.length, `картинка на месте${diff.length ? ` (${diff.join('; ')})` : ''}`)
  // Двигаем пустой слой — объект следует
  await ev((id) => window.__keys.writeProp(id, 'position', [640, 960, 0]), empty.id)
  await settle()
  const w = await ev((a) => {
    const S = window.__editor.getState()
    const c = S.clips.find((x) => x.id === a)
    return window.__transform.worldMat4(S.clips, c, 0.5, 30)
  }, a)
  ok(near(w[12], 800, 0.01), `объект следует за группой: ${w[12]}`)
  // Ребёнок вышел за край — группа растёт
  const g0 = await clip(empty.id)
  await ev(({ id }) => window.__cuts.moveClipTime(id, 4.5), { id: a })
  await settle()
  const g1 = await clip(empty.id)
  ok(near(g1.start + g1.duration, 6.5, 1e-6) && near(g1.start, g0.start), `группа выросла: конец ${g1.start + g1.duration}`)
  // Сосед на строке группы: ребёнок упирается
  const nb = await ev((track) => {
    const S = window.__editor
    const s = S.getState()
    const c = window.__project.newShapeClip(s.project, 7, { name: 'Сосед', duration: 2 }, {})
    S.getState().select(null)
    S.getState().addClip(c, { track })
    return c.id
  }, g1.track)
  await settle()
  ok((await clip(nb)).track === g1.track, 'сосед на строке группы')
  await ev(({ id }) => window.__cuts.moveClipTime(id, 8), { id: a })
  await settle()
  const c2 = await clip(a)
  ok(near(c2.start + c2.duration, 7, 1e-6), `упирается в соседа группы: конец ${c2.start + c2.duration}`)
  await ev((id) => window.__cuts.deleteClip(id, false), nb)
  await ev(({ id }) => window.__cuts.moveClipTime(id, 0), { id: a })
  await settle()
  // Вынуть: перетащить со строки содержимого вниз, в пустоту
  await page.locator(`[data-tl-row="t:${g1.track}"] button[title="Показать свойства"]`).first().click()
  await page.waitForTimeout(100)
  s = await state()
  const inside = s.clips.find((c) => c.id === a)
  const fromIn = await trackPoint(inside.track, 1)
  const bottom = await ev(() => {
    const t = document.querySelector('[data-timeline-scroll] .relative.touch-none.select-none > .relative')
    return t.getBoundingClientRect().bottom + 40
  })
  await remember([20], 'beforeOut')
  await page.mouse.move(fromIn.x, fromIn.y)
  await page.mouse.down()
  await page.mouse.move(fromIn.x, bottom, { steps: 6 })
  await page.mouse.up()
  await settle()
  const out = await clip(a)
  ok(out.parent === null, 'вынули на верхний уровень')
  diff = await compare([20], 'beforeOut')
  ok(!diff.length, `вынули — картинка на месте${diff.length ? ` (${diff.join('; ')})` : ''}`)
  await press('KeyZ', [META])
  await settle()
  ok((await clip(a)).parent === empty.id, '⌘Z вернул в группу')
}

// ---------------------------------------------------------------------------------------------
section('Перенос строки за название в группу; потеря контекста')
await reset()
{
  const a = await addShape('Строка', { size: [300, 300, 0], position: [300, 500, 0], fill: [0.2, 0.8, 0.5, 1] }, { duration: 2 })
  const e = await ev(() => window.__groups.addEmptyLayer())
  await settle()
  let s = await state()
  const trA = s.clips.find((c) => c.id === a).track
  const trE = s.clips.find((c) => c.id === e).track
  const rect = (track) => ev((track) => {
    const r = document.querySelector(`[data-timeline-scroll] .sticky.left-0 [data-tl-row="t:${track}"]`).getBoundingClientRect()
    return { x: r.left + 200, y: r.top + r.height / 2 }
  }, track)
  const from = await rect(trA)
  const to = await rect(trE)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x, from.y - 6, { steps: 2 })
  await page.mouse.move(to.x, to.y, { steps: 5 })
  await shot('42-label-into', true)
  await page.mouse.up()
  await settle()
  s = await state()
  ok(s.clips.find((c) => c.id === a).parent === e, 'строку перетащили за название в группу')
  // Потеря контекста: кадр возвращается
  await seekFrame(30)
  await page.waitForTimeout(200)
  const shotBefore = await ev(async () => {
    const c = window.__comp
    const gl = c.gl
    const ext = gl.getExtension('WEBGL_lose_context')
    window.__ext = ext
    ext.loseContext()
    await new Promise((r) => setTimeout(r, 200))
    return gl.isContextLost()
  })
  ok(shotBefore, 'контекст потерян')
  await ev(() => window.__ext.restoreContext())
  await page.waitForTimeout(800)
  const alive = await ev(async () => {
    const comp = window.__comp
    const orig = comp.render.bind(comp)
    let color = null
    comp.render = (sc) => {
      const r = orig(sc)
      const gl = comp.gl
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      const d = new Uint8Array(4)
      gl.readPixels(Math.round((sc.W * 300) / 1080), sc.H - 1 - Math.round((sc.H * 500) / 1920), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, d)
      color = [...d]
      comp.three.resetState()
      return r
    }
    window.__playback.refresh()
    await new Promise((r) => setTimeout(r, 200))
    comp.render = orig
    return { lost: comp.gl.isContextLost(), color }
  })
  ok(!alive.lost && alive.color && alive.color[1] > 150, `после восстановления кадр снова рисуется: ${alive.color}`)
}

section('Звук в группе: вне окна не слышно, динамик группы')
await reset()
{
  await importFile(page, video, 1)
  await page.waitForTimeout(500)
  const v = (await state()).clips[0].id
  await ev((v) => window.__editor.getState().setSelection([v]), v)
  await press('KeyG', [META])
  await settle()
  const g = (await state()).selection[0]
  // Окно группы — со второй по четвёртую секунду
  await ev((g) => window.__editor.getState().updateClip(g, { start: 2, duration: 2, animIn: 60 }), g)
  await settle()
  const b64 = await ev(async () => {
    const s = window.__editor.getState()
    const job = window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'high', onProgress: () => {} })
    const { blob } = await job.promise
    const buf = new Uint8Array(await blob.arrayBuffer())
    let bin = ''
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
    return btoa(bin)
  })
  const file = path.join(OUT, 'export-group-audio.mp4')
  fs.writeFileSync(file, Buffer.from(b64, 'base64'))
  const { execFileSync } = await import('node:child_process')
  const pcm = execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', file, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 28 })
  const samples = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.length / 4)
  const rms = (t) => {
    const a = Math.floor((t - 0.05) * 48000)
    const b = Math.floor((t + 0.05) * 48000)
    let s = 0
    for (let i = a; i < b; i++) s += samples[i] * samples[i]
    return Math.sqrt(s / (b - a))
  }
  ok(rms(1) < 0.002 && rms(3) > 0.03, `звук только в окне группы: ${rms(1).toFixed(4)} / ${rms(3).toFixed(4)}`)
  // Динамик группы
  await ev((g) => window.__editor.getState().updateClip(g, { muted: true }), g)
  const audible = await ev((v) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === v)
    return window.__project.audible(s.clips, c, s.assets)
  }, v)
  ok(audible === false, 'динамик группы выключает звук содержимого')
}

ok(app.errors.length === 0, `нет ошибок в консоли: ${app.errors.slice(0, 3).join(' | ')}`)
await app.close()
finish()
