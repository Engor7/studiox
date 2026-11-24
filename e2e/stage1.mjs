// Этап 1: свойства, ключи, монтаж, панель слева, горячие клавиши, громкость. Настоящий Chrome.
// Монтаж сверяется попиксельно: кадры до и после разреза, склейки и обрезки совпадают.
import { failures, finish, fixtures, importFile, log, near, ok, open, section } from './lib.mjs'

const { video, image } = fixtures()
const app = await open()
const { page, shot } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const state = () => ev(() => {
  const s = window.__editor.getState()
  return { clips: s.clips, selection: s.selection.at(-1) ?? null, keys: [...s.keySelection], rowView: s.rowView, time: s.time, snapping: s.snapping, labelWidth: s.labelWidth, tool: s.tool, canUndo: s.canUndo }
})
const clip = async (id) => (await state()).clips.find((c) => c.id === id)
const settle = () => page.waitForTimeout(350) // шаг истории закрывается после паузы
const seekFrame = (n) => ev((n) => window.__playback.seek(n / window.__editor.getState().project.fps + 1e-4), n)
const press = async (code, mods = []) => {
  for (const m of mods) await page.keyboard.down(m)
  await page.keyboard.press(code)
  for (const m of mods) await page.keyboard.up(m)
}
const META = 'Meta'

/** Экранные координаты: начало дорожек и пикселей в секунду. */
const geom = () =>
  ev(() => {
    const tr = document.querySelector('[data-timeline-scroll]')
    const area = tr.querySelector('.relative.touch-none.select-none').getBoundingClientRect()
    // 10 — отступ оси времени от колонки названий (T_PAD)
    return { left: area.left + 10, top: area.top, pps: window.__view.view.pps, ruler: 26 }
  })
/** Экранная точка: момент t на строке с номером сверху (y — от верха дорожек). */
const pt = async (t, y) => {
  const g = await geom()
  return { x: g.left + t * g.pps, y: g.top + g.ruler + y }
}
/** Раскладка отображаемых строк: как её видит таймлайн. */
const rowsDom = () => ev(() => [...document.querySelector('[data-timeline-scroll]').querySelector('.sticky.left-0').querySelectorAll('[data-tl-row]')].map((e) => ({ key: e.dataset.tlRow, y: e.getBoundingClientRect().top, h: e.getBoundingClientRect().height })))

// ---------------------------------------------------------------------------------------------
section('Новые слои без анимации, на кадре, со своим цветом')
await importFile(page, video, 1)
await page.waitForTimeout(800)
await seekFrame(10)
await page.waitForTimeout(200)
await ev(() => window.__editor.getState().addText())
let st = await state()
const textId = st.selection
let text = st.clips.find((c) => c.id === textId)
ok(Object.values(text.props).every((p) => p.keys.length === 0), 'у нового текста нет ключей')
ok(near(text.start, 10 / 30, 1e-9), `начало текста ровно на кадре: ${text.start}`)
ok(text.color && text.color !== st.clips[0].color, `цвета объектов разные: ${text.color} / ${st.clips[0].color}`)
ok(text.props.position.v[0] === 540 && text.props.position.v[1] === 576, 'позиция в пикселях проекта')
await importFile(page, image, 3)
st = await state()
const imageId = st.selection
const videoId = st.clips.find((c) => c.kind === 'video').id
ok(new Set(st.clips.map((c) => c.color)).size === 3, 'три объекта — три цвета')
await seekFrame(0)
await shot('10-no-keys')

// ---------------------------------------------------------------------------------------------
section('Секундомер и автоключи: инспектор, холст, поле на таймлайне')
await ev((id) => window.__editor.getState().select(id), textId)
await seekFrame(15)
await page.waitForTimeout(100)
const sw = (path) => page.locator('aside').locator(`[data-prop="${path}"] button[title*="анимацию"]`)
await sw('position').click()
st = await state()
text = st.clips.find((c) => c.id === textId)
ok(text.props.position.keys.length === 1 && text.props.position.keys[0].f === 5, `секундомер: ключ в позиции плейхеда, кадр шкалы 5 (${text.props.position.keys[0]?.f})`)
ok(st.time > 0.4, 'плейхед на месте')

// Другой кадр — перетаскивание на холсте ставит второй ключ
await seekFrame(40)
await page.waitForTimeout(200)
{
  const frame = await page.locator('[data-selection-frame]').boundingBox()
  // Не за центр: там значок опорной точки
  await page.mouse.move(frame.x + frame.width / 2 + 24, frame.y + frame.height / 2)
  await page.mouse.down()
  await page.mouse.move(frame.x + frame.width / 2 + 64, frame.y + frame.height / 2 + 30, { steps: 5 })
  await page.mouse.up()
}
await settle()
text = await clip(textId)
ok(text.props.position.keys.length === 2 && text.props.position.keys[1].f === 30, `перетаскивание на холсте поставило ключ (кадр ${text.props.position.keys[1]?.f})`)
ok(text.props.position.keys[1].v[0] > 560, `позиция ключа изменилась: ${text.props.position.keys[1].v[0].toFixed(1)}`)
const before = text.props.position.keys[0].v[0]
// Тот же кадр — ключ обновляется, а не добавляется
await ev((id) => window.__keys.writeProp(id, 'position', [700, 900, 0]), textId)
text = await clip(textId)
ok(text.props.position.keys.length === 2 && text.props.position.keys[1].v[0] === 700, 'правка в том же кадре обновляет ключ')
ok(text.props.position.keys[0].v[0] === before, 'первый ключ не тронут')

// Значение между ключами
await seekFrame(25)
const mid = await ev((id) => {
  const s = window.__editor.getState()
  const c = s.clips.find((x) => x.id === id)
  return window.__anim.valueAt(c, 'position', 25 / 30 + 1e-6, 30)
}, textId)
ok(near(mid[0], before + (700 - before) * (10 / 25), 0.01), `между ключами — линейно: ${mid[0].toFixed(1)}`)

// Выключение секундомера: ключи удаляются, остаётся текущее значение
await sw('position').click()
text = await clip(textId)
ok(text.props.position.keys.length === 0 && near(text.props.position.v[0], mid[0], 0.5), 'секундомер выключен: ключей нет, текущее значение осталось')
await press('KeyZ', [META])
await settle()
text = await clip(textId)
ok(text.props.position.keys.length === 2, '⌘Z вернул ключи')

