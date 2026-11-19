/// B2: перо и бегущая строка через интерфейс, шаг букв измеряется независимо по густой ломаной Безье.
import { smoke, ok, section } from './smoke.mjs'

await smoke(async h => {
  const { page } = h
  const openPathGroup = async title => {
    const button = page.locator(`[data-text-path] [data-disclosure="${title}"] > button`)
    if (await button.getAttribute('aria-expanded') === 'false') await button.click()
  }
  const choose = title => page.locator('[data-text-path-kind]').selectOption({ 'Дуга': 'arc', 'Круг': 'circle', 'Волна': 'wave', 'Своя': 'own', 'По слою': 'layer' }[title])
  const number = async (path, value, axis = 0) => {
    if (!await page.locator(`aside [data-prop="${path}"]`).count() && path.startsWith('tp')) await openPathGroup(path === 'tpShift' ? 'Движение' : 'Расположение')
    const row = page.locator(`aside [data-prop="${path}"]`)
    await row.locator('[data-numfield]').nth(axis).click()
    await row.locator('input').fill(String(value)); await row.locator('input').press('Enter')
  }
  const seek = async frame => {
    const input = page.locator('input[title^="Перейти к моменту"]')
    await input.fill(`0:${String(Math.floor(frame / 30)).padStart(2, '0')}:${String(frame % 30).padStart(2, '0')}`)
    await input.press('Enter'); await h.wait(80)
  }
  const options = () => openPathGroup('Расположение')
  const geometry = (id, frame = 0) => h.ev(({ id, frame }) => {
    const s = window.__editor.getState()
    return window.__textPath.geometry(s.clips.find(c => c.id === id), frame / 30, 30)
  }, { id, frame })
  const pointAt = async i => {
    const r = await page.locator(`[data-text-curve-overlay] [data-path-point="${i}"]`).boundingBox()
    const a = await h.at(0, 0), b = await h.at(1, 1)
    return [(r.x + r.width / 2 - a.x) / (b.x - a.x), (r.y + r.height / 2 - a.y) / (b.y - a.y)]
  }

  section('Дуга становится своей без скачка')
  await h.reset([1200, 720])
  let id = await h.text('ПО ДОРОГЕ ДОМОЙ', { fontSize: 62 }, { fontWeight: 700 })
  await h.select(id); await h.snap('font-loaded')
  await choose('Дуга'); await number('tpBend', 165)
  const arc = await geometry(id)
  await choose('Своя')
  const own = await geometry(id)
  const jump = Math.max(...arc.points.map((p, i) => Math.hypot(p.x - own.points[i].x, p.y - own.points[i].y)))
  ok(jump <= 1, `превращение дуги: основания букв сместились на ${jump.toFixed(4)} px ≤1`)
  for (const form of ['Круг', 'Волна', 'Волна прямо']) {
    await choose(form === 'Круг' ? 'Круг' : 'Волна')
    if (form === 'Волна прямо') await page.locator('[data-text-path-orient]').selectOption('upright')
    const original = await geometry(id)
    await choose('Своя'); const converted = await geometry(id)
    const error = Math.max(...original.points.map((p, i) => Math.hypot(p.x - converted.points[i].x, p.y - converted.points[i].y)))
    ok(error <= 1 && original.points.every((p, i) => Math.abs(Math.atan2(Math.sin(p.angle - converted.points[i].angle), Math.cos(p.angle - converted.points[i].angle))) < 0.02), `${form} → Своя: центры ±1 px и прежний наклон, ошибка ${error.toFixed(4)} px`)
  }

  section('Своя S-кривая: четыре точки пером и правка мышью')
  await page.locator('[data-text-path-pen]').click()
  for (const [a, b] of [[[0.12, 0.57], [0.22, 0.57]], [[0.38, 0.34], [0.48, 0.34]], [[0.62, 0.68], [0.72, 0.68]], [[0.88, 0.45], [0.96, 0.45]]]) await h.drag(a, b)
  await page.keyboard.press('Enter'); await h.wait(350)
  ok((await h.clip(id)).props.tpPath.v.length === 24, 'четыре клика с тягой создали четыре точки Безье')
  await h.png('v3-b2-own-before')
  const before = await h.clip(id)
  const from = await pointAt(1)
  const a = await h.at(...from), b = await h.at(from[0] - 0.03, from[1] - 0.09)
  await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 12 })
  await h.snap('while-dragging')
  await page.mouse.up(); await h.wait(350); await h.snap('after-dragging')
  await h.same('while-dragging', 'after-dragging', 'текст обновился до отпускания мыши')
  const after = await h.clip(id)
  ok(after.props.tpPath.v[7] < before.props.tpPath.v[7] - 60, 'точка пути тянется мышью, текст сразу следует новой кривой')
  await h.png('v3-b2-own-after'); await h.shot('v3-b2-own-panel')
  await page.keyboard.press('Meta+KeyZ'); await h.wait(100)
  ok(JSON.stringify((await h.clip(id)).props.tpPath) === JSON.stringify(before.props.tpPath), 'одна отмена возвращает всю правку точки')
  await page.keyboard.press('Meta+Shift+KeyZ'); await h.wait(100)
  ok(JSON.stringify((await h.clip(id)).props.tpPath) === JSON.stringify(after.props.tpPath), 'повтор возвращает новую кривую')

  const accuracy = await h.ev(async id => {
    const { polyline, toFlat } = await import('/src/lib/bezier.ts')
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), g = window.__textPath.geometry(c, 0, 30)
    const pts = polyline(toFlat(g.params.path.curve), false, 2048), lengths = [0]
    for (let i = 1; i < pts.length; i++) lengths.push(lengths[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
    const found = g.points.filter(p => p.opacity > 0).map(p => {
      let best = { d: Infinity, s: 0 }
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy
        const u = Math.max(0, Math.min(1, ((p.x - a[0]) * dx + (p.y - a[1]) * dy) / l2))
        const d = Math.hypot(p.x - a[0] - u * dx, p.y - a[1] - u * dy)
        if (d < best.d) best = { d, s: lengths[i - 1] + u * Math.sqrt(l2) }
      }
      return { ...best, straight: p.s }
    })
    return { count: found.length, center: Math.max(...found.map(p => p.d)), pitch: Math.max(...found.slice(1).map((p, i) => Math.abs(p.s - found[i].s - p.straight + found[i].straight))) }
  }, id)
  ok(accuracy.count >= 10 && accuracy.center <= 0.5 && accuracy.pitch <= 0.5, `крутая S-кривая: ${accuracy.count} букв, ошибка оснований ${accuracy.center.toFixed(4)} px, шага ${accuracy.pitch.toFixed(4)} px ≤0,5`)

  section('Ключи контура и правка числа точек')
  await openPathGroup('Расположение')
  await page.locator('aside [data-prop="tpPath"] button[title^="Включить анимацию"]').click()
  await seek(30)
  const at = await pointAt(2)
  await h.drag(at, [at[0], at[1] - 0.1])
  const animated = await h.clip(id)
  ok(animated.props.tpPath.keys.length === 2 && animated.props.tpPath.keys.every(k => k.v.length === 24), 'контур анимирован двумя ключами с одинаковым числом точек')
  await h.strip('v3-b2-own', [0, 6, 12, 18, 24, 30], { width: 400, cols: 3 })
  const insertedAt = await h.ev(async id => {
    const { cubicAt, segment } = await import('/src/lib/bezier.ts')
    const c = window.__editor.getState().clips.find(c => c.id === id)
    const g = window.__textPath.geometry(c, 1, 30)
    const { toFlat } = await import('/src/lib/bezier.ts')
    const p = cubicAt(segment(toFlat(g.params.path.curve), 0), 0.5)
    return [(c.props.position.v[0] + p[0]) / 1200, (c.props.position.v[1] + p[1]) / 720]
  }, id)
  await h.clickAt(...insertedAt)
  const split = await h.clip(id)
  ok(split.props.tpPath.v.length === 30 && split.props.tpPath.keys.every(k => k.v.length === 30), 'клик по сегменту добавляет точку во все ключи контура')
  await page.keyboard.press('Backspace')
  const removed = await h.clip(id)
  ok(removed.props.tpPath.v.length === 24 && removed.props.tpPath.keys.every(k => k.v.length === 24), 'Delete удаляет точку во всех ключах, сохраняя слой текста')
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape')

  section('Бегущая строка: пипетка линии и один проезд за длину слоя')
  await h.reset([1200, 720])
  const linePath = { points: [
    { p: [-450, 70], i: [0, 0], o: [170, 0] },
    { p: [-160, -120], i: [-120, 0], o: [120, 0] },
    { p: [160, 120], i: [-120, 0], o: [120, 0] },
    { p: [450, -70], i: [-170, 0], o: [0, 0] },
  ], closed: false }
  const line = await h.add('Line', { path: linePath, heads: { start: 'none', end: 'arrow' }, enter: null }, { strokeWidth: 4, stroke: [0.3, 0.38, 0.5, 1] })
  id = await h.text('SALE • SALE • SALE', { fontSize: 54 }, { fontWeight: 700 })
  await h.select(id); await h.snap('line-loaded'); await choose('По слою')
  await page.locator('[data-text-path-pick]').click(); await h.clickAt(0.125, 430 / 720)
  ok((await h.clip(id)).pathLine === line, 'пипетка на холсте привязала текст к слою-линии')
  await options()
  await page.locator('[data-text-path]').getByRole('switch', { name: 'Растянуть по линии', exact: true }).click()
  const fitted = await geometry(id)
  const { length } = await h.ev(async id => {
    const { createTextPath } = await import('/src/lib/textPath.ts')
    const c = window.__editor.getState().clips.find(c => c.id === id), g = window.__textPath.geometry(c, 0, 30)
    return { length: createTextPath(g.params.path, g.width).span }
  }, id)
  ok(fitted.points.slice(1).every((p, i) => Math.abs((p.distance - fitted.points[i].distance) / (p.s - fitted.points[i].s) - length / fitted.width) < 0.001), 'растяжение раскладывает фразу по всей длине, сохраняя пропорции интервалов')
  await page.locator('[data-text-path]').getByRole('switch', { name: 'Растянуть по линии', exact: true }).click()
  await page.locator('aside').getByTitle('Влево', { exact: true }).click(); const left = await geometry(id)
  await page.locator('aside').getByTitle('Вправо', { exact: true }).click(); const right = await geometry(id)
  ok(Math.abs(right.points[0].distance - left.points[0].distance - length + right.width) <= 0.5, 'выравнивание влево и вправо ставит фразу у соответствующего края пути')
  await page.locator('aside').getByTitle('По центру', { exact: true }).click()
  await openPathGroup('Движение')
  await page.locator('[data-text-run-end]').selectOption('exit')
  await page.locator('[data-text-path-run]').click()
  const duration = page.locator('[data-text-run-duration]')
  await duration.locator('[data-numfield]').click(); await duration.locator('input').fill('4'); await duration.locator('input').press('Enter')
  const running = await h.clip(id)
  ok(running.props.tpShift.keys.length === 2 && running.props.tpShift.keys[1].f === 119, '«Бегущая строка» ставит два линейных ключа на весь четырёхсекундный слой')
  const counts = []
  for (const f of [0, 15, 30, 45, 60, 75, 90, 105, 119]) counts.push((await geometry(id, f)).points.filter(p => p.opacity > 0).length)
  ok(counts[0] === 0 && counts.at(-1) === 0 && Math.max(...counts) >= 10 && counts[1] > 0 && counts[7] > 0, `фраза въезжает, целиком проходит путь и уезжает: ${counts}`)
  await h.strip('v3-b2-run', [0, 15, 30, 45, 60, 75, 90, 105, 119], { width: 400, cols: 3 })
  await seek(60); await page.locator('[data-text-path]').scrollIntoViewIfNeeded(); await h.shot('v3-b2-run-panel')

  section('Положение текста игнорируется, линия переносит текст точно на 200 px')
  await h.snap('position-base', 60)
  await number('position', 800)
  await h.snap('position-text', 60)
  await h.same('position-base', 'position-text', 'изменение позиции текста не сдвигает надпись с линии')
  const g0 = await geometry(id, 60)
  await h.select(line); await number('position', 800)
  const g1 = await geometry(id, 60)
  ok(g0.points.every((p, i) => Math.abs(g1.points[i].x - p.x - 200) <= 1 && Math.abs(g1.points[i].y - p.y) <= 1), 'линия +200 по X переносит основания всех букв на 200 ±1 px')

  section('Движение, поворот и морфинг линии через панель')
  await seek(0)
  await page.locator('aside [data-prop="position"] button[title^="Включить анимацию"]').click()
  await page.locator('aside [data-prop="rotation"] button[title^="Включить анимацию"]').click()
  await seek(119); await number('position', 550); await number('rotation', 25, 2)
  await page.locator('aside [data-disclosure="Контур"] > button').click()
  await seek(0)
  await page.locator('aside [data-prop="linePath"] button[title^="Включить анимацию"]').click()
  await page.locator('[data-line-edit]').click(); await seek(119)
  const r = await page.locator('[data-line-overlay="edit"] [data-path-point="1"]').boundingBox()
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2); await page.mouse.down(); await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2 + 45, { steps: 12 }); await page.mouse.up()
  ok((await h.clip(line)).props.linePath.keys.length === 2, 'точки слоя-линии тоже анимируются ключами')
  await h.strip('v3-b2-follow', [15, 30, 45, 60, 75, 90], { width: 400, cols: 3 })
  const follow = await h.ev(async ({ id, line }) => {
    const { polyline, toFlat } = await import('/src/lib/bezier.ts')
    const { linePathAt } = await import('/src/lib/contour.ts')
    const { worldMat4, applyMat4 } = await import('/src/lib/transform.ts')
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), l = s.clips.find(c => c.id === line)
    let max = 0
    for (const f of [15, 30, 45, 60, 75, 90]) {
      const t = f / 30, g = window.__textPath.geometry(c, t, 30), tm = worldMat4(s.clips, c, t, 30, s.project), lm = worldMat4(s.clips, l, t, 30, s.project)
      const pts = polyline(toFlat(linePathAt(l, t, 30)), false, 2048).map(p => applyMat4(lm, ...p, 0))
      for (const q of g.points.filter(p => p.opacity > 0)) {
        const p = applyMat4(tm, q.x, q.y, 0)
        let min = Infinity
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dy = b[1] - a[1]
          const u = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)))
          min = Math.min(min, Math.hypot(p[0] - a[0] - dx * u, p[1] - a[1] - dy * u))
        }
        max = Math.max(max, min)
      }
    }
    return max
  }, { id, line })
  ok(follow <= 0.5, `при ключах позиции, поворота и формы буквы остаются на линии: ${follow.toFixed(4)} px ≤0,5`)
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
  await h.select(line); await page.keyboard.press('Backspace'); await h.wait(350)
  ok(!(await h.clip(line)) && (await h.clip(id)).textPath === 'none', 'удаление линии возвращает текст в «Прямо»')
  await page.keyboard.press('Meta+KeyZ'); await h.wait(100)
  ok(!!(await h.clip(line)) && (await h.clip(id)).pathLine === line && (await h.clip(id)).textPath === 'layer', 'одна отмена возвращает линию и привязанный текст')
  await h.stable(12); await h.reloadKeeps(12)

  section('Растворение у концов: настоящие пиксели глифа, без обрезанных половинок')
  await h.reset([900, 500])
  const flat = [-300, 0, 0, 0, 0, 0, 300, 0, 0, 0, 0, 0]
  id = await h.text('О', { fontSize: 64, tpPath: flat }, { textPath: 'own', pathEnds: 'hide', fontFamily: 'Arial', fontWeight: 700 })
  await h.select(id); await options()
  const alphas = [], outside = []
  for (const d of [0, 12, 24, 36, 48, 60, 72, 84, 96, 504, 516, 528, 540, 552, 564, 576, 588, 600]) {
    await number('tpShift', d - 300)
    const pixels = await h.ev(async id => {
      const { rasterAnimatedText } = await import('/src/render/textAnimation.ts')
      const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), g = window.__textPath.geometry(c, 0, 30)
      const r = rasterAnimatedText(c, g.params, 1, null, 900, 500), cv = r.canvas
      const data = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data
      let max = 0, outside = 0
      for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) {
        const alpha = data[(y * cv.width + x) * 4 + 3]
        max = Math.max(max, alpha)
        if (alpha && (x - r.halfW < -300 || x - r.halfW >= 300)) outside++
      }
      return { max, outside }
    }, id)
    alphas.push(pixels.max); outside.push(pixels.outside)
  }
  ok(outside.every(n => n === 0), 'ни одного непустого пикселя текста за концами открытого пути')
  const entrance = alphas.slice(0, 9), exit = alphas.slice(9)
  ok(entrance[0] === 0 && exit.at(-1) === 0 && entrance.at(-1) === 255 && entrance.some(a => a > 0 && a < 255) && entrance.slice(1).every((a, i) => a >= entrance[i] && a - entrance[i] <= 100) && exit.slice(1).every((a, i) => a <= exit[i] && exit[i] - a <= 100), `прозрачность растёт и убывает плавно на длине буквы: ${alphas}`)
  await page.locator('[data-text-path-ends]').selectOption('extend'); await number('tpShift', -400)
  ok((await geometry(id)).points[0].opacity === 1 && (await geometry(id)).points[0].x < -300, '«Продолжать прямо» сохраняет букву за концом по касательной')
})
