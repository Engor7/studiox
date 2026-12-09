// P3: настоящие MP4/WebM, OPFS, кадры до кодирования и интерфейс мышью в Chrome/Metal.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { open, ok, section, finish, OUT, FIX, importFile, fixtures, hookPng, exportFrame, psnrOf } from './lib.mjs'

const noisy = path.join(FIX, 'p3-noise.mp4')
if (!fs.existsSync(noisy)) execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=3,noise=alls=18:allf=t+u:all_seed=13', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3', '-c:v', 'libx264', '-crf', '10', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', noisy])
const app = await open({ viewport: { width: 1512, height: 1100 } })
const { page, shot, errors } = app
const ev = (fn, arg) => page.evaluate(fn, arg)
const dest = (name, ext = 'mp4') => path.join(OUT, `v2-p3-${name}.${ext}`)
const probe = (file) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', file], { encoding: 'utf8' }))
const decode = (file) => { execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'null', '-']) }
const fastStart = (file) => { const b = fs.readFileSync(file); return b.indexOf('moov') > 0 && b.indexOf('moov') < b.indexOf('mdat') }
const reset = (p = {}) => ev((p) => {
  window.__playback.pause()
  const project = { ...window.__project.DEFAULT_PROJECT, width: 1920, height: 1080, motionBlur: false, ...p }
  window.__editor.setState({ project, clips: [], assets: {}, subjects: [], selection: [], range: null, time: 0, exportState: { status: 'idle', progress: 0, error: null, url: null, fileName: null } })
}, p)
const photoScene = async (p = {}, duration = 3, target = page) => {
  await target.evaluate((p) => {
    window.__playback.pause()
    window.__editor.setState({ project: { ...window.__project.DEFAULT_PROJECT, width: 1920, height: 1080, motionBlur: false, ...p }, clips: [], assets: {}, subjects: [], selection: [], time: 0 })
  }, p)
  await importFile(target, path.join(FIX, 'photo.jpg'), 1)
  await target.evaluate((duration) => {
    const S = window.__editor, P = S.getState().project
    const a = Object.values(S.getState().assets).find((a) => a.kind === 'image')
    const image = window.__project.newImageClip(P, a, 0, { id: 'photo', duration, track: 'photo' })
    image.props.scale.keys = [{ id: 'a', f: 0, v: [1, 1, 1], ease: { kind: 'linear' } }, { id: 'b', f: Math.round(duration * P.fps), v: [1.08, 1.08, 1], ease: { kind: 'linear' } }]
    const shape = window.__project.newShapeClip(P, 0, { id: 'shape', track: 'shape', duration }, { size: [650, 180, 0], position: [960, 770, 0], radius: 28, fill: [0.02, 0.03, 0.06, 0.85] })
    const text = window.__project.newTextClip(P, 0, { id: 'text', track: 'text', duration, text: 'StudioX / Экспорт' }, { position: [960, 770, 0], fontSize: 52, fill: [1, 1, 1, 1] })
    S.setState({ clips: [image, shape, text], selection: [] })
    window.__playback.seek(0)
  }, duration)
  await target.evaluate(async () => { await document.fonts.load('900 48px Montserrat', 'StudioX Экспорт'); await document.fonts.ready })
}
const exportFile = async (name, options = {}) => {
  const info = await ev(async ({ name, options }) => {
    const s = window.__editor.getState()
    const { bitrateOf, sizeOf, presetOf } = await import('/src/lib/exportPresets.ts')
    const { preset = 'studio', stream = false, thumbnail = false, ...rest } = options
    const size = rest.size ?? sizeOf(s.project, 'preset', preset)
    const progress = [], thumbnails = []
    let handle, writable
    if (stream) {
      handle = await (await navigator.storage.getDirectory()).getFileHandle(`${name}.mp4`, { create: true })
      writable = await handle.createWritable()
    }
    const result = await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects,
      format: 'mp4', codec: 'avc', size, bitrate: bitrateOf(preset, size, s.project.fps), audioBitrate: presetOf(preset).audio * 1000,
      ...rest, writable, onProgress: (p) => progress.push(p), onThumbnail: thumbnail ? (b) => { thumbnails.push(performance.now()); b.close() } : undefined,
    }).promise
    const file = result.blob ?? await handle.getFile()
    const data = new Uint8Array(await file.arrayBuffer())
    let binary = ''
    for (let i = 0; i < data.length; i += 0x8000) binary += String.fromCharCode(...data.subarray(i, i + 0x8000))
    const { blob, ...meta } = result
    return { ...meta, b64: btoa(binary), progress, thumbnails }
  }, { name, options })
  const file = dest(name, options.format === 'webm-alpha' ? 'webm' : 'mp4')
  fs.writeFileSync(file, Buffer.from(info.b64, 'base64'))
  delete info.b64
  return { file, ...info }
}

