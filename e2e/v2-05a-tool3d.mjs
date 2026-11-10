// Этап 05a: инструмент включается у слоя, обе проекции, размер, мышь, история и сохранение.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { finish, fixtures, hookPng, importFile, near, ok, open, OUT, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 150) => page.waitForTimeout(ms)
const settle = () => wait(340)
const clip = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const reset = async () => {
  await ev(() => {
    const S = window.__editor
    window.__playback.pause()
    S.setState({ clips: [], selection: [], subjects: [], rowView: {}, keySelection: new Set(), range: null, gizmoSpace: 'local', graphOpen: false, stageView: { scale: null, ox: 0, oy: 0 }, space: { ...S.getState().space, mode: 'frame', orbitSet: false } })
    S.getState().setProject({ width: 1920, height: 1080, quality: 1, fps: 30, background: '#10101a' })
    window.__playback.seek(0)
  })
  await wait()
}
const shape = async (scale = 0.5, extra = {}, values = {}) => {
  const id = await ev(({ scale, extra, values }) => {
    const S = window.__editor
    const c = window.__project.newShapeClip(S.getState().project, 0, { name: 'Плашка', duration: 6, ...extra }, { size: [1200, 900, 0], radius: 0, scale: [scale, scale, 1], fill: [0.3, 0.38, 1, 1], ...values })
    S.getState().addClip(c)
    return c.id
  }, { scale, extra, values })
  await wait()
  return id
}
const view = async (mode) => {
  await page.locator(`[data-view-btn="${mode}"]`).click()
  if (mode === 'free') await ev(() => window.__editor.setState((s) => ({ space: { ...s.space, orbitSet: true, orbit: { ...s.space.orbit, target: [960, 540, 0], dist: 2700, zoom: 2666.666666666667, yaw: 0.65, pitch: 0.35 } } })))
  await wait()
}
const select = async (id) => {
  await ev((id) => window.__editor.getState().select(id), id)
  await wait()
}
const radius = () => page.locator('[data-gizmo-root]').getAttribute('data-gizmo-radius').then(Number)
const grab = (id, span = 11) => ev(({ id, span }) => {
  const g = document.querySelector(`[data-gizmo="${id}"]`)
  if (!g) return null
  const b = g.ownerSVGElement.getBoundingClientRect()
  const hit = (x, y) => document.elementFromPoint(x, y)?.closest('[data-gizmo]')?.getAttribute('data-gizmo') === id
  if (id.startsWith('rotate')) {
    const p = g.querySelector('[data-ring]').getAttribute('d').match(/-?[\d.]+/g).map(Number)
    for (let i = 0; i < 72; i++) {
      const at = (n) => ({ x: b.left + p[(n % 72) * 2], y: b.top + p[(n % 72) * 2 + 1] })
      const a = at(i)
      // Запас 0,5 px: указатель браузера округляется, вершина на самом краю зоны захвата ненадёжна.
      if ([[0, 0], [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]].every(([dx, dy]) => hit(a.x + dx, a.y + dy))) return { ...a, end: at(i + span), arc: Array.from({ length: span + 1 }, (_, j) => at(i + j)) }
    }
  } else {
    const [x0, y0, x1, y1] = g.querySelector('path').getAttribute('d').match(/-?[\d.]+/g).map(Number)
    const n = Math.hypot(x1 - x0, y1 - y0)
    for (const f of [0.65, 0.9, 1, 0.4]) {
      const a = { x: b.left + x0 + (x1 - x0) * f, y: b.top + y0 + (y1 - y0) * f }
      if (hit(a.x, a.y)) return { ...a, dx: (x1 - x0) / n, dy: (y1 - y0) / n }
    }
  }
  throw new Error(`Нет доступной точки ${id}`)
}, { id, span })
const drag = async (a, b, mods = []) => {
  for (const m of mods) await page.keyboard.down(m)
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps: 10 })
  await page.mouse.up()
  for (const m of mods) await page.keyboard.up(m)
  await wait(90)
}
const rotate = async (axis, mods = [], span = 11) => {
  const g = await grab(`rotate:${axis}`, span)
  for (const m of mods) await page.keyboard.down(m)
  await page.mouse.move(g.x, g.y)
  await page.mouse.down()
  for (const p of g.arc.slice(1)) await page.mouse.move(p.x, p.y)
  await page.mouse.up()
  for (const m of mods) await page.keyboard.up(m)
  await wait(90)
  return g
}
const neutralRot = async (id, rotation = [0, 0, 0]) => {
  await ev(({ id, rotation }) => window.__keys.writeProp(id, 'rotation', rotation), { id, rotation })
  await settle()
}
const frameHash = async (name) => {
  const p = path.join(OUT, `v2-05a-${name}.png`)
  await hookPng(page, 0, p)
  return createHash('sha256').update(fs.readFileSync(p)).digest('hex')
}

