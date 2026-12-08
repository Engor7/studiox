// L1: несколько строк и клипов, перенос в папку, двойной клик и переименование.
import { exportFrame, exportTo, finish, fixtures, hookPng, importFile, ok, open, OUT, psnrOf, section } from './lib.mjs'
import path from 'node:path'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const settle = () => page.waitForTimeout(340)
const state = () => ev(() => window.__editor.getState().clips)
const reset = async () => {
  await ev(() => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, graphOpen: false, graphFocus: null, range: null, zoom: 100, snapping: false, renamingId: null })
    S.getState().setProject({ width: 960, height: 540, fps: 30, quality: 1 })
    window.__playback.seek(0)
    window.__history.resetHistory()
    document.querySelector('[data-timeline-scroll]').scrollTop = 0
  })
}
const scene = async (count = 5) => {
  await reset()
  await ev((count) => {
    const S = window.__editor, p = S.getState().project
    const all = Array.from({ length: count }, (_, i) => window.__project.newShapeClip(p, 0, { id: `c${i}`, track: `t${i}`, name: `Слой ${i + 1}`, duration: 4 }, { position: [170 + i * 120, 230, 0], size: [180, 180, 0], fill: [[0.93, 0.33, 0.47], [0.27, 0.47, 0.93], [0.4, 0.8, 0.53]][i % 3] }))
    const g = window.__project.newGroupClip(p, 0, { id: 'g', track: 'tg', name: 'Папка', duration: 1 })
    S.setState({ clips: [...all, g], selection: [] })
    window.__history.resetHistory()
  }, count)
  await settle()
}

section('Перенос от одного снимка, строки без наезда')
await scene()
let r = await ev(() => {
  const S = window.__editor
  window.__groups.moveIntoGroup(['c0', 'c1'], 'g')
  const all = S.getState().clips
  const moved = all.filter((c) => c.parent === 'g')
  return { tracks: moved.map((c) => c.track), order: moved.map((c) => c.id), fits: moved.every((c) => window.__tracks.fits(all, c.track, c.start, c.start + c.duration, c.id)), duration: all.find((c) => c.id === 'g').duration }
})
ok(r.tracks.join() === 't0,t1' && r.order.join() === 'c0,c1' && r.fits && r.duration === 4, 'два одновременных клипа: две исходные строки, порядок и рост до 4 с')
await scene()
r = await ev(() => {
  const S = window.__editor, s = S.getState()
  const extra = window.__project.newShapeClip(s.project, 4, { id: 'tail', track: 't0', duration: 2 })
  S.setState({ clips: window.__tracks.normalize([...s.clips, extra]) })
  window.__groups.moveIntoGroup(['c0', 'c1'], 'g')
  return S.getState().clips.map((c) => ({ id: c.id, track: c.track, parent: c.parent }))
})
ok(r.find((c) => c.id === 'tail').track === 't0' && r.find((c) => c.id === 'tail').parent === null && r.find((c) => c.id === 'c0').track !== 't0' && r.find((c) => c.id === 'c1').track === 't1', 'часть исходной строки уходит на новую, оставшиеся сохраняют строку и родителя')
await scene()
r = await ev(() => {
  const s = window.__editor.getState()
  return [0, 4].map((index) => window.__tracks.moveTracks(s.clips, ['t1', 't3'], index).filter((c) => c.kind !== 'group').map((c) => c.id).join())
})
ok(r[0] === 'c1,c3,c0,c2,c4' && r[1] === 'c0,c2,c4,c1,c3', 'несколько строк в начало и конец: взаимный порядок сохранён')

