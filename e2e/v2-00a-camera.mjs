// Этап 00a: камера статична, кадр снимает одна постоянная камера. Строки и кнопки камеры нет, закрепления нет.
// Слой в Z = 0 со 100% совпадает с исходником попиксельно. С этапа 05a кнопка 3D показывает стрелки и кольца,
// которые не мешают рамке и уголкам. Свободный вид только показывает камеру. Экспорт совпадает с превью.
import fs from 'node:fs'
import path from 'node:path'
import { exportFrame, exportTo, finish, fixtures, hookPng, importFile, near, ok, open, OUT, psnrOf, section } from './lib.mjs'

const { image } = fixtures()
const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const clip = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const settle = () => page.waitForTimeout(340)

const reset = (size = [1920, 1080]) =>
  ev((size) => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], rowView: {}, selection: [], keySelection: new Set(), graphOpen: false, graphFocus: null, range: null, gizmoSpace: 'local', showGuides: true, space: { ...S.getState().space, mode: 'frame', orbitSet: false } })
    S.getState().setProject({ width: size[0], height: size[1], fps: 30, background: '#000000' })
    window.__playback.seek(0)
  }, size)
const shape = (name, vals = {}, extra = {}) =>
  ev(({ name, vals, extra }) => {
    const S = window.__editor
    S.getState().addClip(window.__project.newShapeClip(S.getState().project, 0, { name, duration: 6, tool3d: true, ...extra }, vals))
    return S.getState().selection.at(-1)
  }, { name, vals, extra })
const select = async (id) => {
  await ev((id) => window.__editor.getState().select(id), id)
  await page.waitForTimeout(80)
}
const seek = async (f) => {
  await ev((f) => window.__playback.seek(f / 30 + 1e-4), f)
  await page.waitForTimeout(90)
}
const drag = async (x0, y0, x1, y1, opts = {}) => {
  if (opts.mods) for (const m of opts.mods) await page.keyboard.down(m)
  await page.mouse.move(x0, y0)
  await page.mouse.down()
  await page.mouse.move((x0 + x1) / 2, (y0 + y1) / 2, { steps: 4 })
  await page.mouse.move(x1, y1, { steps: 4 })
  await page.mouse.up()
  if (opts.mods) for (const m of opts.mods) await page.keyboard.up(m)
  await page.waitForTimeout(80)
}
/** Точка кольца, которую правда можно взять, и конец дуги в 55°. */
const ring = (id, t = 0.1) =>
  ev(({ id, t }) => {
    const g = document.querySelector(`[data-gizmo="${id}"]`)
    if (!g) return null
    const box = g.ownerSVGElement.getBoundingClientRect()
    const n = g.querySelector('[data-ring]').getAttribute('d').match(/-?[\d.]+/g).map(Number)
    const at = (i) => [box.left + n[((i % 72) + 72) % 72 * 2], box.top + n[((i % 72) + 72) % 72 * 2 + 1]]
    for (let i = 0; i < 72; i++) {
      const v = Math.round(t * 72) + i
      const [x, y] = at(v)
      if (document.elementFromPoint(x, y)?.closest('[data-gizmo]')?.getAttribute('data-gizmo') === id) {
        const [ex, ey] = at(v + 11)
        return { x, y, ex, ey }
      }
    }
    return null
  }, { id, t })
/** Опорная точка на экране. */
const pivotAt = async () => {
  const b = await page.locator('[data-anchor]').first().boundingBox()
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}
const hitAt = (x, y) =>
  ev(({ x, y }) => {
    const el = document.elementFromPoint(x, y)
    if (el?.closest('[data-gizmo]')) return el.closest('[data-gizmo]').getAttribute('data-gizmo')
    if (el?.closest('[data-selection-handle]')) return 'handle'
    if (el?.closest('[data-anchor]')) return 'anchor'
    if (el?.closest('[data-selection-frame]')) return 'frame'
    return el?.closest('[data-stage-input]') ? 'stage' : el?.tagName ?? null
  }, { x, y })
const rings = () => page.locator('[data-gizmo^="rotate"]').count()
const arrows = () => page.locator('[data-gizmo^="move"]').count()
const mode = () => ev(() => window.__editor.getState().space.mode)