// ---------------------------------------------------------------------------------------------
section('Панель слева: стрелка, строки свойств, значения, ◀ ◆ ▶')
const rowOf = (track, kind = 't') => `${kind}:${track}`
await page.locator(`[data-tl-row="t:${text.track}"] button[title="Показать свойства"]`).first().click()
await page.waitForTimeout(100)
let rows = await rowsDom()
ok(rows.some((r) => r.key === `p:${text.track}:position`), 'стрелка раскрыла строки свойств')
ok(rows.some((r) => r.key === `s:${text.track}:Трансформ`), 'есть раздел «Трансформ»')
ok(rows.filter((r) => r.key === `p:${text.track}:rotation`).length === 1, 'поворот — одна строка, как позиция и масштаб')
await shot('11-expanded', true)

// Значение: тянем число на строке, инспектор показывает то же
await ev((id) => window.__editor.getState().select(id), textId)
await seekFrame(20)
await page.waitForTimeout(100)
const tlProp = (path) => page.locator(`[data-tl-row="p:${text.track}:${path}"]`).first()
{
  const num = tlProp('opacity').locator('[data-numfield]').first()
  await num.scrollIntoViewIfNeeded()
  const b = await num.boundingBox()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width / 2 - 60, b.y + b.height / 2, { steps: 4 })
  await page.mouse.up()
  await settle()
}
text = await clip(textId)
ok(near(text.props.opacity.v, 0.7, 0.02), `перетаскивание числа меняет значение: ${text.props.opacity.v}`)
{
  const a = await tlProp('opacity').locator('[data-numfield]').first().innerText()
  const b = await page.locator('aside [data-prop="opacity"] [data-numfield]').first().innerText()
  ok(a === b && a.endsWith('%'), `таймлайн и инспектор показывают одно и то же: ${a} / ${b}`)
}
// Клик — ввод с клавиатуры, запятая
await page.locator('aside [data-prop="opacity"] [data-numfield]').first().click()
await page.keyboard.type('55,5')
await page.keyboard.press('Enter')
text = await clip(textId)
ok(near(text.props.opacity.v, 0.555, 1e-6), `ввод с клавиатуры: ${text.props.opacity.v}`)
await ev((id) => window.__keys.writeProp(id, 'opacity', 1), textId)

// Секундомер на таймлайне, ◆ и навигация
await seekFrame(15)
await page.waitForTimeout(80)
await tlProp('scale').locator('button[title*="анимацию"]').click()
await seekFrame(45)
await page.waitForTimeout(80)
await tlProp('scale').locator('button[title="Поставить ключ"]').click()
text = await clip(textId)
ok(text.props.scale.keys.map((k) => k.f).join() === '5,35', `◆ ставит ключ: ${text.props.scale.keys.map((k) => k.f)}`)
await seekFrame(30)
await page.waitForTimeout(80)
await tlProp('scale').locator('button[title="К следующему ключу"]').click()
ok(near((await state()).time, 45 / 30, 1e-3), '▶ — к следующему ключу')
await tlProp('scale').locator('button[title="К предыдущему ключу"]').click()
ok(near((await state()).time, 15 / 30, 1e-3), '◀ — к предыдущему ключу')
await tlProp('scale').locator('button[title="Убрать ключ"]').click()
text = await clip(textId)
ok(text.props.scale.keys.map((k) => k.f).join() === '35', '◆ убирает ключ')
await seekFrame(45)
await page.waitForTimeout(80)
await tlProp('scale').locator('button[title="Убрать ключ"]').click()
text = await clip(textId)
ok(text.props.scale.keys.length === 0, 'последний ключ убран — анимация выключена')

// Замок пропорций
await page.locator('aside [data-prop="scale"] [data-numfield]').first().click()
await page.keyboard.type('150')
await page.keyboard.press('Enter')
text = await clip(textId)
ok(near(text.props.scale.v[0], 1.5) && near(text.props.scale.v[1], 1.5), 'замок пропорций: обе оси')
await page.locator('aside [data-prop="scale"] button[title*="ропорции"]').click()
await page.locator('aside [data-prop="scale"] [data-numfield]').nth(1).click()
await page.keyboard.type('80')
await page.keyboard.press('Enter')
text = await clip(textId)
ok(near(text.props.scale.v[0], 1.5) && near(text.props.scale.v[1], 0.8), 'без замка: только своя ось')
await page.locator('aside [data-prop="scale"] button[title*="ропорции"]').click()
await ev((id) => window.__keys.writeProp(id, 'scale', [1, 1, 1]), textId)
await settle()

// ---------------------------------------------------------------------------------------------
section('Горячие клавиши свойств (по e.code)')
const viewOf = async (track) => (await state()).rowView[track]
await ev(() => document.activeElement?.blur())
await ev((id) => window.__editor.getState().select(id), textId)
await press('KeyP')
ok(JSON.stringify(await viewOf(text.track)) === '{"mode":"list","paths":["position"]}', 'P — только позиция')
await press('KeyS', ['Shift'])
ok((await viewOf(text.track)).paths.join() === 'position,scale', 'Shift+S — добавить масштаб')
await press('KeyS', ['Shift'])
ok((await viewOf(text.track)).paths.join() === 'position', 'Shift+S ещё раз — убрать')
await press('KeyA')
ok((await viewOf(text.track)).paths.join() === 'anchor', 'A — опорная точка')
await press('KeyR')
ok((await viewOf(text.track)).paths.join() === 'rotation', 'R — поворот')
await press('KeyT')
ok((await viewOf(text.track)).paths.join() === 'opacity', 'T — непрозрачность')
await press('KeyT')
ok((await viewOf(text.track)) === undefined, 'T ещё раз — свернуть')
ok((await state()).tool === 'select', 'A не меняет инструмент')
const snapBefore = (await state()).snapping
await press('KeyS')
ok((await state()).snapping === snapBefore, 'S больше не прилипание')
await press('KeyS')
await press('KeyN')
ok((await state()).snapping !== snapBefore, 'N — прилипание')
await press('KeyN')
await press('KeyU')
ok((await viewOf(text.track)).mode === 'anim', 'U — анимированные')
rows = await rowsDom()
ok(rows.filter((r) => r.key.startsWith(`p:${text.track}:`)).map((r) => r.key.split(':')[2]).join() === 'position', 'U: только свойства с ключами')
await shot('12-u-mode', true)
await press('KeyU')
ok((await viewOf(text.track)) === undefined, 'U ещё раз — свернуть')

