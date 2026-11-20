// A1: раскладка выделения без папки (папки с раскладкой заменены каруселью K1, её проверка — v3-k1).
import { ok, section, smoke } from './smoke.mjs'

await smoke(async h => {
  await h.page.waitForFunction(() => !!window.__layout)
  const W = 1080, H = 1350
  const scene = async () => {
    await h.reset([W, H])
    const red = await h.shape([1, 0, 0, 1], [200, 200], { position: [240, 475, 0] })
    const green = await h.shape([0, 1, 0, 1], [200, 200], { position: [540, 675, 0] })
    const blue = await h.shape([0, 0, 1, 1], [200, 200], { position: [840, 875, 0] })
    await h.select([red, green, blue])
    await h.wait()
    return { red, green, blue }
  }
  const call = (fn, ...args) => h.ev(({ fn, args }) => window.__layout[fn](...args), { fn, args })
  const color = async (name, x, y, channel) => {
    const p = await h.px(name, x / W, y / H)
    return p[channel] === 255 && p.filter((_, i) => i < 3 && i !== channel).every(v => v === 0)
  }
  const black = async (name, x, y) => (await h.px(name, x / W, y / H)).slice(0, 3).every(v => v === 0)

  section('Одна отмена и попадание настоящей мышью')
  const next = await scene()
  await h.set(next.green, 'size', [100, 100, 0])
  await h.set(next.blue, 'size', [300, 300, 0])
  await h.wait()
  const bounds = () => h.ev(() => {
    const s = window.__editor.getState(), comp = window.__comp
    const boxes = comp.render({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, time: s.time, W: comp.W, H: comp.H, video: () => null })
    return Object.fromEntries(boxes.filter(b => !b.group).map(b => [b.id, {
      x0: Math.min(...b.quad.map(p => p[0])), x1: Math.max(...b.quad.map(p => p[0])),
      y0: Math.min(...b.quad.map(p => p[1])), y1: Math.max(...b.quad.map(p => p[1])),
    }]))
  })
  const near = (a, b) => Math.abs(a - b) < 0.01
  const horizontalGaps = (b, gap) => near(b[next.green].x0 - b[next.red].x1, gap) && near(b[next.blue].x0 - b[next.green].x1, gap)
  const original = await h.ev(() => JSON.stringify(window.__editor.getState().clips))
  await call('arrangeSelected', 'row')
  const arranged = await h.ev(() => window.__editor.getState().clips.length === 3 && window.__editor.getState().clips.every(c => c.parent === null))
  const rowAuto = horizontalGaps(await bounds(), 40)
  await h.undo()
  ok(arranged && rowAuto && await h.ev(original => JSON.stringify(window.__editor.getState().clips) === original, original), 'без папки: реальные размеры 200/100/300, отступы ровно 40, одна отмена возвращает исходные слои')
  await h.select(Object.values(next))
  await h.page.locator('[data-arrange="row"]').click()
  await h.wait()
  await h.page.locator('[data-selection-layout-kind]').selectOption('grid')
  await call('changeSelectionLayout', { cols: 2 })
  await h.wait()
  let b = await bounds()
  const gridAuto = near((b[next.red].x0 + b[next.red].x1) / 2, (b[next.blue].x0 + b[next.blue].x1) / 2)
    && near(b[next.green].x0 - b[next.blue].x1, 40) && near(b[next.blue].y0 - b[next.red].y1, 40)
  await h.page.locator('[data-selection-layout-kind]').selectOption('column')
  await h.wait()
  b = await bounds()
  const columnAuto = near(b[next.green].y0 - b[next.red].y1, 40) && near(b[next.blue].y0 - b[next.green].y1, 40)
  await h.page.locator('[data-arrange="row"]').click()
  await h.wait()
  const gap = await h.page.locator('[data-selection-layout-gap] [data-numfield]').boundingBox()
  await h.page.mouse.move(gap.x + gap.width / 2, gap.y + gap.height / 2)
  await h.page.mouse.down()
  await h.page.mouse.move(gap.x + gap.width / 2 + 30, gap.y + gap.height / 2, { steps: 6 })
  await h.page.mouse.up()
  await h.wait()
  const gapEdited = horizontalGaps(await bounds(), 70)
  await h.page.locator('[data-selection-layout-fit]').click()
  await h.wait(250)
  b = await bounds()
  const fitted = Object.values(b).every(b => near(b.x1 - b.x0, 300)) && horizontalGaps(b, 70)
  await h.undo()
  await h.wait()
  b = await bounds()
  const resizeUndo = near(b[next.red].x1 - b[next.red].x0, 200) && near(b[next.green].x1 - b[next.green].x0, 100) && near(b[next.blue].x1 - b[next.blue].x0, 300) && horizontalGaps(b, 70)
  await h.page.locator('[data-selection-layout-width] [data-numfield]').click()
  await h.page.locator('[data-selection-layout-width] input').fill('120')
  await h.page.locator('[data-selection-layout-width] input').press('Enter')
  await h.wait(250)
  b = await bounds()
  const resized = Object.values(b).every(b => near(b.x1 - b.x0, 120)) && horizontalGaps(b, 70)
  await h.page.setViewportSize({ width: 1513, height: 1100 })
  await h.wait()
  await h.page.setViewportSize({ width: 1512, height: 1100 })
  await h.shot('v3-a1-selection')
  await h.select(next.blue)
  await h.wait()
  const point = await h.ev(() => {
    const frame = document.querySelector('[data-selection-frame]'), b = frame.ownerSVGElement.getBoundingClientRect()
    const q = frame.getAttribute('points').split(' ').map(p => p.split(',').map(Number))
    return { x: b.x + (q[0][0] + q[2][0]) / 2, y: b.y + (q[0][1] + q[2][1]) / 2 }
  })
  await h.select(next.red)
  await h.wait()
  await h.page.mouse.click(point.x, point.y)
  await h.wait()
  ok(gridAuto && columnAuto && gapEdited && fitted && resizeUndo && resized && await h.ev(id => window.__editor.getState().selection.join() === id, next.blue),
    `сетка/колонка по содержимому, отступ мышью, один размер с отменой, ширина и попадание: ${[gridAuto, columnAuto, gapEdited, fitted, resizeUndo, resized].join('/')}`)
  await h.stable(5)
  await h.reloadKeeps(0)
})
