// Этап 8: холст без оформления и масштаб в виде «Камера». Точка под курсором, клавиши и жесты, границы, рендер и экспорт не меняются, точность мыши при 25%, 100% и 800% в трёх форматах.
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { finish, hookPng, near, ok, open, OUT, psnrOf, section } from './lib.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot } = app
const ev = (fn, arg) => page.evaluate(fn, arg)

const reset = (size = [1920, 1080], background = '#000000') =>
  ev(({ size, background }) => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], rowView: {}, sectionOpen: {}, selection: [], keySelection: new Set(), graphOpen: false, graphFocus: null, range: null })
    S.getState().setProject({ width: size[0], height: size[1], fps: 30, background })
    S.setState({ space: { ...S.getState().space, mode: 'frame' } })
    window.__stageView.fitStage()
    window.__playback.pause()
    window.__playback.seek(0)
  }, { size, background })

const shape = (name, vals = {}, extra = {}) =>
  ev(({ name, vals, extra }) => {
    const S = window.__editor
    S.getState().addClip(window.__project.newShapeClip(S.getState().project, 0, { name, duration: 6, ...extra }, vals))
    return S.getState().selection.at(-1)
  }, { name, vals, extra })

const clip = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const none = () => ev(() => window.__editor.getState().select(null))
const stageRect = () => page.locator('[data-stage-input]').boundingBox()
const winRect = () => page.locator('[data-stage-window]').boundingBox()
const getView = () => ev(() => window.__editor.getState().stageView)
const mode = () => ev(() => window.__editor.getState().space.mode)
const percent = async () => Number((await page.locator('[data-view-btn="zoom-fit"]').innerText()).replace('%', ''))
/** Рендер догоняет масштаб не сразу: во время жеста холст растягивается браузером. */
const settle = () => page.waitForTimeout(260)
const projectSize = () => ev(() => { const p = window.__editor.getState().project; return [p.width, p.height] })

/** Точка проекта под экранной точкой. */
const under = async (x, y) => {
  const r = await stageRect()
  const [W, H] = await projectSize()
  return { x: ((x - r.x) / r.width) * W, y: ((y - r.y) / r.height) * H, k: r.width / W }
}

/** Щипок: Chrome присылает колесо с ctrl. ⌘ + колесо — то же с Meta. */
const wheelZoom = async (x, y, dy, key = 'Control') => {
  await page.mouse.move(x, y)
  await page.keyboard.down(key)
  await page.mouse.wheel(0, dy)
  await page.keyboard.up(key)
  await page.waitForTimeout(70)
}

const drag = async (x0, y0, x1, y1, { button = 'left', steps = 6 } = {}) => {
  await page.mouse.move(x0, y0)
  await page.mouse.down({ button })
  await page.mouse.move(x1, y1, { steps })
  await page.mouse.up({ button })
  await page.waitForTimeout(60)
}

/** Масштаб в процентах, точка проекта — в центре окна. */
const viewAt = (pct, px, py) =>
  ev(({ pct, px, py }) => {
    const S = window.__editor
    const p = S.getState().project
    const scale = pct / 100 / devicePixelRatio
    const ox = px === undefined ? 0 : (p.width / 2 - px) * scale
    const oy = py === undefined ? 0 : (p.height / 2 - py) * scale
    S.setState({ stageView: { scale, ox, oy } })
  }, { pct, px, py })

const screenPixel = async (x, y) => {
  const f = path.join(OUT, 'tmp-px.png')
  await page.screenshot({ path: f, clip: { x, y, width: 1, height: 1 } })
  const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', f, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
  return [raw[0], raw[1], raw[2]]
}

const snapFrames = (name, frames) =>
  ev(async ({ name, frames }) => {
    window.__snaps ??= {}
    const out = {}
    for (const n of frames) out[n] = (await window.__frame.framePixels(n)).data.slice()
    window.__snaps[name] = out
  }, { name, frames })
const diffFrames = (name, frames) =>
  ev(async ({ name, frames }) => {
    let cnt = 0
    for (const n of frames) {
      const a = window.__snaps[name][n]
      const b = (await window.__frame.framePixels(n)).data
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) cnt++
    }
    return cnt
  }, { name, frames })

/** Кадры с холста экспорта, до кодирования. */
const exportFrames = (name, frames) =>
  ev(async ({ name, frames }) => {
    const proto = Object.getPrototypeOf(window.__comp)
    const orig = proto.render
    const got = {}
    proto.render = function (sc) {
      const r = orig.call(this, sc)
      const f = Math.round(sc.time * 30)
      if (this !== window.__comp && frames.includes(f)) {
        const gl = this.gl
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        const d = new Uint8Array(sc.W * sc.H * 4)
        gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, d)
        this.three.resetState()
        got[f] = d
      }
      return r
    }
    const s = window.__editor.getState()
    try {
      await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', onProgress: () => {} }).promise
    } finally {
      proto.render = orig
    }
    window.__exports ??= {}
    window.__exports[name] = got
    return { W: s.project.width, H: s.project.height, n: Object.keys(got).length }
  }, { name, frames })