// ---------------------------------------------------------------------------------------------
section('Переименование, замок, глаз')
const nameSpan = page.locator(`[data-tl-row="t:${text.track}"] span[title="Двойной клик — переименовать"]`)
await nameSpan.dblclick()
await page.keyboard.type('Заголовок')
await page.keyboard.press('Enter')
text = await clip(textId)
ok(text.name === 'Заголовок', `двойной клик — переименовать: ${text.name}`)
await page.locator('aside textarea').fill('Новый текст')
text = await clip(textId)
ok(text.name === 'Заголовок', 'правка текста не трогает название, данное вручную')
await page.locator('aside textarea').fill('ТЕКСТ')

const lockBtn = page.locator(`[data-tl-row="t:${text.track}"] button[title^="Замок"]`)
await page.locator(`[data-tl-row="t:${text.track}"]`).first().hover()
await lockBtn.click()
st = await state()
ok(st.clips.find((c) => c.id === textId).locked && st.selection !== textId, 'замок снимает выделение')
await ev((id) => window.__editor.getState().select(id), textId)
ok((await state()).selection !== textId, 'заблокированное нельзя выделить')
await ev((id) => window.__keys.writeProp(id, 'opacity', 0.2), textId)
ok((await clip(textId)).props.opacity.v === 1, 'заблокированное нельзя изменить')
// На холсте и таймлайне клик проходит мимо
{
  await seekFrame(30)
  await page.waitForTimeout(200)
  const g = await pt(0.8, 17)
  await page.mouse.click(g.x, g.y)
  await page.waitForTimeout(80)
  ok((await state()).selection !== textId, 'клик по заблокированному клипу не выделяет его')
}
await shot('13-locked', true)
await page.locator(`[data-tl-row="t:${text.track}"] button[title="Снять замок"]`).click()
ok(!(await clip(textId)).locked, 'замок снят')
await settle()

// ---------------------------------------------------------------------------------------------
section('Ключи на таймлайне: клик, Shift, рамка, перетаскивание, растягивание, удаление')
// Сцена: текст с ключами непрозрачности на кадрах шкалы 10, 20, 30, 40
await ev(({ id }) => {
  const k = window.__keys
  const e = window.__editor.getState()
  e.select(id)
  const c = e.clips.find((x) => x.id === id)
  for (const [f, v] of [[10, 0.2], [20, 0.8], [30, 0.4], [40, 1]]) {
    window.__playback.seek((f - c.animIn) / 30 + c.start + 1e-4)
    if (!window.__editor.getState().clips.find((x) => x.id === id).props.opacity.keys.length) k.toggleAnim(id, 'opacity')
    k.writeProp(id, 'opacity', v)
  }
}, { id: textId })
await settle()
text = await clip(textId)
ok(text.props.opacity.keys.map((x) => x.f).join() === '10,20,30,40', `ключи: ${text.props.opacity.keys.map((x) => x.f)}`)
await press('KeyT')
await press('KeyP', ['Shift'])
await page.waitForTimeout(100)
await ev(() => window.__view.zoomTo(180))
await page.waitForTimeout(150)
await ev(() => (document.querySelector('[data-timeline-scroll]').scrollLeft = 0))
await page.waitForTimeout(100)
await shot('14-zoomed-keys', true)

