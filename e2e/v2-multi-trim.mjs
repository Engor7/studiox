// Общая обрезка выделенных клипов: настоящая мышь, общий предел, исходники, папки и история.
import { finish, fixtures, importFile, near, ok, open, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const clips = () => ev(() => window.__editor.getState().clips)
const selection = () => ev(() => window.__editor.getState().selection)
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const handle = (id, edge) => page.locator(`[data-clip="${id}"] [title="Потяни — обрезать ${edge === 'start' ? 'начало' : 'конец'}"]`)
const seed = async (fps = 30) => {
  await ev(fps => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, graphOpen: false, graphFocus: null, range: null, zoom: 100, snapping: false, tool: 'select', renamingId: null })
    S.getState().setProject({ width: 640, height: 360, fps, quality: 1 })
    const p = S.getState().project
    const all = [['a', 1, 3], ['b', 2, 2], ['c', 0.5, 3.5], ['u', 0, 20]].map(([id, start, duration], i) => window.__project.newShapeClip(p, start,
      { id, track: `t-${id}`, name: ['Первый', 'Второй', 'Третий', 'Фон'][i], duration },
      { position: [110 + i * 110, 180, 0], size: [80, 80, 0], fill: [[1, 0.3, 0.5, 1], [0.3, 0.5, 1, 1], [0.3, 1, 0.5, 1], [1, 0.8, 0.3, 1]][i] }))
    all[0].props.position.keys = [{ id: 'ka', f: 30, v: [140, 180, 0], ease: { kind: 'linear' } }, { id: 'kb', f: 60, v: [180, 180, 0], ease: { kind: 'linear' } }]
    S.setState({ clips: all })
    window.__playback.seek(2)
    window.__history.resetHistory()
    document.querySelector('[data-timeline-scroll]').scrollTop = 0
    document.querySelector('[data-timeline-scroll]').scrollLeft = 0
  }, fps)
  await handle('a', 'end').waitFor()
}
const select = async ids => {
  for (let i = 0; i < ids.length; i++) {
    const block = page.locator(`[data-clip="${ids[i]}"]`)
    const b = await block.boundingBox()
    await block.click({ position: { x: Math.min(40, b.width / 2), y: b.height / 2 }, modifiers: i ? ['Shift'] : [] })
  }
}
const startDrag = async (id, edge) => {
  await handle(id, edge).hover()
  const b = await handle(id, edge).boundingBox()
  const { pps, fps } = await ev(() => ({ pps: window.__view.view.pps, fps: window.__editor.getState().project.fps }))
  const x = b.x + b.width / 2, y = b.y + b.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  return frames => page.mouse.move(x + frames * pps / fps, y, { steps: 6 })
}
const drag = async (id, edge, frames) => {
  const move = await startDrag(id, edge)
  await move(frames)
  await page.mouse.up()
}
const changedBy = (after, before, ids, edge, delta, fps = 30) => after.every(c => {
  const old = before.find(x => x.id === c.id)
  if (!ids.includes(c.id)) return same(c, old)
  const left = edge === 'start'
  return near(c.start, old.start + (left ? delta : 0), 1e-8)
    && near(c.duration, old.duration + (left ? -delta : delta), 1e-8)
    && c.animIn === old.animIn + (left ? Math.round(delta * fps) : 0)
    && (!('srcIn' in c) || near(c.srcIn, old.srcIn + (left ? delta : 0), 1e-8))
    && same(c.props, old.props)
})

