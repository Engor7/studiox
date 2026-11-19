/// B3: кольцо в 3D и перекрытие человеком; сценарии через панель и ручки.
import path from 'node:path'
import { smoke, ok, section, FIX } from './smoke.mjs'

await smoke(async h => {
  const { page } = h
  const openPathGroup = async title => {
    const button = page.locator(`[data-text-path] [data-disclosure="${title}"] > button`)
    if (await button.getAttribute('aria-expanded') === 'false') await button.click()
  }
  const part = process.argv.find(a => a.startsWith('--part='))?.slice(7)
  const number = async (name, value) => {
    if (!await page.locator(`aside [data-prop="${name}"]`).count()) await openPathGroup(name === 'tpSpin' ? 'Движение' : name === 'tpBackOpacity' ? 'Глубина и перекрытие' : 'Расположение')
    const row = page.locator(`aside [data-prop="${name}"]`)
    await row.locator('[data-numfield]').first().click()
    await row.locator('input').fill(String(value)); await row.locator('input').press('Enter')
  }
  const handle = async name => {
    const b = await page.locator(`[data-text-ring-handle="${name}"]`).boundingBox(), a = await h.at(0, 0), z = await h.at(1, 1)
    return [(b.x + b.width / 2 - a.x) / (z.x - a.x), (b.y + b.height / 2 - a.y) / (z.y - a.y)]
  }
  /** Выделенный слой → «Вырезать объект» → «Авто» → «На новый слой». Возвращает id слоя выреза */
  const cutToLayer = async () => {
    await page.getByRole('button', { name: 'Вырезать объект', exact: true }).click()
    await page.getByTitle('Автоматически вырезать главный объект', { exact: true }).click()
    await page.waitForFunction(() => {
      const s = window.__editor.getState(), sub = s.subjects.find(s => s.kind === 'auto')
      if (s.runtime[sub?.id]?.phase === 'error') throw new Error(s.runtime[sub.id].error)
      return sub && s.runtime[sub.id]?.phase === 'idle' && window.__masks.count(sub.id, 'fine') === sub.end - sub.start + 1
    }, null, { timeout: 240000 })
    await page.getByRole('button', { name: 'На новый слой', exact: true }).click()
    return h.ev(() => window.__editor.getState().clips.find(c => c.cutout?.applied).id)
  }
  if (!part || part === 'ring') {
    section('Логотип-кольцо на фотографии')
    await h.reset([1080, 1080])
    await h.photo()
    const id = await h.text('• NEW • NEW • NEW ', { fontSize: 95, position: [540, 540, 0] }, { fontWeight: 700 })
    await h.select(id); await h.snap('loaded')
    await page.locator('[data-text-path-kind]').selectOption('ring')
    await number('tpTilt', 20)
    await h.strip('v3-b3-ring', [0, 8, 16, 24, 32, 40, 48, 56], { width: 400, cols: 4 })
    await h.png('v3-b3-detail', 0)
    await page.locator('[data-text-ring]').scrollIntoViewIfNeeded(); await h.shot('v3-b3-panel')
    await openPathGroup('Глубина и перекрытие')
    ok((await page.locator('[data-ring-subject]').textContent()).startsWith('Вырежи объект'), 'без выреза — подсказка, как поставить объект в кольцо')
    const a = await handle('radius'), before = (await h.clip(id)).props.tpRadius.v
    await h.drag(a, [a[0] + 0.025, a[1]])
    ok(Math.abs((await h.clip(id)).props.tpRadius.v - before - 27) < 1, 'край эллипса меняет радиус на 27 единиц')
    await number('tpRadius', before)
    const b = await handle('tilt-front')
    await h.drag(b, [b[0], b[1] + 0.04])
    ok((await h.clip(id)).props.tpTilt.v > 25, 'низ эллипса меняет наклон')
    await number('tpTilt', 20)
    const geometry = await h.ev(async id => {
      const { textRingGeometry } = await import('/src/render/textRing.ts'), s = window.__editor.getState(), c = s.clips.find(c => c.id === id)
      return Array.from({ length: 31 }, (_, i) => textRingGeometry(c, i / 30, 30))
    }, id)
    const delta = geometry.slice(1).map((g, i) => (g.points[0].angle - geometry[i].points[0].angle) * 180 / Math.PI)
    ok(delta.every(v => Math.abs(v - 1) < 1e-8), '30°/с: ровно 1° за кадр, 30 кадров подряд')

    section('Стык, скрытие и резкость')
    await h.reset([1080, 1080])
    let test = await h.text('OOOOOOOOOOOO', { position: [540, 540, 0], fontSize: 80, tpRadius: 260, tpSpin: 0 }, { textPath: 'ring', pathFit: true, ringBack: 'show', fontWeight: 700 })
    const seam = await h.ev(async id => {
      const { textRingGeometry } = await import('/src/render/textRing.ts'), s = window.__editor.getState(), c = s.clips.find(c => c.id === id)
      const a = textRingGeometry(c, 0, 30).points.map(p => p.angle), gaps = a.slice(1).map((v, i) => v - a[i]), mean = gaps.reduce((s, v) => s + v, 0) / gaps.length
      return Math.abs((Math.PI * 2 - a.at(-1) + a[0]) / mean - 1)
    }, test)
    ok(seam < 0.02, `замыкание: шаг у стыка отличается от среднего на ${(seam * 100).toFixed(4)}%`)
    await h.patch(test, { text: 'H', pathFit: false }); await h.set(test, 'tpRotation', 180)
    await h.select(test); await openPathGroup('Глубина и перекрытие'); await h.snap('back-show')
    await page.locator('[data-ring-back]').selectOption('hide'); await h.snap('back-hide')
    const rear = await h.ev(() => {
      const show = window.__snaps['back-show'].data, hide = window.__snaps['back-hide'].data
      let ink = 0, residual = 0
      for (let i = 0; i < show.length; i += 4) { if (show[i] > 200) ink++; residual = Math.max(residual, hide[i], hide[i + 1], hide[i + 2]) }
      return { ink, residual }
    })
    ok(rear.ink > 300 && rear.residual === 0, `«Скрыть»: ${rear.ink} пикселей задней буквы исчезли, остаток ${rear.residual}`)
    await page.locator('[data-ring-back]').selectOption('dim'); await h.snap('back-dim')
    const dim = await h.ev(() => {
      const a = window.__snaps['back-show'].data, b = window.__snaps['back-dim'].data, values = []
      for (let i = 0; i < a.length; i += 4) if (a[i] === 255) values.push(b[i])
      return values.reduce((s, v) => s + v, 0) / values.length
    })
    ok(Math.abs(dim - 255 * .35) < 2, `«Тусклее»: непрозрачность 35%, средний цвет ${dim.toFixed(2)}/255`)
    await number('tpRotation', 0); await h.snap('sharp-ring')
    await h.patch(test, { textPath: 'none' }); await h.set(test, 'position', [540, 540 + 260 * Math.sin(Math.PI / 9), -260 * Math.cos(Math.PI / 9)])
    await h.set(test, 'rotation', [20, 0, 0]); await h.snap('sharp-flat')
    const sharpness = await h.ev(() => {
      const score = name => { const { data: d, W, H } = window.__snaps[name]; let sum = 0; for (let y = 1; y < H; y++) for (let x = 1; x < W; x++) { const i = (y * W + x) * 4; sum += Math.hypot(d[i] - d[i - 4], d[i] - d[i - W * 4]) } return sum / (W * H) }
      return { ring: score('sharp-ring'), flat: score('sharp-flat') }
    })
    ok(sharpness.flat > 0 && sharpness.ring / sharpness.flat >= .85, `резкость ближней H / плоской H того же экранного размера: ${(sharpness.ring / sharpness.flat * 100).toFixed(1)}% ≥85%`)
  }

  if (!part || part === 'around') {
    section('Кольцо вокруг танцора: настоящий автоматический вырез')
    await h.reset([1080, 1080])
    const video = await h.media(path.join(FIX, 'c3/dance-twirl/video-709.mp4'))
    await h.patch(video, { duration: 2 }); await h.set(video, 'position', [540, 540, 0]); await h.set(video, 'scale', [1.6, 1.6, 1.6]); await h.select(video)
    const subject = await cutToLayer()
    const around = await h.text('STUDIO X • STUDIO X • ', { fontSize: 84, position: [540, 324, 0] }, { fontWeight: 700, duration: 2 })
    await h.select(around); await page.locator('[data-text-path-kind]').selectOption('ring')
    const center = await handle('center'); await h.drag(center, [center[0], .42])
    await h.undo()
    ok(Math.abs((await h.clip(around)).props.position.v[1] - 324) < .01, 'перенос центра целиком отменяется одним шагом')
    await page.keyboard.press('Meta+Shift+z')
    await number('tpRadius', 235)
    await openPathGroup('Глубина и перекрытие')
    const subjectName = (await h.clip(subject)).name
    ok((await page.locator('[data-ring-subject]').textContent()).includes(`«${subjectName}»`) && Math.abs((await h.clip(around)).props.position.v[1] - 453.6) < 1, 'центр кольца перенесён мышью на грудь, вырезанный объект найден сам')
    await h.strip('v3-b3-around', [0, 8, 16, 24, 32, 40, 48, 56], { width: 400, cols: 4 })
    await page.locator('[data-text-ring]').scrollIntoViewIfNeeded(); await h.shot('v3-b3-around-panel')
    for (const f of [0, 24, 48]) {
      await page.locator('[data-ring-back]').selectOption('show')
      // Без объекта (слой выреза скрыт глазом) кольцо целиком над видео. Край силуэта — по кольцу отдельно: у выреза на краю свои цвета
      await h.patch(subject, { hidden: true }); await h.snap('all', f)
      await h.patch(subject, { hidden: false }); await h.snap('behind', f)
      await page.locator('[data-ring-back]').selectOption('hide'); await h.snap('front', f)
      await h.set(around, 'opacity', 0); await h.snap('base', f)
      await h.set(video, 'opacity', 0); await h.ev(() => window.__editor.getState().setProject({ background: 'transparent' })); await h.snap('subject', f)
      await page.locator('[data-ring-back]').selectOption('show'); await h.patch(subject, { hidden: true }); await h.set(around, 'opacity', 1); await h.snap('ring', f); await h.patch(subject, { hidden: false })
      await h.ev(() => window.__editor.getState().setProject({ background: '#000000' })); await h.set(video, 'opacity', 1); await h.set(around, 'opacity', 1)
      const check = await h.ev(() => {
        const snaps = window.__snaps, A = snaps.all.data, O = snaps.behind.data, F = snaps.front.data, B = snaps.base.data, M = snaps.subject.data, R = snaps.ring.data
        const out = { rear: 0, front: 0, outside: 0, edge: 0, rearError: 0, frontError: 0, outsideError: 0, edgeError: 0 }
        const diff = (a, b, i) => Math.max(...[0, 1, 2].map(k => Math.abs(a[i + k] - b[i + k])))
        for (let i = 0; i < A.length; i += 4) {
          const alpha = M[i + 3] / 255
          if (diff(A, F, i) >= 20 && diff(F, B, i) <= 2) {
            if (alpha >= .99) { out.rear++; out.rearError = Math.max(out.rearError, diff(O, B, i)) }
            if (alpha <= .001) { out.outside++; out.outsideError = Math.max(out.outsideError, diff(O, A, i)) }
            if (alpha > .03 && alpha < .97) { out.edge++; out.edgeError = Math.max(out.edgeError, ...[0, 1, 2].map(k => Math.abs(O[i + k] - (B[i + k] * (1 - R[i + 3] / 255 * (1 - alpha)) + R[i + k] * (1 - alpha))))) }
          }
          if (alpha >= .99 && diff(F, B, i) > 30 && Math.min(F[i], F[i + 1], F[i + 2]) >= 254) { out.front++; out.frontError = Math.max(out.frontError, diff(O, F, i)) }
        }
        return out
      })
      console.log(`  кадр ${f}: ${JSON.stringify(check)}`)
      ok(check.rear > 20 && check.rearError <= 3, `кадр ${f}: внутри тела задние буквы заменены цветом видео ±3`)
      ok(check.front > 20 && check.frontError <= 3 && check.outside > 100 && check.outsideError <= 3, `кадр ${f}: передняя половина поверх тела, обе половины видны вне силуэта`)
      ok(check.edge > 5 && check.edgeError <= 3, `кадр ${f}: сглаженный край совпадает с маской текущего кадра ±3`)
      await page.locator('[data-ring-back]').selectOption('show')
    }
    await h.snap('before-split', 46); await h.select([video, subject, around])
    const time = page.locator('input[title^="Перейти к моменту"]'); await time.fill('0:01:00'); await time.press('Enter'); await page.keyboard.press('Meta+b')
    await h.snap('after-split', 46); await h.same('before-split', 'after-split', 'разрез кольца и источника выреза сохраняет правый кадр')
    await h.undo(); await h.select(around)
    await h.stable(15); await h.reloadKeeps(15)
  }

  if (!part || part === 'order') {
    section('Кольцо вокруг выреза на фото: порядок слоёв не важен, решает глубина')
    await h.reset([1080, 1350])
    const photo = await h.media(path.join(FIX, 'm2-portrait.jpg'))
    await h.select(photo)
    const cut = await cutToLayer()
    const ring = await h.text('STUDIO X • STUDIO X • ', { fontSize: 84, position: [540, 600, 0], tpRadius: 300, tpSpin: 0 }, { fontWeight: 700, textPath: 'ring', pathFit: true, ringBack: 'show' })
    await h.select(ring); await h.snap('order-above'); await h.png('v3-b3-order-above', 0)
    await page.getByTitle('Ниже на один слой (⌘[)', { exact: true }).click()
    const order = await h.ev(() => window.__editor.getState().clips.map(c => c.kind === 'text' ? 'text' : c.cutout?.applied ? 'cut' : 'photo').join(' '))
    ok(order === 'photo text cut', `кольцо опущено под вырез кнопкой: ${order}`)
    await h.snap('order-below'); await h.png('v3-b3-order-below', 0)
    await h.same('order-above', 'order-below', 'кольцо над вырезом и под ним даёт один кадр до байта')
    /** Кадр сцены и слои по отдельности при глубине выреза z: буквы кольца целиком (без фото и выреза) и силуэт выреза */
    const parts = async z => {
      await h.set(cut, 'position', [540, 675, z]); await h.snap(`z${z}`)
      await h.set(ring, 'opacity', 0); await h.snap(`z${z}-base`); await h.set(ring, 'opacity', 1)
      await h.ev(() => window.__editor.getState().setProject({ background: 'transparent' }))
      await h.patch(photo, { hidden: true }); await h.patch(cut, { hidden: true }); await h.snap(`z${z}-ink`)
      await h.patch(cut, { hidden: false }); await h.set(ring, 'opacity', 0); await h.snap(`z${z}-cut`); await h.set(ring, 'opacity', 1)
      await h.patch(photo, { hidden: false }); await h.ev(() => window.__editor.getState().setProject({ background: '#000000' }))
      return h.ev(z => {
        const S = window.__snaps, F = S[`z${z}`].data, B = S[`z${z}-base`].data, I = S[`z${z}-ink`].data, C = S[`z${z}-cut`].data
        const out = { inside: 0, white: 0, hidden: 0, hiddenError: 0 }
        for (let i = 0; i < F.length; i += 4) {
          if (I[i + 3] < 254 || C[i + 3] < 253) continue
          out.inside++
          if (Math.min(F[i], F[i + 1], F[i + 2]) >= 254) out.white++
          const d = Math.max(...[0, 1, 2].map(k => Math.abs(F[i + k] - B[i + k])))
          if (d <= 3) out.hidden++
          out.hiddenError = Math.max(out.hiddenError, d)
        }
        return out
      }, z)
    }
    const near = await parts(-500)
    ok(near.inside > 500 && near.hidden === near.inside, `вырез ближе всего кольца: все ${near.inside} пикселей букв на силуэте закрыты, ошибка ${near.hiddenError} ≤3`)
    const far = await parts(500)
    ok(far.inside > 500 && far.white === far.inside, `вырез дальше всего кольца: все ${far.inside} пикселей букв на силуэте видны белыми (${far.white})`)
    const mid = await parts(0)
    ok(mid.white > 300 && mid.hidden > 300 && mid.white + mid.hidden === mid.inside, `объект в центре кольца: на силуэте ${mid.white} пикселей передних букв видны, ${mid.hidden} задних закрыты, из ${mid.inside}`)
    await h.select([])
    await h.ev(() => { const s = window.__editor.getState(); window.__editor.setState({ space: { ...s.space, mode: 'free', orbit: { ...s.space.orbit, yaw: 0.5, pitch: 0.25 } } }) })
    await h.wait(600); await h.shot('v3-b3-order-free')
    await h.ev(() => { const s = window.__editor.getState(); window.__editor.setState({ space: { ...s.space, mode: 'frame' } }) })
    await h.set(ring, 'tpSpin', 45)
    await h.strip('v3-b3-order', [0, 10, 20, 30, 40, 50, 60, 70], { width: 400, cols: 4 })
    await h.select(ring); await openPathGroup('Глубина и перекрытие'); await page.locator('[data-text-ring]').scrollIntoViewIfNeeded(); await h.shot('v3-b3-order-panel')
  }

  if (!part || part === 'depth') {
    section('3D-поворот X 30°: независимое пересечение луча с цилиндром')
    await h.reset([1080, 1080])
    // Суммарный наклон 10° даёт пересечение букв в проекции; слой при этом повёрнут ровно на X 30°.
    const id = await h.text('HHHHHHHHHHHHHHHHHH', {
      position: [540, 540, 0], rotation: [30, 0, 0], fontSize: 100, tpRadius: 220, tpSpin: 0, tpTilt: -20,
    }, { textPath: 'ring', pathFit: true, ringBack: 'hide', fontWeight: 700 })
    await h.ev(id => {
      const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), props = { ...c.props }
      for (const [path, v] of Object.entries({ 'paint:fill:a.color': [1, 0, 0, 1], 'paint:fill:b.color': [0, 0, 1, 1], 'paint:fill:a.pos': 0, 'paint:fill:b.pos': 1, 'paint:fill.angle': 0, 'paint:fill.center': [.5, .5, 0], 'paint:fill.scale': 1 })) props[path] = { v, keys: [] }
      s.updateClip(id, { props, fillPaint: { on: true, mode: 'linear', stops: [{ id: 'a' }, { id: 'b' }] } })
    }, id)
    await h.select(id); await h.snap('depth-front')
    await openPathGroup('Глубина и перекрытие'); await page.locator('[data-ring-back]').selectOption('show'); await h.snap('depth-all')
    const depth = await h.ev(async id => {
      const { worldMat4, invMat4, applyDir, applyMat4 } = await import('/src/lib/transform.ts')
      const { framePose, rayAt } = await import('/src/lib/space.ts')
      const { textParams } = await import('/src/render/text.ts'), { rasterAnimatedText } = await import('/src/render/textAnimation.ts')
      const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), p = textParams(c, 0, 30)
      const raster = rasterAnimatedText(c, { ...p, coverage: false, fill: '#fff', stroke: '#fff' }, 2, null, 1080, 1080)
      const d = raster.canvas.getContext('2d').getImageData(0, 0, raster.canvas.width, raster.canvas.height).data, width = raster.canvas.width, height = raster.canvas.height
      const inverse = invMat4(worldMat4(s.clips, c, 0, 30, s.project)), camera = framePose(s.project)
      const ct = Math.cos(-Math.PI / 9), st = Math.sin(-Math.PI / 9), untilt = ([x, y, z]) => [x, y * ct + z * st, -y * st + z * ct]
      const A = window.__snaps['depth-all'].data, F = window.__snaps['depth-front'].data
      let count = 0, max = 0, visible = 0
      const alpha = (o, v, t) => {
        const q = o.map((x, i) => x + t * v[i]), angle = Math.atan2(q[0], -q[2])
        const x = Math.floor(angle * 220 * 2 + width / 2), y = Math.floor(q[1] * 2 + height / 2)
        if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) return 0
        let a = 255
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) a = Math.min(a, d[((y + dy) * width + x + dx) * 4 + 3])
        return a
      }
      const roots = (x, y) => {
        const ray = rayAt(camera, x, y, s.project), o = untilt(applyMat4(inverse, ...ray.o)), v = untilt(applyDir(inverse, ...ray.d))
        const a = v[0] ** 2 + v[2] ** 2, b = 2 * (o[0] * v[0] + o[2] * v[2]), cc = o[0] ** 2 + o[2] ** 2 - 220 ** 2, disc = b * b - 4 * a * cc
        return disc > 0 ? { o, v, t0: (-b - Math.sqrt(disc)) / (2 * a), t1: (-b + Math.sqrt(disc)) / (2 * a) } : null
      }
      for (let y = 100; y < 980; y++) for (let x = 100; x < 980; x++) {
        const hit = roots(x + .5, y + .5)
        if (!hit) continue
        const { o, v, t0, t1 } = hit
        if (o[2] + t0 * v[2] >= -3 || o[2] + t1 * v[2] <= 3 || alpha(o, v, t0) < 254 || alpha(o, v, t1) < 254) continue
        // В MSAA край ближней буквы пропускает дальнюю: непрозрачность проверяем по площади пикселя.
        if (![[0, 0], [1, 0], [0, 1], [1, 1]].every(([dx, dy]) => { const h = roots(x + dx, y + dy); return h && alpha(h.o, h.v, h.t0) === 255 })) continue
        const i = ((1079 - y) * 1080 + x) * 4
        count++; if (F[i] + F[i + 2] >= 250) visible++
        for (let k = 0; k < 3; k++) max = Math.max(max, Math.abs(A[i + k] - F[i + k]))
      }
      return { count, max, visible }
    }, id)
    ok(depth.count > 20 && depth.visible === depth.count && depth.max <= 3, `X 30°: ${depth.count} пересечений двух букв, ближайшая перекрывает дальнюю ±3; ${JSON.stringify(depth)}`)
    await h.png('v3-b3-depth', 0)
    const light = await h.ev(() => {
      const s = window.__editor.getState(), c = window.__project.newLightClip(s.project, 0, 'ambient', {}, { intensity: .25 })
      s.addClip(c); return c.id
    })
    await h.snap('light-low'); await h.set(light, 'intensity', .75); await h.snap('light-high')
    const ratio = await h.ev(() => {
      const sum = name => window.__snaps[name].data.reduce((s, v, i) => s + (i % 4 === 3 ? 0 : v), 0)
      return sum('light-high') / sum('light-low')
    })
    ok(Math.abs(ratio - 3) < .03, `свет сцены: интенсивность ×3 даёт яркость ×${ratio.toFixed(3)}`)
    await h.ev(() => {
      const s = window.__editor.getState()
      s.addClip(window.__project.newLightClip(s.project, 0, 'directional', {}, { position: [300, 250, -900], target: [540, 540, 0] }))
      s.addClip(window.__project.newLightClip(s.project, 0, 'point', { castShadow: true }, { position: [800, 300, -500] }))
    })
    await h.snap('light-shadow'); await h.png('v3-b3-lit', 0)
  }
})
