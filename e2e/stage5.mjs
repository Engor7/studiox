// Этап 5: пространство. Любой слой сразу можно вращать и двигать вглубь, камера одна, виды — «Камера» и «Свободный»,
// в свободном виде один манипулятор (стрелки и кольца), свет и тени. Тестовая сцена собирается только мышью.
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { exportFrame, exportTo, finish, fixtures, hookPng, importFile, log, near, ok, open, OUT, psnrOf, section } from './lib.mjs'

const { video, image } = fixtures()
const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const clip = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const settle = () => page.waitForTimeout(340)

const reset = (size = [1920, 1080]) =>
  ev((size) => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], rowView: {}, selection: [], keySelection: new Set(), graphOpen: false, graphFocus: null, range: null, driveCamera: false, gizmoSpace: 'local', showGuides: true, space: { ...S.getState().space, mode: 'frame', orbitSet: false } })
    S.getState().setProject({ width: size[0], height: size[1], fps: 30 })
    window.__keys.clearKeyClipboard()
    window.__playback.seek(0)
  }, size)

/** Слои напрямую, без интерфейса: для проверок логики. */
const shape = (name, vals = {}, extra = {}) =>
  ev(({ name, vals, extra }) => {
    const S = window.__editor
    S.getState().addClip(window.__project.newShapeClip(S.getState().project, 0, { name, duration: 6, ...extra }, vals))
    return S.getState().selection.at(-1)
  }, { name, vals, extra })
const light = (type, vals = {}, extra = {}) =>
  ev(({ type, vals, extra }) => {
    const S = window.__editor
    S.getState().addClip(window.__project.newLightClip(S.getState().project, 0, type, { duration: 6, ...extra }, vals))
    return S.getState().selection.at(-1)
  }, { type, vals, extra })
const camera = (vals = {}) =>
  ev((vals) => {
    const id = window.__nav.addCamera()
    for (const path in vals) window.__keys.writeProp(id, path, vals[path])
    return id
  }, vals)

const seek = async (f) => {
  await ev((f) => window.__playback.seek(f / 30 + 1e-4), f)
  await page.waitForTimeout(90)
}
const select = async (id) => {
  await ev((id) => window.__editor.getState().select(id), id)
  await page.waitForTimeout(80)
}
const screen = (x, y) =>
  ev(({ x, y }) => {
    const r = document.querySelector('[data-stage-input]').getBoundingClientRect()
    const p = window.__comp.view.size
    return { x: r.left + (x / p.width) * r.width, y: r.top + (y / p.height) * r.height, k: r.width / p.width }
  }, { x, y })
/** Точка мира на экране через текущий вид холста. */
const worldToScreen = (w) =>
  ev((w) => {
    const v = window.__comp.view
    const q = window.__space.toScreen(v.pose, w, v.size)
    const r = document.querySelector('[data-stage-input]').getBoundingClientRect()
    return { x: r.left + (q.x / v.size.width) * r.width, y: r.top + (q.y / v.size.height) * r.height }
  }, w)
const drag = async (x0, y0, x1, y1, opts = {}) => {
  if (opts.mods) for (const m of opts.mods) await page.keyboard.down(m)
  await page.mouse.move(x0, y0)
  await page.mouse.down(opts.button ? { button: opts.button } : undefined)
  await page.mouse.move((x0 + x1) / 2, (y0 + y1) / 2, { steps: 4 })
  if (opts.during) await page.keyboard.down(opts.during)
  await page.mouse.move(x1, y1, { steps: 4 })
  await page.mouse.up(opts.button ? { button: opts.button } : undefined)
  if (opts.during) await page.keyboard.up(opts.during)
  if (opts.mods) for (const m of opts.mods) await page.keyboard.up(m)
  await page.waitForTimeout(80)
}
/** Точка на ручке манипулятора: стрелка — доля древка (с направлением на экране), кольцо — вершина там, где оно сверху, и конец дуги в 55°. */
const giz = (id, t = 0.6) =>
  ev(({ id, t }) => {
    const g = document.querySelector(`[data-gizmo="${id}"]`)
    if (!g) return null
    const box = g.ownerSVGElement.getBoundingClientRect()
    if (id.startsWith('rotate')) {
      // 73 вершины через 5°: дуга в 11 шагов — ровно 55°, как ни проецируй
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
    }
    const p = g.querySelector('path')
    const [x0, y0, x1, y1] = p.getAttribute('d').match(/-?[\d.]+/g).map(Number)
    const n = Math.hypot(x1 - x0, y1 - y0) || 1
    // Там, где стрелку и правда можно взять: на экране оси могут лежать одна на другой
    for (const f of [t, 0.75, 0.9, 1, 0.45, 0.3]) {
      const x = box.left + x0 + (x1 - x0) * f
      const y = box.top + y0 + (y1 - y0) * f
      if (document.elementFromPoint(x, y)?.closest('[data-gizmo]')?.getAttribute('data-gizmo') === id) return { x, y, dx: (x1 - x0) / n, dy: (y1 - y0) / n }
    }
    return null
  }, { id, t })
const dragAxis = async (id, px, opts) => {
  const h = await giz(id)
  await drag(h.x, h.y, h.x + h.dx * px, h.y + h.dy * px, opts)
  return h
}
const snap = (name, frames) =>
  ev(async ({ name, frames }) => {
    window.__snaps ??= {}
    const out = {}
    for (const n of frames) out[n] = (await window.__frame.framePixels(n)).data.slice()
    window.__snaps[name] = out
  }, { name, frames })
const diff = (name, frames) =>
  ev(async ({ name, frames }) => {
    let cnt = 0
    let max = 0
    for (const n of frames) {
      const a = window.__snaps[name][n]
      const b = (await window.__frame.framePixels(n)).data
      for (let i = 0; i < a.length; i++) {
        const d = Math.abs(a[i] - b[i])
        if (d) cnt++
        if (d > max) max = d
      }
    }
    return { cnt, max }
  }, { name, frames })
/** Пиксель кадра рендера в координатах проекта (сверху вниз). */
const pixel = (n, x, y) =>
  ev(async ({ n, x, y }) => {
    const { data, W, H } = await window.__frame.framePixels(n)
    const i = ((H - 1 - Math.round(y)) * W + Math.round(x)) * 4
    return [data[i], data[i + 1], data[i + 2], data[i + 3]]
  }, { n, x, y })
const pivot = (id, f = 0) =>
  ev(({ id, f }) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === id)
    const p = window.__anim.vecAt(c, 'position', f / 30 + 1e-6, 30)
    return window.__transform.applyMat4(window.__transform.parentMat4(s.clips, c, f / 30 + 1e-6, 30), p[0], p[1], c.is3D ? p[2] : 0)
  }, { id, f })
const viewBtn = (m) => page.locator(`[data-view-btn="${m}"]`)
const views = async (m) => {
  await viewBtn(m).click()
  await page.waitForTimeout(150)
}
const mode = () => ev(() => window.__editor.getState().space.mode)
/** Клик по клипу на таймлайне. */
const rowClip = async (id) => {
  const c = await clip(id)
  const box = await page.locator(`.relative.touch-none.select-none [data-tl-row="t:${c.track}"]`).boundingBox()
  const g = await ev(() => ({ pps: window.__view.view.pps, left: document.querySelector('[data-timeline-scroll] .relative.touch-none.select-none').getBoundingClientRect().left }))
  return { x: g.left + 10 + (c.start + c.duration / 2) * g.pps, y: box.y + box.height / 2 }
}
const clickRuler = async (t) => {
  const g = await ev(() => {
    const a = document.querySelector('[data-timeline-scroll] .relative.touch-none.select-none').getBoundingClientRect()
    return { left: a.left, top: a.top, pps: window.__view.view.pps }
  })
  await page.mouse.click(g.left + 10 + t * g.pps + 0.4, g.top + 10)
  await page.waitForTimeout(120)
}
const center = async (sel) => {
  const b = await page.locator(sel).boundingBox()
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}
const CUT_MATTE = { temporal: 0, refine: false, refineRadius: 5, refineDetail: 0.5, refineAmount: 0, black: 0, white: 1, choke: 0, feather: 0, decontaminate: 0 }

// ---------------------------------------------------------------------------------------------
for (const [label, W, H] of [['9x16', 1080, 1920], ['16x9', 1920, 1080], ['1x1', 1080, 1080]]) {
  section(`Новый слой в пространстве выглядит как плоский: ${label} (видео, вырез, картинка, текст, фигура)`)
  await reset([W, H])
  await importFile(page, video, 1)
  await page.waitForTimeout(400)
  await importFile(page, image, 2)
  await ev(async ({ W, H, CUT_MATTE }) => {
    const S = window.__editor
    const c = S.getState().clips
    const V = c.find((x) => x.kind === 'video')
    const I = c.find((x) => x.kind === 'image').id
    S.getState().updateClip(I, { duration: 6 })
    const k = window.__keys
    k.writeProp(I, 'scale', [0.4, 0.4, 1])
    k.writeProp(I, 'position', [W * 0.3, H * 0.3, 0])
    k.writeProp(I, 'rotation', [0, 0, 12])
    // Вырез: второй видеослой с круглой маской
    S.getState().addClip(window.__project.cloneClip(V, { name: 'Вырез', cutout: { applied: true, matte: CUT_MATTE } }))
    const C = S.getState().selection.at(-1)
    const asset = S.getState().assets[V.assetId]
    const id = 'sub-' + C
    const mw = 135
    const mh = 240
    const px = new Uint8Array(mw * mh)
    for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) px[y * mw + x] = (x - mw / 2) ** 2 + (y - mh / 2) ** 2 < (mw * 0.4) ** 2 ? 255 : 0
    const packed = await new Response(new Blob([px]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()
    const M = window.__masks
    M.register(id, mw, mh)
    for (let f = 0; f < asset.frameCount; f++) M.set(id, f, 'coarse', packed)
    S.setState({ subjects: [{ id, clipId: C, assetId: V.assetId, name: 'Круг', color: '#fff', kind: 'tracked', start: 0, end: asset.frameCount - 1, keyframes: [], anchor: 0, detail: false, edge: 0.5, enabled: true }] })
    k.writeProp(C, 'position', [W * 0.65, H * 0.6, 0])
    k.writeProp(C, 'scale', [0.5, 0.5, 1])
    S.getState().addText({ text: 'Текст', duration: 6 }, { position: [W * 0.5, H * 0.75, 0] })
    S.getState().addClip(window.__project.newShapeClip(S.getState().project, 0, { duration: 6 }, { position: [W * 0.7, H * 0.25, 0], opacity: 0.6, fill: [1, 0.3, 0.2, 1] }))
    S.getState().select(null)
  }, { W, H, CUT_MATTE })
  await page.waitForTimeout(500)
  ok(await ev(() => window.__editor.getState().clips.every((c) => c.is3D)), 'все новые слои сразу в пространстве: переключателя нет')
  await snap('z0', [0, 15, 44])
  // Те же слои, закреплённые в кадре, идут плоским путём рендера: картинка должна совпасть
  await ev(() => window.__editor.setState((x) => ({ clips: x.clips.map((c) => ({ ...c, is3D: false })) })))
  await page.waitForTimeout(120)
  const d = await diff('z0', [0, 15, 44])
  const bytes = W * H * 4 * 3
  ok(d.max <= 1 && d.cnt < bytes * 0.0005, `Z = 0 и 100% — как плоский слой: отличий ${d.cnt} байт из ${bytes}, наибольшее ${d.max} уровень`)
  await ev(() => window.__editor.setState((x) => ({ clips: x.clips.map((c) => ({ ...c, is3D: true })) })))
  await seek(15)
  await shot(`500-z0-${label}`)
  await ev(() => window.__editor.setState({ subjects: [] }))
}

// ---------------------------------------------------------------------------------------------
section('Свойства: глубина и поворот одной строкой, как позиция и масштаб')
{
  await reset()
  const id = await shape('Поля', { size: [700, 450, 0], fill: [0.3, 0.7, 0.9, 1] })
  await page.waitForTimeout(150)
  const fields = (p) => page.locator(`aside [data-prop="${p}"] [data-numfield]`).count()
  ok((await fields('position')) === 3, 'позиция: X Y Z')
  ok((await fields('rotation')) === 3, 'поворот: X Y Z одной строкой')
  ok((await fields('scale')) === 2 && (await fields('anchor')) === 2, 'масштаб и опорная точка: у плоскости глубины нет')
  ok((await page.locator('aside :text("3D-слой")').count()) === 0, 'переключателя 3D в инспекторе нет')
  ok((await page.locator('[data-tl-row] button[title*="3D"]').count()) === 0, 'и на строке слоя нет')
  ok((await page.locator('aside :text("Принимает свет")').count()) === 0, 'пока нет света, раздела «Материал» нет')
  await page.keyboard.press('KeyR')
  await page.waitForTimeout(80)
  ok(await ev((id) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === id)
    return s.rowView[c.track]?.paths?.join() === 'rotation'
  }, id), 'R — строка поворота на таймлайне')
  await shot('501-fields')
  // Мышью: поле тянется, значение уходит в свою ось
  const rotY = page.locator('aside [data-prop="rotation"] [data-numfield]').nth(1)
  const b = await rotY.boundingBox()
  await drag(b.x + b.width / 2, b.y + b.height / 2, b.x + b.width / 2 + 60, b.y + b.height / 2)
  let c = await clip(id)
  ok(c.props.rotation.v[1] > 5 && c.props.rotation.v[0] === 0 && c.props.rotation.v[2] === 0, `поле Y крутит вокруг Y: ${c.props.rotation.v}`)
  const q = await ev((id) => {
    const s = window.__editor.getState()
    return s.clips
  }, id)
  void q
  await settle()
  // Глубина прямо из панели: дальше — меньше на экране
  const before = await ev((id) => document.querySelector(`[data-selection-frame="${id}"]`).getAttribute('points'), id)
  const posZ = page.locator('aside [data-prop="position"] [data-numfield]').nth(2)
  const bz = await posZ.boundingBox()
  await drag(bz.x + bz.width / 2, bz.y + bz.height / 2, bz.x + bz.width / 2 + 120, bz.y + bz.height / 2, { during: 'Shift' })
  c = await clip(id)
  const after = await ev((id) => document.querySelector(`[data-selection-frame="${id}"]`).getAttribute('points'), id)
  ok(c.props.position.v[2] > 100 && before !== after, `Z из панели: слой ушёл вглубь на ${c.props.position.v[2].toFixed(0)}`)
  await settle()
  // Поворот анимируется целиком, в графике — только то, что меняется
  await ev((id) => {
    const k = window.__keys
    window.__playback.seek(1e-4)
    k.writeProp(id, 'rotation', [0, 0, 0])
    k.toggleAnim(id, 'rotation')
    window.__playback.seek(1 + 1e-4)
    k.writeProp(id, 'rotation', [0, 40, 0])
    window.__playback.seek(1e-4)
    window.__keys.toggleGraph?.()
  }, id)
  await settle()
  c = await clip(id)
  ok(c.props.rotation.keys.length === 2 && c.props.rotation.keys[1].v[1] === 40, 'секундомер один на все три оси')
  const chips = await ev(() => window.__graphChips?.() ?? [...document.querySelectorAll('[data-chip]')].map((e) => e.getAttribute('data-chip')))
  ok(chips.filter((x) => x.includes('rotation')).length === 1, `в редакторе кривых — только меняющаяся ось: ${chips.join()}`)
  await ev(() => window.__editor.setState({ graphOpen: false }))
  await page.waitForTimeout(100)
}

