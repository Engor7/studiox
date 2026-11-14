// A5: настоящая мышь, история, временный кадр холста и локальные области ASCII.
import path from 'node:path'
import { finish, hookPng, importFile, ok, open, OUT, section } from './lib.mjs'
import { asciiPhoto, rocketFixture } from './ascii-fixtures.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 330) => page.waitForTimeout(ms)
const fp = (fx, key) => `fx:ascii:${fx}.${key}`
const reset = () => ev(() => {
  window.__editor.setState({ clips: [], subjects: [], rowView: {}, sectionOpen: {}, selection: [], keySelection: new Set(), graphOpen: false, graphFocus: null, range: null, fxPreview: null, playing: false, maskSel: null, fxEdit: null })
  window.__editor.getState().setProject({ width: 640, height: 360, fps: 30, quality: 1, background: '#000000', motionBlur: false })
  window.__playback.seek(0)
})
const photo = async (file = asciiPhoto()) => {
  await reset(); await importFile(page, file, 1)
  return ev(() => {
    const S = window.__editor, id = S.getState().clips[0].id
    S.getState().updateClip(id, { duration: 2 })
    return { id, fx: window.__effects.addEffect(id, 'ascii') }
  })
}
const prop = (id, path, v, keys = []) => ev(({ id, path, v, keys }) => {
  const s = window.__editor.getState(), c = s.clips.find(c => c.id === id)
  s.updateClip(id, { props: { ...c.props, [path]: { v, keys: keys.map(([f, v], i) => ({ id: `${path}-${i}`, f, v, ease: { kind: 'linear' } })) } } })
}, { id, path, v, keys })
const apply = (ids, index) => ev(async ({ ids, index }) => (await import('/src/lib/asciiPresets.ts')).applyAsciiPreset(ids.id, ids.fx, index), { ids, index })
const snap = (name, n = 0) => ev(async ({ name, n }) => {
  window.__a5frames ??= {}; window.__a5frames[name] = await window.__frame.framePixels(n)
}, { name, n })
const diff = (a, b, region = 'all') => ev(({ a, b, region }) => {
  const A = window.__a5frames[a], B = window.__a5frames[b]
  let cnt = 0, max = 0, sum = 0, n = 0
  for (let y = 0; y < A.H; y++) for (let x = 0; x < A.W; x++) {
    const dx = (x + 0.5 - A.W / 2) / 80, dy = (y + 0.5 - A.H / 2) / 60
    const inside = region === 'outside' ? dx * dx + dy * dy > 1.1 : region === 'center' ? Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 : region === 'outer-rect' ? Math.abs(dx) > 1.1 || Math.abs(dy) > 1.1 : region === 'outside-foreground' ? x < 468 || x > 532 || y < 158 || y > 202 : true
    if (!inside) continue
    for (let k = 0; k < 3; k++) { const i = ((A.H - 1 - y) * A.W + x) * 4 + k, d = Math.abs(A.data[i] - B.data[i]); cnt += d > 0; max = Math.max(max, d); sum += d; n++ }
  }
  return { cnt, max, mean: sum / n }
}, { a, b, region })
const doc = () => ev(() => JSON.stringify(window.__editor.getState().clips))
const stageHash = () => ev(() => new Promise((resolve, reject) => {
  const comp = window.__comp
  const timer = setTimeout(() => { delete comp.render; reject(new Error('холст не перерисовался')) }, 4000)
  comp.render = function (sc) {
    const r = Object.getPrototypeOf(comp).render.call(this, sc)
    delete comp.render; clearTimeout(timer)
    const gl = this.gl, data = new Uint8Array(sc.W * sc.H * 4)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, data); this.three.resetState()
    crypto.subtle.digest('SHA-256', data).then(h => resolve([...new Uint8Array(h)].join(',')))
    return r
  }
  window.__editor.setState(s => ({ showGuides: !s.showGuides }))
  window.__editor.setState(s => ({ showGuides: !s.showGuides }))
}))
const captureExport = frames => ev(async frames => {
  const proto = Object.getPrototypeOf(window.__comp), orig = proto.render, fps = window.__editor.getState().project.fps, got = new Map()
  proto.render = function (sc) {
    const r = orig.call(this, sc), n = Math.round(sc.time * fps)
    if (this !== window.__comp && frames.includes(n) && sc.supersample !== undefined) {
      const gl = this.gl, data = new Uint8Array(sc.W * sc.H * 4)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, data); this.three.resetState(); got.set(n, data)
    }
    return r
  }
  try { const s = window.__editor.getState(); await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', supersample: false, onProgress: () => {} }).promise } finally { proto.render = orig }
  const out = []
  for (const n of frames) { const a = got.get(n), b = (await window.__frame.framePixels(n)).data; out.push(!!a && a.every((v, i) => v === b[i])) }
  return out
}, frames)

