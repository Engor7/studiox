// L4: точные края рамки и пиксели, вложенность, перспектива, ключи и настоящая мышь.
import path from 'node:path'
import { finish, importFile, near, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const settle = () => page.waitForTimeout(340)
const reset = async (size = [1080, 1920]) => {
  await ev(size => {
    const S = window.__editor
    window.__playback.pause()
    S.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, graphOpen: false, range: null, snapping: false, alignReference: null, space: { ...S.getState().space, mode: 'frame' }, stageView: { scale: null, ox: 0, oy: 0 } })
    S.getState().setProject({ width: size[0], height: size[1], fps: 30, fpsAuto: false, quality: 1, background: '#000000', motionBlur: false, trailFrames: 0 })
    window.__playback.seek(0)
    window.__history.resetHistory()
  }, size)
  await settle()
}
const make = (id, values = {}, extra = {}, kind = 'Shape') => ev(({ id, values, extra, kind }) => {
  const S = window.__editor, p = S.getState().project
  const partial = { id, track: id, name: id, duration: 2, ...extra }
  const props = { position: [377, 649, 0], size: [200, 100, 0], radius: 0, fill: [1, 1, 1, 1], ...values }
  const c = kind === 'Light' ? window.__project.newLightClip(p, 0, 'ambient', partial, props) : window.__project[`new${kind}Clip`](p, 0, partial, props)
  S.setState({ clips: [...S.getState().clips, c], selection: [id] })
  return id
}, { id, values, extra, kind })
const select = async ids => { await ev(ids => window.__editor.setState({ selection: ids }), ids); await settle() }
const state = () => ev(() => window.__editor.getState().clips)
const clip = async id => (await state()).find(c => c.id === id)
const click = async command => { await page.locator(`[data-align="${command}"]`).click(); await settle() }
// «Относительно» — вкладки во всю ширину (2026-12-05): выбранная — aria-pressed
const ref = async value => { await page.locator(`[data-align-reference] [data-value="${value}"]`).click(); await settle() }
const refValue = () => page.locator('[data-align-reference] [aria-pressed="true"]').getAttribute('data-value')
const write = async (id, key, value) => { await ev(({ id, key, value }) => window.__keys.writeProp(id, key, value), { id, key, value }); await settle() }
const boxes = () => ev(() => {
  const s = window.__editor.getState(), c = window.__comp
  const result = c.render({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, time: s.time, W: c.W, H: c.H, video: () => null })
  return Object.fromEntries(result.map(b => [b.id, {
    x0: Math.min(...b.quad.map(p => p[0])), x1: Math.max(...b.quad.map(p => p[0])),
    y0: Math.min(...b.quad.map(p => p[1])), y1: Math.max(...b.quad.map(p => p[1])),
  }]))
})
const center = (b, axis) => (b[`${axis}0`] + b[`${axis}1`]) / 2
const pixelBounds = () => ev(async () => {
  const { data, W, H } = await window.__frame.framePixels(0)
  let x0 = W, x1 = -1, y0 = H, y1 = -1
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (data[((H - 1 - y) * W + x) * 4] < 128) continue
    x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1)
    y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1)
  }
  return { x0, x1, y0, y1 }
})
// reviveClip восстанавливает поля в порядке реестра; сравниваем все данные, а не порядок полей.
const canonical = v => Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])])) : v
const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))

