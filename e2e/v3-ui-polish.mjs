/// Мелкие правки интерфейса 2026-12-08: уголок у кнопок с окном по зажатию; список эффектов сразу открыт у слоя без
/// эффектов; значок «Поведения» без поведений — только под мышью; линейка подписывает секунды, кадры — при приближении;
/// клип на своей строке упирается в соседа и не заходит на него; над чужой занятой строкой — тоже, встаёт в свободное место. Окно звуков: списки справа от поиска той же высоты;
/// кривая ключей: у шести кнопок типа одинаковые промежутки по горизонтали и по вертикали. Переключатели — заметная
/// подложка seg; масштаб холста в шапке — таким же переключателем той же высоты, что «Камера / Свободный».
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

  section('Клип над чужой занятой строкой тоже упирается (просьба 2026-12-09)')
  // Раньше над чужой строкой клип ложился поверх её клипа, а после отпускания уезжал на новую строку
  await h.reset([1080, 1920], 30)
  const u = await h.shape([0.2, 0.5, 0.9, 1], [300, 300]), v = await h.shape([0.9, 0.5, 0.2, 1], [300, 300])
  await h.ev(({ u, v }) => {
    const S = window.__editor.getState()
    window.__editor.setState({ clips: S.clips.map((c) => c.id === u ? { ...c, start: 0, duration: 2 } : c.id === v ? { ...c, start: 3, duration: 3 } : c), selection: [] })
  }, { u, v })
  await h.ev(() => window.__editor.setState({ zoom: null }))
  await h.wait(250)
  pps = Number(await page.locator('[data-timeline-ruler]').getAttribute('data-timeline-ruler'))
  const bu = await page.locator(`[data-clip="${u}"]`).boundingBox(), bv = await page.locator(`[data-clip="${v}"]`).boundingBox()
  const vTrack = (await rows(h)).find((c) => c.id === v).track
  await page.mouse.move(bu.x + bu.width / 2, bu.y + bu.height / 2)
  await page.mouse.down()
  // Хотели на 2,5–4,5 с строки соседа (3–6): ближайшее свободное место — вплотную перед ним, 1–3
  await page.mouse.move(bu.x + bu.width / 2 + 2.5 * pps, bv.y + bv.height / 2, { steps: 14 })
  await h.wait(150)
  const midRow = await rows(h)
  ok(!overlaps(midRow.map((c) => (c.id === u ? { ...c, track: vTrack } : c))), 'пока тянешь над чужой строкой, клип не лежит поверх её клипа')
  await h.shot('v3-ui-polish-other-row')
  await page.mouse.up()
  await h.wait(200)
  const landed = (await rows(h)).find((c) => c.id === u)
  ok(landed.track === vTrack && Math.abs(landed.start - 1) < 1e-6 && !overlaps(await rows(h)), `встал на ту строку вплотную перед соседом: ${landed.start}, ${landed.track === vTrack ? 'та строка' : 'другая строка'}`)

  section('Окно звуков: списки той же высоты, что поиск')
  await page.locator('[data-sounds-button]').click()
  await page.locator('[aria-label="Поиск звуков"]').waitFor()
  const hs = await h.ev(() => {
    const search = document.querySelector('[aria-label="Поиск звуков"]').closest('label').getBoundingClientRect()
    return { search: search.height, top: search.top, lists: ['Порядок звуков', 'Длительность звуков'].map((n) => { const r = document.querySelector(`[aria-label="${n}"]`).getBoundingClientRect(); return { h: r.height, top: r.top } }) }
  })
  ok(hs.lists.every((l) => l.h === hs.search && l.top === hs.top), `высота и верх совпадают: поиск ${hs.search}/${hs.top}, списки ${hs.lists.map((l) => `${l.h}/${l.top}`).join(', ')}`)
  await h.shot('v3-ui-polish-sounds')
  await page.locator('[data-sounds-close]').click()

  section('Кривая ключей: промежутки между кнопками типа одинаковые')
  await h.reset([1080, 1920], 30)
  const k = await h.shape()
  await h.keys(k, 'opacity', [[0, 0], [30, 1]])
  await h.select(k)
  await h.ev((k) => { const c = window.__editor.getState().clips.find((c) => c.id === k); window.__editor.setState({ keySelection: new Set(c.props.opacity.keys.map((x) => x.id)) }) }, k)
  const types = page.getByRole('button', { name: /^(Линейная|Плавная|Удержание|Easy Ease|Easy In|Easy Out)$/ })
  await types.first().waitFor()
  const bx = await types.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom } }))
  ok(bx.length === 6, `кнопок типа шесть: ${bx.length}`)
  const gx = [bx[1].x - bx[0].r, bx[2].x - bx[1].r, bx[4].x - bx[3].r, bx[5].x - bx[4].r]
  const gy = [0, 1, 2].map((i) => bx[i + 3].y - bx[i].b)
  // Допуск 0,5 px: дробные ширины колонок округляются до половины пикселя
  ok([...gx, ...gy].every((g) => Math.abs(g - gx[0]) <= 0.5), `по горизонтали ${gx.map((g) => g.toFixed(1))}, по вертикали ${gy.map((g) => g.toFixed(1))}`)
  ok([0, 1, 2].every((i) => Math.abs(bx[i].x - bx[i + 3].x) <= 0.5 && Math.abs(bx[i].r - bx[i + 3].r) <= 0.5), 'кнопки двух рядов одна под другой')
  const panel = await page.locator('[data-inspector-panel]').boundingBox()
  await page.screenshot({ path: 'e2e/out/v3-ui-polish-ease.png', clip: { x: panel.x, y: Math.max(0, bx[0].y - 120), width: panel.width, height: 320 } })

  section('Переключатели: заметная подложка, масштаб той же высоты')
  await h.reset([1080, 1920], 30)
  await h.select(await h.shape())
  await h.wait(200)
  const lum = (rgb) => { const [r, g, b] = rgb.match(/\d+/g).map(Number); return (r + g + b) / 3 }
  for (const theme of ['dark', 'light']) {
    await h.ev((t) => { document.documentElement.dataset.theme = t }, theme)
    await h.wait(150)
    const c = await h.ev(() => {
      const bg = (el) => getComputedStyle(el).backgroundColor
      const groups = ['[data-view-btn="frame"]', '[data-view-btn="zoom-fit"]'].map((q) => document.querySelector(q).parentElement)
      return { groups: groups.map(bg), header: bg(document.querySelector('header')) }
    })
    const want = c.groups[0]
    ok(c.groups.every((g) => g === want), `${theme}: подложка обоих переключателей шапки одна: ${c.groups.join(' / ')}`)
    // Тёмная — #1a1a1f в оттенке основы #111114 (было #212121, серый пользователь отверг 2026-12-14); светлая — не меньше 20 уровней из 255 от шапки, чтобы ряд не сливался
    ok(theme === 'dark' ? want === 'rgb(26, 26, 31)' : Math.abs(lum(want) - lum(c.header)) >= 20, `${theme}: подложка ${want} на шапке ${c.header}`)
    await page.screenshot({ path: `e2e/out/v3-ui-polish-seg-${theme}.png`, clip: { x: 0, y: 0, width: 1512, height: 60 } })
  }
  await h.ev(() => { document.documentElement.dataset.theme = 'dark' })
  const g = await h.ev(() => ['[data-view-btn="frame"]', '[data-view-btn="zoom-fit"]'].map((q) => { const r = document.querySelector(q).parentElement.getBoundingClientRect(); return { top: r.top, h: r.height } }))
  ok(g[0].h === g[1].h && g[0].top === g[1].top, `масштаб той же высоты и на той же линии, что «Камера / Свободный»: ${g.map((x) => `${x.h}/${x.top}`).join(', ')}`)
  const zb = await page.locator('[data-view-btn="zoom-fit"]').boundingBox(), fb = await page.locator('[data-view-btn="frame"]').boundingBox()
  ok(zb.height === fb.height, `кнопки масштаба высотой с кнопки вида: ${zb.height} и ${fb.height}`)
  // Под мышью у невыбранной кнопки меняется только цвет значка, фон остаётся прозрачным (просьба 2026-12-08)
  const free = page.locator('[data-view-btn="free"]')
  const before = await free.evaluate((e) => [getComputedStyle(e).backgroundColor, getComputedStyle(e).color])
  await free.hover(); await h.wait(250)
  const after = await free.evaluate((e) => [getComputedStyle(e).backgroundColor, getComputedStyle(e).color])
  ok(before[0] === 'rgba(0, 0, 0, 0)' && after[0] === before[0] && after[1] !== before[1], `под мышью фон тот же (${after[0]}), значок светлее: ${before[1]} → ${after[1]}`)
  await page.mouse.move(5, 5)
  await page.locator('[data-view-btn="zoom-100"]').click()
  ok((await h.ev(() => window.__editor.getState().stageView.scale)) !== null && (await page.locator('[data-view-btn="zoom-100"]').evaluate((e) => e.className.includes('bg-seg-on'))), '«100%» нажимается и выбирается плашкой выбранного (bg-seg-on)')
  await page.locator('[data-view-btn="zoom-fit"]').click()
  ok((await h.ev(() => window.__editor.getState().stageView.scale)) === null, 'клик по проценту — снова вписать')
  await h.shot('v3-ui-polish-seg')

  section('звуки встык при малом масштабе не рисуются внахлёст (жалоба 2026-12-09)')
  await h.reset([1080, 1920], 30)
  // «Интерфейс 4» из библиотеки, 2,16 с, через 2,2 с: по времени встык с зазором, при 20 px/с короче 64 px
  for (let i = 0; i < 8; i++) await h.ev(async (t) => window.__commands.runCommand('sound_add', { id: '03570f2b895436c86f64', start: t }), i * 2.2)
  const lone = await h.ev(async () => window.__commands.runCommand('sound_add', { id: '03570f2b895436c86f64', start: 30 }))
  const long = await h.shape()
  await h.patch(long, { start: 0, duration: 120 })
  await h.ev(() => window.__editor.setState({ zoom: 20 }))
  await h.select([])
  await h.wait(400)
  const snd = await h.ev(() => {
    const s = window.__editor.getState(), cs = s.clips.filter((c) => c.kind === 'audio').sort((a, b) => a.start - b.start)
    return { pps: window.__view.view.pps, rows: new Set(cs.slice(0, 8).map((c) => c.track)).size, boxes: cs.map((c) => { const r = document.querySelector(`[data-clip="${c.id}"]`).getBoundingClientRect(); return { l: r.left, r: r.right, w: r.width } }) }
  })
  const eight = snd.boxes.slice(0, 8)
  ok(snd.pps === 20 && snd.rows === 1, `восемь звуков на одной строке при 20 px/с: ${snd.pps}, строк ${snd.rows}`)
  const gaps = eight.slice(1).map((b, i) => b.l - eight[i].r)
  ok(gaps.every((g) => g >= -0.5), `ни один не заходит на следующий: зазоры ${gaps.map((g) => g.toFixed(1)).join(', ')} px`)
  // Шаг 2,2 с × 20 px = 44 px: клип занимает весь шаг до соседа (меньше 64 px по необходимости)
  ok(eight.slice(0, 7).every((b) => Math.abs(b.w - 44) <= 1), `ширина ограничена началом соседа (44 px): ${eight.slice(0, 7).map((b) => b.w.toFixed(1)).join(', ')}`)
  ok(snd.boxes[7].w >= 64 && snd.boxes[8].w >= 64, `последний на строке и отдельный звук — не уже 64 px: ${snd.boxes[7].w.toFixed(1)}, ${snd.boxes[8].w.toFixed(1)}`)
  ok(!!lone, 'отдельный звук поставлен')
  await h.shot('v3-ui-polish-sounds')
})
