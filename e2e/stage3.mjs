// Этап 3: easing, значки, F9, библиотека с превью, свои пресеты, редактор кривых.
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { exportFrame, exportTo, finish, fixtures, hookPng, importFile, log, near, ok, open, OUT, psnrOf, section } from './lib.mjs'

const app = await open()
const { page, shot } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const clip = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const settle = () => page.waitForTimeout(340)
const FPS = 30

// Независимые формулы: проверка не использует код приложения
const BACK = 1.70158
const BACK_IO = BACK * 1.525
const EL = (2 * Math.PI) / 3
const EL_IO = (2 * Math.PI) / 4.5
const outB = (x) => {
  const n = 7.5625
  const d = 2.75
  if (x < 1 / d) return n * x * x
  if (x < 2 / d) return n * (x - 1.5 / d) ** 2 + 0.75
  if (x < 2.5 / d) return n * (x - 2.25 / d) ** 2 + 0.9375
  return n * (x - 2.625 / d) ** 2 + 0.984375
}
const io = (inFn) => (x) => (x < 0.5 ? inFn(2 * x) / 2 : 1 - inFn(2 - 2 * x) / 2)
const out = (inFn) => (x) => 1 - inFn(1 - x)
const inSine = (x) => 1 - Math.cos((x * Math.PI) / 2)
const inQuad = (x) => x ** 2
const inCubic = (x) => x ** 3
const inQuart = (x) => x ** 4
const inExpo = (x) => (x === 0 ? 0 : 2 ** (10 * x - 10))
const inCirc = (x) => 1 - Math.sqrt(1 - x * x)
const inBack = (x) => (BACK + 1) * x ** 3 - BACK * x ** 2
const FORMULAS = {
  inSine, outSine: out(inSine), inOutSine: (x) => (1 - Math.cos(Math.PI * x)) / 2,
  inQuad, outQuad: out(inQuad), inOutQuad: io(inQuad),
  inCubic, outCubic: out(inCubic), inOutCubic: io(inCubic),
  inQuart, outQuart: out(inQuart), inOutQuart: io(inQuart),
  inExpo, outExpo: (x) => (x === 1 ? 1 : 1 - 2 ** (-10 * x)),
  inOutExpo: (x) => (x === 0 ? 0 : x === 1 ? 1 : x < 0.5 ? 2 ** (20 * x - 10) / 2 : (2 - 2 ** (10 - 20 * x)) / 2),
  inCirc, outCirc: out(inCirc), inOutCirc: io(inCirc),
  inBack, outBack: out(inBack),
  inOutBack: (x) => (x < 0.5 ? ((2 * x) ** 2 * ((BACK_IO + 1) * 2 * x - BACK_IO)) / 2 : ((2 * x - 2) ** 2 * ((BACK_IO + 1) * (2 * x - 2) + BACK_IO) + 2) / 2),
  inElastic: (x) => (x === 0 ? 0 : x === 1 ? 1 : -(2 ** (10 * x - 10)) * Math.sin((10 * x - 10.75) * EL)),
  outElastic: (x) => (x === 0 ? 0 : x === 1 ? 1 : 2 ** (-10 * x) * Math.sin((10 * x - 0.75) * EL) + 1),
  inOutElastic: (x) => (x === 0 ? 0 : x === 1 ? 1 : x < 0.5 ? -(2 ** (20 * x - 10) * Math.sin((20 * x - 11.125) * EL_IO)) / 2 : (2 ** (10 - 20 * x) * Math.sin((20 * x - 11.125) * EL_IO)) / 2 + 1),
  inBounce: (x) => 1 - outB(1 - x), outBounce: outB, inOutBounce: (x) => (x < 0.5 ? (1 - outB(1 - 2 * x)) / 2 : (1 + outB(2 * x - 1)) / 2),
}
/** Эталон кубической Безье: деление пополам. */
function bezierRef(x1, y1, x2, y2, p) {
  const b = (a, c, s) => 3 * (1 - s) ** 2 * s * a + 3 * (1 - s) * s * s * c + s ** 3
  let lo = 0
  let hi = 1
  for (let i = 0; i < 60; i++) {
    const m = (lo + hi) / 2
    if (b(x1, x2, m) < p) lo = m
    else hi = m
  }
  return b(y1, y2, (lo + hi) / 2)
}

/** Сцена из одного слоя с ключами. values: { path: [[кадр, значение], …] }. Возвращает id. */
const makeClip = async (kind, values, extra = {}) => {
  const made = await ev(({ kind, values, extra }) => {
    const S = window.__editor
    const k = window.__keys
    if (kind === 'text') S.getState().addText({ name: extra.name ?? 'Текст', text: extra.text ?? 'Текст', duration: extra.duration ?? 6 })
    else {
      const s = S.getState()
      s.addClip(window.__project.newShapeClip(s.project, extra.start ?? 0))
      S.getState().updateClip(S.getState().selection.at(-1), { duration: extra.duration ?? 6 })
      if (extra.name) S.getState().updateClip(S.getState().selection.at(-1), { name: extra.name })
    }
    const id = S.getState().selection.at(-1)
    for (const path in values) {
      let first = true
      for (const [f, v] of values[path]) {
        const c = S.getState().clips.find((x) => x.id === id)
        window.__playback.seek(c.start + f / 30 + 1e-4)
        if (first) k.toggleAnim(id, path)
        k.writeProp(id, path, v)
        first = false
      }
    }
    return id
  }, { kind, values, extra })
  // Создание — отдельный шаг истории: ⌘Z в проверках отменяет только то, что после него
  await settle()
  return made
}

const reset = () =>
  ev(() => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], rowView: {}, selection: [], keySelection: new Set(), graphOpen: false, graphMode: 'value', graphFocus: null, range: null })
    window.__keys.clearKeyClipboard()
    window.__playback.seek(0)
  })
const selectKeys = (ids) => ev((ids) => window.__editor.setState({ keySelection: new Set(ids) }), ids)
const keyIds = async (id, path) => (await clip(id)).props[path].keys.map((k) => k.id)
const valuesOf = (id, path, n, comp = -1) =>
  ev(({ id, path, n, comp }) => {
    const c = window.__editor.getState().clips.find((x) => x.id === id)
    const out = []
    for (let f = 0; f < n; f++) {
      const v = window.__anim.valueAt(c, path, c.start + f / 30 + 1e-6, 30)
      out.push(comp >= 0 ? v[comp] : v)
    }
    return out
  }, { id, path, n, comp })
const worstDiff = (a, b) => a.reduce((m, v, i) => Math.max(m, Math.abs((Array.isArray(v) ? v[0] : v) - (Array.isArray(b[i]) ? b[i][0] : b[i]))), 0)

// ---------------------------------------------------------------------------------------------
section('Библиотека: значения совпадают с формулами на всех пресетах')
{
  const id = await makeClip('shape', { strokeWidth: [[10, 0], [70, 100]] }, { name: 'Вращение' })
  await selectKeys(await keyIds(id, 'strokeWidth'))
  await page.waitForTimeout(120)
  ok(await page.locator('[data-ease-section]').isVisible(), 'раздел «Кривая ключей» виден, когда выделены ключи')
  const names = Object.keys(FORMULAS)
  ok(names.length === 27 && (await page.locator('[data-ease-section] button[data-ease]').count()) === 27, 'в библиотеке все 27 кривых: 9 семейств × In, Out, In-Out')
  let worst = 0
  let worstName = ''
  for (const name of names) {
    await page.locator(`[data-ease-section] button[data-ease="${name}"]`).click()
    const c = await clip(id)
    if (c.props.strokeWidth.keys[0].ease.fn !== name) ok(false, `${name}: кривая не применилась одним кликом`)
    const v = await valuesOf(id, 'strokeWidth', 72)
    for (let f = 10; f <= 70; f++) {
      const want = 100 * FORMULAS[name]((f - 10) / 60)
      const d = Math.abs(v[f] - want)
      if (d > worst) {
        worst = d
        worstName = `${name} кадр ${f}`
      }
    }
  }
  ok(worst < 1e-3, `27 кривых по 61 кадру: наибольшее отличие от формулы ${worst.toExponential(2)} (${worstName})`)
  // Значения за пределами 0..1 не обрезаны: Back и Elastic заходят за край
  await page.locator('[data-ease-section] button[data-ease="outBack"]').click()
  const back = await valuesOf(id, 'strokeWidth', 72)
  ok(Math.max(...back) > 109 && near(Math.max(...back), 110.1, 0.2), `Back заходит за край: поворот до ${Math.max(...back).toFixed(2)}°`)
  await page.locator('[data-ease-section] button[data-ease="outElastic"]').hover()
  await shot('300-library-hover')
  const peek = await page.locator('[data-ease-section]').boundingBox()
  await page.screenshot({ path: path.join(OUT, '301-library.png'), clip: { x: peek.x, y: peek.y, width: peek.width, height: Math.min(peek.height, 760) } })
  // Активный пресет подсвечен
  await page.locator('[data-ease-section] button[data-ease="inOutQuart"]').click()
  await page.mouse.move(10, 10)
  const on = await page.locator('[data-ease-section] button[data-ease="inOutQuart"]').getAttribute('class')
  ok(on.includes('ring-accent'), 'применённая кривая подсвечена')
  const off = await page.locator('[data-ease-section] button[data-ease="inQuart"]').getAttribute('class')
  ok(!off.includes('ring-accent'), 'остальные — нет')
  // Значок: часы на обоих концах отрезка
  const marks = await ev((id) => {
    const c = window.__editor.getState().clips.find((x) => x.id === id)
    const k = c.props.strokeWidth.keys
    return k.map((x, i) => window.__ease.keyShape(x.ease, k[i - 1]?.ease, i + 1 < k.length))
  }, id)
  ok(marks.join() === 'hourglass,hourglass', `форма значка на концах кривой: ${marks}`)
  // Клик применяет ко всем выделенным свойствам сразу, на рендер это тоже идёт
  await reset()
  const sq = await makeClip('shape', { opacity: [[0, 0], [30, 1]] }, { name: 'Яркость' })
  await ev((sq) => window.__keys.writeProp(sq, 'size', [1080, 1920, 0]), sq)
  await selectKeys(await keyIds(sq, 'opacity'))
  for (const name of ['outCubic', 'inOutSine', 'outBounce']) {
    await page.locator(`[data-ease-section] button[data-ease="${name}"]`).click()
    const bad = await ev(async ({ name, table }) => {
      const out = []
      for (const f of table) {
        const { data, W, H } = await window.__frame.framePixels(f)
        out.push(data[((H >> 1) * W + (W >> 1)) * 4])
      }
      return out
    }, { name, table: [3, 11, 17, 26] })
    const want = [3, 11, 17, 26].map((f) => Math.round(255 * Math.min(1, Math.max(0, FORMULAS[name](f / 30)))))
    ok(bad.every((v, i) => Math.abs(v - want[i]) <= 1), `${name} в кадре рендера: ${bad} против ${want}`)
  }
}