// ---------------------------------------------------------------------------------------------
section('Холст без обводки, скруглений и тени')
{
  await reset([1080, 1920])
  await shape('Плашка', { size: [500, 300, 0], fill: [1, 0.5, 0.3, 1], position: [540, 700, 0] })
  await none()
  await settle()
  const deco = await ev(() => {
    const cv = document.querySelector('[data-stage-window] canvas')
    const box = getComputedStyle(cv.parentElement)
    return { radius: box.borderTopLeftRadius, shadow: box.boxShadow, border: box.borderTopWidth, outline: box.outlineStyle, canvas: getComputedStyle(cv).borderTopLeftRadius }
  })
  ok(deco.radius === '0px' && deco.canvas === '0px', `скруглений нет: ${deco.radius}`)
  ok(deco.shadow === 'none', `тени и кольца нет: ${deco.shadow}`)
  ok(deco.border === '0px' && deco.outline === 'none', 'обводки нет')
  await shot('800-fit-black')
  // Чёрный кадр читается на фоне окна: угол кадра резкий, сразу за ним — обычный фон
  const r = await stageRect()
  const inside = await screenPixel(r.x + 1, r.y + 1)
  const out1 = await screenPixel(r.x - 2, r.y - 2)
  const out2 = await screenPixel(r.x - 12, r.y + 200)
  ok(inside.join() === '0,0,0', `угол кадра — ровно фон проекта: ${inside}`)
  ok(out1.join() === out2.join(), `у самого края нет ни кольца, ни тени: ${out1} и ${out2}`)
  ok(out1[0] >= 18, `чёрный кадр отличается от фона вокруг: ${out1}`)
  // Угол кадра крупным планом: для осмотра
  const cornerFile = path.join(OUT, '800-fit-corner.png')
  await page.screenshot({ path: cornerFile, clip: { x: r.x - 24, y: r.y - 24, width: 64, height: 48 } })
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', cornerFile, '-vf', 'scale=iw*6:ih*6:flags=neighbor', cornerFile.replace('.png', '-x6.png')])
  // Край кадра не появляется в экспорте
  const corners = await ev(async () => {
    const { data, W, H } = await window.__frame.framePixels(0)
    const at = (x, y) => Array.from(data.slice(((H - 1 - y) * W + x) * 4, ((H - 1 - y) * W + x) * 4 + 3)).join()
    return [at(0, 0), at(W - 1, 0), at(0, H - 1), at(W - 1, H - 1)]
  })
  ok(corners.every((c) => c === '0,0,0'), `углы кадра в рендере — фон проекта: ${corners[0]}`)
  // Свободный вид: тоже без скруглений
  await page.locator('[data-view-btn="free"]').click()
  await settle()
  const freeRadius = await ev(() => getComputedStyle(document.querySelector('[data-stage-input]').nextElementSibling).borderTopLeftRadius)
  ok(freeRadius === '0px', `в свободном виде значки обрезаются без скруглений: ${freeRadius}`)
  await shot('801-free-no-deco')
  await page.locator('[data-view-btn="frame"]').click()
  await settle()
}

// ---------------------------------------------------------------------------------------------
for (const [label, W, H] of [['9x16', 1080, 1920], ['16x9', 1920, 1080], ['1x1', 1080, 1080]]) {
  section(`Щипок и ⌘ + колесо: точка под курсором на месте, ${label}`)
  await reset([W, H])
  await shape('Плашка', { size: [W * 0.4, H * 0.3, 0], fill: [0.3, 0.7, 1, 1] })
  await none()
  await settle()
  const fit = await percent()
  const r = await stageRect()
  // clientX у колеса целый: дробная точка дала бы расхождение с опорой, а не ошибку масштаба
  const points = [
    [Math.round(r.x + r.width * 0.2), Math.round(r.y + r.height * 0.3)],
    [Math.round(r.x + r.width * 0.8), Math.round(r.y + r.height * 0.7)],
    [Math.round(r.x + r.width * 0.5), Math.round(r.y + r.height * 0.5)],
  ]
  for (const [x, y] of points) {
    await page.locator('[data-view-btn="zoom-fit"]').click()
    await page.waitForTimeout(60)
    const before = await under(x, y)
    for (const dy of [-60, -60, -40, -40, 30]) await wheelZoom(x, y, dy)
    const after = await under(x, y)
    const err = Math.hypot(after.x - before.x, after.y - before.y) * after.k
    ok(err <= 1, `щипок вокруг ${(before.x | 0)},${(before.y | 0)}: сместилась на ${err.toFixed(2)} px при ${await percent()}%`)
  }
  const p1 = await percent()
  ok(p1 > fit, `крупнее: ${fit}% → ${p1}%`)
  // ⌘ + колесо: то же; крупный шаг мыши не прыгает на весь диапазон
  await page.locator('[data-view-btn="zoom-fit"]').click()
  await page.waitForTimeout(60)
  const [x, y] = points[0]
  const m0 = await under(x, y)
  const p0 = await percent()
  await wheelZoom(x, y, -100, 'Meta')
  const pm = await percent()
  const m1 = await under(x, y)
  ok(pm > p0 && pm < p0 * 2, `⌘ + колесо: шаг мыши — разумный: ${p0}% → ${pm}%`)
  ok(Math.hypot(m1.x - m0.x, m1.y - m0.y) * m1.k <= 1, '⌘ + колесо: точка на месте')
  // Точка мимо кадра — тоже опора: кадр сдвигается
  await page.locator('[data-view-btn="zoom-fit"]').click()
  await page.waitForTimeout(60)
  const w = await winRect()
  const off = [Math.round(w.x + 6), Math.round(w.y + 6)]
  const o0 = await under(off[0], off[1])
  await wheelZoom(off[0], off[1], -30)
  const o1 = await under(off[0], off[1])
  ok(Math.hypot(o1.x - o0.x, o1.y - o0.y) * o1.k <= 1, 'точка мимо кадра: тоже на месте')
  // Кнопка «вписать» возвращает всё как было
  await page.locator('[data-view-btn="zoom-fit"]').click()
  await page.waitForTimeout(60)
  const back = await stageRect()
  ok(near(back.x, r.x, 0.6) && near(back.width, r.width, 0.6) && (await percent()) === fit, 'клик по процентам — вписать')
  const v = await getView()
  ok(v.scale === null, 'вписано: состояние без числа, окно меняется — кадр вписывается снова')
}