/** Экранная точка ключа: кадр шкалы f клипа c, строка свойства path. */
const keyPoint = async (c, path, f) => {
  const g = await geom()
  const row = await ev((k) => {
    const el = document.querySelector(`[data-tl-row="${k}"]`)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { y: r.top + r.height / 2 }
  }, `p:${c.track}:${path}`)
  const t = c.start + (f - c.animIn) / 30
  const scroll = await ev(() => document.querySelector('[data-timeline-scroll]').scrollLeft)
  return { x: g.left + t * g.pps, y: row.y, scroll }
}
const sel = async () => (await state()).keys
const idsAt = (c, path, frames) => c.props[path].keys.filter((k) => frames.includes(k.f)).map((k) => k.id).sort()
{
  await ev(() => window.__keys.clearKeySelection())
  let p = await keyPoint(text, 'opacity', 20)
  await page.mouse.click(p.x, p.y)
  let got = (await sel()).sort()
  ok(got.join() === idsAt(text, 'opacity', [20]).join(), 'клик выделяет ключ')
  ok((await state()).selection === textId, 'клик по ключу выделяет его объект')
  await shot('15-key-selected', true)
  p = await keyPoint(text, 'opacity', 30)
  await page.keyboard.down('Shift')
  await page.mouse.click(p.x, p.y)
  await page.keyboard.up('Shift')
  got = (await sel()).sort()
  ok(got.join() === idsAt(text, 'opacity', [20, 30]).join(), 'Shift + клик добавляет ключ')

  // Перетаскивание двух ключей с прилипанием к кадрам
  p = await keyPoint(text, 'opacity', 20)
  const g = await geom()
  const fw = g.pps / 30
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await page.mouse.move(p.x + fw * 3 + 1, p.y, { steps: 6 })
  await page.mouse.up()
  await settle()
  text = await clip(textId)
  ok(text.props.opacity.keys.map((x) => x.f).join() === '10,23,33,40', `перетаскивание группы на 3 кадра: ${text.props.opacity.keys.map((x) => x.f)}`)
  ok(text.props.opacity.keys.every((x) => Number.isInteger(x.f)), 'ключи стоят ровно на кадрах')

  // Наезд на чужой ключ при отпускании заменяет его, отмена возвращает
  p = await keyPoint(text, 'opacity', 33)
  await page.mouse.click(p.x, p.y)
  await page.mouse.move(p.x, p.y)
  await page.mouse.down()
  await page.mouse.move(p.x + fw * 7, p.y, { steps: 5 })
  await page.mouse.up()
  await settle()
  text = await clip(textId)
  ok(text.props.opacity.keys.map((x) => x.f).join() === '10,23,40', `наехавший ключ заменяет чужой: ${text.props.opacity.keys.map((x) => x.f)}`)
  await press('KeyZ', [META])
  await settle()
  text = await clip(textId)
  ok(text.props.opacity.keys.map((x) => x.f).join() === '10,23,33,40', 'отмена возвращает оба')

  // Рамка
  await ev(() => window.__keys.clearKeySelection())
  // Весь текст в окне: рамка начинается на дорожке, а не под колонкой названий
  await ev(() => (document.querySelector('[data-timeline-scroll]').scrollLeft = 0))
  await page.waitForTimeout(80)
  const a = await keyPoint(text, 'opacity', 10)
  const b = await keyPoint(text, 'opacity', 33)
  await page.mouse.move(a.x - 8, a.y - 10)
  await page.mouse.down()
  await page.mouse.move(b.x + 8, b.y + 10, { steps: 6 })
  await shot('16-band', true)
  await page.mouse.up()
  got = (await sel()).sort()
  ok(got.join() === idsAt(text, 'opacity', [10, 23, 33]).join(), `рамка выделяет ключи: ${got.length}`)
  {
    const selBefore = (await state()).selection
    await ev(() => window.__editor.getState().select(null))
    await page.mouse.move(a.x - 8, a.y - 10)
    await page.mouse.down()
    await page.mouse.move(b.x + 8, b.y + 10, { steps: 4 })
    await page.mouse.up()
    st = await state()
    ok(st.selection === null && st.keys.length === 3, 'рамка по ключам выделение объектов не меняет')
    await ev((id) => window.__editor.getState().select(id), selBefore)
    await ev((ids) => window.__editor.setState({ keySelection: new Set(ids) }), got)
  }

  // Прилипание к плейхеду: кадр плейхеда — 44 от начала ролика, кадр шкалы 34
  {
    await seekFrame(44)
    await page.waitForTimeout(80)
    const k = await keyPoint(text, 'opacity', 33)
    await page.mouse.click(k.x, k.y)
    await page.mouse.move(k.x, k.y)
    await page.mouse.down()
    await page.mouse.move(k.x + fw + 3, k.y, { steps: 3 })
    await page.mouse.up()
    await settle()
    const f2 = (await clip(textId)).props.opacity.keys.map((x) => x.f)
    ok(f2.includes(34), `прилипание к плейхеду: ${f2}`)
    await press('KeyZ', [META])
    await settle()
    text = await clip(textId)
    await ev((ids) => window.__editor.setState({ keySelection: new Set(ids) }), got)
  }

  // ⌥ за крайний ключ — растянуть группу
  const edge = await keyPoint(text, 'opacity', 33)
  await page.keyboard.down('Alt')
  await page.mouse.move(edge.x, edge.y)
  await page.mouse.down()
  await page.mouse.move(edge.x + fw * 23, edge.y, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.up('Alt')
  await settle()
  text = await clip(textId)
  const fs = text.props.opacity.keys.map((x) => x.f)
  ok(fs[0] === 10 && fs.at(-1) === 56 && fs.includes(10 + Math.round(13 * 2)), `⌥ — растягивание: ${fs}`)
  await press('KeyZ', [META])
  await settle()

  // ⌥→ сдвигает выделенные ключи; Del удаляет их, а не клип
  text = await clip(textId)
  await ev((ids) => window.__editor.setState({ keySelection: new Set(ids) }), idsAt(text, 'opacity', [23]))
  await press('ArrowRight', ['Alt'])
  text = await clip(textId)
  ok(text.props.opacity.keys.map((x) => x.f).includes(24), '⌥→ — ключ на кадр вперёд')
  await press('Delete')
  text = await clip(textId)
  ok(text.props.opacity.keys.map((x) => x.f).join() === '10,33,40' && !!text, 'Del удаляет ключ, а не клип')
  // Esc снимает выделение ключей, но не объекта
  await ev((ids) => window.__editor.setState({ keySelection: new Set(ids) }), idsAt(text, 'opacity', [33]))
  await press('Escape')
  st = await state()
  ok(st.keys.length === 0 && st.selection === textId, 'Esc: сначала ключи')
}

// Клик по телу клипа снимает выделение ключей: Del дальше — про клип
{
  const ids = text.props.opacity.keys.map((k) => k.id)
  await ev((ids) => window.__editor.setState({ keySelection: new Set(ids) }), ids)
  const box = await page.locator(`[data-timeline-scroll] .relative.touch-none.select-none [data-tl-row="t:${text.track}"]`).boundingBox()
  const g = await geom()
  await page.mouse.click(g.left + (text.start + 2.4) * g.pps, box.y + 10)
  await page.waitForTimeout(60)
  st = await state()
  ok(st.keys.length === 0 && st.selection === textId, 'клик по телу клипа снимает выделение ключей')
}

// Двойной клик — ввод точного значения
{
  const p = await keyPoint(text, 'opacity', 33)
  await page.mouse.dblclick(p.x, p.y)
  await page.waitForTimeout(80)
  ok((await page.locator('.fixed input').count()) === 1, 'двойной клик сразу открывает ввод значения')
  await shot('17-key-popover', true)
  await page.keyboard.type('33')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(80)
  text = await clip(textId)
  ok(near(text.props.opacity.keys.find((k) => k.f === 33).v, 0.33, 1e-6), 'ключ получил точное значение')
  ok((await page.locator('.fixed [data-numfield]').count()) === 0, 'Enter закрывает окно')
}

// Интерполяция: правый клик → Удержание, форма значка и значение
{
  const p = await keyPoint(text, 'opacity', 10)
  await page.mouse.click(p.x, p.y, { button: 'right' })
  await page.getByRole('button', { name: 'Удержание квадрат' }).click()
  text = await clip(textId)
  ok(text.props.opacity.keys.find((k) => k.f === 10).ease.kind === 'hold', 'меню: тип ключа — удержание')
  const v = await ev((id) => {
    const c = window.__editor.getState().clips.find((x) => x.id === id)
    return window.__anim.valueAt(c, 'opacity', c.start + 25 / 30 - c.animIn / 30, 30)
  }, textId)
  ok(near(v, 0.2, 1e-6), `Hold держит значение до следующего ключа: ${v}`)
}
await shot('18-shapes', true)
await shot('19-inspector')
await settle()

// Копирование ключей на другой слой
{
  const ids = text.props.opacity.keys.map((k) => k.id)
  await ev((ids) => window.__editor.setState({ keySelection: new Set(ids) }), ids)
  await press('KeyC', [META])
  await ev((id) => window.__editor.getState().select(id), imageId)
  await seekFrame(30)
  await page.waitForTimeout(80)
  await press('KeyV', [META])
  await settle()
  const im = await clip(imageId)
  const fr = im.props.opacity.keys.map((k) => k.f)
  // Картинка начинается с кадра 10: плейхед на кадре 30 — это кадр 20 её шкалы
  ok(fr.join() === [20, 43, 50].join(), `⌘V: ключи на другом слое, от плейхеда: ${fr}`)
  ok(im.props.opacity.keys[0].ease.kind === 'hold', 'вместе с типом ключа')
  await ev(() => window.__keys.clearKeyClipboard())
  await press('KeyZ', [META])
  await settle()
  ok((await clip(imageId)).props.opacity.keys.length === 0, 'вставка отменяется')
}

// Выключить показ свойств
await ev((tr) => window.__editor.setState({ rowView: {} }), null)
await ev(() => window.__view.zoomFit())

// ---------------------------------------------------------------------------------------------
section('Несколько объектов на одной строке: показ по выделению и цвета')
await ev(({ id }) => {
  // Части текста — один объект, один цвет; плюс второй объект на той же строке
  window.__cuts.splitClip(id, 2.0)
}, { id: textId })
st = await state()
const partB = st.clips.find((c) => c.track === text.track && c.id !== textId)
ok(partB && partB.color === text.color, 'части разреза сохраняют цвет')
ok(new Set(partB.props.opacity.keys.map((k) => k.id)).size === partB.props.opacity.keys.length && !partB.props.opacity.keys.some((k) => text.props.opacity.keys.some((q) => q.id === k.id)), 'у правой части свои id ключей')
await ev((id) => window.__cuts.copyClip(id), partB.id)
await seekFrame(5 * 30)
await ev((tr) => {
  window.__cuts.paste(false, { t: 2 + 3 - 10 / 30 + 0.5, track: tr })
}, text.track)
await settle()
st = await state()
const onRow = st.clips.filter((c) => c.track === text.track)
ok(onRow.length === 3, `на строке три объекта: ${onRow.length}`)
ok(onRow[2].color !== onRow[1].color, `копия получает новый цвет: ${onRow[2].color}`)
// Ключи в копии — свои: на третьем объекте
await ev((id) => {
  const s = window.__editor.getState()
  const c = s.clips.find((x) => x.id === id)
  window.__playback.seek(c.start + 0.3)
  window.__keys.toggleAnim(id, 'rotation')
  window.__playback.seek(c.start + 0.9)
  window.__keys.writeProp(id, 'rotation', [0, 0, 45])
}, onRow[2].id)
await ev((tr) => window.__editor.setState({ rowView: { [tr]: { mode: 'all' } } }), text.track)
await ev(() => window.__editor.getState().select(null))
await seekFrame(0)
await page.waitForTimeout(150)
await shot('20-row-all', true)
const marks = (track, sel) =>
  ev(({ track, sel }) => {
    const s = window.__editor.getState()
    const list = s.clips.filter((c) => c.track === track && (!sel || c.id === sel))
    return list.flatMap((c) => Object.values(c.props).flatMap((p) => window.__anim.visibleKeys(p, c, 30).map((k) => [c.id, k.f])))
  }, { track, sel })
ok((await marks(text.track, null)).length > 0, 'ничего не выделено — ключи всех объектов строки')
await ev((id) => window.__editor.getState().select(id), onRow[2].id)
await page.waitForTimeout(120)
await shot('21-row-selected', true)
// Активный объект: название строки и свойства — выделенного
{
  const label = await page.locator(`[data-tl-row="t:${text.track}"] span[title="Двойной клик — переименовать"]`).innerText()
  const active = (await clip(onRow[2].id)).name
  ok(label === active, `название строки — активного объекта: ${label}`)
}
// Под плейхедом, если не выделен
await ev(() => window.__editor.getState().select(null))
await ev((t) => window.__playback.seek(t), onRow[1].start + 0.2)
await page.waitForTimeout(100)
{
  const rowLabel = await page.locator(`[data-tl-row="t:${text.track}"] span[title="Двойной клик — переименовать"]`).innerText()
  ok(rowLabel === (await clip(onRow[1].id)).name, 'без выделения — объект под плейхедом')
}
await ev(() => window.__editor.setState({ rowView: {} }))
// Склеить обратно и убрать копию
await ev((id) => window.__cuts.deleteClip(id, false), onRow[2].id)
await ev(({ a, b }) => window.__cuts.joinPair(a, b), { a: onRow[0].id, b: onRow[1].id })
await settle()
text = await clip(textId)
ok(text.props.opacity.keys.map((k) => k.f).join() === '10,33,40', 'склейка вернула ключи')


// ---------------------------------------------------------------------------------------------
section('Монтаж не ломает анимацию: кадры совпадают попиксельно')
await ev(({ textId, imageId, videoId }) => {
  const s = window.__editor.getState()
  // Полный набор: пресеты на тексте и картинке, ключи на видео
  window.__editor.setState({ clips: s.clips.map((c) => (c.id === textId ? { ...c, duration: 4, props: { ...c.props, opacity: { v: 1, keys: [] } } } : c)) })
  // Эта проверка проверяет сохранение ключей при монтаже; появления от краёв проверяются в v2-09.
  const keys = (pairs, ease = { kind: 'linear' }) => pairs.map(([f,v], i) => ({ id: window.__project.newId(`montage-${i}`), f, v, ease }))
  const tc = window.__editor.getState().clips.find(c => c.id === textId)
  const ic = window.__editor.getState().clips.find(c => c.id === imageId)
  s.updateClip(textId, { props: { ...tc.props, opacity: { v: 1, keys: keys([[tc.animIn,0],[tc.animIn+12,1],[tc.animIn+107,1],[tc.animIn+119,0]]) } } })
  const n = window.__anim.clipFrames(ic,30), a = ic.animIn, pos = ic.props.position.v, sc = ic.props.scale.v
  s.updateClip(imageId, { props: { ...ic.props, scale: { v:sc, keys:keys([[a,[sc[0]*0.55,sc[1]*0.55,sc[2]]],[a+18,sc]],{kind:'fn',fn:'outBack'}) }, position: { v:pos, keys:keys([[a,[pos[0]+270,pos[1],pos[2]]],[a+n-1,[pos[0]-270,pos[1],pos[2]]]]) } } })
  const k = window.__keys
  window.__playback.seek(1 / 30)
  k.toggleAnim(videoId, 'rotation')
  k.toggleAnim(videoId, 'scale')
  window.__playback.seek(3 + 1e-4)
  k.writeProp(videoId, 'rotation', [0, 0, 12])
  k.writeProp(videoId, 'scale', [0.7, 0.7, 1])
}, { textId, imageId, videoId })
await settle()
await page.waitForTimeout(800)
const FRAMES = [0, 8, 14, 15, 16, 30, 44, 45, 46, 59, 60, 61, 74, 90, 104, 120, 135, 150, 179]
/** Запомнить кадры как эталон. */
const remember = () =>
  ev(async (FR) => {
    window.__base = {}
    for (const n of FR) window.__base[n] = (await window.__frame.framePixels(n)).data.slice()
    return new Set(Object.values(window.__base).map((d) => { let h = 0; for (let i = 0; i < d.length; i += 97) h = (h * 31 + d[i]) | 0; return h })).size
  }, FRAMES)
/** Сверить кадры с эталоном: номера кадров с отличиями, сколько байт и максимум. only — только эти кадры. */
const compare = (only) =>
  ev(async ({ FR }) => {
    const out = []
    for (const n of FR) {
      const { data } = await window.__frame.framePixels(n)
      const base = window.__base[n]
      let cnt = 0
      let max = 0
      let at = ''
      for (let i = 0; i < data.length; i++) {
        const d = Math.abs(data[i] - base[i])
        if (d) {
          cnt++
          if (d > max) max = d
          if (!at) at = ` @${(i >> 2) % 1080},${1919 - Math.floor((i >> 2) / 1080)}`
        }
      }
      if (cnt) out.push(`${n}: ${cnt} байт, до ${max}${at}`)
    }
    return out
  }, { FR: only ?? FRAMES })
const distinct = await remember()
ok(distinct > FRAMES.length / 2, `кадры разные (анимация есть): ${distinct} из ${FRAMES.length}`)
const keysSnapshot = async () =>
  ev(() =>
    window.__editor.getState().clips.map((c) => ({
      kind: c.kind,
      keys: Object.fromEntries(Object.entries(c.props).filter(([, p]) => p.keys.length).map(([path, p]) => [path, p.keys.map((k) => [k.f, k.v, k.ease.kind])])),
    })),
  )
const keysBefore = await keysSnapshot()

// Разрез всех слоёв
await ev(() => window.__cuts.splitAt(1.5, null, true))
await settle()
await page.waitForTimeout(600)
let diff = await compare()
ok(!diff.length, `разрез всех слоёв: кадры те же${diff.length ? ` (${diff.join('; ')})` : ''}`)
st = await state()
ok(st.clips.length === 6, `частей: ${st.clips.length}`)
// Части с разными animIn
{
  const parts = st.clips.filter((c) => c.kind === 'text')
  ok(parts.length === 2 && parts[1].animIn - parts[0].animIn === Math.round((parts[1].start - parts[0].start) * 30), `шкала правой части сдвинута: animIn ${parts[1].animIn}`)
}
// Склейка
await ev(() => {
  const s = window.__editor.getState()
  const byTrack = new Map()
  for (const c of s.clips) byTrack.set(c.track, [...(byTrack.get(c.track) ?? []), c])
  for (const [, list] of byTrack) if (list.length === 2) window.__cuts.joinPair(list[0].id, list[1].id)
})
await settle()
await page.waitForTimeout(600)
diff = await compare()
ok(!diff.length, `склейка: кадры те же${diff.length ? ` (${diff.join('; ')})` : ''}`)
ok(JSON.stringify(await keysSnapshot()) === JSON.stringify(keysBefore), 'склейка восстановила все ключи')

// Обрезка мышью и возврат края: ключи уходят в запас и возвращаются
{
  await ev(() => window.__editor.getState().select(null))
  st = await state()
  const tc = st.clips.find((c) => c.kind === 'text')
  // Края текста — строка сверху
  const rowEl = await page.locator(`[data-tl-row="t:${tc.track}"]`).nth(1).boundingBox()
  const g = await geom()
  const yy = rowEl.y + rowEl.height / 2
  const xs = g.left + tc.start * g.pps
  const dx = 1.0 * g.pps
  await page.mouse.move(xs + 2, yy)
  await page.mouse.down()
  await page.mouse.move(xs + 2 + dx, yy, { steps: 8 })
  await page.mouse.up()
  await settle()
  const t2 = await clip(tc.id)
  const d = t2.start - tc.start
  ok(d > 0.8 && t2.animIn === tc.animIn + Math.round(d * 30), `обрезка начала: animIn ${t2.animIn}, сдвиг ${d.toFixed(3)} с`)
  ok(Object.values(t2.props).reduce((n, p) => n + p.keys.length, 0) === Object.values(tc.props).reduce((n, p) => n + p.keys.length, 0), 'ключи ушли в запас, а не пропали')
  const anim = (await ev((id) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === id)
    return window.__anim.visibleKeys(c.props.opacity, c, 30).length
  }, tc.id))
  ok(anim < tc.props.opacity.keys.length, 'обрезанные ключи не видны')
  // Кадры в оставшейся части не изменились
  const firstLeft = Math.ceil(t2.start * 30)
  diff = await compare(FRAMES.filter((n) => n >= firstLeft))
  ok(!diff.length, `кадры оставшейся части не изменились${diff.length ? ` (${diff.join('; ')})` : ''}`)
  // Вернуть край
  const xs2 = g.left + t2.start * g.pps
  await page.mouse.move(xs2 + 2, yy)
  await page.mouse.down()
  await page.mouse.move(xs2 + 2 - dx - 6, yy, { steps: 8 })
  await page.mouse.up()
  await settle()
  const t3 = await clip(tc.id)
  ok(near(t3.start, tc.start, 1e-6) && t3.animIn === tc.animIn, 'край вернулся')
  await page.waitForTimeout(300)
  diff = await compare()
  ok(!diff.length, `обрезка и возврат края: кадры те же${diff.length ? ` (${diff.join('; ')})` : ''}`)
}
// Двигаешь клип — ключи едут с ним
{
  st = await state()
  const tc = st.clips.find((c) => c.kind === 'text')
  const v0 = await ev((id) => {
    const c = window.__editor.getState().clips.find((x) => x.id === id)
    return window.__anim.valueAt(c, 'opacity', c.start + 0.2, 30)
  }, tc.id)
  await ev(({ id, start }) => window.__editor.getState().updateClip(id, { start }), { id: tc.id, start: tc.start + 1 })
  const v1 = await ev((id) => {
    const c = window.__editor.getState().clips.find((x) => x.id === id)
    return window.__anim.valueAt(c, 'opacity', c.start + 0.2, 30)
  }, tc.id)
  ok(near(v0, v1, 1e-9), 'двигаешь клип — ключи едут вместе с ним')
  await ev(({ id, start }) => window.__editor.getState().updateClip(id, { start }), { id: tc.id, start: tc.start })
}
// Удаление отрезка со сдвигом и отмена
{
  await ev(() => {
    window.__editor.getState().select(null)
    window.__cuts.setRange(1, 2)
    window.__cuts.removeRange(true)
  })
  await settle()
  await page.waitForTimeout(500)
  st = await state()
  const textPart = st.clips.filter((c) => c.kind === 'text')
  ok(textPart.length === 2, 'отрезок разрезал текст на две части')
  // Кадр 1:00 после сдвига = кадр 2:00 до него
  const shifted = await ev(async () => {
    const { data } = await window.__frame.framePixels(30)
    const base = window.__base[60]
    let cnt = 0
    for (let i = 0; i < data.length; i++) if (data[i] !== base[i]) cnt++
    return cnt
  })
  ok(shifted === 0, `после вырезания со сдвигом кадр — тот, что был за вырезанным куском (отличий ${shifted})`)
  await press('KeyZ', [META])
  await settle()
  await page.waitForTimeout(600)
  diff = await compare()
  ok(!diff.length, `⌘Z: кадры те же${diff.length ? ` (${diff.join('; ')})` : ''}`)
}
// Копия целиком: новые id ключей и новый цвет
{
  const id = await ev(() => {
    const c = window.__editor.getState().clips.find((x) => x.kind === 'image')
    return window.__edit.duplicateClip(c.id, false)
  })
  st = await state()
  const src = st.clips.find((c) => c.kind === 'image' && c.id !== id)
  const cp = st.clips.find((c) => c.id === id)
  ok(cp.color !== src.color, 'копия: новый цвет')
  const srcIds = new Set(Object.values(src.props).flatMap((p) => p.keys.map((k) => k.id)))
  ok(Object.values(cp.props).flatMap((p) => p.keys).every((k) => !srcIds.has(k.id)), 'копия: новые id ключей')
  await ev((id) => window.__edit.removeClip(id), id)
  await settle()
}