section('Кнопка, обычная рамка и неизменность кадра')
await reset()
let id = await shape()
ok(!(await clip(id)).tool3d && await page.locator('[data-gizmo-root]').count() === 0 && await page.locator('[data-selection-handle]').count() === 4, 'по умолчанию только рамка и четыре уголка')
await view('free')
ok(await page.locator('[data-gizmo-root]').count() === 0 && await page.locator('[data-selection-frame]').count() === 1, 'в свободном виде выключенный инструмент оставляет рамку')
const f0 = await ev(() => { const p = document.querySelector('[data-selection-frame]'); const b = p.ownerSVGElement.getBoundingClientRect(); const q = p.getAttribute('points').split(' ').map((s) => s.split(',').map(Number)); return { x: b.left + q[0][0] * 0.6 + q[2][0] * 0.4, y: b.top + q[0][1] * 0.6 + q[2][1] * 0.4 } })
const p0 = (await clip(id)).props.position.v
await drag(f0, { x: f0.x + 40, y: f0.y + 20 })
const p1 = (await clip(id)).props.position.v
ok(Math.hypot(...p1.map((v, i) => v - p0[i])) > 1 && near(p1[2] - p0[2], -Math.tan(0.65) * (p1[0] - p0[0]) - Math.tan(0.35) / Math.cos(0.65) * (p1[1] - p0[1]), 1e-6), 'без инструмента рамка двигает слой в плоскости свободного вида')
await view('frame')
await neutralRot(id, [22, 31, 17])
const off = await frameHash('off')
const before = JSON.stringify((await clip(id)).props)
await settle()
await page.locator('[data-tool3d]').click()
await wait()
ok((await clip(id)).tool3d && await page.locator('[data-gizmo]').count() === 6 && await page.locator('[data-view-btn="axes"]').count() === 1, 'кнопка включает шесть ручек и переключатель осей в «Камере»')
ok(off === await frameHash('on') && before === JSON.stringify((await clip(id)).props), 'включение не меняет ни байта кадра, значения и ключи')
await settle()
await page.keyboard.press('Meta+KeyZ')
await wait()
ok(!(await clip(id)).tool3d && before === JSON.stringify((await clip(id)).props), 'кнопка отменяется одним шагом, повёрнутый слой остаётся повёрнутым')

section('Размер и объём: оба вида, три масштаба')
for (const mode of ['frame', 'free']) for (const sc of [0.15, 0.5, 1]) {
  await reset()
  id = await shape(sc, { tool3d: true })
  await view(mode)
  const geometry = await ev(() => {
    const q = document.querySelector('[data-selection-frame]').getAttribute('points').split(' ').map((s) => s.split(',').map(Number))
    const long = Math.max(...q.map((p, i) => Math.hypot(p[0] - q[(i + 1) % 4][0], p[1] - q[(i + 1) % 4][1])))
    const R = Number(document.querySelector('[data-gizmo-root]').dataset.gizmoRadius)
    const rings = [...document.querySelectorAll('[data-ring]')].map((p) => { const b = p.getBBox(); return [b.width, b.height] })
    const joins = [...document.querySelectorAll('[data-gizmo^="rotate"]')].every((g) => {
      const paths = [...g.querySelectorAll('[data-ring-half]')].map((x) => x.querySelector('path').getAttribute('d').match(/-?[\d.]+/g).map(Number))
      const a = paths[0], b = paths[1]
      return Math.hypot(a[0] - b.at(-2), a[1] - b.at(-1)) <= 0.02 && Math.hypot(b[0] - a.at(-2), b[1] - a.at(-1)) <= 0.02
    })
    const axes = [0, 1].map((i) => document.querySelector(`[data-gizmo="move:${i}"] path`)?.getAttribute('d').match(/-?[\d.]+/g).map(Number))
    const straight = axes.every(Boolean) && Math.abs(axes[0][3] - axes[0][1]) < 0.01 && Math.abs(axes[1][2] - axes[1][0]) < 0.01 && Math.abs(rings[2][0] - 2 * R) <= 0.02 && Math.abs(rings[2][1] - 2 * R) <= 0.02
    return { long, R, rings, joins, straight, labels: [...document.querySelectorAll('[data-gizmo^="move"] text')].map((x) => x.textContent).sort().join('') }
  })
  ok(near(geometry.R, Math.min(150, Math.max(60, 0.35 * geometry.long)), 0.001) && geometry.joins && geometry.labels === 'XYZ' && (mode !== 'frame' || geometry.straight && geometry.rings.every(([w, h]) => w > 0.4 * geometry.R && h > 0.4 * geometry.R)), `${mode}, ${sc * 100}%: R ${geometry.R.toFixed(2)} по формуле, кольца объёмны, стыки непрерывны, буквы XYZ`)
  await shot(`v2-05a-${mode}-${sc * 100}`)
}
ok(await radius() === 150, 'большой слой достигает верхней границы 150 px')

