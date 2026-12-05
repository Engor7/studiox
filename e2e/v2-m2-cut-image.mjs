// M2: фото проходит настоящий SAM и матирование, затем общий рендер и сохранение.
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fixtures, hookPng, finish, importFile, ok, open, OUT, FIX, section } from './lib.mjs'
const app = await open({
  viewport: {
    width: 1512,
    height: 1100
  }
})
const {
  page,
  shot,
  errors
} = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const wait = () => page.waitForTimeout(350)
// Раздела выреза в правой панели нет (2026-12-05): «Вернуть фон», «Продолжить вырезание», «Удалить начатый вырез» — в меню клипа
const clipMenuItem = async name => {
  const id = await ev(() => { const s = window.__editor.getState(); return s.selection[0] ?? s.clips[0].id })
  await page.locator(`[data-clip="${id}"]`).click({ button: 'right' })
  await page.getByRole('button', { name: new RegExp(`^${name}`) }).click()
}
const modelDone = async (fine = false) => {
  await page.waitForFunction(fine => {
    const s = window.__editor.getState(),
      sub = s.subjects.find(x => x.id === window.__m2sid)
    return sub && ((fine ? window.__masks.has(sub.id, 0, 'fine') && s.runtime[sub.id]?.phase === 'idle' : s.lastPredict?.subjectId === sub.id || !!sub.keyframes.find(k => k.frame === 0)?.result) || s.runtime[sub.id]?.phase === 'error')
  }, fine, {
    timeout: 240000
  })
  const error = await ev(() => window.__editor.getState().runtime[window.__m2sid]?.error)
  if (error) throw new Error(error)
}
// C4: применение останавливает расчёт. Сначала явно считаем края в открытом окне.
const finishCut = async () => {
  const needed = await ev(() => {
    const s = window.__editor.getState()
    return s.subjects.some(sub => sub.clipId === s.cut.clipId && sub.enabled && window.__masks.count(sub.id, sub.kind === 'auto' || sub.detail ? 'fine' : 'coarse') < sub.end - sub.start + 1)
  })
  if (!needed) return
  const run = page.locator('[data-cut-run] button').last()
  if ((await run.textContent()).trim() !== 'Стоп') await run.click()
  await page.waitForFunction(() => {
    const s = window.__editor.getState()
    return s.subjects.filter(sub => sub.clipId === s.cut.clipId && sub.enabled).every(sub => s.runtime[sub.id]?.phase === 'idle' && window.__masks.count(sub.id, sub.kind === 'auto' || sub.detail ? 'fine' : 'coarse') === sub.end - sub.start + 1)
  }, null, { timeout: 240000 })
}
const iou = () => ev(() => {
  const s = window.__editor.getState(),
    sub = s.subjects.find(x => x.id === window.__m2sid),
    m = window.__masks.subjectMask(sub, 0),
    {
      w,
      h
    } = window.__masks.dims(sub.id)
  let intersection = 0,
    union = 0
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const circle = Math.hypot((x + .5) / w - .5, (y + .5) / h - .5) <= .3,
      mask = m?.[y * w + x] >= 128
    if (circle && mask) intersection++
    if (circle || mask) union++
  }
  return intersection / union
})
try {
  const circle = await ev(async () => {
    const c = new OffscreenCanvas(640, 640),
      ctx = c.getContext('2d')
    ctx.fillStyle = '#00ff00'
    ctx.fillRect(0, 0, 640, 640)
    ctx.fillStyle = '#ff0000'
    ctx.beginPath()
    ctx.arc(320, 320, 192, 0, Math.PI * 2)
    ctx.fill()
    return [...new Uint8Array(await (await c.convertToBlob()).arrayBuffer())]
  })
  const circleFile = path.join(FIX, 'm2-circle.png')
  fs.writeFileSync(circleFile, Buffer.from(circle))
  if (!fs.existsSync(path.join(FIX, 'alpha.png'))) {
    const bytes = await ev(async () => {
      const c = new OffscreenCanvas(256, 256),
        ctx = c.getContext('2d'),
        im = ctx.createImageData(256, 256)
      for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
        const i = (y * 256 + x) * 4
        im.data.set([x, y, 200, x], i)
      }
      ctx.putImageData(im, 0, 0)
      return [...new Uint8Array(await (await c.convertToBlob()).arrayBuffer())]
    })
    fs.writeFileSync(path.join(FIX, 'alpha.png'), Buffer.from(bytes))
  }
  section('Настоящий клик и сеть на фото')
  await importFile(page, circleFile, 1)
  await ev(() => {
    window.__editor.getState().setProject({
      width: 640,
      height: 640,
      quality: 1,
      fps: 30,
      fpsAuto: false,
      motionBlur: false,
      background: 'transparent'
    })
  })
  await wait()
  await page.getByRole('button', {
    name: 'Вырезать объект',
    exact: true
  }).click()
  ok((await page.locator('video').count()) === 0 && (await page.getByText('Прогнать по всему слою', {
    exact: true
  }).count()) === 0, 'фото без видео, плеера и прогона')
  await ev(() => {
    window.__m2sid = window.__editor.getState().cut.subjectId
  })
  await page.locator('[data-cut-preview]').click({
    position: {
      x: 300,
      y: 300
    }
  })
  await modelDone()
  let score = await iou()
  ok(score >= .95, `SAM, IoU ≥0,95: ${score.toFixed(5)}`)
  await shot('v2-m2-overlay')
  await page.getByRole('button', {
    name: 'Вырез',
    exact: true
  }).click()
  await shot('v2-m2-cutout')
  await page.getByRole('button', {
    name: 'Маска',
    exact: true
  }).click()
  await shot('v2-m2-matte')
  await finishCut()
  await page.getByRole('button', {
    name: 'Убрать фон',
    exact: true
  }).click()
  await modelDone(true)
  score = await iou()
  ok(score >= .95, `края после матирования, IoU ≥0,95: ${score.toFixed(5)}`)
  const id = await ev(() => window.__editor.getState().clips[0].id)
  const hash = (n = 0) => ev(async n => [...new Uint8Array(await crypto.subtle.digest('SHA-256', (await window.__frame.framePixels(n)).data))].join(','), n)
  const pixels = pts => ev(async pts => {
    const {
      data,
      W,
      H
    } = await window.__frame.framePixels(0)
    return pts.map(([x, y]) => [...data.slice(((H - 1 - y) * W + x) * 4, ((H - 1 - y) * W + x) * 4 + 4)])
  }, pts)
  const q = await pixels([[320, 320], [10, 10], [400, 320]])
  ok(q[0][3] === 255 && q[1][3] === 0 && Math.abs(q[0][0] - 255) <= 2 && q[0][1] <= 2 && q[2][3] === 255, `применение: внутри красный, снаружи альфа 0: ${JSON.stringify(q)}`)
  await hookPng(page, 0, path.join(OUT, 'v2-m2-applied.png'))
  const circleScene = await ev(() => {
    const s = window.__editor.getState(),
      sub = s.subjects[0],
      dims = window.__masks.dims(sub.id)
    return {
      clip: s.clips[0],
      sub,
      dims,
      packed: [...new Uint8Array(window.__masks.packed(sub.id, 0, 'fine'))]
    }
  })
  const appliedHash = await hash()
  await wait()
  await page.keyboard.press('Meta+KeyZ')
  await wait()
  ok(await ev(id => !window.__editor.getState().clips.find(c => c.id === id).cutout && window.__editor.getState().subjects.length === 0, id), 'всё вырезание отменяется одним шагом')
  await page.keyboard.press('Meta+Shift+KeyZ')
  await wait()
  ok((await hash()) === appliedHash, 'повтор возвращает вырез до байта')
  await clipMenuItem('Вернуть фон')
  ok((await pixels([[10, 10]]))[0].join() === '0,255,0,255', 'вернуть фон восстанавливает оригинал')
  await clipMenuItem('Продолжить вырезание')
  ok(await ev(() => window.__masks.count(window.__editor.getState().cut.subjectId, 'fine') === 1), 'изменить вырез открывает готовую маску без расчёта')
  await page.getByRole('button', {
    name: 'На новый слой',
    exact: true
  }).click()
  await wait()
  const copy = await ev(id => {
    const s = window.__editor.getState()
    return {
      id: s.selection.at(-1),
      original: s.clips.find(c => c.id === id),
      top: s.clips.find(c => c.id === s.selection.at(-1)),
      subjects: s.subjects
    }
  }, id)
  ok(copy.top.kind === 'image' && copy.top.cutout.applied && !copy.original.cutout && copy.subjects.every(s => s.clipId === copy.id), 'новый слой: оригинал снизу, фото с вырезом сверху, объекты перешли к нему')
  await ev(id => window.__edit.removeClip(id), id)
  const top = copy.id,
    beforeSplit = await hash()
  const right = await ev(top => window.__cuts.splitClip(top, 2), top)
  // Импорт фото теперь даёт 3 с (f450c6f): сравниваем внутри правой части, а не на конце слоя.
  const rightFrame = await ev(right => {
    const s = window.__editor.getState(), c = s.clips.find(c => c.id === right)
    return Math.floor((c.start + c.duration / 2) * s.project.fps)
  }, right)
  ok((await hash(0)) === beforeSplit && (await hash(rightFrame)) === beforeSplit && (await ev(() => window.__editor.getState().subjects.length === 2)), 'разрез: обе части с одинаковой маской кадра 0')
  await wait()
  await page.keyboard.press('Meta+KeyZ')
  await wait()
  // Удаление исходника и разрез выполнены одним пакетом; повторяем разрез после отмены.
  await page.keyboard.press('Meta+Shift+KeyZ')
  await wait()
  ok((await ev(({
    top,
    right
  }) => window.__cuts.joinPair(top, right), {
    top,
    right
  })) && (await hash()) === beforeSplit, 'склейка возвращает кадр, объекты объединяются по происхождению')
  const twin = await ev(top => window.__edit.duplicateClip(top), top)
  const independent = await ev(({
    top,
    twin
  }) => {
    const s = window.__editor.getState(),
      a = s.subjects.find(x => x.clipId === top),
      b = s.subjects.find(x => x.clipId === twin)
    const copied = window.__masks.count(b.id, 'fine') === 1
    window.__engine.updateSubject(b.id, {
      enabled: false
    })
    window.__engine.clearKeyframe(b.id, 0)
    return copied && a.id !== b.id && window.__masks.count(b.id, 'fine') === 0 && window.__masks.count(a.id, 'fine') === 1 && window.__editor.getState().subjects.find(x => x.id === a.id).enabled
  }, {
    top,
    twin
  })
  ok(independent, 'один файл на двух слоях: правка подсказок и маски копии не меняет оригинал')
  await ev(twin => window.__edit.removeClip(twin), twin)
  await ev(top => {
    window.__cuts.copyClips([top])
    window.__cuts.paste(false, {
      t: 6,
      track: window.__editor.getState().clips.find(c => c.id === top).track
    })
  }, top)
  const pasted = await ev(() => window.__editor.getState().selection.at(-1))
  ok(await ev(pasted => window.__editor.getState().subjects.some(s => s.clipId === pasted && window.__masks.count(s.id, 'fine') === 1), pasted), 'буфер обмена переносит объекты и маски фото')
  await ev(pasted => window.__edit.removeClip(pasted), pasted)
  const group = await ev(top => {
    window.__editor.getState().select(top)
    return window.__groups.groupSelection()
  }, top)
  ok((await hash()) === beforeSplit && (await ev(() => window.__editor.getState().clips.some(c => c.kind === 'group'))), 'в папке вырез сохраняет кадр')
  await ev(() => window.__edit.changeFps(60))
  ok((await hash()) === beforeSplit && (await ev(() => window.__editor.getState().subjects.every(s => s.start === 0 && s.end === 0))), 'при смене частоты маска остаётся на кадре 0')
  await ev(() => window.__edit.changeFps(30))
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__frame)
  ok((await hash()) === beforeSplit, 'перезагрузка восстанавливает маску фото до байта')
  await ev(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('e2e-m2', {
      create: true
    })
    await window.__folder.saveTo(dir)
    await window.__folder.openFrom(dir)
  })
  ok((await hash()) === beforeSplit, 'сохранение и открытие настоящего каталога OPFS сохраняют кадр до байта')
  await ev(top => {
    const s = window.__editor.getState(),
      c = s.clips.find(c => c.id === top)
    window.__editor.setState({
      clips: [{
        ...c,
        parent: null,
        duration: .2
      }],
      selection: [top]
    })
  }, top)
  const gaussian = await ev(top => window.__effects.addEffect(top, 'gaussBlur'), top)
  ok(await ev(({
    top,
    gaussian
  }) => window.__editor.getState().clips.find(c => c.id === top).props[`fx:gaussBlur:${gaussian}.repeat`].v === 0, {
    top,
    gaussian
  }), 'эффект считает вырез прозрачным: повторять края выключено')
  await wait()
  const cache = await ev(async () => {
    const proto = Object.getPrototypeOf(window.__comp),
      render = proto.render
    let counts = {
      renders: 0,
      cutouts: 0,
      effects: 0
    }
    // framePixels имеет свой FrameRenderer: наблюдаем экземпляр, который действительно рисует кадр.
    proto.render = function (sc) {
      const before = this.stats.cutoutRasters,
        fx = this.fx,
        draw = fx.draw
      counts.renders++
      fx.draw = function (...args) {
        counts.effects++
        return draw.apply(this, args)
      }
      try {
        return render.call(this, sc)
      } finally {
        counts.cutouts += this.stats.cutoutRasters - before
        fx.draw = draw
      }
    }
    try {
      await window.__frame.framePixels(0)
      counts = {
        renders: 0,
        cutouts: 0,
        effects: 0
      }
      for (let i = 0; i < 4; i++) await window.__frame.framePixels(i)
    } finally {
      proto.render = render
    }
    return counts
  })
  ok(cache.renders >= 4 && cache.effects === 0, `четыре кадра: повторных проходов эффектов 0 (${cache.effects})`)
  ok(cache.renders >= 4 && cache.cutouts === 0, `четыре кадра: повторных проходов выреза 0 (${cache.cutouts})`)
  const exportMax = await ev(async () => {
    const proto = Object.getPrototypeOf(window.__comp),
      orig = proto.render,
      s = window.__editor.getState()
    let actual
    proto.render = function (sc) {
      const result = orig.call(this, sc)
      if (sc.time < .01 && this !== window.__comp) {
        const gl = this.gl
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
        actual = new Uint8Array(sc.W * sc.H * 4)
        gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, actual)
        this.three.resetState()
      }
      return result
    }
    try {
      await window.__exporter.startExport({
        project: s.project,
        clips: s.clips,
        assets: s.assets,
        subjects: s.subjects,
        format: 'webm',
        quality: 'max',
        onProgress: () => {}
      }).promise
    } finally {
      proto.render = orig
    }
    const expected = (await window.__frame.framePixels(0)).data
    let max = 0
    for (let i = 0; i < expected.length; i++) max = Math.max(max, Math.abs(actual[i] - expected[i]))
    return max
  })
  ok(exportMax === 0, 'эффект над вырезом: экспорт до кодирования равен превью до байта')
  // Неприменённый объект должен пережить перезагрузку и уточнить края по кнопке до применения.
  await ev(top => {
    window.__edit.restoreBackground(top)
    window.__edit.openCutout(top)
    window.__m2sid = window.__editor.getState().cut.subjectId
    window.__masks.clearLayer(window.__m2sid, 'fine')
    window.__masks.touch()
  }, top)
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__frame)
  await ev(top => {
    window.__edit.openCutout(top)
    window.__m2sid = window.__editor.getState().cut.subjectId
  }, top)
  ok(await ev(() => window.__masks.count(window.__m2sid, 'coarse') === 1), 'неприменённый вырез после перезагрузки виден без пересчёта')
  await finishCut()
  await page.getByRole('button', {
    name: 'Убрать фон',
    exact: true
  }).click()
  await modelDone(true)
  ok(await ev(() => window.__masks.count(window.__m2sid, 'fine') === 1), 'после перезагрузки воркер открывает фото и досчитывает края')
  // Авто на той же геометрии, без кликов.
  await ev(top => {
    window.__edit.deleteCutout(top)
    window.__edit.openCutout(top)
    window.__engine.removeSubject(window.__editor.getState().cut.subjectId)
  }, top)
  await page.getByRole('button', {
    name: 'Авто',
    exact: true
  }).click()
  await ev(() => {
    window.__m2sid = window.__editor.getState().cut.subjectId
  })
  await modelDone(true)
  score = await iou()
  ok(score >= .95, `главный объект без кликов: IoU ${score.toFixed(5)}`)
  await page.getByRole('button', {
    name: 'Отмена',
    exact: true
  }).last().click()
  await clipMenuItem('Удалить начатый вырез')
  ok(await ev(() => window.__editor.getState().subjects.length === 0 && !window.__editor.getState().clips[0].cutout), 'удалить начатый вырез убирает объекты и маски')
  section('Прозрачный PNG: настоящая маска и произведение альфы')
  await ev(() => window.__editor.setState({
    clips: [],
    subjects: [],
    selection: []
  }))
  await importFile(page, path.join(FIX, 'alpha.png'), 1)
  await page.getByRole('button', {
    name: 'Вырезать объект',
    exact: true
  }).click()
  await ev(() => {
    window.__m2sid = window.__editor.getState().cut.subjectId
  })
  const area = await page.locator('[data-cut-preview]').boundingBox()
  await page.locator('[data-cut-preview]').click({
    position: {
      x: area.width * .5,
      y: area.height * .5
    }
  })
  await modelDone()
  const alpha = await ev(async () => {
    const {
        Renderer
      } = await import('/src/gl/Renderer.ts'),
      {
        DEFAULT_MATTE
      } = await import('/src/lib/types.ts')
    const s = window.__editor.getState(),
      c = s.clips[0],
      a = s.assets[c.assetId],
      sub = s.subjects[0],
      m = window.__masks.subjectMask(sub, 0),
      dims = window.__masks.dims(sub.id)
    const {
        width: W,
        height: H
      } = a,
      ctx = new OffscreenCanvas(W, H).getContext('2d')
    ctx.drawImage(a.bitmap, 0, 0)
    const src = ctx.getImageData(0, 0, W, H).data
    const canvas = new OffscreenCanvas(W, H),
      r = new Renderer(canvas),
      matte = {
        ...DEFAULT_MATTE,
        temporal: 0,
        refine: false,
        black: 0,
        white: 1,
        choke: 0,
        feather: 0,
        decontaminate: 0
      }
    r.render({
      source: a.bitmap,
      sourceKey: 1,
      sourceWidth: W,
      sourceHeight: H,
      maskIndex: 0,
      maskGeneration: 1,
      getMask: () => ({
        data: m,
        width: dims.w,
        height: dims.h
      }),
      matte,
      view: 'cutout',
      checker: false,
      width: W,
      height: H
    })
    const gl = r.gl,
      out = new Uint8Array(W * H * 4)
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, out)
    let maxAlpha = 0,
      maxColor = 0,
      transparent = 0,
      half = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4,
        j = ((H - 1 - y) * W + x) * 4,
        alpha = src[i + 3] * m[y * W + x] / 255
      maxAlpha = Math.max(maxAlpha, Math.abs(out[j + 3] - alpha))
      if (!src[i + 3] && out[j + 3] === 0) transparent++
      if (src[i + 3] > 32 && src[i + 3] < 224 && m[y * W + x] > 32) {
        half++
        for (let k = 0; k < 3; k++) maxColor = Math.max(maxColor, Math.abs(out[j + k] - src[i + k] * alpha / 255))
      }
    }
    r.dispose()
    return {
      maxAlpha,
      maxColor,
      transparent,
      half,
      srcAlpha: [Math.min(...src.filter((_, i) => i % 4 === 3)), Math.max(...src.filter((_, i) => i % 4 === 3))]
    }
  })
  // Прямой цвет и произведение альф округляются в 8 бит: пределы 1 и 2 уровня.
  ok(alpha.maxAlpha <= 1 && alpha.transparent > 0, `альфа = исходная × маска, max ${alpha.maxAlpha.toFixed(3)}, прозрачных ${alpha.transparent}`)
  ok(alpha.half > 0 && alpha.maxColor <= 2, `полупрозрачный край без тёмной каймы: ${alpha.half} px, ошибка ${alpha.maxColor.toFixed(3)}`)
  await page.getByRole('button', {
    name: 'Вырез',
    exact: true
  }).click()
  await shot('v2-m2-alpha')
  await page.getByRole('button', {
    name: 'Отмена',
    exact: true
  }).last().click()
  section('Тень фото в 3D по настоящей маске круга')
  await ev(({
    clip,
    sub,
    dims,
    packed
  }) => {
    const S = window.__editor,
      P = window.__project
    S.getState().setProject({
      width: 640,
      height: 640,
      quality: 1,
      motionBlur: false,
      background: '#ffffff'
    })
    S.setState({
      clips: [{
        ...clip,
        parent: null,
        duration: 2
      }],
      subjects: [sub],
      selection: []
    })
    window.__masks.register(sub.id, dims.w, dims.h)
    window.__masks.set(sub.id, 0, 'fine', new Uint8Array(packed).buffer)
    window.__masks.touch()
    S.getState().addClip(P.newShapeClip(S.getState().project, 0, {
      duration: 2
    }, {
      size: [2400, 2400, 0],
      radius: 0,
      fill: [.7, .7, .7, 1],
      position: [320, 320, 300]
    }))
    S.getState().addClip(P.newLightClip(S.getState().project, 0, 'directional', {
      duration: 2,
      castShadow: true
    }, {
      position: [20, 320, -600],
      target: [320, 320, 300],
      shadowSoft: 2,
      shadowDensity: 1
    }))
    S.getState().select(null)
    window.__playback.seek(0)
  }, circleScene)
  const shadow = await ev(async () => {
    const {
      data,
      W,
      H
    } = await window.__frame.framePixels(0)
    const dark = y => {
      let n = 0
      for (let x = 0; x < W; x++) if (data[((H - 1 - y) * W + x) * 4] <= 12) n++
      return n
    }
    return [dark(320), dark(60)]
  })
  ok(shadow[0] > 20 && shadow[1] === 0, `тень круглая, не прямоугольная: центр ${shadow[0]} px, над кругом ${shadow[1]} px`)
  await shot('v2-m2-shadow')
  section('Большая фотография, волосы, восстановление и стоп-кадр')
  const portrait = path.join(FIX, 'm2-portrait.jpg')
  if (!fs.existsSync(portrait)) execFileSync('curl', ['-fL', '--retry', '1', 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=4000&q=95&fit=max', '-o', portrait])
  await ev(() => window.__editor.setState({
    clips: [],
    subjects: [],
    selection: []
  }))
  await importFile(page, portrait, 1)
  const portraitId = await ev(() => window.__editor.getState().clips[0].id)
  await ev(() => window.__editor.getState().setProject({
    width: 1638,
    height: 2048,
    quality: 1,
    background: 'transparent'
  }))
  await wait()
  await page.getByRole('button', {
    name: 'Вырезать объект',
    exact: true
  }).click()
  await ev(() => {
    window.__m2sid = window.__editor.getState().cut.subjectId
  })
  const bounds = await page.locator('[data-cut-preview]').boundingBox()
  await page.locator('[data-cut-preview]').click({
    position: {
      x: bounds.width * .5,
      y: bounds.height * .55
    }
  })
  await modelDone()
  await finishCut()
  await page.getByRole('button', {
    name: 'Убрать фон',
    exact: true
  }).click()
  await ev(() => window.__persist.flush())
  await page.reload()
  await page.waitForFunction(() => !!window.__editor && !!window.__frame)
  await ev(() => {
    window.__m2sid = window.__editor.getState().subjects[0].id
  })
  await modelDone(true)
  ok(await ev(() => {
    const s = window.__editor.getState(),
      sub = s.subjects[0],
      a = s.assets[sub.assetId]
    return a.height >= 4000 && window.__masks.has(sub.id, 0, 'fine')
  }), 'фото ≥4000 px: рассчитанные по кнопке края сохраняются после применения и перезагрузки')
  await ev(portraitId => {
    window.__edit.openCutout(portraitId)
    window.__editor.getState().setCut({
      view: 'cutout',
      editing: false,
      subjectId: null
    })
  }, portraitId)
  await shot('v2-m2-portrait')
  await page.setViewportSize({
    width: 1180,
    height: 760
  })
  await shot('v2-m2-portrait-small')
  await page.setViewportSize({
    width: 1512,
    height: 1100
  })
  await page.getByRole('button', {
    name: 'Отмена',
    exact: true
  }).last().click()
  await hookPng(page, 0, path.join(OUT, 'v2-m2-portrait-frame.png'))
  // Одна фотография превращена в настоящее видео для сравнения краёв и стоп-кадра M1.
  const portraitVideo = path.join(FIX, 'm2-portrait.mp4')
  if (!fs.existsSync(portraitVideo)) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-loop', '1', '-i', portrait, '-vf', 'scale=1638:2048', '-t', '0.2', '-r', '30', '-c:v', 'libx264', '-crf', '12', '-pix_fmt', 'yuv420p', portraitVideo])
  const photoMask = await ev(() => {
    const sub = window.__editor.getState().subjects[0],
      dims = window.__masks.dims(sub.id)
    return {
      dims,
      data: [...window.__masks.subjectMask(sub, 0)]
    }
  })
  await ev(() => {
    window.__editor.setState({
      clips: [],
      subjects: [],
      selection: []
    })
    window.__playback.seek(0)
  })
  await importFile(page, portraitVideo, 1)
  const videoId = await ev(() => window.__editor.getState().clips[0].id)
  await ev(async videoId => {
    await window.__edit.freezeFrame(videoId, 'copy')
    window.__m2photo = window.__editor.getState().selection.at(-1)
  }, videoId)
  await ev(videoId => window.__edit.removeClip(videoId), videoId)
  await page.getByRole('button', {
    name: 'Вырезать объект',
    exact: true
  }).click()
  await ev(() => {
    window.__m2sid = window.__editor.getState().cut.subjectId
  })
  const frozenBounds = await page.locator('[data-cut-preview]').boundingBox()
  await page.locator('[data-cut-preview]').click({
    position: {
      x: frozenBounds.width * .5,
      y: frozenBounds.height * .55
    }
  })
  await modelDone()
  await finishCut()
  await page.getByRole('button', {
    name: 'Убрать фон',
    exact: true
  }).click()
  await modelDone(true)
  ok(await ev(() => window.__editor.getState().clips[0].kind === 'image' && window.__masks.count(window.__m2sid, 'fine') === 1), 'стоп-кадр настоящего видео вырезается как обычное фото')
  await hookPng(page, 0, path.join(OUT, 'v2-m2-portrait-frozen.png'))
  await ev(videoId => {
    window.__editor.setState({
      clips: [],
      subjects: [],
      selection: []
    })
    const s = window.__editor.getState()
    s.addClip(window.__project.newVideoClip(s.project, s.assets[videoId], 0))
  }, await ev(() => Object.values(window.__editor.getState().assets).find(a => a.name === 'm2-portrait.mp4').id))
  await page.getByRole('button', {
    name: 'Вырезать объект',
    exact: true
  }).click()
  await ev(() => {
    window.__m2sid = window.__editor.getState().cut.subjectId
  })
  const vb = await page.locator('[data-cut-preview]').boundingBox()
  await page.locator('[data-cut-preview]').click({
    position: {
      x: vb.width * .5,
      y: vb.height * .55
    }
  })
  await modelDone()
  await finishCut()
  await page.getByRole('button', {
    name: 'Убрать фон',
    exact: true
  }).click()
  await page.waitForFunction(() => {
    const s = window.__editor.getState(),
      sub = s.subjects[0]
    return s.runtime[sub.id]?.phase === 'idle' && window.__masks.count(sub.id, 'fine') === 6
  }, null, {
    timeout: 240000
  })
  await hookPng(page, 0, path.join(OUT, 'v2-m2-portrait-video.png'))
  const maskCompare = await ev(({
    dims,
    data
  }) => {
    const sub = window.__editor.getState().subjects[0],
      d = window.__masks.dims(sub.id),
      m = window.__masks.subjectMask(sub, 0)
    let intersection = 0,
      union = 0
    for (let y = 0; y < d.h; y++) for (let x = 0; x < d.w; x++) {
      const a = data[Math.floor(y / d.h * dims.h) * dims.w + Math.floor(x / d.w * dims.w)] >= 128,
        b = m[y * d.w + x] >= 128
      if (a && b) intersection++
      if (a || b) union++
    }
    return intersection / union
  }, photoMask)
  ok(maskCompare >= .95, `одна фотография и кадр видео: IoU масок ${maskCompare.toFixed(5)}`)
  section('Настоящий видеовырез test.mp4 без регрессий')
  await ev(() => {
    window.__editor.setState({
      clips: [],
      subjects: [],
      selection: []
    })
    window.__playback.seek(0)
    window.__editor.getState().setProject({
      width: 540,
      height: 960,
      quality: 1,
      background: 'transparent'
    })
  })
  await importFile(page, fixtures().video, 1)
  await page.getByRole('button', {
    name: 'Вырезать объект',
    exact: true
  }).click()
  await ev(() => {
    window.__m2sid = window.__editor.getState().cut.subjectId
  })
  const tb = await page.locator('[data-cut-preview]').boundingBox()
  await page.locator('[data-cut-preview]').click({
    position: {
      x: tb.width * .5,
      y: tb.height * .5
    }
  })
  await modelDone()
  await page.getByRole('button', {
    name: 'Прогнать по видео',
    exact: true
  }).click()
  // Два последовательных задания: SAM, затем BEN2. На исходном c8a29da BEN2
  // занимает 1,18 с/кадр; 180×(SAM+BEN2) уже превышают общий старый таймер 300 с.
  // Каждый проход ограничен 300 с, остановка прогресса обнаруживается раньше — за 30 с.
  for (const layer of ['coarse', 'fine']) {
    const started = Date.now()
    let progressAt = started, previous = -1
    while (true) {
      const state = await ev(layer => {
        const s = window.__editor.getState(), sub = s.subjects[0]
        return { count: window.__masks.count(sub.id, layer), runtime: s.runtime[sub.id] }
      }, layer)
      if (state.runtime?.phase === 'error') throw new Error(state.runtime.error)
      if (state.count === 180 && (layer === 'coarse' || state.runtime?.phase === 'idle')) break
      if (state.count > previous) { previous = state.count; progressAt = Date.now() }
      if (Date.now() - progressAt > 30000 || Date.now() - started > 300000) throw new Error(`Видеовырез ${layer} остановился: ${JSON.stringify(state)}`)
      await page.waitForTimeout(500)
    }
    ok(await ev(layer => window.__masks.count(window.__m2sid, layer) === 180, layer), `видеовырез: все 180 кадров ${layer}`)
  }
  ok(await ev(() => window.__masks.count(window.__m2sid, 'fine') === 180), 'видеовырез: все 180 кадров прошли SAM и BEN2')
  await finishCut()
  await page.getByRole('button', {
    name: 'Убрать фон',
    exact: true
  }).click()
  await shot('v2-m2-video')
  if (process.env.M2_BASELINE_URL) {
    const state = await ev(() => {
      const s = window.__editor.getState(),
        sub = s.subjects[0],
        a = s.assets[sub.assetId]
      return {
        project: s.project,
        clip: s.clips[0],
        sub,
        dims: window.__masks.dims(sub.id),
        layers: ['coarse', 'fine'].map(layer => [layer, [...window.__masks.packedAll(sub.id, layer)].map(([f, p]) => [f, p === null ? null : [...new Uint8Array(p)]])])
      }
    })
    const before = await open({
      url: process.env.M2_BASELINE_URL
    })
    try {
      await importFile(before.page, fixtures().video, 1)
      await before.page.evaluate(state => {
        const S = window.__editor,
          a = Object.values(S.getState().assets).find(a => a.kind === 'video'),
          clip = {
            ...state.clip,
            assetId: a.id
          },
          sub = {
            ...state.sub,
            assetId: a.id
          }
        S.getState().setProject(state.project)
        S.setState({
          clips: [clip],
          subjects: [sub],
          selection: []
        })
        window.__masks.register(sub.id, state.dims.w, state.dims.h)
        for (const [layer, records] of state.layers) for (const [f, p] of records) window.__masks.set(sub.id, f, layer, p === null ? null : new Uint8Array(p).buffer)
        window.__masks.touch()
        window.__playback.syncClips()
      }, state)
      let equal = 0
      for (const f of [0, 30, 75, 120, 179]) {
        for (const p of [page, before.page]) {
          await p.evaluate(f => window.__playback.seek(f / 30 + 1e-4), f)
          await p.waitForTimeout(350)
        }
        const a = await hash(f),
          b = await before.page.evaluate(async f => [...new Uint8Array(await crypto.subtle.digest('SHA-256', (await window.__frame.framePixels(f)).data))].join(','), f)
        if (a === b) equal++
      }
      ok(equal === 5, `старый рендер a4435ac: ${equal}/5 видеокадров совпали до байта`)
    } finally {
      await before.close()
    }
  }
  ok(errors.length === 0, 'нет ошибок консоли')
} finally {
  await app.close()
  finish()
}