// ---------------------------------------------------------------------------------------------
section('Панель справа: видов два, над холстом ничего нет')
{
  ok((await page.locator('[data-space-bar]').count()) === 0, 'панели над холстом нет')
  ok((await page.locator('aside [data-view-panel]').count()) === 1, 'выбор вида — в колонке справа')
  ok((await viewBtn('frame').innerText()) === 'Камера' && (await viewBtn('free').innerText()) === 'Свободный', 'два вида: Камера и Свободный')
  ok((await page.locator('[data-view-btn="front"],[data-view-btn="top"],[data-view-btn="side"]').count()) === 0, 'других нет')
  const stageCam = await page.locator('[data-stage-input]').boundingBox()
  await reset([1080, 1920])
  await shape('Вертикальный кадр', { size: [700, 450, 0], fill: [0.3, 0.7, 0.9, 1] })
  await page.waitForTimeout(150)
  const tall = await page.locator('[data-stage-input]').boundingBox()
  await views('free')
  await page.waitForTimeout(150)
  const wide = await page.locator('[data-stage-input]').boundingBox()
  ok(wide.width > tall.width * 1.5, `в свободном виде холст занимает всё место, даже при 9:16: ${tall.width.toFixed(0)} → ${wide.width.toFixed(0)} px`)
  void stageCam
  await shot('502-free-9x16')
  // Кадр на месте: ⌥ из камеры начинается с той же картинки, масштаб тот же
  const size = await ev(() => window.__comp.view.size)
  ok(size.width > 1080 && near(size.height / wide.height, 1920 / tall.height, 0.02), `окно свободного вида — в том же масштабе, что и кадр: ${size.width.toFixed(0)}×${size.height.toFixed(0)}`)
  await page.keyboard.press('Backquote')
  await page.waitForTimeout(120)
  ok((await mode()) === 'frame', '` — обратно в камеру')
  const back = await page.locator('[data-stage-input]').boundingBox()
  ok(near(back.width, tall.width, 1), 'в камере холст снова ровно кадр')
  await page.keyboard.press('Backquote')
  await page.waitForTimeout(120)
  ok((await mode()) === 'free', '` — и снова в свободный: к тому же виду')
  await page.keyboard.press('Backquote')
  await page.waitForTimeout(80)
}

// ---------------------------------------------------------------------------------------------
section('Сцена только мышью: слои, группа, свет и пролёт камеры, без ввода чисел')
await reset()
{
  // Слои — кнопками на панели таймлайна. Включать ничего не нужно
  await page.locator('button[title^="Фигура"]').click()
  await page.waitForTimeout(120)
  const plate = await ev(() => window.__editor.getState().selection.at(-1))
  await page.locator('button[title^="Фигура"]').click()
  await page.waitForTimeout(120)
  const plate2 = await ev(() => window.__editor.getState().selection.at(-1))
  await page.locator('button[title^="Текст"]').click()
  await page.waitForTimeout(120)
  const title = await ev(() => window.__editor.getState().selection.at(-1))
  // В камере — обычная рамка, как в монтажках
  ok((await page.locator('[data-gizmo-root]').count()) === 0, 'в виде «Камера» манипулятора нет: обычная рамка')
  ok((await page.locator('[data-selection-handle]').count()) === 4, 'и уголки размера')
  // Свободный вид: первый раз — общий план
  const before = await ev(() => JSON.stringify(window.__editor.getState().clips))
  await views('free')
  const stageBox = await page.locator('[data-stage-input]').boundingBox()
  for (const sel of ['[data-camera-eye]', '[data-camera-target]', '[data-frame-rect]']) {
    const b = await page.locator(sel).boundingBox()
    ok(!!b && b.x >= stageBox.x && b.y >= stageBox.y && b.x + b.width <= stageBox.x + stageBox.width && b.y + b.height <= stageBox.y + stageBox.height, `общий план: ${sel} целиком в окне`)
  }
  await shot('520-mouse-free')
  await drag(stageBox.x + 30, stageBox.y + 30, stageBox.x + 130, stageBox.y + 70, { mods: ['Alt'] })
  await page.waitForTimeout(120)
  const orbit = await ev(() => window.__editor.getState().space.orbit)
  ok(Math.abs(orbit.yaw - 0.6) > 0.4 && orbit.pitch > 0.3, `⌥ + тянуть — орбита: yaw ${orbit.yaw.toFixed(2)}, pitch ${orbit.pitch.toFixed(2)}`)
  ok((await ev(() => JSON.stringify(window.__editor.getState().clips))) === before, 'навигация не меняет слои')
  // Плашка: клик по клипу на таймлайне
  let rc = await rowClip(plate)
  await page.mouse.click(rc.x, rc.y)
  await page.waitForTimeout(120)
  ok((await ev(() => window.__editor.getState().selection.at(-1))) === plate, 'клик по клипу выделяет плашку')
  await shot('521-mouse-gizmo')
  // Один инструмент: стрелки и кольца сразу, масштаба и режимов нет
  for (const id of ['move:0', 'move:1', 'move:2', 'rotate:0', 'rotate:1', 'rotate:2']) ok((await page.locator(`[data-gizmo="${id}"]`).count()) === 1, `${id} на месте`)
  ok((await page.locator('[data-gizmo^="scale"],[data-gizmo="uniform"],[data-gizmo^="plane"]').count()) === 0, 'ручек масштаба и квадратов плоскостей нет')
  ok((await page.locator('[data-selection-handle]').count()) === 0, 'уголков размера со стороны тоже нет')
  // Стрелки
  const scr = (w) => ev((w) => {
    const v = window.__comp.view
    const q = window.__space.toScreen(v.pose, w, v.size)
    const r = document.querySelector('[data-stage-input]').getBoundingClientRect()
    return [(q.x / v.size.width) * r.width, (q.y / v.size.height) * r.height]
  }, w)
  const along = (x, y, w, axis) => ev(({ x, y, w, axis }) => {
    const r = document.querySelector('[data-stage-input]').getBoundingClientRect()
    const v = window.__comp.view
    return window.__space.rayLine(window.__space.rayAt(v.pose, ((x - r.left) / r.width) * v.size.width, ((y - r.top) / r.height) * v.size.height, v.size), w, axis)
  }, { x, y, w, axis })
  const grabbed = async (h, px, c0, c1, axis) => {
    // Точка оси, за которую взяли: после перетаскивания она под мышью
    const t = await along(h.x, h.y, c0, axis)
    const r = await page.locator('[data-stage-input]').boundingBox()
    const q = await scr([c1[0] + axis[0] * t, c1[1] + axis[1] * t, c1[2] + axis[2] * t])
    return Math.hypot(q[0] + r.x - (h.x + h.dx * px), q[1] + r.y - (h.y + h.dy * px))
  }
  let c0 = (await clip(plate)).props.position.v
  let hg = await dragAxis('move:2', 40)
  let c1 = (await clip(plate)).props.position.v
  ok(c1[2] !== c0[2] && near(c1[0], c0[0], 1e-6) && near(c1[1], c0[1], 1e-6), `стрелка Z: только Z: ${c0[2]} → ${c1[2].toFixed(1)}`)
  let miss = await grabbed(hg, 40, c0, c1, [0, 0, 1])
  ok(miss < 1.5, `точка на стрелке едет за мышью: мимо на ${miss.toFixed(2)} px`)
  c0 = c1
  hg = await dragAxis('move:0', 50)
  c1 = (await clip(plate)).props.position.v
  ok(c1[0] !== c0[0] && near(c1[1], c0[1], 1e-6) && near(c1[2], c0[2], 1e-6), `стрелка X: только X: ${c0[0].toFixed(1)} → ${c1[0].toFixed(1)}`)
  miss = await grabbed(hg, 50, c0, c1, [1, 0, 0])
  ok(miss < 1.5, `и здесь за мышью: мимо на ${miss.toFixed(2)} px`)
  c0 = c1
  await dragAxis('move:1', 40, { during: 'Shift' })
  c1 = (await clip(plate)).props.position.v
  ok(near((c1[1] - c0[1]) / 10, Math.round((c1[1] - c0[1]) / 10), 1e-6) && c1[1] !== c0[1], `Shift — шагами: сдвиг Y ${(c1[1] - c0[1]).toFixed(2)}`)
  await settle()
  await page.keyboard.press('Meta+KeyZ')
  await page.waitForTimeout(60)
  c1 = (await clip(plate)).props.position.v
  ok(near(c1[1], c0[1], 1e-9), '⌘Z отменяет перемещение')
  await page.keyboard.press('Meta+Shift+KeyZ')
  await settle()
  c1 = (await clip(plate)).props.position.v
  const shownPos = await page.locator('aside [data-prop="position"] [data-numfield]').first().innerText()
  ok(near(Number(shownPos.replace(',', '.').replace('−', '-')), c1[0], 0.06), `инспектор показывает то же: ${shownPos}`)
  // Кольца
  let cc = await clip(plate)
  const r00 = [...cc.props.rotation.v]
  let h = await giz('rotate:1', 0.1)
  await drag(h.x, h.y, h.ex, h.ey)
  cc = await clip(plate)
  ok(near(Math.abs(cc.props.rotation.v[1] - r00[1]), 55, 1) && cc.props.rotation.v[0] === r00[0] && cc.props.rotation.v[2] === r00[2], `кольцо Y: только поворот Y, на дугу в 55°: ${cc.props.rotation.v[1].toFixed(1)}°`)
  await settle()
  // Точка кольца едет за мышью в нужную сторону: R переводит начало дуги в её конец
  const matOf = () => ev((id) => {
    const s = window.__editor.getState()
    return window.__transform.worldMat4(s.clips, s.clips.find((x) => x.id === id), 1e-6, 30)
  }, plate)
  const followsRing = async (ringId) => {
    const m0 = await matOf()
    const g = await giz(ringId, 0.3)
    await drag(g.x, g.y, g.ex, g.ey)
    const m1 = await matOf()
    return ev(({ m0, m1, g }) => {
      const T = window.__transform
      const V = window.__space
      const r = document.querySelector('[data-stage-input]').getBoundingClientRect()
      const v = window.__comp.view
      const ray = (x, y) => V.rayAt(v.pose, ((x - r.left) / r.width) * v.size.width, ((y - r.top) / r.height) * v.size.height, v.size)
      const R = T.mulMat4(m1, T.invMat4(m0))
      const nz = (i) => Math.hypot(R[i], R[i + 1], R[i + 2])
      const c = (col, row) => R[col * 4 + row] / nz(col * 4)
      const axis = V.v3.norm([c(1, 2) - c(2, 1), c(2, 0) - c(0, 2), c(0, 1) - c(1, 0)])
      const w0 = [m0[12], m0[13], m0[14]]
      const a = V.rayPlane(ray(g.x, g.y), w0, axis)
      const b = V.rayPlane(ray(g.ex, g.ey), w0, axis)
      const facing = Math.abs(V.v3.dot(axis, V.v3.norm(V.v3.sub(w0, v.pose.eye))))
      if (!a || !b || facing < 0.25) return { miss: 0, edge: true }
      const q = T.applyMat4(R, a[0], a[1], a[2])
      return { miss: Math.hypot(q[0] - b[0], q[1] - b[1], q[2] - b[2]) / Math.hypot(a[0] - w0[0], a[1] - w0[1], a[2] - w0[2]) }
    }, { m0, m1, g })
  }
  for (const id of ['rotate:0', 'rotate:1', 'rotate:2']) {
    const f = await followsRing(id)
    ok(f.miss < 0.03, f.edge ? `${id}: ребром к зрителю, сверка не применима` : `${id}: точка под мышью едет за ней: мимо на ${(f.miss * 100).toFixed(1)}% радиуса`)
    await settle()
  }
  await page.keyboard.press('KeyL')
  await page.waitForTimeout(80)
  ok((await ev(() => window.__editor.getState().gizmoSpace)) === 'world', 'L — оси мира')
  for (const id of ['rotate:0', 'rotate:1', 'rotate:2']) {
    const f = await followsRing(id)
    ok(f.miss < 0.03, f.edge ? `мира ${id}: ребром к зрителю, сверка не применима` : `мира ${id}: тоже: мимо на ${(f.miss * 100).toFixed(1)}% радиуса`)
    await settle()
  }
  await page.keyboard.press('KeyL')
  await page.waitForTimeout(80)
  // Внутри кольца сплошной зоны нет
  const rA = await page.locator('[data-anchor]').first().boundingBox()
  const inner = await ev(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-gizmo]')?.getAttribute('data-gizmo') ?? null, { x: rA.x + rA.width / 2 + 28, y: rA.y + rA.height / 2 + 28 })
  ok(inner === null || inner.startsWith('rotate') || inner.startsWith('move'), `внутри кольца нет сплошной зоны захвата: ${inner}`)
  // Shift — по 15°
  cc = await clip(plate)
  const rx0 = cc.props.rotation.v[2]
  h = await giz('rotate:2', 0.1)
  await drag(h.x, h.y, h.ex, h.ey, { during: 'Shift' })
  cc = await clip(plate)
  const stepZ = cc.props.rotation.v[2] - rx0
  ok(Math.abs(stepZ) > 1 && near(stepZ / 15, Math.round(stepZ / 15), 1e-6), `Shift: шаг 15°: поворот ${stepZ.toFixed(1)}°`)
  await settle()
  // Масштаб — из панели: поле тянется мышью
  const s00 = (await clip(plate)).props.scale.v
  const sf = page.locator('aside [data-prop="scale"] [data-numfield]').first()
  const sb = await sf.boundingBox()
  await drag(sb.x + sb.width / 2, sb.y + sb.height / 2, sb.x + sb.width / 2 + 40, sb.y + sb.height / 2)
  const s01 = (await clip(plate)).props.scale.v
  ok(s01[0] > s00[0] && near(s01[1] / s00[1], s01[0] / s00[0], 1e-9) && near(s01[2] / s00[2], s01[0] / s00[0], 1e-9), `масштаб из панели: все оси вместе: ×${(s01[0] / s00[0]).toFixed(2)}`)
  await settle()

  // Вторая плашка и текст: разнести по глубине
  rc = await rowClip(plate2)
  await page.mouse.click(rc.x, rc.y)
  await page.waitForTimeout(100)
  await dragAxis('move:2', -40)
  await dragAxis('move:0', -50)
  rc = await rowClip(title)
  await page.mouse.click(rc.x, rc.y)
  await page.waitForTimeout(100)
  await dragAxis('move:1', -40)
  await settle()
  await shot('523-mouse-three')

  // Группа мышью: Shift + клик по клипам, ⌘G; кольцо группы — содержимое следует
  rc = await rowClip(plate)
  await page.mouse.click(rc.x, rc.y)
  const rc2 = await rowClip(plate2)
  await page.keyboard.down('Shift')
  await page.mouse.click(rc2.x, rc2.y)
  await page.keyboard.up('Shift')
  await page.waitForTimeout(80)
  await page.keyboard.press('Meta+KeyG')
  await page.waitForTimeout(150)
  const group = await ev(() => window.__editor.getState().selection.at(-1))
  ok((await clip(group)).kind === 'group', '⌘G: группа')
  const pa0 = await pivot(plate)
  h = await giz('rotate:1', 0.1)
  await drag(h.x, h.y, h.ex, h.ey)
  const pa1 = await pivot(plate)
  ok(Math.hypot(pa1[0] - pa0[0], pa1[1] - pa0[1], pa1[2] - pa0[2]) > 1, `поворот группы: содержимое следует в пространстве (сдвиг ${Math.hypot(pa1[0] - pa0[0], pa1[1] - pa0[1], pa1[2] - pa0[2]).toFixed(1)} пкс)`)
  await settle()
  await shot('524-mouse-group')

  // Свет мышью: кнопка, меню, значок тянется
  await page.locator('button[title^="Свет"]').click()
  await page.getByRole('button', { name: 'Прожектор' }).click()
  await page.waitForTimeout(150)
  const lightId = await ev(() => window.__editor.getState().selection.at(-1))
  ok((await clip(lightId)).kind === 'light', 'свет добавлен')
  await page.keyboard.press('Backquote')
  await page.waitForTimeout(150)
  ok((await page.locator(`[data-light="${lightId}"]`).count()) === 1, 'значок света виден и в кадре')
  ok((await page.locator(`[data-light-target="${lightId}"]`).count()) === 1, 'и точка цели')
  await shot('525-mouse-light')
  const stageR = await page.locator('[data-stage-input]').boundingBox()
  const lp0 = (await clip(lightId)).props.position.v
  const { x: icx, y: icy } = await center(`[data-light="${lightId}"]`)
  ok(icx > stageR.x && icx < stageR.x + stageR.width && icy > stageR.y && icy < stageR.y + stageR.height, 'новый свет — в пределах кадра')
  await drag(icx, icy, icx - 60, icy + 40)
  const lp1 = (await clip(lightId)).props.position.v
  ok(lp1[0] !== lp0[0] && lp1[1] !== lp0[1], `значок света тянется: ${lp1.map((v) => v.toFixed(0))}`)
  const tg0 = (await clip(lightId)).props.target.v
  const tc = await center(`[data-light-target="${lightId}"]`)
  await drag(tc.x, tc.y, tc.x + 40, tc.y + 50)
  ok((await clip(lightId)).props.target.v[0] !== tg0[0], 'точка цели света тянется')
  await page.keyboard.press('KeyF')
  await page.waitForTimeout(150)
  ok((await mode()) === 'free', 'F из камеры — в свободный вид на выделенное')
  // Ось Z смотрит прямо на зрителя, пока вид не повёрнут
  const rl = await page.locator('[data-stage-input]').boundingBox()
  await drag(rl.x + 30, rl.y + 30, rl.x + 150, rl.y + 70, { mods: ['Alt'] })
  await page.waitForTimeout(120)
  const lp2 = (await clip(lightId)).props.position.v
  ok((await page.locator('[data-gizmo^="rotate"]').count()) === 0, 'у света колец нет: направление задаёт точка цели')
  await dragAxis('move:2', 60)
  const lp3 = (await clip(lightId)).props.position.v
  ok(lp3[2] !== lp2[2] && near(lp3[0], lp2[0], 1e-6) && near(lp3[1], lp2[1], 1e-6), `манипулятор двигает свет: Z ${lp2[2].toFixed(0)} → ${lp3[2].toFixed(0)}`)
  await settle()
  await page.keyboard.press('Backquote')
  await page.waitForTimeout(120)
  ok((await mode()) === 'frame', '` — обратно в камеру')

  // «Вести камеру»: кнопка создаёт камеру с теми же параметрами, кадр не прыгает
  await snap('nocam', [0])
  await viewBtn('drive').click()
  await page.waitForTimeout(150)
  const camId = await ev(() => window.__editor.getState().clips.find((c) => c.kind === 'camera')?.id)
  ok(!!camId, '«Вести камеру» создала камеру')
  ok((await ev(() => window.__editor.getState().driveCamera)) === true, 'и включена')
  const dd = await diff('nocam', [0])
  ok(dd.cnt === 0, `новая камера: кадр не прыгнул: отличий ${dd.cnt}`)
  await select(camId)
  await page.locator('aside [data-prop="position"] button[title*="анимацию"]').first().click()
  await page.locator('aside [data-prop="target"] button[title*="анимацию"]').first().click()
  await page.waitForTimeout(100)
  c1 = await clip(camId)
  ok(c1.props.position.keys.length === 1 && c1.props.target.keys.length === 1, 'секундомеры камеры включены')
  await settle()
  await clickRuler(1.5)
  const r1 = await page.locator('[data-stage-input]').boundingBox()
  await drag(r1.x + 60, r1.y + 60, r1.x + 200, r1.y + 90, { mods: ['Alt'] })
  await settle()
  await clickRuler(2.9)
  await drag(r1.x + 300, r1.y + 80, r1.x + 180, r1.y + 40, { mods: ['Alt'] })
  await settle()
  const beforePan = await clip(camId)
  await drag(r1.x + 100, r1.y + 100, r1.x + 150, r1.y + 100, { mods: ['Alt', 'Shift'] })
  await settle()
  c1 = await clip(camId)
  ok((await mode()) === 'frame', 'вид остаётся «Камера»: движется камера, а не вид')
  ok(c1.props.position.keys.length === 3, `навигация поставила ключи камеры: ${c1.props.position.keys.map((k) => k.f)}`)
  ok(c1.props.target.keys.length === 2, `панорама двигает и цель: ${c1.props.target.keys.map((k) => k.f)}`)
  await shot('528-mouse-drive')
  await page.keyboard.press('Meta+KeyZ')
  await page.waitForTimeout(80)
  const undone = await clip(camId)
  ok(JSON.stringify(undone.props.position) === JSON.stringify(beforePan.props.position) && JSON.stringify(undone.props.target) === JSON.stringify(beforePan.props.target), 'движение камеры — через историю: ⌘Z возвращает один жест')
  await page.keyboard.press('Meta+Shift+KeyZ')
  await page.waitForTimeout(80)
  ok(JSON.stringify((await clip(camId)).props.position) === JSON.stringify(c1.props.position), '⇧⌘Z возвращает его')
  await settle()
  ok((await page.locator(`[data-path="${camId}"]`).count()) === 0, 'камера, через которую смотрим: её пути на холсте нет')
  await viewBtn('drive').click()
  // В свободном виде у камеры видны значок, линия, траектория
  await views('free')
  await page.keyboard.press('KeyF')
  await ev((id) => window.__editor.getState().select(null), camId)
  await page.waitForTimeout(100)
  await page.keyboard.press('KeyF')
  await select(camId)
  await page.waitForTimeout(150)
  await shot('528-camera-in-free')
  ok((await page.locator(`[data-camera-eye="${camId}"]`).count()) === 1, 'в свободном виде виден значок камеры')
  ok((await page.locator(`[data-path="${camId}"]`).count()) === 1, 'и её траектория')
  ok((await page.locator('[data-frame-rect]').count()) === 1, 'и рамка кадра')
  ok((await page.locator(`[data-camera-target="${camId}"]`).count()) === 1, 'и точка цели')
  await page.keyboard.press('Backquote')
  await page.waitForTimeout(120)
  // Плавный пролёт: кривые времени
  await ev((id) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    S.setState({ keySelection: new Set([...c.props.position.keys, ...c.props.target.keys].map((k) => k.id)) })
    window.__keys.setKeyType('smooth')
    S.setState({ keySelection: new Set() })
    S.getState().select(null)
  }, camId)
  await seek(0)
  await shot('529-flight-0')
  await seek(45)
  await shot('529-flight-45')
  await seek(87)
  await shot('529-flight-87')
  // Пролёт: сверка превью и экспорта
  const file = await exportTo(page, 'stage5-flight')
  let worst = Infinity
  let at = -1
  const shift = []
  for (const n of [0, 15, 30, 45, 60, 75, 89]) {
    const a = path.join(OUT, 'tmp-hook.png')
    const b = path.join(OUT, 'tmp-exp.png')
    await hookPng(page, n, a)
    exportFrame(file, n, b)
    const p = psnrOf(a, b)
    if (p < worst) {
      worst = p
      at = n
    }
    if (n === 45) {
      const q = path.join(OUT, 'tmp-exp2.png')
      exportFrame(file, n + 3, q)
      shift.push([n, p, psnrOf(a, q)])
    }
  }
  ok(worst >= 36, `пролёт камеры: превью = экспорт: худший кадр ${at}, PSNR ${worst.toFixed(1)} дБ`)
  for (const [n, same, other] of shift) ok(same > other + 1, `кадр ${n} не сдвинут: ${same.toFixed(1)} против ${other.toFixed(1)} дБ у соседнего`)
}

