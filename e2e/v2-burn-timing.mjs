// «Сжигание»: явная длительность, появление без пустой паузы, уход у конца, ручной ход, инспектор и экспорт.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async h => {
  section('Полный диапазон настоящего поля, без скрытых пустых участков')
  await h.reset([400, 400])
  await h.shape([1, 0, 0, 1], [400, 400])
  const circle = await h.shape([0, 0, 1, 1], [400, 400])
  await h.fx(circle, 'burn', { auto: 0, p: 0.5, point: 1, rough: 0, edge: 0, char: 0, glow: 0 })
  await h.snap('circle')
  const coverage = await h.ev(() => {
    const { data } = window.__snaps.circle
    let red = 0
    for (let i = 0; i < data.length; i += 4) red += data[i] / 255
    return red / (data.length / 4)
  })
  // Середина диапазона расстояний в квадрате: радиус 100√2, площадь π/8 кадра; допуск покрывает один пиксель края.
  ok(Math.abs(coverage - Math.PI / 8) < 0.005, `один очаг, ход 50%: площадь дыры ${coverage.toFixed(4)}, по формуле π/8 = ${(Math.PI / 8).toFixed(4)}`)

  section('Появление с начала слоя и заданная длительность в секундах')
  await h.reset([1080, 720], 30)
  const lower = await h.shape([1, 0, 0, 1], [1080, 720])
  await h.patch(lower, { duration: 8 })
  await h.snap('lower')
  const id = await h.photo()
  await h.patch(id, { start: 1, duration: 121 / 30 })
  await h.ev(id => {
    const S = window.__editor.getState(), c = S.clips.find(c => c.id === id), a = S.assets[c.assetId], P = S.project
    const scale = Math.max(P.width / a.width, P.height / a.height) / Math.min(P.width / a.width, P.height / a.height)
    window.__keys.writeProp(id, 'scale', [scale, scale, 1])
  }, id)
  await h.snap('base', 30)
  const fx = await h.fx(id, 'burn', { dir: 1, duration: 0.4, flicker: 0 })
  const def = await h.fxDef('burn')
  ok(def.params.some(p => p.key === 'duration' && p.def === 0.5), 'по умолчанию длительность перехода 0,5 с, независимо от длины слоя')
  await h.snap('in-zero', 30)
  await h.same('lower', 'in-zero', 'появление: на первом кадре слоя точная пустота')
  await h.snap('in-first', 31)
  ok((await h.diff('lower', 'in-first')).count > 0 && (await h.diff('base', 'in-first')).count > 0, 'первый шаг после начала: уже есть часть фото и огонь, пустой паузы нет')
  await h.snap('in-half', 36)
  await h.fxSet(id, 'burn', fx, { auto: 0, p: 0.5 })
  await h.snap('manual-half', 36)
  await h.same('in-half', 'manual-half', '0,2 из 0,4 с точно равны ручному ходу 50%')
  await h.fxSet(id, 'burn', fx, { duration: 0.05 })
  await h.snap('manual-short', 36)
  await h.same('manual-half', 'manual-short', 'ручной ход не зависит от длительности')
  await h.keys(id, `fx:burn:${fx}.p`, [[0, 0], [12, 1]])
  await h.snap('key-half', 36)
  await h.same('manual-half', 'key-half', 'ключи хода: 6 из 12 кадров дают точные 50%')
  await h.fxSet(id, 'burn', fx, { auto: 1, p: 0, duration: 0.4 })
  await h.snap('in-end', 42)
  await h.snap('in-after', 60)
  ok((await h.diff('base', 'in-end')).count === 0 && (await h.diff('base', 'in-after')).count === 0, 'через 0,4 с и позже фотография нетронута до байта')
  await h.fxSet(id, 'burn', fx, { duration: 0.2 })
  await h.snap('in-fast-end', 36)
  await h.same('base', 'in-fast-end', 'смена длительности на 0,2 с ускоряет всё появление')
  await h.fxSet(id, 'burn', fx, { duration: 0.4 })
  await h.ev(() => window.__editor.getState().setProject({ fps: 60 }))
  await h.snap('in-sixty', 72)
  await h.same('manual-half', 'in-sixty', 'при 60 fps через те же 0,2 с остаётся ход 50%')
  await h.ev(() => window.__editor.getState().setProject({ fps: 30 }))

  section('Уход только у конца слоя, без преждевременной пустоты')
  await h.fxSet(id, 'burn', fx, { dir: 0 })
  await h.snap('out-before', 137)
  await h.snap('out-start', 138)
  ok((await h.diff('base', 'out-before')).count === 0 && (await h.diff('base', 'out-start')).count === 0, 'исчезновение 0,4 с: всё до кадра 138 и граница окна нетронуты')
  await h.snap('out-first', 139)
  await h.differs('base', 'out-first', 'первый шаг окна сразу начинает прожигать фото')
  await h.snap('out-late', 149)
  await h.snap('out-end', 150)
  ok((await h.diff('lower', 'out-late')).count > 0 && (await h.diff('lower', 'out-end')).count === 0, 'фото остаётся до предпоследнего кадра, в последнем точная пустота')

  section('Зерно, очаги, обрезанное фото и прозрачный текст')
  const variants = [{}, { point: 1 }, { spots: 12, rough: 0 }, { point: 1, cx: -1, cy: 2 }, { seed: 9999, edge: 0, char: 0, glow: 0 }]
  const starts = []
  for (const values of variants) {
    await h.fxSet(id, 'burn', fx, { dir: 1, point: 0, cx: 0.5, cy: 0.5, spots: 4, rough: 0.55, seed: 1, edge: 14, char: 40, glow: 0.6, ...values })
    await h.snap('variant', 31)
    starts.push((await h.diff('lower', 'variant')).count > 0)
  }
  ok(starts.every(Boolean), 'все пять случаев начинают появляться сразу, включая очаг за кадром и край без огня')
  const text = await h.text('ОГОНЬ', { fontSize: 190, fill: [1, 1, 1, 1] }, { start: 1 })
  await h.patch(id, { hidden: true })
  await h.fx(text, 'burn', { dir: 1, duration: 0.4 })
  await h.snap('text-first', 31)
  await h.differs('lower', 'text-first', 'прозрачное пространство между буквами не задерживает появление текста')
  await h.patch(text, { hidden: true, start: 0, duration: 0.6 })
  await h.patch(id, { hidden: false })

  section('Поле длительности в инспекторе и один шаг отмены')
  await h.fxSet(id, 'burn', fx, { dir: 1, point: 0, spots: 4, rough: 0.55, seed: 1, edge: 14, char: 40, glow: 0.6, duration: 0.4, flicker: 6 })
  await h.select(id)
  await h.wait(350)
  const path = `fx:burn:${fx}.duration`, row = h.page.locator(`aside [data-prop="${path}"]`)
  await row.locator('[data-numfield]').click()
  await row.locator('input').fill('0,25')
  await h.page.keyboard.press('Enter')
  ok((await h.clip(id)).props[path].v === 0.25, '«Длительность» принимает 0,25 с с десятичной запятой')
  await h.undo()
  ok((await h.clip(id)).props[path].v === 0.4, 'одна отмена возвращает прежние 0,4 с')
  await h.ev(() => window.__playback.seek(36 / 30))
  await h.page.locator(`[data-effect="${fx}"]`).scrollIntoViewIfNeeded()
  await h.shot('v2-burn-timing-panel')
  await h.png('v2-burn-timing-mid', 36)

  section('Короткий слой, повтор, экспорт и сохранение')
  await h.patch(id, { start: 0, duration: 0.2 })
  await h.fxSet(id, 'burn', fx, { duration: 10 })
  await h.snap('clamped-first', 0)
  await h.snap('clamped-last', 5)
  ok((await h.diff('lower', 'clamped-first')).count === 0 && (await h.diff('base', 'clamped-last')).count === 0, 'длительность больше короткого слоя: точные края умещаются в его шесть кадров')
  await h.patch(id, { duration: 0.6 })
  await h.patch(lower, { duration: 0.6 })
  await h.fxSet(id, 'burn', fx, { duration: 0.1 })
  await h.stable(1)
  const exported = await h.ev(async () => {
    const proto = Object.getPrototypeOf(window.__comp), original = proto.render
    const state = window.__editor.getState(), frames = [0, 1, 3, 17], captured = new Map()
    proto.render = function(sc) {
      const result = original.call(this, sc), n = Math.round(sc.time * state.project.fps)
      if (this !== window.__comp && frames.includes(n)) {
        const gl = this.gl, pixels = new Uint8Array(sc.W * sc.H * 4)
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
        this.three.resetState()
        captured.set(n, pixels)
      }
      return result
    }
    try {
      await window.__exporter.startExport({ project: state.project, clips: state.clips, assets: state.assets, subjects: state.subjects, format: 'mp4', quality: 'max', onProgress: () => {} }).promise
    } finally { proto.render = original }
    let changed = 0
    for (const n of frames) {
      const a = captured.get(n), b = (await window.__frame.framePixels(n)).data
      if (!a || a.length !== b.length) return { count: captured.size, changed: -1 }
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) changed++
    }
    return { count: captured.size, changed }
  })
  ok(exported.count === 4 && exported.changed === 0, `появление 0,1 с в экспорте равно превью до байта: ${JSON.stringify(exported)}`)
  await h.reloadKeeps(1)
})