// ---------------------------------------------------------------------------------------------
section('Смена формата: позиции пропорционально, отмена ⌘Z')
{
  st = await state()
  const tc = st.clips.find((c) => c.kind === 'text')
  const p0 = tc.props.position.keys[0].v
  await ev(() => window.__editor.getState().setProject({ width: 1920, height: 1080 }))
  await settle()
  const t2 = await clip(tc.id)
  ok(near(t2.props.position.keys[0].v[0], (p0[0] * 1920) / 1080, 1e-6), 'ключи позиции пересчитаны по ширине')
  ok(near(t2.props.position.keys[0].v[1], (p0[1] * 1080) / 1920, 1e-6), 'и по высоте')
  await shot('30-format-16x9')
  await press('KeyZ', [META])
  await settle()
  const back = await ev(() => window.__editor.getState().project)
  ok(back.width === 1080 && back.height === 1920, '⌘Z вернул формат')
  ok(near((await clip(tc.id)).props.position.keys[0].v[0], p0[0], 1e-6), '⌘Z вернул позиции')
}

// ---------------------------------------------------------------------------------------------
section('Появление и исчезновение: значения поверх ключей')
{
  await ev(() => window.__editor.getState().addText())
  const id = (await state()).selection
  const check = await ev((id) => {
    const P = window.__animations, S = window.__editor
    const get = () => S.getState().clips.find(c => c.id === id)
    const out = {}, fps = 30, project = S.getState().project
    const at = (c,f) => window.__transform.evalTransform(c,c.start+f/fps,fps,project)
    P.applyAnimation(id,'enter','rise',15)
    let c=get(), bad=0, y=c.props.position.v[1]
    for(let f=0;f<=16;f++){const p=Math.min(1,f/15), q=(1-p)**3,v=at(c,f);if(Math.abs(v.opacity-(1-q))>1e-9||Math.abs(v.position[1]-(y+project.height*0.06*q))>1e-6)bad++}
    out.rise=bad
    P.applyAnimation(id,'exit','fade',15)
    c=get();bad=0
    const n=window.__anim.clipFrames(c,fps)
    for(let f=0;f<=15;f++){const q=(1-f/15)**3;if(Math.abs(at(c,n-1-f).opacity-(1-q))>1e-9)bad++}
    out.fade=bad
    out.keys=Object.values(c.props).every(p=>p.keys.length===0)
    P.applyAnimation(id,'enter','spring',18)
    c=get();bad=0
    const back=x=>1+2.70158*(x-1)**3+1.70158*(x-1)**2
    for(let f=0;f<=18;f++)if(Math.abs(at(c,f).scale[0]-(0.55+0.45*back(f/18)))>1e-9)bad++
    out.pop=bad;out.overshoot=Array.from({length:19},(_,f)=>at(c,f).scale[0]).some(v=>v>1.001)
    return out
  },id)
  ok(check.rise===0,'Всплытие: Ease Out Cubic, +6% высоты, после окна нейтрально')
  ok(check.fade===0,'Исчезновение: обратное появление от последнего видимого кадра')
  ok(check.keys,'появление и исчезновение не создают ключей')
  ok(check.pop===0&&check.overshoot,'Пружина: Back Out с перелётом')
  await ev(id=>window.__edit.removeClip(id),id)
  await settle()
}