// ---------------------------------------------------------------------------------------------
section('Камеры как объекта нет')
{
  await reset()
  const id = await shape('Слой', { size: [500, 300, 0], fill: [0.3, 0.7, 0.9, 1] })
  await page.waitForTimeout(150)
  ok((await page.locator('button[title^="Камера"]').count()) === 0, 'кнопки камеры на таймлайне нет')
  ok((await page.locator('[data-view-btn="drive"]').count()) === 0, '«Вести камеру» нет')
  ok((await ev(() => window.__nav.addCamera === undefined && window.__space.poseOfCamera === undefined)) === true, 'и кода камеры-слоя нет')
  ok((await page.locator('aside :text("Закрепить в кадре")').count()) === 0, '«Закрепить в кадре» нет')
  ok((await page.locator('aside [data-prop="focal"]').count()) === 0, 'настроек камеры нет')
  ok((await page.locator('[data-tl-row]').filter({ hasText: 'Камера' }).count()) === 0, 'строки камеры на таймлайне нет')
  ok((await page.locator('aside [data-prop="position"] [data-numfield]').count()) === 3, 'глубина доступна сразу')
  ok((await page.locator('aside [data-prop="rotation"] [data-numfield]').count()) === 3, 'поворот X Y Z доступен сразу')
  ok((await ev((id) => 'is3D' in window.__editor.getState().clips.find((c) => c.id === id), id)) === false, 'поля закрепления у слоя нет')
  const pose = await ev(() => window.__comp.view.pose)
  ok(near(pose.eye[0], 960) && near(pose.eye[1], 540) && near(pose.eye[2], -(1920 * 50) / 36, 1e-6) && pose.forward[2] === 1, `камера смотрит в центр кадра, 50 мм: ${pose.eye.map((v) => v.toFixed(0))}`)
}