await scene()
r = await ev(() => {
  const S = window.__editor, s = S.getState(), p = s.project
  const parts = [0, 1].map((i) => window.__project.newGroupClip(p, i, { id: `part${i}`, track: 'parts', duration: 1 }))
  const kids = parts.map((g, i) => window.__project.newShapeClip(p, i, { id: `kid${i}`, parent: g.id, track: 'kids', duration: 1 }))
  S.setState({ clips: window.__tracks.normalize([...s.clips, ...kids, ...parts]) })
  window.__groups.moveIntoGroup(parts.map((c) => c.id), 'g')
  const together = S.getState().clips.filter((c) => c.id.startsWith('kid')).every((c) => c.track === 'kids')
  window.__groups.reparentClips(['part0'], null, { above: 'tg' })
  const all = S.getState().clips
  return together && all.find((c) => c.id === 'kid0').track !== 'kids' && all.find((c) => c.id === 'kid1').track === 'kids' && all.every((c) => window.__tracks.fits(all, c.track, c.start, c.start + c.duration, c.id))
})
ok(r, 'части разрезанной папки вместе сохраняют общую строку детей; при переносе одной части дети получают отдельную строку')

const select = (ids) => ev((ids) => window.__editor.setState({ selection: ids, keySelection: new Set() }), ids)
const label = (id) => page.locator(`[data-layer-name="${id}"]`)
const block = (id) => page.locator(`[data-clip="${id}"]`)
const point = async (id, left = false) => {
  const b = await (left ? label(id) : block(id)).boundingBox()
  if (!b) throw Error(`Не виден ${id}`)
  return { x: b.x + Math.min(b.width / 2, 65), y: b.y + b.height / 2 }
}
const drag = async (from, to, held = false) => {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 12 })
  if (!held) {
    await page.mouse.up()
    await settle()
  }
}
const hash = () => ev(async () => {
  const { data } = await window.__frame.framePixels(0)
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).join(',')
})
const validRows = () => ev(() => {
  const all = window.__editor.getState().clips
  return all.every((c) => window.__tracks.fits(all, c.track, c.start, c.start + c.duration, c.id))
})

section('Выделение при нажатии и клике')
for (const left of [true, false]) {
  await scene()
  await select(['c0', 'c2', 'c4'])
  const p = await point('c2', left)
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  const down = await ev(() => window.__editor.getState().selection.join())
  await page.mouse.up()
  const up = await ev(() => window.__editor.getState().selection.join())
  ok(down === 'c0,c2,c4' && up === 'c2', `${left ? 'название' : 'блок'}: нажатие сохраняет три слоя, клик без движения оставляет один`)
}

section('В папку за название и за блок')
for (const left of [true, false]) {
  await scene()
  await select(['c0', 'c2', 'c4'])
  const before = await state()
  const from = await point('c2', left), to = await point('g', left)
  if (!left) to.x = from.x
  await drag(from, to, true)
  const count = left ? await page.locator('[data-drag-count]').textContent() : '3'
  const into = await ev(() => document.querySelector('[data-layer-name="g"]').parentElement.className.includes('bg-accent/15'))
  await shot(`v2-l1-${left ? 'labels' : 'blocks'}-into`, true)
  await page.mouse.up()
  await settle()
  const after = await state(), inside = after.filter((c) => c.parent === 'g')
  ok(inside.map((c) => c.id).join() === 'c0,c2,c4' && inside.map((c) => c.track).join() === 't0,t2,t4' && await validRows() && after.find((c) => c.id === 'g').duration === 4, `${left ? 'названия' : 'блоки'}: три непоследовательных слоя внутри, строки и порядок сохранены, папка выросла`)
  ok(count === '3' && into, `${left ? 'названия' : 'блоки'}: подсветка папки${left ? ' и счётчик трёх строк' : ''}`)
  await page.keyboard.press('Meta+KeyZ')
  ok(JSON.stringify(await state()) === JSON.stringify(before), `${left ? 'названия' : 'блоки'}: одна отмена возвращает всю сцену`)
}
await scene()
// Папка поверх последовательных слоёв: порядок наложения после переноса тот же.
await select(['c2', 'c3', 'c4'])
const beforeHash = await hash()
await drag(await point('c3', true), await point('g', true))
ok(await hash() === beforeHash, 'перенос последовательных слоёв не меняет кадр до байта')
await scene()
await ev(() => { window.__editor.getState().updateClip('g', { duration: 3 }); window.__editor.setState({ zoom: 400 }) })
await settle()
await select(['c0', 'c2', 'c4'])
let from = await point('c2'), to = await point('g')
const pps = await ev(() => window.__view.view.pps)
await drag(from, { x: from.x + pps, y: to.y })
r = await state()
ok(r.filter((c) => ['c0', 'c2', 'c4'].includes(c.id)).every((c) => c.parent === 'g' && c.start === 1) && r.find((c) => c.id === 'g').duration === 5, `блоки: перенос в папку одновременно со сдвигом всех на 30 кадров: ${r.filter((c) => ['c0', 'c2', 'c4', 'g'].includes(c.id)).map((c) => [c.id, c.parent, c.start, c.duration]).join(';')}`)

