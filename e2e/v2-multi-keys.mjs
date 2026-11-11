// Соответствующие ключи выделенных слоёв: таймлайн, график и траектория настоящей мышью.
import { finish, ok, open, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const state = () => ev(() => window.__editor.getState().clips)
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const key = (clips, id, path, i = 0) => clips.find(c => c.id === id).props[path].keys[i]
const seed = async () => {
  await ev(() => {
    const S = window.__editor
    window.__playback.pause()
    S.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, graphOpen: false, graphFocus: null, range: null, zoom: 180, snapping: false, animPreview: null, fxEdit: null, maskSel: null, stageView: { scale: null, ox: 0, oy: 0 } })
    S.getState().setProject({ width: 640, height: 360, fps: 30, quality: 1, background: '#000000', motionBlur: false, trailFrames: 0 })
    const p = S.getState().project
    const all = ['a', 'b', 'c', 'd'].map((id, i) => {
      const c = window.__project.newShapeClip(p, id === 'b' ? 0.4 : 0,
        { id, track: `track-${id}`, name: ['Первый', 'Второй', 'Заблокирован', 'Вне выделения'][i], duration: 3, animIn: id === 'b' ? 3 : 0, locked: id === 'c', scaleLock: false, color: ['#ff4d6d', '#4c8dff', '#3ddc97', '#ffd60a'][i] },
        { size: [55, 40, 0], fill: [[1, 0.2, 0.3, 1], [0.2, 0.6, 1, 1], [0.2, 1, 0.5, 1], [1, 0.8, 0.2, 1]][i] })
      const times = id === 'b' ? [9, 51] : [15, 45]
      const values = {
        opacity: id === 'b' ? [0.2, 0.7] : [0.3, 0.8],
        position: id === 'b' ? [[350, 220, 0], [450, 260, 0]] : [[100 + i * 30, 100 + i * 20, 0], [300 + i * 30, 180 + i * 20, 0]],
        scale: id === 'b' ? [[2, 4, 1], [3, 6, 1]] : [[1, 2, 1], [2, 3, 1]],
      }
      for (const [path, v] of Object.entries(values)) c.props[path] = { v: v[0], keys: times.map((f, j) => ({ id: `${id}:${path}:${j}`, f, v: v[j], ease: { kind: 'linear' } })) }
      return c
    })
    S.setState({ clips: all, selection: ['a', 'c', 'b'], rowView: { 'track-a': { mode: 'list', paths: ['opacity'] }, 'track-b': { mode: 'list', paths: ['opacity'] } } })
    window.__playback.seek(0.5)
    window.__history.resetHistory()
  })
  await page.locator('[data-clip=a]').waitFor()
}
const drag = async (x, y, dx, dy, during) => {
  x = Math.round(x); y = Math.round(y)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 3 })
  if (during) await during()
  await page.mouse.move(x + dx, y + dy, { steps: 3 })
  await page.mouse.up()
}
const timelineKey = async (id, path, i = 0) => {
  const row = page.locator(`[data-tl-row="p:track-${id}:${path}"]`).last()
  await row.scrollIntoViewIfNeeded()
  return ev(({ id, path, i }) => {
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), k = c.props[path].keys[i]
    const area = document.querySelector('[data-timeline-scroll] .relative.touch-none.select-none').getBoundingClientRect()
    const rows = document.querySelectorAll(`[data-tl-row="p:track-${id}:${path}"]`), r = rows[rows.length - 1].getBoundingClientRect()
    const pps = window.__view.view.pps
    return { x: area.left + 10 + (c.start + (k.f - c.animIn) / 30) * pps, y: r.top + r.height / 2, pps }
  }, { id, path, i })
}
const graphKey = async (id, path, i = 0, axis = '') => {
  await ev(({ id, path }) => {
    const S = window.__editor, s = S.getState()
    S.setState({ graphOpen: true, graphMode: 'value', graphFocus: { selection: s.selection, items: [`${id}:${path}`] } })
  }, { id, path })
  await page.waitForFunction(({ id, path, i, axis }) => window.__graphView?.scene.keys.some(k => k.key.id === `${id}:${path}:${i}` && k.curve.axis === axis), { id, path, i, axis })
  return ev(({ id, path, i, axis }) => {
    const g = window.__graphView, r = document.querySelector('[data-graph]').getBoundingClientRect()
    const k = g.scene.keys.find(k => k.key.id === `${id}:${path}:${i}` && k.curve.axis === axis)
    const sc = g.scales.byProp.get(`${id}:${path}`)
    return { x: k.x + r.left, y: k.y + r.top, pps: g.view.pps, dv: 20 * (sc.hi - sc.lo) / ((g.view.H - g.view.top - g.view.bottom) * g.view.zoom) }
  }, { id, path, i, axis })
}