try {
section('Шесть кнопок: кадр 1080 × 1920, рамка и непрозрачные пиксели')
await reset()
await shot('v2-l4-empty')
await make('Один слой')
await settle()
ok(await refValue() === 'frame' && await page.locator('[data-align="distributeX"]').isDisabled(), 'один слой: по кадру, распределение недоступно')
await shot('v2-l4-single')
await page.locator('[data-align-panel]').screenshot({ path: path.join(OUT, 'v2-l4-panel-close.png') })
const expected = {
  left: [0, 599, 200, 699], centerX: [440, 599, 640, 699], right: [880, 599, 1080, 699],
  top: [277, 0, 477, 100], centerY: [277, 910, 477, 1010], bottom: [277, 1820, 477, 1920],
}
for (const [command, wanted] of Object.entries(expected)) {
  await write('Один слой', 'position', [377, 649, 0])
  await click(command)
  const b = (await boxes())['Один слой'], pixels = await pixelBounds()
  ok(['x0', 'y0', 'x1', 'y1'].every((key, i) => near(b[key], wanted[i], 0.5) && near(pixels[key], wanted[i], 0.5)), `${command}: ClipBox и пиксели ${JSON.stringify(pixels)} равны ${wanted} ±0,5 px`)
}
ok((await clip('Один слой')).props.position.keys.length === 0, 'без секундомера ключей не появляется')
await write('Один слой', 'position', [377, 649, 0])
await write('Один слой', 'rotation', [0, 0, 30])
await click('left')
let b = (await boxes())['Один слой']
ok(near(b.x0, 0, 0.5) && near(b.x1, 200 * Math.cos(Math.PI / 6) + 100 * Math.sin(Math.PI / 6), 0.5), 'поворот 30°: описанная рамка у края, ширина по формуле')
await ev(() => {
  const id = window.__layerMasks.addMask('Один слой', 'rect', { w: 200, h: 100 })
  window.__keys.writeProp('Один слой', `mask:${id}.size`, [40, 20, 0])
  window.__keys.writeProp('Один слой', `mask:${id}.center`, [40, 0, 0])
  window.__editor.setState({ maskSel: null })
})
await write('Один слой', 'position', [377, 649, 0])
await click('left')
ok(near((await boxes())['Один слой'].x0, 0, 0.5) && (await pixelBounds()).x0 > 100, 'своя маска: выравнивается исходная рамка слоя, видимый вырез остаётся внутри')

await reset()
await make('Текст', { textSize: 100 }, { text: 'StudioX', font: 'inter' }, 'Text')
await settle()
await click('right')
b = (await boxes())['Текст']
ok(near(b.x1, 1080, 0.5) && b.x1 - b.x0 > 100, 'текст выравнивается по рамке букв')

section('Выделение и равные промежутки')
const shapes = async () => {
  await reset([1080, 700])
  for (const [i, x, y, w, h] of [[0, 130, 100, 80, 60], [1, 400, 250, 160, 100], [2, 680, 440, 110, 80], [3, 950, 600, 190, 140]]) {
    await make(`c${i}`, { position: [x, y, 0], size: [w, h, 0], fill: [[0.95, 0.3, 0.4, 1], [0.3, 0.5, 0.95, 1], [0.3, 0.8, 0.5, 1], [0.95, 0.7, 0.3, 1]][i] })
  }
  await select(['c0', 'c1', 'c2', 'c3'])
}
await shapes()
ok(await refValue() === 'selection', 'несколько слоёв: по умолчанию относительно выделения')
await shot('v2-l4-multiple')
// Крайние иконки ровно по подписи «Относительно» и по правому краю вкладок; при наведении подложки нет — светлеет иконка
await page.locator('[data-align="top"]').hover()
const edges = await ev(() => {
  const paths = [...document.querySelectorAll('[data-align-panel] svg path')], half = 1.75 / 2 * 16 / 24
  const label = document.querySelector('[data-section="Выравнивание"] [data-field-row="Относительно"] [data-prop-label]').getBoundingClientRect()
  const tabs = document.querySelector('[data-align-reference] > div').getBoundingClientRect()
  const hover = getComputedStyle(document.querySelector('[data-align="top"]')).backgroundColor
  return { left: paths[0].getBoundingClientRect().left - half - label.left, right: paths.at(-1).getBoundingClientRect().right + half - tabs.right, hover }
})
ok(Math.abs(edges.left) <= 1 && Math.abs(edges.right) <= 1 && /rgba\(0, 0, 0, 0\)|transparent/.test(edges.hover), `иконки ровно по краям строки «Относительно», наведение без подложки: ${JSON.stringify(edges)}`)
await page.mouse.move(5, 5)
await page.locator('[data-align-panel]').screenshot({ path: path.join(OUT, 'v2-l4-multiple-close.png') })
await select(['c0', 'c1', 'c2'])
await click('left')
let bs = await boxes()
ok(['c0', 'c1', 'c2'].every(id => near(bs[id].x0, 90, 0.5)), 'левые края трёх разных фигур совпали с исходным x=90')
await shapes()
await select(['c0', 'c1', 'c2'])
const beforeCenter = (90 + 735) / 2
await click('centerX')
bs = await boxes()
ok(['c0', 'c1', 'c2'].every(id => near(center(bs[id], 'x'), beforeCenter, 0.5)), 'центры трёх фигур в центре общей исходной рамки')
for (const axis of ['x', 'y']) {
  await shapes()
  await ref('frame')
  const before = await boxes()
  await click(axis === 'x' ? 'distributeX' : 'distributeY')
  bs = await boxes()
  const gaps = [0, 1, 2].map(i => bs[`c${i + 1}`][`${axis}0`] - bs[`c${i}`][`${axis}1`])
  const gap = (before.c3[`${axis}0`] - before.c0[`${axis}1`] - ['c1', 'c2'].reduce((sum, id) => sum + before[id][`${axis}1`] - before[id][`${axis}0`], 0)) / 3
  ok(gaps.every(g => near(g, gap, 0.5)) && same(bs.c0, before.c0) && same(bs.c3, before.c3), `${axis}: промежутки ${gaps.join(', ')} = ${gap} ±0,5 px, крайние стоят; выбор «Кадр» не меняет опору`)
}

section('Папка, Null и цепочка родителей')
await reset([1080, 700])
await make('g', { position: [540, 350, 0], rotation: [0, 0, 20] }, {}, 'Group')
await make('a', { position: [-190, -70, 0] }, { parent: 'g' })
await make('z', { position: [210, 110, 0], size: [310, 130, 0] }, { parent: 'g' })
await select(['a'])
await ref('folder')
let before = await boxes()
await page.locator('[data-align-reference] [data-value="folder"]').hover()
await shot('v2-l4-relative-list')
await click('centerX')
bs = await boxes()
const folderX = near(center(bs.a, 'x'), center(before.g, 'x'), 0.5)
before = bs
await click('centerY')
bs = await boxes()
ok(folderX && near(center(bs.a, 'y'), center(before.g, 'y'), 0.5), 'папка со сдвигом и поворотом 20°: обе команды ставят центр слоя в исходный центр папки')
await reset([1080, 700])
await make('n', { position: [500, 350, 0], scale: [2, 2, 2] }, {}, 'Null')
await make('a', { position: [50, -30, 0] }, { link: 'n' })
await settle()
await click('left')
ok(near((await boxes()).a.x0, 0, 0.5), 'Null с масштабом 200%: видимый левый край точно у края кадра')
await make('g', { position: [100, 80, 0], rotation: [17, -12, 25], scale: [-1.2, 0.8, 1.1] }, { link: 'n' }, 'Group')
await ev(() => { const s = window.__editor.getState(); s.updateClip('a', { parent: 'g', link: null }) })
await select(['a'])
await click('right')
ok(near((await boxes()).a.x1, 1080, 0.5), 'цепочка Null → повёрнутая папка с отрицательным масштабом: край ±0,5 px')

section('Перспектива')
await reset()
await make('3D', { position: [377, 649, -500] })
await settle()
await click('left')
ok(near((await boxes())['3D'].x0, 0, 0.5) && near((await clip('3D')).props.position.v[2], -500), '3D, Z=−500: край у x=0, мировая глубина сохранена')
await write('3D', 'rotation', [24, 38, 12])
await click('right')
ok(near((await boxes())['3D'].x1, 1080, 0.5), 'наклонённый 3D: правый край точно у края кадра')
await click('centerX')
ok(near(center((await boxes())['3D'], 'x'), 540, 0.5), 'наклонённый 3D: центр рамки в центре кадра')
await reset([1080, 700])
await make('g', { position: [430, 330, -350], rotation: [20, 30, 12] }, {}, 'Group')
await make('a', { position: [-130, -40, -100] }, { parent: 'g' })
await make('z', { position: [160, 90, 80] }, { parent: 'g' })
await select(['g'])
await click('left')
ok(near((await boxes()).g.x0, 0, 0.5), '3D-папка с разной глубиной детей: та же видимая рамка у края')

section('Ключи, отмена, блокировка и разделённые оси')
await shapes()
await ev(() => { window.__keys.toggleAnim('c1', 'position'); window.__playback.seek(1); window.__history.resetHistory() })
await settle()
const snap = await state()
await ref('frame')
await click('top')
const animated = await clip('c1')
ok(animated.props.position.keys.length === 2 && animated.props.position.keys.some(k => k.f === 30 && near(k.v[1], 50, 0.5)), 'секундомер: новый ключ позиции на плейхеде, кадр 30')
await page.keyboard.press('Meta+KeyZ')
ok(same(await state(), snap), 'одна ⌘Z возвращает все четыре слоя и ключи')
await page.keyboard.press('Meta+Shift+KeyZ')
ok((await state()).every(c => c.props.position.keys.length ? c.props.position.keys.some(k => k.f === 30) : near(c.props.position.v[1], c.props.size.v[1] / 2, 0.5)), 'один повтор возвращает всё выравнивание')
await shapes()
await ev(() => window.__editor.getState().updateClip('c1', { locked: true }))
const locked = await clip('c1')
await ref('frame')
await click('left')
ok(same(await clip('c1'), locked) && near((await boxes()).c0.x0, 0, 0.5), 'заблокированный слой пропущен, остальные выровнены')
await reset([1080, 700])
await make('g', { position: [500, 330, 0], rotation: [0, 0, 20] }, {}, 'Group')
await make('a', { position: [-150, 0, 0] }, { parent: 'g' })
await make('z', { position: [150, 0, 0] }, { parent: 'g' })
await select(['g', 'a'])
const parentDefault = await refValue() === 'selection'
await ref('frame')
const child = await clip('a')
await click('left')
ok(parentDefault && same(await clip('a'), child) && near((await boxes()).g.x0, 0, 0.5), 'выделены папка и ребёнок: опора по умолчанию «Выделение»; по кадру ребёнок едет только с родителем')
await reset([1080, 700])
await make('split')
await ev(async () => {
  const { splitProp } = await import('/src/lib/splitAxes.ts')
  const S = window.__editor
  S.setState({ clips: S.getState().clips.map(c => splitProp(c, 'position')) })
  window.__keys.toggleAnim('split', 'position@x')
  window.__playback.seek(1)
})
await settle()
await click('left')
const split = await clip('split')
ok(split.props['position@x'].keys.some(k => k.f === 30 && near(k.v, 100, 0.5)) && split.props['position@y'].keys.length === 0 && near((await boxes()).split.x0, 0, 0.5), 'K2: ключ только у изменённой оси X, своя Y сохранена')
ok(await ev(() => {
  const s = window.__editor.getState(), original = s.clips[0], times = [0.5, 1, 1.5, 1.9]
  const expected = times.map(t => window.__anim.valueAt(original, 'position', t, 30))
  const copy = window.__project.cloneClip(original)
  const id = window.__cuts.splitClip(original.id, 1.5), parts = window.__editor.getState().clips
  return id && copy.props.position.split && copy.props['position@x'].keys[0].id !== original.props['position@x'].keys[0].id
    && times.every((t, i) => {
      const c = parts.find(c => t >= c.start && t < c.start + c.duration)
      return window.__anim.valueAt(c, 'position', t, 30).every((v, j) => Math.abs(v - expected[i][j]) < 1e-9)
    })
}), 'разрез и копия выровненного слоя: позиция и независимые ключи оси сохранены без скачка')
await reset([1080, 700])
await make('Хаос')
await ev(async () => {
  const { addBehavior } = await import('/src/lib/behaviorActions.ts')
  addBehavior('Хаос', 'position', 'wiggle')
  window.__playback.seek(1)
})
await settle()
const behavior = (await clip('Хаос')).props.position.behaviors
await click('left')
ok(near((await boxes())['Хаос'].x0, 0, 0.5) && same((await clip('Хаос')).props.position.behaviors, behavior), 'позиция с Хаосом: край на плейхеде точный, поведение сохраняется')

section('Доступность и состояние интерфейса')
await reset([1080, 700])
let noFramesDisabled = true
for (const kind of ['Null', 'Adjust', 'Light', 'Sound']) {
  if (kind === 'Sound') {
    await ev(() => {
      const s = window.__editor.getState(), a = { id: 'audio', kind: 'audio', name: 'Звук', duration: 2 }
      const c = window.__project.newSoundClip(s.project, a, 0, { id: 'Sound', track: 'Sound' })
      window.__editor.setState({ clips: [...s.clips, c], selection: ['Sound'] })
    })
  } else await make(kind, {}, {}, kind)
  await settle()
  const disabled = await page.locator('[data-align-panel] [data-align]').evaluateAll(bs => bs.every(b => b.disabled))
  noFramesDisabled &&= disabled
}
ok(noFramesDisabled, 'Null, корректирующий слой, свет и звук: у слоёв без рамки все кнопки неактивны')
await make('a')
await select(['Null', 'Adjust', 'Light', 'Sound', 'a'])
await ref('frame')
const withoutFrame = (await state()).filter(c => c.id !== 'a')
await click('left')
ok(same((await state()).filter(c => c.id !== 'a'), withoutFrame) && near((await boxes()).a.x0, 0, 0.5), 'смешанное выделение: слои без рамки пропущены')
await page.locator('[data-view-btn="free"]').click()
await settle()
ok(await page.locator('[data-align-panel] [data-align]').evaluateAll(bs => bs.every(b => b.disabled && b.title.includes('В виде «Камера»'))), 'свободный вид: все кнопки неактивны, причина в русской подсказке')
await shot('v2-l4-free-disabled')
await page.locator('[data-view-btn="frame"]').click()
await shapes()
await ref('frame')
await ev(() => window.__history.resetHistory())
await click('top')
await page.keyboard.press('Meta+KeyZ')
await select(['c0'])
await select(['c0', 'c1', 'c2'])
ok(await refValue() === 'frame' && await page.locator('[data-align-panel] [data-align]').evaluateAll(bs => bs.length === 8 && bs.every(b => /[А-Яа-я]/.test(b.title))), 'выбор «Относительно» пережил смену выделения и отмену; восемь русских подсказок')
await select(['c0', 'c1'])
ok(await page.locator('[data-align="distributeX"]').isDisabled() && await page.locator('[data-align-reference] [data-value="folder"]').isDisabled(), 'два слоя: распределение неактивно; без общего родителя «Папка» недоступна')
await page.setViewportSize({ width: 1024, height: 700 })
await ev(() => window.__editor.setState({ stageView: { scale: 1, ox: 0, oy: 0 } }))
await settle()
await shot('v2-l4-narrow-zoom')
ok(await page.locator('[data-align-panel]').evaluate(el => {
  const r = el.getBoundingClientRect()
  return [...el.querySelectorAll('button,select')].every(b => { const q = b.getBoundingClientRect(); return q.left >= r.left && q.right <= r.right && q.top >= r.top && q.bottom <= r.bottom })
}), '1024 × 700 и увеличенный холст: вся строка помещается в панели')
await page.mouse.move(950, 500)
await page.mouse.wheel(0, 460)
await settle()
await shot('v2-l4-scrolled')
await page.setViewportSize({ width: 1512, height: 1100 })

section('Фото, сохранение и настоящий экспорт')
await reset([960, 540])
await importFile(page, path.resolve('e2e/fixtures/photo.jpg'), 1)
const photo = (await state())[0].id
await write(photo, 'scale', [0.28, 0.28, 1])
await write(photo, 'position', [380, 230, 0])
await shot('v2-l4-photo-before')
await click('right')
await click('bottom')
await shot('v2-l4-photo-after')
const persisted = await state()
await ev(async () => {
  const root = await navigator.storage.getDirectory(), dir = await root.getDirectoryHandle('l4-align', { create: true })
  await window.__folder.saveTo(dir)
  await window.__folder.openFrom(dir)
})
await ev(async () => { await window.__persist.flush() })
await page.reload()
await page.waitForFunction(() => !!window.__editor && window.__editor.getState().clips.length === 1)
await settle()
ok(same(await state(), persisted) && near((await boxes())[photo].x1, 960, 0.5) && near((await boxes())[photo].y1, 540, 0.5), 'настоящая папка OPFS, автосохранение и перезагрузка сохраняют выравнивание фото')
const exported = await ev(async () => {
  const S = window.__editor
  S.setState({ clips: S.getState().clips.map(c => ({ ...c, duration: 0.1 })) })
  const frames = [0, 1, 2], expected = new Map()
  for (const f of frames) expected.set(f, (await window.__frame.framePixels(f)).data)
  const proto = Object.getPrototypeOf(window.__comp), original = proto.render, got = new Map()
  proto.render = function(sc) {
    const r = original.call(this, sc), f = Math.round(sc.time * 30)
    if (this !== window.__comp && frames.includes(f)) {
      const gl = this.gl, a = new Uint8Array(sc.W * sc.H * 4)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, a)
      this.three.resetState(); got.set(f, a)
    }
    return r
  }
  try {
    const s = S.getState()
    const result = await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', onProgress: () => {} }).promise
    return !!result.blob?.size && frames.every(f => got.has(f) && expected.get(f).every((v, i) => got.get(f)[i] === v))
  } finally { proto.render = original }
})
ok(exported, 'три кадра настоящего MP4 до кодирования совпали с превью до байта')
ok(errors.length === 0, 'нет ошибок в консоли')
} finally { await app.close(); finish() }