// ---------------------------------------------------------------------------------------------
section('Клавиши: по e.code, браузерное увеличение перехвачено')
{
  await reset([1080, 1920])
  await shape('Плашка', { size: [500, 300, 0], fill: [1, 0.5, 0.3, 1] })
  await none()
  await settle()
  await ev(() => {
    window.addEventListener('keydown', (e) => {
      window.__lastKey = { code: e.code, prevented: e.defaultPrevented }
    })
  })
  const fit = await percent()
  await page.keyboard.press('Meta+Equal')
  await page.waitForTimeout(60)
  const up1 = await percent()
  ok(up1 > fit, `⌘=: ${fit}% → ${up1}%`)
  ok((await ev(() => window.__lastKey.prevented)) === true, '⌘= не увеличивает страницу')
  const stops = [10, 13, 17, 25, 33, 50, 67, 100, 150, 200, 300, 400, 600, 800, 1200, 1600]
  ok(stops.includes(up1), `шаги идут по круглым значениям: ${up1}%`)
  await page.keyboard.press('Meta+Equal')
  await page.waitForTimeout(60)
  const up2 = await percent()
  ok(stops.indexOf(up2) === stops.indexOf(up1) + 1, `следующий шаг: ${up2}%`)
  await page.keyboard.press('Shift+Digit1')
  await page.waitForTimeout(40)
  await page.keyboard.press('Meta+Minus')
  await page.waitForTimeout(60)
  ok((await percent()) === 67, `⌘− от 100%: ${await percent()}%`)
  ok((await ev(() => window.__lastKey.prevented)) === true, '⌘− не уменьшает страницу')
  await page.keyboard.press('Meta+Digit0')
  await page.waitForTimeout(60)
  ok((await percent()) === fit && (await getView()).scale === null, '⌘0 — вписать')
  ok((await ev(() => window.__lastKey.prevented)) === true, '⌘0 не сбрасывает масштаб страницы')
  await page.keyboard.press('Shift+Digit1')
  await page.waitForTimeout(60)
  ok((await percent()) === 100, `⇧1 — 100%: ${await percent()}%`)
  await page.keyboard.press('Meta+Digit1')
  await page.waitForTimeout(40)
  ok((await ev(() => window.__lastKey.code === 'Digit1' && !window.__lastKey.prevented)) === true, '⌘1 оставлен браузеру: это переключение вкладок')
  ok((await percent()) === 100, '⌘1 масштаб не меняет')
  await page.keyboard.press('Meta+Digit0')
  // Без ⌘ клавиши остаются за таймлайном
  const v0 = await getView()
  const pps0 = await ev(() => window.__view.view.pps)
  await page.keyboard.press('Equal')
  await page.waitForTimeout(40)
  const pps1 = await ev(() => window.__view.view.pps)
  ok(pps1 > pps0, `= без ⌘ — таймлайн: ${pps0.toFixed(0)} → ${pps1.toFixed(0)}`)
  await page.keyboard.press('Minus')
  await page.waitForTimeout(40)
  ok((await ev(() => window.__view.view.pps)) < pps1, '− без ⌘ — таймлайн')
  await page.keyboard.press('Backslash')
  await page.waitForTimeout(40)
  ok(JSON.stringify(await getView()) === JSON.stringify(v0), 'масштаб холста при этом не менялся')
  // Щипок над холстом не увеличивает страницу
  const r = await stageRect()
  const prevented = await ev(({ x, y }) => {
    const e = new WheelEvent('wheel', { clientX: x, clientY: y, deltaY: -10, ctrlKey: true, bubbles: true, cancelable: true })
    document.elementFromPoint(x, y).dispatchEvent(e)
    return e.defaultPrevented
  }, { x: r.x + 30, y: r.y + 30 })
  ok(prevented, 'щипок над холстом не увеличивает страницу')
  // И в пустом проекте
  await reset([1080, 1920])
  await settle()
  const r2 = await stageRect()
  const prevented2 = await ev(({ x, y }) => {
    const e = new WheelEvent('wheel', { clientX: x, clientY: y, deltaY: -10, ctrlKey: true, bubbles: true, cancelable: true })
    document.elementFromPoint(x, y).dispatchEvent(e)
    return e.defaultPrevented
  }, { x: r2.x + 30, y: r2.y + 30 })
  ok(prevented2, 'и над пустым холстом')
}

// ---------------------------------------------------------------------------------------------
section('Диапазон и границы')
{
  await reset([1080, 1920])
  await shape('Плашка', { size: [500, 300, 0], fill: [1, 0.5, 0.3, 1] })
  await none()
  await settle()
  for (let i = 0; i < 18; i++) await page.keyboard.press('Meta+Minus')
  await page.waitForTimeout(60)
  ok((await percent()) === 10, `нижний предел: ${await percent()}%`)
  await shot('802-zoom-10')
  for (let i = 0; i < 20; i++) await page.keyboard.press('Meta+Equal')
  await page.waitForTimeout(60)
  ok((await percent()) === 1600, `верхний предел: ${await percent()}%`)
  const r0 = await stageRect()
  for (let i = 0; i < 6; i++) await wheelZoom(r0.x + 400, 300, -100)
  ok((await percent()) === 1600, 'щипком за предел не уйти')
  // Кадр нельзя увести из окна целиком: при большом масштабе и при маленьком
  const visible = async () => {
    const r = await stageRect()
    const w = await winRect()
    return [Math.min(r.x + r.width, w.x + w.width) - Math.max(r.x, w.x), Math.min(r.y + r.height, w.y + w.height) - Math.max(r.y, w.y)]
  }
  for (const pct of [10, 100, 1600]) {
    await viewAt(pct)
    for (const [dx, dy] of [[1e6, 1e6], [-1e6, -1e6], [1e6, -1e6], [-1e6, 1e6]]) {
      await ev(({ dx, dy }) => window.__stageView.panStage(dx, dy), { dx, dy })
      await page.waitForTimeout(30)
      const [vw, vh] = await visible()
      ok(vw >= 40 && vh >= 40, `${pct}%, сдвиг ${Math.sign(dx)},${Math.sign(dy)}: кадр виден ${vw.toFixed(0)}×${vh.toFixed(0)} px`)
    }
  }
  // Сдвиг, упёршись в край, не копится: обратное движение сразу двигает кадр
  await viewAt(100)
  await ev(() => window.__stageView.panStage(1e6, 0))
  await page.waitForTimeout(30)
  const a = await stageRect()
  await ev(() => window.__stageView.panStage(-50, 0))
  await page.waitForTimeout(30)
  const b = await stageRect()
  ok(near(a.x - b.x, 50, 1), `после упора обратно сразу: ${(a.x - b.x).toFixed(1)} px`)
  // Окно стало меньше: кадр всё равно виден
  await ev(() => window.__stageView.panStage(1e6, 1e6))
  await page.setViewportSize({ width: 1100, height: 800 })
  await page.waitForTimeout(200)
  const [vw2, vh2] = await visible()
  ok(vw2 >= 40 && vh2 >= 40, `окно уменьшилось: кадр виден ${vw2.toFixed(0)}×${vh2.toFixed(0)} px`)
  await page.setViewportSize({ width: 1512, height: 1100 })
  await page.waitForTimeout(200)
  // Вписанный кадр следует за окном
  await page.keyboard.press('Meta+Digit0')
  await page.waitForTimeout(60)
  const big = await stageRect()
  await page.setViewportSize({ width: 1300, height: 900 })
  await page.waitForTimeout(200)
  const small = await stageRect()
  ok(small.height < big.height, `вписанный кадр следует за окном: ${big.height.toFixed(0)} → ${small.height.toFixed(0)}`)
  await page.setViewportSize({ width: 1512, height: 1100 })
  await page.waitForTimeout(200)
}