try {
  section('Каждый пресет: все параметры, данные, подсветка и одна отмена')
  let ids = await photo()
  await prop(ids.id, fp(ids.fx, 'gamma'), 1.3)
  await prop(ids.id, fp(ids.fx, 'mX'), 7)
  await ev(() => window.__history.resetHistory())
  const presets = await ev(async () => (await import('/src/render/effects/ascii/presets.ts')).ASCII_PRESETS)
  const baseline = await doc(); await snap('before')
  const undoChecks = [], changedChecks = []
  for (const [index, p] of presets.entries()) {
    const btn = page.locator(`[data-ascii-preset="${p.id}"]`)
    await btn.click(); await page.mouse.move(600, 90); await wait(50)
    const match = await ev(({ ids, p }) => {
      const c = window.__editor.getState().clips.find(c => c.id === ids.id), e = c.effects.find(e => e.id === ids.fx)
      // Все параметры, кроме общего «Перехода»: пресет его нарочно не трогает (v2-fx-reveal)
      return Object.keys(p.values).length === window.__fx.EFFECTS.find(e => e.type === 'ascii').params.filter(q => q.group !== 'Переход').length && Object.entries(p.values).every(([k, v]) => JSON.stringify(c.props[`fx:ascii:${ids.fx}.${k}`].v) === JSON.stringify(v) && c.props[`fx:ascii:${ids.fx}.${k}`].keys.length === 0) && JSON.stringify(e.data) === JSON.stringify(p.data) && e.data.particleVersion === 2
    }, { ids, p })
    ok(match && await btn.getAttribute('aria-pressed') === 'true', `${p.label}: точные значения, база и данные v2, выбранный подсвечен`)
    await prop(ids.id, fp(ids.fx, 'mix'), 0.731)
    changedChecks.push(await page.locator('[data-ascii-preset][aria-pressed="true"]').count() === 0)
    await ev(() => { window.__history.checkpoint(); window.__history.undo(); window.__history.undo() })
    await snap('undo')
    undoChecks.push(await doc() === baseline && (await diff('before', 'undo')).cnt === 0)
  }
  ok(undoChecks.every(Boolean) && changedChecks.every(Boolean), 'все 20 пресетов: одна отмена возвращает документ и кадр до байта, правка Силы снимает подсветку')

  section('Просмотр на холсте: несколько путей, свой набор символов, история и воспроизведение')
  await ev(() => window.__history.resetHistory())
  const oldStage = await stageHash(), oldDoc = await doc()
  await page.locator('[data-ascii-preset="gradient"]').hover(); await wait(120)
  const hovered = await stageHash()
  const transient = await ev(({ ids }) => {
    const s = window.__editor.getState(), p = s.fxPreview
    return !!p && Object.keys(p.values).length > 20 && p.data[ids.fx].ramp === ' .xXSO0#@' && !s.canUndo
  }, { ids })
  ok(transient && oldDoc === await doc() && hovered !== oldStage, 'наведение показывает параметры и data, документ и история прежние')
  await page.locator('[data-ascii-preset="gradient"]').click(); await page.mouse.move(600, 90)
  ok(await stageHash() === hovered, 'просмотр со своими символами до байта совпадает с применённым пресетом на настоящем холсте')
  await ev(() => window.__history.undo())
  await page.locator('[data-ascii-preset="rain"]').hover(); await page.mouse.move(600, 90)
  ok(await stageHash() === oldStage && oldDoc === await doc(), 'уход возвращает холст до байта и не добавляет отмену')
  const playStart = await ev(() => window.__editor.getState().time)
  await ev(() => window.__playback.play())
  // Первый Play с этапа13 асинхронно готовит часы; наведение проверяем во время движения.
  await page.waitForFunction(t => window.__editor.getState().playing && window.__editor.getState().time > t + .01, playStart, { timeout: 1500 })
  await page.locator('[data-ascii-preset="particles"]').hover(); await wait(180)
  const moving = await ev(() => ({ time: window.__editor.getState().time, playing: window.__editor.getState().playing }))
  await page.mouse.move(600, 90); await wait(180)
  const afterHover = await ev(() => ({ time: window.__editor.getState().time, playing: window.__editor.getState().playing }))
  ok(moving.playing && afterHover.playing && afterHover.time > moving.time, `воспроизведение продолжается во время и после наведения: ${JSON.stringify({ moving, afterHover })}`)
  await ev(() => { window.__playback.pause(); window.__playback.seek(0) })

  section('Стили, символы, сегменты и палитры настоящей мышью')
  const styles = []
  for (let style = 0; style < 12; style++) {
    await page.locator(`[data-ascii-style="${style}"]`).click()
    const groups = await page.locator('[data-ascii-group]').evaluateAll(es => es.map(e => e.dataset.asciiGroup))
    styles.push((await page.locator(`[data-ascii-style="${style}"]`).getAttribute('aria-pressed')) === 'true'
      && groups.includes('Частицы') === (style === 11) && groups.includes('Плитки') === (style === 10)
      && groups.includes('Контуры') === [0, 1, 2, 4].includes(style)
      && groups.includes('Движение') === (style !== 11))
    await page.locator('[data-ascii-card]').evaluate(el => { for (let p = el.parentElement; p; p = p.parentElement) if (p.scrollHeight > p.clientHeight && /(auto|scroll)/.test(getComputedStyle(p).overflowY)) { p.scrollTop += el.getBoundingClientRect().top - p.getBoundingClientRect().top - 12; break } })
    await shot(`v2-a5-style-${style}`)
  }
  ok(styles.every(Boolean), 'все 12 стилей выбираются мышью и показывают только свои группы')
  await page.locator('[data-ascii-style="4"]').click()
  await page.locator('[data-ascii-ramp]').fill(' .o@Ж'); await page.locator('[data-ascii-ramp]').blur()
  await snap('custom'); await page.locator('[data-ascii-ramp]').fill(' 01'); await page.locator('[data-ascii-ramp]').blur(); await snap('binary')
  ok((await diff('custom', 'binary')).cnt > 1000 && await ev(ids => window.__editor.getState().clips.find(c => c.id === ids.id).effects.find(e => e.id === ids.fx).data.particleVersion === 2, ids), 'свои символы применяются и сохраняют particleVersion=2')
  await apply(ids, 0)
  const colorGroup = page.locator('[data-ascii-group="Цвет"]')
  if (await colorGroup.locator('button').first().getAttribute('aria-expanded') === 'false') await colorGroup.locator('button').first().click()
  await colorGroup.locator('[data-ascii-segments="colorMode"] [data-ascii-option="0"]').click()
  const monoShown = await page.locator(`[data-prop="${fp(ids.fx, 'mono')}"]`).count() === 1
  await colorGroup.locator('[data-ascii-segments="colorMode"] [data-ascii-option="1"]').click()
  const boostShown = await page.locator(`[data-prop="${fp(ids.fx, 'boost')}"]`).count() === 1
  await colorGroup.locator('[data-ascii-segments="colorMode"] [data-ascii-option="2"]').click()
  for (let i = 0; i < 7; i++) await page.locator(`[data-ascii-palette="${i}"]`).click()
  for (let i = 0; i < 5; i++) await colorGroup.locator(`[data-ascii-segments="bgMode"] [data-ascii-option="${i}"]`).click()
  ok(monoShown && boostShown && await ev(ids => { const c = window.__editor.getState().clips.find(c => c.id === ids.id); return c.props[`fx:ascii:${ids.fx}.palette`].v === 6 && c.props[`fx:ascii:${ids.fx}.bgMode`].v === 4 }, ids), 'сегменты цвета/фона и все семь палитр работают мышью')
  await shot('v2-a5-palettes')

  section('Сохранение анимации при применении пресета')
  await prop(ids.id, fp(ids.fx, 'cols'), 130, [[0, 50], [30, 100]])
  await ev(() => window.__playback.seek(0.5))
  await apply(ids, 3)
  const keys = await ev(ids => window.__editor.getState().clips.find(c => c.id === ids.id).props[`fx:ascii:${ids.fx}.cols`].keys, ids)
  ok(keys.length === 3 && keys[0].f === 0 && keys[0].v === 50 && keys[1].f === 15 && keys[1].v === 150 && keys[2].f === 30 && keys[2].v === 100, 'пресет пишет ключ в кадр 15; прежние ключи в 0/30 сохранены')
  await ev(() => window.__playback.seek(0))

  section('Связанная виньетка: одна группа и сохранённая форма')
  const shapeSource = await ev(ids => window.__effects.addEffect(ids.id, 'gaussBlur'), ids)
  await prop(ids.id, `fx:gaussBlur:${shapeSource}.amount`, 0)
  await prop(ids.id, `fx:gaussBlur:${shapeSource}.vSize`, 0.42)
  await prop(ids.id, fp(ids.fx, 'vSize'), 1.27)
  await ev(({ ids, shapeSource }) => window.__effects.setVignetteLink(ids.id, ids.fx, shapeSource), { ids, shapeSource })
  await apply(ids, 18)
  const linkedCard = page.locator(`[data-effect="${ids.fx}"]`)
  const shapeGroup = linkedCard.locator('[data-ascii-group="Форма виньетки"]')
  if (await shapeGroup.locator('button').first().getAttribute('aria-expanded') === 'false') await shapeGroup.locator('button').first().click()
  const linked = await ev(({ ids, shapeSource }) => {
    const c = window.__editor.getState().clips.find(c => c.id === ids.id), e = c.effects.find(e => e.id === ids.fx)
    return e.vignetteFrom === shapeSource && c.props[`fx:ascii:${ids.fx}.vSize`].v === 1.27 && c.props[`fx:gaussBlur:${shapeSource}.vSize`].v === 0.42
  }, { ids, shapeSource })
  ok(linked && await linkedCard.locator('[data-vignette-link]').count() === 1 && await linkedCard.getByRole('button', { name: 'Форма виньетки', exact: true }).count() === 1, 'пресет сохраняет связанную и собственную формы; группа и список связи показаны ровно один раз')
  await shot('v2-a5-linked-vignette')

  section('Локальное применение')
  ids = await photo()
  await ev(ids => window.__effects.setEffectEnabled(ids.id, ids.fx, false), ids)
  const frameSource = path.join(OUT, 'v2-a5-source-frame.png')
  await hookPng(page, 0, frameSource)
  const localPhoto = () => photo(frameSource)
  ids = await localPhoto(); await apply(ids, 1)
  const mask = await ev(ids => window.__layerMasks.addMask(ids.id, 'ellipse', { w: 640, h: 360 }, ids.fx), ids)
  await prop(ids.id, `mask:${mask}.size`, [160, 120, 0]); await prop(ids.id, `mask:${mask}.feather`, 0)
  // Нейтральный проход сохраняет ту же подготовку SOURCE на сглаженном краю вписанного фото.
  const identity = await ev(ids => window.__effects.addEffect(ids.id, 'gaussBlur'), ids)
  await prop(ids.id, `fx:gaussBlur:${identity}.amount`, 0)
  await snap('masked'); await ev(ids => window.__effects.setEffectEnabled(ids.id, ids.fx, false), ids); await snap('original')
  const outside = await diff('masked', 'original', 'outside'), inner = await diff('masked', 'original', 'center')
  ok(outside.cnt === 0 && inner.cnt > 1000, `эллипс: снаружи кадр до байта, внутри символы (${JSON.stringify(outside)})`)
  await ev(ids => window.__effects.setEffectEnabled(ids.id, ids.fx, true), ids)
  await apply(ids, 17); await hookPng(page, 0, path.join(OUT, 'v2-a5-light-ellipse.png'))
  ids = await localPhoto(); await apply(ids, 18); await snap('vignette')
  await ev(ids => window.__effects.setEffectEnabled(ids.id, ids.fx, false), ids); await snap('original')
  ok((await diff('vignette', 'original', 'center')).cnt === 0 && (await diff('vignette', 'original', 'outer-rect')).cnt > 1000, 'По краям: центр прежний до байта, края обработаны')
  await ev(ids => { window.__effects.setEffectEnabled(ids.id, ids.fx, true); window.__effects.setFxEdit(ids.id, ids.fx) }, ids)
  await shot('v2-a5-vignette-canvas')
  ids = await localPhoto(); await apply(ids, 17); await snap('light')
  await ev(ids => window.__effects.setEffectEnabled(ids.id, ids.fx, false), ids); await snap('original')
  const light = await diff('light', 'original')
  // Налёт 25%, затухающий в тенях: менее 4 уровней на канал в среднем (1,6% диапазона).
  ok(light.mean > 0.01 && light.mean < 4, `Лёгкий налёт сохраняет фотографию: средняя разница ${light.mean.toFixed(3)}/255 < 4`)

  // Поля фотографии уже в PNG кадра 640×360: одинаковые сетка и непрозрачность
  // позволяют сравнить область, цель и окно до байта, включая исходные чёрные поля.
  ids = await localPhoto(); await apply(ids, 1)
  await ev(ids => window.__effects.setEffectEnabled(ids.id, ids.fx, false), ids); await snap('original')
  const adj = await ev(() => { const s = window.__editor.getState(), c = window.__project.newAdjustClip(s.project, 0, { duration: 2 }); s.addClip(c); return { id: c.id, fx: window.__effects.addEffect(c.id, 'ascii') } })
  await apply(adj, 1); await snap('frame-ascii')
  await ev(id => window.__layerMasks.setAdjustArea(id, true), adj.id)
  const area = await ev(id => window.__editor.getState().clips.find(c => c.id === id).masks.find(m => m.area).id, adj.id)
  await prop(adj.id, `mask:${area}.size`, [160, 120, 0]); await prop(adj.id, `mask:${area}.feather`, 0); await snap('area')
  ok((await diff('area', 'original', 'outer-rect')).cnt === 0 && (await diff('area', 'frame-ascii', 'center')).cnt === 0, 'корректирующий с областью: снаружи исходник, внутри тот же ASCII до байта')
  await ev(({ adj, ids }) => { const s = window.__editor.getState(), photo = s.clips.find(c => c.id === ids.id); s.updateClip(adj.id, { area: false, masks: [], scope: 'track', scopeTrack: photo.track }) }, { adj, ids })
  await snap('target')
  const foreground = await ev(({ ids }) => {
    const s = window.__editor.getState(), c = window.__project.newShapeClip(s.project, 0, { duration: 2 }, { position: [500, 180, 0], size: [60, 40, 0], fill: [0.2, 0.8, 0.4, 1], radius: 0, strokeWidth: 0 })
    s.setSelection([ids.id]); s.addClip(c)
    return c.id
  }, { ids })
  await snap('target-foreground')
  const targetPixel = await ev(() => { const f = window.__a5frames['target-foreground'], i = ((f.H - 1 - 180) * f.W + 500) * 4; return Array.from(f.data.slice(i, i + 3)) })
  ok((await diff('target', 'target-foreground', 'outside-foreground')).cnt === 0 && targetPixel.every((v, i) => Math.abs(v - [51, 204, 102][i]) <= 1), `корректирующий адресован фото: промежуточная фигура сохраняет RGB 51/204/102, остальное до байта (${targetPixel})`)
  await ev(id => window.__editor.getState().updateClip(id, { hidden: true }), foreground)
  await ev(id => window.__editor.getState().updateClip(id, { hidden: true }), adj.id)
  const windowIds = await ev(() => {
    const s = window.__editor.getState(), c = window.__project.newShapeClip(s.project, 0, { duration: 2, fxTarget: 'back' }, { size: [160, 120, 0], fill: [1, 1, 1, 0], strokeWidth: 0, radius: 0 })
    s.addClip(c); return { id: c.id, fx: window.__effects.addEffect(c.id, 'ascii') }
  })
  await apply(windowIds, 1); await snap('window')
  ok((await diff('window', 'original', 'outer-rect')).cnt === 0 && (await diff('window', 'target', 'center')).cnt === 0, 'фигура как окно: фон снаружи прежний, внутри тот же ASCII до байта')
  await hookPng(page, 0, path.join(OUT, 'v2-a5-backdrop-window.png'))

  section('Ключи Силы/Колонок, перезагрузка, экспорт и миниатюры')
  ids = await photo(); await apply(ids, 13)
  await prop(ids.id, fp(ids.fx, 'mix'), 0, [[0, 0], [30, 1]])
  await prop(ids.id, fp(ids.fx, 'cols'), 30, [[0, 30], [30, 180]])
  await snap('transition0', 0); await snap('transition15', 15); await snap('transition30', 30)
  await ev(ids => window.__effects.setEffectEnabled(ids.id, ids.fx, false), ids); await snap('original', 0)
  ok((await diff('transition0', 'original')).cnt === 0 && (await diff('transition15', 'transition30')).cnt > 1000, 'переход Силой/Колонками: начало тождественно, промежуточный кадр и конец различны')
  await ev(ids => window.__effects.setEffectEnabled(ids.id, ids.fx, true), ids)
  const exportChecks = []
  for (const index of [13, 4, 12]) { await apply(ids, index); exportChecks.push(...await captureExport([0, 15, 30])) }
  ok(exportChecks.every(Boolean), 'три пресета со своими символами, мерцанием и частицами: 9 кадров экспорта равны превью до байта')
  ids = await photo(); await apply(ids, 19); await ev(() => window.__playback.seek(0.5))
  const frameHash = () => ev(async () => [...new Uint8Array(await crypto.subtle.digest('SHA-256', (await window.__frame.framePixels(15)).data))].join(','))
  const saved = await frameHash()
  await ev(() => window.__persist.flush()); await page.reload(); await page.waitForFunction(() => window.__editor && window.__frame); await wait(600)
  ok(saved === await frameHash() && await ev(async ids => { const { asciiPresetIndex } = await import('/src/lib/asciiPresets.ts'); const s = window.__editor.getState(), c = s.clips.find(c => c.id === ids.id); return asciiPresetIndex(c, c.effects.find(e => e.id === ids.fx), s.time, s.project.fps) === 19 }, ids), 'перезагрузка сохраняет Рассыпание v2, все значения, подсветку и кадр до байта')
  const thumbs = []
  for (const p of presets) {
    const r = await page.request.get(`http://localhost:5174/ascii-presets/${p.id}.webp`)
    const bytes = await r.body()
    thumbs.push(r.headers()['content-type']?.startsWith('image/webp') && bytes.length > 100)
  }

  section('Снимки всех пресетов на фотографии, интерфейс и эталонная ракета')
  ids = await photo()
  await ev(() => window.__editor.getState().setProject({ width: 1280, height: 720 }))
  for (const [i, p] of presets.entries()) { await apply(ids, i); await hookPng(page, 30, path.join(OUT, `v2-a5-photo-${p.id}.png`)) }
  await reset(); await importFile(page, await rocketFixture(page), 1)
  ids = await ev(() => { const id = window.__editor.getState().clips[0].id; return { id, fx: window.__effects.addEffect(id, 'ascii') } })
  for (const i of [12, 13, 16, 17, 19]) { await apply(ids, i); await hookPng(page, 30, path.join(OUT, `v2-a5-rocket-${presets[i].id}.png`)) }
  await apply(ids, 13)
  await page.locator('[data-ascii-presets]').hover(); await shot('v2-a5-preset-scroll')
  for (const name of ['Сетка', 'Поверх картинки', 'Тон', 'Цвет', 'Контуры', 'Форма виньетки', 'Движение']) {
    const group = page.locator(`[data-ascii-group="${name}"]`)
    if (await group.count() && await group.locator('button').first().getAttribute('aria-expanded') === 'false') await group.locator('button').first().click()
  }
  await page.locator('[data-ascii-styles]').scrollIntoViewIfNeeded(); await shot('v2-a5-all-top')
  await page.locator('[data-ascii-group="Тон"]').scrollIntoViewIfNeeded(); await shot('v2-a5-all-middle')
  await page.locator('[data-ascii-group="Движение"]').scrollIntoViewIfNeeded(); await shot('v2-a5-all-bottom')
  await page.setViewportSize({ width: 1024, height: 900 })
  await page.locator('[data-ascii-styles]').scrollIntoViewIfNeeded(); await shot('v2-a5-narrow')
  const fit = await page.locator('[data-ascii-styles] button').evaluateAll(es => es.every(e => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && e.scrollWidth <= e.clientWidth }))
  ok(fit && thumbs.every(Boolean) && await page.locator('[data-ascii-style]').count() === 12 && errors.length === 0, 'все миниатюры — непустой image/webp; в узком окне 12 кнопок помещаются, ошибок консоли нет')
} finally { await app.close() }
finish()