// ---------------------------------------------------------------------------------------------
section('Заход за край не ломает рендер и поля')
{
  await reset()
  const id = await makeClip('shape', { opacity: [[0, 0.5], [30, 1]] }, { name: 'За край' })
  const after = await ev(async (id) => {
    const S = window.__editor
    const k = window.__keys
    S.getState().updateClip(id, { props: { ...S.getState().clips.find((c) => c.id === id).props } })
    S.setState({ keySelection: new Set(S.getState().clips.find((c) => c.id === id).props.opacity.keys.map((x) => x.id)) })
    k.applyEaseToKeys({ kind: 'fn', fn: 'outBack' })
    k.writeProp(id, 'size', [1080, 1920, 0])
    const { data, W, H } = await window.__frame.framePixels(15)
    return data[((H >> 1) * W + (W >> 1)) * 4]
  }, id)
  ok(after === 255, `непрозрачность за пределами 100% обрезается: пиксель ${after}`)
  await ev((id) => window.__playback.seek(15 / 30 + 1e-4), id)
  await page.waitForTimeout(150)
  const shown = await page.locator('aside [data-prop="opacity"] [data-numfield]').first().innerText()
  ok(shown === '100%', `в поле значение в пределах свойства: ${shown}`)
  // Цвет: компоненты за пределами 0..1 обрезаны
  const color = await ev((id) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    const p = c.props.fill
    const keys = [{ id: 'a', f: 0, v: [0.2, 0.2, 0.2, 1], ease: { kind: 'fn', fn: 'outElastic' } }, { id: 'b', f: 30, v: [1, 1, 1, 1], ease: { kind: 'linear' } }]
    const d = { ...c, props: { ...c.props, fill: { ...p, keys } } }
    let max = 0
    for (let f = 0; f <= 30; f++) max = Math.max(max, ...window.__anim.colorAt(d, 'fill', d.start + f / 30, 30))
    return max
  }, id)
  ok(color <= 1, `цвет не выходит за 0..1: ${color}`)
}

// ---------------------------------------------------------------------------------------------
section('F9: Easy Ease, форма значка, соседи')
{
  await reset()
  const id = await makeClip('text', { strokeWidth: [[0, 0], [30, 90], [60, 30], [90, 180]] })
  const ids = await keyIds(id, 'strokeWidth')
  await settle()
  await selectKeys([ids[1]])
  await page.keyboard.press('F9')
  let c = await clip(id)
  let k = c.props.strokeWidth.keys
  const near3 = (a, b) => Math.abs(a - b) < 1e-6
  ok(k[1].ease.kind === 'bezier' && near3(k[1].ease.x1, 1 / 3) && near3(k[1].ease.y1, 0), 'выход ключа: скорость 0, влияние 33%')
  ok(k[0].ease.kind === 'bezier' && near3(k[0].ease.x2, 2 / 3) && near3(k[0].ease.y2, 1), 'вход ключа — в кривой прошлого отрезка: скорость 0, влияние 33%')
  ok(near3(k[0].ease.x1, 1 / 3) && near3(k[0].ease.y1, 1 / 3), 'выход соседа не изменился: прямая')
  const shapeOf = () => ev((id) => {
    const kk = window.__editor.getState().clips.find((c) => c.id === id).props.strokeWidth.keys
    return kk.map((x, i) => window.__ease.keyShape(x.ease, kk[i - 1]?.ease, i + 1 < kk.length))
  }, id)
  ok((await shapeOf()).join() === 'diamond,hourglass,diamond,diamond', `значки: только у ключа F9 часы: ${await shapeOf()}`)
  // Значение на отрезке: формула
  let v = await valuesOf(id, 'strokeWidth', 92)
  let bad = 0
  for (let f = 0; f <= 30; f++) if (Math.abs(v[f] - 90 * bezierRef(1 / 3, 1 / 3, 2 / 3, 1, f / 30)) > 1e-3) bad++
  for (let f = 30; f <= 60; f++) if (Math.abs(v[f] - (90 - 60 * bezierRef(1 / 3, 0, 2 / 3, 2 / 3, (f - 30) / 30))) > 1e-3) bad++
  ok(bad === 0, 'значения на обоих отрезках — по формуле Безье')
  // Отмена
  await settle()
  await page.keyboard.press('Meta+KeyZ')
  c = await clip(id)
  ok(c.props.strokeWidth.keys.every((x) => x.ease.kind === 'linear'), '⌘Z возвращает линейные')
  await page.keyboard.press('Meta+Shift+KeyZ')
  c = await clip(id)
  ok(c.props.strokeWidth.keys[1].ease.kind === 'bezier', '⇧⌘Z снова Easy Ease')
  await settle()
  // Все ключи: чистая формула
  await selectKeys(ids)
  await page.keyboard.press('F9')
  v = await valuesOf(id, 'strokeWidth', 92)
  bad = 0
  for (let f = 30; f <= 60; f++) if (Math.abs(v[f] - (90 - 60 * bezierRef(1 / 3, 0, 2 / 3, 1, (f - 30) / 30))) > 1e-3) bad++
  ok(bad === 0, 'все ключи: на каждом отрезке кривая Easy Ease')
  ok((await shapeOf()).every((x) => x === 'hourglass'), 'и значки часы')
  // ⇧F9 — только вход, ⌘⇧F9 — только выход
  await settle()
  await reset()
  const id2 = await makeClip('text', { strokeWidth: [[0, 0], [30, 90], [60, 180]] })
  const i2 = await keyIds(id2, 'strokeWidth')
  await settle()
  await selectKeys([i2[1]])
  await page.keyboard.press('Shift+F9')
  c = await clip(id2)
  k = c.props.strokeWidth.keys
  ok(near3(k[0].ease.y2, 1) && k[1].ease.kind === 'linear', `⇧F9 — только вход: ${k[0].ease.kind} / ${k[1].ease.kind}`)
  await settle()
  await page.keyboard.press('Meta+KeyZ')
  await page.keyboard.press('Meta+Shift+F9')
  c = await clip(id2)
  k = c.props.strokeWidth.keys
  ok(k[0].ease.kind === 'linear' && near3(k[1].ease.y1, 0), `⌘⇧F9 — только выход: ${k[0].ease.kind} / ${k[1].ease.kind}`)
  // Без выделения — подсказка, ничего не меняется
  await selectKeys([])
  await page.keyboard.press('F9')
  await page.waitForTimeout(60)
  ok((await ev(() => window.__editor.getState().notice?.text ?? '')).includes('Выдели ключи'), 'F9 без ключей — подсказка')
}