section('Перестановка и чужая строка')
for (const up of [true, false]) {
  await scene()
  await select(['c1', 'c3'])
  from = await point('c3', true)
  to = await point(up ? 'g' : 'c0', true)
  to.y += up ? -20 : 16
  await drag(from, to)
  const order = (await state()).map((c) => c.id).join()
  ok(order === (up ? 'c0,c2,c4,g,c1,c3' : 'c1,c3,c0,c2,c4,g'), `названия: несколько строк ${up ? 'выше' : 'ниже'}, остальные сохраняют порядок: ${order}`)
}
await scene()
await select(['c0', 'c2'])
from = await point('c2'); to = await point('c4')
await drag(from, { x: from.x, y: to.y - 16 })
r = await state()
ok(r.map((c) => c.id).join() === 'c1,c3,c4,c0,c2,g' && await validRows(), 'блоки: между строками каждая исходная строка остаётся отдельной')
for (const left of [false, true]) for (const fits of [true, false]) {
  await scene(3)
  await ev((fits) => {
    const S = window.__editor
    S.setState({ clips: S.getState().clips.map((c) => ({ ...c, start: c.id === 'c0' ? 1 : c.id === 'c1' ? (fits ? 2 : 1) : c.id === 'c2' ? 3 : 0, duration: 0.8 })) })
  }, fits)
  await select(['c0', 'c1'])
  from = await point('c1', left); to = await point('c2', left)
  await drag(from, { x: from.x, y: to.y })
  r = await state()
  const a = r.find((c) => c.id === 'c0'), b = r.find((c) => c.id === 'c1')
  // За название строки только переставляются (просьба пользователя 2026-11-09: слои проваливались в чужие строки); на чужую строку кладут за блок
  if (left) ok(a.track === 't0' && b.track === 't1' && r.indexOf(a) > r.findIndex((c) => c.id === 'c2') && r.indexOf(b) > r.indexOf(a) && await validRows(), `за название над чужой строкой (${fits ? 'свободной' : 'занятой'}): строки переставились целиком, в неё не легли`)
  else ok((fits ? a.track === 't2' && b.track === 't2' : a.track !== b.track && a.track !== 't2' && b.track !== 't2' && r.indexOf(a) > r.findIndex((c) => c.id === 'c2') && r.indexOf(b) > r.findIndex((c) => c.id === 'c2')) && await validRows(), `чужая строка за блок: ${fits ? 'два свободных отрезка легли на неё' : 'два одновременных отрезка легли на отдельные строки над ней'}`)
}

