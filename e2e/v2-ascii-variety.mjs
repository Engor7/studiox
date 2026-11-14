// Разнообразие ASCII: настоящий GPU, распределение знаков, интерфейс, монтаж и экспорт.
import path from 'node:path'
import { finish, hookPng, importFile, ok, open, OUT, section } from './lib.mjs'
import { asciiPhoto } from './ascii-fixtures.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = (ms = 330) => page.waitForTimeout(ms)
const fxp = (id, key) => `fx:ascii:${id}.${key}`
const reset = (size = [640, 360], p = {}) => ev(({ size, p }) => {
  const S = window.__editor
  S.setState({ clips: [], subjects: [], rowView: {}, sectionOpen: {}, selection: [], keySelection: new Set(), graphOpen: false, graphFocus: null, range: null })
  S.getState().setProject({ width: size[0], height: size[1], fps: 30, quality: 1, background: '#000000', motionBlur: false, ...p })
  window.__playback.seek(0)
}, { size, p })
const rect = (color = [0.6, 0.6, 0.6, 1], size) => ev(({ color, size }) => {
  const S = window.__editor, P = S.getState().project
  const c = window.__project.newShapeClip(P, 0, { duration: 4 }, { size: [...(size ?? [P.width, P.height]), 0], fill: color, radius: 0, strokeWidth: 0 })
  S.getState().setSelection([]); S.getState().addClip(c); S.getState().setSelection([])
  return c.id
}, { color, size })
const addFx = (id, type = 'ascii') => ev(({ id, type }) => window.__effects.addEffect(id, type), { id, type })
const setProp = (id, p, v, keys = []) => ev(({ id, p, v, keys }) => {
  const s = window.__editor.getState(), c = s.clips.find((c) => c.id === id)
  s.updateClip(id, { props: { ...c.props, [p]: { v, keys: keys.map(([f, v], i) => ({ id: `a1${p}${i}`, f, v, ease: { kind: 'linear' } })) } } })
}, { id, p, v, keys })
const setFx = async (id, fx, v) => { for (const k in v) await setProp(id, fxp(fx, k), v[k]) }
// Читаем RGBA16F без дизеринга сцены. Для подсчёта знаков выводим фактический индекс из шейдера.
const rig = () => ev(async () => {
  const THREE = await import('/node_modules/.vite/deps/three.js')
  const { FxRunner } = await import('/src/render/FxRunner.ts')
  const { ensureAsciiFont } = await import('/src/render/effects/ascii/atlas.ts')
  await ensureAsciiFont()
  const renderer = new THREE.WebGLRenderer({ canvas: new OffscreenCanvas(16, 16), antialias: false })
  const runner = new FxRunner(renderer)
  const def = window.__fx.EFFECTS.find((e) => e.type === 'ascii')
  const defaults = Object.fromEntries(def.params.map((p) => [p.key, p.def]))
  let serial = 0
  window.__ascii = { runner, renderer, frames: {},
    run(values = {}, config = {}) {
      const { W = 640, H = 320, color = [0.6, 0.6, 0.6, 1], gradient, probe = '', ramp, rect = [0, 0, 1, 1] } = config
      const bytes = new Uint8Array(W * H * 4)
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const c = gradient ? gradient.map((a, k) => a + (color[k] - a) * x / (W - 1)) : color
        const i = (y * W + x) * 4
        bytes[i] = Math.round(c[0] * c[3] * 255); bytes[i + 1] = Math.round(c[1] * c[3] * 255); bytes[i + 2] = Math.round(c[2] * c[3] * 255); bytes[i + 3] = Math.round(c[3] * 255)
      }
      const tex = new THREE.DataTexture(bytes, W, H)
      tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.needsUpdate = true
      const v = { ...defaults, autoLevels: 0, cutoff: 0, boost: 0, cols: 20, spacing: 0.5, ...values }
      const impl = { ...def, render(ctx, input, v, data) {
        return def.render({ ...ctx, rect, pass(fragment, uniforms) {
          if (probe === 'index' && fragment.includes('uAtlas')) fragment = fragment.replace('  vec2 w = max', '  o = vec4(index, 0.0, 0.0, 1.0); return;\n  vec2 w = max')
          return ctx.pass(fragment, uniforms)
        } }, input, v, data)
      } }
      renderer.resetState()
      runner.run('variety', String(++serial), [{ def: impl, values: v, data: { ramp: ramp ?? ' .:-=+*#%@' } }], { tex, x0: -W / 2, y0: -H / 2, x1: W / 2, y1: H / 2, opaque: false, frameSource: true }, 1, 1, 0, { frame: 0, time: 0 }, { width: W, height: H })
      const target = runner.cache.get('variety').img.rt
      const raw = new Uint16Array(W * H * 4)
      renderer.readRenderTargetPixels(target, 0, 0, W, H, raw)
      const data = Float32Array.from(raw, THREE.DataUtils.fromHalfFloat)
      tex.dispose(); runner.endFrame(() => true)
      return { data, W, H, v }
    },
    save(name, values, config) { this.frames[name] = this.run(values, config) },
    diff(a, b) { const A = this.frames[a].data, B = this.frames[b].data; let max = 0; for (let i = 0; i < A.length; i++) max = Math.max(max, Math.abs(A[i] - B[i])); return max },
  }
})
const gpu = (name, values = {}, config = {}) => ev(({ name, values, config }) => window.__ascii.save(name, values, config), { name, values, config })
const delta = (a, b) => ev(([a, b]) => window.__ascii.diff(a, b), [a, b])

