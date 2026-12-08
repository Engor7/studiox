/// Линия плавности на строках свойств (просьбы 2026-12-09): между двумя ключами таймлайн рисует, как идёт анимация. Линия
/// соединяет середины ключей (выходит и заходит сбоку); высота — отход от равномерного движения: линейная — прямая, выше —
/// впереди равномерного (быстрый старт, перелёт), ниже — отстаёт; удержание — уходит вниз и ступенькой в следующий ключ.
/// Без изменения значения линии нет. Ключи выделяются и плавность выбирается мышью; высота линии сверяется с evalEase.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async (h) => {
  const page = h.page

  section('сцена: фигура, ключи положения (растёт), прозрачности (падает), масштаба (не меняется)')
  await h.reset([1080, 1350], 30)
  const id = await h.shape()
  await h.patch(id, { start: 0, duration: 3 })
  await h.keys(id, 'position', [[0, [0, 0, 0]], [60, [300, 0, 0]]])
  await h.keys(id, 'opacity', [[0, 1], [60, 0.2]])
  await h.keys(id, 'scale', [[0, [1, 1, 1]], [60, [1, 1, 1]]])
  await h.ev(() => window.__editor.setState({ zoom: 220 }))
  await h.select(id)
  await page.mouse.move(5, 5)
  await page.keyboard.press('KeyU')
  await h.wait(300)
  // Строка свойства названа по дорожке слоя: p:<дорожка>:<свойство>
  const track = await h.ev((id) => window.__editor.getState().clips.find((c) => c.id === id).track, id)
  const rowSel = (path) => `[data-tl-row="p:${track}:${path}"]`

  /** Экранные координаты ключа i свойства path и прямоугольник canvas строки. */
  const geo = (path, i) => h.ev(({ id, path, i, sel }) => {
    const s = window.__editor.getState(), c = s.clips.find((c) => c.id === id), k = c.props[path].keys[i]
    const area = document.querySelector('[data-timeline-scroll] .relative.touch-none.select-none').getBoundingClientRect()
    const row = [...document.querySelectorAll(sel)].pop()
    const r = row.getBoundingClientRect()
    return { x: area.left + 10 + (c.start + (k.f - c.animIn) / 30) * window.__view.view.pps, y: r.top + r.height / 2, top: r.top, h: r.height }
  }, { id, path, i, sel: rowSel(path) })
  /**
   * Самая плотная точка линии в столбце canvas строки (экранный x): у линии непрозрачность 0,6, у заливки 0,1, значок ключа
   * в столбце не попадается. Ответ — y в CSS-пикселях от верха строки, null — в столбце ничего нет.
   */
  const lineY = (path, sx) => h.ev(({ sx, sel }) => {
    const row = [...document.querySelectorAll(sel)].pop()
    const cv = row.querySelector('canvas'), r = cv.getBoundingClientRect(), k = cv.width / r.width
    const col = cv.getContext('2d').getImageData(Math.round((sx - r.left) * k), 0, 1, cv.height).data
    let best = -1, by = 0
    for (let y = 0; y < cv.height; y++) if (col[y * 4 + 3] > best) { best = col[y * 4 + 3]; by = y }
    return best > 60 ? (by + 0.5) / k : null
  }, { sx, sel: rowSel(path) })
  const curves = (path) => h.ev((sel) => Number([...document.querySelectorAll(sel)].pop()?.querySelector('canvas')?.dataset.keyCurves ?? 0), rowSel(path))
  /**
   * Ожидаемая высота от верха строки: середина минус отход (доля пути − доля времени), умноженный так, что самый сильный
   * отход отрезка (128 точек, не меньше 0,12) равен 8 px — правило из KeyLayer (CURVE_LIFT, CURVE_MIN_DEV).
   */
  const expectY = (ease, q, rowH) => h.ev(async ({ ease, q, rowH }) => {
    const { evalEase } = await import('/src/lib/ease.ts')
    const at = (t) => ease.kind === 'hold' ? (t >= 1 ? 1 : 0) : evalEase(ease, t)
    let dev = 0
    for (let i = 1; i <= 128; i++) dev = Math.max(dev, Math.abs(at(i / 128) - i / 128))
    return Math.min(rowH - 1, Math.max(1, rowH / 2 - (at(q) - q) * 8 / Math.max(dev, 0.12)))
  }, { ease, q, rowH })
  const LIN = { kind: 'linear' }, BACK = { kind: 'fn', fn: 'outBack' }, HOLD = { kind: 'hold' }

  section('линейные ключи: прямая через середины ключей, без изменения значения — линии нет')
  ok(await curves('position') === 1, `у положения одна линия: ${await curves('position')}`)
  ok(await curves('opacity') === 1, `у прозрачности одна линия: ${await curves('opacity')}`)
  ok(await curves('scale') === 0, `у масштаба без изменения линии нет: ${await curves('scale')}`)
  const p0 = await geo('position', 0), p1 = await geo('position', 1)
  for (const q of [0.05, 0.25, 0.5, 0.75, 0.95]) {
    const y = await lineY('position', p0.x + (p1.x - p0.x) * q), e = await expectY(LIN, q, p0.h)
    // Допуск 1 px: линия в 1 px со сглаживанием, столбец берётся по пикселю устройства
    ok(y !== null && Math.abs(y - e) <= 1, `положение, доля ${q}: линия на ${y?.toFixed(1)} px, середина ключа ${(p0.h / 2).toFixed(1)}`)
  }
  const o0 = await geo('opacity', 0), o1 = await geo('opacity', 1)
  for (const q of [0.25, 0.75]) {
    const y = await lineY('opacity', o0.x + (o1.x - o0.x) * q)
    ok(y !== null && Math.abs(y - o0.h / 2) <= 1, `прозрачность (падает) тоже ровно через середины ключей, доля ${q}: ${y?.toFixed(1)} px`)
  }
  ok(await lineY('position', p1.x + 40) === null, 'за последним ключом линии нет')
  await h.shot('v3-key-curves-linear')

  section('мышью: выделить оба ключа положения и выбрать Out Back в панели')
  await page.mouse.click(p0.x, p0.y)
  await page.keyboard.down('Shift')
  await page.mouse.click(p1.x, p1.y)
  await page.keyboard.up('Shift')
  await h.wait(200)
  const sel = await h.ev(() => [...window.__editor.getState().keySelection])
  ok(sel.length === 2, `выделены два ключа: ${sel}`)
  await page.locator('[data-ease="outBack"]').click()
  await h.wait(250)
  const applied = await h.ev((id) => window.__editor.getState().clips.find((c) => c.id === id).props.position.keys[0].ease, id)
  ok(applied.kind === 'fn' && applied.fn === 'outBack', `плавность применена: ${JSON.stringify(applied)}`)
  let topMost = Infinity
  for (const q of [0.05, 0.2, 0.4, 0.6, 0.8, 0.97]) {
    const y = await lineY('position', p0.x + (p1.x - p0.x) * q), e = await expectY(BACK, q, p0.h)
    topMost = Math.min(topMost, y ?? Infinity)
    ok(y !== null && Math.abs(y - e) <= 1, `Out Back, доля ${q}: ${y?.toFixed(1)} px, по формуле ${e.toFixed(1)}`)
  }
  ok(topMost <= p0.h / 2 - 7, `быстрый старт и перелёт — горб вверх на 8 px: верх линии ${topMost.toFixed(1)} px при середине ${p0.h / 2}`)
  const ends = [await lineY('position', p0.x + 8), await lineY('position', p1.x - 8)]
  ok(ends.every((y) => y !== null && Math.abs(y - p0.h / 2) <= 3.5), `у ключей линия подходит к их середине сбоку: ${ends.map((y) => y?.toFixed(1))} px`)
  await h.shot('v3-key-curves-back')

  section('выделенный отрезок — цветом выделения, снятое выделение — обычным')
  const colorAt = (sx, sy) => h.ev(({ sx, sy, sel }) => {
    const row = [...document.querySelectorAll(sel)].pop()
    const cv = row.querySelector('canvas'), r = cv.getBoundingClientRect(), k = cv.width / r.width
    return [...cv.getContext('2d').getImageData(Math.round((sx - r.left) * k), Math.round((sy - r.top) * k), 1, 1).data]
  }, { sx, sy, sel: rowSel('position') })
  const midX = p0.x + (p1.x - p0.x) * 0.5
  const midY = p0.top + (await lineY('position', midX))
  const onC = await colorAt(midX, midY)
  ok(onC[2] > onC[0] + 60, `линия выделенного отрезка синяя: ${onC}`)
  await page.keyboard.press('Escape')
  await h.ev(() => window.__editor.setState({ keySelection: new Set() }))
  await h.wait(150)
  const offC = await colorAt(midX, midY)
  ok(Math.abs(offC[0] - offC[2]) <= 30, `без выделения линия серая: ${offC}`)

  section('удержание: уходит вниз (значение стоит), ступенька в следующий ключ')
  await page.mouse.click(p0.x, p0.y)
  await h.wait(150)
  await page.locator('button', { hasText: 'Удержание' }).click()
  await h.wait(200)
  const hk = await h.ev((id) => window.__editor.getState().clips.find((c) => c.id === id).props.position.keys[0].ease.kind, id)
  ok(hk === 'hold', `у ключа удержание: ${hk}`)
  for (const q of [0.2, 0.5, 0.8]) {
    const y = await lineY('position', p0.x + (p1.x - p0.x) * q), e = await expectY(HOLD, q, p0.h)
    ok(y !== null && Math.abs(y - e) <= 1, `удержание, доля ${q}: линия ${y?.toFixed(1)} px, по формуле ${e.toFixed(1)}`)
  }
  await h.shot('v3-key-curves-hold')
  await h.undo()
  await h.wait(200)

  section('перетаскивание ключа мышью: линия едет вместе с ним')
  await h.ev(() => window.__editor.setState({ keySelection: new Set() }))
  const dx = Math.round((p1.x - p0.x) / 2)
  await page.mouse.move(p1.x, p1.y)
  await page.mouse.down()
  await page.mouse.move(p1.x + dx / 2, p1.y, { steps: 4 })
  await page.mouse.move(p1.x + dx, p1.y, { steps: 4 })
  await h.wait(100)
  const n1 = await geo('position', 1)
  const during = await lineY('position', p0.x + (n1.x - p0.x) * 0.6)
  const eDuring = await expectY(BACK, 0.6, p0.h)
  ok(during !== null && Math.abs(during - eDuring) <= 1, `во время перетаскивания кривая растянута до нового места: ${during?.toFixed(1)} px, по формуле ${eDuring.toFixed(1)}`)
  await page.mouse.up()
  ok(n1.x > p1.x + dx - 10, `ключ уехал вправо: ${p1.x.toFixed(0)} → ${n1.x.toFixed(0)}`)
  ok(await lineY('position', (p1.x + n1.x) / 2) !== null, 'линия дотянулась до нового места ключа')
  await h.shot('v3-key-curves-drag')

  section('светлая тема: линия видна')
  await h.ev(async () => (await import('/src/lib/theme.ts')).setTheme('light'))
  await h.wait(250)
  const lightY = await lineY('position', p0.x + (n1.x - p0.x) * 0.5)
  ok(lightY !== null, `в светлой теме линия есть: ${lightY?.toFixed(1)} px`)
  await h.shot('v3-key-curves-light')
  await h.ev(async () => (await import('/src/lib/theme.ts')).setTheme('dark'))
})