try {
  section('Таймлайн: ключи с разным временем и одно действие в истории')
  await seed()
  const before = await state()
  let p = await timelineKey('a', 'opacity')
  await drag(p.x, p.y, p.pps * 6 / 30, 0, async () => {
    const c = await state()
    ok(key(c, 'a', 'opacity').f === 18 && key(c, 'b', 'opacity').f === 12, 'соответствующие первые ключи едут вместе уже во время жеста')
    await page.waitForTimeout(350)
  })
  let c = await state()
  ok(key(c, 'a', 'opacity').f === 21 && key(c, 'b', 'opacity').f === 15, 'первые ключи получают одинаковые +6 кадров, сохраняя исходную разницу')
  ok(key(c, 'a', 'opacity', 1).f === 45 && key(c, 'b', 'opacity', 1).f === 51 && same(c[0].props.position, before[0].props.position), 'вторые ключи и другие свойства остаются на месте')
  ok(same(c[2], before[2]) && same(c[3], before[3]), 'заблокированный и невыделенный слои не изменены')
  ok(same(await ev(() => window.__editor.getState().selection), ['a', 'c', 'b']), 'схваченный не главный слой сохраняет всё выделение')
  ok(same((await ev(() => [...window.__editor.getState().keySelection])).sort(), ['a:opacity:0', 'b:opacity:0']), 'сдвигаемые ключи обоих слоёв подсвечены')
  await shot('v2-multi-keys-timeline')
  await ev(() => window.__history.undo())
  ok(same(await state(), before), 'одна отмена возвращает весь жест с паузой')
  await ev(() => window.__history.redo())
  ok(key(await state(), 'b', 'opacity').f === 15, 'один повтор возвращает общую правку')
  p = await timelineKey('a', 'opacity')
  await page.mouse.click(Math.round(p.x), Math.round(p.y))
  ok(same(await ev(() => window.__editor.getState().selection), ['a', 'c', 'b']), 'клик по уже выбранному ключу не сбрасывает выделенные объекты')

  await seed()
  await ev(() => window.__editor.setState({ keySelection: new Set(['a:opacity:0']) }))
  await page.keyboard.press('Alt+ArrowRight')
  c = await state()
  ok(key(c, 'a', 'opacity').f === 16 && key(c, 'b', 'opacity').f === 10, 'сдвиг клавиатурой тоже двигает соответствующие ключи')
  await seed()
  p = await timelineKey('a', 'opacity')
  await drag(p.x, p.y, -p.pps, 0)
  c = await state()
  ok(key(c, 'a', 'opacity').f === 9 && key(c, 'b', 'opacity').f === 3, 'у края клипа вся связка ограничена общими −6 кадрами')

  section('График: свои значения, оси и скрытая кривая другого слоя')
  await seed()
  p = await graphKey('a', 'opacity')
  await drag(p.x, p.y, 0, -20)
  c = await state()
  // 1e-10 — только округление арифметики двойной точности; мышь проходит ровно 20 CSS-пикселей.
  ok(Math.abs(key(c, 'a', 'opacity').v - (0.3 + p.dv)) < 1e-10 && Math.abs(key(c, 'b', 'opacity').v - (0.2 + p.dv)) < 1e-10, 'график добавляет обоим одинаковую величину, сохраняя разницу значений')
  ok(key(c, 'a', 'opacity').f === 15 && key(c, 'b', 'opacity').f === 9 && key(c, 'b', 'opacity', 1).v === 0.7, 'вертикальный жест не двигает время и остальные ключи')
  ok((await page.locator('aside [data-prop=opacity] [data-numfield]').innerText()).includes(`${Math.round((0.2 + p.dv) * 100)}%`), 'инспектор другого выделенного слоя сразу показывает новое значение ключа')
  await shot('v2-multi-keys-graph')
  await seed()
  p = await graphKey('a', 'opacity', 1)
  await drag(p.x, p.y, p.pps * 6 / 30, 0)
  c = await state()
  ok(key(c, 'a', 'opacity', 1).f === 51 && key(c, 'b', 'opacity', 1).f === 57 && key(c, 'b', 'opacity').f === 9, 'график связывает вторые ключи со вторыми, хотя их время разное')
  await seed()
  p = await graphKey('a', 'position', 1, 'X')
  await drag(p.x, p.y, 0, -20)
  c = await state()
  ok(Math.abs(key(c, 'a', 'position', 1).v[0] - (300 + p.dv)) < 1e-10 && Math.abs(key(c, 'b', 'position', 1).v[0] - (450 + p.dv)) < 1e-10 && key(c, 'a', 'position', 1).v[1] === 180 && key(c, 'b', 'position', 1).v[1] === 260, 'координата X двигается у обоих, собственные Y/Z сохраняются')
  await seed()
  await ev(() => window.__editor.getState().updateClip('b', { scaleLock: true }))
  p = await graphKey('a', 'scale', 0, 'X')
  await drag(p.x, p.y, 0, -20)
  c = await state()
  ok(Math.abs(key(c, 'b', 'scale').v[0] - (2 + p.dv)) < 1e-10 && Math.abs(key(c, 'b', 'scale').v[1] - (4 + 2 * p.dv)) < 1e-10 && key(c, 'a', 'scale').v[1] === 2, 'сдвиг ключа масштаба учитывает свой замок пропорций каждого слоя')

  section('Траектория на холсте и соответствие видимых ключей')
  await seed()
  const pathPoint = page.locator('[data-path-key="a:position:0"]')
  await pathPoint.waitFor()
  const box = await pathPoint.boundingBox()
  const units = await ev(() => {
    const p = window.__editor.getState().project, r = document.querySelector('[data-stage-input]').getBoundingClientRect()
    return { x: p.width / r.width, y: p.height / r.height }
  })
  await drag(box.x + box.width / 2, box.y + box.height / 2, 40, 20)
  c = await state()
  // 1e-7 пикселя проекта покрывает обратные матрицы и пересечение луча с плоскостью.
  // Размеры вписанного DOM-кадра округлены по отдельности: коэффициент Y берётся из его высоты.
  ok(Math.abs(key(c, 'a', 'position').v[0] - (100 + 40 * units.x)) < 1e-7 && Math.abs(key(c, 'b', 'position').v[0] - (350 + 40 * units.x)) < 1e-7 && Math.abs(key(c, 'b', 'position').v[1] - (220 + 20 * units.y)) < 1e-7, 'перетаскивание точки пути двигает оба соответствующих ключа на одно смещение на холсте')
  ok(key(c, 'a', 'position').f === 15 && key(c, 'b', 'position').f === 9 && same(key(c, 'b', 'position', 1).v, [450, 260, 0]), 'траектория сохраняет время и остальные точки')
  await shot('v2-multi-keys-path')
  await ev(() => window.__history.undo())
  ok(same(key(await state(), 'b', 'position').v, [350, 220, 0]), 'общий жест на холсте отменяется одним шагом')
  const matching = await ev(async () => {
    const { matchingSelectedKeys } = await import('/src/lib/selection.ts')
    const S = window.__editor, s = S.getState()
    const clips = s.clips.map(c => c.id === 'b' ? { ...c, props: { ...c.props, opacity: { ...c.props.opacity, keys: [{ id: 'hidden-b', f: 0, v: 0, ease: { kind: 'linear' } }, ...c.props.opacity.keys] } } } : c)
    return [...matchingSelectedKeys(clips, new Set(['a:opacity:0', 'c:opacity:0']), s.selection, 30)].sort()
  })
  ok(same(matching, ['a:opacity:0', 'b:opacity:0']), 'ключи за обрезкой не меняют видимую нумерацию; заблокированный id тоже пропускается')
  await seed()
  await ev(() => {
    const S = window.__editor, b = S.getState().clips.find(c => c.id === 'b')
    S.getState().updateClip('b', { props: { ...b.props, opacity: { v: 0.2, keys: [] } } })
  })
  p = await timelineKey('a', 'opacity')
  await drag(p.x, p.y, p.pps * 6 / 30, 0)
  c = await state()
  ok(c.find(c => c.id === 'b').props.opacity.keys.length === 0 && key(c, 'a', 'opacity').f === 21, 'слой без соответствующих ключей не получает чужие ключи')
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => window.__editor?.getState().clips.some(c => c.id === 'a'))
  ok(key(await state(), 'a', 'opacity').f === 21 && key(await state(), 'b', 'opacity', 0) === undefined, 'общие правки ключей сохраняются после перезагрузки')
  ok(errors.length === 0, `ошибок консоли: ${errors.length}`)
} finally {
  await app.close()
}
finish()
