// A3: объёмные формы у выделения без папки. Папки с раскладкой заменены каруселью K1 (проверка v3-k1).
import { ok, section, smoke } from './smoke.mjs'

await smoke(async h => {
  await h.page.waitForFunction(() => !!window.__layout)
  const W = 1920, H = 1080
  const colors = [[1, 0, 0, 1], [1, 0.5, 0, 1], [1, 1, 0, 1], [0, 1, 0, 1], [0, 1, 1, 1], [0, 0.3, 1, 1], [0.7, 0, 1, 1], [1, 0, 0.5, 1]]
  const call = (fn, ...args) => h.ev(({ fn, args }) => window.__layout[fn](...args), { fn, args })
  const color = async (name, rgb) => (await h.px(name, 0.5, 0.5)).slice(0, 3).every((v, i) => Math.abs(v - rgb[i] * 255) <= 1)
  const colorBox = (name, rgb) => h.ev(({ name, rgb }) => {
    const { data, W, H } = window.__snaps[name]
    let x0 = W, x1 = -1, y0 = H, y1 = -1
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4
      if (!rgb.slice(0, 3).every((v, i) => Math.abs(data[p + i] - v * 255) <= 1)) continue
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
    }
    return { width: Math.max(0, x1 - x0 + 1), height: Math.max(0, y1 - y0 + 1) }
  }, { name, rgb })

  section('Те же формы без папки')
  await h.reset([W, H])
  const selected = []
  for (let i = 0; i < 3; i++) selected.push(await h.shape(colors[i], [100 + i * 100, 200], { position: [600 + i * 360, 540, 0] }))
  await h.select(selected)
  await h.wait()
  await call('changeSelectionLayout', { kind: 'grid', cols: 2 })
  await h.snap('selection-grid')
  const gridPositions = await h.ev(() => window.__editor.getState().clips.map(c => c.props.position.v))
  await call('changeSelectionLayout', { kind: 'screen', curve: 0 })
  await h.snap('selection-screen')
  const flatDiff = await h.diff('selection-grid', 'selection-screen'), flatSelection = flatDiff.count === 0
  const screenPositions = await h.ev(() => window.__editor.getState().clips.map(c => c.props.position.v))
  let allForms = true
  for (const kind of ['ring', 'helix', 'sphere', 'screen', 'tunnel']) {
    await h.page.locator('[data-selection-layout-kind]').selectOption(kind)
    await h.wait()
    await call('changeSelectionLayout', { radius: 300, curve: 0.5, orient: 'none' })
    allForms &&= await h.ev(kind => {
      const s = window.__editor.getState()
      return s.selectionLayout.kind === kind && s.clips.length === 3 && s.clips.every(c => c.parent === null && c.props.position.v.every(Number.isFinite))
    }, kind)
  }
  await call('changeSelectionLayout', { kind: 'row' })
  const restoredPoses = await h.ev(() => window.__editor.getState().clips.map(c => ({ size: c.props.size.v[0], rotation: c.props.rotation.v, z: c.props.position.v[2] })))
  const restored = restoredPoses.every((p, i) => p.size === 100 + i * 100 && p.rotation.every(v => v === 0) && p.z === 0)

  await h.reset([W, H])
  const ids = []
  for (const c of [...colors].reverse()) ids.push(await h.shape(c, [200, 200]))
  await h.select(ids)
  const group = await h.ev(() => window.__groups.groupSelection())
  await h.wait()
  const choose = async kind => {
    await h.page.locator('[data-layout-kind]').selectOption(kind)
    await h.page.waitForFunction(({ group, kind }) => window.__editor.getState().clips.find(c => c.id === group)?.layout?.kind === kind, { group, kind })
  }

  await h.reloadKeeps(0)
})