section('Кольца и стрелки: значения по формуле')
for (const mode of ['frame', 'free']) {
  await reset()
  id = await shape(0.8, { tool3d: true })
  await view(mode)
  for (const axis of [0, 1, 2]) {
    await neutralRot(id)
    await rotate(axis)
    const r = (await clip(id)).props.rotation.v
    // Курсор округляется до половины CSS-пикселя; у эллипса узкая ось 40–60 px: ошибка до 1°.
    ok(near(r[axis], 55, 1) && r.every((v, i) => i === axis || v === 0), `${mode}, кольцо ${axis}: +55°, только своя ось: ${r.map((x) => x.toFixed(2))}`)
  }
}
await view('frame')
await neutralRot(id)
for (const axis of [0, 1, 2]) {
  await ev((id) => window.__keys.writeProp(id, 'position', [960, 540, 0]), id)
  await settle()
  const g = await grab(`move:${axis}`)
  const expected = await ev(() => {
    const v = window.__comp.view
    const b = document.querySelector('[data-stage-input]').getBoundingClientRect()
    return 50 * window.__space.worldPerPixel(v.pose, v.pose.zoom) * v.size.width / b.width
  })
  await drag(g, { x: g.x + g.dx * 50, y: g.y + g.dy * 50 })
  const p = (await clip(id)).props.position.v
  ok(Math.abs((p[axis] - [960, 540, 0][axis]) / expected - 1) <= 0.03 && p.every((v, i) => i === axis || v === [960, 540, 0][i]), `стрелка ${axis}: 50 px → ${expected.toFixed(2)} единиц, только своя координата: ${p.map((x) => x.toFixed(2))}`)
}

await neutralRot(id)
await rotate(2, [], 90)
ok(near((await clip(id)).props.rotation.v[2], 450, 1), 'угол накапливается за полный оборот: +450°')

section('Захват, подсветка, фиксированный радиус и подпись')
for (const mode of ['frame', 'free']) {
  await view(mode)
  await neutralRot(id)
  const g = await grab('rotate:0')
  const R0 = await radius()
  await page.mouse.move(g.x, g.y)
  const hot = await page.locator('[data-gizmo="rotate:0"] [data-ring-half="front"] path').last().getAttribute('stroke-width')
  await shot(`v2-05a-${mode}-hover`)
  await page.mouse.down()
  await page.mouse.move(g.end.x, g.end.y, { steps: 10 })
  const during = await ev(() => {
    const v = document.querySelector('[data-gizmo-value]').getBoundingClientRect()
    const b = document.querySelector('[data-stage-input]').getBoundingClientRect()
    return { text: document.querySelector('[data-gizmo-value]').textContent, opacity: document.querySelector('[data-gizmo="move:0"]').getAttribute('opacity'), inside: v.left >= b.left && v.right <= b.right && v.top >= b.top && v.bottom <= b.bottom }
  })
  ok(await radius() === R0 && Number(hot) === 2.5 && during.opacity === '0.25' && /^X [−\d,]+°$/.test(during.text) && during.inside, `радиус фиксирован ${R0}, наведение +0,75 px, остальные приглушены, подпись ${during.text} внутри холста`)
  await shot(`v2-05a-${mode}-drag`)
  const close = await page.locator('[data-ring]').first().boundingBox()
  await page.screenshot({ path: path.join(OUT, `v2-05a-${mode}-close.png`), clip: { x: close.x - 45, y: close.y - 45, width: close.width + 90, height: close.height + 90 } })
  await page.mouse.up()
  await wait()
  ok(await page.locator('[data-gizmo-value]').count() === 0, 'после отпускания подпись исчезает')
}
await view('frame')
await neutralRot(id)
await rotate(2, ['Shift'])
let r = (await clip(id)).props.rotation.v
ok(r[2] === 60 && r[0] === 0 && r[1] === 0, `Shift округляет +55° до +60°: ${r}`)
await neutralRot(id)
await page.locator('aside [data-prop="rotation"] button[title*="анимацию"]').first().click()
await settle()
await ev(() => window.__playback.seek(1 + 1e-4))
await wait()
await rotate(1)
let c = await clip(id)
ok(c.props.rotation.keys.length === 2 && c.props.rotation.keys[1].f === 30 && near(c.props.rotation.keys[1].v[1], 55, 1), 'с секундомером кольцо ставит ключ +55° на кадре 30')
await settle()
await page.keyboard.press('Meta+KeyZ')
await wait()
ok((await clip(id)).props.rotation.keys.length === 1, 'одна отмена убирает весь жест и новый ключ')