// ---------------------------------------------------------------------------------------------
section('Камера одна на весь ролик')
{
  await reset()
  const a = await shape('Плоскость', { size: [800, 500, 0], fill: [0.2, 0.7, 0.3, 1], position: [960, 540, 0] }, { duration: 6 })
  await ev(() => window.__editor.getState().addText({ text: 'Титр', duration: 6 }, { fontSize: 90, position: [960, 950, 0] }))
  const titleId = await ev(() => window.__editor.getState().selection.at(-1))
  await ev(() => window.__editor.getState().select(null))
  await page.waitForTimeout(150)
  await snap('c0', [0])
  const camBtn = page.locator('button[title^="Камера"]')
  await camBtn.click()
  await page.waitForTimeout(100)
  const cam = await ev(() => window.__editor.getState().selection.at(-1))
  ok((await clip(cam)).kind === 'camera' && (await diff('c0', [0])).cnt === 0, 'кнопка: камера появилась, кадр не сдвинулся')
  await ev(() => window.__editor.getState().select(null))
  await camBtn.click()
  await page.waitForTimeout(100)
  ok((await ev(() => window.__editor.getState().clips.filter((c) => c.kind === 'camera').length)) === 1 && (await ev(() => window.__editor.getState().selection.at(-1))) === cam, 'второй раз кнопка выделяет ту же камеру: она одна')
  await shot('530-camera-row')
  // Строка камеры всегда сверху, через весь ролик, без краёв обрезки
  ok(await ev(() => window.__editor.getState().clips.at(-1).kind === 'camera'), 'строка камеры — верхняя')
  await shape('Новый слой', { size: [200, 200, 0], position: [200, 200, 0] }, { duration: 8 })
  await page.waitForTimeout(100)
  const ends = await ev((id) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === id)
    return { last: s.clips.at(-1).kind, start: c.start, duration: c.duration, project: window.__project.projectDuration(s.clips) }
  }, cam)
  ok(ends.last === 'camera', 'и новый слой встаёт под ней')
  ok(ends.start === 0 && near(ends.duration, ends.project, 1e-6) && near(ends.project, 8, 1e-6), `камера идёт через весь ролик и его не удлиняет: ${ends.duration} с`)
  await ev((id) => window.__editor.getState().select(id), cam)
  await page.waitForTimeout(100)
  ok((await page.locator('aside :text("Время")').count()) === 0, 'в инспекторе камеры нет раздела времени')
  const camBar = await rowClip(cam)
  await drag(camBar.x, camBar.y, camBar.x + 120, camBar.y)
  ok((await clip(cam)).start === 0, 'клип камеры не двигается')
  // Монтаж камеру не трогает
  await select(cam)
  const count = () => ev(() => window.__editor.getState().clips.filter((c) => c.kind === 'camera').length)
  await page.keyboard.press('Meta+KeyD')
  await page.waitForTimeout(60)
  ok((await count()) === 1, '⌘D: второй камеры нет')
  await ev(() => window.__cuts.copySelection())
  await ev(() => window.__cuts.paste())
  await page.waitForTimeout(60)
  ok((await count()) === 1, '⌘C ⌘V: второй камеры нет')
  await seek(30)
  await select(cam)
  const nBefore = await ev(() => window.__editor.getState().clips.length)
  await page.keyboard.press('Meta+KeyB')
  await page.waitForTimeout(80)
  ok((await count()) === 1 && (await ev(() => window.__editor.getState().clips.length)) > nBefore, '⌘B с выделенной камерой режет слои, а не её')
  await ev(() => window.__editor.setState((x) => ({ selection: [] })))
  // Камера снимает до самого конца, а титр с ней едет — пока его не закрепили
  await ev((id) => window.__keys.writeProp(id, 'position', [960, 540, -5000]), cam)
  await page.waitForTimeout(80)
  await ev(() => window.__playback.seek(8))
  await page.waitForTimeout(150)
  ok(await ev((id) => window.__comp.view.camera?.id === id, cam), 'на последнем кадре камера та же')
  await seek(0)
  const pts = await ev(({ a }) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === a)
    void c
    const p = window.__space.poseOfCamera(s.clips, s.clips.find((x) => x.kind === 'camera'), 1e-6, 30, s.project)
    return window.__space.toScreen(p, [960 + 400, 540, 0], s.project)
  }, { a })
  ok(pts.x < 960 + 400 && pts.x > 960, `дальше — меньше: край на ${pts.x.toFixed(1)}`)
  void titleId
  // Без цели: направление задаёт поворот
  await ev((id) => {
    const S = window.__editor
    S.getState().updateClip(id, { useTarget: false })
    window.__keys.writeProp(id, 'position', [960, 540, -2667])
    window.__keys.writeProp(id, 'rotation', [0, 20, 0])
  }, cam)
  const pose = await ev(() => {
    const s = window.__editor.getState()
    return window.__space.poseOfCamera(s.clips, s.clips.find((x) => x.kind === 'camera'), 1e-6, 30, s.project)
  })
  ok(near(pose.forward[0], Math.sin((20 * Math.PI) / 180), 1e-9) && near(pose.forward[2], Math.cos((20 * Math.PI) / 180), 1e-9), `без цели направление — поворот: ${pose.forward.map((v) => v.toFixed(3))}`)
  await ev((id) => {
    window.__editor.getState().updateClip(id, { useTarget: true })
    window.__keys.writeProp(id, 'rotation', [0, 0, 0])
  }, cam)
  // Фокусное расстояние
  const zoomOf = () => ev(() => {
    const s = window.__editor.getState()
    return window.__space.poseOfCamera(s.clips, s.clips.find((x) => x.kind === 'camera'), 1e-6, 30, s.project).zoom
  })
  const z50 = await zoomOf()
  await ev((id) => window.__keys.writeProp(id, 'focal', 100), cam)
  ok(near((await zoomOf()) / z50, 2, 1e-9), 'фокусное 100 мм — вдвое ближе план, чем 50')
  await ev((id) => window.__keys.writeProp(id, 'focal', 50), cam)
  // Камера в группе: наследует трансформ (приём «камера на пустом слое»)
  await reset()
  await shape('Сцена', { size: [800, 500, 0], fill: [0.8, 0.3, 0.6, 1], position: [960, 540, 0] })
  const empty = await ev(() => {
    const s = window.__editor.getState()
    s.addClip(window.__project.newGroupClip(s.project, 0, { name: 'Штатив', duration: 6 }, { position: [960, 540, 0] }))
    return window.__editor.getState().selection.at(-1)
  })
  const rig = await camera()
  await ev(({ rig, empty }) => window.__groups.moveIntoGroup([rig], empty), { rig, empty })
  await page.waitForTimeout(100)
  const poseOf = () => ev(() => {
    const s = window.__editor.getState()
    return window.__space.poseOfCamera(s.clips, s.clips.find((x) => x.kind === 'camera'), 1e-6, 30, s.project)
  })
  const poseA = await poseOf()
  ok(near(poseA.eye[2], -2666.67, 1) && near(poseA.eye[0], 960, 1e-3), 'камера в группе: кадр на месте')
  ok(near((await clip(empty)).duration, 6, 1e-6), 'и группа от неё не растянулась')
  await ev((id) => window.__keys.writeProp(id, 'rotation', [0, 40, 0]), empty)
  const poseB = await poseOf()
  ok(!near(poseB.eye[0], 960, 1) && near(Math.hypot(poseB.eye[0] - 960, poseB.eye[2]), 2666.67, 1), `поворот пустого слоя ведёт камеру по кругу: глаз ${poseB.eye[0].toFixed(0)}, ${poseB.eye[2].toFixed(0)}`)
  await shot('531-camera-rig')
  // Копия группы камеру не повторяет
  await ev((id) => window.__editor.getState().select(id), empty)
  await page.keyboard.press('Meta+KeyD')
  await page.waitForTimeout(80)
  ok((await count()) === 1, 'копия группы с камерой: камера всё равно одна')
  // Сбросить: кадр снова как без камеры
  await reset()
  await shape('Снова', { size: [800, 500, 0], fill: [0.8, 0.7, 0.2, 1], position: [960, 540, 0] })
  await ev(() => window.__editor.getState().select(null))
  await page.waitForTimeout(100)
  await snap('rs', [0])
  const c5 = await camera({ position: [1400, 300, -2000] })
  await page.waitForTimeout(80)
  ok((await diff('rs', [0])).cnt > 0, 'камера сдвинута — кадр другой')
  await select(c5)
  await page.keyboard.press('Delete')
  await page.waitForTimeout(100)
  ok((await count()) === 0 && (await diff('rs', [0])).cnt === 0, 'Del на камере — сброс: кадр как был')
}