const indices = name => ev(name => {
  const f = window.__ascii.frames[name], cols = f.v.cols, rows = Math.round(cols * f.H / f.W * f.v.spacing)
  return Array.from({ length: cols * rows }, (_, i) => {
    const x = Math.floor((i % cols + 0.5) * f.W / cols), y = Math.floor((Math.floor(i / cols) + 0.5) * f.H / rows)
    return f.data[(y * f.W + x) * 4]
  })
}, name)
const hash = (frame = 0) => ev(async frame => {
  const { data } = await window.__frame.framePixels(frame)
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).join(',')
}, frame)
const field = (fx, key) => page.locator(`[data-prop="${fxp(fx, key)}"]`)
const input = async (fx, key, value) => {
  const row = field(fx, key)
  await row.locator('[data-numfield]').click()
  await row.locator('input').fill(String(value)); await row.locator('input').press('Enter')
}
const captureExport = frames => ev(async frames => {
  const proto = Object.getPrototypeOf(window.__comp), original = proto.render, got = new Map(), fps = window.__editor.getState().project.fps
  proto.render = function (sc) {
    const result = original.call(this, sc), frame = Math.round(sc.time * fps)
    if (this !== window.__comp && frames.includes(frame) && sc.supersample !== undefined) {
      const gl = this.gl, data = new Uint8Array(sc.W * sc.H * 4)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, data); this.three.resetState(); got.set(frame, data)
    }
    return result
  }
  try {
    const s = window.__editor.getState()
    await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', supersample: false, onProgress: () => {} }).promise
  } finally { proto.render = original }
  const checks = []
  for (const frame of frames) {
    const a = got.get(frame), b = (await window.__frame.framePixels(frame)).data
    checks.push(!!a && a.every((v, i) => v === b[i]))
  }
  return checks
}, frames)

