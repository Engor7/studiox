// A3: настоящая глубина пяти форм, общий трансформ папки и плоский предел экрана.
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

  section('Кольцо и глубина')
  await choose('ring')
  const defaults = await h.clip(group)
  await h.set(group, 'lay.radius', 600)
  await h.set(group, 'lay.cell', [200, 200, 0])
  await h.set(group, 'position', [W / 2, H / 2, 600])
  await h.page.locator('[data-layout-orient]').selectOption('radial')
  await h.snap('ring')
  const front = await colorBox('ring', colors[0])
  await h.set(ids.at(-1), 'opacity', 0)
  await h.snap('ring-back')
  const back = await colorBox('ring-back', colors[4])
  ok(defaults.props['lay.radius'].v === 700 && defaults.props.position.v[2] === 700
    && await color('ring', colors[0]) && await color('ring-back', colors[4]) && back.width > 0 && back.width < front.width,
  `кольцо: радиус/Z по умолчанию 700, спереди первая, за ней пятая меньше (${front.width}/${back.width})`)
  await h.set(ids.at(-1), 'opacity', 1)
  await h.set(group, 'lay.shift', 4)
  await h.snap('shift')
  ok(await color('shift', colors[4]), 'прокрутка 4 ставит пятую фигуру спереди')
  await h.set(group, 'lay.shift', 0)
  await h.keys(group, 'rotation', [[0, [0, 0, 0]], [30, [0, 90, 0]]])
  await h.snap('rotated', 30)
  await h.differs('ring', 'rotated', 'ключ поворота папки Y=90° поворачивает всю форму')
  await h.set(group, 'rotation', [18, 0, 0])
  await h.set(group, 'opacity', 0.85)
  await h.png('v3-a3-ring')
  await h.set(group, 'rotation', [0, 0, 0])
  await h.set(group, 'opacity', 1)

  section('Винт, сфера и экран')
  await choose('helix')
  await h.snap('helix')
  await h.differs('ring', 'helix', 'винт разносит карточки по высоте')
  await choose('sphere')
  await h.page.locator('[data-layout-orient]').selectOption('none')
  await h.snap('sphere')
  const sampled = await h.ev(colors => {
    const { data, W, H } = window.__snaps.sphere, found = new Set()
    for (let y = 0; y < 10; y++) for (let x = 0; x < 20; x++) {
      const p = ((H - 1 - Math.round((y + 0.5) * H / 10)) * W + Math.round((x + 0.5) * W / 20)) * 4
      const i = colors.findIndex(c => c.slice(0, 3).every((v, k) => Math.abs(data[p + k] - v * 255) <= 1))
      if (i >= 0) found.add(i)
    }
    return found.size
  }, colors)
  ok(sampled >= 5, `сфера: сетка 20×10 видит ${sampled} разных цветов`)

  await choose('grid')
  await h.set(group, 'position', [W / 2, H / 2, 0])
  await h.set(group, 'lay.cols', 4)
  await h.set(group, 'lay.gap', 100)
  await h.set(group, 'lay.gapY', 80)
  await h.snap('grid')
  await choose('screen')
  await h.set(group, 'lay.curve', 0)
  await h.snap('flat-screen')
  await h.same('grid', 'flat-screen', 'экран с изгибом 0 равен сетке A1')
  await h.set(group, 'lay.curve', 0.8)
  await h.page.locator('[data-layout-orient]').selectOption('radial')
  await h.snap('curved-screen')
  await h.differs('flat-screen', 'curved-screen', 'изгиб 0,8 загибает экран')
  await h.set(group, 'lay.curve', -0.6)
  await h.png('v3-a3-screen')

  section('Туннель')
  await choose('tunnel')
  const tunnel = await h.clip(group)
  await h.set(group, 'lay.radius', 360)
  await h.set(group, 'lay.perRing', 4)
  await h.set(group, 'lay.depthStep', 800)
  await h.set(group, 'lay.twist', 25)
  await h.page.locator('[data-layout-orient]').selectOption('none')
  await h.snap('tunnel')
  const near = await colorBox('tunnel', colors[0]), far = await colorBox('tunnel', colors[4])
  ok(tunnel.props['lay.depthStep'].v === 400 && tunnel.props.position.v[2] === 0 && near.height > far.height && far.height > 0,
    `туннель: исходный шаг 400 без сдвига папки, карточки уменьшаются вдаль (${near.height}/${far.height})`)
  await h.png('v3-a3-tunnel')
  ok(flatSelection && allForms && restored, `без папки: пять форм, экран 0 равен сетке с размерами 100/200/300, возврат к ряду: ${[flatSelection, allForms, restored].join('/')}${flatSelection ? '' : ` ${JSON.stringify({ flatDiff, gridPositions, screenPositions })}`}${restored ? '' : ` ${JSON.stringify(restoredPoses)}`}`)
  await h.stable(3)
  await h.reloadKeeps(0)
})