section('Без прыжков и провалов (просьба 2026-11-09)')
// Схваченная строка остаётся под мышью; выделенная выше неё собирается к ней, соседи не меняются местами в начале жеста
await scene()
await select(['c4', 'c2'])
// Высота строки: блок плюс поля по 5 px (CLIP_PAD)
const ROW = (await block('c0').boundingBox()).height + 10
{
  const p = await point('c2', true)
  const y0 = (await label('c2').boundingBox()).y
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await page.mouse.move(p.x, p.y + 4, { steps: 4 })
  await page.waitForTimeout(260)
  const y1 = (await label('c2').boundingBox()).y
  const order = (await state()).map((c) => c.id).join()
  await page.mouse.move(p.x, p.y + 0.6 * ROW, { steps: 6 })
  await page.waitForTimeout(260)
  const order2 = (await state()).map((c) => c.id).join()
  await page.mouse.up()
  await settle()
  ok(Math.abs(y1 - y0 - 4) <= 1, `схваченная строка под мышью: сдвиг ${(y1 - y0).toFixed(1)} px при 4 px`)
  ok(order === 'c0,c1,c2,c4,c3,g' && order2 === 'c0,c2,c4,c1,c3,g', `соседи уступают место только после половины строки: ${order} → ${order2}`)
}
// Папка ниже: в неё за название сверху вниз, она не уезжает из-под указателя
await scene()
await ev(() => {
  const S = window.__editor, all = S.getState().clips
  S.setState({ clips: window.__tracks.moveTracks(all, ['tg'], 0), selection: ['c4'] })
})
await settle()
await drag(await point('c4', true), await point('g', true))
r = await state()
ok(r.find((c) => c.id === 'c4').parent === 'g' && await validRows(), 'за название вниз в папку: строка легла внутрь')
// Поднятый за блок клип непрозрачный: чужие клипы сквозь него не видны
await scene()
await select(['c4'])
{
  const p = await point('c4')
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await page.mouse.move(p.x, p.y + 2.2 * ROW, { steps: 8 })
  // Заливка клипа (класс tl-clip) — смесь цвета вида с панелью: непрозрачна, альфы в вычисленном цвете нет
  const bg = await ev(() => getComputedStyle(document.querySelector('[data-clip="c4"]')).backgroundColor)
  await page.mouse.up()
  await settle()
  ok(/^color\(srgb [\d.]+ [\d.]+ [\d.]+\)$|^rgb\(/.test(bg), `поднятый клип с непрозрачной подложкой: ${bg.slice(0, 60)}`)
}

// Пять клипов на соседних строках вниз на полстроки (снимок пользователя 21:28): ни один не обрезан следующей поднятой строкой,
// линия плейхеда видна поверх поднятых строк и за блок, и за название
const brightAt = async (x, y) => {
  const png = await page.screenshot({ clip: { x: x - 0.5, y: y - 0.5, width: 1, height: 1 } })
  return ev(async (b64) => {
    const img = new Image()
    img.src = `data:image/png;base64,${b64}`
    await img.decode()
    const cv = document.createElement('canvas')
    cv.width = img.width
    cv.height = img.height
    const g = cv.getContext('2d')
    g.drawImage(img, 0, 0)
    const d = g.getImageData(Math.floor(img.width / 2), Math.floor(img.height / 2), 1, 1).data
    return Math.min(d[0], d[1], d[2])
  }, png.toString('base64'))
}
const tall = async (h) => {
  await ev((h) => (h ? localStorage.setItem('studiox-timeline-h', h) : localStorage.removeItem('studiox-timeline-h')), h)
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__frame)
  await page.waitForTimeout(500)
}
// Все строки на виду: иначе нижний клип уходит под полосу прокрутки и проверять нечего
await tall('600')
for (const [left, up] of [[false, false], [false, true], [true, false]]) {
  // Пустой таймлайн, затем строки: порядок в документе — сверху вниз, как на экране
  await ev(() => window.__editor.setState({ clips: [] }))
  await settle()
  await scene(6)
  await ev(() => {
    const S = window.__editor
    S.setState({ clips: S.getState().clips.map((c, i) => (c.kind === 'group' ? c : { ...c, start: 0.5 + i * 0.6, duration: 3 })), selection: ['c1', 'c2', 'c3', 'c4', 'c5'], zoom: 120 })
    window.__playback.seek(2.2)
  })
  await settle()
  // Строки переставили: порядок в документе прежний, на экране обратный. Вниз клип въезжает в строку, которая позже
  // в документе, вверх — после перестановки тоже; у старого кода с одинаковым уровнем она его и закрывала
  if (up) {
    await ev(() => {
      const S = window.__editor
      S.setState({ clips: window.__tracks.normalize(S.getState().clips, ['tg', 't5', 't4', 't3', 't2', 't1', 't0']) })
    })
    await settle()
  }
  const ys = {}
  for (const id of ['c1', 'c2', 'c3', 'c4', 'c5']) ys[id] = (await block(id).boundingBox()).y
  const byY = Object.keys(ys).sort((a, b) => ys[a] - ys[b])
  // За блок — у правого конца: подсказка у мыши не закрывает плейхед
  const p = left ? await point(up ? byY[4] : byY[0], true) : await block(up ? byY[4] : byY[0]).boundingBox().then((b) => ({ x: b.x + b.width - 20, y: b.y + b.height / 2 }))
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  // На 0,8 строки: указатель уже в соседней строке, появляется цель «новая дорожка» и клипы едут по вертикали
  await page.mouse.move(p.x, p.y + ROW * (up ? -0.8 : 0.8), { steps: 6 })
  await page.waitForTimeout(260)
  const line = await page.locator('[data-playhead]').boundingBox()
  const dy = left ? 1 : await ev(() => document.querySelector('[data-clip="c3"]').style.transform)
  const rows = []
  for (const id of up ? byY.slice(1) : byY.slice(0, 4)) {
    const b = await block(id).boundingBox()
    // Край блока уже в соседней строке (вниз — нижний, вверх — верхний): сверху должен быть сам клип
    const own = await ev(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-clip]')?.dataset.clip, { x: b.x + Math.min(b.width - 6, 30), y: b.y + b.height * (up ? 0.15 : 0.85) })
    rows.push([id, own, await brightAt(line.x + line.width / 2, b.y + b.height / 2)])
  }
  await page.mouse.up()
  await settle()
  if (!left) ok(dy !== 0 && rows.every(([id, own]) => own === id), `за блок ${up ? 'вверх' : 'вниз'}: край каждого поднятого клипа виден (${dy}): ${rows.map(([id, own]) => `${id}→${own}`).join(' ')}`)
  ok(rows.every(([, , v]) => v > 200), `за ${left ? 'название' : 'блок'} ${up ? 'вверх' : 'вниз'}: плейхед поверх поднятых строк, яркость ${rows.map(([, , v]) => v).join('/')}`)
}
await tall(null)

