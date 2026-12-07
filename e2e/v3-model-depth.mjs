/// Модель без вспышки при появлении; настоящая глубина поверхности, фокус камеры, сохранение и экспорт.
import fs from 'node:fs'
import path from 'node:path'
import { FIX, ok, section, smoke } from './smoke.mjs'
import { importFile, open } from './lib.mjs'

const cube = path.join(FIX, 'models/cube6.glb'), helmet = path.join(FIX, 'models/DamagedHelmet.glb')
if (!fs.existsSync(cube)) await import('../scripts/make-test-model.mjs')

/** Настоящий GLB: геометрия куба прежняя, все грани серые и без освещения, чтобы сверять цвет с формулой. */
function greyCube() {
  const src = fs.readFileSync(cube), length = src.readUInt32LE(12), json = JSON.parse(src.subarray(20, 20 + length).toString())
  json.extensionsUsed = ['KHR_materials_unlit']
  for (const m of json.materials) { m.extensions = { KHR_materials_unlit: {} }; m.pbrMetallicRoughness.baseColorFactor = [0.25, 0.25, 0.25, 1] }
  let text = Buffer.from(JSON.stringify(json))
  text = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, 0x20)])
  const header = Buffer.from(src.subarray(0, 20)), bin = src.subarray(20 + length)
  header.writeUInt32LE(20 + text.length + bin.length, 8)
  header.writeUInt32LE(text.length, 12)
  return { name: 'Серый куб.glb', mimeType: 'model/gltf-binary', buffer: Buffer.concat([header, text, bin]) }
}

