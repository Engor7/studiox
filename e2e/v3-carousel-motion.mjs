/// Анимация карусели из 24 настоящих слоёв. Исходный сбой — 23-я карточка становилась
/// главной на первой секунде двухсекундной раскрутки, хотя показ ещё не начался.
import { smoke, ok, section } from './smoke.mjs'
import { cards } from './carousel-photos.mjs'

await smoke(async h => {
  const page = h.page
  const ids = await cards(h, 24, [720, 480])
  await h.select(ids)
  await page.locator('[data-carousel-create]').click()
  await page.locator('[data-carousel-presets]').click()
  const group = await h.ev(() => window.__editor.getState().selection[0])
  const phase = id => page.locator(`[data-carousel-phase="${id}"]`).click()
  const mode = id => page.locator(`[data-carousel-mode="${id}"]`).click()
  const effect = async (side, kind) => {
    await phase(side)
    await page.locator(`[data-carousel-effect="${side}"]`).selectOption(kind)
  }
  const panel = async name => {
    const el = page.locator('[data-carousel-motion]')
    await el.evaluate(el => el.scrollIntoView({ block: 'center' }))
    await h.wait(180)
    await el.screenshot({ path: `e2e/out/carousel-${name}-panel.png` })
  }
  const number = async (path, value) => {
    const row = page.locator(`aside [data-prop="car.${path}"]`).first()
    await row.locator('[data-numfield]').first().click()
    await row.locator('input').fill(String(value))
    await row.locator('input').press('Enter')
  }
  const sample = frames => h.ev(({ group, frames }) => {
    const s = window.__editor.getState(), C = window.__carousel, g = s.clips.find(c => c.id === group), fps = s.project.fps
    return frames.map(f => {
      const t = f / fps, places = C.carouselPlaces(s.clips, g, t, fps, s.project)
      const visible = places.cards.filter(c => c.opacity > 0.001).sort((a, b) => a.p[2] - b.p[2])
      return { pos: C.positionAt(g, t, fps, places.cards.length), front: visible[0]?.index, visible: visible.map(c => c.index),
        depths: visible.map(c => c.p[2]), bright: visible.filter(c => c.dim === 1).map(c => c.index) }
    })
  }, { group, frames })
  section('Стопка, длинное появление, шаги с паузой, выход')
  await page.locator('[data-carousel-forms] select').selectOption('stack')
  await number('mainDim', 45)
  await mode('steps')
  await number('stand', 0.4)
  await number('travel', 0.5)
  await page.locator('[data-carousel-swipe]').selectOption('diagonal')
  await effect('enter', 'spin')
  await number('inDur', 2)
  await number('stagger', 60)
  await number('inAmount', 50)
  const angle = await h.ev(group => {
    const s = window.__editor.getState(), g = s.clips.find(c => c.id === group)
    const { axes } = window.__carousel.carouselPlaces(s.clips, g, 0.5, 30, s.project).cards[0]
    return Math.atan2(axes[0][1], axes[0][0]) * 180 / Math.PI
  }, group)
  ok(Math.abs(angle - 64 * 0.5 * 0.75 ** 3) < 1e-8, 'размах раскрутки 50% даёт половину поворота без смены места')
  await number('inAmount', 100)
  await panel('enter')
  await effect('exit', 'depth')
  await number('outDur', 1)
  await panel('exit')
  const seq = n => Array.from({ length: n }, (_, i) => i)
  const full = await sample(seq(240))
  ok(full[0].visible.length === 0 && full[239].visible.length === 0, 'крайние кадры пусты')
  ok(full.slice(1, 73).every(f => f.pos === 0 && f.front === 0 && f.bright.join() === '0'), 'первые 2 с раскрутки и 0,4 с показа видимая главная только первая')
  ok(full.slice(1, 61).every(f => f.depths.every((z, i) => !i || z > f.depths[i - 1])), 'во время раскрутки глубины строго упорядочены')
  ok(full[60].visible.join() === '0,1,2,3,4,5,6', 'из 24 слоёв в новой стопке видны семь по порядку')
  ok(full[73].pos > 0 && full[87].pos === 1 && full[87].front === 1, 'первая смена длится ровно 15 кадров после паузы')
  ok(full.slice(195, 239).every(f => f.pos === 5 && f.front === 5 && f.bright.join() === '5'), 'оставшихся 14 кадров не хватает на шестую смену, уход с пятой позиции')
  await h.strip('carousel-timing', [0, 6, 12, 24, 36, 48, 60, 72, 76, 79, 82, 87, 195, 209, 218, 227, 233, 239], { width: 270, cols: 6 })
  await phase('show')
  const before = await h.clip(group)
  await h.wait(350)
  await page.locator('[data-carousel-card]').selectOption('22')
  await h.wait(350)
  const moved = await sample([60, 87, 114, 141])
  ok(moved.map(f => f.front).join() === '22,23,0,1', 'выбор первой карточки и смена через конец стопки')
  await page.keyboard.press('Meta+z')
  ok(JSON.stringify(await h.clip(group)) === JSON.stringify(before), 'выбор карточки отменяется одним шагом')
  await page.locator('[data-carousel-prev]').click()
  ok((await sample([60]))[0].front === 23, 'стрелка назад с первой выбирает последнюю')
  await page.locator('[data-carousel-next]').click()
  await page.locator('[data-carousel-pace] [data-value=fit]').click()
  await panel('fit')
  const fitted = await sample(seq(240))
  const stops = new Set(fitted.filter(f => Number.isInteger(f.pos) && f.front === f.pos).map(f => f.front))
  ok(stops.size === 24 && fitted[209].pos === 23 && fitted[238].front === 23, '«Все за клип» показывает все 24 в отведённом интервале и оставляет последнюю до ухода')
  await page.locator('[data-carousel-direction] [data-value=back]').click()
  ok((await sample([209]))[0].front === 1, 'в обратном направлении полный показ заканчивается на второй')
  await phase('enter')
  await h.ev(() => window.__playback.seek(3))
  await page.locator('[data-carousel-play=enter]').click()
  await page.waitForFunction(() => window.__editor.getState().carouselPreview?.time > 0.1)
  ok(await h.ev(() => { const s = window.__editor.getState(); return s.time === 3 && s.carouselPreview.time < 2 }), 'предпросмотр с начала появления сохраняет плейхед')
  await page.locator('[data-carousel-play=enter]').click()
  await page.waitForFunction(() => !window.__editor.getState().carouselPreview)
  await page.locator('[data-carousel-order=enter] [data-value=all]').click()
  ok((await sample([12]))[0].visible.length === 7, '«Все сразу» проявляет все видимые места вместе')
  await page.locator('[data-carousel-order=enter] [data-value=one]').click()
  await page.locator('[data-carousel-sequence=enter]').selectOption('reverse')
  ok((await sample([3]))[0].visible.join() === '6', 'обратное появление учитывает только видимую часть стопки')
  await page.locator('[data-carousel-sequence=enter]').selectOption('main')
  for (const kind of ['rise', 'turn', 'pop', 'assemble']) {
    await effect('enter', kind)
    await h.strip('carousel-' + kind, [5, 10, 15, 23, 32, 45, 59], { width: 220, cols: 7 })
    ok((await sample([60, 209])).map(f => f.front).join() === '0,1', kind + ' сохраняет порядок полного показа')
  }
  await phase('show')
  await h.wait(200)
  await h.shot('carousel-show')
  await h.stable(17)
  await h.reloadKeeps(17)
  const restored = await h.clip(group)
  ok(restored.carousel.fitSteps && restored.carousel.swipe === 'diagonal' && restored.carousel.exit === 'depth', 'перезагрузка сохраняет жест, темп и уход')
  await h.select(group)
  await phase('show')
  await mode('drive')
  await number('speed', 1)
  const drive = await sample(seq(240))
  ok(drive.every((v, i) => Math.abs(v.pos - Math.min(149, Math.max(0, i - 60)) / 30) < 1e-8), 'поток 1 карточка/с идёт ровно между краями')
  await number('accel', 0.6)
  await number('brake', 0.6)
  const ramp = await sample(seq(240))
  ok(ramp.slice(0, 61).every(f => f.pos === 0) && ramp.slice(209).every(f => Math.abs(f.pos - 4) < 1e-8), 'разгон после появления, остановка на целой карточке перед уходом')
  await phase('exit')
  await number('outDur', 9)
  const short = await sample(seq(240))
  ok(short.every(f => f.pos === 0) && short[43].visible.length === 7 && await page.locator('[data-carousel-short]').isVisible(), 'на коротком клипе края делят 239 интервалов в отношении 2 к 9, есть полный кадр')
  await number('outDur', 1)
  await effect('enter', 'rise')
  await phase('show')
  await mode('steps')
  await phase('exit')
  await number('outDur', 5.2)
  const fast = await sample(seq(24).map(i => 60 + i))
  ok(fast.every((f, i) => f.front === (24 - i) % 24 && f.pos === -i), 'когда осталось ровно 24 кадра, каждая карточка получает целый кадр')
  await number('outDur', 1)
  await phase('show')
  await page.locator('[data-carousel-forms] select').selectOption('line')
  await page.locator('[data-carousel-fit]').click()
  const centered = await h.ev(group => {
    const s = window.__editor.getState(), g = s.clips.find(c => c.id === group), T = window.__transform
    const get = frame => {
      const t = frame / 30, P = s.project
      const { cards } = window.__carousel.carouselPlaces(s.clips, g, t, 30, P)
      const main = cards.filter(c => c.opacity > 0.99).sort((a, b) => Math.abs(a.d) - Math.abs(b.d))[0]
      const x = T.applyMat4(T.worldMat4(s.clips, main.clip, t, 30, P), 0, 0, 0)[0]
      return { x, index: main.index }
    }
    return [get(60), get(209)]
  }, group)
  // «Вписать» останавливается при погрешности центра до 0,02 единицы.
  ok(centered.every((c, i) => c.index === i && Math.abs(c.x - 360) <= 0.02), 'весь ряд назад: первая и последняя главные стоят в центре кадра')
  await h.strip('carousel-row', [0, 12, 24, 36, 60, 89, 209, 231], { width: 320, cols: 4 })
  const minGap = await h.ev(group => {
    const s = window.__editor.getState(), g = s.clips.find(c => c.id === group)
    let gap = Infinity
    for (let frame = 0; frame <= 60; frame++) {
      const p = window.__carousel.carouselPlaces(s.clips, g, frame / 30, 30, s.project)
      const rows = p.cards.filter(c => c.opacity > 0.01).sort((a, b) => a.p[0] - b.p[0])
      for (let i = 1; i < rows.length; i++) gap = Math.min(gap, rows[i].p[0] - rows[i - 1].p[0] - rows[i].half - rows[i - 1].half)
    }
    return gap
  }, group)
  ok(Math.abs(minGap - restored.props['car.gap'].v) < 1e-6, 'на прямой при появлении все карточки сохраняют заданный зазор')
  await page.locator('[data-carousel-forms] select').selectOption('stack')
  await h.select(group)
  await number('tilt', 30)
  const depths = await h.ev(group => {
    const s = window.__editor.getState(), g = s.clips.find(c => c.id === group)
    const { cards } = window.__carousel.carouselPlaces(s.clips, g, 0.6, 30, s.project)
    const normal = cards[0].axes[2]
    return cards.slice(1, 7).map(c => normal.reduce((z, v, k) => z + v * (c.p[k] - cards[0].p[k]), 0))
  }, group)
  ok(depths.every((z, i) => Math.abs(z - 2 * (i + 1)) < 1e-8), 'подъём в плоскости наклонённой стопки сохраняет шаг глубины 2')
  await h.strip('carousel-tilt', [6, 12, 18, 30, 45, 60], { width: 240, cols: 6 })
  await number('tilt', 0)
  const cut = async (frame, label) => {
    const checks = [15, 90, 139, 227]
    for (const f of checks) await h.snap('before' + f, f)
    // framePixels переводит плейхед на кадр снимка. Точку монтажа ставим после снимков.
    await h.ev(f => window.__playback.seek(f / 30), frame)
    await page.keyboard.press('Meta+b')
    await h.wait()
    const starts = await h.ev(() => window.__editor.getState().clips.filter(c => c.carousel).map(c => Math.round(c.start * 30)))
    ok(starts.length === 2 && starts.includes(frame), 'папка разрезана на кадре ' + frame)
    for (const f of checks) {
      await h.snap('after', f)
      await h.same('before' + f, 'after', label + ', кадр ' + f)
    }
  }
  await cut(227, 'разрез внутри ухода карточек')
  await page.keyboard.press('Meta+z')
  await h.wait()
  await h.select(group)
  await h.ev(async id => {
    for (const [edge, duration] of [['enter', 2.5], ['exit', 1.5]]) {
      await window.__commands.runCommand('clip_animate', { id, edge, preset: 'fade', duration })
    }
  }, group)
  const both = await sample([60, 75, 96, 194, 209])
  ok(both[0].pos === 0 && both[1].pos === 0 && both[2].pos < 0 && both[3].pos === -23 && both[4].pos === -23, 'показ ждёт и обычное появление папки, останавливается к её исчезновению')
  await phase('enter')
  ok((await page.locator('[data-carousel-folder-edge]').innerText()).includes('2,5 с') &&
    (await page.locator('[data-carousel-phase=show]').innerText()).includes('4 с'), 'панель показывает время папки и оставшиеся четыре секунды')
  await panel('folder')
  const exported = await h.ev(async frames => {
    const s = window.__editor.getState(), proto = Object.getPrototypeOf(window.__comp), original = proto.render, got = new Map()
    proto.render = function (sc) {
      const result = original.call(this, sc), f = Math.round(sc.time * sc.project.fps)
      if (this !== window.__comp && frames.includes(f)) {
        const gl = this.gl, pixels = new Uint8Array(sc.W * sc.H * 4)
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
        this.three.resetState()
        got.set(f, pixels)
      }
      return result
    }
    try {
      await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', onProgress() {} }).promise
    } finally { proto.render = original }
    for (const f of frames) {
      const data = (await window.__frame.framePixels(f)).data, other = got.get(f)
      if (!other || data.length !== other.length || data.some((v, i) => v !== other[i])) return false
    }
    return true
  }, [11, 75, 79, 139, 227])
  ok(exported, 'появление, пауза, смена и уход совпадают с экспортом до байта')
  await cut(90, 'разрез внутри показа с анимацией папки')
  const lengths = await page.locator('[data-carousel-phase] span').allInnerTexts()
  ok(lengths.join('|') === 'Нет|3,5 с|1,5 с', 'вкладки показывают только время правой части после разреза')
  await page.keyboard.press('Meta+j')
  await h.wait()
  const joined = await h.clip(group)
  ok(joined.duration === 8 && !joined.carousel.cutExit && !joined.carousel.cutEnter && !joined.carousel.motionSpan, 'при склейке снимаются границы исходного показа')
  await h.snap('joined', 227)
  await h.same('before227', 'joined', 'уход после склейки')
})
