// pnpm dev --port 5174, затем node examples/null-orchestra/create.mjs [--export]
// Сцена собирается штатными фабриками StudioX в отдельном профиле Chrome.
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { open, hookPng, ok, finish } from '../../e2e/lib.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const app = await open({ viewport: { width: 1512, height: 1050 }, dsf: 1 })
const { page } = app

try {
  const doc = await page.evaluate(async () => {
    const P = window.__project
    const project = { ...P.DEFAULT_PROJECT, width: 1920, height: 1080, fps: 30, fpsAuto: false,
      background: '#eeede7', quality: 1, motionBlur: true, shutterAngle: 120, trailFrames: 0 }
    const clips = []
    const fps = project.fps, duration = 18
    const C = (hex, a = 1) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).concat(a)
    const ink = C('#202622'), muted = C('#717970'), paper = C('#eeede7')
    const colors = ['#fa654c', '#4a66e8', '#4bb999', '#b09ae0', '#e6ae40', '#719dbb']
    const linear = { kind: 'linear' }
    const smooth = { kind: 'bezier', x1: 0.65, y1: 0, x2: 0.2, y2: 1 }
    let ids = 0
    function add(c, id) {
      c.id = id ?? `null-demo-${++ids}`
      c.track = `track-${c.id}`
      c.material = { receivesLight: false, castsShadow: false, receivesShadow: false }
      clips.push(c)
      return c
    }
    function keys(c, prop, values, ease = smooth) {
      c.props[prop] = { v: values[0][1], keys: values.map(([t, v], i) => ({
        id: `${c.id}-${prop}-${i}`, f: Math.round(t * fps), v, ease,
      })) }
      return c
    }
    function controller(name, link, position = [0, 0, 0], id) {
      return add(P.newNullClip(project, 0, { name, link, duration, color: '#fa654c', tool3d: true }, { position }), id)
    }
    function shape(name, position, size, fill, extra = {}, link = null) {
      return add(P.newShapeClip(project, 0, { name, duration, link, color: link ? '#4bb999' : '#b0b5ac' }, {
        position, size: [...size, 0], radius: 0, fill, ...extra,
      }))
    }
    function circle(name, position, diameter, fill, extra = {}, link = null) {
      return shape(name, position, [diameter, diameter], fill, { radius: diameter / 2, ...extra }, link)
    }
    function text(name, value, x, y, size, color = ink, weight = 500, extra = {}, link = null) {
      return add(P.newTextClip(project, 0, { name, text: value, duration, link, uppercase: false,
        fontFamily: 'Inter', fontWeight: weight, align: 'center', color: '#b0b5ac' }, {
        position: [x, y, 0], fontSize: size, textColor: color, letterSpacing: 0, ...extra,
      }))
    }
    // Фон и типографика не зависят от скульптуры.
    shape('Марка StudioX', [104, 76, 0], [28, 28], ink, { radius: 7 })
    shape('Марка · вертикаль', [104, 76, -1], [2, 14], paper)
    shape('Марка · горизонталь', [104, 76, -1], [14, 2], paper)
    text('Шапка', 'STUDIOX   /   ЭТЮД № 01', 285, 77, 18, ink, 600, { letterSpacing: 2 })
    text('Формат', 'NULL OBJECT   ·   18 СЕК   ·   30 К/С', 1596, 77, 15, muted, 500, { letterSpacing: 1.5 })
    shape('Разделитель сверху', [960, 116, 0], [1744, 1], C('#cdd0c6'))
    text('Кикер', 'ХОРЕОГРАФИЯ СВЯЗЕЙ', 284, 242, 16, muted, 600, { letterSpacing: 4 })
    text('Заголовок · сила', 'СИЛА', 260, 353, 142, ink, 800, { letterSpacing: -8 })
    text('Заголовок · пустоты', 'ПУСТОТЫ', 349, 480, 103, ink, 800, { letterSpacing: -5 })
    text('Подзаголовок', 'Сложное движение.\nОдин центр управления.', 297, 615, 29, muted, 400, { lineHeight: 1.45 })
    shape('Акцент у подписи', [97, 729, 0], [5, 30], C('#fa654c'), { radius: 2 })
    text('Подпись Null', 'ОДИН NULL → ВЕСЬ АНСАМБЛЬ', 310, 730, 17, ink, 600, { letterSpacing: 1 })

    // Четыре независимых уровня трансформа. Все строки остаются плоскими.
    const master = controller('01 · ГЛАВНЫЙ NULL — двигай весь ансамбль', null, [1245, 535, 0], 'null-master')
    keys(master, 'position', [[0, [1245, 535, 0]], [3, [1245, 535, 0]], [9, [1245, 535, 0]],
      [12.7, [1245, 535, 0]], [14, [1160, 480, -150]], [15.5, [1375, 570, 110]], [17.1, [1245, 535, 0]], [18, [1245, 535, 0]]])
    keys(master, 'rotation', [[0, [0, 0, 0]], [9, [0, 0, 0]], [10.5, [57, -22, -15]],
      [12.7, [-30, 42, 18]], [14.5, [12, -20, -22]], [16, [-18, 16, 20]], [17.1, [0, 0, 0]], [18, [0, 0, 0]]])
    keys(master, 'scale', [[0, [1, 1, 1]], [12.7, [1, 1, 1]], [14, [0.72, 0.72, 0.72]],
      [15.5, [1.06, 1.06, 1.06]], [17.1, [1, 1, 1]], [18, [1, 1, 1]]])
    const orbit = controller('02 · NULL ОРБИТЫ — общее вращение', master.id, [0, 0, 0], 'null-orbit')
    keys(orbit, 'rotation', [[0, [0, 0, 0]], [3, [0, 0, 0]], [4.5, [0, 0, 30]],
      [9, [0, 0, 210]], [13.5, [0, 0, 390]], [17.1, [0, 0, 720]], [18, [0, 0, 720]]], linear)

    // Шкала и направляющие тоже следуют за Null. Тонкие линии дают ориентир в 3D.
    for (const d of [340, 620, 790]) {
      circle(`Орбитальная направляющая ${d}`, [0, 0, 32], d, [0, 0, 0, 0], {
        stroke: C('#a6afa1'), strokeWidth: d === 620 ? 1.3 : 0.7,
      }, orbit.id)
    }
    for (let i = 0; i < 36; i++) {
      const a = i * Math.PI / 18
      shape(`Деление орбиты ${i + 1}`, [403 * Math.cos(a), 403 * Math.sin(a), 32],
        [i % 3 ? 6 : 15, 1.6], C(i % 3 ? '#b2b8ab' : '#727e70'), { rotation: [0, 0, i * 10] }, orbit.id)
    }
    shape('Ось X', [0, 0, 40], [820, 0.7], C('#c1c7b8'), {}, master.id)
    shape('Ось Y', [0, 0, 40], [0.7, 820], C('#c1c7b8'), {}, master.id)

    // Собственное движение модулей сохраняется при вращении, наклоне и масштабе главного Null.
    for (let i = 0; i < 6; i++) {
      const angle = i * 60 - 90
      const spoke = controller(`03.${i + 1} · NULL ЛУЧА — ${angle}°`, orbit.id, [0, 0, 0], `null-spoke-${i}`)
      spoke.color = colors[i]
      spoke.props.rotation.v = [0, 0, angle]
      const pod = controller(`04.${i + 1} · NULL МОДУЛЯ — локальный пульс`, spoke.id, [110, 0, 0], `null-pod-${i}`)
      pod.color = colors[i]
      const delay = i * 0.09
      keys(pod, 'position', [[0, [110, 0, 0]], [0.55 + delay, [110, 0, 0]], [2.4 + delay, [310, 0, 0]],
        [4.5, [310, 0, 0]], [6 + delay, [235, 0, i % 2 ? -70 : 70]], [7.6 + delay, [340, 0, 0]],
        [9, [310, 0, 0]], [12.7, [310, 0, 0]], [14.4 + delay, [240, 0, 0]],
        [16.8, [310, 0, 0]], [17.35 + delay, [110, 0, 0]], [18, [110, 0, 0]]])
      keys(pod, 'rotation', [[0, [0, 0, -angle]], [3, [0, 0, -angle]], [8.7, [0, 0, -angle - 180]],
        [12.7, [0, 0, -angle - 360]], [16.8, [0, 0, -angle - 720]], [18, [0, 0, -angle - 720]]])
      keys(pod, 'scale', [[0, [0.64, 0.64, 1]], [1.1 + delay, [0.64, 0.64, 1]], [2.5 + delay, [1, 1, 1]],
        [5.3 + delay, [1, 1, 1]], [6.2 + delay, [0.78, 0.78, 1]], [7.5 + delay, [1.12, 1.12, 1]],
        [9, [1, 1, 1]], [16.8, [1, 1, 1]], [17.5 + delay, [0.64, 0.64, 1]], [18, [0.64, 0.64, 1]]])
      // Луч: геометрия следует за лучом, размер связан с теми же моментами сборки.
      const arm = shape(`Связь ${i + 1}`, [0, 0, 10], [1, 1], C('#88957e'), { anchor: [-0.5, 0, 0] }, spoke.id)
      keys(arm, 'scale', pod.props.position.keys.map(k => [k.f / fps, [Math.max(1, k.v[0] - 68), 1, 1]]))
      // Многослойный модуль — один Null управляет всеми его деталями.
      circle(`Модуль ${i + 1} · внешний обод`, [0, 0, 2], 150, ink, {}, pod.id)
      circle(`Модуль ${i + 1} · цветной диск`, [0, 0, 0], 142, C(colors[i]), {}, pod.id)
      circle(`Модуль ${i + 1} · тонкое кольцо`, [0, 0, -1], 112, [0, 0, 0, 0], { stroke: paper, strokeWidth: 1.3 }, pod.id)
      circle(`Модуль ${i + 1} · центр`, [0, 0, -2], 38, ink, {}, pod.id)
      circle(`Модуль ${i + 1} · ось`, [0, 0, -3], 9, paper, {}, pod.id)
      circle(`Модуль ${i + 1} · маркер`, [44, -33, -3], 15, paper, {}, pod.id)
      text(`Модуль ${i + 1} · номер`, `0${i + 1}`, -29, 33, 16, ink, 700, { position: [-29, 33, -3] }, pod.id)
      for (let j = 0; j < 3; j++) shape(`Модуль ${i + 1} · риска ${j + 1}`, [29 + j * 6, 29, -3], [2, 14], ink, {}, pod.id)
    }

    // Центральная «пустота»: графический знак дочерний, сам Null в кадре невидим.
    const core = controller('02 · NULL ЯДРА — независимое встречное вращение', master.id, [0, 0, -24], 'null-core')
    keys(core, 'rotation', [[0, [0, 0, 45]], [3, [0, 0, 45]], [16.8, [0, 0, -315]], [18, [0, 0, -315]]], linear)
    shape('Ядро · квадрат', [0, 0, 0], [132, 132], ink, { radius: 29 }, core.id)
    for (const a of [-1, 1]) {
      shape(`Ядро · диагональ ${a}`, [0, 0, -2], [56, 2], C('#a9b7a0'), { rotation: [0, 0, a * 45] }, core.id)
    }
    circle('Ядро · опорная точка', [0, 0, -30], 13, C('#fa654c'), {}, master.id)
    text('Подпись скульптуры', '06 МОДУЛЕЙ    /    04 УРОВНЯ СВЯЗИ', 1245, 998, 14, muted, 500, { letterSpacing: 2 })

    const chapters = [
      ['01', 'СБОРКА', 'Локальные движения складываются', 0, 4.5],
      ['02', 'ОРБИТА', 'Один поворот — шесть траекторий', 4.5, 9],
      ['03', 'ГЛУБИНА', 'Поворот Null разворачивает всю сцену', 9, 13.5],
      ['04', 'ОБЩИЙ КОНТРОЛЬ', 'Сдвиг и масштаб поверх готовой анимации', 13.5, 18],
    ]
    for (const [n, title, caption, a, b] of chapters) {
      const label = text(`Глава ${n}`, `${n}   /   ${title}`, 306, 849, 22, ink, 600)
      const desc = text(`Пояснение ${n}`, caption, 317, 891, 16, muted)
      for (const c of [label, desc]) {
        c.start = a; c.duration = b - a
        keys(c, 'opacity', [[0, 0], [0.3, 1], [b - a - 0.3, 1], [b - a, 0]])
      }
      const x = 88 + Number(n - 1) * 137
      shape(`Прогресс ${n} · фон`, [x + 60, 960, 0], [120, 3], C('#cdd0c6'))
      const progress = shape(`Прогресс ${n}`, [x, 960, -1], [120, 3], C('#fa654c'), { anchor: [-60, 0, 0] })
      // Опорная точка слева, длина растёт без смещения правого края предыдущих сегментов.
      progress.props.position.v = [x, 960, -1]
      keys(progress, 'scale', [[0, [0, 1, 1]], [a, [0, 1, 1]], [b, [1, 1, 1]], [18, [1, 1, 1]]]
        .filter((v, i, list) => !i || v[0] !== list[i - 1][0]), linear)
    }
    const controllers = clips.filter(c => c.kind === 'null')
    const art = clips.filter(c => c.link && c.kind !== 'null')
    // Короткая экспозиция сглаживает быстрое орбитальное движение без длинных шлейфов.
    for (const c of art) c.motionBlur = true
    // Массив идёт снизу вверх: контроллеры в конце видны первыми в таймлайне.
    const ordered = [...clips.filter(c => c.kind !== 'null'), ...[...controllers].reverse()]
    window.__editor.setState({ projectName: 'Сила пустоты · Null Orchestra', project, clips: ordered,
      assets: {}, subjects: [], selection: [master.id], keySelection: new Set(), time: 3,
      rowView: Object.fromEntries(controllers.map(c => [c.track, { mode: 'list',
        paths: c.id === master.id ? ['position', 'rotation', 'scale'] : [] }])),
      stageView: { scale: null, ox: 0, oy: 0 }, showGuides: true,
      space: { ...window.__editor.getState().space, mode: 'frame', orbitSet: false },
      zoom: null, timelineScroll: { x: 0, y: 0 }, labelWidth: 330, previewQuality: 1,
    })
    const { ensureFonts } = await import('/src/lib/text.ts')
    await ensureFonts(ordered)
    const { measureText, textParams } = await import('/src/render/text.ts')
    const leftAligned = new Map([
      ['Кикер', 88], ['Заголовок · сила', 88], ['Заголовок · пустоты', 88],
      ['Подзаголовок', 88], ['Подпись Null', 118],
      ...chapters.flatMap(([n]) => [[`Глава ${n}`, 88], [`Пояснение ${n}`, 88]]),
    ])
    for (const c of ordered) {
      if (!leftAligned.has(c.name)) continue
      c.align = 'left'
      c.props.position.v[0] = leftAligned.get(c.name) + measureText(c, textParams(c, 0, fps)).w / 2
    }
    const { snapshot } = await import('/src/lib/persist/autosave.ts')
    return { ...snapshot(), unsaved: false }
  })
  await fs.writeFile(path.join(HERE, 'project.studiox'), JSON.stringify(doc, null, 2) + '\n')
  console.log(`Сцена: ${doc.clips.length} слоёв, ${doc.clips.filter(c => c.kind === 'null').length} Null`)
  for (const [frame, name] of [[90, 'preview'], [195, '02-orbit'], [330, '03-depth'], [455, '04-master']]) {
    await hookPng(page, frame, path.join(HERE, `${name}.png`))
  }
  // Проверяем реальные цепочки: сдвиг общего Null прибавляется к мировым координатам деталей.
  const check = await page.evaluate(() => {
    const { clips, project } = window.__editor.getState()
    const T = window.__transform
    const target = clips.find(c => c.name === 'Модуль 1 · цветной диск')
    const matrix = T.worldMat4(clips, target, 6.5, project.fps)
    const shifted = clips.map(c => c.id !== 'null-master' ? c : { ...c, props: { ...c.props,
      position: { ...c.props.position, keys: c.props.position.keys.map(k => ({ ...k, v: [k.v[0] + 100, k.v[1] - 50, k.v[2]] })) },
    } })
    const moved = T.worldMat4(shifted, target, 6.5, project.fps)
    return { dx: moved[12] - matrix[12], dy: moved[13] - matrix[13],
      flat: clips.every(c => c.parent === null),
      links: clips.every(c => !c.link || clips.some(p => p.id === c.link)),
      keys: JSON.stringify(shifted.find(c => c.id === target.id).props) === JSON.stringify(target.props),
    }
  })
  ok(Math.abs(check.dx - 100) < 1e-8 && Math.abs(check.dy + 50) < 1e-8, 'Главный Null сдвигает деталь через четыре уровня точно на (+100, −50)')
  ok(check.flat && check.links, 'Список плоский, все привязки ведут к существующим слоям')
  ok(check.keys, 'Правка главного Null сохраняет собственные ключи деталей')
  const before = await page.evaluate(() => window.__frame.framePng(90))
  await page.evaluate(async doc => {
    const root = await navigator.storage.getDirectory()
    const dir = await root.getDirectoryHandle('null-orchestra-example', { create: true })
    const handle = await dir.getFileHandle('project.studiox', { create: true })
    const writer = await handle.createWritable()
    await writer.write(JSON.stringify(doc))
    await writer.close()
    await window.__folder.openFrom(dir)
    await window.__persist.flush()
  }, doc)
  await page.reload()
  await page.waitForFunction(() => window.__folder && window.__frame && window.__editor)
  await page.evaluate(async () => {
    const { ensureFonts } = await import('/src/lib/text.ts')
    await ensureFonts(window.__editor.getState().clips)
  })
  const restored = await page.evaluate(() => ({ count: window.__editor.getState().clips.length,
    nulls: window.__editor.getState().clips.filter(c => c.kind === 'null').length }))
  ok(restored.count === doc.clips.length && restored.nulls === 15, 'Настоящее открытие документа и перезагрузка сохранили все слои и 15 Null')
  const after = await page.evaluate(() => window.__frame.framePng(90))
  ok(before === after, 'Кадр после открытия и перезагрузки совпал до байта')
  await app.shot('null-orchestra-editor')

  if (process.argv.includes('--export')) {
    console.log('Экспорт 540 кадров через штатный рендер StudioX…')
    await page.exposeFunction('nullDemoProgress', p => {
      if (p.frame % 60 === 0) console.log(`${p.phase}: ${p.frame}/${p.frames}`)
    })
    const b64 = await page.evaluate(async () => {
      const s = window.__editor.getState()
      const job = window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets,
        subjects: s.subjects, format: 'mp4', codec: 'avc', bitrate: 14_000_000, audio: false,
        onProgress: p => void window.nullDemoProgress(p),
      })
      const result = await job.promise
      const bytes = new Uint8Array(await result.blob.arrayBuffer())
      let binary = ''
      for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768))
      return btoa(binary)
    })
    await fs.writeFile(path.join(HERE, 'null-orchestra.mp4'), Buffer.from(b64, 'base64'))
  }
  ok(app.errors.length === 0, 'Chrome: нет ошибок страницы и консоли')
  finish()
} finally {
  await app.close()
}