try {
section('Пресеты: формулы, ограничения размера и настоящие кодеки')
const pure = await ev(async () => {
  const { bitrateOf, sizeOf, estimateBytes, canSupersample } = await import('/src/lib/exportPresets.ts')
  const p = { ...window.__project.DEFAULT_PROJECT, width: 1080, height: 1920, quality: 2 }
  return { studio: bitrateOf('studio', { width: 1080, height: 1920 }, 30), social: bitrateOf('social', { width: 1080, height: 1920 }, 60), low: bitrateOf('low', { width: 720, height: 1280 }, 30), web: sizeOf(p, 'preset', 'web'), wide: sizeOf({ ...p, width: 2520, height: 1080 }, '4k'), estimate: estimateBytes(8e6, 10, 192000), limit: !canSupersample({ width: 3840, height: 2160 }) }
})
ok(pure.studio === 31104000 && pure.social === 33592320 && pure.low === 2764800 && pure.web.width === 1080 && pure.web.height === 1920 && pure.wide.width === 4096 && pure.wide.height === 1756 && pure.estimate === 10240000 && pure.limit, `формулы и пределы: ${JSON.stringify(pure)}`)
await reset()
await importFile(page, noisy, 1)
const presets = ['studio', 'social', 'web', 'low']
for (const preset of presets) {
  const r = await exportFile(`noise-${preset}`, { preset, stream: true })
  const p = probe(r.file), v = p.streams.find((s) => s.codec_type === 'video'), a = p.streams.find((s) => s.codec_type === 'audio')
  const ratio = Number(v.bit_rate) / r.bitrate
  const estimate = (r.bitrate + { studio: 320000, social: 256000, web: 192000, low: 128000 }[preset]) * 3 / 8
  decode(r.file)
  // ±30%: аппаратный VBR держит целевой битрейт приблизительно, сцена специально насыщенная.
  ok(v.codec_name === 'h264' && v.width === r.width && v.height === r.height && v.r_frame_rate === '30/1' && Number(v.nb_read_frames) === 90 && Math.abs(Number(v.duration) - 3) < 1 / 30 && a?.codec_name === 'aac' && Math.abs(ratio - 1) <= .3 && Math.abs(r.bytes / estimate - 1) <= .35 && fastStart(r.file), `${preset}: ${v.width}×${v.height}, ${v.nb_read_frames} кадров, ${Number(v.bit_rate) / 1e6}/${r.bitrate / 1e6} Мбит/с, размер ${r.bytes}, moov в начале, полное декодирование`)
}

section('Качество на фотографии с движением и текстом')
await photoScene()
await hookPng(page, 40, dest('quality-ref', 'png'))
for (const [preset, threshold] of [['studio', 42], ['social', 38], ['web', 33], ['low', 28]]) {
  const r = await exportFile(`photo-${preset}`, { preset })
  const ref = dest(`ref-${preset}`, 'png')
  if (preset === 'low') execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', dest('quality-ref', 'png'), '-vf', `scale=${r.width}:${r.height}:flags=area`, ref])
  else fs.copyFileSync(dest('quality-ref', 'png'), ref)
  const frame = dest(`photo-${preset}`, 'png')
  exportFrame(r.file, 40, frame)
  const psnr = psnrOf(ref, frame)
  ok(psnr > threshold, `${preset}: PSNR ${psnr.toFixed(2)} дБ > ${threshold}`)
}

section('Отрезок: нулевое время файла, первый/последний кадр и звук с ключами')
await reset({ width: 540, height: 960 })
await importFile(page, fixtures().video, 1)
await ev(() => {
  const c = window.__editor.getState().clips[0]
  c.props.volume.keys = [{ id: 'volume-a', f: 0, v: 0, ease: { kind: 'linear' } }, { id: 'volume-b', f: 180, v: 1, ease: { kind: 'linear' } }]
  window.__editor.setState({ clips: [{ ...c }] })
})
await hookPng(page, 30, dest('range-first-ref', 'png'))
await hookPng(page, 89, dest('range-last-ref', 'png'))
const ranged = await exportFile('range', { range: { a: 1, b: 3 } })
const rp = probe(ranged.file), rv = rp.streams.find((s) => s.codec_type === 'video')
exportFrame(ranged.file, 0, dest('range-first', 'png'))
exportFrame(ranged.file, 59, dest('range-last', 'png'))
const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', ranged.file, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'])
const samples = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.length / 4)
const rms = (time) => { let sum = 0; for (let i = Math.floor(time * 48000); i < Math.floor((time + .05) * 48000); i++) sum += samples[i] ** 2; return Math.sqrt(sum / 2400) }
// AAC имеет задержку меньше одного пакета (1024 отсчёта), поэтому сравниваем окна вдали от краёв.
const volumeRatio = rms(.2) / rms(1.2), wantRatio = 1.225 / 2.225
ok(rv.nb_read_frames === '60' && Number(rv.start_time) === 0 && Number(rv.duration) === 2 && psnrOf(dest('range-first-ref', 'png'), dest('range-first', 'png')) > 33 && psnrOf(dest('range-last-ref', 'png'), dest('range-last', 'png')) > 33 && Math.abs(volumeRatio - wantRatio) < .025, `отрезок 1–3 с: 60 кадров, звук ${volumeRatio.toFixed(4)} по ключам ${wantRatio.toFixed(4)}`)
const silent = await exportFile('silent', { audio: false, range: { a: 1, b: 2 } })
ok(probe(silent.file).streams.every((s) => s.codec_type !== 'audio'), 'звук выключен: дорожки нет')