// ---------------------------------------------------------------------------------------------
section('Тип ключа: Линейная, Плавная, Удержание')
{
  await reset()
  const id = await makeClip('text', { strokeWidth: [[0, 0], [30, 30], [60, 90], [90, 40]] })
  const ids = await keyIds(id, 'strokeWidth')
  await selectKeys(ids)
  const typeBtn = (name) => page.locator(`[data-ease-section] button:has-text("${name}")`).first()
  await typeBtn('Плавная').click()
  const speeds = await ev((id) => {
    const c = window.__editor.getState().clips.find((x) => x.id === id)
    const k = c.props.strokeWidth.keys
    return k.map((_, i) => window.__graph.keySpeeds(c, 'strokeWidth', k, i, 30))
  }, id)
  ok(near(speeds[1].in, speeds[1].out, 1e-6) && Math.abs(speeds[1].out) > 1, `Плавная: скорость проходит ключ без рывка: ${speeds[1].in.toFixed(2)} = ${speeds[1].out.toFixed(2)} °/с`)
  ok(near(speeds[2].in, 0, 1e-6) && near(speeds[2].out, 0, 1e-6), 'на экстремуме значения скорость 0')
  ok(near(speeds[0].out, 0, 1e-6) && near(speeds[3].in, 0, 1e-6), 'на крайних ключах скорость 0')
  const v = await valuesOf(id, 'strokeWidth', 91)
  let over = 0
  for (let f = 0; f <= 60; f++) if (v[f] < -1e-6 || v[f] > 90 + 1e-6) over++
  for (let f = 1; f <= 60; f++) if (v[f] < v[f - 1] - 1e-6) over++
  ok(over === 0, 'значение не заходит за соседние ключи и не идёт назад')
  // Вектор: по прямой скорость та же, на развороте ноль
  {
    const line = await makeClip('text', { position: [[0, [100, 100, 0]], [30, [500, 100, 0]], [60, [900, 100, 0]]] }, { name: 'Прямая' })
    await selectKeys(await keyIds(line, 'position'))
    await typeBtn('Плавная').click()
    const sp1 = await ev((id) => {
      const c = window.__editor.getState().clips.find((x) => x.id === id)
      return window.__graph.keySpeeds(c, 'position', c.props.position.keys, 1, 30)
    }, line)
    ok(near(sp1.in, sp1.out, 1e-6) && near(sp1.out, 400, 1), `позиция по прямой: скорость на ключе ${sp1.out.toFixed(1)} пкс/с`)
    const turn = await makeClip('text', { position: [[0, [100, 100, 0]], [30, [500, 100, 0]], [60, [100, 100, 0]]] }, { name: 'Разворот' })
    await selectKeys(await keyIds(turn, 'position'))
    await typeBtn('Плавная').click()
    const sp2 = await ev((id) => {
      const c = window.__editor.getState().clips.find((x) => x.id === id)
      return window.__graph.keySpeeds(c, 'position', c.props.position.keys, 1, 30)
    }, turn)
    ok(near(sp2.in, 0, 1e-6) && near(sp2.out, 0, 1e-6), 'позиция на развороте: скорость 0')
    await selectKeys(ids)
  }
  await typeBtn('Линейная').click()
  let c = await clip(id)
  ok(c.props.strokeWidth.keys.every((x) => x.ease.kind === 'linear'), 'Линейная: все отрезки снова линейные')
  await typeBtn('Удержание').click()
  c = await clip(id)
  ok(c.props.strokeWidth.keys.every((x) => x.ease.kind === 'hold'), 'Удержание')
  const held = await valuesOf(id, 'strokeWidth', 91)
  ok(held[29] === 0 && held[30] === 30, `Hold: скачок на ключе ${held[29]} → ${held[30]}`)
  await typeBtn('Линейная').click()

  // Кривая на отрезки: между выделенными соседями, одиночный ключ — после него, последний — перед ним
  const easeList = async () => (await clip(id)).props.strokeWidth.keys.map((x) => x.ease.kind).join()
  await selectKeys([ids[1], ids[2]])
  await page.locator('[data-ease-section] button[data-ease="outCubic"]').click()
  ok((await easeList()) === 'linear,fn,linear,linear', `два соседних ключа — только отрезок между ними: ${await easeList()}`)
  await selectKeys(ids)
  await typeBtn('Линейная').click()
  await selectKeys([ids[0]])
  await page.locator('[data-ease-section] button[data-ease="outCubic"]').click()
  ok((await easeList()) === 'fn,linear,linear,linear', `одиночный ключ — отрезок после него: ${await easeList()}`)
  await selectKeys(ids)
  await typeBtn('Линейная').click()
  await selectKeys([ids[3]])
  await page.locator('[data-ease-section] button[data-ease="outCubic"]').click()
  ok((await easeList()) === 'linear,linear,fn,linear', `последний ключ — отрезок перед ним: ${await easeList()}`)
}

// ---------------------------------------------------------------------------------------------
section('Ключ на кривой не меняет анимацию')
{
  await reset()
  const id = await makeClip('text', { strokeWidth: [[0, 0], [90, 100]], position: [[0, [200, 300, 0]], [90, [900, 1500, 0]]] })
  const put = (f, path) => ev(({ id, f, path }) => {
    window.__playback.seek(f / 30 + 1e-4)
    window.__keys.toggleKey(id, path)
  }, { id, f, path })
  for (const [label, ease] of [
    ['Безье', { kind: 'bezier', x1: 0.3, y1: 0.05, x2: 0.65, y2: 1.2 }],
    ['Easy Ease', { kind: 'bezier', x1: 1 / 3, y1: 0, x2: 2 / 3, y2: 1, smooth: true }],
    ['Elastic', { kind: 'fn', fn: 'outElastic' }],
    ['Bounce', { kind: 'fn', fn: 'inOutBounce' }],
    ['Удержание', { kind: 'hold' }],
    ['Линейная', { kind: 'linear' }],
  ]) {
    await ev(({ id, ease }) => {
      const S = window.__editor
      const c = S.getState().clips.find((x) => x.id === id)
      const trim = (p, a, b) => ({ ...p, keys: [{ ...p.keys[0], ease }, p.keys.at(-1)] })
      S.getState().updateClip(id, { props: { ...c.props, strokeWidth: trim(c.props.strokeWidth), position: trim(c.props.position) } })
    }, { id, ease })
    const before = await valuesOf(id, 'strokeWidth', 91)
    const posBefore = await valuesOf(id, 'position', 91, 1)
    await put(37, 'strokeWidth')
    await put(37, 'position')
    await put(61, 'strokeWidth')
    const after = await valuesOf(id, 'strokeWidth', 91)
    const posAfter = await valuesOf(id, 'position', 91, 1)
    ok(worstDiff(before, after) < 1e-5, `${label}: поворот после двух новых ключей: отличие ${worstDiff(before, after).toExponential(1)}`)
    ok(worstDiff(posBefore, posAfter) < 1e-5, `${label}: позиция (вектор): отличие ${worstDiff(posBefore, posAfter).toExponential(1)}`)
    // Точная функция и Easy Ease срастаются обратно, когда новый ключ убирают
    if (ease.kind === 'fn' || label === 'Easy Ease') {
      await put(61, 'strokeWidth')
      await put(37, 'strokeWidth')
      const back = (await clip(id)).props.strokeWidth.keys[0].ease
      ok(back.kind === ease.kind && back.a === undefined && back.b === undefined, `${label}: ключи убраны — та же кривая (${back.kind})`)
      ok(worstDiff(before, await valuesOf(id, 'strokeWidth', 91)) < 1e-4, `${label}: и те же значения`)
    }
  }
  // Убрали ключ: ручка входа следующего остаётся его ручкой
  await reset()
  const id2 = await makeClip('text', { strokeWidth: [[0, 0], [30, 60], [60, 120]] })
  const ids = await keyIds(id2, 'strokeWidth')
  await selectKeys([ids[0]])
  await page.keyboard.press('F9')
  await selectKeys([ids[1]])
  await page.keyboard.press('Delete')
  const kk = (await clip(id2)).props.strokeWidth.keys
  ok(kk.length === 2 && kk[0].ease.kind === 'bezier' && near(kk[0].ease.y1, 0, 1e-9) && near(kk[0].ease.y2, 2 / 3, 1e-9), `удаление ключа: выход левого и вход правого остаются своими: y1 ${kk[0].ease.y1}, y2 ${kk[0].ease.y2.toFixed(3)}`)
  const shape = await ev((id) => {
    const k = window.__editor.getState().clips.find((c) => c.id === id).props.strokeWidth.keys
    return k.map((x, i) => window.__ease.keyShape(x.ease, k[i - 1]?.ease, i + 1 < k.length)).join()
  }, id2)
  ok(shape === 'hourglass,diamond', `значки после удаления: ${shape}`)
}

// ---------------------------------------------------------------------------------------------
// Точки графика на экране
const graph = () =>
  ev(() => {
    const g = window.__graphView
    const r = document.querySelector('[data-graph]').getBoundingClientRect()
    return {
      rect: { left: r.left, top: r.top, w: r.width, h: r.height },
      view: g.view,
      keys: g.scene.keys.map((k) => ({ id: k.key.id, f: k.key.f, i: k.i, x: k.x + r.left, y: k.y + r.top, curve: k.curve.id, axis: k.curve.axis, selected: k.selected, shape: k.shape })),
      handles: g.scene.handles.map((h) => ({ x: h.x + r.left, y: h.y + r.top, ox: h.ox + r.left, oy: h.oy + r.top, side: h.side, i: h.i, curve: h.curve.id, axis: h.curve.axis })),
    }
  })
const toScale = (propId, y) =>
  ev(({ propId, y }) => {
    const g = window.__graphView
    const r = document.querySelector('[data-graph]').getBoundingClientRect()
    return window.__graph.valueOfY(g.scales.byProp.get(propId), y - r.top, g.view)
  }, { propId, y })
const drag = async (x0, y0, x1, y1, opts = {}) => {
  if (opts.alt) await page.keyboard.down('Alt')
  if (opts.shift) await page.keyboard.down('Shift')
  await page.mouse.move(x0, y0)
  await page.mouse.down()
  await page.mouse.move((x0 + x1) / 2, (y0 + y1) / 2, { steps: 3 })
  // Shift при нажатии на ключ — это выделение; ось фиксируется, если нажать его уже при перетаскивании
  if (opts.shiftDuring) await page.keyboard.down('Shift')
  await page.mouse.move(x1, y1, { steps: 3 })
  if (opts.before) await opts.before()
  await page.mouse.up()
  if (opts.shift || opts.shiftDuring) await page.keyboard.up('Shift')
  if (opts.alt) await page.keyboard.up('Alt')
  await page.waitForTimeout(60)
}

