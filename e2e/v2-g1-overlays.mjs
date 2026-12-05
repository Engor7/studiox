// G1: геометрия в CSS-пикселях, настоящие жесты, сохранение, приоритет инструментов и кадры до байта.
import path from 'node:path'
import fs from 'node:fs'
import { exportFrame, exportTo, finish, FIX, importFile, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 120) => page.waitForTimeout(ms)
const set = patch => ev(patch => { const S = window.__editor; S.setState({ overlay: { ...S.getState().overlay, ...patch } }) }, patch)
const guides = () => ev(() => window.__editor.getState().project.guides)
const stage = () => page.locator('[data-stage-input]').boundingBox()
const win = () => page.locator('[data-stage-window]').boundingBox()
const settings = () => ev(() => window.__editor.getState().overlay)
const ready = () => page.waitForFunction(() => !!window.__editor && !!window.__comp && !!document.querySelector('[data-stage-input]'))
const menu = async () => { if (!await page.locator('[data-overlay-menu]').count()) await page.locator('[data-overlay-button]').click({ button: 'right' }) }
const closeMenu = async () => { if (await page.locator('[data-overlay-menu]').count()) await page.keyboard.press('Escape') }
const field = async (selector, value) => {
  await page.locator(`${selector} [data-numfield]`).click()
  await page.locator(`${selector} input`).fill(String(value))
  await page.locator(`${selector} input`).press('Enter')
}
const geo = (fn, arg) => ev(async ({ fn, arg }) => {
  const url = performance.getEntriesByType('resource').map(e => e.name).find(n => n.includes('/src/lib/overlays.ts')) ?? '/src/lib/overlays.ts'
  return new Function('m', 'arg', `return (${fn})(m,arg)`)(await import(url), arg)
}, { fn: fn.toString(), arg })
const reset = async (size = [1080, 1920], photo = false) => {
  await closeMenu()
  await ev(size => {
    window.__playback.pause()
    const S = window.__editor
    S.setState({ clips: [], subjects: [], selection: [], keySelection: new Set(), rowView: {}, graphOpen: false, maskSel: null, fxEdit: null, lineTool: null, lineEdit: null, animPreview: null, fxPreview: null, stageHand: false, stageView: { scale: null, ox: 0, oy: 0 }, space: { ...S.getState().space, mode: 'frame' }, snapping: true })
    S.getState().setProject({ width: size[0], height: size[1], quality: 1, fps: 30, background: '#151d2b', motionBlur: false, guides: { x: [], y: [] } })
    const c = window.__project.newShapeClip(S.getState().project, 0, { duration: 1 }, { position: [size[0] / 2, size[1] / 2, 0], size: [200, 200, 0], fill: [0.8, 0.2, 0.4, 1] })
    S.getState().addClip(c); S.getState().setSelection([])
    window.__playback.seek(0)
  }, size)
  if (photo) {
    await importFile(page, path.join(FIX, 'photo.jpg'), 2)
    await ev(() => {
      const S = window.__editor, s = S.getState(), c = s.clips.at(-1), a = s.assets[c.assetId], p = s.project
      const cover = Math.max(p.width / a.width, p.height / a.height) / Math.min(p.width / a.width, p.height / a.height)
      S.getState().updateClip(c.id, { duration: 1, props: { ...c.props, scale: { v: [cover, cover, 1], keys: [] } } })
      S.getState().setSelection([])
    })
  }
  await set({ enabled: true, gridOn: false, guidesOn: false, safeOn: false, kind: 'thirds', rotation: 0, reflected: false, columns: 4, rows: 4, gridColor: [1, 1, 1, 0.35], gridWidth: 1, guideColor: [76 / 255, 201 / 255, 240 / 255, 0.85], guideWidth: 1, zone: 'all' })
  await wait(180)
  await ev(() => window.__history.resetHistory())
}
const dragMouse = async (from, to, mod = false) => {
  if (mod) await page.keyboard.down('Meta')
  await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(...to, { steps: 12 }); await page.mouse.up()
  if (mod) await page.keyboard.up('Meta')
  await wait()
}