try {
  // Высокие строки видео и звука должны помещаться целиком, без захвата полосы прокрутки вместо края.
  const resize = await page.locator('[data-timeline-resize]').boundingBox()
  await page.mouse.move(resize.x + resize.width / 2, resize.y + 2)
  await page.mouse.down()
  await page.mouse.move(resize.x + resize.width / 2, resize.y - 180, { steps: 6 })
  await page.mouse.up()
  section('Выделение мышью, живая правка конца, одна отмена')
  await seed()
  await select(['b', 'a', 'c'])
  ok(same(await selection(), ['b', 'a', 'c']), 'Shift выбирает три клипа; схваченный не главный')
  let before = await clips()
  await handle('a', 'end').click()
  ok(same(await selection(), ['b', 'a', 'c']) && same(await clips(), before), 'клик по краю сохраняет выделение и клипы')
  ok(!await ev(() => window.__editor.getState().canUndo), 'клик без движения не создаёт историю')
  let move = await startDrag('a', 'end')
  await move(15)
  ok(changedBy(await clips(), before, ['a', 'b', 'c'], 'end', 0.5), 'все три конца прибавляют полсекунды ещё до отпускания')
  await shot('v2-multi-trim-end-live', true)
  await page.waitForTimeout(350)
  await move(30)
  await page.mouse.up()
  let state = await clips()
  ok(changedBy(state, before, ['a', 'b', 'c'], 'end', 1), 'разные начала и длительности сохранены, общий прирост ровно секунда')
  ok(same(await selection(), ['b', 'a', 'c']), 'весь жест сохраняет порядок выделения и главный слой')
  await ev(() => window.__history.undo())
  ok(same(await clips(), before), 'одна отмена возвращает все края после паузы посреди жеста')
  await ev(() => window.__history.redo())
  ok(same(await clips(), state), 'один повтор возвращает совместную длительность')

  section('Начало: неподвижные концы и ключи, предел нуля')
  await seed()
  await select(['a', 'b', 'c'])
  before = await clips()
  await drag('b', 'start', 15)
  state = await clips()
  ok(changedBy(state, before, ['a', 'b', 'c'], 'start', 0.5), 'левые края сдвинулись на полсекунды, правые стоят')
  ok(state[0].props.position.keys.every((k, i) => near(state[0].start * 30 - state[0].animIn + k.f, before[0].start * 30 - before[0].animIn + before[0].props.position.keys[i].f, 1e-8)), 'абсолютные кадры обоих ключей остались прежними')
  await shot('v2-multi-trim-start', true)
  await ev(() => window.__history.undo())
  await drag('a', 'start', -45)
  ok(changedBy(await clips(), before, ['a', 'b', 'c'], 'start', -0.5), 'самое раннее начало упирается в ноль, вся группа сдвигается только на полсекунды')
  before = await clips()
  await drag('u', 'end', -15)
  ok(changedBy(await clips(), before, ['u'], 'end', -0.5) && same(await selection(), ['u']), 'край невыделенного клипа выбирает и правит только его')

  section('Общая минимальная длина и соседние клипы')
  for (const edge of ['start', 'end']) {
    await seed()
    await ev(() => window.__editor.getState().updateClip('b', { duration: 0.4 }))
    await select(['a', 'b'])
    before = await clips()
    await drag('a', edge, edge === 'start' ? 30 : -30)
    ok(changedBy(await clips(), before, ['a', 'b'], edge, (edge === 'start' ? 11 : -11) / 30), `${edge}: короткий клип остаётся длиной в один кадр и ограничивает длинный`)
  }
  for (const edge of ['start', 'end']) {
    await seed()
    await ev(edge => {
      const S = window.__editor, p = S.getState().project
      const neighbor = window.__project.newShapeClip(p, edge === 'start' ? 0 : 4.5, { id: 'neighbor', track: 't-b', duration: 1 })
      S.setState({ clips: window.__tracks.normalize([...S.getState().clips, neighbor]) })
    }, edge)
    await select(['a', 'b'])
    before = await clips()
    await drag('a', edge, edge === 'start' ? -45 : 30)
    ok(changedBy(await clips(), before, ['a', 'b'], edge, edge === 'start' ? -1 : 0.5), `${edge}: сосед второго слоя ограничивает весь жест; наезда нет`)
  }
  await seed()
  await ev(() => {
    const S = window.__editor
    S.getState().updateClip('a', { duration: 1 })
    S.getState().updateClip('b', { track: 't-a', duration: 1 })
    S.setState({ clips: window.__tracks.normalize(S.getState().clips), selection: ['a', 'b'] })
    window.__history.resetHistory()
  })
  before = await clips()
  await drag('a', 'end', 15)
  await drag('b', 'start', -15)
  ok(same(await clips(), before), 'соседние выделенные клипы встык тоже защищены от взаимного наезда')
  ok(!await ev(() => window.__editor.getState().canUndo), 'жест, полностью упёршийся в предел, не создаёт историю')

  section('Замки, папки, возврат к снимку и прилипание')
  await seed()
  await ev(() => {
    const S = window.__editor, p = S.getState().project
    const g = window.__project.newGroupClip(p, 0, { id: 'g', track: 't-g', duration: 5, locked: true })
    const k = window.__project.newShapeClip(p, 1, { id: 'k', track: 't-k', parent: 'g', duration: 2 })
    S.getState().updateClip('b', { locked: true })
    S.setState({ clips: window.__tracks.normalize([...S.getState().clips, k, g]), selection: ['a', 'b', 'k'] })
  })
  before = await clips()
  await drag('a', 'end', 15)
  ok(changedBy(await clips(), before, ['a'], 'end', 0.5), 'замок самого слоя и замок его папки пропускаются')
  ok(same(await selection(), ['a', 'b', 'k']), 'заблокированные остаются в выделении')
  await seed()
  await ev(() => {
    const S = window.__editor, p = S.getState().project
    const g = window.__project.newGroupClip(p, 1, { id: 'g', track: 't-g', duration: 3 })
    const n = window.__project.newGroupClip(p, 4.5, { id: 'n', track: 't-g', duration: 2 })
    S.getState().updateClip('a', { parent: 'g' })
    S.setState({ clips: window.__tracks.normalize([...S.getState().clips, g, n]), selection: ['a', 'b'], rowView: { 't-g': { mode: 'list', paths: [], open: true } } })
    window.__history.resetHistory()
  })
  before = await clips()
  move = await startDrag('a', 'end')
  await move(30)
  state = await clips()
  ok(near(state.find(c => c.id === 'g').duration, 3.5) && near(state.find(c => c.id === 'b').duration, 2.5), 'папка растёт до соседа на своей строке, второй клип останавливается вместе с ребёнком')
  await move(6)
  ok(near((await clips()).find(c => c.id === 'g').duration, 3.2), 'при возврате мыши папка уменьшается от исходного снимка')
  await move(0)
  await page.mouse.up()
  ok(same(await clips(), before), 'возврат в исходную точку восстанавливает весь документ до байта')
  ok(!await ev(() => window.__editor.getState().canUndo), 'возврат к исходному краю не оставляет шаг отмены')
  await ev(() => window.__editor.setState({ selection: ['g', 'a', 'b'] }))
  before = await clips()
  await drag('a', 'start', 15)
  ok(changedBy(await clips(), before, ['g', 'a', 'b'], 'start', 0.5), 'папка и её выбранный ребёнок обрезаются по одному разу, ключи не удваивают сдвиг')
  await ev(() => {
    const S = window.__editor, c = S.getState().clips.find(c => c.id === 'a')
    S.getState().updateClip('a', { duration: c.duration + 1 })
  })
  before = await clips()
  await drag('a', 'end', -6)
  ok(changedBy(await clips(), before, ['g', 'a', 'b'], 'end', -0.2), 'если ребёнок был обрезан окном выбранной папки, общая обрезка сохраняет разницу их краёв')
  before = await clips()
  await drag('a', 'end', 6)
  ok(changedBy(await clips(), before, ['g', 'a', 'b'], 'end', 0.2), 'расширение выбранной папки ограничено её соседом, скрытый хвост ребёнка не останавливает жест раньше')
  await ev(() => {
    const S = window.__editor, p = S.getState().project
    const prev = window.__project.newGroupClip(p, 0, { id: 'prev', track: 't-g', duration: 1.2 })
    S.getState().updateClip('a', { start: 1.1, duration: 3.9 })
    S.setState({ clips: window.__tracks.normalize([...S.getState().clips, prev]) })
  })
  before = await clips()
  await drag('a', 'start', -3)
  ok(changedBy(await clips(), before, ['g', 'a', 'b'], 'start', -0.1), 'скрытое начало ребёнка не мешает расширить выбранную папку слева в свободном месте')
  await seed()
  await ev(() => {
    const S = window.__editor
    S.getState().updateClip('c', { start: 4.5, duration: 1 })
    S.setState({ selection: ['a', 'b'], snapping: true })
    window.__playback.seek(8)
  })
  before = await clips()
  await drag('a', 'end', 14)
  ok(changedBy(await clips(), before, ['a', 'b'], 'end', 0.5), 'прилипание схваченного края к 4,5 с передаёт точный сдвиг второму')
  before = await clips()
  await drag('a', 'end', 3)
  ok(changedBy(await clips(), before, ['a', 'b'], 'end', 0.1), 'совпадающие края выделенных не прилипают друг к другу')
  await seed()
  await ev(() => {
    const S = window.__editor, p = S.getState().project
    const extra = [window.__project.newNullClip(p, 1, { id: 'null', track: 't-null', duration: 3 }),
      window.__project.newAdjustClip(p, 1, { id: 'adjust', track: 't-adjust', duration: 3 }),
      window.__project.newLightClip(p, 1, 'point', { id: 'light', track: 't-light', duration: 3 })]
    S.setState({ clips: [...S.getState().clips, ...extra], selection: ['a', ...extra.map(c => c.id)] })
  })
  before = await clips()
  await drag('a', 'end', 15)
  ok(changedBy(await clips(), before, ['a', 'null', 'adjust', 'light'], 'end', 0.5), 'Null, свет и корректирующий слой обрезаются вместе с фигурой')

  section('Настоящие видео и звук: общие пределы исходника')
  await seed()
  await importFile(page, fixtures().video, 5)
  await ev(() => {
    const S = window.__editor, p = S.getState().project
    const v = S.getState().clips.find(c => c.kind === 'video')
    const video = { ...v, id: 'v', track: 't-v', start: 1, duration: 2, srcIn: 3 }
    const audio = window.__project.newAudioClip(p, video, { id: 's', track: 't-s', start: 1.5, duration: 1.5, srcIn: 4.25 })
    S.setState({ clips: [...S.getState().clips.filter(c => c.kind !== 'video'), video, audio], selection: ['a', 'v', 's'] })
    window.__history.resetHistory()
  })
  before = await clips()
  await drag('a', 'end', 30)
  ok(changedBy(await clips(), before, ['a', 'v', 's'], 'end', 7 / 30), 'остаток звука 0,25 с ограничивает все три клипа семью целыми кадрами')
  state = await clips()
  ok(state.filter(c => ['v', 's'].includes(c.id)).every(c => c.duration + c.srcIn <= 6 + 1e-8), 'ни видео, ни звук не выходят за шесть секунд настоящего файла')
  await shot('v2-multi-trim-media', true)
  await ev(() => {
    const S = window.__editor
    S.getState().updateClip('v', { srcIn: 0.25 })
    S.getState().updateClip('s', { srcIn: 0.1 })
    window.__history.resetHistory()
  })
  before = await clips()
  const pixelHash = () => ev(async () => {
    const { data } = await window.__frame.framePixels(2)
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].join(',')
  })
  const oldFrame = await pixelHash()
  await drag('a', 'start', -15)
  state = await clips()
  ok(changedBy(state, before, ['a', 'v', 's'], 'start', -0.1), 'начало звука ограничивает левое расширение всех слоёв тремя кадрами')
  ok(await pixelHash() === oldFrame, 'кадр внутри прежнего окна видео после расширения совпадает до байта')
  await ev(() => window.__history.undo())
  ok(same(await clips(), before), 'видео, звук, srcIn и animIn возвращаются одной отменой')
  await ev(() => window.__history.redo())
  ok(same(await clips(), state), 'один повтор возвращает все поля медиа')
  const timing = all => all.map(({ id, start, duration, srcIn, animIn }) => ({ id, start, duration, srcIn, animIn }))
  const saved = timing(await clips())
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => window.__editor?.getState().clips.some(c => c.id === 'v'))
  ok(same(timing(await clips()), saved), 'перезагрузка сохраняет все совместно изменённые длительности и смещения исходников')

  section('Частота проекта')
  await seed(24)
  await select(['a', 'b'])
  before = await clips()
  await drag('a', 'end', 6)
  ok(changedBy(await clips(), before, ['a', 'b'], 'end', 0.25, 24), 'при 24 fps шесть кадров дают обоим клипам четверть секунды')
  ok(errors.length === 0, `ошибок консоли: ${errors.length}`)
} finally {
  await app.close()
}
finish()