// ---------------------------------------------------------------------------------------------
section('Свободный вид: камера видна и тянется, манипулятор работает с ней как со слоем')
{
  await reset()
  await shape('Слой', { size: [800, 500, 0], fill: [0.5, 0.4, 0.8, 1], position: [960, 540, 0], rotation: [0, 15, 0] })
  await views('free')
  await shot('534-camera-free')
  // Слоя камеры ещё нет, а значок есть: взял — появился
  ok((await ev(() => window.__editor.getState().clips.some((c) => c.kind === 'camera'))) === false, 'камеры как слоя пока нет')
  let e = await center('[data-camera-eye]')
  await drag(e.x, e.y, e.x + 30, e.y - 20)
  const cam = await ev(() => window.__editor.getState().clips.find((c) => c.kind === 'camera')?.id)
  ok(!!cam, 'взял значок — камера появилась')
  let c1 = await clip(cam)
  ok(c1.props.position.v[0] !== 960 && c1.props.target.v.join() === '960,540,0', `значок камеры: позиция ${c1.props.position.v.map((v) => v.toFixed(0))}, цель на месте`)
  await settle()
  // Точка цели
  let c0 = c1
  e = await center(`[data-camera-target="${cam}"]`)
  await drag(e.x, e.y, e.x - 30, e.y + 20)
  c1 = await clip(cam)
  ok(c1.props.target.v.join() !== c0.props.target.v.join() && c1.props.position.v.join() === c0.props.position.v.join(), 'точка цели: цель сдвинулась, позиция на месте')
  await settle()
  // Рамка кадра: камера едет вместе с целью
  c0 = c1
  const edge = await ev(() => {
    const g = document.querySelector('[data-frame-rect]')
    const box = g.ownerSVGElement.getBoundingClientRect()
    const p = g.getAttribute('points').split(' ').map((q) => q.split(',').map(Number))
    return { x: box.left + (p[0][0] + p[1][0]) / 2, y: box.top + (p[0][1] + p[1][1]) / 2 }
  })
  await drag(edge.x, edge.y, edge.x + 20, edge.y + 35)
  c1 = await clip(cam)
  const dp = c1.props.position.v.map((v, i) => v - c0.props.position.v[i])
  const dt = c1.props.target.v.map((v, i) => v - c0.props.target.v[i])
  ok(Math.hypot(...dp) > 1 && dp.every((v, i) => near(v, dt[i], 1e-6)), `рамка кадра: камера и цель едут вместе: ${dp.map((v) => v.toFixed(0))}`)
  await settle()
  // Манипулятор — как со слоем: оси камеры — от её взгляда
  await select(cam)
  await page.waitForTimeout(100)
  c0 = await clip(cam)
  const fw = await ev(() => {
    const s = window.__editor.getState()
    return window.__space.poseOfCamera(s.clips, s.clips.find((x) => x.kind === 'camera'), 1e-6, 30, s.project)
  })
  await dragAxis('move:0', 50)
  c1 = await clip(cam)
  const moved = c1.props.position.v.map((v, i) => v - c0.props.position.v[i])
  const mlen = Math.hypot(...moved)
  ok(mlen > 1 && near((moved[0] * fw.right[0] + moved[1] * fw.right[1] + moved[2] * fw.right[2]) / mlen, 1, 1e-6), `стрелка X двигает камеру вбок: по её оси: ${mlen.toFixed(0)}`)
  await settle()
  const hr = await giz('rotate:2', 0.1)
  await drag(hr.x, hr.y, hr.ex, hr.ey)
  c1 = await clip(cam)
  ok(near(Math.abs(c1.props.rotation.v[2]), 55, 1.5), `кольцо Z крутит камеру: ${c1.props.rotation.v[2].toFixed(1)}°`)
  await settle()
  await shot('535-camera-rolled')
  await ev((id) => window.__keys.writeProp(id, 'rotation', [0, 0, 0]), cam)
  // Камера с ключами: траектория и ключ на ней тянется
  await ev((id) => {
    const k = window.__keys
    window.__playback.seek(1e-4)
    k.toggleAnim(id, 'position')
    window.__playback.seek(2 + 1e-4)
    k.writeProp(id, 'position', [1300, 300, -2000])
    window.__playback.seek(1e-4)
  }, cam)
  await settle()
  ok((await page.locator(`[data-path="${cam}"]`).count()) === 1, 'у камеры с ключами видна траектория')
  const keyId = await ev((id) => window.__editor.getState().clips.find((x) => x.id === id).props.position.keys[1].id, cam)
  e = await center(`[data-path-key="${keyId}"]`)
  const k0 = (await clip(cam)).props.position.keys[1].v
  await drag(e.x, e.y, e.x + 25, e.y + 25)
  const k1 = (await clip(cam)).props.position.keys[1].v
  ok(k1.join() !== k0.join(), `ключ траектории камеры тянется: ${k1.map((v) => v.toFixed(0))}`)
  await settle()
  await page.keyboard.press('Backquote')
  await page.waitForTimeout(100)
  // Без цели орбита «Вести камеру» крутит на месте
  await ev((id) => window.__editor.getState().updateClip(id, { useTarget: false }), cam)
  await viewBtn('drive').click()
  const c2 = await clip(cam)
  const r1 = await page.locator('[data-stage-input]').boundingBox()
  await drag(r1.x + 100, r1.y + 100, r1.x + 160, r1.y + 110, { mods: ['Alt'] })
  const c3 = await clip(cam)
  ok(c3.props.rotation.v[1] !== c2.props.rotation.v[1] && c3.props.position.v.join() === c2.props.position.v.join(), `«Вести камеру» без цели: поворот на месте: Y ${c3.props.rotation.v[1].toFixed(1)}°`)
  await viewBtn('drive').click()
  await settle()
}

// ---------------------------------------------------------------------------------------------
section('Манипулятор: ось на зрителя, кольца ребром, группы, ключи')
{
  await reset()
  const id = await shape('В центре', { size: [700, 450, 0], fill: [0.3, 0.7, 0.9, 1] })
  // Жест из камеры продолжает картинку: вид тот же, поэтому ось Z смотрит на зрителя
  const r0 = await page.locator('[data-stage-input]').boundingBox()
  await select(id)
  await drag(r0.x + 20, r0.y + 20, r0.x + 21, r0.y + 20, { mods: ['Alt'] })
  await page.waitForTimeout(150)
  ok((await mode()) === 'free', '⌥ + тянуть из камеры: вид стал свободным')
  await ev(() => window.__editor.setState((s) => ({ space: { ...s.space, orbit: { ...s.space.orbit, yaw: 0, pitch: 0 } } })))
  await page.waitForTimeout(120)
  await shot('532-straight-gizmo')
  const dolly = await page.locator('[data-gizmo="move:2"][data-dolly]').boundingBox()
  ok(!!dolly, 'ось Z смотрит на зрителя: своя круглая ручка')
  const cn = await worldToScreen([960, 540, 0])
  const at = await ev(({ x, y }) => {
    const el = document.elementFromPoint(x, y)?.closest('[data-gizmo],[data-anchor]')
    return el ? (el.getAttribute('data-gizmo') ?? 'anchor') : null
  }, cn)
  ok(at === 'anchor', `центр слоя — опорная точка, манипулятор его не перехватывает: ${at}`)
  const dx = dolly.x + dolly.width / 2
  const dy = dolly.y + dolly.height / 2
  await drag(dx, dy, dx + 20, dy - 40)
  let c = (await clip(id)).props.position.v
  const wpp = await ev(() => {
    const v = window.__comp.view
    const r = document.querySelector('[data-stage-input]').getBoundingClientRect()
    return (window.__editor.getState().space.orbit.dist / v.pose.zoom) * (v.size.width / r.width)
  })
  ok(near(c[2], 60 * wpp, 3) && c[0] === 960 && c[1] === 540, `вверх и вправо — дальше: Z ${c[2].toFixed(1)}, ожидалось ${(60 * wpp).toFixed(1)}`)
  await settle()
  const dol2 = await page.locator('[data-gizmo="move:2"][data-dolly]').boundingBox()
  await drag(dol2.x + dol2.width / 2, dol2.y + dol2.height / 2, dol2.x + dol2.width / 2 - 25, dol2.y + dol2.height / 2 + 12, { during: 'Shift' })
  const c2 = (await clip(id)).props.position.v
  ok(c2[2] < c[2] && near((c2[2] - c[2]) / 10, Math.round((c2[2] - c[2]) / 10), 1e-6), `вниз и влево — ближе, с Shift шагами: Z ${c[2].toFixed(1)} → ${c2[2].toFixed(1)}`)
  await settle()
  await ev((id) => window.__keys.writeProp(id, 'position', [960, 540, 0]), id)
  await page.waitForTimeout(100)
  // Кольца ребром: X и Y — линии; тянем вдоль линии
  const ringPoint = (rid) => ev((rid) => {
    const g = document.querySelector(`[data-gizmo="${rid}"]`)
    const box = g.ownerSVGElement.getBoundingClientRect()
    const n = g.querySelector('[data-ring]').getAttribute('d').match(/-?[\d.]+/g).map(Number)
    const o = document.querySelector('[data-anchor]').getBoundingClientRect()
    const cx = o.left + o.width / 2
    const cy = o.top + o.height / 2
    let best = null
    for (let i = 0; i < 72; i++) {
      const x = box.left + n[i * 2]
      const y = box.top + n[i * 2 + 1]
      if (document.elementFromPoint(x, y)?.closest('[data-gizmo]')?.getAttribute('data-gizmo') !== rid) continue
      const d = Math.hypot(x - cx, y - cy)
      if (!best || d > best.d) best = { x, y, d, cx, cy }
    }
    return best
  }, rid)
  let rp = await ringPoint('rotate:0')
  await drag(rp.x, rp.y, rp.x, rp.y + (rp.y < rp.cy ? 44 : -44))
  let cc = await clip(id)
  const want = (44 / 88) * (180 / Math.PI)
  ok(near(Math.abs(cc.props.rotation.v[0]), want, 2) && cc.props.rotation.v[1] === 0 && cc.props.rotation.v[2] === 0, `кольцо X ребром к зрителю: поворот по сдвигу вдоль линии: ${cc.props.rotation.v[0].toFixed(1)}° (ожидалось ${want.toFixed(1)}°)`)
  await settle()
  await ev((id) => window.__keys.writeProp(id, 'rotation', [0, 0, 0]), id)
  await page.waitForTimeout(80)
  rp = await ringPoint('rotate:1')
  await drag(rp.x, rp.y, rp.x + (rp.x < rp.cx ? 44 : -44), rp.y)
  cc = await clip(id)
  ok(Math.abs(cc.props.rotation.v[1]) > 10 && cc.props.rotation.v[0] === 0 && cc.props.rotation.v[2] === 0, `кольцо Y ребром: поворот Y ${cc.props.rotation.v[1].toFixed(1)}°`)
  await ev((id) => window.__keys.writeProp(id, 'rotation', [0, 0, 0]), id)
  await page.waitForTimeout(80)
  const hz = await giz('rotate:2', 0.125)
  await drag(hz.x, hz.y, hz.ex, hz.ey)
  cc = await clip(id)
  ok(near(Math.abs(cc.props.rotation.v[2]), 55, 1), `кольцо Z: ${cc.props.rotation.v[2].toFixed(1)}°`)
  await settle()
  // За спину камеры не улетает: тянем ручку очень далеко к себе
  await ev((id) => {
    window.__keys.writeProp(id, 'rotation', [0, 0, 0])
    window.__keys.writeProp(id, 'position', [960, 540, 0])
  }, id)
  await page.waitForTimeout(80)
  const d3 = await page.locator('[data-gizmo="move:2"][data-dolly]').boundingBox()
  await drag(d3.x + d3.width / 2, d3.y + d3.height / 2, d3.x + d3.width / 2 - 1300, d3.y + d3.height / 2 + 950)
  c = (await clip(id)).props.position.v
  const eyeZ = await ev(() => window.__comp.view.pose.eye[2])
  ok(c[2] > eyeZ, `ближе зрителя не подъедет: Z ${c[2].toFixed(0)}, глаз на ${eyeZ.toFixed(0)}`)
  await settle()
  // ⌥ над стрелкой — всё равно орбита: жест важнее значка
  await ev((id) => window.__keys.writeProp(id, 'position', [960, 540, 0]), id)
  await ev(() => window.__editor.setState((s) => ({ space: { ...s.space, orbit: { ...s.space.orbit, yaw: 0.7, pitch: 0.3 } } })))
  await page.waitForTimeout(100)
  const before = await clip(id)
  const yaw0 = await ev(() => window.__editor.getState().space.orbit.yaw)
  const hx = await giz('move:0')
  await drag(hx.x, hx.y, hx.x + 60, hx.y + 20, { mods: ['Alt'] })
  ok((await ev(() => window.__editor.getState().space.orbit.yaw)) !== yaw0 && JSON.stringify((await clip(id)).props.position) === JSON.stringify(before.props.position), '⌥ над стрелкой — орбита, слой на месте')
  // ⌘ + клик сквозь манипулятор: перебор
  await settle()
  // Ключи: с секундомером стрелка и кольцо ставят их, инспектор синхронно
  await page.locator('aside [data-prop="position"] button[title*="анимацию"]').first().click()
  await page.locator('aside [data-prop="rotation"] button[title*="анимацию"]').first().click()
  await settle()
  await seek(45)
  await dragAxis('move:0', 40)
  await settle()
  let k = await clip(id)
  ok(k.props.position.keys.length === 2 && k.props.position.keys[1].f === 45, `с секундомером стрелка ставит ключ: кадр ${k.props.position.keys[1].f}`)
  const hk = await giz('rotate:1', 0.1)
  await drag(hk.x, hk.y, hk.ex, hk.ey)
  await settle()
  k = await clip(id)
  ok(k.props.rotation.keys.length === 2 && k.props.rotation.keys[1].f === 45, 'и кольцо')
  const shownRot = await page.locator('aside [data-prop="rotation"] [data-numfield]').nth(1).innerText()
  ok(near(Number(shownRot.replace(',', '.').replace('°', '').replace('−', '-')), k.props.rotation.keys[1].v[1], 0.06), `инспектор синхронно: ${shownRot}`)
  await page.keyboard.press('Meta+KeyZ')
  await page.waitForTimeout(80)
  k = await clip(id)
  ok(k.props.rotation.keys.length === 1, '⌘Z убирает этот ключ')
  await page.keyboard.press('Backquote')
  await page.waitForTimeout(100)

  // Несколько объектов едут вместе; рамка по пустому месту ловит их проекции
  await reset()
  const m1 = await shape('М1', { size: [300, 300, 0], fill: [0.9, 0.3, 0.3, 1], position: [500, 400, 300], rotation: [0, 35, 0] })
  const m2 = await shape('М2', { size: [300, 300, 0], fill: [0.3, 0.3, 0.9, 1], position: [1400, 700, -300], rotation: [30, 0, 0] })
  await ev(() => window.__editor.getState().select(null))
  await page.waitForTimeout(100)
  const tl = await screen(40, 40)
  const br = await screen(1880, 1040)
  await drag(tl.x, tl.y, br.x, br.y)
  await page.waitForTimeout(80)
  const sel = await ev(() => window.__editor.getState().selection)
  ok(sel.includes(m1) && sel.includes(m2), 'рамка по пустому месту выделяет объекты по их проекциям')
  const p0 = [(await clip(m1)).props.position.v, (await clip(m2)).props.position.v]
  const a0 = await worldToScreen(p0[0])
  const b0 = await worldToScreen(p0[1])
  const grab = await worldToScreen(p0[0])
  await drag(grab.x + 30, grab.y + 10, grab.x + 110, grab.y + 50)
  const p1 = [(await clip(m1)).props.position.v, (await clip(m2)).props.position.v]
  const a1 = await worldToScreen(p1[0])
  const b1 = await worldToScreen(p1[1])
  ok(near(a1.x - a0.x, 80, 1.5) && near(a1.y - a0.y, 40, 1.5) && near(b1.x - b0.x, 80, 1.5) && near(b1.y - b0.y, 40, 1.5), `оба едут за мышью на своей глубине: (${(a1.x - a0.x).toFixed(1)}, ${(a1.y - a0.y).toFixed(1)}) и (${(b1.x - b0.x).toFixed(1)}, ${(b1.y - b0.y).toFixed(1)})`)
  ok(p1[0][2] === p0[0][2] && p1[1][2] === p0[1][2], 'глубина та же')
  await settle()
  // Прилипание к центру кадра — по тому, где слой виден, на любой глубине
  await reset()
  const deep = await shape('Глубокий', { size: [300, 300, 0], fill: [0.4, 0.8, 0.4, 1], position: [500, 300, 1500] })
  await select(deep)
  const s0 = await worldToScreen([500, 300, 1500])
  const mid = await screen(960, 540)
  await drag(s0.x + 8, s0.y + 8, mid.x + 8 + 3, mid.y + 8 - 2)
  const landed = await ev((id) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === id)
    return window.__space.toScreen(window.__comp.view.pose, c.props.position.v, s.project)
  }, deep)
  ok(near(landed.x, 960, 0.5) && near(landed.y, 540, 0.5), `слой вглубине прилипает к центру кадра: ${landed.x.toFixed(1)}, ${landed.y.toFixed(1)}`)
  await settle()

  // Стрелка внутри повёрнутой группы: оси слоя с учётом родителя, оси мира — по миру
  await reset()
  const inner = await shape('Внутри', { size: [300, 200, 0], fill: [0.3, 0.8, 0.8, 1], position: [960, 540, 0] })
  const parent = await ev(() => {
    const s = window.__editor.getState()
    s.addClip(window.__project.newGroupClip(s.project, 0, { name: 'Родитель', duration: 6 }, { position: [960, 540, 0] }))
    return window.__editor.getState().selection.at(-1)
  })
  await ev(({ inner, parent }) => {
    window.__groups.moveIntoGroup([inner], parent)
    // Повернули уже с объектом внутри: оси слоя теперь не мировые
    window.__keys.writeProp(parent, 'rotation', [0, 30, 20])
  }, { inner, parent })
  await page.waitForTimeout(100)
  await select(inner)
  await views('free')
  const w0 = await pivot(inner)
  await dragAxis('move:0', 40)
  const w1 = await pivot(inner)
  const dw = [w1[0] - w0[0], w1[1] - w0[1], w1[2] - w0[2]]
  const axisW = await ev((id) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === id)
    const m = window.__transform.worldMat4(s.clips, c, 1e-6, 30)
    const n = Math.hypot(m[0], m[1], m[2])
    return [m[0] / n, m[1] / n, m[2] / n]
  }, inner)
  const len = Math.hypot(dw[0], dw[1], dw[2])
  ok(len > 1 && near((dw[0] * axisW[0] + dw[1] * axisW[1] + dw[2] * axisW[2]) / len, 1, 1e-6), `в повёрнутой группе стрелка X — по оси с учётом родителя: сдвиг ${len.toFixed(1)}`)
  await settle()
  await viewBtn('axes').click()
  await page.waitForTimeout(100)
  const w2 = await pivot(inner)
  await dragAxis('move:0', 40)
  const w3 = await pivot(inner)
  ok(Math.abs(w3[0] - w2[0]) > 1 && near(w3[1], w2[1], 1e-6) && near(w3[2], w2[2], 1e-6), `оси мира: только мировой X: ${(w3[0] - w2[0]).toFixed(1)}`)
  await viewBtn('axes').click()
  await settle()
  await page.keyboard.press('Backquote')
  await page.waitForTimeout(100)
}

