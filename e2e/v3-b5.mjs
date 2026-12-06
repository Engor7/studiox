/// B5: сценарии мышью, независимая длина кубик и касательные, общие трансформы и смаз.
import { smoke, ok, section } from './smoke.mjs'

const node = (x, y, i = [0, 0], o = [0, 0]) => ({ p: [x, y], i, o })
const route = { closed: false, points: [node(-420, 130, [0, 0], [280, -440]), node(420, -130, [-280, 440])] }
const loop = { closed: true, points: [node(300, 0, [0, -110], [0, 110]), node(0, 200, [165, 0], [-165, 0]), node(-300, 0, [0, 110], [0, -110]), node(0, -200, [-165, 0], [165, 0])] }

await smoke(async h => {
  const { page } = h
  /** «Движение по пути» под трансформом свёрнуто, пока слой не движется по линии: раскрыть, как пользователь */
  const openPath = async () => {
    const b = page.locator(':is([data-disclosure="Движение по пути"], [data-disclosure="Движение всего слоя"]) > button').first()
    if (await b.count() && await b.getAttribute('aria-expanded') !== 'true') { await b.click(); await h.wait(80) }
  }
  const number = async (path, value, axis = 0) => {
    const row = page.locator(`aside [data-prop="${path}"]`).first()
    await row.locator('[data-numfield]').nth(axis).click()
    const input = row.locator('input').first()
    await input.fill(String(value)); await input.press('Enter')
  }
  const seek = async f => { await h.ev(f => window.__playback.seek(f / 30), f); await h.wait(90) }
  const bind = async (id, line, pick = false) => {
    await h.select(id); await h.wait(120)
    if (pick) {
      await openPath(); await page.locator('[data-motion-pick]').click()
      await h.clickAt(0.5, 0.5)
    } else await openPath(); await page.locator('[data-motion-line]').selectOption(line)
  }
  const orient = async () => { await openPath(); return page.getByRole('switch', { name: 'Поворачивать по ходу', exact: true }).click() }
  const dot = (color = [1, 0.75, 0.3, 1], size = 46) => h.add('Shape', { geom: { kind: 'ellipse' }, motionBlur: true }, { fill: color, size: [size, size, 0] })
  const line = (path = route, extra = {}) => h.add('Line', { path, enter: null, ...extra }, { strokeWidth: 5, stroke: [0.34, 0.69, 0.96, 1] })
  const world = (id, frames) => h.ev(({ id, frames }) => {
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id)
    return frames.map(f => {
      const m = window.__transform.worldMat4(s.clips, c, f / 30, 30, s.project)
      return { p: window.__transform.applyMat4(m, 0, 0, 0), angle: Math.atan2(m[1], m[0]) * 180 / Math.PI }
    })
  }, { id, frames })
  const geometry = (id, path, frames) => h.ev(({ id, path, frames }) => {
    // Независимая таблица из 20000 шагов на кубику: не используем lineShape/linePoint.
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), points = path.points, table = []
    let length = 0, prev = null
    const segments = path.closed ? points.length : points.length - 1
    for (let k = 0; k < segments; k++) {
      const a = points[k], b = points[(k + 1) % points.length]
      const C = [a.p, a.p.map((v, i) => v + a.o[i]), b.p.map((v, i) => v + b.i[i]), b.p]
      for (let j = k ? 1 : 0; j <= 20000; j++) {
        const t = j / 20000, u = 1 - t
        const p = [0, 1].map(i => u ** 3 * C[0][i] + 3 * u ** 2 * t * C[1][i] + 3 * u * t ** 2 * C[2][i] + t ** 3 * C[3][i])
        const d = [0, 1].map(i => 3 * u ** 2 * (C[1][i] - C[0][i]) + 6 * u * t * (C[2][i] - C[1][i]) + 3 * t ** 2 * (C[3][i] - C[2][i]))
        if (prev) length += Math.hypot(p[0] - prev[0], p[1] - prev[1])
        table.push({ p, d, length }); prev = p
      }
    }
    const positions = frames.map(f => {
      const m = window.__transform.worldMat4(s.clips, c, f / 30, 30, s.project), p = window.__transform.applyMat4(m, 0, 0, 0)
      const local = [p[0] - s.project.width / 2, p[1] - s.project.height / 2]
      let nearest, dist = Infinity
      for (const q of table) { const d = Math.hypot(local[0] - q.p[0], local[1] - q.p[1]); if (d < dist) { dist = d; nearest = q } }
      return { p, error: dist, s: nearest.length, angle: Math.atan2(m[1], m[0]) * 180 / Math.PI, tangent: Math.atan2(nearest.d[1], nearest.d[0]) * 180 / Math.PI }
    })
    return { length, positions }
  }, { id, path, frames })
  const delta = (a, b) => Math.abs(((a - b + 540) % 360) - 180)

  section('Самолётик: пипетка, нос, точность и равномерность S-линии')
  await h.reset([1200, 720])
  const photo = await h.photo(); await h.set(photo, 'opacity', 0.22)
  const track = await line(); await h.set(track, 'dashLength', 14); await h.set(track, 'dashGap', 11)
  const plane = await h.ev(async () => {
    const { addLibraryShape } = await import('/src/lib/shapeLibrary.ts'), entries = await (await fetch('/library/shapes.json')).json()
    await addLibraryShape(entries.filter(c => c.cat === 'symbols')[200].id)
    const s = window.__editor.getState(), id = s.selection.at(-1), c = s.clips.find(c => c.id === id)
    // Подготовка фигуры из библиотеки носом вверх, без добавки к собственному повороту слоя.
    const angle = -Math.PI / 2 - Math.atan2(-128, 104.5), ca = Math.cos(angle), sa = Math.sin(angle)
    const d = c.geom.d.replace(/(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g, (_, a, b) => `${Number(a) * ca - Number(b) * sa} ${Number(a) * sa + Number(b) * ca}`)
    s.updateClip(id, { geom: { ...c.geom, d, vb: [-170, -170, 340, 340] } })
    return id
  })
  await h.patch(plane, { duration: 4, motionBlur: true, name: 'Самолётик' }); await h.set(plane, 'size', [120, 120, 0])
  await bind(plane, track, true)
  ok((await h.clip(plane)).link === track && (await h.clip(plane)).followPath.onLine, 'пипетка привязала самолётик к видимой линии и сохранила выделение')
  await orient(); await number('followNose', 90)
  ok(await page.locator('[data-motion-nose]').count() === 1, 'на холсте есть указатель носа')
  const frames = Array.from({ length: 10 }, (_, i) => 5 + i * 12), g = await geometry(plane, route, frames)
  const error = Math.max(...g.positions.map(p => p.error)), angle = Math.max(...g.positions.map(p => delta(p.angle, p.tangent + 90)))
  ok(error <= 0.5, `центр на S-линии в 10 моментах: максимум ${error.toFixed(4)} px ≤ 0,5`)
  ok(angle <= 0.5, `касательная + нос + собственный поворот: максимум ${angle.toFixed(4)}° ≤ 0,5`)
  const speed = await geometry(plane, route, Array.from({ length: 31 }, (_, i) => i + 35))
  const ds = speed.positions.slice(1).map((p, i) => p.s - speed.positions[i].s), mean = ds.reduce((a, b) => a + b, 0) / ds.length
  const spread = Math.max(...ds.map(d => Math.abs(d / mean - 1)))
  ok(spread <= 0.02, `дуга за кадр постоянна на 30 кадрах: ±${(spread * 100).toFixed(3)}% ≤ 2%`)
  await number('rotation', 27, 2)
  const ownRotation = await world(plane, [frames[3]])
  ok(delta(ownRotation[0].angle, g.positions[3].tangent + 90 + 27) <= 0.5, 'поворот по ходу складывается с собственным поворотом слоя')
  await number('rotation', 0, 2)
  await h.strip('v3-b5-plane', [0, 17, 34, 51, 68, 85, 102, 119], { width: 420, cols: 4 })
  await seek(51); await h.shot('v3-b5-panel')
  await h.keys(plane, 'pathProgress', [[0, 0], [90, 1], [119, 1]])
  const stopped = await world(plane, [90, 96, 110, 119])
  ok(stopped.every(p => delta(p.angle, stopped[0].angle) <= 0.01), 'на остановке в конце угол сохраняется без разворота')
  await h.keys(plane, 'pathProgress', [[0, 0], [119, 1]])
  const before = (await world(plane, [40]))[0].p
  await h.select(track); await number('position', 800)
  const after = (await world(plane, [40]))[0].p
  ok(Math.abs(after[0] - before[0] - 200) <= 1 && Math.abs(after[1] - before[1]) <= 1, 'сдвиг линии на +200 X переносит самолётик ровно на 200 px')
  await page.keyboard.press('Backspace'); await h.wait(150)
  ok(!(await h.clip(plane)).link && !(await h.clip(plane)).followPath.onLine, 'удаление линии отвязывает самолётик')
  await page.keyboard.press('Meta+KeyZ'); await h.wait(150)
  ok((await h.clip(plane)).link === track && (await h.clip(plane)).followPath.onLine, 'одна отмена возвращает линию и движение')
  await h.select(track); await page.locator('aside [data-disclosure="Контур"] > button').click(); await page.locator('[data-line-edit]').click()
  const startBeforeEdit = (await world(plane, [0]))[0].p
  const handle = await page.locator('[data-line-overlay="edit"] [data-path-point="0"]').boundingBox(), corner = await h.at(0, 0), edge = await h.at(1, 1)
  const from = [(handle.x + handle.width / 2 - corner.x) / (edge.x - corner.x), (handle.y + handle.height / 2 - corner.y) / (edge.y - corner.y)]
  await h.drag(from, [from[0] + 40 / 1200, from[1] - 40 / 720]); await page.keyboard.press('Escape')
  const changed = await world(plane, [0]), editError = Math.hypot(changed[0].p[0] - startBeforeEdit[0] - 40, changed[0].p[1] - startBeforeEdit[1] + 40)
  ok(editError <= 0.5, `правка точки видимой линии сразу переносит самолётик на новый путь: ошибка ${editError.toFixed(4)} px`)
  const nullId = await h.add('Null', {}, { position: [0, 0, 0], rotation: [0, 0, 18], scale: [0.9, 0.9, 1] })
  await h.patch(track, { link: nullId }); await h.set(track, 'rotation', [25, 30, -12])
  const transformed = await h.ev(async ({ plane, track }) => {
    const { lineShape, linePoint } = await import('/src/lib/linePath.ts'), { linePathAt } = await import('/src/lib/contour.ts')
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === plane), l = s.clips.find(c => c.id === track)
    return [12, 40, 90].map(f => {
      const t = f / 30, sh = lineShape(linePathAt(l, t, 30), { width: 0, widthStart: 1, widthEnd: 1, amp: 0, waveLength: 1, phase: 0, ease: 0 }, 0.1)
      const q = linePoint(sh, f / 119), tr = window.__transform, expected = tr.applyMat4(tr.worldMat4(s.clips, l, t, 30, s.project), q[0], q[1], 0)
      const actual = tr.applyMat4(tr.worldMat4(s.clips, c, t, 30, s.project), 0, 0, 0)
      return Math.hypot(...actual.map((v, i) => v - expected[i]))
    })
  }, { plane, track })
  ok(Math.max(...transformed) <= 0.5, `Null, масштаб и поворот линии в 3D: центр остаётся на пути, ошибка ${Math.max(...transformed).toFixed(4)} px`)


  section('Нарисовать путь: петля от руки и обычные ручки позиции')
  await h.reset([1200, 720]); const circle = await dot()
  await openPath(); await page.locator('[data-draw-path]').click()
  const raw = Array.from({ length: 121 }, (_, i) => { const a = i / 120 * 2 * Math.PI; return [0.5 + 0.28 * Math.cos(a), 0.5 + 0.30 * Math.sin(a)] })
  const first = await h.at(...raw[0]); await page.mouse.move(first.x, first.y); await page.mouse.down()
  for (const p of raw.slice(1)) { const q = await h.at(...p); await page.mouse.move(q.x, q.y) }
  await page.mouse.up(); await h.wait(180)
  const drawn = await h.clip(circle), count = drawn.props.position.keys.length
  ok(count >= 3 && count <= 12 && drawn.props.position.keys.every(k => k.path), `петля стала редкими ключами с пространственными ручками: ${count}`)
  const points = await world(circle, Array.from({ length: 1000 }, (_, i) => i * 119 / 999))
  const rawPx = raw.map(([x, y]) => [x * 1200, y * 720])
  const deviation = Math.max(...rawPx.map(p => Math.min(...points.map(q => Math.hypot(p[0] - q.p[0], p[1] - q.p[1])))))
  ok(deviation <= 2, `нарисованная петля → траектория: отклонение ${deviation.toFixed(3)} px ≤ 2`)
  await h.shot('v3-b5-drawn-path'); await h.strip('v3-b5-drawn', [0, 17, 34, 51, 68, 85, 102, 119], { width: 420, cols: 4 })
  await page.keyboard.press('Meta+KeyZ'); await h.wait(130)
  ok((await h.clip(circle)).props.position.keys.length === 0, 'одна отмена удаляет весь нарисованный путь')
  await page.keyboard.press('Meta+Shift+KeyZ'); await h.wait(120)
  await openPath(); await page.locator('[data-draw-path-pen]').click()
  const knots = [[[0.2, 0.6], [0.22, 0.45]], [[0.5, 0.25], [0.65, 0.25]], [[0.8, 0.6], [0.82, 0.75]]]
  for (const [a, b] of knots) await h.drag(a, b)
  await page.keyboard.press('Enter'); await h.wait(130)
  ok((await h.clip(circle)).props.position.keys.length === knots.length, 'перо даёт один ключ на точку; Enter завершает путь')
  ok(await page.locator('[data-path-handle]').count() > 0, 'готовая траектория правится обычными ручками ключей позиции')
  await orient()
  const penKeys = (await h.clip(circle)).props.position.keys
  const penPath = { closed: false, points: penKeys.map(k => ({ p: [k.v[0] - 600, k.v[1] - 360], i: k.path.in.slice(0, 2), o: k.path.out.slice(0, 2) })) }
  const penMotion = await geometry(circle, penPath, frames)
  const penAngle = Math.max(...penMotion.positions.map(p => delta(p.angle, p.tangent)))
  ok(penAngle <= 0.5, `обычные ключи позиции: нос по касательной, ошибка ${penAngle.toFixed(4)}° ≤ 0,5`)
  await seek(40); await h.snap('before-split', 80)
  await page.keyboard.press('Meta+KeyB'); await h.wait(150); await h.snap('after-split', 80)
  await h.same('before-split', 'after-split', 'разрез сохраняет нарисованную траекторию и ориентацию')

  section('Поезд: три иконки на замкнутом пути, интервал и новый круг')
  await h.reset([1200, 720]); const ring = await line(loop)
  const icons = [await dot([0.95, 0.37, 0.37, 1]), await dot([1, 0.75, 0.3, 1]), await dot([0.42, 0.83, 0.67, 1])]
  await h.select(icons); await openPath(); await page.locator('[data-motion-line]').selectOption(ring); await number('followGap', 15)
  await orient()
  const train = await Promise.all(icons.map(id => geometry(id, loop, [60])))
  const s0 = train[0].positions[0].s / train[0].length, s1 = train[1].positions[0].s / train[1].length
  const gap = (s0 - s1 + 1) % 1
  ok(Math.abs(gap - 0.15) <= 0.005, `второй слой позади первого на ${(gap * 100).toFixed(3)}% ±0,5%`)
  await h.strip('v3-b5-train', [0, 17, 34, 51, 68, 85, 102, 119], { width: 420, cols: 4 })
  await h.select(icons[0]); await page.locator('aside [data-prop="pathProgress"] button[title^="Выключить анимацию"]').click(); await number('pathProgress', 125); await h.snap('lap125', 0)
  await number('pathProgress', 25); await h.snap('lap25', 0)
  await h.same('lap125', 'lap25', 'замкнутый путь: 125% равны 25%')
  await h.keys(icons[0], 'pathProgress', [[0, 1.25], [119, 2.25]]); await h.snap('lap-motion125', 51)
  await h.keys(icons[0], 'pathProgress', [[0, 0.25], [119, 1.25]]); await h.snap('lap-motion25', 51)
  await h.same('lap-motion125', 'lap-motion25', 'добавление полного круга сохраняет и кадр, и ориентацию в движении')
  await h.select(icons); await openPath(); await page.locator('[data-motion-spacing]').selectOption('seconds'); await number('followDelay', 0.4)
  const delayed = await world(icons[1], [60])
  await h.keys(icons[0], 'pathProgress', [[0, 0], [119, 1]])
  const lead = await world(icons[0], [48])
  ok(Math.hypot(...delayed[0].p.map((x, i) => x - lead[0].p[i])) <= 0.01, 'интервал в секундах: второй повторяет первый с задержкой 0,4 с')

  section('За прорисовкой: наконечник и круг на одном конце')
  await h.reset([1200, 720]); const reveal = await line(route, { heads: { start: 'none', end: 'arrow' } })
  await h.select(reveal)
  await number('headEndSize', 250)
  await page.locator('[data-side-tab="anim"]').click()
  await page.locator('[data-animation="enter"] [data-anim-preset="draw"]').click()
  const duration = page.locator('[data-animation="enter"] [data-anim-duration]')
  await duration.locator('[data-numfield]').click(); await duration.locator('input').fill('2'); await duration.locator('input').press('Enter')
  await page.mouse.move(20, 20)
  const bead = await dot([1, 0.78, 0.36, 1], 16); await bind(bead, reveal)
  await page.getByRole('switch', { name: 'За концом прорисовки', exact: true }).click()
  const ends = await h.ev(async ({ bead, reveal }) => {
    const { animAt } = await import('/src/lib/enterExit.ts'), { strokeTrim } = await import('/src/lib/paint.ts'), { lineShape, linePoint } = await import('/src/lib/linePath.ts')
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === bead), line = s.clips.find(c => c.id === reveal)
    const sh = lineShape(line.path, { width: 0, widthStart: 1, widthEnd: 1, amp: 0, waveLength: 1, phase: 0, ease: 0 }, 0.1)
    return [3, 15, 27, 42, 59].map(f => {
      const t = f / 30, trim = strokeTrim(line, t, 30), u = trim.start + (trim.end - trim.start) * animAt(line, t, 30).drawEnd + trim.offset
      const p = linePoint(sh, u), m = window.__transform.worldMat4(s.clips, line, t, 30, s.project), end = window.__transform.applyMat4(m, p[0], p[1], 0)
      const q = window.__transform.applyMat4(window.__transform.worldMat4(s.clips, c, t, 30, s.project), 0, 0, 0)
      return Math.hypot(...q.map((x, i) => x - end[i]))
    })
  }, { bead, reveal })
  ok(Math.max(...ends) <= 1, `центр у конца прорисовки в 5 моментах: максимум ${Math.max(...ends).toFixed(4)} px ≤ 1`)
  await h.strip('v3-b5-draw', [0, 8, 16, 24, 32, 40, 50, 60], { width: 420, cols: 4 })
  await h.snap('sharp', 26); await h.ev(() => window.__editor.getState().setProject({ motionBlur: true, shutterAngle: 360 })); await h.snap('blur', 26)
  await h.differs('sharp', 'blur', 'смаз учитывает движение за прорисовкой', 100)
  await h.stable(9); await h.reloadKeeps(9)
})