section('Потоковая запись, ход, мини-кадр, память и отмена')
await photoScene({}, 16)
const progressRun = await exportFile('progress', { stream: true, thumbnail: true })
fs.writeFileSync(dest('progress', 'json'), JSON.stringify(progressRun.progress))
const pp = progressRun.progress, phases = pp.map((p) => p.phase).filter((p, i, a) => !i || a[i - 1] !== p), etas = pp.filter((p) => p.eta !== null)
ok(phases.join() === 'prepare,audio,frames,finish' && pp.every((p, i) => i === 0 || p.frame >= pp[i - 1].frame && p.bytes >= pp[i - 1].bytes) && etas.length > 0 && etas.every((p) => Number.isFinite(p.eta)) && etas.at(-1).eta === 0 && pp.at(-1).bytes === progressRun.bytes && progressRun.thumbnails.length > 0 && progressRun.thumbnails.every((t, i, a) => !i || t - a[i - 1] >= 980), `фазы, монотонные кадры/байты, остаток до 0, мини-кадр ≤1/с: ${phases}, ${progressRun.thumbnails.length} мини-кадров`)
const memory = []
const cdp = await page.context().newCDPSession(page)
for (const duration of [4, 32]) {
  await page.requestGC()
  const before = await cdp.send('Runtime.getHeapUsage')
  const result = await ev(async (duration) => {
    const root = await navigator.storage.getDirectory(), s = window.__editor.getState()
    const h = await root.getFileHandle(`memory-${duration}.mp4`, { create: true }), w = await h.createWritable()
    const r = await window.__exporter.startExport({ project: s.project, clips: s.clips.map((c) => ({ ...c, duration })), assets: s.assets, subjects: [], format: 'mp4', codec: 'avc', bitrate: 12e6, writable: w, onProgress: () => {} }).promise
    return { duration, bytes: r.bytes }
  }, duration)
  await page.requestGC()
  const after = await cdp.send('Runtime.getHeapUsage')
  memory.push({ ...result, retained: after.usedSize - before.usedSize, heap: after.usedSize })
}
await cdp.detach()
// После GC метаданные и несколько буферов по 1 МБ допустимы; весь файл на десятки МБ удерживаться не должен.
ok(memory[1].bytes > memory[0].bytes * 3 && memory[1].retained < 8e6 && memory[1].heap - memory[0].heap < 8e6, `потоковая память после GC: ${JSON.stringify(memory)}`)
const cancel = await ev(async () => {
  const root = await navigator.storage.getDirectory(), h = await root.getFileHandle('cancel.mp4', { create: true })
  const original = new Uint8Array([1, 2, 3, 4])
  const init = await h.createWritable(); await init.write(original); await init.close()
  const w = await h.createWritable()
  let abort = 0, frames = 0
  const s = window.__editor.getState()
  const j = window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: [], format: 'mp4', writable: { write: (c) => w.write(c), close: () => w.close(), abort: async () => { abort++; await w.abort() } }, onProgress: (p) => { if (p.frame >= 3 && !frames) { frames = p.frame; queueMicrotask(() => j.cancel()) } } })
  let message = ''
  try { await j.promise } catch (e) { message = e.message }
  return { abort, frames, message, remaining: [...new Uint8Array(await (await h.getFile()).arrayBuffer())] }
})
ok(cancel.abort === 1 && cancel.frames >= 3 && cancel.message === 'Экспорт отменён' && cancel.remaining.join() === '1,2,3,4', `отмена вызывает abort, частичный результат не записан, старый файл цел: ${JSON.stringify(cancel)}`)
await exportFile('after-cancel', { range: { a: 0, b: .5 }, stream: true })
ok(probe(dest('after-cancel')).streams[0].nb_read_frames === '15', 'после отмены повторный экспорт работает')
const timings = await ev(async () => {
  const s = window.__editor.getState(), runs = [[], []]
  for (const thumbnails of [false, false, true, true, false, true, false]) {
    const j = window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: [], format: 'mp4', codec: 'avc', bitrate: 8e6, onProgress: () => {}, onThumbnail: thumbnails ? (b) => b.close() : undefined })
    const result = await j.promise
    runs[thumbnails ? 1 : 0].push(result.elapsed)
  }
  runs[0].shift()
  return runs.map((r) => r.sort((a, b) => a - b)[1])
})
ok(timings[1] / timings[0] < 1.1, `мини-кадр: медианы без ${timings[0].toFixed(3)} с, с ${timings[1].toFixed(3)} с, разница ${((timings[1] / timings[0] - 1) * 100).toFixed(1)}%`)

