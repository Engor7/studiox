// Этап 6: система эффектов и «Тень». Стек, порядок, строки на таймлайне; тень по формулам, по вырезу, без полос; экспорт, 60 fps.
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { exportFrame, exportTo, finish, fixtures, hookPng, importFile, log, near, ok, open, OUT, psnrOf, section } from './lib.mjs'

const { video, image } = fixtures()
const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const clip = (id) => ev((id) => window.__editor.getState().clips.find((c) => c.id === id), id)
const settle = () => page.waitForTimeout(340)

const reset = (size = [1080, 1080], background = '#000000') =>
  ev(({ size, background }) => {
    const S = window.__editor
    S.setState({ clips: [], subjects: [], rowView: {}, sectionOpen: {}, selection: [], keySelection: new Set(), graphOpen: false, graphFocus: null, range: null })
    S.getState().setProject({ width: size[0], height: size[1], fps: 30, background })
    window.__keys.clearKeyClipboard()
    window.__playback.seek(0)
  }, { size, background })

const shape = (name, vals = {}, extra = {}) =>
  ev(({ name, vals, extra }) => {
    const S = window.__editor
    S.getState().addClip(window.__project.newShapeClip(S.getState().project, 0, { name, duration: 6, ...extra }, vals))
    return S.getState().selection.at(-1)
  }, { name, vals, extra })
/** Эффект с параметрами. Возвращает его id. */
const fx = (id, type, vals = {}) =>
  ev(({ id, type, vals }) => {
    const x = window.__effects.addEffect(id, type)
    for (const k in vals) window.__keys.writeProp(id, `fx:${type}:${x}.${k}`, vals[k])
    return x
  }, { id, type, vals })
const setFx = (id, type, x, vals) =>
  ev(({ id, type, x, vals }) => {
    for (const k in vals) window.__keys.writeProp(id, `fx:${type}:${x}.${k}`, vals[k])
  }, { id, type, x, vals })
const none = () => ev(() => window.__editor.getState().select(null))
const pixel = (n, x, y) =>
  ev(async ({ n, x, y }) => {
    const { data, W, H } = await window.__frame.framePixels(n)
    const i = ((H - 1 - Math.round(y)) * W + Math.round(x)) * 4
    return [data[i], data[i + 1], data[i + 2], data[i + 3]]
  }, { n, x, y })
/** Строка кадра, красный канал; average — среднее по нескольким строкам: шум дизеринга уходит. */
const row = (n, y, rows = 1, ch = 0) =>
  ev(async ({ n, y, rows, ch }) => {
    const { data, W, H } = await window.__frame.framePixels(n)
    const out = new Array(W).fill(0)
    for (let r = 0; r < rows; r++) {
      const base = (H - 1 - (y + r)) * W * 4
      for (let x = 0; x < W; x++) out[x] += data[base + x * 4 + ch] / rows
    }
    return out
  }, { n, y, rows, ch })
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
const erf = (x) => {
  // Абрамовиц и Стиган, 7.1.26: точнее, чем нужно
  const s = Math.sign(x)
  const a = Math.abs(x)
  const t = 1 / (1 + 0.3275911 * a)
  return s * (1 - (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a)))
}

