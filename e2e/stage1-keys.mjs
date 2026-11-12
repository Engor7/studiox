// Этап 1: совпавшие значки разных объектов на одной строке, порядок строк мышью, цвета при переносе.
import { finish, log, ok, open, section } from './lib.mjs'

const app = await open()
const { page, shot } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const state = () => ev(() => { const s = window.__editor.getState(); return { clips: s.clips, selection: s.selection.at(-1) ?? null, keys: [...s.keySelection] } })

section('Совпавшие значки: три объекта на одной строке')
// Три клипа встык на одной строке: ключи на границах ложатся в одну точку при малом масштабе
await ev(() => {
  const S = window.__editor
  S.getState().addText({ name: 'Первый', text: 'A', duration: 30 })
  const a = S.getState().selection.at(-1)
  const track = S.getState().clips.find((c) => c.id === a).track
  window.__playback.seek(0)
  S.getState().updateClip(a, { duration: 30 })
  S.getState().addText({ name: 'Второй', text: 'B', duration: 2 / 30, start: 30 }, undefined)
  const b = S.getState().selection.at(-1)
  S.getState().updateClip(b, { start: 30, track })
  S.getState().addText({ name: 'Третий', text: 'C', duration: 30, start: 30 + 2 / 30 })
  const c = S.getState().selection.at(-1)
  S.getState().updateClip(c, { start: 30 + 2 / 30, track })
  const norm = window.__tracks
  S.setState((x) => ({ clips: [...x.clips].sort((p, q) => (p.track === q.track ? p.start - q.start : 0)) }))
  const k = window.__keys
  const put = (id, t, path = 'opacity') => {
    window.__playback.seek(t)
    const c = S.getState().clips.find((x) => x.id === id)
    if (!c.props[path].keys.length) k.toggleAnim(id, path)
    else k.toggleKey(id, path)
  }
  put(a, 10)
  put(a, 30 - 1 / 30 + 1e-4)
  put(b, 30 + 1e-4)
  put(c, 30 + 2 / 30 + 1e-4)
  put(c, 50)
  S.getState().select(null)
  window.__playback.seek(0)
})
await page.waitForTimeout(300)
let st = await state()
ok(new Set(st.clips.map((c) => c.track)).size === 1 && st.clips.length === 3, 'три объекта на одной строке')
ok(new Set(st.clips.map((c) => c.color)).size >= 2, `цвета: ${st.clips.map((c) => c.color)}`)
await shot('50-coincide', true)
const geo = await ev(() => {
  const el = document.querySelector('[data-timeline-scroll] .relative.touch-none.select-none').getBoundingClientRect()
  const row = [...document.querySelectorAll('[data-tl-row]')].filter((e) => e.dataset.tlRow.startsWith('t:')).at(-1).getBoundingClientRect()
  return { left: el.left + 10, y: row.bottom - 6, pps: window.__view.view.pps }
})
log(`  pps ${geo.pps.toFixed(2)}, кадр ${(geo.pps / 30).toFixed(2)} px`)
ok(geo.pps / 30 < 0.75, 'масштаб такой, что соседние кадры сливаются')
// Крупно: значок из нескольких цветов
{
  const x = geo.left + 30 * geo.pps
  await page.screenshot({ path: 'e2e/out/51-coincide-zoom.png', clip: { x: x - 60, y: geo.y - 26, width: 120, height: 40 } })
  // Клик: верхний объект и его ключи; повторный клик — следующий объект
  await page.mouse.click(x, geo.y)
  await page.waitForTimeout(80)
  const s1 = await state()
  const owner = (st, id) => st.clips.find((c) => Object.values(c.props).some((p) => p.keys.some((k) => k.id === id)))?.name
  const first = s1.clips.find((c) => c.id === s1.selection)?.name
  ok(s1.keys.length >= 1 && owner(s1, s1.keys[0]) === first, `клик: выделен объект и его ключ — ${first}`)
  await page.waitForTimeout(350)
  await page.mouse.click(x, geo.y)
  await page.waitForTimeout(80)
  const s2 = await state()
  const second = s2.clips.find((c) => c.id === s2.selection)?.name
  ok(second !== first && owner(s2, s2.keys[0]) === second, `повторный клик на том же месте — следующий объект: ${second}`)
  await page.waitForTimeout(350)
  await page.mouse.click(x, geo.y)
  await page.waitForTimeout(80)
  const s3 = await state()
  const third = s3.clips.find((c) => c.id === s3.selection)?.name
  ok(third !== second, `и ещё раз — следующий: ${third}`)
  // Выделен объект — на строке только его ключи (значок одного цвета)
  await page.screenshot({ path: 'e2e/out/52-coincide-selected.png', clip: { x: x - 60, y: geo.y - 26, width: 120, height: 40 } })
  // Рамка берёт все
  await ev(() => { window.__editor.getState().select(null); window.__keys.clearKeySelection() })
  await page.waitForTimeout(80)
  // Рамка начинается с пустого места: под строкой
  await page.mouse.move(x - 12, geo.y + 30)
  await page.mouse.down()
  await page.mouse.move(x + 12, geo.y - 3, { steps: 3 })
  await page.mouse.up()
  const s4 = await state()
  ok(s4.keys.length === 3 && s4.selection === null, `рамка берёт все ключи в точке: ${s4.keys.length}, объекты не выделены`)
  await page.screenshot({ path: 'e2e/out/53-coincide-band.png', clip: { x: x - 60, y: geo.y - 26, width: 120, height: 40 } })
  // Подсказка со списком
  await page.mouse.move(x, geo.y)
  await page.waitForTimeout(50)
  const title = await page.locator('[data-timeline-scroll] .relative.touch-none.select-none > .relative').first().getAttribute('title')
  ok(['Первый', 'Второй', 'Третий'].every((n) => title?.includes(n)), `подсказка со списком: ${JSON.stringify(title)}`)
}

