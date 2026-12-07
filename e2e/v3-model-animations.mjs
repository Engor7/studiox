/// Появления моделей: отдельная библиотека, объёмные миниатюры, настоящее движение, монтаж, сохранение и экспорт.
import fs from 'node:fs'
import path from 'node:path'
import { FIX, OUT, ok, section, smoke } from './smoke.mjs'
import { writeStrip } from './strip.mjs'

const cube = path.join(FIX, 'models/cube6.glb')
if (!fs.existsSync(cube)) await import('../scripts/make-test-model.mjs')
const canonical = v => JSON.stringify(v, (_, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x)

await smoke(async h => {
  const { page } = h
  const load = () => h.ev(async () => { window.MA = await import('/src/lib/enterExit.ts') })
  const apply = (id, edge, preset, frames = 30) => h.ev(({ id, edge, preset, frames }) => window.__animations.applyAnimation(id, edge, preset, frames), { id, edge, preset, frames })
  const document = () => h.ev(() => JSON.stringify(window.__editor.getState().clips))
  await load()
  await h.reset([640, 480])
  const id = await h.media(cube)
  await h.patch(id, { duration: 3, material: { ...(await h.clip(id)).material, castsShadow: false } })
  await h.select(id)
  await h.ev(() => window.__playback.seek(1.5))
  await page.locator('[data-side-tab="anim"]').click()
  const card = page.locator('[data-animation="enter"]')
  const library = page.locator('[data-anim-library]')
  const presets = await h.ev(() => window.MA.MODEL_ANIM_PRESETS.map(p => ({ id: p.id, name: p.name, group: p.group })))

  section('Модель видит только свои анимации, с объёмными миниатюрами')
  const quick = await card.locator('[data-anim-preset]').evaluateAll(nodes => nodes.map(n => n.dataset.animPreset))
  ok(presets.length === 18 && quick.length === 6 && quick.every(p => presets.some(q => q.id === p)), '18 анимаций модели; шесть быстрых принадлежат только этому набору')
  ok(await card.locator('[data-anim-model-thumb]').count() === 6 && await card.locator('[data-anim-scopes]').count() === 0, 'миниатюры — кубы с шестью гранями; текстовых вкладок нет')
  await card.locator('[data-anim-library-open]').click()
  ok(await library.getAttribute('data-anim-library-scope') === 'model' && await library.locator('[data-anim-preset]').count() === 18, 'открылась библиотека именно 3D-модели')
  ok(await library.locator('[data-anim-category="jelly"]').count() === 0 && await library.locator('[data-anim-category="line"]').count() === 0, 'пластичные деформации картинок и прорисовка линий не предлагаются')
  await page.locator('[data-anim-category="3d"]').click()
  ok(await library.locator('[data-anim-preset]').count() === presets.filter(p => p.group === '3d').length, 'категория 3D показывает пространственные траектории моделей')
  await page.locator('[data-anim-category="all"]').click()
  await page.locator('[data-anim-search]').fill('штопор')
  ok(await library.locator('[data-anim-preset]').count() === 1 && await library.locator('[data-anim-preset="model-corkscrew"]').count() === 1, 'поиск находит Штопор')
  await page.locator('[data-anim-search]').fill('нет такой анимации')
  await h.shot('v3-model-animations-empty-search')
  ok(await library.getByText('По этому запросу ничего не найдено').isVisible(), 'пустой поиск понятен')
  await page.locator('[data-anim-search]').fill('')
  await h.shot('v3-model-animations-library')
  const before = await document(), time = await h.ev(() => window.__editor.getState().time)
  await h.ev(() => window.__history.resetHistory())
  await library.locator('[data-anim-preset="model-turn"]').hover()
  await h.wait(220)
  const hover = await h.ev(() => ({ p: window.__editor.getState().animPreview, time: window.__editor.getState().time, undo: window.__editor.getState().canUndo }))
  ok(hover.p?.animation.preset === 'model-turn' && hover.time === time && !hover.undo && await document() === before, 'наведение показывает пресет на модели без правки времени, документа и истории')
  ok(!(await page.locator('[data-stage-editing-overlays]').isVisible()), 'при просмотре пресета редактирующая рамка скрыта')
  await page.keyboard.press('Escape')
  await page.mouse.move(900, 80)
  ok(await library.count() === 0 && await h.ev(() => window.__editor.getState().animPreview === null), 'Escape убрал библиотеку и временную позу')

  section('Применение мышью и настройки только для объёмного объекта')
  await card.locator('[data-anim-preset="model-rise"]').click()
  await page.mouse.move(900, 80)
  const chosen = await h.clip(id)
  ok(chosen.enter?.preset === 'model-rise' && chosen.enter.frames === 24, 'нажатие применило Подъём с собственной длительностью 0,8 с')
  ok(await card.getByText('Пластичность', { exact: true }).count() === 0 && await card.locator('[data-anim-param="blur"]').count() === 0, 'нет плоского желе и размытия, которое превращало бы модель в картинку')
  await h.shot('v3-model-animations-panel')
  await h.undo()
  ok((await h.clip(id)).enter === null, 'назначение анимации отменяется одним шагом')
  await h.ev(() => window.__history.redo())
  ok((await h.clip(id)).enter?.preset === 'model-rise', 'повтор возвращает всю анимацию')
  const exit = page.locator('[data-animation="exit"]')
  await exit.locator('[data-anim-preset="model-turn"]').click()
  await page.mouse.move(900, 80)
  ok((await h.clip(id)).exit?.preset === 'model-turn', 'исчезновение тоже назначается мышью')

  section('Формула движения и сохранение настоящего объёма')
  const math = await h.ev(id => {
    const S = window.__editor.getState(), c = S.clips.find(c => c.id === id), A = window.MA, X = window.__transform
    const original = { ...c, enter: null, exit: null }, animated = { ...original, enter: A.makeAnim('model-rise', 24) }
    const base = X.evalTransform(original, 0.4, 30, S.project), tf = X.evalTransform(animated, 0.4, 30, S.project)
    // outCubic(1/2) = 7/8: осталось ровно 1/8 сдвига, наклона и масштаба.
    return { position: tf.position.map((v, i) => v - base.position[i]), rx: tf.rotX - base.rotX, scale: tf.scale[0] / base.scale[0], opacity: tf.opacity }
  }, id)
  ok(Math.abs(math.position[1] - 14.4) < 1e-9 && Math.abs(math.position[2] - 4.8) < 1e-9 && Math.abs(math.rx + 2) < 1e-9 && Math.abs(math.scale - 0.98125) < 1e-9 && math.opacity === 0.875, `половина Подъёма: Y=14,4, Z=4,8, X=−2°, масштаб=98,125%, альфа=87,5%: ${JSON.stringify(math)}`)
  const geometry = await h.ev(async id => {
    const S = window.__editor.getState(), c = S.clips.find(c => c.id === id), A = window.MA, X = window.__transform, M = await import('/src/lib/model3d.ts')
    const bad = [], signatures = []
    for (const p of A.MODEL_ANIM_PRESETS) {
      const clip = { ...c, enter: A.makeAnim(p.id, 30), exit: null }, samples = []
      for (let f = 0; f <= 30; f++) {
        const tf = X.evalTransform(clip, f / 30, 30, S.project), m = M.modelMatrix(X.localMat4(tf), 480)
        const axes = [Math.hypot(...m.slice(0, 3)), Math.hypot(...m.slice(4, 7)), Math.hypot(...m.slice(8, 11))]
        if (axes.some(v => !Number.isFinite(v) || Math.abs(v - axes[0]) > 1e-7)) bad.push(`${p.id}:${f}`)
        if ([6, 15, 24].includes(f)) samples.push([tf.position, tf.rotX, tf.rotY, tf.rotZ, tf.scale, tf.opacity])
      }
      signatures.push(JSON.stringify(samples))
    }
    return { bad, different: new Set(signatures).size }
  }, id)
  ok(!geometry.bad.length && geometry.different === 18, `у всех 18 разные движения; объём на всех кадрах пропорционален: ${JSON.stringify(geometry)}`)

  section('Настоящие кадры всех пресетов: скрытые края и нейтральная середина')
  await apply(id, 'enter', null)
  await apply(id, 'exit', null)
  await h.snap('neutral', 40)
  const tiles = []
  for (const p of presets) {
    await apply(id, 'enter', p.id)
    await apply(id, 'exit', p.id)
    await h.snap('start', 0)
    await h.snap('end', 89)
    const edges = await h.ev(() => ['start', 'end'].map(name => window.__snaps[name].data.some((v, i) => i % 4 !== 3 && v !== 0)))
    await h.snap('middle', 40)
    const d = await h.diff('neutral', 'middle')
    ok(edges.every(v => !v) && d.count === 0, `${p.name}: первый и последний кадры пустые, середина равна модели без анимации до байта`)
    const png = await h.ev(n => window.__frame.framePng(n), 9)
    tiles.push({ png, label: p.name })
  }
  await writeStrip(page, path.join(OUT, 'v3-model-animations-all.png'), tiles, { cols: 6, width: 240 })
  await apply(id, 'enter', 'model-orbit')
  await apply(id, 'exit', 'model-orbit')
  await h.strip('v3-model-animations-orbit', [0, 3, 6, 10, 15, 21, 27, 30, 59, 62, 68, 74, 80, 84, 87, 89], { cols: 8, width: 240 })
  await h.stable(10, 'кадр движения после прыжка повторяется до байта')

  section('Предпросмотр той же позы, смешанное выделение и команды')
  const preview = await h.ev(async id => {
    const S = window.__editor.getState(), c = S.clips.find(c => c.id === id), X = window.__transform
    const { previewAnimation } = await import('/src/lib/animationPreview.ts'), bad = []
    for (const p of window.MA.MODEL_ANIM_PRESETS) for (const edge of ['enter', 'exit']) {
      const a = window.MA.makeAnim(p.id, 30), t = edge === 'enter' ? 0.4 : (59 + 12) / 30
      const bare = { ...c, enter: null, exit: null }, actual = { ...bare, [edge]: a }
      const shown = previewAnimation([bare], { clipId: c.id, edge, animation: a, progress: 0.4 }, 1.5, S.project)[0]
      const A = X.evalTransform(actual, t, 30, S.project), B = X.evalTransform(shown, 1.5, 30, S.project)
      // 1e−9 — только ошибка арифметики при двух эквивалентных шкалах времени.
      if (Object.keys(A).some(key => (Array.isArray(A[key]) ? A[key].some((v, i) => Math.abs(v - B[key][i]) > 1e-9) : Math.abs(A[key] - B[key]) > 1e-9))) bad.push(`${p.id}:${edge}`)
    }
    return bad
  }, id)
  ok(!preview.length, `предпросмотр и назначение дают ту же позу у всех моделей, оба края: ${preview}`)
  const shape = await h.shape(), text = await h.text('ТЕКСТ')
  await h.select([shape, id])
  await apply(id, 'enter', null)
  await h.ev(id => window.__animations.applySelectedAnimation(id, 'enter', 'model-pop'), id)
  ok((await h.clip(id)).enter?.preset === 'model-pop' && (await h.clip(shape)).enter === null, 'смешанное выделение: анимация модели не попала на фигуру')
  await h.ev(id => window.__animations.applySelectedAnimation(id, 'enter', 'rise'), shape)
  ok((await h.clip(id)).enter?.preset === 'model-pop' && (await h.clip(shape)).enter?.preset === 'rise', 'общий пресет фигуры не перезаписал появление модели')
  await h.select(text)
  await card.locator('[data-anim-library-open]').click()
  ok(await library.locator('[data-anim-preset^="model-"]').count() === 0 && await library.getAttribute('data-anim-library-scope') === 'text', 'после выбора текста — только библиотека текста, без моделей')
  await page.keyboard.press('Escape')
  await h.select(shape)
  await card.locator('[data-anim-library-open]').click()
  ok(await library.locator('[data-anim-preset^="model-"]').count() === 0 && await library.locator('[data-anim-preset="rise"]').count() === 1, 'у фигуры прежние анимации слоя, без пресетов моделей')
  await page.keyboard.press('Escape')
  const commands = await h.ev(async ({ id, shape }) => {
    const C = window.__commands, listed = await C.runCommand('catalog', { what: 'animations' })
    const run = async args => { try { return await C.runCommand('clip_animate', args) } catch (e) { return { error: e.message } } }
    const good = await run({ id, edge: 'enter', preset: 'model-depth' })
    const wrong = await run({ id, edge: 'enter', preset: 'rise' })
    const wrongShape = await run({ id: shape, edge: 'enter', preset: 'model-pop' })
    return { count: listed.filter(p => p.only === 'model').length, good, wrong, wrongShape }
  }, { id, shape })
  ok(commands.count === 18 && !commands.good.error && (await h.clip(id)).enter.frames === 29, 'команды видят 18 пресетов модели и назначают собственную длительность')
  ok(commands.wrong.error && commands.wrongShape.error && (await h.clip(id)).enter.preset === 'model-depth', 'команды явно отклоняют несовместимый вид слоя, не меняя документ')
  await h.patch(shape, { hidden: true })
  await h.patch(text, { hidden: true })
  await h.select(id)

  section('Монтаж, папка, копия и сохранение')
  await apply(id, 'enter', 'model-orbit')
  await apply(id, 'exit', 'model-tumble')
  await h.snap('beforeCut', 10)
  await h.ev(id => window.__cuts.splitClip(id, 1.5), id)
  await h.snap('afterCut', 10)
  await h.same('beforeCut', 'afterCut', 'разрез середины сохраняет входящий кадр')
  const parts = await h.ev(id => { const s = window.__editor.getState(), c = s.clips.find(c => c.id === id); return s.clips.filter(c1 => c1.track === c.track).sort((a, b) => a.start - b.start).map(c => ({ enter: c.enter, exit: c.exit })) }, id)
  ok(parts.length === 2 && parts[0].enter?.preset === 'model-orbit' && parts[0].exit === null && parts[1].enter === null && parts[1].exit?.preset === 'model-tumble', 'разрез оставляет анимации на внешних краях')
  await h.undo()
  const copy = await h.ev(id => window.__edit.duplicateClip(id, false), id)
  ok(canonical((await h.clip(copy)).enter) === canonical((await h.clip(id)).enter), 'копия модели сохраняет собственные позы появления')
  await h.undo()
  await h.select(id)
  await h.ev(() => window.__groups.groupSelection())
  await h.snap('inGroup', 10)
  await h.same('beforeCut', 'inGroup', 'вложение модели в папку сохраняет кадр появления до байта')
  const saved = await h.ev(async id => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('model-animations', { create: true })
    await window.__folder.saveTo(dir)
    const { doc } = await window.__folder.readProject(dir)
    return [doc.clips.find(c => c.id === id).enter, window.__editor.getState().clips.find(c => c.id === id).enter]
  }, id)
  ok(canonical(saved[0]) === canonical(saved[1]), 'сохранение в настоящую папку OPFS сохраняет все промежуточные позы модели')
  await h.reloadKeeps(10, 'перезагрузка восстановила кадр появления модели')
  await load()
  ok((await h.clip(id)).enter?.preset === 'model-orbit' && (await h.clip(id)).exit?.preset === 'model-tumble', 'перезагрузка восстановила оба края 3D-модели')

  section('Экспорт: те же кадры до кодирования')
  const exported = await h.ev(async frames => {
    const proto = Object.getPrototypeOf(window.__comp), original = proto.render, got = new Map(), s = window.__editor.getState(), fps = s.project.fps
    proto.render = function(sc) {
      const result = original.call(this, sc), f = Math.round(sc.time * fps)
      if (this !== window.__comp && frames.includes(f)) {
        const gl = this.gl, pixels = new Uint8Array(sc.W * sc.H * 4)
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
        this.three.resetState()
        got.set(f, pixels)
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
  }, [0, 6, 15, 29, 40, 60, 75, 89])
  ok(exported.count === 8 && exported.diff === 0, `восемь кадров настоящего экспорта равны превью до байта: ${JSON.stringify(exported)}`)

  section('Настоящие модели: текстуры, скелет и контактная тень')
  await h.reset([640, 480])
  await h.ev(() => window.__editor.getState().setProject({ background: '#252733' }))
  const helmet = await h.media(path.join(FIX, 'models/DamagedHelmet.glb'))
  await h.patch(helmet, { duration: 3 })
  for (const preset of ['model-turn', 'model-tumble', 'model-pop', 'model-corkscrew']) {
    await apply(helmet, 'enter', preset)
    await h.strip(`v3-model-animations-helmet-${preset.slice(6)}`, [0, 3, 6, 10, 15, 21, 27, 30], { cols: 8, width: 240 })
  }
  await h.select(helmet)
  await h.ev(() => window.__playback.seek(0.35))
  await page.locator('[data-side-tab="anim"]').click()
  await h.shot('v3-model-animations-helmet-panel')
  await h.reset([640, 480])
  await h.ev(() => window.__editor.getState().setProject({ background: '#e5e6eb' }))
  const fox = await h.media(path.join(FIX, 'models/Fox.glb'))
  await h.patch(fox, { duration: 3, anim: 'Walk', floor: true })
  await apply(fox, 'enter', 'model-orbit')
  await apply(fox, 'exit', 'model-rise')
  await h.snap('fox-start', 0)
  await h.snap('fox-end', 89)
  await h.patch(fox, { hidden: true })
  await h.snap('background', 0)
  await h.same('fox-start', 'background', 'скелет и пол: на первом кадре нет ни лисы, ни контактной тени')
  await h.same('fox-end', 'background', 'на последнем кадре модель и её контактная тень исчезли полностью')
  await h.patch(fox, { hidden: false })
  await h.stable(12, 'скелетная Walk вместе с появлением повторяется после прыжка до байта')
  await h.strip('v3-model-animations-fox', [0, 4, 8, 12, 16, 20, 25, 30], { cols: 8, width: 240 })
})
