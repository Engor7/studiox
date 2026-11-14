// Глаз строки при множественном выделении: общая видимость, замки и одна отмена.
import { finish, ok, open, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const clips = () => ev(() => window.__editor.getState().clips)
const selection = () => ev(() => window.__editor.getState().selection)
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const eye = id => page.locator(`[data-layer-name="${id}"]`).locator('..').locator('[data-row-switch=visibility]')
const undo = () => ev(() => window.__history.undo())
const redo = () => ev(() => window.__history.redo())
const select = async ids => {
  for (let i = 0; i < ids.length; i++) {
    await page.locator(`[data-layer-name="${ids[i]}"]`).click({ modifiers: i ? ['Shift'] : [] })
  }
}
const seed = async () => {
  await ev(() => {
    const S = window.__editor, P = window.__project
    window.__playback.pause()
    S.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, graphOpen: false, range: null, zoom: 120, animPreview: null })
    S.getState().setProject({ width: 640, height: 360, fps: 30, quality: 1, background: '#000000', motionBlur: false, trailFrames: 0 })
    const p = S.getState().project
    const shapes = ['a', 'b', 'c'].map((id, i) => P.newShapeClip(p, 0,
      { id, track: `track-${id}`, name: ['Первый', 'Второй', 'Вне выделения'][i], duration: 3 },
      { position: [120 + i * 200, 180, 0], size: [100, 100, 0], fill: [[1, 0, 0, 1], [0, 1, 0, 1], [0, 0, 1, 1]][i] }))
    S.setState({ clips: shapes })
    window.__playback.seek(1)
    window.__history.resetHistory()
  })
}
const pixels = () => ev(async () => {
  const { data, W, H } = await window.__frame.framePixels(30)
  return [120, 320, 520].map(x => Array.from(data.slice(((H - 1 - 180) * W + x) * 4, ((H - 1 - 180) * W + x) * 4 + 3)))
})