// ---------------------------------------------------------------------------------------------
section('Громкость с ключами: кривая на волне, расписание звука')
{
  await ev(({ id }) => {
    const k = window.__keys
    window.__editor.getState().select(id)
    window.__playback.seek(1e-4)
    k.toggleAnim(id, 'volume')
    k.writeProp(id, 'volume', 0)
    window.__playback.seek(2 + 1e-4)
    k.writeProp(id, 'volume', 1)
    window.__playback.seek(3 + 1e-4)
    k.writeProp(id, 'volume', 1)
    window.__playback.seek(5 + 1e-4)
    k.writeProp(id, 'volume', 0.25)
  }, { id: videoId })
  await settle()
  await page.waitForTimeout(200)
  await shot('40-volume-curve', true)
  const v = await clip(videoId)
  ok(v.props.volume.keys.length === 4, `ключи громкости: ${v.props.volume.keys.map((k) => k.f)}`)
  // Тянем кривую: ключ на этом кадре
  const rowBox = await page.locator(`[data-tl-row="t:${v.track}"]`).nth(1).boundingBox()
  const g = await geom()
  const x = g.left + 4 * g.pps
  const y = await ev(({ id }) => {
    const c = window.__editor.getState().clips.find((q) => q.id === id)
    const vol = window.__anim.valueAt(c, 'volume', 4, 30)
    return vol
  }, { id: videoId })
  const H = 20
  const top = rowBox.y + 5 + 38
  const level = (vv) => (vv <= 1 ? vv * 0.7 : 0.7 + (vv - 1) * 0.3)
  const py = top + (1 - level(y)) * H
  await page.mouse.move(x, py)
  await page.mouse.down()
  await page.mouse.move(x, py - 8, { steps: 4 })
  await page.mouse.up()
  await settle()
  const v2 = await clip(videoId)
  ok(v2.props.volume.keys.length === 5 && v2.props.volume.keys.some((k) => k.f === 120), `кривую тянули — ключ на этом кадре: ${v2.props.volume.keys.map((k) => k.f)}`)
  // Воспроизведение: значение усиления совпадает с ключами
  const samples = await ev(async (id) => {
    const pb = window.__playback
    pb.seek(0.4)
    pb.play()
    const out = []
    // С этапа13 первый Play готовит AudioWorklet/потоки (START_WAIT=700мс).
    // Усиление меряем после настоящего старта; отсутствие старта — явный провал.
    const deadline = performance.now() + 1500
    while (!pb.engine?.started || !pb.engine.audio.has(id) || pb.engine.base === null || pb.audio.currentTime < pb.engine.base) {
      if (performance.now() >= deadline) throw new Error(`Не начался звук: context=${pb.audio?.state}, started=${pb.engine?.started}, base=${pb.engine?.base}`)
      await new Promise(requestAnimationFrame)
    }
    for (let i = 0; i < 16; i++) {
      await new Promise((r) => setTimeout(r, 90))
      const eng = pb.engine
      const a = eng?.audio.get(id)
      if (!a || eng.base === null) continue
      const ctxT = pb.audio.currentTime
      const T = eng.t0 + (ctxT - eng.base)
      const c = window.__editor.getState().clips.find((x) => x.id === id)
      // С этапа 13 громкость — выход звуковой цепочки слоя
      out.push({ T, gain: a.chain.output.gain.value, want: window.__anim.valueAt(c, 'volume', T, 30) })
    }
    pb.pause()
    return out
  }, videoId)
  const worst = Math.max(0, ...samples.map((s) => Math.abs(s.gain - s.want)))
  ok(samples.length > 8 && worst < 0.08, `при воспроизведении усиление идёт по ключам: отклонение ${worst.toFixed(3)} на ${samples.length} замерах`)
  await settle()

  // Разрез: части сохраняют кривую; отделить и соединить звук: те же значения
  const volAt = (id, t) => ev(({ id, t }) => {
    const c = window.__editor.getState().clips.find((x) => x.id === id)
    return window.__anim.valueAt(c, 'volume', t, 30)
  }, { id, t })
  const refV = [await volAt(videoId, 1), await volAt(videoId, 2.5), await volAt(videoId, 4.5)]
  const audioId = await ev((id) => window.__audio.detachAudio(id), videoId)
  ok(!!audioId, 'звук отделён')
  const a = await clip(audioId)
  const keysV = (await clip(videoId)).props.volume.keys.map((k) => k.id)
  ok(a.props.volume.keys.length === 5 && a.props.volume.keys.every((k) => !keysV.includes(k.id)), 'звуковой слой получил ключи громкости со своими id')
  ok(near(await volAt(audioId, 2.5), refV[1]), 'значения громкости те же')
  ok(a.color && a.color !== (await clip(videoId)).color, 'у звукового слоя свой цвет')
  await settle()
  await page.waitForTimeout(100)
  await shot('44-audio-clip', true)
  await ev((id) => window.__audio.joinAudio(id), audioId)
  await settle()
  ok(near(await volAt(videoId, 1), refV[0]) && near(await volAt(videoId, 2.5), refV[1]) && near(await volAt(videoId, 4.5), refV[2]), 'соединили со звуком: кривая на месте')
}