section('Редактор кривых: открытие, легенда, выбор свойств')
await reset()
await page.setViewportSize({ width: 1512, height: 1100 })
{
  await ev(() => localStorage.setItem('studiox-timeline-h', '440'))
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__keys && !!window.__frame && !!window.__graph)
  await page.keyboard.press('Shift+F3')
  await page.waitForTimeout(150)
  ok((await page.locator('[data-graph]').count()) === 1, '⇧F3 открывает редактор')
  await shot('310-graph-empty-project')
  await page.keyboard.press('Shift+F3')
  await page.waitForTimeout(100)
  ok((await page.locator('[data-graph]').count()) === 0, '⇧F3 закрывает')
  const id = await makeClip('text', { position: [[10, [100, 300, 0]], [70, [900, 1500, 0]], [130, [300, 900, 0]]], strokeWidth: [[10, 0], [70, 200], [130, 40]], opacity: [[0, 0], [40, 1]] }, { name: 'Заголовок' })
  await page.locator('button[title^="Редактор кривых"]').click()
  await page.waitForTimeout(150)
  ok((await page.locator('[data-graph]').count()) === 1, 'кнопка на таймлайне открывает редактор')
  let g = await graph()
  const ch = await ev(() => window.__graph.graphData(window.__editor.getState()).curves.map((c) => c.id.split(':').slice(1).join(':')))
  ok(ch.join() === 'strokeWidth:,position:0,position:1,opacity:', `все анимированные свойства выделенного: ${ch}`)
  ok(g.keys.length === 2 * 3 + 3 + 2, `ключи на графике: ${g.keys.length}`)
  await shot('311-graph-multi')
  await page.locator(`[data-chip="${id}:strokeWidth"]`).click()
  await page.waitForTimeout(80)
  g = await graph()
  ok(g.keys.length === 3 && g.keys.every((k) => k.curve.includes('strokeWidth')), 'клик по легенде — только это свойство')
  await page.locator(`[data-chip="${id}:opacity"]`).click({ modifiers: ['Shift'] })
  await page.waitForTimeout(80)
  g = await graph()
  ok(g.keys.length === 5, `Shift + клик добавляет: ${g.keys.length}`)
  await page.locator(`[data-chip="${id}:opacity"]`).click({ modifiers: ['Shift'] })
  await page.locator(`[data-chip="${id}:strokeWidth"]`).click()
  await page.waitForTimeout(80)
  g = await graph()
  ok(g.keys.length === 11, 'повторный клик — снова все')
  // Строки слева: клик по названию свойства выбирает его и выделяет ключи
  await page.keyboard.press('KeyU')
  await page.waitForTimeout(100)
  await page.locator('[data-timeline-scroll] .sticky.left-0 [data-prop="strokeWidth"] span.truncate').click()
  await page.waitForTimeout(100)
  g = await graph()
  ok(g.keys.length === 3 && g.keys.every((k) => k.selected), 'клик по названию свойства — его график, все его ключи выделены')
  await shot('312-graph-focus')
  const opFocus = await page.locator('[data-timeline-scroll] .sticky.left-0 [data-prop="opacity"] span.truncate')
  await opFocus.click({ modifiers: ['Shift'] })
  await page.waitForTimeout(100)
  g = await graph()
  ok(g.keys.length === 5 && g.keys.every((k) => k.selected), 'Shift + клик по названию — добавить свойство')
  const labelBox = await page.locator('[data-timeline-scroll] .sticky.left-0 [data-tl-row^="t:"]').first().boundingBox()
  await page.mouse.click(labelBox.x + 170, labelBox.y + labelBox.height / 2)
  await page.waitForTimeout(100)
  g = await graph()
  ok(g.keys.length === 11, 'клик по строке объекта — снова все его графики')
  // Выделены значения — шкалы разные: подписей нет; одно свойство — подписи есть
  await page.keyboard.press('Shift+F3')
}

section('Редактор кривых: правка ручек мышью и отмена')
{
  await reset()
  const id = await makeClip('shape', { strokeWidth: [[10, 0], [70, 100], [130, 300]] }, { name: 'Ручки' })
  await ev(() => window.__keys.toggleGraph())
  await page.waitForTimeout(150)
  let g = await graph()
  ok(g.handles.length === 0, 'без выделения ручек нет')
  // Клик по ключу выделяет его и показывает ручки — линейные тоже
  const k1 = g.keys[1]
  await page.mouse.click(k1.x, k1.y)
  await page.waitForTimeout(60)
  ok((await ev(() => [...window.__editor.getState().keySelection])).join() === k1.id, 'клик по ключу на графике выделяет его')
  g = await graph()
  ok(g.handles.length === 2, `ручки выделенного ключа: ${g.handles.length}`)
  await shot('320-handles-linear')
  const out = g.handles.find((h) => h.side === 'out')
  const before = (await clip(id)).props.strokeWidth.keys[1].ease
  ok(before.kind === 'linear', 'пока линейная')
  await settle()
  // Тянем ручку выхода: стала Безье, значения по формуле
  const tx = out.x + 40
  const ty = out.y + 60
  const wantV = await toScale(`${id}:strokeWidth`, ty)
  await drag(out.x, out.y, tx, ty)
  let c = await clip(id)
  let e = c.props.strokeWidth.keys[1].ease
  ok(e.kind === 'bezier', 'правка ручки превращает линейную в Безье')
  const pps = (await ev(() => window.__view.view.pps))
  const frameX = (f) => g.rect.left + g.view.x0 + (c.start + f / FPS) * pps
  const wantX = (tx - frameX(70)) / (frameX(130) - frameX(70))
  ok(near(e.x1, wantX, 0.01), `влияние — по положению мыши: ${e.x1.toFixed(3)} против ${wantX.toFixed(3)}`)
  ok(near(100 + e.y1 * 200, wantV, 0.5), `значение ручки — по положению мыши: ${(100 + e.y1 * 200).toFixed(1)} против ${wantV.toFixed(1)}`)
  ok(near(e.x2, 2 / 3, 1e-6) && near(e.y2, 2 / 3, 1e-6), 'вторая ручка отрезка не изменилась')
  let vals = await valuesOf(id, 'strokeWidth', 131)
  let bad = 0
  for (let f = 70; f <= 130; f++) if (Math.abs(vals[f] - (100 + 200 * bezierRef(e.x1, e.y1, e.x2, e.y2, (f - 70) / 60))) > 1e-3) bad++
  ok(bad === 0, 'значения идут по новой кривой')
  await shot('321-handle-dragged')
  // Отмена и повтор — одним шагом за всё перетаскивание
  await settle()
  await page.keyboard.press('Meta+KeyZ')
  c = await clip(id)
  ok(c.props.strokeWidth.keys[1].ease.kind === 'linear', '⌘Z возвращает кривую одним шагом')
  await page.keyboard.press('Meta+Shift+KeyZ')
  c = await clip(id)
  ok(near(c.props.strokeWidth.keys[1].ease.x1, e.x1, 1e-9), '⇧⌘Z снова её применяет')
  await settle()
  // Ручка входа, с Shift — только влияние
  g = await graph()
  const inn = g.handles.find((h) => h.side === 'in')
  const prevY = 2 / 3
  await drag(inn.x, inn.y, inn.x - 50, inn.y + 80, { shift: true })
  c = await clip(id)
  let p = c.props.strokeWidth.keys[0].ease
  ok(p.kind === 'bezier' && near(p.y2, prevY, 1e-6) && p.x2 < 2 / 3 - 0.05, `Shift: только влияние: x2 ${p.x2.toFixed(3)}, y2 без изменений`)
  await settle()
  // Точная функция превращается в Безье с близкой формой
  await selectKeys([g.keys[0].id])
  await page.locator('[data-ease-section] button[data-ease="inOutCubic"]').click()
  await page.waitForTimeout(80)
  g = await graph()
  const fnHandle = g.handles.find((h) => h.side === 'out')
  ok(!!fnHandle, 'у точной функции тоже видны ручки')
  const fnVals = await valuesOf(id, 'strokeWidth', 71)
  await drag(fnHandle.x, fnHandle.y, fnHandle.x + 1, fnHandle.y)
  c = await clip(id)
  ok(c.props.strokeWidth.keys[0].ease.kind === 'bezier', 'правка ручки на функции превращает её в Безье')
  const conv = await valuesOf(id, 'strokeWidth', 71)
  ok(worstDiff(fnVals, conv) < 2.5, `форма при этом почти не меняется: отличие ${worstDiff(fnVals, conv).toFixed(2)}° из 100°`)
  await settle()

  // Связанные ручки: правка одной меняет другую через скорость
  await reset()
  const s1 = await makeClip('shape', { strokeWidth: [[0, 0], [30, 90], [90, 150]] }, { name: 'Связь' })
  await ev(() => window.__keys.toggleGraph())
  const ids = await keyIds(s1, 'strokeWidth')
  await selectKeys([ids[1]])
  await page.locator('[data-ease-section] button:has-text("Плавная")').first().click()
  await page.waitForTimeout(100)
  g = await graph()
  const speedsAt = () => ev((id) => {
    const c = window.__editor.getState().clips.find((x) => x.id === id)
    return window.__graph.keySpeeds(c, 'strokeWidth', c.props.strokeWidth.keys, 1, 30)
  }, s1)
  let sp = await speedsAt()
  ok(near(sp.in, sp.out, 1e-6), `Плавная: скорости равны: ${sp.in.toFixed(1)} = ${sp.out.toFixed(1)}`)
  let h = g.handles.find((x) => x.side === 'out')
  await drag(h.x, h.y, h.x + 30, h.y - 50)
  sp = await speedsAt()
  ok(near(sp.in, sp.out, 1e-6), `правка ручки выхода меняет вход: ${sp.in.toFixed(1)} = ${sp.out.toFixed(1)}`)
  const speedAfterOut = sp.out
  g = await graph()
  h = g.handles.find((x) => x.side === 'in')
  await drag(h.x, h.y, h.x - 10, h.y + 40)
  sp = await speedsAt()
  ok(near(sp.in, sp.out, 1e-6) && !near(sp.out, speedAfterOut, 1), `правка ручки входа меняет выход: ${sp.in.toFixed(1)} = ${sp.out.toFixed(1)}`)
  await shot('322-smooth-handles')
  // ⌥ разрывает связь
  g = await graph()
  h = g.handles.find((x) => x.side === 'out')
  const inBefore = sp.in
  await drag(h.x, h.y, h.x + 5, h.y - 70, { alt: true })
  sp = await speedsAt()
  ok(near(sp.in, inBefore, 1e-6) && !near(sp.in, sp.out, 1), `⌥ разрывает связь: вход ${sp.in.toFixed(1)}, выход ${sp.out.toFixed(1)}`)
  await shot('323-broken-handles')
  {
    const gg = await graph()
    const k = gg.keys.find((x) => x.selected)
    await page.screenshot({ path: path.join(OUT, '324-handles-close.png'), clip: { x: k.x - 150, y: Math.max(gg.rect.top, k.y - 110), width: 300, height: 220 } })
  }
  // ⌥ связывает обратно
  g = await graph()
  h = g.handles.find((x) => x.side === 'in')
  await drag(h.x, h.y, h.x, h.y + 4, { alt: true })
  sp = await speedsAt()
  ok(near(sp.in, sp.out, 1e-6), `⌥ связывает обратно: ${sp.in.toFixed(1)} = ${sp.out.toFixed(1)}`)
}