try {
  section('Выделение мышью, общий глаз и одна отмена')
  await seed()
  await select(['a', 'b'])
  ok(same(await selection(), ['a', 'b']), 'Shift выделяет два слоя; клик будет по первому, а не главному')
  const before = await clips()
  ok(same(await pixels(), [[255, 0, 0], [0, 255, 0], [0, 0, 255]]), 'исходный кадр содержит три заданных цвета')
  await eye('a').click()
  let c = await clips()
  ok(c[0].hidden && c[1].hidden && same(c[2], before[2]), 'глаз скрывает оба выделенных, невыделенный остаётся прежним')
  ok(same(await selection(), ['a', 'b']), 'клик по глазу сохраняет множественное выделение')
  ok(same(await pixels(), [[0, 0, 0], [0, 0, 0], [0, 0, 255]]), 'в настоящем кадре скрыты оба выбранных слоя')
  await shot('v2-multi-visibility-hidden')
  await undo()
  ok(same(await clips(), before), 'одна отмена восстанавливает оба слоя полностью')
  ok(!await ev(() => window.__editor.getState().canUndo), 'после одной отмены промежуточных шагов нет')
  await redo()
  ok((await clips()).slice(0, 2).every(c => c.hidden), 'один повтор снова скрывает оба слоя')
  await eye('b').click()
  ok((await clips()).every(c => !c.hidden), 'глаз другого выделенного слоя показывает всё выделение')
  ok(same(await pixels(), [[255, 0, 0], [0, 255, 0], [0, 0, 255]]), 'показ возвращает точные исходные цвета')
  await shot('v2-multi-visibility-shown')

  section('Смешанное состояние и глаз вне выделения')
  await ev(() => { window.__editor.getState().updateClip('b', { hidden: true }); window.__history.resetHistory() })
  const mixed = await clips()
  await eye('a').click()
  ok((await clips()).slice(0, 2).every(c => c.hidden), 'видимый источник скрывает всё выделение, вместо инверсии каждого слоя')
  await undo()
  ok(same(await clips(), mixed), 'отмена возвращает собственное смешанное состояние')
  await eye('b').click()
  ok((await clips()).slice(0, 2).every(c => !c.hidden), 'скрытый источник показывает всё выделение')
  const beforeOutside = await clips()
  await eye('c').click()
  c = await clips()
  ok(c[2].hidden && same(c.slice(0, 2), beforeOutside.slice(0, 2)) && same(await selection(), ['a', 'b']), 'глаз вне выделения действует только на свою строку и сохраняет выделение')

  section('Замки, папка и разные виды слоёв')
  await seed()
  await ev(() => {
    const S = window.__editor, P = window.__project, s = S.getState(), p = s.project
    const group = P.newGroupClip(p, 0, { id: 'g', track: 'track-g', name: 'Папка', duration: 3 })
    const child = P.newShapeClip(p, 0, { id: 'child', track: 'track-child', parent: 'g', name: 'Внутри папки', duration: 3 })
    const lockedGroup = P.newGroupClip(p, 0, { id: 'locked-g', track: 'track-locked-g', name: 'Закрытая папка', duration: 3, locked: true })
    const lockedChild = P.newShapeClip(p, 0, { id: 'locked-child', track: 'track-locked-child', parent: 'locked-g', duration: 3 })
    const n = P.newNullClip(p, 0, { id: 'n', track: 'track-n', name: 'Null', duration: 3 })
    const adjust = P.newAdjustClip(p, 0, { id: 'adjust', track: 'track-adjust', duration: 3 })
    S.setState({ clips: [...s.clips.map(c => c.id === 'b' ? { ...c, locked: true } : c), child, group, lockedChild, lockedGroup, n, adjust], selection: ['a', 'b', 'locked-child', 'g', 'n', 'adjust'] })
    window.__history.resetHistory()
  })
  const protectedBefore = await clips()
  await eye('a').click()
  c = await clips()
  ok(['a', 'g', 'n', 'adjust'].every(id => c.find(c => c.id === id).hidden), 'общий глаз работает у фигуры, папки, Null и корректирующего слоя')
  ok(['b', 'locked-child', 'locked-g', 'c', 'child'].every(id => same(c.find(c => c.id === id), protectedBefore.find(c => c.id === id))), 'замки слоя и родителя, невыделенные слои и собственный глаз ребёнка сохранены')
  ok(await ev(async () => {
    const { effectiveHidden } = await import('/src/lib/tree.ts'), s = window.__editor.getState()
    return effectiveHidden(s.clips, s.clips.find(c => c.id === 'child'))
  }), 'невыделенное содержимое скрыто через папку')
  await undo()
  ok(same(await clips(), protectedBefore), 'смешанное выделение с папкой отменяется одним шагом')
  await ev(() => window.__editor.getState().setSelection(['a']))
  await eye('b').click()
  ok((await clips()).find(c => c.id === 'b').hidden, 'одиночный глаз заблокированной строки сохраняет прежнюю доступность')

  section('Части одной дорожки и сохранение')
  await seed()
  await ev(() => {
    const S = window.__editor, s = S.getState(), a = s.clips[0]
    const tail = { ...structuredClone(a), id: 'tail', start: 3, name: 'Следующая часть' }
    S.setState({ clips: [a, tail, ...s.clips.slice(1)], selection: ['b', 'a'] })
    window.__history.resetHistory()
  })
  const partsBefore = await clips()
  await eye('a').click()
  c = await clips()
  ok(c.find(c => c.id === 'a').hidden && c.find(c => c.id === 'b').hidden && same(c.find(c => c.id === 'tail'), partsBefore.find(c => c.id === 'tail')), 'при общем действии невыделенная часть той же дорожки не затрагивается')
  ok(await eye('a').getAttribute('title') === 'Показать на холсте и в экспорте', 'глаз общей дорожки показывает состояние выбранной части')
  await eye('a').click()
  ok((await clips()).every(c => !c.hidden), 'повторный клик показывает выбранные части, даже если на строке есть невыделенная видимая часть')
  await eye('a').click()
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => window.__editor?.getState().clips.some(c => c.id === 'tail'))
  c = await clips()
  ok(['a', 'b'].every(id => c.find(c => c.id === id).hidden) && !c.find(c => c.id === 'tail').hidden && !c.find(c => c.id === 'c').hidden, 'перезагрузка сохраняет общую видимость и невыделенные части')
  await ev(() => window.__editor.getState().setSelection(['a']))
  await eye('a').click()
  ok((await clips()).filter(c => c.track === 'track-a').every(c => c.hidden), 'при одиночном выборе глаз по-прежнему управляет всей строкой')
  ok(errors.length === 0, `ошибок консоли: ${errors.length}`)
} finally {
  await app.close()
}
finish()
