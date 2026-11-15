// C1: смысл подсветки, маршрут к панели, видимая живая кисть и чистая альфа.
import path from 'node:path'
import { open, importFile, FIX, OUT, hookPng, ok, section, finish } from './lib.mjs'
const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const bytes = () => ev(() => {
  const s = window.__editor.getState(), sub = s.subjects.find(x => x.id === s.cut.subjectId)
  return [...(window.__masks.subjectMask({ ...sub, detail: false }, 0) ?? [])]
})
const overlay = () => ev(async () => {
  const c = document.querySelector('[data-cut-overlay]'), data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
  const previous = window.__c1Ov
  window.__c1Ov = data.slice()
  let max = 0
  if (previous?.length === data.length) for (let i = 0; i < data.length; i++) if (data[i] !== previous[i]) {
    max = Math.max(max, Math.abs(data[i] - previous[i]))
  }
  let empty = true
  for (let i = 3; i < data.length; i += 4) if (data[i]) { empty = false; break }
  return { empty, max, width: c.width, height: c.height, digest: [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map(v => v.toString(16).padStart(2, '0')).join('') }
})
try {
  section('Альфа: уверенность не становится прозрачностью')
  const math = await ev(async () => {
    const { cutAlpha } = await import('/src/lib/cutAlpha.ts')
    const { logitsToGrid } = await import('/src/workers/compose.ts')
    const solid = cutAlpha(new Float32Array(16).fill(.01), 4, 31, 31)
    const empty = cutAlpha(new Float32Array(16).fill(-.01), 4, 31, 31)
    const plane = Float32Array.from({ length: 16 }, (_, i) => i % 4 - 1.5)
    const edge = cutAlpha(plane, 4, 31, 31)
    const expected = edge.every((v, i) => v === (i % 31 < 15 ? 0 : i % 31 === 15 ? 128 : 255))
    const detail = new Float32Array(64).fill(2); detail[27] = -2; detail[28] = -2; detail[35] = -2; detail[36] = -2; detail[0] = -2
    const kept = cutAlpha(detail, 8, 8, 8)
    const noise = Float32Array.from({ length: 256 }, (_, i) => Math.sin(i * 531.7) * 4)
    const a = cutAlpha(noise, 16, 79, 57), b = logitsToGrid(noise, 16, 79, 57)
    return { solid: solid.every(a => a === 255), empty: empty.every(a => a === 0), expected, details: kept[27] === 0 && kept[0] < 128 && kept[26] === 255, signs: a.every((v, i) => (v >= 128) === (b[i] >= 128)) }
  })
  ok(math.solid && math.empty, 'слабые равномерные logits: объект 255, фон 0')
  ok(math.expected, 'плоская граница: только один промежуточный пиксель 128, остальные 0/255')
  ok(math.details, 'реальный маленький просвет и край сохранены')
  ok(math.signs, 'сглаживание сохраняет нулевой контур logits на 4503 пикселях')

  const topology = await ev(async () => {
    const { cleanCutLogits } = await import('/src/lib/cutTopology.ts')
    const size = 64, input = new Float32Array(size * size).fill(-8)
    for (let y = 20; y < 44; y++) for (let x = 20; x < 44; x++) input[y * size + x] = 4
    // Тонкая связанная диагональ, настоящий просвет и открытая щель.
    for (let i = 8; i < 20; i++) input[i * size + i] = 4
    input[28 * size + 28] = -8
    input[30 * size + 30] = -.2
    for (let y = 0; y < 31; y++) input[y * size + 33] = -.2
    // Слабый оторванный мусор, уверенная тонкая деталь и второй крупный фрагмент.
    for (let y = 50; y < 52; y++) for (let x = 3; x < 13; x++) input[y * size + x] = .4
    input[55 * size + 3] = 4
    for (let y = 50; y < 55; y++) for (let x = 40; x < 48; x++) input[y * size + x] = .4
    const cleaned = cleanCutLogits(input, size)
    const protectedMask = cleanCutLogits(input, size, [{ x: 3.5 / size, y: 50.5 / size, label: 1 }, { x: 30.5 / size, y: 30.5 / size, label: 0 }])
    return {
      noise: cleaned[50 * size + 3] < 0 && cleaned[30 * size + 30] > 0,
      details: cleaned[55 * size + 3] === 4 && cleaned[8 * size + 8] === 4 && cleaned[28 * size + 28] === -8,
      gap: cleaned[30 * size + 33] === -.2 || Math.abs(cleaned[30 * size + 33] + .2) < 1e-7,
      fragment: cleaned[50 * size + 40] > 0,
      clicks: protectedMask[50 * size + 3] > 0 && protectedMask[30 * size + 30] < 0,
      immutable: input[50 * size + 3] > 0 && input[30 * size + 30] < 0,
    }
  })
  ok(topology.noise, 'очистка удаляет слабый оторванный мусор и случайную микродырку')
  ok(topology.details && topology.gap && topology.fragment, 'очистка сохраняет тонкую диагональ, уверенные детали, просвет, открытую щель и крупный фрагмент')
  ok(topology.clicks && topology.immutable, 'явные плюс/минус защищены от очистки, исходные logits не меняются')

  const correction = await ev(async () => {
    const { refineCutMask } = await import('/src/lib/cutRefine.ts')
    const { correctedCutAlpha } = await import('/src/lib/cutAlpha.ts')
    const empty = new Uint8Array(64), proposed = empty.slice()
    for (let y = 2; y < 6; y++) for (let x = 2; x < 6; x++) proposed[y * 8 + x] = 220
    const added = refineCutMask(empty, proposed, 8, 8, { x: 3.5 / 8, y: 3.5 / 8, label: 1 }, 0, Infinity)
    const native = new Uint8Array(256)
    for (let y = 2; y < 8; y++) for (let x = 2; x < 8; x++) native[y * 16 + x] = x === 2 || x === 7 || y === 2 || y === 7 ? 64 : 255
    native[13 * 16 + 13] = 96 // намеренная мягкая кисть далеко от поправки
    const accepted = native.slice()
    for (let y = 3; y < 7; y++) for (let x = 3; x < 7; x++) accepted[y * 16 + x] = 0
    const removed = correctedCutAlpha(native, native, accepted, 16, 16, false)
    let residual = 0
    for (let y = 2; y < 8; y++) for (let x = 2; x < 8; x++) residual += removed[y * 16 + x]
    return { empty: added.every((v, i) => v === proposed[i]), residual, brush: removed[13 * 16 + 13] === 96, monotonic: removed.every((v, i) => v <= native[i]) }
  })
  ok(correction.empty, 'после полного стирания плюс снова добавляет весь выбранный компонент')
  ok(correction.residual === 0 && correction.brush && correction.monotonic, 'после удаления нет старого полупрозрачного контура; удалённая мягкая кисть сохраняется до байта')

  section('Исходник, наведение, подтверждение и панель')
  await importFile(page, path.join(FIX, 'cut/car-shadow-00000.jpg'), 1)
  await page.getByRole('button', { name: 'Вырезать объект', exact: true }).click()
  await page.waitForFunction(() => !!window.__cutSelect)
  const r = await page.locator('[data-cut-preview]').boundingBox()
  const at = (x, y, steps = 1) => page.mouse.move(r.x + x * r.width, r.y + y * r.height, { steps })
  await page.keyboard.down('Alt'); await at(.05, .05); await page.mouse.down(); await page.mouse.up(); await page.keyboard.up('Alt')
  ok(await ev(() => !window.__cutSelect.useCutSelect.getState().preview && window.__editor.getState().subjects[0].anchor === -1), '⌥ на пустом объекте ничего не выбирает')
  await at(.666, .37)
  await page.waitForFunction(() => !!window.__cutSelect.useCutSelect.getState().preview, null, { timeout: 120000 })
  const hovered = await overlay()
  const previewBefore = await ev(() => { const p = window.__cutSelect.useCutSelect.getState().preview; return [...p.variants[p.index].pixels] })
  ok(!hovered.empty, 'наведение показывает объект')
  await page.mouse.down(); await page.mouse.up()
  await page.waitForFunction(() => window.__editor.getState().subjects[0].keyframes[0]?.result)
  await page.waitForTimeout(100)
  const saved = await bytes(), highlighted = await overlay()
  // putImageData → drawImage хранит premultiplied RGBA8: повторная загрузка даёт округление ±1. Сама маска обязана совпасть до байта.
  ok(saved.length === previewBefore.length && saved.every((v, i) => v === previewBefore[i]) && highlighted.width === hovered.width && highlighted.height === hovered.height && highlighted.max <= 1, `после клика та же маска до байта и та же подсветка ±1 RGBA8: max=${highlighted.max}`)
  const bg = await ev(() => {
    const c = document.querySelector('[data-cut-overlay]'), ctx = c.getContext('2d')
    return ctx.getImageData(Math.floor(c.width * .05), Math.floor(c.height * .05), 1, 1).data[3]
  })
  ok(bg === 0, 'фон не окрашен цветом объекта')
  await at(.1, .2, 12); await at(.8, .12, 12); await at(.95, .8, 12)
  await page.getByRole('button', { name: 'Убрать фон', exact: true }).hover()
  await page.waitForTimeout(150)
  const routed = await overlay(), afterRoute = await bytes()
  ok(routed.digest === highlighted.digest, 'маршрут через другие объекты к кнопкам не подменяет показанный выбор')
  ok(afterRoute.length === saved.length && afterRoute.every((v, i) => v === saved[i]), 'маршрут не меняет сохранённую маску')
  await shot('v2-c1-stable-selected')
  for (const [key, name] of [['Digit2', 'cutout'], ['Digit3', 'matte'], ['Digit4', 'original']]) {
    await page.keyboard.press(key); await page.waitForTimeout(80)
    ok((await overlay()).empty, `${name}: цветная подсветка не закрывает результат`)
    await shot(`v2-c1-clean-${name}`)
  }
  const clean = await ev(() => {
    const s = window.__editor.getState(), sub = s.subjects[0], a = window.__masks.subjectMask({ ...sub, detail: false }, 0), { w, h } = window.__masks.dims(sub.id)
    let haze = 0, solid = 0, clear = 0
    for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
      const i = y * w + x, sign = a[i] >= 128
      if (a[i] === 255) solid++
      if (a[i] === 0) clear++
      if (a[i] > 0 && a[i] < 255) {
        let boundary = false
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if ((a[i + dy * w + dx] >= 128) !== sign) boundary = true
        if (!boundary) haze++
      }
    }
    return { haze, solid, clear }
  })
  ok(clean.haze === 0 && clean.solid > 10000 && clean.clear > 10000, `нет дымки вдали от контура: ${JSON.stringify(clean)}`)

  section('Кисть до нажатия, в процессе и при изменении размера')
  await page.keyboard.press('Digit1'); await page.keyboard.press('KeyB'); await page.locator('[data-cut-brush-mode]').getByRole('button', { name: 'Точно', exact: true }).click(); await at(.15, .15)
  ok(await page.locator('[data-cut-brush]').count() === 1, 'B показывает круг ещё до нажатия')
  const radius = Number(await page.locator('[data-cut-brush-outer]').getAttribute('r'))
  ok(Math.abs(radius - 20 / 854 * r.width) < .01, 'диаметр круга соответствует 40 исходным пикселям при вписывании')
  await page.keyboard.press('BracketRight')
  const larger = Number(await page.locator('[data-cut-brush-outer]').getAttribute('r'))
  ok(Math.abs(larger / radius - 45 / 40) < 1e-6, '] немедленно увеличивает видимый круг')
  await page.keyboard.press('BracketLeft')
  await page.keyboard.down('Meta'); await page.mouse.wheel(0, -200); await page.keyboard.up('Meta')
  const zr = await page.locator('[data-cut-preview]').boundingBox()
  ok(Math.abs((radius * 2 * zr.width / r.width) - 40 / 854 * zr.width) < .02, 'при увеличении круг растёт вместе с исходником')
  await page.keyboard.down('Meta'); await page.mouse.wheel(0, 200); await page.keyboard.up('Meta')
  const slider = page.getByRole('slider', { name: /Мягкость/ }), sr = await slider.boundingBox()
  await page.mouse.click(sr.x + sr.width * .6, sr.y + sr.height / 2)
  const soft = Number(await slider.inputValue())
  await at(.12, .15)
  await page.waitForFunction(() => !!document.querySelector('[data-cut-brush-inner]'))
  const inner = Number(await page.locator('[data-cut-brush-inner]').getAttribute('r'))
  ok(Math.abs(inner / radius - (1 - soft)) < 1e-6, 'внутренний пунктир соответствует установленной мягкости')
  await shot('v2-c1-soft-cursor')
  const before = await overlay(), base = await bytes()
  await page.mouse.down(); await at(.22, .15, 8)
  const live = await overlay(), during = await bytes()
  ok(live.digest !== before.digest && during.every((v, i) => v === base[i]), 'мазок виден при зажатой кнопке, проект ждёт отпускания')
  ok(await page.locator('[data-cut-brush]').count() === 1, 'круг остаётся видимым во время мазка')
  await shot('v2-c1-live-brush')
  await page.mouse.up()
  const painted = await bytes()
  ok(painted.some((v, i) => v > base[i]), 'отпускание сохраняет дорисованный участок')
  await page.keyboard.down('Alt')
  await page.waitForFunction(() => document.querySelector('[data-cut-brush]')?.getAttribute('data-erase') === 'true')
  ok(await page.locator('[data-cut-brush]').getAttribute('data-erase') === 'true', '⌥ меняет знак круга на стирание')
  await page.mouse.down(); await at(.12, .15, 8); await shot('v2-c1-live-erase'); await page.mouse.up(); await page.keyboard.up('Alt')
  const erased = await bytes()
  ok(erased.some((v, i) => v < painted[i]), 'видимый ⌥-мазок стирает')
  await page.keyboard.press('Meta+z')
  ok((await bytes()).every((v, i) => v === painted[i]), 'отмена стирания возвращает байты')
  await at(-.05, .2)
  ok(await page.locator('[data-cut-brush]').count() === 0, 'вне холста круг скрывается')
  await at(.12, .2)
  ok(await page.locator('[data-cut-brush]').count() === 1, 'возвращение на холст возвращает круг')
  await page.keyboard.press('KeyV')
  ok(await page.locator('[data-cut-brush]').count() === 0, 'V убирает круг кисти')
  // C2: на пустом объекте B открывает «Объект»; здесь нужен точный мазок вторым цветом.
  await page.keyboard.press('KeyN'); await page.keyboard.press('KeyB'); await page.locator('[data-cut-brush-mode]').getByRole('button', { name: 'Точно', exact: true }).click(); await at(.9, .15); await page.mouse.down(); await page.mouse.up()
  await page.mouse.move(r.x - 5, r.y)
  const colors = await ev(() => {
    const c = document.querySelector('[data-cut-overlay]'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    // Canvas хранит premultiplied RGBA8: после чтения возможна погрешность округления ±1.
    let pink = 0, cyan = 0
    for (let i = 0; i < d.length; i += 4) {
      if (Math.abs(d[i] - 255) <= 1 && Math.abs(d[i + 1] - 77) <= 1 && Math.abs(d[i + 2] - 109) <= 1 && d[i + 3] > 0) pink++
      if (Math.abs(d[i] - 76) <= 1 && Math.abs(d[i + 1] - 201) <= 1 && Math.abs(d[i + 2] - 240) <= 1 && d[i + 3] > 0) cyan++
    }
    return { pink, cyan }
  })
  ok(colors.pink > 1000 && colors.cyan > 50, `оба объекта одновременно подсвечены разными цветами: ${JSON.stringify(colors)}`)
  await shot('v2-c1-two-colors')
  await ev(() => window.__editor.setState(s => ({ subjects: s.subjects.map(x => ({ ...x, detail: false })) })))
  await page.getByRole('button', { name: 'Убрать фон', exact: true }).click()
  ok(await page.locator('[data-cut-preview]').count() === 0 && await ev(() => !!window.__editor.getState().clips[0].cutout), 'цельный сценарий заканчивается применённым вырезом')
  await ev(() => {
    const S = window.__editor, c = S.getState().clips[0]
    S.getState().setProject({ width: 854, height: 480, fps: 30, quality: 1, fpsAuto: false, background: 'transparent', motionBlur: false, trailFrames: 0 })
    S.setState(s => ({ clips: s.clips.map(x => x.id === c.id ? { ...x, start: 0, duration: .2, props: { ...x.props, scale: { v: [1, 1, 1], keys: [] }, position: { v: [427, 240, 0], keys: [] } }, cutout: { ...x.cutout, matte: { ...x.cutout.matte, temporal: 0, refine: false, black: 0, white: 1, feather: 0, choke: 0, decontaminate: 0 } } } : x) }))
  })
  const alphaError = await ev(async () => {
    const s = window.__editor.getState(), union = window.__masks.union(s.subjects, 0), { data, W, H } = await window.__frame.framePixels(0)
    let max = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) max = Math.max(max, Math.abs(data[((H - 1 - y) * W + x) * 4 + 3] - union.data[y * W + x]))
    return max
  })
  ok(alphaError <= 1, `после применения альфа равна маске ±1 RGBA8 на всём кадре: ${alphaError}`)
  await hookPng(page, 0, path.join(OUT, 'v2-c1-native-alpha.png'))
  const exportError = await ev(async () => {
    const s = window.__editor.getState(), proto = Object.getPrototypeOf(window.__comp), render = proto.render
    let actual
    proto.render = function (scene) {
      const out = render.call(this, scene)
      if (scene.time < .01 && this !== window.__comp) {
        this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null)
        actual = new Uint8Array(scene.W * scene.H * 4)
        this.gl.readPixels(0, 0, scene.W, scene.H, this.gl.RGBA, this.gl.UNSIGNED_BYTE, actual)
        this.three.resetState()
      }
      return out
    }
    try { await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'webm', quality: 'max', onProgress: () => {} }).promise }
    finally { proto.render = render }
    const expected = (await window.__frame.framePixels(0)).data
    if (!actual || actual.length !== expected.length) return Infinity
    let max = 0
    for (let i = 0; i < expected.length; i++) max = Math.max(max, Math.abs(expected[i] - actual[i]))
    return max
  })
  ok(exportError === 0, `экспорт до кодирования совпадает с превью до байта: ${exportError}`)
  for (const [color, name] of [['#ffffff', 'white'], ['#111111', 'dark'], ['#00ff00', 'green']]) {
    await ev(color => window.__editor.getState().setProject({ background: color }), color)
    await hookPng(page, 0, path.join(OUT, `v2-c1-applied-${name}.png`))
  }
  await shot('v2-c1-visible-applied')
  ok(errors.length === 0, `нет ошибок консоли: ${errors.join(' | ')}`)
} catch (error) { await shot('v2-c1-visible-failure'); throw error }
finally { await app.close(); finish() }