section('Редактор кривых: ключи мышью')
{
  await reset()
  const id = await makeClip('shape', { strokeWidth: [[10, 0], [70, 100], [130, 40]] }, { name: 'Ключи' })
  await ev(() => window.__keys.toggleGraph())
  await page.waitForTimeout(150)
  let g = await graph()
  let pps = await ev(() => window.__view.view.pps)
  const k = g.keys[1]
  // По вертикали — значение; по времени — кадры
  const wantV = await toScale(`${id}:strokeWidth`, k.y - 40)
  await drag(k.x, k.y, k.x + (6 / FPS) * pps, k.y - 40)
  let c = await clip(id)
  let kk = c.props.strokeWidth.keys
  ok(kk[1].f === 76, `ключ встал на кадр: ${kk[1].f}`)
  ok(near(kk[1].v, wantV, 0.8), `значение по положению мыши: ${kk[1].v.toFixed(2)} против ${wantV.toFixed(2)}`)
  await settle()
  await page.keyboard.press('Meta+KeyZ')
  c = await clip(id)
  ok(c.props.strokeWidth.keys[1].f === 70 && c.props.strokeWidth.keys[1].v === 100, '⌘Z возвращает ключ')
  await settle()
  // Shift — по большей оси
  g = await graph()
  await drag(g.keys[1].x, g.keys[1].y, g.keys[1].x + 3, g.keys[1].y - 60, { shiftDuring: true })
  c = await clip(id)
  ok(c.props.strokeWidth.keys[1].f === 70 && c.props.strokeWidth.keys[1].v > 100, `Shift: только значение: кадр ${c.props.strokeWidth.keys[1].f}`)
  await settle()
  await page.keyboard.press('Meta+KeyZ')
  await settle()
  // Рамка
  g = await graph()
  await drag(g.keys[0].x - 12, g.keys[1].y - 16, g.keys[1].x + 12, g.keys[0].y + 16)
  let sel = await ev(() => [...window.__editor.getState().keySelection])
  ok(sel.length === 2, `рамка по графику выделяет ключи: ${sel.length}`)
  ok((await ev(() => window.__editor.getState().selection.length)) === 1, 'выделение объектов не меняется')
  // Клик по пустому месту снимает выделение ключей, плейхед не прыгает
  const t0 = await ev(() => window.__editor.getState().time)
  await page.mouse.click(g.rect.left + g.rect.w - 30, g.rect.top + g.rect.h - 30)
  await page.waitForTimeout(40)
  sel = await ev(() => [...window.__editor.getState().keySelection])
  ok(sel.length === 0, 'клик по пустому месту снимает выделение ключей')
  ok((await ev(() => window.__editor.getState().time)) === t0, 'и не двигает плейхед')
  // Группа ключей тянется целиком
  await selectKeys(await keyIds(id, 'strokeWidth'))
  await page.waitForTimeout(80)
  g = await graph()
  const before = (await clip(id)).props.strokeWidth.keys.map((x) => [x.f, x.v])
  await drag(g.keys[0].x, g.keys[0].y, g.keys[0].x + (9 / FPS) * pps, g.keys[0].y)
  c = await clip(id)
  ok(c.props.strokeWidth.keys.every((x, i) => x.f === before[i][0] + 9 && near(x.v, before[i][1], 1e-9)), `вся группа сдвинулась на 9 кадров: ${c.props.strokeWidth.keys.map((x) => x.f)}`)
  await settle()
  await page.keyboard.press('Meta+KeyZ')
  await settle()
  // ⌘ + клик по кривой — новый ключ; анимация та же
  await selectKeys([])
  await page.waitForTimeout(80)
  g = await graph()
  const a = g.keys[0]
  const b = g.keys[1]
  const midX = a.x + (b.x - a.x) * 0.4
  const midY = a.y + (b.y - a.y) * 0.4
  const vb = await valuesOf(id, 'strokeWidth', 131)
  await page.keyboard.down('Meta')
  await page.mouse.click(midX, midY)
  await page.keyboard.up('Meta')
  await page.waitForTimeout(80)
  c = await clip(id)
  ok(c.props.strokeWidth.keys.length === 4, `⌘ + клик по кривой — новый ключ: ${c.props.strokeWidth.keys.map((x) => x.f)}`)
  const va = await valuesOf(id, 'strokeWidth', 131)
  ok(worstDiff(vb, va) < 1e-6, 'анимация не изменилась')
  ok((await ev(() => [...window.__editor.getState().keySelection])).length === 1, 'новый ключ выделен')
  await settle()
  // Правка значения и времени ключа не ломает форму кривой
  {
    const before = (await clip(id)).props.strokeWidth.keys.map((x) => x.ease)
    await selectKeys([(await clip(id)).props.strokeWidth.keys[1].id])
    await page.keyboard.press('F9')
    const eased = (await clip(id)).props.strokeWidth.keys.map((x) => JSON.stringify(x.ease))
    await settle()
    g = await graph()
    await drag(g.keys[1].x, g.keys[1].y, g.keys[1].x + 12, g.keys[1].y - 30)
    const moved = (await clip(id)).props.strokeWidth.keys.map((x) => JSON.stringify(x.ease))
    ok(moved.join() === eased.join(), 'правка значения и времени ключа не меняет ручки: они в долях отрезка')
    await settle()
    await page.keyboard.press('Meta+KeyZ')
    await settle()
    await page.keyboard.press('Meta+KeyZ')
    const undone = (await clip(id)).props.strokeWidth.keys
    ok(undone.length === before.length && undone.every((x, i) => JSON.stringify(x.ease) === JSON.stringify(before[i])), 'отмена обоих шагов')
    await settle()
    await selectKeys([])
  }
  // Двойной клик по ключу — точное значение
  g = await graph()
  await page.mouse.dblclick(g.keys[2].x, g.keys[2].y)
  await page.waitForTimeout(100)
  ok((await page.locator('.fixed input').count()) === 1, 'двойной клик по ключу — ввод значения')
  await page.keyboard.type('55')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(80)
  c = await clip(id)
  ok(c.props.strokeWidth.keys[2].v === 55, `точное значение: ${c.props.strokeWidth.keys[2].v}`)
  // Del, ⌘C, ⌘V работают на ключи и в редакторе
  await settle()
  g = await graph()
  await page.mouse.click(g.keys[2].x, g.keys[2].y)
  await page.waitForTimeout(40)
  await page.keyboard.press('Delete')
  c = await clip(id)
  ok(c.props.strokeWidth.keys.length === 3, 'Del удаляет выделенный ключ')
  // Правый клик по ключу — меню типов
  await settle()
  g = await graph()
  await page.mouse.click(g.keys[0].x, g.keys[0].y, { button: 'right' })
  await page.waitForTimeout(80)
  await shot('330-key-menu')
  await page.getByRole('button', { name: 'Easy Ease F9' }).click()
  c = await clip(id)
  ok(c.props.strokeWidth.keys[0].ease.kind === 'bezier', 'меню на графике: Easy Ease')
}

section('Редактор кривых: график скорости')
{
  await reset()
  const id = await makeClip('shape', { position: [[0, [100, 100, 0]], [60, [900, 700, 0]], [120, [900, 1500, 0]]], strokeWidth: [[0, 0], [60, 90]] }, { name: 'Скорость' })
  await ev(() => {
    window.__keys.toggleGraph()
    window.__editor.setState({ graphMode: 'speed' })
  })
  await page.waitForTimeout(150)
  await shot('340-speed-multi')
  const posIds = await keyIds(id, 'position')
  await page.locator(`[data-chip="${id}:position"]`).click()
  await selectKeys([posIds[0], posIds[1]])
  await page.locator('[data-ease-section] button:has-text("Easy Ease")').first().click()
  await page.waitForTimeout(120)
  let g = await graph()
  // Отрезок 1: длина 1000 px за 2 с. Easy Ease: средняя скорость 500 px/с, пик 750 (формула: 1,5 × средняя)
  const peak = await ev((id) => {
    const c = window.__editor.getState().clips.find((x) => x.id === id)
    const d = window.__graph.graphData(window.__editor.getState())
    const cur = d.curves.find((x) => x.prop.path === 'position')
    let m = 0
    for (let f = 0; f <= 60; f += 0.5) m = Math.max(m, window.__graph.curveAt(cur, f, 'speed', 30))
    return m
  }, id)
  ok(near(peak, 750, 3), `пик скорости Easy Ease — 1,5 средней: ${peak.toFixed(1)} пкс/с`)
  await shot('341-speed-easy')
  // Ручка выхода первого ключа: вверх — скорость, вправо — влияние
  const h = g.handles.find((x) => x.side === 'out' && x.i === 0)
  ok(near(h.y, h.oy, 0.5), 'ручка скорости горизонтальна: значение — высота, влияние — длина')
  const tx = h.x + 50
  const ty = h.y - 90
  // Считать до перетаскивания: после отпускания шкала вписывается заново
  const wantSpeed = await toScale(`${id}:position`, ty)
  await drag(h.x, h.y, tx, ty)
  const c = await clip(id)
  const e = c.props.position.keys[0].ease
  const pps = await ev(() => window.__view.view.pps)
  const gotSpeed = await ev((id) => {
    const c = window.__editor.getState().clips.find((x) => x.id === id)
    return window.__graph.keySpeeds(c, 'position', c.props.position.keys, 0, 30).out
  }, id)
  ok(near(gotSpeed, wantSpeed, Math.abs(wantSpeed) * 0.02 + 2), `скорость на ключе — по положению мыши: ${gotSpeed.toFixed(1)} против ${wantSpeed.toFixed(1)} пкс/с`)
  const inflWant = (tx - (g.rect.left + g.view.x0 + c.start * pps)) / (2 * pps)
  ok(near(e.x1, inflWant, 0.012), `влияние — по положению мыши: ${e.x1.toFixed(3)} против ${inflWant.toFixed(3)}`)
  await shot('342-speed-handle')
  await settle()
  await page.keyboard.press('Meta+KeyZ')
  ok((await clip(id)).props.position.keys[0].ease.y1 === 0, 'отмена правки скорости')
  // Значение не меняется перетаскиванием ключа в режиме скорости: только время
  await settle()
  g = await graph()
  const k = g.keys[1]
  const v0 = (await clip(id)).props.position.keys[1].v
  await drag(k.x, k.y, k.x + (4 / FPS) * pps, k.y - 50)
  const after = (await clip(id)).props.position.keys[1]
  ok(after.f === 64 && after.v[0] === v0[0], `в скорости ключ тянется только по времени: кадр ${after.f}`)
  // Переключение режимов кнопками
  await page.locator('[data-graph] button:has-text("Значение")').click()
  await page.waitForTimeout(80)
  ok((await ev(() => window.__editor.getState().graphMode)) === 'value', 'кнопка «Значение»')
}

