// Этап P2: логический размер, качество кадра и превью, реальный рендер на Metal.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { open, ok, section, finish, OUT, FIX, hookPng, exportTo, exportFrame, psnrOf, fixtures, importFile } from './lib.mjs'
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
section('Картинка 4000×4000 при 25%: честное усреднение тонких линий')
const grid = await ev(async () => {
  const S = window.__editor,
    P = {
      ...S.getState().project,
      width: 1000,
      height: 1000,
      quality: 1
    }
  const cv = new OffscreenCanvas(4000, 4000),
    ctx = cv.getContext('2d')
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, 4000, 4000)
  ctx.fillStyle = 'black'
  for (let x = 0; x < 4000; x += 4) ctx.fillRect(x, 0, 1, 4000)
  const bitmap = await createImageBitmap(cv),
    asset = {
      kind: 'image',
      id: 'grid',
      name: 'grid',
      file: new File([], 'grid.png'),
      bitmap,
      width: 4000,
      height: 4000
    }
  const c = window.__project.newImageClip(P, asset, 0, {}, {
    scale: [1, 1, 1]
  })
  S.setState({
    project: P,
    clips: [c],
    assets: {
      grid: asset
    },
    selection: []
  })
  const {
    data,
    W,
    H
  } = await window.__frame.framePixels(0)
  let min = 255,
    max = 0,
    sum = 0,
    n = 0
  for (let y = 16; y < H - 16; y++) for (let x = 16; x < W - 16; x++) {
    const v = data[(y * W + x) * 4]
    min = Math.min(min, v)
    max = Math.max(max, v)
    sum += v
    n++
  }
  return {
    min,
    max,
    mean: sum / n
  }
})
ok(Math.abs(grid.mean - 255 * 3 / 4) <= 1 && grid.max - grid.min <= 1, `линии: ${JSON.stringify(grid)}, среднее 191,25 ±1`)
await shot('v2-p2-grid')
const setQ = q => ev(q => window.__editor.getState().setProject({
  quality: q
}), q)
const png = (name, n = 6) => hookPng(page, n, path.join(OUT, `v2-p2-${name}.png`))
const scene = async p => {
  await importFile(p, path.join(FIX, 'photo.jpg'), await p.evaluate(() => window.__editor.getState().clips.length + 1))
  await p.evaluate(() => {
    const S = window.__editor,
      P = {
        ...window.__project.DEFAULT_PROJECT,
        width: 1920,
        height: 1080
      }
    const a = Object.values(S.getState().assets).find(a => a.name === 'photo.jpg')
    const image = window.__project.newImageClip(P, a, 0, {
      id: 'photo',
      duration: 0.4
    }, {
      scale: [0.45, 0.45, 1],
      position: [510, 530, 0]
    })
    const shape = window.__project.newShapeClip(P, 0, {
      id: 'card',
      duration: 0.4,
      motionBlur: true
    }, {
      size: [430, 260, 0],
      position: [1260, 580, 0],
      radius: 35,
      strokeWidth: 10,
      stroke: [1, 1, 1, 1],
      fill: [0.18, 0.4, 0.7, 1],
      rotation: [12, 20, 3]
    })
    shape.props.position.keys = [{
      id: 'k1',
      f: 0,
      v: [1240, 580, 0],
      ease: {
        kind: 'linear'
      }
    }, {
      id: 'k2',
      f: 11,
      v: [1310, 580, 0],
      ease: {
        kind: 'linear'
      }
    }]
    const text = window.__project.newTextClip(P, 0, {
      id: 'text',
      text: 'StudioX • 4K',
      duration: 0.4
    }, {
      fontSize: 90,
      position: [960, 250, 0],
      fill: [1, 1, 1, 1]
    })
    const group = window.__project.newGroupClip(P, 0, {
      id: 'group',
      duration: 0.4
    })
    const small = window.__project.newShapeClip(P, 0, {
      id: 'small',
      parent: 'group',
      duration: 0.4
    }, {
      size: [100, 60, 0],
      position: [120, 170, 0],
      fill: [0.8, 0.5, 0.3, 1]
    })
    const adj = window.__project.newAdjustClip(P, 0, {
      id: 'adj',
      duration: 0.4
    })
    for (const c of [image, shape, text, group, small, adj]) c.track = c.id
    S.setState({
      project: P,
      clips: [image, shape, text, small, group, adj],
      selection: [],
      assets: {
        [a.id]: a
      },
      subjects: [],
      previewQuality: 1,
      space: {
        ...S.getState().space,
        mode: 'frame'
      },
      range: null
    })
    const add = (id, type, values) => {
      const fx = window.__effects.addEffect(id, type)
      const c = S.getState().clips.find(c => c.id === id)
      const props = {
        ...c.props
      }
      for (const key in values) props[`fx:${type}:${fx}.${key}`] = {
        v: values[key],
        keys: []
      }
      S.getState().updateClip(id, {
        props
      })
    }
    add('card', 'gaussBlur', {
      amount: 0.6
    })
    add('card', 'dropShadow', {
      softness: 18,
      distance: 22
    })
    add('group', 'gaussBlur', {
      amount: 1
    })
    add('adj', 'dim', {
      amount: 0.03
    })
    S.getState().setSelection([])
  })
  await p.evaluate(() => document.fonts.ready)
}
section('Форматы, чётные стороны, предел, логические значения и отмена')
const sizes = await ev(() => {
  const P = window.__project
  return P.PROJECT_PRESETS.flatMap(p => P.QUALITY_OPTIONS.map(q => P.outputSize({
    ...p,
    quality: q.value
  })))
})
ok(sizes.every(s => s.width % 2 === 0 && s.height % 2 === 0 && Math.max(s.width, s.height) <= 4096), 'все форматы × качества чётные и не выше 4096')
const videoSizes = await ev(() => [[360, 1920], [1000, 800], [7680, 4320]].map(([width, height]) => window.__project.outputSize({...window.__project.DEFAULT_PROJECT, ...window.__project.videoSize(width, height)})))
ok(JSON.stringify(videoSizes) === JSON.stringify([{width: 360, height: 1920}, {width: 1000, height: 800}, {width: 4096, height: 2304}]), '«Как у видео»: свои узкие форматы точны, 8K вписывается в предел 4K')
const {
  video
} = fixtures()
if (!fs.existsSync(path.join(FIX, 'photo.jpg'))) execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', '-Z', '1920', '/System/Library/Wallpapers/.default/DefaultAerial.jpg', '--out', path.join(FIX, 'photo.jpg')])
await scene(page)
const invariance = await ev(() => {
  const S = window.__editor
  window.__history.resetHistory()
  const clips = S.getState().clips,
    json = JSON.stringify(clips)
  S.getState().setProject({
    quality: 2
  })
  const same = clips === S.getState().clips && json === JSON.stringify(S.getState().clips)
  window.__history.undo()
  return {
    same,
    quality: S.getState().project.quality
  }
})
ok(invariance.same && invariance.quality === 1, 'качество не меняет ссылку clips, ключи и значения; отмена возвращает 1')
const custom = await ev(() => {
  const S = window.__editor,
    P = window.__project,
    p = S.getState().project,
    clips = S.getState().clips
  S.getState().setProject(P.customSize(p, 3840, 2160))
  const same = S.getState().clips === clips && S.getState().project.quality === 2
  S.getState().setProject(P.customSize(p, 1200, 1000))
  const changed = S.getState().clips !== clips && S.getState().project.width === 1200 && S.getState().project.quality === 1
  window.__history.undo()
  return {
    same,
    changed
  }
})
ok(custom.same && custom.changed, 'свой размер: те же пропорции меняют качество; другие — логический формат')
await scene(page)
section('Главная сцена: фото, текст, обводка, 3D, смаз, эффекты, группа и корректирующий')
await png('fullhd')
for (const [q, name] of [[2, '4k'], [4 / 3, '2k'], [2 / 3, 'hd']]) {
  await setQ(q)
  await png(name)
  const a = path.join(OUT, 'v2-p2-fullhd.png'),
    b = path.join(OUT, `v2-p2-${name}.png`),
    small = path.join(OUT, `v2-p2-${name}-area.png`)
  const [src, ref, w, h] = q < 1 ? [a, b, 1280, 720] : [b, a, 1920, 1080]
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', src, '-vf', `scale=${w}:${h}:flags=area`, '-frames:v', '1', small])
  const psnr = psnrOf(small, ref)
  ok(psnr > 35, `${name}: PSNR с усреднением ${psnr.toFixed(2)} дБ >35`)
}
section('Сверка с прошлым коммитом: качество 1 до байта')
// Отдельный сервер на worktree bb2dde7; перед прогоном поднять на :5175.
if (process.env.P2_BASELINE_URL) {
  const before = await open({
    url: process.env.P2_BASELINE_URL,
    viewport: {
      width: 1512,
      height: 1100
    }
  })
  await scene(before.page)
  await setQ(1)
  for (const n of [0, 6, 10]) {
    const old = path.join(OUT, `v2-p2-before-${n}.png`),
      now = path.join(OUT, `v2-p2-now-${n}.png`)
    await hookPng(before.page, n, old)
    await hookPng(page, n, now)
    ok(fs.readFileSync(old).equals(fs.readFileSync(now)), `кадр ${n}: PNG совпадает до байта с bb2dde7`)
  }
  await before.close()
}
section('Настоящая растеризация: обводка и край текста в 4K')
await ev(() => {
  const S = window.__editor,
    P = {
      ...S.getState().project,
      quality: 2
    }
  const shape = window.__project.newShapeClip(P, 0, {
    id: 'stroke',
    duration: 1
  }, {
    size: [300, 200, 0],
    position: [960, 600, 0],
    radius: 25,
    strokeWidth: 10,
    stroke: [1, 1, 1, 1],
    fill: [0, 0, 0, 1]
  })
  const text = window.__project.newTextClip(P, 0, {
    id: 'sharp',
    text: 'Н',
    fontFamily: 'Arial',
    duration: 1
  }, {
    fontSize: 120,
    position: [960, 250, 0],
    fill: [1, 1, 1, 1]
  })
  shape.track = 'stroke'
  text.track = 'sharp'
  S.setState({
    project: {
      ...P,
      background: '#000000'
    },
    clips: [shape, text],
    selection: []
  })
})
const sharp = await ev(async () => {
  const {
      data,
      W,
      H
    } = await window.__frame.framePixels(0),
    row = y => Array.from({
      length: W
    }, (_, x) => data[((H - 1 - y) * W + x) * 4])
  const stroke = row(1200),
    runs = []
  let run = 0
  for (const v of stroke) {
    if (v > 127) run++;else if (run) {
      runs.push(run)
      run = 0
    }
  }
  // Посередине вертикального штриха Н, отдельно от горизонтальной перекладины
  let edge = Infinity
  for (let y = 420; y < 570; y++) {
    const r = row(y)
    let x = r.findIndex(v => v > 240)
    if (x < 0) continue
    let start = x
    while (start > 0 && r[start - 1] > 10) start--
    edge = Math.min(edge, x - start)
  }
  return {
    runs,
    edge
  }
})
ok(sharp.runs.length === 2 && sharp.runs.every(v => v === 20), `обводка 10 единиц: ${sharp.runs} пикселей при q=2`)
ok(sharp.edge <= 2, `переход 10→240 у текста: ${sharp.edge} px ≤2`)
await png('sharp', 0)
section('Размытие на 4K: полноразмерный слой + запас 182 логических единицы')
const blur = await ev(async () => {
  const S = window.__editor,
    P = {
      ...S.getState().project,
      quality: 2,
      background: 'transparent'
    }
  const cv = new OffscreenCanvas(1920, 1080),
    ctx = cv.getContext('2d')
  ctx.fillStyle = 'white'
  ctx.fillRect(900, 0, 120, 1080)
  const bitmap = await createImageBitmap(cv),
    a = {
      kind: 'image',
      id: 'stripe',
      file: new File([], 'stripe.png'),
      bitmap,
      width: 1920,
      height: 1080,
      name: 'stripe'
    }
  const c = window.__project.newImageClip(P, a, 0, {
    id: 'blur',
    duration: 1
  }, {
    scale: [1, 1, 1]
  })
  S.setState({
    project: P,
    clips: [c],
    assets: {},
    selection: []
  })
  S.setState({
    assets: {
      stripe: a
    }
  })
  const id = window.__effects.addEffect(c.id, 'gaussBlur'),
    cc = S.getState().clips[0]
  S.getState().updateClip(c.id, {
    props: {
      ...cc.props,
      [`fx:gaussBlur:${id}.amount`]: {
        v: 60,
        keys: []
      }
    }
  })
  const {
    data,
    W,
    H
  } = await window.__frame.framePixels(0)
  let sum = 0,
    sx = 0,
    sxx = 0
  // Альфа линейна. Усреднение 64 строк снижает ошибку 8-битного дизеринга
  for (let y = H / 2 - 32; y < H / 2 + 32; y++) for (let x = 0; x < W; x++) {
    const a = data[(y * W + x) * 4 + 3]
    sum += a
    sx += (x + 0.5) * a
    sxx += (x + 0.5) ** 2 * a
  }
  const variance = sxx / sum - (sx / sum) ** 2
  return {
    sigma: Math.sqrt(variance - 240 ** 2 / 12),
    center: sx / sum
  }
})
// На 8-битной альфе малые хвосты Гаусса округляются; точность второго момента здесь 2%.
ok(Math.abs(blur.sigma / 120 - 1) < 0.02, `σ ${blur.sigma.toFixed(2)} px, задано 60×2=120 (±2% из-за 8-битных хвостов)`)
await png('blur4k', 0)
section('Превью, пиксель в пиксель и мышь')
await scene(page)
await setQ(2)
await ev(() => window.__editor.getState().select(null))
await page.locator('[data-canvas-settings]').waitFor(); await page.locator('[data-canvas-settings] [data-section="Холст"] > div > button[aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()))
await page.locator('[data-canvas-quality]').getByRole('button', {
  name: '4K',
  exact: true
}).click()
await shot('v2-p2-menu')
await page.keyboard.press('Escape')
await ev(() => window.__stageView.zoomStage100())
await page.waitForTimeout(350)
const preview = await ev(() => ({
  W: window.__comp.W,
  H: window.__comp.H,
  percent: window.__stageView.scalePercent(window.__editor.getState().stageView.scale),
  scale: window.__editor.getState().stageView.scale,
  dpr: devicePixelRatio
}))
ok(preview.W === 3840 && preview.H === 2160 && preview.percent === 1 && preview.scale * preview.dpr === 2, `100%: ${JSON.stringify(preview)}`)
await png('preview-full')
await ev(() => window.__editor.getState().select(null))
await page.locator('[data-canvas-settings]').waitFor(); await page.locator('[data-canvas-settings] [data-section="Холст"] > div > button[aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()))
await page.locator('[data-canvas-preview]').getByRole('button', {
  name: '½',
  exact: true
}).click()
await page.keyboard.press('Escape')
await page.waitForTimeout(350)
ok(await ev(() => window.__comp.W === 1920 && window.__comp.H === 1080), '½: превью вдвое меньше')
await png('preview-half')
ok(fs.readFileSync(path.join(OUT, 'v2-p2-preview-full.png')).equals(fs.readFileSync(path.join(OUT, 'v2-p2-preview-half.png'))), 'экспортный хук не зависит от качества превью до байта')
await shot('v2-p2-100percent')
await ev(() => window.__editor.getState().select(null))
await page.locator('[data-canvas-settings]').waitFor(); await page.locator('[data-canvas-settings] [data-section="Холст"] > div > button[aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()))
await page.locator('[data-canvas-preview]').getByRole('button', {
  name: '¼',
  exact: true
}).click()
await page.keyboard.press('Escape')
await page.waitForTimeout(350)
ok(await ev(() => window.__comp.W === 960 && window.__comp.H === 540), '¼: превью вчетверо меньше')
const halfPct = await page.locator('[data-view-btn="zoom-fit"]').textContent()
await setQ(1)
await page.waitForTimeout(350)
const fullPct = await page.locator('[data-view-btn="zoom-fit"]').textContent()
ok(halfPct?.includes('100%') && fullPct?.includes('200%'), 'подпись масштаба обновляется при смене качества')
await setQ(2)
await ev(() => window.__editor.getState().select(null))
await page.locator('[data-canvas-settings]').waitFor(); await page.locator('[data-canvas-settings] [data-section="Холст"] > div > button[aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()))
await page.locator('[data-canvas-format]').getByRole('button', {
  name: '21:9',
  exact: true
}).click()
await page.keyboard.press('Escape')
await ev(() => {
  window.__editor.setState({
    previewQuality: 1
  })
  window.__stageView.zoomStage100()
})
await page.waitForTimeout(350)
ok(await ev(() => window.__editor.getState().project.quality === 2 && window.__comp.W === 4096 && window.__comp.H === 1756), 'формат сохраняет качество; 21:9 ограничен 4096×1756 и в превью')
await ev(() => window.__editor.getState().select(null))
await page.locator('[data-canvas-settings]').waitFor(); await page.locator('[data-canvas-settings] [data-section="Холст"] > div > button[aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()))
await page.locator('[data-canvas-format]').getByRole('button', {
  name: 'Свой',
  exact: true
}).click()
const field = await page.locator('[data-canvas-w] [data-numfield]').boundingBox()
await page.mouse.move(field.x + field.width / 2, field.y + field.height / 2)
await page.mouse.down()
await page.mouse.move(field.x + field.width / 2 - 40, field.y + field.height / 2, {
  steps: 40
})
await page.mouse.up()
ok(await ev(() => window.__project.outputSize(window.__editor.getState().project).width === 4016), 'размер 4K меняется настоящим перетаскиванием на 40 шагов')
await shot('v2-p2-custom')
await page.keyboard.press('Escape')

// Постоянный экранный масштаб: меняется лишь разрешение. Перетаскиваем один плоский слой без колец в точке захвата.
for (const quality of [1, 2]) {
  await ev(q => {
    const S = window.__editor,
      P = {
        ...S.getState().project,
        quality: q,
        width: 1920,
        height: 1080
      }
    const c = window.__project.newShapeClip(P, 0, {
      id: 'drag',
      duration: 1
    }, {
      position: [960, 540, 0],
      size: [400, 300, 0]
    })
    S.setState({
      project: P,
      clips: [c],
      selection: [],
      stageView: {
        scale: 0.5,
        ox: 0,
        oy: 0
      },
      previewQuality: 1
    })
    window.__playback.seek(0)
  }, quality)
  // Смена логического формата сначала вписывает холст; явный масштаб задаём после неё
  await page.waitForTimeout(150)
  await ev(() => window.__editor.setState({stageView: {scale: 0.5, ox: 0, oy: 0}}))
  await page.waitForTimeout(350)
  const r = await page.locator('[data-stage-input]').boundingBox()
  // data-stage — сам кадр; его центр совпадает с центром слоя
  await page.mouse.move(r.x + r.width / 2 + 35, r.y + r.height / 2 + 25)
  await page.mouse.down()
  await page.mouse.move(r.x + r.width / 2 + 135, r.y + r.height / 2 + 25, {
    steps: 10
  })
  await page.mouse.up()
  const x = await ev(() => window.__editor.getState().clips[0].props.position.v[0])
  ok(Math.abs(x - 1160) < 0.1, `q=${quality}: 100 экранных px при scale 0,5 = 200 единиц: x=${x}`)
}
section('300 кадров 4K и смены разрешения: ресурсы освобождаются')
await scene(page)
const memory = await ev(async () => {
  const S = window.__editor,
    c = window.__comp,
    canvas = c.gl.canvas
  let lost = 0
  canvas.addEventListener('webglcontextlost', () => lost++)
  const render = (q, n) => {
    const s = S.getState(),
      p = {
        ...s.project,
        quality: q
      },
      o = window.__project.outputSize(p)
    c.render({
      project: p,
      clips: s.clips,
      assets: s.assets,
      subjects: [],
      time: (n % 12 + 0.5) / 30,
      W: o.width,
      H: o.height,
      video: () => null
    })
    c.gl.finish()
    return c.three.info.memory.textures
  }
  render(2, 0)
  const first = c.three.info.memory.textures
  const checkpoints = []
  let max = first
  for (let i = 0; i < 300; i++) {
    max = Math.max(max, render(2, i))
    if (i % 30 === 29) {
      render(1, i)
      checkpoints.push(render(2, i))
    }
  }
  return {
    lost,
    isLost: c.gl.isContextLost(),
    first,
    checkpoints,
    last: c.three.info.memory.textures,
    max
  }
})
ok(memory.lost === 0 && !memory.isLost, 'контекст не потерян за 300 кадров 4K')
// Пул эффектов держит прежние размеры 240 кадров: после смены допустимы два набора целей, число ограничено.
ok(memory.last <= memory.checkpoints[1] && memory.max <= memory.first * 2, `цели: ${JSON.stringify(memory)}`)
section('Настройки и сохранение')
await setQ(2)
await ev(() => window.__editor.setState({
  previewQuality: 0.25
}))
await ev(() => window.__persist.flush())
await page.reload()
await page.waitForFunction(() => !!window.__editor && !!window.__frame)
ok(await ev(() => window.__editor.getState().project.quality === 2 && window.__editor.getState().previewQuality === 0.25), 'перезагрузка хранит качество кадра и превью')
const folder = await ev(async () => {
  const root = await navigator.storage.getDirectory(),
    d = await root.getDirectoryHandle('e2e-p2', {
      create: true
    })
  await window.__folder.saveTo(d)
  const {
    doc
  } = await window.__folder.readProject(d)
  const fh = await d.getFileHandle('project.studiox'),
    raw = JSON.parse(await (await fh.getFile()).text())
  delete raw.project.quality
  delete raw.ui.previewQuality
  const w = await fh.createWritable()
  await w.write(JSON.stringify(raw))
  await w.close()
  const old = (await window.__folder.readProject(d)).doc
  return {
    q: doc.project.quality,
    preview: doc.ui.previewQuality,
    oldQ: old.project.quality,
    oldPreview: old.ui.previewQuality
  }
})
ok(folder.q === 2 && folder.preview === 0.25 && folder.oldQ === 1 && folder.oldPreview === 1, `папка и старый документ: ${JSON.stringify(folder)}`)
section('Как у видео: формат, качество, частота, один шаг отмены')
await ev(() => window.__editor.setState({
  clips: [],
  selection: []
}))
await importFile(page, video, 1)
await ev(() => {
  window.__editor.getState().setProject({
    width: 1920,
    height: 1080,
    quality: 2,
    fps: 60
  })
  window.__history.resetHistory()
})
await ev(() => window.__editor.getState().select(null))
await page.locator('[data-canvas-settings]').waitFor(); await page.locator('[data-canvas-settings] [data-section="Холст"] > div > button[aria-expanded="false"]').evaluateAll((els) => els.forEach((e) => e.click()))
await page.locator('[data-canvas-match]').click()
const match = await ev(() => {
  const s = window.__editor.getState()
  return {
    ...window.__project.outputSize(s.project),
    fps: s.project.fps,
    logical: s.project.width
  }
})
ok(match.width === 540 && match.height === 960 && match.fps === 30 && match.logical === 1080, `видео 540×960 30: ${JSON.stringify(match)}`)
await ev(() => window.__history.undo())
ok(await ev(() => {
  const p = window.__editor.getState().project
  return p.width === 1920 && p.height === 1080 && p.quality === 2 && p.fps === 60
}), 'отмена одним шагом возвращает формат, качество, частоту')
await page.keyboard.press('Escape')
section('Экспорт настоящего 4K')
await ev(() => window.__editor.setState({
  clips: [],
  selection: []
}))
await scene(page)
await setQ(2)
await ev(() => {
  const proto = Object.getPrototypeOf(window.__comp),
    orig = proto.render
  window.__p2Restore = () => {
    proto.render = orig
  }
  window.__p2Times = []
  proto.render = function (sc) {
    const at = performance.now()
    const out = orig.call(this, sc)
    if (this !== window.__comp) {
      this.gl.finish()
      window.__p2Times.push(performance.now() - at)
    }
    if (this !== window.__comp && Math.round(sc.time * sc.project.fps) === 6) {
      const gl = this.gl
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      window.__p2Encoded = new Uint8Array(sc.W * sc.H * 4)
      gl.readPixels(0, 0, sc.W, sc.H, gl.RGBA, gl.UNSIGNED_BYTE, window.__p2Encoded)
      this.three.resetState()
    }
    return out
  }
})
let file
try {
  file = await exportTo(page, 'v2-p2-export4k')
} finally {
  await ev(() => window.__p2Restore())
}
const exact = await ev(async () => {
  const a = window.__p2Encoded,
    b = (await window.__frame.framePixels(6)).data
  return a?.length === b.length && a.every((v, i) => v === b[i])
})
ok(exact, 'кадр 4K до кодирования совпадает с framePixels до байта')
const exportMs = await ev(() => window.__p2Times.reduce((sum, t) => sum + t, 0) / window.__p2Times.length)
console.log(`  Замер кадра настоящего экспорта 4K (GPU finish): ${exportMs.toFixed(1)} мс`)
const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', file], {
  encoding: 'utf8'
})).streams[0]
ok(info.width === 3840 && info.height === 2160, `ffprobe: ${info.width}×${info.height}`)
const decoded = path.join(OUT, 'v2-p2-decoded.png')
exportFrame(file, 6, decoded)
await png('export-ref')
const psnr = psnrOf(decoded, path.join(OUT, 'v2-p2-export-ref.png'))
ok(psnr > 35, `H.264 против hookPng: ${psnr.toFixed(2)} дБ >35`)
await ev(() => {
  window.__editor.setState({
    previewQuality: 1
  })
  window.__stageView.zoomStage100()
})
await shot('v2-p2-final4k')
await page.setViewportSize({width: 820, height: 600})
await ev(() => window.__editor.setState({clips: [], selection: []}))
await page.locator('[data-canvas-settings]').getByText('Размытие в движении', {exact: true}).click()
const panel = await page.locator('[data-inspector-scroll]').evaluate(el => ({left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right, bottom: el.getBoundingClientRect().bottom, width: innerWidth, height: innerHeight, over: el.scrollWidth - el.clientWidth}))
ok(panel.left >= 0 && panel.right <= panel.width && panel.bottom <= panel.height && panel.over <= 0, 'настройки холста в правой панели помещаются на узком экране с развёрнутыми настройками')
await shot('v2-p2-empty-narrow')
await page.setViewportSize({width: 820, height: 360})
await page.waitForTimeout(150)
ok(await page.locator('[data-inspector-scroll]').evaluate(el => el.scrollHeight > el.clientHeight), 'на низком экране настройки прокручиваются')
await page.locator('[data-inspector-scroll]').evaluate(el => {el.scrollTop = el.scrollHeight})
await shot('v2-p2-menu-scroll')
ok(errors.length === 0, 'нет ошибок в консоли')
await app.close()
finish()