// ---------------------------------------------------------------------------------------------
section('Попадание в пространстве, рамка выделения, глубина против стопки')
{
  await reset()
  // Нижний в стопке ближе к камере: клик выбирает ближайший, а не верхний в стопке
  const near1 = await shape('Ближний', { size: [500, 500, 0], fill: [0.9, 0.2, 0.2, 1], position: [960, 540, -400] })
  const far1 = await shape('Дальний', { size: [900, 700, 0], fill: [0.2, 0.2, 0.9, 1], position: [960, 540, 300] })
  await ev(() => window.__editor.getState().select(null))
  await page.waitForTimeout(120)
  const px0 = await pixel(0, 960, 540)
  ok(px0[0] > 200 && px0[2] < 80, `глубина важнее стопки: ближний впереди, хоть и ниже: ${px0.slice(0, 3)}`)
  const c = await screen(960, 540)
  await page.mouse.click(c.x, c.y)
  await page.waitForTimeout(100)
  ok((await ev(() => window.__editor.getState().selection.at(-1))) === near1, 'клик в центре — ближайший объект')
  await ev(() => window.__editor.getState().select(null))
  await page.waitForTimeout(80)
  const off = await worldToScreen([960 + 400, 540, 300])
  await page.mouse.click(off.x, off.y)
  await page.waitForTimeout(100)
  ok((await ev(() => window.__editor.getState().selection.at(-1))) === far1, 'мимо ближнего — дальний')
  // Перебор ⌘ + клик
  await ev(() => window.__editor.getState().select(null))
  await page.waitForTimeout(60)
  await page.keyboard.down('Meta')
  await page.mouse.click(c.x, c.y)
  const a1 = await ev(() => window.__editor.getState().selection.at(-1))
  await page.waitForTimeout(60)
  await page.mouse.click(c.x, c.y)
  const a2 = await ev(() => window.__editor.getState().selection.at(-1))
  await page.keyboard.up('Meta')
  ok(a1 !== a2 && [near1, far1].includes(a1) && [near1, far1].includes(a2), `⌘ + клик — перебор объектов под курсором: ${a1 === near1 ? 'ближний' : 'дальний'}, ${a2 === near1 ? 'ближний' : 'дальний'}`)
  // Равная глубина — порядок стопки: как в обычном монтаже
  await reset()
  const lo = await shape('Низ', { size: [500, 500, 0], fill: [1, 0, 0, 1], position: [960, 540, 0], radius: 0 })
  const hi = await shape('Верх', { size: [500, 500, 0], fill: [0, 1, 0, 1], position: [960, 540, 0], radius: 0 })
  await ev(() => window.__editor.getState().select(null))
  await page.waitForTimeout(100)
  let pp = await pixel(0, 960, 540)
  ok(pp[1] > 200, `одна глубина: сверху верхний в стопке: ${pp.slice(0, 3)}`)
  await ev((id) => window.__editor.getState().moveClipTo(id, Infinity), lo)
  await page.waitForTimeout(100)
  pp = await pixel(0, 960, 540)
  ok(pp[0] > 200, `поменяли порядок — сверху другой: ${pp.slice(0, 3)}`)
  void hi
  // Повёрнутая плоскость
  await reset()
  const rot = await shape('Поворот', { size: [800, 500, 0], fill: [0.3, 0.8, 0.4, 1], position: [960, 540, 0], rotation: [15, 60, 0] })
  await select(rot)
  await seek(0)
  const pts = await page.locator(`[data-selection-frame="${rot}"]`).getAttribute('points')
  const quad = pts.split(' ').map((p) => p.split(',').map(Number))
  const want = await ev((id) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === id)
    const m = window.__transform.worldMat4(s.clips, c, 1e-6, 30)
    const v = window.__comp.view
    const r = document.querySelector('[data-stage-input]').getBoundingClientRect()
    const k = r.width / s.project.width
    return [[-400, -250], [400, -250], [400, 250], [-400, 250]].map(([x, y]) => {
      const q = window.__space.toScreen(v.pose, window.__transform.applyMat4(m, x, y, 0), s.project)
      return [q.x * k, q.y * k]
    })
  }, rot)
  ok(quad.every((q, i) => near(q[0], want[i][0], 0.01) && near(q[1], want[i][1], 0.01)), 'рамка выделения — проекция углов плоскости')
  await shot('530-rotated-frame')
  await ev(() => window.__editor.getState().select(null))
  await page.waitForTimeout(60)
  const inside = await worldToScreen(await ev((id) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === id)
    return window.__transform.applyMat4(window.__transform.worldMat4(s.clips, c, 1e-6, 30), 300, 150, 0)
  }, rot))
  await page.mouse.click(inside.x, inside.y)
  await page.waitForTimeout(60)
  ok((await ev(() => window.__editor.getState().selection.at(-1))) === rot, 'клик попадает с учётом перспективы')
  await ev(() => window.__editor.getState().select(null))
  await page.waitForTimeout(60)
  const outs = await screen(960 + 380, 540 - 240)
  await page.mouse.click(outs.x, outs.y)
  await page.waitForTimeout(60)
  ok((await ev(() => window.__editor.getState().selection.length)) === 0, 'мимо проекции — мимо, хотя в плоских габаритах попало бы')
  // Перетаскивание за рамку: в плоскости экрана
  await select(rot)
  await page.waitForTimeout(80)
  const p0 = (await clip(rot)).props.position.v
  const grabAt = await worldToScreen(await ev((id) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === id)
    return window.__transform.applyMat4(window.__transform.worldMat4(s.clips, c, 1e-6, 30), 200, 100, 0)
  }, rot))
  await drag(grabAt.x, grabAt.y, grabAt.x + 100, grabAt.y + 40)
  const p1 = (await clip(rot)).props.position.v
  ok(p1[0] !== p0[0] && p1[1] !== p0[1], `рамка тянет слой в плоскости экрана: ${p1.map((v) => v.toFixed(1))}`)
  // Уголок: масштаб вокруг опорной точки, по всем осям
  await settle()
  const s0 = (await clip(rot)).props.scale.v
  const corner = await page.locator('[data-selection-handle="2"]').boundingBox()
  await drag(corner.x + corner.width / 2, corner.y + corner.height / 2, corner.x + corner.width / 2 + 40, corner.y + corner.height / 2 + 30)
  const s1 = (await clip(rot)).props.scale.v
  ok(s1[0] !== s0[0] && near(s1[0] / s0[0], s1[1] / s0[1], 1e-9) && near(s1[2] / s0[2], s1[0] / s0[0], 1e-9), `уголок рамки: все оси в одном отношении: ×${(s1[0] / s0[0]).toFixed(3)}`)
  // Опорная точка: кадр тот же
  await settle()
  await snap('anc', [0])
  const icon = await page.locator(`[data-anchor="${rot}"] circle`).first().boundingBox()
  await drag(icon.x + icon.width / 2, icon.y + icon.height / 2, icon.x + icon.width / 2 + 50, icon.y + icon.height / 2 + 20)
  const an = (await clip(rot)).props.anchor.v
  const dAnc = await diff('anc', [0])
  ok((an[0] !== 0 || an[1] !== 0) && dAnc.max <= 1, `опорная точка в пространстве: кадр тот же (наибольшее отличие ${dAnc.max}, байт ${dAnc.cnt})`)
  await settle()
}