// ---------------------------------------------------------------------------------------------
section('Сдвиг: два пальца, средняя кнопка, Пробел + тянуть')
{
  await reset([1080, 1920])
  const id = await shape('Плашка', { size: [500, 300, 0], fill: [1, 0.5, 0.3, 1], position: [300, 500, 0] })
  await none()
  await settle()
  const r0 = await stageRect()
  // В эмуляции экрана дельта колеса приходит не той, что передана: сравниваем с тем, что получило приложение
  await ev(() => {
    window.__wheelSum = [0, 0]
    window.addEventListener('wheel', (e) => {
      window.__wheelSum[0] += e.deltaX
      window.__wheelSum[1] += e.deltaY
    }, { capture: true })
  })
  const wheelBy = async (dx, dy) => {
    await ev(() => {
      window.__wheelSum = [0, 0]
    })
    await page.mouse.wheel(dx, dy)
    await page.waitForTimeout(70)
    return ev(() => window.__wheelSum)
  }
  // Кадр вписан: прокрутка ничего не делает
  await page.mouse.move(r0.x + 40, r0.y + 40)
  await wheelBy(60, 40)
  const r1 = await stageRect()
  ok(near(r1.x, r0.x, 0.01) && near(r1.y, r0.y, 0.01), 'кадр в окне: два пальца его не двигают')
  ok((await mode()) === 'frame', 'и вид остаётся')
  // 100% при 9:16: кадр выше окна, но уже него. Двигается только по вертикали
  await page.keyboard.press('Shift+Digit1')
  await page.waitForTimeout(60)
  const w = await winRect()
  const a0 = await stageRect()
  ok(a0.height > w.height && a0.width < w.width, `100%: кадр выше окна: ${a0.width.toFixed(0)}×${a0.height.toFixed(0)} в окне ${w.width.toFixed(0)}×${w.height.toFixed(0)}`)
  await page.mouse.move(w.x + w.width / 2, w.y + w.height / 2)
  const d1w = await wheelBy(50, 120)
  const a1 = await stageRect()
  ok(d1w[1] > 0 && near(a1.y, a0.y - d1w[1], 1) && near(a1.x, a0.x, 0.01), `два пальца: только то, что не помещается: ${(a1.x - a0.x).toFixed(1)}, ${(a1.y - a0.y).toFixed(1)} при дельте ${d1w}`)
  // Крупно: по обеим осям
  await viewAt(600)
  await page.waitForTimeout(60)
  const b0 = await stageRect()
  const d2w = await wheelBy(70, -50)
  const b1 = await stageRect()
  ok(near(b1.x, b0.x - d2w[0], 1) && near(b1.y, b0.y - d2w[1], 1), `при 600% по обеим осям: ${(b1.x - b0.x).toFixed(1)}, ${(b1.y - b0.y).toFixed(1)} при дельте ${d2w}`)
  // Средняя кнопка
  const c0 = await stageRect()
  const cx = w.x + 300
  const cy = w.y + 200
  await drag(cx, cy, cx + 80, cy + 45, { button: 'middle' })
  const c1 = await stageRect()
  ok(near(c1.x - c0.x, 80, 1) && near(c1.y - c0.y, 45, 1), `средняя кнопка: ${(c1.x - c0.x).toFixed(1)}, ${(c1.y - c0.y).toFixed(1)}`)
  ok((await mode()) === 'frame', 'средняя кнопка в камере не включает свободный вид')
  // Пробел + тянуть: двигает холст, а не слой, и не включает воспроизведение
  await ev((id) => window.__editor.getState().select(id), id)
  await viewAt(100)
  await page.waitForTimeout(100)
  const pos0 = (await clip(id)).props.position.v.join()
  const d0 = await stageRect()
  await page.mouse.move(cx, cy)
  await page.keyboard.down('Space')
  await page.waitForTimeout(50)
  const hand = page.locator('[data-stage-hand]')
  ok((await hand.count()) === 1, 'пока Пробел зажат — рука')
  ok((await hand.evaluate((n) => getComputedStyle(n).cursor)) === 'grab', 'курсор — рука')
  ok((await ev(() => window.__editor.getState().playing)) === false, 'воспроизведение пока не включилось')
  await drag(cx, cy, cx + 60, cy - 70)
  await page.keyboard.up('Space')
  await page.waitForTimeout(80)
  const d1 = await stageRect()
  ok(near(d1.x - d0.x, 60, 1) && near(d1.y - d0.y, -70, 1), `Пробел + тянуть: ${(d1.x - d0.x).toFixed(1)}, ${(d1.y - d0.y).toFixed(1)}`)
  ok((await ev(() => window.__editor.getState().playing)) === false, 'потянули — play не включился')
  ok((await hand.count()) === 0, 'отпустили — руки нет')
  ok((await clip(id)).props.position.v.join() === pos0, 'слой остался на месте')
  ok((await ev(() => window.__editor.getState().selection.length)) === 1, 'выделение не сбилось')
  await none()
  // Просто Пробел — play / pause
  await page.mouse.move(cx, cy)
  await page.keyboard.press('Space')
  await page.waitForTimeout(120)
  ok((await ev(() => window.__editor.getState().playing)) === true, 'Пробел над холстом — play')
  await page.keyboard.press('Space')
  await page.waitForTimeout(120)
  ok((await ev(() => window.__editor.getState().playing)) === false, 'ещё раз — pause')
  // Над таймлайном Пробел работает сразу, при нажатии
  const tl = await page.locator('[data-timeline-scroll]').boundingBox()
  await page.mouse.move(tl.x + 100, tl.y + 40)
  await page.keyboard.down('Space')
  await page.waitForTimeout(100)
  ok((await ev(() => window.__editor.getState().playing)) === true, 'мимо холста play включается сразу')
  await page.keyboard.up('Space')
  await page.keyboard.press('Space')
  await page.waitForTimeout(100)
  ok((await ev(() => window.__editor.getState().playing)) === false, 'и выключается')
  // Зажатый Пробел не щёлкает воспроизведением по автоповтору
  await ev(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true, repeat: true }))
  })
  await page.waitForTimeout(50)
  ok((await ev(() => window.__editor.getState().playing)) === false, 'автоповтор Пробела не переключает')
}

