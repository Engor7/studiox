/// Z1: общие свойства новинок на настоящем фото, видео и модели.
/// Качество 2 против 1, час таймлайна, разрез, копия, папка, Null, 3D и открытие старого документа.
import path from 'node:path'
import { FIX, ok, section, smoke } from './smoke.mjs'

const node = (x, y, i = [0, 0], o = [0, 0]) => ({ p: [x, y], i, o })
const route = { closed: false, points: [node(-350, 100, [0, 0], [230, -300]), node(350, -100, [-230, 300])] }
const plate = { closed: true, points: [node(-320, -130), node(320, -130), node(280, 130), node(-280, 130)] }

await smoke(async h => {
  const cases = []
  for (const textPath of ['arc', 'circle', 'wave', 'own', 'ring', 'layer']) cases.push([`Текст: ${textPath}`, async () => {
    let pathLine = null
    if (textPath === 'layer') pathLine = await h.add('Line', { path: route }, { strokeWidth: 4 })
    return h.text('STUDIO X • НОВЫЙ КАДР', { fontSize: 64, tpRadius: 300, tpBend: 70, tpAmplitude: 80, tpWavelength: 500,
      tpPath: [-350, 100, 0, 0, 230, -300, 350, -100, -230, 300, 0, 0], tpTilt: 20 }, { textPath, pathLine, fontWeight: 600 })
  }])
  cases.push(['Линия с заливкой', () => h.add('Line', { path: plate, fillOn: true }, { fill: [0.15, 0.35, 0.95, 1], strokeWidth: 6 })])
  cases.push(['Движение по линии', async () => {
    const line = await h.add('Line', { path: route }, { strokeWidth: 5 })
    const id = await h.shape([1, 0.75, 0.2, 1], [90, 90])
    await h.select(id)
    await h.ev(async ({ id, line }) => (await import('/src/lib/motionPathActions.ts')).bindMotionLine(id, line), { id, line })
    return id
  }])
  for (const mode of ['flow', 'drum', 'wheel', 'cube', 'flip', 'blur', 'pop', 'scramble']) cases.push([`Счётчик: ${mode}`, async () => {
    const settings = await h.ev(async mode => ({ ...(await import('/src/lib/counter.ts')).COUNTER_DEFAULTS, mode }), mode)
    const id = await h.text('12 500', { fontSize: 105 }, { counter: settings, uppercase: false, fontWeight: 600 })
    await h.keys(id, 'count', [[0, 980], [90, 12500]])
    return id
  }])
  for (const format of ['time', 'compact']) cases.push([`Счётчик: ${format}`, async () => {
    const settings = await h.ev(async format => ({ ...(await import('/src/lib/counter.ts')).COUNTER_DEFAULTS, mode: 'flow', format }), format)
    const id = await h.text('Число', { fontSize: 90 }, { counter: settings, uppercase: false })
    await h.keys(id, 'count', [[0, 0], [90, 12500]])
    return id
  }])
  cases.push(['Модель: Витрина', async () => {
    const id = await h.media(path.join(FIX, 'models/DamagedHelmet.glb'))
    await h.select(id)
    await h.page.locator('[data-model-show="showcase"]').click()
    return id
  }])
  cases.push(['Модель: анимация файла', async () => {
    const id = await h.media(path.join(FIX, 'models/Fox.glb'))
    await h.patch(id, { anim: 'Walk' })
    return id
  }])
  cases.push(['Видео: стабилизация', async () => {
    const id = await h.media(path.join(FIX, 't3-shaky.mp4'))
    await h.fx(id, 'stabilize')
    await h.page.waitForFunction(id => !!window.__editor.getState().clips.find(c => c.id === id)?.motion, id, { timeout: 30000 })
    return id
  }])
  cases.push(['Видео: трек и камера', async () => {
    const id = await h.media(path.join(FIX, 'c2-car.mp4'))
    await h.select(id)
    await h.page.locator('[data-track-point]').first().click()
    await h.page.locator('[data-track-run="all"]').click()
    await h.page.waitForFunction(() => !window.__tracking.useTracking.getState().run, null, { timeout: 30000 })
    await h.page.locator('[data-reframe-toggle] [role=switch]').click()
    return id
  }])
  cases.push(['Видео: черновой монтаж', async () => {
    const id = await h.media(path.join(FIX, 'speech/long-ru.mp4'))
    await h.patch(id, { duration: 4, srcIn: 8, fadeIn: 0.01, fadeOut: 0.01 })
    return id
  }])

  for (const [name, make] of cases.filter(([name]) => !process.env.ONLY || process.env.ONLY.split('|').some(part => name.includes(part)))) {
    section(name)
    await h.reset([1080, 1920])
    const photo = await h.photo()
    await h.set(photo, 'opacity', 0.16)
    const id = await make()
    await h.patch(id, { duration: 4 })
    await h.snap('one', 23)
    await h.ev(() => window.__editor.getState().setProject({ quality: 2 }))
    await h.snap('two', 23)
    const scaling = await h.ev(() => {
      const a = window.__snaps.one, b = window.__snaps.two
      if (b.W !== a.W * 2 || b.H !== a.H * 2) throw new Error('Качество 2 не удвоило размеры кадра')
      let sum = 0
      for (let y = 0; y < a.H; y++) for (let x = 0; x < a.W; x++) for (let c = 0; c < 3; c++) {
        const p = (y * 2 * b.W + x * 2) * 4 + c
        const v = (b.data[p] + b.data[p + 4] + b.data[p + b.W * 4] + b.data[p + b.W * 4 + 4]) / 4
        sum += Math.abs(a.data[(y * a.W + x) * 4 + c] - v)
      }
      return sum / (a.W * a.H * 3)
    })
    ok(scaling < 6, `4K как Full HD: среднее отличие ${scaling.toFixed(3)} < 6`)
    await h.ev(() => {
      window.__editor.getState().setProject({ quality: 1 })
      window.__zClips = window.__editor.getState().clips
      window.__editor.setState({ clips: window.__zClips.map(c => ({ ...c, start: c.start + 3600 })) })
    })
    await h.snap('hour', 108023)
    await h.same('one', 'hour', 'час таймлайна сохраняет кадр до байта')
    await h.ev(() => window.__editor.setState({ clips: window.__zClips }))

    await h.snap('before', 83)
    await h.ev(async id => { const { splitClip } = await import('/src/lib/cuts.ts'); splitClip(id, 2) }, id)
    await h.snap('split', 83)
    await h.same('before', 'split', 'разрез не меняет кадр правой части')
    await h.ev(() => window.__editor.setState({ clips: window.__zClips }))
    await h.ev(id => {
      const copy = window.__edit.duplicateClip(id, false)
      if (!copy) throw new Error('Не удалось скопировать слой')
      window.__editor.getState().updateClip(id, { hidden: true })
    }, id)
    await h.snap('copy', 23)
    await h.same('one', 'copy', 'копия рисует тот же кадр')
    await h.ev(() => window.__editor.setState({ clips: window.__zClips }))
    await h.select(id)
    await h.ev(() => window.__groups.groupSelection())
    await h.snap('folder', 23)
    await h.same('one', 'folder', 'папка сохраняет изображение')
    await h.ev(() => window.__editor.setState({ clips: window.__zClips }))
    const target = (await h.clip(id)).followPath?.onLine ? (await h.clip(id)).link : id
    const pivot = await h.add('Null', { duration: 4 }, { position: [200, 300, 0] })
    await h.ev(({ target, pivot }) => window.__groups.setLink([target], pivot), { target, pivot })
    await h.snap('null', 23)
    await h.same('one', 'null', 'привязка к Null сохраняет изображение')
    await h.ev(() => window.__editor.setState({ clips: window.__zClips }))
    await h.set(id, 'rotation', [40, 30, 0])
    await h.patch(id, { tool3d: true })
    await h.snap('3d', 23)
    await h.patch(id, { hidden: true })
    await h.snap('without', 23)
    ok((await h.diff('3d', 'without')).count > 1000, 'слой с X 40° Y 30° виден в кадре')
    await h.ev(() => { window.__snaps = {}; delete window.__zClips })
  }

  section('Старый документ без новых полей')
  await h.reset([1080, 1920])
  await h.photo()
  await h.shape([0.1, 0.2, 0.6, 1], [750, 230])
  await h.text('СТАРЫЙ ПРОЕКТ', { fontSize: 55 })
  await h.snap('legacy-before', 0)
  await h.ev(async () => {
    const { reviveClip } = await import('/src/lib/persist/doc.ts'), s = window.__editor.getState()
    const clips = s.clips.map(c => {
      const raw = structuredClone(c)
      for (const key of ['follow', 'followPath', 'depthRange', 'depthFocus', 'counter', 'textPath', 'pathLine', 'pathClosed', 'pathEnds', 'pathFit', 'pathInside', 'pathUpright', 'pathAnchor', 'pathReverse', 'pathRunEnd', 'pins']) delete raw[key]
      for (const key of Object.keys(raw.props)) if (key.startsWith('depth.') || key.startsWith('tp') || key === 'count') delete raw.props[key]
      const revived = reviveClip(raw, s.project)
      if (!revived) throw new Error('Старый слой не открылся')
      return revived
    })
    window.__editor.setState({ clips })
  })
  await h.snap('legacy-after', 0)
  await h.same('legacy-before', 'legacy-after', 'старый проект открывается с прежним кадром')
})
