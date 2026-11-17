// Время «Рывка» независимо от длины слоя: центр, уход, приход, ручной ход, ввод, fps и экспорт.
import { ok, section, smoke } from './smoke.mjs'

await smoke(async h => {
  section('Длительность в секундах и короткое окно над стыком')
  await h.reset([1080, 720], 30)
  const id = await h.photo()
  await h.patch(id, { start: 0, duration: 121 / 30 })
  await h.ev((id) => {
    const S = window.__editor.getState(), c = S.clips.find(c => c.id === id), a = S.assets[c.assetId], P = S.project
    const scale = Math.max(P.width / a.width, P.height / a.height) / Math.min(P.width / a.width, P.height / a.height)
    window.__keys.writeProp(id, 'scale', [scale, scale, 1])
  }, id)
  await h.snap('base')
  const fx = await h.fx(id, 'whip', { duration: 0.4 })
  const def = await h.fxDef('whip')
  ok(def.params.some(p => p.key === 'duration' && p.def === 0.3), 'новый «Рывок» имеет общую длительность 0,3 с по умолчанию')
  for (const n of [0, 54, 66, 120]) await h.snap(`edge${n}`, n)
  ok((await Promise.all([0, 54, 66, 120].map(n => h.diff('base', `edge${n}`)))).every(d => d.count === 0), 'окно 0,4 с по центру: его края и всё время вне окна нейтральны до байта')
  await h.snap('long-on', 56)
  await h.differs('base', 'long-on', 'длительность 0,4 с: кадр 56 уже внутри рывка')
  await h.snap('auto-quarter', 57)
  await h.fxSet(id, 'whip', fx, { auto: 0, p: 0.25 })
  await h.snap('manual-quarter', 57)
  await h.same('auto-quarter', 'manual-quarter', '3 из 12 интервалов перехода точно равны ручному ходу 25%')
  await h.fxSet(id, 'whip', fx, { duration: 0.05 })
  await h.snap('manual-short', 57)
  await h.same('manual-quarter', 'manual-short', 'в ручном режиме длительность не переопределяет ход')
  await h.fxSet(id, 'whip', fx, { auto: 1, duration: 0.2 })
  await h.snap('short-before', 56)
  await h.same('base', 'short-before', 'при ускорении до 0,2 с кадр 56 снова вне рывка')
  await h.snap('short-on', 59)
  await h.differs('base', 'short-on', 'короткий рывок проходит в том же центре слоя')
  await h.fxSet(id, 'whip', fx, { duration: 0.05 })
  await h.snap('fast-before', 59)
  await h.snap('fast-mid', 60)
  await h.snap('fast-after', 61)
  ok((await h.diff('base', 'fast-before')).count === 0 && (await h.diff('base', 'fast-after')).count === 0 && (await h.diff('base', 'fast-mid')).count > 0, '0,05 с: один смазанный кадр 60 между точными кадрами 59 и 61')

  section('Уход в конце, приход в начале и секунды при 60 кадрах/с')
  await h.fxSet(id, 'whip', fx, { mode: 1, duration: 0.2 })
  await h.snap('out-before', 113)
  await h.same('base', 'out-before', '«Уход» начинается только за 0,2 с до конца слоя')
  await h.snap('out-half', 117)
  await h.fxSet(id, 'whip', fx, { auto: 0, p: 0.5 })
  await h.snap('out-manual', 117)
  await h.same('out-half', 'out-manual', 'середина ухода соответствует ручному ходу 50%')
  await h.ev(() => window.__editor.getState().setProject({ fps: 60 }))
  await h.fxSet(id, 'whip', fx, { auto: 1 })
  await h.snap('out-sixty', 235)
  await h.same('out-manual', 'out-sixty', 'при 60 кадрах/с середина ухода через 6 из 12 интервалов: те же 0,2 с')
  await h.ev(() => window.__editor.getState().setProject({ fps: 30 }))
  await h.fxSet(id, 'whip', fx, { mode: 2 })
  await h.snap('in-start', 0)
  await h.snap('in-end', 6)
  await h.snap('in-later', 30)
  ok((await h.diff('base', 'in-start')).count > 0 && (await h.diff('base', 'in-end')).count === 0 && (await h.diff('base', 'in-later')).count === 0, '«Приход»: первый кадр смазан, через 0,2 с и позже слой точен до байта')

  section('Ввод длительности настоящей мышью и одна отмена')
  await h.fxSet(id, 'whip', fx, { mode: 0, duration: 0.2 })
  await h.select(id)
  await h.wait(350)
  const path = `fx:whip:${fx}.duration`, row = h.page.locator(`aside [data-prop="${path}"]`)
  await row.locator('[data-numfield]').click()
  await row.locator('input').fill('0,1')
  await h.page.keyboard.press('Enter')
  ok((await h.clip(id)).props[path].v === 0.1, 'в поле «Длительность» вводится 0,1 с с десятичной запятой')
  await h.undo()
  ok((await h.clip(id)).props[path].v === 0.2, 'одна отмена возвращает прежние 0,2 с')
  await row.locator('[data-numfield]').click()
  await row.locator('input').fill('0,1')
  await h.page.keyboard.press('Enter')
  await h.png('v2-whip-duration-mid', 60)
  await h.page.locator(`[data-effect="${fx}"]`).scrollIntoViewIfNeeded()
  await h.shot('v2-whip-duration-panel')

  section('Детерминизм, экспорт и сохранение короткого перехода')
  await h.patch(id, { duration: 0.6 })
  await h.stable(8)
  const exported = await h.ev(async () => {
    const proto = Object.getPrototypeOf(window.__comp), original = proto.render
    const state = window.__editor.getState(), frames = [0, 8, 17], captured = new Map()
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
  ok(exported.count === 3 && exported.changed === 0, `переход 0,1 с в экспорте совпадает с превью до байта: ${JSON.stringify(exported)}`)
  await h.reloadKeeps(8)
})