// ---------------------------------------------------------------------------------------------
section('Много ключей и строк: снимки для осмотра')
{
  await ev(({ videoId, textId, imageId }) => {
    const s = window.__editor.getState()
    window.__editor.setState({
      rowView: Object.fromEntries(s.clips.map((c) => [c.track, { mode: 'all' }])),
      sectionOpen: Object.fromEntries(s.clips.flatMap((c) => ['Текст', 'Эффекты'].map((sec) => [`${c.track}:${sec}`, true]))),
    })
    // Много ключей на разных свойствах
    const k = window.__keys
    for (const id of [videoId, textId, imageId]) {
      const c = window.__editor.getState().clips.find((x) => x.id === id)
      for (const path of ['anchor', 'position', 'rotation']) {
        if (!c.props[path].keys.length) {
          window.__playback.seek(c.start + 0.01)
          k.toggleAnim(id, path)
        }
        for (let i = 1; i < 14; i++) {
          window.__playback.seek(c.start + (i * c.duration) / 14)
          const v = c.props[path].v
          k.writeProp(id, path, typeof v === 'number' ? i * 3 : [v[0] + i * 4, v[1], v[2]])
        }
      }
    }
    window.__playback.seek(1.2)
    window.__editor.getState().select(null)
  }, { videoId, textId, imageId })
  await page.waitForTimeout(250)
  await ev(() => (document.querySelector('[data-timeline-panel]').style.height = '640px'))
  await page.waitForTimeout(300)
  await shot('41-many-keys', true)
  await ev(() => {
    window.__view.zoomTo(900, { t: 1.2, x: 300 })
  })
  await page.waitForTimeout(300)
  await shot('42-zoomed', true)
  await ev(() => {
    document.querySelector('[data-timeline-scroll]').scrollTop = 200
    document.querySelector('[data-timeline-scroll]').scrollLeft = 2400
  })
  await page.waitForTimeout(300)
  await shot('43-zoomed-scrolled', true)
  await ev(() => {
    window.__view.zoomFit()
    document.querySelector('[data-timeline-scroll]').scrollTop = 0
  })
  await page.waitForTimeout(200)
}

// Ширина колонки: тянется, запоминается
{
  await ev(() => window.__editor.setState({ rowView: {} }))
  const handle = page.locator('[title="Потяни — изменить ширину колонки"]')
  const b = await handle.boundingBox()
  await page.mouse.move(b.x + 3, b.y + 40)
  await page.mouse.down()
  await page.mouse.move(b.x + 83, b.y + 40, { steps: 4 })
  await page.mouse.up()
  const w = (await state()).labelWidth
  ok(w === 400, `ширина колонки тянется: ${w}`)
  const stored = await ev(() => JSON.parse(localStorage.getItem('studiox-settings')).state.labelWidth)
  ok(stored === 400, 'и запоминается')
  await ev(() => window.__editor.setState({ labelWidth: 320 }))
}

ok(app.errors.length === 0, `нет ошибок в консоли: ${app.errors.length}`)
if (failures()) log('Снимки — в e2e/out')
await app.close()
finish()