section('Редактор кривых: масштаб, прокрутка, форматы')
{
  await reset()
  const id = await makeClip('shape', { strokeWidth: [[30, 0], [150, 360], [300, 90]], position: [[60, [100, 300, 0]], [240, [900, 1500, 0]]] }, { name: 'Длинный', duration: 12 })
  await ev(() => {
    window.__keys.toggleGraph()
  })
  await page.waitForTimeout(100)
  await page.locator(`[data-chip="${id}:strokeWidth"]`).click()
  await page.waitForTimeout(80)
  await shot('350-axis-labels')
  // Увеличить и прокрутить: точки графика совпадают с осью времени
  await ev(() => {
    window.__view.zoomTo(240)
    window.__playback.seek(4 + 1e-4)
  })
  await page.waitForTimeout(250)
  await ev(() => {
    document.querySelector('[data-timeline-scroll]').scrollLeft = 700
  })
  await page.waitForTimeout(200)
  await shot('351-zoomed-scrolled')
  const g = await graph()
  const al = await ev(() => {
    const sc = document.querySelector('[data-timeline-scroll]')
    const pps = window.__view.view.pps
    const area = sc.querySelector('.relative.touch-none.select-none').getBoundingClientRect()
    return { pps, left: area.left, scroll: sc.scrollLeft }
  })
  const key = g.keys.find((x) => x.f === 150)
  ok(!!key, `ключ кадра 150 виден при прокрутке (x ${key?.x.toFixed(1)})`)
  ok(near(key.x, al.left + 10 + (150 / 30) * al.pps, 0.5), `точка ключа — на оси времени: ${key.x.toFixed(1)} = ${(al.left + 10 + 5 * al.pps).toFixed(1)}`)
  ok(near(g.rect.left, al.left + al.scroll, 0.5), 'график остаётся на месте при прокрутке')
  // Правка при прокрутке
  await page.mouse.click(key.x, key.y)
  await page.waitForTimeout(60)
  const g2 = await graph()
  const h = g2.handles.find((x) => x.side === 'in')
  ok(!!h, 'ручка видна')
  await drag(h.x, h.y, h.x - 60, h.y + 20)
  const c = await clip(id)
  ok(c.props.strokeWidth.keys[0].ease.kind === 'bezier', 'правка ручки работает при увеличении и прокрутке')
  await page.keyboard.press('Backslash')
  await page.waitForTimeout(120)
  // Масштаб значений: ⌥ + колесо, сдвиг колесом, двойной клик — вписать
  const gz0 = await graph()
  await page.mouse.move(gz0.rect.left + 400, gz0.rect.top + 200)
  await page.keyboard.down('Alt')
  await page.mouse.wheel(0, -60)
  await page.keyboard.up('Alt')
  await page.waitForTimeout(100)
  let gz = await graph()
  ok(gz.view.zoom > 1.1, `⌥ + колесо — масштаб значений: ${gz.view.zoom.toFixed(2)}`)
  await page.mouse.wheel(0, 40)
  await page.waitForTimeout(100)
  const gp = await graph()
  ok(gp.view.pan !== gz.view.pan, 'колесо при увеличении — сдвиг')
  await page.mouse.dblclick(gz0.rect.left + 400, gz0.rect.top + gz0.rect.h - 30)
  await page.waitForTimeout(100)
  gz = await graph()
  ok(gz.view.zoom === 1 && gz.view.pan === 0, 'двойной клик по пустому месту — вписать')
}

section('Редактор кривых: группы, части клипа, несколько объектов')
{
  await reset()
  const a = await makeClip('shape', { strokeWidth: [[0, 0], [40, 90]] }, { name: 'Первый', duration: 3 })
  const b = await makeClip('shape', { position: [[10, [100, 100, 0]], [50, [700, 900, 0]]] }, { name: 'Второй', duration: 3 })
  await ev(({ a, b }) => window.__editor.getState().setSelection([a, b]), { a, b })
  await page.keyboard.press('Meta+KeyG')
  await page.waitForTimeout(120)
  const group = await ev(() => window.__editor.getState().selection.at(-1))
  await ev((group) => {
    window.__playback.seek(0)
    window.__keys.toggleAnim(group, 'opacity')
    window.__playback.seek(1)
    window.__keys.writeProp(group, 'opacity', 0.5)
  }, group)
  await ev(() => window.__keys.toggleGraph())
  await page.waitForTimeout(150)
  const ch = await ev(() => window.__graph.graphData(window.__editor.getState()).props.map((p) => p.label))
  ok(ch.length === 3 && ch.some((x) => x.includes('Первый')) && ch.some((x) => x.includes('Второй')), `группа: её свойства и содержимое: ${ch.join(' | ')}`)
  await shot('360-graph-group')
  await page.keyboard.press('Shift+F3')
  await ev(() => window.__editor.getState().select(null))
  await page.waitForTimeout(150)
  await shot('361-timeline-groups', true)

  // Части разрезанного объекта
  await reset()
  const p = await makeClip('shape', { strokeWidth: [[0, 0], [90, 180]] }, { name: 'Части', duration: 6 })
  await ev((p) => {
    window.__editor.getState().select(p)
    window.__playback.seek(2 + 1e-4)
    window.__cuts.splitAtPlayhead()
  }, p)
  await page.waitForTimeout(100)
  const parts = await ev(() => window.__editor.getState().clips.map((c) => c.id))
  await ev((parts) => window.__editor.getState().setSelection(parts), parts)
  await ev(() => window.__keys.toggleGraph())
  await page.waitForTimeout(150)
  const gp = await graph()
  await shot('362-graph-parts')
  ok(gp.keys.length === 2, `части клипа: по одному видимому ключу на части, всего ${gp.keys.length}`)
  await ev(() => window.__keys.toggleGraph())

  // Несколько объектов на строке с пересекающимися ключами: значки и выделение прежние
  await reset()
  const ids = []
  for (let i = 0; i < 3; i++) {
    const id = await makeClip('text', { strokeWidth: [[0, 0], [20, 30], [30, 60]] }, { name: `Объект ${i + 1}`, duration: 1 })
    ids.push(id)
  }
  await ev((ids) => {
    const S = window.__editor
    const track = S.getState().clips[0].track
    ids.forEach((id, i) => S.getState().updateClip(id, { start: i, track }))
    S.setState((x) => ({ clips: [...x.clips].sort((a, b) => a.start - b.start), selection: [] }))
    const c = S.getState().clips
    for (const k of [c[1].props.strokeWidth.keys[1].id]) {
      S.setState({ keySelection: new Set([k]) })
      window.__keys.setKeyType('easy')
    }
    S.setState({ keySelection: new Set(), rowView: { [track]: { mode: 'anim' } } })
    window.__view.zoomTo(170)
  }, ids)
  await page.waitForTimeout(250)
  await shot('363-overlap-timeline', true)
}

section('Свои кривые: сохранить, применить, удалить, между запусками')
{
  await reset()
  const id = await makeClip('shape', { strokeWidth: [[0, 0], [60, 100]] }, { name: 'Своя' })
  const ids = await keyIds(id, 'strokeWidth')
  await selectKeys(ids)
  await page.waitForTimeout(80)
  const saveBtn = page.locator('[data-ease-section] [data-save-ease]')
  ok(await saveBtn.isDisabled(), 'у линейной сохранить нечего')
  await ev(() => window.__keys.toggleGraph())
  await page.waitForTimeout(150)
  let g = await graph()
  const out = g.handles.find((h) => h.side === 'out')
  await drag(out.x, out.y, out.x + 30, out.y + 40)
  g = await graph()
  const inn = g.handles.find((h) => h.side === 'in')
  await drag(inn.x, inn.y, inn.x - 25, inn.y - 60)
  const ease = (await clip(id)).props.strokeWidth.keys[0].ease
  ok(ease.kind === 'bezier', 'своя кривая настроена мышью')
  ok(await saveBtn.isEnabled(), 'её можно сохранить')
  await saveBtn.click()
  await page.keyboard.type('Рывок')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(100)
  ok((await ev(() => window.__editor.getState().easePresets.map((p) => p.name))).join() === 'Рывок', 'кривая в библиотеке')
  await shot('370-custom-preset')
  ok(await saveBtn.isDisabled(), 'повторно та же кривая не сохраняется')
  // Сохраняется между запусками
  await settle()
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__keys && !!window.__frame && !!window.__graph)
  const saved = await ev(() => window.__editor.getState().easePresets)
  ok(saved.length === 1 && saved[0].name === 'Рывок' && Math.abs(saved[0].ease.x1 - ease.x1) < 1e-9, 'после перезапуска кривая на месте, с теми же ручками')
  // Применить к другим ключам
  const id2 = await makeClip('shape', { opacity: [[5, 0], [25, 1]] }, { name: 'Другой' })
  await selectKeys(await keyIds(id2, 'opacity'))
  await page.waitForTimeout(80)
  await page.locator('[data-ease-section] button[data-ease="Рывок"]').click()
  const c2 = await clip(id2)
  ok(near(c2.props.opacity.keys[0].ease.x1, ease.x1, 1e-9), 'своя кривая применяется одним кликом')
  const v2 = await valuesOf(id2, 'opacity', 26)
  let bad = 0
  for (let f = 5; f <= 25; f++) if (Math.abs(v2[f] - bezierRef(ease.x1, ease.y1, ease.x2, ease.y2, (f - 5) / 20)) > 1e-3) bad++
  ok(bad === 0, 'значения по этой кривой')
  // Удалить
  await page.locator('[data-ease-section] button[data-ease="Рывок"]').hover()
  await page.locator('[data-ease-section] button[title="Удалить из библиотеки"]').click()
  ok((await ev(() => window.__editor.getState().easePresets.length)) === 0, 'удаление из библиотеки')
  const c3 = await clip(id2)
  ok(c3.props.opacity.keys[0].ease.kind === 'bezier', 'ключи при этом не меняются')
}