section('Геометрия сеток в настоящем DOM при вписывании, 100% и 300% со сдвигом')
await reset()
await set({ gridOn: true })
for (const view of [null, { scale: 0.5, ox: 0, oy: 0 }, { scale: 1.5, ox: 157, oy: -113 }]) {
  await ev(view => window.__editor.setState({ stageView: view ?? { scale: null, ox: 0, oy: 0 } }), view)
  for (const kind of ['thirds', 'golden', 'grid']) {
    await set({ kind, columns: 5, rows: 3 }); await wait()
    const g = (1 + Math.sqrt(5)) / 2
    const xs = kind === 'thirds' ? [1 / 3, 2 / 3] : kind === 'golden' ? [1 / g ** 2, 1 / g] : [0.2, 0.4, 0.6, 0.8]
    const ys = kind === 'thirds' ? [1 / 3, 2 / 3] : kind === 'golden' ? [1 / g ** 2, 1 / g] : [1 / 3, 2 / 3]
    const r = await stage()
    const lines = await ev(() => [...document.querySelectorAll('[data-overlay-lines="grid"] line')].map(l => {
      const m = l.getScreenCTM(), p = new DOMPoint(Number(l.getAttribute('x1')), Number(l.getAttribute('y1'))).matrixTransform(m)
      return [p.x, p.y]
    }))
    ok(lines.length === xs.length + ys.length && xs.every((x, i) => Math.abs(lines[i][0] - (r.x + x * r.width)) <= 0.5) && ys.every((y, i) => Math.abs(lines[xs.length + i][1] - (r.y + y * r.height)) <= 0.5), `${kind}, масштаб ${view?.scale ?? 'вписать'}: координаты от настоящего прямоугольника кадра ±0,5 CSS px`)
  }
}
await ev(() => window.__editor.setState({ stageView: { scale: null, ox: 0, oy: 0 } }))
const math = await geo(m => {
  const o = { ...m.DEFAULT_OVERLAY, kind: 'triangles' }, a = m.gridGeometry(800, 450, o).lines
  const dot = l => (l[2] - l[0]) * 800 + (l[3] - l[1]) * 450
  const d = m.gridGeometry(800, 450, { ...o, kind: 'diagonals' }).lines
  return { perpendicular: a.slice(1).every(l => Math.abs(dot(l)) < 1e-6), diagonals: d.every(l => Math.abs(Math.abs(l[2] - l[0]) - Math.abs(l[3] - l[1])) < 1e-9), center: m.gridGeometry(800, 450, { ...o, kind: 'center' }).lines }
})
ok(math.perpendicular && math.diagonals && math.center[0][2] - math.center[0][0] === 24, 'треугольники перпендикулярны диагонали; диагонали 45°; перекрестие 24 CSS px')
let spiralBad = []
for (let rotation = 0; rotation < 4; rotation++) for (const reflected of [false, true]) {
  await set({ kind: 'spiral', rotation, reflected }); await wait(50)
  const result = await ev(({ rotation, reflected }) => {
    const path = document.querySelector('[data-grid-spiral]'), s = document.querySelector('[data-stage-input]').getBoundingClientRect(), w = s.width, h = s.height
    const phi = (1 + Math.sqrt(5)) / 2, W = rotation % 2 ? h : w, H = rotation % 2 ? w : h
    const rw = Math.min(W, H * phi), rh = rw / phi
    let x = (W - rw) / 2, y = (H + rh) / 2
    if (reflected) x = W - x
    const expected = rotation === 0 ? [x, y] : rotation === 1 ? [w - y, x] : rotation === 2 ? [w - x, h - y] : [y, h - x]
    const p = path.getPointAtLength(0), length = path.getTotalLength()
    let inside = true
    for (let i = 0; i <= 500; i++) { const q = path.getPointAtLength(length * i / 500); if (q.x < -0.01 || q.y < -0.01 || q.x > w + 0.01 || q.y > h + 0.01) inside = false }
    return inside && Math.hypot(p.x - expected[0], p.y - expected[1]) < 0.01
  }, { rotation, reflected })
  if (!result) spiralBad.push(`${rotation}/${reflected}`)
}
ok(!spiralBad.length, `спираль: восемь положений, начало в углу вписанного золотого прямоугольника, весь путь внутри кадра ${spiralBad}`)

