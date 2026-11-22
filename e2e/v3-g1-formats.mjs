/// G1, другие форматы: FBX, OBJ (+ MTL и текстуры), STL открываются слоем «Модель» — при импорте пересобираются в .glb.
/// Точная проверка — тот же куб в OBJ + MTL выглядит как в .glb; STL-башня высотой по Z стоит вертикально; настоящие файлы из примеров three.js.
/// Модели в e2e/fixtures/models (вне git): cube6.*, tower.stl — scripts/make-test-model.mjs, остальные — README там же.
import fs from 'node:fs'
import path from 'node:path'
import { FIX, ok, section, smoke } from './smoke.mjs'

const M = path.join(FIX, 'models')
if (!fs.existsSync(path.join(M, 'tower.stl'))) await import('../scripts/make-test-model.mjs')
const near = (a, b, tol) => a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) <= tol)
const show = (c) => `(${c.slice(0, 3).map(Math.round).join(', ')})`
const gray = (c) => Math.max(...c.slice(0, 3)) - Math.min(...c.slice(0, 3))

await smoke(async (h) => {
  const W = 1080, H = 1350
  const count = () => h.ev(() => window.__editor.getState().clips.length)
  const error = () => h.ev(() => window.__editor.getState().importError)
  /** Что легло в проект: заголовок .glb слоя */
  const glb = (id) => h.ev(async (id) => {
    const S = window.__editor.getState(), f = S.assets[S.clips.find((c) => c.id === id).assetId].file
    const b = await f.arrayBuffer(), n = new DataView(b).getUint32(12, true)
    const j = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 20, n)))
    return { name: f.name, images: (j.images ?? []).map((i) => i.mimeType), anims: (j.animations ?? []).length, lights: !!j.extensions?.KHR_lights_punctual, materials: (j.materials ?? []).length }
  }, id)
  /** Рамка того, что модель добавила к пустому кадру: доли кадра */
  const bbox = (name, bare) => h.ev(({ name, bare }) => {
    const a = window.__snaps[name], b = window.__snaps[bare], { W, H } = a
    let x0 = W, y0 = H, x1 = -1, y1 = -1
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4
      if (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]) < 9) continue
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
    }
    return { w: x1 - x0 + 1, h: y1 - y0 + 1, cx: (x0 + x1) / 2, cy: H - 1 - (y0 + y1) / 2 }
  }, { name, bare })

  section('OBJ + MTL: тот же куб, что в .glb')
  await h.reset([W, H])
  let id = await h.media(path.join(M, 'cube6.glb'))
  await h.set(id, 'rotation', [12, 28, 0])
  await h.snap('glb')
  await h.reset([W, H])
  id = await h.media([path.join(M, 'cube6.obj'), path.join(M, 'cube6.mtl')])
  const c = await h.clip(id)
  ok((await count()) === 1 && c.kind === 'model' && !(await error()), `.obj с .mtl — один слой «Модель», .mtl своим слоем не стал, ошибок нет: слоёв ${await count()}`)
  const info = await glb(id)
  ok(info.name === 'cube6.glb' && info.materials === 6, `в проекте хранится .glb с шестью материалами из .mtl: ${info.name}, ${info.materials}`)
  await h.set(id, 'rotation', [12, 28, 0])
  await h.snap('obj')
  // Цвет MTL — sRGB, матовый (Ks 0): после перевода в PBR те же числа, что у куба в .glb. ±2 — округление при пересчёте цвета в линейный и обратно
  for (const p of [[0.45, 0.5], [0.62, 0.5], [0.5, 0.36]]) {
    const a = await h.px('obj', ...p), b = await h.px('glb', ...p)
    ok(near(a, b, 2), `грань в ${p}: OBJ ${show(a)} = GLB ${show(b)} ±2`)
  }
  await h.png('v3-g1f-obj-cube', 0)

  section('OBJ без своего .mtl: серый и подсказка')
  await h.reset([W, H])
  id = await h.media(path.join(M, 'cube6.obj'))
  await h.set(id, 'rotation', [0, 0, 0])
  await h.snap('bareObj')
  const g = await h.px('bareObj', 0.5, 0.5)
  ok(gray(g) <= 2 && g[0] > 100 && g[0] < 245, `модель открылась нейтрально-серой и не пересвечена: ${show(g)}`)
  const e1 = await error()
  ok(/cube6\.obj/.test(e1 ?? '') && /«cube6\.mtl»/.test(e1 ?? ''), `подсказка, какого файла не хватает: ${e1}`)

  section('STL: высота по Z стоит вертикально')
  await h.reset([W, H])
  await h.snap('empty')
  id = await h.media(path.join(M, 'tower.stl'))
  await h.set(id, 'rotation', [0, 0, 0])
  await h.snap('tower')
  const t = await bbox('tower', 'empty')
  // Башня 0,5 × 0,5 × 1: спереди видна стена вдвое выше ширины (перспектива камеры её чуть меняет)
  ok(Math.abs(t.h / t.w - 2) < 0.15, `башня стоит: ${t.w}×${t.h} пикселей, отношение ${(t.h / t.w).toFixed(2)} ≈ 2`)
  const tg = await h.px('tower', 0.5, 0.5)
  ok(gray(tg) <= 2 && tg[0] > 100 && tg[0] < 245, `STL без цвета — нейтральный серый, не пересвечен: ${show(tg)}`)
  ok(!(await error()), 'ошибок импорта нет')

  section('STL с цветом')
  await h.reset([W, H])
  id = await h.media(path.join(M, 'colored.stl'))
  await h.snap('colored')
  const sat = await h.ev(() => {
    const { data } = window.__snaps.colored
    let n = 0
    for (let i = 0; i < data.length; i += 4) if (Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) > 60) n++
    return n
  })
  ok(sat > 2000, `цвета граней из файла видны: насыщенных пикселей ${sat}`)
  await h.png('v3-g1f-stl', 0)

  section('OBJ с текстурами: male02')
  await h.reset([W, H])
  const dir = path.join(M, 'male02')
  id = await h.media(fs.readdirSync(dir).filter((f) => !f.endsWith('.txt')).map((f) => path.join(dir, f)))
  const mi = await glb(id)
  ok((await count()) === 1 && !(await error()), `.obj, .mtl и три .JPG — один слой, картинки своими слоями не стали: слоёв ${await count()}, ошибка ${await error()}`)
  ok(mi.images.length >= 2 && mi.images.every((m) => m === 'image/jpeg'), `текстуры внутри .glb и остались JPEG: ${mi.images.join(', ')}`)
  await h.set(id, 'rotation', [0, 0, 0])
  await h.snap('male')
  // Костюм серый и в текстуре: цвет текстуры виден по лицу, рукам и волосам
  const warm = await h.ev(() => {
    const { data } = window.__snaps.male
    let n = 0
    for (let i = 0; i < data.length; i += 4) if (data[i] - data[i + 2] > 25) n++
    return n
  })
  ok(warm > 1000, `на модели цвет текстуры (кожа, волосы), а не ровный серый: тёплых пикселей ${warm}`)
  await h.png('v3-g1f-male02', 0)

  section('FBX с анимацией: Samba Dancing')
  await h.reset([W, H])
  await h.snap('empty')
  id = await h.media(path.join(M, 'fbx', 'Samba Dancing.fbx'))
  const fi = await glb(id)
  ok((await h.clip(id)).kind === 'model' && fi.anims >= 1 && !fi.lights, `FBX стал моделью, анимация перенесена, своего света нет: анимаций ${fi.anims}, свет ${fi.lights}`)
  await h.set(id, 'rotation', [0, 0, 0])
  await h.snap('samba')
  const s = await bbox('samba', 'empty')
  // Рамка модели — половина меньшей стороны кадра (540) по наибольшему размеру; перспектива камеры меняет её на проценты
  ok(Math.abs(Math.max(s.w, s.h) - 540) < 40 && Math.abs(s.cx - 540) < 20 && Math.abs(s.cy - 675) < 40, `фигура со скелетом в центре кадра и своего размера: ${s.w}×${s.h}, центр ${s.cx}, ${s.cy}`)
  await h.png('v3-g1f-fbx', 0)

  section('Другие форматы: подсказка')
  await h.reset([W, H])
  await h.page.locator('input[type=file]').first().setInputFiles({ name: 'scene.blend', mimeType: 'application/octet-stream', buffer: Buffer.from('BLENDER') })
  await h.page.waitForFunction(() => !!window.__editor.getState().importError, null, { timeout: 5000 })
  const e2 = await error()
  ok(/scene\.blend/.test(e2) && /GLB/.test(e2) && (await count()) === 0, `.blend: ${e2}`)

  section('Перезагрузка')
  await h.reset([W, H])
  id = await h.media([path.join(M, 'cube6.obj'), path.join(M, 'cube6.mtl')])
  await h.set(id, 'rotation', [12, 28, 0])
  await h.stable(0)
  await h.reloadKeeps(0)
})