section('Поворот и кольцо ребром')
await reset()
id = await shape(0.8, { tool3d: true }, { rotation: [65, 0, 0] })
await shot('v2-05a-tilted')
await rotate(0)
ok(near((await clip(id)).props.rotation.v[0], 120, 1), 'слой с X=65° вращается без скачка: 65+55=120°')
// Нормаль кольца X перпендикулярна направлению косой проекции [0.4, 0.35, 1].
await neutralRot(id, [65, Math.atan(0.4) * 180 / Math.PI, 0])
const edge = await grab('rotate:0')
const b = await page.locator('[data-anchor]').first().boundingBox()
const center = { x: b.x + b.width / 2, y: b.y + b.height / 2 }
const n = Math.hypot(edge.x - center.x, edge.y - center.y)
const values = []
await page.mouse.move(edge.x, edge.y)
await page.mouse.down()
for (let i = 1; i <= 10; i++) {
  await page.mouse.move(edge.x + (edge.x - center.x) / n * i * 3, edge.y + (edge.y - center.y) / n * i * 3)
  values.push((await clip(id)).props.rotation.v[0])
}
await page.mouse.up()
const ds = values.slice(1).map((v, i) => v - values[i])
ok(ds.every((v) => v > 0) || ds.every((v) => v < 0), `кольцо ребром: десять монотонных шагов ${values.map((v) => v.toFixed(1))}`)

section('Рамка, уголки, сквозной клик и центр')
await reset()
id = await shape(0.8, { tool3d: true })
let hit = await ev(() => {
  const b = document.querySelector('[data-anchor]').getBoundingClientRect()
  return document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.closest('[data-anchor]') !== null
})
const freePoint = await ev(() => {
  const p = document.querySelector('[data-selection-frame]')
  const b = p.getBoundingClientRect()
  for (let y = b.top + 20; y < b.bottom - 20; y += 12) for (let x = b.left + 20; x < b.right - 20; x += 12) if (document.elementFromPoint(x, y) === p) return { x, y }
})
const initial = (await clip(id)).props.position.v
await drag(freePoint, { x: freePoint.x + 60, y: freePoint.y + 25 })
c = await clip(id)
ok(hit && c.props.position.v[0] > initial[0] && c.props.rotation.v.join() === '0,0,0', 'опорная точка поверх инструмента, между линиями рамка двигает слой')
const corner = await page.locator('[data-selection-handle="2"]').boundingBox()
const sz0 = c.props.size.v[0]
await drag({ x: corner.x + 6, y: corner.y + 6 }, { x: corner.x + 36, y: corner.y + 36 })
// С этапа 06f уголок фигуры меняет её размер, а не масштаб
ok((await clip(id)).props.size.v[0] > sz0 && (await clip(id)).props.scale.v.join() === c.props.scale.v.join(), 'уголок над инструментом меняет размер фигуры')
const other = await shape(0.8, { name: 'Снизу' }, { fill: [0.1, 0.8, 0.3, 1] })
await select(id)
const h = await grab('rotate:2')
await page.keyboard.down('Meta')
await page.mouse.click(h.x, h.y)
await page.keyboard.up('Meta')
ok((await ev(() => window.__editor.getState().selection)).join() === other, '⌘+клик по кольцу выбирает слой под ним')