// ---------------------------------------------------------------------------------------------
for (const [label, W, H] of [['9x16', 1080, 1920], ['16x9', 1920, 1080], ['1x1', 1080, 1080]]) {
  section(`Z = 0 и 100%: пиксель в пиксель, ${label}`)
  await reset([W, H])
  await importFile(page, image, 1)
  // Картинка 640×640, центр на целых: левый верхний угол на целых. Слой при 100% вписан в кадр, поэтому 1:1 с файлом — масштаб 1/k
  const cx = Math.round(W / 2)
  const cy = Math.round(H / 2)
  const fit = 1 / Math.min(W / 640, H / 640)
  await ev(({ cx, cy, fit }) => {
    const S = window.__editor
    const id = S.getState().clips[0].id
    window.__keys.writeProp(id, 'scale', [fit, fit, 1])
    window.__keys.writeProp(id, 'position', [cx, cy, 0])
    S.getState().select(null)
  }, { cx, cy, fit })
  await page.waitForTimeout(200)
  const src = fs.readFileSync(image).toString('base64')
  const d = await ev(async ({ src, cx, cy }) => {
    const bin = Uint8Array.from(atob(src), (c) => c.charCodeAt(0))
    const bmp = await createImageBitmap(new Blob([bin], { type: 'image/png' }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
    const cv = new OffscreenCanvas(bmp.width, bmp.height)
    const g = cv.getContext('2d', { willReadFrequently: true })
    g.drawImage(bmp, 0, 0)
    const ref = g.getImageData(0, 0, bmp.width, bmp.height).data
    const { data, W, H } = await window.__frame.framePixels(0)
    const x0 = cx - bmp.width / 2
    const y0 = cy - bmp.height / 2
    let max = 0
    let cnt = 0
    for (let y = 0; y < bmp.height; y++) {
      for (let x = 0; x < bmp.width; x++) {
        // Кадр отдаётся снизу вверх
        const i = ((H - 1 - (y0 + y)) * W + x0 + x) * 4
        const j = (y * bmp.width + x) * 4
        for (let k = 0; k < 3; k++) {
          const v = Math.abs(data[i + k] - ref[j + k])
          if (v) cnt++
          if (v > max) max = v
        }
      }
    }
    // Сразу за краем — фон: край не размыт
    const edge = []
    for (const [x, y] of [[x0 - 1, cy], [x0 + bmp.width, cy], [cx, y0 - 1], [cx, y0 + bmp.height]]) edge.push(data[((H - 1 - y) * W + x) * 4])
    return { max, cnt, edge, n: bmp.width * bmp.height * 3 }
  }, { src, cx, cy })
  ok(d.max <= 1, `картинка совпадает с исходником: отличий ${d.cnt} из ${d.n}, наибольшее ${d.max} уровень`)
  ok(d.edge.every((v) => v <= 1), `за краем сразу фон: ${d.edge}`)
}

// ---------------------------------------------------------------------------------------------
section('Кольца в виде «Камера»')
{
  await reset([1080, 1920])
  const id = await shape('Плашка', { size: [700, 450, 0], radius: 0, fill: [0.3, 0.7, 0.9, 1], position: [540, 960, 0] })
  await page.waitForTimeout(150)
  ok((await rings()) === 3 && (await arrows()) === 3, 'у выделенного слоя с 3D три кольца и три стрелки')
  ok((await page.locator('[data-selection-handle]').count()) === 4, 'и четыре уголка размера')
  const sw = await ev(() => document.querySelector('[data-gizmo="rotate:2"] [data-ring-half="front"] path:last-child').getAttribute('stroke-width'))
  ok(Number(sw) === 1.75, `единая толщина колец: ${sw} px`)
  await shot('v2-00a-rings-9x16')

  // Кольцо Z: только поворот Z, на дугу в 55°
  let c = await clip(id)
  let h = await ring('rotate:2')
  await drag(h.x, h.y, h.ex, h.ey)
  c = await clip(id)
  ok(near(Math.abs(c.props.rotation.v[2]), 55, 1.5) && c.props.rotation.v[0] === 0 && c.props.rotation.v[1] === 0, `кольцо Z: поворот ${c.props.rotation.v.map((v) => v.toFixed(1))}`)
  ok(c.props.position.v.join() === '540,960,0', 'позиция не сдвинулась')
  await settle()
  // ⌘Z отменяет одним шагом
  await page.keyboard.press('Meta+KeyZ')
  await page.waitForTimeout(80)
  c = await clip(id)
  ok(c.props.rotation.v[2] === 0, '⌘Z отменяет поворот')
  // Кольцо Y наклонено, берётся по эллипсу
  h = await ring('rotate:1')
  ok(!!h, 'наклонённое кольцо берётся мышью')
  await drag(h.x, h.y, h.ex, h.ey)
  c = await clip(id)
  ok(c.props.rotation.v[1] !== 0 && c.props.rotation.v[2] === 0, `кольцо Y: поворот ${c.props.rotation.v.map((v) => v.toFixed(1))}`)
  await settle()
  await shot('v2-00a-rings-tilted')
  await ev((id) => window.__keys.writeProp(id, 'rotation', [0, 0, 0]), id)
  await settle()

  // С секундомером кольцо ставит ключ
  await page.locator('aside [data-prop="rotation"] button[title*="анимацию"]').first().click()
  await page.waitForTimeout(100)
  await seek(20)
  h = await ring('rotate:2')
  await drag(h.x, h.y, h.ex, h.ey)
  c = await clip(id)
  ok(c.props.rotation.keys.length === 2 && c.props.rotation.keys[1].f === 20, `с секундомером ключ на плейхеде: кадры ${c.props.rotation.keys.map((k) => k.f)}`)
  ok(near(Math.abs(c.props.rotation.keys[1].v[2]), 55, 1.5), `и в нём новый поворот: ${c.props.rotation.keys[1].v[2].toFixed(1)}°`)
  await settle()
}

// ---------------------------------------------------------------------------------------------
section('Рамка и уголки работают как раньше')
{
  await reset()
  const id = await shape('Плашка', { size: [700, 450, 0], radius: 0, fill: [0.3, 0.7, 0.9, 1], position: [960, 540, 0] })
  await page.waitForTimeout(150)
  const p = await pivotAt()
  ok((await hitAt(p.x, p.y)) === 'anchor', 'в центре опорная точка, кольца её не закрывают')
  // Между наклонёнными линиями инструмента рамка остаётся доступна.
  const onLine = [[25, 25], [35, 35], [-25, 25], [-35, 35]]
  const hits = []
  for (const [dx, dy] of onLine) hits.push(await hitAt(p.x + dx, p.y + dy))
  ok(hits.every((x) => x === 'frame'), `около центра берётся рамка: ${hits.join()}`)
  let c0 = await clip(id)
  await drag(p.x + 25, p.y + 25, p.x + 125, p.y + 65)
  let c1 = await clip(id)
  ok(c1.props.position.v[0] !== c0.props.position.v[0] && c1.props.rotation.v.join() === '0,0,0', `за рамку двигается, а не вращается: ${c1.props.position.v.map((v) => v.toFixed(0))}`)
  await settle()
  // Клик мимо снимает выделение и кольца
  const box = await page.locator('[data-stage-input]').boundingBox()
  await page.mouse.click(box.x + 6, box.y + 6)
  await page.waitForTimeout(100)
  ok((await rings()) === 0, 'клик мимо: выделения и колец нет')
  await select(id)
  // Уголок размера: даже когда кольцо идёт прямо через него
  await reset()
  const k = await page.locator('[data-stage-input]').boundingBox().then((b) => b.width / 1920)
  // Правый нижний угол — точка кольца Z: S([R/√2, R/√2, 0]) в наклоне 28°/22°. R остаётся на нижней границе 60.
  const yaw = 28 * Math.PI / 180, pitch = 22 * Math.PI / 180
  const w = Math.round(2 * 60 / Math.SQRT2 * Math.cos(yaw) / k)
  const h = Math.round(2 * 60 / Math.SQRT2 * (Math.cos(pitch) - Math.sin(yaw) * Math.sin(pitch)) / k)
  const small = await shape('Маленький', { size: [w, h, 0], radius: 0, fill: [0.9, 0.5, 0.2, 1], position: [960, 540, 0] })
  await page.waitForTimeout(150)
  await shot('v2-00a-rings-small')
  const corner = await page.locator('[data-selection-handle="2"]').boundingBox()
  const cx = corner.x + corner.width / 2
  const cy = corner.y + corner.height / 2
  const distance = await ev(({ cx, cy }) => {
    const p = document.querySelector('[data-gizmo="rotate:2"] [data-ring]')
    const b = p.ownerSVGElement.getBoundingClientRect()
    let min = Infinity
    for (let i = 0; i <= 720; i++) { const q = p.getPointAtLength(p.getTotalLength() * i / 720); min = Math.min(min, Math.hypot(b.x + q.x - cx, b.y + q.y - cy)) }
    return min
  }, { cx, cy })
  ok(distance <= 1 && (await hitAt(cx, cy)) === 'handle', `кольцо через уголок (мимо на ${distance.toFixed(2)} px): берётся уголок`)
  c0 = await clip(small)
  await drag(cx, cy, cx + 50, cy + 50)
  c1 = await clip(small)
  ok(c1.props.scale.v[0] > c0.props.scale.v[0] && near(c1.props.scale.v[0], c1.props.scale.v[1], 1e-9), `уголок меняет размер: ${c1.props.scale.v[0].toFixed(2)}`)
  ok(c1.props.rotation.v.join() === '0,0,0', 'поворот не тронут')
  await settle()
  // Опорная точка на углу рамки лежит поверх уголка: берётся она, а не размер
  await ev((id) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    const size = c.props.size.v
    S.setState({ clips: S.getState().clips.map((x) => (x.id === id ? window.__path.moveAnchor(x, -size[0] / 2, -size[1] / 2, 0, 30, true) : x)) })
  }, small)
  await page.waitForTimeout(150)
  const c2 = await page.locator('[data-selection-handle="0"]').boundingBox()
  ok((await hitAt(c2.x + c2.width / 2, c2.y + c2.height / 2)) === 'anchor', 'опорная точка на углу рамки берётся поверх уголка')
  await settle()
}

// ---------------------------------------------------------------------------------------------
section('Когда колец нет')
{
  await reset()
  const id = await shape('Плашка', { size: [500, 300, 0], fill: [0.3, 0.7, 0.9, 1] }, { duration: 2 })
  await page.waitForTimeout(150)
  ok((await rings()) === 3, 'слой на плейхеде: кольца есть')
  await ev(() => window.__playback.play())
  await page.waitForTimeout(150)
  ok((await rings()) === 0, 'при воспроизведении скрыты')
  await ev(() => window.__playback.pause())
  await page.waitForTimeout(150)
  ok((await rings()) === 3, 'на паузе снова на месте')
  // Плейхед вне слоя: рамки нет, колец тоже
  await shape('Длинный', { size: [100, 100, 0], position: [200, 200, 0] }, { duration: 6 })
  await select(id)
  await seek(100)
  ok((await rings()) === 0, 'плейхед вне слоя: колец нет')
  await seek(0)
  // Несколько выделенных
  await ev(() => window.__editor.getState().setSelection(window.__editor.getState().clips.map((c) => c.id)))
  await page.waitForTimeout(100)
  ok((await rings()) === 0, 'несколько выделенных: колец нет')
  // Под замком
  await select(id)
  await ev((id) => window.__editor.getState().updateClip(id, { locked: true }), id)
  await page.waitForTimeout(100)
  ok((await rings()) === 0, 'слой под замком: колец нет')
  await ev((id) => window.__editor.getState().updateClip(id, { locked: false }), id)
  // Свет — без колец: куда он светит, задаёт точка цели
  await ev(() => window.__nav.addLight('spot'))
  await page.waitForTimeout(120)
  ok((await rings()) === 0, 'у света колец нет')
  ok((await page.locator('[data-light]').count()) === 1, 'значок света на месте')
  const lp0 = await ev(() => window.__editor.getState().clips.find((c) => c.kind === 'light').props.position.v)
  const lb = await page.locator('[data-light]').boundingBox()
  await drag(lb.x + lb.width / 2, lb.y + lb.height / 2, lb.x + lb.width / 2 + 40, lb.y + lb.height / 2 + 20)
  const lp1 = await ev(() => window.__editor.getState().clips.find((c) => c.kind === 'light').props.position.v)
  ok(lp1[0] !== lp0[0], 'значок света тянется')
  // Группа вращается так же
  await ev((id) => {
    window.__editor.getState().setSelection([id])
    window.__groups.groupSelection()
  }, id)
  await page.waitForTimeout(120)
  await page.locator('[data-tool3d]').click()
  await page.waitForTimeout(120)
  ok((await rings()) === 3, 'у группы с включённым 3D кольца есть')
}

// ---------------------------------------------------------------------------------------------
section('Виды: ⌥ только в свободном, камера неподвижна')
{
  await reset()
  const id = await shape('Плашка', { size: [500, 300, 0], fill: [0.3, 0.7, 0.9, 1], position: [960, 540, 0], rotation: [0, 25, 0] })
  await page.waitForTimeout(150)
  const box = await page.locator('[data-stage-input]').boundingBox()
  await drag(box.x + 20, box.y + 20, box.x + 120, box.y + 60, { mods: ['Alt'] })
  ok((await mode()) === 'frame', '⌥ + тянуть в виде «Камера»: вид не меняется')
  await page.mouse.move(box.x + 200, box.y + 200)
  await page.mouse.wheel(30, 20)
  await page.waitForTimeout(60)
  ok((await mode()) === 'frame', 'колёсико: тоже')
  await select(id)
  await page.locator('[data-view-btn="free"]').click()
  await page.waitForTimeout(200)
  ok((await mode()) === 'free', 'свободный вид открывается')
  ok((await page.locator('[data-frame-rect]').count()) === 1 && (await page.locator('[data-camera-eye]').count()) === 1, 'рамка кадра и камера видны')
  ok((await rings()) === 3 && (await arrows()) === 3, 'в свободном виде стрелки и кольца')
  await shot('v2-00a-free')
  const before = await ev(() => JSON.stringify(window.__editor.getState().clips))
  const pose0 = await ev(() => JSON.stringify(window.__comp.view.framePose))
  // За рамку кадра и значок камеры тянуть нечего: указатель проходит насквозь, выделение рамкой с пустого места
  const edge = await ev(() => {
    const g = document.querySelector('[data-frame-rect]')
    const b = g.ownerSVGElement.getBoundingClientRect()
    const q = g.getAttribute('points').split(' ').map((s) => s.split(',').map(Number))
    return { x: b.left + (q[0][0] + q[3][0]) / 2, y: b.top + (q[0][1] + q[3][1]) / 2 }
  })
  await drag(edge.x, edge.y, edge.x + 60, edge.y + 40)
  const eye = await page.locator('[data-camera-eye]').boundingBox()
  await drag(eye.x + eye.width / 2, eye.y + eye.height / 2, eye.x + 80, eye.y + 60)
  ok((await ev(() => JSON.stringify(window.__editor.getState().clips))) === before, 'рамку кадра и камеру не утащить: слои те же')
  ok((await ev(() => JSON.stringify(window.__comp.view.framePose))) === pose0, 'и камера на месте')
  // Навигация в свободном виде работает
  const o0 = await ev(() => window.__editor.getState().space.orbit)
  const sb = await page.locator('[data-stage-input]').boundingBox()
  await drag(sb.x + 30, sb.y + 30, sb.x + 130, sb.y + 70, { mods: ['Alt'] })
  const o1 = await ev(() => window.__editor.getState().space.orbit)
  ok(o1.yaw !== o0.yaw, '⌥ + тянуть в свободном виде вращает вид')
  ok((await ev(() => JSON.stringify(window.__editor.getState().clips))) === before, 'слои при этом те же')
  await page.keyboard.press('Backquote')
  await page.waitForTimeout(120)
  ok((await mode()) === 'frame', '` — обратно в камеру')
}

// ---------------------------------------------------------------------------------------------
section('Экспорт совпадает с превью')
{
  await reset([1080, 1920])
  await ev(() => {
    const S = window.__editor
    const P = window.__project
    const k = window.__keys
    S.getState().addClip(P.newShapeClip(S.getState().project, 0, { duration: 3 }, { size: [1400, 2200, 0], radius: 0, fill: [0.15, 0.2, 0.3, 1], position: [540, 960, 500] }))
    S.getState().addClip(P.newShapeClip(S.getState().project, 0, { duration: 3, motionBlur: true }, { size: [500, 300, 0], fill: [1, 0.4, 0.3, 1], position: [300, 700, 0] }))
    const a = S.getState().selection.at(-1)
    window.__playback.seek(1e-4)
    k.toggleAnim(a, 'position')
    k.toggleAnim(a, 'rotation')
    window.__playback.seek(2 + 1e-4)
    k.writeProp(a, 'position', [800, 1300, -300])
    k.writeProp(a, 'rotation', [30, 40, 200])
    window.__playback.seek(0)
    S.getState().addText({ text: 'Кадр', duration: 3 }, { position: [540, 400, 0] })
    S.getState().addClip(P.newLightClip(S.getState().project, 0, 'spot', { duration: 3 }, { position: [200, 200, -900], target: [540, 960, 300], coneAngle: 80 }))
    S.getState().addClip(P.newLightClip(S.getState().project, 0, 'ambient', { duration: 3 }))
    S.getState().select(null)
  })
  await page.waitForTimeout(300)
  await seek(30)
  await shot('v2-00a-export-scene')
  const file = await exportTo(page, 'v2-00a')
  let worst = Infinity
  let at = -1
  for (const n of [0, 15, 30, 45, 60, 89]) {
    const a = path.join(OUT, 'tmp-hook.png')
    const b = path.join(OUT, 'tmp-exp.png')
    await hookPng(page, n, a)
    exportFrame(file, n, b)
    const p = psnrOf(a, b)
    if (p < worst) {
      worst = p
      at = n
    }
  }
  ok(worst >= 36, `превью = экспорт: худший кадр ${at}, PSNR ${worst.toFixed(1)} дБ`)
}

ok(app.errors.length === 0, `нет ошибок в консоли: ${app.errors.length}`)
await app.close()
finish()