// ---------------------------------------------------------------------------------------------
section('Только вид редактора: кадр, экспорт и история те же')
{
  await reset([1280, 720], '#20242c')
  const id = await shape('Плашка', { size: [400, 240, 0], fill: [1, 0.5, 0.3, 1], position: [640, 300, 0] })
  await ev((id) => {
    const k = window.__keys
    window.__playback.seek(1e-4)
    k.toggleAnim(id, 'position')
    window.__playback.seek(0.8)
    k.writeProp(id, 'position', [900, 400, 0])
    window.__playback.seek(0)
    window.__editor.getState().addText({ text: 'МАСШТАБ', duration: 6 }, { fontSize: 110, position: [640, 560, 0] })
    window.__editor.getState().select(null)
  }, id)
  await settle()
  await snapFrames('fit', [0, 15, 29])
  await exportFrames('fit', [0, 15, 29])
  const clipsBefore = await ev(() => JSON.stringify(window.__editor.getState().clips))
  const projectBefore = await ev(() => JSON.stringify(window.__editor.getState().project))
  const undoBefore = await ev(() => window.__editor.getState().canUndo)
  // Масштаб и сдвиг всеми способами
  const r = await stageRect()
  for (let i = 0; i < 4; i++) await wheelZoom(r.x + 100, r.y + 100, -60)
  await page.keyboard.press('Meta+Equal')
  await page.mouse.wheel(30, 30)
  await drag(r.x + 200, r.y + 200, r.x + 260, r.y + 260, { button: 'middle' })
  await viewAt(800)
  await settle()
  await shot('803-zoom-800')
  ok((await diffFrames('fit', [0, 15, 29])) === 0, 'кадр рендера при 800% тот же до байта')
  const ex = await exportFrames('zoomed', [0, 15, 29])
  const exDiff = await ev(() => {
    let cnt = 0
    for (const f of [0, 15, 29]) {
      const a = window.__exports.fit[f]
      const b = window.__exports.zoomed[f]
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) cnt++
    }
    return cnt
  })
  ok(ex.n === 3 && exDiff === 0, `кадры экспорта при 800% те же до байта: кадров ${ex.n}, отличий ${exDiff}`)
  ok((await ev(() => JSON.stringify(window.__editor.getState().clips))) === clipsBefore, 'слои не изменились')
  ok((await ev(() => JSON.stringify(window.__editor.getState().project))) === projectBefore, 'проект не изменился')
  ok((await ev(() => window.__editor.getState().canUndo)) === undoBefore, 'в истории ничего нового')
  // ⌘Z после правки не трогает масштаб
  await ev((id) => window.__keys.writeProp(id, 'radius', 40), id)
  await page.waitForTimeout(350)
  const v0 = await getView()
  await page.keyboard.press('Meta+KeyZ')
  await page.waitForTimeout(100)
  ok(JSON.stringify(await getView()) === JSON.stringify(v0), '⌘Z масштаб не возвращает')
  // Смена формата — снова вписать
  await page.evaluate(() => window.__editor.getState().select(null))
  await page.locator('[data-canvas-settings]').waitFor(); await page.locator('[data-canvas-settings] [data-section="Холст"] > div > button[aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()))
  await page.locator('[data-canvas-format]').getByRole('button', { name: '1:1', exact: true }).click()
  await page.keyboard.press('Escape')
  await page.waitForTimeout(150)
  const p11 = await projectSize()
  ok(p11[0] === p11[1], `формат сменился: ${p11}`)
  ok((await getView()).scale === null, 'смена формата — снова вписать')
  await viewAt(400)
  await page.waitForTimeout(40)
  await page.keyboard.press('Meta+KeyZ')
  await page.waitForTimeout(150)
  const undone = await projectSize()
  ok(undone[0] !== undone[1] && (await getView()).scale === null, `отмена смены формата — тоже вписать: ${undone}`)
}

// ---------------------------------------------------------------------------------------------
section('Резкость: рендер растёт вместе с масштабом до размера проекта')
{
  await reset([1080, 1920])
  await ev(() => window.__editor.getState().addText({ text: 'Пиксели', duration: 6 }, { fontSize: 150, position: [540, 700, 0] }))
  await none()
  await settle()
  const canvas = () => ev(() => {
    const c = document.querySelector('[data-stage-window] canvas')
    return { w: c.width, h: c.height, ir: getComputedStyle(c).imageRendering }
  })
  const fitC = await canvas()
  const r = await stageRect()
  ok(fitC.w === Math.min(1080, Math.round(r.width * 2)) && fitC.w < 1080, `вписанный: холст в размере на экране, ${fitC.w} пикс.`)
  await viewAt(50)
  await settle()
  ok((await canvas()).w === 540, `50%: ${(await canvas()).w}`)
  await viewAt(75)
  await settle()
  ok((await canvas()).w === 810, `75% — резче: ${(await canvas()).w}`)
  await viewAt(100)
  await settle()
  const c100 = await canvas()
  ok(c100.w === 1080 && c100.h === 1920, `100%: размер проекта: ${c100.w}×${c100.h}`)
  ok(c100.ir === 'auto', '100%: без пикселизации')
  await viewAt(400)
  await settle()
  const c400 = await canvas()
  ok(c400.w === 1080, `400%: не больше проекта: ${c400.w}`)
  ok(c400.ir === 'pixelated', `400%: настоящие пиксели: ${c400.ir}`)
  await viewAt(1600, 300, 700)
  await settle()
  ok((await canvas()).w === 1080, '1600%: не больше проекта')
  await shot('804-zoom-1600-pixels')
  // Во время жеста цели не пересоздаются: холст растягивается браузером, потом кадр в нужном размере
  await viewAt(30)
  await settle()
  const w0 = (await canvas()).w
  await ev(() => {
    const S = window.__editor
    S.setState({ stageView: { scale: 0.3, ox: 0, oy: 0 } })
  })
  await page.waitForTimeout(30)
  ok((await canvas()).w === w0, 'сразу после шага масштаба размер кадра прежний: не пересоздаётся на каждый шаг жеста')
  await settle()
  ok((await canvas()).w === Math.round(1080 * 0.3 * 2), `остановились — кадр в нужном размере: ${(await canvas()).w}`)
  // 100%: на экране ровно кадр экспорта
  await reset([1280, 720], '#20242c')
  await shape('Плашка', { size: [420, 260, 0], radius: 30, fill: [1, 0.5, 0.3, 1], position: [500, 300, 0] })
  await ev(() => window.__editor.getState().addText({ text: 'Пиксель в пиксель', duration: 6 }, { fontSize: 70, position: [640, 560, 0] }))
  await none()
  await viewAt(100)
  await settle()
  const box = await stageRect()
  const onScreen = path.join(OUT, 'tmp-screen.png')
  await page.screenshot({ path: onScreen, clip: { x: box.x, y: box.y, width: box.width, height: box.height } })
  const hook = path.join(OUT, 'tmp-hook.png')
  await hookPng(page, 0, hook)
  const p = psnrOf(onScreen, hook)
  ok(p >= 50, `100%: на экране пиксель в пиксель кадр рендера: PSNR ${p} дБ, холст ${box.width}×${box.height} CSS`)
  ok(near(box.x * 2, Math.round(box.x * 2), 1e-6) && near(box.y * 2, Math.round(box.y * 2), 1e-6), `угол кадра на границе пикселя экрана: ${box.x}, ${box.y}`)
  // 800%: граница пикселей жёсткая, без размытия браузером
  await reset([1280, 720], '#000000')
  await shape('Белая', { size: [400, 240, 0], radius: 0, fill: [1, 1, 1, 1], position: [640, 360, 0] })
  await none()
  await viewAt(800, 440, 360)
  await settle()
  const b8 = await stageRect()
  const ramp = []
  const edgeX = b8.x + (440 / 1280) * b8.width
  const rowFile = path.join(OUT, 'tmp-row.png')
  await page.screenshot({ path: rowFile, clip: { x: edgeX - 12, y: b8.y + b8.height / 2, width: 24, height: 1 } })
  const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', rowFile, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'])
  for (let i = 0; i < 48; i++) ramp.push(raw[i])
  const middle = ramp.filter((v) => v > 8 && v < 247)
  ok(new Set(middle).size <= 1, `800%: на краю плашки видны пиксели, а не размытие: промежуточных значений ${new Set(middle).size}`)
  await shot('805-zoom-800-edge')
}