section('Клавиша, меню, типы слоёв, документ и перезагрузка')
await ev(({ id, other }) => window.__editor.getState().setSelection([id, other]), { id, other })
await page.keyboard.press('Digit3')
ok((await clip(id)).tool3d && (await clip(other)).tool3d, '3 включает инструмент у всего смешанного выделения')
await page.keyboard.press('Digit3')
ok(!(await clip(id)).tool3d && !(await clip(other)).tool3d, 'повторная 3 выключает у всех')
const menuAt = await ev((id) => { const c = window.__editor.getState().clips.find((x) => x.id === id); const row = document.querySelector(`.relative.touch-none.select-none [data-tl-row="t:${c.track}"]`).getBoundingClientRect(); const left = document.querySelector('[data-timeline-scroll] .relative.touch-none.select-none').getBoundingClientRect().left; return { x: left + 10 + (c.start + c.duration / 2) * window.__view.view.pps, y: row.y + row.height / 2 } }, id)
await page.mouse.click(menuAt.x, menuAt.y, { button: 'right' })
await page.getByText('Инструмент 3D', { exact: true }).click()
ok((await clip(id)).tool3d && (await clip(other)).tool3d, 'контекстное меню применяет 3D ко всему выделению')
await select(id)
await ev(() => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit3', key: '№', bubbles: true })))
ok(!(await clip(id)).tool3d, 'горячая клавиша работает по code при русской раскладке')
const all = await ev(async () => {
  const S = window.__editor
  const P = window.__project
  const old = S.getState().clips[0]
  const { tool3d: _t, ...raw } = old
  const { reviveClip } = await import('/src/lib/persist/doc.ts')
  const shapes = [P.newShapeClip(S.getState().project, 0), P.newTextClip(S.getState().project, 0), P.newGroupClip(S.getState().project, 0)]
  const oldFalse = reviveClip(raw, S.getState().project).tool3d === false
  return { oldFalse, defaultFalse: shapes.every((c) => c.tool3d === false) }
})
ok(all.oldFalse && all.defaultFalse, 'старый документ и новые объекты получают false из common')
await reset()
const group = await ev(() => {
  const S = window.__editor
  const c = window.__project.newGroupClip(S.getState().project, 0, { tool3d: true })
  S.getState().addClip(c)
  return c.id
})
await wait()
ok(await radius() === 88 && await page.locator('[data-gizmo]').count() === 6, 'пустая группа без quad получает инструмент радиусом 88 px')
await ev((id) => {
  window.__cuts.copyClips([id])
  window.__playback.seek(0.5)
  window.__cuts.paste()
}, group)
await ev(() => {
  window.__cuts.splitAt(1, window.__editor.getState().selection.at(-1))
  window.__editor.getState().select(window.__editor.getState().selection[0])
})
ok(await ev(() => window.__editor.getState().clips.length === 3 && window.__editor.getState().clips.every((c) => c.tool3d)), 'копия и разрез сохраняют tool3d')
await ev(() => window.__persist.flush())
await page.reload()
await page.waitForFunction(() => !!window.__persist && !!window.__editor)
await wait(500)
ok(await ev(() => window.__editor.getState().clips.every((c) => c.tool3d)) && await page.locator('[data-gizmo-root]').count() === 1, 'после перезагрузки флаг и инструмент сохранены')
const saved = await ev(async () => {
  const root = await navigator.storage.getDirectory()
  const d = await root.getDirectoryHandle('tool3d-check', { create: true })
  await window.__folder.saveTo(d)
  const entries = []
  for await (const [name, handle] of d.entries()) if (handle.kind === 'file') entries.push(JSON.parse(await (await handle.getFile()).text()))
  return entries.some((doc) => doc.clips?.length && doc.clips.every((c) => c.tool3d))
})
ok(saved, 'настоящий документ в каталоге OPFS сохраняет флаг')
await reset()
await shape()
await ev(() => window.__nav.addLight('point'))
await wait()
ok(await page.locator('[data-tool3d]').count() === 0 && await page.locator('[data-gizmo-root]').count() === 0, 'у света нет кнопки и инструмента в «Камере»')
await view('free')
ok(await page.locator('[data-gizmo^="move"]').count() === 3 && await page.locator('[data-gizmo^="rotate"]').count() === 0, 'свет в свободном виде сохраняет три стрелки без колец')
const { image, video } = fixtures()
await reset()
await importFile(page, image, 1)
const mediaButtons = [await page.locator('[data-tool3d]').count()]
await page.locator('[data-tool3d]').click()
await shot('v2-05a-media-row')
await importFile(page, video, 2)
mediaButtons.push(await page.locator('[data-tool3d]').count())
await ev(() => window.__editor.getState().addText())
mediaButtons.push(await page.locator('[data-tool3d]').count())
ok(mediaButtons.every((n) => n === 1), 'кнопка есть у картинки, видео и текста')
ok(app.errors.length === 0, `ошибок консоли нет: ${app.errors.length}`)
await app.close()
finish()