section('Двойной клик и переименование')
await scene()
await ev(() => window.__groups.moveIntoGroup(['c0'], 'g'))
await settle()
const folderClicks = []
for (const kind of ['name', 'empty', 'block']) {
  const p = kind === 'block' ? await point('g') : await point('g', true)
  if (kind === 'empty') p.x = 46
  await page.mouse.dblclick(p.x, p.y)
  await settle()
  const isOpen = await ev(() => window.__editor.getState().rowView.tg?.mode === 'all')
  const child = await label('c0').count()
  await page.mouse.dblclick(p.x, p.y)
  await settle()
  const closed = await ev(() => !window.__editor.getState().rowView.tg)
  folderClicks.push(isOpen && child === 1 && closed)
}
ok(folderClicks.every(Boolean), 'папка: двойной клик по имени, пустому месту и блоку открывает и закрывает; содержимое видно')
const switches = []
for (const title of ['Скрыть на холсте', 'Замок:', 'Показать свойства']) {
  const btn = page.locator('[data-tl-row="t:tg"]').first().locator(`button[title^="${title}"]`)
  const b = await btn.boundingBox()
  await page.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2)
  await settle()
  switches.push(await ev(() => !window.__editor.getState().rowView.tg))
}
ok(switches.every(Boolean), 'два быстрых нажатия на глаз, замок и стрелку не открывают папку')
await label('g').dblclick()
await settle()
ok(await page.locator('[data-tl-row^="p:tg:"]').count() === 0 && await label('c0').count() === 1, 'папка открывается со свёрнутыми свойствами, содержимое сразу под разделами')
await ev(() => window.__editor.setState({ sectionOpen: { 'tg:Трансформ': true } }))
await settle()
ok(await page.locator('[data-tl-row^="p:tg:"]').count() > 0, 'сохранённый выбор открытого раздела папки важнее значения по умолчанию')
await scene()
await select(['c0', 'g'])
await page.keyboard.press('Enter')
let input = page.locator('[data-tl-row="t:tg"]').first().locator('input')
await input.fill('Новая папка')
await input.press('Enter')
await settle()
const renamed = (await state()).find((c) => c.id === 'g').name === 'Новая папка'
await page.keyboard.press('Meta+KeyZ')
ok(renamed && (await state()).find((c) => c.id === 'g').name === 'Папка', 'Enter переименовывает последний выделенный слой, одна отмена возвращает имя')
await label('g').click({ button: 'right' })
await page.getByRole('button', { name: /^Переименовать/ }).click()
input = page.locator('[data-tl-row="t:tg"]').first().locator('input')
await input.fill('Папка из меню')
await input.press('Enter')
ok((await state()).find((c) => c.id === 'g').name === 'Папка из меню', 'правый клик по названию открывает меню с переименованием')
await label('c0').dblclick()
ok(await page.locator('[data-tl-row="t:t0"]').first().locator('input').count() === 1, 'двойной клик по названию обычного слоя переименовывает')
await page.keyboard.press('Escape')
await select(['c0'])
const number = page.locator('[data-prop="opacity"] input').first()
// Клик по числу открывает настоящее поле ввода.
const prop = page.locator('[data-prop="opacity"]').first()
await prop.locator('[data-numfield]').first().click()
await number.press('Enter')
ok(await ev(() => window.__editor.getState().renamingId === null), 'Enter в поле инспектора не включает переименование слоя')


