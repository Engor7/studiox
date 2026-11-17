// Целые клетки, геометрия сетки, полсекунды на весь переход, порядок, настоящий инспектор и экспорт.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async h => {
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 1)
  const red = [255, 0, 0, 255], blue = [0, 0, 255, 255]
  const px = (name, x, y) => h.px(name, x / 1079, y / 719)
  const matrix = (name, cols = 4, rows = 3) => h.ev(({ name, cols, rows }) => {
    const { data, W, H } = window.__snaps[name]
    const read = (x, y) => {
      const i = ((H - 1 - Math.floor(y)) * W + Math.floor(x)) * 4
      return data[i] > data[i + 2] ? 'r' : 'b'
    }
    const cells = [], split = []
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const samples = []
      for (const dy of [0.08, 0.5, 0.92]) for (const dx of [0.08, 0.5, 0.92]) samples.push(read((x + dx) * W / cols, (y + dy) * H / rows))
      cells.push(samples[4])
      if (new Set(samples).size > 1) split.push([x, y])
    }
    return { pattern: cells.join(''), split }
  }, { name, cols, rows })

  section('Крупные клетки целиком, без половинок и рамки снаружи')
  await h.reset([1080, 720], 30)
  await h.shape([1, 0, 0, 1], [1080, 720])
  const id = await h.shape([0, 0, 1, 1], [1080, 720])
  await h.patch(id, { duration: 2 })
  await h.snap('blue')
  const fx = await h.fx(id, 'cells', { auto: 0, p: 0, size: 270, order: 1 })
  await h.snap('zero')
  await h.same('blue', 'zero', 'нулевой ход нейтрален до байта')
  await h.fxSet(id, 'cells', fx, { p: 0.4 })
  await h.snap('wave')
  const wave = await matrix('wave')
  ok(wave.pattern === 'rrbbrrbbrrbb' && !wave.split.length, `ровная сетка 4×3, две целые колонки исчезли: ${JSON.stringify(wave)}`)
  const edge = await Promise.all([px('wave', 539, 120), px('wave', 540, 120)])
  ok(near(edge[0], red) && near(edge[1], blue), `граница точно на x=540, резкая и без полупрозрачного шва: ${JSON.stringify(edge)}`)
  await h.fxSet(id, 'cells', fx, { lines: 1, lineWidth: 2 })
  await h.snap('grid')
  const line = await Promise.all([808, 809, 810, 811].map(x => px('grid', x, 120)))
  ok(near(line[0], blue) && near(line[1], [255, 255, 255, 255]) && near(line[2], [255, 255, 255, 255]) && near(line[3], blue), `вертикаль x=810 толщиной ровно 2 px: ${JSON.stringify(line)}`)
  const row = await Promise.all([238, 239, 240, 241].map(y => px('grid', 900, y)))
  ok(near(row[0], blue) && near(row[1], [255, 255, 255, 255]) && near(row[2], [255, 255, 255, 255]) && near(row[3], blue), `горизонталь y=240 толщиной ровно 2 px: ${JSON.stringify(row)}`)
  const border = await Promise.all([px('grid', 900, 0), px('grid', 900, 719), px('grid', 1079, 120)])
  ok(border.every(p => near(p, blue)), 'сверху, снизу и справа нет посторонних полос внешней рамки')
  await h.fxSet(id, 'cells', fx, { lines: 0, order: 0, p: 0.5 })
  await h.snap('random')
  const random = await matrix('random')
  ok(!random.split.length && random.pattern.includes('r') && random.pattern.includes('b'), `случайный порядок сохраняет все клетки целыми: ${random.pattern}`)
  await h.fxSet(id, 'cells', fx, { levels: 1 })
  await h.snap('mixed')
  ok(!(await matrix('mixed', 8, 6)).split.length, 'поделённые клетки также совпадают с целыми половинами сетки')

  section('Спираль, центр и строки: известный порядок клеток')
  await h.fxSet(id, 'cells', fx, { order: 5, p: 0.25, levels: 0 })
  await h.snap('spiral')
  ok((await matrix('spiral')).pattern === 'bbbbrrrbbbbb', 'спираль из центра: первые три клетки (2,1), (1,1), (0,1)')
  await h.fxSet(id, 'cells', fx, { p: 0.75 })
  await h.snap('spiral-late')
  ok((await matrix('spiral-late')).pattern === 'bbbrrrrrrrrr', 'спираль продолжается непрерывно по периметру, осталось три клетки сверху')
  await h.fxSet(id, 'cells', fx, { order: 2, p: 0.3 })
  await h.snap('center')
  ok((await matrix('center')).pattern === 'bbbbbrrbbbbb', '«Из центра»: исчезли только две центральные клетки')
  await h.fxSet(id, 'cells', fx, { order: 3 })
  await h.snap('inward')
  ok((await matrix('inward')).pattern === 'rbbrrbbrrbbr', '«К центру»: первыми исчезают крайние колонки')
  await h.fxSet(id, 'cells', fx, { order: 4, p: 0.5 })
  await h.snap('rows')
  ok((await matrix('rows')).pattern === 'rrrrrrrrbbbb', '«Рядами»: исчезли ровно две полные строки')

  section('0,5 секунды на весь переход и ручные ключи')
  await h.fxSet(id, 'cells', fx, { auto: 1, duration: 0.5, order: 0 })
  await h.snap('before', 43)
  await h.same('blue', 'before', 'двухсекундный клип сохраняется до последней половины секунды')
  await h.snap('auto-half', 50)
  await h.snap('auto-last', 59)
  const last = await matrix('auto-last')
  ok(last.pattern === 'rrrrrrrrrrrr', 'последний кадр: исчезли все 12 клеток')
  await h.fxSet(id, 'cells', fx, { auto: 0, p: 0.4 })
  await h.snap('manual-half', 50)
  await h.same('auto-half', 'manual-half', '6 из 15 интервалов полусекундного перехода дают ход 40%')
  await h.keys(id, `fx:cells:${fx}.p`, [[0, 0], [30, 1]])
  await h.snap('keys', 12)
  await h.same('manual-half', 'keys', 'линейные ключи хода: кадр 12 из 30 точно даёт 40%')
  await h.fxSet(id, 'cells', fx, { auto: 1, dir: 1, p: 0 })
  await h.snap('appear-start', 0)
  await h.snap('appear-end', 15)
  ok((await matrix('appear-start')).pattern === 'rrrrrrrrrrrr' && (await h.diff('blue', 'appear-end')).count === 0, 'появление: пустой первый кадр, весь слой ровно через 0,5 с')
  await h.ev(() => window.__editor.getState().setProject({ fps: 60 }))
  await h.fxSet(id, 'cells', fx, { dir: 0 })
  await h.snap('sixty', 101)
  await h.same('manual-half', 'sixty', 'при 60 кадрах/с длительность остаётся 0,5 с: 12 из 30 интервалов дают 40%')

  section('Настоящий выбор пресета и одна отмена')
  await h.select(id)
  await h.wait(350)
  const preset = h.page.locator(`[data-fx-preset="${fx}"]`)
  await preset.selectOption({ label: 'С сеткой' })
  await h.wait(350)
  await preset.selectOption({ label: 'Крупные' })
  const clip = await h.clip(id), path = `fx:cells:${fx}.lines`
  ok(clip.props[path].v === 0 && clip.props[`fx:cells:${fx}.flash`].v === 0, 'после «С сеткой → Крупные» выключены и сетка, и вспышки')
  await h.undo()
  ok((await h.clip(id)).props[path].v === 0.7, 'одна отмена возвращает весь предыдущий пресет')
  const card = h.page.locator(`[data-effect="${fx}"]`)
  ok(await card.getByText('Длительность', { exact: true }).isVisible() && await card.getByText('Длина жизни клетки', { exact: true }).count() === 0, 'в карточке общая длительность, настройки жизни отдельной клетки нет')

  section('Фотография, девять видов, экспорт и сохранение')
  await h.reset([1080, 720], 30)
  const dark = await h.shape([0.06, 0.075, 0.105, 1], [1080, 720])
  await h.patch(dark, { duration: 0.6 })
  await h.snap('photo-lower', 9)
  const photo = await h.photo()
  await h.patch(photo, { start: 0, duration: 0.6 })
  await h.ev((id) => {
    const S = window.__editor.getState(), c = S.clips.find(c => c.id === id), a = S.assets[c.assetId], P = S.project
    const scale = Math.max(P.width / a.width, P.height / a.height) / Math.min(P.width / a.width, P.height / a.height)
    window.__keys.writeProp(id, 'scale', [scale, scale, 1])
  }, photo)
  const photoFx = await h.fx(photo, 'cells', { size: 270 })
  await h.snap('photo-tiles', 9)
  await h.ev(() => window.__editor.getState().setProject({ quality: 2 }))
  await h.snap('photo-hi', 9)
  await h.ev(() => window.__editor.getState().setProject({ quality: 1 }))
  await h.set(photo, 'position', [620, 360, 0])
  await h.snap('photo-moved', 9)
  await h.set(photo, 'position', [540, 360, 0])
  const fitted = await h.ev(() => {
    const lower = window.__snaps['photo-lower']
    return ['photo-tiles', 'photo-hi', 'photo-moved'].map(name => {
      const { data, W, H } = window.__snaps[name]
      let split = 0
      const pattern = []
      for (let y = 0; y < 2; y++) for (let x = 0; x < 3; x++) {
        const samples = []
        for (const dy of [0.05, 0.5, 0.95]) for (const dx of [0.05, 0.5, 0.95]) {
          const nx = (x + dx) / 3, ny = (y + dy) / 2
          const i = ((H - 1 - Math.floor(ny * H)) * W + Math.floor(nx * W)) * 4
          const j = ((lower.H - 1 - Math.floor(ny * lower.H)) * lower.W + Math.floor(nx * lower.W)) * 4
          samples.push([0, 1, 2].every(c => Math.abs(data[i + c] - lower.data[j + c]) <= 1))
        }
        if (new Set(samples).size > 1) split++
        pattern.push(samples[4])
      }
      return { split, pattern: pattern.map(v => v ? 'r' : 'b').join(''), removed: pattern.filter(Boolean).length }
    })
  })
  ok(fitted[0].split === 0 && fitted[0].removed > 0 && fitted[0].removed < 6, `после «Заполнить» сетка 3×2 совпадает с кадром, крайние клетки целые: ${JSON.stringify(fitted[0])}`)
  ok(fitted[1].split === 0 && fitted[1].pattern === fitted[0].pattern, 'при удвоенном качестве те же целые клетки на тех же местах')
  ok(fitted[2].split === 0 && fitted[2].pattern === fitted[0].pattern, 'сдвиг фотографии сбрасывает кэш сетки: видимые клетки по-прежнему целые')
  await h.png('v2-cells-photo', 9)
  await h.fxSet(photo, 'cells', photoFx, { lines: 0.7 })
  await h.png('v2-cells-grid', 9)
  const def = await h.fxDef('cells'), different = []
  for (const [i, look] of def.presets.entries()) {
    await h.ev(({ id, fx, i }) => window.__effects.applyFxPreset(id, fx, i), { id: photo, fx: photoFx, i })
    await h.snap(`look${i}`, 9)
    if (i) different.push((await h.diff(`look${i - 1}`, `look${i}`)).count > 0)
  }
  ok(def.presets.length === 9 && different.every(Boolean), 'все девять видов отличаются на настоящей фотографии')
  await h.fxSet(photo, 'cells', photoFx, { order: 5, flash: 0, size: 135, lines: 0 })
  await h.stable(9)
  await h.select(photo)
  await h.ev(() => window.__playback.seek(9 / 30))
  await h.wait(350)
  await h.page.locator(`[data-effect="${photoFx}"]`).scrollIntoViewIfNeeded()
  await h.shot('v2-cells-panel')
  const exported = await h.ev(async () => {
    const proto = Object.getPrototypeOf(window.__comp), original = proto.render
    const state = window.__editor.getState(), frames = [0, 9, 17], captured = new Map()
    proto.render = function(sc) {
      const result = original.call(this, sc), n = Math.round(sc.time * state.project.fps)
      if (this !== window.__comp && frames.includes(n)) {
        const gl = this.gl, pixels = new Uint8Array(sc.W * sc.H * 4)
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
        this.three.resetState()
        captured.set(n, pixels)
      }
      return result
    }
    try {
      await window.__exporter.startExport({ project: state.project, clips: state.clips, assets: state.assets, subjects: state.subjects, format: 'mp4', quality: 'max', onProgress: () => {} }).promise
    } finally { proto.render = original }
    let changed = 0
    for (const n of frames) {
      const a = captured.get(n), b = (await window.__frame.framePixels(n)).data
      if (!a || a.length !== b.length) return { count: captured.size, changed: -1 }
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) changed++
    }
    return { count: captured.size, changed }
  })
  ok(exported.count === 3 && exported.changed === 0, `начало, середина и конец в экспорте совпадают с превью до байта: ${JSON.stringify(exported)}`)
  await h.reloadKeeps(9)
})
