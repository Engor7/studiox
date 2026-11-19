/// Текст: понятная панель, настоящая базовая линия шрифта, отступ и движение через интерфейс.
import { smoke, ok, section } from './smoke.mjs'

await smoke(async h => {
  const { page } = h, root = page.locator('[data-text-path]')
  const form = value => page.locator('[data-text-path-kind]').selectOption(value)
  const open = async title => {
    const button = root.locator(`[data-disclosure="${title}"] > button`)
    if (await button.getAttribute('aria-expanded') === 'false') await button.click()
  }
  const number = async (path, value) => {
    const row = page.locator(`aside [data-prop="${path}"]`).first()
    await row.locator('[data-numfield]').first().click()
    await row.locator('input').fill(String(value)); await row.locator('input').press('Enter')
  }
  const seek = async frame => { await h.ev(frame => window.__playback.seek(frame / 30), frame); await h.wait(80) }
  const geometry = id => h.ev(id => {
    const s = window.__editor.getState()
    return window.__textPath.geometry(s.clips.find(c => c.id === id), s.time, s.project.fps)
  }, id)
  const whiteBounds = name => h.ev(name => {
    const { data, W, H } = window.__snaps[name]
    let top = H, bottom = -1, count = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = ((H - 1 - y) * W + x) * 4
      if (data[i] > 100 && data[i + 1] > 100 && data[i + 2] > 100) { top = Math.min(top, y); bottom = Math.max(bottom, y); count++ }
    }
    return { top, bottom, count }
  }, name)

  section('Один выбор формы и только относящиеся к ней поля')
  await h.reset([1000, 700])
  const id = await h.text('ПОНЯТНЫЙ ТЕКСТ', { fontSize: 60 }, { fontWeight: 700 })
  await h.snap('plain', 0)
  ok(await root.locator('select[data-text-path-kind]').count() === 1 && await root.locator('[data-text-path-kind] option').count() === 7, 'все семь форм находятся в одном списке')
  ok(await root.locator('[data-prop]').count() === 0 && await root.locator('[data-disclosure]').count() === 0, 'у прямого текста нет пустых групп и чужих параметров формы')
  ok(await page.locator('[data-motion-line]').count() === 0 && await page.locator('[data-disclosure="Движение всего слоя"] > button').getAttribute('aria-expanded') === 'false', 'движение всего слоя явно отделено и свёрнуто')
  const paint = await page.locator('[data-paints]').boundingBox(), forms = await root.boundingBox()
  ok(paint.y + paint.height <= forms.y, 'заливка и обводка отделены от настроек формы')
  await h.shot('v2-text-path-plain')
  await form('arc'); await number('tpBend', 0); await h.snap('neutral', 0)
  await h.same('plain', 'neutral', 'нулевой изгиб сохраняет обычный текст')
  await form('circle')
  ok(await root.locator('[data-prop="tpRadius"]').count() === 1 && await root.locator('[data-prop="tpBend"], [data-prop="tpHeight"], [data-prop="tpTilt"]').count() === 0, 'у круга показан радиус, параметры других форм скрыты')
  ok(await root.locator('[data-disclosure="Расположение"] > button').getAttribute('aria-expanded') === 'false' && await root.locator('[data-disclosure="Движение"] > button').getAttribute('aria-expanded') === 'false', 'точное расположение и движение по умолчанию свёрнуты')
  await number('tpRadius', 168); await form('wave'); await number('tpHeight', 36); await form('circle')
  ok((await h.clip(id)).props.tpRadius.v === 168, 'возврат к форме сохраняет заданный радиус')
  await h.shot('v2-text-path-circle')

  section('Буквы стоят на реальной линии своим основанием')
  await h.reset([1000, 700])
  const path = { closed: false, points: [{ p: [-360, 0], i: [0, 0], o: [240, 0] }, { p: [360, 0], i: [-240, 0], o: [0, 0] }] }
  const line = await h.add('Line', { path, name: 'Маршрут', enter: null }, { strokeWidth: 2, stroke: [0.1, 0.5, 0.8, 1] })
  const text = await h.text('НННН', { fontSize: 72 }, { fontFamily: 'Arial', fontWeight: 700 })
  await h.snap('font-ready', 0); await form('layer')
  ok((await h.clip(text)).pathLine === line, '«Текст по линии» сразу использует единственную линию')
  await h.snap('baseline', 0)
  const bounds = await whiteBounds('baseline')
  ok(bounds.count > 100 && bounds.bottom >= 348 && bounds.bottom <= 350 && bounds.top < 310, `нижний край Н стоит у линии Y=350: ${bounds.top}…${bounds.bottom} px`)
  await h.shot('v2-text-path-baseline')
  await page.locator('aside textarea[placeholder="Текст"]').fill('руду')
  await page.getByTitle('Заглавные', { exact: true }).click(); await h.snap('descenders', 0)
  const desc = await whiteBounds('descenders')
  const descent = await h.ev(() => { const c = new OffscreenCanvas(1, 1).getContext('2d'); c.font = '700 72px Arial'; c.textBaseline = 'alphabetic'; return c.measureText('руду').actualBoundingBoxDescent })
  ok(Math.abs(desc.bottom + 1 - 350 - descent) <= 1.5, `нижние выносные элементы опускаются под базовую линию по метрике шрифта: ${desc.bottom + 1 - 350} против ${descent.toFixed(3)} px`)
  await page.locator('aside textarea[placeholder="Текст"]').fill('НННН'); await page.getByTitle('Заглавные', { exact: true }).click()
  for (const mode of ['center', 'top', 'bottom']) {
    await page.locator('[data-text-path-anchor]').selectOption(mode); await h.snap(mode, 0)
    const b = await whiteBounds(mode), point = mode === 'center' ? (b.top + b.bottom + 1) / 2 : mode === 'top' ? b.top : b.bottom + 1
    ok(Math.abs(point - 350) <= 1.5, `привязка ${mode}: соответствующий край/центр букв на линии Y=350, получено ${point}`)
  }
  await page.locator('[data-text-path-anchor]').selectOption('baseline')
  await page.locator('[data-text-path-orient]').selectOption('reverse'); await h.snap('reverse', 0)
  const reversed = await whiteBounds('reverse')
  ok(reversed.top >= 349 && reversed.bottom > 390, 'обратная ориентация переворачивает буквы вокруг линии основания')
  await page.locator('[data-text-path-orient]').selectOption('tangent')
  await open('Расположение'); await number('tpOffset', 24); await h.snap('offset', 0)
  const shifted = await whiteBounds('offset')
  ok(Math.abs(shifted.bottom - bounds.bottom + 24) <= 1, 'положительный отступ поднимает буквы на 24 px над линией')
  await h.wait(350); await number('tpOffset', 10); await h.wait(350); await page.keyboard.press('Meta+KeyZ')
  ok((await h.clip(text)).props.tpOffset.v === 24, 'одна отмена возвращает отступ')
  await number('tpOffset', 0)
  await root.locator('[data-prop="tpOffset"] button[title^="Включить анимацию"]').click()
  await seek(20); await number('tpOffset', 30)
  ok((await h.clip(text)).props.tpOffset.keys.length === 2, 'отступ от линии анимируется обычными ключами')
  await h.strip('v2-text-path-offset', [0, 4, 8, 12, 16, 20], { width: 380, cols: 3 })

  section('Своя линия, гибкие параметры и единое движение')
  await h.reset([1000, 700])
  const own = await h.text('СВОЯ ЛИНИЯ', { fontSize: 56 }, { fontWeight: 700 })
  await form('own'); await page.locator('[data-text-path-pen]').click()
  for (const [a, b] of [[[0.18, 0.55], [0.26, 0.42]], [[0.5, 0.3], [0.62, 0.3]], [[0.83, 0.58], [0.86, 0.7]]]) await h.drag(a, b)
  await page.keyboard.press('Enter')
  ok((await h.clip(own)).props.tpPath.v.length === 18 && await page.locator('[data-text-curve-overlay] [data-path-point]').count() === 3, 'своя кривая рисуется тремя точками и остаётся доступной для правки')
  await open('Расположение'); await page.locator('[data-text-path-orient]').selectOption('upright')
  ok((await geometry(own)).points.every(p => p.angle === 0), 'сохранён выбор вертикальных букв')
  await page.locator('[data-text-path-orient]').selectOption('tangent')
  await page.locator('[data-text-path-run]').click()
  ok((await h.clip(own)).props.tpShift.keys.length === 2 && await page.locator('[data-text-path-run]').innerText() === 'Убрать движение', 'одна кнопка создаёт проезд и показывает действие для его снятия')
  await h.snap('stopped60', 60); await h.snap('stopped110', 110)
  await h.same('stopped60', 'stopped110', 'после двух секунд текст остаётся неподвижным до конца слоя')
  const end = await h.ev(id => { const s = window.__editor.getState(), c = s.clips.find(c => c.id === id); return window.__textPath.geometry(c, 110 / 30, 30) }, own)
  ok(end.points.every(p => p.opacity === 1), 'в конце остановившаяся фраза видна целиком')
  await h.strip('v2-text-path-stop', [0, 17, 34, 51, 60, 85, 102, 119], { width: 380, cols: 4 })
  await h.reloadKeeps(90, 'остановка и положение букв сохраняются после перезагрузки')
  await h.select(own); await open('Движение')
  await h.ev(id => {
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), p = c.props.tpShift
    s.updateClip(id, { props: { ...c.props, tpShift: { ...p, keys: p.keys.map((k, i) => i ? k : { ...k, ease: { kind: 'bezier', x1: 0.3, y1: 0, x2: 0.7, y2: 1 } }) } } })
  }, own)
  const easeBefore = (await h.clip(own)).props.tpShift.keys[0].ease
  await page.locator('[data-text-run-end]').selectOption('exit')
  const duration = page.locator('[data-text-run-duration]')
  await duration.locator('[data-numfield]').click(); await duration.locator('input').fill('4'); await duration.locator('input').press('Enter')
  ok((await h.clip(own)).props.tpShift.keys.at(-1).f === 119, 'длительность проезда меняется независимо от длины слоя')
  ok(JSON.stringify((await h.clip(own)).props.tpShift.keys[0].ease) === JSON.stringify(easeBefore), 'смена завершения и длительности сохраняет настроенную плавность')
  await h.shot('v2-text-path-motion')
  await h.strip('v2-text-path-flow', [0, 17, 34, 51, 68, 85, 102, 119], { width: 380, cols: 4 })
  await page.locator('[data-text-path-run]').click()
  ok((await h.clip(own)).props.tpShift.keys.length === 0 && (await geometry(own)).points.some(p => p.opacity > 0), 'снятие движения возвращает читаемый текст на линию')
  await h.shot('v2-text-path-own')
  await form('ring')
  await open('Движение'); await number('tpSpin', 45)
  await open('Глубина и перекрытие'); await page.locator('[data-ring-back]').selectOption('hide')
  ok((await h.clip(own)).props.tpSpin.v === 45 && (await h.clip(own)).ringBack === 'hide', 'скорость 3D-кольца и скрытие задней половины доступны в своих группах')
  await page.locator('[data-text-path-anchor]').selectOption('center')
  await page.locator('[data-text-path-orient]').selectOption('reverse')
  await h.shot('v2-text-path-ring')
  await h.stable(9); await h.reloadKeeps(9)
})