section('Окно: миниатюры, цвет с альфой и экранная толщина')
await menu()
await page.locator('[data-grid-kind="grid"]').click()
await field('[data-overlay-columns]', 5); await field('[data-overlay-rows]', 3)
await field('[data-overlay-width="grid"]', 2.5)
await field('[data-overlay-color="grid"] [data-color-alpha]', 60)
await page.locator('[data-overlay-color="grid"] [data-color-trigger]').click()
const hex = page.locator('[data-color-popover] input').last()
// Поле HEX находится по data-атрибуту общего окна, без системной палитры.
const hexInput = page.locator('[data-color-popover] input[type="text"]')
await (await hexInput.count() ? hexInput.first() : hex).fill('#ff8000')
await (await hexInput.count() ? hexInput.first() : hex).press('Enter')
await page.keyboard.press('Escape')
await shot('v2-g1-menu-grid')
const style = await ev(() => { const g = document.querySelector('[data-overlay-lines="grid"]'), h = document.querySelector('[data-overlay-halo="grid"]'); return [g.getAttribute('stroke'), +g.getAttribute('stroke-opacity'), +g.getAttribute('stroke-width'), +h.getAttribute('stroke-width'), +h.getAttribute('stroke-opacity')] })
ok(style[0] === 'rgb(255,128,0)' && style[1] === 0.6 && style[2] === 2.5 && style[3] === 3.5 && Math.abs(style[4] - 0.2) < 1e-12, `цвет, альфа и толщина из окна, чёрный ореол +1 px и треть альфы: ${style}`)
ok((await settings()).columns === 5 && (await settings()).rows === 3, 'колонки и строки меняются настоящими полями')
await page.locator('[data-overlay-section="guides"] [role="switch"]').click()
await field('[data-overlay-width="guides"]', 1.5)
await field('[data-overlay-color="guides"] [data-color-alpha]', 45)
await ev(() => window.__editor.getState().setProject({ guides: { x: [300], y: [] } }))
const guideStyle = await ev(() => { const g = document.querySelector('[data-overlay-lines="guides"]'), h = document.querySelector('[data-overlay-halo="guides"]'); return [g.getAttribute('stroke'), +g.getAttribute('stroke-opacity'), +g.getAttribute('stroke-width'), +h.getAttribute('stroke-width')] })
ok(guideStyle[0] === 'rgb(76,201,240)' && guideStyle[1] === 0.45 && guideStyle[2] === 1.5 && guideStyle[3] === 2.5, 'цвет, прозрачность и экранная толщина направляющих независимы от сетки')
await page.locator('[data-grid-kind="spiral"]').click()
const beforeOrientation = await settings()
await page.locator('[data-overlay-rotate]').click(); await page.locator('[data-overlay-reflect]').click()
ok((await settings()).rotation === (beforeOrientation.rotation + 1) % 4 && (await settings()).reflected === !beforeOrientation.reflected, 'кнопки поворота и отражения меняют ориентацию на 90° и меняют отражение')
await closeMenu()