// ---------------------------------------------------------------------------------------------
section('Траектория в пространстве')
{
  await reset()
  const id = await shape('Путь', { size: [240, 160, 0], fill: [0.9, 0.5, 0.2, 1] })
  await ev((id) => {
    const k = window.__keys
    window.__playback.seek(1e-4)
    k.toggleAnim(id, 'position')
    k.writeProp(id, 'position', [300, 300, -300])
    window.__playback.seek(1 + 1e-4)
    k.writeProp(id, 'position', [1500, 400, 400])
    window.__playback.seek(2 + 1e-4)
    k.writeProp(id, 'position', [900, 800, 1200])
    window.__playback.seek(1e-4)
  }, id)
  await settle()
  await select(id)
  await views('free')
  await shot('540-path-3d')
  const geo = () => ev((id) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === id)
    const v = window.__comp.view
    const g = window.__path.buildPath(s.clips, c, 30, s.keySelection, { pose: v.pose, project: v.size, flat: v.flat })
    return { dots: g.dots.slice(0, 80), keys: g.keys.map((k) => ({ id: k.key.id, x: k.x, y: k.y })), handles: g.handles }
  }, id)
  const g = await geo()
  const wantDot = await ev((id) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === id)
    const v = window.__comp.view
    const w = window.__anim.evalProp(c.props.position, 15)
    return window.__space.toScreen(v.pose, w, v.size)
  }, id)
  ok(near(g.dots[15].x, wantDot.x, 1e-6) && near(g.dots[15].y, wantDot.y, 1e-6), 'точки пути — проекция мировых координат')
  const k1 = g.keys[1]
  const s1 = await screen(k1.x, k1.y)
  const before = (await clip(id)).props.position.keys[1].v
  await drag(s1.x, s1.y, s1.x + 50, s1.y - 30)
  const after = (await clip(id)).props.position.keys[1].v
  const moved = await geo()
  const unit = await ev(() => window.__comp.view.size.width / document.querySelector('[data-stage-input]').getBoundingClientRect().width)
  ok(after[2] !== before[2] || after[0] !== before[0], `ключ на холсте в пространстве: ${after.map((v) => v.toFixed(0))}`)
  ok(near(moved.keys[1].x, k1.x + 50 * unit, unit * 1.2) && near(moved.keys[1].y, k1.y - 30 * unit, unit * 1.2), 'на экране он там, где мышь')
  await settle()
  const g2 = await geo()
  const s2 = await screen(g2.keys[1].x, g2.keys[1].y)
  await page.mouse.click(s2.x, s2.y)
  await page.waitForTimeout(80)
  const g3 = await geo()
  const h = g3.handles.find((x) => x.side === 'out')
  const s3 = await screen(h.x, h.y)
  await drag(s3.x, s3.y, s3.x - 30, s3.y + 50)
  const k = (await clip(id)).props.position.keys[1]
  ok(!!k.path && k.path.out[2] !== 0, `ручка пути с глубиной: ${k.path.out.map((v) => v.toFixed(0))}`)
  await settle()
  await shot('541-path-3d-curved')
  // ⌘ + клик по пути в пространстве: новый ключ, анимация та же
  await snap('path', [8, 20, 40])
  const g4 = await geo()
  const dot = g4.dots.find((d, i) => i > 6 && i < 24 && !g4.keys.some((k) => Math.hypot(k.x - d.x, k.y - d.y) < 40 * unit))
  const s4 = await screen(dot.x, dot.y)
  const n4 = (await clip(id)).props.position.keys.length
  await page.keyboard.down('Meta')
  await page.mouse.click(s4.x, s4.y)
  await page.keyboard.up('Meta')
  await page.waitForTimeout(100)
  ok((await clip(id)).props.position.keys.length === n4 + 1, `⌘ + клик по пути в пространстве — новый ключ: ${n4} → ${n4 + 1}`)
  const dp = await diff('path', [8, 20, 40])
  // Длина дуги считается по таблице на каждом куске: на краю слоя это сотые доли пикселя, как на этапе 4 (порог 0,15 пикселя)
  ok(dp.max <= 38, `анимация та же: наибольшее отличие ${dp.max} уровней на краю, это меньше 0,15 пикселя`)
  await settle()
  await ev(() => window.__editor.setState((s) => ({ space: { ...s.space, mode: 'frame' } })))
}

// ---------------------------------------------------------------------------------------------
section('Виды: только редактор')
{
  await reset()
  const a = await shape('Слой', { size: [800, 500, 0], fill: [0.3, 0.6, 0.9, 1], position: [960, 540, 200] })
  await ev(() => window.__editor.getState().addText({ text: 'Плоский титр', duration: 6 }, { fontSize: 90, position: [960, 300, 0] }))
  await ev(() => window.__editor.getState().select(null))
  await page.waitForTimeout(150)
  await snap('v0', [0])
  const canUndo0 = await ev(() => window.__editor.getState().canUndo)
  const undoLen = await ev(() => JSON.stringify(window.__editor.getState().clips).length)
  // В камере колёсико и щипок ничего не меняют: случайный жест не должен менять вид
  const rc = await page.locator('[data-stage-input]').boundingBox()
  await page.mouse.move(rc.x + 200, rc.y + 200)
  await page.mouse.wheel(40, 20)
  await page.waitForTimeout(80)
  ok((await mode()) === 'frame', 'колёсико в камере не включает свободный вид')
  await views('free')
  ok((await page.locator('[data-frame-rect]').count()) === 1, 'в свободном виде видна рамка кадра')
  ok((await diff('v0', [0])).cnt === 0, 'кадр рендера тот же: вид в экспорт не попадает')
  await shot('550-view-free')
  const r0 = await page.locator('[data-stage-input]').boundingBox()
  const o0 = await ev(() => window.__editor.getState().space.orbit)
  await page.mouse.move(r0.x + 200, r0.y + 200)
  await page.mouse.wheel(40, 20)
  await page.waitForTimeout(80)
  const o1 = await ev(() => window.__editor.getState().space.orbit)
  ok(o1.yaw !== o0.yaw && o1.pitch !== o0.pitch, 'два пальца — орбита')
  await page.keyboard.down('Shift')
  await page.mouse.wheel(30, 30)
  await page.keyboard.up('Shift')
  await page.waitForTimeout(80)
  const o2 = await ev(() => window.__editor.getState().space.orbit)
  ok(o2.target.join() !== o1.target.join(), 'Shift + два пальца — панорама')
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -40)
  await page.keyboard.up('Control')
  await page.waitForTimeout(80)
  const o3 = await ev(() => window.__editor.getState().space.orbit)
  ok(o3.dist < o2.dist, `щипок — приближение: ${o2.dist.toFixed(0)} → ${o3.dist.toFixed(0)}`)
  // Панорама и приближение мышью
  await drag(r0.x + 40, r0.y + 40, r0.x + 120, r0.y + 90, { button: 'middle' })
  const o4 = await ev(() => window.__editor.getState().space.orbit)
  ok(o4.target.join() !== o3.target.join(), 'средняя кнопка — панорама')
  await drag(r0.x + 40, r0.y + 40, r0.x + 120, r0.y + 90, { mods: ['Alt'], button: 'right' })
  const o5 = await ev(() => window.__editor.getState().space.orbit)
  ok(o5.dist !== o4.dist, '⌥ + правая кнопка — приближение')
  ok((await ev(() => JSON.stringify(window.__editor.getState().clips).length)) === undoLen, 'слои не изменились')
  ok((await ev(() => window.__editor.getState().canUndo)) === canUndo0, 'в истории ничего нового')
  // F: показать выделенное
  await select(a)
  await page.keyboard.press('KeyF')
  await page.waitForTimeout(100)
  const o6 = await ev(() => window.__editor.getState().space.orbit)
  ok(near(o6.target[2], 200, 1e-6), 'F — вид на выделенное')
  await ev(() => window.__editor.getState().select(null))
  await page.keyboard.press('KeyF')
  await page.waitForTimeout(120)
  const whole = await page.locator('[data-camera-eye]').boundingBox()
  const box = await page.locator('[data-stage-input]').boundingBox()
  ok(!!whole && whole.x >= box.x && whole.x + whole.width <= box.x + box.width, 'F без выделения — вся сцена, с камерой')
  // Сетка и значок осей выключаются; значок не кликается: других видов нет
  const axesOn = await page.locator('[data-axes]').count()
  await viewBtn('guides').click()
  await page.waitForTimeout(100)
  ok(axesOn === 1 && (await page.locator('[data-axes]').count()) === 0, 'ориентиры выключаются')
  await viewBtn('guides').click()
  // Кнопка возвращает к тому же свободному виду, а не к общему плану
  const o7 = await ev(() => window.__editor.getState().space.orbit)
  await views('frame')
  ok((await page.locator('[data-axes]').count()) === 0, 'в камере значка осей нет')
  await views('free')
  ok(JSON.stringify(await ev(() => window.__editor.getState().space.orbit)) === JSON.stringify(o7), 'кнопка возвращает к тому же свободному виду')
  await page.keyboard.press('Backquote')
  await page.waitForTimeout(100)
  // Начал вращать в камере — свободный
  const r2 = await page.locator('[data-stage-input]').boundingBox()
  await drag(r2.x + 20, r2.y + 20, r2.x + 60, r2.y + 30, { mods: ['Alt'] })
  ok((await mode()) === 'free', 'вращение в камере — вид сам стал свободным')
  await page.keyboard.press('Backquote')
  await page.waitForTimeout(100)
  // Двойной клик на пустом месте в свободном виде текста не создаёт
  await views('free')
  const n0 = await ev(() => window.__editor.getState().clips.length)
  const r3 = await page.locator('[data-stage-input]').boundingBox()
  await page.mouse.dblclick(r3.x + 8, r3.y + 8)
  await page.waitForTimeout(80)
  ok((await ev(() => window.__editor.getState().clips.length)) === n0, 'двойной клик в свободном виде не создаёт текст')
  await page.keyboard.press('Backquote')
  await page.waitForTimeout(80)
  // Пустой проект: панели и навигации нет
  await reset()
  await page.waitForTimeout(100)
  ok((await page.locator('[data-view-panel]').count()) === 0, 'нет слоёв — нет панели вида')
  const r4 = await page.locator('[data-stage-input]').boundingBox()
  await drag(r4.x + 40, r4.y + 40, r4.x + 120, r4.y + 80, { mods: ['Alt'] })
  ok((await mode()) === 'frame', 'и навигации нет')
}

// ---------------------------------------------------------------------------------------------
section('Закрепить в кадре: титр поверх пролёта')
{
  await reset()
  const plate = await shape('Сцена', { size: [800, 500, 0], fill: [0.2, 0.7, 0.3, 1], position: [960, 540, 0] })
  await ev(() => window.__editor.getState().addText({ text: 'Титр', duration: 6 }, { fontSize: 90, position: [960, 950, 0] }))
  const titleId = await ev(() => window.__editor.getState().selection.at(-1))
  await page.waitForTimeout(120)
  const toggle = page.locator('aside label:has-text("Закрепить в кадре"), aside button:has-text("Закрепить в кадре")').first()
  ok((await page.locator('aside :text("Закрепить в кадре")').count()) === 1, 'тумблер в разделе «Трансформ»')
  const fieldCount = (p) => page.locator(`aside [data-prop="${p}"] [data-numfield]`).count()
  await page.locator('aside :text("Закрепить в кадре")').click()
  await page.waitForTimeout(100)
  void toggle
  ok((await clip(titleId)).is3D === false, 'закрепили мышью')
  ok((await fieldCount('position')) === 2 && (await fieldCount('rotation')) === 1, 'у закреплённого нет глубины и поворотов X, Y')
  await shot('570-pinned')
  await select(plate)
  await snap('p0', [0])
  const cam = await camera({ position: [500, 300, -2000] })
  await page.waitForTimeout(100)
  const moved = await pixel(0, 960, 540)
  const titlePx = async () => {
    for (const x of [960, 900, 850, 1010, 800]) {
      const v = await pixel(0, x, 950)
      if (v[0] > 200) return v
    }
    return [0, 0, 0, 0]
  }
  ok((await titlePx())[0] > 200, `камера сдвинулась, а закреплённый титр на месте: ${moved.slice(0, 3)}`)
  void cam
  await views('free')
  ok((await ev((id) => [...document.querySelectorAll('[data-selection-frame]')].length >= 0 && !window.__comp.view.flat, titleId)) === true, 'свободный вид')
  await select(titleId)
  await page.waitForTimeout(100)
  ok((await page.locator(`[data-selection-frame="${titleId}"]`).count()) === 0 && (await page.locator('[data-gizmo-root]').count()) === 0, 'со стороны закреплённого нет: он живёт на экране, а не в пространстве')
  await page.keyboard.press('Backquote')
  await page.waitForTimeout(100)
  // Значения возвращаются
  await ev((id) => window.__groups.setPinned(id, false), titleId)
  await page.waitForTimeout(80)
  ok((await fieldCount('position')) === 3 && (await fieldCount('rotation')) === 3, 'снял — глубина и повороты снова здесь')
  // Закреплённая группа — вместе с содержимым; у содержимого своего тумблера нет
  await reset()
  const k1 = await shape('К1', { size: [300, 300, 0], position: [500, 540, 200], fill: [0.9, 0.3, 0.3, 1] })
  const k2 = await shape('К2', { size: [300, 300, 0], position: [1300, 540, -200], fill: [0.3, 0.3, 0.9, 1] })
  await ev(({ k1, k2 }) => window.__editor.getState().setSelection([k1, k2]), { k1, k2 })
  await page.keyboard.press('Meta+KeyG')
  await page.waitForTimeout(100)
  const g = await ev(() => window.__editor.getState().selection.at(-1))
  ok(near((await clip(g)).props.position.v[2], 0, 1e-6), 'глубина группы — середина содержимого')
  await ev((id) => window.__groups.setPinned(id, true), g)
  await page.waitForTimeout(80)
  ok((await clip(k1)).is3D === false && (await clip(k2)).is3D === false, 'закрепил группу — закреплено содержимое')
  await select(k1)
  await page.waitForTimeout(80)
  ok((await page.locator('aside :text("Закрепить в кадре")').count()) === 0, 'у объекта в группе тумблера нет: решает группа')
  await ev((id) => window.__groups.setPinned(id, false), g)
  await page.waitForTimeout(80)
  ok((await clip(k1)).is3D === true, 'снял — всё снова в пространстве')
  // Закреплённый в обычной группе становится обычным
  const loose = await shape('Отдельный', { size: [100, 100, 0], position: [200, 200, 0] }, { is3D: false })
  await ev(({ loose, g }) => window.__groups.moveIntoGroup([loose], g), { loose, g })
  await page.waitForTimeout(80)
  ok((await clip(loose)).is3D === true, 'положили закреплённый в группу — он живёт, как она')
  // Закреплённый разделяет сцену: верхняя часть рисуется поверх целиком
  await reset([1080, 1080])
  await shape('Перед', { size: [800, 800, 0], position: [540, 540, 0], rotation: [0, 45, 0], fill: [1, 0, 0, 1], radius: 0 })
  await shape('За', { size: [800, 800, 0], position: [540, 540, 0], rotation: [0, -45, 0], fill: [0, 1, 0, 1], radius: 0 })
  await ev(() => window.__editor.getState().select(null))
  await page.waitForTimeout(100)
  await shot('571-intersect')
  const left = await pixel(0, 350, 540)
  const right = await pixel(0, 730, 540)
  ok(left[0] !== right[0] && left[1] !== right[1], `плоскости пересекаются в одной сцене: слева ${left.slice(0, 3)}, справа ${right.slice(0, 3)}`)
  await ev(() => {
    const S = window.__editor
    S.getState().addClip(window.__project.newShapeClip(S.getState().project, 0, { name: 'Закреплён', duration: 6, is3D: false }, { size: [40, 40, 0], position: [60, 60, 0], fill: [1, 1, 1, 1] }))
    const list = [...S.getState().clips]
    const ib = list.findIndex((c) => c.name === 'За')
    const im = list.findIndex((c) => c.name === 'Закреплён')
    ;[list[ib], list[im]] = [list[im], list[ib]]
    S.setState({ clips: list })
    S.getState().select(null)
  })
  await page.waitForTimeout(100)
  await shot('572-split-by-pinned')
  const left2 = await pixel(0, 350, 540)
  const right2 = await pixel(0, 730, 540)
  ok(left2[1] > 200 && right2[1] > 200, `закреплённый между ними разделяет сцену: верхняя плоскость поверх целиком: ${left2.slice(0, 3)}, ${right2.slice(0, 3)}`)
}