section('Монтаж не ломает кривые: кадры до и после разреза, обрезки, склейки')
{
  await reset()
  await ev(() => window.__editor.getState().setProject({ width: 540, height: 960 }))
  const id = await makeClip('shape', { position: [[0, [100, 100, 0]], [50, [440, 500, 0]], [110, [120, 860, 0]]], strokeWidth: [[0, 0], [110, 300]], opacity: [[0, 0.1], [40, 1], [110, 0.2]] }, { name: 'Монтаж', duration: 4 })
  const allIds = await ev((id) => {
    const c = window.__editor.getState().clips.find((x) => x.id === id)
    return { pos: c.props.position.keys.map((k) => k.id), rot: c.props.strokeWidth.keys.map((k) => k.id), op: c.props.opacity.keys.map((k) => k.id) }
  }, id)
  await selectKeys(allIds.pos)
  await page.keyboard.press('F9')
  await selectKeys(allIds.rot)
  await page.locator('[data-ease-section] button[data-ease="outElastic"]').click()
  await selectKeys(allIds.op.slice(0, 2))
  await page.locator('[data-ease-section] button[data-ease="inOutBack"]').click()
  await selectKeys([])
  await settle()
  const sig = () => ev(async () => {
    const out = []
    for (const n of [0, 7, 19, 33, 45, 58, 66, 79, 95, 110]) {
      const { data } = await window.__frame.framePixels(n)
      let h = 2166136261
      for (let i = 0; i < data.length; i += 7) {
        h ^= data[i]
        h = Math.imul(h, 16777619)
      }
      out.push(h >>> 0)
    }
    return out.join()
  })
  const s0 = await sig()
  await ev((id) => {
    window.__editor.getState().select(id)
    window.__playback.seek(1.5 + 1e-4)
    window.__cuts.splitAtPlayhead()
  }, id)
  await page.waitForTimeout(60)
  ok((await sig()) === s0, 'разрез посреди кривой: кадры те же')
  await ev(() => {
    const s = window.__editor.getState()
    window.__cuts.joinPair(s.clips[0].id, s.clips[1].id)
  })
  await page.waitForTimeout(60)
  ok((await sig()) === s0, 'склейка: кадры те же')
  const after = (await clip(id)).props.position.keys.map((k) => k.ease.kind).join()
  ok(after === 'bezier,bezier,bezier', `кривые на месте: ${after}`)
  // Обрезка и возврат края
  await ev((id) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    S.getState().updateClip(id, { start: c.start + 1, duration: c.duration - 1, animIn: c.animIn + 30 })
  }, id)
  await page.waitForTimeout(60)
  await ev((id) => {
    const S = window.__editor
    const c = S.getState().clips.find((x) => x.id === id)
    S.getState().updateClip(id, { start: c.start - 1, duration: c.duration + 1, animIn: c.animIn - 30 })
  }, id)
  ok((await sig()) === s0, 'обрезка и возврат края: кадры те же')
  // Копия на другой слой с той же кривой
  await ev(({ pos }) => {
    window.__editor.setState({ keySelection: new Set(pos) })
    window.__keys.copySelectedKeys()
  }, { pos: (await clip(id)).props.position.keys.map((k) => k.id) })
  const other = await makeClip('shape', {}, { name: 'Копия ключей', duration: 4 })
  await ev((other) => {
    window.__editor.getState().select(other)
    window.__playback.seek(1e-4)
    window.__keys.pasteKeys()
  }, other)
  const pasted = (await clip(other)).props.position.keys
  ok(pasted.length === 3 && pasted.every((k) => k.ease.kind === 'bezier'), 'вставка ключей сохраняет кривую')
  await ev(() => window.__keys.clearKeyClipboard())
}

section('Вложенные группы: кривые, монтаж, график')
{
  await reset()
  await ev(() => window.__editor.getState().setProject({ width: 540, height: 960 }))
  const a = await makeClip('shape', { position: [[0, [100, 100, 0]], [50, [400, 300, 0]]] }, { name: 'Внутри 1', duration: 3 })
  const b = await makeClip('shape', { rotation: [[10, [0, 0, 0]], [70, [0, 0, 180]]] }, { name: 'Внутри 2', duration: 3 })
  await ev(({ a, b }) => window.__editor.getState().setSelection([a, b]), { a, b })
  await page.keyboard.press('Meta+KeyG')
  await page.waitForTimeout(80)
  const inner = await ev(() => window.__editor.getState().selection.at(-1))
  const c1 = await makeClip('shape', { opacity: [[0, 1], [80, 0.2]] }, { name: 'Снаружи', duration: 3 })
  await ev(({ inner, c1 }) => window.__editor.getState().setSelection([inner, c1]), { inner, c1 })
  await page.keyboard.press('Meta+KeyG')
  await page.waitForTimeout(80)
  const outer = await ev(() => window.__editor.getState().selection.at(-1))
  await ev(({ outer, inner, a, b, c1 }) => {
    const S = window.__editor
    const k = window.__keys
    window.__playback.seek(1e-4)
    k.toggleAnim(outer, 'rotation')
    k.toggleAnim(inner, 'scale')
    window.__playback.seek(2 + 1e-4)
    k.writeProp(outer, 'rotation', [0, 0, 45])
    k.writeProp(inner, 'scale', [0.6, 0.6, 1])
    const set = (id, path, ease) => {
      const c = S.getState().clips.find((x) => x.id === id)
      S.setState({ keySelection: new Set(c.props[path].keys.map((x) => x.id)) })
      k.applyEaseToKeys(ease)
    }
    set(outer, 'rotation', { kind: 'fn', fn: 'outBack' })
    set(inner, 'scale', { kind: 'bezier', x1: 0.2, y1: 0.9, x2: 0.4, y2: 1.1 })
    set(a, 'position', { kind: 'fn', fn: 'inOutCubic' })
    set(b, 'rotation', { kind: 'bezier', x1: 1 / 3, y1: 0, x2: 2 / 3, y2: 1 })
    set(c1, 'opacity', { kind: 'fn', fn: 'outBounce' })
    S.setState({ keySelection: new Set() })
    S.getState().select(outer)
  }, { outer, inner, a, b, c1 })
  await page.waitForTimeout(150)
  await shot('365-nested-timeline', true)
  await ev(() => window.__keys.toggleGraph())
  await page.waitForTimeout(150)
  const list = await ev(() => window.__graph.graphData(window.__editor.getState()).props.map((p) => p.label))
  ok(list.length === 5, `график внешней группы: всё содержимое: ${list.join(' | ')}`)
  await shot('366-nested-graph')
  await ev(() => window.__keys.toggleGraph())
  const frames = () => ev(async () => {
    const out = []
    for (const n of [0, 9, 21, 37, 52, 66, 80]) {
      const { data } = await window.__frame.framePixels(n)
      let h = 2166136261
      for (let i = 0; i < data.length; i += 5) {
        h ^= data[i]
        h = Math.imul(h, 16777619)
      }
      out.push(h >>> 0)
    }
    return out.join()
  })
  const s0 = await frames()
  await ev((outer) => {
    window.__editor.getState().select(outer)
    window.__playback.seek(1 + 1e-4)
    window.__cuts.splitAtPlayhead()
  }, outer)
  await page.waitForTimeout(80)
  ok((await frames()) === s0, 'разрез вложенной группы посреди кривых: кадры те же')
  await page.keyboard.press('Meta+KeyJ')
  await page.waitForTimeout(80)
  ok((await frames()) === s0, 'склейка: кадры те же')
  const kinds = await ev(() => window.__editor.getState().clips.flatMap((c) => Object.values(c.props).flatMap((p) => p.keys.map((k) => k.ease.kind))).sort().join())
  ok(kinds.includes('bezier') && kinds.includes('fn'), 'кривые в группах на месте')
}