section('Прозрачность и улучшенный рендер')
await reset({ width: 320, height: 180, background: 'transparent' })
await ev(() => {
  const P = window.__editor.getState().project
  const c = window.__project.newShapeClip(P, 0, { duration: .5, track: 'shape' }, { size: [120, 50, 0], fill: [1, .3, .4, 1], rotation: [0, 0, 21] })
  window.__editor.setState({ clips: [c] })
})
const alpha = await exportFile('alpha', { format: 'webm-alpha' })
const alphaRaw = execFileSync('ffmpeg', ['-v', 'error', '-c:v', 'libvpx-vp9', '-i', alpha.file, '-frames:v', '1', '-pix_fmt', 'rgba', '-f', 'rawvideo', '-'])
ok(alphaRaw[3] === 0 && alphaRaw[(90 * 320 + 160) * 4 + 3] === 255 && probe(alpha.file).streams[0].codec_name === 'vp9', 'WebM: альфа 0 снаружи, 255 внутри фигуры')
await ev(() => window.__editor.getState().setProject({ background: '#000000' }))
const quality = await ev(() => {
  const s = window.__editor.getState(), C = Object.getPrototypeOf(window.__comp).constructor
  const read = (ss, k = 1) => {
    const cv = new OffscreenCanvas(320 * k, 180 * k), comp = new C(cv)
    comp.render({ project: s.project, clips: s.clips, assets: s.assets, subjects: [], time: 0, W: 320 * k, H: 180 * k, video: () => null, supersample: ss })
    const data = new Uint8Array(320 * k * 180 * k * 4)
    comp.gl.readPixels(0, 0, 320 * k, 180 * k, comp.gl.RGBA, comp.gl.UNSIGNED_BYTE, data)
    comp.dispose()
    return data
  }
  const normal = read(false), improved = read(true), reference = read(false, 8)
  let en = 0, ei = 0, count = 0, max = 0
  for (let y = 1; y < 179; y++) for (let x = 1; x < 319; x++) {
    let want = 0
    for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) want += reference[((y * 8 + j) * 2560 + x * 8 + i) * 4] / 64
    const at = (y * 320 + x) * 4
    if (want > 0 && want < 254) { en += (normal[at] - want) ** 2; ei += (improved[at] - want) ** 2; count++ }
    max = Math.max(max, Math.abs(normal[at] - improved[at]))
  }
  return { normal: Math.sqrt(en / count), improved: Math.sqrt(ei / count), max }
})
const ss = await exportFile('supersample', { supersample: true })
ok(quality.improved < quality.normal && quality.max < 64 && probe(ss.file).streams[0].nb_read_frames === '15', `край против усреднения 8×: ошибка ${quality.normal.toFixed(3)} → ${quality.improved.toFixed(3)}, длительность прежняя`)
await photoScene({}, .5)
const up = await exportFile('up4k', { size: { width: 3840, height: 2160 }, bitrate: 80e6 })
exportFrame(up.file, 0, dest('up4k', 'png'))
const edge = await ev(() => {
  const s = window.__editor.getState(), C = Object.getPrototypeOf(window.__comp).constructor, cv = new OffscreenCanvas(3840, 2160), comp = new C(cv)
  const text = window.__project.newTextClip(s.project, 0, { text: 'HHHH', duration: 1 }, { position: [960.13, 540.2, 0], fontSize: 200, fill: [1, 1, 1, 1] })
  comp.render({ project: { ...s.project, background: '#000000' }, clips: [text], assets: {}, subjects: [], time: 0, W: 3840, H: 2160, video: () => null })
  const data = new Uint8Array(3840 * 2160 * 4); comp.gl.readPixels(0, 0, 3840, 2160, comp.gl.RGBA, comp.gl.UNSIGNED_BYTE, data)
  let max = 0, run = 0, edges = 0
  let previous = false
  for (let x = 0; x < 3840; x++) {
    const v = data[(1080 * 3840 + x) * 4], inside = v >= 128
    if (inside !== previous) edges++
    previous = inside
    if (v > 0 && v < 255) run++
    else { max = Math.max(max, run); run = 0 }
  }
  comp.dispose()
  return { max, edges }
})
ok(up.width === 3840 && up.height === 2160 && edge.edges === 8 && edge.max <= 2, `Full HD → 4K: размер файла и край текста ${JSON.stringify(edge)}`)