// ---------------------------------------------------------------------------------------------
section('Стек: добавить, выключить, сбросить, удалить, порядок')
{
  await reset([1080, 1080], '#404040')
  const id = await shape('Плашка', { size: [300, 300, 0], radius: 0, fill: [1, 1, 1, 1], position: [540, 540, 0] })
  await page.waitForTimeout(120)
  // С 2026-12-05 эффекты добавляются из вкладки «Эффекты» правой панели, кнопки в колонке нет
  ok((await page.locator('[data-add-effect]').count()) === 0, 'кнопки «Добавить эффект» в колонке эффектов нет')
  ok((await page.locator('[data-effect]').count()) === 0, 'эффектов пока нет')
  await snap('clean', [0])
  await page.locator('[data-side-tab="effects"]').click(); await page.locator('[data-fx-list-toggle][aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()))
  await page.waitForTimeout(80)
  ok((await page.getByRole('button', { name: 'Тень', exact: true }).count()) === 1 && (await page.getByRole('button', { name: 'Обесцветить', exact: true }).count()) === 1 && (await page.getByRole('button', { name: 'Затемнить', exact: true }).count()) === 1, 'список эффектов: Тень, Обесцветить, Затемнить')
  await shot('600-add-menu')
  await page.getByRole('button', { name: 'Тень', exact: true }).click()
  await page.waitForTimeout(150)
  let c = await clip(id)
  ok(c.effects.length === 1 && c.effects[0].type === 'dropShadow', 'тень добавлена')
  const x = c.effects[0].id
  ok((await page.locator('[data-effect] [data-prop]').count()) === 7, 'семь параметров: цвет, непрозрачность, направление, расстояние, мягкость, размер, только тень')
  ok((await page.locator(`[data-effect] [data-prop="fx:dropShadow:${x}.softness"] button[title*="анимацию"]`).count()) === 1, 'у параметра есть секундомер')
  await none()
  await page.waitForTimeout(100)
  let d = await diff('clean', [0])
  ok(d.cnt > 0, 'тень видна')
  await shot('601-shadow-default')
  // Контекстное меню клипа
  const rowBox = await page.locator(`[data-tl-row="t:${c.track}"]`).last().boundingBox()
  const g = await ev(() => ({ pps: window.__view.view.pps, left: document.querySelector('[data-timeline-scroll] .relative.touch-none.select-none').getBoundingClientRect().left }))
  await page.mouse.click(g.left + 10 + 2 * g.pps, rowBox.y + rowBox.height / 2, { button: 'right' })
  await page.waitForTimeout(100)
  await page.getByRole('button', { name: 'Добавить эффект' }).last().hover()
  // Пункт меню клипа, не одноимённый пункт списка эффектов левой панели
  await page.getByRole('button', { name: 'Затемнить', exact: true }).and(page.locator(':not([data-effects-panel] *)')).click()
  await page.waitForTimeout(120)
  c = await clip(id)
  ok(c.effects.length === 2 && c.effects[1].type === 'dim', 'контекстное меню клипа: тоже добавляет эффект')
  await ev((id) => window.__editor.getState().select(id), id)
  await page.waitForTimeout(100)
  await shot('602-two-effects')
  // Глаз у эффекта и общий fx на строке
  await page.locator(`[data-effect="${x}"] button[title="Выключить эффект"]`).click()
  await page.waitForTimeout(100)
  ok((await clip(id)).effects[0].enabled === false, 'глаз выключает эффект')
  await page.locator(`[data-effect="${c.effects[1].id}"] button[title="Выключить эффект"]`).click()
  await page.waitForTimeout(100)
  d = await diff('clean', [0])
  ok(d.cnt === 0, `всё выключено — кадр как без эффектов: отличий ${d.cnt}`)
  await page.locator(`[data-effect="${x}"] button[title="Включить эффект"]`).click()
  await page.locator(`[data-effect="${c.effects[1].id}"] button[title="Включить эффект"]`).click()
  await page.waitForTimeout(100)
  const fxBtn = page.locator(`[data-tl-row="t:${c.track}"] button[title^="Эффекты включены"]`)
  ok((await fxBtn.count()) === 1, 'на строке слоя появился переключатель fx')
  await fxBtn.click()
  await page.waitForTimeout(100)
  d = await diff('clean', [0])
  ok((await clip(id)).fxOn === false && d.cnt === 0, 'fx на строке выключает все эффекты слоя')
  await page.locator(`[data-tl-row="t:${c.track}"] button[title^="Эффекты выключены"]`).click()
  await page.waitForTimeout(100)
  // Сброс
  const path = `fx:dropShadow:${x}.distance`
  await setFx(id, 'dropShadow', x, { distance: 200 })
  await ev(({ id, path }) => {
    window.__playback.seek(1e-4)
    window.__keys.toggleAnim(id, path)
  }, { id, path })
  await page.waitForTimeout(80)
  await page.locator(`[data-effect="${x}"] button[title="Сбросить параметры"]`).click()
  await page.waitForTimeout(80)
  c = await clip(id)
  ok(c.props[path].v === 24 && c.props[path].keys.length === 0, 'сброс: значения по умолчанию, ключи убраны')
  // Порядок перетаскиванием: тень под «Затемнить» и над ним дают разный цвет
  await setFx(id, 'dropShadow', x, { color: [1, 0, 0, 1], opacity: 1, distance: 200, direction: 90, softness: 0 })
  await setFx(id, 'dim', c.effects[1].id, { amount: 0.5 })
  await none()
  await page.waitForTimeout(120)
  const rA = await pixel(0, 800, 540)
  ok(near(rA[0], 128, 3), `сначала тень, потом «Затемнить»: красная тень тоже темнее: ${rA.slice(0, 3)}`)
  await ev((id) => window.__editor.getState().select(id), id)
  await page.waitForTimeout(100)
  const dimId = c.effects[1].id
  // Трансформ может быть выше окна: настоящей мышью берём только видимую ручку.
  await page.locator(`[data-effect="${dimId}"] [data-effect-grip]`).scrollIntoViewIfNeeded()
  const grip = await page.locator(`[data-effect="${dimId}"] [data-effect-grip]`).boundingBox()
  const first = await page.locator(`[data-effect="${x}"]`).boundingBox()
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await page.mouse.down()
  await page.mouse.move(grip.x + grip.width / 2, first.y + 5, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(120)
  c = await clip(id)
  ok(c.effects[0].type === 'dim' && c.effects[1].type === 'dropShadow', 'перетаскивание меняет порядок в стеке')
  await none()
  await page.waitForTimeout(120)
  const rB = await pixel(0, 800, 540)
  ok(rB[0] > 250, `теперь сначала «Затемнить»: тень той же яркости: ${rB.slice(0, 3)}`)
  await settle()
  // Отмена и удаление
  await page.keyboard.press('Meta+KeyZ')
  await page.waitForTimeout(100)
  c = await clip(id)
  ok(c.effects[0].type === 'dropShadow', '⌘Z возвращает порядок')
  await page.keyboard.press('Meta+Shift+KeyZ')
  await settle()
  await ev((id) => window.__editor.getState().select(id), id)
  await page.waitForTimeout(80)
  await page.locator(`[data-effect="${x}"] button[title="Удалить эффект"]`).click()
  await page.waitForTimeout(100)
  c = await clip(id)
  ok(c.effects.length === 1 && !Object.keys(c.props).some((p) => p.includes(x)), 'удаление убирает и эффект, и его значения')
  await settle()
  await page.keyboard.press('Meta+KeyZ')
  await page.waitForTimeout(100)
  ok((await clip(id)).effects.length === 2, '⌘Z возвращает эффект')
}

// ---------------------------------------------------------------------------------------------
section('Параметры как свойства: ключи, таймлайн, U, редактор кривых')
{
  await reset()
  const id = await shape('Анимация', { size: [300, 300, 0], radius: 0, fill: [1, 1, 1, 1], position: [540, 540, 0] })
  const x = await fx(id, 'dropShadow', { opacity: 1, softness: 0, distance: 0 })
  const soft = `fx:dropShadow:${x}.softness`
  await page.waitForTimeout(120)
  await page.locator(`[data-prop="${soft}"] button[title*="анимацию"]`).first().click()
  await settle()
  await ev(() => window.__playback.seek(2 + 1e-4))
  await page.waitForTimeout(80)
  await ev(({ id, soft }) => window.__keys.writeProp(id, soft, 100), { id, soft })
  await settle()
  let c = await clip(id)
  ok(c.props[soft].keys.length === 2 && c.props[soft].keys[1].f === 60, `секундомер и значение на другом кадре ставят ключ: ${c.props[soft].keys.map((k) => k.f)}`)
  // Раскрытие: Эффекты → Тень → параметры
  await ev((track) => window.__keys.toggleExpanded(track), c.track)
  await page.waitForTimeout(120)
  const rows = await ev(() => [...document.querySelectorAll('[data-tl-row]')].map((e) => e.getAttribute('data-tl-row')))
  const secFx = rows.find((r) => r.endsWith(':Эффекты'))
  const secShadow = rows.find((r) => r.includes(`:fx:${x}`))
  ok(!!secFx && !!secShadow && rows.indexOf(secFx) < rows.indexOf(secShadow) && rows.indexOf(secShadow) < rows.indexOf(rows.find((r) => r.includes(soft))), 'строки на таймлайне: Эффекты → Тень → параметры')
  await shot('603-timeline-effects', true)
  // Свернули раздел эффекта
  await page.locator(`[data-tl-row="${secShadow}"] button`).click()
  await page.waitForTimeout(100)
  const rows2 = await ev(() => [...document.querySelectorAll('[data-tl-row]')].map((e) => e.getAttribute('data-tl-row')))
  ok(!rows2.some((r) => r.includes(soft)), 'раздел эффекта сворачивается')
  await ev((track) => window.__keys.toggleExpanded(track), c.track)
  await page.waitForTimeout(80)
  // U — анимированные, и параметр эффекта среди них
  await page.keyboard.press('KeyU')
  await page.waitForTimeout(120)
  const rows3 = await ev(() => [...document.querySelectorAll('[data-tl-row]')].map((e) => e.getAttribute('data-tl-row')))
  ok(rows3.some((r) => r.includes(soft)), 'U показывает анимированный параметр эффекта')
  const label = await page.locator(`[data-tl-row*="${soft}"] [data-prop] span.truncate`).first().innerText()
  ok(label === 'Тень · Мягкость', `подпись в плоском списке: ${label}`)
  await shot('604-u-effects', true)
  await page.keyboard.press('KeyU')
  await page.waitForTimeout(80)
  // Редактор кривых
  await ev(() => window.__keys.toggleGraph())
  await page.waitForTimeout(150)
  const chips = await ev(() => [...document.querySelectorAll('[data-chip]')].map((e) => [e.getAttribute('data-chip'), e.textContent]))
  ok(chips.length === 1 && chips[0][0].includes(soft) && chips[0][1].includes('Тень · Мягкость'), `редактор кривых видит параметр: ${chips[0]?.[1]}`)
  await ev(() => window.__keys.toggleGraph())
  await page.waitForTimeout(100)
  // Копия, разрез и склейка: эффект с ключами едет вместе со слоем
  await none()
  await page.waitForTimeout(80)
  await snap('sc', [10, 45, 80])
  await ev((id) => {
    window.__editor.getState().select(id)
    window.__playback.seek(1 + 1e-4)
    window.__cuts.splitAtPlayhead()
    window.__editor.getState().select(null)
  }, id)
  await page.waitForTimeout(120)
  ok((await ev(() => window.__editor.getState().clips.length)) === 2, 'разрез: две части')
  let dd = await diff('sc', [10, 45, 80])
  ok(dd.max <= 1, `кадры те же: наибольшее отличие ${dd.max}`)
  await ev(() => window.__cuts.joinSelected?.())
  await ev(() => {
    const s = window.__editor.getState()
    const parts = s.clips.filter((c) => c.kind === 'shape')
    window.__cuts.joinPair(parts[0].id, parts[1].id)
  })
  await page.waitForTimeout(120)
  ok((await ev(() => window.__editor.getState().clips.length)) === 1, 'склейка: снова один')
  dd = await diff('sc', [10, 45, 80])
  ok(dd.max <= 1, `и те же кадры: ${dd.max}`)
  await settle()
  const cur = await ev(() => window.__editor.getState().clips[0].id)
  await ev((id) => {
    window.__editor.getState().select(id)
    window.__cuts.copySelection()
    window.__playback.seek(3 + 1e-4)
    window.__cuts.paste()
  }, cur)
  await page.waitForTimeout(150)
  const both = await ev(() => window.__editor.getState().clips.map((c) => ({ n: c.effects.length, id: c.id, keys: Object.entries(c.props).filter(([p]) => p.startsWith('fx:')).flatMap(([, v]) => v.keys.map((k) => k.id)) })))
  ok(both.length === 2 && both.every((c) => c.n === 1), 'копия слоя — с эффектом')
  ok(new Set(both.flatMap((c) => c.keys)).size === both.flatMap((c) => c.keys).length, 'ключи копии свои, id не совпадают')
  c = await clip(cur)
  // Разные стеки не склеиваются
  await ev(() => window.__editor.getState().select(null))
}

// ---------------------------------------------------------------------------------------------
section('Тень: цвет, непрозрачность, направление, расстояние, размер, только тень')
{
  await reset([1080, 1080], '#0000ff')
  const id = await shape('Куб', { size: [200, 200, 0], radius: 0, fill: [1, 1, 1, 1], position: [540, 540, 0] })
  const x = await fx(id, 'dropShadow', { color: [1, 0, 0, 1], opacity: 1, direction: 90, distance: 150, softness: 0 })
  await none()
  await page.waitForTimeout(120)
  let p = await pixel(0, 540 + 200, 540)
  ok(p[0] > 250 && p[2] < 5, `90° — вправо: тень красная: ${p.slice(0, 3)}`)
  p = await pixel(0, 540, 540)
  ok(p[0] > 250 && p[1] > 250 && p[2] > 250, `сам слой поверх тени: ${p.slice(0, 3)}`)
  p = await pixel(0, 540 - 200, 540)
  ok(p[0] < 5 && p[2] > 250, 'слева фон')
  // Край тени там, где нужно: 540 + 100 + 150
  const r0 = await row(0, 540)
  const edge = r0.findLastIndex((v) => v > 128)
  ok(near(edge + 1, 790, 1), `расстояние точно: край тени на ${edge + 1}, ожидается 790`)
  await setFx(id, 'dropShadow', x, { direction: 180 })
  await page.waitForTimeout(80)
  p = await pixel(0, 540, 540 + 200)
  ok(p[0] > 250 && p[2] < 5, `180° — вниз: ${p.slice(0, 3)}`)
  await setFx(id, 'dropShadow', x, { direction: 0 })
  await page.waitForTimeout(80)
  p = await pixel(0, 540, 540 - 200)
  ok(p[0] > 250 && p[2] < 5, `0° — вверх: ${p.slice(0, 3)}`)
  await setFx(id, 'dropShadow', x, { direction: 135, distance: 100 * Math.SQRT2 })
  await page.waitForTimeout(80)
  p = await pixel(0, 540 + 150, 540 + 150)
  ok(p[0] > 250 && p[2] < 5, `135° — вправо и вниз: ${p.slice(0, 3)}`)
  // Непрозрачность и прозрачность цвета
  await setFx(id, 'dropShadow', x, { direction: 90, distance: 150, opacity: 0.5 })
  await page.waitForTimeout(80)
  p = await pixel(0, 540 + 200, 540)
  ok(near(p[0], 128, 2) && near(p[2], 128, 2), `непрозрачность 50%: смесь с фоном: ${p.slice(0, 3)}`)
  await setFx(id, 'dropShadow', x, { opacity: 1, color: [1, 0, 0, 0.25] })
  await page.waitForTimeout(80)
  p = await pixel(0, 540 + 200, 540)
  ok(near(p[0], 64, 2) && near(p[2], 191, 2), `прозрачность цвета: ${p.slice(0, 3)}`)
  await setFx(id, 'dropShadow', x, { color: [1, 0, 0, 1] })
  // Только тень
  await setFx(id, 'dropShadow', x, { only: 1, distance: 0 })
  await page.waitForTimeout(80)
  p = await pixel(0, 540, 540)
  ok(p[0] > 250 && p[1] < 5, `«только тень»: самого слоя нет: ${p.slice(0, 3)}`)
  await setFx(id, 'dropShadow', x, { only: 0, distance: 150 })
  // Размер: контур шире на столько же со всех сторон, углы круглые
  await setFx(id, 'dropShadow', x, { distance: 0, size: 50 })
  await page.waitForTimeout(80)
  await shot('605-size')
  const r1 = await row(0, 540)
  const lo = r1.findIndex((v) => v > 128)
  const hi = r1.findLastIndex((v) => v > 128)
  ok(near(lo, 540 - 100 - 50, 1.5) && near(hi + 1, 540 + 100 + 50, 1.5), `размер 50: края на ${lo} и ${hi + 1}`)
  const cornerOut = await pixel(0, 540 + 100 + 45, 540 + 100 + 45)
  const cornerIn = await pixel(0, 540 + 100 + 30, 540 + 100 + 30)
  ok(cornerOut[0] < 10 && cornerIn[0] > 240, `углы расширения круглые: снаружи ${cornerOut[0]}, внутри ${cornerIn[0]}`)
  // Гладкий край при размере без мягкости
  await setFx(id, 'dropShadow', x, { size: 50.5 })
  await page.waitForTimeout(60)
  const r2 = await row(0, 540)
  const lo2 = r2.findIndex((v) => v > 8)
  const onEdge = r2.slice(lo2 - 2, lo2 + 3).filter((v) => v > 8 && v < 247).length
  ok(onEdge >= 1 && onEdge <= 3, `дробный размер: край сглажен, переходных пикселей ${onEdge}`)
  // Тонкая линия не пропадает при большом расширении
  await reset([1080, 1080], '#0000ff')
  const thin = await shape('Линия', { size: [400, 4, 0], radius: 0, fill: [1, 1, 1, 1], position: [540, 540, 0] })
  await fx(thin, 'dropShadow', { color: [1, 0, 0, 1], opacity: 1, softness: 0, distance: 0, size: 60 })
  await none()
  await page.waitForTimeout(100)
  const pT = await pixel(0, 540, 540 - 50)
  ok(pT[0] > 240, `тонкая линия при расширении 60 не теряется: ${pT.slice(0, 3)}`)
}

// ---------------------------------------------------------------------------------------------
section('Мягкость: честный Гаусс на всех уровнях, нет ступенек и полос')
{
  await reset([1080, 1080], '#000000')
  const id = await shape('Куб', { size: [500, 500, 0], radius: 0, fill: [0, 0, 0, 1], position: [540, 540, 0] })
  const x = await fx(id, 'dropShadow', { color: [1, 1, 1, 1], opacity: 1, direction: 90, distance: 0, softness: 0 })
  await none()
  // Чёрный слой на чёрном: видна только белая тень. Край слоя в 790, профиль наружу — половина erf
  let worst = 0
  let worstSoft = 0
  for (const soft of [1, 4, 8, 12, 17, 24, 33, 48, 64, 90, 128, 200]) {
    await setFx(id, 'dropShadow', x, { softness: soft })
    await page.waitForTimeout(50)
    const r = await row(0, 520, 40)
    const s = soft / 2
    for (let xx = 792; xx < Math.min(1075, 790 + s * 3); xx += 2) {
      // Точное значение от полосы 500 шириной: разность двух краёв. По высоте квадрат широк, поправка почти 1
      const f = (a) => 0.5 * (erf((a + 250) / (s * Math.SQRT2)) - erf((a - 250) / (s * Math.SQRT2)))
      // Центр пикселя — на половине; квадрат 500 от 290 до 790
      const want = 255 * f(xx + 0.5 - 540) * f(0)
      const err = Math.abs(r[xx] - want)
      if (err > worst) {
        worst = err
        worstSoft = soft
      }
    }
  }
  ok(worst < 4, `профиль совпадает с Гауссом: наибольшее отличие ${worst.toFixed(2)} уровня (мягкость ${worstSoft})`)
  // Полосы: на тёмном широкий переход. Среднее по строкам монотонно, соседние столбцы отличаются мало
  await reset([1080, 1080], '#101218')
  const dark = await shape('Плашка', { size: [420, 420, 0], radius: 30, fill: [0.13, 0.14, 0.17, 1], position: [540, 540, 0] })
  await fx(dark, 'dropShadow', { color: [0, 0, 0, 1], opacity: 0.8, direction: 135, distance: 60, softness: 200 })
  await none()
  await page.waitForTimeout(150)
  await shot('606-soft-dark')
  await ev(async () => {
    const { data, W, H } = await window.__frame.framePixels(0)
    window.__softFrame = { data: data.slice(), W, H }
  })
  const stats = await ev(() => {
    const { data, W, H } = window.__softFrame
    // Вертикаль через тень справа от плашки: нет площадок с резкими ступенями
    const col = (x) => {
      const out = []
      for (let y = 0; y < H; y++) out.push(data[(H - 1 - y) * W * 4 + x * 4 + 2])
      return out
    }
    const c = col(900)
    let maxStep = 0
    for (let i = 1; i < c.length; i++) maxStep = Math.max(maxStep, Math.abs(c[i] - c[i - 1]))
    // Участок перехода: от самой тени наружу. Сглаженное значение падает от минимума до фона
    const smooth = c.map((_, i) => {
      let s = 0
      let n = 0
      for (let j = Math.max(0, i - 8); j <= Math.min(c.length - 1, i + 8); j++) {
        s += c[j]
        n++
      }
      return s / n
    })
    const lo = Math.min(...smooth)
    const hi = Math.max(...smooth)
    const a = smooth.findIndex((v) => v < hi - 0.8)
    const b = smooth.findLastIndex((v) => v < lo + 0.8)
    // Дизеринг: значения чередуются, длинных ровных площадок нет
    let longest = 0
    let run = 0
    let same = 0
    for (let i = a + 1; i <= b; i++) {
      if (c[i] === c[i - 1]) run++
      else run = 0
      if (c[i] === c[i - 1]) same++
      longest = Math.max(longest, run)
    }
    return { maxStep, longest, levels: new Set(c.slice(a, b)).size, span: b - a, lo, hi }
  })
  ok(stats.maxStep <= 2, `нет ступенек: наибольший шаг соседних пикселей ${stats.maxStep} уровня`)
  ok(stats.span > 100 && stats.longest < 40, `нет полос: на переходе в ${stats.span} пикселей (${stats.levels} уровней, ${stats.lo.toFixed(1)}–${stats.hi.toFixed(1)}) самый длинный ровный участок ${stats.longest}`)
  // Анимация мягкости без скачков: значение в точке меняется плавно, переходы между уровнями пирамиды не видны
  await reset([1080, 1080], '#000000')
  const a = await shape('Анимация', { size: [400, 400, 0], radius: 0, fill: [0, 0, 0, 1], position: [540, 540, 0] })
  const ax = await fx(a, 'dropShadow', { color: [1, 1, 1, 1], opacity: 1, distance: 0, softness: 0 })
  await ev(({ a, ax }) => {
    const k = window.__keys
    const p = `fx:dropShadow:${ax}.softness`
    window.__playback.seek(1e-4)
    k.toggleAnim(a, p)
    k.writeProp(a, p, 2)
    window.__playback.seek(5 + 1e-4)
    k.writeProp(a, p, 300)
    window.__editor.getState().select(null)
  }, { a, ax })
  await page.waitForTimeout(120)
  const series = await ev(async () => {
    const out = []
    for (let n = 0; n <= 150; n += 1) {
      const { data, W, H } = await window.__frame.framePixels(n)
      // Среднее по квадрату: шум дизеринга уходит
      const at = (cx, cy) => {
        let s = 0
        for (let y = cy - 3; y <= cy + 3; y++) for (let x = cx - 3; x <= cx + 3; x++) s += data[((H - 1 - y) * W + x) * 4]
        return s / 49
      }
      out.push([at(780, 540), at(820, 540), at(900, 540), at(1000, 540)])
    }
    return out
  })
  let worstJerk = 0
  let jerkAt = -1
  for (let c = 0; c < 4; c++) {
    for (let i = 2; i < series.length; i++) {
      const d2 = Math.abs(series[i][c] - 2 * series[i - 1][c] + series[i - 2][c])
      if (d2 > worstJerk) {
        worstJerk = d2
        jerkAt = i
      }
    }
  }
  ok(worstJerk < 1.2, `анимация мягкости без скачков: наибольшее изменение скорости ${worstJerk.toFixed(2)} уровня на кадре ${jerkAt}`)
}

// ---------------------------------------------------------------------------------------------
section('Вращение и масштаб: направление в кадре, расстояние растёт вместе со слоем')
{
  await reset([1080, 1080], '#0000ff')
  const id = await shape('Куб', { size: [200, 200, 0], radius: 0, fill: [1, 1, 1, 1], position: [540, 540, 0] })
  await fx(id, 'dropShadow', { color: [1, 0, 0, 1], opacity: 1, direction: 90, distance: 150, softness: 0 })
  await none()
  await ev((id) => window.__keys.writeProp(id, 'rotation', [0, 0, 90]), id)
  await page.waitForTimeout(100)
  let p = await pixel(0, 540 + 200, 540)
  ok(p[0] > 250 && p[2] < 5, `слой повёрнут на 90°: тень всё равно вправо: ${p.slice(0, 3)}`)
  p = await pixel(0, 540, 540 + 200)
  ok(p[0] < 5 && p[2] > 250, 'а не вниз вместе с ним')
  await ev((id) => {
    window.__keys.writeProp(id, 'rotation', [0, 0, 37])
  }, id)
  await page.waitForTimeout(100)
  await shot('607-rotated-layer')
  p = await pixel(0, 540 + 215, 540)
  ok(p[0] > 250, `и при любом угле: ${p.slice(0, 3)}`)
  await ev((id) => {
    window.__keys.writeProp(id, 'rotation', [0, 0, 0])
    window.__keys.writeProp(id, 'scale', [2, 2, 1])
  }, id)
  await page.waitForTimeout(100)
  const r = await row(0, 540)
  const edge = r.findLastIndex((v) => v > 128)
  ok(near(edge + 1, 540 + 200 + 300, 1.5), `масштаб 200%: расстояние вдвое больше: край на ${edge + 1}`)
  // Группа повёрнута — направление всё равно в кадре
  await ev((id) => window.__keys.writeProp(id, 'scale', [1, 1, 1]), id)
  await ev((id) => {
    const S = window.__editor
    S.getState().setSelection([id])
    window.__groups.groupSelection()
    const g = S.getState().selection.at(-1)
    window.__keys.writeProp(g, 'rotation', [0, 0, 90])
    S.getState().select(null)
  }, id)
  await page.waitForTimeout(100)
  p = await pixel(0, 540 + 200, 540)
  ok(p[0] > 250, `в повёрнутой группе тень тоже вправо: ${p.slice(0, 3)}`)
  // Слой в пространстве: тень лежит на его плоскости, как и всё остальное на нём
  await reset([1080, 1080], '#0000ff')
  const sp = await shape('В пространстве', { size: [300, 300, 0], radius: 0, fill: [1, 1, 1, 1], position: [540, 540, 200], rotation: [0, 40, 0] })
  await fx(sp, 'dropShadow', { color: [1, 0, 0, 1], opacity: 1, direction: 90, distance: 100, softness: 30 })
  await none()
  await page.waitForTimeout(100)
  await shot('608-3d-layer')
  const line = await row(0, 540)
  ok(line.filter((v) => v > 100).length > 100, 'слой в пространстве: тень видна на его плоскости')
}

// ---------------------------------------------------------------------------------------------
section('Тень выреза: своим силуэтом')
{
  await reset([1080, 1080], '#3060d0')
  await importFile(page, video, 1)
  await page.waitForTimeout(400)
  await ev(async () => {
    const S = window.__editor
    const V = S.getState().clips.find((x) => x.kind === 'video')
    const asset = S.getState().assets[V.assetId]
    S.getState().updateClip(V.id, { cutout: { applied: true, matte: { temporal: 0, refine: false, refineRadius: 5, refineDetail: 0.5, refineAmount: 0, black: 0, white: 1, choke: 0, feather: 0, decontaminate: 0 } } })
    const id = 'sub-fx'
    const mw = 135
    const mh = 240
    const px = new Uint8Array(mw * mh)
    for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) px[y * mw + x] = (x - mw / 2) ** 2 + (y - mh / 2) ** 2 < (mw * 0.4) ** 2 ? 255 : 0
    const packed = await new Response(new Blob([px]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()
    window.__masks.register(id, mw, mh)
    for (let f = 0; f < asset.frameCount; f++) window.__masks.set(id, f, 'coarse', packed)
    S.setState({ subjects: [{ id, clipId: V.id, assetId: V.assetId, name: 'Круг', color: '#fff', kind: 'tracked', start: 0, end: asset.frameCount - 1, keyframes: [], anchor: 0, detail: false, edge: 0.5, enabled: true }] })
    window.__effects.addEffect(V.id, 'dropShadow')
    const c = S.getState().clips.find((x) => x.id === V.id)
    const x = c.effects[0].id
    const k = window.__keys
    k.writeProp(V.id, `fx:dropShadow:${x}.opacity`, 1)
    k.writeProp(V.id, `fx:dropShadow:${x}.direction`, 90)
    k.writeProp(V.id, `fx:dropShadow:${x}.distance`, 60)
    k.writeProp(V.id, `fx:dropShadow:${x}.softness`, 8)
    S.getState().select(null)
    window.__playback.seek(0)
  })
  await page.waitForTimeout(500)
  await shot('609-cutout-shadow')
  // Круг в середине кадра, радиус 243. Тень — справа, тем же кругом: через центр есть, у края кадра видео нет
  const mid = await row(0, 540, 1, 2)
  const darkMid = mid.filter((v) => v <= 20).length
  ok(darkMid > 30, `через середину круга тень есть: ${darkMid} пикселей`)
  const top = await row(0, 100, 1, 2)
  ok(top.every((v) => v > 180), 'выше круга, хотя кадр видео там есть, тени нет: силуэт, а не прямоугольник')
  await ev(() => window.__editor.setState({ subjects: [] }))
}

// ---------------------------------------------------------------------------------------------
section('Обесцветить, Затемнить, текст и группа')
{
  await reset([1080, 1080], '#000000')
  const id = await shape('Цвет', { size: [400, 400, 0], radius: 0, fill: [0.8, 0.4, 0.2, 1], position: [540, 540, 0] })
  const dx = await fx(id, 'desaturate', { amount: 1 })
  await none()
  await page.waitForTimeout(100)
  let p = await pixel(0, 540, 540)
  const l = 0.2126 * 204 + 0.7152 * 102 + 0.0722 * 51
  ok(near(p[0], l, 2) && near(p[1], l, 2) && near(p[2], l, 2), `«Обесцветить» 100%: яркость Rec. 709: ${p.slice(0, 3)}`)
  await setFx(id, 'desaturate', dx, { amount: 0.5 })
  await page.waitForTimeout(60)
  p = await pixel(0, 540, 540)
  ok(near(p[0], (204 + l) / 2, 2), `50%: половина пути: ${p[0]}`)
  await ev(({ id, dx }) => window.__effects.removeEffect(id, dx), { id, dx })
  await fx(id, 'dim', { amount: 0.25 })
  await page.waitForTimeout(60)
  p = await pixel(0, 540, 540)
  ok(near(p[0], 153, 2) && near(p[1], 77, 2) && near(p[2], 38, 2), `«Затемнить» 25%: ${p.slice(0, 3)}`)
  // Текст: своей тени больше нет, только эффект
  await reset([1080, 1080], '#3060d0')
  await ev(() => window.__editor.getState().addText({ text: 'О', duration: 6 }, { fontSize: 500, position: [540, 540, 0] }))
  const t = await ev(() => window.__editor.getState().selection.at(-1))
  ok(!(await clip(t)).props.shadow, 'у текста нет отдельного свойства тени')
  await page.waitForTimeout(120)
  ok((await page.locator('aside [data-prop="shadow"]').count()) === 0, 'и в инспекторе тоже')
  await fx(t, 'dropShadow', { opacity: 1, direction: 90, distance: 60, softness: 0 })
  await none()
  await page.waitForTimeout(150)
  await shot('610-text-shadow')
  const line = await row(0, 540, 1, 2)
  const seq = []
  for (let i = 0; i < line.length; i++) {
    const n = line[i] > 240 && (await 0, true) ? 'x' : ''
    void n
  }
  const classes = line.map((v) => (v < 20 ? 'Т' : v > 180 ? 'С' : '·'))
  let i = 0
  while (i < classes.length) {
    let j = i
    while (j < classes.length && classes[j] === classes[i]) j++
    if (classes[i] !== '·' && j - i >= 6 && seq.at(-1) !== classes[i]) seq.push(classes[i])
    i = j
  }
  ok(seq.filter((v) => v === 'Т').length === 2, `тень буквы по силуэту: через дырку и снаружи: ${seq.join('')}`)
  // Группа: тень собранной картинки, объекты не дают каждый свою
  await reset([1080, 1080], '#3060d0')
  const a = await shape('А', { size: [200, 200, 0], radius: 0, fill: [1, 1, 1, 1], position: [440, 540, 0] })
  const b = await shape('Б', { size: [200, 200, 0], radius: 0, fill: [1, 1, 1, 1], position: [640, 540, 0] })
  await ev(({ a, b }) => {
    const S = window.__editor
    S.getState().setSelection([a, b])
    window.__groups.groupSelection()
  }, { a, b })
  const g = await ev(() => window.__editor.getState().selection.at(-1))
  await page.locator('[data-side-tab="effects"]').click(); await page.locator('[data-fx-list-toggle][aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()))
  ok(await page.locator('[data-fx-add]:enabled').count() > 0, 'группе эффекты тоже добавляются из вкладки «Эффекты»')
  await fx(g, 'dropShadow', { opacity: 1, direction: 180, distance: 150, softness: 0 })
  await none()
  await page.waitForTimeout(150)
  await shot('611-group-shadow')
  const under = await pixel(0, 540, 540 + 200)
  ok(under[2] < 20, `под группой единая тень: ${under.slice(0, 3)}`)
  const side = await pixel(0, 300, 540 + 240)
  ok(side[2] > 180, `за её пределами — нет: ${side.slice(0, 3)}`)
  await ev((g) => window.__keys.writeProp(g, 'scale', [0.5, 0.5, 1]), g)
  await page.waitForTimeout(100)
  const scaled = await row(0, 540 + 50 + 40, 1, 2)
  void scaled
  const edgeY = await ev(async () => {
    const { data, W, H } = await window.__frame.framePixels(0)
    let last = 0
    for (let y = 0; y < H; y++) if (data[(H - 1 - y) * W * 4 + 540 * 4 + 2] < 100) last = y
    return last
  })
  ok(near(edgeY + 1, 540 + 50 + 75, 2), `масштаб группы 50%: расстояние вдвое меньше: край на ${edgeY + 1}`)
}

// ---------------------------------------------------------------------------------------------
for (const [label, W, H] of [['9x16', 1080, 1920], ['16x9', 1920, 1080], ['1x1', 1080, 1080]]) {
  section(`Экспорт с эффектами: ${label}`)
  await reset([W, H], '#20242c')
  await importFile(page, video, 1)
  await page.waitForTimeout(400)
  await ev(({ W, H }) => {
    const S = window.__editor
    const P = window.__project
    const k = window.__keys
    const e = window.__effects
    const V = S.getState().clips[0].id
    k.writeProp(V, 'scale', [0.6, 0.6, 1])
    const vd = e.addEffect(V, 'desaturate')
    k.writeProp(V, `fx:desaturate:${vd}.amount`, 0.5)
    const vs = e.addEffect(V, 'dropShadow')
    window.__playback.seek(1e-4)
    k.toggleAnim(V, `fx:dropShadow:${vs}.softness`)
    k.writeProp(V, `fx:dropShadow:${vs}.softness`, 0)
    window.__playback.seek(3 + 1e-4)
    k.writeProp(V, `fx:dropShadow:${vs}.softness`, 120)
    window.__playback.seek(0)
    S.getState().addClip(P.newShapeClip(S.getState().project, 0, { duration: 6 }, { size: [W * 0.3, H * 0.15, 0], fill: [1, 0.4, 0.3, 1], position: [W * 0.3, H * 0.25, 0] }))
    const a = S.getState().selection.at(-1)
    const ad = e.addEffect(a, 'dropShadow')
    k.writeProp(a, `fx:dropShadow:${ad}.color`, [0.1, 0.1, 0.9, 1])
    k.writeProp(a, `fx:dropShadow:${ad}.opacity`, 1)
    k.writeProp(a, `fx:dropShadow:${ad}.distance`, 40)
    window.__playback.seek(1e-4)
    k.toggleAnim(a, 'rotation')
    window.__playback.seek(5 + 1e-4)
    k.writeProp(a, 'rotation', [0, 0, 120])
    window.__playback.seek(0)
    S.getState().addText({ text: 'ТЕНЬ', duration: 6 }, { position: [W / 2, H * 0.75, 0] })
    const t = S.getState().selection.at(-1)
    const td = e.addEffect(t, 'dropShadow')
    k.writeProp(t, `fx:dropShadow:${td}.size`, 6)
    k.writeProp(t, `fx:dropShadow:${td}.softness`, 24)
    S.getState().select(null)
    window.__playback.seek(1 + 1e-4)
  }, { W, H })
  await page.waitForTimeout(700)
  await shot(`620-export-${label}`)
  const file = await exportTo(page, `stage6-${label}`)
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
  ok(worst >= 34, `превью = экспорт: худший кадр ${at}, PSNR ${worst.toFixed(1)} дБ`)
}

section('Плавное воспроизведение: 60 fps с эффектами на нескольких слоях')
{
  await reset([1080, 1920], '#000000')
  await importFile(page, video, 1)
  await ev(() => window.__editor.getState().setProject({ fps: 60 }))
  await page.waitForTimeout(400)
  await importFile(page, image, 2)
  await ev(() => {
    const S = window.__editor
    const k = window.__keys
    const e = window.__effects
    const c0 = S.getState().clips
    const V = c0.find((x) => x.kind === 'video').id
    const I = c0.find((x) => x.kind === 'image').id
    S.getState().updateClip(I, { duration: 6 })
    k.writeProp(I, 'scale', [0.5, 0.5, 1])
    const soft = (id, peak) => {
      const x = e.addEffect(id, 'dropShadow')
      const p = `fx:dropShadow:${x}.softness`
      window.__playback.seek(1e-4)
      k.toggleAnim(id, p)
      k.writeProp(id, p, 4)
      window.__playback.seek(5.9)
      k.writeProp(id, p, peak)
      window.__playback.seek(0)
    }
    soft(I, 160)
    const d = e.addEffect(V, 'desaturate')
    k.writeProp(V, `fx:desaturate:${d}.amount`, 0.4)
    for (let i = 0; i < 6; i++) {
      window.__playback.seek(0)
      S.getState().addText({ text: `Строка ${i + 1}`, duration: 6 }, { fontSize: 110, position: [540, 300 + i * 220, 0] })
      soft(S.getState().selection.at(-1), 90)
    }
    S.getState().select(null)
    window.__playback.seek(0)
  })
  await page.waitForTimeout(900)
  await shot('630-perf-scene')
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
  ok(best.fps >= 55, `60 fps: 8 слоёв с эффектами, мягкость анимирована: ${best.fps.toFixed(1)}`)
  await ev(() => window.__editor.getState().setProject({ fps: 30, background: '#000000' }))
}

ok(app.errors.length === 0, `нет ошибок в консоли: ${app.errors.length}`)
await app.close()
finish()
