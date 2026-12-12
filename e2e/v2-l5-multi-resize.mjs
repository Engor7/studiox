// L5: настоящая мышь, формулы общей рамки, разные виды слоёв и пространства родителей.
import path from 'node:path'
import { finish, fixtures, importFile, near, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const settle = () => page.waitForTimeout(340)
const canonical = v => Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])])) : v
const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b))
const state = () => ev(() => window.__editor.getState().clips)
const clip = async id => (await state()).find(c => c.id === id)
const write = (id, key, value) => ev(({ id, key, value }) => window.__keys.writeProp(id, key, value), { id, key, value })
const select = async ids => { await ev(ids => window.__editor.setState({ selection: ids }), ids); await settle() }
const reset = async () => {
  await ev(() => {
    const S = window.__editor
    window.__playback.pause()
    S.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, sectionOpen: {}, graphOpen: false, range: null,
      snapping: false, maskSel: null, fxEdit: null, lineEdit: null, lineTool: null, animPreview: null,
      overlay: { ...S.getState().overlay, enabled: true, guidesOn: false, gridOn: false, safeOn: false },
      space: { ...S.getState().space, mode: 'frame' }, stageView: { scale: null, ox: 0, oy: 0 } })
    S.getState().setProject({ width: 960, height: 540, fps: 30, fpsAuto: false, quality: 1, background: '#16171c', motionBlur: false, trailFrames: 0, guides: { x: [], y: [] } })
    window.__playback.seek(0)
    window.__history.resetHistory()
  })
  await settle()
}
const make = (id, values = {}, extra = {}, kind = 'Shape') => ev(({ id, values, extra, kind }) => {
  const S = window.__editor, p = S.getState().project
  const partial = { id, track: id, name: id, duration: 2, ...extra }
  const props = { position: [210, 150, 0], size: [120, 80, 0], radius: 0, strokeWidth: 0, fill: [0.9, 0.3, 0.45, 1], ...values }
  const c = ['Image', 'Video'].includes(kind)
    ? window.__project[`new${kind}Clip`](p, S.getState().assets[extra.assetId], 0, partial, props)
    : window.__project[`new${kind}Clip`](p, 0, partial, props)
  S.setState({ clips: [...S.getState().clips, c], selection: [id] })
}, { id, values, extra, kind })
const boxes = () => ev(() => {
  const s = window.__editor.getState(), c = window.__comp
  return Object.fromEntries(c.render({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, time: s.time, W: c.W, H: c.H, video: c => window.__playback.source(c) }).map(b => [b.id, {
    x0: Math.min(...b.quad.map(p => p[0])), x1: Math.max(...b.quad.map(p => p[0])), y0: Math.min(...b.quad.map(p => p[1])), y1: Math.max(...b.quad.map(p => p[1])),
    pivot: b.pivot, quad: b.quad,
  }]))
})
const union = (bs, ids = Object.keys(bs)) => ({ x0: Math.min(...ids.map(id => bs[id].x0)), y0: Math.min(...ids.map(id => bs[id].y0)), x1: Math.max(...ids.map(id => bs[id].x1)), y1: Math.max(...ids.map(id => bs[id].y1)) })
const mapped = (b, x, y, px, py) => ({ x0: px + (b.x0 - px) * x, x1: px + (b.x1 - px) * x, y0: py + (b.y0 - py) * y, y1: py + (b.y1 - py) * y })
const boundsEqual = (a, b) => ['x0', 'x1', 'y0', 'y1'].every(key => near(a[key], b[key], 0.5))
const frame = () => page.locator('[data-multi-resize-frame]')
const handle = (sx, sy) => page.locator(`[data-multi-resize-handle="${sx},${sy}"]`)
const drag = async (sx, sy, dx, dy, modifiers = [], held = false) => {
  const b = await handle(sx, sy).boundingBox(), r = await page.locator('[data-stage-input]').boundingBox(), k = r.width / 960
  for (const m of modifiers) await page.keyboard.down(m)
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width / 2 + dx * k, b.y + b.height / 2 + dy * k, { steps: 9 })
  if (!held) await page.mouse.up()
  for (const m of modifiers.toReversed()) await page.keyboard.up(m)
  await settle()
}
const hash = () => ev(async () => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', (await window.__frame.framePixels(0)).data))).join(','))
let photo, video
const scene = async () => {
  await reset()
  await make('a')
  await make('b', { position: [430, 260, 0], size: [100, 130, 0], fill: [0.3, 0.65, 0.95, 1] })
  await make('photo', { position: [650, 330, 0], scale: [0.15, 0.15, 1] }, { assetId: photo }, 'Image')
  await select(['a', 'b', 'photo'])
}

try {
await reset()
await shot('v2-l5-empty')
await importFile(page, path.resolve('e2e/fixtures/photo.jpg'), 1)
photo = (await state())[0].assetId
await importFile(page, fixtures().video, 2)
video = (await state()).find(c => c.kind === 'video').assetId

section('Общая рамка: пропорции, стороны, модификаторы')
await scene()
let before = await state(), bs = await boxes(), b = union(bs)
ok(await frame().count() === 1 && await page.locator('[data-multi-resize-handle]').count() === 8 && await page.locator('[data-selection-frame]').count() === 3, 'общая рамка и восемь ручек поверх трёх собственных рамок')
await shot('v2-l5-multiple')
await page.locator('[data-stage-editing-overlays]').screenshot({ path: path.join(OUT, 'v2-l5-handles-close.png') })
await ev(() => window.__history.resetHistory())
await drag(1, 1, (b.x1 - b.x0) * 0.5, (b.y1 - b.y0) * 0.5, [], true)
let after = await state(), out = await boxes()
ok(boundsEqual(union(out), mapped(b, 1.5, 1.5, b.x0, b.y0)), 'уголок +50%: общая рамка ×1,5, верхний левый угол стоит ±0,5 px')
ok(before.every(c => {
  const n = after.find(n => n.id === c.id), key = c.kind === 'shape' ? 'size' : 'scale'
  return [0, 1].every(i => near(n.props[key].v[i], c.props[key].v[i] * 1.5, c.kind === 'shape' ? 0.01 : 1e-5))
    && (c.kind !== 'shape' || same(c.props.scale, n.props.scale))
}), 'у фигур только Размер ×1,5; у настоящей фотографии Масштаб ×1,5')
ok(Object.keys(bs).every(id => boundsEqual(out[id], mapped(bs[id], 1.5, 1.5, b.x0, b.y0))), 'центры и края каждого слоя по формуле общей рамки ±0,5 px')
const readoutVisible = () => ev(() => {
  const el = document.querySelector('[data-multi-resize-size]'), b = el?.getBoundingClientRect(), win = el?.closest('[data-stage-window]').getBoundingClientRect()
  return b && win && b.left >= win.left + 7 && b.right <= win.right - 7 && b.top >= win.top + 7 && b.bottom <= win.bottom - 7
})
ok((await page.locator('[data-multi-resize-size]').textContent()).includes(`${Math.round((b.x1 - b.x0) * 1.5)} × ${Math.round((b.y1 - b.y0) * 1.5)}`)
  && await readoutVisible(), 'размер в пикселях кадра читается целиком, даже когда курсор ушёл под панель')
await shot('v2-l5-drag-size')
await page.mouse.up()
await settle()
await page.keyboard.press('Meta+KeyZ')
ok(same(await state(), before), 'одна отмена возвращает все слои после девяти pointermove')
await page.keyboard.press('Meta+Shift+KeyZ')
ok(same(await state(), after), 'один повтор возвращает весь жест')

for (const [sx, sy, x, y, modifiers, title] of [
  [1, 0, 1.4, 1, [], 'правая сторона +40%'], [0, -1, 1, 1.4, [], 'верхняя сторона +40%'],
  [-1, -1, 1.3, 1.3, [], 'верхний левый угол +30%'], [1, 1, 1.4, 0.8, ['Shift'], '⇧: ширина ×1,4, высота ×0,8'],
  [1, 1, 1.5, 1.5, ['Alt'], '⌥: пропорционально от центра'], [1, 0, 1.4, 1, ['Alt'], '⌥ + сторона: от центра по X'],
]) {
  await scene()
  bs = await boxes(); b = union(bs)
  const center = modifiers.includes('Alt'), px = center || !sx ? (b.x0 + b.x1) / 2 : sx > 0 ? b.x0 : b.x1, py = center || !sy ? (b.y0 + b.y1) / 2 : sy > 0 ? b.y0 : b.y1
  const dx = sx * (b.x1 - b.x0) * (x - 1) / (center ? 2 : 1), dy = sy * (b.y1 - b.y0) * (y - 1) / (center ? 2 : 1)
  await drag(sx, sy, dx, dy, modifiers)
  out = await boxes()
  ok(Object.keys(bs).every(id => boundsEqual(out[id], mapped(bs[id], x, y, px, py))), `${title}: рамки всех слоёв по формуле ±0,5 px`)
}

section('Поворот, родители, глубина, опорная точка')
for (const angle of [90, 30]) {
  await scene()
  await write('photo', 'rotation', [0, 0, angle]); await settle()
  bs = await boxes(); b = union(bs)
  await drag(1, 0, (b.x1 - b.x0) * 0.4, 0)
  const c = await clip('photo'); out = await boxes()
  const p = bs.photo.pivot
  ok(near(c.props.scale.v[angle === 90 ? 1 : 0], 0.21, 1e-5) && near(c.props.scale.v[angle === 90 ? 0 : 1], 0.15, 1e-5)
    && same(c.props.rotation.v, [0, 0, angle]) && near(out.photo.pivot[0], b.x0 + (p[0] - b.x0) * 1.4, 0.5) && near(out.photo.pivot[1], p[1], 0.5), `${angle}°: растёт ближайшая собственная ось, поворот сохраняется, опорная точка по формуле`)
  if (angle === 30) {
    await page.keyboard.press('Meta+KeyZ')
    // Отмена меняет стор сразу, рамка приходит с кадром Stage. Следующий жест берёт уже нарисованную ручку.
    await page.waitForFunction(b => {
      const frame = document.querySelector('[data-multi-resize-frame]'), k = document.querySelector('[data-stage-input]').getBoundingClientRect().width / 960
      if (!frame) return false
      const x = Number(frame.getAttribute('x')) / k, y = Number(frame.getAttribute('y')) / k
      const w = Number(frame.getAttribute('width')) / k, h = Number(frame.getAttribute('height')) / k
      return [x - b.x0, y - b.y0, x + w - b.x1, y + h - b.y1].every(d => Math.abs(d) <= 0.5)
    }, b)
    await drag(1, 1, (b.x1 - b.x0) * 0.5, (b.y1 - b.y0) * 0.5)
    ok(boundsEqual((await boxes()).photo, mapped(bs.photo, 1.5, 1.5, b.x0, b.y0)), '30°: пропорциональный жест точно масштабирует повёрнутый слой')
  }
}
await reset()
await make('g', { position: [280, 200, 0], rotation: [0, 0, 30] }, {}, 'Group')
await make('a', { position: [30, -20, 0] }, { parent: 'g' })
await make('n', { position: [590, 300, 0], scale: [-0.5, 0.5, 0.5] }, {}, 'Null')
await make('b', { position: [60, 40, 0] }, { link: 'n' })
await make('c', { position: [710, 370, 0] })
await select(['a', 'b', 'c'])
bs = await boxes(); b = union(bs, ['a', 'b', 'c'])
await drag(1, 1, (b.x1 - b.x0) * 0.5, (b.y1 - b.y0) * 0.5)
out = await boxes()
ok(['a', 'b', 'c'].every(id => boundsEqual(out[id], mapped(bs[id], 1.5, 1.5, b.x0, b.y0))), 'повёрнутая папка, Null −50% и свободный сосед: видимые рамки по одной формуле ±0,5 px')
await scene()
await write('a', 'position', [260, 170, -400]); await settle()
bs = await boxes(); b = union(bs)
await drag(1, 1, (b.x1 - b.x0) * 0.5, (b.y1 - b.y0) * 0.5)
ok(boundsEqual((await boxes()).a, mapped(bs.a, 1.5, 1.5, b.x0, b.y0)) && (await clip('a')).props.position.v[2] === -400, 'слой на Z=−400: тот же множитель, перспективный сдвиг, глубина прежняя')
await scene()
await write('a', 'anchor', [31, -22, 0]); await settle()
bs = await boxes(); b = union(bs)
await drag(1, 1, (b.x1 - b.x0) * 0.5, (b.y1 - b.y0) * 0.5)
ok(boundsEqual((await boxes()).a, mapped(bs.a, 1.5, 1.5, b.x0, b.y0)) && same((await clip('a')).props.anchor.v, [31, -22, 0]), 'смещённая опорная точка фигуры: геометрия по формуле, anchor сохраняется')
await scene()
await write('a', 'strokeWidth', 7); await write('a', 'radius', 18); await settle()
bs = await boxes(); b = union(bs)
await drag(1, 1, (b.x1 - b.x0) * 0.5, (b.y1 - b.y0) * 0.5)
const styled = await clip('a')
ok(styled.props.strokeWidth.v === 7 && styled.props.radius.v === 18 && same(styled.props.scale.v, [1, 1, 1])
  && boundsEqual((await boxes()).a, mapped(bs.a, 1.5, 1.5, b.x0, b.y0)), 'размер фигуры растёт, обводка 7 px и скругление 18 px сохраняются без растяжения')

section('Как настоящая папка, фильтрация и ключи')
const groupScene = async () => {
  await scene()
  // Сравниваем трансформы без разной дискретизации SDF: целые края после ×1,5 и цвета из 8-битной палитры.
  // 0,3·255 = 76,5 лежит ровно на границе округления; разные корзины растра дают там ±1 даже при равной геометрии.
  await write('b', 'size', [100, 132, 0])
  await write('a', 'fill', [230 / 255, 77 / 255, 115 / 255, 1])
  await write('b', 'fill', [77 / 255, 166 / 255, 242 / 255, 1])
  // Оба жеста должны дать ровно 50%: 1:1 исключает округление CSS-рамки до 1/64 px.
  const photoBox = (await boxes()).photo
  await write('photo', 'scale', [0.15, 80 / (photoBox.y1 - photoBox.y0) * 0.15, 1])
  await ev(() => window.__editor.setState({ stageView: { scale: 1, ox: 0, oy: 0 } }))
  await settle()
}
await groupScene()
bs = await boxes(); b = union(bs)
await drag(1, 1, (b.x1 - b.x0) * 0.5, (b.y1 - b.y0) * 0.5)
const multiHash = await hash()
ok(near((await clip('a')).props.size.v[0] / 120, 1.5, 1e-12), 'побайтовое сравнение: множитель общей рамки действительно 1,5 ±1e−12')
await groupScene()
const group = await ev(() => window.__groups.groupSelection())
// У прежнего жеста папки неподвижна опорная точка. Ставим её в тот же неподвижный угол.
await ev(({ group, b }) => {
  const c = window.__editor.getState().clips.find(c => c.id === group), p = c.props.position.v
  window.__keys.writeProp(group, 'anchor', [b.x0 - p[0], b.y0 - p[1], 0])
  window.__keys.writeProp(group, 'position', [b.x0, b.y0, 0])
}, { group, b })
await settle()
const gh = await page.locator('[data-selection-handle="2"]').boundingBox(), rect = await page.locator('[data-stage-input]').boundingBox(), kk = rect.width / 960
await page.mouse.move(gh.x + gh.width / 2, gh.y + gh.height / 2); await page.mouse.down()
await page.mouse.move(gh.x + gh.width / 2 + (b.x1 - b.x0) * 0.5 * kk, gh.y + gh.height / 2 + (b.y1 - b.y0) * 0.5 * kk, { steps: 9 })
await page.mouse.up(); await settle()
ok(near((await clip(group)).props.scale.v[0], 1.5, 1e-12) && await hash() === multiHash, 'оба жеста ровно +50%, без обводки: framePixels общей рамки и уголка настоящей папки совпадают до байта')

await scene()
await ev(() => {
  const S = window.__editor
  S.getState().updateClip('b', { locked: true })
  window.__keys.toggleAnim('a', 'size'); window.__keys.toggleAnim('a', 'position')
  window.__keys.toggleAnim('photo', 'scale'); window.__keys.toggleAnim('photo', 'position')
  window.__playback.seek(0.5)
})
await settle()
before = await state(); bs = await boxes(); b = union(bs, ['a', 'photo'])
await ev(() => window.__history.resetHistory())
await drag(1, 1, (b.x1 - b.x0) * 0.5, (b.y1 - b.y0) * 0.5)
after = await state()
ok(same(after.find(c => c.id === 'b'), before.find(c => c.id === 'b')) && ['a', 'photo'].every(id => {
  const c = after.find(c => c.id === id), key = id === 'a' ? 'size' : 'scale'
  return [key, 'position'].every(k => c.props[k].keys.some(k => k.f === 15))
}), 'заблокированный пропущен, у обоих остальных ключи размера/масштаба и позиции на кадре 15')
await page.keyboard.press('Meta+KeyZ')
ok(same(await state(), before), 'одна отмена возвращает ключи всех слоёв')
await select(['a', 'b'])
ok(await frame().count() === 0 && await page.locator('[data-size-handle]').count() === 8, 'после пропуска замка один слой: обычные ручки фигуры')
await scene()
const g2 = await ev(() => { window.__editor.setState({ selection: ['a', 'b'] }); return window.__groups.groupSelection() })
await select([g2, 'a', 'b', 'photo'])
bs = await boxes(); b = union(bs, [g2, 'photo']); before = await state()
await drag(1, 1, (b.x1 - b.x0) * 0.25, (b.y1 - b.y0) * 0.25)
after = await state(); out = await boxes()
ok(['a', 'b'].every(id => same(before.find(c => c.id === id), after.find(c => c.id === id))) && boundsEqual(out[g2], mapped(bs[g2], 1.25, 1.25, b.x0, b.y0)), 'выбранная папка с выбранными детьми: дети масштабируются ровно один раз через родителя')

await scene()
await ev(async () => {
  const m = await import('/src/lib/splitAxes.ts')
  m.toggleSelectedAxes('a', 'position'); m.toggleSelectedAxes('a', 'size')
  window.__keys.toggleAnim('a', 'position@x'); window.__keys.toggleAnim('a', 'size@x')
  window.__playback.seek(0.5)
})
await settle(); bs = await boxes(); b = union(bs)
await drag(1, 0, (b.x1 - b.x0) * 0.4, 0)
const split = await clip('a')
ok(split.props['position@x'].keys.some(k => k.f === 15) && split.props['size@x'].keys.some(k => k.f === 15)
  && split.props['position@y'].keys.length === 0 && split.props['size@y'].keys.length === 0 && boundsEqual((await boxes()).a, mapped(bs.a, 1.4, 1, b.x0, (b.y0 + b.y1) / 2)), 'разделённые векторы: ключи только изменённых X, геометрия по формуле')
ok(await ev(() => {
  const original = window.__editor.getState().clips.find(c => c.id === 'a'), copy = window.__project.cloneClip(original)
  const times = [0.25, 0.5, 1.25, 1.9], paths = ['position', 'size', 'scale']
  const expected = times.map(t => paths.map(p => window.__anim.valueAt(original, p, t, 30)))
  const id = window.__cuts.splitClip(original.id, 1), parts = window.__editor.getState().clips.filter(c => c.id === original.id || c.id === id)
  return id && copy.props['size@x'].keys[0].id !== original.props['size@x'].keys[0].id && times.every((t, i) => paths.every((p, j) => {
    const part = parts.find(c => t >= c.start && t < c.start + c.duration)
    return [copy, part].every(c => window.__anim.valueAt(c, p, t, 30).every((v, k) => Math.abs(v - expected[i][j][k]) < 1e-9))
  }))
}), 'разрез и копия после жеста: размер, позиция, масштаб и независимые ключи сохранены без скачка')

section('Прилипание и доступность')
for (const [target, mods, grid, label] of [[790, [], false, 'направляющая'], [480, [], false, 'центр кадра'], [960, [], false, 'край кадра'], [720, [], true, 'сетка'], [790, ['Meta'], false, '⌘ отключает']]) {
  await scene()
  await ev(({ target, grid }) => {
    const S = window.__editor
    S.setState({ snapping: true, overlay: { ...S.getState().overlay, guidesOn: true, gridOn: grid, kind: 'grid', columns: 4, rows: 4 } })
    S.getState().setProject({ guides: { x: grid ? [] : [target], y: [] } })
  }, { target, grid })
  bs = await boxes(); b = union(bs)
  await drag(1, 0, target - 3 - b.x1, 0, mods)
  ok(near(union(await boxes()).x1, target - (mods.length ? 3 : 0), 0.5), `${label}: правый край ${mods.length ? 'остаётся в 3 px от цели' : 'ровно на цели'} ±0,5 px`)
}
await scene()
await page.locator('[data-view-btn="free"]').click(); await settle()
const freeHidden = await frame().count() === 0
await page.locator('[data-view-btn="frame"]').click()
await ev(() => window.__editor.setState({ playing: true })); await settle()
const playingHidden = await frame().count() === 0
await ev(() => window.__editor.setState({ playing: false, fxEdit: { clipId: 'photo', effectId: 'test' } })); await settle()
const fxHidden = await frame().count() === 0
await ev(() => window.__editor.setState({ fxEdit: null, lineEdit: 'photo' })); await settle()
ok(freeHidden && playingHidden && fxHidden && await frame().count() === 0, 'рамка скрыта в свободном виде, при воспроизведении и правке эффекта/линии')

section('Другие слои, движение внутри, сохранение и экспорт')
await reset()
await make('text', { position: [230, 140, 0], textSize: 60 }, { text: 'StudioX' }, 'Text')
await make('line', { position: [470, 260, 0], scale: [0.2, 0.2, 1], strokeWidth: 12 }, {}, 'Line')
await make('video', { position: [680, 330, 0], scale: [0.2, 0.2, 1] }, { assetId: video }, 'Video')
await make('mask', { position: [600, 150, 0], scale: [0.2, 0.2, 1] }, {}, 'MaskLayer')
await make('null', {}, {}, 'Null')
await make('adjust', {}, {}, 'Adjust')
await ev(() => {
  const S = window.__editor, s = S.getState()
  window.__layerMasks.addMask('mask', 'ellipse', { w: 500, h: 300 })
  const light = window.__project.newLightClip(s.project, 0, 'ambient', { id: 'light', track: 'light' })
  const audio = window.__project.newAudioClip(s.project, s.clips.find(c => c.id === 'video'), { id: 'audio', track: 'audio' })
  S.setState({ clips: [...S.getState().clips, light, audio], maskSel: null })
})
await select(['text', 'line', 'video', 'mask', 'null', 'adjust', 'light', 'audio'])
bs = await boxes(); b = union(bs, ['text', 'line', 'video', 'mask']); before = await state()
await drag(1, 0, (b.x1 - b.x0) * 0.2, 0)
after = await state(); out = await boxes()
ok(['text', 'line', 'video', 'mask'].every(id => {
  const c = after.find(c => c.id === id), old = before.find(c => c.id === id)
  return near(c.props.scale.v[0], old.props.scale.v[0] * 1.2, 1e-5) && same(c.props.scale.v.slice(1), old.props.scale.v.slice(1)) && c.scaleLock === old.scaleLock
    && (id !== 'mask' || (same(c.masks, old.masks) && boundsEqual(out[id], mapped(bs[id], 1.2, 1, b.x0, (b.y0 + b.y1) / 2))))
}) && ['null', 'adjust', 'light', 'audio'].every(id => same(after.find(c => c.id === id), before.find(c => c.id === id))), 'текст, линия, видео и слой «Маска»: Масштаб по X без изменения замков/масок; Null, коррекция, свет и звук пропущены')
await shot('v2-l5-other-kinds')
await scene()
bs = await boxes(); b = union(bs)
const r = await page.locator('[data-stage-input]').boundingBox(), k = r.width / 960
// Пустое место внутри общей рамки, вдали от точек опоры отдельных слоёв.
await page.mouse.move(r.x + 340 * k, r.y + 180 * k); await page.mouse.down()
await page.mouse.move(r.x + 370 * k, r.y + 200 * k, { steps: 8 }); await page.mouse.up(); await settle()
out = await boxes()
ok(Object.keys(bs).every(id => boundsEqual(out[id], { x0: bs[id].x0 + 30, x1: bs[id].x1 + 30, y0: bs[id].y0 + 20, y1: bs[id].y1 + 20 })), 'перетаскивание пустого места внутри общей рамки двигает всё выделение на (30,20)')
await page.setViewportSize({ width: 1024, height: 700 })
await ev(() => window.__editor.setState({ stageView: { scale: 1, ox: -120, oy: -80 } })); await settle()
await shot('v2-l5-narrow-zoom')
await page.mouse.move(500, 300); await page.mouse.wheel(0, 300); await settle()
await shot('v2-l5-scrolled')
// Уголок виден при увеличении и сдвиге; затем захваченный курсор уходит за окно холста.
await ev(() => window.__editor.setState({ stageView: { scale: 1, ox: -120, oy: -80 } })); await settle()
bs = await boxes(); b = union(bs)
// При ширине инспектора 360 px прежний сдвиг −100 попадал в разделитель панелей.
ok(await handle(1, 1).evaluate(el => {
  const b = el.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2
  const win = el.closest('[data-stage-window]').getBoundingClientRect()
  return el.contains(document.elementFromPoint(x, y)) && x + 150 > win.right
}), 'мышь попадает в угол рамки, конец жеста за правой границей холста')
await drag(1, 1, 150, 100, [], true)
ok(await readoutVisible(), '1024×700, увеличенный и сдвинутый холст: размер целиком в видимом окне')
await shot('v2-l5-narrow-readout')
await page.mouse.up()
await page.setViewportSize({ width: 1512, height: 1100 })
await scene(); bs = await boxes(); b = union(bs)
await drag(1, 1, (b.x1 - b.x0) * 0.5, (b.y1 - b.y0) * 0.5)
const persisted = await state(), persistedHash = await hash()
await ev(async () => {
  const root = await navigator.storage.getDirectory(), dir = await root.getDirectoryHandle('l5-resize', { create: true })
  await window.__folder.saveTo(dir); await window.__folder.openFrom(dir)
  await window.__persist.flush()
})
await page.reload(); await page.waitForFunction(() => !!window.__editor && window.__editor.getState().clips.length === 3); await settle()
ok(same(await state(), persisted) && await hash() === persistedHash, 'настоящая папка OPFS, автосохранение и перезагрузка: данные и кадр до байта')
const exported = await ev(async () => {
  const S = window.__editor
  S.setState({ clips: S.getState().clips.map(c => ({ ...c, duration: 0.1 })) })
  const frames = [0, 1, 2], expected = new Map(), got = new Map()
  for (const f of frames) expected.set(f, (await window.__frame.framePixels(f)).data)
  const proto = Object.getPrototypeOf(window.__comp), original = proto.render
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
    const s = S.getState(), result = await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', onProgress: () => {} }).promise
    return !!result.blob?.size && frames.every(f => got.has(f) && expected.get(f).every((v, i) => got.get(f)[i] === v))
  } finally { proto.render = original }
})
ok(exported, 'три кадра настоящего MP4 до кодирования равны превью до байта')
ok(errors.length === 0, 'нет ошибок в консоли')
} finally { await app.close(); finish() }