section('Ограничения дерева, замки, разные уровни')
await scene()
r = await ev(() => {
  const S = window.__editor
  window.__groups.moveIntoGroup(['c0'], 'g')
  const p = S.getState().project
  const inner = window.__project.newGroupClip(p, 0, { id: 'inner', track: 'ti', parent: 'g', duration: 4 })
  S.setState({ clips: window.__tracks.normalize([...S.getState().clips, inner]) })
  const before = JSON.stringify(S.getState().clips)
  const own = window.__groups.moveIntoGroup(['g'], 'g')
  const child = window.__groups.moveIntoGroup(['g'], 'inner')
  return !own && !child && JSON.stringify(S.getState().clips) === before
})
ok(r, 'папку нельзя положить в себя и своего потомка, сцена не меняется')
await scene()
await ev(() => {
  window.__groups.moveIntoGroup(['c0'], 'g')
  const S = window.__editor, p = S.getState().project
  const dest = window.__project.newGroupClip(p, 0, { id: 'dest', track: 'td', name: 'Получатель', duration: 4 })
  S.setState({ clips: [...S.getState().clips, dest], rowView: { tg: { mode: 'all' } }, selection: ['g', 'c0'] })
})
await settle()
await drag(await point('c0', true), await point('dest', true))
r = await state()
ok(r.find((c) => c.id === 'g').parent === 'dest' && r.find((c) => c.id === 'c0').parent === 'g', `папка и её ребёнок выделены вместе: за название ребёнка едет только папка: ${r.map((c) => [c.id, c.parent]).join(';')}`)
await scene()
await ev(() => {
  window.__groups.moveIntoGroup(['c0'], 'g')
  const S = window.__editor, p = S.getState().project
  S.setState({ clips: [...S.getState().clips.map((c) => c.id === 'c4' ? { ...c, locked: true } : c), window.__project.newGroupClip(p, 0, { id: 'dest', track: 'td', name: 'Получатель', duration: 4 })], rowView: { tg: { mode: 'all' } }, selection: ['c0', 'c2', 'c4'] })
})
await settle()
// У раскрытой папки появились свойства глубины: нижняя строка теперь за краем панели. Пользователь сначала расширяет таймлайн.
const multiLevelGrip = page.locator('[data-timeline-resize]')
const multiLevelBox = await multiLevelGrip.boundingBox()
await drag({ x: multiLevelBox.x + 100, y: multiLevelBox.y + 2 }, { x: multiLevelBox.x + 100, y: multiLevelBox.y - 150 })
await drag(await point('c2', true), await point('dest', true))
r = await state()
ok(r.find((c) => c.id === 'c0').parent === 'dest' && r.find((c) => c.id === 'c2').parent === 'dest' && r.find((c) => c.id === 'c4').parent === null && r.find((c) => c.id === 'c4').track === 't4', 'разные уровни входят в папку вместе, заблокированная строка остаётся на месте')
await multiLevelGrip.dblclick()
await scene()
await ev(() => {
  window.__groups.moveIntoGroup(['c0'], 'g')
  window.__editor.setState({ rowView: { tg: { mode: 'all' } }, selection: ['c0', 'c2'] })
})
await settle()
await drag(await point('c2', true), { ...(await point('g', true)), y: (await point('g', true)).y - 20 })
r = await state()
ok(r.find((c) => c.id === 'c0').parent === 'g' && r.find((c) => c.id === 'c0').track === 't0' && r.findIndex((c) => c.id === 'c2') > r.findIndex((c) => c.id === 'g'), 'простая перестановка действует на уровне схваченной строки, ребёнок другого уровня остаётся внутри')

