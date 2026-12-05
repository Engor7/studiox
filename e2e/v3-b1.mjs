/// B1: бейдж, подпись над человеком и бегущая волна — через панель и ручки, затем точность букв и растра.
import path from 'node:path'
import { smoke, ok, section, FIX } from './smoke.mjs'

await smoke(async h => {
  const { page } = h
  const openPathGroup = async title => {
    const button = page.locator(`[data-text-path] [data-disclosure="${title}"] > button`)
    if (await button.getAttribute('aria-expanded') === 'false') await button.click()
  }
  const choose = name => page.locator('[data-text-path-kind]').selectOption({ 'Прямо': 'none', 'Дуга': 'arc', 'Круг': 'circle', 'Волна': 'wave' }[name])
  const number = async (path, value, root = page.locator('aside')) => {
    if (!await root.locator(`[data-prop="${path}"]`).count() && path.startsWith('tp')) await openPathGroup(['tpShift', 'tpSpeed', 'tpSpin'].includes(path) ? 'Движение' : 'Расположение')
    const row = root.locator(`[data-prop="${path}"]`)
    await row.locator('[data-numfield]').first().click()
    await row.locator('input').fill(String(value))
    await row.locator('input').press('Enter')
  }
  const seek = async frame => {
    const input = page.locator('input[title^="Перейти к моменту"]')
    await input.fill(`0:${String(Math.floor(frame / 30)).padStart(2, '0')}:${String(frame % 30).padStart(2, '0')}`)
    await input.press('Enter')
    await h.wait(80)
  }
  const handleAt = async name => {
    await h.wait(120)
    const r = await page.locator(`[data-text-path-handle="${name}"]`).boundingBox()
    const a = await h.at(0, 0), b = await h.at(1, 1)
    return [(r.x + r.width / 2 - a.x) / (b.x - a.x), (r.y + r.height / 2 - a.y) / (b.y - a.y)]
  }
  const geometry = (id, frame = 0) => h.ev(({ id, frame }) => {
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id)
    return window.__textPath.geometry(c, frame / s.project.fps, s.project.fps)
  }, { id, frame })
  const checkBounds = async (id, label, frame = 0) => {
    const margins = await h.ev(async ({ id, frame }) => {
      const { rasterAnimatedText } = await import('/src/render/textAnimation.ts')
      const s = window.__editor.getState(), c = s.clips.find(c => c.id === id)
      const g = window.__textPath.geometry(c, frame / 30, 30)
      const r = rasterAnimatedText(c, g.params, 1, null, s.project.width, s.project.height)
      const cv = r.canvas, d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data
      let x0 = cv.width, y0 = cv.height, x1 = 0, y1 = 0
      for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) if (d[(y * cv.width + x) * 4 + 3]) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1) }
      return [x0 - r.halfW - r.box.x0, y0 - r.halfH - r.box.y0, r.halfW + r.box.x1 - x1, r.halfH + r.box.y1 - y1]
    }, { id, frame })
    ok(margins.every(v => v >= 0 && v <= 4), `${label}: запас рамки ≤4 px по всей краске: ${margins.map(v => v.toFixed(2))}`)
  }

  section('Бейдж: круг, радиус, начало и вращение')
  await h.reset([960, 960])
  let id = await h.text('• ПОДПИШИСЬ • ПОДПИШИСЬ ', { position: [480, 480, 0], fontSize: 52 }, { fontWeight: 700 })
  await h.select(id); await h.snap('loaded')
  await choose('Круг')
  let at = await handleAt('radius'), before = (await h.clip(id)).props.tpRadius.v
  await h.drag(at, [at[0] + 0.04, at[1]])
  ok(Math.abs((await h.clip(id)).props.tpRadius.v - before - 38.4) < 1, 'окружность тянется на 0,04 кадра: радиус +38,4 единицы')
  at = await handleAt('start')
  const radius = (await h.clip(id)).props.tpRadius.v
  await h.drag(at, [0.5 + radius / 960, 0.5], { steps: 24 })
  ok(Math.abs((await h.clip(id)).props.tpStart.v - 90) < 0.5, 'ручка начала поворачивает фразу ровно на 90°')
  await page.locator('aside [data-behavior-button="rotation"]').click()
  await page.locator('[data-behavior-add="Вращение"]').click()
  await page.getByRole('button', { name: 'Закрыть поведения', exact: true }).click()
  await page.mouse.move(600, 150)
  await h.strip('v3-b1-badge', [0, 8, 16, 24, 32, 40, 48, 56, 60], { width: 300, cols: 3 })
  await page.locator('[data-text-path]').scrollIntoViewIfNeeded()
  await h.shot('v3-b1-panel')
  await h.png('v3-b1-badge-detail', 0)
  await checkBounds(id, 'Бейдж')

  section('Основания и шаг букв по окружности и дуге')
  await h.reset([960, 720])
  id = await h.text('ОООООООООООО', { position: [480, 360, 0], fontSize: 48 }, { fontFamily: 'Arial', fontWeight: 700 })
  await h.select(id); await choose('Круг')
  let g = await geometry(id)
  const errors = g.points.map(p => Math.abs(Math.hypot(p.x, p.y) - g.params.path.radius))
  const angles = g.points.map(p => Math.atan2(p.y, p.x))
  const steps = angles.map((a, i) => ((angles[(i + 1) % angles.length] - a) + 2 * Math.PI) % (2 * Math.PI))
  ok(Math.max(...errors) <= 0.5 && Math.abs(steps.at(-1) / (2 * Math.PI / angles.length) - 1) <= 0.02, `основания на круге ±0,5 px, шаг стыка ±2%: ${Math.max(...errors).toFixed(4)} px; ${(steps.at(-1) / (2 * Math.PI / angles.length)).toFixed(4)}`)
  await openPathGroup('Расположение')
  await page.locator('[data-text-path]').getByRole('switch', { name: 'По всему кругу', exact: true }).click()
  g = await geometry(id)
  const circlePitch = g.points.slice(1).map((p, i) => Math.abs((p.angle - g.points[i].angle) * g.params.path.radius - (p.s - g.points[i].s)))
  ok(Math.max(...circlePitch) <= 0.5, 'круг без растяжения сохраняет расстояния прямой строки ±0,5 px')
  await choose('Дуга'); await number('tpBend', 180)
  g = await geometry(id)
  const R = g.width / Math.PI
  const arcErrors = g.points.map(p => Math.abs(Math.hypot(p.x, p.y - (g.params.path.origin ?? 0) - R * Math.cos(Math.PI / 2)) - R))
  const arcPitch = g.points.slice(1).map((p, i) => Math.abs((p.angle - g.points[i].angle) * R - (p.s - g.points[i].s)))
  ok(Math.max(...arcErrors, ...arcPitch) <= 0.5, 'полукруг: основания и расстояния вдоль дуги совпадают с раскладкой ±0,5 px')
  before = (await h.clip(id)).props.tpBend.v
  at = await handleAt('bend'); await h.drag(at, [at[0], at[1] - 0.05])
  ok((await h.clip(id)).props.tpBend.v > before, 'тяга середины на 0,05 кадра вверх увеличивает изгиб')
  await page.keyboard.press('Meta+KeyZ')
  ok((await h.clip(id)).props.tpBend.v === before, 'одна отмена возвращает весь жест ручки')

  await choose('Прямо'); await h.snap('straight')
  await choose('Дуга'); await number('tpBend', 0); await h.snap('zero')
  await h.same('straight', 'zero', 'нулевой изгиб равен прямому тексту')
  await number('tpBend', 0.5); await h.snap('small')
  const diff = await h.ev(() => {
    const a = window.__snaps.straight.data, b = window.__snaps.small.data
    let changed = 0
    for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) changed++
    return changed / (a.length / 4)
  })
  ok(diff < 0.01, `изгиб 0,5° меняет меньше 1% пикселей кадра: ${(100 * diff).toFixed(3)}%`)

  section('Сдвиг без дрожания: линейные ключи, 20 кадров')
  await choose('Круг')
  await openPathGroup('Движение')
  await seek(0); await number('tpShift', 0)
  await page.locator('aside [data-prop="tpShift"] button[title^="Включить анимацию"]').click()
  await seek(20); await number('tpShift', 60)
  const motion = []
  for (let f = 0; f <= 20; f++) motion.push((await geometry(id, f)).points)
  const distances = motion.slice(1).flatMap((row, f) => row.map((p, i) => Math.hypot(p.x - motion[f][i].x, p.y - motion[f][i].y)))
  const mean = distances.reduce((a, b) => a + b) / distances.length
  ok(distances.every(d => Math.abs(d / mean - 1) <= 0.05) && mean > 2.5, `каждая буква движется ровно ±5%: ${Math.min(...distances).toFixed(5)}…${Math.max(...distances).toFixed(5)} px/кадр`)

  section('Дуга над головой: фото, ручка, ключи 0 → 140 за полсекунды')
  await h.reset([960, 960]); await h.photo(path.join(FIX, 'm2-portrait.jpg'))
  id = await h.text('ЛУЧШИЙ ДЕНЬ', { position: [480, 220, 0], fontSize: 76 }, { fontWeight: 700 })
  await h.select(id); await choose('Дуга')
  at = await handleAt('bend'); await h.drag(at, [at[0], at[1] - 0.035])
  await seek(0); await number('tpBend', 0)
  await page.locator('aside [data-prop="tpBend"] button[title^="Включить анимацию"]').click()
  await seek(15); await number('tpBend', 140)
  await page.keyboard.press('KeyU')
  await page.locator('[data-timeline-scroll] [data-prop="tpBend"] [data-prop-label]').click()
  await page.keyboard.press('F9')
  const arc = await h.clip(id)
  ok(arc.props.tpBend.keys.length === 2 && arc.props.tpBend.keys[1].f === 15 && arc.props.tpBend.keys[0].ease.kind !== 'linear', 'изгиб анимирован за 0,5 с с Easy Ease через интерфейс')
  await page.mouse.move(600, 150)
  await h.strip('v3-b1-arc', [0, 2, 4, 6, 8, 10, 12, 15], { width: 300 })
  await checkBounds(id, 'Подпись над человеком', 15)

  section('Бегущая волна, ручка высоты и длины, вертикальные буквы')
  await h.reset([1080, 620])
  id = await h.text('ЛЕТО В ДВИЖЕНИИ', { position: [540, 310, 0], fontSize: 64 }, { fontWeight: 700 })
  await h.select(id); await choose('Волна')
  at = await handleAt('wave'); const oldWave = await h.clip(id)
  await h.drag(at, [at[0] + 0.025, at[1] - 0.025])
  const newWave = await h.clip(id)
  ok(newWave.props.tpHeight.v > oldWave.props.tpHeight.v && newWave.props.tpWavelength.v > oldWave.props.tpWavelength.v, 'тяга гребня меняет высоту и длину одним жестом')
  await number('tpSpeed', 1)
  await h.strip('v3-b1-wave', [0, 4, 8, 12, 16, 20, 24, 28], { width: 360 })
  await checkBounds(id, 'Волна')
  const slope = await geometry(id, 4)
  ok(slope.points.some(p => Math.abs(p.angle) > 0.1), 'буквы наклоняются по склону волны')
  await page.locator('[data-text-path-orient]').selectOption('upright')
  ok((await geometry(id, 4)).points.every(p => p.angle === 0), '«Буквы прямо» оставляет каждую букву вертикальной')
  const upright0 = await geometry(id, 0), upright15 = await geometry(id, 15)
  ok(upright0.points.every((p, i) => p.x === upright15.points[i].x), 'вертикальные буквы только поднимаются и опускаются, горизонтальный интервал постоянен')
  await h.strip('v3-b1-wave-upright', [0, 4, 8, 12, 16, 20, 24, 28], { width: 360 })

  section('Рамка по краске и появление на своих местах дуги')
  await h.reset([960, 720])
  id = await h.text('НННННН', { position: [480, 400, 0], fontSize: 80 }, { fontFamily: 'Arial', fontWeight: 700 })
  await h.select(id); await choose('Дуга')
  await h.snap('full', 31)
  const bounds = await h.ev(({ id }) => {
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id)
    const g = window.__textPath.geometry(c, 31 / 30, 30), { data, W, H } = window.__snaps.full
    let x0 = W, y0 = H, x1 = 0, y1 = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (data[((H - 1 - y) * W + x) * 4] > 0) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1) }
    const b = g.box
    return [x0 - (480 + b.x0), y0 - (400 + b.y0), 480 + b.x1 - x1, 400 + b.y1 - y1]
  }, { id })
  ok(bounds.every(v => v >= 0 && v <= 4), `рамка охватывает всю краску с запасом ≤4 px: ${bounds.map(v => v.toFixed(2))}`)
  await page.locator('[data-side-tab="anim"]').click()
  await page.locator('[data-animation="enter"] [data-anim-preset="text-type"]').click()
  const dur = page.locator('[data-animation="enter"] [data-anim-duration]')
  await dur.locator('[data-numfield]').click(); await dur.locator('input').fill('1'); await dur.locator('input').press('Enter')
  await page.mouse.move(600, 150)
  await h.snap('half', 15)
  const reveal = await h.ev(id => {
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), g = window.__textPath.geometry(c, 0.5, 30)
    const a = window.__snaps.half, b = window.__snaps.full
    let wrong = 0
    for (let i = 0; i < a.data.length; i += 4) if (a.data[i] && a.data[i] !== b.data[i]) wrong++
    const ink = g.points.map(p => {
      let n = 0
      for (let y = Math.round(p.y + 400) - 12; y < Math.round(p.y + 400) + 12; y++) for (let x = Math.round(p.x + 480) - 12; x < Math.round(p.x + 480) + 12; x++) n += a.data[((a.H - 1 - y) * a.W + x) * 4] > 100
      return n
    })
    return { wrong, ink }
  }, id)
  ok(reveal.wrong === 0 && reveal.ink.slice(0, 3).every(v => v > 0) && reveal.ink.slice(3).every(v => v === 0), `в середине набора три буквы на окончательных местах дуги, без другой краски: ${JSON.stringify(reveal)}`)
  await h.strip('v3-b1-reveal', [0, 5, 10, 15, 20, 25, 30, 35], { width: 300 })

  section('Параллельные строки, растяжение, градиент, обводка и 3D')
  await h.reset([960, 720])
  id = await h.text('ЛИНИИ ТЕКСТА\nВ ДВИЖЕНИИ', { position: [480, 410, 0], fontSize: 66, lineHeight: 1.35, strokeWidth: 2, rotation: [12, -18, 0] }, { fontWeight: 700 })
  await h.select(id); await h.snap('loaded'); await choose('Дуга')
  g = await geometry(id)
  const rowPitch = g.points.slice(1).filter((p, i) => p.lineIndex === g.points[i].lineIndex).map(p => {
    const i = g.points.indexOf(p), prev = g.points[i - 1], rowR = g.width / (g.params.path.bend * Math.PI / 180) - p.n
    return Math.abs((p.angle - prev.angle) * rowR - (p.s - prev.s))
  })
  ok(Math.max(...rowPitch) <= 0.5, 'на внутренних и внешних строках дуги сохраняются собственные интервалы ±0,5 px')
  await openPathGroup('Расположение')
  await page.locator('[data-text-path]').getByRole('switch', { name: 'Задать длину дуги', exact: true }).click()
  const width = (await h.clip(id)).props.tpLength.v
  await number('tpLength', width * 1.15)
  await page.locator('[data-paint-expand="fill"]').click(); await page.locator('[data-paint-mode="fill"]').selectOption('linear')
  await h.png('v3-b1-compat'); await h.shot('v3-b1-compat-panel')
  ok((await h.clip(id)).fillPaint.mode === 'linear' && Math.abs((await h.clip(id)).props.tpLength.v - width * 1.15) < 0.01, 'растяжение дуги и градиент назначены через интерфейс')
  await choose('Круг'); await openPathGroup('Расположение'); await page.locator('[data-text-path-side]').selectOption('inside')
  await h.png('v3-b1-inside')
  g = await geometry(id)
  ok((await h.clip(id)).pathInside && Math.min(...g.points.map(p => Math.hypot(p.x, p.y))) >= width / (Math.PI * 2) - 0.5, 'внутреннее чтение: радиуса хватает и ближайшей к центру строке')
  await h.stable(10); await h.reloadKeeps(10)
})