section('Старые вызовы и побайтовая сверка с P2')
await photoScene({}, .5)
const captureLegacy = async (target) => target.evaluate(async () => {
  const s = window.__editor.getState(), proto = Object.getPrototypeOf(window.__comp), original = proto.render, hashes = []
  proto.render = function (sc) {
    const boxes = original.call(this, sc)
    if (this.canvas instanceof OffscreenCanvas) {
      const data = new Uint8Array(sc.W * sc.H * 4); this.gl.readPixels(0, 0, sc.W, sc.H, this.gl.RGBA, this.gl.UNSIGNED_BYTE, data)
      hashes.push(crypto.subtle.digest('SHA-256', data).then((digest) => [...new Uint8Array(digest)].map((v) => v.toString(16).padStart(2, '0')).join('')))
    }
    return boxes
  }
  try {
    await window.__exporter.startExport({ project: s.project, clips: s.clips, assets: s.assets, subjects: s.subjects, format: 'mp4', quality: 'max', onProgress: () => {} }).promise
    return await Promise.all(hashes)
  } finally { proto.render = original }
})
const legacy = await captureLegacy(page)
const beforeUrl = process.env.P3_BASELINE_URL
if (beforeUrl) {
  const before = await open({ url: beforeUrl })
  try { await photoScene({}, .5, before.page); const old = await captureLegacy(before.page); ok(JSON.stringify(old) === JSON.stringify(legacy) && old.length === 15, '15 старых кадров до кодирования совпадают с P2 до байта') }
  finally { await before.close() }
} else {
  const repeat = await captureLegacy(page)
  ok(JSON.stringify(repeat) === JSON.stringify(legacy) && legacy.length === 15, 'старый вызов: 15 детерминированных кадров; сверка P2 через P3_BASELINE_URL')
}

