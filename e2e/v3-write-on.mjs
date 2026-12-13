/// Прорисовка слоя по открытому пути. Два независимых штриха, перо и свободная рука.
import { ok, smoke } from './smoke.mjs'

await smoke(async h => {
  const { page, ev } = h
  const add = async id => {
    await h.select(id)
    await page.locator('[data-mask-tools=layer] [data-mask-add=draw]').click()
    await page.locator('[data-draw-surface]').waitFor()
    return (await h.clip(id)).masks.at(-1).id
  }
  const command = (clipId, path, width, extra = {}) => ev(args => window.__commands.runCommand('draw_path', args), { clipId, path, width, ...extra })
  const straight = (x, y, u, v) => [x,y,0,0,0,0,u,v,0,0,0,0]
  await h.reset([640,360])
  const id = await h.shape([1,1,1,1], [640,360])
  const one = await add(id)
  await h.shot('draw-start')
  await ev(() => window.__history.resetHistory())
  await h.drag([0.125,0.3],[0.875,0.3])
  const path = 'mask:' + one + '.path'
  const pts = (await h.clip(id)).props[path].v
  // Погрешность округления указателя до экранного пикселя.
  ok(pts.length >= 12 && Math.abs(pts[0]+240)<1 && Math.abs(pts.at(-6)-240)<1, 'от руки в координатах слоя')
  await h.undo()
  ok((await h.clip(id)).props[path].v.length === 0, 'жест отменяется целиком')
  await ev(() => window.__history.redo())
  await page.locator('[data-draw-nib]').selectOption('flat')
  await page.locator('[data-draw-next]').click()
  const two = (await h.clip(id)).masks.at(-1).id
  const panel = page.locator(`[data-mask="${two}"]`)
  await panel.locator('[data-draw-tool=pen]').click()
  await h.clickAt(.125,.7)
  await h.clickAt(.875,.7)
  await h.shot('draw-pen')
  await page.keyboard.press('Enter')
  const second = (await h.clip(id)).props['mask:'+two+'.progress']
  ok(second.keys.map(k => k.f).join() === '24,48', 'второй штрих идёт сразу после первого')
  const sample = async (f, list) => {
    await h.snap('p',f)
    return Promise.all(list.map(async ([x,y]) => (await h.px('p',x,y))[0]))
  }
  const grid = [[.25,.3],[.75,.3],[.25,.7],[.75,.7]]
  for (const [f, expected] of [[0,[0,0,0,0]],[12,[255,0,0,0]],[36,[255,255,255,0]],[48,[255,255,255,255]]]) {
    const actual = await sample(f,grid)
    ok(actual.join() === expected.join(), 'две части, кадр '+f+' — '+actual)
  }
  const edge = await sample(12, [[.49,.3],[.51,.3],[.25,.41],[.25,.44]])
  ok(edge.join() === '255,0,255,0', 'маркер на полпути, диаметр 90 — '+edge)
  await panel.locator('[data-draw-direction]').selectOption('back')
  ok((await sample(36,grid)).join() === '255,255,0,255', 'обратное направление только у второго штриха')
  await panel.locator('[data-draw-gesture]').selectOption('wave')
  await panel.locator('[data-draw-nib]').selectOption('dry')
  await h.stable(36)
  const duration = panel.locator('[data-draw-fields] [data-numfield]').last()
  await duration.click()
  await page.keyboard.type('0.4')
  await page.keyboard.press('Enter')
  ok((await h.clip(id)).props['mask:'+two+'.progress'].keys.map(k => k.f).join() === '24,36', 'длительность 0,4 с меняет второй ключ без сдвига начала')
  await h.reloadKeeps(31)
  await h.select(id)
  await h.snap('before-cut',31)
  await ev(() => { window.__playback.seek(28/30); window.__cuts.splitAtPlayhead() })
  ok(await ev(() => window.__editor.getState().clips.length === 2), 'разрез во время второго штриха')
  await h.snap('after-cut',31)
  await h.same('before-cut','after-cut','после разреза фаза движения сохранена')
  await ev(() => window.__cuts.duplicateForDrag(window.__editor.getState().selection.at(-1)))
  ok(await ev(() => {
    const clips = window.__editor.getState().clips
    return clips.length === 3 && clips.every(c => c.masks.length === 2 && c.masks[1].pen.nib === 'dry' && c.masks[1].pen.reverse)
  }), 'копия сохраняет оба штриха, инструмент и направление')
  await h.reset([640,360])
  const arrow = await h.add('Shape',{geom:{kind:'path',id:'curve',vb:[0,0,640,360],d:'M75 277 Q205 35 493 140 L496 100 L566 177 L461 202 L482 166 Q220 60 99 290 Z'}},{size:[640,360,0],fill:[1,.62,.18,1],strokeWidth:0})
  await h.snap('original',24)
  await h.select(arrow)
  await page.locator('[data-fx-search]').fill('прорисовка')
  await page.locator('[data-fx-add="Прорисовка по траектории"]').click()
  // Наибольшая ширина наконечника по нормали к стержню — около 110. Оставляем по 10 пикселей с обеих сторон.
  await page.locator('[data-prop$=".width"] [data-numfield]').first().click()
  await page.keyboard.type('130')
  await page.keyboard.press('Enter')
  await page.locator('[data-draw-tool=pen]').click()
  await h.drag([87/640,283/360],[170/640,123/360])
  await h.drag([488/640,153/360],[668/640,223/360])
  await h.clickAt(565/640,177/360)
  await h.shot('draw-arrow-panel')
  await page.keyboard.press('Enter')
  await h.strip('draw-arrow',[0,4,8,12,16,20,22,24])
  await h.snap('complete',24)
  await h.same('original','complete','стрелка в конце совпадает с исходником')
  const exported = await ev(async () => {
    const s = window.__editor.getState(), frames = [0, 9, 24], expected = new Map(), got = new Map()
    for (const f of frames) expected.set(f, (await window.__frame.framePixels(f)).data)
    const proto = Object.getPrototypeOf(window.__comp), original = proto.render
    proto.render = function(sc) {
      const result = original.call(this, sc), f = Math.round(sc.time * 30)
      if (this !== window.__comp && frames.includes(f)) {
        const gl = this.gl, bytes = new Uint8Array(sc.W * sc.H * 4)
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        gl.readPixels(0,0,sc.W,sc.H,gl.RGBA,gl.UNSIGNED_BYTE,bytes)
        this.three.resetState()
        got.set(f,bytes)
      }
      return result
    }
    try {
      const job = window.__exporter.startExport({ project:s.project, clips:s.clips.map(c => ({...c,duration:1})), assets:s.assets, subjects:s.subjects, format:'mp4', quality:'max', onProgress:()=>{} })
      const result = await job.promise
      return !!result.blob?.size && frames.every(f => got.has(f) && expected.get(f).every((v,i) => got.get(f)[i] === v))
    } finally { proto.render = original }
  })
  ok(exported,'кадры 0, 9 и 24 MP4 перед кодированием равны превью до байта')
  await h.reset([640,360])
  const logo = await h.text('Studio X',{fontSize:105})
  await command(logo,straight(-270,0,96,0),140,{gesture:'hand'})
  await command(logo,straight(173,-69,173,68),135,{gesture:'rhythm'})
  await h.strip('draw-logo',[0,6,12,18,24,30,36,48])
  await h.reset([640,360])
  const card = await h.shape([1,1,1,1],[480,300],{rotation:[0,28,0]})
  await h.select(card)
  await ev(() => window.__groups.groupSelection())
  await command(card,straight(-180,0,180,0),100,{nib:'italic'})
  const italic = await sample(24, [[.5,.5],[.5,.58],[.5,.63]])
  // Вертикальная полуось наклонного пера равна 50·√((1+0,32²)/2) ≈ 37 пикселей.
  ok(italic.join() === '255,255,0','каллиграфия на повёрнутой в 3D карточке в группе — '+italic)
  await h.reset([640,360])
  const photo = await h.photo()
  await command(photo,[-700,230,0,0,370,-900,700,-160,-710,870,0,0],340,{nib:'dry',gesture:'wave'})
  await h.strip('draw-photo',[0,4,8,12,16,20,22,24])
  await h.stable(12)
})