// ---------------------------------------------------------------------------------------------
for (const [label, W, H] of [['9x16', 1080, 1920], ['16x9', 1920, 1080], ['1x1', 1080, 1080]]) {
  for (const pct of [25, 100, 800]) {
    section(`Мышь точна: ${label}, ${pct}%`)
    await reset([W, H], '#20242c')
    // На экране плашка всегда одного размера: он задаётся от масштаба. При 25% кадр мал: плашка меньше и в его центре
    const k = pct / 100 / 2
    const hw = pct === 25 ? 50 : 100
    const hh = pct === 25 ? 30 : 60
    const px = pct === 25 ? W / 2 : W * 0.3
    const py = pct === 25 ? H / 2 : H * 0.3
    const id = await shape('Плашка', { size: [(hw * 2) / k, (hh * 2) / k, 0], radius: 0, fill: [0.3, 0.7, 1, 1], position: [px, py, 0] })
    await none()
    await viewAt(pct, px, py)
    await settle()
    const w = await winRect()
    const cx = w.x + w.width / 2
    const cy = w.y + w.height / 2
    // Клик попадает: и по центру, и у края, а мимо — нет
    await page.mouse.click(cx + hw - 8, cy + hh - 8)
    await page.waitForTimeout(60)
    ok((await ev((id) => window.__editor.getState().selection.includes(id), id)) === true, 'клик у края плашки выделяет')
    await none()
    await page.mouse.click(cx + hw + 9, cy + hh + 9)
    await page.waitForTimeout(60)
    ok((await ev(() => window.__editor.getState().selection.length)) === 0, 'клик в 9 пикселях за её краем — мимо')
    await page.mouse.click(cx, cy)
    await page.waitForTimeout(100)
    // Рамка и уголки там, где плашка, и того же экранного размера
    const quad = await page.locator(`[data-selection-frame="${id}"]`).evaluate((n) => {
      const r = n.ownerSVGElement.getBoundingClientRect()
      return Array.from(n.points, (q) => [q.x + r.left, q.y + r.top])
    })
    const fx = (quad[0][0] + quad[2][0]) / 2
    const fy = (quad[0][1] + quad[2][1]) / 2
    ok(near(fx, cx, 1) && near(fy, cy, 1), `рамка вокруг плашки: центр ${(fx - cx).toFixed(2)}, ${(fy - cy).toFixed(2)}`)
    ok(near(quad[2][0] - quad[0][0], hw * 2, 1) && near(quad[2][1] - quad[0][1], hh * 2, 1), `размер рамки: ${(quad[2][0] - quad[0][0]).toFixed(1)}×${(quad[2][1] - quad[0][1]).toFixed(1)}`)
    const handle = await page.locator('[data-selection-handle="2"]').boundingBox()
    ok(handle.width >= 11 && handle.width <= 14, `уголок того же размера: ${handle.width.toFixed(1)} px`)
    ok(near(handle.x + handle.width / 2, cx + hw, 1.5) && near(handle.y + handle.height / 2, cy + hh, 1.5), 'уголок на углу плашки')
    const anchor = await page.locator(`[data-anchor="${id}"]`).boundingBox()
    ok(anchor.width >= 10 && anchor.width <= 30, `опорная точка того же размера: ${anchor.width.toFixed(1)} px`)
    ok(near(anchor.x + anchor.width / 2, cx, 1.5) && near(anchor.y + anchor.height / 2, cy, 1.5), 'опорная точка на месте')
    await shot(`81-${label}-${pct}`)
    // Перетаскивание: сдвиг на экране = сдвиг в пикселях проекта × масштаб
    await drag(cx + 30, cy + 12, cx + 30 + 37, cy + 12 + 23)
    const pos = (await clip(id)).props.position.v
    ok(near(pos[0] - px, 37 / k, 1 / k) && near(pos[1] - py, 23 / k, 1 / k), `перетаскивание: ${((pos[0] - px) * k).toFixed(1)}, ${((pos[1] - py) * k).toFixed(1)} на экране при 37, 23`)
    // Вернуть в центр окна и потянуть уголок: размер фигуры, левый верхний угол на месте (с этапа 06f)
    await ev(({ id, px, py }) => window.__keys.writeProp(id, 'position', [px, py, 0]), { id, px, py })
    await page.waitForTimeout(100)
    const sz0 = (await clip(id)).props.size.v
    await drag(cx + hw, cy + hh, cx + hw * 1.5, cy + hh * 1.5)
    const c8 = await clip(id)
    const sz = c8.props.size.v
    ok(near(sz[0] / sz0[0], 1.25, 0.02) && near(sz[1] / sz0[1], 1.25, 0.02) && c8.props.scale.v.join() === '1,1,1', `уголок: размер ×${(sz[0] / sz0[0]).toFixed(3)} при расчётных 1,25, масштаб не тронут`)
    ok(near(c8.props.position.v[0] - sz[0] / 2, px - sz0[0] / 2, 1 / k) && near(c8.props.position.v[1] - sz[1] / 2, py - sz0[1] / 2, 1 / k), 'противоположный угол на месте')
    await ev(({ id, px, py, sz0 }) => { window.__keys.writeProp(id, 'size', sz0); window.__keys.writeProp(id, 'position', [px, py, 0]) }, { id, px, py, sz0 })
    await page.waitForTimeout(100)
    // Опорная точка: едет за указателем, слой на месте
    await drag(cx, cy, cx + 31, cy + 17)
    const a1 = await clip(id)
    ok(near(a1.props.anchor.v[0], 31 / k, 1.5 / k) && near(a1.props.anchor.v[1], 17 / k, 1.5 / k), `опорная точка: ${(a1.props.anchor.v[0] * k).toFixed(1)}, ${(a1.props.anchor.v[1] * k).toFixed(1)} на экране при 31, 17`)
    ok(near(a1.props.position.v[0], px + 31 / k, 1.5 / k), 'позиция компенсирована: слой на месте')
    await none()
  }
}