await scene()
await ev(() => {
  window.__groups.moveIntoGroup(['c0'], 'g')
  window.__editor.setState({ rowView: { tg: { mode: 'all' } }, selection: ['c0', 'c2'] })
})
await settle()
from = await point('c0', true); to = await point('c4', true)
await drag(from, { x: from.x, y: to.y - 16 })
r = await state()
ok(r.find((c) => c.id === 'c0').parent === null && r.find((c) => c.id === 'c2').parent === null && r.findIndex((c) => c.id === 'c0') > r.findIndex((c) => c.id === 'c4') && r.findIndex((c) => c.id === 'c2') > r.findIndex((c) => c.id === 'c4') && await validRows(), 'за название: строки разных уровней выходят вместе на новые строки целевого уровня')

section('Длинный список и автопрокрутка')
await scene(30)
await select(['c29', 'c28', 'c27'])
from = await point('c29', true)
const sc = await page.locator('[data-timeline-scroll]').boundingBox()
await drag(from, { x: from.x, y: sc.y + sc.height - 8 }, true)
for (let i = 0; i < 25; i++) await page.mouse.move(from.x + i % 2, sc.y + sc.height - 8)
await shot('v2-l1-scroll-stack', true)
const scrollY = await ev(() => document.querySelector('[data-timeline-scroll]').scrollTop)
await page.mouse.up()
await settle()
ok(scrollY > 100 && (await state()).filter((c) => ['c27', 'c28', 'c29'].includes(c.id)).map((c) => c.id).join() === 'c27,c28,c29', `длинный список: автопрокрутка ${scrollY} px, порядок стопки сохранён`)

