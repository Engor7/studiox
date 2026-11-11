// Совместная длительность in/out: настоящие жесты, разное начало клипов и одна отмена.
import { finish, ok, open, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const clips = () => ev(() => window.__editor.getState().clips)
const selection = () => ev(() => window.__editor.getState().selection)
const handle = (id, edge) => page.locator(`[data-clip="${id}"] [data-anim-handle=${edge}]`)
const seed = async (limited = false) => {
  await ev(async limited => {
    const { makeAnim } = await import('/src/lib/enterExit.ts')
    const S = window.__editor
    window.__playback.pause()
    S.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, graphOpen: false, range: null, zoom: 180, snapping: false, animPreview: null })
    S.getState().setProject({ width: 640, height: 360, fps: 30, quality: 1, background: '#000000', motionBlur: false, trailFrames: 0 })
    const p = S.getState().project
    const defs = [
      ['a', 'Сдвиг', 0, 'slide', 12, 'fade', 9],
      ['b', 'Поворот', 0.5, 'rotate', 6, 'blur', 15],
      ['c', 'Только исчезновение', 0.2, null, 0, 'rise', 11],
      ['d', 'Вне выделения', 0.8, 'spring', 10, 'slide', 8],
    ]
    const all = defs.map(([id, name, start, enter, inFrames, exit, outFrames], i) => window.__project.newShapeClip(p, start,
      { id, track: `track-${id}`, name, duration: 3, enter: enter ? makeAnim(enter, inFrames) : null, exit: makeAnim(exit, outFrames) },
      { position: [110 + i * 140, 180, 0], size: [90, 90, 0], fill: [[0.95, 0.4, 0.5, 1], [0.4, 0.6, 1, 1], [0.4, 0.9, 0.6, 1], [1, 0.8, 0.3, 1]][i] }))
    if (limited) {
      all[1].duration = 0.8
      all[1].exit.frames = 8
      all[2].enter = makeAnim('rise', 12)
      all[2].locked = true
      const group = window.__project.newGroupClip(p, 0, { id: 'g', track: 'track-g', name: 'Заблокированная папка', duration: 3, locked: true })
      all[3].parent = group.id
      all.push(group, window.__project.newNullClip(p, 0, { id: 'n', track: 'track-n' }), window.__project.newAdjustClip(p, 0, { id: 'adjust', track: 'track-adjust' }))
    }
    S.setState({ clips: all, selection: [] })
    window.__playback.seek(1)
    window.__history.resetHistory()
    document.querySelector('[data-timeline-scroll]').scrollTop = 0
  }, limited)
  await handle('a', 'enter').waitFor()
}
const select = async (ids) => {
  for (let i = 0; i < ids.length; i++) {
    const block = page.locator(`[data-clip="${ids[i]}"]`)
    const b = await block.boundingBox()
    await block.click({ position: { x: b.width / 2, y: b.height / 2 }, modifiers: i ? ['Shift'] : [] })
  }
}
const startDrag = async (id, edge) => {
  await handle(id, edge).scrollIntoViewIfNeeded()
  const b = await handle(id, edge).boundingBox()
  const pps = await ev(() => window.__view.view.pps)
  const x = b.x + b.width / 2, y = b.y + 3
  await page.mouse.move(x, y)
  await page.mouse.down()
  return async frames => page.mouse.move(x + frames * pps / 30 * (edge === 'enter' ? 1 : -1), y, { steps: 6 })
}
const drag = async (id, edge, frames) => {
  const move = await startDrag(id, edge)
  await move(frames)
  await page.mouse.up()
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

try {
  section('Выделение мышью и синхронизация появления во время жеста')
  await seed()
  await select(['a', 'c', 'b'])
  ok(same(await selection(), ['a', 'c', 'b']), 'Shift выделяет три слоя; схваченный a не главный')
  const before = await clips()
  await handle('a', 'enter').click({ position: { x: 6, y: 3 } })
  ok(same(await selection(), ['a', 'c', 'b']) && same(await clips(), before), 'клик по указателю сохраняет выделение и разные длины')
  ok(!await ev(() => window.__editor.getState().canUndo), 'клик без движения не создаёт шаг истории')
  const move = await startDrag('a', 'enter')
  await move(3)
  let state = await clips()
  ok(state[0].enter.frames === 15 && state[1].enter.frames === 15, 'оба появления синхронизированы ещё до отпускания мыши')
  await page.waitForTimeout(350)
  await move(6)
  await page.mouse.up()
  state = await clips()
  ok(state[0].enter.frames === 18 && state[1].enter.frames === 18, 'разные исходные длины и начала клипов получают 18 кадров')
  ok(same(await selection(), ['a', 'c', 'b']), 'жест сохраняет все выделенные слои и главный слой')
  ok(state[2].enter === null && same(state[2], before[2]) && same(state[3], before[3]), 'слой без появления и невыделенный слой не изменены')
  ok(state.slice(0, 2).every((c, i) => same({ ...c.enter, frames: 0 }, { ...before[i].enter, frames: 0 }) && same(c.exit, before[i].exit) && same(c.props, before[i].props)), 'каждый сохраняет свой пресет, параметры, выход и ключи')
  await page.waitForFunction(() => ['a', 'b'].every(id => document.querySelector(`[data-clip="${id}"] [data-anim-handle=enter]`).getAttribute('aria-valuenow') === '18'))
  const zones = await ev(() => ['a', 'b'].map(id => document.querySelector(`[data-clip="${id}"] [data-anim-zone=enter]`).getBoundingClientRect().width))
  const pps = await ev(() => window.__view.view.pps)
  // Ширина DOM округляется до 1/64 CSS-пикселя.
  ok(zones.every(w => Math.abs(w - pps * 18 / 30) <= 1 / 64), 'обе зелёные зоны показывают длительность 18 кадров')
  await shot('v2-09-multi-enter')
  await ev(() => window.__history.undo())
  ok(same(await clips(), before), 'одна отмена восстанавливает разные длины всех слоёв даже после паузы в жесте')
  await ev(() => window.__history.redo())
  ok(same(await clips(), state), 'один повтор возвращает совместную правку')

  section('Исчезновение, уменьшение, предел и невыделенный указатель')
  const beforeExit = await clips()
  await drag('b', 'exit', 6)
  state = await clips()
  ok(state.slice(0, 3).every(c => c.exit.frames === 21), 'красный out движением влево задаёт всем трём 21 кадр')
  ok(state.slice(0, 3).every((c, i) => same(c.enter, beforeExit[i].enter)) && same(state[3], beforeExit[3]), 'out сохраняет появления и невыделенный слой')
  await shot('v2-09-multi-exit')
  await ev(() => window.__history.undo())
  ok(same(await clips(), beforeExit), 'совместное исчезновение отменяется одним шагом')
  await drag('a', 'enter', -6)
  state = await clips()
  ok(state[0].enter.frames === 12 && state[1].enter.frames === 12, 'движение in влево уменьшает обе длины')
  await drag('b', 'exit', -30)
  state = await clips()
  ok(state.slice(0, 3).every(c => c.exit.frames === 1), 'движение out вправо сокращает все окна до одного кадра')
  const beforeSingle = await clips()
  await drag('d', 'enter', 6)
  state = await clips()
  ok(same(await selection(), ['d']) && state[3].enter.frames === 16 && state.slice(0, 3).every((c, i) => same(c, beforeSingle[i])), 'указатель вне выделения выбирает только свой слой и правит его')

  section('Короткий клип, блокировки и неподходящие типы')
  await seed(true)
  await ev(() => window.__editor.getState().setSelection(['b', 'c', 'd', 'g', 'n', 'adjust', 'a']))
  const limitedBefore = await clips()
  await drag('a', 'enter', 12)
  state = await clips()
  ok(state[0].enter.frames === 24 && state[1].enter.frames === 15 && state[1].exit.frames === 8, 'короткий клип ограничен 23−8=15 кадрами; длинный получает 24')
  ok(state.slice(2).every((c, i) => same(c, limitedBefore[i + 2])), 'блокировки слоя и родителя, Null и корректирующий слой соблюдаются')
  ok(same(await selection(), ['b', 'c', 'd', 'g', 'n', 'adjust', 'a']), 'смешанное выделение сохраняется')
  await drag('a', 'enter', -6)
  await drag('a', 'enter', -12)
  state = await clips()
  ok(state[0].enter.frames === 6 && state[1].enter.frames === 6, 'после достижения предела оба окна снова сходятся на 6 кадрах')
  await ev(() => window.__editor.getState().updateClip('b', { duration: 0.3 }))
  await drag('a', 'enter', 6)
  state = await clips()
  // После обрезки доступно 8 кадров: in = round(8·6/(6+8)) = 3, out = 8−3 = 5.
  ok(state[0].enter.frames === 12 && state[1].enter.frames === 3 && state[1].exit.frames === 5, 'после обрезки соседнее окно фиксируется на действующих 5 кадрах; появлению остаются 3')

  section('Сохранение совместных длин')
  const saved = await clips()
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => window.__editor?.getState().clips.some(c => c.id === 'a'))
  state = await clips()
  ok(state.every(c => ['enter', 'exit'].every(edge => same(c[edge], saved.find(x => x.id === c.id)[edge]))), 'перезагрузка сохраняет длительности и собственные настройки анимаций')
  ok(errors.length === 0, `ошибок консоли: ${errors.length}`)
} finally {
  await app.close()
}
finish()
