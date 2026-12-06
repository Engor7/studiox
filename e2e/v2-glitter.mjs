// Отдельные «Блёстки»: неподвижное мерцание на поверхности, световой порог, совместимость с «Пылинками».
import { ok, section, smoke } from './smoke.mjs'

const pcg = (x, y, z) => {
  const m = Math.imul
  x = (m(x, 1664525) + 1013904223) >>> 0; y = (m(y, 1664525) + 1013904223) >>> 0; z = (m(z, 1664525) + 1013904223) >>> 0
  x = (x + m(y, z)) >>> 0; y = (y + m(z, x)) >>> 0; z = (z + m(x, y)) >>> 0
  x = (x ^ (x >>> 16)) >>> 0; y = (y ^ (y >>> 16)) >>> 0; z = (z ^ (z >>> 16)) >>> 0
  x = (x + m(y, z)) >>> 0; y = (y + m(z, x)) >>> 0; z = (z + m(x, y)) >>> 0
  return [x, y, z].map(v => v / 4294967296)
}

await smoke(async (h) => {
  const set = (values) => h.fxSet(id, 'glitter', fx, values)
  const moments = (name) => h.ev((name) => {
    const { data, W, H } = window.__snaps[name]
    let sum = 0, sx = 0, sy = 0, x0 = W, y0 = H, x1 = 0, y1 = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const v = data[((H - 1 - y) * W + x) * 4]
      sum += v; sx += v * (x + 0.5); sy += v * (y + 0.5)
      if (v > 3) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
    }
    return { sum, x: sx / sum, y: sy / sum, width: x1 - x0 + 1, height: y1 - y0 + 1, W, H }
  }, name)

  section('Два эффекта в меню и прежние настройки «Пылинок»')
  await h.reset([320, 180])
  let id = await h.shape([64 / 255, 64 / 255, 64 / 255, 1], [320, 180])
  await h.patch(id, { duration: 3610 })
  await h.snap('base')
  await h.select(id)
  await h.page.locator('[data-side-tab="effects"]').click(); await h.page.locator('[data-fx-list-toggle][aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()))
  ok(await h.page.getByRole('button', { name: 'Пылинки', exact: true }).count() === 1
    && await h.page.getByRole('button', { name: 'Блёстки', exact: true }).count() === 1, 'в меню есть отдельные «Пылинки» и «Блёстки»')
  await h.page.getByRole('button', { name: 'Блёстки', exact: true }).click()
  let fx = (await h.clip(id)).effects[0].id
  const old = await h.fxDef('sparkles'), def = await h.fxDef('glitter')
  ok((await h.clip(id)).effects[0].type === 'glitter' && old.name === 'Пылинки' && old.presets.length === 5
    && old.params.find(p => p.key === 'count').def === 32 && !old.params.some(p => p.key === 'onLight'), 'новая кнопка создаёт glitter, старый sparkles сохранил прежние пять видов и настройки')

  section('Нейтральность и цвет одной неподвижной искры')
  for (const [values, label] of [
    [{ amount: 0 }, 'сила 0'],
    [{ amount: 1, count: 0 }, 'количество 0'],
    [{ count: 100, color: [1, 1, 1, 0], color2: [1, 0.6, 0.85, 0], colorMix: 1 }, 'оба цвета прозрачны'],
  ]) {
    await set(values)
    await h.snap('neutral')
    await h.same('base', 'neutral', label)
  }
  await set({ color: [1, 1, 1, 1], colorMix: 0, amount: 0.000001, onLight: 0 })
  await h.snap('tiny')
  ok((await h.diff('base', 'tiny')).max <= 1, 'почти нулевая сила: не больше одного уровня округления')
  await set({ amount: 1, count: 1, shape: 0, size: 16, variety: 0, twinkle: 0, speed: 0, glow: 0, soft: 0.25, color: [1, 0.5, 0.2, 1] })
  await h.snap('one')
  const r = pcg(0, 1, 1987), opacity = 0.45 + 0.55 * r[2]
  const center = (name = 'one') => h.px(name, Math.floor(r[0] * 320) / 319, Math.floor(r[1] * 180) / 179)
  const p = await center(), expected = [1, 0.5, 0.2].map(c => 64 + 191 * (1 - Math.exp(-3 * opacity * c)))
  ok(p.slice(0, 3).every((v, i) => Math.abs(v - expected[i]) <= 1), `цвет по экранной формуле ±1: ${p.slice(0, 3)} = ${expected.map(v => v.toFixed(2))}`)
  await set({ onLight: 1 })
  await h.snap('dark')
  await h.same('one', 'dark', 'однотонная тёмная фигура: «Только на светлом» не прячет блёстки, кадр как без отбора')
  await h.set(id, 'fill', [1, 1, 1, 1])
  await h.snap('white')
  // На белом тело искры темнеет на 0,75·(1 − e^(−1,5·α)), затем экранный свет: 1 − тень·e^(−3·α·цвет)
  const shadow = 0.75 * (1 - Math.exp(-1.5 * opacity)), silver = [1, 0.5, 0.2].map(c => 255 * (1 - shadow * Math.exp(-3 * opacity * c)))
  const w = await center('white')
  ok(w.slice(0, 3).every((v, i) => Math.abs(v - silver[i]) <= 1) && w[2] < 250, `на белой фигуре искра видна, серебрится по формуле ±1: ${w.slice(0, 3)} = ${silver.map(v => v.toFixed(2))}`)

  section('Яркость меняется, координаты остаются на месте')
  await h.set(id, 'fill', [0, 0, 0, 1])
  await set({ color: [1, 1, 1, 1], shape: 5, size: 12, twinkle: 0.9, burst: 0.75, speed: 1 })
  const centers = []
  for (const n of [0, 10, 20, 30, 45]) {
    await h.snap(`still${n}`, n)
    centers.push(await moments(`still${n}`))
  }
  // Субпиксельное сглаживание и экранное смешение при разной яркости меняют вес краёв, но не положение спрайта.
  const drift = Math.max(...centers.map(m => Math.hypot(m.x - centers[0].x, m.y - centers[0].y)))
  ok(centers.every(m => m.sum > 0) && drift < 0.25, `центр искры при мерцании остаётся на месте: сдвиг ${drift.toFixed(4)} px < 0,25 px`)
  ok(Math.max(...centers.map(m => m.sum)) > Math.min(...centers.map(m => m.sum)) * 2, 'на том же месте искра ярко вспыхивает и затухает')
  await h.stable(20)
  await h.snap('hour', 108000)
  await h.same('still0', 'hour', 'мерцание на 3600 с сохраняет фазу')
  await set({ count: 100, twinkle: 0 })
  await h.snap('no-twinkle0', 0)
  await h.snap('no-twinkle60', 60)
  await h.same('no-twinkle0', 'no-twinkle60', 'без мерцания скорость не перемещает ни одну искру')
  await set({ twinkle: 1, speed: 0 })
  await h.snap('stopped0', 0)
  await h.snap('stopped60', 60)
  await h.same('stopped0', 'stopped60', 'скорость 0 останавливает мерцание')
  // framePixels снимает кадр на 0,0001 с позже границы: для точной сверки совпадают интеграл и конечная скорость.
  await set({ speed: 2 })
  await h.snap('constant', 30)
  await h.keys(id, `fx:glitter:${fx}.speed`, [[0, 0], [60, 2]])
  await h.snap('integrated', 60)
  await h.same('constant', 'integrated', 'ключи скорости 0→2 за две секунды дают тот же интеграл фазы')
  await h.snap('before-cut', 75)
  await h.ev((id) => window.__cuts.splitClip(id, 1.4), id)
  await h.snap('after-cut', 75)
  await h.same('before-cut', 'after-cut', 'разрез сохраняет мерцание и неподвижный рисунок')

  section('Порог света на неоднородном кадре: светлая и тёмная половины под корректирующим')
  await h.reset([320, 180])
  await h.shape([0.7, 0.7, 0.7, 1], [160, 180], { position: [80, 90, 0] })
  await h.shape([0.25, 0.25, 0.25, 1], [160, 180], { position: [240, 90, 0] })
  const adj = await h.add('Adjust')
  await h.snap('halves')
  const afx = await h.fx(adj, 'glitter', { count: 1, shape: 0, size: 16, variety: 0, twinkle: 0, speed: 0, glow: 0, soft: 0.25, color: [1, 0.5, 0.2, 1], onLight: 1, threshold: 0.55 })
  const setAdj = (values) => h.fxSet(adj, 'glitter', afx, values)
  await h.snap('one')
  const lit = await center(), t = (0.7 - 0.55) / 0.35, gate = t * t * (3 - 2 * t)
  const gated = [1, 0.5, 0.2].map(c => 255 * (0.7 + 0.3 * (1 - Math.exp(-3 * opacity * c * gate))))
  ok(lit.slice(0, 3).every((v, i) => Math.abs(v - gated[i]) <= 1), `яркость поверхности 70% проходит плавный световой порог по формуле ±1: ${lit.slice(0, 3)} = ${gated.map(v => v.toFixed(2))}`)
  const region = (a, b, x0, x1) => h.ev(({ a, b, x0, x1 }) => {
    const A = window.__snaps[a], B = window.__snaps[b]
    let count = 0
    for (let y = 0; y < A.H; y++) for (let x = x0; x < x1; x++) for (let c = 0; c < 4; c++) { const i = (y * A.W + x) * 4 + c; if (A.data[i] !== B.data[i]) count++ }
    return count
  }, { a, b, x0, x1 })
  await setAdj({ count: 200 })
  await h.snap('many')
  // Точка радиусом 8 px у границы половин заходит на тёмную не дальше 8 px: сравнение с 172-го столбца
  ok(await region('halves', 'many', 172, 320) === 0 && await region('halves', 'many', 0, 150) > 0, 'на тёмной половине (25%) искр нет, на светлой — есть')
  await setAdj({ threshold: 0 })
  await h.snap('low-threshold')
  await setAdj({ onLight: 0 })
  await h.snap('all-surfaces')
  ok(await region('low-threshold', 'all-surfaces', 0, 150) === 0, 'низкий порог полностью включает блёстки на светлом сером')

  section('Лучи выходят за край слоя, растут на вспышке; перелив')
  await h.reset([320, 180])
  id = await h.shape([0.05, 0.05, 0.05, 1], [200, 40])
  fx = await h.fx(id, 'glitter', { count: 1, shape: 4, size: 14, rayLen: 5, variety: 0, twinkle: 0, glow: 0, onLight: 0 })
  await h.snap('rays')
  // Слой 200×40 по центру: y от 70 до 110. Искра 0 — в доле r слоя, лучи по 14·5/2 = 35 px в обе стороны
  const cy = 70 + r[1] * 40, above = await h.ev(({ cy }) => {
    const { data, W, H } = window.__snaps.rays
    let near = 0, far = 0
    for (let y = 0; y < 69; y++) for (let x = 0; x < W; x++) {
      const v = data[((H - 1 - y) * W + x) * 4]
      if (y > cy - 33) near += v
      else if (y < cy - 37) far += v
    }
    return { near, far }
  }, { cy })
  ok(above.near > 0 && above.far === 0, `луч выходит за верхний край слоя на свою длину и не дальше: ${JSON.stringify(above)}`)
  await set({ twinkle: 0.5, burst: 0, speed: 1 })
  const spans = []
  for (let n = 0; n < 120; n += 6) {
    await h.snap(`flash${n}`, n)
    spans.push(await moments(`flash${n}`))
  }
  const bright = spans.reduce((a, b) => (b.sum > a.sum ? b : a)), dim = spans.reduce((a, b) => (b.sum < a.sum ? b : a))
  ok(bright.height >= dim.height * 1.25, `на вспышке лучи длиннее, чем при угасании: ${bright.height} px против ${dim.height} px`)
  await h.set(id, 'size', [320, 180, 0])
  await set({ count: 60, twinkle: 0, shape: 4, size: 6, rayLen: 3, iris: 0 })
  await h.snap('white-rays')
  await set({ iris: 1 })
  await h.snap('iris')
  const hues = (name) => h.ev((name) => {
    const { data } = window.__snaps[name]
    let warm = 0, cool = 0
    for (let i = 0; i < data.length; i += 4) { if (data[i] - data[i + 2] > 40) warm++; if (data[i + 2] - data[i] > 40) cool++ }
    return { warm, cool }
  }, name)
  const plain = await hues('white-rays'), iris = await hues('iris')
  ok(plain.warm + plain.cool === 0 && iris.warm > 0 && iris.cool > 0, `перелив красит искры в разные оттенки, белые без него белые: ${JSON.stringify({ plain, iris })}`)

  section('Размер лучей при Full HD и 4K')
  await h.reset([1920, 1080])
  id = await h.shape([0, 0, 0, 1], [1920, 1080])
  fx = await h.fx(id, 'glitter', { count: 1, shape: 4, size: 12, variety: 0, twinkle: 0, onLight: 0, glow: 0 })
  await h.snap('hd')
  const hd = await moments('hd')
  await h.ev(() => window.__editor.getState().setProject({ quality: 2 }))
  await h.snap('uhd')
  const uhd = await moments('uhd')
  ok(uhd.W === 3840 && uhd.H === 2160 && Math.hypot(hd.x - uhd.x / 2, hd.y - uhd.y / 2) < 0.5
    && Math.abs(hd.width - uhd.width / 2) <= 1 && Math.abs(hd.height - uhd.height / 2) <= 1,
  `4K сохраняет центр и длину лучей: допуск один пиксель Full HD на сглаженный край; ${JSON.stringify({ hd, uhd })}`)

  section('Фото, пресет и одна отмена настоящими кнопками')
  await h.reset([1080, 720])
  id = await h.photo()
  fx = await h.fx(id, 'glitter')
  await h.select(id)
  await h.png('v2-glitter-photo', 20)
  await h.strip('v2-glitter-strip', [12, 14, 16, 18, 20, 22])
  await h.shot('v2-glitter-panel')
  await h.wait(300)
  await h.ev(() => window.__history.checkpoint())
  await h.page.locator(`[data-fx-preset="${fx}"]`).selectOption('2')
  const selected = await h.clip(id)
  ok(selected.props[`fx:glitter:${fx}.colorMix`].v === 0.6 && selected.props[`fx:glitter:${fx}.onLight`].v === 0, '«Гламур» включает разные цвета и блёстки на любой поверхности')
  await h.wait(300)
  await h.undo()
  const undone = await h.clip(id)
  ok(undone.props[`fx:glitter:${fx}.colorMix`].v === 0 && undone.props[`fx:glitter:${fx}.onLight`].v === 1, 'одна отмена возвращает обычные блики на светлом')
  const card = h.page.locator(`[data-effect="${fx}"]`)
  await card.getByRole('button', { name: 'Вид частиц', exact: true }).click()
  await card.getByRole('button', { name: 'Мерцание', exact: true }).click()
  await h.shot('v2-glitter-expanded')

  section('Экспорт и сохранение двух эффектов в проекте')
  const dust = await h.fx(id, 'sparkles')
  await h.fxSet(id, 'sparkles', dust, { count: 32 })
  await h.keys(id, `fx:glitter:${fx}.amount`, [[0, 0.25], [30, 1]])
  await h.patch(id, { duration: 1 })
  const exact = await h.ev(async () => {
    const proto = Object.getPrototypeOf(window.__comp), render = proto.render, frames = [5, 15, 25], got = new Map()
    proto.render = function (sc) {
      const result = render.call(this, sc), f = Math.round(sc.time * sc.project.fps)
      if (this !== window.__comp && frames.includes(f)) {
        const gl = this.gl, data = new Uint8Array(sc.W * sc.H * 4)
        gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, data); this.three.resetState()
        got.set(f, data)
      }
      return result
    }
    const s = window.__editor.getState()
    try { await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', onProgress: () => {} }).promise }
    finally { proto.render = render }
    let max = 0
    for (const f of frames) {
      const a = got.get(f), b = (await window.__frame.framePixels(f)).data
      if (!a) return { max: Infinity, frames: got.size }
      for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs(a[i] - b[i]))
    }
    return { max, frames: got.size }
  })
  ok(exact.max === 0 && exact.frames === 3, 'превью и три кадра экспорта с «Пылинками» и «Блёстками» совпадают до байта')
  const folder = await h.ev(async ({ id, fx, dust }) => {
    const before = await window.__frame.framePng(15)
    const root = await navigator.storage.getDirectory(), dir = await root.getDirectoryHandle('glitter-roundtrip', { create: true })
    await window.__folder.saveTo(dir)
    await window.__folder.openFrom(dir)
    const c = window.__editor.getState().clips.find(c => c.id === id)
    return before === await window.__frame.framePng(15) && c.effects.some(e => e.id === dust && e.type === 'sparkles')
      && c.effects.some(e => e.id === fx && e.type === 'glitter') && c.props[`fx:glitter:${fx}.amount`].keys.length === 2
  }, { id, fx, dust })
  ok(folder, 'папка проекта сохраняет два разных эффекта, ключи и кадр до байта')
  await h.reloadKeeps(15)
})
