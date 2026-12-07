/// Горизонтальный пол не вращается с моделью и родителями; подъём идёт вверх. Оба режима мышью, ключи, сохранение и экспорт.
import path from 'node:path'
import { FIX, ok, section, smoke } from './smoke.mjs'
import { importFile, open } from './lib.mjs'

const helmet = path.join(FIX, 'models/DamagedHelmet.glb')
const maxDiff = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])))

await smoke(async h => {
  const { page } = h
  const mode = value => page.locator('[data-model-floor-space]').selectOption(value)
  const number = async (path, value, axis = 0) => {
    const row = page.locator(`aside [data-prop="${path}"]`).first()
    await row.scrollIntoViewIfNeeded()
    await row.locator('[data-numfield]').nth(axis).click()
    await row.locator('input').fill(String(value))
    await row.locator('input').press('Enter')
    await h.wait(300)
  }
  // Читаем реальные матрицы отрисованной тени, а не пересказываем вычисление modelPlace.
  const sample = n => h.ev(async n => {
    const { ContactShadow } = await import('/src/render/contactShadow.ts'), original = ContactShadow.prototype.update
    let result
    ContactShadow.prototype.update = function(...args) {
      original.apply(this, args)
      result = { floor: this.plane.matrixWorld.toArray(), model: args[1].matrixWorld.toArray(), base: [...args[2]], size: args[3].toArray() }
    }
    try { await window.__frame.framePixels(n); return result }
    finally { ContactShadow.prototype.update = original }
  }, n)

  section('Пол включается мышью и остаётся горизонтальным при поворотах X/Y/Z')
  await h.reset([640, 480])
  await h.ev(() => window.__editor.getState().setProject({ background: '#e5e6eb' }))
  let id = await h.media(helmet)
  await h.patch(id, { duration: 2 })
  await h.set(id, 'rotation', [0, 0, 0])
  await page.locator('[data-model-floor] [role=switch]').click()
  ok((await h.clip(id)).floor && await page.locator('[data-model-floor-space]').inputValue() === 'world', 'пол включён, по умолчанию «Внизу кадра»')
  await number('floorLift', 25)
  const start = await sample(0)
  for (const [axis, degrees] of [[0, 35], [1, 60], [2, 95]]) {
    await number('rotation', degrees, axis)
    const got = await sample(0)
    ok(maxDiff(got.floor, start.floor) < 1e-8, `поворот ${'XYZ'[axis]} мышью: место и все оси пола прежние`)
    ok(maxDiff(got.model.slice(0, 12), start.model.slice(0, 12)) > 1, `поворот ${'XYZ'[axis]} меняет ориентацию самой модели`)
  }
  const lifted = await sample(0)
  ok(Math.abs(lifted.model[12] - lifted.base[12]) < 1e-8 && Math.abs(lifted.model[14] - lifted.base[14]) < 1e-8 && Math.abs(lifted.model[13] - (lifted.base[13] + lifted.base[5] * 0.25)) < 1e-8, 'подъём 25% строго вверх, без смещения X/Z у наклонённой модели')
  ok(Math.abs(lifted.floor[13] - (lifted.base[13] - lifted.base[5] * lifted.size[1] / 2)) < 1e-8, 'высота пола равна низу исходной рамки модели')

  section('Прежняя привязка, отмена и выключенный пол')
  await h.snap('world')
  await mode('local')
  await h.wait(300)
  const local = await sample(0)
  ok((await h.clip(id)).floorSpace === 'local' && Math.abs(local.floor[4]) > 1, '«С объектом»: пол наклоняется вместе с моделью')
  await h.undo()
  await h.snap('undone')
  await h.same('world', 'undone', 'одна отмена возвращает горизонтальный пол')
  await page.locator('[data-model-floor] [role=switch]').click()
  await h.set(id, 'floorLift', 0)
  await h.snap('off-world')
  await h.patch(id, { floorSpace: 'local' })
  await h.snap('off-local')
  await h.same('off-world', 'off-local', 'без подъёма режим выключенного пола не меняет ни одного пикселя модели')
  await h.patch(id, { floorSpace: 'world', floor: true })
  await h.set(id, 'floorLift', 0.25)

  section('Ключи вращения: пол внизу, форма тени следует модели')
  await h.keys(id, 'rotation', [[0, [0, 0, 0]], [59, [75, 120, 160]]])
  await h.keys(id, 'turn', [[0, 0], [59, 90]])
  const first = await sample(0)
  for (const n of [15, 30, 45, 59]) {
    const got = await sample(n)
    ok(maxDiff(got.floor, first.floor) < 1e-8, `кадр ${n}: пол не движется при анимации всех поворотов`)
  }
  await h.snap('floor-on', 30)
  await h.patch(id, { floor: false })
  await h.snap('floor-off', 30)
  const shadow = await h.ev(() => {
    const A = window.__snaps['floor-on'], B = window.__snaps['floor-off']
    let below = 0, above = 0, dark = 0
    for (let y = 0; y < A.H; y++) for (let x = 0; x < A.W; x++) {
      const i = ((A.H - 1 - y) * A.W + x) * 4, d = B.data[i] - A.data[i]
      if (y > A.H * 0.6 && d > 1) below++
      if (y < A.H * 0.35 && Math.abs(d) > 1) above++
      dark = Math.max(dark, d)
    }
    return { below, above, dark }
  })
  ok(shadow.below > 100 && shadow.dark >= 10 && shadow.above === 0, `тень видна внизу кадра, верх свободен: ${JSON.stringify(shadow)}`)
  await h.patch(id, { floor: true })
  await h.strip('v3-model-floor-turn', [0, 10, 20, 30, 40, 50, 59], { cols: 4, width: 320 })
  await h.ev(() => window.__playback.seek(1))
  await page.locator('[data-model-floor-space]').scrollIntoViewIfNeeded()
  await h.shot('v3-model-floor-panel')
  await h.stable(30)

  section('Папка с поворотом и неодинаковым масштабом, копия и разрез')
  const copy = await h.ev(id => window.__edit.duplicateClip(id, false), id)
  ok((await h.clip(copy)).floorSpace === 'world', 'копия сохраняет привязку пола')
  await h.undo()
  await h.ev(id => window.__cuts.splitClip(id, 1), id)
  ok((await h.ev(() => window.__editor.getState().clips)).every(c => c.floorSpace === 'world'), 'разрез сохраняет привязку обеих частей')
  await h.undo()
  await h.select(id)
  await h.ev(() => window.__groups.groupSelection())
  await h.wait(300)
  const group = await h.ev(() => window.__editor.getState().selection[0])
  await h.set(group, 'rotation', [25, 30, 50])
  await h.wait(300)
  await h.set(group, 'scale', [1.2, 0.8, 1])
  const grouped = await sample(30)
  ok([1, 2, 4, 6, 8, 9].every(i => Math.abs(grouped.floor[i]) < 1e-8), 'поворот и неодинаковый масштаб папки сохраняют мировые оси пола')
  ok(grouped.floor[5] < 0 && Math.abs(grouped.model[12] - grouped.base[12]) < 1e-8 && Math.abs(grouped.model[14] - grouped.base[14]) < 1e-8, 'в папке подъём тоже направлен вертикально вверх')
  await h.undo(3)
  const restored = await h.clip(id)
  ok(!restored.parent && restored.floor && restored.props.rotation.keys.length === 2, 'после отмены папки остались пол и ключи вращения модели')

  section('Превью равно экспорту до кодирования')
  const exported = await h.ev(async () => {
    const proto = Object.getPrototypeOf(window.__comp), original = proto.render, got = new Map(), frames = [0, 15, 45, 59], s = window.__editor.getState()
    proto.render = function(sc) {
      const out = original.call(this, sc), f = Math.round(sc.time * sc.project.fps)
      if (this !== window.__comp && frames.includes(f)) {
        const gl = this.gl, pixels = new Uint8Array(sc.W * sc.H * 4)
        gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, pixels); this.three.resetState(); got.set(f, pixels)
      }
      return out
    }
    try { await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', onProgress: () => {} }).promise }
    finally { proto.render = original }
    let diff = 0
    for (const f of frames) {
      const a = got.get(f), b = (await window.__frame.framePixels(f)).data
      if (!a) return { count: got.size, diff: -1 }
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++
    }
    return { count: got.size, diff }
  })
  ok(exported.count === 4 && exported.diff === 0, `четыре кадра экспорта равны превью до байта: ${JSON.stringify(exported)}`)
  await h.select(id)
  await h.reloadKeeps(30)
  ok((await h.clip(id)).floorSpace === 'world', 'режим пола сохранён после перезагрузки')

  if (process.env.MODEL_BEFORE_URL) {
    section('Выключенный пол и прежняя привязка совпадают с прошлым кодом до байта')
    const old = await open({ url: process.env.MODEL_BEFORE_URL })
    const hashes = async page => {
      await page.evaluate(() => { window.__playback.pause(); window.__editor.setState({ clips: [], selection: [], subjects: [] }); window.__editor.getState().setProject({ width: 640, height: 480, fps: 30, quality: 1, background: '#e5e6eb', motionBlur: false }); window.__playback.seek(0) })
      await importFile(page, helmet, 1)
      return page.evaluate(async () => {
        const S = window.__editor, id = S.getState().selection.at(-1), results = []
        for (const floor of [false, true]) for (const rotation of [[0, 0, 0], [16, 25, 0], [65, 110, 150]]) {
          const c = S.getState().clips.find(c => c.id === id)
          S.getState().updateClip(id, { floor, floorSpace: 'local', props: { ...c.props, rotation: { v: rotation, keys: [] }, floorLift: { v: 0.2, keys: [] } } })
          const bytes = (await window.__frame.framePixels(0)).data
          results.push([...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].join(','))
        }
        return results
      })
    }
    try {
      const a = await hashes(old.page), b = await hashes(page)
      ok(a.length === 6 && a.every((v, i) => v === b[i]), 'шесть кадров: три ракурса без пола и с прежней привязкой до байта')
    } finally { await old.close() }
  }
})