section('Сводка и вставка ключей')
await ev(() => {
  const S = window.__editor
  S.setState({ clips: [], rowView: {}, selection: [] })
  window.__playback.seek(0)
  S.getState().addText({ name: 'Сводка', text: 'S', duration: 4 })
  const id = S.getState().selection.at(-1)
  const k = window.__keys
  window.__playback.seek(1 + 1e-4)
  k.toggleAnim(id, 'opacity')
  k.toggleAnim(id, 'rotation')
  window.__playback.seek(2 + 1e-4)
  k.toggleKey(id, 'opacity')
  k.toggleAnim(id, 'position')
  S.getState().select(null)
})
await page.waitForTimeout(150)
{
  st = await state()
  const c = st.clips[0]
  const g = await ev(() => {
    const el = document.querySelector('[data-timeline-scroll] .relative.touch-none.select-none').getBoundingClientRect()
    const row = [...document.querySelectorAll('[data-tl-row]')].filter((e) => e.dataset.tlRow.startsWith('t:')).at(-1).getBoundingClientRect()
    return { left: el.left + 10, y: row.bottom - 6, pps: window.__view.view.pps }
  })
  // Значок сводки на кадре 30: ключи непрозрачности и поворота; тянем на 15 кадров вправо
  const x = g.left + 1 * g.pps
  await page.mouse.move(x, g.y)
  await page.mouse.down()
  await page.mouse.move(x + 0.5 * g.pps, g.y, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(350)
  st = await state()
  const d = st.clips[0]
  ok(d.props.opacity.keys.map((k) => k.f).join() === '45,60' && d.props.rotation.keys.map((k) => k.f).join() === '45', `сводка: все ключи кадра едут вместе: ${d.props.opacity.keys.map((k) => k.f)} / ${d.props.rotation.keys.map((k) => k.f)}`)
  ok(d.props.position.keys[0].f === 60, 'ключи других кадров на месте')
  ok(st.selection === c.id, 'клик по значку сводки выделяет объект')

  // Одно свойство скопировано, на цели показано другое совместимое — вставка в него
  await ev(() => {
    const S = window.__editor
    S.getState().addText({ name: 'Цель', text: 'T', duration: 4 })
    window.__playback.seek(0.5)
  })
  const target = (await state()).selection
  await ev(({ c }) => {
    const s = window.__editor.getState()
    const src = s.clips.find((x) => x.id === c)
    window.__editor.setState({ keySelection: new Set(src.props.opacity.keys.map((k) => k.id)) })
    window.__keys.copySelectedKeys()
    window.__editor.getState().select(s.selection.at(-1))
  }, { c: c.id })
  await ev((id) => {
    const S = window.__editor
    S.getState().select(id)
    S.setState((x) => ({ rowView: { ...x.rowView, [x.clips.find((c) => c.id === id).track]: { mode: 'list', paths: ['letterSpacing'] } } }))
  }, target)
  await page.keyboard.press('Meta+KeyV')
  await page.waitForTimeout(100)
  st = await state()
  const tg = st.clips.find((x) => x.id === target)
  ok(tg.props.letterSpacing.keys.length === 2 && tg.props.opacity.keys.length === 0, `одно свойство, показано другое совместимое — вставка в него: межбуквенный ${tg.props.letterSpacing.keys.length}, непрозрачность ${tg.props.opacity.keys.length}`)
  await ev((id) => window.__editor.setState((x) => ({ rowView: { ...x.rowView, [x.clips.find((c) => c.id === id).track]: undefined } })), target)
  await ev(() => window.__keys.clearKeyClipboard())
}

section('Порядок строк мышью, раскрытая строка едет целиком')
await ev(() => {
  const S = window.__editor
  S.setState({ clips: [] })
  S.getState().addText({ name: 'Нижний', text: 'A' })
  const a = S.getState().selection.at(-1)
  S.getState().addText({ name: 'Средний', text: 'B' })
  S.getState().addText({ name: 'Верхний', text: 'C' })
  const c = S.getState().selection.at(-1)
  window.__playback.seek(0.2)
  window.__keys.toggleAnim(c, 'position')
  S.getState().select(null)
  S.setState({ rowView: { [S.getState().clips.find((x) => x.id === a).track]: { mode: 'all' } } })
})
await page.waitForTimeout(200)
const order = async () => (await state()).clips.map((c) => c.name).reverse().join()
ok((await order()) === 'Верхний,Средний,Нижний', `порядок: ${await order()}`)
{
  const labels = () => page.locator('[data-timeline-scroll] .sticky.left-0 [data-tl-row^="t:"]')
  const box = await labels().nth(2).boundingBox() // порядок в DOM стабильный: по времени создания строк
  const names = await ev(() => [...document.querySelectorAll('[data-timeline-scroll] .sticky.left-0 [data-tl-row^="t:"]')].map((e) => e.innerText.trim()))
  log('  строки:', names)
  const low = await ev(() => {
    const row = [...document.querySelectorAll('[data-timeline-scroll] .sticky.left-0 [data-tl-row^="t:"]')].find((e) => e.innerText.includes('Нижний'))
    const el = row.querySelector('[data-layer-name]').getBoundingClientRect()
    // В прежнем свободном месте теперь кнопка привязки; строку тянем за её название.
    return { x: el.left + el.width / 2, y: el.top + el.height / 2 }
  })
  await page.mouse.move(low.x, low.y)
  await page.mouse.down()
  await page.mouse.move(low.x, low.y - 30, { steps: 3 })
  await page.mouse.move(low.x, low.y - 90, { steps: 6 })
  await shot('54-row-drag', true)
  await page.mouse.up()
  await page.waitForTimeout(250)
  ok((await order()) === 'Нижний,Верхний,Средний', `строка с раскрытыми свойствами поднялась: ${await order()}`)
  await shot('55-row-dropped', true)
  void box
}

section('Перенос клипа на чужую строку: цвет не повторяется')
await ev(() => {
  const S = window.__editor
  S.setState({ clips: [], rowView: {} })
  const add = (name, start, color) => {
    S.getState().addText({ name, text: name, start, duration: 1 })
    const id = S.getState().selection.at(-1)
    S.getState().updateClip(id, { start, color })
    return id
  }
  add('Один', 0, '#ff898c')
  add('Два', 2, '#ff898c')
  S.getState().select(null)
})
await page.waitForTimeout(150)
{
  st = await state()
  const two = st.clips.find((c) => c.name === 'Два')
  const one = st.clips.find((c) => c.name === 'Один')
  const g = await ev(() => {
    const el = document.querySelector('[data-timeline-scroll] .relative.touch-none.select-none').getBoundingClientRect()
    return { left: el.left + 10, pps: window.__view.view.pps }
  })
  const box2 = await page.locator(`[data-timeline-scroll] .relative.touch-none.select-none [data-tl-row="t:${two.track}"]`).boundingBox()
  const box1 = await page.locator(`[data-timeline-scroll] .relative.touch-none.select-none [data-tl-row="t:${one.track}"]`).boundingBox()
  await page.mouse.move(g.left + 2.5 * g.pps, box2.y + box2.height / 2)
  await page.mouse.down()
  await page.mouse.move(g.left + 2.5 * g.pps, box1.y + box1.height / 2, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(200)
  st = await state()
  const moved = st.clips.find((c) => c.name === 'Два')
  ok(moved.track === one.track, 'клип лёг на чужую строку')
  ok(moved.color !== one.color, `и получил другой цвет: ${moved.color}`)
}

section('На строке папки только её собственные ключи')
await ev(() => {
  const S = window.__editor, p = S.getState().project
  const outer = window.__project.newGroupClip(p, 0, { id: 'folder-outer', track: 'folder-outer-track', name: 'Папка', color: '#c0a0ff', duration: 4 })
  const inner = window.__project.newGroupClip(p, 0, { id: 'folder-inner', track: 'folder-inner-track', parent: outer.id, name: 'Вложенная папка', color: '#45d58e', duration: 4 })
  const child = window.__project.newShapeClip(p, 0, { id: 'folder-child', track: 'folder-child-track', parent: outer.id, name: 'Фигура', color: '#ff898c', duration: 4 })
  const nested = window.__project.newShapeClip(p, 0, { id: 'folder-nested', track: 'folder-nested-track', parent: inner.id, name: 'Вложенная фигура', color: '#e4bc56', duration: 4 })
  S.setState({ clips: window.__tracks.normalize([nested, inner, child, outer]), selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, zoom: 100, snapping: false })
  for (const [id, frame] of [[outer.id, 15], [child.id, 30], [inner.id, 45], [nested.id, 60]]) {
    window.__playback.seek((frame + 0.01) / p.fps)
    window.__keys.toggleAnim(id, 'opacity')
  }
  S.getState().select(null)
  window.__playback.seek(0)
  document.querySelector('[data-timeline-scroll]').scrollTop = 0
})
await page.waitForTimeout(200)
const folderRow = (track) => page.locator(`[data-timeline-scroll] .relative.touch-none.select-none [data-tl-row="t:${track}"]`)
// Прозрачность настоящего canvas: фон клипа не мешает проверке отсутствующего значка.
const folderMarks = (track) => folderRow(track).evaluate((row) => {
  const cv = row.querySelector('canvas')
  if (!cv) return [false, false, false, false]
  const rx = cv.width / cv.clientWidth, ry = cv.height / cv.clientHeight
  return [15, 30, 45, 60].map((frame) => {
    const x = Math.round((10 + frame / window.__editor.getState().project.fps * window.__view.view.pps - parseFloat(cv.style.left)) * rx)
    const y = Math.round((row.clientHeight - 6) * ry)
    const data = cv.getContext('2d').getImageData(x - 1, y - 1, 3, 3).data
    return data.some((v, i) => i % 4 === 3 && v > 0)
  })
})
const folderPoint = async (track, frame) => {
  const row = await folderRow(track).boundingBox()
  const pps = await ev(() => window.__view.view.pps)
  const fps = await ev(() => window.__editor.getState().project.fps)
  return { x: row.x + 10 + frame / fps * pps, y: row.y + row.height - 6 }
}
ok((await folderMarks('folder-outer-track')).join() === 'true,false,false,false', 'свёрнутая папка: виден свой ключ, скрыты ключи детей и вложенной папки')
ok(await folderRow('folder-child-track').count() === 0, 'содержимое свёрнутой папки скрыто')
await shot('56-folder-keys-collapsed', true)
await ev(() => window.__editor.getState().select('folder-child'))
ok((await folderMarks('folder-outer-track')).join() === 'true,false,false,false', 'выбор ребёнка не переносит его ключи на строку папки')
await ev(() => window.__editor.getState().select(null))
let fp = await folderPoint('folder-outer-track', 30)
await page.mouse.click(fp.x, fp.y)
st = await state()
ok(st.selection === 'folder-outer' && st.keys.length === 0, 'клик на месте ключа ребёнка выбирает папку без ключей')
fp = await folderPoint('folder-outer-track', 15)
await page.mouse.click(fp.x, fp.y)
st = await state()
ok(st.selection === 'folder-outer' && st.keys.length === 1 && st.keys[0] === st.clips.find((c) => c.id === 'folder-outer').props.opacity.keys[0].id, 'собственный ключ папки выбирается мышью')
await ev(() => {
  window.__editor.setState({ selection: [], keySelection: new Set(), rowView: { 'folder-outer-track': { mode: 'all' }, 'folder-inner-track': { mode: 'all' } } })
})
await page.waitForTimeout(200)
ok((await folderMarks('folder-outer-track')).join() === 'true,false,false,false', 'раскрытая папка тоже показывает только собственные ключи')
ok((await folderMarks('folder-child-track')).join() === 'false,true,false,false', 'ключ ребёнка виден на его строке')
ok((await folderMarks('folder-inner-track')).join() === 'false,false,true,false', 'вложенная папка показывает только собственный ключ')
ok((await folderMarks('folder-nested-track')).join() === 'false,false,false,true', 'ключ вложенного ребёнка виден на его строке')
await shot('57-folder-keys-expanded', true)
fp = await folderPoint('folder-child-track', 30)
await page.mouse.move(fp.x, fp.y)
await page.mouse.down()
const folderPps = await ev(() => window.__view.view.pps)
await page.mouse.move(fp.x + folderPps / 2, fp.y, { steps: 6 })
await page.mouse.up()
st = await state()
ok(st.clips.find((c) => c.id === 'folder-child').props.opacity.keys[0].f === 45, 'ключ ребёнка по-прежнему перетаскивается на своей строке')
ok(st.clips.find((c) => c.id === 'folder-outer').props.opacity.keys[0].f === 15 && st.clips.find((c) => c.id === 'folder-inner').props.opacity.keys[0].f === 45 && st.clips.find((c) => c.id === 'folder-nested').props.opacity.keys[0].f === 60, 'перетаскивание не меняет ключи папок и другого ребёнка')

ok(app.errors.length === 0, `нет ошибок в консоли: ${app.errors.length}`)
await app.close()
finish()
