// A2: плоские формы папки и выделения, порядок стопки и воспроизводимый хаос.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async h => {
  await h.page.waitForFunction(() => !!window.__layout)
  const W = 1080, H = 1350
  const call = (fn, ...args) => h.ev(({ fn, args }) => window.__layout[fn](...args), { fn, args })
  const colors = [[1, 0, 0, 1], [1, 1, 0, 1], [0, 1, 0, 1], [0, 1, 1, 1], [0, 0, 1, 1], [1, 0, 1, 1]]
  const color = async (name, x, y, rgb) => (await h.px(name, x / W, y / H)).slice(0, 3).every((v, i) => v === rgb[i] * 255)

  section('Раскладка без папки')
  await h.reset([W, H])
  const selected = []
  for (let i = 0; i < 3; i++) selected.push(await h.shape(colors[i], [120, 120], { position: [300 + i * 240, 675, 0] }))
  await h.select(selected)
  await h.wait()
  const original = await h.ev(() => JSON.stringify(window.__editor.getState().clips))
  await h.page.locator('[data-selection-layout-kind]').selectOption('circle')
  await h.wait()
  await call('changeSelectionLayout', { radius: 300, orient: 'tangent' })
  await h.snap('selection')
  const withoutGroup = await color('selection', 540, 375, colors[0]) && await h.ev(() => {
    const s = window.__editor.getState()
    return s.clips.length === 3 && s.clips.every(c => c.parent === null) && s.clips[1].props.rotation.v[2] === 120
  })
  await h.undo(2)
  ok(withoutGroup && await h.ev(original => JSON.stringify(window.__editor.getState().clips) === original, original), 'круг без папки: центр, касательная, обычные свойства слоёв и отмена обеих команд')
  await h.wait()
  await call('arrangeSelected', 'spiral')
  await call('changeSelectionLayout', { radius: 300, shrink: 0.2 })
  await call('changeSelectionLayout', { shrink: 0.5 })
  await h.snap('selection-spiral')
  await call('changeSelectionLayout', { shrink: 0.5 })
  await h.snap('selection-repeat')
  const repeated = (await h.diff('selection-spiral', 'selection-repeat')).count === 0
  const shrunk = await color('selection-repeat', 565, 630, colors[2]) && (await h.clip(selected[2])).props.size.v[0] === 60
  await call('changeSelectionLayout', { kind: 'grid', chaos: 1, seed: 1, cols: 2 })
  await h.snap('selection-grid1')
  await call('changeSelectionLayout', { seed: 2 })
  await h.snap('selection-grid2')
  const gridChaos = (await h.diff('selection-grid1', 'selection-grid2')).count > 0
  await call('arrangeSelected', 'row')
  const finalPoses = await h.ev(() => window.__editor.getState().clips.map(c => ({ size: c.props.size.v[0], rotation: c.props.rotation.v[2] })))
  const restored = finalPoses.every(p => p.size === 120 && p.rotation === 0)
  ok(repeated && shrunk && gridChaos && restored,
    `выделение: повтор спирали до байта, размер 60, хаос сетки от зерна, возврат исходного размера и поворота: ${[repeated, shrunk, gridChaos, restored].join('/')}${restored ? '' : ` ${JSON.stringify(finalPoses)}`}`)

  section('Круг, дуга и спираль')
  await h.reset([W, H])
  const ids = []
  for (const c of [...colors].reverse()) ids.push(await h.shape(c, [120, 120]))
  await h.select(ids)
  const group = await h.ev(() => window.__groups.groupSelection())
  await h.wait()
  const choose = async kind => {
    await h.page.locator('[data-layout-kind]').selectOption(kind)
    await h.page.waitForFunction(({ group, kind }) => window.__editor.getState().clips.find(c => c.id === group)?.layout?.kind === kind, { group, kind })
  }
  await choose('circle')
  await h.set(group, 'lay.cell', [120, 120, 0])
  await h.set(group, 'lay.radius', 300)
  await h.set(group, 'lay.start', -90)
  await h.snap('circle')
  ok(await color('circle', 540, 375, colors[0]) && await color('circle', 540, 975, colors[3]), 'круг: первая фигура сверху на радиусе 300, четвёртая снизу')
  await h.png('v3-a2-circle')
  await h.page.locator('[data-layout-orient]').selectOption('tangent')
  await h.snap('tangent')
  await h.differs('circle', 'tangent', 'поворот по касательной меняет кадр')
  await h.page.locator('[data-layout-orient]').selectOption('none')

  await choose('arc')
  await h.set(group, 'lay.arc', 180)
  await h.snap('arc')
  ok(await color('arc', 240, 675, colors[0]) && await color('arc', 840, 675, colors[5]), 'дуга 180°: крайние фигуры на одной высоте слева и справа')

  await choose('spiral')
  await h.snap('spiral')
  ok(await color('spiral', 595, 375, colors[0]) && await color('spiral', 565, 630, colors[5]) && await color('spiral', 580, 630, [0, 0, 0]),
    'спираль: первая шириной 120, последняя ближе к центру и шириной 60')
  await h.png('v3-a2-spiral')

  section('Стопка и хаос')
  await choose('stack')
  await h.set(group, 'lay.offset', [40, 0, 0])
  await h.snap('stack')
  ok(await color('stack', 540, 675, colors[0]) && await color('stack', 760, 675, colors[5]), 'стопка: первая сверху в центре, шестая видна правее при сдвиге 40')
  await h.set(group, 'lay.chaos', 0.6)
  await h.wait()
  await h.shot('v3-a2-stack')
  await h.set(group, 'lay.chaos', 1)
  await h.stable(0, 'хаос с одним зерном воспроизводится после прыжка')
  await h.snap('seed1')
  await h.set(group, 'lay.seed', 2)
  await h.snap('seed2')
  await h.differs('seed1', 'seed2', 'другое зерно меняет хаос')

  await choose('circle')
  await h.set(group, 'lay.chaos', 0)
  await h.set(group, 'lay.shift', 1)
  await h.snap('shift')
  ok(await color('shift', 540, 375, colors[1]), 'прокрутка круга на 1 ставит вторую фигуру на место первой')
  await h.page.locator('[data-layout-orient]').selectOption('radial')
  await h.reloadKeeps(0)
})