// ---------------------------------------------------------------------------------------------
section('Путь и значки при увеличении: на своих местах, того же размера')
{
  await reset([1920, 1080], '#20242c')
  const id = await shape('Едет', { size: [200, 120, 0], radius: 0, fill: [0.3, 0.7, 1, 1], position: [800, 500, 0] })
  await ev((id) => {
    const k = window.__keys
    window.__playback.seek(1e-4)
    k.toggleAnim(id, 'position')
    window.__playback.seek(1 + 1e-4)
    k.writeProp(id, 'position', [1000, 560, 0])
    window.__playback.seek(0)
    window.__editor.getState().select(id)
  }, id)
  const pathSize = {}
  for (const pct of [25, 100, 800]) {
    await viewAt(pct, 900, 530)
    await settle()
    const keys = page.locator('[data-path-key]')
    ok((await keys.count()) === 2, `${pct}%: ключи пути на холсте`)
    const boxes = [await keys.nth(0).boundingBox(), await keys.nth(1).boundingBox()]
    const r = await stageRect()
    const k = r.width / 1920
    const at = (p) => [r.x + p[0] * k, r.y + p[1] * k]
    const [ax, ay] = at([800, 500])
    const [bx, by] = at([1000, 560])
    const c = (b) => [b.x + b.width / 2, b.y + b.height / 2]
    const [c0, c1] = [c(boxes[0]), c(boxes[1])]
    ok(Math.hypot(c0[0] - ax, c0[1] - ay) <= 1.5 && Math.hypot(c1[0] - bx, c1[1] - by) <= 1.5, `${pct}%: ключи там, где положения: ${Math.hypot(c0[0] - ax, c0[1] - ay).toFixed(2)} и ${Math.hypot(c1[0] - bx, c1[1] - by).toFixed(2)} px`)
    pathSize[pct] = boxes[0].width
    await shot(`82-path-${pct}`)
  }
  ok(near(pathSize[25], pathSize[800], 1), `значок ключа того же размера при 25% и 800%: ${pathSize[25].toFixed(1)} и ${pathSize[800].toFixed(1)} px`)
  // Ключ пути тянется точно и при большом увеличении
  await viewAt(800, 900, 530)
  await settle()
  const r = await stageRect()
  const kk = r.width / 1920
  const key0 = await page.locator('[data-path-key]').nth(1).boundingBox()
  const kx = key0.x + key0.width / 2
  const ky = key0.y + key0.height / 2
  await drag(kx, ky, kx + 48, ky - 32)
  const moved = (await clip(id)).props.position.keys[1].v
  ok(near(moved[0] - 1000, 48 / kk, 1 / kk) && near(moved[1] - 560, -32 / kk, 1 / kk), `ключ пути при 800%: ${(moved[0] - 1000).toFixed(2)}, ${(moved[1] - 560).toFixed(2)} при расчётных ${(48 / kk).toFixed(2)}, ${(-32 / kk).toFixed(2)}`)
  // Прилипание к центру не тянет издалека: при большом увеличении слой подходит к центру кадра вплотную
  await reset([1920, 1080], '#20242c')
  const snapId = await shape('К центру', { size: [100, 60, 0], radius: 0, fill: [0.3, 0.7, 1, 1], position: [930, 500, 0] })
  await ev((id) => window.__editor.getState().select(id), snapId)
  await viewAt(800, 945, 500)
  await settle()
  const w = await winRect()
  const cx = w.x + w.width / 2
  const cy = w.y + w.height / 2
  // Центр слоя в 930; тянем на 20 экранных пикселей вправо: 5 пикселей проекта. До центра кадра остаётся 25
  await drag(cx - 30, cy + 20, cx - 10, cy + 20)
  const px1 = (await clip(snapId)).props.position.v[0]
  ok(near(px1, 935, 0.6), `слой не прилип к центру издалека: ${px1.toFixed(2)}`)
  // Рядом с центром прилипает: сдвиг на 4 экранных пикселя, порог перетаскивания 3, до центра остаётся 2 пикселя экрана
  await ev((id) => window.__keys.writeProp(id, 'position', [960 - 1.5, 500, 0]), snapId)
  await viewAt(800, 945, 500)
  await page.waitForTimeout(100)
  // Берём не на кольце поворота: до опорной точки 67 экранных пикселей, радиус кольца 88
  await drag(cx - 10, cy + 20, cx - 6, cy + 20)
  const px2 = (await clip(snapId)).props.position.v[0]
  ok(near(px2, 960, 1e-6), `вплотную — прилипает: ${px2}`)
}

// ---------------------------------------------------------------------------------------------
section('Значки и холст обрезаются окном, панели не перекрыты')
{
  await reset([1080, 1080], '#20242c')
  const id = await shape('Большая', { size: [1080, 1080, 0], radius: 0, fill: [0.3, 0.7, 1, 1], position: [540, 540, 0] })
  await ev((id) => window.__editor.getState().select(id), id)
  await viewAt(800)
  await settle()
  const w = await winRect()
  const tl = await page.locator('[data-timeline-scroll]').boundingBox()
  ok(w.y + w.height <= tl.y, `окно заканчивается над таймлайном: ${(w.y + w.height).toFixed(0)} и ${tl.y.toFixed(0)}`)
  const aside = await page.locator('aside').boundingBox()
  ok(w.x + w.width <= aside.x + 0.5, `и слева от панели: ${(w.x + w.width).toFixed(0)} и ${aside.x.toFixed(0)}`)
  const overPanels = await ev(({ x, y, ax, ay }) => {
    const a = document.elementFromPoint(x, y)
    const b = document.elementFromPoint(ax, ay)
    return [!!a?.closest('[data-stage-window]'), !!b?.closest('[data-stage-window]')]
  }, { x: tl.x + 200, y: tl.y + 30, ax: aside.x + 30, ay: aside.y + 300 })
  ok(!overPanels[0] && !overPanels[1], 'при 800% таймлайн и панель получают свои клики')
  await shot('806-zoom-800-selected')
  // Кнопка на панели таймлайна нажимается
  await page.locator('button[title^="Размытие в движении"]').first().click()
  await page.waitForTimeout(60)
  ok((await ev(() => window.__editor.getState().project.motionBlur)) === false, 'кнопка таймлайна работает')
  await ev(() => window.__editor.getState().setProject({ motionBlur: true }))
}