await smoke(async h => {
  const { page } = h
  const number = async (path, value) => {
    const row = page.locator(`aside [data-prop="${path}"]`).first()
    await row.scrollIntoViewIfNeeded()
    await row.locator('[data-numfield]').first().click()
    await row.locator('input').fill(String(value))
    await row.locator('input').press('Enter')
    await h.wait(100)
  }
  const depth = async () => {
    const b = page.locator('[data-depth-block] [data-disclosure="Глубина"] > button')
    if (await b.getAttribute('aria-expanded') !== 'true') await b.click()
  }

  section('Непрозрачность не включает внутренние поверхности и лишний свет')
  for (const file of [helmet, path.join(FIX, 'models/Fox.glb'), cube]) {
    await h.reset([640, 480])
    const id = await h.media(file)
    await h.patch(id, { material: { receivesLight: false, castsShadow: false, receivesShadow: false } })
    const rms = []
    for (const rotation of [[0, 0, 0], [12, 28, 0], [0, 90, 0], [90, 0, 0], [120, 170, 15], [0, 180, 0], [210, 280, -30]]) {
      await h.set(id, 'rotation', rotation)
      await h.set(id, 'opacity', 1)
      await h.snap('opaque')
      await h.set(id, 'opacity', 0.998)
      await h.snap('fade')
      rms.push(await h.ev(() => {
        const A = window.__snaps.opaque.data, B = window.__snaps.fade.data
        let sum = 0, n = 0
        for (let i = 0; i < A.length; i += 4) for (let k = 0; k < 3; k++) if (A[i + k] > 4) { sum += (B[i + k] - A[i + k] * 0.998) ** 2; n++ }
        return n ? Math.sqrt(sum / n) : Infinity
      }))
    }
    // Два 8-битных кадра и MSAA: среднеквадратичная погрешность цвета — не больше одного уровня.
    ok(rms.every(r => r <= 1), `${path.basename(file)}: семь ракурсов, переход 99,8% → 100% без вспышки, RMS ≤1: ${rms.map(r => r.toFixed(3))}`)
  }
  await h.reset([640, 480])
  let id = await h.media(helmet)
  await h.patch(id, { duration: 3, material: { receivesLight: false, castsShadow: false, receivesShadow: false } })
  await page.locator('[data-side-tab="anim"]').click()
  await page.locator('[data-animation="enter"] [data-anim-library-open]').click()
  await page.locator('[data-anim-library] [data-anim-preset="model-fade"]').click()
  await page.mouse.move(900, 80)
  ok((await h.clip(id)).enter?.preset === 'model-fade', 'появление модели назначено мышью')
  await h.strip('v3-model-depth-fade', [0, 1, 3, 6, 9, 12, 15, 17, 18, 19], { cols: 5, width: 300 })

  section('Глубина поверхности: цвет по формуле, управление из правой панели')
  await h.reset([640, 480])
  await importFile(page, greyCube(), 1)
  id = await h.ev(() => window.__editor.getState().selection.at(-1))
  await h.patch(id, { duration: 3, modelEnv: 'none', material: { receivesLight: false, castsShadow: false, receivesShadow: false } })
  await h.set(id, 'rotation', [0, 45, 0])
  await page.locator('[data-tool3d]').click()
  await h.wait(300)
  await h.snap('depth-neutral')
  await depth()
  await number('depth.dark', 70)
  await h.snap('depth-dark')
  ok((await h.clip(id)).props['depth.dark'].v === 0.7, '«Темнее вдали» меняется через поле инспектора')
  const samples = await h.ev(async id => {
    const S = window.__editor.getState(), c = S.clips.find(c => c.id === id), P = S.project
    const M = window.__model3d, X = window.__transform, SP = window.__space
    const matrix = M.modelMatrix(X.worldMat4(S.clips, c, 0, 30, P), 480), pose = SP.framePose(P)
    // Куб со стороной 240, Y=45°: ближняя и дальняя Z равны ±120√2 независимо от рендера.
    const near = -120 * Math.SQRT2, far = 120 * Math.SQRT2, list = []
    for (let y = 160; y <= 320; y += 20) for (let x = 200; x <= 440; x += 20) {
      const ray = SP.rayAt(pose, x + 0.5, y + 0.5, P), hit = M.modelRay(c.assetId, matrix, ray.o, ray.d)
      if (hit) list.push({ x, y, f: (hit[2] - near) / (far - near) })
    }
    return list
  }, id)
  const checkColor = (name, kind) => h.ev(({ samples, name, kind }) => {
    const { data, W, H } = window.__snaps[name], base = 1.055 * 0.25 ** (1 / 2.4) - 0.055
    let max = 0
    for (const p of samples) {
      const at = ((H - 1 - p.y) * W + p.x) * 4
      // OUTPUT_FS добавляет известный шум ±0,499 уровня перед 8-битным округлением.
      const F = Math.fround, fract = x => x - Math.floor(x)
      const dot = F(F(F(p.x + 0.5) * F(0.06711056)) + F(F(H - p.y - 0.5) * F(0.00583715)))
      const noise = (fract(F(F(52.9829189) * fract(dot))) - 0.5) * 0.998
      for (let k = 0; k < 3; k++) {
        const b = 1.5 * 0.6 * (1 - p.f), fog = 0.8 * p.f
        const want = kind === 'dark' ? base * (1 - 0.7 * p.f) : kind === 'bright' ? base * (1 + b) / (1 + b * base) : kind === 'transparent' ? base * (1 - fog) : base * (1 - fog) + [0.08, 0.25, 0.6][k] * fog
        max = Math.max(max, Math.abs(data[at + k] - (want * 255 + noise)))
      }
    }
    return { max, count: samples.length }
  }, { samples, name, kind })
  let color = await checkColor('depth-dark', 'dark')
  ok(color.count >= 60 && color.max <= 1, `затемнение по настоящей Z поверхности: ${color.count} точек, ошибка ${color.max.toFixed(3)} ≤1 уровня`)
  await h.undo()
  await h.snap('depth-undone')
  await h.same('depth-neutral', 'depth-undone', 'одна отмена возвращает нейтральный кадр до байта')
  await number('depth.bright', 60)
  await h.snap('depth-bright')
  color = await checkColor('depth-bright', 'bright')
  ok(color.count >= 60 && color.max <= 1, `«Ярче вблизи» по формуле без пересвета: ${color.count} точек, ошибка ${color.max.toFixed(3)} ≤1 уровня`)
  await number('depth.bright', 0)
  await number('depth.fog', 80)
  await h.set(id, 'depth.fogColor', [0.08, 0.25, 0.6, 1])
  await h.snap('depth-fog')
  color = await checkColor('depth-fog', 'fog')
  ok(color.count >= 60 && color.max <= 1, `цветной туман по глубине: ${color.count} точек, ошибка ${color.max.toFixed(3)} ≤1 уровня`)
  await h.shot('v3-model-depth-panel')
  await h.set(id, 'depth.fogColor', [0.08, 0.25, 0.6, 0])
  await h.snap('depth-transparent')
  color = await checkColor('depth-transparent', 'transparent')
  ok(color.count >= 60 && color.max <= 1, `туман в прозрачность: ${color.count} точек, ошибка ${color.max.toFixed(3)} ≤1 уровня`)
  await number('depth.fog', 0)
  await h.snap('depth-zero')
  await h.same('depth-neutral', 'depth-zero', 'нулевые настройки глубины нейтральны до байта')
  await number('depth.blur', 30)
  await h.snap('depth-blur')
  const blurred = await h.diff('depth-neutral', 'depth-blur')
  ok(blurred.count > 10000, 'размытие вне фокуса действительно действует на объёмную модель')
  await number('depth.focus', 100)
  await h.snap('depth-refocus')
  await h.differs('depth-blur', 'depth-refocus', 'перевод фокуса меняет резкую часть модели', 5000)
  await h.keys(id, 'depth.focus', [[0, 0], [45, 1], [89, 0]])
  await h.snap('focus-key-start', 0)
  await h.snap('focus-key-middle', 45)
  await h.differs('focus-key-start', 'focus-key-middle', 'ключи переводят фокус между частями модели', 5000)
  await h.strip('v3-model-depth-cube', [0, 15, 30, 45, 60, 75, 89], { cols: 4, width: 300 })
  await h.stable(0, 'карта глубины и размытие повторяются после прыжка до байта')
  await h.reloadKeeps(0, 'перезагрузка сохраняет глубину и размытие модели')
  await h.select(id)
  await depth()
  await number('depth.blur', 0)
  await h.snap('depth-zero-after-reload')
  ok((await h.clip(id)).props['depth.blur'].v === 0, 'размытие можно полностью убрать после перезагрузки')

  section('Фокус камеры работает и у модели без наклона и кнопки 3D')
  await h.set(id, 'rotation', [0, 0, 0])
  await h.patch(id, { tool3d: false })
  await h.snap('no-camera')
  const focus = await h.add('Focus', {}, { 'focus.distance': 400, 'focus.blur': 0.6, 'focus.zone': 0 })
  await h.snap('camera-blur')
  await h.differs('no-camera', 'camera-blur', 'общий фокус камеры размывает настоящую модель', 10000)
  await h.select(id)
  await page.locator('[data-tool3d]').click()
  await depth()
  await page.locator('[data-depth-camera]').getByText('Своё', { exact: true }).click()
  await h.snap('own-sharp')
  await h.same('no-camera', 'own-sharp', '«Своё» с нулевым размытием возвращает резкую модель до байта')
  const commandFocus = value => h.ev(async ({ id, value }) => window.__commands.runCommand('clip_set', { id, path: 'depthFocus', value }), { id, value })
  let choice = await commandFocus('camera')
  ok(!choice.error && (await h.clip(id)).depthFocus === 'camera', 'команда включает общий фокус модели')
  await h.snap('command-camera')
  await h.same('camera-blur', 'command-camera', 'общий фокус через команду даёт тот же кадр, что интерфейс')
  choice = await commandFocus('own')
  ok(!choice.error && (await h.clip(id)).depthFocus === 'own', 'команда возвращает свой фокус модели')
  await h.snap('command-own')
  await h.same('own-sharp', 'command-own', 'свой нулевой фокус через команду тоже резкий до байта')
  await h.patch(focus, { hidden: true })
  await h.set(id, 'depth.blur', 16)
  const command = await h.ev(async id => window.__commands.runCommand('clip_set', { id, path: 'depth.dark', value: 0.25 }), id)
  ok(!command.error && (await h.clip(id)).props['depth.dark'].v === 0.25, 'параметры глубины доступны командам редактора')

  section('Превью равно настоящему экспорту до кодирования')
  const exported = await h.ev(async () => {
    const proto = Object.getPrototypeOf(window.__comp), original = proto.render, got = new Map(), frames = [0, 15, 45, 89], s = window.__editor.getState()
    proto.render = function(sc) {
      const result = original.call(this, sc), f = Math.round(sc.time * sc.project.fps)
      if (this !== window.__comp && frames.includes(f)) {
        const gl = this.gl, pixels = new Uint8Array(sc.W * sc.H * 4)
        gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, pixels); this.three.resetState(); got.set(f, pixels)
      }
      return result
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
  ok(exported.count === 4 && exported.diff === 0, `четыре кадра экспорта с глубиной и размытием равны превью: ${JSON.stringify(exported)}`)

  if (process.env.MODEL_BEFORE_URL) {
    section('Нейтральные старые кадры до байта против прежнего кода')
    const old = await open({ url: process.env.MODEL_BEFORE_URL })
    try {
      const scenes = [
        { name: 'куб', model: 0, rotation: [0, 0, 0] }, { name: 'куб повёрнут', model: 0, rotation: [32, 67, 14] },
        { name: 'шлем', model: 1, rotation: [12, 28, 0] }, { name: 'шлем сзади', model: 1, rotation: [0, 180, 0] },
        { name: 'плоскость', rotation: [0, 0, 0] }, { name: 'плоскость в 3D', rotation: [45, 30, 12] },
        { name: 'старая глубина плоскости', rotation: [45, 30, 12], depth: true },
      ]
      const setup = async page => {
        await page.evaluate(() => { window.__playback.pause(); window.__editor.setState({ clips: [], selection: [], subjects: [] }); window.__editor.getState().setProject({ width: 640, height: 480, fps: 30, background: '#112233', motionBlur: false, quality: 1 }); window.__playback.seek(0) })
        await importFile(page, greyCube(), 1)
        const grey = await page.evaluate(() => window.__editor.getState().selection.at(-1))
        await importFile(page, helmet, 2)
        const metal = await page.evaluate(() => window.__editor.getState().selection.at(-1))
        await page.evaluate(ids => { window.__neutralModels = ids.map(id => structuredClone(window.__editor.getState().clips.find(c => c.id === id))) }, [grey, metal])
      }
      const hashes = page => page.evaluate(async scenes => {
        const S = window.__editor, results = []
        for (const scene of scenes) {
          const c = scene.model !== undefined ? structuredClone(window.__neutralModels[scene.model]) : window.__project.newShapeClip(S.getState().project, 0, { duration: 3 }, { fill: [0.2, 0.6, 0.85, 1], size: [220, 160, 0] })
          c.enter = null; c.exit = null; c.start = 0; c.duration = 3; c.hidden = false; c.parent = null; c.link = null; c.effects = []; c.masks = []; c.modelEnv = scene.model === 0 ? 'none' : 'studio'; c.material = { receivesLight: false, castsShadow: false, receivesShadow: false }
          for (const [path, v] of Object.entries({ rotation: scene.rotation, position: [320, 240, 0], scale: scene.model !== undefined ? [0.5, 0.5, 1] : [1, 1, 1], opacity: 1, envLight: 1, 'depth.dark': scene.depth ? 0.4 : 0, 'depth.blur': scene.depth ? 12 : 0, 'depth.fog': 0, 'depth.bright': 0 })) c.props[path] = { v, keys: [] }
          S.setState({ clips: [c], selection: [] })
          const bytes = (await window.__frame.framePixels(0)).data
          results.push([...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].join(','))
        }
        return results
      }, scenes)
      await setup(old.page); await setup(page)
      const A = await hashes(old.page), B = await hashes(page)
      ok(A.every((v, i) => v === B[i]), `семь старых кадров совпадают до байта: ${scenes.filter((_, i) => A[i] !== B[i]).map(s => s.name).join(', ') || 'все'}`)
    } finally { await old.close() }
  }
})