section('Направляющие: линейки, захват, точное число, прилипание и отмена жеста')
await reset(); await set({ guidesOn: true }); await wait()
let R = await stage(), W = await win()
// События Playwright округляются Chrome до CSS px: ожидаемое число считаем из фактического clientY события.
await ev(() => document.addEventListener('pointermove', e => { window.__g1pointer = [e.clientX, e.clientY] }))
const from = [R.x + R.width * 0.2, W.y + 8], target = [R.x + R.width * 0.2, R.y + R.height * 0.27]
await dragMouse(from, target, true)
const actualY = await ev(() => window.__g1pointer[1])
ok(Math.abs((await guides()).y[0] - (actualY - R.y) * 1920 / R.height) < 0.5, 'верхняя линейка создаёт горизонтальную направляющую по координате указателя ±0,5 единицы')
await dragMouse([R.x + R.width * 0.2, R.y + (await guides()).y[0] * R.height / 1920], [R.x + R.width * 0.2, R.y + R.height / 2 + 2])
ok((await guides()).y[0] === 960, 'направляющая прилипла ровно к центру 960')
await dragMouse([R.x + R.width * 0.2, R.y + R.height / 2], [R.x + R.width * 0.2, R.y + R.height / 2 + 3], true)
ok((await guides()).y[0] !== 960, '⌘ отключает прилипание направляющей')
let gy = R.y + (await guides()).y[0] * R.height / 1920
await page.mouse.dblclick(R.x + R.width * 0.2, gy)
await page.locator('[data-guide-exact]').fill('540'); await page.locator('[data-guide-exact]').press('Enter')
ok((await guides()).y[0] === 540, 'двойной клик: точное число 540')
await page.mouse.move(R.x + R.width * 0.2, R.y + 540 * R.height / 1920); await page.mouse.down(); await page.mouse.move(R.x + R.width * 0.2, R.y + R.height * 0.6, { steps: 10 })
await shot('v2-g1-guide-drag'); await page.mouse.up()
await ev(() => window.__history.undo())
ok((await guides()).y[0] === 540, 'одна отмена возвращает весь жест из многих pointermove')
await ev(() => window.__history.redo())
await dragMouse([R.x + R.width * 0.2, R.y + (await guides()).y[0] * R.height / 1920], [R.x + R.width * 0.2, W.y + 8])
ok((await guides()).y.length === 0, 'направляющая удалена на линейке')
await page.keyboard.press('Meta+KeyZ')
ok((await guides()).y.length === 1, '⌘Z возвращает удалённую направляющую')
await page.keyboard.press('Meta+Shift+KeyZ')
ok((await guides()).y.length === 0, '⇧⌘Z снова удаляет направляющую')
await dragMouse([W.x + 8, R.y + 60], [R.x + R.width / 3 + 2, R.y + 60])
ok((await guides()).x[0] === 360, 'левая линейка создаёт вертикальную направляющую и прилипает к трети')
await ev(() => { const s = window.__editor.getState(), c = s.clips[0]; window.__keys.writeProp(c.id, 'position', [700, 1000, 0]); s.setSelection([c.id]) }); await wait()
await dragMouse([W.x + 8, R.y + 50], [R.x + 600 * R.width / 1080 + 3, R.y + 50])
ok((await guides()).x.at(-1) === 600, 'новая направляющая прилипает к левому краю выделенного слоя')
await dragMouse([W.x + 8, R.y + 50], [R.x + 700 * R.width / 1080 + 3, R.y + 50])
ok((await guides()).x.at(-1) === 700, 'новая направляющая прилипает к опорной точке выделенного слоя')
await menu(); await page.locator('[data-guides-clear]').click(); await closeMenu()
ok((await guides()).x.length === 0 && (await guides()).y.length === 0, 'Убрать все удаляет все направляющие')
await ev(() => window.__history.checkpoint()); await page.keyboard.press('Meta+KeyZ')
ok((await guides()).x.length === 3, 'Убрать все отменяется одним шагом')
await ev(() => { const S = window.__editor; S.getState().setSelection([]); window.__history.resetHistory() })
await set({ kind: 'golden', safeOn: true })
await ev(() => window.__history.checkpoint())
ok(await ev(() => !window.__editor.getState().canUndo), 'настройки показа не попадают в отмену')
await ev(() => { const s = window.__editor.getState(); s.setProject({ guides: { x: [123, 800], y: [540] } }); window.__history.checkpoint() })
await ev(() => window.__persist.flush()); await page.reload(); await ready(); await wait(300)
ok(JSON.stringify(await guides()) === JSON.stringify({ x: [123, 800], y: [540] }) && (await settings()).guidesOn, 'перезагрузка сохраняет направляющие и настройки показа')
const folder = await ev(async () => { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('v2-g1-folder', { create: true }); await window.__folder.saveTo(d); await window.__folder.openFrom(d); return window.__editor.getState().project.guides })
ok(JSON.stringify(folder) === JSON.stringify({ x: [123, 800], y: [540] }), 'настоящая папка OPFS: сохранение и повторное открытие сохраняют координаты')
await ev(() => window.__editor.getState().setProject({ quality: 2 }))
ok(JSON.stringify(await guides()) === JSON.stringify(folder), 'смена качества не двигает направляющие')
await ev(() => window.__editor.getState().setProject({ width: 1920, height: 1080 }))
const resized = await guides()
ok(Math.abs(resized.x[0] - 123 * 1920 / 1080) < 1e-9 && resized.y[0] === 540 * 1080 / 1920, 'смена логического размера пересчитывает координаты пропорционально позициям слоёв')
const old = await ev(async () => { const u = performance.getEntriesByType('resource').map(e => e.name).find(n => n.includes('/src/lib/persist/doc.ts')); const m = await import(u); return m.reviveProject({ width: 1920, height: 1080 }).guides })
ok(old.x.length === 0 && old.y.length === 0, 'старый проект без guides открывается с пустым списком')

