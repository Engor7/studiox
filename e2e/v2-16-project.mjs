// Финальный сквозной проект: реальные медиа, локальные модели, 4K/60, оба экспорта и папка после очистки браузера.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { failures, finish, FIX, hookPng, importFile, ok, open, OUT, section } from './lib.mjs'
import { buildFinalProject } from './final-project.mjs'
import { inspectFinalPanels } from './final-ui.mjs'

const app = await open({ viewport: { width: 1512, height: 1100 }, dsf: 1 })
const { page, ctx, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const remote = []
await ctx.route('**/*', route => {
  const url = new URL(route.request().url())
  if (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || !['http:', 'https:'].includes(url.protocol)) return route.continue()
  remote.push(url.href)
  return route.abort('internetdisconnected')
})
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studiox-final-'))
const folder = path.join(dir, 'Финал StudioX')
fs.mkdirSync(folder)
const input = {}
const addFile = async (key, file) => {
  const before = await ev(() => window.__editor.getState().clips.map(c => c.id))
  await importFile(page, file, before.length + 1)
  const c = await ev(before => window.__editor.getState().clips.find(c => !before.includes(c.id)), before)
  input[key] = c.assetId
  return c
}
const hash = f => ev(async f => {
  const { data } = await window.__frame.framePixels(f)
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].join(',')
}, f)
const frameList = [30, 100, 210, 280, 400, 470]
const hashes = async () => { const out = []; for (const f of frameList) out.push(await hash(f)); return out }
const decodedFrames = () => ev(async frames => {
  // Как в окне S3: тот же декодер, что экспорт. Нельзя приписывать рендеру разницу
  // цветового преобразования HTML video / VideoFrame. Нативный путь дополнительно сверяется по PSNR.
  const { SubtitleFrames } = await import('/src/lib/subtitlePreview.ts'), { isVisibleAt } = await import('/src/lib/tree.ts')
  const s = window.__editor.getState(), { width: W, height: H } = window.__project.outputSize(s.project)
  const comp = new window.__comp.constructor(new OffscreenCanvas(W, H)), readers = new Map(), hashes = [], psnr = []
  try {
    for (const n of frames) {
      const { data: native } = await window.__frame.framePixels(n), sources = new Map(), time = n / s.project.fps + 1e-6
      for (const c of s.clips) if (c.kind === 'video' && isVisibleAt(s.clips, c, time)) {
        if (!readers.has(c.id)) readers.set(c.id, new SubtitleFrames())
        sources.set(c.id, await readers.get(c.id).get(s.assets[c.assetId], window.__project.srcTime(c, time)))
      }
      comp.render({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, time, W, H, video: c => sources.get(c.id) ?? null })
      const gl = comp.gl, data = new Uint8Array(W * H * 4)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, data); comp.three.resetState()
      hashes.push([...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].join(','))
      let squared = 0
      for (let i = 0; i < data.length; i++) if (i % 4 !== 3) squared += (data[i] - native[i]) ** 2
      psnr.push(squared ? 10 * Math.log10(255 ** 2 / (squared / (W * H * 3))) : 999)
    }
    return { hashes, psnr }
  } finally { comp.dispose(); for (const r of readers.values()) r.dispose() }
}, frameList)
const cdp = await ctx.newCDPSession(page)
const pickFolder = async () => {
  await ev(() => {
    window.__finalFolder = null
    window.addEventListener('drop', e => {
      void e.dataTransfer.items[0]?.getAsFileSystemHandle().then(h => { window.__finalFolder = h })
    }, { once: true, capture: true })
  })
  for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, x: 400, y: 300, data: { items: [], files: [folder], dragOperationsMask: 1 } })
  await page.waitForFunction(() => !!window.__finalFolder)
}
const captureProjectFolder = async () => {
  const files = await ev(async () => {
    const root = await navigator.storage.getDirectory(), dir = await root.getDirectoryHandle('final-folder', { create: true })
    await window.__folder.saveTo(dir)
    const out = []
    const walk = async (d, prefix = '') => {
      for await (const [name, h] of d.entries()) {
        if (h.kind === 'directory') { await walk(h, prefix + name + '/'); continue }
        const data = new Uint8Array(await (await h.getFile()).arrayBuffer())
        let raw = ''
        for (let i = 0; i < data.length; i += 0x8000) raw += String.fromCharCode(...data.subarray(i, i + 0x8000))
        out.push([prefix + name, btoa(raw)])
      }
    }
    await walk(dir)
    return out
  })
  for (const [name, b64] of files) {
    const file = path.join(folder, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, Buffer.from(b64, 'base64'))
  }
  return files.map(([name]) => name)
}
const cutObject = async (c, point, lasso = false, layer = false) => {
  await ev(id => { window.__editor.getState().updateClip(id, { duration: 2 }); window.__playback.seek(0); window.__edit.openCutout(id) }, c.id)
  await page.waitForFunction(() => !!window.__editor.getState().cut.subjectId)
  const sid = await ev(() => window.__editor.getState().cut.subjectId)
  await ev(id => window.__engine.updateSubject(id, { detail: false }), sid)
  if (lasso) {
    await ev(async ({ sid, point }) => { await window.__engine.selectAt(window.__editor.getState().subjects.find(s => s.id === sid).assetId, 0, null); await window.__cutSelect.regionCut(sid, 0, point, 'lasso', 'replace') }, { sid, point })
  } else {
    await ev(({ sid, point }) => window.__cutSelect.hoverCut(sid, 0, point.x, point.y, 'replace'), { sid, point })
    await page.waitForFunction(() => !!window.__cutSelect.useCutSelect.getState().preview, null, { timeout: 120000 })
    await shot(`v2-16-hover-${c.kind}`)
    await ev(async ({ sid, point }) => window.__cutSelect.clickCut(sid, 0, point.x, point.y, 'replace'), { sid, point })
  }
  if (c.kind === 'video') {
    await page.locator('[data-cut-run] button').last().click()
    await page.waitForFunction(sid => {
      const s = window.__editor.getState(), sub = s.subjects.find(x => x.id === sid)
      return s.runtime[sid]?.phase === 'idle' && window.__masks.count(sid, 'coarse') === sub.end - sub.start + 1
    }, sid, { timeout: 240000 })
  }
  const coverage = await ev(sid => {
    const s = window.__editor.getState().subjects.find(x => x.id === sid)
    return { n: window.__masks.count(sid, 'coarse'), expected: s.end - s.start + 1, anchor: s.anchor }
  }, sid)
  ok(coverage.n === coverage.expected && coverage.n > 0, `${c.name}: посчитан весь выбранный отрезок ${coverage.n}/${coverage.expected}`)
  await ev(layer => window.__edit.applyCutout(layer ? 'layer' : 'apply'), layer)
  return ev(id => {
    const s = window.__editor.getState()
    return { base: s.clips.find(c => c.id === id), cut: s.clips.findLast(c => c.assetId === s.clips.find(x => x.id === id).assetId && c.cutout?.applied) }
  }, c.id)
}