section('Окно: пресеты и настройки настоящей мышью')
await photoScene({ quality: 2 }, 3)
await ev(() => window.__editor.getState().setExportOpen(true))
for (const preset of presets) {
  await page.locator(`[data-export-preset=${preset}]`).click()
  await shot(`v2-p3-ui-${preset}`)
  const expected = { studio: '3840×2160', social: '1920×1080', web: '1920×1080', low: '1280×720' }[preset]
  ok((await page.locator('[data-export-summary]').innerText()).includes(expected) && await page.locator(`[data-export-preset=${preset}]`).getAttribute('aria-pressed') === 'true', `карточка ${preset}: итоговый размер ${expected}`)
}
await page.locator('[data-export-preset=studio]').click()
await page.locator('[data-export-settings]').click()
ok(await page.locator('[data-export-supersample]').isDisabled() && await page.getByLabel('Экспортировать звук').count() === 0, '4K: улучшенный рендер серый с причиной; без звука строки нет')
await page.locator('[data-export-size]').selectOption('2k')
await page.locator('[data-export-bitrate]').fill('17.5')
await page.getByLabel('Имя файла').fill('Проверка P3')
await page.locator('[data-export-supersample]').check()
await shot('v2-p3-ui-settings')
await page.setViewportSize({ width: 480, height: 640 })
await shot('v2-p3-ui-narrow')
await page.locator('[data-export-dialog] > div').nth(1).evaluate((el) => { el.scrollTop = el.scrollHeight })
await shot('v2-p3-ui-narrow-bottom')
const narrow = await page.locator('[data-export-dialog]').evaluate((el) => ({ width: el.clientWidth, scrollWidth: el.scrollWidth, height: el.clientHeight, screen: innerHeight, bottom: el.getBoundingClientRect().bottom }))
ok(narrow.scrollWidth === narrow.width && narrow.bottom <= narrow.screen, `узкое окно без горизонтальной прокрутки: ${JSON.stringify(narrow)}`)
await page.setViewportSize({ width: 1512, height: 1100 })
await ev(async () => { await window.__persist.flush() })
await page.reload()
await page.waitForFunction(() => !!window.__editor && !window.__editor.getState().restoring)
await ev(() => window.__editor.getState().setExportOpen(true))
await page.locator('[data-export-settings]').click()
ok(await page.locator('[data-export-size]').inputValue() === '2k' && await page.locator('[data-export-bitrate]').inputValue() === '17.5' && await page.locator('[data-export-supersample]').isChecked() && await page.getByLabel('Имя файла').inputValue() === 'Проверка P3', 'пресет и все изменённые настройки помнятся после перезагрузки')