section('Слои: край рамки, центр, направляющая, сетка, зона и выключатель N')
const moveShape = async ({ guide = false, grid = false, safe = false, snapping = true, mod = false }) => {
  await reset(); await set({ guidesOn: guide, gridOn: grid, kind: 'thirds', safeOn: safe, zone: 'reels' })
  const tx = guide ? 300 : grid ? 360 : 65, initial = tx + 100 + 90
  const id = await ev(({ initial, guide, snapping }) => { const S = window.__editor, s = S.getState(), c = s.clips[0]; s.setProject({ guides: { x: guide ? [300] : [], y: [] } }); S.setState({ snapping }); window.__keys.writeProp(c.id, 'position', [initial, 800, 0]); s.setSelection([c.id]); return c.id }, { initial, guide, snapping })
  await wait(160)
  const r = await stage(), scale = r.width / 1080
  // Центр занят ручкой опорной точки: слой берём за внутренность рамки на 60 единиц ниже.
  await dragMouse([r.x + initial * scale, r.y + 860 * r.height / 1920], [r.x + (tx + 100) * scale + 3, r.y + 860 * r.height / 1920], mod)
  return ev(id => window.__editor.getState().clips.find(c => c.id === id).props.position.v[0] - 100, id)
}
ok(Math.abs(await moveShape({ guide: true }) - 300) < 1e-8, 'левый край фигуры в 3 CSS px прилип к направляющей ровно 300')
ok(Math.abs(await moveShape({ guide: true, snapping: false }) - 300) > 1, 'N выключено: край не прилипает к направляющей')
ok(Math.abs(await moveShape({ guide: true, mod: true }) - 300) > 1, '⌘ отключает новые прилипания слоя')
ok(Math.abs(await moveShape({ grid: true }) - 360) < 1e-8, 'левый край прилип к линии трети ровно 360')
ok(Math.abs(await moveShape({ safe: true }) - 65) < 1e-8, 'левый край прилип к границе Reels ровно 65')
await set({ guidesOn: true }); await ev(() => { const s = window.__editor.getState(); s.setProject({ guides: { x: [s.clips[0].props.position.v[0]], y: [] } }) }); await wait()
const priority = await ev(() => { const l = document.querySelector('[data-frame-guide="x:0"]'), r = document.querySelector('[data-selection-frame]').getBoundingClientRect(), x = l.getBoundingClientRect().x; return !!document.elementFromPoint(x, r.y + 10)?.closest('[data-selection-frame]') })
ok(priority, 'рамка выделения получает нажатие раньше направляющей')
await ev(() => window.__editor.setState({ stageHand: true }))
ok(await page.locator('[data-stage-hand]').count() === 1 && await page.locator('[data-frame-guide]').first().evaluate(l => getComputedStyle(l).pointerEvents === 'none'), 'Пробел-рука закрывает направляющие для нажатий')
await ev(() => window.__editor.setState({ stageHand: false }))
await ev(() => { const s = window.__editor.getState(), id = s.clips[0].id, mid = window.__layerMasks.addMask(id, 'rect', { w: 200, h: 200 }); window.__editor.setState({ maskSel: { clipId: id, maskId: mid } }) })
ok(await page.locator('[data-frame-guide]').first().evaluate(l => getComputedStyle(l).pointerEvents === 'none'), 'при правке настоящей маски направляющие не перехватывают нажатия')
await ev(() => window.__editor.setState({ maskSel: null }))