try {
  section('Все источники локальны, внешняя сеть отключена')
  await ev(() => { const S = window.__editor; S.setState({ clips: [], assets: {}, subjects: [], selection: [], range: null }); S.getState().setProject({ width: 1920, height: 1080, fps: 60, fpsAuto: false, quality: 2, motionBlur: false }) })
  await addFile('flower', path.join(FIX, 'a4b-flower.mp4'))
  await addFile('photo', path.join(FIX, 'photo.jpg'))
  const car = await addFile('car', path.join(FIX, 'c2-car.mp4'))
  const person = await addFile('person', path.join(FIX, 'c3/dance-twirl/video-709.mp4'))
  const cutPhoto = await addFile('cutPhoto', path.join(FIX, 'cut/photo-car.jpg'))
  await addFile('ruAudio', path.join(FIX, 'speech/words-ru.wav'))
  await addFile('enAudio', path.join(FIX, 'speech/words-en.wav'))
  const music = path.join(FIX, '16-music.wav')
  if (!fs.existsSync(music)) execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'aevalsrc=(sin(2*PI*220*t)+sin(2*PI*277.18*t)+sin(2*PI*329.63*t))*0.14*(0.6+0.4*cos(2*PI*2*t)):s=48000:d=8', music])
  await addFile('music', music)
  await addFile('sfx', path.join(FIX, '12-burst.wav'))
  ok(await ev(input => { const a = window.__editor.getState().assets; return ['flower', 'car', 'person'].every(k => a[input[k]].kind === 'video') && ['photo', 'cutPhoto'].every(k => a[input[k]].kind === 'image') && ['ruAudio', 'enAudio', 'music', 'sfx'].every(k => a[input[k]].kind === 'audio') }, input), 'настоящее видео, фото, русская/английская речь, музыка и SFX импортированы')

  section('Настоящий вырез: обводка машины и наведение на человека')
  const manifest = JSON.parse(fs.readFileSync(path.join(FIX, 'cut/manifest.json'), 'utf8'))
  const entry = manifest.find(e => e.id === 'photo-car-00000')
  const outline = await ev(async entry => (await import('/e2e/cut-region-browser.ts')).outline(entry), entry)
  const carOutline = await ev(async entry => (await import('/e2e/cut-region-browser.ts')).outline(entry), manifest.find(e => e.id === 'car-shadow-00000'))
  const photo = await cutObject(cutPhoto, outline.points, true)
  input.photoCut = photo.cut
  const carLayers = await cutObject(car, carOutline.points, true, true)
  input.carBase = carLayers.base; input.carCut = carLayers.cut
  const human = await cutObject(person, { x: .5, y: .45 }, false, true)
  input.personBase = human.base; input.personCut = human.cut
  ok(input.carCut.id !== input.carBase.id && input.personCut.id !== input.personBase.id, 'два выреза — обычные слои над оригиналами')

  section('Оба вида стоп-кадра')
  await ev(id => { window.__editor.getState().select(id); window.__playback.seek(.5) }, car.id)
  await ev(async id => window.__edit.freezeFrame(id, 'copy'), car.id)
  input.freezeCopy = await ev(() => { const s = window.__editor.getState(); return s.clips.find(c => c.id === s.selection.at(-1)).assetId })
  await ev(id => { window.__editor.getState().select(id); window.__playback.seek(1) }, car.id)
  await ev(async id => window.__edit.freezeFrame(id, 'cut'), car.id)
  const frozen = await ev(() => { const s = window.__editor.getState(); return s.clips.find(c => c.id === s.selection.at(-1)) })
  ok(input.freezeCopy !== frozen.assetId && await ev(ids => ids.every(id => window.__editor.getState().assets[id]?.file.type === 'image/png'), [input.freezeCopy, frozen.assetId]), 'копия и вставка в разрыв создали два настоящих PNG')
  input.freezeCut = (await cutObject(frozen, carOutline.points, true)).cut

  section('Речь распознаётся без внешней сети')
  for (const lang of ['ru', 'en']) {
    const recognized = await ev(async lang => {
      const blob = await (await fetch(`/e2e/fixtures/speech/words-${lang}.wav`)).blob()
      return window.__speech.recognize([{ file: new File([blob], `${lang}.wav`), from: 0, to: 3, offset: 0, speed: 1 }], lang, () => {})
    }, lang)
    input[lang] = recognized.words.filter(w => w.t0 < 3).map((w, i) => ({ ...w, t1: Math.min(3, w.t1), id: `final-${lang}-${i}` }))
    ok(input[lang].length >= 3 && input[lang].every(w => Number.isFinite(w.t0) && w.t1 > w.t0), `${lang}: ${input[lang].length} настоящих слов с временем каждого`)
  }

  section('Общий проект, взаимодействие функций')
  const ids = await ev(buildFinalProject, input)
  const summary = await ev(() => {
    const s = window.__editor.getState()
    return { clips: s.clips.length, duration: window.__project.projectDuration(s.clips), output: window.__project.outputSize(s.project), folders: s.clips.filter(c => c.subtitles).map(c => ({ lang: c.subtitles.lang, mode: c.subtitles.display.mode })), bad: s.clips.flatMap(c => c.effects.filter(e => !c.props[`fx:${e.type}:${e.id}.mix`] && !Object.keys(c.props).some(k => k.startsWith(`fx:${e.type}:${e.id}.`))).map(e => e.type)) }
  })
  console.log('  состав проекта:', JSON.stringify(summary))
  if (new Set(ids.ids).size !== ids.ids.length) throw new Error('Фикстура создала повторный id слоя')
  ok(summary.clips >= 35 && summary.output.width === 3840 && summary.output.height === 2160 && summary.duration === 8 && !summary.bad.length, `единый проект: ${summary.clips} слоёв, 3840×2160, 60 к/с, 8 с`)
  ok(summary.folders.some(g => g.lang === 'ru' && g.mode === 'highlight') && summary.folders.some(g => g.lang === 'en' && g.mode === 'word'), 'русские субтитры с подложкой и английские по слову живут в своих папках')
  const structure = await ev(() => {
    const s = window.__editor.getState(), c = id => s.clips.find(c => c.id === id)
    const film = c('flower').effects.find(e => e.type === 'film')
    return { scope: c('grade').scopeTrack === 'flower' && c('grade').area, linked: !!film.vignetteFrom, axes: c('axes').props.rotation.split && c('axes').props['rotation@y'].behaviors.length === 1 && !c('axes').props['rotation@x'].behaviors?.length, matte: !!c('inside-type').matteFrom && !!c('star-video').matteFrom, animation: !!c('title').enter?.text && c('line').enter?.preset === 'draw', paths: s.clips.filter(c => c.id.startsWith('badge-')).every(c => c.link && c.enter.origin.x === 200 && c.enter.bend === .65) }
  })
  ok(Object.values(structure).every(Boolean), `связи эффектов, осей, масок и анимаций: ${JSON.stringify(structure)}`)
  await ev(() => window.__playback.seek(1))
  await page.waitForTimeout(700)
  await ev(ids => window.__editor.getState().setSelection(ids), ids.badges)
  await page.locator('[data-align-reference] [data-value="frame"]').click()
  await page.locator('[data-align="centerY"]').click()
  await page.locator('[data-align="distributeX"]').click()
  await shot('v2-16-align')
  const box = await page.locator('[data-multi-resize-handle="1,1"]').boundingBox()
  if (!box) throw new Error('Общая рамка выделенных не появилась')
  const sizeBefore = await ev(ids => ids.map(id => window.__editor.getState().clips.find(c => c.id === id).props.size.v), ids.badges)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 20, box.y + box.height / 2 + 12, { steps: 8 }); await page.mouse.up()
  const sizeAfter = await ev(ids => ids.map(id => window.__editor.getState().clips.find(c => c.id === id).props.size.v), ids.badges)
  ok(sizeAfter.every((v, i) => v[0] !== sizeBefore[i][0] || v[1] !== sizeBefore[i][1]), 'выравнивание и общая рамка меняют размеры всех трёх фигур мышью')
  await ev(() => { window.__editor.getState().setSelection(['axes']); window.__playback.seek(1.2) })
  await page.waitForTimeout(300)
  const angleBefore = await ev(() => window.__editor.getState().clips.find(c => c.id === 'axes').props['rotation@z'].v)
  const ring = await ev(() => {
    const g = document.querySelector('[data-gizmo="rotate:2"]'), b = g.ownerSVGElement.getBoundingClientRect()
    const n = g.querySelector('[data-ring]').getAttribute('d').match(/-?[\d.]+/g).map(Number)
    const at = i => [b.left + n[(i % 72) * 2], b.top + n[(i % 72) * 2 + 1]]
    for (let i = 0; i < 72; i++) {
      const p = at(i)
      if (document.elementFromPoint(...p)?.closest('[data-gizmo]') === g) return { from: p, to: at(i + 11) }
    }
    throw new Error('На кольце Z нет доступной точки')
  })
  await page.mouse.move(...ring.from); await page.mouse.down(); await page.mouse.move(...ring.to, { steps: 12 }); await page.mouse.up()
  ok(await ev(v => window.__editor.getState().clips.find(c => c.id === 'axes').props['rotation@z'].v !== v, angleBefore), 'инструмент 3D поворачивает слой за кольцо Z при разделённых осях')
  await shot('v2-16-3d')
  await ev(() => window.__editor.getState().setSelection([]))

  const before = await hashes()
  const decoded = await decodedFrames()
  // Тот же порог, что у прежних приёмок реального видео (00a, 06b, P3): включает различие декодеров.
  ok(Math.min(...decoded.psnr) >= 36, `HTML video / WebCodecs: худший из шести кадров ${Math.min(...decoded.psnr).toFixed(2)} дБ ≥ 36`)
  ok(before.length === 6 && new Set(before).size === 6, 'шесть опорных кадров разных частей проекта')
  ok(await hash(100) === before[1], 'частицы, плёнка и лампочка детерминированы при возврате к кадру')
  const snapshot = await ev(() => JSON.stringify(window.__editor.getState().clips))
  await ev(() => { window.__edit.changeFps(120); window.__editor.getState().setProject({ quality: 1 }); window.__edit.changeFps(60); window.__editor.getState().setProject({ quality: 2 }) })
  const changed = await ev(before => {
    const old = JSON.parse(before), next = window.__editor.getState().clips
    return next.flatMap(c => { const was = old.find(x => x.id === c.id); return Object.keys(c).filter(k => JSON.stringify(c[k]) !== JSON.stringify(was?.[k])).map(k => ({ id: c.id, key: k, before: was?.[k], after: c[k] })) })
  }, snapshot)
  if (changed.length) console.log('  изменения после частоты:', JSON.stringify(changed))
  ok(await ev(before => JSON.stringify(window.__editor.getState().clips) === before, snapshot), 'смена 60→120→60 к/с и Full HD→4K не сдвигает слои и ключи')
  ok(JSON.stringify(await hashes()) === JSON.stringify(before), 'после смены частоты и качества все шесть кадров до байта прежние')

  section('Производительность и покой на паузе')
  const perf = await ev(async () => {
    const comp = window.__comp, original = comp.render, calls = []
    comp.render = function(...args) { const now = performance.now(); const r = original.apply(this, args); calls.push({ at: now, ms: performance.now() - now, frame: Math.floor(args[0].time * 60 + 1e-3) }); return r }
    window.__playback.seek(.3); window.__playback.play()
    while (window.__editor.getState().time < .5) await new Promise(resolve => requestAnimationFrame(resolve))
    calls.length = 0
    const started = performance.now()
    await new Promise(resolve => setTimeout(resolve, 3000))
    window.__playback.pause()
    const elapsed = (performance.now() - started) / 1000, rendered = new Set(calls.map(c => c.frame)).size
    // R1 догоняет пропущенные при воспроизведении кадры после паузы. Дожидаемся полной зелёной полосы.
    const end = Math.floor(window.__editor.getState().time * 60), deadline = performance.now() + 30000
    while (Array.from({ length: Math.max(0, end - 30) }, (_, i) => i + 30).some(f => !comp.hasPreview(f))) {
      if (performance.now() > deadline) throw new Error('Просмотренный отрезок не встал в кэш за 30 с')
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    await new Promise(resolve => setTimeout(resolve, 600))
    const idle = calls.length
    await new Promise(resolve => setTimeout(resolve, 500))
    const extra = calls.length - idle
    delete comp.render
    return { rendered, extra, fps: rendered / elapsed, max: Math.max(...calls.map(c => c.ms)) }
  })
  console.log('  воспроизведение:', JSON.stringify(perf))
  ok(perf.fps >= 55, `сложный проект в превью: ${perf.fps.toFixed(1)} кадров/с ≥ 55`)
  ok(perf.extra === 0, `на паузе нет повторного рендера: ${perf.extra}`)
  for (const f of [60, 210, 280, 400]) { await hookPng(page, f, path.join(OUT, `v2-16-frame-${f}.png`)); await shot(`v2-16-ui-${f}`) }
  if (failures()) throw new Error('До экспорта есть провалы: сначала исправить сцену и проверить её заново')

  section('Экспорт Студия / Соцсети, точность кадра до кодирования')
  const exported = []
  for (const preset of ['studio', 'social']) {
    const out = await ev(async preset => {
      const s = window.__editor.getState(), E = await import('/src/lib/exportPresets.ts'), size = E.sizeOf(s.project, 'preset', preset)
      const frames = [30, 100, 210, 280, 400, 470], hashes = {}
      const proto = Object.getPrototypeOf(window.__comp), render = proto.render
      proto.render = function(scene) {
        const r = render.call(this, scene), n = Math.floor(scene.time * 60 + 1e-3)
        if (this !== window.__comp && scene.W === size.width && scene.H === size.height && frames.includes(n)) {
          const gl = this.gl, data = new Uint8Array(scene.W * scene.H * 4)
          gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, scene.W, scene.H, gl.RGBA, gl.UNSIGNED_BYTE, data); this.three.resetState()
          hashes[n] = crypto.subtle.digest('SHA-256', data).then(h => [...new Uint8Array(h)].join(','))
        }
        return r
      }
      try {
        const h = await (await navigator.storage.getDirectory()).getFileHandle(`16-${preset}.mp4`, { create: true }), writable = await h.createWritable()
        const result = await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', codec: 'avc', size, bitrate: E.bitrateOf(preset, size, 60), audioBitrate: E.presetOf(preset).audio * 1000, writable, onProgress: () => {} }).promise
        const file = await h.getFile(), data = new Uint8Array(await file.arrayBuffer())
        let raw = ''; for (let i = 0; i < data.length; i += 0x8000) raw += String.fromCharCode(...data.subarray(i, i + 0x8000))
        return { size, b64: btoa(raw), bytes: file.size, hashes: await Promise.all(frames.map(f => hashes[f])), result: { duration: result.duration } }
      } finally { proto.render = render }
    }, preset)
    const file = path.join(OUT, `v2-16-${preset}.mp4`)
    fs.writeFileSync(file, Buffer.from(out.b64, 'base64'))
    const meta = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], { encoding: 'utf8' }))
    const v = meta.streams.find(s => s.codec_type === 'video'), a = meta.streams.find(s => s.codec_type === 'audio')
    ok(v.width === out.size.width && v.height === out.size.height && v.avg_frame_rate === '60/1' && Number(v.nb_frames) === 480 && !!a, `${preset}: ${v.width}×${v.height}, 480 кадров, 60 к/с, настоящая звуковая дорожка`)
    if (preset === 'studio') ok(JSON.stringify(out.hashes) === JSON.stringify(decoded.hashes), 'Студия: все шесть кадров до кодирования совпали с рендером того же исходника 4K до байта')
    else {
      await ev(() => window.__editor.getState().setProject({ quality: 1 }))
      ok(JSON.stringify(out.hashes) === JSON.stringify((await decodedFrames()).hashes), 'Соцсети: все шесть кадров совпали с рендером того же исходника Full HD до байта')
      await ev(() => window.__editor.getState().setProject({ quality: 2 }))
    }
    exported.push({ preset, bytes: out.bytes, width: v.width, height: v.height, frames: Number(v.nb_frames) })
  }

  section('Перезагрузка, папка на диске и очистка всех данных сайта')
  await ev(async () => { await window.__persist.flush() })
  await page.reload(); await page.waitForFunction(() => !!window.__editor && !!window.__frame && window.__editor.getState().clips.length >= 35 && !window.__editor.getState().opening)
  ok(JSON.stringify(await hashes()) === JSON.stringify(before), 'обычная перезагрузка сохраняет медиа, все маски и шесть кадров до байта')
  const files = await captureProjectFolder()
  ok(files.includes('project.studiox') && files.some(f => f.startsWith('masks/')) && files.some(f => f.startsWith('media/')), `на диске ${files.length} файлов, включая документ, медиа и маски`)
  await cdp.send('Storage.clearDataForOrigin', { origin: 'http://localhost:5174', storageTypes: 'all' })
  await page.reload(); await page.waitForFunction(() => !!window.__editor && !!window.__folder)
  ok(await ev(() => window.__editor.getState().clips.length === 0), 'после полной очистки хранилища открывается пустой проект')
  await pickFolder()
  await ev(async () => window.__folder.openFrom(window.__finalFolder))
  await page.waitForFunction(() => !window.__editor.getState().opening && window.__editor.getState().clips.length >= 35)
  ok(JSON.stringify(await hashes()) === JSON.stringify(before), 'проект с настоящего диска после очистки браузера совпадает во всех шести кадрах до байта')
  await ev(() => { window.__editor.getState().select('flower'); window.__edit.openCutout('flower') })
  const local = await ev(async () => { const c = window.__editor.getState().clips.find(c => c.id === 'flower'); const r = await window.__engine.selectAt(c.assetId, 0, { x: .5, y: .5, label: 1 }); return r.masks.length })
  ok(local > 0, 'после очистки кэша SAM снова работает с локальными файлами моделей')
  await ev(() => window.__edit.closeCutout())
  await inspectFinalPanels(app)
  await ev(() => { window.__editor.getState().select('title'); window.__playback.seek(1) })
  await shot('v2-16-restored')
  await page.setViewportSize({ width: 1024, height: 900 }); await shot('v2-16-narrow')
  ok(await ev(() => document.documentElement.scrollWidth === innerWidth), 'узкое окно: страница не выходит по ширине')
  ok(remote.length === 0, `нет попыток скачать что-либо из интернета: ${remote.length}`)
  ok(errors.length === 0, `нет ошибок консоли: ${errors.length}`)
  const artifact = path.join(OUT, `16-project-${new Date().toISOString().replace(/[:.]/g, '-')}`)
  fs.cpSync(folder, artifact, { recursive: true })
  console.log('  папка проверенного проекта:', artifact)
  fs.writeFileSync(path.join(OUT, '16-project-summary.json'), JSON.stringify({ summary, structure, perf, decoderPsnr: decoded.psnr, exported, artifact, files: files.length, remote, errors }, null, 2))
} finally {
  await app.close()
  fs.rmSync(dir, { recursive: true, force: true })
}
finish()