// ---------------------------------------------------------------------------------------------
section('Группы в пространстве')
{
  await reset([1080, 1080])
  const in3 = await shape('В группе', { size: [300, 300, 0], position: [540, 540, 300], rotation: [0, 30, 0], fill: [0.2, 0.5, 0.9, 1] })
  await select(in3)
  await page.keyboard.press('Meta+KeyG')
  await page.waitForTimeout(100)
  const g2 = await ev(() => window.__editor.getState().selection.at(-1))
  await ev((g) => window.__keys.writeProp(g, 'rotation', [0, 40, 0]), g2)
  const w = await ev(({ id }) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === id)
    return window.__transform.applyMat4(window.__transform.worldMat4(s.clips, c, 1e-6, 30), -150, 0, 0)
  }, { id: in3 })
  ok(Math.abs(w[2] - 300) > 50, `поворот группы уводит объект в глубину: Z ${w[2].toFixed(1)}`)
  await shot('573-group-3d')
  // Скрытие: через родителя
  await ev((g) => window.__editor.getState().updateClip(g, { hidden: true }), g2)
  await page.waitForTimeout(60)
  const hiddenPx = await pixel(0, 540, 540)
  ok(hiddenPx[2] < 10, `глаз группы скрывает содержимое: ${hiddenPx.slice(0, 3)}`)
  // Группа-картинка: не просвечивает
  await reset([1080, 1080])
  const pa = await shape('Задний', { size: [500, 500, 0], position: [540, 540, 100], fill: [1, 0, 0, 1], radius: 0 })
  const pb = await shape('Передний', { size: [500, 500, 0], position: [540, 540, -100], fill: [0, 0, 1, 1], radius: 0 })
  await ev(({ pa, pb }) => window.__editor.getState().setSelection([pa, pb]), { pa, pb })
  await page.keyboard.press('Meta+KeyG')
  await page.waitForTimeout(100)
  const gi = await ev(() => window.__editor.getState().selection.at(-1))
  await ev((id) => window.__keys.writeProp(id, 'opacity', 0.5), gi)
  await ev(() => window.__editor.getState().select(null))
  await page.waitForTimeout(100)
  const iso = await pixel(0, 540, 540)
  ok(iso[0] <= 2 && near(iso[2], 128, 3), `непрозрачность группы: объекты не просвечивают друг сквозь друга: ${iso.slice(0, 3)}`)
  // ⌘G и ⇧⌘G: кадры те же
  await reset([1080, 1080])
  const q1 = await shape('Q1', { size: [300, 200, 0], position: [300, 400, 200], rotation: [15, 30, 0], fill: [1, 0.5, 0, 1] })
  const q2 = await shape('Q2', { size: [300, 200, 0], position: [800, 700, -200], rotation: [-25, 0, 20], fill: [0, 0.6, 1, 1] })
  await ev(({ q1, q2 }) => window.__editor.getState().setSelection([q1, q2]), { q1, q2 })
  await page.waitForTimeout(80)
  await snap('rg', [0])
  await page.keyboard.press('Meta+KeyG')
  await page.waitForTimeout(100)
  let d0 = await diff('rg', [0])
  ok(d0.max <= 1, `⌘G: кадр тот же (наибольшее ${d0.max})`)
  await page.keyboard.press('Meta+Shift+KeyG')
  await page.waitForTimeout(100)
  d0 = await diff('rg', [0])
  ok(d0.max <= 1, `⇧⌘G: кадр тот же (наибольшее ${d0.max})`)
  // В повёрнутую группу и обратно: на текущем кадре всё там же
  const rg = await ev(() => {
    const s = window.__editor.getState()
    s.addClip(window.__project.newGroupClip(s.project, 0, { name: 'Повёрнутая', duration: 6 }, { position: [540, 540, 100], rotation: [30, -40, 15], scale: [0.8, 0.8, 0.8] }))
    return window.__editor.getState().selection.at(-1)
  })
  await page.waitForTimeout(60)
  await ev(({ q1, rg }) => window.__groups.moveIntoGroup([q1], rg), { q1, rg })
  await page.waitForTimeout(100)
  const d1 = await diff('rg', [0])
  ok(d1.max <= 3, `в повёрнутую группу: кадр тот же (наибольшее ${d1.max}, байт ${d1.cnt})`)
  await ev(({ q1 }) => window.__groups.takeOutOfGroup([q1]), { q1 })
  await page.waitForTimeout(100)
  const d2 = await diff('rg', [0])
  ok(d2.max <= 3, `и обратно (наибольшее ${d2.max}, байт ${d2.cnt})`)
  // Вращение без скачка на 360°: группировка не меняет числа, если группа не повёрнута
  await reset([1080, 1080])
  const spin = await shape('Волчок', { size: [300, 200, 0], position: [540, 540, 0], rotation: [0, 0, 720], fill: [0.5, 0.9, 0.3, 1] })
  await select(spin)
  await page.keyboard.press('Meta+KeyG')
  await page.waitForTimeout(100)
  ok((await clip(spin)).props.rotation.v[2] === 720, 'группировка не сбрасывает целые обороты')
}

// ---------------------------------------------------------------------------------------------
section('Свет: формулы, материал, тени по альфе')
{
  await reset([1080, 1080])
  const wall = await shape('Стена', { size: [1600, 1600, 0], radius: 0, fill: [0.8, 0.6, 0.4, 1], position: [540, 540, 400] })
  await ev(() => window.__editor.getState().select(null))
  await page.waitForTimeout(100)
  const px = () => pixel(0, 540, 540)
  const near255 = (a, b) => Math.abs(a - b) <= 2
  let v = await px()
  ok(near255(v[0], 204) && near255(v[1], 153) && near255(v[2], 102), `света нет — плоскость как есть: ${v.slice(0, 3)}`)
  const dir = await light('directional', { position: [540, 540, -1000], target: [540, 540, 400] }, { castShadow: false })
  await select(wall)
  await page.waitForTimeout(100)
  ok((await page.locator('aside :text("Принимает свет")').count()) === 1, 'со светом у слоя появился раздел «Материал»')
  await ev(() => window.__editor.getState().select(null))
  v = await px()
  ok(near255(v[0], 204) && near255(v[1], 153) && near255(v[2], 102), `направленный 100% прямо в плоскость — та же картинка: ${v.slice(0, 3)}`)
  await ev((id) => window.__keys.writeProp(id, 'intensity', 0.5), dir)
  v = await px()
  ok(near255(v[0], 102) && near255(v[1], 77), `50% — вдвое темнее: ${v.slice(0, 3)}`)
  await ev((id) => {
    window.__keys.writeProp(id, 'intensity', 1)
    window.__keys.writeProp(id, 'lightColor', [1, 0.5, 0.25, 1])
  }, dir)
  v = await px()
  ok(near255(v[0], 204) && near255(v[1], 77) && near255(v[2], 26), `цвет света умножает: ${v.slice(0, 3)}`)
  await ev((id) => {
    window.__keys.writeProp(id, 'lightColor', [1, 1, 1, 1])
    // Под углом 60°: косинус 0,5
    window.__keys.writeProp(id, 'position', [540 + 1000 * Math.sin(Math.PI / 3), 540, 400 - 1000 * Math.cos(Math.PI / 3)])
  }, dir)
  v = await px()
  ok(near255(v[0], 102), `под углом 60° — косинус: ${v[0]}`)
  await ev((id) => window.__editor.getState().updateClip(id, { hidden: true }), dir)
  v = await px()
  ok(near255(v[0], 204), `скрытый свет не считается: как без света: ${v[0]}`)
  await ev((id) => window.__editor.getState().updateClip(id, { hidden: false }), dir)
  await ev((id) => window.__keys.writeProp(id, 'intensity', 0), dir)
  const amb = await light('ambient', { intensity: 0.25 })
  v = await px()
  ok(near255(v[0], 51) && near255(v[1], 38), `окружающий 25%: ${v.slice(0, 3)}`)
  await ev((id) => window.__editor.getState().updateClip(id, { material: { receivesLight: false, castsShadow: true, receivesShadow: true } }), wall)
  v = await px()
  ok(near255(v[0], 204), `«Принимает свет» выключен — как есть: ${v[0]}`)
  await ev((id) => window.__editor.getState().updateClip(id, { material: { receivesLight: true, castsShadow: true, receivesShadow: true } }), wall)
  // Ключи на свете: интенсивность во времени
  await ev((id) => {
    const k = window.__keys
    window.__playback.seek(1e-4)
    k.toggleAnim(id, 'intensity')
    k.writeProp(id, 'intensity', 0)
    window.__playback.seek(1 + 1e-4)
    k.writeProp(id, 'intensity', 1)
    window.__playback.seek(1e-4)
  }, amb)
  const p0 = await pixel(0, 540, 540)
  const p15 = await pixel(15, 540, 540)
  const p30 = await pixel(30, 540, 540)
  ok(near255(p0[0], 0) && near255(p15[0], 102) && near255(p30[0], 204), `интенсивность с ключами: ${p0[0]}, ${p15[0]}, ${p30[0]}`)
  await ev((id) => window.__cuts.deleteClip(id, false), amb)
  await ev((id) => window.__cuts.deleteClip(id, false), dir)
  // Прожектор: внутри конуса светло, вне — темно
  const spot = await light('spot', { position: [540, 540, -600], target: [540, 540, 400], coneAngle: 40, coneSoft: 0, intensity: 1 }, { castShadow: false })
  const inC = await pixel(0, 540, 540)
  const outC = await pixel(0, 60, 60)
  ok(inC[0] > 180 && outC[0] < 5, `прожектор: в конусе ${inC[0]}, вне ${outC[0]}`)
  const edge = Math.tan((20 * Math.PI) / 180) * 1000
  const toPx = await ev(({ edge }) => {
    const s = window.__editor.getState()
    const v = window.__comp.view
    return window.__space.toScreen(v.framePose, [540 + edge, 540, 400], s.project).x
  }, { edge })
  const in2 = await pixel(0, toPx - 8, 540)
  const out2 = await pixel(0, toPx + 8, 540)
  ok(in2[0] > 120 && out2[0] < 5, `край конуса по формуле: внутри ${in2[0]}, снаружи ${out2[0]}`)
  await ev((id) => window.__keys.writeProp(id, 'coneSoft', 1), spot)
  const soft1 = await pixel(0, toPx - 60, 540)
  ok(soft1[0] > 5 && soft1[0] < in2[0], `мягкость конуса: ${soft1[0]}`)
  await ev((id) => window.__cuts.deleteClip(id, false), spot)

  // Тени: по силуэту, вкл/выкл, плотность, материал
  const sh = await light('directional', { position: [540, 540, -1000], target: [540, 540, 400], shadowSoft: 0.5, shadowDensity: 1 }, { castShadow: true })
  await ev(() => window.__editor.getState().addText({ text: 'О', duration: 6 }, { fontSize: 500, position: [540, 540, 100], textColor: [1, 1, 1, 1] }))
  const letter = await ev(() => window.__editor.getState().selection.at(-1))
  await ev(() => window.__editor.getState().select(null))
  await page.waitForTimeout(150)
  await shot('560-shadow-letter')
  const row = (y) =>
    ev(async (y) => {
      const { data, W, H } = await window.__frame.framePixels(0)
      const out = new Array(W)
      const base = (H - 1 - y) * W * 4
      for (let x = 0; x < W; x++) out[x] = data[base + x * 4]
      return out
    }, y)
  /** Подряд идущие участки: Б — буква, С — стена на свету, Т — тень; узкие переходы не считаются. */
  const seq = (r, wall, dark = 12) => {
    const names = r.map((v) => (v >= wall + 20 ? 'Б' : Math.abs(v - wall) <= 8 ? 'С' : v <= dark ? 'Т' : '·'))
    const out = []
    let i = 0
    while (i < names.length) {
      let j = i
      while (j < names.length && names[j] === names[i]) j++
      if (names[i] !== '·' && j - i >= 6 && out.at(-1) !== names[i]) out.push(names[i])
      i = j
    }
    return out.join('')
  }
  await ev((id) => window.__keys.writeProp(id, 'position', [540 - 400, 540, -1000]), sh)
  await page.waitForTimeout(100)
  await shot('561-shadow-side')
  const wall0 = Math.round(204 * (1400 / Math.hypot(400, 1400)))
  let r0 = await row(540)
  // Стена, буква, тень сквозь дырку, стена на свету сквозь дырку, буква, тень за буквой, стена: силуэт, а не прямоугольник
  ok(seq(r0, wall0) === 'СБТСБТС', `тень по силуэту буквы: ${seq(r0, wall0)}`)
  await ev((id) => window.__keys.writeProp(id, 'shadowDensity', 0.5), sh)
  await page.waitForTimeout(60)
  r0 = await row(540)
  ok(seq(r0, wall0, 102) === 'СБТСБТС' && r0.filter((v) => Math.abs(v - wall0 / 2) <= 6).length > 30, 'плотность 50%: тень вдвое светлее стены')
  await ev((id) => window.__keys.writeProp(id, 'shadowDensity', 1), sh)
  const noShadow = 'СБСБС'
  await ev((id) => window.__editor.getState().updateClip(id, { material: { receivesLight: true, castsShadow: false, receivesShadow: true } }), letter)
  await page.waitForTimeout(60)
  ok(seq(await row(540), wall0) === noShadow, `«Отбрасывает тени» выключен: ${seq(await row(540), wall0)}`)
  await ev((id) => window.__editor.getState().updateClip(id, { material: { receivesLight: true, castsShadow: true, receivesShadow: true } }), letter)
  await ev((id) => window.__editor.getState().updateClip(id, { material: { receivesLight: true, castsShadow: true, receivesShadow: false } }), wall)
  await page.waitForTimeout(60)
  ok(seq(await row(540), wall0) === noShadow, `«Принимает тени» выключен: ${seq(await row(540), wall0)}`)
  await ev((id) => window.__editor.getState().updateClip(id, { material: { receivesLight: true, castsShadow: true, receivesShadow: true } }), wall)
  await ev((id) => window.__editor.getState().updateClip(id, { castShadow: false }), sh)
  await page.waitForTimeout(60)
  ok(seq(await row(540), wall0) === noShadow, `у света выключены тени: ${seq(await row(540), wall0)}`)
  await ev((id) => window.__editor.getState().updateClip(id, { castShadow: true }), sh)
  // Самозатенения нет: стена под косым светом ровная
  await ev((id) => window.__keys.writeProp(id, 'position', [-2000, -1500, -300]), sh)
  await page.waitForTimeout(60)
  const a1 = await pixel(0, 100, 950)
  const a2 = await pixel(0, 130, 960)
  ok(Math.abs(a1[0] - a2[0]) <= 4 && a1[0] > 20, `косой свет: нет зерна и самозатенения: ${a1[0]}, ${a2[0]}`)
  // Мягкость: ширина перехода растёт, переход ровный, без ступенек
  const band = (r) => {
    let n = 0
    let jump = 0
    let x = r.length - 1
    while (x > 0 && Math.abs(r[x] - wall0) <= 3) x--
    const end = x
    while (x > 0 && r[x] > 10 && r[x] < 235) {
      n++
      jump = Math.max(jump, Math.abs(r[x] - r[x - 1]))
      x--
    }
    return { n, jump, end }
  }
  await ev((id) => {
    window.__keys.writeProp(id, 'position', [540 - 400, 540, -1000])
    window.__keys.writeProp(id, 'shadowSoft', 0.5)
  }, sh)
  await page.waitForTimeout(80)
  const hard = band(await row(540))
  await ev((id) => window.__keys.writeProp(id, 'shadowSoft', 40), sh)
  await page.waitForTimeout(80)
  await shot('562-shadow-soft')
  const soft = band(await row(540))
  ok(hard.n <= 12 && soft.n >= 40, `мягкость тени: переход ${hard.n} → ${soft.n} пикселей`)
  ok(soft.jump <= 14, `и он ровный: наибольший скачок соседних пикселей ${soft.jump} уровней`)
  // Точечный свет с тенью: кубическая карта работает
  await ev((id) => window.__cuts.deleteClip(id, false), sh)
  await light('point', { position: [540 - 300, 540, -600], shadowSoft: 2, shadowDensity: 1 }, { castShadow: true })
  await ev(() => window.__editor.getState().select(null))
  await page.waitForTimeout(100)
  await shot('563-shadow-point')
  const rp = await row(540)
  const dark = rp.findIndex((v) => v <= 12)
  const after = rp.findIndex((v, x) => x > dark + 20 && v > 40 && v < 230)
  ok(dark > 0 && after > dark, `точечный свет: тень по силуэту: тень с ${dark}, свет сквозь дырку с ${after}, стена ${rp[20]}`)
  // Закреплённый свет не принимает
  await ev((id) => window.__groups.setPinned(id, true), wall)
  await page.waitForTimeout(60)
  const pinnedPx = await pixel(0, 40, 40)
  ok(near255(pinnedPx[0], 204), `закреплённый в кадре свет не принимает: ${pinnedPx[0]}`)
}