section('Смешанные типы, настоящее видео и вырез')
await reset()
const fix = fixtures()
await importFile(page, fix.video, 1)
await importFile(page, fix.image, 2)
await ev(() => {
  const S = window.__editor, s = S.getState(), p = s.project
  const v = s.clips.find((c) => c.kind === 'video'), image = s.clips.find((c) => c.kind === 'image')
  const all = [
    { ...v, id: 'video', track: 'tv', start: 0, duration: 2, parent: null, name: 'Видео со звуком' },
    { ...image, id: 'photo', track: 'tp', start: 0, duration: 2, parent: null, name: 'Картинка' },
    window.__project.newTextClip(p, 0, { id: 'text', track: 'tt', duration: 2, text: 'Слои вместе' }),
    window.__project.newShapeClip(p, 0, { id: 'shape', track: 'ts', duration: 2 }),
    window.__project.newAdjustClip(p, 0, { id: 'adjust', track: 'ta', duration: 2 }),
    window.__project.newLightClip(p, 0, 'point', { id: 'light', track: 'tl', duration: 2 }),
    window.__project.newGroupClip(p, 0, { id: 'nested', track: 'tn', duration: 2, name: 'Вложенная папка' }),
    window.__project.newGroupClip(p, 0, { id: 'g', track: 'tg', duration: 1, name: 'Общая папка' }),
  ]
  const source = s.assets[v.assetId]
  S.setState({ clips: all, subjects: [{ id: 'subject', clipId: 'video', assetId: v.assetId, name: 'Объект', kind: 'tracked', color: '#ff5577', start: 0, end: Math.round(2 * source.fps) - 1, keyframes: [], anchor: -1, detail: false, edge: 0, enabled: true }], selection: ['video', 'photo', 'text', 'shape', 'adjust', 'light', 'nested'] })
  window.__history.resetHistory()
})
await settle()
// Поднимаем панель, чтобы одновременно видеть все типы строк.
await page.locator('[data-timeline-scroll]').evaluate((el) => el.scrollTop = 0)
const resize = page.locator('[data-timeline-resize]')
const resizeBox = await resize.boundingBox()
await drag({ x: resizeBox.x + resizeBox.width / 2, y: resizeBox.y + 2 }, { x: resizeBox.x + resizeBox.width / 2, y: resizeBox.y - 180 })
from = await point('adjust', true); to = await point('g', true)
await drag(from, to)
r = await state()
const subjects = await ev(() => window.__editor.getState().subjects)
ok(r.filter((c) => c.parent === 'g').length === 7 && new Set(r.filter((c) => c.parent === 'g').map((c) => c.track)).size === 7 && await validRows() && subjects[0].clipId === 'video' && subjects[0].start === 0 && subjects[0].end === 59, 'картинка, текст, видео со звуком/объектом, фигура, папка, корректирующий и свет переносятся вместе')
await label('g').dblclick()
await label('nested').dblclick()
await shot('v2-l1-nested', true)

section('Перезагрузка и экспорт')
// Сцена с фото и текстом сохраняется настоящим автосохранением, проверяется кадр до кодирования.
await ev(async () => {
  await window.__frame.framePixels(0)
  await window.__persist.flush()
})
const saved = await hash()
await hookPng(page, 0, path.join(OUT, 'v2-l1-preview.png'))
await page.reload()
await page.waitForFunction(() => !!window.__editor && !!window.__frame)
await page.waitForTimeout(500)
ok(await hash() === saved && (await state()).filter((c) => c.parent === 'g').length === 7, 'перезагрузка: дерево и кадр сохранены до байта')
const sameExport = await ev(async () => {
  const s = window.__editor.getState()
  const proto = Object.getPrototypeOf(window.__comp), render = proto.render
  let data
  proto.render = function (sc) {
    const result = render.call(this, sc)
    if (this !== window.__comp && Math.round(sc.time * s.project.fps) === 0) {
      const gl = this.gl
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      data = new Uint8Array(sc.W * sc.H * 4)
      gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, data)
      this.three.resetState()
    }
    return result
  }
  try {
    await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', range: { a: 0, b: 1 / s.project.fps }, onProgress: () => {} }).promise
  } finally { proto.render = render }
  const reference = (await window.__frame.framePixels(0)).data
  return !!data && data.length === reference.length && data.every((v, i) => v === reference[i])
})
ok(sameExport, 'кадр экспорта до кодирования совпадает с превью до байта')
const file = await exportTo(page, 'v2-l1-export')
const png = path.join(OUT, 'v2-l1-export-frame.png')
exportFrame(file, 0, png)
const psnr = psnrOf(path.join(OUT, 'v2-l1-preview.png'), png)
ok(psnr > 35, `настоящий H.264 после переноса: PSNR ${psnr.toFixed(2)} дБ (кодирование с потерями)`)
await shot('v2-l1-reloaded', true)
ok(errors.length === 0, 'нет ошибок консоли')
await app.close()
finish()
