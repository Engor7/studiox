/// Мелкие правки интерфейса 2026-12-08: уголок у кнопок с окном по зажатию; список эффектов сразу открыт у слоя без
/// эффектов; значок «Поведения» без поведений — только под мышью; линейка подписывает секунды, кадры — при приближении;
/// клип на своей строке упирается в соседа и не заходит на него.
import { ok, section, smoke } from './smoke.mjs'

const rows = (h) => h.ev(() => window.__editor.getState().clips.map((c) => ({ id: c.id, track: c.track, start: c.start, end: c.start + c.duration })))
const overlaps = (list) => list.some((a) => list.some((b) => a.id < b.id && a.track === b.track && a.start < b.end - 1e-4 && b.start < a.end - 1e-4))

await smoke(async (h) => {
  const { page } = h

  section('Уголок у кнопок с окном по зажатию')
  for (const sel of ['[data-shapes-button]', '[data-line-button]', '[data-overlay-button]']) {
    const btn = await page.locator(sel).first().boundingBox()
    const mark = await page.locator(`${sel} [data-hold-corner]`).first().boundingBox()
    ok(mark && mark.width === 4 && mark.height === 4, `${sel}: уголок 4×4`)
    // Внутри кнопки у правого нижнего угла: отступ 3 px от краёв
    ok(Math.abs(btn.x + btn.width - (mark.x + mark.width) - 3) <= 0.5 && Math.abs(btn.y + btn.height - (mark.y + mark.height) - 3) <= 0.5, `${sel}: в правом нижнем углу кнопки`)
  }
  ok((await page.locator('[data-text-tool] [data-hold-corner], [data-folder-tool] [data-hold-corner]').count()) === 0, 'у кнопок без окна уголка нет')
  await page.locator('[data-shapes-button]').click({ button: 'right' })
  ok((await page.locator('[data-shapes-button]').getAttribute('aria-expanded')) === 'true', 'окно фигур по-прежнему открывается')
  await page.keyboard.press('Escape')
  await h.shot('v3-ui-polish-corners')

  section('Список эффектов у слоя без эффектов открыт сразу')
  await h.reset([1080, 1920])
  await h.wait(200)
  const toggle = page.locator('[data-fx-list-toggle]')
  ok((await toggle.getAttribute('aria-expanded')) === 'false' && (await page.locator('[data-fx-add]').count()) === 0, 'без выделения список свёрнут, как запомнила кнопка')
  const a = await h.shape([0.9, 0.3, 0.2, 1], [400, 400])
  await h.select(a)
  ok((await toggle.getAttribute('aria-expanded')) === 'true' && (await page.locator('[data-fx-search]').count()) === 1, 'у слоя без эффектов сразу поиск и список')
  ok(await toggle.isDisabled(), 'свернуть его нельзя: кнопка неактивна, без стрелки')
  ok((await page.locator('[data-fx-add]:enabled').count()) > 30, 'эффекты нажимаются')
  await h.shot('v3-ui-polish-fx-open')
  await page.locator('[data-fx-add]:enabled').first().click()
  await h.wait(200)
  ok((await page.locator('[data-effects-panel] [data-effect]').count()) === 1, 'эффект добавлен мышью')
  ok((await page.locator('[data-fx-add]').count()) === 0 && (await toggle.getAttribute('aria-expanded')) === 'false', 'с эффектом список снова свёрнут, как запомнила кнопка')
  ok(!(await toggle.isDisabled()), 'и кнопка снова сворачивает и раскрывает')
  await h.shot('v3-ui-polish-fx-applied')

  section('Значок «Поведения» только под мышью, пока поведений нет')
  const bh = (p) => page.locator(`[data-inspector-panel] [data-prop="${p}"] [data-behavior-button]`)
  await page.mouse.move(5, 5)
  ok((await bh('opacity').evaluate((el) => getComputedStyle(el).opacity)) === '0', 'без мыши значка не видно')
  await page.locator('[data-inspector-panel] [data-prop="opacity"] [data-prop-label]').hover()
  await h.wait(100)
  ok((await bh('opacity').evaluate((el) => getComputedStyle(el).opacity)) === '1', 'под мышью на строке виден')
  await bh('opacity').click()
  await page.locator('[data-behavior-add]').first().click()
  await page.keyboard.press('Escape')
  await page.mouse.move(5, 5)
  await h.wait(150)
  const on = await bh('opacity').evaluate((el) => ({ o: getComputedStyle(el).opacity, c: getComputedStyle(el).color, accent: getComputedStyle(document.documentElement).getPropertyValue('--color-accent') }))
  ok(on.o === '1', `с поведением значок виден всегда: opacity ${on.o}`)
  await h.shot('v3-ui-polish-behavior')

  section('Линейка: секунды, кадры только при приближении')
  const labels = () => page.locator('[data-ruler-tick="2"] span').allInnerTexts()
  await h.reset([1080, 1920], 30)
  await h.shape()
  await h.ev(() => window.__editor.setState({ zoom: null }))
  await h.wait(200)
  let pps = Number(await page.locator('[data-timeline-ruler]').getAttribute('data-timeline-ruler'))
  let l = await labels()
  ok(pps / 30 < 12 && l.length >= 4 && l.every((t) => /^\d+:\d\d$/.test(t)), `обычный масштаб (${pps.toFixed(0)} px/с): только секунды — ${l.join(' ')}`)
  ok(['0:00', '0:01', '0:02', '0:03'].every((t) => l.includes(t)), 'подписана каждая секунда')
  await h.ev(() => window.__editor.setState({ zoom: 30 * 20 }))
  await h.wait(200)
  l = await labels()
  ok(l.some((t) => /^\d+к$/.test(t)) && l.some((t) => /^\d+:\d\d$/.test(t)), `приближено (20 px на кадр): секунды и кадры — ${l.slice(0, 8).join(' ')}`)
  await h.shot('v3-ui-polish-ruler-frames')
  await h.reset([1080, 1920], 25)
  await h.shape()
  await h.ev(() => window.__editor.setState({ zoom: null }))
  await h.wait(200)
  l = await labels()
  ok(['0:01', '0:02', '0:03'].every((t) => l.includes(t)), `25 к/с: каждая секунда подписана, хоть и не на делении сетки — ${l.join(' ')}`)
  await h.ev(() => window.__editor.setState({ zoom: null }))
  await h.shot('v3-ui-polish-ruler')

  section('Клип на своей строке упирается в соседа')
  await h.reset([1080, 1920], 30)
  const p = await h.shape([0.2, 0.5, 0.9, 1], [300, 300])
  const q = await h.shape([0.9, 0.5, 0.2, 1], [300, 300])
  // Длинный слой 12 с на своей строке: длина ролика не меняется, пока клип тянут, и масштаб «по размеру» стоит на месте
  await h.add('Shape', { duration: 12 })
  await h.ev(({ p, q }) => {
    const S = window.__editor.getState(), P = S.clips.find((c) => c.id === p)
    window.__editor.setState({ clips: S.clips.map((c) => c.id === p ? { ...c, start: 2, duration: 2 } : c.id === q ? { ...c, track: P.track, start: 5, duration: 2 } : c), selection: [] })
  }, { p, q })
  await h.ev(() => window.__editor.setState({ zoom: null }))
  await h.wait(250)
  pps = Number(await page.locator('[data-timeline-ruler]').getAttribute('data-timeline-ruler'))
  const drag = async (dt, shotName) => {
    const b = await page.locator(`[data-clip="${q}"]`).boundingBox()
    const y = b.y + b.height / 2
    await page.mouse.move(b.x + b.width / 2, y)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width / 2 + dt * pps, y, { steps: 14 })
    const mid = await rows(h)
    if (shotName) await h.shot(shotName)
    await page.mouse.up()
    await h.wait(200)
    return { mid, end: await rows(h) }
  }
  const at = (list) => list.find((c) => c.id === q)
  const track0 = at(await rows(h)).track
  // На свободное место без задевания — куда тянули: 5 → 6
  let r = await drag(1)
  ok(Math.abs(at(r.end).start - 6) < 1e-6 && at(r.end).track === track0, `на свободное место — куда тянули: ${at(r.end).start}`)
  // Хотели на 3,5 с — внутрь соседа (2–4): встаёт вплотную к его концу
  r = await drag(-2.5, 'v3-ui-polish-abut')
  ok(!overlaps(r.mid), 'пока тянешь, клипы строки не накладываются')
  ok(Math.abs(at(r.end).start - 4) < 1e-6 && at(r.end).track === track0, `упёрся в соседа: начало ${at(r.end).start}, та же строка`)
  ok(!overlaps(r.end), 'после отпускания наложений нет')
  // Хотели на 1,5 с — за серединой соседа: встаёт перед ним, 0–2
  r = await drag(-2.5)
  ok(Math.abs(at(r.end).start - 0) < 1e-6 && at(r.end).track === track0 && !overlaps(r.end), `протянут за середину соседа — встал перед ним: ${at(r.end).start}`)
  // Перенос вниз, на новую строку, — по-прежнему с наездом по времени: 0 → 2,5, под соседом 2–4
  const b = await page.locator(`[data-clip="${q}"]`).boundingBox()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width / 2 + 2.5 * pps, b.y + b.height / 2 + 150, { steps: 14 })
  await page.mouse.up()
  await h.wait(200)
  const moved = at(await rows(h))
  // Допуск 0,05 с — прилипание к краям соседних клипов на таймлайне в несколько пикселей
  ok(moved.track !== track0 && Math.abs(moved.start - 2.5) < 0.05 && !overlaps(await rows(h)), `вниз — новая строка, время куда тянули: ${moved.start.toFixed(2)}`)
  await h.shot('v3-ui-polish-newrow')
})