section('Зоны: независимые числа и сегменты форматов')
const z = await geo(m => ({ reels: m.safeRects(1080, 1920, 'reels')[0], all: m.safeRects(1080, 1920, 'all')[0], titles: m.safeRects(1920, 1080, 'titles'), shorts: m.safeRects(1080, 1920, 'shorts')[0] }))
ok(['x', 'y', 'w', 'h'].every((key, i) => Math.abs(z.reels[key] - [65, 269, 950, 979][i]) < 0.5), `Reels: (65,269,950,979): ${JSON.stringify(z.reels)}`)
ok(['x', 'y', 'w', 'h'].every((key, i) => Math.abs(z.all[key] - [120, 269, 718, 979][i]) < 1e-8), 'Все соцсети: точное пересечение трёх областей')
ok(z.titles.every((r, i) => Math.abs(r.w - 1920 * [0.93, 0.9][i]) < 1e-9 && Math.abs(r.h - 1080 * [0.93, 0.9][i]) < 1e-9), 'Титры: ширина и высота 93% и 90%')
ok(z.shorts.x === 0 && z.shorts.y === 192 && z.shorts.w === 972 && z.shorts.h === 1248, 'Shorts: официальные отступы YouTube 10% сверху, 25% снизу и 10% справа')
await reset([1920, 1080]); await menu()
ok(await page.locator('[data-safe-option]:disabled').count() === 4 && !await page.locator('[data-safe-option="titles"]').isDisabled(), '16:9: четыре соцсетевых сегмента неактивны, Титры доступны')
await shot('v2-g1-menu-horizontal'); await closeMenu()

section('Физические клавиши в русской раскладке и общий показ')
await reset()
const key = (code, key, mod = false, target = false) => ev(({ code, key, mod, target }) => { const t = target ? document.querySelector('[data-guide-exact]') : window; t.dispatchEvent(new KeyboardEvent('keydown', { code, key, metaKey: mod, bubbles: true, cancelable: true })) }, { code, key, mod, target })
await key('Quote', 'э', true); await key('Semicolon', 'ж', true); await key('Quote', 'э')
const remembered = await settings()
ok(remembered.gridOn && remembered.guidesOn && remembered.safeOn, '⌘э / ⌘ж / э переключают сетку, направляющие и зоны по e.code')
await page.locator('[data-overlay-toggle]').click()
ok(await page.locator('[data-frame-overlay]').count() === 0, 'значок прячет все наложения')
await page.locator('[data-overlay-toggle]').click()
ok(JSON.stringify(await settings()) === JSON.stringify(remembered), 'значок возвращает прежний набор')
await ev(() => window.__editor.getState().setProject({ guides: { x: [], y: [540] } })); await wait()
R = await stage(); await page.mouse.dblclick(R.x + R.width * 0.2, R.y + 540 * R.height / 1920)
await key('Quote', 'э', true, true); await key('Semicolon', 'ж', true, true); await key('Quote', 'э', false, true)
ok(JSON.stringify(await settings()) === JSON.stringify(remembered), 'в поле ввода все три горячие клавиши бездействуют')
await page.locator('[data-guide-exact]').press('Escape')
await page.locator('[data-view-btn="free"]').click()
ok(!await page.locator('[data-frame-overlay]').count() && await page.locator('[data-overlay-button]').isDisabled() && await page.locator('[data-view-btn="guides"]').count() === 1, 'свободный вид: новых наложений нет, кнопка кадрирования неактивна, старая сетка пола доступна')
await page.locator('[data-view-btn="guides"]').click()
ok(await ev(() => !window.__editor.getState().showGuides), 'прежний выключатель сетки пола работает')
await page.locator('[data-view-btn="frame"]').click()