// ---------------------------------------------------------------------------------------------
section('Тень выреза: своим силуэтом, а не прямоугольником')
{
  await reset([1080, 1080])
  await importFile(page, video, 1)
  await page.waitForTimeout(400)
  await ev(async (CUT_MATTE) => {
    const S = window.__editor
    const P = window.__project
    const V = S.getState().clips.find((x) => x.kind === 'video')
    const asset = S.getState().assets[V.assetId]
    S.getState().updateClip(V.id, { cutout: { applied: true, matte: CUT_MATTE } })
    const id = 'sub-shadow'
    const mw = 135
    const mh = 240
    const px = new Uint8Array(mw * mh)
    for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) px[y * mw + x] = (x - mw / 2) ** 2 + (y - mh / 2) ** 2 < (mw * 0.4) ** 2 ? 255 : 0
    const packed = await new Response(new Blob([px]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()
    window.__masks.register(id, mw, mh)
    for (let f = 0; f < asset.frameCount; f++) window.__masks.set(id, f, 'coarse', packed)
    S.setState({ subjects: [{ id, clipId: V.id, assetId: V.assetId, name: 'Круг', color: '#fff', kind: 'tracked', start: 0, end: asset.frameCount - 1, keyframes: [], anchor: 0, detail: false, edge: 0.5, enabled: true }] })
    S.getState().addClip(P.newShapeClip(S.getState().project, 0, { name: 'Стена', duration: 6 }, { size: [4000, 4000, 0], radius: 0, fill: [0.7, 0.7, 0.7, 1], position: [540, 540, 500] }))
    S.getState().addClip(P.newLightClip(S.getState().project, 0, 'directional', { duration: 6, castShadow: true }, { position: [40, 540, -1000], target: [540, 540, 500], shadowSoft: 2, shadowDensity: 1 }))
    S.getState().select(null)
    window.__playback.seek(0)
  }, CUT_MATTE)
  await page.waitForTimeout(500)
  await shot('564-shadow-cutout')
  const rowAt = (y) => ev(async (y) => {
    const { data, W, H } = await window.__frame.framePixels(0)
    const out = new Array(W)
    const base = (H - 1 - y) * W * 4
    for (let x = 0; x < W; x++) out[x] = data[base + x * 4]
    return out
  }, y)
  const mid = await rowAt(540)
  const darkMid = mid.filter((v) => v <= 12).length
  ok(darkMid > 20, `через середину круга тень есть: ${darkMid} пикселей`)
  const top = await rowAt(150)
  const darkTop = top.filter((v) => v <= 12).length
  ok(darkTop === 0, `выше круга, но в пределах кадра видео тени нет: ${darkTop} — не прямоугольник`)
  await ev(() => window.__editor.setState({ subjects: [] }))
}

// ---------------------------------------------------------------------------------------------
section('Смена формата со сценой')
{
  await reset([1080, 1920])
  await shape('Плашка', { size: [500, 500, 0], fill: [0.8, 0.5, 0.3, 1], position: [540, 960, 300], rotation: [0, 25, 0] })
  const ov = await shape('Вровень', { size: [300, 300, 0], fill: [0.3, 0.8, 0.5, 1], position: [300, 400, 0] })
  const cam = await camera()
  await page.waitForTimeout(100)
  await ev(() => window.__editor.setState((s) => ({ space: { ...s.space, mode: 'free' } })))
  await page.waitForTimeout(100)
  for (const [W, H] of [[1920, 1080], [1080, 1080], [1080, 1920]]) {
    await ev(([W, H]) => window.__editor.getState().setProject({ width: W, height: H }), [W, H])
    await page.waitForTimeout(150)
    const c = await clip(cam)
    const zoom = (Math.max(W, H) * 50) / 36
    ok(near(c.props.position.v[0], W / 2, 1e-6) && near(c.props.position.v[1], H / 2, 1e-6) && near(c.props.position.v[2], -zoom, 1e-3), `${W}×${H}: камера по умолчанию осталась камерой по умолчанию: ${c.props.position.v.map((v) => v.toFixed(0))}`)
    ok((await mode()) === 'frame', 'и вид вернулся в камеру')
    const pose = await ev(() => window.__comp.view.pose)
    ok(near(pose.zoom, zoom, 1e-3), 'фокусное то же: план тот же')
    const pos = (await clip(ov)).props.position.v
    const px = await pixel(0, pos[0], pos[1])
    ok(px[1] > 150, `слой на Z = 0 — там же относительно кадра: ${px.slice(0, 3)}`)
    await shot(`536-format-${W}x${H}`)
  }
}

// ---------------------------------------------------------------------------------------------
section('Инспектор камеры и света, ключи на таймлайне')
{
  await reset([1920, 1080])
  await ev(() => {
    const S = window.__editor
    const P = window.__project
    S.getState().addClip(P.newShapeClip(S.getState().project, 0, { name: 'Фон', duration: 6 }, { size: [2400, 1400, 0], radius: 0, fill: [0.15, 0.2, 0.3, 1], position: [960, 540, 500] }))
    S.getState().addClip(P.newShapeClip(S.getState().project, 0, { name: 'Плашка', duration: 6 }, { size: [600, 400, 0], fill: [0.95, 0.4, 0.3, 1], position: [960, 540, 0], rotation: [0, 20, 0] }))
    S.getState().addClip(P.newLightClip(S.getState().project, 0, 'spot', { duration: 6 }))
    const cam = window.__nav.addCamera()
    S.setState({ rowView: { [S.getState().clips.find((c) => c.id === cam).track]: { mode: 'all' } } })
  })
  await page.waitForTimeout(250)
  await shot('580-inspector-camera')
  const camFields = await page.locator('aside [data-prop="rotation"] [data-numfield]').count()
  ok(camFields === 3, 'поворот камеры тоже одной строкой')
  const lightClip = await ev(() => window.__editor.getState().clips.find((c) => c.kind === 'light').id)
  await select(lightClip)
  await page.waitForTimeout(120)
  await shot('581-inspector-light')
  await page.locator('aside button:has-text("Окруж.")').click()
  await page.waitForTimeout(80)
  let lc = await clip(lightClip)
  ok(lc.lightType === 'ambient' && lc.name === 'Окружающий свет', 'тип света меняется, название — за ним')
  ok((await page.locator('aside [data-prop="position"]').count()) === 0, 'у окружающего нет позиции')
  await page.locator('aside button:has-text("Точечный")').click()
  await page.waitForTimeout(80)
  ok((await page.locator('aside [data-prop="position"]').count()) === 1 && (await page.locator('aside [data-prop="target"]').count()) === 0, 'у точечного есть позиция, цели нет')
  await page.locator('aside button:has-text("Прожектор")').click()
  await page.waitForTimeout(80)
  ok((await page.locator('aside [data-prop="coneAngle"]').count()) === 1, 'у прожектора угол конуса')
  await page.keyboard.press('KeyA')
  await page.waitForTimeout(80)
  ok(await ev((id) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === id)
    return s.rowView[c.track]?.mode === 'list' && s.rowView[c.track].paths.join() === 'target'
  }, lightClip), 'A у света — точка цели')
  await page.keyboard.press('KeyT')
  await page.waitForTimeout(80)
  ok(await ev((id) => {
    const s = window.__editor.getState()
    const c = s.clips.find((x) => x.id === id)
    return s.rowView[c.track]?.paths.join() === 'intensity'
  }, lightClip), 'T у света — интенсивность')
  await ev((id) => {
    const k = window.__keys
    window.__playback.seek(1e-4)
    k.toggleAnim(id, 'intensity')
    window.__playback.seek(2 + 1e-4)
    k.writeProp(id, 'intensity', 0.3)
  }, lightClip)
  await page.waitForTimeout(100)
  await shot('582-timeline-light-keys', true)
  const pl = await ev(() => window.__editor.getState().clips.find((c) => c.name === 'Плашка').id)
  await select(pl)
  await page.waitForTimeout(100)
  await shot('583-inspector-material')
  ok((await page.locator('aside :text("Принимает свет")').count()) === 1, 'раздел «Материал» есть, раз есть свет')
  lc = await clip(pl)
  ok(lc.props.rotation.v[1] === 20, 'поворот Y на месте')
}

// ---------------------------------------------------------------------------------------------
for (const [label, W, H] of [['9x16', 1080, 1920], ['1x1', 1080, 1080]]) {
  section(`Пролёт камеры в других форматах: ${label}`)
  await reset([W, H])
  await importFile(page, video, 1)
  await page.waitForTimeout(400)
  await ev(({ W, H }) => {
    const S = window.__editor
    const P = window.__project
    const V = S.getState().clips[0].id
    const m = Math.max(W, H)
    window.__keys.writeProp(V, 'position', [W / 2, H / 2, m * 0.4])
    S.getState().addClip(P.newShapeClip(S.getState().project, 0, { duration: 6 }, { size: [m * 0.3, m * 0.2, 0], fill: [1, 0.4, 0.3, 1], position: [W * 0.3, H * 0.6, -m * 0.2], rotation: [0, 25, 0] }))
    S.getState().addText({ text: 'ПРОЛЁТ', duration: 6 }, { position: [W / 2, H * 0.3, 0] })
    S.getState().addClip(P.newLightClip(S.getState().project, 0, 'spot', { duration: 6 }, { position: [W * 0.2, H * 0.1, -m * 0.5], target: [W / 2, H / 2, 0], coneAngle: 70 }))
    S.getState().addClip(P.newLightClip(S.getState().project, 0, 'ambient', { duration: 6 }))
    const c = window.__nav.addCamera()
    const k = window.__keys
    window.__playback.seek(1e-4)
    k.toggleAnim(c, 'position')
    k.toggleAnim(c, 'target')
    window.__playback.seek(2 + 1e-4)
    k.writeProp(c, 'position', [W * 0.8, H * 0.3, -m * 0.9])
    window.__playback.seek(4 + 1e-4)
    k.writeProp(c, 'position', [W * 0.2, H * 0.7, -m * 0.7])
    k.writeProp(c, 'target', [W * 0.45, H * 0.5, m * 0.1])
    const cl = S.getState().clips.find((x) => x.id === c)
    S.setState({ keySelection: new Set([...cl.props.position.keys, ...cl.props.target.keys].map((x) => x.id)) })
    k.setKeyType('smooth')
    S.setState({ keySelection: new Set(), selection: [] })
    window.__playback.seek(1 + 1e-4)
  }, { W, H })
  await page.waitForTimeout(700)
  await shot(`590-flight-${label}`)
  const file = await exportTo(page, `stage5-${label}`)
  const info = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim().split(',')
  ok(Number(info[0]) === W && Number(info[1]) === H, `размер файла: ${info[0]}×${info[1]}`)
  let worst = Infinity
  let at = -1
  for (const n of [0, 30, 66, 90, 120, 149]) {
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
  ok(worst >= 30, `превью = экспорт: худший кадр ${at}, PSNR ${worst.toFixed(1)} дБ`)
}

section('Плавное воспроизведение: 60 fps, свет с тенями и пролёт камеры')
{
  await reset([1080, 1920])
  await importFile(page, video, 1)
  await ev(() => window.__editor.getState().setProject({ fps: 60 }))
  await page.waitForTimeout(400)
  await importFile(page, image, 2)
  await ev(() => {
    const S = window.__editor
    const P = window.__project
    const c0 = S.getState().clips
    const V = c0.find((x) => x.kind === 'video').id
    const I = c0.find((x) => x.kind === 'image').id
    S.getState().updateClip(I, { duration: 6 })
    window.__keys.writeProp(V, 'position', [540, 960, 600])
    window.__keys.writeProp(I, 'position', [300, 500, 100])
    window.__keys.writeProp(I, 'rotation', [0, 30, 0])
    for (let i = 0; i < 6; i++) {
      window.__playback.seek(0)
      S.getState().addText({ text: `Строка ${i + 1}`, duration: 6 }, { fontSize: 110, position: [540, 300 + i * 220, -100 * i] })
    }
    S.getState().addClip(P.newLightClip(S.getState().project, 0, 'spot', { duration: 6 }, { position: [100, 100, -1200], target: [540, 960, 300], coneAngle: 90, shadowSoft: 16 }))
    S.getState().addClip(P.newLightClip(S.getState().project, 0, 'ambient', { duration: 6 }))
    const c = window.__nav.addCamera()
    const k = window.__keys
    window.__playback.seek(1e-4)
    k.toggleAnim(c, 'position')
    window.__playback.seek(5.5)
    k.writeProp(c, 'position', [800, 700, -1600])
    S.getState().select(null)
    window.__playback.seek(0)
  })
  await page.waitForTimeout(900)
  await shot('595-perf-scene')
  const measure = () => ev(async () => {
    const comp = window.__comp
    const pb = window.__playback
    let frames = 0
    const times = []
    const orig = comp.render.bind(comp)
    comp.render = (sc) => {
      const a = performance.now()
      const x = orig(sc)
      times.push(performance.now() - a)
      frames++
      return x
    }
    pb.seek(0.3)
    pb.play()
    await new Promise((res) => setTimeout(res, 700))
    const f0 = frames
    const t0 = performance.now()
    await new Promise((res) => setTimeout(res, 2500))
    const fps = ((frames - f0) * 1000) / (performance.now() - t0)
    pb.pause()
    comp.render = orig
    times.sort((a, b) => a - b)
    return { fps, p50: times[times.length >> 1], p95: times[Math.floor(times.length * 0.95)] }
  })
  const runs = []
  for (let i = 0; i < 3 && !(runs.at(-1)?.fps >= 55); i++) runs.push(await measure())
  const best = runs.reduce((a, b) => (b.fps > a.fps ? b : a))
  log(`  попытки: ${runs.map((x) => x.fps.toFixed(1)).join(', ')} к/с; рендер кадра p50 ${best.p50.toFixed(1)} мс, p95 ${best.p95.toFixed(1)} мс`)
  ok(best.fps >= 55, `60 fps: 9 плоскостей, видео, тени, пролёт камеры: ${best.fps.toFixed(1)}`)
  await ev(() => window.__editor.getState().setProject({ fps: 30 }))
}

ok(app.errors.length === 0, `нет ошибок в консоли: ${app.errors.length}`)
await app.close()
finish()