section('Окно: потоковая запись в настоящий OPFS, ход, итог, отмена, ошибка')
await ev(async () => {
  const root = await navigator.storage.getDirectory()
  window.__p3Root = root
  window.__p3Abort = 0
  window.showSaveFilePicker = async (options) => {
    const h = await root.getFileHandle(options.suggestedName, { create: true })
    return { name: h.name, getFile: () => h.getFile(), createWritable: async () => {
      const w = await h.createWritable()
      return { write: async (c) => { await new Promise((r) => setTimeout(r, 8)); await w.write(c) }, close: () => w.close(), abort: async () => { window.__p3Abort++; await w.abort() } }
    } }
  }
  const s = window.__editor.getState()
  window.__editor.setState({ clips: s.clips.map((c) => ({ ...c, duration: 12 })), range: { a: 1, b: 4 } })
})
await page.locator('[data-export-preset=social]').click()
await page.locator('[data-export-size]').selectOption('1080')
await page.locator('[data-export-supersample]').uncheck()
await page.getByRole('button', { name: 'Экспортировать', exact: true }).click()
await page.waitForFunction(() => window.__editor.getState().exportState.detail?.frame > 10)
await shot('v2-p3-ui-progress')
ok(await page.locator('[data-export-progress-fill]').evaluate(e => getComputedStyle(e).backgroundColor === 'rgb(240, 163, 90)'), 'ход настоящего экспорта — мягкий оранжевый')
const dom = await ev(() => ({ title: document.title, detail: window.__editor.getState().exportState.detail, mini: document.querySelector('[data-export-thumbnail]').width, frame: document.querySelector('[data-export-frame]').textContent, bytes: document.querySelector('[data-export-bytes]').textContent }))
ok(dom.title.includes('% · Экспорт') && dom.frame.includes('Кадр') && dom.bytes.includes('МБ') && dom.mini <= 240 && dom.detail.frame > 10, `ход в DOM, title и мини-кадр: ${JSON.stringify(dom)}`)
await page.getByRole('button', { name: 'Отменить', exact: true }).click()
await page.waitForFunction(() => window.__editor.getState().exportState.status === 'idle')
ok(await ev(() => window.__p3Abort) === 1 && !await page.locator('[data-export-progress]').count(), 'отмена из окна завершает задачу и вызывает abort')
await page.getByLabel('Отрезок', { exact: true }).selectOption('marked')
await page.getByRole('button', { name: 'Экспортировать', exact: true }).click()
await page.waitForFunction(() => window.__editor.getState().exportState.status === 'done', { timeout: 60000 })
await shot('v2-p3-ui-done')
ok(await page.locator('[data-export-success]').evaluate(e => getComputedStyle(e).color === 'rgb(100, 198, 154)'), 'успешный экспорт — мятная отметка')
const uiResult = await ev(async () => {
  const s = window.__editor.getState().exportState
  const file = await (await window.__p3Root.getFileHandle(s.fileName)).getFile()
  const data = new Uint8Array(await file.arrayBuffer()); let bin = ''; for (let i = 0; i < data.length; i += 0x8000) bin += String.fromCharCode(...data.subarray(i, i + 0x8000))
  return { ...s.result, b64: btoa(bin), title: document.title, inMemory: s.inMemory }
})
fs.writeFileSync(dest('ui-file'), Buffer.from(uiResult.b64, 'base64'))
decode(dest('ui-file'))
ok(uiResult.frames === 90 && !uiResult.inMemory && !uiResult.title.includes('Экспорт') && await page.getByRole('link', { name: 'Открыть', exact: true }).count() === 1 && await page.getByRole('button', { name: 'Скачать ещё раз' }).count() === 0, 'повтор: отмеченные 3 с записаны потоком, итог и «Открыть», title восстановлен')
await page.getByRole('button', { name: 'Ещё экспорт' }).click()
await ev(() => {
  window.__p3Encode = VideoEncoder.prototype.encode
  VideoEncoder.prototype.encode = function () { throw new Error('Synthetic encoder fault') }
})
await page.getByRole('button', { name: 'Экспортировать', exact: true }).click()
await page.waitForFunction(() => window.__editor.getState().exportState.status === 'error')
await shot('v2-p3-ui-error')
ok(await page.locator('[data-export-error]').evaluate(e => getComputedStyle(e).color === 'rgb(255, 92, 92)'), 'ошибка кодировщика — красная')
ok((await page.locator('[data-export-error]').innerText()).includes('Кодировщик не справился') && await page.getByRole('button', { name: 'Экспортировать', exact: true }).isEnabled(), 'ошибка первого кадра: понятное сообщение, повторный запуск доступен')
await ev(() => { VideoEncoder.prototype.encode = window.__p3Encode })
await ev(() => {
  window.__p3Support = VideoEncoder.isConfigSupported
  VideoEncoder.isConfigSupported = async (config) => ({ config, supported: config.codec.startsWith('avc') ? false : (await window.__p3Support.call(VideoEncoder, config)).supported })
})
await page.locator('[data-export-preset=web]').click()
await page.waitForFunction(() => document.querySelector('[data-export-codec] option[value=avc]').disabled)
ok(await page.locator('[data-export-codec] option[value=avc]').isDisabled() && await page.getByRole('button', { name: 'Экспортировать', exact: true }).isDisabled(), 'недоступный кодек серый, причина видна, экспорт заблокирован')
await ev(() => { VideoEncoder.isConfigSupported = window.__p3Support })
await page.locator('[data-export-preset=low]').click()
await page.getByRole('button', { name: 'Экспортировать', exact: true }).waitFor({ state: 'visible' })
await ev(() => { window.showSaveFilePicker = async () => { throw new DOMException('Cancelled', 'AbortError') } })
await page.waitForFunction(() => !document.querySelector('[data-export-dialog] button:last-child').disabled)
await page.getByRole('button', { name: 'Экспортировать', exact: true }).click()
ok(await ev(() => window.__editor.getState().exportState.status) !== 'running', 'отказ в системном выборе файла не запускает экспорт')
await ev(() => { window.showSaveFilePicker = undefined })
await page.getByRole('button', { name: 'Экспортировать', exact: true }).click()
await page.waitForFunction(() => window.__editor.getState().exportState.status === 'done')
ok(await ev(() => window.__editor.getState().exportState.inMemory) && await page.getByRole('button', { name: 'Скачать ещё раз' }).count() === 1, 'без системного API: прежнее скачивание из памяти и повторное скачивание')
await page.getByRole('button', { name: 'Закрыть', exact: true }).click()