section('Фото и снимки: все виды, спираль, безопасные зоны, увеличение, узкое окно')
await reset([1080, 1920], true)
await set({ gridOn: true, guidesOn: true }); await ev(() => window.__editor.getState().setProject({ guides: { x: [200, 900], y: [600, 1400] } }))
for (const kind of ['thirds', 'grid', 'golden', 'spiral', 'diagonals', 'triangles', 'center']) {
  await set({ kind, columns: 5, rows: 3 }); await wait(60); await shot(`v2-g1-photo-${kind}`)
  await menu(); await shot(`v2-g1-menu-${kind}`); await closeMenu()
}
await set({ kind: 'spiral', rotation: 1, reflected: true }); await wait(); await shot('v2-g1-photo-spiral-turned')
for (const zone of ['all', 'reels', 'tiktok', 'shorts', 'titles']) { await set({ gridOn: false, guidesOn: false, safeOn: true, zone }); await wait(); await shot(`v2-g1-photo-${zone}`) }
await ev(() => { window.__g1svg = document.querySelector('[data-frame-overlay]'); window.__g1mutations = 0; window.__g1observer = new MutationObserver(list => window.__g1mutations += list.length); window.__g1observer.observe(window.__g1svg, { attributes: true, childList: true, subtree: true }); window.__playback.play() })
await wait(650)
const mutations = await ev(() => { const s = window.__editor.getState(), out = { playing: s.playing, time: s.time, n: window.__g1mutations }; window.__g1observer.disconnect(); window.__playback.pause(); return out })
ok(mutations.time > 0 && mutations.n === 0, `при воспроизведении SVG остаётся на месте без изменений DOM: ${JSON.stringify(mutations)}`)
await ev(async () => { const url = performance.getEntriesByType('resource').map(e => e.name).find(n => n.includes('/src/lib/enterExit.ts')); const m = await import(url); window.__editor.setState({ animPreview: { clipId: window.__editor.getState().clips[0].id, edge: 'enter', animation: m.makeAnim('fade', 30), progress: 0.5 } }) })
ok(await page.locator('[data-frame-overlay]').count() === 0, 'при просмотре анимации наложения скрыты')
await ev(() => window.__editor.setState({ animPreview: null, stageView: { scale: 1.5, ox: 145, oy: -140 } }))
await set({ gridOn: true, kind: 'golden', guidesOn: true, safeOn: false }); await wait(); await shot('v2-g1-photo-zoom-pan')
await reset([1920, 1080], true)
for (const kind of ['thirds', 'grid', 'golden', 'spiral', 'diagonals', 'triangles', 'center']) {
  await set({ gridOn: true, kind, safeOn: false }); await wait(60); await shot(`v2-g1-horizontal-${kind}`)
}
await set({ kind: 'golden', safeOn: true, zone: 'titles' }); await wait(); await shot('v2-g1-photo-horizontal')
await page.setViewportSize({ width: 1100, height: 760 }); await menu(); await wait(); await shot('v2-g1-menu-small')
const panel = await page.locator('[data-overlay-menu]').boundingBox()
ok(panel.x >= 0 && panel.y >= 0 && panel.x + panel.width <= 1100 && panel.y + panel.height <= 760, 'окно настроек помещается в небольшом окне браузера')
await closeMenu(); await page.setViewportSize({ width: 1512, height: 1100 })

section('Кадры и экспорт до байта при всех видах сетки')
await reset([320, 568])
await ev(async () => { window.__g1base = (await window.__frame.framePixels(0)).data; window.__g1png = await window.__frame.framePng(0) })
let pixelDiff = 0, pngDiff = 0
const encoded = []
for (const kind of ['thirds', 'grid', 'golden', 'spiral', 'diagonals', 'triangles', 'center']) {
  await set({ gridOn: true, guidesOn: true, safeOn: true, kind })
  await ev(() => window.__editor.getState().setProject({ guides: { x: [80], y: [200] } }))
  const r = await ev(async () => { const d = (await window.__frame.framePixels(0)).data; return { diff: d.reduce((sum, v, i) => sum + (v !== window.__g1base[i]), 0), png: (await window.__frame.framePng(0)) === window.__g1png } })
  pixelDiff += r.diff; if (!r.png) pngDiff++
  const file = await exportTo(page, `v2-g1-${kind}`), png = path.join(OUT, `v2-g1-export-${kind}.png`)
  exportFrame(file, 0, png); encoded.push(fs.readFileSync(png))
}
ok(pixelDiff === 0 && pngDiff === 0, `framePixels и framePng: все семь сеток, зоны и направляющие, разница ${pixelDiff} байт`)
await set({ enabled: false })
const off = await exportTo(page, 'v2-g1-off')
exportFrame(off, 0, path.join(OUT, 'v2-g1-off.png'))
ok(encoded.every(b => b.equals(fs.readFileSync(path.join(OUT, 'v2-g1-off.png')))), 'семь настоящих MP4: декодированный exportFrame совпадает с выключенными наложениями до байта')
ok(errors.length === 0, `нет ошибок консоли: ${errors.join('; ')}`)
await app.close()
finish()