section('Экспорт с кривыми и сверка с превью: 9:16, 16:9, 1:1')
{
  const { video, image } = fixtures()
  for (const [label, W, H] of [
    ['9x16', 1080, 1920],
    ['16x9', 1920, 1080],
    ['1x1', 1080, 1080],
  ]) {
    await reset()
    await ev(({ W, H }) => window.__editor.getState().setProject({ width: W, height: H }), { W, H })
    await importFile(page, video, 1)
    await page.waitForTimeout(500)
    await importFile(page, image, 2)
    const ids = await ev(({ W, H }) => {
      const S = window.__editor
      const s = S.getState()
      const V = s.clips.find((c) => c.kind === 'video').id
      const I = s.clips.find((c) => c.kind === 'image').id
      S.getState().updateClip(I, { duration: 5 })
      S.getState().addText({ text: 'Кривая', duration: 5 })
      const T = S.getState().selection.at(-1)
      S.getState().addClip(window.__project.newShapeClip(S.getState().project, 0))
      const R = S.getState().selection.at(-1)
      S.getState().updateClip(R, { duration: 5 })
      const k = window.__keys
      const at = (t) => window.__playback.seek(t + 1e-4)
      at(0)
      k.toggleAnim(T, 'position')
      k.toggleAnim(I, 'scale')
      k.toggleAnim(R, 'rotation')
      k.toggleAnim(R, 'position')
      k.toggleAnim(V, 'rotation')
      at(3)
      k.writeProp(T, 'position', [W * 0.5, H * 0.2, 0])
      k.writeProp(I, 'scale', [0.4, 0.4, 1])
      k.writeProp(R, 'rotation', [0, 0, 270])
      k.writeProp(R, 'position', [W * 0.8, H * 0.8, 0])
      k.writeProp(V, 'rotation', [0, 0, 25])
      const set = (id, path, ease) => {
        const c = S.getState().clips.find((x) => x.id === id)
        S.setState({ keySelection: new Set(c.props[path].keys.map((x) => x.id)) })
        k.applyEaseToKeys(ease)
      }
      set(T, 'position', { kind: 'fn', fn: 'outBounce' })
      set(I, 'scale', { kind: 'fn', fn: 'inOutBack' })
      set(R, 'rotation', { kind: 'fn', fn: 'outElastic' })
      set(R, 'position', { kind: 'bezier', x1: 0.7, y1: 0.05, x2: 0.2, y2: 1.25 })
      set(V, 'rotation', { kind: 'bezier', x1: 1 / 3, y1: 0, x2: 2 / 3, y2: 1 })
      S.setState({ keySelection: new Set(), selection: [] })
      at(0)
      return { T, I, R, V }
    }, { W, H })
    void ids
    await page.waitForTimeout(600)
    await ev(() => window.__playback.seek(1 + 1e-4))
    await page.waitForTimeout(400)
    await shot(`380-format-${label}`)
    const file = await exportTo(page, `stage3-${label}`)
    const info = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_frames', '-show_entries', 'stream=width,height,nb_read_frames', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim().split(',')
    ok(Number(info[0]) === W && Number(info[1]) === H, `размер файла: ${info[0]}×${info[1]}`)
    let worst = Infinity
    let at = -1
    const shift = []
    for (const n of [0, 8, 17, 30, 44, 60, 75, 89, 95, 120, 149]) {
      const a = path.join(OUT, 'tmp-hook.png')
      const b = path.join(OUT, 'tmp-exp.png')
      await hookPng(page, n, a)
      exportFrame(file, n, b)
      const p = psnrOf(a, b)
      if (p < worst) {
        worst = p
        at = n
      }
      if (n === 17 || n === 44) {
        const c = path.join(OUT, 'tmp-exp2.png')
        exportFrame(file, n + 2, c)
        shift.push([n, p, psnrOf(a, c)])
      }
    }
    ok(worst >= 33, `превью = экспорт: худший кадр ${at}, PSNR ${worst.toFixed(1)} дБ`)
    for (const [n, same, other] of shift) ok(same > other + 1, `кадр ${n} не сдвинут: ${same.toFixed(1)} против ${other.toFixed(1)} дБ у соседнего`)
  }
}

section('Плавное воспроизведение: 60 fps с кривыми, таймлайн и редактор кривых')
{
  const { video, image } = fixtures()
  await reset()
  await ev(() => window.__editor.getState().setProject({ width: 1080, height: 1920 }))
  await importFile(page, video, 1)
  // Первое видео задаёт частоту проекта, поэтому 60 к/с — после импорта
  await ev(() => window.__editor.getState().setProject({ fps: 60 }))
  await page.waitForTimeout(400)
  await importFile(page, image, 2)
  await ev(() => {
    const S = window.__editor
    const k = window.__keys
    const V = S.getState().clips.find((c) => c.kind === 'video').id
    S.getState().updateClip(S.getState().clips.find((c) => c.kind === 'image').id, { duration: 6 })
    const at = (t) => window.__playback.seek(t + 1e-4)
    for (let i = 0; i < 6; i++) {
      S.getState().addText({ text: `Строка ${i + 1}`, duration: 6 }, { fontSize: 110, position: [540, 240 + i * 240, 0] })
      const T = S.getState().selection.at(-1)
      at(0.1)
      for (const p of ['position', 'scale', 'rotation', 'opacity']) k.toggleAnim(T, p)
      at(2.5)
      k.writeProp(T, 'position', [300 + 80 * i, 240 + i * 240, 0])
      k.writeProp(T, 'scale', [1.4, 1.4, 1])
      k.writeProp(T, 'rotation', [0, 0, 30])
      k.writeProp(T, 'opacity', 0.4)
      at(5.5)
      k.writeProp(T, 'position', [800, 300 + i * 200, 0])
      k.writeProp(T, 'scale', [0.8, 0.8, 1])
      k.writeProp(T, 'rotation', [0, 0, -30])
      k.writeProp(T, 'opacity', 1)
      const c = S.getState().clips.find((x) => x.id === T)
      S.setState({ keySelection: new Set(['position', 'scale', 'rotation', 'opacity'].flatMap((p) => c.props[p].keys.map((x) => x.id))) })
      if (i % 2) k.setKeyType('easy')
      else k.applyEaseToKeys({ kind: 'fn', fn: 'inOutElastic' })
    }
    S.setState({ keySelection: new Set() })
    at(0.1)
    k.toggleAnim(V, 'rotation')
    k.toggleAnim(V, 'scale')
    at(5.9)
    k.writeProp(V, 'rotation', [0, 0, 30])
    k.writeProp(V, 'scale', [0.8, 0.8, 1])
    const top = S.getState().clips.at(-1)
    S.getState().select(top.id)
    window.__playback.seek(0)
  })
  await page.waitForTimeout(800)
  const measure = () => ev(async () => {
    const comp = window.__comp
    const pb = window.__playback
    let frames = 0
    const orig = comp.render.bind(comp)
    comp.render = (sc) => {
      frames++
      return orig(sc)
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
    return fps
  })
  const best = async () => {
    const runs = []
    for (let i = 0; i < 3 && !(runs.at(-1) >= 55); i++) runs.push(await measure())
    log(`  попытки: ${runs.map((x) => x.toFixed(1)).join(', ')} к/с`)
    return Math.max(...runs)
  }
  ok((await best()) >= 55, '60 fps на таймлайне: кривые на 6 слоях и видео')
  await ev(() => window.__keys.toggleGraph())
  await page.waitForTimeout(300)
  await shot('390-playback-graph')
  ok((await best()) >= 55, '60 fps и при открытом редакторе кривых')
  await ev(() => window.__keys.toggleGraph())
  await ev(() => window.__editor.getState().setProject({ fps: 30 }))
}

section('Состояния для осмотра')
{
  await reset()
  await ev(() => window.__editor.getState().setProject({ width: 1080, height: 1920, fps: 30 }))
  // Без ключей
  const none = await makeClip('text', {}, { name: 'Без ключей' })
  await ev(() => window.__keys.toggleGraph())
  await page.waitForTimeout(150)
  await shot('395-graph-no-keys')
  ok((await page.locator('[data-graph]').innerText()).includes('нет ключей'), 'у объекта без ключей — подсказка на графике')
  await ev(() => window.__keys.toggleGraph())
  void none
  // Много ключей и много свойств
  await reset()
  const many = await makeClip('text', {}, { name: 'Много ключей', duration: 30 })
  await ev((id) => {
    const k = window.__keys
    const S = window.__editor
    const props = { rotation: (i) => [0, 0, Math.sin(i / 2) * 90], opacity: (i) => 0.5 + Math.sin(i) / 2, position: (i) => [540 + Math.sin(i / 3) * 400, 960 + Math.cos(i / 4) * 700, 0], scale: (i) => [1 + Math.sin(i / 5) / 2, 1 + Math.sin(i / 5) / 2, 1], fontSize: (i) => 200 + Math.sin(i / 2) * 60, letterSpacing: (i) => Math.cos(i / 3) * 40, textColor: (i) => [0.5 + Math.sin(i) / 2, 0.5, 0.5 + Math.cos(i) / 2, 1] }
    for (const path in props) {
      let first = true
      for (let i = 0; i < 120; i++) {
        window.__playback.seek((i * 7) / 30 + 1e-4)
        if (first) k.toggleAnim(id, path)
        k.writeProp(id, path, props[path](i))
        first = false
      }
    }
    const c = S.getState().clips.find((x) => x.id === id)
    S.setState({ keySelection: new Set(c.props.rotation.keys.filter((_, i) => i % 3 === 0).map((x) => x.id)), rowView: { [c.track]: { mode: 'all' } } })
    k.setKeyType('easy')
    S.setState({ keySelection: new Set(c.props.position.keys.filter((_, i) => i % 5 === 0).map((x) => x.id)) })
    k.setKeyType('hold')
    S.setState({ keySelection: new Set() })
    window.__playback.seek(0)
  }, many)
  await page.waitForTimeout(250)
  await shot('396-many-keys-timeline')
  await ev(() => window.__keys.toggleGraph())
  await page.waitForTimeout(250)
  await shot('397-many-keys-graph')
  const speed = await ev(async () => {
    const samples = []
    for (let i = 0; i < 12; i++) {
      const a = performance.now()
      document.querySelector('[data-timeline-scroll]').scrollLeft = i * 4
      await new Promise((r) => requestAnimationFrame(r))
      samples.push(performance.now() - a)
    }
    samples.sort((x, y) => x - y)
    return samples[samples.length >> 1]
  })
  log(`  перерисовка при прокрутке: ${speed.toFixed(1)} мс на кадр`)
  await ev(() => {
    window.__editor.setState({ graphMode: 'speed' })
    window.__view.zoomTo(160)
  })
  await page.waitForTimeout(250)
  await shot('398-many-keys-speed-zoom')
  await ev(() => window.__keys.toggleGraph())
  await ev(() => window.__view.zoomFit())
}

ok(app.errors.length === 0, `нет ошибок в консоли: ${app.errors.length}`)
await app.close()
finish()