section('Сохранённые предупреждения и настройки звука')
await reset({ width: 540, height: 960 })
await importFile(page, fixtures().video, 1)
await ev(() => window.__editor.getState().setExportOpen(true))
if (await page.locator('[data-export-settings]').getAttribute('aria-expanded') === 'false') await page.locator('[data-export-settings]').click()
ok(await page.getByLabel('Экспортировать звук').isChecked() && await page.getByLabel('Битрейт звука').count() === 1, 'у настоящего видео доступны звук и его битрейт')
await ev(() => {
  const S = window.__editor, s = S.getState(), c = s.clips[0], a = s.assets[c.assetId]
  const subject = { id: 'pending', clipId: c.id, assetId: c.assetId, name: 'Человек', color: '#fff', kind: 'tracked', start: 0, end: 10, anchor: 0, keyframes: [], enabled: true }
  const { file, url, frameTimes, ...meta } = a
  S.setState({ subjects: [subject], runtime: { pending: { phase: 'queued', dirtyFwd: 0, dirtyBwd: null, done: 0, total: 10, error: null } }, assets: { [a.id]: { kind: 'missing', id: a.id, name: a.name, width: a.width, height: a.height, meta: { ...meta, size: file.size, mime: file.type, lastModified: file.lastModified } } } })
})
ok((await page.locator('[data-export-dialog]').innerText()).includes('Вырез досчитан не везде') && (await page.locator('[data-export-dialog]').innerText()).includes('Не найдено файлов: 1'), 'предупреждения о вырезе и потерянном файле сохранены')
await page.getByRole('button', { name: 'Закрыть', exact: true }).click()

section('Приёмочный экспорт 4K, 60 к/с, 10 секунд')
await photoScene({ fps: 60, quality: 2 }, 10)
const big = await exportFile('studio-4k60-10s', { preset: 'studio', stream: true, thumbnail: true })
const bp = probe(big.file), bv = bp.streams.find((s) => s.codec_type === 'video')
decode(big.file)
ok(bv.width === 3840 && bv.height === 2160 && bv.nb_read_frames === '600' && bv.r_frame_rate === '60/1' && Number(bv.duration) === 10 && fastStart(big.file), `4K60: 600 кадров, ${big.elapsed.toFixed(2)} с, ${(big.bytes / 1e6).toFixed(2)} МБ, файл полностью декодируется`)
ok(errors.length === 0, `нет ошибок в консоли: ${errors.join('; ')}`)
} finally { await app.close() }
finish()