try {
  section('Выбор знаков на GPU: ноль, малые наборы, края тона и распределение')
  await rig()
  await gpu('old'); await gpu('zero', { variety: 0, variant: 9999 })
  ok(await delta('old', 'zero') === 0, 'разнообразие 0%: вариант не меняет ни одного бита')
  await gpu('tiny', { variety: 0.0001 })
  ok(await delta('old', 'tiny') === 0, 'почти нулевое разнообразие проходит шейдер и сохраняет прежний знак')
  for (const [style, count, ramp] of [[0, 10], [2, 5], [3, 3], [4, 2, '01']]) {
    let balanced = true
    for (const tone of [0, 0.5, 1]) {
      await gpu('distribution', { style, variety: 1, cols: 80 }, { color: [tone, tone, tone, 1], ramp, probe: 'index' })
      const ids = await indices('distribution'), counts = Array.from({ length: count }, (_, i) => ids.filter(v => v === i).length), expected = ids.length / count
      // 1600 независимых ячеек: пять σ биномиального распределения, а не визуальный допуск.
      const sigma = Math.sqrt(ids.length / count * (1 - 1 / count))
      balanced &&= counts.every(n => Math.abs(n - expected) <= 5 * sigma) && ids.every(n => Number.isInteger(n) && n >= 0 && n < count)
    }
    ok(balanced, `стиль ${style}, ${count} знаков: 100% равномерно использует весь набор даже в белом и чёрном`)
  }
  await gpu('few', { variety: 1, style: 4, cols: 20 }, { ramp: '01', probe: 'index' })
  const few = await indices('few')
  ok(few.includes(0) && few.includes(1) && few.filter(v => v === 0).length >= 30 && few.filter(v => v === 1).length >= 30, 'всего 100 ячеек и два символа: оба занимают хотя бы 30%')
  await gpu('limited', { variety: 0.1 }, { probe: 'index' })
  const limited = await indices('limited')
  ok(limited.every(n => n >= 4 && n <= 6) && new Set(limited).size === 3, '10% выбирает только соседние по плотности знаки, сохраняя тон')
  await gpu('one', { variety: 1, style: 4 }, { ramp: '@' }); await gpu('oneZero', { style: 4 }, { ramp: '@' })
  ok(await delta('one', 'oneZero') === 0, 'один символ остаётся корректным и неизменным')
  await gpu('blank', { variety: 1, style: 4 }, { ramp: ' ' }); await gpu('blankZero', { style: 4 }, { ramp: ' ' })
  ok(await delta('blank', 'blankZero') === 0, 'пустой набор остаётся прежним до бита')
  const unaffected = []
  for (const style of [5, 6, 7, 8, 9, 10]) {
    await gpu('nonletters0', { style }); await gpu('nonletters1', { style, variety: 1, variant: 79 })
    unaffected.push(await delta('nonletters0', 'nonletters1') === 0)
  }
  ok(unaffected.every(Boolean), 'блоки, брайль, точки, дизеринг, кирпичики и плитки прежние до бита')
  await gpu('quality1', { variety: 0.6, variant: 9999 }, { probe: 'index' })
  await gpu('quality2', { variety: 0.6, variant: 9999 }, { probe: 'index', W: 1280, H: 640 })
  const q1 = await indices('quality1'), q2 = await indices('quality2')
  ok(q1.every((n, i) => n === q2[i]), 'удвоение качества кадра сохраняет выбранные символы в каждой ячейке')
  await gpu('seed0', { variety: 0.6 }); await gpu('seed1', { variety: 0.6, variant: 1 }); await gpu('seedAgain', { variety: 0.6 })
  ok(await delta('seed0', 'seedAgain') === 0 && await delta('seed0', 'seed1') > 0.1, 'варианты различаются; повтор даёт тот же растр до бита')
  await ev(() => { window.__ascii.runner.dispose(); window.__ascii.renderer.dispose(); window.__ascii = null })

  section('Карточка и настоящая мышь, одна отмена и ключи')
  await reset()
  let id = await rect(), fx = await addFx(id)
  await setFx(id, fx, { autoLevels: 0, cutoff: 0, cols: 20 })
  await ev(id => window.__editor.getState().setSelection([id]), id)
  await page.getByRole('button', { name: 'Символы', exact: true }).click()
  ok(await field(fx, 'variety').count() === 1 && await field(fx, 'variant').count() === 0, 'группа Символы раскрывается; неработающий Вариант скрыт при 0%')
  const base = await hash()
  const revived = await ev(({ id, fx }) => {
    const s = window.__editor.getState(), c = structuredClone(s.clips.find(c => c.id === id))
    delete c.props[`fx:ascii:${fx}.variety`]; delete c.props[`fx:ascii:${fx}.variant`]
    const restored = window.__persist.reviveClip(c, s.project)
    s.updateClip(id, { props: restored.props })
    return restored.props[`fx:ascii:${fx}.variety`].v === 0 && restored.props[`fx:ascii:${fx}.variant`].v === 0
  }, { id, fx })
  ok(revived && await hash() === base, 'старый проект без новых полей получает нули и сохраняет кадр до байта')
  await input(fx, 'variety', 65)
  const varied = await hash()
  ok(varied !== base && await field(fx, 'variant').count() === 1, 'Разнообразие через поле: рисунок разнообразнее и доступен перебор')
  await wait(); await page.keyboard.press('Meta+KeyZ')
  ok(await hash() === base, 'одна отмена Разнообразия возвращает кадр до байта')
  await input(fx, 'variety', 65)
  const beforeVariant = await hash()
  await input(fx, 'variant', 1)
  ok(await hash() !== beforeVariant, 'поле Вариант перебирает раскладки')
  await wait(); await page.keyboard.press('Meta+KeyZ')
  ok(await hash() === beforeVariant, 'одна отмена Варианта возвращает кадр до байта')
  await field(fx, 'variety').locator('button').first().click()
  await ev(() => window.__playback.seek(1))
  await input(fx, 'variety', 100)
  const keyed = await ev(({ id, fx }) => window.__editor.getState().clips.find(c => c.id === id).props[`fx:ascii:${fx}.variety`].keys.map(k => [k.f, k.v]), { id, fx })
  ok(keyed.some(([f, v]) => f === 0 && v === 0.65) && keyed.some(([f, v]) => f === 30 && v === 1), 'секундомер и ввод ставят настоящие ключи Разнообразия')
  await shot('v2-ascii-variety-small-set')
  // Анимированные строки по правилам инспектора остаются видны при любом стиле.
  await setProp(id, fxp(fx, 'variety'), 0.65)
  const styles = []
  for (let style = 0; style < 12; style++) {
    await page.locator(`[data-ascii-style="${style}"]`).click()
    styles.push(await page.locator('[data-ascii-group="Символы"]').count() === (style <= 4 ? 1 : 0))
  }
  ok(styles.every(Boolean), 'Символы доступны только пяти стилям с буквами')

  section('Фото, воспроизводимость, группа, 3D, сохранение, копия и разрез')
  await reset(); await importFile(page, asciiPhoto(), 1)
  id = await ev(() => window.__editor.getState().clips[0].id); fx = await addFx(id)
  await ev(id => window.__editor.getState().updateClip(id, { duration: 1.2 }), id)
  await setFx(id, fx, { cols: 60, variety: 0.6, variant: 7 })
  await hookPng(page, 0, path.join(OUT, 'v2-ascii-variety-photo-60.png'))
  await setProp(id, fxp(fx, 'variety'), 0.6, [[0, 0.2], [30, 0.85]])
  await setProp(id, fxp(fx, 'variant'), 7, [[0, 7], [30, 10]])
  const frame15 = await hash(15)
  await hash(34)
  ok(frame15 === await hash(15), 'ключи разнообразия и варианта: прыжок возвращает кадр до байта')
  for (let n = 0; n < 15; n++) await hash(n)
  ok(frame15 === await hash(15), 'последовательные кадры и прямой переход совпадают до байта')
  ok((await captureExport([0, 15, 30])).every(Boolean), 'три кадра настоящего экспорта с ключами равны превью до байта')
  await ev(id => { const s = window.__editor.getState(); s.setSelection([id]); window.__groups.groupSelection() }, id)
  ok(frame15 === await hash(15), 'вложение в группу не меняет рисунок до байта')
  await setProp(id, 'rotation', [0, 24, 0])
  const rotated = await hash(15)
  ok(rotated !== frame15 && (await captureExport([15])).every(Boolean), '3D-поворот: рисунок на слое, экспорт равен превью до байта')
  await ev(async () => { const root = await navigator.storage.getDirectory(), dir = await root.getDirectoryHandle('ascii-variety', { create: true }); await window.__folder.saveTo(dir); await window.__folder.openFrom(dir) })
  ok(rotated === await hash(15), 'сохранение в настоящую папку и открытие сохраняют кадр до байта')
  await ev(() => window.__persist.flush()); await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__frame && !!window.__folder); await wait(500)
  ok(rotated === await hash(15), 'перезагрузка сохраняет настройки, ключи и растр до байта')
  const cutBefore = []
  for (const n of [14, 15, 16]) cutBefore.push(await hash(n))
  await ev(id => window.__cuts.splitAt(0.5, id), id)
  const cutAfter = []
  for (const n of [14, 15, 16]) cutAfter.push(await hash(n))
  ok(cutBefore.every((h, i) => h === cutAfter[i]), 'разрез не меняет рисунок по обе стороны стыка')
  await ev(id => { const s = window.__editor.getState(), c = s.clips.find(c => c.id === id), copy = window.__project.cloneClip(c); s.setSelection([]); s.addClip(copy); s.updateClip(id, { hidden: true }) }, id)
  ok(cutBefore[0] === await hash(14), 'копия сохраняет собственные разнообразие, вариант и ключи')

  section('Визуальная приёмка на настоящем фото')
  await reset(); await importFile(page, asciiPhoto(), 1)
  id = await ev(() => window.__editor.getState().clips[0].id); fx = await addFx(id)
  await setFx(id, fx, { cols: 70, variety: 0, colorMode: 0 })
  await hookPng(page, 0, path.join(OUT, 'v2-ascii-variety-photo-0.png'))
  await setFx(id, fx, { variety: 0.35 })
  await hookPng(page, 0, path.join(OUT, 'v2-ascii-variety-photo-35.png'))
  await setFx(id, fx, { variety: 1 })
  await hookPng(page, 0, path.join(OUT, 'v2-ascii-variety-photo-100.png'))
  await ev(id => window.__editor.getState().setSelection([id]), id)
  const symbolGroup = page.locator('[data-ascii-group="Символы"]')
  if (await symbolGroup.locator('button').first().getAttribute('aria-expanded') === 'false') await symbolGroup.locator('button').first().click()
  await page.locator('[data-ascii-group="Символы"]').scrollIntoViewIfNeeded()
  await shot('v2-ascii-variety-card')
  await page.setViewportSize({ width: 1100, height: 800 }); await shot('v2-ascii-variety-narrow')
  ok(await field(fx, 'variety').isVisible() && await field(fx, 'variant').isVisible() && errors.length === 0, 'оба поля помещаются в узкой панели, ошибок консоли нет')
} finally {
  await ev(() => { window.__ascii?.runner.dispose(); window.__ascii?.renderer.dispose() }).catch(() => {})
  await app.close(); finish()
}
