// A2: раскладка выделения без папки. Папки с раскладкой заменены каруселью K1 (проверка v3-k1).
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

  await h.reloadKeeps(0)
})
