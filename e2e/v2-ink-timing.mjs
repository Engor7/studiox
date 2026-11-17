// Два вида «Гуаши»: время в секундах, точные границы, ручные ключи, пигмент, инспектор и экспорт пятна.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async h => {
  for (const label of ['Обычный', 'Чернила']) {
    const type = 'ink'
    section(`${label}: длительность, появление с начала и уход у конца`)
    await h.reset([720, 480], 30)
    const lower = await h.shape([1, 0, 0, 1], [720, 480])
    await h.patch(lower, { duration: 6 })
    await h.snap('lower')
    const id = await h.photo()
    await h.patch(id, { start: 1, duration: 121 / 30 })
    await h.ev(id => {
      const S = window.__editor.getState(), c = S.clips.find(c => c.id === id), a = S.assets[c.assetId], P = S.project
      const scale = Math.max(P.width / a.width, P.height / a.height) / Math.min(P.width / a.width, P.height / a.height)
      window.__keys.writeProp(id, 'scale', [scale, scale, 1])
    }, id)
    await h.snap('base', 30)
    const def = await h.fxDef(type)
    const fx = await h.fx(id, type, { ...def.presets.find(p => p.label === label).values, dir: 1, duration: 0.4, swirl: 0 })
    ok(def.category === 'Переход' && def.params.some(p => p.key === 'duration' && p.def === 0.5), `${def.name}: время по умолчанию 0,5 с, независимо от длины слоя`)
    await h.snap('in-zero', 30)
    await h.same('lower', 'in-zero', 'первый кадр появления — точная пустота')
    await h.snap('in-first', 31)
    ok((await h.diff('lower', 'in-first')).count > 0 && (await h.diff('base', 'in-first')).count > 0, 'на первом шаге уже видна часть фото, пустой паузы нет')
    await h.snap('in-half', 36)
    await h.fxSet(id, type, fx, { auto: 0, p: 0.5 })
    await h.snap('manual-half', 36)
    await h.same('in-half', 'manual-half', '0,2 из 0,4 с точно равны ручному ходу 50%')
    await h.fxSet(id, type, fx, { duration: 0.05 })
    await h.snap('manual-short', 36)
    await h.same('manual-half', 'manual-short', 'ручной ход не зависит от длительности')
    await h.keys(id, `fx:${type}:${fx}.p`, [[0, 0], [12, 1]])
    await h.snap('key-half', 36)
    await h.same('manual-half', 'key-half', 'ключи хода: 6 из 12 кадров дают точные 50%')
    await h.fxSet(id, type, fx, { auto: 1, p: 0, duration: 0.4 })
    await h.snap('in-end', 42)
    await h.snap('in-after', 60)
    ok((await h.diff('base', 'in-end')).count === 0 && (await h.diff('base', 'in-after')).count === 0, 'через 0,4 с и позже фото нетронуто до байта')
    await h.fxSet(id, type, fx, { duration: 0.2 })
    await h.snap('in-fast', 36)
    await h.same('base', 'in-fast', 'длительность 0,2 с завершает появление вдвое быстрее')
    await h.fxSet(id, type, fx, { duration: 0.4 })
    await h.ev(() => window.__editor.getState().setProject({ fps: 60 }))
    await h.snap('in-sixty', 72)
    await h.same('manual-half', 'in-sixty', '60 fps: через те же 0,2 с ход равен 50%')
    await h.ev(() => window.__editor.getState().setProject({ fps: 30 }))
    await h.fxSet(id, type, fx, { dir: 0 })
    await h.snap('out-before', 137)
    await h.snap('out-start', 138)
    ok((await h.diff('base', 'out-before')).count === 0 && (await h.diff('base', 'out-start')).count === 0, 'до окна исчезновения и на его границе фото точное до байта')
    await h.snap('out-late', 149)
    await h.snap('out-end', 150)
    ok((await h.diff('lower', 'out-late')).count > 0 && (await h.diff('lower', 'out-end')).count === 0, 'фото остаётся на предпоследнем кадре, в последнем полностью исчезает')

    section(`${def.name}: поле времени, одна отмена, готовые виды`)
    await h.fxSet(id, type, fx, { dir: 1, duration: 0.4, swirl: 0.2 })
    await h.select(id)
    await h.wait(350)
    const path = `fx:${type}:${fx}.duration`, row = h.page.locator(`aside [data-prop="${path}"]`)
    await row.locator('[data-numfield]').click()
    await row.locator('input').fill('0,25')
    await h.page.keyboard.press('Enter')
    ok((await h.clip(id)).props[path].v === 0.25, '«Длительность» принимает 0,25 с с десятичной запятой')
    await h.undo()
    ok((await h.clip(id)).props[path].v === 0.4, 'одна отмена возвращает прежние 0,4 с')
    await h.ev(() => window.__playback.seek(36 / 30))
    await h.page.locator(`[data-effect="${fx}"]`).scrollIntoViewIfNeeded()
    if (label === 'Чернила') await h.shot('v2-ink-timing-panel')
    await h.png(label === 'Обычный' ? 'v2-ink-timing-gouache' : 'v2-ink-timing-ink', 36)
    const different = []
    for (const [i, preset] of def.presets.entries()) {
      await h.fxSet(id, type, fx, Object.fromEntries(def.params.filter(q => def.presets.some(s => q.key in s.values)).map(q => [q.key, preset.values[q.key] ?? q.def])))
      await h.snap(`preset${i}`, 36)
      if (i) different.push((await h.diff(`preset${i - 1}`, `preset${i}`)).count > 0)
    }
    ok(def.presets.length === 13 && different.every(Boolean), 'тринадцать готовых видов рисуются и отличаются от соседнего')

    if (label === 'Чернила') {
      section('Сухая кисть: короткий слой, повтор и экспорт')
      await h.patch(id, { start: 0, duration: 0.6 })
      await h.patch(lower, { duration: 0.6 })
      await h.fxSet(id, type, fx, { duration: 0.1 })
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
      ok(exported.count === 4 && exported.changed === 0, `растущее пятно 0,1 с в экспорте равно превью до байта: ${JSON.stringify(exported)}`)
    }
    await h.reloadKeeps(label === 'Обычный' ? 36 : 1)
  }

  section('Цвет и прозрачность чернильного пигмента')
  await h.reset([128, 128])
  const id = await h.shape([1, 1, 1, 1], [128, 128])
  const fx = await h.fx(id, 'ink', { auto: 0, p: 0.5, swirl: 0, flow: 0, drift: 0, blur: 0, ring: 0, density: 0 })
  await h.snap('plain')
  await h.fxSet(id, 'ink', fx, { density: 1, pigment: [0, 0, 1, 1] })
  await h.snap('blue')
  const pigment = await h.ev(() => {
    const a = window.__snaps.plain.data, b = window.__snaps.blue.data
    let count = 0, max = 0
    // Белый источник на чёрном: яркость даёт (1−t)^1,5. Здесь t строго внутри 0,3..0,75, плотность пигмента ровно 1.
    for (let i = 0; i < a.length; i += 4) if (a[i] >= 40 && a[i] <= 140) {
      count++
      max = Math.max(max, b[i], b[i + 1], Math.abs(b[i + 2] - a[i]))
    }
    return { count, max }
  })
  ok(pigment.count > 10 && pigment.max <= 1, `полная плотность даёт чистый синий и сохраняет альфу: ${JSON.stringify(pigment)}, допуск один уровень округления`)
  await h.fxSet(id, 'ink', fx, { pigment: [0, 0, 1, 0] })
  await h.snap('transparent')
  await h.same('plain', 'transparent', 'прозрачный пигмент равен нулевой плотности до байта')
})
