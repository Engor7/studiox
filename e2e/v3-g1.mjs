/// G1: 3D-модель — объект сцены. Цвет как у чистой страницы three.js, поворот слоя, свет и тень проекта, глубина с плоскими слоями,
/// Draco, KTX2 и meshopt, клик по силуэту, эффект на модели, кольца 3D. Сценарии: шлем с оборотом, свет и тень на фото, полёт сквозь текст.
/// Модели в e2e/fixtures/models (вне git): cube6.glb — scripts/make-test-model.mjs, остальные — Khronos glTF-Sample-Assets (README там же).
import fs from 'node:fs'
import path from 'node:path'
import { FIX, ok, section, smoke } from './smoke.mjs'
import { refFrame } from './ref3d.mjs'

const M = path.join(FIX, 'models')
const cube = path.join(M, 'cube6.glb')
if (!fs.existsSync(cube)) await import('../scripts/make-test-model.mjs')
const helmet = path.join(M, 'DamagedHelmet.glb')
const near = (a, b, tol) => a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) <= tol)
const show = (c) => `(${c.slice(0, 3).join(', ')})`

await smoke(async (h) => {
  const ctx = h.page.context()
  const W = 1080, H = 1350, side = 540
  const rot = (id, r) => h.set(id, 'rotation', r)
  /** Средний цвет по прямоугольнику долей кадра */
  const mean = (name, x0, y0, x1, y1) => h.ev(({ name, x0, y0, x1, y1 }) => {
    const { data, W, H } = window.__snaps[name], s = [0, 0, 0]
    let n = 0
    for (let y = Math.round(y0 * H); y < Math.round(y1 * H); y++) for (let x = Math.round(x0 * W); x < Math.round(x1 * W); x++) {
      const i = ((H - 1 - y) * W + x) * 4
      s[0] += data[i]; s[1] += data[i + 1]; s[2] += data[i + 2]; n++
    }
    return s.map((v) => v / n)
  }, { name, x0, y0, x1, y1 })

  section('Цвет и поворот: как на чистой странице three.js')
  await h.reset([W, H])
  let id = await h.media(cube)
  const c0 = await h.clip(id)
  ok(c0.kind === 'model' && c0.props.scale.v[0] === 0.5 && c0.props.rotation.v[0] !== 0, `файл стал слоем «Модель» на половину меньшей стороны, чуть повёрнут: ${c0.props.rotation.v}`)
  await h.png('v3-g1-cube-default', 0)
  await rot(id, [0, 0, 0])
  await h.snap('cube0')
  const ref0 = await refFrame(ctx, cube, { W, H, side })
  for (const p of [[0.5, 0.5], [0.42, 0.45], [0.58, 0.56]]) {
    const a = await h.px('cube0', ...p), b = ref0.rgba(...p)
    ok(near(a, b, 6), `передняя грань в ${p}: ${show(a)} ≈ three.js ${show(b)} ±6`)
  }
  await rot(id, [0, 90, 0])
  await h.snap('cube90')
  const ref90 = await refFrame(ctx, cube, { W, H, side, rotation: [0, 90, 0] })
  const a90 = await h.px('cube90', 0.5, 0.5), b90 = ref90.rgba(0.5, 0.5)
  ok(near(a90, b90, 10) && !near(a90, await h.px('cube0', 0.5, 0.5), 40), `Y 90°: в центре другая грань ${show(a90)} ≈ three.js ${show(b90)} ±10`)
  await rot(id, [12, 28, 0])
  await h.snap('cubeR')
  const refR = await refFrame(ctx, cube, { W, H, side, rotation: [12, 28, 0] })
  for (const p of [[0.45, 0.5], [0.62, 0.5], [0.5, 0.36]]) {
    const a = await h.px('cubeR', ...p), b = refR.rgba(...p)
    ok(near(a, b, 6), `наклонённый куб в ${p}: ${show(a)} ≈ three.js ${show(b)} ±6`)
  }

  section('Свет проекта: красный справа')
  await rot(id, [0, 0, 0])
  await h.set(id, 'envLight', 0.15)
  await h.snap('unlit')
  const halves = async (name) => [(await mean(name, 0.3, 0.4, 0.49, 0.6))[0], (await mean(name, 0.51, 0.4, 0.7, 0.6))[0]]
  const [l0, r0] = await halves('unlit')
  ok(Math.abs(r0 - l0) < 5, `без света половины грани равны: ${l0.toFixed(1)} / ${r0.toFixed(1)}`)
  const light = await h.ev(() => {
    const S = window.__editor.getState()
    const c = window.__project.newLightClip(S.project, 0, 'point', { castShadow: false, duration: 4 }, { position: [850, 675, -500], lightColor: [1, 0, 0, 1], intensity: 1 })
    S.addClip(c)
    return c.id
  })
  await h.snap('lit')
  const [l1, r1] = await halves('lit')
  ok(r1 - l1 >= 20, `красный свет справа: правая половина краснее на ${(r1 - l1).toFixed(1)} (${l1.toFixed(1)} → ${r1.toFixed(1)})`)
  await h.ev((id) => window.__editor.getState().removeClip?.(id) ?? window.__editor.setState((s) => ({ clips: s.clips.filter((c) => c.id !== id) })), light)

  section('Тень модели на фото')
  await h.reset([W, H])
  const photo = await h.photo()
  await h.set(photo, 'position', [540, 675, 400])
  await h.set(photo, 'scale', [1.4, 1.4, 1])
  id = await h.media(cube)
  await rot(id, [12, 28, 0])
  const sun = await h.ev(() => {
    const S = window.__editor.getState()
    const c = window.__project.newLightClip(S.project, 0, 'point', { castShadow: true, duration: 4 }, { position: [900, 250, -700], intensity: 1, shadowSoft: 8, shadowDensity: 0.8 })
    S.addClip(c)
    return c.id
  })
  await h.snap('shadowOn')
  await h.patch(sun, { castShadow: false })
  await h.snap('shadowOff')
  await h.patch(id, { hidden: true })
  await h.snap('photoOnly')
  await h.patch(id, { hidden: false })
  const dark = await h.ev(() => {
    const on = window.__snaps.shadowOn.data, off = window.__snaps.shadowOff.data, bare = window.__snaps.photoOnly.data, { W, H } = window.__snaps.shadowOn
    // Блоки 24×24 фото, где модели нет: насколько тень темнее того же места без тени
    let best = 0
    for (let by = 0; by + 24 <= H; by += 12) for (let bx = 0; bx + 24 <= W; bx += 12) {
      let d = 0, n = 0, model = false
      for (let y = by; y < by + 24 && !model; y++) for (let x = bx; x < bx + 24; x++) {
        const i = (y * W + x) * 4
        if (Math.abs(off[i] - bare[i]) + Math.abs(off[i + 1] - bare[i + 1]) > 6) { model = true; break }
        d += (off[i] + off[i + 1] + off[i + 2] - on[i] - on[i + 1] - on[i + 2]) / 3
        n++
      }
      if (!model && n) best = Math.max(best, d / n)
    }
    return best
  })
  ok(dark >= 15, `тень модели на фото темнее на ${dark.toFixed(1)} уровней`)

  section('Глубина: ближе закрывает модель, дальше закрыт моделью')
  await h.reset([W, H])
  id = await h.media(cube)
  await rot(id, [0, 0, 0])
  await h.snap('alone')
  const modelColor = await h.px('alone', 0.5, 0.5)
  const card = await h.shape([0.1, 0.35, 0.9, 1], [1300, 200], { position: [540, 675, -500] })
  await h.snap('front')
  ok(near(await h.px('front', 0.5, 0.5), [26, 89, 230], 3), `фигура ближе модели перекрывает её: ${show(await h.px('front', 0.5, 0.5))}`)
  await h.set(card, 'position', [540, 675, 500])
  await h.snap('back')
  ok(near(await h.px('back', 0.5, 0.5), modelColor, 2) && near(await h.px('back', 0.1, 0.5), [26, 89, 230], 3), `фигура дальше закрыта моделью: ${show(await h.px('back', 0.5, 0.5))} = ${show(modelColor)}`)
  await h.set(card, 'position', [540, 675, 0])
  await h.snap('cross')
  ok(near(await h.px('cross', 0.5, 0.5), modelColor, 2) && near(await h.px('cross', 0.1, 0.5), [26, 89, 230], 3), 'фигура в Z = 0 проходит сквозь модель: в центре модель, по краю фигура')
  await h.ev((id) => window.__editor.setState((s) => ({ clips: s.clips.filter((c) => c.id !== id) })), card)

  section('Клик по силуэту, кольца 3D')
  await rot(id, [12, 28, 0])
  await h.ev(() => window.__editor.getState().setSelection([]))
  await h.wait(200)
  await h.clickAt(0.5, 0.5)
  ok((await h.ev(() => window.__editor.getState().selection)).includes(id), 'клик по модели выделяет её')
  // Угол рамки модели: квадрат вокруг объёма на экране, у наклонённого куба угол пуст
  const corner = await h.ev(() => {
    const f = document.querySelector('[data-selection-frame]')
    const b = f.ownerSVGElement.getBoundingClientRect()
    const q = f.getAttribute('points').trim().split(/\s+/).map((p) => p.split(',').map(Number))
    return { x: b.left + q[0][0] + (q[2][0] - q[0][0]) * 0.05, y: b.top + q[0][1] + (q[2][1] - q[0][1]) * 0.05 }
  })
  await h.ev(() => window.__editor.getState().setSelection([]))
  await h.wait(150)
  await h.page.mouse.click(corner.x, corner.y)
  await h.wait(100)
  ok(!(await h.ev(() => window.__editor.getState().selection)).includes(id), 'клик в угол рамки мимо силуэта модель не выделяет')
  await h.select(id)
  await h.wait(150)
  await h.page.locator('[data-tool3d]').first().click()
  await h.wait(200)
  const before = (await h.clip(id)).props.rotation.v[1]
  await h.snap('ringA')
  const g = await h.ev(() => {
    const g = document.querySelector('[data-gizmo="rotate:1"]')
    const b = g.ownerSVGElement.getBoundingClientRect()
    const p = g.querySelector('[data-ring]').getAttribute('d').match(/-?[\d.]+/g).map(Number)
    const hit = (x, y) => document.elementFromPoint(x, y)?.closest('[data-gizmo]')?.getAttribute('data-gizmo') === 'rotate:1'
    for (let i = 0; i < 72; i++) {
      const at = (n) => ({ x: b.left + p[(n % 72) * 2], y: b.top + p[(n % 72) * 2 + 1] })
      if (hit(at(i).x, at(i).y)) return { a: at(i), b: at(i + 10) }
    }
    return null
  })
  ok(!!g, 'кольцо Y доступно мышью')
  if (g) {
    await h.page.mouse.move(g.a.x, g.a.y)
    await h.page.mouse.down()
    await h.page.mouse.move(g.b.x, g.b.y, { steps: 10 })
    await h.page.mouse.up()
    await h.wait(150)
  }
  const after = (await h.clip(id)).props.rotation.v[1]
  await h.snap('ringB')
  ok(Math.abs(after - before) > 10, `кольцо Y поворачивает модель: ${before.toFixed(1)}° → ${after.toFixed(1)}°`)
  await h.differs('ringA', 'ringB', 'кадр после кольца другой', 1000)
  await h.shot('v3-g1-panel')

  section('Эффект на модели')
  await h.snap('noFx')
  const fx = await h.fx(id, 'gaussBlur', { amount: 12 })
  await h.snap('blur')
  await h.differs('noFx', 'blur', 'размытие меняет модель', 5000)
  const edge = await h.ev(() => {
    // Размытие выводит модель за её силуэт: пикселей с моделью больше
    const count = (d) => { let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 9) n++; return n }
    return [count(window.__snaps.noFx.data), count(window.__snaps.blur.data)]
  })
  ok(edge[1] > edge[0] * 1.01, `размытие выходит за силуэт: ${edge[0]} → ${edge[1]} пикселей`)
  await h.ev(({ id, fx }) => window.__effects.removeEffect?.(id, fx), { id, fx })

  section('Draco, KTX2, meshopt')
  for (const [name, plain, packed] of [
    ['Draco (.gltf с .bin и картинками)', path.join(M, 'Avocado.glb'), fs.readdirSync(path.join(M, 'avocado-draco')).map((f) => path.join(M, 'avocado-draco', f))],
    ['KTX2 + Draco', path.join(M, 'ABeautifulGame.glb'), path.join(M, 'ABeautifulGame-ktx-draco.glb')],
  ]) {
    await h.reset([W, H])
    const a = await h.media(plain)
    await h.snap('plain')
    await h.ev((id) => window.__editor.setState((s) => ({ clips: s.clips.filter((c) => c.id !== id) })), a)
    const b = await h.media(packed)
    const clip = await h.clip(b)
    await h.snap('packed')
    const pts = [[0.5, 0.5], [0.45, 0.55], [0.55, 0.45]]
    const diffs = []
    for (const p of pts) diffs.push([await h.px('plain', ...p), await h.px('packed', ...p)])
    ok(clip?.kind === 'model' && diffs.every(([x, y]) => near(x, y, 6)), `${name}: открылся и выглядит как обычный вариант ±6: ${diffs.map(([x, y]) => `${show(x)}/${show(y)}`).join(' ')}`)
  }

  section('Шлем в кадре: оборот за 4 с')
  await h.reset([W, H])
  id = await h.media(helmet)
  await h.keys(id, 'rotation', [[0, [12, 0, 0]], [120, [12, 360, 0]]])
  await h.patch(id, { duration: 4 })
  await h.strip('v3-g1-helmet', [0, 15, 30, 45, 60, 75, 90, 105])
  await h.moves(0, 30)

  section('Свет и тень: фото, модель, оранжевый свет справа')
  await h.reset([W, H])
  const back = await h.photo()
  id = await h.media(helmet)
  await h.set(back, 'position', [540, 675, 350])
  await h.set(back, 'scale', [1.4, 1.4, 1])
  await h.set(id, 'envLight', 0.6)
  await h.ev(() => {
    const S = window.__editor.getState()
    S.addClip(window.__project.newLightClip(S.project, 0, 'point', { castShadow: true, duration: 4 }, { position: [1050, 420, -500], lightColor: [1, 0.55, 0.2, 1], intensity: 1.3, shadowSoft: 14 }))
  })
  await h.png('v3-g1-light', 0)

  section('Сквозь текст')
  await h.reset([W, H])
  await h.text('ТЕКСТ', { position: [540, 675, 0], fontSize: 250 })
  id = await h.media(helmet)
  await h.keys(id, 'position', [[0, [540, 675, -300]], [90, [540, 675, 300]]])
  await h.strip('v3-g1-depth', [0, 20, 40, 50, 60, 89])
  await h.snap('d0', 0)
  await h.snap('d89', 89)
  // Буква «К» в середине: в начале её закрывает шлем, в конце она поверх шлема и белая
  const k0 = await h.px('d0', 0.5, 0.5), k89 = await h.px('d89', 0.5, 0.5)
  ok(!near(k0, [255, 255, 255], 30) && near(k89, [255, 255, 255], 12), `сначала шлем перед текстом ${show(k0)}, потом за ним ${show(k89)}`)

  section('Повтор и перезагрузка')
  await h.stable(7)
  await h.reloadKeeps(7)
})