// ---------------------------------------------------------------------------------------------
section('Другие жесты: свободный вид не изменился')
{
  await reset([1920, 1080], '#20242c')
  await shape('Плашка', { size: [700, 400, 0], fill: [0.3, 0.7, 1, 1] })
  await none()
  await viewAt(150)
  await settle()
  const v0 = await getView()
  // ⌥ + тянуть в камере не навигация: вид остаётся. Масштаб камеры в свободном виде не забывается
  const w = await winRect()
  const x = w.x + w.width / 2
  const y = w.y + w.height / 2
  await page.keyboard.down('Alt')
  await drag(x, y, x + 60, y + 30)
  await page.keyboard.up('Alt')
  await page.waitForTimeout(100)
  ok((await mode()) === 'frame', '⌥ + тянуть в камере — вид не меняется')
  await page.keyboard.press('Backquote')
  await page.waitForTimeout(100)
  // В свободном виде щипок и два пальца — по-прежнему вид сцены
  const o0 = await ev(() => window.__editor.getState().space.orbit)
  await wheelZoom(x, y, -40)
  const o1 = await ev(() => window.__editor.getState().space.orbit)
  ok(o1.dist < o0.dist, 'щипок в свободном виде — приближение')
  await page.mouse.move(x, y)
  await page.mouse.wheel(30, 20)
  await page.waitForTimeout(60)
  const o2 = await ev(() => window.__editor.getState().space.orbit)
  ok(o2.yaw !== o1.yaw, 'два пальца — орбита')
  await drag(x, y, x + 40, y + 40, { button: 'middle' })
  const o3 = await ev(() => window.__editor.getState().space.orbit)
  ok(o3.target.join() !== o2.target.join(), 'средняя кнопка — панорама')
  ok(JSON.stringify(await getView()) === JSON.stringify(v0), 'масштаб холста не трогается')
  ok((await page.locator('[data-view-btn="zoom-fit"]').count()) === 0, 'показателя масштаба в свободном виде нет: там он не действует')
  // Холст в свободном виде занимает окно до краёв
  const free = await stageRect()
  ok(near(free.x, w.x, 1) && near(free.width, w.width, 1) && near(free.y, w.y, 1) && near(free.height, w.height, 1), `свободный вид — всё окно: ${free.width.toFixed(0)}×${free.height.toFixed(0)}`)
  // Пробел в свободном виде — рука, как в «Камере»: тянешь — орбита, с Shift — панорама; не тянул — play при отпускании
  await page.mouse.move(x, y)
  await page.keyboard.down('Space')
  await page.waitForTimeout(80)
  ok((await page.locator('[data-stage-hand]').count()) === 1, 'Пробел над холстом в свободном виде — рука')
  ok((await ev(() => window.__editor.getState().playing)) === false, 'зажатый Пробел не включает play')
  const o4 = await ev(() => window.__editor.getState().space.orbit)
  await drag(x, y, x + 60, y + 20)
  const o5 = await ev(() => window.__editor.getState().space.orbit)
  ok(o5.yaw !== o4.yaw && o5.target.join() === o4.target.join(), 'Пробел + тянуть — орбита вокруг той же точки')
  await page.keyboard.down('Shift')
  await drag(x, y, x + 40, y + 40)
  await page.keyboard.up('Shift')
  const o6 = await ev(() => window.__editor.getState().space.orbit)
  ok(o6.target.join() !== o5.target.join() && o6.yaw === o5.yaw, 'Пробел + Shift + тянуть — панорама')
  await page.keyboard.up('Space')
  await page.waitForTimeout(80)
  ok((await ev(() => window.__editor.getState().playing)) === false && (await page.locator('[data-stage-hand]').count()) === 0, 'потянул — отпущенный Пробел не включает play, рука ушла')
  await page.keyboard.press('Space')
  await page.waitForTimeout(80)
  ok((await ev(() => window.__editor.getState().playing)) === true, 'просто Пробел — play')
  await page.keyboard.press('Space')
  await page.waitForTimeout(80)
  await page.keyboard.press('Backquote')
  await page.waitForTimeout(150)
  ok((await mode()) === 'frame' && JSON.stringify(await getView()) === JSON.stringify(v0), 'в камере масштаб тот же')
}

// ---------------------------------------------------------------------------------------------
section('Показатель масштаба: в блоке вида в верхней шапке')
{
  await reset([1080, 1920], '#000000')
  await shape('Плашка', { size: [500, 300, 0], fill: [1, 0.5, 0.3, 1] })
  await settle()
  ok((await page.locator('[data-space-bar]').count()) === 0, 'панели над холстом нет')
  const fitBtn = page.locator('header [data-view-panel] [data-view-btn="zoom-fit"]')
  const oneBtn = page.locator('header [data-view-panel] [data-view-btn="zoom-100"]')
  ok((await fitBtn.count()) === 1 && (await oneBtn.count()) === 1, 'проценты и 100% — в блоке вида')
  await oneBtn.click()
  await page.waitForTimeout(60)
  ok((await percent()) === 100, 'кнопка 100%')
  await shot('807-panel-100')
  await fitBtn.click()
  await page.waitForTimeout(60)
  ok((await getView()).scale === null, 'клик по процентам — вписать')
  await shot('808-panel-fit')
  // Подсказка клавиш
  await page.locator('aside details summary').first().click()
  await page.waitForTimeout(60)
  const hints = await page.locator('aside details').first().innerText()
  ok(hints.includes('⌘0') && hints.includes('⇧1') && hints.includes('Пробел + тянуть'), 'подсказки клавиш обновлены')
  await page.locator('aside details summary').first().click()
}

ok(app.errors.length === 0, `нет ошибок в консоли: ${app.errors.length}`)
await app.close()
finish()
